import { GuideLink } from '../../ui/GuideLink';
import { useEffect, useRef, useState } from 'react';
import { httpsCallable } from 'firebase/functions';
import type { OfflineSyncConflict, OfflineSyncPreview, OfflineSyncResolution, Permission, PortableBackup } from '@filmovy-kviz/quiz-domain';
import { getFirebaseServices } from '../../services/firebase/client';
import { currentOfflineMode, offlinePreparationPermissions } from './offlineAvailability';
import { commitOfflineSynchronization, previewOfflineSynchronization } from './offlineOnline';
import { readResults } from './portableResults';

type Sheet = Awaited<ReturnType<typeof readResults>>;
type Cell = OfflineSyncConflict & { team?: string; round?: string };
const describe = (c: Cell) => (c.team ?? c.teamId ?? '') + ' · ' + (c.round ?? c.roundId ?? '');
type Preview = OfflineSyncPreview & { changes?: { team: string; round: string; before: number | null; after: number | null }[] };
const points = (n?: number | null) => n == null ? '—' : (n / 2).toLocaleString('cs');
const mb = (n: number) => (n / 1048576).toLocaleString('cs', { maximumFractionDigits: 2 }) + ' MB';

export function OfflinePreparationLink({ eventId, snapshotId, actorId, can }: {
  eventId: string; snapshotId: string; actorId: string; can: (permission: Permission) => boolean;
}) {
  const mode = currentOfflineMode();
  const [zip, setZip] = useState<typeof import('./portableZip')>();
  const [backup, setBackup] = useState<PortableBackup>();
  const [busy, setBusy] = useState(false), [message, setMessage] = useState('');
  const [bytes, setBytes] = useState<number>();
  const [sheet, setSheet] = useState<Sheet>(), [preview, setPreview] = useState<Preview>();
  const [choices, setChoices] = useState<OfflineSyncResolution[]>([]);
  const controller = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => () => controller.current?.abort(), []);
  if (!mode || !offlinePreparationPermissions.every(can)) return null;

  async function run(action: () => Promise<void>) {
    setBusy(true); setMessage('');
    try { await action(); }
    catch (error) {
      setMessage(error instanceof Error && error.name === 'AbortError' ? 'Stažení zrušeno.'
        : error instanceof Error && !(error instanceof SyntaxError) ? error.message : 'Soubor nelze načíst. Ověřte, že jde o výsledky JustKvízu.');
    } finally { setBusy(false); controller.current = null; setBytes(undefined); }
  }
  async function prepare() {
    setBackup(undefined);
    const request = httpsCallable<unknown, PortableBackup>(getFirebaseServices().functions, 'prepareOfflineEvent', { timeout: 120000 });
    // Load the standalone player during preparation so Save can open the picker on the click.
    const [writer, { data }] = await Promise.all([
      import('./portableZip').catch(() => { throw new Error('Offline přehrávač se nepodařilo načíst. Obnovte stránku a zkuste to znovu.'); }),
      request({ format: 'zip', eventId, expectedSnapshotId: snapshotId, expectedActorId: actorId }),
    ]);
    setZip(writer);
    setBackup(data);
  }
  async function download() {
    if (!zip || !backup) return;
    const copy = structuredClone(backup);
    controller.current = new AbortController();
    setBytes(0);
    const size = await zip.saveZip(copy, actorId, controller.current.signal, setBytes, () => {
      setBackup({ ...copy, media: structuredClone(copy.media) });
    });
    setBackup(copy);
    const count = copy.media.filter(item => item.missing).length;
    setMessage('Záloha je připravená · ' + mb(size) + '. V uloženém ZIPu chybí médií: ' + count
      + (count ? '. Zkontrolujte seznam u snímků výše.' : '.') + ' Rozbalte celý ZIP a otevřete JustKviz-offline.html.');
  }
  async function review(file: Sheet, decisions: OfflineSyncResolution[]) {
    setPreview(undefined);
    const result = await previewOfflineSynchronization(eventId, file.exportId, file.operations, decisions);
    setSheet(file); setChoices(decisions); setPreview(result);
  }
  async function commit() {
    const digest = preview!.previewDigest;
    setPreview(undefined);
    await commitOfflineSynchronization(eventId, sheet!.exportId, sheet!.operations, digest, choices);
    setSheet(undefined); setBackup(undefined); setMessage('Výsledky byly uloženy a akce byla dokončena.');
  }
  const missing = backup?.media.filter(m => m.missing).length ?? 0;
  const pending = preview?.conflicts.filter(c => c.teamId && c.roundId) ?? [];
  return <section className="event-section">
    <div className="event-section-heading"><h2>Kvíz bez připojení</h2><GuideLink chapter="offline" topic="Kvíz bez připojení" /></div>
    {mode !== 'recovery' && <>
      <p>ZIP otevřete i na jiném notebooku. Obsahuje správné odpovědi bez hesla. Uschovejte ho v soukromí.</p>
      <button className="primary-button" disabled={busy} onClick={() => void run(prepare)}>Stáhnout offline zálohu</button>
      {backup && zip && <div>
        <p>Záloha obsahuje stav k {new Date(backup.issuedAt).toLocaleString('cs-CZ')}.</p>
        <p>Média v záloze: {backup.media.length - missing} · Chybí: {missing} · Odhad velikosti: {mb(backup.media.reduce((sum,m) => sum + (m.size ?? 0), 0))}
          {backup.media.some(m => !m.size && !m.missing) && ' + externí média (velikost se ověří při stahování)'}</p>
        {backup.scores.length > 200 && <p role="alert">Zálohu lze přehrát a bodovat. Pro více než 200 výsledků týmů v kolech není dostupný automatický import.</p>}
        {!backup.teams.length && <p>Zatím nejsou potvrzené týmy. Záloha bude sloužit jen k promítání.</p>}
        <ul aria-label="Chybějící média podle snímků">{zip.warnings(backup).map((warning,i) => <li key={i}>{warning}</li>)}</ul>
        <button className="secondary-button" disabled={busy} onClick={() => void run(download)}>Uložit ZIP</button>
        {bytes !== undefined && <><span role="status"> Stahuji · {mb(bytes)} </span>
          <button className="secondary-button" onClick={() => controller.current?.abort()}>Zrušit stažení</button></>}
      </div>}
    </>}
    <p><button className="secondary-button" disabled={busy} onClick={() => input.current?.click()}>Nahrát výsledky z offline zálohy</button></p>
    <input hidden ref={input} type="file" accept=".json" aria-label="Soubor výsledků" onChange={e => {
      const file = e.target.files?.[0]; e.target.value = '';
      if (file) void run(async () => { setPreview(undefined); setSheet(undefined); await review(await readResults(file, eventId), []); });
    }} />
    {preview && <div>
      <h3>Náhled změn</h3>
      {preview.conflicts.map((c,i) => <p key={i}>{c.reason} {c.teamId && <>{describe(c)} · online {points(c.online?.halfPoints)}, v souboru {points(c.local?.halfPoints)}</>}</p>)}
      {preview.resolutionAllowed && pending.length > 0 && <form onSubmit={e => {
        e.preventDefault();
        const form = new FormData(e.currentTarget);
        const reason = form.get('reason');
        const resolutions = pending.map((c,i): OfflineSyncResolution => ({
          teamId: c.teamId!, roundId: c.roundId!, choice: form.get('cell'+i) === 'offline' ? 'offline' : 'online',
          reason: typeof reason === 'string' ? reason : '',
        }));
        if (resolutions.some(c => c.choice === 'offline' && !c.reason.trim())) {
          setMessage('Doplňte důvod přepsání online bodů.'); return;
        }
        void run(() => review(sheet!, resolutions));
      }}>
        {pending.map((c,i) => <label key={i}>{describe(c)}
          <select name={'cell'+i}><option value="online">Ponechat online ({points(c.online?.halfPoints)})</option>
            <option value="offline">Přepsat ze zálohy ({points(c.local?.halfPoints)})</option></select></label>)}
        <label>Důvod přepsání online bodů<input name="reason" maxLength={300} /></label>
        <button className="secondary-button" disabled={busy}>Přepočítat náhled</button>
      </form>}
      {!preview.conflicts.length && <>
        <ul>{preview.changes?.map((c,i) => <li key={i}>{c.team} · {c.round} · {points(c.before)} → {points(c.after)}</li>)}</ul>
        <h4>Výsledné pořadí</h4>
        <ol>{(preview.merged ?? preview.local).rows.map((r,i) => <li key={i} value={r.rank}>{r.teamName} · {points(r.halfPoints)}</li>)}</ol>
        <p>Potvrzením uložíte body, uzavřete registrace a dokončíte akci.</p>
        <button className="secondary-button" disabled={busy || !(preview.merged ?? preview.local).complete} onClick={() => void run(commit)}>Potvrdit výsledky a dokončit akci</button>
      </>}
      <button className="secondary-button" disabled={busy} onClick={() => setPreview(undefined)}>Zavřít náhled</button>
    </div>}
    <p role="status">{message || (busy && bytes === undefined ? 'Ověřuji data…' : '')}</p>
  </section>;
}

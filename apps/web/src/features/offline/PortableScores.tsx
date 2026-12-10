import { useEffect, useRef, useState } from 'react';
import type { OfflineScore } from '@filmovy-kviz/quiz-domain';
import { RoundScoreForm } from '../scoring/RoundScoreForm';
import type { ScoreHistory } from '../scoring/model';
import type { Archive } from './portableModel';
import '../scoring/scoring.css';

type Entry = OfflineScore & { history?: ScoreHistory[] };
export type Sheet = { entries: readonly Entry[]; warning?: string };
const key = (data: Archive) => 'justkviz:portable:' + data.exportId;
export function restore(data: Archive): Sheet {
  try {
    const json = localStorage.getItem(key(data));
    if (!json) return { entries: data.scores };
    const entries = JSON.parse(json) as Entry[];
    if (entries.length !== data.scores.length || !data.scores.every((base, index) => {
      const row = entries[index];
      return row && row.roundId === base.roundId && row.teamId === base.teamId &&
        Number.isSafeInteger(row.revision) && row.revision >= base.revision &&
        (row.halfPoints === null || (Number.isSafeInteger(row.halfPoints) && row.halfPoints >= 0));
    })) throw Error();
    return { entries };
  } catch {
    return { entries: data.scores, warning: 'Místní body se nepodařilo načíst. Zobrazuji původní stav ZIPu. Zkontrolujte poslední uložený JSON.' };
  }
}
export function exportSheet(data: Archive, sheet: Sheet) {
  const scores = data.scores.map((base, index) => ({ ...base, value: sheet.entries[index]!.halfPoints }));
  const blob = new Blob([JSON.stringify({ format: 'justkviz-results-1', eventId: data.eventId, exportId: data.exportId,
    observedAt: Date.now(), scores })], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob); link.download = 'JustKviz-vysledky.json';
  link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 60000);
}

export function PortableScores({ data, sheet, onSave, onClose, initialRound }: {
  data: Archive; sheet: Sheet; onSave: (sheet: Sheet) => void; onClose: () => void; initialRound?: string;
}) {
  const [roundId, select] = useState(initialRound || data.rounds[0]!.id);
  const [dirty, setDirty] = useState(false), [pending, setPending] = useState(false);
  const modal = useRef<HTMLDialogElement>(null);
  const round = data.rounds.find(r => r.id === roundId)!;
  const scores = Object.fromEntries(sheet.entries.filter(e => e.roundId === roundId).map(e => [e.teamId, e]));
  useEffect(() => {
    const dialog = modal.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const canLeave = () => !pending && (!dirty || window.confirm('Zahodit neuložené body tohoto kola?'));
  const close = () => { if (canLeave()) onClose(); };
  return <dialog className="team-tool-dialog" style={{ width: 'min(900px, 95vw)' }} ref={modal}
    onKeyDown={event => event.stopPropagation()} onCancel={event => { event.preventDefault(); close(); }}>
    <div className="team-tool-actions">
      <button className="secondary-button" onClick={close}>Zpět do kvízu</button>
      <button className="secondary-button" disabled={pending || dirty} onClick={() => exportSheet(data, sheet)}>Uložit výsledky</button>
    </div>
    {sheet.warning && <p role="alert">{sheet.warning}</p>}
    <section className="event-section">
      <label className="form-field"><span>Kolo připraveného kvízu</span>
        <select value={round.id} disabled={pending} onChange={event => { if (canLeave()) { setDirty(false); select(event.target.value); } }}>
          {data.rounds.map(r => <option key={r.id} value={r.id}>{r.title}</option>)}
        </select>
      </label>
      <RoundScoreForm key={roundId} eventId={data.eventId} snapshotId={data.exportId} roundId={roundId} roundTitle={round.title}
        questionCount={data.slides.filter(s => s.roundId === roundId && s.question).length}
        teams={data.teams} scores={scores} disabled={false} onDirty={setDirty} onPending={setPending}
        transport={{ local: true, history: (_, id) => Promise.resolve(scores[id]?.history ?? []),
          save: request => {
            const changes = new Map(request.scores.map(c => [c.teamId, c]));
            const entries = sheet.entries.map(e => {
              const change = e.roundId === roundId && changes.get(e.teamId);
              if (!change) return e;
              const row = { halfPoints: change.halfPoints, revision: e.revision + 1 };
              return { ...e, ...row, history: [{ ...row, previousHalfPoints: e.halfPoints, reason: change.reason,
                actorLabel: 'Offline', createdAt: new Date().toLocaleString('cs-CZ') }, ...e.history ?? []] };
            });
            let warning;
            try { localStorage.setItem(key(data), JSON.stringify(entries)); }
            catch { warning = 'Body jsou pouze v paměti. Před zavřením okna zvolte Uložit výsledky a uschovejte JSON.'; }
            onSave({ entries, warning });
            return Promise.resolve({ scores: entries.filter(e => e.roundId === roundId && changes.has(e.teamId)) });
          } }} />
    </section>
  </dialog>;
}

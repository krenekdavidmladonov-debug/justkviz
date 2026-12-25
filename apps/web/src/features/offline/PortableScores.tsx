import { useEffect, useRef, useState } from 'react';
import type { OfflineScore } from '@filmovy-kviz/quiz-domain';
import type { RoundScoreRequest } from '../scoring/api';
import { RoundScoreForm } from '../scoring/RoundScoreForm';
import type { ScoreHistory } from '../scoring/model';
import type { Archive } from './portableModel';
import '../scoring/scoring.css';

type Entry = OfflineScore & { history?: ScoreHistory[] };
export type Sheet = { entries: readonly Entry[]; warning?: string; pending?: readonly Entry[]; conflict?: boolean };
export const sheetKey = (data: Archive) => 'justkviz:portable:' + data.exportId;
export function restore(data: Archive, previous?: Sheet): Sheet {
  try {
    const json = localStorage.getItem(sheetKey(data));
    if (!json) return previous ?? { entries: data.scores };
    const entries = JSON.parse(json) as Entry[];
    if (!Array.isArray(entries) || entries.length !== data.scores.length || !data.scores.every((base, index) => {
      const row = entries[index];
      return row && (row.history === undefined || Array.isArray(row.history)) && row.roundId === base.roundId && row.teamId === base.teamId &&
        Number.isSafeInteger(row.revision) && row.revision >= base.revision &&
        (row.halfPoints === null || (Number.isSafeInteger(row.halfPoints) && row.halfPoints >= 0));
    })) throw Error();
    // A failed write and a successful write in another tab can have the same revision.
    const base = previous?.pending;
    if (!base || !previous) return { entries };
    const merged = entries.slice();
    for (const [i, row] of previous.entries.entries()) {
      if (row.revision === base[i]!.revision) continue;
      if (entries[i]!.revision !== base[i]!.revision) return { ...previous, conflict: true,
        warning: 'Jiné okno změnilo stejné body. Tato verze je pouze v paměti. Před zavřením zvolte Uložit výsledky a uschovejte JSON.' };
      merged[i] = row;
    }
    return { entries: merged, pending: entries, warning: previous.warning };
  } catch {
    return previous ?? { entries: data.scores, warning: 'Místní body se nepodařilo načíst. Zobrazuji původní stav ZIPu. Zkontrolujte poslední uložený JSON.' };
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
  async function saveRound(request: RoundScoreRequest) {
    const changes = new Map(request.scores.map(c => [c.teamId, c]));
    const save = () => {
      const changed: Entry[] = [], conflicts: Entry[] = [];
      const current = restore(data, sheet);
      const entries = current.entries.map(e => {
        const change = e.roundId === roundId && changes.get(e.teamId);
        if (!change) return e;
        if (change.expectedRevision !== e.revision) { conflicts.push(e); return e; }
        const row = { halfPoints: change.halfPoints, revision: e.revision + 1 };
        const next = { ...e, ...row, history: [{ ...row, previousHalfPoints: e.halfPoints, reason: change.reason,
          actorLabel: 'Offline', createdAt: new Date().toLocaleString('cs-CZ') }, ...e.history ?? []] };
        changed.push(next);
        return next;
      });
      if (conflicts.length) throw Object.assign(new Error(), { code: 'functions/aborted', details: { scores: conflicts } });
      let next: Sheet = current.conflict ? { ...current, entries } : { entries };
      try {
        if (!current.conflict) localStorage.setItem(sheetKey(data), JSON.stringify(entries));
      } catch {
        next = { entries, pending: current.pending ?? current.entries,
          warning: 'Body jsou pouze v paměti. Před zavřením okna zvolte Uložit výsledky a uschovejte JSON.' };
      }
      onSave(next);
      return { scores: changed };
    };
    try { return navigator.locks ? await navigator.locks.request(sheetKey(data), save) : save(); }
    catch (error) {
      if (error instanceof DOMException && error.name === 'SecurityError') return save();
      throw error;
    }
  }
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
        transport={{ local: true, save: saveRound, history: (_, id) => Promise.resolve(scores[id]?.history ?? []) }} />
    </section>
  </dialog>;
}

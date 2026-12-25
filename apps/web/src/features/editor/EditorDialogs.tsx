import { useEffect, useRef, useState, type SyntheticEvent } from 'react';

import type { SemanticRound } from './semanticModel';
import type { EditorSlide } from './types';

interface DialogProps {
  readonly busy: boolean;
  readonly onCancel: () => void;
}

function useEditorDialog(busy: boolean, onCancel: () => void) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const [opener] = useState(() => document.activeElement);
  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog !== null && !dialog.open) dialog.showModal();
    cancelRef.current?.focus();
    return () => {
      if (dialog?.open) dialog.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, [opener]);
  return {
    dialogProps: {
      ref: dialogRef, className: 'editor-dialog',
      onCancel(event: SyntheticEvent) { event.preventDefault(); if (!busy) onCancel(); },
    },
    cancelButton: <button ref={cancelRef} type="button" className="secondary-button" disabled={busy} onClick={onCancel}>Zrušit</button>,
  };
}

export function UnsavedChangesDialog({ busy, saveLabel = 'Uložit a pokračovat', onSave, onDiscard, onCancel }: DialogProps & {
  readonly saveLabel?: string;
  readonly onSave: () => void;
  readonly onDiscard: () => void;
}) {
  const { dialogProps, cancelButton } = useEditorDialog(busy, onCancel);
  return (
    <dialog {...dialogProps} aria-labelledby="unsaved-dialog-title">
      <h2 id="unsaved-dialog-title">Máte neuložené změny.</h2>
      <p>Než budete pokračovat, zvolte, co se má s rozepsanými změnami stát.</p>
      <div className="editor-dialog-actions">
        <button type="button" className="primary-button" disabled={busy} onClick={onSave}>{saveLabel}</button>
        <button type="button" className="secondary-button" disabled={busy} onClick={onDiscard}>Pokračovat bez uložení</button>
        {cancelButton}
      </div>
    </dialog>
  );
}

export function RemoveRoundDialog({ round, rounds, busy, error, onMove, onDelete, onCancel }: DialogProps & {
  readonly round: SemanticRound;
  readonly rounds: readonly SemanticRound[];
  readonly error?: string | null;
  readonly onMove: (targetRoundId: string) => void;
  readonly onDelete: () => void;
}) {
  const targets = rounds.filter((item) => item.id !== round.id && item.id !== 'roundless');
  const canMove = round.questions.length > 0 && targets.length > 0;
  const [targetRoundId, setTargetRoundId] = useState(targets[0]?.id ?? '');
  const { dialogProps, cancelButton } = useEditorDialog(busy, onCancel);
  return (
    <dialog {...dialogProps} aria-labelledby="remove-round-title">
      <h2 id="remove-round-title">Smazat kolo „{round.title}“?</h2>
      <p>Kolo obsahuje {round.questions.length} {round.questions.length === 1 ? 'otázku' : 'otázek'}.</p>
      {canMove && (
        <label className="form-field">Přesunout otázky do jiného kola
          <select disabled={busy} value={targetRoundId} onChange={(event) => setTargetRoundId(event.target.value)}>
            {targets.map((target) => <option key={target.id} value={target.id}>{target.position}. kolo – {target.title}</option>)}
          </select>
        </label>
      )}
      {error && <p role="alert" className="round-editor-error">{error}</p>}
      <div className="editor-dialog-actions vertical-actions">
        {canMove && (
          <button type="button" className="secondary-button" disabled={busy || targetRoundId === ''} onClick={() => onMove(targetRoundId)}>
            {busy ? 'Provádím změnu…' : 'Přesunout otázky a smazat kolo'}
          </button>
        )}
        <button type="button" className="danger-button" disabled={busy} onClick={onDelete}>
          {busy ? 'Provádím změnu…' : `Smazat kolo včetně ${round.questions.length} ${round.questions.length === 1 ? 'otázky' : 'otázek'}`}
        </button>
        {cancelButton}
      </div>
    </dialog>
  );
}

export function RemoveQuestionDialog({ question, busy, error, onDelete, onCancel }: DialogProps & {
  readonly question: EditorSlide;
  readonly error: string | null;
  readonly onDelete: () => void;
}) {
  const { dialogProps, cancelButton } = useEditorDialog(busy, onCancel);
  return <dialog {...dialogProps} aria-labelledby="remove-question-title">
    <h2 id="remove-question-title">Smazat otázku?</h2>
    {question.roundTitle && <p>Kolo: {question.roundTitle}</p>}
    <p className="editor-delete-question-name"><strong>{question.text || question.title || 'Otázka bez zadání'}</strong></p>
    <p>Otázka se odstraní z kvízu v knihovně. Již připravené verze akcí zůstanou zachované.</p>
    {error && <p role="alert" className="round-editor-error">{error}</p>}
    <div className="editor-dialog-actions">{cancelButton}<button type="button" className="danger-button" disabled={busy} aria-busy={busy} onClick={onDelete}>{busy ? 'Mažu otázku…' : 'Smazat otázku'}</button></div>
  </dialog>;
}

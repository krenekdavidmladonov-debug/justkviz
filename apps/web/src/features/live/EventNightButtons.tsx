import type { LiveControlState } from './types';

export function EventNightButtons({ session, busy, onInterim, onDemo, onStep }: {
  session: LiveControlState; busy: boolean; onInterim: () => void; onDemo: () => void; onStep: () => void;
}) {
  const final = session.finalReveal;
  return <>
    <button type="button" className={session.interimResults ? 'primary-button' : 'secondary-button'} disabled={busy || session.status !== 'active' || final?.visible === true}
      aria-pressed={Boolean(session.interimResults)} onClick={onInterim}>
      {session.interimResults ? 'Zavřít průběžné výsledky' : 'Průběžné výsledky'}
    </button>
    <button type="button" className="secondary-button" disabled={busy || final?.visible === true || Boolean(session.interimResults)} onClick={onDemo}>Náhled závěrečné show</button>
    {final?.visible && <div className="event-finale-status"><strong>{final.mode === 'table' ? 'Konečné pořadí' : 'Finální vyhlášení'}</strong>
      {(final.mode !== 'table' || final.pageCount > 1) && <button type="button" className="primary-button" disabled={busy || session.status !== 'active'} onClick={onStep}>{final.mode === 'table' || final.page + 1 < final.pageCount ? 'Další strana výsledků' : final.revealedCount >= final.totalGroups ? 'Zobrazit konečné pořadí' : 'Odhalit další místo'}</button>}
      {final.mode === 'table' && <span>Další → závěr kvízu</span>}
    </div>}
  </>;
}

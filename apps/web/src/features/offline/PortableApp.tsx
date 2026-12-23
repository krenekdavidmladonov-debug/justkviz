import { useEffect, useMemo, useRef, useState } from 'react';
import { attachResultMovement, defaultShowPreferences, makeShowCue, resultPagination, visibleSlidePosition,
  type PublicResultRow, type ShowCue } from '@filmovy-kviz/quiz-domain';
import { LiveModeratorView } from '../live/LiveModeratorView';
import { EventNightButtons } from '../live/EventNightButtons';
import { FinaleReadinessDialog } from '../live/FinaleReadinessDialog';
import { DemoFinalePreview } from '../final-reveal/DemoFinalePreview';
import { InterimResultsPreview } from '../leaderboard/InterimResultsPreview';
import { entersFinale, nextFinaleStep } from '../live/eventNightFlow';
import { isIntroSlide } from '../live/livePresentation';
import type { LiveControlState } from '../live/types';
import { OfflineMediaContext } from '../media/OfflineMediaContext';
import { finale, privateSlides, project, selected, standings, type Archive } from './portableModel';
import { localFiles, openScreen, resolver, type Playback } from './portableScreen';
import { exportSheet, PortableScores, restore, sheetKey } from './PortableScores';
import '../live/show-control.css';

const version = () => (crypto.randomUUID() + crypto.randomUUID()).replaceAll('-', '');
const format = resultPagination('show');

export function PortableApp({ data }: { data: Archive }) {
  const slides = useMemo(() => privateSlides(data), [data]);
  const [session, setSession] = useState<LiveControlState>(() => ({
    sessionId: crypto.randomUUID(), eventId: data.eventId, quizId: 'justkviz', quizTitle: data.title,
    slideCount: slides.length, currentSlidePosition: slides[0]!.position, status: 'active',
    answerRevealed: false, presentationMode: 'slide', mediaCommand: 'idle', mediaPlaybackState: 'idle',
    mediaGeneration: 0, introGeneration: 1, revision: 0,
  }));
  const [sheet, setSheet] = useState(() => restore(data));
  useEffect(() => {
    const sync = (event: StorageEvent) => {
      if (event.key === sheetKey(data) && event.newValue) setSheet(old => restore(data, old));
    };
    window.addEventListener('storage', sync);
    return () => window.removeEventListener('storage', sync);
  }, [data]);
  const results = useMemo(() => standings(data, sheet.entries), [data, sheet]);
  const [rows, setRows] = useState<PublicResultRow[]>([]);
  const previous = useRef<Record<string, number> | undefined>(undefined);
  const [dialog, setDialog] = useState<'scores' | 'interim' | 'incomplete' | 'demo'>();
  const [message, setMessage] = useState('');
  const [folder, setFolder] = useState(new Map<string, string>());
  const files = useMemo(() => localFiles(data, folder), [data, folder]);
  const epoch = useMemo(() => folder.values().next().value ?? 'zip', [folder]);
  const input = useRef<HTMLInputElement>(null);
  const [screen, setScreen] = useState<ReturnType<typeof openScreen>>();
  const { current, choices, slide, raw, answerVideo } = selected(data, slides, session);
  const state = useMemo(() => project(data, slides, session, rows), [data, slides, session, rows]);
  const final = session.finalReveal, interim = session.interimResults;
  const unavailable = data.media.filter(m => m.missing && m.positions.includes(slide.position));
  useEffect(() => () => { for (const url of folder.values()) URL.revokeObjectURL(url); }, [folder]);
  useEffect(() => {
    if (!screen) return;
    const close = () => screen.close();
    const timer = window.setInterval(() => { if (screen.popup.closed) setScreen(undefined); }, 500);
    window.addEventListener('pagehide', close);
    return () => { clearInterval(timer); window.removeEventListener('pagehide', close); close(); };
  }, [screen]);
  useEffect(() => { screen?.publish(state, files, epoch); }, [screen, state, files, epoch]);

  function report(generation: number, status: Playback) {
    setSession(old => old.mediaGeneration !== generation || !['play', 'replay'].includes(old.mediaCommand) ? old
      : { ...old, revision: old.revision + 1, mediaPlaybackState: status,
        mediaCommand: status === 'error' || status === 'finished' ? status : old.mediaCommand });
  }
  function change(patch: Partial<LiveControlState>) {
    setSession(old => ({ ...old, mediaCommand: 'idle', mediaPlaybackState: 'idle', mediaPlaybackMode: undefined,
      showCue: undefined, interimResults: undefined, finalReveal: undefined, ...patch,
      revision: old.revision + 1, mediaGeneration: old.mediaGeneration + 1 }));
    setMessage('');
  }
  function jump(position: number) {
    const target = slides.find(s => s.position === position);
    if (!target) return;
    change({ currentSlidePosition: position, answerRevealed: false, recapQuestionPosition: undefined,
      recapQuestionId: undefined, presentationMode: target.kind === 'recap' ? 'recap' : 'slide',
      introGeneration: session.introGeneration + Number(isIntroSlide(target)) });
  }
  function play(command: 'play' | 'replay' | 'stop', answer = false) {
    change({ mediaCommand: command, mediaPlaybackState: command === 'stop' ? 'idle' : 'preparing',
      mediaPlaybackMode: answer && session.answerRevealed && answerVideo ? 'answer' : undefined });
  }
  function beginFinale() {
    if (!results.complete) { setDialog('incomplete'); return; }
    setRows(results.rows);
    change({ answerRevealed: false, recapQuestionPosition: undefined, recapQuestionId: undefined,
      finalReveal: finale.initialFinal(version(), results.rows, format),
      showCue: makeShowCue(version(), 'final-intro', { ...defaultShowPreferences, motion: 'show' }, Date.now()) });
  }
  function step() {
    const command = final && nextFinaleStep(final);
    if (!command || !final) return;
    const next = finale.advanceFinal(final, rows, command.action, command.page);
    const kind: ShowCue['kind'] = next.rank === 1 ? 'winners' : next.rank === 2 ? 'second' : next.rank === 3 ? 'third' : 'reveal';
    change({ finalReveal: next, showCue: makeShowCue(version(), kind, { ...defaultShowPreferences, motion: 'show' },
      Date.now(), command.action === 'reveal' ? 'animate' : 'static') });
  }
  function navigate(direction: 1 | -1) {
    if (interim) return;
    if (final) {
      if (direction < 0) { change({}); return; }
      if (final.mode !== 'table') { step(); return; }
      const closing = [...slides].reverse().find(s => s.kind === 'end');
      if (closing) jump(closing.position); else change({ status: 'ended' });
      return;
    }
    if (entersFinale(slides, current.position, direction) && data.teams.length) { beginFinale(); return; }
    const next = visibleSlidePosition(slides, current.position, direction);
    if (next !== undefined) jump(next);
    else if (direction > 0) change({ status: 'ended' });
  }
  function publish() {
    setRows(attachResultMovement(results.rows, results.rowTeamIds, results.ranks, previous.current));
    previous.current = results.ranks;
    setDialog(undefined);
    change({ interimResults: { ...format, versionId: version(), page: 0, pageCount: Math.ceil(results.rows.length / 6),
      roundNumber: data.rounds.length }, showCue: makeShowCue(version(), 'interim', data.show, Date.now()) });
  }
  useEffect(() => {
    if (!interim) return;
    const hide = (e: KeyboardEvent) => { if (e.key === 'Escape') change({}); };
    document.addEventListener('keydown', hide);
    const timer = interim.pageCount > 1 ? window.setTimeout(() => change({
      interimResults: { ...interim, page: (interim.page + 1) % interim.pageCount },
      showCue: makeShowCue(version(), 'interim', data.show, Date.now(), 'static'),
    }), 7000) : undefined;
    return () => { document.removeEventListener('keydown', hide); clearTimeout(timer); };
  }, [interim, data.show]);

  const scoring = () => setDialog('scores');
  return <OfflineMediaContext.Provider value={resolver(files, epoch)}>
    <LiveModeratorView session={session} slides={slides} currentSlide={current} presentedSlide={slide} publicState={state}
      pendingAction={null} error={null} recapChoices={choices} projectorOpened={!!screen}
      onOpenProjector={() => {
        if (screen && !screen.popup.closed) { screen.popup.focus(); return; }
        try { setScreen(openScreen(report)); setMessage(''); } catch (e) { setMessage((e as Error).message); }
      }}
      onPrevious={() => navigate(-1)} onNext={() => navigate(1)} onGoToSlide={jump} onFinale={beginFinale}
      onReveal={() => change({ answerRevealed: true })} onHide={() => change({ answerRevealed: false })}
      onSelectRecap={position => change({ recapQuestionPosition: position, recapQuestionId: String(position), answerRevealed: true })}
      onPlay={() => play('play')} onStop={() => play('stop', session.mediaPlaybackMode === 'answer')} onReplay={() => play('replay', session.mediaPlaybackMode === 'answer')}
      answerVideoAvailable={!!answerVideo} onPlayAnswerClip={() => play('play', true)}
      onMediaPlayback={report} onMediaError={generation => report(generation, 'error')} onMediaFinished={generation => report(generation, 'finished')}
      onEnd={() => { if (window.confirm('Ukončit promítání? Uložené body zůstanou na tomto počítači.')) change({ status: 'ended' }); }}
      offlineScoring={<button className="secondary-button live-back-link" onClick={scoring}>Týmy a bodování</button>}
      mediaAlerts={<>
        {(message || sheet.warning) && <p role="alert">{message || sheet.warning}</p>}
        {unavailable.map(m => <p key={m.index} role="status">Snímek {raw.position} · {m.missing}</p>)}
      </>}
      eventControls={<section className="event-night-controls" aria-label="Výsledky akce">
        <EventNightButtons session={session} busy={false} onStep={step} onDemo={() => setDialog('demo')}
          onInterim={() => interim ? change({}) : setDialog('interim')} />
        {final?.rank === 1 && <p>Hudba vítězů z YouTube není bez připojení dostupná.</p>}
      </section>}
      offlineTools={<>
        <button className="secondary-button" onClick={() => exportSheet(data, sheet)}>Uložit výsledky</button>
        <button className="secondary-button" onClick={() => input.current?.click()}>Vybrat složku zálohy</button>
        <input hidden type="file" multiple ref={el => { input.current = el; el?.setAttribute('webkitdirectory', ''); }}
          onChange={e => {
            const next = new Map<string, string>();
            for (const file of e.target.files ?? []) {
              const path = file.webkitRelativePath.split('/').slice(1).join('/');
              const index = data.paths.indexOf(path);
              if (index >= 0 && data.media[index]?.size === file.size) next.set(path, URL.createObjectURL(file));
            }
            e.target.value = '';
            if (!next.size) { setMessage('Vyberte rozbalenou složku zálohy obsahující podsložku media.'); return; }
            setFolder(next); setMessage('Načteno souborů ze složky zálohy: ' + next.size);
          }} />
      </>} />
    {dialog === 'scores' && <PortableScores data={data} sheet={sheet} onSave={setSheet} initialRound={current.roundId} onClose={() => setDialog(undefined)} />}
    {dialog === 'demo' && <DemoFinalePreview offline onClose={() => setDialog(undefined)} />}
    {dialog === 'interim' && <InterimResultsPreview rows={results.rows} missing={results.missing}
      disabled={!sheet.entries.some(e => e.halfPoints !== null)} onClose={() => setDialog(undefined)} onPublish={publish} />}
    {dialog === 'incomplete' && <FinaleReadinessDialog eventId={data.eventId} preview={results}
      onRetry={beginFinale} onScoring={scoring} onPreview={() => setDialog('demo')} onClose={() => setDialog(undefined)} />}
  </OfflineMediaContext.Provider>;
}

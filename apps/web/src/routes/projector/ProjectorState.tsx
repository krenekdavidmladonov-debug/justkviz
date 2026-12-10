import type { MediaDiagnosticSignal, MediaDiagnosticTarget } from '../../features/presentation/mediaDiagnostics';
import { Brand } from '../../ui/Brand';
import { ShowModeRenderer } from '../../features/show-mode/ShowModeRenderer';
import type { PublicLiveState } from '../../features/live/types';
import { SlideRenderer } from '../../features/presentation/SlideRenderer';
import { ProjectorWelcome } from '../../features/presentation/ProjectorWelcome';
import type { LocalMediaTiming } from '../../features/presentation/mediaTiming';

export function ProjectorMessage({ title, text, quizTitle, error = false }: {
  readonly title: string; readonly text?: string; readonly quizTitle?: string; readonly error?: boolean;
}) {
  return (
    <article className={`projector-message-canvas${error ? ' is-error' : ''}`}>
      <div><p className="slide-kicker">{quizTitle ?? <Brand />}</p><h1>{title}</h1>{text && <p>{text}</p>}</div>
    </article>
  );
}

export function ProjectorState({ state, liveEventsEnabled = true, onMediaFinished, onMediaPlaybackState, onMediaDiagnostic, onMediaTiming }: {
  readonly liveEventsEnabled?: boolean;
  readonly state: PublicLiveState;
  readonly onMediaFinished: (generation: number) => void;
  readonly onMediaPlaybackState: (generation: number, state: 'ready' | 'playing' | 'error') => void;
  readonly onMediaDiagnostic: (target: MediaDiagnosticTarget, reason: MediaDiagnosticSignal) => void;
  readonly onMediaTiming?: ((target: MediaDiagnosticTarget, stage: LocalMediaTiming) => void) | undefined;
}) {
  if (state.status === 'waiting') return <ProjectorWelcome quizTitle={state.quizTitle} />;
  if (state.status === 'ended') return <ProjectorMessage quizTitle={state.quizTitle} title="Kvíz skončil" text="Děkujeme za účast." />;
  return (
    <ShowModeRenderer state={state} projector>
    <SlideRenderer
      liveEventsEnabled={liveEventsEnabled}
      mediaSessionId={state.sessionId}
      quizTitle={state.quizTitle}
      mode={state.renderMode}
      mediaCommand={state.mediaCommand}
      mediaPlaybackState={state.mediaPlaybackState}
      mediaGeneration={state.mediaGeneration}
      introGeneration={state.introGeneration}
      onMediaFinished={onMediaFinished}
      onMediaPlaybackState={(generation, playbackState) => onMediaPlaybackState(generation, playbackState)}
      onMediaDiagnostic={onMediaDiagnostic}
      onMediaTiming={onMediaTiming}
      slide={{
        ...(state.mediaPlaybackMode === undefined ? {} : { mediaPlaybackMode: state.mediaPlaybackMode }),
        ...(state.design === undefined ? {} : { design: state.design }),
        ...(state.roundNumber === undefined ? {} : { roundNumber: state.roundNumber }),
        ...(state.roundTitle === undefined ? {} : { roundTitle: state.roundTitle }),
        kind: state.slideKind ?? 'legacy', title: state.title ?? '', text: state.text ?? '',
        options: state.options, media: state.media, presentation: state.presentation,
        ...(state.questionNumber === undefined ? {} : { questionNumber: state.questionNumber }),
        ...(state.questionCount === undefined ? {} : { questionCount: state.questionCount }),
        ...(state.backgroundImage === undefined ? {} : { backgroundImage: state.backgroundImage }),
        ...(state.questionImage === undefined ? {} : { questionImage: state.questionImage }),
        ...(state.imageLayout === undefined ? {} : { imageLayout: state.imageLayout }),
        ...(state.answerExplanation === undefined ? {} : { answerExplanation: state.answerExplanation }),
        ...(state.answerImage === undefined ? {} : { answerImage: state.answerImage }),
        ...(state.mediaSource === undefined ? {} : { mediaSource: state.mediaSource }),
        ...(state.backgroundOverlay === undefined ? {} : { backgroundOverlay: state.backgroundOverlay }),
        ...(state.clipStartSeconds === undefined ? {} : { clipStartSeconds: state.clipStartSeconds }),
        ...(state.clipEndSeconds === undefined ? {} : { clipEndSeconds: state.clipEndSeconds }),
        ...(state.revealedAnswer === undefined ? {} : { revealedAnswer: state.revealedAnswer }),
      }}
    />
    </ShowModeRenderer>
  );
}

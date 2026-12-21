import { ProjectorMessage, ProjectorState } from './ProjectorState';
import { usePublicMediaPrefetch } from '../../features/media/usePrivateMediaPrefetch';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';

import {
  broadcastMediaDiagnostic,
  broadcastPlaybackState,
  openProjectorChannel,
  type ProjectorChannel,
} from '../../features/live/projectorChannel';
import { observeListenFailure, restartProjectorNetwork } from '../../services/firebase/firestore';
import { readPublicLiveStateFromServer, subscribePublicLiveState } from '../../features/live/liveRepository';
import { latencyEnabled, latencyNow, openLatencyChannel } from '../../features/live/liveLatency';
import { projectorFullscreenFailureMessage, requestProjectorFullscreen } from '../../features/live/projectorWindow';
import type { PublicLiveState } from '../../features/live/types';
import type { LocalMediaTiming } from '../../features/presentation/mediaTiming';
import type { MediaDiagnosticTarget } from '../../features/presentation/mediaDiagnostics';
import { LocalProjectorMediaContext } from '../../features/media/LocalProjectorMediaContext';

export function ProjectorPage() {
  const { sessionId } = useParams<{ sessionId: string }>();
  const measure = latencyEnabled(useLocation().search);
  const [view, setView] = useState<PublicLiveState | 'loading' | 'offline' | null>('loading');
  const state = typeof view === 'string' ? null : view;
  usePublicMediaPrefetch(sessionId, state?.upcomingImages ?? [], state?.status === 'active');
  const [fullscreenNotice, setFullscreenNotice] = useState<string | null>(null);
  const channelRef = useRef<ProjectorChannel | undefined>(undefined);
  const latencyChannel = useRef<BroadcastChannel | undefined>(undefined);
  const observer = useRef('');
  const accepted = useRef<PublicLiveState | null>(null);

  const emit = useCallback((value: PublicLiveState, stage: 'snapshot' | 'frame' | LocalMediaTiming, target?: MediaDiagnosticTarget) => {
    try {
      latencyChannel.current?.postMessage({
        observer: observer.current, revision: value.revision, generation: value.mediaGeneration,
        stage, at: latencyNow(), ...(target ? { target } : {}),
      });
    } catch { /* Diagnostics cannot interrupt display or playback. */ }
  }, []);

  useEffect(() => {
    if (!measure || !sessionId) return;
    const channel = openLatencyChannel(sessionId);
    latencyChannel.current = channel;
    observer.current = Math.random().toString(36).slice(2);
    return () => { latencyChannel.current = undefined; channel?.close(); };
  }, [measure, sessionId]);

  useEffect(() => {
    if (!sessionId) return;
    let generation = 0, lastRevision = -1;
    setView('loading');
    const channel = openProjectorChannel(sessionId);
    channelRef.current = channel;
    // Inbound channel payloads never authorize presentation, including results.
    // The channel remains available for outbound player lifecycle and media observations.
    let timer: number | undefined;
    const clear = () => {
      window.clearTimeout(timer);
      accepted.current = null;
      setView('offline');
    };
    let unsubscribe: (() => void) | undefined;
    const accept = (value: PublicLiveState | null) => {
      if (!navigator.onLine || (value && (value.sessionId !== sessionId || value.revision < lastRevision))) return;
      const isNew = value && value.revision > lastRevision;
      if (value) lastRevision = value.revision;
      transport?.reset();
      window.clearTimeout(timer);
      if (value && value.status !== 'ended') timer = window.setTimeout(connect, 8_000);
      if (value && value.revision === accepted.current?.revision) return;
      accepted.current = value;
      if (isNew && latencyChannel.current) emit(value, 'snapshot');
      setView(value);
    };
    const detach = () => {
      window.clearTimeout(timer);
      unsubscribe?.(); unsubscribe = undefined;
      return ++generation;
    };
    const disconnect = () => { detach(); clear(); };
    let restarting: Promise<void> | undefined;
    const subscribe = async () => {
      const current = detach();
      const show = (value: PublicLiveState | null) => { if (current === generation) accept(value); };
      const failed = () => { if (current === generation) clear(); };
      try {
        if (restarting) await restarting;
        if (current !== generation || !navigator.onLine) return;
        // A second get on a live target can reuse its last snapshot. Reattach after
        // quiet periods and allow the server time to confirm an unchanged slide.
        const renewing = accepted.current !== null;
        if (renewing) timer = window.setTimeout(restart, 3_000);
        else await readPublicLiveStateFromServer(sessionId).then(show, failed);
        // Keep listening after a failed read, even without a browser online event.
        if (current === generation && navigator.onLine) unsubscribe = subscribePublicLiveState(sessionId, show, failed, renewing);
      } catch { failed(); }
    };
    const connect = () => { void subscribe(); };
    const restart = () => {
      if (!accepted.current || !navigator.onLine || restarting) return;
      disconnect();
      restarting = restartProjectorNetwork().finally(() => { restarting = undefined; });
      connect();
    };
    const transport = observeListenFailure(restart);
    window.addEventListener('offline', disconnect);
    window.addEventListener('online', connect);
    if (navigator.onLine) connect(); else clear();
    return () => {
      detach();
      transport?.stop();
      window.removeEventListener('offline', disconnect);
      window.removeEventListener('online', connect);
      channel?.close(); channelRef.current = undefined;
      accepted.current = null;
    };
  }, [sessionId, emit]);

  const frameRevision = state?.revision;
  const frameSession = state?.sessionId;
  useEffect(() => {
    if (!measure || frameRevision === undefined || frameSession !== sessionId) return;
    // rAF callbacks run before paint; two frames leave a rendering opportunity in between.
    let second = 0;
    const first = requestAnimationFrame(() => {
      second = requestAnimationFrame(() => {
        const current = accepted.current;
        if (current?.sessionId === frameSession && current?.revision === frameRevision && document.visibilityState === 'visible') emit(current, 'frame');
      });
    });
    return () => { cancelAnimationFrame(first); cancelAnimationFrame(second); };
  }, [frameRevision, frameSession, measure, sessionId, emit]);

  const enterFullscreen = useCallback(async () => {
    const opened = await requestProjectorFullscreen();
    setFullscreenNotice(opened ? null : projectorFullscreenFailureMessage);
  }, []);

  useEffect(() => {
    const keyboard = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === 'f' && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        void enterFullscreen();
      }
    };
    window.addEventListener('keydown', keyboard);
    return () => window.removeEventListener('keydown', keyboard);
  }, [enterFullscreen]);

  let content;
  if (!sessionId) content = <ProjectorMessage title="Chybí session ID" text="Otevřete odkaz vytvořený v moderátorském panelu." />;
  else if (view === 'loading' || (state !== null && state.sessionId !== sessionId)) content = <ProjectorMessage title="Načítám projektor…" />;
  else if (view === 'offline') content = <ProjectorMessage error title="Projektor není připojen" text="Projektor není připojen; čeká na aktuální serverový stav." />;
  else if (!state) content = <ProjectorMessage title="Session nenalezena" text="Zkontrolujte adresu projektoru." />;
  else content = (
    <LocalProjectorMediaContext.Provider value={state}>
    <ProjectorState
      state={state}
      onMediaFinished={(generation) => broadcastPlaybackState(channelRef.current, state.sessionId, generation, 'finished')}
      onMediaPlaybackState={(generation, playbackState) => broadcastPlaybackState(
        channelRef.current, state.sessionId, generation, playbackState,
      )}
      onMediaDiagnostic={(target, reason) => broadcastMediaDiagnostic(
        channelRef.current, state.sessionId, state.mediaGeneration, target, reason,
      )}
      onMediaTiming={measure ? (target, stage) => {
        const current = accepted.current;
        if (current?.sessionId === state.sessionId && current.mediaGeneration === state.mediaGeneration
          && (current.revision === state.revision || target === 'audio' || target === 'video')) emit(current, stage, target);
      } : undefined}
    />
    </LocalProjectorMediaContext.Provider>
  );

  return (
    <main className="projector-shell">
      <div className="projector-viewport">{content}</div>
      {fullscreenNotice && <p className="projector-fullscreen-notice" role="status">{fullscreenNotice}</p>}
      <button className="projector-fullscreen-button" onClick={() => void enterFullscreen()} title="Celá obrazovka (F)">Celá obrazovka · F</button>
    </main>
  );
}

import { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { ProjectorState } from '../../routes/projector/ProjectorState';
import { OfflineMediaContext, type OfflineMediaResolver } from '../media/OfflineMediaContext';
import { projectorPopupBlockedMessage, requestProjectorFullscreen } from '../live/projectorWindow';
import type { PublicLiveState } from '../live/types';
import { offlineProjectionReferences } from './offlineProjection';
import { reference, type Archive } from './portableModel';

type FileMap = Record<string, { url: string; kind: 'image' | 'audio' | 'video' }>;
type Frame = { state: PublicLiveState; files: FileMap; epoch: string };
export type Playback = 'playing' | 'ready' | 'finished' | 'error';

export function localFiles(data: Archive, folder: Map<string, string>) {
  const files: FileMap = {};
  for (const { index, kind } of data.media) {
    const path = data.paths[index];
    if (!path || !/^media\/\d+\.[a-z0-9]+$/u.test(path)) continue;
    files[reference(data, [index], index)!] = { kind, url: folder.get(path) ?? path };
  }
  return files;
}
export function resolver(files: FileMap, epoch: string): OfflineMediaResolver {
  return { epoch, localFile: ref => files[ref]!, resolve: () => Promise.reject(Error('Soubor chybí v záloze.')) };
}

function Screen({ frame: { state, files, epoch }, port }: { frame: Frame; port: MessagePort }) {
  const [notice, setNotice] = useState('');
  async function fullscreen() {
    setNotice(await requestProjectorFullscreen() ? '' : 'Celou obrazovku zapnete klávesou F11.');
  }
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key.toLowerCase() === 'f') void fullscreen(); };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  }, []);
  return <OfflineMediaContext.Provider value={resolver(files, epoch)}>
    <main className="projector-shell">
      <div className="projector-viewport"><ProjectorState state={state} liveEventsEnabled={false}
        onMediaFinished={generation => port.postMessage({ generation, status: 'finished' })}
        onMediaPlaybackState={(generation, status) => port.postMessage({ generation, status })}
        onMediaDiagnostic={() => undefined} /></div>
      {notice && <p className="projector-fullscreen-notice" role="status">{notice}</p>}
      <button className="projector-fullscreen-button" onClick={() => void fullscreen()} title="Celá obrazovka (F)">Celá obrazovka · F</button>
    </main>
  </OfflineMediaContext.Provider>;
}

type ProjectorWindow = Window & { justkvizPort?: MessagePort };
export function startScreen(root: HTMLElement) {
  const port = (window as ProjectorWindow).justkvizPort!;
  const ui = createRoot(root);
  port.onmessage = ({ data }: MessageEvent<Frame>) => ui.render(<Screen frame={data} port={port} />);
}

export function openScreen(report: (generation: number, status: Playback) => void) {
  const popup: ProjectorWindow | null = window.open('', '_blank', 'popup=yes');
  if (!popup) throw Error(projectorPopupBlockedMessage);
  popup.opener = null;
  const { port1, port2 } = new MessageChannel();
  // Install a private channel in the new blank document before running the same
  // bundle. Never navigate it to the private file or copy the operator DOM.
  popup.justkvizPort = port2;
  const doc = popup.document;
  doc.documentElement.lang = 'cs';
  doc.documentElement.dataset.theme = 'dark';
  doc.title = 'JustKvíz · Projektor';
  for (const node of document.head.querySelectorAll('meta, style')) doc.head.append(doc.importNode(node, true));
  const root = doc.createElement('div'); root.id = 'root'; doc.body.append(root);
  const script = doc.createElement('script');
  script.textContent = document.getElementById('player')!.textContent;
  doc.body.append(script);
  port1.onmessage = ({ data }: MessageEvent<{ generation: number; status: Playback }>) => {
    if (Number.isSafeInteger(data?.generation) && ['ready', 'playing', 'finished', 'error'].includes(data.status)) {
      report(data.generation, data.status);
    }
  };
  return { popup, close() { port1.close(); popup.close(); },
    publish(state: PublicLiveState, files: FileMap, epoch: string) {
      const backdrop = state.interimBackdrop;
      const refs = new Set([...offlineProjectionReferences(state), backdrop?.questionImage, backdrop?.backgroundImage,
        backdrop?.design?.backgroundImage, backdrop?.design?.logoImage, state.design?.logoImage]);
      port1.postMessage({ state, epoch, files: Object.fromEntries(Object.entries(files).filter(([ref]) => refs.has(ref))) });
    } };
}

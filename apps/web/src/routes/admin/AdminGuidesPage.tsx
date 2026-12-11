import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { getBlob, ref } from 'firebase/storage';
import { useAuth } from '../../auth/AuthProvider';
import { getFirebaseServices } from '../../services/firebase/client';
import { chapters, model, startHere, states, tiles, videos, type VideoId } from './guides/guideContent';
import { recordings } from './guides/guideTiming';
import '../../styles/admin-guides.css';

function duration(id: VideoId) {
  const seconds = Math.round(recordings[id].samples / 48000);
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}

function fetchGuide(file: `${VideoId}.mp4` | `${VideoId}.vtt` | 'justkviz-prirucka.pdf') {
  return getBlob(ref(getFirebaseServices().storage, 'navody/' + file));
}

function Manual() {
  const button = useRef<HTMLButtonElement>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(false);

  async function download() {
    setLoading(true);
    setError(false);
    try {
      const file = 'justkviz-prirucka.pdf';
      const blob = await fetchGuide(file);
      if (!button.current) return;
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = file;
      try {
        link.click();
      } finally {
        window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
      }
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }

  return <div>
    <button type="button" ref={button} className="secondary-button" disabled={loading} onClick={() => void download()}>
      {loading ? 'Stahuji PDF…' : 'Stáhnout příručku s tahákem · PDF'}
    </button>
    {error && <p role="status">PDF se nepodařilo stáhnout. Ověřte připojení a přístup.</p>}
  </div>;
}

function Player({ id, title, close }: { id: VideoId; title: string; close: () => void }) {
  const player = useRef<HTMLVideoElement>(null);
  const [url, setUrl] = useState('');
  const [captions, setCaptions] = useState('');
  const [captionError, setCaptionError] = useState(false);
  const [message, setMessage] = useState('Načítám video…');

  useEffect(() => {
    const video = player.current!;
    let disposed = false;
    let localUrl = '';
    let captionUrl = '';
    async function loadCaptions() {
      try {
        const blob = await fetchGuide(`${id}.vtt`);
        if (disposed) return;
        captionUrl = URL.createObjectURL(blob);
        setCaptions(captionUrl);
      } catch {
        if (!disposed) setCaptionError(true);
      }
    }
    async function play() {
      try {
        const blob = await fetchGuide(`${id}.mp4`);
        if (disposed) return;
        localUrl = URL.createObjectURL(blob);
        video.src = localUrl;
        setUrl(localUrl);
        video.scrollIntoView({ block: 'center' });
        await video.play();
        if (!disposed) setMessage('');
      } catch (error) {
        if (!disposed) setMessage(error instanceof DOMException && error.name === 'NotAllowedError'
          ? 'Spusťte video tlačítkem v přehrávači.'
          : 'Video se nepodařilo načíst. Zkontrolujte připojení a přístup. Kroky i PDF můžete použít samostatně.');
      }
    }
    // Defer the download until the player is still mounted on the next frame.
    const frame = requestAnimationFrame(() => {
      void loadCaptions();
      void play();
    });
    return () => {
      cancelAnimationFrame(frame);
      disposed = true;
      video.pause();
      video.removeAttribute('src');
      video.load();
      if (localUrl) URL.revokeObjectURL(localUrl);
      if (captionUrl) URL.revokeObjectURL(captionUrl);
    };
  }, [id]);

  return <div className="guide-player">
    <video ref={player} playsInline controls preload="none" poster={`/navody/${id}.jpg`} aria-label={title}>
      {captions && <track kind="captions" src={captions} srcLang="cs" label="Česky" />}
    </video>
    {captionError && <p role="status">Titulky se nepodařilo načíst.</p>}
    {message && <p role="status">{message}</p>}
    <div className="guide-controls">
      <button type="button" className="secondary-button" onClick={close}>Zavřít video</button>
      {url && <a className="secondary-link" href={url} download={id + '.mp4'}>Stáhnout MP4</a>}
      {captions && <a className="secondary-link" href={captions} download={id + '.vtt'}>Stáhnout titulky</a>}
    </div>
  </div>;
}

export function AdminGuidesPage() {
  const { hash, key } = useLocation();
  const { can, currentUser } = useAuth();
  const allowed = can('event.read') || can('quiz.read');
  const [active, setActive] = useState<VideoId>();

  useEffect(() => {
    const target = videos.find(v => '#' + v.id === hash);
    if (target) {
      setActive(id => id === target.id ? id : undefined);
      const frame = requestAnimationFrame(() => document.getElementById(target.id)?.scrollIntoView());
      return () => cancelAnimationFrame(frame);
    }
  }, [hash, key]);

  return <article className="admin-guides">
    <div className="guide-controls">
      <h1>Návody</h1>
      {allowed && <Manual key={currentUser?.uid} />}
    </div>
    <h2>Kde jsem?</h2>
    <nav className="guide-tiles" aria-label="Kde jsem?">
      {tiles.map(([label, ids]) => <section key={label}>
        <h3>{label}</h3>
        {videos.filter(v => ids.some(id => id === v.id)).map(v =>
          <Link key={v.id} to={`#${v.id}`}>{v.id.slice(0, 2)} · {v.title}</Link>)}
      </section>)}
    </nav>
    {videos.map(v => {
      const next = videos.find(item => item.id === v.next)!;
      const playing = allowed && active === v.id;
      const poster = <img loading="lazy" src={`/navody/${v.id}.jpg`} alt="" width="960" height="540" />;
      return <section className="guide-card" id={v.id} key={v.id}>
        <div className={playing ? undefined : 'guide-preview'}>
          {!playing && (allowed
            ? <button className="guide-play" type="button" aria-label={`Přehrát video – ${v.title}`} onClick={() => setActive(v.id)}>
              {poster}<span>▶ Přehrát</span>
            </button>
            : poster)}
          <div>
            <strong className="guide-number">VIDEO {v.id.slice(0, 2)} · {duration(v.id)}</strong>
            <h2>{v.title}</h2>
            <p>{v.summary}</p>
          </div>
        </div>
        {playing && <Player key={currentUser?.uid} id={v.id} title={v.title} close={() => setActive(undefined)} />}
        {v.id === videos[0].id && <details className="guide-chapter">
          <summary>0 · Odkud se hraje?</summary>
          <div className="guide-body">
            <dl>{model.map(([name, text]) => <div key={name}><dt>{name}</dt><dd>{text}</dd></div>)}</dl>
            <p className="guide-tip">{startHere}</p>
            <h3>Stavy akce</h3>
            <dl>{states.map(([name, text]) => <div key={name}><dt>{name}</dt><dd>{text}</dd></div>)}</dl>
          </div>
        </details>}
        {chapters.filter(ch => v.chapterIds.some(id => id === ch.id)).map(ch =>
          <details className="guide-chapter" key={ch.id} data-chapter={ch.id}>
            <summary>{ch.letter} · {ch.title}</summary>
            <div className="guide-body">
              <strong>{ch.when}</strong>
              <p className={ch.id === 'offline' ? 'guide-tip' : undefined}>{ch.intro}</p>
              <ol>{ch.steps.map(({ kde, tlačítko, výsledek }, i) => <li key={i}>
                <small>{kde}</small><strong>{tlačítko}</strong>{výsledek}
              </li>)}</ol>
              <h3>Když to nejde</h3>
              {ch.problems.map(({ hláška, řešení }) => <p key={hláška}><strong>„{hláška}“</strong><br />{řešení}</p>)}
            </div>
          </details>)}
        <Link className="guide-next" to={`#${next.id}`}>Co dál? {next.id.slice(0, 2)} · {next.title} →</Link>
      </section>;
    })}
  </article>;
}

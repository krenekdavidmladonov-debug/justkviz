import { useEventClock } from '../../features/events/useEventClock';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLoaderData, useLocation, useParams } from 'react-router-dom';

import type { RegistrationFormValues } from '../../features/events/registrationApi';
import { getPublicEvent, type loadPublicEvent } from '../../features/events/publicEventRead';
import { eventCountdown, eventDateLabel, registrationPresentation } from '../../features/events/eventPresentation';
import type { PublicEventRecord, RegistrationMutationResponse } from '../../features/events/types';
import { RegistrationForm, type RegistrationDraftValues } from '../../features/registrations/RegistrationForm';
import { EventCapacity, EventDateTile, EventPrice, registrationExplanation } from './PublicEventElements';
import type { PublicEventResults } from '../../features/events/publicEventResults';
import { CompletedPublicEvent } from './CompletedPublicEvent';
import './public-events.css';

const EMPTY: RegistrationDraftValues = { teamName: '', memberCount: 2, contactEmail: '' };

type InitialEvent = Awaited<ReturnType<typeof loadPublicEvent>>;

export function PublicEventRoute() {
  const initial = useLoaderData<typeof loadPublicEvent>();
  return <PublicEventPage initial={initial} />;
}

export function PublicEventPage({ initial }: { readonly initial?: InitialEvent }) {
  const { eventId } = useParams<{ eventId: string }>();
  return <PublicEventRegistration key={eventId} eventId={eventId} initial={initial} />;
}

function PublicEventRegistration({ eventId, initial }: { readonly eventId: string | undefined; readonly initial?: InitialEvent }) {
  const { hash } = useLocation();
  const [completed, setCompleted] = useState<PublicEventResults | null>(null);
  const [event, setEvent] = useState<PublicEventRecord | null>(null);
  const [values, setValues] = useState(EMPTY);
  const [created, setCreated] = useState<RegistrationMutationResponse | null>(null);
  const [loadState, setLoadState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const [pending, setPending] = useState(false);
  const [now] = useEventClock();
  const inFlight = useRef(false);
  const loadVersion = useRef(0);
  const [retry, setRetry] = useState<{ key: string; values: RegistrationFormValues } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async (prefetched?: InitialEvent) => {
    if (!eventId) return;
    const version = ++loadVersion.current;
    setLoadState('loading'); setEvent(null); setCompleted(null);
    try {
      if (prefetched?.failed) throw new Error('Akci se nepodařilo načíst.');
      const nextEvent = prefetched ? prefetched.event : await getPublicEvent(eventId);
      if (version !== loadVersion.current) return;
      if (!nextEvent || nextEvent.lifecycleStatus === 'completed') {
        const { getPublicEventResults } = await import('../../features/events/publicEventResults');
        const results = await getPublicEventResults(eventId);
        if (version !== loadVersion.current) return;
        setCompleted(results);
      }
      setEvent(nextEvent);
      if (nextEvent) setValues(current => current === EMPTY ? { ...EMPTY, memberCount: nextEvent.teamSizeMin } : current);
      setLoadState('ready');
    } catch { if (version === loadVersion.current) setLoadState('failed'); }
  }, [eventId]);
  useEffect(() => { void load(initial); return () => { loadVersion.current++; }; }, [load, initial]);

  useEffect(() => {
    if (!event) return;
    const previousTitle = document.title;
    const title = event.startsAt ? event.title + ' – ' + eventDateLabel(event, false) : event.title;
    document.title = title;
    return () => {
      if (document.title === title) document.title = previousTitle;
    };
  }, [event]);

  useEffect(() => {
    if (loadState === 'ready' && hash === '#prihlaseni') document.getElementById('prihlaseni')?.scrollIntoView({ block: 'start' });
  }, [hash, loadState]);

  if (loadState === 'loading') return <section className="public-event-detail"><div className="event-public-state" role="status">Načítám akci…</div></section>;
  if (completed) return <CompletedPublicEvent result={completed} />;
  if (!event) return <section className="public-event-detail"><div className="event-public-state"><h1>Akce není dostupná</h1>{loadState === 'failed' && <><p role="alert">Akci se nepodařilo načíst.</p><button className="secondary-button" type="button" onClick={() => void load()}>Načíst znovu</button></>}<Link className="back-link" to="/">← Zpět na akce</Link></div></section>;
  const registration = registrationPresentation(event, now);
  // A receipt can still be recovered after closing time. Only replay the original request.
  const showForm = registration.canRegister || retry !== null || pending;
  const managementPath = created?.managementToken
    ? `/events/${event.id}/registration/manage#registration=${encodeURIComponent(created.registrationId)}&token=${encodeURIComponent(created.managementToken)}`
    : '';
  const submit = async (submittedValues: RegistrationFormValues) => {
    if (inFlight.current || (!retry && !registrationPresentation(event).canRegister)) return;
    inFlight.current = true;
    const version = loadVersion.current;
    setPending(true); setError(null);
    let attempt = retry;
    let describeError: (reason: unknown) => string = () => 'Přihlášení se nepodařilo. Zkuste to znovu.';
    try {
      const api = await import('../../features/events/registrationApi');
      describeError = api.registrationActionError;
      attempt ??= { key: api.newRegistrationRetryKey(), values: submittedValues };
      const result = await api.createEventRegistration(event.id, attempt.values, attempt.key);
      // The keyed event owns the receipt even when its loader refreshes mid-submit.
      setRetry(null);
      setCreated(result);
      if (version !== loadVersion.current) return;
      const refreshed = await getPublicEvent(event.id).catch(() => null);
      if (version === loadVersion.current && refreshed) setEvent(refreshed);
    } catch (reason) {
      const code = reason && typeof reason === 'object' && 'code' in reason ? reason.code : undefined;
      // The server can recover a lost confirmation only with the same key and payload.
      const uncertain = attempt && (typeof code !== 'string' || ['functions/unavailable', 'functions/deadline-exceeded',
        'functions/internal', 'functions/unknown', 'functions/cancelled'].includes(code));
      setRetry(uncertain ? attempt : null);
      setError(uncertain
        ? describeError(reason) + ' Ověřte přihlášení se stejnými údaji.'
        : describeError(reason));
    } finally { inFlight.current = false; setPending(false); }
  };
  return <article className="public-event-detail">
    <Link className="back-link" to="/">← Zpět na akce</Link>
    <header className="public-event-detail-hero"><div className="public-event-detail-heading"><EventDateTile event={event} /><div><p className="eyebrow">JustKvíz / {eventCountdown(event, now)}</p><h1>{event.title}</h1></div></div><div className="public-event-detail-meta"><p><span className="public-event-kicker">Kdy se potkáme</span><strong>{eventDateLabel(event)}</strong></p><p><span className="public-event-kicker">Kde hrajeme</span><strong>{event.venueName || 'Místo bude upřesněno'}</strong>{event.publicLocation && <span>{event.publicLocation}</span>}</p></div>{event.description && <p className="public-event-description">{event.description}</p>}</header>
    <div className="public-event-detail-grid">
      <section className="public-event-panel registration-summary" aria-label={event.pricing?.hidden ? 'Kapacita akce' : 'Cena a kapacita akce'}><EventPrice event={event} /><EventCapacity event={event} /></section>
    {created ? <section id="prihlaseni" className="public-event-panel registration-success" role="status"><span className="public-registration-badge status-open">{created.status === 'cancelled' ? 'Registrace zrušena' : 'Tým je přihlášený'}</span><h2>{created.status === 'cancelled' ? 'Registrace je zrušená' : 'Děkujeme, tým byl přihlášen.'}</h2><p><strong>{created.teamName}</strong> · {created.memberCount} lidí · {event.title}</p><p>{created.status === 'cancelled' ? 'Tým již není aktivně přihlášen. Odkaz zobrazí stav registrace.' : 'Tento odkaz si uschovejte. Umožňuje registraci upravit nebo zrušit.'}</p><Link className="public-event-cta" to={managementPath}>Spravovat registraci <span aria-hidden="true">↗</span></Link></section>
      : <section id="prihlaseni" className={`public-event-panel public-registration-panel registration-${registration.status}`} aria-labelledby="registration-title">
        <span className={`public-registration-badge status-${registration.status}`}>{registration.label}</span>
        <h2 id="registration-title">{registration.canRegister ? 'Přihlásit tým' : event.cancelled || event.lifecycleStatus === 'cancelled' ? 'Akce byla zrušena' : 'Přihlášení týmu'}</h2>
        <p>{registrationExplanation(event, now)}</p>
        {registration.canRegister && <p className="public-registration-note">Bez vytváření účtu. Stačí údaje o týmu a kontaktní e-mail.</p>}
        {error && <p className="round-editor-error" role="alert">{error}</p>}
        {showForm ? <>
          <RegistrationForm values={retry?.values ?? values} readOnly={!!retry} minimum={event.teamSizeMin}
            maximum={event.teamSizeMax} pending={pending} submitLabel={registration.canRegister ? 'Přihlásit tým' : 'Ověřit přihlášení'}
            onChange={setValues} onSubmit={(submittedValues) => void submit(submittedValues)} />
          <p className="public-registration-privacy">Kontaktní e-mail ani údaje o registraci se veřejně nezobrazují. Po přihlášení získáte soukromý odkaz pro její správu.</p>
        </> : <Link className="public-event-cta secondary" to="/">Prohlédnout další akce <span aria-hidden="true">↗</span></Link>}
      </section>}
    </div>
  </article>;
}

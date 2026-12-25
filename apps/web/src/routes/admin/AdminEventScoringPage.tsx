import { useEffect, useState } from 'react';
import { GuideLink } from '../../ui/GuideLink';
import { Link, useParams } from 'react-router-dom';
import { loadHistory, loadRounds, saveRoundScores, watchRoster, watchScores, watchScoringEvent } from '../../features/scoring/api';
import { emptyScore, type Score, type ScoreRound } from '../../features/scoring/model';
import { useScoreNavigation } from '../../features/scoring/useScoreNavigation';
import { RoundScoreForm } from '../../features/scoring/RoundScoreForm';
import { useAuth } from '../../auth/AuthProvider';
import '../../features/scoring/scoring.css';

export function AdminEventScoringPage() {
  const { eventId = '' } = useParams();
  return <AdminEventScoringEvent key={eventId} eventId={eventId} />;
}

function AdminEventScoringEvent({ eventId }: { readonly eventId: string }) {
  const { can } = useAuth();
  const [snapshotId, setSnapshotId] = useState<string | null>(null);
  const [liveSnapshotId, setLiveSnapshotId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [scoringEpoch, setScoringEpoch] = useState<number | null>(null);
  const [liveScoringEpoch, setLiveScoringEpoch] = useState(0);
  const [allowed, setAllowed] = useState(false);
  const [eventLoaded, setEventLoaded] = useState(false);
  const [rounds, setRounds] = useState<ScoreRound[]>([]);
  const [roundId, setRoundId] = useState('');
  const [teams, setTeams] = useState<{ id: string; name: string; accepted: boolean }[]>([]);
  const [scores, setScores] = useState<Record<string, Score>>({});
  const [scoresLoaded, setScoresLoaded] = useState(false);
  const [error, setError] = useState('');
  const { pending, setDirty, onPending, confirmRoundChange } = useScoreNavigation('Máte neuložené body. Opravdu odejít a zahodit změny?');
  useEffect(() => {
    const fail = () => setError('Aktuální data se nepodařilo načíst. Obnovte stránku; rozepsané body si nejprve zkontrolujte.');
    const stopEvent = watchScoringEvent(eventId, (id, canWrite, eventTitle = '', epoch = 0) => {
      setScoringEpoch(previous => previous ?? epoch); setLiveScoringEpoch(epoch);
      setTitle(eventTitle);
      setSnapshotId(previous => previous ?? id); setLiveSnapshotId(id); setAllowed(canWrite); setEventLoaded(true);
    }, fail);
    const stopTeams = watchRoster(eventId, setTeams, fail);
    const stopScores = watchScores(eventId, data => { setScores(data); setScoresLoaded(true); }, fail);
    return () => { stopEvent(); stopTeams(); stopScores(); };
  }, [eventId]);
  useEffect(() => {
    if (!snapshotId) return;
    let active = true;
    void loadRounds(snapshotId).then(data => { if (active) { setRounds(data); setRoundId(data[0]?.id ?? ''); } })
      .catch(() => { if (active) setError('Kola připraveného kvízu se nepodařilo načíst. Obnovte stránku.'); });
    return () => { active = false; };
  }, [snapshotId]);
  const round = rounds.find(item => item.id === roundId);
  const snapshotChanged = snapshotId !== liveSnapshotId;
  const scoringReset = scoringEpoch !== null && scoringEpoch !== liveScoringEpoch;
  return <article className="event-detail-page">
    <Link className="back-link" to={'/admin/events/' + eventId}>← Zpět na detail akce</Link>
    <header className="event-page-heading"><div><p className="eyebrow">Interní zápis</p><h1>Bodování</h1><GuideLink chapter="body" topic="Body a výsledky" /><p className="event-muted">{title}</p><p className="lead">Vyberte kolo, zapište body všem týmům a uložte celé kolo.</p></div></header>
    {!eventLoaded && !error && <p>Načítám bodování akce…</p>}
    {error && <p role="alert" className="round-editor-error">{error}</p>}
    {eventLoaded && !allowed && <p role="status">V tomto stavu akce nelze zapisovat body.</p>}
    {scoringReset && <p role="alert">Body akce byly smazány. Staré rozepsané body nelze uložit. Zkontrolujte je a obnovte stránku.</p>}
    {snapshotChanged && <p role="alert">Připravený kvíz akce se změnil. Zkontrolujte rozepsané hodnoty a obnovte stránku.</p>}
    {eventLoaded && !snapshotId && <p>Nejprve připravte kvíz v detailu akce.</p>}
    {snapshotId && <section className="event-section">
      <label className="form-field"><span>Kolo připraveného kvízu</span><select value={roundId} disabled={pending} onChange={event => {
        if (confirmRoundChange()) setRoundId(event.target.value);
      }}>{rounds.map(round => <option key={round.id} value={round.id}>{round.title}</option>)}</select></label>
      <p className="event-muted">Povoleny jsou půlbody, například 0; 2,5 nebo 2.5. Prázdné pole uložené body nemaže.</p>
      {!scoresLoaded ? <p>Načítám uložené body…</p> : roundId && <RoundScoreForm transport={{ save: saveRoundScores, history: loadHistory }}
        key={JSON.stringify([eventId, snapshotId, roundId])} eventId={eventId} snapshotId={snapshotId} scoringEpoch={scoringEpoch ?? 0} roundId={roundId} roundTitle={round?.title ?? 'Kolo'} questionCount={round?.questionCount}
        teams={teams} scores={Object.fromEntries(teams.map(team => [team.id, scores[JSON.stringify([team.id, roundId])] ?? emptyScore]))}
        disabled={!can('event.score') || !allowed || snapshotChanged || scoringReset || !!error} onDirty={setDirty} onPending={onPending}
      />}
      {scoresLoaded && !teams.some(team => team.accepted) && <p>Akce zatím nemá přijaté týmy.</p>}
    </section>}
  </article>;
}

import { expect, test } from 'vitest';
import { privateSlides, project, reference, standings, type Archive } from '../apps/web/src/features/offline/portableModel';
import { calculateCurrentResults } from '../functions/src/leaderboard/model';
import type { LiveControlState } from '../apps/web/src/features/live/types';

const data: Archive = {
  eventId: 'demo', exportId: 'e'.repeat(64), title: 'Zkouška', startsAt: 1, issuedAt: 1,
  rounds: [{ id: 'a', title: 'Kolo', position: 1 }],
  teams: Array.from({ length: 15 }, (_, i) => ({ id: String(i), name: 'Tým ' + i })),
  scores: [], cues: [], results: { interim: [], final: [] },
  paths: ['media/0.png', 'media/1.png', 'media/2.mp4'],
  media: [{ kind: 'image', index: 0, positions: [1] }, { kind: 'image', index: 1, positions: [1] },
    { kind: 'video', index: 2, positions: [1] }],
  slides: [{ position: 1, title: 'Otázka', kind: 'image', text: 'Obrázek', round: 'Kolo', roundId: 'a',
    design: {}, answerDesign: { accentColor: '#fff' }, presentation: {}, boundary: false,
    question: true, recap: false, options: [], note: 'tajná poznámka', answer: 'tajná odpověď', explanation: 'tajné vysvětlení',
    start: 0, end: null, prompt: [0], background: [], revealed: [1, 2],
    questionImage: 0, answerImage: 1, backdrop: 1, answerVideo: 2 }],
};
const session: LiveControlState = { sessionId: 'demo', quizId: 'demo', quizTitle: data.title, slideCount: 1,
  status: 'active', currentSlidePosition: 1, answerRevealed: false, presentationMode: 'slide', mediaCommand: 'idle',
  mediaPlaybackState: 'idle', mediaGeneration: 0, introGeneration: 0, revision: 0 };

test('portable projection only releases selected answers and requires a separate command for answer video', () => {
  const slides = privateSlides(data);
  const prompt = project(data, slides, session, []);
  expect(prompt.questionImage).toBe(reference(data, [0], 0));
  expect(JSON.stringify(prompt)).not.toMatch(/tajn|#fff|answerImage|moderatorNote|000001"|000002"/u);
  const reveal = { ...session, answerRevealed: true };
  const answer = project(data, slides, reveal, []);
  expect(answer.revealedAnswer).toBe('tajná odpověď');
  expect(answer.answerImage).toBe(reference(data, [1], 1));
  expect(answer.mediaSource).toBeUndefined();
  expect(JSON.stringify(answer)).not.toContain('poznámka');
  expect(project(data, slides, { ...reveal, mediaPlaybackMode: 'answer' }, []).mediaSource).toBe(reference(data, [2], 2));
  expect(project(data, slides, { ...reveal, presentationMode: 'recap', recapQuestionPosition: 42 }, []).answerRevealed).toBe(false);
  const table = project(data, slides, { ...reveal, interimResults: { versionId: 'x', roundNumber: 1, page: 0, pageCount: 3 } }, []);
  expect(JSON.stringify(table)).not.toMatch(/tajn|answerImage|000001"|000002"/u);
});

test('15 teams including tied ranks and partial totals agree with the online event service', () => {
  const teams = data.teams.map(t => ({ ...t, revision: 1 }));
  const scores = teams.map(({ id }, i) => ({ teamId: id, roundId: 'a', revision: 1, halfPoints: i < 13 ? Math.floor(i / 2) : null }));
  const online = calculateCurrentResults([...data.rounds], teams, scores);
  const offline = standings(data, scores);
  expect(offline.rows).toEqual(online.rows);
  expect(offline.ranks).toEqual(online.teamRanks);
  expect(offline.complete).toBe(false);
  expect(offline.missing).toEqual(online.missing);
});

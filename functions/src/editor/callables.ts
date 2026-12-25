import { buildSemanticQuizModel, questionRoundAtGap, generatedAgendaOptions, mapEditorSlide, mergeStoredDesign, normalizeSlideDesign, mergeStoredPrintTemplate } from '@filmovy-kviz/quiz-domain';
import { assertQuizAssets } from '../media/model.js';
import { isDeepStrictEqual } from 'node:util';
import '../admin.js';
import {
  FieldValue,
  getFirestore,
  Timestamp,
  type DocumentSnapshot,
  type Transaction,
} from 'firebase-admin/firestore';
import { HttpsError } from 'firebase-functions/v2/https';
import { type AccessRead, type AuthIdentity, accessActor, assertScope, membership, authorize, authorizeOperation, freshIdentity, securedOnCall, runAccessTransaction, grantCreatedResource, currentMembership } from '../access/authorization.js';
import { preserveHiddenFields, protectPrivateMedia, protectSlideFields } from '../access/editor-fields.js';
import { assertQuizActive } from '../quizzes/guards.js';
import { driveRuntimeSecrets } from '../drive/runtime.js';
import { verifyDriveAssets } from '../drive/media-read.js';
import { materializeQuizCopyAsset, verifyQuizCopyAssetPin, type QuizCopyStoragePin } from '../media/quiz-copy-storage.js';

import { starterSlides } from './starter.js';
import { QuizEditorError } from './errors.js';
import {
  applyKnownSlideUpdate,
  assertRevision,
  changedSlides,
  createSlideData,
  isQuestionKind,
  isRoundKind,
  questionTypeForKind,
  quizCreationIdentity,
  quizDuplicationIdentity,
  quizRevision,
  slideRoundId,
  assertSlideOrder,
  moveSlidesBefore,
  mergeStoredResultTemplates,
  validateExistingRoundHeaderTarget,
  type StoredEditorSlide,
} from './model.js';
import type { EditorQuizMutationResponse, EditorSlideKind } from './types.js';
import { applyPreflightRepair, requestedPreflightRepair } from './repair.js';
import { quizCopyAssetBinding, readQuizCopyMedia, rebindQuizCopyMedia, unavailableQuizCopyMedia } from './quiz-copy-media.js';
import {
  expectedRevision,
  isObject,
  requestedDirection,
  requestedSlideMove,
  requestedPosition,
  requestedRoundRemovalMode,
  requestedRoundTitle,
  requestedQuizCreation,
  requestedQuizDuplication,
  requestedSlide,
  requiredId,
  validateQuizMetadata,
} from './validation.js';

const db = getFirestore();
const callableOptions = { region: 'europe-west1', cors: true } as const;
const maximumSlideCount = 400;
const maximumQuizWriteCount = 475;

type AdminActor = ReturnType<typeof accessActor>;

interface QuizState {
  readonly quizRef: FirebaseFirestore.DocumentReference;
  readonly quiz: Record<string, unknown>;
  readonly revision: number;
  readonly slides: readonly StoredEditorSlide[];
}

type SlideWriteState = Pick<QuizState, 'quizRef' | 'revision' | 'slides'>;
interface QuizWriteOptions {
  precondition?: FirebaseFirestore.Precondition;
  editedQuestion?: string | null;
  rearranged?: boolean;
  rename?: { id: string; title: string };
}

function snapshotData(snapshot: DocumentSnapshot, location: string): Record<string, unknown> {
  const value: unknown = snapshot.data();
  if (!isObject(value)) throw new QuizEditorError('failed-precondition', `${location} is malformed.`);
  return value;
}

function requiredStoredCount(quiz: Record<string, unknown>, field: string): number {
  const value = quiz[field];
  if (!Number.isInteger(value) || (value as number) < 0) {
    throw new QuizEditorError('failed-precondition', 'Quiz counters are malformed.');
  }
  return value as number;
}

// Enough to validate order, regenerate the agenda and repair even unrelated derived questions.
const structureFields = [
  'position', 'kind', 'isQuestion', 'roundId', 'roundTitle', 'title', 'text', 'hidden', 'customRoundHeading',
  'automaticAgenda', 'generatedAgendaSlide', 'questionNumber', 'questionCount', 'design', 'options', 'media',
  'presentation', 'correctAnswer', 'moderatorNote', 'authoringStatus', 'answerMode',
];

async function loadQuizState(
  transaction: Transaction, quizId: string, revision: number, read: AccessRead, fields?: string[],
): Promise<QuizState> {
  const quizRef = db.collection('quizzes').doc(quizId);
  const root = await read(quizRef);
  if (!root.exists) throw new QuizEditorError('not-found', 'Quiz was not found.');
  const quiz = snapshotData(root, 'Quiz');
  assertRevision(quiz, revision);
  const stream = quizRef.collection('slides').orderBy('position').limit(maximumSlideCount + 1);
  const { docs } = await transaction.get(fields ? stream.select(...fields) : stream);
  if (docs.length !== requiredStoredCount(quiz, 'slideCount')) {
    throw new QuizEditorError('failed-precondition', 'Quiz slideCount does not match its ordered slides.');
  }
  if (docs.length > maximumSlideCount) throw new QuizEditorError('failed-precondition', 'Quiz is too large for one safe editor transaction.');
  const slides = docs.map(doc => ({ id: doc.id, data: snapshotData(doc, 'Quiz slide') }));
  assertSlideOrder(slides);
  return { quizRef, quiz, revision, slides };
}

function editQuiz<T>(quizId: string, revision: number, edit: (tx: Transaction, state: QuizState) => T | Promise<T>, fields?: string[]) {
  return runAccessTransaction(db, async (tx, read) => edit(tx, await loadQuizState(tx, quizId, revision, read, fields)));
}

function storedKind(slide: StoredEditorSlide): EditorSlideKind {
  const value = slide.data.kind;
  if (typeof value !== 'string') throw new QuizEditorError('failed-precondition', 'Quiz slide kind is malformed.');
  return value as EditorSlideKind;
}

function isAutomaticScreen(slide: StoredEditorSlide): boolean {
  return isStoredRoundHeader(slide) || (slideRoundId(slide) !== undefined && storedKind(slide) === 'recap')
    || slide.data.generatedAgendaSlide === true || slide.data.automaticAgenda === true;
}

function isStoredRoundHeader(slide: StoredEditorSlide): boolean {
  return isRoundKind(storedKind(slide))
    || (slideRoundId(slide) !== undefined && storedKind(slide) === 'intro' && slide.data.isQuestion !== true);
}

function requireSlide(slides: readonly StoredEditorSlide[], id: string, kind: 'slide' | 'question' = 'slide') {
  const index = slides.findIndex(slide => slide.id === id);
  const slide = slides[index];
  if (!slide || (kind === 'question' && slide.data.isQuestion !== true)) {
    throw new QuizEditorError('not-found', `Quiz ${kind} was not found.`);
  }
  return { index, slide };
}

function requireRound(slides: readonly StoredEditorSlide[], roundId: string, message = 'Quiz round was not found.') {
  const members = slides.filter(slide => slideRoundId(slide) === roundId);
  if (!members.length) throw new QuizEditorError('not-found', message);
  return members;
}

const questionsOf = (slides: readonly StoredEditorSlide[]) => slides.filter(slide => slide.data.isQuestion === true);

function stateCounts(slides: readonly StoredEditorSlide[], roundCount = slidesByRound(slides).size) {
  return { slideCount: slides.length, questionCount: questionsOf(slides).length, roundCount };
}

function currentQuizResponse(quizId: string, quiz: Record<string, unknown>): EditorQuizMutationResponse {
  return {
    quizId,
    revision: quizRevision(quiz),
    slideCount: requiredStoredCount(quiz, 'slideCount'),
    questionCount: requiredStoredCount(quiz, 'questionCount'),
    roundCount: requiredStoredCount(quiz, 'roundCount'),
  };
}

function updateQuizDetails(
  transaction: Transaction, state: QuizState, actor: AdminActor, changes: Record<string, unknown>, selectedSlideId?: string,
): EditorQuizMutationResponse {
  const revision = state.revision + 1;
  transaction.update(state.quizRef, { ...changes, revision, updatedAt: Timestamp.now(), updatedBy: actor.uid });
  return { quizId: state.quizRef.id, revision, ...stateCounts(state.slides), ...(selectedSlideId === undefined ? {} : { selectedSlideId }) };
}

function insertNativeRound(state: QuizState, index: number, roundId: string, title: string, content?: StoredEditorSlide) {
  const screens = state.quizRef.collection('slides');
  const empty = { text: '', moderatorNote: '', options: [], media: [], correctAnswer: '', presentation: {}, isQuestion: false };
  const basic = { ...empty, title, roundId };
  const header = { id: screens.doc().id, data: { ...basic, kind: 'round' } };
  const members: StoredEditorSlide[] = [header];
  if (content) members.push(content);
  if (content?.data.kind !== 'recap') members.push({ id: screens.doc().id, data: { ...basic, kind: 'recap' } });
  const stream = [...state.slides.slice(0, index), ...members, ...state.slides.slice(index)];
  if (!stream.some(slide => slide.data.kind === 'agenda')) {
    const firstContent = stream.findIndex(slide => slide.data.kind !== 'intro');
    stream.splice(firstContent, 0, { id: screens.doc().id, data: {
      ...empty, kind: 'agenda', title: 'Harmonogram', automaticAgenda: true, generatedAgendaSlide: true,
    } });
  }
  if (stream.length > maximumSlideCount) throw new QuizEditorError('failed-precondition', 'Quiz slide limit reached.');
  return { slides: stream, headerId: header.id };
}

function storedRoundDetails(members: readonly StoredEditorSlide[]) {
  const header = members.find(slide => isRoundKind(storedKind(slide))) ?? members.find(isStoredRoundHeader);
  const heading = typeof header?.data.title === 'string' ? header.data.title : undefined;
  if (heading?.trim() && header?.data.customRoundHeading !== true) return { header, title: heading };
  const hasTitle = (value: unknown): value is string => typeof value === 'string' && !!value.trim();
  const title = header?.data.roundTitle;
  return { header, title: hasTitle(title) ? title : members.map(slide => slide.data.roundTitle).find(hasTitle) ?? heading };
}

function slidesByRound(slides: readonly StoredEditorSlide[]) {
  const groups = new Map<string, StoredEditorSlide[]>();
  for (const slide of slides) {
    const roundId = slideRoundId(slide);
    if (roundId === undefined) continue;
    const group = groups.get(roundId);
    if (group) group.push(slide);
    else groups.set(roundId, [slide]);
  }
  return groups;
}

function prepareSlides(slides: readonly StoredEditorSlide[], rename?: QuizWriteOptions['rename']) {
  const positioned = slides.map(({ id, data }, index): StoredEditorSlide => ({ id, data: { ...data, position: index + 1 } }));
  const rounds = [...slidesByRound(positioned)].map(([roundId, group]) => {
    const questions = questionsOf(group);
    const { header, title } = storedRoundDetails(group);
    const renamed = rename?.id === roundId;
    const roundTitle = renamed ? rename.title : title;
    let number = 0;
    for (const slide of group) {
      const { data } = slide;
      if (roundTitle !== undefined) data.roundTitle = roundTitle;
      if (renamed && (isStoredRoundHeader(slide) || storedKind(slide) === 'recap')) {
        if (data.customRoundHeading === true || (data.title && data.title !== title)) data.customRoundHeading = true;
        else data.title = roundTitle;
      }
      if (data.isQuestion === true) {
        data.questionNumber = ++number;
        data.questionCount = questions.length;
      } else {
        delete data.questionNumber;
        delete data.questionCount;
      }
    }
    return { roundId, group, questions, header, renamed };
  });
  return { slides: positioned, rounds, counts: stateCounts(positioned, rounds.length) };
}

function inferRoundType(questions: readonly StoredEditorSlide[]) {
  if (questions.length && questions.every(slide => ['audio', 'music'].includes(String(slide.data.kind)))) return 'audio';
  if (questions.length && questions.every(slide => ['image', 'picture', 'photo'].includes(String(slide.data.kind)))) return 'picture';
  return 'classic';
}

const presentationFields = ['videoStart', 'videoEnd', 'audioTrigger', 'backgroundOverlay', 'answerOverlay', 'sourceQuestionNumber'];

async function writeDerivedState(
  transaction: Transaction, state: SlideWriteState, { rounds, slides }: ReturnType<typeof prepareSlides>,
  { editedQuestion, rename, rearranged }: QuizWriteOptions,
) {
  const remove = FieldValue.delete();
  const writes = new Map<FirebaseFirestore.DocumentReference, Record<string, unknown>>();
  const reads: FirebaseFirestore.DocumentReference[] = [];
  const storedRounds = slidesByRound(state.slides);
  for (const [index, { roundId, group, questions, header, renamed }] of rounds.entries()) {
    const roundPosition = index + 1;
    const existing = storedRounds.get(roundId);
    const round = state.quizRef.collection('rounds').doc(roundId);
    const original = editedQuestion || rename || rearranged ? existing : undefined;
    if (original?.length === group.length && original[0]?.data.position === group[0]?.data.position) reads.push(round);
    writes.set(round, {
      position: roundPosition,
      ...(existing ? {} : { type: inferRoundType(questions) }),
      slideCount: group.length,
      questionCount: questions.length,
      design: isObject(header?.data.design) ? normalizeSlideDesign(header.data.design) : remove,
      sourceSlideStart: group[0]?.data.position,
      sourceSlideEnd: group[group.length - 1]?.data.position,
      ...(header === undefined && existing && !renamed ? {} : {
        title: header?.data.roundTitle ?? header?.data.title ?? group[0]?.data.roundTitle ?? `${roundPosition}. kolo`,
      }),
    });

    // A transfer can change the number within a round without moving the slide in the quiz.
    const previous = original ? questionsOf(original) : [];
    questions.forEach((slide, index) => {
      const presentation = isObject(slide.data.presentation) ? slide.data.presentation : {};
      const field = (key: string, source = presentation) => Object.hasOwn(source, key) ? source[key] : remove;
      const ref = round.collection('questions').doc(slide.id);
      const prior = previous[index];
      if (prior?.id === slide.id && prior.data.position === slide.data.position && slide.id !== editedQuestion) reads.push(ref);
      writes.set(ref, {
        position: index + 1,
        prompt: typeof slide.data.text === 'string' && slide.data.text.length > 0
          ? slide.data.text
          : typeof slide.data.title === 'string' ? slide.data.title : '',
        type: questionTypeForKind(storedKind(slide)),
        sourceSlideId: slide.id,
        sourceSlidePosition: slide.data.position,
        options: Array.isArray(slide.data.options) ? slide.data.options : [],
        media: Array.isArray(slide.data.media) ? slide.data.media : [],
        ...Object.fromEntries(presentationFields.map(key => [key, field(key)])),
        correctAnswer: field('correctAnswer', slide.data),
        ...(slide.data.authoringStatus === undefined ? {} : { authoringStatus: slide.data.authoringStatus }),
        ...(slide.data.answerMode === undefined ? {} : { answerMode: slide.data.answerMode }),
        moderatorNote: field('moderatorNote', slide.data),
      });
    });
  }
  if (slides.length + writes.size + 3 > maximumQuizWriteCount) {
    throw new QuizEditorError('failed-precondition', 'Quiz is too large for one safe editor transaction.');
  }
  // An unchanged source slide can still have a missing or incomplete derived record.
  const docs = reads.length ? await transaction.getAll(...reads, {
    fieldMask: [...new Set([...writes.values()].flatMap(Object.keys))],
  }) : [];
  const stored = new Map(docs.map(doc => [doc.ref.path, doc.data()]));
  for (const [ref, fields] of writes) {
    const current = stored.get(ref.path);
    if (current && Object.entries(fields).every(([key, value]) =>
      value === remove ? !Object.hasOwn(current, key) : isDeepStrictEqual(current[key], value))) continue;
    transaction.set(ref, fields, { merge: true });
  }
}

async function writeSlideDocuments(
  transaction: Transaction, state: SlideWriteState, prepared: ReturnType<typeof prepareSlides>, options: QuizWriteOptions = {},
) {
  const { slides } = prepared;
  const agendas = slides.filter(slide => slide.data.automaticAgenda === true);
  if (agendas.length) {
    const mapped = slides.map(slide => mapEditorSlide(slide.id, slide.data));
    const model = buildSemanticQuizModel({ id: state.quizRef.id, title: '', description: '', revision: state.revision, slideCount: slides.length, roundCount: 0, questionCount: 0, slides: mapped });
    const agenda = generatedAgendaOptions(model.rounds, mapped);
    for (const slide of agendas) slide.data.options = agenda;
  }
  await writeDerivedState(transaction, state, prepared, options);
  // Match by ID before returning indices. Only positioning and question numbering can bypass slideView.
  const positions = state.slides.length && options.editedQuestion === undefined && currentMembership().permissions.includes('quiz.read')
    ? new Map(state.slides.map(({ id }, index) => [id, index])) : undefined;
  for (const { id, data, update } of changedSlides(state.slides, slides)) {
    if (positions && Object.entries(data).some(([key, value]) =>
      typeof value !== 'number' || !['position', 'questionNumber', 'questionCount'].includes(key))) positions.delete(id);
    const ref = state.quizRef.collection('slides').doc(id);
    if (update) transaction.update(ref, data);
    else transaction.set(ref, data);
  }
  return positions && slides.map(({ id, data }) => {
    const index = positions.get(id);
    if (index === undefined || (data.roundId && typeof data.roundTitle !== 'string')) return null;
    return typeof data.questionNumber === 'number' && typeof data.questionCount === 'number'
      ? [index, data.questionNumber, data.questionCount] as const : [index] as const;
  });
}

async function writeQuizState(
  transaction: Transaction, state: QuizState, slides: readonly StoredEditorSlide[],
  actor: AdminActor, selectedSlideId: string | undefined, options: QuizWriteOptions = {},
): Promise<EditorQuizMutationResponse> {
  const prepared = prepareSlides(slides, options.rename);
  const slideOrder = await writeSlideDocuments(transaction, state, prepared, options);
  const summary = { revision: state.revision + 1, ...prepared.counts };
  transaction.update(state.quizRef, { ...summary, updatedAt: Timestamp.now(), updatedBy: actor.uid }, options.precondition ?? { exists: true });
  return { quizId: state.quizRef.id, ...summary, selectedSlideId, ...(slideOrder ? { slideOrder } : {}) };
}

function removeFromRound(
  transaction: Transaction, state: QuizState, slide: StoredEditorSlide, remaining?: readonly StoredEditorSlide[],
) {
  const roundId = slideRoundId(slide);
  if (!roundId) return;
  const round = state.quizRef.collection('rounds').doc(roundId);
  if (slide.data.isQuestion === true) transaction.delete(round.collection('questions').doc(slide.id));
  if (remaining && !remaining.some(item => slideRoundId(item) === roundId)) transaction.delete(round);
}

function mapError(error: unknown): never {
  if (error instanceof HttpsError) throw error;
  if (error instanceof QuizEditorError) throw new HttpsError(error.code, error.message);
  throw new HttpsError('internal', 'Quiz editor operation failed.');
}

export const createQuiz = securedOnCall('createQuiz', callableOptions, async (request): Promise<EditorQuizMutationResponse> => {
  try {
    const actor = accessActor(request.auth);
    const creation = requestedQuizCreation(request.data);
    const identity = quizCreationIdentity(actor.uid, creation.requestId, creation.title);
    const quizRef = db.collection('quizzes').doc(identity.quizId);
    return await runAccessTransaction(db, async (transaction) => {
      const existing = await transaction.get(quizRef);
      if (existing.exists) {
        const quiz = snapshotData(existing, 'Quiz');
        if (quiz.createdBy !== actor.uid || quiz.creationFingerprint !== identity.fingerprint) {
          throw new QuizEditorError('already-exists', 'requestId was already used for another quiz creation.');
        }
        await authorize(request.auth, ['quiz.read', 'quiz.create'], { kind: 'quiz', id: identity.quizId }, transaction);
        return currentQuizResponse(identity.quizId, quiz);
      }
      const now = Timestamp.now();
      grantCreatedResource(transaction, 'quiz', identity.quizId);
      const prepared = prepareSlides(starterSlides(creation.title));
      transaction.create(quizRef, {
        schemaVersion: 1,
        title: creation.title,
        description: '',
        status: 'draft',
        revision: 0,
        ...prepared.counts,
        creationFingerprint: identity.fingerprint,
        createdAt: now,
        updatedAt: now,
        createdBy: actor.uid,
        updatedBy: actor.uid,
      });
      await writeSlideDocuments(transaction, { quizRef, revision: 0, slides: [] }, prepared);
      return { quizId: identity.quizId, revision: 0, ...prepared.counts };
    });
  } catch (error) {
    return mapError(error);
  }
});

async function readQuizCopyContent(transaction: Transaction, read: AccessRead, quizId: string, revision: number, targetId: string, actorUid: string) {
  const source = await loadQuizState(transaction, quizId, revision, read);
  const groups = slidesByRound(source.slides);
  const counts = stateCounts(source.slides, groups.size);
  if (typeof source.quiz.description !== 'string' || counts.roundCount !== requiredStoredCount(source.quiz, 'roundCount')
    || counts.questionCount !== requiredStoredCount(source.quiz, 'questionCount')) {
    throw new QuizEditorError('failed-precondition', 'Quiz content does not match its stored metadata.');
  }
  const metadata = Object.fromEntries(['description', 'defaultAppearance', 'defaultDesign', 'resultTemplates', 'printTemplate']
    .filter(key => Object.hasOwn(source.quiz, key)).map(key => [key, source.quiz[key]]));
  const roundSnapshot = await transaction.get(source.quizRef.collection('rounds').limit(maximumSlideCount + 1));
  if (roundSnapshot.size !== counts.roundCount) {
    throw new QuizEditorError('failed-precondition', 'Quiz roundCount does not match its stored rounds.');
  }

  // Child IDs are local to the new root, so references between slides and
  // their derived round/question records continue to point into the copy.
  if (roundSnapshot.docs.some(round => !groups.has(round.id))) {
    throw new QuizEditorError('failed-precondition', 'Quiz slide does not match a stored round.');
  }
  const assetIds = new Set<string>();
  const rebind = (data: Record<string, unknown>) => rebindQuizCopyMedia(data, quizId, targetId, assetIds);
  const rounds = await Promise.all(roundSnapshot.docs.map(async (round) => {
    const data = snapshotData(round, 'Quiz round');
    const knownQuestions = new Set(questionsOf(groups.get(round.id)!).map(slide => slide.id));
    const questions = await transaction.get(round.ref.collection('questions').limit(knownQuestions.size + 1));
    if (questions.size !== knownQuestions.size || questions.docs.some(question => !knownQuestions.has(question.id))) {
      throw new QuizEditorError('failed-precondition', 'Quiz round questions do not match its stored slides.');
    }
    return {
      id: round.id, data: rebind(data),
      questions: questions.docs.map(question => ({ id: question.id, data: rebind(snapshotData(question, 'Quiz question')) })),
    };
  }));
  const content = {
    metadata: rebind(metadata), rounds,
    slides: source.slides.map(slide => ({ id: slide.id, data: rebind(slide.data) })),
  };
  const linkedQuestionCount = rounds.reduce((sum, round) => sum + round.questions.length, 0);
  if (counts.slideCount + counts.roundCount + linkedQuestionCount + assetIds.size + 4 > maximumQuizWriteCount) {
    throw new HttpsError('resource-exhausted', 'Kvíz je příliš velký pro vytvoření jedné úplné kopie.');
  }
  return { ...content, counts, ...await readQuizCopyMedia(transaction, db, quizId, actorUid, assetIds) };
}

type QuizCopyContent = Awaited<ReturnType<typeof readQuizCopyContent>>;
type QuizCopyAttempt = {
  fingerprint: string;
  mediaFingerprint: string;
  driveConnection: QuizCopyContent['driveConnection'];
  pins: Record<string, QuizCopyStoragePin>;
  completedAt?: Timestamp;
};

function sameQuizCopyConnection(a: QuizCopyContent['driveConnection'], b: QuizCopyContent['driveConnection']) {
  return a?.generation === b?.generation && a?.account === b?.account;
}

function assertQuizCopyDriveAuthority(connection: QuizCopyContent['driveConnection']) {
  if (!connection) return;
  const member = currentMembership();
  if (member.role !== 'owner' || !member.permissions.includes('users.manage')) {
    throw new HttpsError('permission-denied', 'Kopírování soukromých médií vyžaduje aktuální oprávnění vlastníka Disku.', 'quiz-copy-drive-owner-required');
  }
}

function writeQuizCopy(
  transaction: Transaction, target: FirebaseFirestore.DocumentReference, content: QuizCopyContent,
  pins: ReadonlyMap<string, QuizCopyStoragePin>, title: string, fingerprint: string, actorUid: string,
): EditorQuizMutationResponse {
  const now = Timestamp.now();
  grantCreatedResource(transaction, 'quiz', target.id);
  transaction.create(target, {
    ...content.metadata,
    ...content.counts,
    schemaVersion: 1,
    title,
    status: 'draft',
    revision: 0,
    creationFingerprint: fingerprint,
    createdAt: now,
    updatedAt: now,
    createdBy: actorUid,
    updatedBy: actorUid,
  });
  for (const slide of content.slides) transaction.create(target.collection('slides').doc(slide.id), slide.data);
  for (const round of content.rounds) {
    const roundRef = target.collection('rounds').doc(round.id);
    transaction.create(roundRef, round.data);
    for (const question of round.questions) transaction.create(roundRef.collection('questions').doc(question.id), question.data);
  }
  for (const asset of content.assets) {
    const pin = pins.get(asset.assetId);
    if (!pin) throw unavailableQuizCopyMedia();
    transaction.create(target.collection('mediaAssets').doc(asset.assetId), {
      quizId: target.id, assetId: asset.assetId, kind: asset.kind, contentType: asset.contentType, size: asset.size,
      status: 'ready', storageBackend: 'storage', createdBy: actorUid, createdAt: now, readyAt: now, ...pin,
    });
  }
  return { quizId: target.id, revision: 0, ...content.counts };
}

const duplicateQuizOptions = { ...callableOptions, timeoutSeconds: 540, memory: '512MiB', cpu: 1, concurrency: 1, maxInstances: 4,
  ...(driveRuntimeSecrets.length ? { secrets: driveRuntimeSecrets } : {}) } as const;

export const createDuplicateQuizCallable = (materialize = materializeQuizCopyAsset, verifyResumedDrive = verifyDriveAssets) => securedOnCall(
  'duplicateQuiz', duplicateQuizOptions, async (request): Promise<EditorQuizMutationResponse> => {
  request.rawRequest.res?.setHeader('Cache-Control', 'no-store');
  try {
    const actor = accessActor(request.auth);
    const input = requestedQuizDuplication(request.data);
    const identity = quizDuplicationIdentity(actor.uid, input.requestId, input.quizId, input.expectedRevision, input.title);
    const target = db.collection('quizzes').doc(identity.quizId);
    const attempt = db.collection('quizDuplicationAttempts').doc(identity.quizId);
    const sourceScope = { kind: 'quiz', id: input.quizId } as const;
    const started = Date.now();

    async function existingCopy(transaction: Transaction) {
      const existing = await transaction.get(target);
      if (!existing.exists) return undefined;
      const quiz = snapshotData(existing, 'Quiz');
      if (quiz.createdBy !== actor.uid || quiz.creationFingerprint !== identity.fingerprint) {
        throw new QuizEditorError('already-exists', 'requestId was already used for another quiz duplication.');
      }
      await authorize(request.auth, ['quiz.read', 'quiz.edit'], { kind: 'quiz', id: identity.quizId }, transaction);
      assertQuizActive(quiz);
      return currentQuizResponse(identity.quizId, quiz);
    }

    async function readAttempt(transaction: Transaction) {
      const stored = (await transaction.get(attempt)).data() as QuizCopyAttempt | undefined;
      if (stored && stored.fingerprint !== identity.fingerprint) {
        throw new QuizEditorError('already-exists', 'requestId was already used for another quiz duplication.');
      }
      if (stored?.completedAt) throw new QuizEditorError('failed-precondition', 'Completed copy is no longer available.');
      return stored;
    }

    const plan = await runAccessTransaction(db, async (transaction, read) => {
      const existing = await existingCopy(transaction);
      if (existing) return { result: existing };
      const stored = await readAttempt(transaction);
      const content = await readQuizCopyContent(transaction, read, input.quizId, input.expectedRevision, target.id, actor.uid);
      if (stored && stored.mediaFingerprint !== content.mediaFingerprint) {
        throw new QuizEditorError('aborted', 'Source media changed during quiz duplication.');
      }
      if (!content.assets.length) return { result: writeQuizCopy(transaction, target, content, new Map(), input.title, identity.fingerprint, actor.uid) };
      await authorize(request.auth, ['quiz.media.upload'], sourceScope, transaction);
      assertQuizCopyDriveAuthority(content.driveConnection);
      const progress = stored && sameQuizCopyConnection(stored.driveConnection, content.driveConnection) ? stored.pins : {};
      if (!stored) transaction.create(attempt, { fingerprint: identity.fingerprint, mediaFingerprint: content.mediaFingerprint,
        driveConnection: content.driveConnection, pins: progress, createdAt: Timestamp.now() });
      else if (progress !== stored.pins) transaction.update(attempt, { driveConnection: content.driveConnection, pins: progress });
      return { content, progress };
    });
    if (plan.result) return plan.result;

    const prepared = plan.content;
    const pins = new Map<string, QuizCopyStoragePin>();
    const destinationFor = (assetId: string) => ({ quizId: target.id, assetId,
      binding: quizCopyAssetBinding(identity.fingerprint, prepared.mediaFingerprint, assetId) });
    const savedAssets = prepared.assets.filter(asset => plan.progress[asset.assetId] !== undefined);
    // Verified generations are immutable. Confirm their metadata in parallel
    // so an interrupted large transfer spends its next window on new files.
    for (let start = 0; start < savedAssets.length; start += 12) {
      await Promise.all(savedAssets.slice(start, start + 12).map(async asset => {
        const pin = plan.progress[asset.assetId]!;
        if (await verifyQuizCopyAssetPin(asset, destinationFor(asset.assetId), pin)) pins.set(asset.assetId, pin);
      }));
    }
    const resumedDrive = savedAssets.flatMap(asset => asset.raw && pins.has(asset.assetId) ? [asset.raw] : []);
    if (resumedDrive.length) await verifyResumedDrive(resumedDrive, input.quizId);
    for (const asset of prepared.assets) {
      if (pins.has(asset.assetId)) continue;
      if (Date.now() - started > 420_000) {
        throw new HttpsError('unavailable', 'Přenos médií ještě není dokončený. Zopakujte stejný pokus.', 'quiz-copy-media-retry');
      }
      await freshIdentity(request.auth);
      await Promise.all([authorizeOperation('duplicateQuiz', request), authorize(request.auth, ['quiz.media.upload'], sourceScope)]);
      const pin = await materialize(asset, destinationFor(asset.assetId));
      await freshIdentity(request.auth);
      const concurrentCopy = await runAccessTransaction(db, async transaction => {
        const existing = await existingCopy(transaction);
        if (existing) return existing;
        const stored = await readAttempt(transaction);
        await authorize(request.auth, ['quiz.media.upload'], sourceScope, transaction);
        assertQuizCopyDriveAuthority(prepared.driveConnection);
        if (!stored || stored.mediaFingerprint !== prepared.mediaFingerprint
          || !sameQuizCopyConnection(stored.driveConnection, prepared.driveConnection)) {
          throw new QuizEditorError('aborted', 'Source media changed during quiz duplication.');
        }
        transaction.update(attempt, { [`pins.${asset.assetId}`]: pin });
        return undefined;
      });
      if (concurrentCopy) return concurrentCopy;
      pins.set(asset.assetId, pin);
    }

    await freshIdentity(request.auth);
    return await runAccessTransaction(db, async (transaction, read) => {
      const existing = await existingCopy(transaction);
      if (existing) return existing;
      const stored = await readAttempt(transaction);
      await authorize(request.auth, ['quiz.media.upload'], sourceScope, transaction);
      const current = await readQuizCopyContent(transaction, read, input.quizId, input.expectedRevision, target.id, actor.uid);
      assertQuizCopyDriveAuthority(current.driveConnection);
      if (!stored || stored.mediaFingerprint !== prepared.mediaFingerprint || current.mediaFingerprint !== prepared.mediaFingerprint
        || !sameQuizCopyConnection(stored.driveConnection, prepared.driveConnection)
        || !sameQuizCopyConnection(current.driveConnection, prepared.driveConnection)
        || current.assets.some(({ assetId }) => {
          const pin = pins.get(assetId), saved = stored.pins[assetId];
          return !pin || !saved || pin.generation !== saved.generation || pin.sha256 !== saved.sha256;
        })) {
        throw new QuizEditorError('aborted', 'Source media changed during quiz duplication.');
      }
      const result = writeQuizCopy(transaction, target, current, pins, input.title, identity.fingerprint, actor.uid);
      transaction.set(attempt, { fingerprint: identity.fingerprint, mediaFingerprint: current.mediaFingerprint, completedAt: Timestamp.now() });
      return result;
    });
  } catch (error) {
    return mapError(error);
  }
});
export const duplicateQuiz = createDuplicateQuizCallable();

function quizMutation(name: string, handler: (payload: Record<string, unknown>, actor: AdminActor, quizId: string, revision: number, auth: AuthIdentity) => Promise<EditorQuizMutationResponse>) {
  return securedOnCall(name, callableOptions, async request => {
    try {
      const payload: unknown = request.data;
      if (!isObject(payload)) throw new HttpsError('invalid-argument', 'Request data is required.');
      return await handler(payload, accessActor(request.auth), requiredId(payload, 'quizId'), expectedRevision(payload), request.auth);
    } catch (error) {
      return mapError(error);
    }
  });
}

export const updateQuizMetadata = quizMutation('updateQuizMetadata', (payload, actor, quizId, revision) => {
  const metadata = validateQuizMetadata(payload.quiz);
  return editQuiz(quizId, revision, async (transaction, state) => {
    if (metadata.status !== undefined && state.quiz.status === 'archived') throw new QuizEditorError('failed-precondition', 'Archivovaný kvíz nelze změnou stavu obnovit.');
    const next = [metadata.defaultDesign, metadata.resultTemplates?.interim?.design, metadata.resultTemplates?.final?.design];
    const logoImage = metadata.printTemplate?.logoImage;
    const media: Record<string, unknown>[] = next.filter(design => design !== undefined).map(design => ({ design }));
    if (logoImage !== undefined) media.push({ design: { logoImage } });
    if (metadata.defaultAppearance) media.push(metadata.defaultAppearance);
    protectPrivateMedia(state.slides, media);
    if (!currentMembership().permissions.includes('quiz.media.attach')) {
      if (metadata.defaultAppearance && metadata.defaultAppearance.backgroundImage !== (state.quiz.defaultAppearance as { backgroundImage?: string } | undefined)?.backgroundImage) throw new HttpsError('permission-denied', 'Změna pozadí vyžaduje připojování médií.');
      if (metadata.printTemplate !== undefined && (metadata.printTemplate.logoImage ?? '') !== ((state.quiz.printTemplate as { logoImage?: unknown } | undefined)?.logoImage ?? '')) throw new HttpsError('permission-denied', 'Změna loga vyžaduje připojování médií.');
      const previous = [state.quiz.defaultDesign, (state.quiz.resultTemplates as { interim?: { design?: unknown } } | undefined)?.interim?.design, (state.quiz.resultTemplates as { final?: { design?: unknown } } | undefined)?.final?.design];
      next.forEach((design, index) => {
        if (index === 0 ? metadata.defaultDesign === undefined : metadata.resultTemplates === undefined) return;
        for (const field of ['backgroundImage', 'logoImage'] as const) if ((design?.[field] ?? '') !== ((previous[index] as Record<string, unknown> | undefined)?.[field] ?? '')) throw new HttpsError('permission-denied', 'Změna obrázku vyžaduje připojování médií.');
      });
    }
    await assertQuizAssets(transaction, db, quizId, media);
    return updateQuizDetails(transaction, state, actor, {
      ...metadata,
      ...(metadata.printTemplate === undefined ? {} : { printTemplate: mergeStoredPrintTemplate(state.quiz.printTemplate, metadata.printTemplate) }),
      ...(metadata.defaultDesign === undefined ? {} : { defaultDesign: mergeStoredDesign(state.quiz.defaultDesign, metadata.defaultDesign) }),
      ...(metadata.resultTemplates === undefined ? {} : { resultTemplates: mergeStoredResultTemplates(state.quiz.resultTemplates, metadata.resultTemplates) }),
    });
  });
});

export const updateQuizSlide = quizMutation('updateQuizSlide', (payload, actor, quizId, revision) => {
  const slideId = requiredId(payload, 'slideId');
  const input = requestedSlide(payload);
  return editQuiz(quizId, revision, async (transaction, state) => {
    await assertQuizAssets(transaction, db, quizId, [input as unknown as Record<string, unknown>]);
    protectPrivateMedia(state.slides, [input as unknown as Record<string, unknown>]);
    const { index, slide: current } = requireSlide(state.slides, slideId);
    const protectedInput = protectSlideFields(current.data, input);
    const currentKind = storedKind(current);
    if (isAutomaticScreen(current) && currentKind !== input.kind) throw new QuizEditorError('invalid-argument', 'Automatic slides must keep their type.');
    const currentIsRound = isRoundKind(currentKind);
    if (currentIsRound !== isRoundKind(input.kind)) {
      throw new QuizEditorError('invalid-argument', 'Round headers cannot be converted to another slide type.');
    }
    if (input.kind !== 'legacy' && (currentKind === 'thank-you') !== (input.kind === 'thank-you')) {
      throw new QuizEditorError('invalid-argument', 'A thank-you slide cannot be converted to or from another slide type.');
    }
    const data = preserveHiddenFields(current.data, applyKnownSlideUpdate(current.data, protectedInput));
    const roundId = slideRoundId(current);
    if (roundId && (isStoredRoundHeader(current) || currentKind === 'recap') && data.title !== current.data.title) {
      const name = storedRoundDetails(requireRound(state.slides, roundId)).title;
      if (name !== undefined) {
        data.roundTitle = name;
        data.customRoundHeading = data.title !== name;
      }
    }
    if (!roundId && data.isQuestion === true) data.roundId = state.quizRef.collection('rounds').doc().id;
    if (current.data.isQuestion === true && !data.isQuestion) {
      if (!currentMembership().permissions.includes('quiz.delete')) throw new HttpsError('permission-denied', 'Odstranění otázky vyžaduje právo mazat.');
      removeFromRound(transaction, state, current);
    }
    const slides = [...state.slides];
    slides[index] = { id: slideId, data };
    const editedQuestion = roundId && current.data.isQuestion === true && data.isQuestion === true ? slideId : null;
    return writeQuizState(transaction, state, slides, actor, slideId, { editedQuestion });
  });
});

export const repairQuizPreflightIssue = quizMutation('repairQuizPreflightIssue', (payload, actor, quizId, revision) => {
  const slideId = requiredId(payload, 'slideId');
  const repair = requestedPreflightRepair(payload);
  return editQuiz(quizId, revision, (transaction, state) => {
    const { slide: current } = requireSlide(state.slides, slideId);
    const applied = applyPreflightRepair(current, repair);
    transaction.set(state.quizRef.collection('slides').doc(slideId), applied.slide.data);
    const roundId = slideRoundId(current);
    if (applied.kind === 'choice-answer' && roundId !== undefined && applied.privateCorrectAnswer !== undefined) {
      transaction.set(
        state.quizRef.collection('rounds').doc(roundId).collection('questions').doc(slideId),
        { correctAnswer: applied.privateCorrectAnswer },
        { merge: true },
      );
    }
    return updateQuizDetails(transaction, state, actor, {}, slideId);
  });
});

export const createQuizSlide = quizMutation('createQuizSlide', (payload, actor, quizId, revision) => {
  const position = requestedPosition(payload);
  const input = requestedSlide(payload);
  const globalSection = payload.scope === 'quiz';
  const firstRound = payload.scope === 'first-round';
  const thankYou = input.kind === 'thank-you';
  if ((payload.scope !== undefined && !globalSection && !firstRound) || (thankYou && !globalSection)
    || (globalSection && !['intro', 'agenda', 'rules', 'thank-you', 'end', 'title', 'info'].includes(input.kind))) {
    throw new HttpsError('invalid-argument', 'Invalid quiz-level section.');
  }
  const existingRoundId = payload.roundId === undefined ? undefined : requiredId(payload, 'roundId');
  const roundContent = isQuestionKind(input.kind) || input.kind === 'recap';
  if (existingRoundId !== undefined && (globalSection || !(isRoundKind(input.kind) || roundContent))) throw new HttpsError('invalid-argument', 'Existing round target requires a question, recap or round introduction.');
  if (firstRound && (!roundContent || existingRoundId !== undefined)) throw new HttpsError('invalid-argument', 'The first round needs a question or recap.');
  const quizRef = db.collection('quizzes').doc(quizId);
  const slideRef = quizRef.collection('slides').doc();
  return runAccessTransaction(db, async (transaction, read) => {
    protectSlideFields(undefined, input);
    const state = await loadQuizState(transaction, quizId, revision, read);
    protectPrivateMedia(state.slides, [input as unknown as Record<string, unknown>]);
    await assertQuizAssets(transaction, db, quizId, [input as unknown as Record<string, unknown>]);
    if (state.slides.length >= maximumSlideCount || position > state.slides.length + 1) {
      throw new QuizEditorError('invalid-argument', 'Slide position is outside the quiz range.');
    }
    if (thankYou && state.slides.some(slide => storedKind(slide) === 'thank-you')) {
      throw new QuizEditorError('failed-precondition', 'The quiz already has a thank-you slide.');
    }
    if (firstRound && state.slides.some(slide => slideRoundId(slide) !== undefined)) {
      throw new QuizEditorError('failed-precondition', 'The quiz already has a round.');
    }
    const before = state.slides[position - 2];
    const inheritedRoundId = globalSection || before === undefined ? undefined : slideRoundId(before);
    if (existingRoundId !== undefined && isRoundKind(input.kind)) validateExistingRoundHeaderTarget(state.slides, existingRoundId, position);
    if (existingRoundId !== undefined && roundContent) {
      const next = state.slides[position - 1];
      const gapRound = questionRoundAtGap(state.slides.map(slideRoundId), position - 1, next?.data.isQuestion === true || next?.data.kind === 'recap');
      if (existingRoundId !== gapRound) {
        const members = state.slides.filter(slide => slideRoundId(slide) === existingRoundId);
        const recap = members.find(slide => storedKind(slide) === 'recap');
        const appendPosition = recap?.data.position ?? (Number(members.at(-1)?.data.position) + 1);
        if (position !== appendPosition) throw new QuizEditorError('failed-precondition', 'Question target does not match the insertion position.');
      }
    }
    const roundId = existingRoundId ?? (isRoundKind(input.kind) || (inheritedRoundId === undefined && roundContent)
      ? quizRef.collection('rounds').doc().id
      : inheritedRoundId);
    const created: StoredEditorSlide = {
      id: slideRef.id,
      data: createSlideData(input, position, roundId),
    };
    const updated = firstRound && roundId !== undefined
      ? insertNativeRound(state, position - 1, roundId, '1. kolo', created).slides
      : [...state.slides.slice(0, position - 1), created, ...state.slides.slice(position - 1)];
    return writeQuizState(transaction, state, updated, actor, slideRef.id);
  });
});

export const duplicateQuizSlide = quizMutation('duplicateQuizSlide', async (payload, actor, quizId, revision, auth) => {
  const slideId = requiredId(payload, 'slideId');
  const quizRef = db.collection('quizzes').doc(quizId);
  const duplicateRef = quizRef.collection('slides').doc();
  const copy = (transaction: Transaction, state: QuizState, precondition?: FirebaseFirestore.Precondition) => {
    if (state.slides.length >= maximumSlideCount) {
      throw new QuizEditorError('failed-precondition', 'Quiz reached the safe slide limit.');
    }
    const { index, slide: source } = requireSlide(state.slides, slideId);
    if (storedKind(source) === 'thank-you') throw new QuizEditorError('failed-precondition', 'The quiz already has a thank-you slide.');
    const data = { ...source.data };
    if (isRoundKind(storedKind(source))) data.roundId = quizRef.collection('rounds').doc().id;
    const updated = [...state.slides];
    updated.splice(index + 1, 0, { id: duplicateRef.id, data });
    return writeQuizState(transaction, state, updated, actor, duplicateRef.id, { precondition });
  };
  // Each slide mutation also updates the quiz. Pin that version at commit so
  // competing copies don't both hold read locks on every slide they must write.
  try {
    return await db.runTransaction(async tx => {
      const [member, snapshot] = await Promise.all([membership(auth, tx, ['quiz.edit']), quizRef.get()]);
      const quiz = snapshot.data();
      assertScope(member, { kind: 'quiz', id: quizId }, quiz?.createdBy);
      assertQuizActive(quiz);
      const state = await db.runTransaction(read => loadQuizState(read, quizId, revision, () => Promise.resolve(snapshot)),
        { readOnly: true, readTime: snapshot.readTime });
      return copy(tx, state, { lastUpdateTime: snapshot.updateTime! });
    });
  } catch (error) {
    if (!isObject(error) || error.code !== 9) throw error;
    return editQuiz(quizId, revision, copy);
  }
});

export const deleteQuizSlide = quizMutation('deleteQuizSlide', (payload, actor, quizId, revision) => {
  const slideId = requiredId(payload, 'slideId');
  return editQuiz(quizId, revision, (transaction, state) => {
    const { index, slide: current } = requireSlide(state.slides, slideId);
    if (state.slides.length === 1 && storedKind(current) !== 'thank-you') {
      throw new QuizEditorError('failed-precondition', 'A quiz must keep at least one slide.');
    }
    if (isAutomaticScreen(current)) throw new QuizEditorError('failed-precondition', 'Automatic slides cannot be deleted individually.');
    const updated = state.slides.filter(slide => slide.id !== slideId);
    removeFromRound(transaction, state, current, updated);
    transaction.delete(state.quizRef.collection('slides').doc(slideId));
    return writeQuizState(transaction, state, updated, actor, (updated[index] ?? updated.at(-1))?.id);
  }, structureFields);
});

function reorder(slides: readonly StoredEditorSlide[], slideId: string, move: ReturnType<typeof requestedSlideMove>, kind: 'slide' | 'question') {
  if ('beforeSlideId' in move) return moveSlidesBefore(slides, slideId, move.beforeSlideId, move.moveRound);
  const { index, slide } = requireSlide(slides, slideId, kind);
  const target = index + move.direction;
  if (!slides[target]) throw new QuizEditorError('invalid-argument', kind === 'question'
    ? 'Question cannot move outside its round.' : 'Slide cannot move outside the quiz.');
  const updated = [...slides];
  [updated[index], updated[target]] = [slides[target], slide];
  return updated;
}

export const moveQuizSlide = quizMutation('moveQuizSlide', (payload, actor, quizId, revision) => {
  const slideId = requiredId(payload, 'slideId');
  const move = requestedSlideMove(payload);
  return editQuiz(quizId, revision, (transaction, state) => {
    const updated = reorder(state.slides, slideId, move, 'slide');
    return writeQuizState(transaction, state, updated, actor, slideId);
  }, structureFields);
});

export const updateQuizRound = quizMutation('updateQuizRound', (payload, actor, quizId, revision) => {
  const rename = { id: requiredId(payload, 'roundId'), title: requestedRoundTitle(payload) };
  return editQuiz(quizId, revision, (transaction, state) => {
    const [first] = requireRound(state.slides, rename.id);
    return writeQuizState(transaction, state, state.slides, actor, first?.id, { rename });
  }, structureFields);
});

function insertQuestionsInRound(slides: StoredEditorSlide[], roundId: string, questions: readonly StoredEditorSlide[]) {
  const target = requireRound(slides, roundId, 'Target quiz round was not found.');
  const title = target.find(slide => typeof slide.data.roundTitle === 'string')?.data.roundTitle;
  const recap = target.find(slide => storedKind(slide) === 'recap');
  const index = recap ? slides.indexOf(recap) : slides.indexOf(target.at(-1)!) + 1;
  slides.splice(index, 0, ...questions.map(slide => ({
    ...slide, data: { ...slide.data, roundId, ...(typeof title === 'string' ? { roundTitle: title } : {}) },
  })));
}

// Replace just the occupied slots so interleaved announcements keep their positions.
function replaceSlots(slides: readonly StoredEditorSlide[], ordered: readonly StoredEditorSlide[]) {
  const members = new Set(ordered);
  let index = 0;
  return slides.map(item => members.has(item) ? ordered[index++]! : item);
}

function questionMove(name: 'reorderQuizQuestion' | 'moveQuizQuestionToRound') {
  return quizMutation(name, (payload, actor, quizId, revision) => {
    const slideId = requiredId(payload, 'slideId');
    const move = name === 'reorderQuizQuestion' ? requestedSlideMove(payload) : undefined;
    const target = !move || payload.targetRoundId !== undefined ? requiredId(payload, 'targetRoundId') : undefined;
    if (payload.moveRound !== undefined || (target && payload.direction !== undefined) || (!move && payload.beforeSlideId !== undefined)) {
      throw new QuizEditorError('invalid-argument', 'Invalid question move.');
    }
    return editQuiz(quizId, revision, async (transaction, state) => {
      const { slide } = requireSlide(state.slides, slideId, 'question');
      if (target && target === slideRoundId(slide)) throw new QuizEditorError('invalid-argument', 'Question is already in this round.');
      let slides = target ? state.slides.filter(item => item !== slide) : [...state.slides];
      if (target) insertQuestionsInRound(slides, target, [slide]);
      if (move) {
        const roundId = target ?? slideRoundId(slide);
        const questions = slides.filter(item => item.data.isQuestion === true && slideRoundId(item) === roundId);
        const ordered = reorder(questions, slideId, move, 'question');
        const updated = replaceSlots(slides, ordered);
        // Conflicting legacy titles were resolved after the transfer or the first adjacent swap.
        if (roundId && 'beforeSlideId' in move && questions.some(q => q.data.roundTitle !== questions[0]!.data.roundTitle)) {
          const delta = ordered.indexOf(slide) - questions.indexOf(slide);
          const first = target || !delta ? slides
            : replaceSlots(slides, reorder(questions, slideId, { direction: delta < 0 ? -1 : 1 }, 'question'));
          const normalized = new Map(prepareSlides(first).slides.map(item => [item.id, item]));
          slides = updated.map(item => normalized.get(item.id)!);
        } else slides = updated;
      }
      const result = await writeQuizState(transaction, state, slides, actor, slideId, { rearranged: true });
      if (target) removeFromRound(transaction, state, slide, slides);
      return result;
    }, structureFields);
  });
}

export const reorderQuizQuestion = questionMove('reorderQuizQuestion');
export const moveQuizQuestionToRound = questionMove('moveQuizQuestionToRound');

export const duplicateQuizRound = quizMutation('duplicateQuizRound', (payload, actor, quizId, revision) => {
  const roundId = requiredId(payload, 'roundId');
  return editQuiz(quizId, revision, (transaction, state) => {
    const source = requireRound(state.slides, roundId);
    if (state.slides.length + source.length > maximumSlideCount) {
      throw new QuizEditorError('failed-precondition', 'Duplicated round would make the quiz too large.');
    }
    const newRoundId = state.quizRef.collection('rounds').doc().id;
    const { title: currentTitle } = storedRoundDetails(source);
    const copiedTitle = currentTitle?.trim() ? `${currentTitle} – kopie` : 'Kopie kola';
    const copies = source.map(slide => {
      const data: Record<string, unknown> = { ...slide.data, roundId: newRoundId, roundTitle: copiedTitle };
      if ((isStoredRoundHeader(slide) || storedKind(slide) === 'recap') && !data.customRoundHeading
        && (!data.title || data.title === currentTitle)) data.title = copiedTitle;
      return { id: state.quizRef.collection('slides').doc().id, data };
    });
    const combined = [...state.slides];
    combined.splice(combined.indexOf(source.at(-1)!) + 1, 0, ...copies);
    return writeQuizState(transaction, state, combined, actor, copies[0]?.id, { rearranged: true });
  });
});

export const moveQuizRound = quizMutation('moveQuizRound', (payload, actor, quizId, revision) => {
  const roundId = requiredId(payload, 'roundId');
  const before = payload.beforeRoundId;
  if (before !== undefined && payload.direction !== undefined) throw new QuizEditorError('invalid-argument', 'Ambiguous round move.');
  const move = before === undefined ? requestedDirection(payload) : before === null ? null : requiredId(payload, 'beforeRoundId');
  return editQuiz(quizId, revision, (transaction, state) => {
    const groups = slidesByRound(state.slides);
    const selected = groups.get(roundId);
    const ids = [...groups.keys()];
    const from = ids.indexOf(roundId);
    const order = ids.filter(id => id !== roundId);
    const to = typeof move === 'number' ? from + move : move === null ? order.length : order.indexOf(move);
    if (!selected || to < 0 || to > order.length || to === from) throw new QuizEditorError('invalid-argument', 'Round cannot move further.');

    let slides = state.slides;
    const step = Math.sign(to - from);
    for (let i = from; i !== to; i += step) {
      const target = groups.get(ids[i + step]!)!;
      slides = replaceSlots(slides, step < 0 ? [...selected, ...target] : [...target, ...selected]);
    }
    // Interleaved imports can skip a round during a swap. Keep other members in their original order.
    order.splice(to, 0, roundId);
    if (typeof move !== 'number' && [...slidesByRound(slides).keys()].some((id, i) => id !== order[i])) {
      const rest = state.slides.filter(item => slideRoundId(item) && slideRoundId(item) !== roundId);
      rest.splice(move === null ? rest.length : rest.findIndex(item => slideRoundId(item) === move), 0, ...selected);
      slides = replaceSlots(state.slides, rest);
    }
    return writeQuizState(transaction, state, slides, actor, selected[0]?.id, { rearranged: true });
  }, structureFields);
});

export const removeQuizRound = quizMutation('removeQuizRound', (payload, actor, quizId, revision) => {
  const roundId = requiredId(payload, 'roundId');
  const mode = requestedRoundRemovalMode(payload);
  const targetRoundId = mode === 'move' ? requiredId(payload, 'targetRoundId') : undefined;
  return editQuiz(quizId, revision, (transaction, state) => {
    const source = requireRound(state.slides, roundId);
    if (targetRoundId === roundId) throw new QuizEditorError('invalid-argument', 'Target round must be different.');
    const kept = state.slides.filter(slide => slideRoundId(slide) !== roundId);
    const movedQuestions = targetRoundId === undefined ? [] : questionsOf(source);
    if (targetRoundId !== undefined) insertQuestionsInRound(kept, targetRoundId, movedQuestions);
    if (kept.length === 0) throw new QuizEditorError('failed-precondition', 'A quiz must keep at least one slide.');
    for (const slide of source) {
      removeFromRound(transaction, state, slide);
      if (targetRoundId === undefined || slide.data.isQuestion !== true) {
        transaction.delete(state.quizRef.collection('slides').doc(slide.id));
      }
    }
    transaction.delete(state.quizRef.collection('rounds').doc(roundId));
    return writeQuizState(transaction, state, kept, actor, movedQuestions[0]?.id ?? kept[0]?.id);
  }, structureFields);
});

/** Native round creation keeps its header and recap in the same bounded transaction. */
export const createQuizRound = quizMutation('createQuizRound', (payload, actor, quizId, revision) => {
  const title = requestedRoundTitle(payload);
  return editQuiz(quizId, revision, (transaction, state) => {
    const roundId = state.quizRef.collection('rounds').doc().id;
    const closing = state.slides.findIndex(slide => slide.data.kind === 'thank-you' || slide.data.kind === 'end');
    const at = payload.position !== undefined ? requestedPosition(payload) - 1
      : closing < 0 ? state.slides.length : closing;
    if (at > state.slides.length) throw new QuizEditorError('invalid-argument', 'Round position is outside the quiz range.');
    const { slides, headerId } = insertNativeRound(state, at, roundId, title);
    return writeQuizState(transaction, state, slides, actor, headerId);
  }, structureFields);
});

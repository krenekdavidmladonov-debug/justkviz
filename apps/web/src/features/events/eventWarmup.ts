import { httpsCallable } from 'firebase/functions';
import { emulatorEndpoint } from '../../services/firebase/emulatorEndpoint';
import { getFirebaseAppContext } from '../../services/firebase/app';
import { getFirebaseServices } from '../../services/firebase/client';

const callableNames = ['createEventLiveSession', 'previewInterimResults', 'readRefereeEvent', 'revealAnswer', 'saveEventScore'] as const;
export type WarmupFunction = typeof callableNames[number] | 'generatePrintArtifact';
export interface WarmupResult { ready: WarmupFunction[]; failed: WarmupFunction[] }
const timeoutMs = 15000;

function assertPing(value: unknown): void {
  if (typeof value !== 'object' || value === null || Array.isArray(value)
    || Object.keys(value).length !== 1 || (value as Record<string, unknown>).warmup !== true) {
    throw new Error('Služba nepotvrdila přípravu.');
  }
}
async function pingPrint(): Promise<void> {
  const { config } = getFirebaseAppContext();
  const projectId = config.options.projectId;
  if (!projectId) throw new Error('Chybí Firebase project ID.');
  const endpoint = config.useEmulators
    ? `${emulatorEndpoint(projectId, 'FUNCTIONS').origin}/${projectId}/europe-west1/generatePrintArtifact`
    : `https://europe-west1-${projectId}.cloudfunctions.net/generatePrintArtifact`;
  const response = await fetch(endpoint, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ warmup: true }), signal: AbortSignal.timeout(timeoutMs), cache: 'no-store',
  });
  if (!response.ok) throw new Error('Služba tisku není dostupná.');
  assertPing(await response.json());
}
type SlideScope = { quizId: string } | { eventId: string } | { sessionId: string };
async function ping(name: string, resource?: SlideScope) {
  if (name === 'generatePrintArtifact') return pingPrint();
  const call = httpsCallable(getFirebaseServices().functions, name, { timeout: timeoutMs });
  assertPing((await call({ warmup: true, ...resource })).data);
}

/** Leave connections free for moderator controls during automatic preparation. */
async function prepareEvents(batchSize: number): Promise<WarmupResult> {
  const names: WarmupFunction[] = [...callableNames, 'generatePrintArtifact'];
  const attempts: PromiseSettledResult<void>[] = [];
  for (let i = 0; i < names.length; i += batchSize) {
    attempts.push(...await Promise.allSettled(names.slice(i, i + batchSize).map(name => ping(name))));
  }
  return {
    ready: names.filter((_, index) => attempts[index]?.status === 'fulfilled'),
    failed: names.filter((_, index) => attempts[index]?.status === 'rejected'),
  };
}
export function warmEventFunctions() {
  return prepareEvents(callableNames.length + 1);
}
// Readiness is never used for authorization. A failed ping must not block a real change.
const started = new Set<string>();
export async function warmSlideActionOnce(resource: SlideScope, name: 'goToSlide' | 'updateQuizSlide' = 'goToSlide') {
  if (started.has(name)) return;
  started.add(name);
  try { await ping(name, resource); }
  catch { started.delete(name); }
}

let automaticWarmup: Promise<WarmupResult> | undefined;
/** Deduplicate StrictMode effects and later moderation mounts for this page lifetime. */
export function warmEventFunctionsOnce(): Promise<WarmupResult> {
  return automaticWarmup ??= prepareEvents(3);
}

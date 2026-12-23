import { clearPreflightImageObservations } from '../preflight/imageObservations';
import { httpsCallable } from 'firebase/functions';
import { getFirebaseFunctions } from '../../services/firebase/functions';
import { quizMediaBlobCache } from '../media/mediaBlobCache';

let epoch = 0;
const stops = new Set<() => void>();
export function invalidatePrivateAccess() { epoch++; quizMediaBlobCache.clear(); clearPreflightImageObservations(); stops.forEach(stop => stop()); stops.clear(); }
function decode(value: unknown, Timestamp: typeof import('firebase/firestore').Timestamp): unknown {
  if (Array.isArray(value)) return value.map(item => decode(item, Timestamp));
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    if (typeof record.$timestamp === 'number' && Object.keys(record).length === 1) return Timestamp.fromMillis(record.$timestamp);
    const decoded = { ...record };
    for (const key of Object.keys(record)) {
      const field = record[key];
      if (field && typeof field === 'object') decoded[key] = decode(field, Timestamp);
    }
    return decoded;
  }
  return value;
}
export async function accessCall<T>(name: string, data: Record<string, unknown> = {}): Promise<T> {
  const current = epoch;
  try {
    const [result, { Timestamp }] = await Promise.all([
      httpsCallable<Record<string, unknown>, T>(getFirebaseFunctions(), name)(data), import('firebase/firestore'),
    ]);
    if (current !== epoch) throw new Error('Přihlášení nebo oprávnění se změnilo.');
    return decode(result.data, Timestamp) as T;
  } catch (failure) {
    const code = failure && typeof failure === 'object' && 'code' in failure && typeof failure.code === 'string' ? failure.code : 'unknown';
    if (failure instanceof Error) {
      failure.message = `${failure.message} (${name}: ${code})`;
      throw failure;
    }
    throw Object.assign(new Error(`Požadavek nelze dokončit. (${name}: ${code})`, { cause: failure }), { code });
  }
}
export const privateRead = <T,>(operation: string, data: Record<string, unknown> = {}) => accessCall<T>('readAccessData', { operation, ...data });
export interface PrivateDocument { id: string; data: Record<string, unknown> }
/** Bounded polling avoids downloading contact/answer documents to redact them in a browser. */
export function watchPrivate<T>(operation: string, data: Record<string, unknown> | (() => Record<string, unknown>), receive: (value: T) => void, fail: (error: Error) => void, interval = 2000, onInvalidate?: () => void) {
  let stopped = false, timer: ReturnType<typeof setTimeout>;
  const stop = () => { stopped = true; clearTimeout(timer); stops.delete(invalidate); };
  const invalidate = () => {
    if (stopped) return;
    stop(); onInvalidate?.();
  };
  stops.add(invalidate);
  const poll = async () => {
    try {
      const result = await privateRead<T>(operation, typeof data === 'function' ? data() : data);
      if (!stopped) receive(result);
    } catch (error) {
      if (!stopped) { fail(error instanceof Error ? error : new Error('Obsah nelze načíst.')); stop(); }
    }
    if (!stopped) timer = setTimeout(() => void poll(), interval);
  };
  void poll();
  return stop;
}

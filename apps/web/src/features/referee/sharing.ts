import type { Credential } from './api';

const storageKey = (eventId: string) => 'referee-access-v2:' + eventId;
const legacyKey = (eventId: string) => 'referee-access-v1:' + eventId;
export const refereeAccessMessages = {
  'not-found': 'Odkaz je neplatný nebo byl nahrazen novým. Otevřete znovu odkaz nebo QR od organizátora.',
  revoked: 'Organizátor tento přístup odebral.',
  expired: 'Platnost odkazu vypršela. Požádejte organizátora o nový odkaz.',
  'issuer-inactive': 'Přístup zneplatněn – správce, který ho vydal, už nemá oprávnění. Požádejte o nový odkaz.',
  'event-closed': 'Akce už není otevřená pro zápis bodů.',
};
export type RefereeAccessReason = keyof typeof refereeAccessMessages;
export function refereeAccessReason(issue: unknown): RefereeAccessReason | null {
  const error = issue as { code?: string; details?: { refereeAccess?: unknown } } | null;
  const reason = error?.details?.refereeAccess;
  return error?.code === 'functions/permission-denied' && typeof reason === 'string' && Object.hasOwn(refereeAccessMessages, reason) ? reason as RefereeAccessReason : null;
}
function validCredential(value: unknown, eventId: string): value is Credential & { expiresAt?: unknown } {
  const data = value as Partial<Credential> | null;
  return data?.eventId === eventId && typeof data.accessId === 'string' && /^[A-Za-z0-9_-]{1,150}$/u.test(data.accessId)
    && typeof data.key === 'string' && /^[A-Za-z0-9_-]{43}$/u.test(data.key);
}
// An older tab must not overwrite or remove a replacement link.
function hasReplacement(eventId: string, { accessId, key }: Credential) {
  let stored: unknown;
  try { stored = JSON.parse(localStorage.getItem(storageKey(eventId)) ?? 'null'); } catch { return false; }
  return validCredential(stored, eventId) && (stored.accessId !== accessId || stored.key !== key);
}
export function rememberReferee(credential: Credential, expiresAt: string | null) {
  try {
    if (expiresAt !== null && hasReplacement(credential.eventId, credential)) return;
    localStorage.setItem(storageKey(credential.eventId), JSON.stringify({ ...credential, expiresAt }));
  } catch { /* Storage may be unavailable; the open panel still works. */ }
}
export function consumeRefereeAccess(eventId: string): { credential: Credential | null; reason: RefereeAccessReason | null } {
  const fragment = window.location.hash;
  // Remove secrets before SDK requests, including invalid inputs. replaceState also removes this history entry's fragment.
  if (fragment) window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
  let legacy: string | null = null;
  try { legacy = sessionStorage.getItem(legacyKey(eventId)); sessionStorage.removeItem(legacyKey(eventId)); } catch { /* Storage may be disabled. */ }
  try {
    const link = fragment ? new URLSearchParams(fragment.slice(1)) : null;
    const stored = link ? null : localStorage.getItem(storageKey(eventId));
    const data: unknown = link ? { eventId, accessId: link.get('access'), key: link.get('key') } : JSON.parse(stored ?? legacy ?? 'null');
    if (validCredential(data, eventId)) {
      const { expiresAt } = data;
      if (expiresAt != null) {
        const expiry = typeof expiresAt === 'string' ? Date.parse(expiresAt) : NaN;
        if (!Number.isFinite(expiry)) { forgetReferee(eventId); return { credential: null, reason: 'not-found' }; }
        // Only the server decides expiry. Allow seven days of device clock skew before cleanup.
        if (expiry + 7 * 86400000 < Date.now()) { forgetReferee(eventId); return { credential: null, reason: 'expired' }; }
      }
      const credential = { eventId, accessId: data.accessId, key: data.key };
      if (!stored) rememberReferee(credential, null);
      return { credential, reason: null };
    }
  } catch { /* Invalid or unavailable storage is treated as a missing link. */ }
  forgetReferee(eventId); return { credential: null, reason: 'not-found' };
}
export function forgetReferee(eventId: string, credential?: Credential) {
  try {
    if (credential && hasReplacement(eventId, credential)) return;
    localStorage.removeItem(storageKey(eventId));
  } catch { /* Storage may be disabled. */ }
  try { sessionStorage.removeItem(legacyKey(eventId)); } catch { /* Storage may be disabled. */ }
}

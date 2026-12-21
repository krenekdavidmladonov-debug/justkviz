import { emulatorEndpoint } from './emulatorEndpoint';
import { connectFirestoreEmulator, disableNetwork, enableNetwork, getFirestore, type Firestore } from 'firebase/firestore';

import { getFirebaseAppContext } from './app';

let firestoreService: Firestore | undefined;
let firestoreOrigin = 'https://firestore.googleapis.com';

export function getFirebaseFirestore(): Firestore {
  if (firestoreService) return firestoreService;

  const { app, config } = getFirebaseAppContext();
  const db = getFirestore(app);

  if (config.useEmulators) {
    const endpoint = emulatorEndpoint(config.options.projectId, 'FIRESTORE');
    connectFirestoreEmulator(db, endpoint.host, endpoint.port);
    firestoreOrigin = endpoint.origin;
  }

  firestoreService = db;
  return firestoreService;
}

// A broken Listen stream can retry for tens of seconds before the SDK reports offline.
// Only use observable HTTP failures to invalidate the view, never to confirm a snapshot.
export function observeListenFailure(invalidate: () => void) {
  if (!globalThis.PerformanceObserver?.supportedEntryTypes?.includes('resource')
    || !globalThis.PerformanceResourceTiming || !('responseStatus' in PerformanceResourceTiming.prototype)) return;
  let visibleStatus = false, failures = 0;
  const observer = new PerformanceObserver(list => {
    const listen = firestoreOrigin + '/google.firestore.v1.Firestore/Listen/channel?';
    for (const entry of list.getEntries() as PerformanceResourceTiming[]) {
      if (entry.initiatorType !== 'fetch' || !entry.name.startsWith(listen)) continue;
      if (entry.responseStatus === 200) { visibleStatus = true; failures = 0; }
      else if (visibleStatus && entry.responseStatus === 0 && ++failures === 2) invalidate();
    }
  });
  observer.observe({ type: 'resource' });
  return { stop: () => observer.disconnect(), reset: () => { failures = 0; } };
}

// Used only by the standalone projector tab. Restarting also cancels the SDK's retry delay.
export async function restartProjectorNetwork() {
  const db = getFirebaseFirestore();
  await disableNetwork(db);
  await enableNetwork(db);
}

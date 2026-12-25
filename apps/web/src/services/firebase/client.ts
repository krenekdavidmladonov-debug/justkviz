import { connectStorageEmulator, getStorage } from 'firebase/storage';
import { getFirebaseAppContext } from './app';
import { getFirebaseAuth } from './auth';
import { emulatorEndpoint } from './emulatorEndpoint';
import { getFirebaseFirestore } from './firestore';
import { getFirebaseFunctions } from './functions';

function createServices() {
  const { app, config } = getFirebaseAppContext();
  const auth = getFirebaseAuth(), db = getFirebaseFirestore(), functions = getFirebaseFunctions();
  const storage = getStorage(app);
  if (config.useEmulators) {
    const { host, port } = emulatorEndpoint(config.options.projectId, 'STORAGE');
    connectStorageEmulator(storage, host, port);
  }
  return { auth, db, functions, storage };
}

export type FirebaseServices = Readonly<ReturnType<typeof createServices>>;
let services: FirebaseServices | undefined;
export const getFirebaseServices = () => services ??= createServices();

import { connectFunctionsEmulator, getFunctions, type Functions } from 'firebase/functions';
import { getFirebaseAppContext } from './app';
import { getFirebaseAuth } from './auth';
import { emulatorEndpoint } from './emulatorEndpoint';

let service: Functions | undefined;

export function getFirebaseFunctions() {
  if (service) return service;
  const { config } = getFirebaseAppContext();
  const functions = getFunctions(getFirebaseAuth().app, 'europe-west1');
  if (config.useEmulators) {
    const { host, port } = emulatorEndpoint(config.options.projectId, 'FUNCTIONS');
    connectFunctionsEmulator(functions, host, port);
  }
  service = functions;
  return service;
}

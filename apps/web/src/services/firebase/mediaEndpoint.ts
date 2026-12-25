import { emulatorEndpoint } from './emulatorEndpoint';
import { getFirebaseAppContext } from './app';

function endpoint(name: 'readQuizMedia' | 'generatePrintArtifact'): string {
  const { config } = getFirebaseAppContext();
  const project = config.options.projectId;
  if (!project) throw new Error('Chybí Firebase project ID.');
  return config.useEmulators
    ? `${emulatorEndpoint(project, 'FUNCTIONS').origin}/${project}/europe-west1/${name}`
    : `https://europe-west1-${project}.cloudfunctions.net/${name}`;
}

export const quizMediaEndpoint = () => new URL(endpoint('readQuizMedia'));
export const printArtifactEndpoint = () => endpoint('generatePrintArtifact');

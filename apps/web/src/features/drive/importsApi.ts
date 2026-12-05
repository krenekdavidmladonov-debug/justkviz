import { parseQuizAsset } from '@filmovy-kviz/quiz-domain';
import { accessCall } from '../access/api';

export const driveImportFields = ['mediaSource', 'questionImage', 'answerImage', 'backgroundImage'] as const;
export type DriveImportField = typeof driveImportFields[number];
export interface DriveImportTarget { readonly quizId: string; readonly slideId: string; readonly field: DriveImportField }
export type DriveImportStatus = 'queued' | 'processing' | 'ready' | 'failed' | 'stale';
export const localMediaFailureCodes = ['source-too-large', 'output-too-large', 'deadline-exceeded', 'source-unavailable', 'format-unavailable', 'network', 'invalid-media', 'process-failed'] as const;
const driveImportErrorCodes = [...localMediaFailureCodes, 'processing-failed', 'invalid-output', 'artifact-changed', 'source-changed', 'connection-changed', 'membership-changed'] as const;
export type DriveImportErrorCode = typeof driveImportErrorCodes[number];
export const driveImportErrorMessages: Record<DriveImportErrorCode, string> = {
  'source-too-large': 'Zdrojové video přesahuje povolenou velikost. Zvolte jiné video.',
  'output-too-large': 'Hotová ukázka je příliš velká. Zkraťte úsek nebo zvolte jiné video.',
  'deadline-exceeded': 'Příprava ukázky překročila časový limit. Zkuste to znovu nebo zkraťte úsek.',
  'source-unavailable': 'Zdrojové video je na YouTube nedostupné nebo věkově omezené. Zvolte jiné video.',
  'format-unavailable': 'YouTube neposkytuje vhodný formát pro tuto ukázku. Zvolte jiné video.',
  network: 'Připojení při přípravě ukázky selhalo. Zkontrolujte internet a zkuste to znovu.',
  'invalid-media': 'Ukázka nemá platný podporovaný obsah. Zvolte jiné video.',
  'process-failed': 'Nástroj pro přípravu ukázky selhal. Zkuste to znovu a při opakování zkontrolujte log pomocníka.',
  'processing-failed': 'Nepodařilo se uložit na Disk. Zkuste to znovu a při opakování zkontrolujte log pomocníka.',
  'invalid-output': 'Připravená ukázka neprošla kontrolou. Zvolte jiné video nebo upravte úsek.',
  'artifact-changed': 'Připravený soubor se změnil. Zkuste přípravu znovu.',
  'source-changed': 'Zdroj ukázky se změnil. Uložte změny a připravte ukázku znovu.',
  'connection-changed': 'Připojení Google Disku se změnilo. Ověřte připojení a zkuste to znovu.',
  'membership-changed': 'Oprávnění pro přípravu ukázky se změnila. Obnovte přihlášení a ověřte oprávnění.',
};
export function driveImportErrorMessage(code?: DriveImportErrorCode): string {
  return driveImportErrorMessages[code ?? 'processing-failed'];
}
export interface DriveImportResult { readonly jobId: string; readonly status: DriveImportStatus; readonly reference?: string; readonly execution?: 'local' | 'cloud'; readonly errorCode?: DriveImportErrorCode; readonly retryPending?: true }

function result(value: unknown, quizId: string): DriveImportResult {
  if (!value || typeof value !== 'object' || !('jobId' in value) || typeof value.jobId !== 'string'
    || !/^[A-Za-z0-9_-]{1,200}$/u.test(value.jobId) || !('status' in value) || typeof value.status !== 'string'
    || !['queued', 'processing', 'ready', 'failed', 'stale'].includes(value.status)) throw new Error('Neplatný stav ukládání média.');
  const reference = 'reference' in value ? value.reference : undefined;
  const execution = 'execution' in value ? value.execution : undefined;
  if (reference !== undefined && (typeof reference !== 'string' || parseQuizAsset(reference)?.quizId !== quizId)) throw new Error('Neplatný stav ukládání média.');
  if (execution !== undefined && execution !== 'local' && execution !== 'cloud') throw new Error('Neplatný stav ukládání média.');
  const candidate = 'errorCode' in value ? value.errorCode : undefined;
  const errorCode = typeof candidate === 'string' && driveImportErrorCodes.includes(candidate as DriveImportErrorCode) ? candidate as DriveImportErrorCode : undefined;
  const retryPending = execution === 'local' && value.status === 'failed' && 'retryPending' in value && value.retryPending === true;
  return { ...(retryPending ? { retryPending: true } : {}), ...(errorCode === undefined ? {} : { errorCode }), jobId: value.jobId, status: value.status as DriveImportStatus, ...(reference === undefined ? {} : { reference }), ...(execution === undefined ? {} : { execution }) };
}
export async function requestDriveMediaImport(target: DriveImportTarget): Promise<DriveImportResult> {
  return result(await accessCall<unknown>('requestDriveMediaImport', { ...target }), target.quizId);
}
export async function readDriveMediaImport(target: DriveImportTarget, jobId: string): Promise<DriveImportResult> {
  return result(await accessCall<unknown>('readDriveMediaImport', { ...target, jobId }), target.quizId);
}

import { getApp } from 'firebase-admin/app';
import { getStorage } from 'firebase-admin/storage';
import { mediaBucketName } from './environment.js';
export function mediaBucket(): ReturnType<ReturnType<typeof getStorage>['bucket']> {
  const app = getApp(), projectId = app.options.projectId ?? process.env.GCLOUD_PROJECT ?? '';
  return getStorage(app).bucket(mediaBucketName(projectId, app.options.storageBucket, process.env));
}

export type StorageFile = ReturnType<ReturnType<typeof mediaBucket>['file']>;
export type StoredMetadata = StorageFile['metadata'];

export function storageGeneration(value: unknown): value is string {
  // The SDK's File generation selector is converted to a number.
  return typeof value === 'string' && /^[1-9]\d*$/u.test(value) && Number.isSafeInteger(Number(value));
}

export async function readMetadata(file: Pick<StorageFile, 'getMetadata'>): Promise<StoredMetadata | undefined> {
  try {
    return (await file.getMetadata())[0];
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && Number(error.code) === 404) return undefined;
    throw error;
  }
}

export function* uploadChunks(bytes: Buffer) {
  for (let start = 0; start < bytes.length; start += 64 * 1024) yield bytes.subarray(start, start + 64 * 1024);
}

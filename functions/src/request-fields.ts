import { HttpsError } from 'firebase-functions/v2/https';

export function isObject(value: unknown): value is Record<string, unknown> {
  return value !== null && !Array.isArray(value) && typeof value === 'object';
}

export function requiredId(data: unknown, field: string): string {
  if (!isObject(data) || typeof data[field] !== 'string') {
    throw new HttpsError('invalid-argument', `${field} is required.`);
  }
  const value = data[field];
  if (value.length === 0 || value.length > 1_500 || value.includes('/')) {
    throw new HttpsError('invalid-argument', `${field} is invalid.`);
  }
  return value;
}

export function nonNegativeInteger(data: unknown, field: string): number {
  if (!isObject(data) || !Number.isInteger(data[field]) || (data[field] as number) < 0) {
    throw new HttpsError('invalid-argument', `${field} must be a non-negative integer.`);
  }
  return data[field] as number;
}

export function expectedRevision(data: unknown, field = 'expectedRevision') {
  return nonNegativeInteger(data, field);
}

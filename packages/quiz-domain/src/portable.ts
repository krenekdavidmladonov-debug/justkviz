import { ownedMediaTypes } from './media-assets.js';
import type { SlideDesign } from './design.js';
import type { OfflineMediaKind, OfflineRound, OfflineScore } from './offline-event.js';

export const portablePartBytes = 8 * 1024 * 1024;
export const portableFileBytes = 300 * 1024 * 1024;

/** ZIP-only size allowance. Keep the same kind/MIME pairs as ordinary owned media. */
export function validPortableDriveMedia(kind: unknown, type: unknown, size: unknown) {
  return (kind === 'image' || kind === 'audio' || kind === 'video') && typeof type === 'string'
    && (ownedMediaTypes[kind] as readonly string[]).includes(type)
    && typeof size === 'number' && Number.isSafeInteger(size) && size > 0 && size <= portableFileBytes;
}

export interface PortableSlide {
  position: number;
  title: string;
  text: string;
  round: string;
  roundId: string;
  boundary: boolean;
  questionNumber?: number;
  design: Omit<SlideDesign, 'backgroundImage' | 'logoImage'>;
  answerDesign: Omit<SlideDesign, 'backgroundImage' | 'logoImage'>;
  backdrop?: number;
  answerBackdrop?: number;
  logo?: number;
  answerLogo?: number;
  question: boolean;
  recap: boolean;
  options: readonly string[];
  note: string;
  answer: string;
  explanation: string;
  start: number;
  end: number | null;
  prompt: number[];
  background: number[];
  revealed: number[];
}
export interface PortableMedia {
  index: number;
  kind: OfflineMediaKind;
  positions: number[];
  size?: number;
  /** Whole-file pin for multipart private Drive downloads. */
  sha256?: string;
  missing?: string;
}
export interface PortableBackup {
  eventId: string;
  exportId: string;
  title: string;
  startsAt: number;
  issuedAt: number;
  teams: { id: string; name: string }[];
  rounds: readonly OfflineRound[];
  scores: readonly OfflineScore[];
  slides: PortableSlide[];
  media: PortableMedia[];
  cues: number[];
  results: { interim: number[]; final: number[] };
}

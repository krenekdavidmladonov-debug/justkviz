import type { SlideDesign } from './design.js';
import type { OfflineMediaKind, OfflineRound, OfflineScore } from './offline-event.js';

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

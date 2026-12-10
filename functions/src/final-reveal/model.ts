import { finalModel } from '@filmovy-kviz/quiz-domain';
import { HttpsError } from 'firebase-functions/v2/https';
export { revealRanks, type FinalAction } from '@filmovy-kviz/quiz-domain';

export const { initialFinal, finalHistoryRows, advanceFinal, publicFinalPage } = finalModel((code, message) => new HttpsError(code, message));

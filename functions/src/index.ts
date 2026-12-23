import { onRequest } from 'firebase-functions/v2/https';

export {
  createLiveSession, endLiveSession, startIntro, selectRecapQuestion,
  goToSlide, nextSlide, previousSlide, revealAnswer, hideAnswer,
  playMedia, stopMedia, finishMedia, replayMedia, reportMediaPlayback,
} from './live/callables.js';

export {
  createQuiz, duplicateQuiz, updateQuizMetadata, repairQuizPreflightIssue,
  createQuizRound, duplicateQuizRound, updateQuizRound, moveQuizRound, removeQuizRound,
  createQuizSlide, duplicateQuizSlide, updateQuizSlide, deleteQuizSlide,
  moveQuizQuestionToRound, moveQuizSlide, reorderQuizQuestion,
} from './editor/callables.js';

export { archiveEvent, cancelEvent, createEvent, lockEventQuiz, updateEvent } from './events/callables.js';
export { generatePrintArtifact } from './print/endpoint.js';

export {
  adminCancelEventRegistration, adminAddEventTeam, adminUpdateEventTeam,
  configureEventRegistration, createEventRegistration, getEventRegistration,
  updateEventRegistration, cancelEventRegistration,
} from './registrations/callables.js';

export const health = onRequest({ region: 'europe-west1', cors: false }, (_request, response) => {
  response.status(200).json({ status: 'ok' });
});
export { saveEventScore } from './scoring/callables.js';

export { listRefereeAccess, issueRefereeAccess, changeRefereeAccess, readRefereeEvent, readRefereeHistory, saveRefereeScore } from './referee/callables.js';

export { createEventLiveSession, previewInterimResults, controlInterimResults } from './leaderboard/callables.js';

export { previewFinalResults, controlFinalReveal } from './final-reveal/callables.js';
export { configureEventShow, readEventShowPreferences } from './show-mode/callables.js';

export { dispatchRegistrationEmail, deliverEmailTask } from './email/worker.js';

export { previewEventTeamMessage, createEventTeamMessage, listEventTeamMessages, getEventTeamMessage } from './email/team-callables.js';

export { beginQuizMediaUpload, finalizeQuizMediaUpload } from './media/callables.js';
export { readQuizMedia } from './media/endpoint.js';
export { readLocalEventMediaManifest } from './media/local-event-manifest.js';
export { readLocalEventMediaAuthorization, readLocalProjectorMediaAuthority } from './media/local-projector-media.js';
export { readLocalImageManifest, authorizeLocalImageBackup, readLocalImageAuthority } from './media/local-image-backup.js';

export { getMyAccess, listAccessUsers, createAccessInvitation, changeAccessInvitation, acceptAccessInvitation, updateAccessMembership, listAccessAudit, revokeMySessions } from './access/callables.js';
export { readAccessData } from './access/reads.js';

export { completeEvent, trashEvent, restoreEvent } from './events/management.js';
export { deleteEvent } from './events/deletion.js';
export { trashQuiz, restoreQuiz } from './quizzes/management.js';
export { readDriveConnection, beginDriveConnection, completeDriveConnection, getDriveFolderPicker, selectDriveFolder, createDriveMediaFolder, disconnectDriveConnection } from './drive/callables.js';
export { requestDriveMediaImport, readDriveMediaImport } from './drive/import-callables.js';
export { processDriveMediaImport } from './drive/import-worker.js';
export { configureDriveMediaCompanion, driveMediaCompanion } from './drive/local-companion.js';
export { prepareOfflineEvent, readOfflineTrust, authorizeOfflineEvent } from './offline/prepare.js';
export { previewOfflineSync, commitOfflineSync } from './offline/sync.js';

export { configurePublicEventResults } from './events/public-results.js';

export { runEventRetention } from './retention/scheduler.js';

export { resetEventScores } from './scoring/reset.js';

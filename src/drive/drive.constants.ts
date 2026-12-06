export const DRIVE_QUEUE = 'drive-imports';
export const RUN_IMPORT_JOB = 'run-import';

export interface RunImportJob {
  importId: string;
}

/** Read-only: list the chosen folder and download its images. Nothing is ever written to Drive. */
export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.readonly';

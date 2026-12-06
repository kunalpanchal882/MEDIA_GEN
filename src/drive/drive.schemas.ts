import { z } from 'zod';

/** A Drive file or folder id; also guards the ids interpolated into Drive search queries. */
const driveId = z.string().regex(/^[\w-]{10,200}$/, 'Not a Google Drive id');

/** Accepts a folder id or a folder link (https://drive.google.com/drive/folders/<id>). */
export const folderRefSchema = z
  .string()
  .trim()
  .transform((value) => value.match(/\/folders\/([\w-]+)/)?.[1] ?? value)
  .pipe(driveId);

export const createImportSchema = z.object({
  connectionId: z.uuid(),
  folder: folderRefSchema,
  recursive: z.boolean().default(false),
  license: z.string().trim().min(1).max(200),
  rightsHolder: z.string().trim().min(1).max(200),
});
export type CreateImport = z.infer<typeof createImportSchema>;

export const oauthCallbackSchema = z.union([
  z.object({ code: z.string().min(1), state: z.string().min(1) }),
  z.object({ error: z.string().min(1), state: z.string().optional() }),
]);
export type OauthCallback = z.infer<typeof oauthCallbackSchema>;

export const listFoldersSchema = z.object({
  parentId: z.union([z.literal('root'), driveId]).default('root'),
  cursor: z.string().max(2000).optional(),
});
export type ListFolders = z.infer<typeof listFoldersSchema>;

export const uuidSchema = z.uuid();

export interface ImportProgress {
  found: number;
  imported: number;
  alreadyImported: number;
  duplicates: number;
  rejected: number;
  failed: number;
}

export interface ImportIssue {
  fileId: string;
  name: string;
  outcome: 'duplicate' | 'rejected' | 'failed';
  reason: string;
}

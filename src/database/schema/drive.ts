import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  jsonb,
  pgEnum,
  snakeCase,
  text,
  timestamp,
  uuid,
} from 'drizzle-orm/pg-core';
import type { ImportIssue, ImportProgress } from '../../drive/drive.schemas.js';

/** A Google account that granted read access to its Drive; the refresh token is stored encrypted. */
export const driveConnections = snakeCase.table('drive_connections', {
  id: uuid().primaryKey().defaultRandom(),
  googleEmail: text().notNull().unique(),
  refreshTokenEncrypted: text().notNull(),
  createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp({ withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => sql`now()`),
});

/** A pending consent: the CSRF `state` and PKCE verifier, used once within its expiry. */
export const driveOauthStates = snakeCase.table('drive_oauth_states', {
  state: text().primaryKey(),
  codeVerifier: text().notNull(),
  expiresAt: timestamp({ withTimezone: true }).notNull(),
});

export const driveImportStatus = pgEnum('drive_import_status', [
  'queued',
  'running',
  'completed',
  'failed',
]);

export const driveImports = snakeCase.table(
  'drive_imports',
  {
    id: uuid().primaryKey().defaultRandom(),
    connectionId: uuid().references(() => driveConnections.id, {
      onDelete: 'set null',
    }),
    folderId: text().notNull(),
    folderName: text().notNull(),
    recursive: boolean().notNull(),
    license: text().notNull(),
    rightsHolder: text().notNull(),
    status: driveImportStatus().notNull().default('queued'),
    progress: jsonb().$type<ImportProgress>().notNull(),
    issues: jsonb().$type<ImportIssue[]>().notNull(),
    error: text(),
    createdAt: timestamp({ withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp({ withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => sql`now()`),
  },
  (t) => [index('drive_imports_connection_idx').on(t.connectionId)],
);

export type DriveConnection = typeof driveConnections.$inferSelect;
export type DriveImport = typeof driveImports.$inferSelect;

import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, gt, inArray, lt } from 'drizzle-orm';
import type { Database } from '../../database/database.js';
import {
  driveConnections,
  driveImports,
  driveOauthStates,
  type DriveConnection,
  type DriveImport,
} from '../../database/schema/drive.js';
import type {
  CreateImport,
  ImportIssue,
  ImportProgress,
} from '../drive.schemas.js';

const EMPTY_PROGRESS: ImportProgress = {
  found: 0,
  imported: 0,
  alreadyImported: 0,
  duplicates: 0,
  rejected: 0,
  failed: 0,
};

@Injectable()
export class DriveRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  /** Stores a pending consent and drops the expired ones. */
  async saveState(
    state: string,
    codeVerifier: string,
    expiresAt: Date,
  ): Promise<void> {
    await this.db
      .delete(driveOauthStates)
      .where(lt(driveOauthStates.expiresAt, new Date()));
    await this.db
      .insert(driveOauthStates)
      .values({ state, codeVerifier, expiresAt });
  }

  /** Takes a consent state once: deleted as it is read, and only if it has not expired. */
  async consumeState(state: string): Promise<string | undefined> {
    const [row] = await this.db
      .delete(driveOauthStates)
      .where(
        and(
          eq(driveOauthStates.state, state),
          gt(driveOauthStates.expiresAt, new Date()),
        ),
      )
      .returning({ codeVerifier: driveOauthStates.codeVerifier });
    return row?.codeVerifier;
  }

  /** One connection per Google account: reconnecting replaces its token. */
  async upsertConnection(
    googleEmail: string,
    refreshTokenEncrypted: string,
  ): Promise<DriveConnection> {
    const [row] = await this.db
      .insert(driveConnections)
      .values({ googleEmail, refreshTokenEncrypted })
      .onConflictDoUpdate({
        target: driveConnections.googleEmail,
        set: { refreshTokenEncrypted },
      })
      .returning();
    return row;
  }

  async findConnection(id: string): Promise<DriveConnection | undefined> {
    const [row] = await this.db
      .select()
      .from(driveConnections)
      .where(eq(driveConnections.id, id));
    return row;
  }

  async deleteConnection(id: string): Promise<DriveConnection | undefined> {
    const [row] = await this.db
      .delete(driveConnections)
      .where(eq(driveConnections.id, id))
      .returning();
    return row;
  }

  async createImport(
    input: CreateImport & { folderName: string },
  ): Promise<DriveImport> {
    const [row] = await this.db
      .insert(driveImports)
      .values({
        connectionId: input.connectionId,
        folderId: input.folder,
        folderName: input.folderName,
        recursive: input.recursive,
        license: input.license,
        rightsHolder: input.rightsHolder,
        progress: EMPTY_PROGRESS,
        issues: [],
      })
      .returning();
    return row;
  }

  async findImport(id: string): Promise<DriveImport | undefined> {
    const [row] = await this.db
      .select()
      .from(driveImports)
      .where(eq(driveImports.id, id));
    return row;
  }

  /** Takes a queued import, or one a crashed worker left running; a rerun restarts its counts. */
  async claimImport(id: string): Promise<DriveImport | undefined> {
    const [row] = await this.db
      .update(driveImports)
      .set({
        status: 'running',
        progress: EMPTY_PROGRESS,
        issues: [],
        error: null,
      })
      .where(
        and(
          eq(driveImports.id, id),
          inArray(driveImports.status, ['queued', 'running']),
        ),
      )
      .returning();
    return row;
  }

  async saveProgress(
    id: string,
    progress: ImportProgress,
    issues: ImportIssue[],
  ): Promise<void> {
    await this.db
      .update(driveImports)
      .set({ progress, issues })
      .where(eq(driveImports.id, id));
  }

  async finishImport(
    id: string,
    status: 'completed' | 'failed',
    error?: string,
  ): Promise<void> {
    await this.db
      .update(driveImports)
      .set({ status, error: error ?? null })
      .where(eq(driveImports.id, id));
  }
}

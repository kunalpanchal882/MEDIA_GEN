import { InjectQueue } from '@nestjs/bullmq';
import {
  ConflictException,
  HttpException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { Queue } from 'bullmq';
import { MAX_UPLOAD_BYTES } from '../common/utils/image.util.js';
import type { DriveImport } from '../database/schema/drive.js';
import { LibraryService } from '../library/library.service.js';
import { DriveAuthService } from './drive-auth.service.js';
import {
  FOLDER_MIME,
  type DriveClient,
  type DriveFile,
} from './drive-client.js';
import {
  DRIVE_QUEUE,
  RUN_IMPORT_JOB,
  type RunImportJob,
} from './drive.constants.js';
import type {
  CreateImport,
  ImportIssue,
  ImportProgress,
  ListFolders,
} from './drive.schemas.js';
import { DriveRepository } from './repository/drive.repository.js';

/** Files downloaded at once; each is then checked and queued for layout extraction by the library. */
const CONCURRENCY = 4;
/** Per-file problems kept on the import record (the counts stay exact beyond this). */
const MAX_ISSUES = 500;

type Outcome = 'imported' | ImportIssue['outcome'];
const COUNTER: Record<Outcome, keyof ImportProgress> = {
  imported: 'imported',
  duplicate: 'duplicates',
  rejected: 'rejected',
  failed: 'failed',
};

export const driveExternalId = (fileId: string) => `gdrive:${fileId}`;

const toImportResponse = (row: DriveImport) => ({
  id: row.id,
  connectionId: row.connectionId,
  folderId: row.folderId,
  folderName: row.folderName,
  recursive: row.recursive,
  status: row.status,
  progress: row.progress,
  issues: row.issues,
  error: row.error,
  createdAt: row.createdAt,
  updatedAt: row.updatedAt,
});

/**
 * Extraction from Google Drive: every JPEG, PNG and WebP in the folder the user chose (optionally its
 * subfolders) goes through the same licence, size, dedupe and VLM steps as an upload. Reruns skip files
 * already in the library.
 */
@Injectable()
export class DriveImportService {
  private readonly logger = new Logger(DriveImportService.name);

  constructor(
    private readonly drive: DriveRepository,
    private readonly auth: DriveAuthService,
    private readonly library: LibraryService,
    @InjectQueue(DRIVE_QUEUE) private readonly queue: Queue<RunImportJob>,
  ) {}

  /** Checks the folder is readable by the connected account, then queues the import. */
  async create(input: CreateImport) {
    const client = await this.auth.client(input.connectionId);
    const folder = await client.getFolder(input.folder);
    const row = await this.drive.createImport({
      ...input,
      folderName: folder.name,
    });
    await this.queue.add(
      RUN_IMPORT_JOB,
      { importId: row.id },
      { jobId: row.id },
    );
    return toImportResponse(row);
  }

  async findOne(id: string) {
    const row = await this.drive.findImport(id);
    if (!row) throw new NotFoundException('Import not found');
    return toImportResponse(row);
  }

  /** Browses folders so the user can pick one at runtime. */
  async listFolders(connectionId: string, { parentId, cursor }: ListFolders) {
    const client = await this.auth.client(connectionId);
    const page = await client.listFolders(parentId, cursor);
    return {
      folders: page.files.map(({ id, name }) => ({ id, name })),
      nextCursor: page.nextPageToken ?? null,
    };
  }

  async run(importId: string): Promise<void> {
    const job = await this.drive.claimImport(importId);
    if (!job) return;
    if (!job.connectionId)
      throw new UnauthorizedException('The Drive connection was removed');

    const client = await this.auth.client(job.connectionId);
    const progress = { ...job.progress };
    const issues: ImportIssue[] = [];
    const pending = [job.folderId];
    const visited = new Set(pending);

    while (pending.length) {
      const folderId = pending.shift()!;
      let pageToken: string | undefined;
      do {
        const page = await client.listChildren(folderId, pageToken);
        pageToken = page.nextPageToken;
        for (const file of page.files) {
          if (
            file.mimeType === FOLDER_MIME &&
            job.recursive &&
            !visited.has(file.id)
          ) {
            visited.add(file.id);
            pending.push(file.id);
          }
        }

        const images = page.files.filter(
          (file) => file.mimeType !== FOLDER_MIME,
        );
        const known = await this.library.findImported(
          images.map((file) => driveExternalId(file.id)),
        );
        const fresh = images.filter(
          (file) => !known.has(driveExternalId(file.id)),
        );
        progress.found += images.length;
        progress.alreadyImported += images.length - fresh.length;

        for (let start = 0; start < fresh.length; start += CONCURRENCY) {
          const batch = fresh.slice(start, start + CONCURRENCY);
          const results = await Promise.all(
            batch.map((file) => this.importFile(client, file, job)),
          );
          results.forEach(({ outcome, reason }, index) => {
            progress[COUNTER[outcome]] += 1;
            if (outcome !== 'imported' && issues.length < MAX_ISSUES) {
              issues.push({
                fileId: batch[index].id,
                name: batch[index].name,
                outcome,
                reason,
              });
            }
          });
        }
        await this.drive.saveProgress(importId, progress, issues);
      } while (pageToken);
    }

    await this.drive.finishImport(importId, 'completed');
    this.logger.log('Drive import completed', { importId, ...progress });
  }

  markFailed(importId: string, error: string): Promise<void> {
    return this.drive.finishImport(importId, 'failed', error);
  }

  private async importFile(
    client: DriveClient,
    file: DriveFile,
    job: DriveImport,
  ): Promise<{ outcome: Outcome; reason: string }> {
    if (Number(file.size ?? 0) > MAX_UPLOAD_BYTES) {
      return {
        outcome: 'rejected',
        reason: `Larger than ${MAX_UPLOAD_BYTES / 1024 / 1024} MB`,
      };
    }
    try {
      await this.library.ingest(await client.download(file.id), {
        source: `https://drive.google.com/file/d/${file.id}`,
        license: job.license,
        rightsHolder: job.rightsHolder,
        externalId: driveExternalId(file.id),
      });
      return { outcome: 'imported', reason: '' };
    } catch (error) {
      // Lost access stops the whole import; anything else is this file's problem.
      if (error instanceof UnauthorizedException) throw error;
      if (error instanceof ConflictException)
        return { outcome: 'duplicate', reason: error.message };
      if (error instanceof HttpException && error.getStatus() < 500) {
        return { outcome: 'rejected', reason: error.message };
      }
      this.logger.warn('Drive file import failed', {
        fileId: file.id,
        error: String(error),
      });
      return {
        outcome: 'failed',
        reason: error instanceof Error ? error.message : String(error),
      };
    }
  }
}

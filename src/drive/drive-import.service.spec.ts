import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { DriveImport } from '../database/schema/drive.js';
import type { LibraryService } from '../library/library.service.js';
import type { DriveAuthService } from './drive-auth.service.js';
import { FOLDER_MIME, type DriveClient } from './drive-client.js';
import { DriveImportService } from './drive-import.service.js';
import type { DriveRepository } from './repository/drive.repository.js';

const image = (id: string, size = '1000') => ({
  id,
  name: `${id}.png`,
  mimeType: 'image/png',
  size,
});
const folder = (id: string) => ({ id, name: id, mimeType: FOLDER_MIME });

function setup(recursive: boolean) {
  const job = {
    id: 'imp-1',
    connectionId: 'conn-1',
    folderId: 'root-folder',
    recursive,
    license: 'Party-owned',
    rightsHolder: 'Party IT cell',
    progress: {
      found: 0,
      imported: 0,
      alreadyImported: 0,
      duplicates: 0,
      rejected: 0,
      failed: 0,
    },
  } as DriveImport;
  const pages: Record<string, { files: object[]; nextPageToken?: string }[]> = {
    'root-folder': [
      {
        files: [image('a'), image('known'), folder('sub')],
        nextPageToken: 'p2',
      },
      {
        files: [
          image('dup'),
          image('small'),
          image('huge', String(50 * 1024 * 1024)),
        ],
      },
    ],
    sub: [{ files: [image('deep'), folder('root-folder')] }],
  };
  const client = {
    listChildren: vi.fn(
      async (folderId: string, token?: string) =>
        pages[folderId][token ? 1 : 0],
    ),
    download: vi.fn(async (id: string) => Buffer.from(id)),
  } as unknown as DriveClient;
  const saveProgress = vi.fn<DriveRepository['saveProgress']>();
  const finishImport = vi.fn();
  const drive = {
    claimImport: vi.fn().mockResolvedValue(job),
    saveProgress,
    finishImport,
  } as unknown as DriveRepository;
  const ingest = vi.fn(async (data: Buffer) => {
    if (data.toString() === 'dup')
      throw new ConflictException('Near-duplicate of design x');
    if (data.toString() === 'small')
      throw new UnprocessableEntityException('Image must be at least 768px');
  });
  const library = {
    findImported: vi.fn(
      async (ids: string[]) =>
        new Set(ids.filter((id) => id === 'gdrive:known')),
    ),
    ingest,
  } as unknown as LibraryService;
  const auth = {
    client: vi.fn().mockResolvedValue(client),
  } as unknown as DriveAuthService;
  const service = new DriveImportService(drive, auth, library, {} as never);
  return { service, ingest, saveProgress, finishImport };
}

describe('DriveImportService.run', () => {
  it('imports new images across pages, skips known ones and records every outcome', async () => {
    const { service, ingest, saveProgress, finishImport } = setup(false);
    await service.run('imp-1');

    expect(ingest).toHaveBeenCalledWith(Buffer.from('a'), {
      source: 'https://drive.google.com/file/d/a',
      license: 'Party-owned',
      rightsHolder: 'Party IT cell',
      externalId: 'gdrive:a',
    });
    const [, progress, issues] = saveProgress.mock.calls.at(-1)!;
    expect(progress).toEqual({
      found: 5,
      imported: 1,
      alreadyImported: 1,
      duplicates: 1,
      rejected: 2,
      failed: 0,
    });
    expect(issues.map((issue) => [issue.fileId, issue.outcome])).toEqual([
      ['dup', 'duplicate'],
      ['small', 'rejected'],
      ['huge', 'rejected'],
    ]);
    expect(finishImport).toHaveBeenCalledWith('imp-1', 'completed');
  });

  it('walks subfolders once each when recursive', async () => {
    const { service, saveProgress } = setup(true);
    await service.run('imp-1');
    const [, progress] = saveProgress.mock.calls.at(-1)!;
    expect(progress).toMatchObject({ found: 6, imported: 2 });
  });
});

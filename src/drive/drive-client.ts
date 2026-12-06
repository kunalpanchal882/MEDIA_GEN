import { NotFoundException, UnauthorizedException } from '@nestjs/common';
import type { OAuth2Client } from 'google-auth-library';

type RequestOptions = Parameters<OAuth2Client['request']>[0];

const API = 'https://www.googleapis.com/drive/v3';
export const FOLDER_MIME = 'application/vnd.google-apps.folder';
export const IMAGE_MIMES = ['image/jpeg', 'image/png', 'image/webp'];

export interface DriveFile {
  id: string;
  name: string;
  mimeType: string;
  size?: string;
}

interface FileList {
  files: DriveFile[];
  nextPageToken?: string;
}

/** Shared drives included: a folder the user can open is a folder the import can read. */
const ALL_DRIVES = { supportsAllDrives: true, includeItemsFromAllDrives: true };

/** The few Drive v3 calls an import needs, as the connected Google account (read-only scope). */
export class DriveClient {
  constructor(private readonly auth: OAuth2Client) {}

  async accountEmail(): Promise<string> {
    const about = await this.call<{ user: { emailAddress: string } }>({
      url: `${API}/about`,
      params: { fields: 'user(emailAddress)' },
    });
    return about.user.emailAddress;
  }

  async getFolder(folderId: string): Promise<DriveFile> {
    const file = await this.call<DriveFile>({
      url: `${API}/files/${folderId}`,
      params: { fields: 'id,name,mimeType', supportsAllDrives: true },
    });
    if (file.mimeType !== FOLDER_MIME)
      throw new NotFoundException('Not a folder');
    return file;
  }

  listFolders(parentId: string, pageToken?: string): Promise<FileList> {
    return this.list(
      `'${parentId}' in parents and mimeType = '${FOLDER_MIME}' and trashed = false`,
      pageToken,
    );
  }

  /** One page of a folder's images and subfolders. */
  listChildren(folderId: string, pageToken?: string): Promise<FileList> {
    const types = [...IMAGE_MIMES, FOLDER_MIME]
      .map((mime) => `mimeType = '${mime}'`)
      .join(' or ');
    return this.list(
      `'${folderId}' in parents and trashed = false and (${types})`,
      pageToken,
    );
  }

  async download(fileId: string): Promise<Buffer> {
    const data = await this.call<ArrayBuffer>({
      url: `${API}/files/${fileId}`,
      params: { alt: 'media', supportsAllDrives: true },
      responseType: 'arraybuffer',
    });
    return Buffer.from(data);
  }

  /** `q` is built only from validated ids and constants, never from free text. */
  private list(q: string, pageToken?: string): Promise<FileList> {
    return this.call<FileList>({
      url: `${API}/files`,
      params: {
        q,
        pageToken,
        pageSize: 200,
        orderBy: 'name',
        fields: 'nextPageToken,files(id,name,mimeType,size)',
        ...ALL_DRIVES,
      },
    });
  }

  private async call<T>(options: RequestOptions): Promise<T> {
    try {
      return (await this.auth.request<T>({ ...options, timeout: 60_000 })).data;
    } catch (error) {
      const status = (
        error as { status?: number; response?: { status?: number } }
      ).response?.status;
      if (status === 404)
        throw new NotFoundException(
          'Not found in Drive, or not shared with the connected account',
        );
      if (status === 401 || String(error).includes('invalid_grant')) {
        throw new UnauthorizedException(
          'Google Drive access was revoked or expired; reconnect the account',
        );
      }
      throw error;
    }
  }
}

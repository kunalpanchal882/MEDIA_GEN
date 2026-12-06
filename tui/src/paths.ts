import { existsSync } from 'node:fs';
import { readdir, stat } from 'node:fs/promises';
import { extname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const IMAGE_EXTENSIONS = new Set(['.jpg', '.jpeg', '.png', '.webp']);

/**
 * Paths in typed or dropped text. Terminals paste a dropped file's path: quoted when it has spaces (Windows
 * Terminal), backslash-escaped (macOS), or as a file:// URL; several dropped files arrive space-separated.
 */
export function parsePaths(text: string): string[] {
  const trimmed = text.trim();
  if (!trimmed) return [];
  if (existsSync(trimmed)) return [trimmed];
  const tokens = trimmed.match(/"[^"]+"|'[^']+'|(?:\\ |\S)+/g) ?? [];
  return tokens.map((token) => {
    const path = /^(["']).*\1$/.test(token)
      ? token.slice(1, -1)
      : process.platform === 'win32'
        ? token
        : token.replaceAll('\\ ', ' ');
    return path.startsWith('file://') ? fileURLToPath(path) : path;
  });
}

/** Shows paths back in the field, quoting the ones with spaces so `parsePaths` reads them the same way. */
export const formatPaths = (paths: string[]): string =>
  paths.map((path) => (path.includes(' ') ? `"${path}"` : path)).join(' ');

/** Every image among `paths`: files as given, and the JPEG, PNG and WebP files directly inside folders. */
export async function collectImages(paths: string[]): Promise<string[]> {
  const images: string[] = [];
  for (const path of paths.map((p) => resolve(p))) {
    if (!(await stat(path)).isDirectory()) {
      images.push(path);
      continue;
    }
    for (const name of await readdir(path)) {
      if (IMAGE_EXTENSIONS.has(extname(name).toLowerCase())) images.push(join(path, name));
    }
  }
  return images;
}

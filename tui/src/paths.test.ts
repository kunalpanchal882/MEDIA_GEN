import { afterAll, beforeAll, describe, expect, test } from 'bun:test';
import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { collectImages, formatPaths, parsePaths } from './paths.js';

let dir: string;
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'tui paths '));
  await mkdir(join(dir, 'folder'));
  for (const name of ['folder/a.PNG', 'folder/b.webp', 'folder/notes.txt', 'one.jpg']) {
    await writeFile(join(dir, name), '');
  }
});
afterAll(() => rm(dir, { recursive: true }));

describe('parsePaths', () => {
  test('reads a single dropped path with spaces, quoted or not', () => {
    const file = join(dir, 'one.jpg');
    expect(parsePaths(file)).toEqual([file]);
    expect(parsePaths(`"${file}"\n`)).toEqual([file]);
  });

  test('reads several dropped files and file:// URLs', () => {
    const a = join(dir, 'one.jpg');
    const b = join(dir, 'folder');
    expect(parsePaths(`"${a}" "${b}"`)).toEqual([a, b]);
    expect(parsePaths(pathToFileURL(a).href)).toEqual([a]);
    expect(parsePaths(formatPaths([a, b]))).toEqual([a, b]);
  });
});

test('collectImages keeps files and expands folders to their images', async () => {
  const images = await collectImages([join(dir, 'one.jpg'), join(dir, 'folder')]);
  expect(images.map((path) => relative(dir, path).split(sep).join('/')).sort()).toEqual([
    'folder/a.PNG',
    'folder/b.webp',
    'one.jpg',
  ]);
});

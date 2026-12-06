import { expect, test } from 'bun:test';
import { testRender } from '@opentui/react/test-utils';
import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { UploadScreen } from './upload.js';

test('dropping files fills the image field whatever has focus', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'drop check '));
  const a = join(dir, 'rally poster.png');
  const b = join(dir, 'b.jpg');
  await writeFile(a, '');
  await writeFile(b, '');

  const t = await testRender(<UploadScreen onBack={() => {}} />, { width: 140, height: 20 });
  const settle = async () => {
    await Bun.sleep(100);
    await t.renderOnce();
  };
  await settle();
  await t.mockInput.pressTab();
  await settle();
  await t.mockInput.pressTab();
  await settle();
  await t.mockInput.pasteBracketedText(`"${a}" "${b}"`);
  await settle();
  const frame = t.captureCharFrame();
  expect(frame).toContain('rally poster.png');
  expect(frame).toContain('b.jpg');
  const licenceLine = frame.split(String.fromCharCode(10)).find((line, i, lines) => lines[i - 1]?.includes('Licence'));
  expect(licenceLine).not.toContain('rally');
  t.renderer.destroy();
});

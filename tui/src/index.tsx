import { createCliRenderer } from '@opentui/core';
import { createRoot } from '@opentui/react';
import { App } from './app.js';

const renderer = await createCliRenderer({ exitOnCtrlC: true });
createRoot(renderer).render(<App />);
await new Promise<void>((resolve) => renderer.once('destroy', resolve));
await renderer.closed;
process.exit(0);

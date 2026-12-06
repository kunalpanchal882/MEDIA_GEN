import { useRenderer } from '@opentui/react';
import { useState } from 'react';
import { api, API_URL, type Readiness } from './api.js';
import { usePolling } from './hooks.js';
import { GenerateScreen } from './screens/generate.js';
import { LibraryScreen } from './screens/library.js';
import { UploadScreen } from './screens/upload.js';
import { color } from './theme.js';

type Screen = 'menu' | 'upload' | 'library' | 'generate';

/** Main menu: analyse posters first, then generate from them. */
export function App() {
  const renderer = useRenderer();
  const [screen, setScreen] = useState<Screen>('menu');
  const [readiness, setReadiness] = useState<Readiness>();
  const [offline, setOffline] = useState(false);
  const back = () => setScreen('menu');

  usePolling(
    async () => {
      try {
        setReadiness(await api.readiness());
        setOffline(false);
      } catch {
        setOffline(true);
      }
      return false;
    },
    5000,
    screen === 'menu',
  );

  const locked = !readiness?.retrievable;
  const options = [
    { name: '1. Upload posters', description: 'Add images or a folder; each one is analysed', value: 'upload' },
    { name: '2. Library', description: 'Browse designs and their extracted data', value: 'library' },
    {
      name: `3. Generate poster${locked ? ' (locked)' : ''}`,
      description: locked
        ? 'Needs at least one analysed design: upload first'
        : `${readiness.retrievable} analysed design(s) ready as references`,
      value: 'generate',
    },
    { name: 'Quit', description: '', value: 'quit' },
  ];

  return (
    <box flexDirection="column" flexGrow={1}>
      <box border borderStyle="double" borderColor={color.accent} paddingLeft={1} height={3}>
        <text>
          <strong fg={color.accent}>Poster pipeline</strong>
          <span fg={color.muted}>  {API_URL}  </span>
          {offline ? (
            <span fg={color.error}>API offline</span>
          ) : (
            readiness && (
              <span fg={locked ? color.warn : color.ok}>
                extraction {readiness.activeVersion} · {readiness.retrievable} ready
              </span>
            )
          )}
        </text>
      </box>
      {screen === 'menu' && (
        <box flexDirection="column" flexGrow={1} padding={1}>
          <select
            flexGrow={1}
            focused
            options={options}
            onSelect={(_, option) => {
              if (option?.value === 'quit') renderer.destroy();
              else setScreen(option?.value as Screen);
            }}
          />
          <text fg={color.muted}>↑↓ choose · Enter open · Ctrl+C quit</text>
        </box>
      )}
      {screen === 'upload' && <UploadScreen onBack={back} />}
      {screen === 'library' && <LibraryScreen onBack={back} />}
      {screen === 'generate' && <GenerateScreen onBack={back} />}
    </box>
  );
}

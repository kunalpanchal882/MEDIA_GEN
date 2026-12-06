import { useKeyboard } from '@opentui/react';
import { useState } from 'react';
import { api, type Design, type DesignRow } from '../api.js';
import { AnalysisView } from '../components/analysis-view.js';
import { usePolling } from '../hooks.js';
import { color } from '../theme.js';

const describe = (row: DesignRow) =>
  [
    row.status ?? 'not analysed',
    row.posterType,
    row.confidence === null ? null : `${Math.round(row.confidence * 100)}%`,
    row.needsReview ? 'needs review' : null,
  ]
    .filter(Boolean)
    .join(' · ');

/** Browses the library (refreshed every few seconds) and shows every version's analysis of a design. */
export function LibraryScreen({ onBack }: { onBack: () => void }) {
  const [rows, setRows] = useState<DesignRow[]>([]);
  const [listError, setListError] = useState<string>();
  const [openError, setOpenError] = useState<string>();
  const [highlighted, setHighlighted] = useState(0);
  const [design, setDesign] = useState<Design>();

  useKeyboard((key) => {
    if (key.name !== 'escape') return;
    if (design) setDesign(undefined);
    else onBack();
  });

  usePolling(
    async () => {
      try {
        setRows(await api.listDesigns());
        setListError(undefined);
      } catch (cause) {
        setListError(cause instanceof Error ? cause.message : String(cause));
      }
      return false;
    },
    5000,
    !design,
  );

  async function open(index: number) {
    const row = rows[index];
    if (!row) return;
    try {
      setOpenError(undefined);
      setDesign(await api.getDesign(row.id));
    } catch (cause) {
      setOpenError(cause instanceof Error ? cause.message : String(cause));
    }
  }

  if (design) {
    return (
      <scrollbox focused flexGrow={1} border title={`Design ${design.id}`} padding={1}>
        <box flexDirection="column" gap={1}>
          <text fg={color.muted}>
            {design.source} · {design.width}×{design.height} · ↑↓ scroll · Esc back to list
          </text>
          {design.extractions.map((extraction) => (
            <box key={extraction.version} border borderStyle="single" padding={1}>
              <AnalysisView extraction={extraction} />
            </box>
          ))}
        </box>
      </scrollbox>
    );
  }

  return (
    <box flexDirection="column" flexGrow={1} border title={`Library (${rows.length})`} padding={1}>
      <text fg={color.muted}>↑↓ choose · Enter open · Esc back</text>
      {(listError ?? openError) && <text fg={color.error}>{listError ?? openError}</text>}
      {rows.length === 0 && !listError && <text>No designs yet. Upload posters first.</text>}
      <select
        flexGrow={1}
        focused
        selectedIndex={highlighted}
        options={rows.map((row) => ({
          name: `${row.source}  ${row.id.slice(0, 8)}`,
          description: describe(row),
        }))}
        onChange={(index) => setHighlighted(index)}
        onSelect={(index) => void open(index)}
        showScrollIndicator
      />
    </box>
  );
}

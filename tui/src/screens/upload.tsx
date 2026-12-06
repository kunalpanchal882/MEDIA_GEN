import { useKeyboard, usePaste } from '@opentui/react';
import { existsSync } from 'node:fs';
import { basename } from 'node:path';
import { useState } from 'react';
import { api, ApiError, type Extraction } from '../api.js';
import { AnalysisView } from '../components/analysis-view.js';
import { Field } from '../components/field.js';
import { useFocusCycle, usePolling } from '../hooks.js';
import { collectImages, formatPaths, parsePaths } from '../paths.js';
import { color, statusColor } from '../theme.js';

interface Item {
  file: string;
  designId?: string;
  /** `uploading` and `rejected` are this screen's; the rest are the extraction's status. */
  status: 'uploading' | 'rejected' | Extraction['status'];
  message?: string;
  extraction?: Extraction;
}

/** Uploads posters to the library and follows their analysis until each one is ready or failed. */
export function UploadScreen({ onBack }: { onBack: () => void }) {
  const [form, setForm] = useState({
    path: '',
    source: 'local upload',
    license: '',
    rightsHolder: '',
  });
  const [items, setItems] = useState<Item[]>([]);
  const [selected, setSelected] = useState(0);
  const [error, setError] = useState<string>();
  const running = items.length > 0;
  const [focus, setFocus] = useFocusCycle(4, !running);

  useKeyboard((key) => {
    if (key.name === 'escape') onBack();
  });

  /**
   * Drag and drop: terminals paste a dropped file's path. Pasted text made only of existing paths fills the
   * image field, whichever field has focus; any other paste goes to the focused field as usual.
   */
  usePaste((event) => {
    if (running) return;
    const paths = parsePaths(new TextDecoder().decode(event.bytes));
    if (!paths.length || !paths.every((path) => existsSync(path))) return;
    event.preventDefault();
    setForm((current) => ({ ...current, path: formatPaths(paths) }));
    setError(undefined);
  });

  const update = (index: number, patch: Partial<Item>) =>
    setItems((current) =>
      current.map((item, i) => (i === index ? { ...item, ...patch } : item)),
    );

  async function submit() {
    if (!form.path || !form.license || !form.rightsHolder) {
      setError('Path, licence and rights holder are required');
      return;
    }
    const paths = parsePaths(form.path);
    const missing = paths.find((path) => !existsSync(path));
    if (missing) {
      setError(`Not found: ${missing}`);
      return;
    }
    const files = await collectImages(paths);
    if (!files.length) {
      setError('No JPEG, PNG or WebP files there');
      return;
    }
    setError(undefined);
    setItems(files.map((file) => ({ file, status: 'uploading' })));
    for (const [index, file] of files.entries()) {
      try {
        const design = await api.uploadDesign(file, form);
        update(index, {
          designId: design.id,
          status: design.extractions[0]?.status ?? 'pending',
        });
      } catch (cause) {
        update(index, {
          status: 'rejected',
          message: cause instanceof ApiError ? cause.message : String(cause),
        });
      }
    }
  }

  usePolling(
    async () => {
      const waiting = items.filter((item) => item.designId && item.status === 'pending');
      for (const item of waiting) {
        const design = await api.getDesign(item.designId!);
        const extraction = design.extractions.at(-1);
        if (extraction?.status !== 'pending') {
          update(items.indexOf(item), { status: extraction!.status, extraction });
        }
      }
      return items.every((item) => item.status !== 'uploading' && item.status !== 'pending');
    },
    2000,
    running,
  );

  if (!running) {
    const chosen = parsePaths(form.path).filter((path) => existsSync(path));
    const fields = [
      {
        key: 'path',
        label: 'Images or folders (drop them here, or type paths)',
        placeholder: 'Drag images or a folder onto this window',
      },
      { key: 'source', label: 'Source' },
      { key: 'license', label: 'Licence', placeholder: 'Party-owned' },
      { key: 'rightsHolder', label: 'Rights holder', placeholder: 'Party IT cell' },
    ] as const;
    return (
      <box flexDirection="column" gap={0} padding={1}>
        <text fg={color.muted}>
          Drop files or folders anywhere here · Tab moves between fields · Enter on the last field uploads · Esc back
        </text>
        {fields.map((field, index) => (
          <Field
            key={field.key}
            label={field.label}
            placeholder={'placeholder' in field ? field.placeholder : undefined}
            value={form[field.key]}
            focused={focus === index}
            onInput={(value) => setForm((current) => ({ ...current, [field.key]: value }))}
            onSubmit={() =>
              index === fields.length - 1 ? void submit() : setFocus(index + 1)
            }
          />
        ))}
        {chosen.length > 0 && (
          <text fg={color.ok}>Selected: {chosen.map((path) => basename(path)).join(', ')}</text>
        )}
        {error && <text fg={color.error}>{error}</text>}
      </box>
    );
  }

  const done = items.filter((item) => !['uploading', 'pending'].includes(item.status)).length;
  const current = items[selected];
  return (
    <box flexDirection="row" flexGrow={1} gap={1} padding={1}>
      <box flexDirection="column" width={48} border title={`Uploads ${done}/${items.length}`}>
        <select
          flexGrow={1}
          focused
          options={items.map((item) => ({
            name: basename(item.file),
            description: item.message ?? item.status,
          }))}
          onChange={(index) => setSelected(index)}
          showScrollIndicator
        />
        <text fg={color.muted}>↑↓ choose · Esc back</text>
      </box>
      <scrollbox flexGrow={1} border title="Analysis">
        {current && (
          <box flexDirection="column">
            <text fg={statusColor(current.status)}>
              {basename(current.file)}: {current.status}
              {current.status === 'pending' ? ' (analysing…)' : ''}
            </text>
            {current.message && <text fg={color.error}>{current.message}</text>}
            {current.extraction && <AnalysisView extraction={current.extraction} />}
          </box>
        )}
      </scrollbox>
    </box>
  );
}

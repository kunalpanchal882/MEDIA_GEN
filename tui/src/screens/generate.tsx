import { useKeyboard } from '@opentui/react';
import { join } from 'node:path';
import { useEffect, useState } from 'react';
import {
  api,
  ApiError,
  type Asset,
  type DesignRow,
  type Poster,
  type PosterInput,
} from '../api.js';
import { Field } from '../components/field.js';
import { useFocusCycle, usePolling } from '../hooks.js';
import { color, statusColor } from '../theme.js';

const OUTPUT_DIR = join(import.meta.dir, '..', 'output');

/** The form, in order. Pickers take the numbers shown in the lists; " / " in a text starts a new line. */
const FIELDS = [
  { key: 'reference', label: 'Reference design # (its layout and look)' },
  { key: 'person', label: 'Person # (main person or sender, a leader photo)' },
  { key: 'logo', label: 'Logo #' },
  { key: 'leaders', label: 'Leader row #s, comma-separated (optional)' },
  { key: 'heroPhoto', label: "Hero photo # (optional: a senior leader's own photo, placed untouched)" },
  { key: 'hero', label: 'Painted hero (optional, e.g. Lord Hanuman seated in blessing pose)' },
  { key: 'title', label: 'Title / name' },
  { key: 'designation', label: 'Designation under the name (optional)' },
  { key: 'greeting', label: 'Greeting' },
  { key: 'quote', label: 'Quote (optional)' },
  { key: 'senderName', label: 'Sender / strip text' },
  { key: 'senderRole', label: 'Sender role (optional)' },
  { key: 'variants', label: 'Variants (1-4)' },
] as const;
type FieldKey = (typeof FIELDS)[number]['key'];

const lines = (value: string) => value.trim().replace(/\s+\/\s+/g, '\n');
const optional = (value: string) => (value.trim() ? lines(value) : undefined);

/** Parses the form into a request, or says which field is wrong. */
export function toPosterInput(
  form: Record<FieldKey, string>,
  designs: DesignRow[],
  assets: Asset[],
): PosterInput | string {
  const leaders = assets.filter((asset) => asset.kind === 'leader');
  const logos = assets.filter((asset) => asset.kind !== 'leader');
  const pick = <T,>(list: T[], value: string, label: string): T | string => {
    const index = Number(value.trim()) - 1;
    return Number.isInteger(index) && list[index] ? list[index] : `${label}: pick a number from its list`;
  };
  const reference = pick(designs, form.reference, 'Reference design');
  const person = pick(leaders, form.person, 'Person');
  const logo = pick(logos, form.logo, 'Logo');
  for (const picked of [reference, person, logo]) if (typeof picked === 'string') return picked;
  const row = form.leaders.trim() ? form.leaders.split(',').map((value) => pick(leaders, value, 'Leader row')) : [];
  const rowError = row.find((picked) => typeof picked === 'string');
  if (rowError) return rowError as string;
  const heroPhoto = form.heroPhoto.trim() ? pick(leaders, form.heroPhoto, 'Hero photo') : undefined;
  if (typeof heroPhoto === 'string') return heroPhoto;
  for (const key of ['title', 'greeting', 'senderName'] as const)
    if (!form[key].trim()) return `${FIELDS.find((field) => field.key === key)!.label} is required`;
  const variants = Number(form.variants);
  if (!Number.isInteger(variants) || variants < 1 || variants > 4) return 'Variants must be 1 to 4';
  return {
    referenceDesignId: (reference as DesignRow).id,
    personAssetId: (person as Asset).id,
    logoAssetId: (logo as Asset).id,
    leaderRowAssetIds: (row as Asset[]).map((asset) => asset.id),
    heroPhotoAssetId: heroPhoto?.id,
    hero: optional(form.hero),
    texts: {
      title: lines(form.title),
      designation: optional(form.designation),
      greeting: lines(form.greeting),
      quote: optional(form.quote),
      senderName: lines(form.senderName),
      senderRole: optional(form.senderRole),
    },
    variants,
  };
}

/**
 * Generates layered posters: a reference design's recipe sets the layout and look, the person's photo, logo,
 * leaders and texts are composited exactly. Polls the queued request and saves each variant to tui/output.
 */
export function GenerateScreen({ onBack }: { onBack: () => void }) {
  const [designs, setDesigns] = useState<DesignRow[]>();
  const [assets, setAssets] = useState<Asset[]>([]);
  const [form, setForm] = useState<Record<FieldKey, string>>(
    () => Object.fromEntries(FIELDS.map((field) => [field.key, field.key === 'variants' ? '1' : ''])) as Record<FieldKey, string>,
  );
  const [poster, setPoster] = useState<Poster>();
  const [saved, setSaved] = useState<string[]>([]);
  const [error, setError] = useState<string>();
  const [focus, setFocus] = useFocusCycle(FIELDS.length, designs !== undefined && !poster);

  useEffect(() => {
    Promise.all([api.listDesigns(), api.listAssets()])
      .then(([nextDesigns, nextAssets]) => {
        setDesigns(nextDesigns);
        setAssets(nextAssets);
      })
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : String(cause)));
  }, []);

  useKeyboard((key) => {
    if (key.name === 'escape') onBack();
    if (key.name === 'n' && key.ctrl && poster) {
      setPoster(undefined);
      setSaved([]);
    }
  });

  const running = poster !== undefined && ['queued', 'processing'].includes(poster.status);
  usePolling(
    async () => {
      const next = await api.getPoster(poster!.id);
      setPoster(next);
      if (next.status !== 'completed') return next.status === 'failed';
      const files: string[] = [];
      for (const variant of next.variants) {
        if (!variant.imageUrl) continue;
        const file = join(OUTPUT_DIR, `${next.id}-${variant.index}${variant.status === 'accepted' ? '' : `-${variant.status}`}.png`);
        await api.downloadImage(variant.imageUrl, file);
        files.push(file);
      }
      setSaved(files);
      return true;
    },
    3000,
    running,
  );

  async function submit() {
    const input = toPosterInput(form, designs ?? [], assets);
    if (typeof input === 'string') {
      setError(input);
      return;
    }
    try {
      setError(undefined);
      const created = await api.createPoster(input);
      setPoster({ ...created, error: null, variants: [] });
    } catch (cause) {
      setError(cause instanceof ApiError ? cause.message : String(cause));
    }
  }

  if (!designs && !error) return <text padding={1}>Loading designs and assets…</text>;

  if (poster) {
    return (
      <box flexDirection="column" border title={`Poster ${poster.id}`} padding={1} gap={1}>
        <text>
          Status <span fg={statusColor(poster.status)}>{poster.status}</span>
          {running ? ' (painting the background and poses, checking faces and QA, about 2 minutes per variant)' : ''}
        </text>
        {poster.error && <text fg={color.error}>{poster.error}</text>}
        {poster.variants.map((variant) => (
          <text key={variant.index}>
            Variant {variant.index + 1}: <span fg={statusColor(variant.status)}>{variant.status}</span> · {variant.model}
            {variant.costUsd !== null ? ` · $${variant.costUsd.toFixed(3)}` : ''}
          </text>
        ))}
        {saved.map((file) => (
          <text key={file} fg={color.ok}>
            Saved {file}
          </text>
        ))}
        <text fg={color.muted}>Ctrl+N new poster · Esc back</text>
      </box>
    );
  }

  const leaders = assets.filter((asset) => asset.kind === 'leader');
  const logos = assets.filter((asset) => asset.kind !== 'leader');
  return (
    <box flexDirection="row" padding={1} gap={2}>
      <box flexDirection="column" flexGrow={1}>
        <text fg={color.muted}>Tab moves between fields · Enter on the last field generates · " / " starts a new line · Esc back</text>
        {FIELDS.map((field, index) => (
          <Field
            key={field.key}
            label={field.label}
            value={form[field.key]}
            focused={focus === index}
            onInput={(value) => setForm((current) => ({ ...current, [field.key]: value }))}
            onSubmit={() => (index === FIELDS.length - 1 ? void submit() : setFocus(index + 1))}
          />
        ))}
        {error && <text fg={color.error}>{error}</text>}
      </box>
      <box flexDirection="column" width={48}>
        <text fg={color.focus}>Reference designs</text>
        {(designs ?? []).map((design, index) => (
          <text key={design.id}>
            {index + 1}. {design.source.replace('User-supplied style reference ', '')} {design.posterType ? `· ${design.posterType}` : ''}
          </text>
        ))}
        <text fg={color.focus}>Leader photos</text>
        {leaders.map((asset, index) => (
          <text key={asset.id}>
            {index + 1}. {asset.name}
          </text>
        ))}
        <text fg={color.focus}>Logos</text>
        {logos.map((asset, index) => (
          <text key={asset.id}>
            {index + 1}. {asset.name}
          </text>
        ))}
      </box>
    </box>
  );
}

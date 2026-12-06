import { createHash, randomUUID } from 'node:crypto';
import sharp from 'sharp';
import { AiService } from '@nestjs/ai';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { StorageDisk } from '@nestjs/storage';
import { z } from 'zod';
import {
  ImageModelsService,
  type ImageInput,
} from '../ai/image-models.service.js';
import {
  EXTENSIONS,
  inspectImage,
  toFilePart,
} from '../common/utils/image.util.js';
import { FaceVerifierService } from '../posters/pipeline/face-verifier.service.js';
import {
  canonicalParty,
  canonicalState,
  partyIn,
  stateIn,
} from './affiliation.js';
import {
  coversPerson,
  decideLogo,
  paletteOf,
  planCorners,
  type LogoDecision,
  type LogoPreference,
} from './branding.js';
import {
  alignToHeader,
  bustOf,
  chooseLeaderStyle,
  leaderSlots,
  maskOriginal,
  nextSlot,
  type Bust,
  type LeaderSlot,
  type LeaderStyle,
} from './leaders.js';
import { pasteOverlays } from './overlays.js';
import {
  figureTargets,
  fitInside,
  fitLogo,
  leaderKind,
  pasteBlended,
  photoFacts,
  placementInWords,
  prepareLogo,
  type Box,
  type LogoFacts,
  type PhotoFacts,
  type Placement,
} from './placement.js';
import {
  searchReferences,
  type SearchHit,
  type Wanted,
} from './reference-search.js';

type Source = 'given' | 'prompt' | 'none';
import {
  REFERENCE_INSTRUCTIONS,
  referenceSchema,
  type ReferenceAnalysis,
} from './reference.schema.js';

export interface ReferenceRecord {
  id: string;
  fileName: string;
  imageKey: string;
  mediaType: string;
  width: number;
  height: number;
  model: string;
  costUsd: number | null;
  durationMs: number;
  createdAt: string;
  analysis: ReferenceAnalysis;
  /** Party or state filled in or changed by hand (not by extraction). */
  edited?: { party?: boolean; state?: boolean };
}

/** v1: the reference and every asset go to the image model as they are. v2: assets are measured and placed first. */
export const PIPELINE_VERSIONS = ['v1', 'v2'] as const;
export type PipelineVersion = (typeof PIPELINE_VERSIONS)[number];

export interface CreateInput {
  version: PipelineVersion;
  prompt: string;
  referenceId?: string;
  character: Buffer;
  logo?: Buffer;
  /** The user's party and state; when not given, taken from the prompt if it names them. */
  party?: string;
  state?: string;
  /** The user chose to show party leaders; their PNGs come in `leaders`. */
  addLeaders: boolean;
  leaders: Buffer[];
}

export interface Attempt {
  label: string;
  imageKey: string;
  costUsd: number | null;
  faces: { character: number | null; leaders: (number | null)[] };
  check: Check;
  /** v2: how far each placed face landed from its target (fraction of the canvas) and its size against the target. */
  placement?: {
    appearance: number;
    offset: number | null;
    sizeRatio: number | null;
  }[];
}

/** v2: what was understood about the assets before placing them. */
export interface AssetUnderstanding {
  photo: PhotoFacts;
  logo: LogoFacts | null;
  described: Assets;
}

export interface RunRecord {
  id: string;
  version: PipelineVersion;
  /** v2 only. */
  assets?: AssetUnderstanding;
  placement?: Placement;
  draftKey?: string;
  /** Kept the reference's party logo, replaced it with the uploaded one, added that one in a corner, or none. */
  logoDecision?: LogoDecision;
  /** The party and state searched for, and where they came from. */
  wanted?: Wanted & { from: { party: Source; state: Source } };
  addLeaders?: boolean;
  createdAt: string;
  prompt: string;
  search: (SearchHit & { fileName: string })[];
  referenceId: string;
  plan: Plan;
  attempts: Attempt[];
  /** Which attempt is the poster, and whether the real leader photos and logo were pasted on it. */
  final: { imageKey: string; label: string; pasted: boolean };
  costUsd: number;
  durationMs: number;
  log: string[];
}

const planSchema = z.strictObject({
  texts: z
    .array(
      z.strictObject({
        role: z.string(),
        original: z.string().describe("the reference's text in this block"),
        new_text: z
          .string()
          .describe(
            'the text for the new poster, exactly as it must appear; empty string when the block is left out',
          ),
        style: z.string().describe("the reference block's style, to keep"),
      }),
    )
    .describe('one entry per text block of the reference, in its order'),
  removed: z
    .array(z.string())
    .describe('what is taken out of the reference and why'),
  image_prompt: z
    .string()
    .describe('the full prompt for the image model, with every image used'),
  image_prompt_plain: z
    .string()
    .describe(
      'the same prompt for when the leader photos and logo are NOT given to the image model: it leaves their spots as plain, calm background (no faces, no logo, no text there), keeping any ring or frame shape empty',
    ),
});
export type Plan = z.infer<typeof planSchema>;

const checkSchema = z.strictObject({
  texts: z.array(
    z.strictObject({
      expected: z.string(),
      found: z
        .string()
        .describe(
          'the text as it actually appears in the poster, or "" if missing',
        ),
      correct: z
        .boolean()
        .describe('true only when every letter, matra and conjunct matches'),
    }),
  ),
  logo_matches: z
    .boolean()
    .nullable()
    .describe(
      'whether the logo in the poster is the same as the logo image given (shape, colours, text); null when no logo image is given',
    ),
  leftovers: z
    .array(z.string())
    .describe(
      'anything from the original poster that is still visible but should not be: old names, ages, phone numbers, other logos, the original person',
    ),
  notes: z.string(),
});
export type Check = z.infer<typeof checkSchema>;

const assetsSchema = z.strictObject({
  person: z.strictObject({
    shot: z
      .string()
      .describe(
        'how much of the person the photo shows, e.g. head and shoulders, half body, full body',
      ),
    facing: z.string().describe('where the face and body turn'),
    attire: z.string(),
    expression: z.string(),
    lighting: z
      .string()
      .describe('direction, softness and colour of the light on the person'),
  }),
  logo: z
    .strictObject({
      description: z.string(),
      text: z.string().describe('any text in the logo, exactly; "" if none'),
      colours: z.string(),
    })
    .nullable()
    .describe('null when no logo image is given'),
  leaders: z
    .array(z.string())
    .describe('one short description per leader photo given'),
});
export type Assets = z.infer<typeof assetsSchema>;

/** Added to the brief in v2, where IMAGE 1 is the reference with the logo and leaders already placed. */
const V2_INSTRUCTIONS = `
VERSION 2. IMAGE 1 is the reference poster with any added party logo and supporting leaders ALREADY PLACED at
their final spots, sized from their own proportions and blended in the poster's colours (a kept reference logo is
simply still in it). The image model gets only IMAGE 1 and IMAGE 2 (the
person's photo). Write the prompt so that:
- The logo and leader photos in IMAGE 1 stay exactly where they are, the same size, not redrawn: the poster is
  designed around them (background flows behind them; a soft shadow or glow is fine, but no ring, outline,
  circle frame or box around the leaders) and no text, person or figure covers them or touches them. They are pasted again from the originals afterwards.
- Each appearance of the person follows the measured placement given below: the face box, face size and body box
  are exact, taken from the reference's own face there, so the person replaces the original at the same scale.
- The person is lit like the scene (use the scene's light direction and colour, not the photo's), with natural
  edges, contact shadows and colour grading that match the poster, so they look painted into it, not pasted.
- The plain variant of the prompt is not used in this version: repeat the main prompt there.`;

/** The "system prompt" of the reference-first flow: how a request and a reference become one image prompt. */
const PLAN_INSTRUCTIONS = `You are a senior Indian political and festival poster designer writing the brief for an image model.
The image model receives these images, in this order: IMAGE 1 is the REFERENCE POSTER; IMAGE 2 is a PHOTO of the
person the new poster is for; then, when given, the PARTY LOGO and the SUPPORTING LEADER photos (their numbers are
listed in the request). It rebuilds the reference for the new person.

Write the image prompt so that the new poster:
- Keeps the reference's whole layout and proportions, its background scene, colours and decorations, and every
  figure's size, crop and position. Describe these concretely from the reference analysis (where things sit and how
  big), so the image model does not drift.
- Replaces EVERY appearance of the main person (or the main subject when it is a person) with the person in IMAGE 2:
  same face, hairstyle, facial hair, skin tone and build, clearly recognisable. Give each appearance its pose, shot
  and treatment from the reference; choose fitting attire for each (their own clothes from IMAGE 2 for one, traditional
  Indian attire suited to the occasion for another if the reference changes outfits). Say explicitly that nothing of
  the original person may remain. A deity or painted religious figure stays as it is.
- Keeps every text block's style exactly (font look, weight, colours and gradients, size, effects, alignment, how
  words inside a block differ in size or colour) and replaces only the words. List every text in the prompt in
  quotes, exactly as it must be written, labelled by its block, and say to write no other text.
- Text content: use the user's words verbatim where given. For other blocks, write short fitting text in the block's
  language and tone from the request. Rewrite every block specific to the original. Leave out blocks that would need
  facts the request does not give (phone numbers, ages, dates, venues), credits and contact lines: those areas
  become background. Never keep the original person's name, numbers or a designer's or company's name.
- Logos: follow the LOGO DECISION in the request. "keep": the reference's own party logo stays exactly as it is, in
  its place. "replace" or "add": the given logo image is the party logo, at the stated spot, reproduced EXACTLY as in
  its image (same shape, colours and text, not redrawn or restyled), and the reference's party logo is gone.
  "remove": the reference belongs to another party: its party logo, flags and party symbols are all removed and the
  background continues there. Every
  other logo (designers, companies, social media marks) is removed and the background continues there.
- Supporting leaders: follow the LEADERS choice in the request. When leader photos are given, show them small at the
  top (the reference's leader spots, or the stated corner), each one EXACTLY as in its photo: the same face,
  expression, glasses, hair and clothes, not redrawn, restyled, aged or beautified, sitting in the poster's colours and
  light. When the user chose no leaders, remove any leader spots and their people, and continue the background there.
- Follows poster rules: print-quality and sharp; people photographic and natural, lit like the scene, with soft
  contact shadows; no text over faces or bodies; margins around text; no watermarks, frames or extra people;
  spelling matters more than anything in the text, never invent letters (Devanagari matras and conjuncts exactly).
Also write the plain variant of the prompt (see its field), and fill in the text plan.`;

const CHECK_INSTRUCTIONS = `You check a generated poster. Read every piece of text in the poster and compare it, letter by letter, with the
expected texts (Devanagari matras and conjuncts included). Say whether the logo is the one given. List anything left
over from an original poster that should not be there. Be strict.`;

/** A character face this close to their photo is them. */
const CHARACTER_MIN_SIMILARITY = 0.6;
/** Leaders must come out as they are: a redrawn face that drifted is pasted over with the real photo. */
const LEADER_MIN_SIMILARITY = 0.75;
export const MAX_LEADERS = 4;
/** What the engine needs: the reference (template) and its image, the person, and the logo and leaders to use. */
export interface GenerateParams {
  version: PipelineVersion;
  prompt: string;
  addLeaders: boolean;
  chosen: ReferenceRecord;
  reference: ImageInput;
  character: ImageInput & { width: number; height: number };
  /** The user's logo, when they have one (the reference's own party logo still wins unless asked otherwise). */
  uploadedLogo?: ImageInput;
  leaders: (ImageInput & { width: number; height: number })[];
  /** The reference belongs to another party: its party logo is not kept. */
  otherParty: boolean;
  /** Logo choice; "auto" (the default) follows the prompt. */
  logoPreference?: LogoPreference;
  /** Stores a file the run makes (draft, each attempt) and returns its key. */
  save: (name: string, data: Buffer, contentType: string) => Promise<string>;
  note: (line: string) => void;
  spend: (cost: number | null | undefined) => void;
}

export interface GenerateResult {
  logoDecision: LogoDecision;
  assets?: AssetUnderstanding;
  placement?: Placement;
  draftKey?: string;
  plan: Plan;
  attempts: Attempt[];
  final: { imageKey: string; label: string; pasted: boolean };
}

/**
 * The reference-first test flow: references are extracted once (GPT vision), a prompt finds one by keyword search,
 * a vision model turns reference + request into a detailed image prompt, and GPT Image rebuilds the poster from the
 * reference image and the person's photo. Leaders and logo go in with it; if they do not come out faithful, the
 * poster is made again without them and the real photos are pasted on.
 */
@Injectable()
export class PlaygroundService {
  private readonly logger = new Logger(PlaygroundService.name);

  constructor(
    private readonly ai: AiService,
    private readonly images: ImageModelsService,
    private readonly faces: FaceVerifierService,
    private readonly disk: StorageDisk,
  ) {}

  async extract(data: Buffer, fileName: string): Promise<ReferenceRecord> {
    const image = await inspectImage(data);
    const started = Date.now();
    const { object, model, cost } = await this.ai.generateObject({
      model: 'reference',
      label: 'playground-extract',
      schema: referenceSchema,
      schemaName: 'ReferencePoster',
      instructions: REFERENCE_INSTRUCTIONS,
      messages: [{ role: 'user', content: [toFilePart(image)] }],
    });
    const id = randomUUID();
    const imageKey = `playground/references/${id}.${EXTENSIONS[image.mediaType]}`;
    await this.disk.put(imageKey, image.data, { contentType: image.mediaType });
    const record: ReferenceRecord = {
      id,
      fileName,
      imageKey,
      mediaType: image.mediaType,
      width: image.width,
      height: image.height,
      model: model.modelId,
      costUsd: cost ?? null,
      durationMs: Date.now() - started,
      createdAt: new Date().toISOString(),
      analysis: {
        ...object,
        party: canonicalParty(object.party),
        state: canonicalState(object.state),
      },
    };
    await this.putJson(`playground/references/${id}.json`, record);
    return record;
  }

  async references(): Promise<ReferenceRecord[]> {
    const records: ReferenceRecord[] = [];
    for await (const entry of this.disk.listAll({
      prefix: 'playground/references/',
    }))
      if (entry.key.endsWith('.json'))
        records.push(JSON.parse(await this.disk.getText(entry.key)));
    return records.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /** The party and state to search for: given ones first (in their one spelling), else the ones the prompt names. */
  wanted(
    prompt: string,
    given: { party?: string; state?: string } = {},
  ): Wanted & { from: { party: Source; state: Source } } {
    const party = canonicalParty(given.party) ?? partyIn(prompt);
    const state = canonicalState(given.state) ?? stateIn(prompt);
    return {
      party,
      state,
      from: {
        party: given.party?.trim() ? 'given' : party ? 'prompt' : 'none',
        state: given.state?.trim() ? 'given' : state ? 'prompt' : 'none',
      },
    };
  }

  async search(prompt: string, given: { party?: string; state?: string } = {}) {
    const references = await this.references();
    const names = new Map(references.map((r) => [r.id, r.fileName]));
    return searchReferences(prompt, references, this.wanted(prompt, given)).map(
      (hit) => ({
        ...hit,
        fileName: names.get(hit.id) ?? '',
      }),
    );
  }

  async reference(id: string): Promise<ReferenceRecord> {
    const key = `playground/references/${id}.json`;
    if (!(await this.disk.exists(key)))
      throw new NotFoundException('Reference not found');
    return JSON.parse(await this.disk.getText(key));
  }

  /**
   * Party and state set by hand: a value is stored in its one spelling, an empty one clears the field, an absent one
   * leaves it as it is. No re-extraction.
   */
  async updateAffiliation(
    id: string,
    patch: { party?: string | null; state?: string | null },
  ): Promise<ReferenceRecord> {
    const record = await this.reference(id);
    const edited = { ...record.edited };
    if (patch.party !== undefined) {
      record.analysis.party = canonicalParty(patch.party);
      edited.party = true;
    }
    if (patch.state !== undefined) {
      record.analysis.state = canonicalState(patch.state);
      edited.state = true;
    }
    record.edited = edited;
    await this.putJson(`playground/references/${id}.json`, record);
    return record;
  }

  async removeReference(id: string) {
    const record = await this.reference(id);
    await this.disk.delete([
      record.imageKey,
      `playground/references/${id}.json`,
    ]);
  }

  async runs(): Promise<RunRecord[]> {
    const runs: RunRecord[] = [];
    for await (const entry of this.disk.listAll({ prefix: 'playground/runs/' }))
      if (entry.key.endsWith('/run.json'))
        runs.push(JSON.parse(await this.disk.getText(entry.key)));
    return runs.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  /** A stored playground file, by key under playground/ only. */
  async file(key: string): Promise<{ data: Buffer; mediaType: string }> {
    if (
      !/^playground\/(references|runs)\/[\w./-]+$/.test(key) ||
      key.includes('..')
    )
      throw new NotFoundException();
    if (!(await this.disk.exists(key))) throw new NotFoundException();
    const extension = key.split('.').pop() ?? '';
    const mediaType =
      Object.entries(EXTENSIONS).find(([, ext]) => ext === extension)?.[0] ??
      'application/json';
    return { data: await this.disk.getBuffer(key), mediaType };
  }

  async create(input: CreateInput): Promise<RunRecord> {
    const started = Date.now();
    const id = randomUUID();
    const log: string[] = [];
    const note = (line: string) => {
      log.push(`${((Date.now() - started) / 1000).toFixed(1)}s  ${line}`);
      this.logger.log(line, { run: id });
    };
    let costUsd = 0;
    const spend = (cost: number | null | undefined) => (costUsd += cost ?? 0);

    if (input.addLeaders && !input.leaders.length)
      throw new BadRequestException(
        'Leaders were chosen: upload their PNG images',
      );
    if (input.leaders.length > MAX_LEADERS)
      throw new BadRequestException(`At most ${MAX_LEADERS} leader images`);
    const character = await inspectImage(input.character);
    const uploadedLogo = input.logo
      ? await inspectImage(input.logo)
      : undefined;
    const leaders = input.addLeaders
      ? await Promise.all(input.leaders.map((data) => inspectImage(data)))
      : [];
    if (uploadedLogo && uploadedLogo.mediaType !== 'image/png')
      throw new BadRequestException('The logo must be a PNG image');
    if (leaders.some((leader) => leader.mediaType !== 'image/png'))
      throw new BadRequestException('Leader images must be PNG');

    // 1. Find the reference.
    const references = await this.references();
    if (!references.length)
      throw new BadRequestException('Extract at least one reference first');
    const wanted = this.wanted(input.prompt, input);
    const hits = searchReferences(input.prompt, references, wanted);
    const fileNames = new Map(references.map((r) => [r.id, r.fileName]));
    const chosen = input.referenceId
      ? await this.reference(input.referenceId)
      : references.find((r) => r.id === hits[0].id)!;
    const fit = hits.find((hit) => hit.id === chosen.id);
    note(
      `Reference: ${chosen.fileName} (${input.referenceId ? 'chosen by hand' : `search score ${hits[0].score}`}); party ${wanted.party ?? 'not given'} (${wanted.from.party}) → ${chosen.analysis.party ?? 'unknown'} [${fit?.party ?? '-'}], state ${wanted.state ?? 'not given'} (${wanted.from.state}) → ${chosen.analysis.state ?? 'unknown'} [${fit?.state ?? '-'}]`,
    );
    if (fit?.party === 'other')
      note(
        "Warning: the reference is another party's poster (no poster of the wanted party matched): its party logo is not kept",
      );
    const reference: ImageInput = {
      data: await this.disk.getBuffer(chosen.imageKey),
      mediaType: chosen.mediaType,
    };

    // The reference's own party logo wins unless the prompt asks for the uploaded one.
    const runKey = (name: string) => `playground/runs/${id}/${name}`;
    const generated = await this.generate({
      version: input.version,
      prompt: input.prompt,
      addLeaders: input.addLeaders,
      chosen,
      reference,
      character,
      uploadedLogo,
      leaders,
      otherParty: fit?.party === 'other',
      save: async (name, data, contentType) => {
        const key = runKey(name);
        await this.disk.put(key, data, { contentType });
        return key;
      },
      note,
      spend,
    });
    const { logoDecision, plan, attempts, final } = generated;
    const v2 = input.version === 'v2';

    const run: RunRecord = {
      id,
      version: input.version,
      ...(v2 && {
        assets: generated.assets,
        placement: generated.placement,
        draftKey: generated.draftKey,
      }),
      logoDecision,
      wanted,
      addLeaders: input.addLeaders,
      createdAt: new Date().toISOString(),
      prompt: input.prompt,
      search: hits.map((hit) => ({
        ...hit,
        fileName: fileNames.get(hit.id) ?? '',
      })),
      referenceId: chosen.id,
      plan,
      attempts,
      final,
      costUsd: Math.round(costUsd * 1000) / 1000,
      durationMs: Date.now() - started,
      log,
    };
    note(`Done: $${run.costUsd}`);
    await this.disk.put(
      runKey('character.' + EXTENSIONS[character.mediaType]),
      character.data,
    );
    await this.putJson(runKey('run.json'), run);
    return run;
  }

  /**
   * The poster engine, apart from where its reference comes from: decides the logo, places logo and leaders (v2),
   * writes the image prompt, generates and checks the poster (once more if the person is not recognisable), and
   * pastes the real logo and leaders back. Files it makes go through `save`; the playground keeps them on disk, the
   * creations API in the media bucket. Money spent is reported through `spend`, progress through `note`.
   */
  async generate(p: GenerateParams): Promise<GenerateResult> {
    const { chosen, reference, character, uploadedLogo, leaders, note, spend } =
      p;
    // The reference's own party logo wins unless the prompt asks for the uploaded one.
    const logoDecision = decideLogo(
      chosen.analysis,
      Boolean(uploadedLogo),
      p.prompt,
      p.otherParty,
      p.logoPreference,
    );
    const logo =
      logoDecision.mode === 'replace' || logoDecision.mode === 'add'
        ? uploadedLogo
        : undefined;
    note(`Logo: ${logoDecision.mode}, ${logoDecision.reason}`);
    note(
      p.addLeaders
        ? `Leaders: ${leaders.length} to add`
        : 'Leaders: none (the user chose not to add them)',
    );
    const palette = paletteOf(chosen.analysis.colours);

    // v2: understand the assets, measure where they go, and place the logo and leaders on the reference.
    const v2 = p.version === 'v2';
    let understanding: AssetUnderstanding | undefined;
    let placement: Placement | undefined;
    let draft: ImageInput | undefined;
    let draftKey: string | undefined;
    let leaderFocus: (readonly number[] | null)[] = [];
    let leaderSet:
      Awaited<ReturnType<PlaygroundService['leaderSet']>> | undefined;
    const preparedLogo = v2 && logo ? await prepareLogo(logo.data) : undefined;
    if (v2) {
      const [characterFaces, referenceFaces, leaderFaces, described] =
        await Promise.all([
          this.detect(character),
          this.detect(reference),
          Promise.all(leaders.map((leader) => this.detect(leader))),
          this.ai.generateObject({
            model: 'reference',
            label: 'playground-assets',
            schema: assetsSchema,
            schemaName: 'PosterAssets',
            instructions:
              'Describe the assets for a poster designer: the person photo, the party logo and the leader photos, in that order.',
            messages: [
              {
                role: 'user',
                content: [
                  { type: 'text', text: 'Person photo:' },
                  toFilePart(character),
                  ...(logo
                    ? [
                        { type: 'text' as const, text: 'Party logo:' },
                        toFilePart(logo),
                      ]
                    : [{ type: 'text' as const, text: 'No logo given.' }]),
                  ...leaders.flatMap((leader, index) => [
                    { type: 'text' as const, text: `Leader ${index + 1}:` },
                    toFilePart(leader),
                  ]),
                ],
              },
            ],
          }),
        ]);
      spend(described.cost);
      leaderFocus = leaderFaces.map((faces) => faces[0]?.bbox ?? null);
      understanding = {
        photo: photoFacts(character.width, character.height, characterFaces),
        logo: preparedLogo?.facts ?? null,
        described: described.object,
      };
      const set = await this.leaderSet(
        chosen,
        reference,
        leaders,
        leaderFaces,
        referenceFaces,
        logoDecision.mode === 'add',
        spend,
      );
      leaderSet = set;
      const corners = set.corners;
      note(
        set.slots.length
          ? `Leaders: into the reference's own ${set.slots.length + set.emptySlots.length} leader place(s) (${set.slots.map((s) => s.shape).join(', ')}), ${set.busts.filter(Boolean).length}/${leaders.length} cut out${set.emptySlots.length ? `; ${set.emptySlots.length} old leader(s) removed` : ''}${set.unplaced ? `; ${set.unplaced} leader(s) did not fit` : ''}`
          : `Leaders: ${set.style} style in a top corner, ${set.busts.filter(Boolean).length}/${leaders.length} cut out (${set.busts.map((b) => b?.source ?? 'photo').join(', ')})`,
      );
      const spot =
        logoDecision.mode === 'replace' && logoDecision.referenceBox
          ? {
              box: logoDecision.referenceBox,
              spot: "the reference's party logo spot",
            }
          : corners.logo;
      placement = {
        logo:
          preparedLogo && spot
            ? {
                box:
                  logoDecision.mode === 'replace'
                    ? fitInside(spot.box, preparedLogo.facts.aspect, chosen)
                    : fitLogo(spot.box, preparedLogo.facts.aspect, chosen),
                spot: spot.spot,
              }
            : null,
        ...(preparedLogo && {
          logoMode: logoDecision.mode as 'replace' | 'add',
        }),
        cover:
          logoDecision.mode === 'replace' || logoDecision.mode === 'remove'
            ? logoDecision.referenceBox
            : null,
        leaders: set.cells,
        leaderKinds: set.kinds,
        ...(set.slots.length && {
          leaderSlots: set.slots,
          emptySlots: set.emptySlots,
        }),
        figures: figureTargets(chosen.analysis, referenceFaces),
      };
      const draftData = await pasteBlended(reference.data, placement, {
        logo: preparedLogo?.image,
        leaders: leaders.map((leader) => leader.data),
        leaderFaces: leaderFocus,
        palette,
        cover: true,
        busts: set.busts,
        leaderStyle: set.style,
      });
      draft = { data: draftData, mediaType: 'image/png' };
      draftKey = await p.save('draft.png', draftData, 'image/png');
      note(
        `Assets understood: photo ${understanding.photo.width}×${understanding.photo.height}, face ${understanding.photo.faceHeightShare?.toFixed(2) ?? 'none'} of its height; logo ${preparedLogo ? `${preparedLogo.facts.width}×${preparedLogo.facts.height}, background ${preparedLogo.facts.background}` : 'none'}; ${placement.figures.length} appearance(s), ${placement.figures.filter((f) => f.face).length} with a measured face`,
      );
    }

    // 2. Write the image prompt.
    const numbering = v2
      ? [
          'IMAGE 1: reference poster with the logo and leaders (if any) already placed',
          'IMAGE 2: photo of the person',
        ]
      : [
          'IMAGE 1: reference poster',
          'IMAGE 2: photo of the person',
          ...(logo ? ['IMAGE 3: party logo'] : []),
          ...leaders.map(
            (_, index) =>
              `IMAGE ${index + (logo ? 4 : 3)}: supporting leader ${index + 1}`,
          ),
        ];
    const planned = await this.ai.generateObject({
      model: 'reference',
      label: 'playground-plan',
      schema: planSchema,
      schemaName: 'PosterPlan',
      instructions: v2
        ? PLAN_INSTRUCTIONS + V2_INSTRUCTIONS
        : PLAN_INSTRUCTIONS,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: `Request: ${p.prompt}` },
            {
              type: 'text',
              text: `LOGO DECISION: ${logoDecision.mode}: ${logoDecision.reason}.\nLEADERS: ${leaders.length ? `${leaders.length} leader photo(s) given, to show small at the top` : 'the user chose no leaders'}.`,
            },
            {
              type: 'text',
              text: `Images the image model gets:\n${numbering.join('\n')}`,
            },
            {
              type: 'text',
              text: `Reference analysis:\n${JSON.stringify(chosen.analysis)}`,
            },
            ...(v2 && placement && understanding
              ? [
                  {
                    type: 'text' as const,
                    text: `Measured placement (exact; put it in the prompt):\n${placementInWords(placement, understanding.photo)}`,
                  },
                  {
                    type: 'text' as const,
                    text: `Assets:\n${JSON.stringify(understanding.described)}`,
                  },
                ]
              : []),
            {
              type: 'text',
              text: v2
                ? 'Reference poster with the logo and leaders placed (IMAGE 1):'
                : 'Reference poster:',
            },
            toFilePart(draft ?? reference),
            { type: 'text', text: 'Photo of the person:' },
            toFilePart(character),
          ],
        },
      ],
    });
    spend(planned.cost);
    const plan = planned.object;
    note(
      `Prompt written (${plan.texts.filter((t) => t.new_text).length} text blocks)`,
    );

    const aspect = chosen.analysis.aspect_ratio;
    const overlays = [...(logo ? [logo] : []), ...leaders];
    const attempts: Attempt[] = [];
    const expected = plan.texts.map((t) => t.new_text).filter(Boolean);
    const logoText = understanding?.described.logo?.text ?? '';

    const attempt = async (
      label: string,
      prompt: string,
      inputs: ImageInput[],
      withOverlays: boolean,
      post?: (poster: Buffer) => Promise<Buffer>,
    ): Promise<Attempt> => {
      const generated = await this.images.generate(
        'gpt-image',
        prompt,
        inputs,
        aspect,
      );
      spend(generated.costUsd);
      const poster = post ? await post(generated.data) : generated.data;
      const imageKey = await p.save(`${label}.png`, poster, 'image/png');
      const image = { data: poster, mediaType: 'image/png' };
      const [characterFace, leaderFaces, checked, posterFaces] =
        await Promise.all([
          this.similarity(character, image),
          Promise.all(
            withOverlays
              ? leaders.map((leader) => this.similarity(leader, image))
              : [],
          ),
          this.ai.generateObject({
            model: 'reference',
            label: 'playground-check',
            schema: checkSchema,
            schemaName: 'PosterCheck',
            instructions: CHECK_INSTRUCTIONS,
            messages: [
              {
                role: 'user',
                content: [
                  {
                    type: 'text',
                    text: `${logoDecision.mode === 'keep' ? "The reference's own party logo is meant to stay: it is not a leftover.\n" : ''}Expected texts:\n${expected.map((t) => `"${t}"`).join('\n')}\nText printed inside a logo belongs to the logo, not to a text block: do not list it${logoText ? ` ("${logoText}")` : ''}.`,
                  },
                  { type: 'text', text: 'Poster:' },
                  toFilePart(image),
                  ...(logo && withOverlays && !v2
                    ? [
                        { type: 'text' as const, text: 'Logo given:' },
                        toFilePart(logo),
                      ]
                    : []),
                ],
              },
            ],
          }),
          placement ? this.detect(image) : Promise.resolve([]),
        ]);
      spend(checked.cost);
      const result: Attempt = {
        label,
        imageKey,
        costUsd: generated.costUsd,
        faces: { character: characterFace, leaders: leaderFaces },
        check: checked.object,
        ...(placement && {
          placement: placement.figures.map((figure, index) => {
            if (!figure.face)
              return { appearance: index + 1, offset: null, sizeRatio: null };
            const target = figure.face;
            const centre = (b: Box | readonly number[]) => [
              (b[0] + b[2]) / 2,
              (b[1] + b[3]) / 2,
            ];
            const [tx, ty] = centre(target);
            const nearest = posterFaces
              .map((f) => ({
                f,
                d: Math.hypot(centre(f.bbox)[0] - tx, centre(f.bbox)[1] - ty),
              }))
              .sort((a, b) => a.d - b.d)[0];
            return {
              appearance: index + 1,
              offset: nearest ? Math.round(nearest.d * 1000) / 1000 : null,
              sizeRatio: nearest
                ? Math.round(
                    ((nearest.f.bbox[3] - nearest.f.bbox[1]) /
                      (target[3] - target[1])) *
                      100,
                  ) / 100
                : null,
            };
          }),
        }),
      };
      attempts.push(result);
      note(
        `${label}: person ${characterFace?.toFixed(2) ?? 'not found'}, leaders [${leaderFaces.map((f) => f?.toFixed(2) ?? '-').join(', ')}], text ${checked.object.texts.filter((t) => t.correct).length}/${checked.object.texts.length} right, logo ${checked.object.logo_matches ?? '-'}`,
      );
      return result;
    };
    const personOk = (a: Attempt) =>
      (a.faces.character ?? 0) >= CHARACTER_MIN_SIMILARITY;

    // 3. Generate with everything in; once more if the person does not come out as themselves. In v2 the image
    // model sees the draft, and the real logo and leaders are pasted back, blended, at their measured boxes.
    const inputs = draft
      ? [draft, character]
      : [reference, character, ...overlays];
    const post =
      placement && overlays.length
        ? (poster: Buffer) =>
            pasteBlended(
              poster,
              placement,
              {
                logo: preparedLogo?.image,
                leaders: leaders.map((leader) => leader.data),
                leaderFaces: leaderFocus,
                palette,
                busts: leaderSet?.busts,
                leaderStyle: leaderSet?.style,
              },
              reference.data,
            )
        : undefined;
    let first = await attempt('poster', plan.image_prompt, inputs, true, post);
    if (!personOk(first)) {
      note('Person not recognisable: generating again');
      first = await attempt(
        'poster-retry',
        plan.image_prompt,
        inputs,
        true,
        post,
      );
    }

    // 4. Leaders and logo faithful? Otherwise make it without them and paste the real ones on.
    const overlaysOk =
      first.faces.leaders.every((f) => (f ?? 0) >= LEADER_MIN_SIMILARITY) &&
      first.check.logo_matches !== false;
    let final = {
      imageKey: first.imageKey,
      label: first.label,
      pasted: Boolean(post),
    };
    if (!v2 && overlays.length && !overlaysOk) {
      note(
        'Leaders or logo not kept as they are: making the poster without them and pasting the originals',
      );
      const pasted = await attempt(
        'poster-pasted',
        plan.image_prompt_plain,
        [reference, character],
        true,
        (poster) => pasteOverlays(poster, chosen.analysis, { logo, leaders }),
      );
      final = { imageKey: pasted.imageKey, label: pasted.label, pasted: true };
    }

    return {
      logoDecision,
      ...(v2 && { assets: understanding, placement, draftKey }),
      plan,
      attempts,
      final,
    };
  }

  /** Face similarity, or null when the face service finds no face or is unreachable (a test must not die on it). */
  private similarity(reference: ImageInput, candidate: ImageInput) {
    return this.faces
      .similarity(reference, candidate)
      .catch((error: unknown) => {
        this.logger.warn('Face check failed', {
          error: error instanceof Error ? error.message : String(error),
        });
        return null;
      });
  }

  /**
   * The leaders as a matching set for a reference: each cut out of its background (a transparent PNG as it is;
   * otherwise a background-removed copy is used only as a mask over the original photo, cached per image), cropped to
   * head and shoulders the same way; the poster's leader style; and their cells, in a top corner clear of people and
   * level with the heading on the other side.
   */
  private async leaderSet(
    chosen: ReferenceRecord,
    reference: ImageInput,
    leaders: ImageInput[],
    leaderFaces: { bbox: number[] }[][],
    referenceFaces: { bbox: number[] }[],
    addLogo: boolean,
    spend: (cost: number | null | undefined) => void,
  ) {
    const busts: (Bust | null)[] = await Promise.all(
      leaders.map((leader, index) =>
        this.bust(leader, leaderFaces[index]?.[0]?.bbox ?? null, spend),
      ),
    );
    const top = await sharp(reference.data)
      .extract({
        left: 0,
        top: 0,
        width: chosen.width,
        height: Math.max(1, Math.round(chosen.height * 0.25)),
      })
      .stats();
    const topLightness =
      (0.2126 * top.channels[0].mean +
        0.7152 * top.channels[1].mean +
        0.0722 * top.channels[2].mean) /
      255;
    const style: LeaderStyle = chooseLeaderStyle(chosen.analysis, topLightness);
    // Photos that could not be cut out stay round photos.
    const kinds = busts.map((bust) =>
      bust && style !== 'badge' ? ('cutout' as const) : ('round' as const),
    );
    // The reference already shows leaders: the new ones take their places exactly, one for one, left to right.
    const existing = leaders.length
      ? leaderSlots(chosen.analysis, referenceFaces)
      : [];
    if (existing.length) {
      const slots: LeaderSlot[] = [];
      for (let i = 0; i < leaders.length; i++) {
        // More leaders than places: continue the row with the same size and spacing, if it stays clear of people.
        const slot = existing[i] ?? nextSlot(slots);
        if (
          !slot ||
          (i >= existing.length && coversPerson(slot.cell, chosen.analysis))
        )
          break;
        slots.push(slot);
      }
      const corners = planCorners(chosen.analysis, chosen, {
        logo: addLogo,
        leaders: kinds,
        spotCells: existing.map((s) => s.cell),
      });
      return {
        busts,
        style,
        kinds,
        corners,
        cells: slots.map((s) => s.cell),
        slots,
        emptySlots: existing.slice(leaders.length),
        unplaced: leaders.length - slots.length,
      };
    }
    const corners = planCorners(chosen.analysis, chosen, {
      logo: addLogo,
      leaders: kinds,
      spotCells: [],
    });
    const cells = alignToHeader(corners.leaders, chosen.analysis, style);
    return {
      busts,
      style,
      kinds,
      corners,
      cells,
      slots: [] as LeaderSlot[],
      emptySlots: [] as LeaderSlot[],
      unplaced: 0,
    };
  }

  /** One leader cut out and cropped to head and shoulders, or null when no face is found or the cut-out fails. */
  private async bust(
    leader: ImageInput,
    face: readonly number[] | null,
    spend: (cost: number | null | undefined) => void,
  ): Promise<Bust | null> {
    if (!face) return null;
    if ((await leaderKind(leader.data)) === 'cutout')
      return bustOf(leader.data, face, 'transparent');
    const key = `playground/leaders/${createHash('sha256').update(leader.data).digest('hex')}.png`;
    if (await this.disk.exists(key)) {
      const cached = await this.disk.getBuffer(key);
      const [cachedFace] = await this.detect({
        data: cached,
        mediaType: 'image/png',
      });
      return cachedFace ? bustOf(cached, cachedFace.bbox, 'masked') : null;
    }
    // The image model works at 2:3 or 3:2: the photo is padded to that first, so its mask lines up pixel for pixel.
    const { width = 1, height = 1 } = await sharp(leader.data).metadata();
    const [tw, th] =
      width > height
        ? [
            Math.max(width, Math.round((height * 3) / 2)),
            Math.max(height, Math.round((width * 2) / 3)),
          ]
        : [
            Math.max(width, Math.round((height * 2) / 3)),
            Math.max(height, Math.round((width * 3) / 2)),
          ];
    const padX = tw - width;
    const padY = th - height;
    const padded = await sharp(leader.data)
      .extend({
        left: Math.floor(padX / 2),
        right: Math.ceil(padX / 2),
        top: Math.floor(padY / 2),
        bottom: Math.ceil(padY / 2),
        extendWith: 'copy',
      })
      .png()
      .toBuffer();
    const paddedImage = { data: padded, mediaType: 'image/png' };
    try {
      // The raw cut-out is kept too, so a failed line-up can be retried without paying again.
      const cutKey = key.replace(/\.png$/, '.cut.png');
      const haveCut = await this.disk.exists(cutKey);
      const [[paddedFace], cut] = await Promise.all([
        this.detect(paddedImage),
        haveCut
          ? this.disk.getBuffer(cutKey).then((data) => ({ data, costUsd: 0 }))
          : this.images.cutout(paddedImage).then(async (made) => {
              await this.disk.put(cutKey, made.data, {
                contentType: 'image/png',
              });
              return made;
            }),
      ]);
      spend(cut.costUsd);
      if (!paddedFace) return null;
      const [cutFace] = await this.detect({
        data: cut.data,
        mediaType: 'image/png',
      });
      const masked = await maskOriginal(
        padded,
        paddedFace.bbox,
        cut.data,
        cutFace?.bbox ?? null,
      );
      if (!masked) {
        this.logger.warn(
          'Leader cut-out did not line up with the photo: kept as a photo',
        );
        return null;
      }
      await this.disk.put(key, masked, { contentType: 'image/png' });
      return bustOf(masked, paddedFace.bbox, 'masked');
    } catch (error) {
      this.logger.warn('Leader cut-out failed: kept as a photo', {
        error: error instanceof Error ? error.message : String(error),
      });
      return null;
    }
  }

  /**
   * Only the leaders placed on a reference, the way v2 places them: for looking at the placement without making a
   * poster. Costs nothing once each leader has been cut out.
   */
  async previewLeaders(referenceId: string, leaderData: Buffer[]) {
    if (!leaderData.length || leaderData.length > MAX_LEADERS)
      throw new BadRequestException(`One to ${MAX_LEADERS} leader images`);
    const chosen = await this.reference(referenceId);
    const reference: ImageInput = {
      data: await this.disk.getBuffer(chosen.imageKey),
      mediaType: chosen.mediaType,
    };
    const leaders = await Promise.all(
      leaderData.map((data) => inspectImage(data)),
    );
    let costUsd = 0;
    const [faces, referenceFaces] = await Promise.all([
      Promise.all(leaders.map((leader) => this.detect(leader))),
      this.detect(reference),
    ]);
    const set = await this.leaderSet(
      chosen,
      reference,
      leaders,
      faces,
      referenceFaces,
      false,
      (c) => (costUsd += c ?? 0),
    );
    const image = await pasteBlended(
      reference.data,
      {
        logo: null,
        leaders: set.cells,
        leaderKinds: set.kinds,
        ...(set.slots.length && {
          leaderSlots: set.slots,
          emptySlots: set.emptySlots,
        }),
        figures: [],
      },
      {
        leaders: leaders.map((leader) => leader.data),
        leaderFaces: faces.map((f) => f[0]?.bbox ?? null),
        palette: paletteOf(chosen.analysis.colours),
        busts: set.busts,
        leaderStyle: set.style,
      },
    );
    return {
      image,
      style: set.style,
      side: set.slots.length
        ? `reference's own leader places (${set.slots.map((s) => s.shape).join(', ')})`
        : set.corners.leaderSide,
      cutOut: set.busts.map((b) => b?.source ?? 'photo'),
      costUsd: Math.round(costUsd * 1000) / 1000,
    };
  }

  /** Faces in an image, or none when the face service fails (a test must not die on it). */
  private detect(image: ImageInput) {
    return this.faces.detect(image).catch((error: unknown) => {
      this.logger.warn('Face detection failed', {
        error: error instanceof Error ? error.message : String(error),
      });
      return [];
    });
  }

  private putJson(key: string, value: unknown) {
    return this.disk.put(key, Buffer.from(JSON.stringify(value, null, 2)), {
      contentType: 'application/json',
    });
  }
}

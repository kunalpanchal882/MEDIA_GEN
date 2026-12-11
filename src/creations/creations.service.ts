import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Queue } from 'bullmq';
import { EXTENSIONS, inspectImage } from '../common/utils/image.util.js';
import type { Creation, LogoMode, Prisma } from '../generated/prisma/client.js';
import { sameParty } from '../playground/affiliation.js';
import type { ReferenceAnalysis } from '../playground/reference.schema.js';
import {
  PlaygroundService,
  type ReferenceRecord,
} from '../playground/playground.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { MediaBucketService } from '../supabase/media-bucket.service.js';
import { TemplateSearchService } from '../templates/template-search.service.js';
import type { RankedTemplate } from '../templates/template-ranking.js';
import {
  CREATIONS_QUEUE,
  DEFAULT_CATALOG_LEADERS,
  KEPT_SEARCH_RESULTS,
  MAX_CREATION_LEADERS,
  type RunCreationJob,
} from './creations.constants.js';
import { ImageModelsService } from '../ai/image-models.service.js';
import type { AspectRatio } from '../posters/posters.schemas.js';
import { ASPECT_RATIOS } from '../library/layout.schema.js';
import { FallbackPromptsService } from './fallback-prompts.js';
import {
  adaptsTemplate,
  isPosterType,
  PURPOSE_PROFILES,
  resolvePurpose,
  type PosterType,
  type Purpose,
} from './purposes.js';
import {
  TemplateAlignmentService,
  type AlignmentResult,
} from './template-alignment.js';

/** A creation request as the API takes it (files already read). */
export interface CreationRequest {
  prompt: string;
  /** The module the poster is for (auto: read from the prompt). */
  purpose: Purpose;
  version: 'v1' | 'v2';
  /** Use this template; otherwise the best search result is used. */
  templateId?: string;
  party?: string;
  state?: string;
  category?: string;
  language?: string;
  aspectRatio?: string;
  /** Leaders on the poster (yes/no toggle). */
  addLeaders: boolean;
  /** Catalog leaders to use; when leaders are wanted and none are named or uploaded, the party's first by rank. */
  leaderIds: string[];
  /** How many catalog leaders to take when none are named. */
  leaderCount: number;
  /** auto: the template's party logo stays unless the prompt asks for the user's; own: always the user's; template: never. */
  logoMode: LogoMode;
  /** Catalog logo to use; with none named or uploaded, the party's default logo. */
  logoId?: string;
  /** Keep only templates of the wanted category and party (no fallback to others). */
  strict: boolean;
  /** The person the poster is for; without one the poster has no main person. */
  character?: Buffer;
  logo?: Buffer;
  leaders: Buffer[];
}

const view = (row: Creation) => ({
  ...row,
  costUsd: row.costUsd?.toNumber() ?? null,
});

/**
 * The poster creation API: a request is checked and stored (its files in the media bucket under creations/<id>/),
 * queued, and run in the background: template search (unless one is given), leaders and logo from the catalog or the
 * upload, then the same v2 engine as the playground. The finished poster goes to the media bucket.
 */
@Injectable()
export class CreationsService {
  private readonly logger = new Logger(CreationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly media: MediaBucketService,
    private readonly templates: TemplateSearchService,
    private readonly engine: PlaygroundService,
    private readonly alignment: TemplateAlignmentService,
    private readonly fallbacks: FallbackPromptsService,
    private readonly images: ImageModelsService,
    @InjectQueue(CREATIONS_QUEUE) private readonly queue: Queue<RunCreationJob>,
  ) {}

  async create(request: CreationRequest) {
    this.ready();
    const character = request.character
      ? await inspectImage(request.character)
      : undefined;
    const logo = request.logo ? await inspectImage(request.logo) : undefined;
    const leaders = await Promise.all(
      request.leaders.map((data) => inspectImage(data)),
    );
    if (logo && logo.mediaType !== 'image/png')
      throw new BadRequestException('The logo must be a PNG image');
    if (leaders.some((leader) => leader.mediaType !== 'image/png'))
      throw new BadRequestException('Leader images must be PNG');
    if (!request.addLeaders && (leaders.length || request.leaderIds.length))
      throw new BadRequestException(
        'Leaders were given but addLeaders is "no"',
      );
    if (leaders.length + request.leaderIds.length > MAX_CREATION_LEADERS)
      throw new BadRequestException(`At most ${MAX_CREATION_LEADERS} leaders`);
    if (logo && request.logoId)
      throw new BadRequestException(
        'Give either a logo file or a logoId, not both',
      );
    if (
      request.logoMode === 'own' &&
      !logo &&
      !request.logoId &&
      !request.party
    )
      throw new BadRequestException(
        'logoMode "own" needs a logo: upload one, give a logoId, or give the party',
      );

    if (request.templateId) {
      const template = await this.prisma.posterExtraction.findUnique({
        where: { id: request.templateId },
        select: { status: true },
      });
      if (template?.status !== 'done')
        throw new BadRequestException('Template not found or not extracted');
    }
    if (request.leaderIds.length) {
      const found = await this.prisma.partyLeader.count({
        where: { id: { in: request.leaderIds }, status: 'done' },
      });
      if (found !== new Set(request.leaderIds).size)
        throw new BadRequestException('A leaderId was not found');
    }
    if (request.logoId) {
      const found = await this.prisma.partyLogo.count({
        where: { id: request.logoId, status: 'done' },
      });
      if (!found) throw new BadRequestException('logoId was not found');
    }

    // The files go to the bucket first, so the job (perhaps on another machine) can read them.
    const id = randomUUID();
    const characterPath = character
      ? (
          await this.media.upload(
            `creations/${id}/character.${EXTENSIONS[character.mediaType]}`,
            character.data,
            character.mediaType,
          )
        ).path
      : null;
    const logoPath = logo
      ? (
          await this.media.upload(
            `creations/${id}/logo.png`,
            logo.data,
            'image/png',
          )
        ).path
      : null;
    const leaderPaths: string[] = [];
    for (const [index, leader] of leaders.entries())
      leaderPaths.push(
        (
          await this.media.upload(
            `creations/${id}/leader-${index + 1}.png`,
            leader.data,
            'image/png',
          )
        ).path,
      );

    const { character: _c, logo: _l, leaders: _ls, ...options } = request;
    const row = await this.prisma.creation.create({
      data: {
        id,
        prompt: request.prompt,
        purpose: request.purpose,
        version: request.version,
        options: {
          ...options,
          uploadedLeaders: leaders.length,
          uploadedLogo: Boolean(logo),
        },
        party: request.party ?? null,
        state: request.state ?? null,
        category: request.category ?? null,
        language: request.language ?? null,
        templateId: request.templateId ?? null,
        templateChosen: Boolean(request.templateId),
        characterPath,
        logoPath,
        leaderPaths,
        leaderIds: request.leaderIds,
        logoId: request.logoId ?? null,
        addLeaders: request.addLeaders,
        logoMode: request.logoMode,
      },
    });
    await this.queue.add(
      'run-creation',
      { creationId: row.id },
      { jobId: `creation-${row.id}` },
    );
    return {
      id: row.id,
      status: row.status,
      statusUrl: `/v1/creations/${row.id}`,
    };
  }

  /** Runs one creation (called by the queue worker). */
  async run(creationId: string): Promise<void> {
    this.ready();
    const row = await this.prisma.creation.findUnique({
      where: { id: creationId },
    });
    if (!row || row.status === 'done') return;
    const started = Date.now();
    const log: string[] = [];
    const note = (line: string) => {
      log.push(`${((Date.now() - started) / 1000).toFixed(1)}s  ${line}`);
      this.logger.log(line, { creation: row.id });
    };
    let costUsd = 0;
    const spend = (cost: number | null | undefined) => (costUsd += cost ?? 0);
    await this.prisma.creation.update({
      where: { id: row.id },
      data: { status: 'processing', error: null },
    });
    const options = row.options as unknown as Omit<
      CreationRequest,
      'character' | 'logo' | 'leaders'
    >;

    // 1. The purpose (auto: from the category the prompt names) decides the category searched and the brief.
    const person = Boolean(row.characterPath);
    const asked = (row.purpose ?? 'auto') as Purpose;
    const purpose = resolvePurpose(
      asked,
      asked === 'auto'
        ? (row.category ??
            (await this.templates.interpret(row.prompt)).category)
        : null,
    );
    const profile = PURPOSE_PROFILES[purpose];
    const wantedCategory = row.category ?? profile.category;
    note(
      `Purpose: ${purpose}${asked === 'auto' ? ' (read from the request)' : ''}; ${person ? 'person photo given' : 'no person photo'}`,
    );

    // 2. The template: given, or the best search result that an AI check finds really fits the request. When none
    // fits, a type with fallback prompts (festive, birthday, death anniversary, news) is made from one of those.
    const type: PosterType | null = isPosterType(purpose) ? purpose : null;
    const search = row.templateId
      ? null
      : await this.templates.search({
          prompt: row.prompt,
          party: row.party,
          state: row.state,
          category: wantedCategory,
          person,
          language: row.language,
          aspectRatio: options.aspectRatio,
          addLeaders: row.addLeaders,
          strict: options.strict,
          limit: KEPT_SEARCH_RESULTS,
        });
    let alignment: AlignmentResult | null = null;
    let top: RankedTemplate | undefined = search?.results[0];
    if (search) {
      alignment = await this.alignment.check(
        row.prompt,
        purpose,
        search.results,
      );
      spend(alignment.cost);
      for (const v of alignment.answer?.verdicts ?? [])
        note(
          `Fit check ${v.index}: ${v.fits ? 'fits' : 'does not fit'} (${v.reason})`,
        );
      if (alignment.unchecked)
        note('Fit check failed: the top search result is used unchecked');
      top = alignment.template ?? undefined;
      if (!top && search.results.length && !type) {
        // A custom poster has no fallback prompts: the closest template is adapted.
        top = search.results[0];
        note(
          'No template fits; custom posters have no fallback: the closest is adapted',
        );
      }
    }
    const templateId = row.templateId ?? top?.id ?? null;
    if (!templateId && !type)
      throw new Error('No template matches this request');
    const template = templateId
      ? await this.prisma.posterExtraction.findUniqueOrThrow({
          where: { id: templateId },
        })
      : null;
    if (template && (!template.mediaPath || !template.analysis))
      throw new Error('The template has no image or extraction');
    note(
      !template
        ? `No catalog template fits: a ${type} fallback design is used`
        : row.templateId
          ? `Template: ${template.sourceName} (chosen)`
          : `Template: ${template.sourceName} (search score ${top?.score}; category ${top?.fit.category}, party ${top?.fit.party}, state ${top?.fit.state})`,
    );
    const party = row.party ?? search?.query.party ?? null;
    const category = wantedCategory ?? search?.query.category ?? null;
    // A template of another occasion (a Generic design, or none of the wanted category) keeps its layout and style only.
    const adapt = template
      ? adaptsTemplate(category, template.category)
      : false;
    if (template && adapt)
      note(
        `Template is ${template.category ?? 'uncategorised'}${category ? `, not ${category}` : ''}: its layout and style are adapted to the request`,
      );

    // 3. Leaders: named catalog leaders, then uploads; with neither, the party's first by rank.
    const leaderPaths: string[] = [];
    if (row.addLeaders) {
      let catalogLeaders = row.leaderIds.length
        ? await this.prisma.partyLeader.findMany({
            where: { id: { in: row.leaderIds } },
          })
        : [];
      if (!catalogLeaders.length && !row.leaderPaths.length && party)
        catalogLeaders = await this.prisma.partyLeader.findMany({
          where: { party, active: true, status: 'done' },
          orderBy: [{ rank: 'asc' }, { createdAt: 'asc' }],
          take: Math.min(
            options.leaderCount ?? DEFAULT_CATALOG_LEADERS,
            MAX_CREATION_LEADERS,
          ),
        });
      // Keep the order the caller named them in.
      catalogLeaders.sort(
        (a, b) => row.leaderIds.indexOf(a.id) - row.leaderIds.indexOf(b.id),
      );
      leaderPaths.push(
        ...catalogLeaders.flatMap((l) => (l.mediaPath ? [l.mediaPath] : [])),
        ...row.leaderPaths,
      );
      note(
        `Leaders: ${catalogLeaders.length} from the catalog${catalogLeaders.length ? ` (${catalogLeaders.map((l) => l.name ?? l.id.slice(0, 8)).join(', ')})` : ''}, ${row.leaderPaths.length} uploaded`,
      );
      if (!leaderPaths.length)
        note(
          'Leaders were wanted but none were given or found for the party: none added',
        );
    }

    // 4. Logo: uploaded, named, or the party's default (unless the template's own is to stay).
    let logoPath = row.logoPath;
    if (!logoPath && row.logoMode !== 'template') {
      const logo = row.logoId
        ? await this.prisma.partyLogo.findUnique({ where: { id: row.logoId } })
        : party
          ? await this.prisma.partyLogo.findFirst({
              where: { party, active: true, status: 'done' },
              orderBy: [{ isDefault: 'desc' }, { createdAt: 'asc' }],
            })
          : null;
      logoPath = logo?.mediaPath ?? null;
      if (logo)
        note(
          `Logo: ${logo.isDefault ? "the party's default" : 'chosen'} catalog logo`,
        );
    }

    // 5. The engine, or the fallback prompt.
    const download = async (path: string) =>
      inspectImage(await this.media.download(path));
    if (!template) {
      await this.runFallback({
        row,
        type: type!,
        party,
        category,
        options,
        search,
        alignment,
        logoPath,
        leaderPaths,
        download,
        note,
        spend,
        started,
        log,
        cost: () => costUsd,
      });
      return;
    }
    const [character, reference, uploadedLogo, leaders] = await Promise.all([
      row.characterPath
        ? download(row.characterPath)
        : Promise.resolve(undefined),
      this.media
        .download(template.mediaPath!)
        .then((data) => ({ data, mediaType: template.mimeType })),
      logoPath ? download(logoPath) : Promise.resolve(undefined),
      Promise.all(leaderPaths.map(download)),
    ]);
    const chosen: ReferenceRecord = {
      id: template.id,
      fileName: template.sourceName,
      imageKey: template.mediaPath!,
      mediaType: template.mimeType,
      width: template.width,
      height: template.height,
      model: template.model ?? '',
      costUsd: template.costUsd?.toNumber() ?? null,
      durationMs: template.durationMs ?? 0,
      createdAt: template.createdAt.toISOString(),
      analysis: template.analysis as unknown as ReferenceAnalysis,
    };
    const saved = new Map<string, string>();
    const result = await this.engine.generate({
      version: row.version === 'v1' ? 'v1' : 'v2',
      prompt: row.prompt,
      addLeaders: row.addLeaders && leaders.length > 0,
      chosen,
      reference,
      character,
      adapt,
      occasion: profile.brief,
      uploadedLogo,
      leaders,
      // Another party's poster loses its party logo (whether searched or chosen by the caller).
      otherParty: sameParty(party, template.party) === false,
      logoPreference: row.logoMode,
      save: async (name, data, contentType) => {
        const stored = await this.media.upload(
          `creations/${row.id}/${name}`,
          data,
          contentType,
        );
        saved.set(stored.path, stored.id);
        return stored.path;
      },
      note,
      spend,
    });

    note(`Done: $${costUsd.toFixed(3)}`);
    await this.prisma.$transaction([
      this.prisma.creation.update({
        where: { id: row.id },
        data: {
          status: 'done',
          error: null,
          templateId: template.id,
          party,
          state: row.state ?? search?.query.state ?? null,
          category,
          purpose,
          mode: 'template',
          alignment: alignment
            ? (JSON.parse(
                JSON.stringify(alignmentSummary(alignment)),
              ) as Prisma.InputJsonValue)
            : undefined,
          language: row.language ?? search?.query.language ?? null,
          search: search
            ? (JSON.parse(
                JSON.stringify(searchSummary(search)),
              ) as Prisma.InputJsonValue)
            : undefined,
          resultPath: result.final.imageKey,
          resultMediaId: saved.get(result.final.imageKey) ?? null,
          draftPath: result.draftKey ?? null,
          logoDecision: result.logoDecision as unknown as Prisma.InputJsonValue,
          attempts: result.attempts as unknown as Prisma.InputJsonValue,
          plan: result.plan as unknown as Prisma.InputJsonValue,
          log,
          costUsd,
          durationMs: Date.now() - started,
          finishedAt: new Date(),
        },
      }),
      this.prisma.posterExtraction.update({
        where: { id: template.id },
        data: { timesUsed: { increment: 1 } },
      }),
    ]);
  }

  /** No catalog template fits: one of the type's fallback designs is chosen, filled from the request and drawn. */
  private async runFallback(c: {
    row: Creation;
    type: PosterType;
    party: string | null;
    category: string | null;
    options: Omit<CreationRequest, 'character' | 'logo' | 'leaders'>;
    search: Awaited<ReturnType<TemplateSearchService['search']>> | null;
    alignment: AlignmentResult | null;
    logoPath: string | null;
    leaderPaths: string[];
    download: (path: string) => ReturnType<typeof inspectImage>;
    note: (line: string) => void;
    spend: (cost: number | null | undefined) => void;
    started: number;
    log: string[];
    cost: () => number;
  }): Promise<void> {
    const { row, type, note, spend } = c;
    const designs = await this.prisma.fallbackPrompt.findMany({
      where: { type, active: true },
      orderBy: [{ sort: 'asc' }, { createdAt: 'asc' }],
    });
    const [character, logo, leaders] = await Promise.all([
      row.characterPath ? c.download(row.characterPath) : undefined,
      c.logoPath ? c.download(c.logoPath) : undefined,
      Promise.all(c.leaderPaths.map(c.download)),
    ]);
    const prepared = await this.fallbacks.prepare({
      prompt: row.prompt,
      type,
      designs,
      language: row.language,
      party: c.party,
      assets: {
        person: Boolean(character),
        logo: Boolean(logo),
        leaders: leaders.length,
      },
    });
    spend(prepared.cost);
    note(
      `Fallback design: ${prepared.design.name} (about ${prepared.values.occasion}; ${prepared.values.language})`,
    );
    const aspect = aspectOf(c.options.aspectRatio, prepared.design.aspectRatio);
    // The person photo first, then the logo and leaders: the order the prompt numbers them in.
    const generated = await this.images.generate(
      'gpt-image',
      prepared.prompt,
      [...(character ? [character] : []), ...(logo ? [logo] : []), ...leaders],
      aspect,
    );
    spend(generated.costUsd);
    const stored = await this.media.upload(
      `creations/${row.id}/poster.png`,
      generated.data,
      generated.mediaType,
    );
    note(`Done: $${c.cost().toFixed(3)}`);
    await this.prisma.$transaction([
      this.prisma.creation.update({
        where: { id: row.id },
        data: {
          status: 'done',
          error: null,
          mode: 'fallback',
          templateId: null,
          fallbackPromptId: prepared.design.id,
          party: c.party,
          state: row.state ?? c.search?.query.state ?? null,
          category: c.category,
          purpose: type,
          language: row.language ?? prepared.values.language,
          search: c.search
            ? (JSON.parse(
                JSON.stringify(searchSummary(c.search)),
              ) as Prisma.InputJsonValue)
            : undefined,
          alignment: c.alignment
            ? (JSON.parse(
                JSON.stringify(alignmentSummary(c.alignment)),
              ) as Prisma.InputJsonValue)
            : undefined,
          resultPath: stored.path,
          resultMediaId: stored.id,
          plan: {
            fallback: {
              design: prepared.design.name,
              values: { ...prepared.values },
              prompt: prepared.prompt,
            },
          },
          log: c.log,
          costUsd: c.cost(),
          durationMs: Date.now() - c.started,
          finishedAt: new Date(),
        },
      }),
      this.prisma.fallbackPrompt.update({
        where: { id: prepared.design.id },
        data: { timesUsed: { increment: 1 } },
      }),
    ]);
  }

  async markFailed(creationId: string, message: string) {
    await this.prisma.creation
      .update({
        where: { id: creationId },
        data: { status: 'failed', error: message, finishedAt: new Date() },
      })
      .catch(() => undefined);
  }

  async get(id: string) {
    this.ready();
    const row = await this.prisma.creation.findUnique({
      where: { id },
      include: {
        template: {
          select: {
            id: true,
            sourceName: true,
            category: true,
            occasion: true,
            party: true,
            state: true,
            mediaPath: true,
          },
        },
        fallbackPrompt: { select: { id: true, name: true, type: true } },
      },
    });
    if (!row) throw new NotFoundException('Creation not found');
    // Every image of the creation as a signed link: its uploads, the template, the draft, the result and the
    // templates the search ranked.
    const searched = searchedTemplates(row.search);
    const paths = [
      row.resultPath,
      row.draftPath,
      row.characterPath,
      row.logoPath,
      ...row.leaderPaths,
      row.template?.mediaPath,
      ...searched.map((t) => t.mediaPath),
    ].filter((p): p is string => Boolean(p));
    const links = await this.media
      .signedUrls([...new Set(paths)])
      .catch(() => new Map<string, string | null>());
    const link = (path: string | null | undefined) =>
      path ? (links.get(path) ?? null) : null;
    return {
      ...view(row),
      template: row.template
        ? { ...row.template, imageUrl: link(row.template.mediaPath) }
        : null,
      resultUrl: link(row.resultPath),
      draftUrl: link(row.draftPath),
      characterUrl: link(row.characterPath),
      logoUrl: link(row.logoPath),
      leaderUrls: row.leaderPaths.map(link),
      searchImageUrls: Object.fromEntries(
        searched.map((t) => [t.id, link(t.mediaPath)]),
      ),
    };
  }

  async list(query: {
    status?: Creation['status'];
    take: number;
    skip: number;
  }) {
    this.ready();
    const where = { status: query.status };
    const [rows, total] = await Promise.all([
      this.prisma.creation.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        take: query.take,
        skip: query.skip,
        omit: { plan: true, attempts: true, search: true, log: true },
      }),
      this.prisma.creation.count({ where }),
    ]);
    const links = await this.media
      .signedUrls(rows.flatMap((r) => (r.resultPath ? [r.resultPath] : [])))
      .catch(() => new Map<string, string | null>());
    return {
      total,
      items: rows.map((r) => ({
        ...r,
        costUsd: r.costUsd?.toNumber() ?? null,
        resultUrl: r.resultPath ? (links.get(r.resultPath) ?? null) : null,
      })),
    };
  }

  private ready() {
    this.prisma.assertConfigured();
    if (!this.media.configured)
      throw new ServiceUnavailableException('Media bucket is not configured');
  }
}

/** What a creation keeps of its search: the interpreted query and the ranked templates with why (no links). */
/** The templates in a stored search summary, as far as the page needs them. */
function searchedTemplates(
  search: Prisma.JsonValue | null,
): { id: string; mediaPath: string | null }[] {
  const results = (search as { results?: unknown } | null)?.results;
  return Array.isArray(results)
    ? (results as { id: string; mediaPath?: string | null }[]).map((t) => ({
        id: t.id,
        mediaPath: t.mediaPath ?? null,
      }))
    : [];
}

function searchSummary(
  search: Awaited<ReturnType<TemplateSearchService['search']>>,
) {
  return {
    query: search.query,
    total: search.total,
    results: search.results.map(
      ({ imageUrl: _url, keywords: _k, summary: _s, ...rest }) => rest,
    ),
  };
}

/** What a creation keeps of the fit check: the verdicts and the template it chose (none: fallback). */
function alignmentSummary(alignment: AlignmentResult) {
  return {
    chosen: alignment.template?.id ?? null,
    unchecked: alignment.unchecked,
    verdicts: alignment.answer?.verdicts ?? [],
  };
}

/** The shape asked for when the image model makes it, else the design's own. */
function aspectOf(asked: string | undefined, design: string): AspectRatio {
  const known = (value: string | undefined): value is AspectRatio =>
    (ASPECT_RATIOS as readonly string[]).includes(value ?? '');
  return known(asked) ? asked : known(design) ? design : '4:5';
}

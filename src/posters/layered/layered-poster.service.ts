import {
  BadGatewayException,
  Injectable,
  Logger,
  UnprocessableEntityException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { resolve } from 'node:path';
import {
  ImageModelsService,
  type ImageInput,
} from '../../ai/image-models.service.js';
import { AssetsService } from '../../assets/assets.service.js';
import type { Env } from '../../config/env.schema.js';
import { LibraryService } from '../../library/library.service.js';
import {
  designRecipe,
  type DesignRecipe,
  type PosterAnalysis,
} from '../../library/poster-analysis.schema.js';
import { CompositorService } from '../pipeline/compositor.service.js';
import { FaceVerifierService } from '../pipeline/face-verifier.service.js';
import { measurePixels } from '../../library/measure.js';
import { keyGreen, opaqueBorder } from './green-screen.js';

/** Most of a keyed pose's border (top and sides) that may stay opaque: hair or shoulders reaching the edge. */
const MAX_OPAQUE_BORDER = 0.25;
import {
  LayoutRefinerService,
  type RefineRound,
} from './layout-refiner.service.js';
import { templateFromReference } from './reference-template.js';
import { composeLayered } from './layered-composer.js';
import { layoutInWords, plateFloorFor } from './plate-guide.js';
import type { CreatePoster } from '../posters.schemas.js';
import {
  LAYERED_TEMPLATES,
  LEADER_TRIBUTE,
  type LayeredArchetype,
  type LayeredTemplate,
  type TemplateElement,
} from './templates.js';

type PoseElement = Extract<TemplateElement, { kind: 'pose' }>;

/** What a layered render was built from: kept on the variant as its generation record. */
export interface LayeredRecord {
  archetype: string;
  referenceDesignId: string;
  /** Which analysis version supplied the recipe. */
  analysisVersion: string;
  plateFloor: number;
  /** The sender's cutout, when the template places one. */
  cutout: {
    source: 'asset' | 'generated';
    model: string | null;
    faceSimilarity: number | null;
  } | null;
  /** Generated poses of the person, each with how closely its face matches their photo. */
  poses: { pose: string; faceSimilarity: number }[];
  /** Poses left out because no attempt kept the person's face. */
  droppedPoses?: string[];
  /** How closely the layout matched the reference (0..10, by the vision critic) and the refinement rounds. */
  layout?: {
    score: number;
    rounds: RefineRound[];
    fromPattern: boolean;
    mainSubjectMissing?: boolean;
  };
}

export interface RenderedPoster {
  /** The finished poster, compliance label included. */
  image: Buffer;
  plateModel: string;
  platePrompt: string;
  costUsd: number | null;
  record: LayeredRecord;
}

/**
 * The layered generator: the reference's newest design recipe (v3, else v2) picks the template, the image model paints only the plate (background
 * and non-human hero, no text), and the sender's real photo, the logo and every letter are composited on top.
 */
@Injectable()
export class LayeredPosterService {
  private readonly logger = new Logger(LayeredPosterService.name);
  private readonly fontsDir: string;

  constructor(
    private readonly library: LibraryService,
    private readonly assets: AssetsService,
    private readonly imageModels: ImageModelsService,
    private readonly faces: FaceVerifierService,
    private readonly compositor: CompositorService,
    private readonly config: ConfigService<Env, true>,
    private readonly refiner: LayoutRefinerService,
  ) {
    this.fontsDir = resolve(config.get('FONTS_DIR', { infer: true }));
  }

  /** Builds one poster from the request; nothing is stored here. */
  async render(input: CreatePoster): Promise<RenderedPoster> {
    const { version: analysisVersion, analysis } =
      await this.library.findLatestAnalysis(input.referenceDesignId, [
        'v3',
        'v2',
      ]);
    const recipe = designRecipe(analysis);
    if (!recipe)
      throw new UnprocessableEntityException(
        'The reference has no design recipe',
      );
    // The archetype supplies the figures and the plate brief; the reference itself places and styles the type.
    const template = templateFromReference(
      analysis,
      input.heroPhotoAssetId ? LEADER_TRIBUTE : templateFor(recipe),
      input.texts,
    );

    const [person, logo, ...leaders] = await this.assets.loadMany([
      input.personAssetId,
      input.logoAssetId,
      ...input.leaderRowAssetIds,
    ]);
    const heroPhoto = input.heroPhotoAssetId
      ? (await this.assets.loadMany([input.heroPhotoAssetId]))[0]
      : undefined;
    if (heroPhoto && heroPhoto.kind !== 'leader')
      throw new UnprocessableEntityException(
        'heroPhotoAssetId must be a leader asset',
      );
    if (leaders.some((leader) => leader.kind !== 'leader'))
      throw new UnprocessableEntityException(
        'leaderRowAssetIds must all be leader assets',
      );
    if (person.kind !== 'leader')
      throw new UnprocessableEntityException(
        'personAssetId must be a leader asset',
      );
    if (logo.kind === 'leader')
      throw new UnprocessableEntityException(
        'logoAssetId must be a logo or symbol asset',
      );

    const prompt = `${platePrompt(recipe, analysis, template, input)}
${layoutInWords(template)}`;
    const poseElements = template.elements.filter(
      (element): element is PoseElement => element.kind === 'pose',
    );
    const needsCutout = template.elements.some(
      (element) => element.kind === 'person' || element.kind === 'closeup',
    );
    const [plate, cutout, poses, reference] = await Promise.all([
      // No guide image: a sketch with many boxes gets painted into the plate as a design mock-up.
      this.imageModels.generate(input.model, prompt, [], '4:5'),
      needsCutout ? this.cutoutOf(person.image, person.cutout) : null,
      Promise.all(
        poseElements.map((element) =>
          this.poseOf(person.image, element, input.model).then(
            (pose) => ({ element, pose }),
            (error: unknown) => {
              // A pose whose face drifted is left out of the poster rather than shown or failing the poster.
              this.logger.warn('Pose dropped', {
                pose: element.pose,
                error: error instanceof Error ? error.message : String(error),
              });
              return { element, pose: null };
            },
          ),
        ),
      ),
      this.library.findMeasurements(input.referenceDesignId),
    ]);
    const kept = poses.filter(
      (
        entry,
      ): entry is {
        element: PoseElement;
        pose: NonNullable<typeof entry.pose>;
      } => entry.pose !== null,
    );
    const placed: LayeredTemplate = {
      ...template,
      elements: template.elements.filter(
        (element) =>
          element.kind !== 'pose' ||
          kept.some((entry) => entry.element === element),
      ),
    };
    // Lift the plate to the reference's measured lightness instead of trusting the model's exposure.
    const referenceImage = await this.library.findImage(
      input.referenceDesignId,
    );
    const layOut = async (plateData: Buffer) => {
      // Lift the plate to the reference's measured lightness instead of trusting the model's exposure.
      const plateTones = await measurePixels(plateData);
      const floor = plateFloorFor(
        plateTones.lightness.p50,
        reference.lightness.p50,
        template.plateFloor,
      );
      const parts = {
        plate: plateData,
        person: cutout?.data,
        poses: kept.map((entry) => entry.pose.data),
        logo: logo.image.data,
        leaders: leaders.map((leader) => leader.image.data),
        paper: paperColour(plateTones.palette),
        heroPhoto: heroPhoto?.image.data,
        texts: input.texts,
      };
      // Recomposing is free: the layout is refined against the reference with the same plate, photos and poses.
      const refined = await this.refiner.refine(
        input.referenceDesignId,
        referenceImage,
        { ...placed, plateFloor: floor },
        (candidate) => composeLayered(parts, candidate, this.fontsDir),
      );
      return { floor, refined };
    };
    let { floor, refined } = await layOut(plate.data);
    let plateCost = plate.costUsd;
    if (refined.mainSubjectMissing && input.hero) {
      // The painter left out the hero it was asked for: one more plate.
      this.logger.warn('Plate left out the hero; painting it again');
      const again = await this.imageModels.generate(
        input.model,
        prompt,
        [],
        '4:5',
      );
      plateCost =
        plateCost === null || again.costUsd === null
          ? null
          : plateCost + again.costUsd;
      ({ floor, refined } = await layOut(again.data));
    }
    const composed = refined.image;
    const record: LayeredRecord = {
      archetype: template.archetype,
      referenceDesignId: input.referenceDesignId,
      analysisVersion,
      plateFloor: floor,
      cutout: cutout?.report ?? null,
      poses: kept.map((entry) => ({
        pose: entry.element.pose,
        faceSimilarity: entry.pose.similarity,
      })),
      droppedPoses: poses
        .filter((entry) => entry.pose === null)
        .map((entry) => entry.element.pose),
      layout: {
        score: refined.score,
        rounds: refined.rounds,
        fromPattern: refined.fromPattern,
        mainSubjectMissing: refined.mainSubjectMissing,
      },
    };
    const costs = [
      plateCost,
      cutout?.costUsd ?? 0,
      ...kept.map((entry) => entry.pose.costUsd),
    ];
    this.logger.log('Layered poster rendered', record);
    return {
      image: await this.compositor.applyComplianceLabel(composed),
      plateModel: plate.modelId,
      platePrompt: prompt,
      costUsd: costs.some((cost) => cost === null)
        ? null
        : costs.reduce<number>((sum, cost) => sum + (cost ?? 0), 0),
      record,
    };
  }

  /**
   * A new pose of the person, generated from their photo on a green screen and keyed out. The face must still match
   * the photo; one retry, then the poster is refused.
   */
  private async poseOf(
    photo: ImageInput,
    element: PoseElement,
    route: CreatePoster['model'],
  ) {
    const minimum = this.config.get('CUTOUT_MIN_FACE_SIMILARITY', {
      infer: true,
    });
    let best: number | null = null;
    let costUsd: number | null = 0;
    let lastError: unknown;
    for (let attempt = 0; attempt < 2; attempt++) {
      // A timed-out or failed call counts as a failed attempt, like a pose whose face drifted.
      const tried = await this.imageModels
        .generate(route, posePrompt(element), [photo], '4:5')
        .then(async (generated) => ({
          generated,
          similarity: await this.faces.similarity(photo, {
            data: generated.data,
            mediaType: generated.mediaType,
          }),
        }))
        .catch((error: unknown) => {
          lastError = error;
          this.logger.warn('Pose attempt failed', {
            pose: element.pose,
            error: error instanceof Error ? error.message : String(error),
          });
          return null;
        });
      if (!tried) continue;
      const { generated, similarity } = tried;
      costUsd =
        costUsd === null || generated.costUsd === null
          ? null
          : costUsd + generated.costUsd;
      if (similarity !== null && similarity >= minimum) {
        const keyed = await keyGreen(generated.data);
        // A backdrop that did not key out would show as a box around the figure: another attempt.
        if ((await opaqueBorder(keyed)) <= MAX_OPAQUE_BORDER)
          return { data: keyed, similarity, costUsd };
        this.logger.warn('Pose backdrop did not key out', {
          pose: element.pose,
        });
        lastError = new BadGatewayException(
          `The generated pose "${element.pose}" did not come on a clean green screen`,
        );
        continue;
      }
      best = Math.max(best ?? 0, similarity ?? 0);
    }
    if (best === null && lastError) throw lastError;
    throw new BadGatewayException(
      `The generated pose "${element.pose}" changed the face (best similarity ${best}, needs ${minimum})`,
    );
  }

  /** The asset's own cutout, or a generated one whose face must still match the photo. */
  private async cutoutOf(photo: ImageInput, stored: ImageInput | null) {
    if (stored)
      return {
        data: stored.data,
        report: { source: 'asset' as const, model: null, faceSimilarity: null },
        costUsd: 0,
      };
    const generated = await this.imageModels.cutout(photo);
    const similarity = await this.faces.similarity(photo, {
      data: generated.data,
      mediaType: 'image/png',
    });
    const minimum = this.config.get('CUTOUT_MIN_FACE_SIMILARITY', {
      infer: true,
    });
    if (similarity === null || similarity < minimum)
      throw new BadGatewayException(
        `The generated cutout changed the face (similarity ${similarity ?? 'none'}, needs ${minimum}); upload a cutout with the asset instead`,
      );
    return {
      data: generated.data,
      report: {
        source: 'generated' as const,
        model: generated.modelId,
        faceSimilarity: similarity,
      },
      costUsd: generated.costUsd,
    };
  }
}

function templateFor(recipe: DesignRecipe): LayeredTemplate {
  const template = LAYERED_TEMPLATES[recipe.archetype as LayeredArchetype];
  if (!template)
    throw new UnprocessableEntityException(
      `No layered template for archetype ${recipe.archetype} yet (have: ${Object.keys(LAYERED_TEMPLATES).join(', ')})`,
    );
  return template;
}

/** The background painter's brief: the recipe's look, the template's free areas, and no text or real people. */
export function platePrompt(
  recipe: DesignRecipe,
  analysis: PosterAnalysis,
  template: LayeredTemplate,
  { hero, colours }: Pick<CreatePoster, 'hero' | 'colours'>,
): string {
  const { background } = recipe;
  const palette = colours?.length
    ? `Palette: party colours ${colours.join(', ')} as accents over the reference's tones ${analysis.palette.dominant.join(', ')}.`
    : `Palette: dominant ${analysis.palette.dominant.join(', ')}; accents ${analysis.palette.accent.join(', ')}.`;
  return [
    hero
      ? `Paint the artwork for a premium Indian greeting poster, 4:5 portrait, print quality. Its main subject, large, complete and clearly visible, is: ${hero}. Paint the hero first; the rest is the setting around it.`
      : `Paint the background plate for a premium Indian greeting poster, 4:5 portrait, print quality. No hero and no figures: the background only.`,
    `Background: ${background.description} Base: ${words(background.base)}; tonality: ${words(background.tonality)}; elements: ${background.elements.map(words).join(', ') || 'none'}.`,
    palette,
    template.plateLayout,
    `Strict rules: no text, letters, numbers, signatures or logos anywhere. No real or modern people, no politicians, no photographic portraits, no crowds of faces${hero ? ' (the painted hero is the one figure)' : ''}. Leave the text areas and the bottom strip as clean atmosphere.`,
  ].join('\n');
}

/** The brief for one new pose of the person in the attached photo, on a green screen to key out. */
export const posePrompt = ({ pose, attire }: PoseElement) =>
  `A new photograph of exactly the same person as in the attached photo: keep their face, features, skin tone, hairstyle and facial hair exactly as they are.
Pose: ${pose}. Wearing ${attire}.
Photorealistic, sharp, soft even studio light, the whole head and upper body inside the frame.
Background: a perfectly flat, uniform pure chroma-key green (#00FF00), with no shadows, gradients or objects. Nothing green on the person. No text.`;

/** The lightest colour covering at least a tenth of the plate: its paper. */
export const paperColour = (palette: { color: string; share: number }[]) => {
  const lightness = (hex: string) =>
    [1, 3, 5].reduce((sum, at) => sum + parseInt(hex.slice(at, at + 2), 16), 0);
  const large = palette.filter((entry) => entry.share >= 0.1);
  return (large.length ? large : palette).reduce((best, entry) =>
    lightness(entry.color) > lightness(best.color) ? entry : best,
  ).color;
};

const words = (value: string) => value.replace(/_/g, ' ');

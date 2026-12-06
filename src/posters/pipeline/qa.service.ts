import { AiService } from '@nestjs/ai';
import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { z } from 'zod';
import type { ImageInput } from '../../ai/image-models.service.js';
import type { LoadedAsset } from '../../assets/assets.service.js';
import { toFilePart } from '../../common/utils/image.util.js';
import type { Env } from '../../config/env.schema.js';
import {
  bboxSchema,
  ZONE_ROLES,
  type Zone,
} from '../../library/layout.schema.js';
import { FaceVerifierService } from './face-verifier.service.js';
import { layoutAdherence } from './layout-metrics.js';
import { findMissingTexts } from './text-match.js';

const ocrSchema = z.object({ lines: z.array(z.string()).max(60) });

const criticSchema = z.object({
  zones: z
    .array(z.object({ role: z.enum(ZONE_ROLES), bbox: bboxSchema }))
    .max(16),
  score: z.number().min(1).max(10),
  generic: z
    .boolean()
    .describe(
      'True if it looks like a stock template rather than a designed poster',
    ),
  issues: z
    .array(z.string().max(200))
    .max(8)
    .describe('Concrete, fixable problems, most important first'),
});

const OCR_INSTRUCTIONS = `Transcribe every piece of text visible in the image, line by line, in its original script.
Copy exactly what is rendered, including misspellings, broken or malformed glyphs and wrong digits. Do not correct, translate or complete anything.`;

const CRITIC_INSTRUCTIONS = `You are a strict creative director reviewing a political event poster against its brief.
Locate each layout element (bbox = [x0, y0, x1, y1], normalised, origin top-left).
Score 1-10 on: visual hierarchy, legibility, adherence to the brief, originality (not template-like), polish
(no artefacts, distorted hands or faces, garbled glyphs), and dignified depiction of leaders.`;

export interface QaPlan {
  brief: string;
  zones: Zone[];
  texts: string[];
  leaders: LoadedAsset[];
  checkText: boolean;
  checkFaces: boolean;
}

export interface QaReport {
  passed: boolean;
  text: { checked: boolean; passed: boolean; missing: string[] };
  faces: {
    checked: boolean;
    passed: boolean;
    scores: { assetId: string; similarity: number | null }[];
  };
  layout: {
    passed: boolean;
    zones: { role: string; iou: number; passed: boolean }[];
  };
  critic: {
    passed: boolean;
    score: number;
    generic: boolean;
    issues: string[];
  };
}

/** The QA gate: exact text, face likeness, layout adherence and a VLM critic, run in parallel. */
@Injectable()
export class QaService {
  constructor(
    private readonly ai: AiService,
    private readonly faces: FaceVerifierService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async check(poster: ImageInput, plan: QaPlan): Promise<QaReport> {
    const [missing, scores, critique] = await Promise.all([
      plan.checkText ? this.missingTexts(poster, plan.texts) : [],
      plan.checkFaces
        ? Promise.all(
            plan.leaders.map(async (leader) => ({
              assetId: leader.id,
              similarity: await this.faces.similarity(leader.image, poster),
            })),
          )
        : [],
      this.critique(poster, plan.brief),
    ]);

    const minSimilarity = this.config.get('QA_FACE_MIN_SIMILARITY', {
      infer: true,
    });
    const minIou = this.config.get('QA_LAYOUT_MIN_IOU', { infer: true });
    const zones = layoutAdherence(plan.zones, critique.zones).map((zone) => ({
      ...zone,
      passed: zone.iou >= minIou,
    }));

    const report: Omit<QaReport, 'passed'> = {
      text: { checked: plan.checkText, passed: missing.length === 0, missing },
      faces: {
        checked: plan.checkFaces,
        passed: scores.every(
          (score) =>
            score.similarity !== null && score.similarity >= minSimilarity,
        ),
        scores,
      },
      layout: { passed: zones.every((zone) => zone.passed), zones },
      critic: {
        passed:
          critique.score >=
            this.config.get('QA_CRITIC_MIN_SCORE', { infer: true }) &&
          !critique.generic,
        score: critique.score,
        generic: critique.generic,
        issues: critique.issues,
      },
    };
    return {
      passed: Object.values(report).every((check) => check.passed),
      ...report,
    };
  }

  private async missingTexts(
    poster: ImageInput,
    required: string[],
  ): Promise<string[]> {
    const { object } = await this.ai.generateObject({
      label: 'qa-ocr',
      schema: ocrSchema,
      instructions: OCR_INSTRUCTIONS,
      temperature: 0,
      messages: [{ role: 'user', content: [toFilePart(poster)] }],
    });
    return findMissingTexts(required, object.lines);
  }

  private async critique(poster: ImageInput, brief: string) {
    const { object } = await this.ai.generateObject({
      label: 'qa-critic',
      schema: criticSchema,
      instructions: CRITIC_INSTRUCTIONS,
      temperature: 0,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: `Brief: ${brief}` },
            toFilePart(poster),
          ],
        },
      ],
    });
    return object;
  }
}

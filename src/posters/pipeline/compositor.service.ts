import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { resolve } from 'node:path';
import sharp from 'sharp';
import type { Env } from '../../config/env.schema.js';

const escapeMarkup = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** The compliance label, typeset by Pango with the bundled font, on every poster that leaves the pipeline. */
@Injectable()
export class CompositorService {
  private readonly font: string;
  private readonly fontFile: string;

  constructor(private readonly config: ConfigService<Env, true>) {
    this.font = config.get('POSTER_FONT_FAMILY', { infer: true });
    // Loaded from the file, so the label looks the same on every machine instead of falling back.
    this.fontFile = resolve(config.get('POSTER_FONT_FILE', { infer: true }));
  }

  /**
   * The AI-generated label. In bar mode, a full-width band whose area is the configured share of the canvas
   * (ECI advisory: at least 10%); in metadata mode, the poster is left as designed and the label goes into its
   * EXIF ImageDescription. Either way the label is also in the metadata.
   */
  async applyComplianceLabel(image: Buffer): Promise<Buffer> {
    const text = this.config.get('COMPLIANCE_LABEL', { infer: true });
    const exif = { IFD0: { ImageDescription: text, Software: text } };
    if (
      this.config.get('COMPLIANCE_LABEL_MODE', { infer: true }) === 'metadata'
    )
      return sharp(image).withExif(exif).png().toBuffer();
    const { width, height } = await sharp(image).metadata();
    const bandHeight = Math.ceil(
      height * this.config.get('COMPLIANCE_LABEL_AREA', { infer: true }),
    );
    const top = height - bandHeight;
    const label = await this.renderText(
      text,
      width * 0.8,
      bandHeight * 0.6,
      'center',
    );
    return sharp(image)
      .composite([
        { input: await panel(width, bandHeight, 0.8), left: 0, top },
        {
          ...label,
          left: Math.round(width * 0.1) + label.offsetX,
          top: top + Math.round(bandHeight * 0.2) + label.offsetY,
        },
      ])
      .withExif(exif)
      .png()
      .toBuffer();
  }

  /** Text fitted into width x height (Pango picks the size), with the offsets that centre it in that box. */
  private async renderText(
    text: string,
    width: number,
    height: number,
    align: 'left' | 'center' | 'right',
  ) {
    const [w, h] = [
      Math.max(1, Math.floor(width)),
      Math.max(1, Math.floor(height)),
    ];
    const { data, info } = await sharp({
      text: {
        text: `<span foreground="#FFFFFF">${escapeMarkup(text)}</span>`,
        font: this.font,
        fontfile: this.fontFile,
        width: w,
        height: h,
        align,
        rgba: true,
        wrap: 'word',
      },
    })
      .png()
      .toBuffer({ resolveWithObject: true });
    const offsetX =
      align === 'center'
        ? Math.round((w - info.width) / 2)
        : align === 'right'
          ? w - info.width
          : 0;
    return {
      input: data,
      offsetX: Math.max(0, offsetX),
      offsetY: Math.max(0, Math.round((h - info.height) / 2)),
    };
  }
}

const panel = (width: number, height: number, alpha: number) =>
  sharp({
    create: {
      width,
      height,
      channels: 4,
      background: { r: 0, g: 0, b: 0, alpha },
    },
  })
    .png()
    .toBuffer();

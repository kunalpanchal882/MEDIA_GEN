import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Param,
  Post,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FileFieldsInterceptor } from '@nestjs/platform-express';
import { ApiConsumes, ApiTags } from '@nestjs/swagger';
import {
  MAX_UPLOAD_BYTES,
  type UploadedImage,
} from '../common/utils/image.util.js';
import {
  assetIdSchema,
  createAssetSchema,
  type CreateAsset,
} from './assets.schemas.js';
import { AssetsService } from './assets.service.js';

@ApiTags('assets')
@Controller('assets')
export class AssetsController {
  constructor(private readonly assets: AssetsService) {}

  @Post()
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(
    FileFieldsInterceptor(
      [
        { name: 'image', maxCount: 1 },
        { name: 'cutout', maxCount: 1 },
      ],
      { limits: { fileSize: MAX_UPLOAD_BYTES } },
    ),
  )
  create(
    @Body({ schema: createAssetSchema }) body: CreateAsset,
    @UploadedFiles()
    files: { image?: UploadedImage[]; cutout?: UploadedImage[] } = {},
  ) {
    const [image] = files.image ?? [];
    if (!image) throw new BadRequestException('image file is required');
    return this.assets.create(body, image, files.cutout?.[0]);
  }

  @Get()
  list() {
    return this.assets.list();
  }

  @Get(':id')
  findOne(@Param('id', { schema: assetIdSchema }) id: string) {
    return this.assets.findOne(id);
  }
}

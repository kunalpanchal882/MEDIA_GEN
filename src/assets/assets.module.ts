import { Module } from '@nestjs/common';
import { AssetsController } from './assets.controller.js';
import { AssetsService } from './assets.service.js';
import { AssetRepository } from './repository/asset.repository.js';

@Module({
  controllers: [AssetsController],
  providers: [AssetRepository, AssetsService],
  exports: [AssetsService],
})
export class AssetsModule {}

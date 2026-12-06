import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import { desc, eq, inArray } from 'drizzle-orm';
import type { Database } from '../../database/database.js';
import { assets, type Asset } from '../../database/schema/assets.js';

@Injectable()
export class AssetRepository {
  constructor(@InjectDrizzle() private readonly db: Database) {}

  async create(asset: typeof assets.$inferInsert): Promise<Asset> {
    const [row] = await this.db.insert(assets).values(asset).returning();
    return row;
  }

  list(): Promise<Asset[]> {
    return this.db.select().from(assets).orderBy(desc(assets.createdAt));
  }

  async findById(id: string): Promise<Asset | undefined> {
    const [row] = await this.db.select().from(assets).where(eq(assets.id, id));
    return row;
  }

  findByIds(ids: string[]): Promise<Asset[]> {
    return ids.length
      ? this.db.select().from(assets).where(inArray(assets.id, ids))
      : Promise.resolve([]);
  }
}

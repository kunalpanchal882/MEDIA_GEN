import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import type { BatchKind, Prisma } from '../generated/prisma/client.js';
import { PrismaService } from '../prisma/prisma.service.js';

export interface BatchTally {
  accepted?: number;
  duplicate?: number;
  rejected?: number;
}

type Status = 'pending' | 'processing' | 'done' | 'failed';
const NO_STATUS: Record<Status, number> = {
  pending: 0,
  processing: 0,
  done: 0,
  failed: 0,
};

/**
 * Upload batches: one per upload from the page (its images arrive over several requests). Each keeps what came in
 * and a running total of what it cost; how far its items are is read from the items themselves.
 */
@Injectable()
export class UploadBatchesService {
  constructor(private readonly prisma: PrismaService) {}

  async create(
    kind: BatchKind,
    input: { label?: string | null; imageCount?: number },
  ) {
    this.prisma.assertConfigured();
    return this.prisma.uploadBatch.create({
      data: {
        kind,
        label: input.label?.trim() || null,
        imageCount: input.imageCount ?? 0,
      },
    });
  }

  /** The batch given (it must be of this kind), or a new one for an upload that did not open one first. */
  async resolve(
    kind: BatchKind,
    batchId: string | undefined,
    fallback: { label: string; imageCount: number },
  ) {
    if (!batchId) return this.create(kind, fallback);
    const batch = await this.prisma.uploadBatch.findUnique({
      where: { id: batchId },
    });
    if (!batch) throw new NotFoundException('Upload batch not found');
    if (batch.kind !== kind)
      throw new BadRequestException(
        `That batch is for ${batch.kind}, not ${kind}`,
      );
    return batch;
  }

  async tally(batchId: string, counts: BatchTally) {
    await this.prisma.uploadBatch.update({
      where: { id: batchId },
      data: {
        acceptedCount: { increment: counts.accepted ?? 0 },
        duplicateCount: { increment: counts.duplicate ?? 0 },
        rejectedCount: { increment: counts.rejected ?? 0 },
      },
    });
  }

  /** The update that adds a cost to a batch's running total, to run in the same transaction as the item's own. */
  addCost(batchId: string, costUsd: number): Prisma.PrismaPromise<unknown> {
    return this.prisma.uploadBatch.update({
      where: { id: batchId },
      data: { totalCostUsd: { increment: costUsd } },
    });
  }

  /**
   * The totals and the progress are read from one snapshot (repeatable read): read apart, an item finishing in
   * between would show as done while its cost is not yet in the total.
   */
  async list(kind: BatchKind | undefined, take = 20) {
    this.prisma.assertConfigured();
    return this.prisma.$transaction(
      async (tx) => {
        const batches = await tx.uploadBatch.findMany({
          where: { kind },
          orderBy: { createdAt: 'desc' },
          take,
        });
        const progress = await this.progress(
          tx,
          batches.map((batch) => batch.id),
        );
        return batches.map((batch) => this.view(batch, progress.get(batch.id)));
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  async get(id: string) {
    this.prisma.assertConfigured();
    return this.prisma.$transaction(
      async (tx) => {
        const batch = await tx.uploadBatch.findUnique({ where: { id } });
        if (!batch) throw new NotFoundException('Upload batch not found');
        return this.view(batch, (await this.progress(tx, [id])).get(id));
      },
      { isolationLevel: 'RepeatableRead' },
    );
  }

  /** How many of each batch's items are waiting, being worked on, done or failed. */
  private async progress(db: Prisma.TransactionClient, ids: string[]) {
    const result = new Map<string, Record<Status, number>>();
    if (!ids.length) return result;
    const where = { batchId: { in: ids } };
    const groups = [
      await db.posterExtraction.groupBy({
        by: ['batchId', 'status'],
        where,
        _count: { _all: true },
      }),
      await db.partyLeader.groupBy({
        by: ['batchId', 'status'],
        where,
        _count: { _all: true },
      }),
      await db.partyLogo.groupBy({
        by: ['batchId', 'status'],
        where,
        _count: { _all: true },
      }),
    ];
    for (const group of groups.flat()) {
      if (!group.batchId) continue;
      const counts = result.get(group.batchId) ?? { ...NO_STATUS };
      counts[group.status] += group._count._all;
      result.set(group.batchId, counts);
    }
    return result;
  }

  private view(
    batch: Awaited<
      ReturnType<PrismaService['uploadBatch']['findUniqueOrThrow']>
    >,
    progress: Record<Status, number> = { ...NO_STATUS },
  ) {
    const working = progress.pending + progress.processing;
    return {
      ...batch,
      totalCostUsd: batch.totalCostUsd.toNumber(),
      progress,
      finished: working === 0,
    };
  }
}


-- CreateEnum
CREATE TYPE "catalog"."BatchKind" AS ENUM ('posters', 'leaders', 'logos');

-- AlterTable
ALTER TABLE "catalog"."party_leaders" ADD COLUMN     "batch_id" UUID;

-- AlterTable
ALTER TABLE "catalog"."party_logos" ADD COLUMN     "batch_id" UUID;

-- AlterTable
ALTER TABLE "catalog"."poster_extractions" ADD COLUMN     "batch_id" UUID;

-- CreateTable
CREATE TABLE "catalog"."upload_batches" (
    "id" UUID NOT NULL,
    "kind" "catalog"."BatchKind" NOT NULL,
    "label" TEXT,
    "image_count" INTEGER NOT NULL DEFAULT 0,
    "accepted_count" INTEGER NOT NULL DEFAULT 0,
    "duplicate_count" INTEGER NOT NULL DEFAULT 0,
    "rejected_count" INTEGER NOT NULL DEFAULT 0,
    "total_cost_usd" DECIMAL(12,5) NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "upload_batches_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "upload_batches_kind_created_at_idx" ON "catalog"."upload_batches"("kind", "created_at");

-- CreateIndex
CREATE INDEX "poster_extractions_batch_id_idx" ON "catalog"."poster_extractions"("batch_id");

-- AddForeignKey
ALTER TABLE "catalog"."poster_extractions" ADD CONSTRAINT "poster_extractions_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "catalog"."upload_batches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalog"."party_leaders" ADD CONSTRAINT "party_leaders_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "catalog"."upload_batches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "catalog"."party_logos" ADD CONSTRAINT "party_logos_batch_id_fkey" FOREIGN KEY ("batch_id") REFERENCES "catalog"."upload_batches"("id") ON DELETE SET NULL ON UPDATE CASCADE;


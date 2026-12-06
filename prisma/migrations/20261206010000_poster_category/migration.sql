
-- AlterTable
ALTER TABLE "catalog"."poster_extractions" ADD COLUMN     "category" TEXT,
ADD COLUMN     "category_edited" BOOLEAN NOT NULL DEFAULT false;

-- CreateIndex
CREATE INDEX "poster_extractions_category_idx" ON "catalog"."poster_extractions"("category");


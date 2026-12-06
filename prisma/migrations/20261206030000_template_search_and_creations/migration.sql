-- pgvector for template search (Supabase keeps extensions in the "extensions" schema).
CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA extensions;


-- CreateEnum
CREATE TYPE "catalog"."LogoMode" AS ENUM ('auto', 'own', 'template');

-- AlterTable
ALTER TABLE "catalog"."poster_extractions" ADD COLUMN     "embedded_at" TIMESTAMPTZ(3),
ADD COLUMN     "embedding" extensions.vector(1536),
ADD COLUMN     "embedding_model" TEXT,
ADD COLUMN     "times_used" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "catalog"."creations" (
    "id" UUID NOT NULL,
    "status" "catalog"."ProcessingStatus" NOT NULL DEFAULT 'pending',
    "error" TEXT,
    "prompt" TEXT NOT NULL,
    "version" TEXT NOT NULL DEFAULT 'v2',
    "options" JSONB NOT NULL,
    "party" TEXT,
    "state" TEXT,
    "category" TEXT,
    "language" TEXT,
    "template_id" UUID,
    "template_chosen" BOOLEAN NOT NULL DEFAULT false,
    "search" JSONB,
    "character_path" TEXT NOT NULL,
    "logo_path" TEXT,
    "leader_paths" TEXT[],
    "leader_ids" TEXT[],
    "logo_id" UUID,
    "add_leaders" BOOLEAN NOT NULL DEFAULT false,
    "logo_mode" "catalog"."LogoMode" NOT NULL DEFAULT 'auto',
    "result_media_id" TEXT,
    "result_path" TEXT,
    "draft_path" TEXT,
    "logo_decision" JSONB,
    "attempts" JSONB,
    "plan" JSONB,
    "log" TEXT[],
    "cost_usd" DECIMAL(10,5),
    "duration_ms" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "finished_at" TIMESTAMPTZ(3),

    CONSTRAINT "creations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "creations_status_created_at_idx" ON "catalog"."creations"("status", "created_at");

-- CreateIndex
CREATE INDEX "creations_template_id_idx" ON "catalog"."creations"("template_id");

-- AddForeignKey
ALTER TABLE "catalog"."creations" ADD CONSTRAINT "creations_template_id_fkey" FOREIGN KEY ("template_id") REFERENCES "catalog"."poster_extractions"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- Cosine-distance index for template search.
CREATE INDEX "poster_extractions_embedding_idx" ON "catalog"."poster_extractions"
  USING hnsw ("embedding" extensions.vector_cosine_ops);

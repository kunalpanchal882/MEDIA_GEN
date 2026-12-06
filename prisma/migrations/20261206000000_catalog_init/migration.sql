-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "catalog";

-- CreateEnum
CREATE TYPE "catalog"."ProcessingStatus" AS ENUM ('pending', 'processing', 'done', 'failed');

-- CreateEnum
CREATE TYPE "catalog"."BackgroundHandling" AS ENUM ('transparent', 'removed', 'kept');

-- CreateTable
CREATE TABLE "catalog"."poster_extractions" (
    "id" UUID NOT NULL,
    "source_name" TEXT NOT NULL,
    "content_hash" TEXT NOT NULL,
    "media_id" TEXT,
    "media_path" TEXT,
    "mime_type" TEXT NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "size_bytes" INTEGER NOT NULL,
    "status" "catalog"."ProcessingStatus" NOT NULL DEFAULT 'pending',
    "error" TEXT,
    "poster_type" TEXT,
    "occasion" TEXT,
    "languages" TEXT[],
    "aspect_ratio" TEXT,
    "party" TEXT,
    "state" TEXT,
    "party_edited" BOOLEAN NOT NULL DEFAULT false,
    "state_edited" BOOLEAN NOT NULL DEFAULT false,
    "keywords" TEXT[],
    "summary" TEXT,
    "mood" TEXT,
    "style" TEXT,
    "people_count" INTEGER,
    "text_block_count" INTEGER,
    "leader_spot_count" INTEGER,
    "has_party_logo" BOOLEAN,
    "analysis" JSONB,
    "model" TEXT,
    "extraction_version" TEXT,
    "cost_usd" DECIMAL(10,5),
    "duration_ms" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "extracted_at" TIMESTAMPTZ(3),

    CONSTRAINT "poster_extractions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catalog"."party_leaders" (
    "id" UUID NOT NULL,
    "party" TEXT NOT NULL,
    "name" TEXT,
    "rank" INTEGER NOT NULL DEFAULT 100,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "content_hash" TEXT NOT NULL,
    "media_id" TEXT,
    "media_path" TEXT,
    "size" INTEGER NOT NULL DEFAULT 1024,
    "source_name" TEXT NOT NULL,
    "source_mime_type" TEXT NOT NULL,
    "source_width" INTEGER NOT NULL,
    "source_height" INTEGER NOT NULL,
    "source_bytes" INTEGER NOT NULL,
    "background" "catalog"."BackgroundHandling",
    "face_box" DOUBLE PRECISION[],
    "mean_colour" TEXT,
    "status" "catalog"."ProcessingStatus" NOT NULL DEFAULT 'pending',
    "error" TEXT,
    "cost_usd" DECIMAL(10,5),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "party_leaders_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "catalog"."party_logos" (
    "id" UUID NOT NULL,
    "party" TEXT NOT NULL,
    "name" TEXT,
    "is_default" BOOLEAN NOT NULL DEFAULT false,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "content_hash" TEXT NOT NULL,
    "media_id" TEXT,
    "media_path" TEXT,
    "size" INTEGER NOT NULL DEFAULT 1024,
    "source_name" TEXT NOT NULL,
    "source_mime_type" TEXT NOT NULL,
    "source_width" INTEGER NOT NULL,
    "source_height" INTEGER NOT NULL,
    "source_bytes" INTEGER NOT NULL,
    "background" "catalog"."BackgroundHandling",
    "aspect" DOUBLE PRECISION,
    "content_box" DOUBLE PRECISION[],
    "colours" TEXT[],
    "status" "catalog"."ProcessingStatus" NOT NULL DEFAULT 'pending',
    "error" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "party_logos_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "poster_extractions_content_hash_key" ON "catalog"."poster_extractions"("content_hash");

-- CreateIndex
CREATE UNIQUE INDEX "poster_extractions_media_id_key" ON "catalog"."poster_extractions"("media_id");

-- CreateIndex
CREATE INDEX "poster_extractions_party_state_idx" ON "catalog"."poster_extractions"("party", "state");

-- CreateIndex
CREATE INDEX "poster_extractions_poster_type_idx" ON "catalog"."poster_extractions"("poster_type");

-- CreateIndex
CREATE INDEX "poster_extractions_status_idx" ON "catalog"."poster_extractions"("status");

-- CreateIndex
CREATE UNIQUE INDEX "party_leaders_content_hash_key" ON "catalog"."party_leaders"("content_hash");

-- CreateIndex
CREATE UNIQUE INDEX "party_leaders_media_id_key" ON "catalog"."party_leaders"("media_id");

-- CreateIndex
CREATE INDEX "party_leaders_party_active_rank_idx" ON "catalog"."party_leaders"("party", "active", "rank");

-- CreateIndex
CREATE UNIQUE INDEX "party_logos_content_hash_key" ON "catalog"."party_logos"("content_hash");

-- CreateIndex
CREATE UNIQUE INDEX "party_logos_media_id_key" ON "catalog"."party_logos"("media_id");

-- CreateIndex
CREATE INDEX "party_logos_party_active_idx" ON "catalog"."party_logos"("party", "active");


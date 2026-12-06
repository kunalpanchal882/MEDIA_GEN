CREATE TYPE "extraction_status" AS ENUM('pending', 'ready', 'rejected', 'failed');--> statement-breakpoint
CREATE TABLE "design_extractions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"design_id" uuid NOT NULL,
	"version" text NOT NULL,
	"status" "extraction_status" DEFAULT 'pending'::"extraction_status" NOT NULL,
	"status_reason" text,
	"model" text,
	"layout" jsonb,
	"description" text,
	"quality" integer,
	"event_type" text,
	"language" text,
	"aspect" text,
	"leader_count" integer,
	"embedding" vector(1536),
	"duration_ms" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "design_extractions_design_version_uq" UNIQUE("design_id","version")
);
--> statement-breakpoint
DROP INDEX "designs_embedding_idx";--> statement-breakpoint
DROP INDEX "designs_filter_idx";--> statement-breakpoint
ALTER TABLE "designs" DROP COLUMN "status";--> statement-breakpoint
ALTER TABLE "designs" DROP COLUMN "status_reason";--> statement-breakpoint
ALTER TABLE "designs" DROP COLUMN "layout";--> statement-breakpoint
ALTER TABLE "designs" DROP COLUMN "description";--> statement-breakpoint
ALTER TABLE "designs" DROP COLUMN "quality";--> statement-breakpoint
ALTER TABLE "designs" DROP COLUMN "event_type";--> statement-breakpoint
ALTER TABLE "designs" DROP COLUMN "language";--> statement-breakpoint
ALTER TABLE "designs" DROP COLUMN "aspect";--> statement-breakpoint
ALTER TABLE "designs" DROP COLUMN "leader_count";--> statement-breakpoint
ALTER TABLE "designs" DROP COLUMN "embedding";--> statement-breakpoint
ALTER TABLE "designs" DROP COLUMN "updated_at";--> statement-breakpoint
CREATE INDEX "design_extractions_embedding_idx" ON "design_extractions" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
CREATE INDEX "design_extractions_filter_idx" ON "design_extractions" ("version","status","event_type","language","aspect");--> statement-breakpoint
ALTER TABLE "design_extractions" ADD CONSTRAINT "design_extractions_design_id_designs_id_fkey" FOREIGN KEY ("design_id") REFERENCES "designs"("id") ON DELETE CASCADE;--> statement-breakpoint
DROP TYPE "design_status";
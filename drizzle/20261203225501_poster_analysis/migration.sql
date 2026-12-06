ALTER TABLE "design_extractions" ADD COLUMN "analysis" jsonb;--> statement-breakpoint
ALTER TABLE "design_extractions" ADD COLUMN "confidence" real;--> statement-breakpoint
ALTER TABLE "design_extractions" ADD COLUMN "needs_review" boolean;--> statement-breakpoint
ALTER TABLE "design_extractions" ADD COLUMN "poster_type" text;--> statement-breakpoint
ALTER TABLE "design_extractions" ALTER COLUMN "status" SET DATA TYPE text;--> statement-breakpoint
ALTER TABLE "design_extractions" ALTER COLUMN "status" DROP DEFAULT;--> statement-breakpoint
DROP TYPE "extraction_status";--> statement-breakpoint
CREATE TYPE "extraction_status" AS ENUM('pending', 'ready', 'failed');--> statement-breakpoint
ALTER TABLE "design_extractions" ALTER COLUMN "status" SET DATA TYPE "extraction_status" USING "status"::"extraction_status";--> statement-breakpoint
ALTER TABLE "design_extractions" ALTER COLUMN "status" SET DEFAULT 'pending'::"extraction_status";--> statement-breakpoint
ALTER TABLE "design_extractions" DROP COLUMN "layout";--> statement-breakpoint
ALTER TABLE "design_extractions" DROP COLUMN "quality";--> statement-breakpoint
ALTER TABLE "design_extractions" DROP COLUMN "event_type";--> statement-breakpoint
CREATE INDEX "design_extractions_filter_idx" ON "design_extractions" ("version","status","poster_type","language","aspect");
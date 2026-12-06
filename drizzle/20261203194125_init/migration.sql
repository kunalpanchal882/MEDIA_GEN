CREATE TYPE "asset_kind" AS ENUM('leader', 'party_logo', 'party_symbol');--> statement-breakpoint
CREATE TYPE "design_status" AS ENUM('pending', 'ready', 'rejected', 'failed');--> statement-breakpoint
CREATE TYPE "evaluation_status" AS ENUM('queued', 'running', 'completed', 'failed');--> statement-breakpoint
CREATE TYPE "poster_request_status" AS ENUM('queued', 'processing', 'completed', 'failed');--> statement-breakpoint
CREATE TYPE "poster_variant_status" AS ENUM('accepted', 'rejected');--> statement-breakpoint
CREATE TABLE "assets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"kind" "asset_kind" NOT NULL,
	"name" text NOT NULL,
	"image_key" text NOT NULL,
	"cutout_key" text,
	"authorization" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "designs" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"image_key" text NOT NULL,
	"media_type" text NOT NULL,
	"width" integer NOT NULL,
	"height" integer NOT NULL,
	"dhash" bit(64) NOT NULL,
	"source" text NOT NULL,
	"license" text NOT NULL,
	"rights_holder" text NOT NULL,
	"status" "design_status" DEFAULT 'pending'::"design_status" NOT NULL,
	"status_reason" text,
	"layout" jsonb,
	"description" text,
	"quality" integer,
	"event_type" text,
	"language" text,
	"aspect" text,
	"leader_count" integer,
	"embedding" vector(1536),
	"selected_count" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "evaluations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"input" jsonb NOT NULL,
	"status" "evaluation_status" DEFAULT 'queued'::"evaluation_status" NOT NULL,
	"result" jsonb,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "poster_feedback" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"request_id" uuid NOT NULL,
	"variant_id" uuid NOT NULL,
	"edited" boolean NOT NULL,
	"comment" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "poster_requests" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"input" jsonb NOT NULL,
	"intent" jsonb,
	"status" "poster_request_status" DEFAULT 'queued'::"poster_request_status" NOT NULL,
	"error" text,
	"evaluation_id" uuid,
	"withdrawn_at" timestamp with time zone,
	"withdraw_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "poster_variants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"request_id" uuid NOT NULL,
	"index" integer NOT NULL,
	"status" "poster_variant_status" NOT NULL,
	"model" text NOT NULL,
	"prompt" text NOT NULL,
	"art_direction" jsonb NOT NULL,
	"reference_design_ids" uuid[] NOT NULL,
	"asset_ids" uuid[] NOT NULL,
	"image_key" text,
	"attempts" integer NOT NULL,
	"fixes" text[] NOT NULL,
	"qa" jsonb NOT NULL,
	"cost_usd" numeric(10,4),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "poster_variants_request_index_uq" UNIQUE("request_id","index")
);
--> statement-breakpoint
CREATE INDEX "designs_embedding_idx" ON "designs" USING hnsw ("embedding" vector_cosine_ops);--> statement-breakpoint
CREATE INDEX "designs_dhash_idx" ON "designs" USING hnsw ("dhash" bit_hamming_ops);--> statement-breakpoint
CREATE INDEX "designs_filter_idx" ON "designs" ("status","event_type","language","aspect");--> statement-breakpoint
CREATE INDEX "poster_requests_evaluation_idx" ON "poster_requests" ("evaluation_id");--> statement-breakpoint
ALTER TABLE "poster_feedback" ADD CONSTRAINT "poster_feedback_request_id_poster_requests_id_fkey" FOREIGN KEY ("request_id") REFERENCES "poster_requests"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "poster_feedback" ADD CONSTRAINT "poster_feedback_variant_id_poster_variants_id_fkey" FOREIGN KEY ("variant_id") REFERENCES "poster_variants"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "poster_requests" ADD CONSTRAINT "poster_requests_evaluation_id_evaluations_id_fkey" FOREIGN KEY ("evaluation_id") REFERENCES "evaluations"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "poster_variants" ADD CONSTRAINT "poster_variants_request_id_poster_requests_id_fkey" FOREIGN KEY ("request_id") REFERENCES "poster_requests"("id") ON DELETE CASCADE;
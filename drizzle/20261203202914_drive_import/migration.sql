CREATE TYPE "drive_import_status" AS ENUM('queued', 'running', 'completed', 'failed');--> statement-breakpoint
CREATE TABLE "drive_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"google_email" text NOT NULL UNIQUE,
	"refresh_token_encrypted" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "drive_imports" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"connection_id" uuid,
	"folder_id" text NOT NULL,
	"folder_name" text NOT NULL,
	"recursive" boolean NOT NULL,
	"license" text NOT NULL,
	"rights_holder" text NOT NULL,
	"status" "drive_import_status" DEFAULT 'queued'::"drive_import_status" NOT NULL,
	"progress" jsonb NOT NULL,
	"issues" jsonb NOT NULL,
	"error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "drive_oauth_states" (
	"state" text PRIMARY KEY,
	"code_verifier" text NOT NULL,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "designs" ADD COLUMN "external_id" text;--> statement-breakpoint
ALTER TABLE "designs" ADD CONSTRAINT "designs_external_id_key" UNIQUE("external_id");--> statement-breakpoint
CREATE INDEX "drive_imports_connection_idx" ON "drive_imports" ("connection_id");--> statement-breakpoint
ALTER TABLE "drive_imports" ADD CONSTRAINT "drive_imports_connection_id_drive_connections_id_fkey" FOREIGN KEY ("connection_id") REFERENCES "drive_connections"("id") ON DELETE SET NULL;
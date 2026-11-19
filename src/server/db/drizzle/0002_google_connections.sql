CREATE TYPE "public"."connection_status" AS ENUM('ok', 'needs_reconnect');--> statement-breakpoint
CREATE TYPE "public"."google_purpose" AS ENUM('calendar', 'gmail');--> statement-breakpoint
CREATE TABLE "google_connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"purpose" "google_purpose" NOT NULL,
	"google_email" text NOT NULL,
	"refresh_token_enc" text NOT NULL,
	"scopes" text[] DEFAULT '{}'::text[] NOT NULL,
	"status" "connection_status" DEFAULT 'ok' NOT NULL,
	"calendar_id" text,
	"calendar_name" text,
	"calendar_sync_token" text,
	"gmail_history_id" text,
	"last_sync_at" timestamp with time zone,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "google_connections_purpose_unique" UNIQUE("purpose")
);
--> statement-breakpoint
ALTER TABLE "google_connections" ENABLE ROW LEVEL SECURITY;
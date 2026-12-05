CREATE TYPE "public"."calendar_suggestion_status" AS ENUM('pending', 'added', 'dismissed');--> statement-breakpoint
ALTER TYPE "public"."item_source" ADD VALUE 'gcal';--> statement-breakpoint
CREATE TABLE "calendar_suggestions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"status" "calendar_suggestion_status" DEFAULT 'pending' NOT NULL,
	"event_key" text NOT NULL,
	"event_id" text NOT NULL,
	"calendar_name" text NOT NULL,
	"title" text NOT NULL,
	"start_at" timestamp with time zone NOT NULL,
	"end_at" timestamp with time zone,
	"all_day" boolean DEFAULT false NOT NULL,
	"link" text,
	"item_id" uuid,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "calendar_suggestions_event_key_unique" UNIQUE("event_key")
);
--> statement-breakpoint
ALTER TABLE "calendar_suggestions" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "calendar_suggestions" ADD CONSTRAINT "calendar_suggestions_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "calendar_suggestions_status_idx" ON "calendar_suggestions" USING btree ("status","start_at");
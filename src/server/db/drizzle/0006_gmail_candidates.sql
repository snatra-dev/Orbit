CREATE TYPE "public"."candidate_status" AS ENUM('pending', 'approved', 'merged', 'rejected');--> statement-breakpoint
CREATE TYPE "public"."gmail_filter_kind" AS ENUM('allow', 'block');--> statement-breakpoint
CREATE TYPE "public"."gmail_filter_match" AS ENUM('sender', 'domain', 'keyword');--> statement-breakpoint
CREATE TABLE "candidates" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"status" "candidate_status" DEFAULT 'pending' NOT NULL,
	"type" "item_type" NOT NULL,
	"title" text NOT NULL,
	"due_at" timestamp with time zone,
	"start_at" timestamp with time zone,
	"end_at" timestamp with time zone,
	"all_day" boolean DEFAULT false NOT NULL,
	"suggested_area_id" uuid,
	"confidence" real NOT NULL,
	"extractor" text NOT NULL,
	"snippet" text NOT NULL,
	"gmail_message_id" text NOT NULL,
	"gmail_thread_id" text NOT NULL,
	"email_subject" text NOT NULL,
	"email_from" text NOT NULL,
	"email_date" timestamp with time zone NOT NULL,
	"dedupe_key" text NOT NULL,
	"duplicate_of_item_id" uuid,
	"item_id" uuid,
	"digest_sent_at" timestamp with time zone,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "candidates_dedupe_key_unique" UNIQUE("dedupe_key")
);
--> statement-breakpoint
ALTER TABLE "candidates" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "gmail_filters" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"kind" "gmail_filter_kind" NOT NULL,
	"match_type" "gmail_filter_match" NOT NULL,
	"value" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "gmail_filters" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "llm_usage" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"local_date" date NOT NULL,
	"emails_processed" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "llm_usage_local_date_unique" UNIQUE("local_date")
);
--> statement-breakpoint
ALTER TABLE "llm_usage" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "candidates" ADD CONSTRAINT "candidates_suggested_area_id_areas_id_fk" FOREIGN KEY ("suggested_area_id") REFERENCES "public"."areas"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "candidates" ADD CONSTRAINT "candidates_duplicate_of_item_id_items_id_fk" FOREIGN KEY ("duplicate_of_item_id") REFERENCES "public"."items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "candidates" ADD CONSTRAINT "candidates_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "candidates_status_idx" ON "candidates" USING btree ("status","created_at");--> statement-breakpoint
CREATE UNIQUE INDEX "gmail_filters_unique_idx" ON "gmail_filters" USING btree ("kind","match_type","value");
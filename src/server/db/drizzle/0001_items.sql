CREATE TYPE "public"."horizon" AS ENUM('today', 'week', 'month', 'long');--> statement-breakpoint
CREATE TYPE "public"."item_source" AS ENUM('manual', 'claude', 'gmail');--> statement-breakpoint
CREATE TYPE "public"."item_status" AS ENUM('todo', 'in_progress', 'done', 'dropped');--> statement-breakpoint
CREATE TYPE "public"."item_type" AS ENUM('task', 'event');--> statement-breakpoint
CREATE TYPE "public"."reminder_mode" AS ENUM('auto', 'custom', 'daily_from', 'off');--> statement-breakpoint
CREATE TYPE "public"."sync_status" AS ENUM('none', 'synced', 'pending', 'error');--> statement-breakpoint
CREATE TABLE "item_tags" (
	"item_id" uuid NOT NULL,
	"tag_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "item_tags_item_id_tag_id_pk" PRIMARY KEY("item_id","tag_id")
);
--> statement-breakpoint
ALTER TABLE "item_tags" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "items" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"type" "item_type" NOT NULL,
	"title" text NOT NULL,
	"notes" text,
	"status" "item_status" DEFAULT 'todo' NOT NULL,
	"priority" smallint DEFAULT 2 NOT NULL,
	"area_id" uuid,
	"due_at" timestamp with time zone,
	"start_at" timestamp with time zone,
	"end_at" timestamp with time zone,
	"all_day" boolean DEFAULT false NOT NULL,
	"horizon_pin" "horizon",
	"links" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"source" "item_source" DEFAULT 'manual' NOT NULL,
	"source_ref" text,
	"rrule" text,
	"series_id" uuid,
	"occurrence_on" date,
	"reminder_mode" "reminder_mode" DEFAULT 'auto' NOT NULL,
	"reminder_config" jsonb,
	"reminder_anchor_on" date NOT NULL,
	"snoozed_until" date,
	"gcal_event_id" text,
	"gcal_etag" text,
	"gcal_sync_status" "sync_status" DEFAULT 'none' NOT NULL,
	"gcal_synced_at" timestamp with time zone,
	"gcal_error" text,
	"completed_at" timestamp with time zone,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "items_priority_range" CHECK ("items"."priority" between 1 and 3),
	CONSTRAINT "items_event_has_start" CHECK ("items"."type" <> 'event' or "items"."start_at" is not null),
	CONSTRAINT "items_end_after_start" CHECK ("items"."end_at" is null or "items"."end_at" >= "items"."start_at")
);
--> statement-breakpoint
ALTER TABLE "items" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "subtasks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"item_id" uuid NOT NULL,
	"title" text NOT NULL,
	"done" boolean DEFAULT false NOT NULL,
	"sort_order" integer NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "subtasks" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE TABLE "tags" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "tags_name_unique" UNIQUE("name")
);
--> statement-breakpoint
ALTER TABLE "tags" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "item_tags" ADD CONSTRAINT "item_tags_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "item_tags" ADD CONSTRAINT "item_tags_tag_id_tags_id_fk" FOREIGN KEY ("tag_id") REFERENCES "public"."tags"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_area_id_areas_id_fk" FOREIGN KEY ("area_id") REFERENCES "public"."areas"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "items" ADD CONSTRAINT "items_series_id_items_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "subtasks" ADD CONSTRAINT "subtasks_item_id_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "item_tags_tag_idx" ON "item_tags" USING btree ("tag_id");--> statement-breakpoint
CREATE INDEX "items_status_due_idx" ON "items" USING btree ("status","due_at");--> statement-breakpoint
CREATE INDEX "items_area_idx" ON "items" USING btree ("area_id");--> statement-breakpoint
CREATE INDEX "items_start_idx" ON "items" USING btree ("start_at");--> statement-breakpoint
CREATE INDEX "items_gcal_event_idx" ON "items" USING btree ("gcal_event_id");--> statement-breakpoint
CREATE UNIQUE INDEX "items_series_occurrence_idx" ON "items" USING btree ("series_id","occurrence_on");--> statement-breakpoint
CREATE INDEX "items_live_idx" ON "items" USING btree ("due_at") WHERE "items"."deleted_at" is null;--> statement-breakpoint
CREATE INDEX "subtasks_item_idx" ON "subtasks" USING btree ("item_id");
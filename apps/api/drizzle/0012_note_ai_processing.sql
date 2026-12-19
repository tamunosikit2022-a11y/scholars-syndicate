CREATE TABLE "ai_usage_daily" (
	"day" date NOT NULL,
	"provider" text NOT NULL,
	"calls" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "ai_usage_daily_day_provider_pk" PRIMARY KEY("day","provider"),
	CONSTRAINT "ai_usage_daily_calls_nonnegative" CHECK ("ai_usage_daily"."calls" >= 0)
);
--> statement-breakpoint
ALTER TABLE "class_notes" ALTER COLUMN "points_awarded" SET DEFAULT 0;--> statement-breakpoint
ALTER TABLE "class_notes" ADD COLUMN "ai_attempts" smallint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "class_notes" ADD COLUMN "ai_next_attempt_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "class_notes" ADD COLUMN "ai_last_error" text;--> statement-breakpoint
ALTER TABLE "class_notes" ADD COLUMN "ai_provider" text;--> statement-breakpoint
ALTER TABLE "class_notes" ADD COLUMN "ai_model" text;--> statement-breakpoint
ALTER TABLE "class_notes" ADD COLUMN "ai_processed_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "class_notes_ai_queue_idx" ON "class_notes" USING btree ("status","ai_next_attempt_at","created_at");--> statement-breakpoint
ALTER TABLE "class_notes" ADD CONSTRAINT "class_notes_ai_attempts_range" CHECK ("class_notes"."ai_attempts" between 0 and 20);
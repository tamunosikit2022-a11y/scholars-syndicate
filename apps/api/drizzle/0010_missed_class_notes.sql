CREATE TABLE "class_notes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"contributor_id" uuid NOT NULL,
	"course_id" text NOT NULL,
	"lecture_date" date NOT NULL,
	"topic" text NOT NULL,
	"object_key" text NOT NULL,
	"content_type" text NOT NULL,
	"byte_size" integer NOT NULL,
	"sha256" text NOT NULL,
	"cleaned_notes" text,
	"explanation" text,
	"status" text DEFAULT 'upload_pending' NOT NULL,
	"duplicate_of" uuid,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"review_note" text,
	"points_awarded" smallint DEFAULT 0 NOT NULL,
	"upload_expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "class_notes_content_type_valid" CHECK ("class_notes"."content_type" in ('image/jpeg', 'image/png', 'image/webp')),
	CONSTRAINT "class_notes_size_range" CHECK ("class_notes"."byte_size" between 1 and 8388608),
	CONSTRAINT "class_notes_sha256_shape" CHECK ("class_notes"."sha256" ~ '^[A-Za-z0-9+/]{43}=$'),
	CONSTRAINT "class_notes_status_valid" CHECK ("class_notes"."status" in ('upload_pending', 'awaiting_ai', 'awaiting_review', 'approved', 'rejected', 'duplicate', 'failed')),
	CONSTRAINT "class_notes_points_range" CHECK ("class_notes"."points_awarded" between 0 and 1)
);
--> statement-breakpoint
ALTER TABLE "class_notes" ADD CONSTRAINT "class_notes_contributor_id_users_id_fk" FOREIGN KEY ("contributor_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "class_notes" ADD CONSTRAINT "class_notes_duplicate_of_class_notes_id_fk" FOREIGN KEY ("duplicate_of") REFERENCES "public"."class_notes"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "class_notes" ADD CONSTRAINT "class_notes_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
CREATE UNIQUE INDEX "class_notes_object_key_unique" ON "class_notes" USING btree ("object_key");
--> statement-breakpoint
CREATE UNIQUE INDEX "class_notes_exact_duplicate_unique" ON "class_notes" USING btree ("course_id", "sha256");
--> statement-breakpoint
CREATE INDEX "class_notes_course_status_created_idx" ON "class_notes" USING btree ("course_id", "status", "created_at");
--> statement-breakpoint
CREATE INDEX "class_notes_contributor_created_idx" ON "class_notes" USING btree ("contributor_id", "created_at");

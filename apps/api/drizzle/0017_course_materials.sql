CREATE TABLE "course_materials" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"course_id" text NOT NULL,
	"title" text NOT NULL,
	"category" text NOT NULL,
	"object_key" text NOT NULL,
	"content_type" text DEFAULT 'application/pdf' NOT NULL,
	"byte_size" integer NOT NULL,
	"sha256" text NOT NULL,
	"status" text DEFAULT 'upload_pending' NOT NULL,
	"uploaded_by" uuid,
	"upload_expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "course_materials_content_type_valid" CHECK ("course_materials"."content_type" = 'application/pdf'),
	CONSTRAINT "course_materials_size_range" CHECK ("course_materials"."byte_size" between 1 and 52428800),
	CONSTRAINT "course_materials_sha256_shape" CHECK ("course_materials"."sha256" ~ '^[A-Za-z0-9+/]{43}=$'),
	CONSTRAINT "course_materials_status_valid" CHECK ("course_materials"."status" in ('upload_pending', 'ready')),
	CONSTRAINT "course_materials_category_valid" CHECK ("course_materials"."category" in ('textbook', 'lecture_notes', 'past_questions', 'other'))
);
--> statement-breakpoint
ALTER TABLE "staff_actions" DROP CONSTRAINT "staff_actions_action_valid";--> statement-breakpoint
ALTER TABLE "staff_actions" DROP CONSTRAINT "staff_actions_target_type_valid";--> statement-breakpoint
ALTER TABLE "course_materials" ADD CONSTRAINT "course_materials_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "course_materials_object_key_unique" ON "course_materials" USING btree ("object_key");--> statement-breakpoint
CREATE UNIQUE INDEX "course_materials_exact_duplicate_unique" ON "course_materials" USING btree ("course_id","sha256");--> statement-breakpoint
CREATE INDEX "course_materials_course_status_created_idx" ON "course_materials" USING btree ("course_id","status","created_at");--> statement-breakpoint
ALTER TABLE "staff_actions" ADD CONSTRAINT "staff_actions_action_valid" CHECK ("staff_actions"."action" in ('pack.import', 'pack.rights', 'question.edit', 'question.approve', 'question.reject', 'note.approve', 'note.reject', 'note.duplicate', 'note.ai_requeue', 'material.add', 'material.remove'));--> statement-breakpoint
ALTER TABLE "staff_actions" ADD CONSTRAINT "staff_actions_target_type_valid" CHECK ("staff_actions"."target_type" in ('pack', 'question', 'note', 'material'));
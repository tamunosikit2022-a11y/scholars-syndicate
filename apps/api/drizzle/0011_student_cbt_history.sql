CREATE TABLE "student_cbt_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" uuid NOT NULL,
	"course_id" text NOT NULL,
	"course_code" text NOT NULL,
	"course_title" text NOT NULL,
	"score" smallint NOT NULL,
	"total" smallint NOT NULL,
	"percentage" smallint NOT NULL,
	"attempted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "student_cbt_attempts_total_range" CHECK ("student_cbt_attempts"."total" between 1 and 100),
	CONSTRAINT "student_cbt_attempts_score_range" CHECK ("student_cbt_attempts"."score" between 0 and "student_cbt_attempts"."total"),
	CONSTRAINT "student_cbt_attempts_percentage_range" CHECK ("student_cbt_attempts"."percentage" between 0 and 100)
);
--> statement-breakpoint
ALTER TABLE "student_cbt_attempts" ADD CONSTRAINT "student_cbt_attempts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "student_cbt_attempts_user_course_date_idx" ON "student_cbt_attempts" USING btree ("user_id", "course_id", "attempted_at");

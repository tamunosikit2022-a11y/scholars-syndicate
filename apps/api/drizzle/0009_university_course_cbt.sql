ALTER TABLE "questions" ADD COLUMN "course_id" text;
--> statement-breakpoint
ALTER TABLE "questions" DROP CONSTRAINT "questions_exam_valid";
--> statement-breakpoint
ALTER TABLE "questions" ADD CONSTRAINT "questions_exam_valid" CHECK ("questions"."exam" in ('jamb', 'waec', 'neco', 'post_utme', 'university_course'));
--> statement-breakpoint
ALTER TABLE "questions" ADD CONSTRAINT "questions_course_target_valid" CHECK (("questions"."exam" = 'university_course' and "questions"."course_id" is not null) or ("questions"."exam" <> 'university_course' and "questions"."course_id" is null));
--> statement-breakpoint
CREATE INDEX "questions_course_practice_idx" ON "questions" USING btree ("course_id", "status", "created_at");

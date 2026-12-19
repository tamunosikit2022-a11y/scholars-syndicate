ALTER TABLE "staff_actions" DROP CONSTRAINT "staff_actions_action_valid";--> statement-breakpoint
ALTER TABLE "staff_actions" DROP CONSTRAINT "staff_actions_target_type_valid";--> statement-breakpoint
ALTER TABLE "staff_actions" ADD CONSTRAINT "staff_actions_action_valid" CHECK ("staff_actions"."action" in ('pack.import', 'pack.rights', 'question.edit', 'question.approve', 'question.reject', 'note.approve', 'note.reject'));--> statement-breakpoint
ALTER TABLE "staff_actions" ADD CONSTRAINT "staff_actions_target_type_valid" CHECK ("staff_actions"."target_type" in ('pack', 'question', 'note'));
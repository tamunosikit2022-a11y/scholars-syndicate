import { z } from 'zod';
import { QUESTION_EXAMS, QUESTION_ORIGINS, QUESTION_RIGHTS } from './question-bank';

export const QUESTION_STATUSES = ['pending', 'approved', 'rejected'] as const;
export type QuestionStatus = (typeof QUESTION_STATUSES)[number];

const optionLabel = z.enum(['A', 'B', 'C', 'D', 'E', 'F']);

/** A teacher's full replacement of the wording. expectedVersion must match what they were looking at. */
export const editQuestionRequestSchema = z
  .object({
    expectedVersion: z.number().int().min(1),
    stem: z.string().trim().min(5).max(5000),
    options: z
      .array(z.object({ label: optionLabel, text: z.string().trim().min(1).max(2000) }).strict())
      .min(2)
      .max(6),
    answer: optionLabel,
    explanation: z.string().trim().min(5).max(5000),
    topic: z.string().trim().min(1).max(120).nullable(),
    difficulty: z.number().int().min(1).max(5),
    note: z.string().trim().max(300).optional(),
  })
  .strict()
  .superRefine((value, context) => {
    const labels = value.options.map(({ label }) => label);
    if (new Set(labels).size !== labels.length) {
      context.addIssue({ code: 'custom', path: ['options'], message: 'duplicate_option_label' });
    }
    if (!labels.includes(value.answer)) {
      context.addIssue({ code: 'custom', path: ['answer'], message: 'answer_not_in_options' });
    }
  });
export type EditQuestionRequest = z.infer<typeof editQuestionRequestSchema>;

export const reviewQuestionRequestSchema = z
  .object({ expectedVersion: z.number().int().min(1) })
  .strict();

export const rejectQuestionRequestSchema = z
  .object({
    expectedVersion: z.number().int().min(1),
    reason: z.string().trim().min(3).max(500),
  })
  .strict();

/** An admin records where permission to use a pack's material came from. */
export const clearRightsRequestSchema = z
  .object({
    rights: z.enum(['owned', 'permission_granted', 'licensed', 'public_domain']),
    evidence: z.string().trim().min(2).max(500),
  })
  .strict();

// ───────── What the review screens receive from the server ─────────

const reviewOption = z.object({ label: optionLabel, text: z.string() });

/** One row of the review queue. */
export const reviewListItemSchema = z.object({
  id: z.string(),
  referenceId: z.string(),
  exam: z.enum(QUESTION_EXAMS),
  courseId: z.string().nullable().optional(),
  origin: z.enum(QUESTION_ORIGINS),
  subject: z.string(),
  topic: z.string().nullable(),
  stem: z.string(),
  status: z.enum(QUESTION_STATUSES),
  version: z.number().int(),
  packTitle: z.string(),
  rights: z.enum(QUESTION_RIGHTS),
  publishable: z.boolean(),
});
export type ReviewListItem = z.infer<typeof reviewListItemSchema>;

export const reviewListResponseSchema = z.object({
  total: z.number().int(),
  questions: z.array(reviewListItemSchema),
});
export type ReviewListResponse = z.infer<typeof reviewListResponseSchema>;

/** Everything a reviewer needs to judge one question. */
export const reviewQuestionSchema = z.object({
  id: z.string(),
  referenceId: z.string(),
  exam: z.enum(QUESTION_EXAMS),
  courseId: z.string().nullable().optional(),
  origin: z.enum(QUESTION_ORIGINS),
  year: z.number().int().nullable(),
  subject: z.string(),
  topic: z.string().nullable(),
  stem: z.string(),
  options: z.array(reviewOption),
  answer: optionLabel,
  explanation: z.string(),
  difficulty: z.number().int(),
  sourcePage: z.number().int().nullable(),
  status: z.enum(QUESTION_STATUSES),
  rejectionReason: z.string().nullable(),
  reviewedAt: z.string().nullable(),
  version: z.number().int(),
  pack: z.object({
    id: z.string(),
    title: z.string(),
    sourceTitle: z.string(),
    rights: z.enum(QUESTION_RIGHTS),
    rightsEvidence: z.string().nullable(),
  }),
  publishable: z.boolean(),
});
export type ReviewQuestion = z.infer<typeof reviewQuestionSchema>;

/** Approve, reject and edit answer with just the question; opening one also lists its earlier versions. */
export const reviewQuestionResponseSchema = z.object({ question: reviewQuestionSchema });

export const reviewQuestionDetailSchema = z.object({
  question: reviewQuestionSchema,
  revisions: z.array(
    z.object({
      version: z.number().int(),
      snapshot: z.object({ stem: z.string() }).passthrough(),
      note: z.string().nullable(),
      editedAt: z.string(),
    }),
  ),
});
export type ReviewQuestionDetail = z.infer<typeof reviewQuestionDetailSchema>;

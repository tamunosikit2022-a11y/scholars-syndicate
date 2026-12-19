import { z } from 'zod';
import { QUESTION_ORIGINS } from './question-bank';

const optionSchema = z.object({
  label: z.enum(['A', 'B', 'C', 'D', 'E', 'F']),
  text: z.string(),
});

export const universityCbtQuestionSchema = z.object({
  id: z.string().uuid(),
  version: z.number().int().min(1),
  origin: z.enum(QUESTION_ORIGINS),
  year: z.number().int().nullable(),
  sourceTitle: z.string(),
  sourcePage: z.number().int().min(1),
  topic: z.string().nullable(),
  stem: z.string(),
  options: z.array(optionSchema),
});

export const universityCbtQuestionsResponseSchema = z.object({
  courseId: z.string(),
  courseCode: z.string(),
  courseTitle: z.string(),
  questions: z.array(universityCbtQuestionSchema),
});

export const universityCbtSubmissionSchema = z
  .object({
    submissions: z
      .array(
        z
          .object({
            questionId: z.string().uuid(),
            version: z.number().int().min(1),
            answer: z.enum(['A', 'B', 'C', 'D', 'E', 'F']).nullable(),
          })
          .strict(),
      )
      .min(1)
      .max(100),
  })
  .strict()
  .superRefine((value, context) => {
    const ids = value.submissions.map(({ questionId }) => questionId);
    if (new Set(ids).size !== ids.length) {
      context.addIssue({ code: 'custom', path: ['submissions'], message: 'duplicate_question' });
    }
  });

export const universityCbtResultSchema = z.object({
  courseId: z.string(),
  score: z.number().int(),
  total: z.number().int(),
  percentage: z.number().min(0).max(100),
  answers: z.array(
    z.object({
      questionId: z.string().uuid(),
      origin: z.enum(QUESTION_ORIGINS),
      year: z.number().int().nullable(),
      sourceTitle: z.string(),
      sourcePage: z.number().int().min(1),
      topic: z.string().nullable(),
      stem: z.string(),
      options: z.array(optionSchema),
      selectedAnswer: z.enum(['A', 'B', 'C', 'D', 'E', 'F']).nullable(),
      correctAnswer: z.enum(['A', 'B', 'C', 'D', 'E', 'F']),
      explanation: z.string(),
      isCorrect: z.boolean(),
    }),
  ),
});

export const universityCbtHistoryResponseSchema = z.object({
  attempts: z.array(
    z.object({
      id: z.string().uuid(),
      courseId: z.string(),
      courseCode: z.string(),
      courseTitle: z.string(),
      score: z.number().int().min(0),
      total: z.number().int().min(1).max(100),
      percentage: z.number().int().min(0).max(100),
      attemptedAt: z.string().datetime(),
    }),
  ),
});

export type UniversityCbtQuestionsResponse = z.infer<typeof universityCbtQuestionsResponseSchema>;
export type UniversityCbtSubmission = z.infer<typeof universityCbtSubmissionSchema>;
export type UniversityCbtResult = z.infer<typeof universityCbtResultSchema>;
export type UniversityCbtHistoryResponse = z.infer<typeof universityCbtHistoryResponseSchema>;

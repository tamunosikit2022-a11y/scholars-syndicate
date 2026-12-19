import { z } from 'zod';

/** The note states a teacher can look at. (Anything earlier is still with the AI; students never see it.) */
export const NOTE_REVIEW_STATUSES = ['awaiting_review', 'approved', 'rejected'] as const;
export type NoteReviewStatus = (typeof NOTE_REVIEW_STATUSES)[number];

/** Rejecting needs a reason the contributor's teacher can stand behind; approving needs nothing more. */
export const rejectNoteRequestSchema = z
  .object({ reason: z.string().trim().min(3).max(300) })
  .strict();
export const approveNoteRequestSchema = z.object({}).strict();

/** One row of the notes review queue. */
export const noteReviewListItemSchema = z.object({
  id: z.string().uuid(),
  courseId: z.string(),
  courseCode: z.string(),
  courseTitle: z.string(),
  lectureDate: z.string().date(),
  topic: z.string(),
  status: z.enum(NOTE_REVIEW_STATUSES),
  createdAt: z.string().datetime(),
});

export const noteReviewListResponseSchema = z.object({
  total: z.number().int().min(0),
  notes: z.array(noteReviewListItemSchema),
});

/** Everything a teacher needs to judge one note: the photo next to what the AI made from it. */
export const noteReviewDetailSchema = noteReviewListItemSchema.extend({
  /** Short-lived private link to the student's photo; null when photo storage is not switched on. */
  originalUrl: z.string().url().nullable(),
  cleanedNotes: z.string().nullable(),
  explanation: z.string().nullable(),
  reviewNote: z.string().nullable(),
  reviewedAt: z.string().datetime().nullable(),
  aiProvider: z.string().nullable(),
});

/** Marking a waiting note as a copy of one that is already approved for the same course. */
export const markNoteDuplicateRequestSchema = z.object({ originalId: z.string().uuid() }).strict();

/** Another note for the same course and lecture date, shown so a reviewer can spot copies. */
export const similarNoteSchema = noteReviewListItemSchema.extend({
  /** The first part of the AI's clearer version, to compare at a glance; null if there is none. */
  excerpt: z.string().max(400).nullable(),
});

export const similarNotesResponseSchema = z.object({ notes: z.array(similarNoteSchema).max(50) });

export const noteReviewResponseSchema = z.object({ note: noteReviewDetailSchema });

export type SimilarNote = z.infer<typeof similarNoteSchema>;
export type NoteReviewListItem = z.infer<typeof noteReviewListItemSchema>;
export type NoteReviewListResponse = z.infer<typeof noteReviewListResponseSchema>;
export type NoteReviewDetail = z.infer<typeof noteReviewDetailSchema>;

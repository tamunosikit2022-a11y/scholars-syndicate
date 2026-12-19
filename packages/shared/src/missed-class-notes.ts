import { z } from 'zod';

export const CLASS_NOTE_STATUSES = [
  'upload_pending',
  'awaiting_ai',
  'awaiting_review',
  'approved',
  'rejected',
  'duplicate',
  'failed',
] as const;

export const CLASS_NOTE_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export const MAX_CLASS_NOTE_BYTES = 8 * 1024 * 1024;

export const classNoteUploadRequestSchema = z
  .object({
    courseId: z.string().trim().min(1).max(80),
    lectureDate: z.string().date(),
    topic: z.string().trim().min(3).max(160),
    aiProcessingConsent: z.literal(true),
    contentType: z.enum(CLASS_NOTE_IMAGE_TYPES),
    byteSize: z.number().int().min(1).max(MAX_CLASS_NOTE_BYTES),
    sha256: z.string().regex(/^[A-Za-z0-9+/]{43}=$/),
  })
  .strict();

export const classNoteUploadGrantSchema = z.discriminatedUnion('duplicate', [
  z
    .object({
      duplicate: z.literal(true),
      noteId: z.string().uuid(),
      available: z.boolean(),
      consentRecorded: z.boolean(),
    })
    .strict(),
  z
    .object({
      duplicate: z.literal(false),
      noteId: z.string().uuid(),
      uploadUrl: z.string().url(),
      fields: z.record(z.string(), z.string()),
      expiresAt: z.string().datetime(),
    })
    .strict(),
]);

export const classNoteUploadCompleteSchema = z.object({
  noteId: z.string().uuid(),
  status: z.enum(CLASS_NOTE_STATUSES),
});

export const classNoteContributionsResponseSchema = z.object({
  contributions: z.array(
    z.object({
      id: z.string().uuid(),
      courseId: z.string(),
      courseCode: z.string(),
      lectureDate: z.string().date(),
      topic: z.string(),
      status: z.enum(CLASS_NOTE_STATUSES),
      aiQueueState: z.enum(['waiting', 'paused']).nullable(),
      pointsAwarded: z.number().int().min(0).max(1),
      createdAt: z.string().datetime(),
    }),
  ),
});

export const parkedClassNoteSchema = z.object({
  id: z.string().uuid(),
  courseId: z.string(),
  courseCode: z.string(),
  lectureDate: z.string().date(),
  topic: z.string(),
  attempts: z.number().int().min(1),
  lastError: z.string().nullable(),
});

export const parkedClassNotesResponseSchema = z.object({
  notes: z.array(parkedClassNoteSchema),
});

export const classNoteAiRequeueResponseSchema = z.object({
  noteId: z.string().uuid(),
  status: z.literal('awaiting_ai'),
});

export const classNoteListResponseSchema = z.object({
  notes: z.array(
    z.object({
      id: z.string().uuid(),
      courseId: z.string(),
      courseCode: z.string(),
      courseTitle: z.string(),
      lectureDate: z.string().date(),
      topic: z.string(),
      originalUrl: z.string().url(),
      cleanedNotes: z.string(),
      explanation: z.string(),
    }),
  ),
});

export type ClassNoteUploadRequest = z.infer<typeof classNoteUploadRequestSchema>;
export type ClassNoteUploadGrant = z.infer<typeof classNoteUploadGrantSchema>;
export type ClassNoteUploadComplete = z.infer<typeof classNoteUploadCompleteSchema>;
export type ClassNoteListResponse = z.infer<typeof classNoteListResponseSchema>;

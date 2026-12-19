import { z } from 'zod';

/** What kind of document a library file is. Shown to students as a small label. */
export const LIBRARY_CATEGORIES = ['textbook', 'lecture_notes', 'past_questions', 'other'] as const;
export type LibraryCategory = (typeof LIBRARY_CATEGORIES)[number];

export const LIBRARY_STATUSES = ['upload_pending', 'ready'] as const;

export const LIBRARY_PDF_TYPE = 'application/pdf';
/** Largest PDF an admin can add. Kept well under the storage free plan so one file cannot eat it. */
export const MAX_LIBRARY_PDF_BYTES = 50 * 1024 * 1024;

const sha256Base64 = z.string().regex(/^[A-Za-z0-9+/]{43}=$/);

export const libraryUploadRequestSchema = z
  .object({
    courseId: z.string().trim().min(1).max(80),
    title: z.string().trim().min(3).max(160),
    category: z.enum(LIBRARY_CATEGORIES),
    contentType: z.literal(LIBRARY_PDF_TYPE),
    byteSize: z.number().int().min(1).max(MAX_LIBRARY_PDF_BYTES),
    sha256: sha256Base64,
  })
  .strict();

export const libraryUploadGrantSchema = z.discriminatedUnion('duplicate', [
  z
    .object({
      duplicate: z.literal(true),
      materialId: z.string().uuid(),
      title: z.string(),
    })
    .strict(),
  z
    .object({
      duplicate: z.literal(false),
      materialId: z.string().uuid(),
      uploadUrl: z.string().url(),
      /** Headers the browser must send with the PUT, exactly as given. */
      headers: z.record(z.string(), z.string()),
      expiresAt: z.string().datetime(),
    })
    .strict(),
]);

export const libraryUploadCompleteSchema = z.object({
  materialId: z.string().uuid(),
  status: z.literal('ready'),
});

const libraryMaterialBase = {
  id: z.string().uuid(),
  courseId: z.string(),
  courseCode: z.string(),
  title: z.string(),
  category: z.enum(LIBRARY_CATEGORIES),
  byteSize: z.number().int().min(1),
  createdAt: z.string().datetime(),
};

export const studentLibraryResponseSchema = z.object({
  materials: z.array(z.object(libraryMaterialBase)),
});

export const adminLibraryResponseSchema = z.object({
  materials: z.array(z.object(libraryMaterialBase)),
});

export const libraryLinkResponseSchema = z.object({
  url: z.string().url(),
  expiresAt: z.string().datetime(),
});

export const libraryRemoveResponseSchema = z.object({ removed: z.literal(true) });

export type LibraryUploadRequest = z.infer<typeof libraryUploadRequestSchema>;
export type LibraryUploadGrant = z.infer<typeof libraryUploadGrantSchema>;
export type LibraryMaterial = z.infer<typeof studentLibraryResponseSchema>['materials'][number];
export type LibraryLink = z.infer<typeof libraryLinkResponseSchema>;

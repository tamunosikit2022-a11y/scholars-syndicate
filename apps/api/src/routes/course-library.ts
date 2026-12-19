import { randomUUID } from 'node:crypto';
import { and, desc, eq, inArray, lt } from 'drizzle-orm';
import { Router, type Request, type Response } from 'express';
import { z } from 'zod';
import {
  LIBRARY_PDF_TYPE,
  MAX_LIBRARY_PDF_BYTES,
  adminLibraryResponseSchema,
  libraryLinkResponseSchema,
  libraryRemoveResponseSchema,
  libraryUploadCompleteSchema,
  libraryUploadGrantSchema,
  libraryUploadRequestSchema,
  studentLibraryResponseSchema,
} from '@scholars/shared';
import { requireRole } from '../auth/middleware';
import { courseById, selectedCourse, sharedCourseIds } from '../course-access';
import type { Db } from '../db/client';
import { courseMaterials } from '../db/schema';
import { logStaffAction } from '../staff-actions';
import type { LibraryObjectStorage } from '../storage/library-objects';

interface LibraryRouterDeps {
  db: Db;
  clock: () => Date;
  storage?: LibraryObjectStorage;
}

/** An admin can have this many uploads in flight at once (a bulk upload runs a few at a time). */
const MAX_PENDING_UPLOADS = 10;
const LIST_LIMIT = 300;
const idSchema = z.string().uuid();
const courseQuerySchema = z.string().trim().min(1).max(80);

function isUniqueViolation(error: unknown): boolean {
  const current = error as { code?: string; cause?: { code?: string } } | null;
  return current?.code === '23505' || current?.cause?.code === '23505';
}

type Row = typeof courseMaterials.$inferSelect;

function materialJson(row: Row) {
  return {
    id: row.id,
    courseId: row.courseId,
    courseCode: courseById(row.courseId)?.code ?? 'Course',
    title: row.title,
    category: row.category,
    byteSize: row.byteSize,
    createdAt: row.createdAt.toISOString(),
  };
}

function storageUnavailable(res: Response) {
  res.status(503).json({ error: 'library_storage_unavailable' });
}

async function listReady(db: Db, courseIds: string[]) {
  return db
    .select()
    .from(courseMaterials)
    .where(and(inArray(courseMaterials.courseId, courseIds), eq(courseMaterials.status, 'ready')))
    .orderBy(desc(courseMaterials.createdAt))
    .limit(LIST_LIMIT);
}

/** Deletes the stored file, then the row. Returns false (and answers 503) when storage cannot be reached. */
async function discardUpload(
  deps: LibraryRouterDeps,
  res: Response,
  row: Pick<Row, 'id' | 'objectKey'>,
): Promise<boolean> {
  try {
    await deps.storage!.deleteObject(row.objectKey);
  } catch {
    storageUnavailable(res);
    return false;
  }
  await deps.db.delete(courseMaterials).where(eq(courseMaterials.id, row.id));
  return true;
}

/** Admin side: add PDFs to a course, and take them down again. */
export function adminCourseLibraryRouter(deps: LibraryRouterDeps) {
  const router = Router();
  router.use(requireRole('admin'));
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/', async (req: Request, res: Response) => {
    const course = courseQuerySchema.safeParse(req.query.courseId);
    if (!course.success) {
      res.status(400).json({ error: 'invalid_course' });
      return;
    }
    if (!courseById(course.data)) {
      res.status(404).json({ error: 'course_not_found' });
      return;
    }
    const rows = await listReady(deps.db, sharedCourseIds(course.data));
    res.json(adminLibraryResponseSchema.parse({ materials: rows.map(materialJson) }));
  });

  router.post('/uploads', async (req: Request, res: Response) => {
    const auth = req.auth!;
    if (!deps.storage) return storageUnavailable(res);
    const parsed = libraryUploadRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid_upload_request' });
      return;
    }
    const input = parsed.data;
    const digest = Buffer.from(input.sha256, 'base64');
    if (digest.length !== 32 || digest.toString('base64') !== input.sha256) {
      res.status(400).json({ error: 'invalid_upload_request' });
      return;
    }
    if (!courseById(input.courseId)) {
      res.status(404).json({ error: 'course_not_found' });
      return;
    }

    const now = deps.clock();
    const [existing] = await deps.db
      .select()
      .from(courseMaterials)
      .where(
        and(eq(courseMaterials.courseId, input.courseId), eq(courseMaterials.sha256, input.sha256)),
      )
      .limit(1);
    if (existing) {
      if (existing.status === 'ready') {
        res.json(
          libraryUploadGrantSchema.parse({
            duplicate: true,
            materialId: existing.id,
            title: existing.title,
          }),
        );
        return;
      }
      if (existing.uploadExpiresAt > now) {
        // An unfinished upload of the same file: hand out a fresh link for the same record.
        const upload = deps.storage.createUploadUrl(
          { objectKey: existing.objectKey, contentType: LIBRARY_PDF_TYPE },
          now,
        );
        await deps.db
          .update(courseMaterials)
          .set({
            title: input.title,
            category: input.category,
            uploadExpiresAt: upload.expiresAt,
            updatedAt: now,
          })
          .where(eq(courseMaterials.id, existing.id));
        res.status(201).json(
          libraryUploadGrantSchema.parse({
            duplicate: false,
            materialId: existing.id,
            uploadUrl: upload.uploadUrl,
            headers: upload.headers,
            expiresAt: upload.expiresAt.toISOString(),
          }),
        );
        return;
      }
      if (!(await discardUpload(deps, res, existing))) return;
    }

    const pending = await deps.db
      .select({ id: courseMaterials.id })
      .from(courseMaterials)
      .where(
        and(
          eq(courseMaterials.uploadedBy, auth.user.id),
          eq(courseMaterials.status, 'upload_pending'),
        ),
      )
      .limit(MAX_PENDING_UPLOADS);
    if (pending.length >= MAX_PENDING_UPLOADS) {
      res.status(429).json({ error: 'too_many_pending_uploads' });
      return;
    }

    const id = randomUUID();
    const objectKey = `course-library/${id}.pdf`;
    const upload = deps.storage.createUploadUrl({ objectKey, contentType: LIBRARY_PDF_TYPE }, now);
    try {
      await deps.db.insert(courseMaterials).values({
        id,
        courseId: input.courseId,
        title: input.title,
        category: input.category,
        objectKey,
        contentType: LIBRARY_PDF_TYPE,
        byteSize: input.byteSize,
        sha256: input.sha256,
        uploadedBy: auth.user.id,
        uploadExpiresAt: upload.expiresAt,
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        res.status(409).json({ error: 'upload_conflict' });
        return;
      }
      throw error;
    }
    res.status(201).json(
      libraryUploadGrantSchema.parse({
        duplicate: false,
        materialId: id,
        uploadUrl: upload.uploadUrl,
        headers: upload.headers,
        expiresAt: upload.expiresAt.toISOString(),
      }),
    );
  });

  router.post('/:id/complete', async (req: Request, res: Response) => {
    const auth = req.auth!;
    if (!deps.storage) return storageUnavailable(res);
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) {
      res.status(404).json({ error: 'not_found' });
      return;
    }
    const [row] = await deps.db
      .select()
      .from(courseMaterials)
      .where(eq(courseMaterials.id, id.data))
      .limit(1);
    if (!row) {
      res.status(404).json({ error: 'not_found' });
      return;
    }
    if (row.status === 'ready') {
      res.json(libraryUploadCompleteSchema.parse({ materialId: row.id, status: 'ready' }));
      return;
    }

    let facts;
    try {
      facts = await deps.storage.headObject(row.objectKey);
    } catch {
      return storageUnavailable(res);
    }
    if (!facts) {
      res.status(409).json({ error: 'upload_not_found' });
      return;
    }
    let ok = facts.byteSize === row.byteSize && facts.contentType === LIBRARY_PDF_TYPE;
    if (ok) {
      try {
        const digest = await deps.storage.digestObject(row.objectKey, MAX_LIBRARY_PDF_BYTES);
        ok =
          digest.looksLikePdf && digest.byteSize === row.byteSize && digest.sha256 === row.sha256;
      } catch (error) {
        if (error instanceof Error && /too large/.test(error.message)) ok = false;
        else return storageUnavailable(res);
      }
    }
    if (!ok) {
      if (!(await discardUpload(deps, res, row))) return;
      res.status(422).json({ error: 'upload_mismatch' });
      return;
    }

    const now = deps.clock();
    await deps.db.transaction(async (tx) => {
      const [updated] = await tx
        .update(courseMaterials)
        .set({ status: 'ready', updatedAt: now })
        .where(and(eq(courseMaterials.id, row.id), eq(courseMaterials.status, 'upload_pending')))
        .returning({ id: courseMaterials.id });
      if (!updated) return; // another request finished it first
      await logStaffAction(tx, {
        actorId: auth.user.id,
        action: 'material.add',
        targetType: 'material',
        targetId: row.id,
        detail: { courseId: row.courseId, category: row.category, byteSize: row.byteSize },
        at: now,
      });
    });
    res.json(libraryUploadCompleteSchema.parse({ materialId: row.id, status: 'ready' }));
  });

  router.delete('/:id', async (req: Request, res: Response) => {
    const auth = req.auth!;
    if (!deps.storage) return storageUnavailable(res);
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) {
      res.status(404).json({ error: 'not_found' });
      return;
    }
    const [row] = await deps.db
      .select()
      .from(courseMaterials)
      .where(eq(courseMaterials.id, id.data))
      .limit(1);
    if (!row) {
      res.status(404).json({ error: 'not_found' });
      return;
    }
    try {
      await deps.storage.deleteObject(row.objectKey);
    } catch {
      return storageUnavailable(res);
    }
    const now = deps.clock();
    await deps.db.transaction(async (tx) => {
      await tx.delete(courseMaterials).where(eq(courseMaterials.id, row.id));
      await logStaffAction(tx, {
        actorId: auth.user.id,
        action: 'material.remove',
        targetType: 'material',
        targetId: row.id,
        detail: { courseId: row.courseId, title: row.title },
        at: now,
      });
    });
    res.json(libraryRemoveResponseSchema.parse({ removed: true }));
  });

  return router;
}

/** Student side: list the PDFs of the courses they selected, and get a short-lived link to one. */
export function studentCourseLibraryRouter(deps: LibraryRouterDeps) {
  const router = Router();
  router.use(requireRole('student'));
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/', async (req: Request, res: Response) => {
    const course = courseQuerySchema.safeParse(req.query.courseId);
    if (!course.success) {
      res.status(400).json({ error: 'invalid_course' });
      return;
    }
    const selected = await selectedCourse(deps.db, course.data, req.auth!.user.id);
    if (selected.kind === 'missing') {
      res.status(404).json({ error: 'course_not_found' });
      return;
    }
    if (selected.kind === 'not_selected') {
      res.status(403).json({ error: 'course_not_selected' });
      return;
    }
    const rows = await listReady(deps.db, selected.courseIds);
    res.json(studentLibraryResponseSchema.parse({ materials: rows.map(materialJson) }));
  });

  router.get('/:id/link', async (req: Request, res: Response) => {
    if (!deps.storage) return storageUnavailable(res);
    const id = idSchema.safeParse(req.params.id);
    if (!id.success) {
      res.status(404).json({ error: 'not_found' });
      return;
    }
    const [row] = await deps.db
      .select()
      .from(courseMaterials)
      .where(and(eq(courseMaterials.id, id.data), eq(courseMaterials.status, 'ready')))
      .limit(1);
    // A material of a course the student did not select looks exactly like one that does not exist.
    if (!row || (await selectedCourse(deps.db, row.courseId, req.auth!.user.id)).kind !== 'ready') {
      res.status(404).json({ error: 'not_found' });
      return;
    }
    const link = deps.storage.createReadUrl(row.objectKey, row.title, deps.clock());
    res.json(
      libraryLinkResponseSchema.parse({ url: link.url, expiresAt: link.expiresAt.toISOString() }),
    );
  });

  return router;
}

/** Removes upload records that were never completed, together with any half-uploaded file. */
export async function cleanupExpiredLibraryUploads(
  db: Db,
  storage: LibraryObjectStorage | undefined,
  now: Date,
): Promise<number> {
  if (!storage) return 0;
  const cutoff = new Date(now.getTime() - 60 * 60 * 1000);
  const stale = await db
    .select({ id: courseMaterials.id, objectKey: courseMaterials.objectKey })
    .from(courseMaterials)
    .where(
      and(
        eq(courseMaterials.status, 'upload_pending'),
        lt(courseMaterials.uploadExpiresAt, cutoff),
      ),
    )
    .limit(100);
  let removed = 0;
  for (const row of stale) {
    try {
      await storage.deleteObject(row.objectKey);
    } catch {
      continue; // try again at the next clean-up
    }
    await db
      .delete(courseMaterials)
      .where(and(eq(courseMaterials.id, row.id), eq(courseMaterials.status, 'upload_pending')));
    removed += 1;
  }
  return removed;
}

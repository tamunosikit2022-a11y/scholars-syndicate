import { randomUUID } from 'node:crypto';
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, ne, sql } from 'drizzle-orm';
import { Router, type Request, type Response } from 'express';
import {
  classNoteContributionsResponseSchema,
  classNoteAiRequeueResponseSchema,
  classNoteUploadCompleteSchema,
  classNoteUploadGrantSchema,
  classNoteUploadRequestSchema,
  classNoteListResponseSchema,
  NOTE_REVIEW_STATUSES,
  approveNoteRequestSchema,
  markNoteDuplicateRequestSchema,
  similarNotesResponseSchema,
  parkedClassNotesResponseSchema,
  noteReviewDetailSchema,
  noteReviewListResponseSchema,
  rejectNoteRequestSchema,
} from '@scholars/shared';
import { requireRole } from '../auth/middleware';
import { MAX_AI_ATTEMPTS } from '../ai/note-processor';
import type { Db } from '../db/client';
import { classNotes } from '../db/schema';
import { courseById, selectedCourse } from '../course-access';
import { logStaffAction } from '../staff-actions';
import type { NoteObjectStorage, NoteUploadRequest } from '../storage/note-objects';

interface ClassNotesRouterDeps {
  db: Db;
  clock: () => Date;
  storage?: NoteObjectStorage;
}

const MAX_PENDING_UPLOADS = 3;

function isUniqueViolation(error: unknown): boolean {
  const current = error as { code?: string; cause?: { code?: string } } | null;
  return current?.code === '23505' || current?.cause?.code === '23505';
}

async function recordDuplicateConsent(
  db: Db,
  duplicate: { id: string; status: string; contributorId: string; aiConsentAt: Date | null },
  userId: string,
  now: Date,
): Promise<boolean> {
  if (duplicate.contributorId !== userId || duplicate.status !== 'awaiting_ai') return false;
  if (duplicate.aiConsentAt === null) {
    await db
      .update(classNotes)
      .set({ aiConsentAt: now, updatedAt: now })
      .where(and(eq(classNotes.id, duplicate.id), eq(classNotes.contributorId, userId)));
  }
  return true;
}

export function studentClassNotesRouter(deps: ClassNotesRouterDeps) {
  const router = Router();
  router.use(requireRole('student'));
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/contributions', async (req, res) => {
    const auth = req.auth;
    if (!auth) {
      res.status(401).json({ error: 'not_signed_in' });
      return;
    }
    const rows = await deps.db
      .select({
        id: classNotes.id,
        courseId: classNotes.courseId,
        lectureDate: classNotes.lectureDate,
        topic: classNotes.topic,
        status: classNotes.status,
        aiAttempts: classNotes.aiAttempts,
        pointsAwarded: classNotes.pointsAwarded,
        createdAt: classNotes.createdAt,
      })
      .from(classNotes)
      .where(eq(classNotes.contributorId, auth.user.id))
      .orderBy(desc(classNotes.createdAt))
      .limit(100);
    const contributions = rows.map(({ aiAttempts, ...row }) => ({
      ...row,
      courseCode: courseById(row.courseId)?.code ?? 'Course',
      aiQueueState:
        row.status === 'awaiting_ai'
          ? aiAttempts >= MAX_AI_ATTEMPTS
            ? 'paused'
            : 'waiting'
          : null,
      createdAt: row.createdAt.toISOString(),
    }));
    res.json(classNoteContributionsResponseSchema.parse({ contributions }));
  });

  router.get('/', async (req, res) => {
    const auth = req.auth;
    if (!auth) {
      res.status(401).json({ error: 'not_signed_in' });
      return;
    }
    const courseId = typeof req.query.courseId === 'string' ? req.query.courseId : '';
    const selected = await selectedCourse(deps.db, courseId, auth.user.id);
    if (selected.kind === 'missing') {
      res.status(404).json({ error: 'course_not_found' });
      return;
    }
    if (selected.kind === 'not_selected') {
      res.status(403).json({ error: 'course_not_selected' });
      return;
    }
    if (!deps.storage) {
      res.status(503).json({ error: 'note_storage_unavailable' });
      return;
    }

    const rows = await deps.db
      .select()
      .from(classNotes)
      .where(
        and(inArray(classNotes.courseId, selected.courseIds), eq(classNotes.status, 'approved')),
      )
      .orderBy(desc(classNotes.lectureDate), desc(classNotes.createdAt))
      .limit(100);
    const notes = rows
      .filter((row) => row.cleanedNotes !== null && row.explanation !== null)
      .map((row) => ({
        id: row.id,
        courseId: row.courseId,
        courseCode: courseById(row.courseId)?.code ?? selected.course.code,
        courseTitle: courseById(row.courseId)?.title ?? selected.course.title,
        lectureDate: row.lectureDate,
        topic: row.topic,
        originalUrl: deps.storage?.createReadUrl(row.objectKey, deps.clock()) ?? '',
        cleanedNotes: row.cleanedNotes ?? '',
        explanation: row.explanation ?? '',
      }));
    res.json(classNoteListResponseSchema.parse({ notes }));
  });

  router.post('/uploads', async (req, res) => {
    const auth = req.auth;
    if (!auth) {
      res.status(401).json({ error: 'not_signed_in' });
      return;
    }
    if (!deps.storage) {
      res.status(503).json({ error: 'note_storage_unavailable' });
      return;
    }
    const parsed = classNoteUploadRequestSchema.safeParse(req.body);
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
    const selected = await selectedCourse(deps.db, input.courseId, auth.user.id);
    if (selected.kind === 'missing') {
      res.status(404).json({ error: 'course_not_found' });
      return;
    }
    if (selected.kind === 'not_selected') {
      res.status(403).json({ error: 'course_not_selected' });
      return;
    }

    const [duplicate] = await deps.db
      .select({
        id: classNotes.id,
        status: classNotes.status,
        contributorId: classNotes.contributorId,
        aiConsentAt: classNotes.aiConsentAt,
        objectKey: classNotes.objectKey,
        uploadExpiresAt: classNotes.uploadExpiresAt,
        contentType: classNotes.contentType,
        byteSize: classNotes.byteSize,
        sha256: classNotes.sha256,
      })
      .from(classNotes)
      .where(
        and(inArray(classNotes.courseId, selected.courseIds), eq(classNotes.sha256, input.sha256)),
      )
      .limit(1);
    if (duplicate) {
      const now = deps.clock();
      if (
        duplicate.contributorId === auth.user.id &&
        (duplicate.status === 'failed' ||
          (duplicate.status === 'upload_pending' && duplicate.uploadExpiresAt <= now))
      ) {
        try {
          await deps.storage.deleteObject(duplicate.objectKey);
        } catch {
          res.status(503).json({ error: 'note_storage_unavailable' });
          return;
        }
        await deps.db.delete(classNotes).where(eq(classNotes.id, duplicate.id));
      } else if (
        duplicate.contributorId === auth.user.id &&
        duplicate.status === 'upload_pending'
      ) {
        const upload: NoteUploadRequest = {
          noteId: duplicate.id,
          ownerId: auth.user.id,
          objectKey: duplicate.objectKey,
          contentType: duplicate.contentType,
          byteSize: duplicate.byteSize,
          sha256: duplicate.sha256,
        };
        const policy = deps.storage.createUploadPolicy(upload, now);
        await deps.db
          .update(classNotes)
          .set({ uploadExpiresAt: policy.expiresAt, updatedAt: now })
          .where(eq(classNotes.id, duplicate.id));
        res.status(201).json(
          classNoteUploadGrantSchema.parse({
            duplicate: false,
            noteId: duplicate.id,
            uploadUrl: policy.uploadUrl,
            fields: policy.fields,
            expiresAt: policy.expiresAt.toISOString(),
          }),
        );
        return;
      } else {
        const consentRecorded = await recordDuplicateConsent(deps.db, duplicate, auth.user.id, now);
        res.json(
          classNoteUploadGrantSchema.parse({
            duplicate: true,
            noteId: duplicate.id,
            available: duplicate.status === 'approved',
            consentRecorded,
          }),
        );
        return;
      }
    }

    const now = deps.clock();
    const activePending = await deps.db
      .select({ id: classNotes.id })
      .from(classNotes)
      .where(
        and(
          eq(classNotes.contributorId, auth.user.id),
          eq(classNotes.status, 'upload_pending'),
          gt(classNotes.uploadExpiresAt, now),
        ),
      )
      .limit(MAX_PENDING_UPLOADS);
    if (activePending.length >= MAX_PENDING_UPLOADS) {
      res.status(429).json({ error: 'too_many_pending_note_uploads' });
      return;
    }

    const id = randomUUID();
    const objectKey = `class-notes/${auth.user.id}/${id}/original`;
    const upload: NoteUploadRequest = {
      noteId: id,
      ownerId: auth.user.id,
      objectKey,
      contentType: input.contentType,
      byteSize: input.byteSize,
      sha256: input.sha256,
    };
    const policy = deps.storage.createUploadPolicy(upload, now);
    try {
      await deps.db.insert(classNotes).values({
        id,
        contributorId: auth.user.id,
        courseId: input.courseId,
        lectureDate: input.lectureDate,
        topic: input.topic,
        objectKey,
        contentType: input.contentType,
        byteSize: input.byteSize,
        sha256: input.sha256,
        aiConsentAt: now,
        uploadExpiresAt: policy.expiresAt,
        createdAt: now,
        updatedAt: now,
      });
    } catch (error) {
      if (!isUniqueViolation(error)) throw error;
      const [racedDuplicate] = await deps.db
        .select({
          id: classNotes.id,
          status: classNotes.status,
          contributorId: classNotes.contributorId,
          aiConsentAt: classNotes.aiConsentAt,
        })
        .from(classNotes)
        .where(
          and(
            inArray(classNotes.courseId, selected.courseIds),
            eq(classNotes.sha256, input.sha256),
          ),
        )
        .limit(1);
      if (!racedDuplicate) throw error;
      const consentRecorded = await recordDuplicateConsent(
        deps.db,
        racedDuplicate,
        auth.user.id,
        deps.clock(),
      );
      res.json(
        classNoteUploadGrantSchema.parse({
          duplicate: true,
          noteId: racedDuplicate.id,
          available: racedDuplicate.status === 'approved',
          consentRecorded,
        }),
      );
      return;
    }

    res.status(201).json(
      classNoteUploadGrantSchema.parse({
        duplicate: false,
        noteId: id,
        uploadUrl: policy.uploadUrl,
        fields: policy.fields,
        expiresAt: policy.expiresAt.toISOString(),
      }),
    );
  });

  router.post('/:noteId/complete', async (req, res) => {
    const auth = req.auth;
    if (!auth) {
      res.status(401).json({ error: 'not_signed_in' });
      return;
    }
    if (!deps.storage) {
      res.status(503).json({ error: 'note_storage_unavailable' });
      return;
    }
    if (
      typeof req.params.noteId !== 'string' ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        req.params.noteId,
      )
    ) {
      res.status(400).json({ error: 'invalid_upload_request' });
      return;
    }
    const [note] = await deps.db
      .select()
      .from(classNotes)
      .where(and(eq(classNotes.id, req.params.noteId), eq(classNotes.contributorId, auth.user.id)))
      .limit(1);
    if (!note) {
      res.status(404).json({ error: 'not_found' });
      return;
    }
    if (note.status !== 'upload_pending') {
      res.json(classNoteUploadCompleteSchema.parse({ noteId: note.id, status: note.status }));
      return;
    }
    const now = deps.clock();
    if (note.uploadExpiresAt <= now) {
      await deps.db
        .update(classNotes)
        .set({ status: 'failed', updatedAt: now })
        .where(eq(classNotes.id, note.id));
      res.status(410).json({ error: 'upload_expired' });
      return;
    }
    const storedObject: NoteUploadRequest = {
      noteId: note.id,
      ownerId: note.contributorId,
      objectKey: note.objectKey,
      contentType: note.contentType,
      byteSize: note.byteSize,
      sha256: note.sha256,
    };
    if (!(await deps.storage.verifyUploadedObject(storedObject))) {
      await deps.db
        .update(classNotes)
        .set({ status: 'failed', updatedAt: now })
        .where(eq(classNotes.id, note.id));
      res.status(422).json({ error: 'invalid_uploaded_object' });
      return;
    }
    const [updated] = await deps.db
      .update(classNotes)
      .set({ status: 'awaiting_ai', updatedAt: now })
      .where(and(eq(classNotes.id, note.id), eq(classNotes.status, 'upload_pending')))
      .returning({ id: classNotes.id, status: classNotes.status });
    if (!updated) {
      res.status(409).json({ error: 'upload_state_changed' });
      return;
    }
    res.json(classNoteUploadCompleteSchema.parse(updated));
  });

  return router;
}

/** Admin-only recovery for notes parked after repeated external AI failures. */
export function adminClassNotesRouter(deps: ClassNotesRouterDeps) {
  const router = Router();
  router.use(requireRole('admin'));
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  router.get('/ai-paused', async (_req, res) => {
    const rows = await deps.db
      .select({
        id: classNotes.id,
        courseId: classNotes.courseId,
        lectureDate: classNotes.lectureDate,
        topic: classNotes.topic,
        aiAttempts: classNotes.aiAttempts,
        aiLastError: classNotes.aiLastError,
      })
      .from(classNotes)
      .where(
        and(
          eq(classNotes.status, 'awaiting_ai'),
          gt(classNotes.aiAttempts, MAX_AI_ATTEMPTS - 1),
          isNull(classNotes.aiNextAttemptAt),
          isNotNull(classNotes.aiConsentAt),
        ),
      )
      .orderBy(asc(classNotes.createdAt))
      .limit(100);
    res.json(
      parkedClassNotesResponseSchema.parse({
        notes: rows.map((row) => ({
          id: row.id,
          courseId: row.courseId,
          courseCode: courseById(row.courseId)?.code ?? 'Course',
          lectureDate: row.lectureDate,
          topic: row.topic,
          attempts: row.aiAttempts,
          lastError: row.aiLastError,
        })),
      }),
    );
  });

  router.post('/:id/requeue-ai', async (req, res) => {
    const auth = req.auth;
    if (!auth) {
      res.status(401).json({ error: 'not_signed_in' });
      return;
    }
    const id = idOf(req.params.id);
    if (!id) {
      res.status(404).json({ error: 'not_found' });
      return;
    }
    if (!approveNoteRequestSchema.safeParse(req.body ?? {}).success) {
      res.status(422).json({ error: 'validation_failed' });
      return;
    }

    const result = await deps.db.transaction(async (tx) => {
      const [note] = await tx
        .select()
        .from(classNotes)
        .where(eq(classNotes.id, id))
        .limit(1)
        .for('update');
      if (!note) return { kind: 'missing' as const };
      if (
        note.status !== 'awaiting_ai' ||
        note.aiAttempts < MAX_AI_ATTEMPTS ||
        note.aiNextAttemptAt !== null ||
        note.aiConsentAt === null
      ) {
        return { kind: 'not_parked' as const };
      }

      const now = deps.clock();
      await tx
        .update(classNotes)
        .set({
          aiAttempts: 0,
          aiNextAttemptAt: now,
          aiLastError: null,
          updatedAt: now,
        })
        .where(eq(classNotes.id, note.id));
      await logStaffAction(tx, {
        actorId: auth.user.id,
        action: 'note.ai_requeue',
        targetType: 'note',
        targetId: note.id,
        detail: { previousAttempts: note.aiAttempts, previousError: note.aiLastError },
        at: now,
      });
      return { kind: 'requeued' as const, noteId: note.id };
    });

    if (result.kind === 'missing') {
      res.status(404).json({ error: 'not_found' });
      return;
    }
    if (result.kind === 'not_parked') {
      res.status(409).json({ error: 'note_not_parked' });
      return;
    }
    res.json(
      classNoteAiRequeueResponseSchema.parse({ noteId: result.noteId, status: 'awaiting_ai' }),
    );
  });

  return router;
}

// ───────── Teachers and administrators: the notes review queue ─────────

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const idOf = (value: unknown): string | null =>
  typeof value === 'string' && UUID.test(value) ? value : null;

type NoteRow = typeof classNotes.$inferSelect;

function toReviewListItem(row: NoteRow) {
  const course = courseById(row.courseId);
  return {
    id: row.id,
    courseId: row.courseId,
    courseCode: course?.code ?? 'Course',
    courseTitle: course?.title ?? 'Course',
    lectureDate: row.lectureDate,
    topic: row.topic,
    status: row.status as 'awaiting_review' | 'approved' | 'rejected',
    createdAt: row.createdAt.toISOString(),
  };
}

function toReviewDetail(row: NoteRow, storage: NoteObjectStorage | undefined, now: Date) {
  return noteReviewDetailSchema.parse({
    ...toReviewListItem(row),
    originalUrl: storage?.createReadUrl(row.objectKey, now) ?? null,
    cleanedNotes: row.cleanedNotes,
    explanation: row.explanation,
    reviewNote: row.reviewNote,
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    aiProvider: row.aiProvider,
  });
}

/**
 * A note reaches students only after a teacher or administrator approves it here. The AI never
 * approves anything. Notes are shown to reviewers only once the AI has finished with them
 * (`awaiting_review`) or after a human has decided (`approved`, `rejected`).
 */
export function teacherClassNotesRouter(deps: ClassNotesRouterDeps) {
  const router = Router();
  router.use(requireRole('teacher', 'admin'));
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  const reviewable = (status: string) =>
    (NOTE_REVIEW_STATUSES as readonly string[]).includes(status);

  async function loadNote(id: string): Promise<NoteRow | null> {
    const [row] = await deps.db.select().from(classNotes).where(eq(classNotes.id, id)).limit(1);
    return row && reviewable(row.status) ? row : null;
  }

  router.get('/', async (req, res) => {
    const status = typeof req.query.status === 'string' ? req.query.status : 'awaiting_review';
    if (!reviewable(status)) {
      res.status(400).json({ error: 'invalid_request' });
      return;
    }
    const limit = Math.min(
      Math.max(Number.parseInt(String(req.query.limit ?? '20'), 10) || 20, 1),
      100,
    );
    const offset = Math.max(Number.parseInt(String(req.query.offset ?? '0'), 10) || 0, 0);
    const [rows, counted] = await Promise.all([
      deps.db
        .select()
        .from(classNotes)
        .where(eq(classNotes.status, status))
        .orderBy(asc(classNotes.createdAt), asc(classNotes.id))
        .limit(limit)
        .offset(offset),
      deps.db
        .select({ n: sql<number>`count(*)::int` })
        .from(classNotes)
        .where(eq(classNotes.status, status)),
    ]);
    res.json(
      noteReviewListResponseSchema.parse({
        total: counted[0]?.n ?? 0,
        notes: rows.map(toReviewListItem),
      }),
    );
  });

  /** A note a reviewer already marked as a copy is no longer reviewable, but it is not "missing" either. */
  async function isMarkedDuplicate(id: string): Promise<boolean> {
    const [row] = await deps.db
      .select({ status: classNotes.status })
      .from(classNotes)
      .where(eq(classNotes.id, id))
      .limit(1);
    return row?.status === 'duplicate';
  }

  /** Notes for the same course and lecture date that a reviewer could confuse with this one. */
  router.get('/:id/similar', async (req, res) => {
    const id = idOf(req.params.id);
    const row = id ? await loadNote(id) : null;
    if (!row) {
      res.status(404).json({ error: 'not_found' });
      return;
    }
    const others = await deps.db
      .select()
      .from(classNotes)
      .where(
        and(
          eq(classNotes.courseId, row.courseId),
          eq(classNotes.lectureDate, row.lectureDate),
          ne(classNotes.id, row.id),
          inArray(classNotes.status, ['awaiting_review', 'approved']),
        ),
      )
      .orderBy(asc(classNotes.createdAt), asc(classNotes.id))
      .limit(50);
    res.json(
      similarNotesResponseSchema.parse({
        notes: others.map((other) => ({
          ...toReviewListItem(other),
          excerpt: other.cleanedNotes ? other.cleanedNotes.slice(0, 400) : null,
        })),
      }),
    );
  });

  router.get('/:id', async (req, res) => {
    const id = idOf(req.params.id);
    const row = id ? await loadNote(id) : null;
    if (!row) {
      res.status(404).json({ error: 'not_found' });
      return;
    }
    res.json({ note: toReviewDetail(row, deps.storage, deps.clock()) });
  });

  async function decide(req: Request, res: Response, decision: 'approve' | 'reject') {
    const auth = req.auth;
    if (!auth) {
      res.status(401).json({ error: 'not_signed_in' });
      return;
    }
    const id = idOf(req.params.id);
    if (!id) {
      res.status(404).json({ error: 'not_found' });
      return;
    }
    const parsed =
      decision === 'approve'
        ? approveNoteRequestSchema.safeParse(req.body ?? {})
        : rejectNoteRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(422).json({ error: 'validation_failed' });
      return;
    }
    const reason = 'reason' in parsed.data ? parsed.data.reason : null;

    const current = await loadNote(id);
    if (!current) {
      const markedCopy = await isMarkedDuplicate(id);
      res
        .status(markedCopy ? 409 : 404)
        .json({ error: markedCopy ? 'invalid_state' : 'not_found' });
      return;
    }
    // Nobody marks their own homework, even a teacher who also uploads notes as a student.
    if (current.contributorId === auth.user.id) {
      res.status(403).json({ error: 'own_note' });
      return;
    }
    const now = deps.clock();
    const updated = await deps.db.transaction(async (tx) => {
      const allowedFrom =
        decision === 'approve' ? ['awaiting_review'] : ['awaiting_review', 'approved'];
      const [row] = await tx
        .update(classNotes)
        .set({
          status: decision === 'approve' ? 'approved' : 'rejected',
          ...(decision === 'approve' ? { pointsAwarded: 1 } : {}),
          reviewedBy: auth.user.id,
          reviewedAt: now,
          reviewNote: reason,
          updatedAt: now,
        })
        .where(
          and(
            eq(classNotes.id, id),
            inArray(classNotes.status, allowedFrom),
            // Approving needs both texts to exist; a note without them can only be rejected.
            ...(decision === 'approve'
              ? [
                  sql`${classNotes.cleanedNotes} is not null`,
                  sql`${classNotes.explanation} is not null`,
                ]
              : []),
          ),
        )
        .returning({ id: classNotes.id });
      if (row) {
        await logStaffAction(tx, {
          actorId: auth.user.id,
          action: decision === 'approve' ? 'note.approve' : 'note.reject',
          targetType: 'note',
          targetId: row.id,
          detail: decision === 'reject' ? { reason } : {},
          at: now,
        });
      }
      return row;
    });
    if (!updated) {
      // Someone else decided first (or the AI text is missing). Report the real state.
      const latest = await loadNote(id);
      const markedCopy = latest ? false : await isMarkedDuplicate(id);
      res.status(409).json({ error: latest || markedCopy ? 'invalid_state' : 'not_found' });
      return;
    }
    const fresh = await loadNote(id);
    res.json({ note: toReviewDetail(fresh ?? current, deps.storage, now) });
  }

  /**
   * "This waiting note is a copy of one already approved." The copy is hidden from students, earns
   * no point, and the decision is logged. Only a waiting note can become a copy (an approved note
   * that turns out to be bad is taken down with a reason instead).
   */
  router.post('/:id/duplicate', async (req, res) => {
    const auth = req.auth;
    if (!auth) {
      res.status(401).json({ error: 'not_signed_in' });
      return;
    }
    const id = idOf(req.params.id);
    if (!id) {
      res.status(404).json({ error: 'not_found' });
      return;
    }
    const parsed = markNoteDuplicateRequestSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(422).json({ error: 'validation_failed' });
      return;
    }
    const { originalId } = parsed.data;
    if (originalId === id) {
      res.status(422).json({ error: 'invalid_original' });
      return;
    }
    const current = await loadNote(id);
    if (!current) {
      const markedCopy = await isMarkedDuplicate(id);
      res
        .status(markedCopy ? 409 : 404)
        .json({ error: markedCopy ? 'invalid_state' : 'not_found' });
      return;
    }
    const [original] = await deps.db
      .select({ contributorId: classNotes.contributorId })
      .from(classNotes)
      .where(eq(classNotes.id, originalId))
      .limit(1);
    // Nobody settles a case that involves their own note, on either side.
    if (current.contributorId === auth.user.id || original?.contributorId === auth.user.id) {
      res.status(403).json({ error: 'own_note' });
      return;
    }
    const now = deps.clock();
    const updated = await deps.db.transaction(async (tx) => {
      const [row] = await tx
        .update(classNotes)
        .set({
          status: 'duplicate',
          duplicateOf: originalId,
          pointsAwarded: 0,
          reviewedBy: auth.user.id,
          reviewedAt: now,
          reviewNote: null,
          updatedAt: now,
        })
        .where(
          and(
            eq(classNotes.id, id),
            eq(classNotes.status, 'awaiting_review'),
            // The original must be approved, for the same course, and not itself a copy.
            sql`exists (
              select 1 from class_notes o
              where o.id = ${originalId}
                and o.course_id = ${classNotes.courseId}
                and o.status = 'approved'
            )`,
          ),
        )
        .returning({ id: classNotes.id });
      if (row) {
        await logStaffAction(tx, {
          actorId: auth.user.id,
          action: 'note.duplicate',
          targetType: 'note',
          targetId: row.id,
          detail: { originalId },
          at: now,
        });
      }
      return row;
    });
    if (!updated) {
      const latest = await loadNote(id);
      if (!latest || latest.status !== 'awaiting_review') {
        const known = latest !== null || (await isMarkedDuplicate(id));
        res.status(known ? 409 : 404).json({ error: known ? 'invalid_state' : 'not_found' });
      } else {
        // Still waiting, so the chosen original is the problem (missing, other course, not approved).
        res.status(422).json({ error: 'invalid_original' });
      }
      return;
    }
    res.json({ ok: true });
  });

  router.post('/:id/approve', (req, res) => decide(req, res, 'approve'));
  router.post('/:id/reject', (req, res) => decide(req, res, 'reject'));

  return router;
}

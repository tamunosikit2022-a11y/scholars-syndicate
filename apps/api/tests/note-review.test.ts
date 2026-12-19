import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { uniportCatalogue, type Role } from '@scholars/shared';
import { createApp } from '../src/app';
import { createSession } from '../src/auth/sessions';
import {
  classNotes,
  staffActions,
  studentUniversityProfiles,
  userRoles,
  users,
} from '../src/db/schema';
import type { NoteObjectStorage } from '../src/storage/note-objects';
import { createTestDb } from './helpers';

const ORIGIN = 'http://localhost:5173';
const NOW = new Date('2026-12-16T09:00:00.000Z');
const COURSE = uniportCatalogue.courseOfferings[0]!.courses[0]!;
const { db, pool } = createTestDb();

const storage: NoteObjectStorage = {
  createUploadPolicy: () => {
    return {
      uploadUrl: 'https://notes.example.com/upload',
      fields: { key: 'test-key', policy: 'test-policy' },
      expiresAt: new Date(NOW.getTime() + 180_000),
    };
  },
  verifyUploadedObject: async () => true,
  createReadUrl: (key) => `https://notes.example.com/${key}?signed=1`,
  readObject: async () => Buffer.alloc(0),
  deleteObject: async () => undefined,
};
const app = createApp({
  db,
  corsOrigin: ORIGIN,
  version: 'test',
  clock: () => NOW,
  noteStorage: storage,
});
const appWithoutStorage = createApp({ db, corsOrigin: ORIGIN, version: 'test', clock: () => NOW });

beforeEach(async () => {
  await db.delete(staffActions);
  await db.delete(classNotes);
  await db.delete(users);
});
afterAll(async () => {
  await pool.end();
});

let n = 0;
async function signedInAs(role: Role) {
  n += 1;
  const [user] = await db
    .insert(users)
    .values({
      googleSub: `note-review-${n}`,
      email: `notereview${n}@example.com`,
      fullName: 'Test Person',
      onboardingStage: 1,
    })
    .returning();
  await db.insert(userRoles).values({ userId: user!.id, role });
  const { token } = await createSession(db, user!.id, 'test', NOW);
  return { user: user!, cookie: `ss_session=${token}` };
}

async function seedNote(
  contributorId: string,
  overrides: Partial<typeof classNotes.$inferInsert> = {},
) {
  const id = randomUUID();
  await db.insert(classNotes).values({
    id,
    contributorId,
    courseId: COURSE.id,
    lectureDate: '2026-12-10',
    topic: 'Newton laws',
    objectKey: `class-notes/${contributorId}/${id}/original`,
    contentType: 'image/jpeg',
    byteSize: 1000,
    sha256: Buffer.from(randomUUID().replaceAll('-', '').padEnd(32, '0')).toString('base64'),
    status: 'awaiting_review',
    cleanedNotes: 'Force equals mass times acceleration.',
    explanation: 'The harder you push, the faster it speeds up.',
    aiProvider: 'groq',
    aiConsentAt: NOW,
    uploadExpiresAt: new Date(NOW.getTime() + 60_000),
    createdAt: new Date(NOW.getTime() - 60_000),
    ...overrides,
  });
  return id;
}

describe('who may use the notes review routes', () => {
  it('turns away anyone signed out, and students', async () => {
    expect((await request(app).get('/api/teacher/notes')).status).toBe(401);
    const student = await signedInAs('student');
    for (const res of [
      await request(app).get('/api/teacher/notes').set('Cookie', student.cookie),
      await request(app)
        .post(`/api/teacher/notes/${randomUUID()}/approve`)
        .set('Cookie', student.cookie)
        .send({}),
      await request(app)
        .post(`/api/teacher/notes/${randomUUID()}/reject`)
        .set('Cookie', student.cookie)
        .send({ reason: 'No' }),
    ]) {
      expect(res.status).toBe(403);
    }
  });

  it('lets teachers and administrators in', async () => {
    for (const role of ['teacher', 'admin'] as const) {
      const person = await signedInAs(role);
      const res = await request(app).get('/api/teacher/notes').set('Cookie', person.cookie);
      expect(res.status).toBe(200);
    }
  });
});

describe('the queue', () => {
  it('lists notes waiting for review, oldest first, and counts them', async () => {
    const student = await signedInAs('student');
    const teacher = await signedInAs('teacher');
    const later = await seedNote(student.user.id, {
      topic: 'Later note',
      createdAt: new Date(NOW.getTime() - 1_000),
    });
    const earlier = await seedNote(student.user.id, { topic: 'Earlier note' });
    await seedNote(student.user.id, { status: 'awaiting_ai', cleanedNotes: null });
    await seedNote(student.user.id, { status: 'approved' });

    const res = await request(app).get('/api/teacher/notes').set('Cookie', teacher.cookie);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(1 + 1);
    expect(res.body.notes.map((x: { id: string }) => x.id)).toEqual([earlier, later]);
    expect(res.body.notes[0]).toMatchObject({
      courseCode: COURSE.code,
      topic: 'Earlier note',
      status: 'awaiting_review',
    });
    // The list never carries the AI text or the photo link.
    expect(res.body.notes[0]).not.toHaveProperty('cleanedNotes');
    expect(res.body.notes[0]).not.toHaveProperty('originalUrl');
  });

  it('can show approved and rejected notes, pages the list, and refuses other states', async () => {
    const student = await signedInAs('student');
    const teacher = await signedInAs('teacher');
    await seedNote(student.user.id, { status: 'approved' });
    await seedNote(student.user.id, { status: 'rejected', reviewNote: 'ai:unreadable' });
    await seedNote(student.user.id);
    await seedNote(student.user.id);

    const approved = await request(app)
      .get('/api/teacher/notes?status=approved')
      .set('Cookie', teacher.cookie);
    expect(approved.body.total).toBe(1);
    const page = await request(app)
      .get('/api/teacher/notes?limit=1&offset=1')
      .set('Cookie', teacher.cookie);
    expect(page.body.total).toBe(2);
    expect(page.body.notes).toHaveLength(1);
    for (const status of ['awaiting_ai', 'upload_pending', 'failed', 'nonsense']) {
      const res = await request(app)
        .get(`/api/teacher/notes?status=${status}`)
        .set('Cookie', teacher.cookie);
      expect(res.status).toBe(400);
    }
  });
});

describe('student upload retry', () => {
  it('gives an active pending upload a fresh signed policy instead of treating it as a duplicate', async () => {
    const student = await signedInAs('student');
    await db.update(users).set({ onboardingStage: 2 }).where(eq(users.id, student.user.id));
    await db.insert(studentUniversityProfiles).values({
      userId: student.user.id,
      profile: {
        universityId: 'uniport',
        facultyId: 'engineering',
        departmentId: null,
        programme: null,
        level: null,
        academicSession: null,
        semester: null,
        courseIds: [COURSE.id],
      } as never,
    });
    const sha256 = Buffer.alloc(32, 7).toString('base64');
    const id = await seedNote(student.user.id, {
      status: 'upload_pending',
      sha256,
      byteSize: 100,
      uploadExpiresAt: new Date(NOW.getTime() + 60_000),
    });
    const res = await request(app)
      .post('/api/student/missed-class-notes/uploads')
      .set('Cookie', student.cookie)
      .send({
        courseId: COURSE.id,
        lectureDate: '2026-12-10',
        topic: 'Newton laws',
        aiProcessingConsent: true,
        contentType: 'image/jpeg',
        byteSize: 100,
        sha256,
      });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      duplicate: false,
      noteId: id,
      uploadUrl: 'https://notes.example.com/upload',
    });
  });

  it('replaces an expired failed upload and creates a new grant', async () => {
    const student = await signedInAs('student');
    await db.update(users).set({ onboardingStage: 2 }).where(eq(users.id, student.user.id));
    await db.insert(studentUniversityProfiles).values({
      userId: student.user.id,
      profile: {
        universityId: 'uniport',
        facultyId: 'engineering',
        departmentId: null,
        programme: null,
        level: null,
        academicSession: null,
        semester: null,
        courseIds: [COURSE.id],
      } as never,
    });
    const sha256 = Buffer.alloc(32, 9).toString('base64');
    await seedNote(student.user.id, {
      status: 'failed',
      sha256,
      byteSize: 100,
    });
    const res = await request(app)
      .post('/api/student/missed-class-notes/uploads')
      .set('Cookie', student.cookie)
      .send({
        courseId: COURSE.id,
        lectureDate: '2026-12-10',
        topic: 'Newton laws',
        aiProcessingConsent: true,
        contentType: 'image/jpeg',
        byteSize: 100,
        sha256,
      });
    expect(res.status).toBe(201);
    expect(res.body.duplicate).toBe(false);
    expect(res.body.noteId).not.toBe('');
  });
});

describe('administrator AI recovery', () => {
  it('tells contributors when AI work is paused instead of showing an endless waiting status', async () => {
    const student = await signedInAs('student');
    const paused = await seedNote(student.user.id, {
      status: 'awaiting_ai',
      aiAttempts: 5,
      aiNextAttemptAt: null,
    });
    const waiting = await seedNote(student.user.id, {
      status: 'awaiting_ai',
      aiAttempts: 1,
      aiNextAttemptAt: new Date(NOW.getTime() + 60_000),
    });
    const response = await request(app)
      .get('/api/student/missed-class-notes/contributions')
      .set('Cookie', student.cookie);
    expect(response.status).toBe(200);
    expect(response.body.contributions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: paused, aiQueueState: 'paused' }),
        expect.objectContaining({ id: waiting, aiQueueState: 'waiting' }),
      ]),
    );
    expect(response.body.contributions[0]).not.toHaveProperty('aiAttempts');
  });

  it('lists only parked notes and requeues them with an audit record', async () => {
    const student = await signedInAs('student');
    const admin = await signedInAs('admin');
    const parked = await seedNote(student.user.id, {
      status: 'awaiting_ai',
      aiAttempts: 5,
      aiNextAttemptAt: null,
      aiLastError: 'ai_server_error',
    });
    await seedNote(student.user.id, {
      status: 'awaiting_ai',
      aiAttempts: 2,
      aiNextAttemptAt: new Date(NOW.getTime() + 60_000),
    });

    const listed = await request(app)
      .get('/api/admin/class-notes/ai-paused')
      .set('Cookie', admin.cookie);
    expect(listed.status).toBe(200);
    expect(listed.body.notes).toEqual([
      {
        id: parked,
        courseId: COURSE.id,
        courseCode: COURSE.code,
        lectureDate: '2026-12-10',
        topic: 'Newton laws',
        attempts: 5,
        lastError: 'ai_server_error',
      },
    ]);

    const requeued = await request(app)
      .post(`/api/admin/class-notes/${parked}/requeue-ai`)
      .set('Cookie', admin.cookie)
      .send({});
    expect(requeued.status).toBe(200);
    expect(requeued.body).toEqual({ noteId: parked, status: 'awaiting_ai' });
    const [row] = await db.select().from(classNotes).where(eq(classNotes.id, parked));
    expect(row).toMatchObject({
      status: 'awaiting_ai',
      aiAttempts: 0,
      aiNextAttemptAt: NOW,
      aiLastError: null,
    });
    const log = await db.select().from(staffActions);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      actorId: admin.user.id,
      action: 'note.ai_requeue',
      targetType: 'note',
      targetId: parked,
      detail: { previousAttempts: 5, previousError: 'ai_server_error' },
      createdAt: NOW,
    });
    expect(
      (
        await request(app)
          .post(`/api/admin/class-notes/${parked}/requeue-ai`)
          .set('Cookie', admin.cookie)
          .send({})
      ).status,
    ).toBe(409);
  });

  it('restricts queue access and requeue actions to admins', async () => {
    const student = await signedInAs('student');
    const teacher = await signedInAs('teacher');
    const parked = await seedNote(student.user.id, {
      status: 'awaiting_ai',
      aiAttempts: 5,
      aiNextAttemptAt: null,
    });

    for (const person of [student, teacher]) {
      expect(
        (await request(app).get('/api/admin/class-notes/ai-paused').set('Cookie', person.cookie))
          .status,
      ).toBe(403);
      expect(
        (
          await request(app)
            .post(`/api/admin/class-notes/${parked}/requeue-ai`)
            .set('Cookie', person.cookie)
            .send({})
        ).status,
      ).toBe(403);
    }
  });
});

describe('one note', () => {
  it('shows the photo link and the AI text for a note awaiting review', async () => {
    const student = await signedInAs('student');
    const teacher = await signedInAs('teacher');
    const id = await seedNote(student.user.id);
    const res = await request(app).get(`/api/teacher/notes/${id}`).set('Cookie', teacher.cookie);
    expect(res.status).toBe(200);
    expect(res.body.note).toMatchObject({
      id,
      cleanedNotes: 'Force equals mass times acceleration.',
      explanation: 'The harder you push, the faster it speeds up.',
      aiProvider: 'groq',
    });
    expect(res.body.note.originalUrl).toContain('https://notes.example.com/class-notes/');
    expect(res.headers['cache-control']).toBe('no-store');
  });

  it('still works without photo storage (no photo link)', async () => {
    const student = await signedInAs('student');
    const teacher = await signedInAs('teacher');
    const id = await seedNote(student.user.id);
    const res = await request(appWithoutStorage)
      .get(`/api/teacher/notes/${id}`)
      .set('Cookie', teacher.cookie);
    expect(res.status).toBe(200);
    expect(res.body.note.originalUrl).toBeNull();
  });

  it('hides notes still with the AI, and unknown or malformed ids', async () => {
    const student = await signedInAs('student');
    const teacher = await signedInAs('teacher');
    const withAi = await seedNote(student.user.id, { status: 'awaiting_ai' });
    for (const id of [withAi, randomUUID(), 'not-an-id']) {
      const res = await request(app).get(`/api/teacher/notes/${id}`).set('Cookie', teacher.cookie);
      expect(res.status).toBe(404);
    }
  });
});

describe('approving', () => {
  it('makes the note visible to students of that course and logs who did it', async () => {
    const student = await signedInAs('student');
    const teacher = await signedInAs('teacher');
    const id = await seedNote(student.user.id);
    const res = await request(app)
      .post(`/api/teacher/notes/${id}/approve`)
      .set('Cookie', teacher.cookie)
      .send({});
    expect(res.status).toBe(200);
    expect(res.body.note.status).toBe('approved');
    const [row] = await db.select().from(classNotes).where(eq(classNotes.id, id));
    expect(row).toMatchObject({
      status: 'approved',
      reviewedBy: teacher.user.id,
      pointsAwarded: 1,
    });
    expect(row!.reviewedAt).toEqual(NOW);
    const log = await db.select().from(staffActions);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      actorId: teacher.user.id,
      action: 'note.approve',
      targetType: 'note',
      targetId: id,
    });
  });

  it('refuses a second decision, and refuses a note whose AI text is missing', async () => {
    const student = await signedInAs('student');
    const teacher = await signedInAs('teacher');
    const id = await seedNote(student.user.id);
    const post = () =>
      request(app).post(`/api/teacher/notes/${id}/approve`).set('Cookie', teacher.cookie).send({});
    expect((await post()).status).toBe(200);
    const again = await post();
    expect(again.status).toBe(409);
    expect(again.body.error).toBe('invalid_state');
    expect(await db.select().from(staffActions)).toHaveLength(1);

    const empty = await seedNote(student.user.id, { cleanedNotes: null, explanation: null });
    const res = await request(app)
      .post(`/api/teacher/notes/${empty}/approve`)
      .set('Cookie', teacher.cookie)
      .send({});
    expect(res.status).toBe(409);
    const [row] = await db.select().from(classNotes).where(eq(classNotes.id, empty));
    expect(row!.status).toBe('awaiting_review');
  });

  it('does not let anyone approve their own note', async () => {
    const teacher = await signedInAs('teacher');
    const id = await seedNote(teacher.user.id);
    const res = await request(app)
      .post(`/api/teacher/notes/${id}/approve`)
      .set('Cookie', teacher.cookie)
      .send({});
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('own_note');
    const [row] = await db.select().from(classNotes).where(eq(classNotes.id, id));
    expect(row!.status).toBe('awaiting_review');
  });

  it('cannot approve notes that are not awaiting review', async () => {
    const student = await signedInAs('student');
    const teacher = await signedInAs('teacher');
    for (const status of ['awaiting_ai', 'upload_pending', 'duplicate', 'failed', 'rejected']) {
      const id = await seedNote(student.user.id, { status });
      const res = await request(app)
        .post(`/api/teacher/notes/${id}/approve`)
        .set('Cookie', teacher.cookie)
        .send({});
      // Notes still with the AI are invisible to reviewers (404); a decided note (rejected, or marked
      // as a copy) is a conflict (409).
      expect(res.status, status).toBe(status === 'rejected' || status === 'duplicate' ? 409 : 404);
      const [row] = await db.select().from(classNotes).where(eq(classNotes.id, id));
      expect(row!.status).toBe(status);
    }
  });

  it('rejects unexpected fields in the request', async () => {
    const student = await signedInAs('student');
    const teacher = await signedInAs('teacher');
    const id = await seedNote(student.user.id);
    const res = await request(app)
      .post(`/api/teacher/notes/${id}/approve`)
      .set('Cookie', teacher.cookie)
      .send({ pointsAwarded: 1 });
    expect(res.status).toBe(422);
  });
});

describe('rejecting', () => {
  it('needs a reason, keeps it, hides the note from students and logs it', async () => {
    const student = await signedInAs('student');
    const teacher = await signedInAs('teacher');
    const id = await seedNote(student.user.id);
    const bad = await request(app)
      .post(`/api/teacher/notes/${id}/reject`)
      .set('Cookie', teacher.cookie)
      .send({ reason: ' ' });
    expect(bad.status).toBe(422);

    const res = await request(app)
      .post(`/api/teacher/notes/${id}/reject`)
      .set('Cookie', teacher.cookie)
      .send({ reason: 'The AI mixed up two formulas.' });
    expect(res.status).toBe(200);
    expect(res.body.note).toMatchObject({
      status: 'rejected',
      reviewNote: 'The AI mixed up two formulas.',
    });
    const log = await db.select().from(staffActions);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ action: 'note.reject', targetId: id });
    expect(log[0]!.detail).toEqual({ reason: 'The AI mixed up two formulas.' });
  });

  it('can take an approved note back down, but not reject twice', async () => {
    const student = await signedInAs('student');
    const teacher = await signedInAs('teacher');
    const id = await seedNote(student.user.id, { status: 'approved', pointsAwarded: 1 });
    const body = { reason: 'Found a mistake after approval.' };
    const first = await request(app)
      .post(`/api/teacher/notes/${id}/reject`)
      .set('Cookie', teacher.cookie)
      .send(body);
    expect(first.status).toBe(200);
    const second = await request(app)
      .post(`/api/teacher/notes/${id}/reject`)
      .set('Cookie', teacher.cookie)
      .send(body);
    expect(second.status).toBe(409);
    const [row] = await db.select().from(classNotes).where(eq(classNotes.id, id));
    expect(row).toMatchObject({ status: 'rejected', pointsAwarded: 1 });
  });

  it('does not let anyone reject their own note', async () => {
    const teacher = await signedInAs('teacher');
    const id = await seedNote(teacher.user.id);
    const res = await request(app)
      .post(`/api/teacher/notes/${id}/reject`)
      .set('Cookie', teacher.cookie)
      .send({ reason: 'Not good enough.' });
    expect(res.status).toBe(403);
  });
});

describe('the student side after review', () => {
  it('shows a note to a student of the course only once it is approved', async () => {
    const author = await signedInAs('student');
    const teacher = await signedInAs('teacher');
    const reader = await signedInAs('student');
    await db.update(users).set({ onboardingStage: 2 }).where(eq(users.id, reader.user.id));
    await db.insert(studentUniversityProfiles).values({
      userId: reader.user.id,
      profile: {
        universityId: 'uniport',
        facultyId: 'engineering',
        departmentId: null,
        programme: null,
        level: null,
        academicSession: null,
        semester: null,
        courseIds: [COURSE.id],
      } as never,
    });
    const id = await seedNote(author.user.id);
    const seen = async () =>
      (
        await request(app)
          .get(`/api/student/missed-class-notes?courseId=${COURSE.id}`)
          .set('Cookie', reader.cookie)
      ).body.notes?.map((x: { id: string }) => x.id) ?? 'error';

    expect(await seen()).toEqual([]);
    await request(app)
      .post(`/api/teacher/notes/${id}/approve`)
      .set('Cookie', teacher.cookie)
      .send({});
    expect(await seen()).toEqual([id]);
    await request(app)
      .post(`/api/teacher/notes/${id}/reject`)
      .set('Cookie', teacher.cookie)
      .send({ reason: 'Taking this down.' });
    expect(await seen()).toEqual([]);
  });
});

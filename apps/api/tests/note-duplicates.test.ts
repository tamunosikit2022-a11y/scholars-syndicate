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
const NOW = new Date('2026-12-18T09:00:00.000Z');
const COURSES = uniportCatalogue.courseOfferings[0]!.courses;
const COURSE = COURSES[0]!;
const OTHER_COURSE = COURSES[1]!;
const { db, pool } = createTestDb();
const storage: NoteObjectStorage = {
  createUploadPolicy: () => ({
    uploadUrl: 'https://notes.example.com/upload',
    fields: { key: 'test-key', policy: 'test-policy' },
    expiresAt: new Date(NOW.getTime() + 180_000),
  }),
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
      googleSub: `note-dup-${n}`,
      email: `notedup${n}@example.com`,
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

const markDuplicate = (cookie: string, id: string, body: unknown) =>
  request(app)
    .post(`/api/teacher/notes/${id}/duplicate`)
    .set('Cookie', cookie)
    .send(body as object);

async function stateOf(id: string) {
  const [row] = await db.select().from(classNotes).where(eq(classNotes.id, id));
  return row!;
}

describe('possible duplicates of a note', () => {
  it('lists waiting and approved notes of the same course and lecture date, not itself', async () => {
    const student = await signedInAs('student');
    const teacher = await signedInAs('teacher');
    const subject = await seedNote(student.user.id);
    const approved = await seedNote(student.user.id, {
      status: 'approved',
      cleanedNotes: 'x'.repeat(500),
    });
    const waiting = await seedNote(student.user.id);
    await seedNote(student.user.id, { status: 'rejected' });
    await seedNote(student.user.id, { status: 'duplicate' });
    await seedNote(student.user.id, { status: 'awaiting_ai', cleanedNotes: null });
    await seedNote(student.user.id, { lectureDate: '2026-12-11' });
    await seedNote(student.user.id, { courseId: OTHER_COURSE.id });

    const res = await request(app)
      .get(`/api/teacher/notes/${subject}/similar`)
      .set('Cookie', teacher.cookie);
    expect(res.status).toBe(200);
    expect(res.body.notes.map((x: { id: string }) => x.id).sort()).toEqual(
      [approved, waiting].sort(),
    );
    const approvedItem = res.body.notes.find((x: { id: string }) => x.id === approved);
    expect(approvedItem.status).toBe('approved');
    expect(approvedItem.excerpt).toHaveLength(400);
  });

  it('is only for teachers and admins, and only for notes a reviewer can see', async () => {
    const student = await signedInAs('student');
    const teacher = await signedInAs('teacher');
    const id = await seedNote(student.user.id);
    const hidden = await seedNote(student.user.id, { status: 'awaiting_ai', cleanedNotes: null });
    expect((await request(app).get(`/api/teacher/notes/${id}/similar`)).status).toBe(401);
    expect(
      (await request(app).get(`/api/teacher/notes/${id}/similar`).set('Cookie', student.cookie))
        .status,
    ).toBe(403);
    for (const target of [hidden, randomUUID(), 'not-an-id']) {
      expect(
        (
          await request(app)
            .get(`/api/teacher/notes/${target}/similar`)
            .set('Cookie', teacher.cookie)
        ).status,
      ).toBe(404);
    }
  });
});

describe('marking a note as a copy', () => {
  it('hides the copy, earns no point, remembers the original and logs it', async () => {
    const author = await signedInAs('student');
    const copier = await signedInAs('student');
    const teacher = await signedInAs('teacher');
    const original = await seedNote(author.user.id, { status: 'approved', pointsAwarded: 1 });
    const copy = await seedNote(copier.user.id);

    const res = await markDuplicate(teacher.cookie, copy, { originalId: original });
    expect(res.status).toBe(200);
    expect(await stateOf(copy)).toMatchObject({
      status: 'duplicate',
      duplicateOf: original,
      pointsAwarded: 0,
      reviewedBy: teacher.user.id,
    });
    expect((await stateOf(original)).status).toBe('approved');
    const log = await db.select().from(staffActions);
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      actorId: teacher.user.id,
      action: 'note.duplicate',
      targetType: 'note',
      targetId: copy,
      detail: { originalId: original },
    });
  });

  it('keeps the copy away from students and out of the reviewers queue', async () => {
    const author = await signedInAs('student');
    const copier = await signedInAs('student');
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
    const original = await seedNote(author.user.id, { status: 'approved' });
    const copy = await seedNote(copier.user.id);
    await markDuplicate(teacher.cookie, copy, { originalId: original });

    const seen = await request(app)
      .get(`/api/student/missed-class-notes?courseId=${COURSE.id}`)
      .set('Cookie', reader.cookie);
    expect(seen.body.notes.map((x: { id: string }) => x.id)).toEqual([original]);
    const queue = await request(app).get('/api/teacher/notes').set('Cookie', teacher.cookie);
    expect(queue.body.total).toBe(0);
    const mine = await request(app)
      .get('/api/student/missed-class-notes/contributions')
      .set('Cookie', copier.cookie);
    expect(mine.status).toBe(200);
  });

  it('works only from the waiting state, and a second decision gets a clear conflict', async () => {
    const author = await signedInAs('student');
    const teacher = await signedInAs('teacher');
    const original = await seedNote(author.user.id, { status: 'approved' });
    const copy = await seedNote(author.user.id);
    expect((await markDuplicate(teacher.cookie, copy, { originalId: original })).status).toBe(200);
    // Already a copy: duplicate again, approve, reject all say "already decided", not "not found".
    expect((await markDuplicate(teacher.cookie, copy, { originalId: original })).status).toBe(409);
    expect(
      (
        await request(app)
          .post(`/api/teacher/notes/${copy}/approve`)
          .set('Cookie', teacher.cookie)
          .send({})
      ).status,
    ).toBe(409);
    expect(
      (
        await request(app)
          .post(`/api/teacher/notes/${copy}/reject`)
          .set('Cookie', teacher.cookie)
          .send({ reason: 'Too late' })
      ).status,
    ).toBe(409);
    // An approved note cannot be turned into a copy (it is taken down with a reason instead).
    const another = await seedNote(author.user.id, { status: 'approved' });
    expect((await markDuplicate(teacher.cookie, another, { originalId: original })).status).toBe(
      409,
    );
    expect((await stateOf(another)).status).toBe('approved');
    expect(await db.select().from(staffActions)).toHaveLength(1);
  });

  it('refuses an original that is missing, itself, waiting, rejected, a copy or in another course', async () => {
    const author = await signedInAs('student');
    const teacher = await signedInAs('teacher');
    const copy = await seedNote(author.user.id);
    const waiting = await seedNote(author.user.id);
    const rejected = await seedNote(author.user.id, { status: 'rejected' });
    const aCopy = await seedNote(author.user.id, { status: 'duplicate' });
    const elsewhere = await seedNote(author.user.id, {
      status: 'approved',
      courseId: OTHER_COURSE.id,
    });
    for (const originalId of [randomUUID(), copy, waiting, rejected, aCopy, elsewhere]) {
      const res = await markDuplicate(teacher.cookie, copy, { originalId });
      expect(res.status, originalId).toBe(422);
      expect(res.body.error).toBe('invalid_original');
    }
    expect(await stateOf(copy)).toMatchObject({ status: 'awaiting_review', duplicateOf: null });
    expect(await db.select().from(staffActions)).toHaveLength(0);
  });

  it('does not let anyone settle a case that involves their own note', async () => {
    const author = await signedInAs('student');
    const teacher = await signedInAs('teacher');
    const other = await signedInAs('teacher');
    const theirs = await seedNote(teacher.user.id);
    const original = await seedNote(author.user.id, { status: 'approved' });
    const copy = await seedNote(author.user.id);
    const teachersApproved = await seedNote(teacher.user.id, { status: 'approved' });

    // Their own waiting note as the copy.
    expect((await markDuplicate(teacher.cookie, theirs, { originalId: original })).status).toBe(
      403,
    );
    // Their own approved note as the original of someone else's waiting note.
    const res = await markDuplicate(teacher.cookie, copy, { originalId: teachersApproved });
    expect(res.status).toBe(403);
    expect(res.body.error).toBe('own_note');
    expect((await stateOf(copy)).status).toBe('awaiting_review');
    // A different teacher can.
    expect((await markDuplicate(other.cookie, copy, { originalId: teachersApproved })).status).toBe(
      200,
    );
  });

  it('turns away students and signed-out visitors, and bad requests', async () => {
    const author = await signedInAs('student');
    const teacher = await signedInAs('teacher');
    const original = await seedNote(author.user.id, { status: 'approved' });
    const copy = await seedNote(author.user.id);
    expect(
      (
        await request(app)
          .post(`/api/teacher/notes/${copy}/duplicate`)
          .send({ originalId: original })
      ).status,
    ).toBe(401);
    expect((await markDuplicate(author.cookie, copy, { originalId: original })).status).toBe(403);
    for (const body of [{}, { originalId: 'nope' }, { originalId: original, extra: 1 }]) {
      expect((await markDuplicate(teacher.cookie, copy, body)).status).toBe(422);
    }
    expect(
      (await markDuplicate(teacher.cookie, randomUUID(), { originalId: original })).status,
    ).toBe(404);
    expect((await stateOf(copy)).status).toBe('awaiting_review');
  });

  it('leaves the copy in place and the point with the original when the original is later taken down', async () => {
    const author = await signedInAs('student');
    const teacher = await signedInAs('teacher');
    const original = await seedNote(author.user.id, { status: 'approved', pointsAwarded: 1 });
    const copy = await seedNote(author.user.id);
    await markDuplicate(teacher.cookie, copy, { originalId: original });
    await request(app)
      .post(`/api/teacher/notes/${original}/reject`)
      .set('Cookie', teacher.cookie)
      .send({ reason: 'The AI mixed up two formulas.' });
    expect(await stateOf(copy)).toMatchObject({ status: 'duplicate', duplicateOf: original });
  });
});

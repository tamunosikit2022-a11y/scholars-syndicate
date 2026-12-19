import { createHash, randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { MAX_LIBRARY_PDF_BYTES, uniportCatalogue, type Role } from '@scholars/shared';
import { createApp } from '../src/app';
import { createSession } from '../src/auth/sessions';
import { cleanupExpiredLibraryUploads } from '../src/routes/course-library';
import {
  courseMaterials,
  staffActions,
  studentUniversityProfiles,
  userRoles,
  users,
} from '../src/db/schema';
import type {
  LibraryObjectStorage,
  StoredObjectDigest,
  StoredObjectFacts,
} from '../src/storage/library-objects';
import { createTestDb } from './helpers';

const ORIGIN = 'http://localhost:5173';
const NOW = new Date('2026-12-19T10:00:00.000Z');
const COURSE = uniportCatalogue.courseOfferings[0]!.courses[0]!;
const OTHER_COURSE = uniportCatalogue.courseOfferings
  .flatMap((o) => o.courses)
  .find(
    (c) =>
      c.id !== COURSE.id &&
      !c.id.startsWith('eng-210') &&
      !c.id.startsWith('eng-201') &&
      !c.id.startsWith('eng-203'),
  )!;
const { db, pool } = createTestDb();

/** An in-memory stand-in for private object storage. `put` plays the part of the browser's PUT. */
class FakeStorage implements LibraryObjectStorage {
  objects = new Map<string, { bytes: Buffer; contentType: string }>();
  deleted: string[] = [];
  failDeletes = false;
  failReads = false;
  digests = 0;
  createUploadUrl(target: { objectKey: string; contentType: string }, now: Date) {
    return {
      uploadUrl: `https://library.example.com/${target.objectKey}?put=1`,
      headers: { 'Content-Type': target.contentType },
      expiresAt: new Date(now.getTime() + 600_000),
    };
  }
  put(key: string, bytes: Buffer, contentType = 'application/pdf') {
    this.objects.set(key, { bytes, contentType });
  }
  async headObject(key: string): Promise<StoredObjectFacts | null> {
    if (this.failReads) throw new Error('down');
    const found = this.objects.get(key);
    return found ? { byteSize: found.bytes.length, contentType: found.contentType } : null;
  }
  async digestObject(key: string, maxBytes: number): Promise<StoredObjectDigest> {
    this.digests += 1;
    if (this.failReads) throw new Error('down');
    const found = this.objects.get(key);
    if (!found) throw new Error('missing');
    if (found.bytes.length > maxBytes) throw new Error('Stored object too large');
    return {
      byteSize: found.bytes.length,
      sha256: createHash('sha256').update(found.bytes).digest('base64'),
      looksLikePdf: found.bytes.subarray(0, 5).toString('latin1') === '%PDF-',
    };
  }
  createReadUrl(key: string, name: string, now: Date) {
    return {
      url: `https://library.example.com/${key}?get=1&name=${encodeURIComponent(name)}`,
      expiresAt: new Date(now.getTime() + 300_000),
    };
  }
  async deleteObject(key: string) {
    if (this.failDeletes) throw new Error('down');
    this.deleted.push(key);
    this.objects.delete(key);
  }
}

let storage = new FakeStorage();
let app = makeApp();
function makeApp(withStorage = true) {
  return createApp({
    db,
    corsOrigin: ORIGIN,
    version: 'test',
    clock: () => NOW,
    libraryStorage: withStorage ? storage : undefined,
  });
}

beforeEach(async () => {
  storage = new FakeStorage();
  app = makeApp();
  await db.delete(staffActions);
  await db.delete(courseMaterials);
  await db.delete(users);
});
afterAll(async () => {
  await pool.end();
});

let n = 0;
async function signedInAs(role: Role, courseIds: string[] = []) {
  n += 1;
  const [user] = await db
    .insert(users)
    .values({
      googleSub: `library-${n}`,
      email: `library${n}@example.com`,
      fullName: 'Test Person',
      onboardingStage: 2,
    })
    .returning();
  await db.insert(userRoles).values({ userId: user!.id, role });
  if (role === 'student') {
    await db.insert(studentUniversityProfiles).values({
      userId: user!.id,
      profile: {
        universityId: 'uniport',
        facultyId: 'engineering',
        departmentId: null,
        programme: null,
        level: null,
        academicSession: null,
        semester: null,
        courseIds,
      } as never,
    });
  }
  const { token } = await createSession(db, user!.id, 'test', NOW);
  return { user: user!, cookie: `ss_session=${token}` };
}

function pdf(label = 'book'): Buffer {
  return Buffer.from(`%PDF-1.7\n% ${label} ${randomUUID()}\n%%EOF\n`);
}
const digestOf = (bytes: Buffer) => createHash('sha256').update(bytes).digest('base64');

function uploadBody(bytes: Buffer, overrides: Record<string, unknown> = {}) {
  return {
    courseId: COURSE.id,
    title: 'Engineering Mathematics',
    category: 'textbook',
    contentType: 'application/pdf',
    byteSize: bytes.length,
    sha256: digestOf(bytes),
    ...overrides,
  };
}

/** Asks for an upload link, "uploads" the bytes, and finishes. Returns the finished material's id. */
async function addMaterial(
  admin: { cookie: string },
  bytes = pdf(),
  overrides: Record<string, unknown> = {},
) {
  const grant = await request(app)
    .post('/api/admin/library/uploads')
    .set('Cookie', admin.cookie)
    .send(uploadBody(bytes, overrides));
  expect(grant.status).toBe(201);
  storage.put(`course-library/${grant.body.materialId}.pdf`, bytes);
  const done = await request(app)
    .post(`/api/admin/library/${grant.body.materialId}/complete`)
    .set('Cookie', admin.cookie)
    .send({});
  expect(done.status).toBe(200);
  return grant.body.materialId as string;
}

describe('who may use the library routes', () => {
  it('turns away signed-out visitors everywhere', async () => {
    for (const res of [
      await request(app).get('/api/admin/library').query({ courseId: COURSE.id }),
      await request(app).post('/api/admin/library/uploads').send({}),
      await request(app).post(`/api/admin/library/${randomUUID()}/complete`).send({}),
      await request(app).delete(`/api/admin/library/${randomUUID()}`),
      await request(app).get('/api/student/library').query({ courseId: COURSE.id }),
      await request(app).get(`/api/student/library/${randomUUID()}/link`),
    ]) {
      expect(res.status).toBe(401);
    }
  });

  it('keeps the admin routes for administrators only (not students, not teachers)', async () => {
    for (const role of ['student', 'teacher'] as const) {
      const person = await signedInAs(role, [COURSE.id]);
      for (const res of [
        await request(app)
          .get('/api/admin/library')
          .query({ courseId: COURSE.id })
          .set('Cookie', person.cookie),
        await request(app).post('/api/admin/library/uploads').set('Cookie', person.cookie).send({}),
        await request(app)
          .delete(`/api/admin/library/${randomUUID()}`)
          .set('Cookie', person.cookie),
      ]) {
        expect(res.status).toBe(403);
      }
    }
  });

  it('keeps the student routes for students only', async () => {
    const admin = await signedInAs('admin');
    const res = await request(app)
      .get('/api/student/library')
      .query({ courseId: COURSE.id })
      .set('Cookie', admin.cookie);
    expect(res.status).toBe(403);
  });
});

describe('asking for an upload link', () => {
  it('refuses when storage is not configured', async () => {
    const admin = await signedInAs('admin');
    const bytes = pdf();
    const res = await request(makeApp(false))
      .post('/api/admin/library/uploads')
      .set('Cookie', admin.cookie)
      .send(uploadBody(bytes));
    expect(res.status).toBe(503);
    expect(res.body.error).toBe('library_storage_unavailable');
  });

  it('hands out a private upload link and records a pending upload', async () => {
    const admin = await signedInAs('admin');
    const bytes = pdf();
    const res = await request(app)
      .post('/api/admin/library/uploads')
      .set('Cookie', admin.cookie)
      .send(uploadBody(bytes));
    expect(res.status).toBe(201);
    expect(res.body.duplicate).toBe(false);
    expect(res.body.uploadUrl).toContain(`course-library/${res.body.materialId}.pdf`);
    expect(res.body.headers).toEqual({ 'Content-Type': 'application/pdf' });
    const [row] = await db.select().from(courseMaterials);
    expect(row).toMatchObject({
      status: 'upload_pending',
      courseId: COURSE.id,
      uploadedBy: admin.user.id,
      byteSize: bytes.length,
    });
  });

  it.each([
    ['not a PDF', { contentType: 'image/png' }],
    ['over the size limit', { byteSize: MAX_LIBRARY_PDF_BYTES + 1 }],
    ['empty', { byteSize: 0 }],
    ['a title that is too short', { title: 'ab' }],
    ['an unknown category', { category: 'secret' }],
    ['a malformed checksum', { sha256: 'abc' }],
    ['an extra field', { isPublic: true }],
  ])('rejects a request that is %s', async (_name, overrides) => {
    const admin = await signedInAs('admin');
    const res = await request(app)
      .post('/api/admin/library/uploads')
      .set('Cookie', admin.cookie)
      .send(uploadBody(pdf(), overrides));
    expect(res.status).toBe(400);
    expect(await db.select().from(courseMaterials)).toHaveLength(0);
  });

  it('rejects a checksum that is not the exact encoding of 32 bytes', async () => {
    const admin = await signedInAs('admin');
    const res = await request(app)
      .post('/api/admin/library/uploads')
      .set('Cookie', admin.cookie)
      .send(uploadBody(pdf(), { sha256: `${'A'.repeat(42)}B=` }));
    expect(res.status).toBe(400);
    expect(await db.select().from(courseMaterials)).toHaveLength(0);
  });

  it('rejects a course that is not in the catalogue', async () => {
    const admin = await signedInAs('admin');
    const res = await request(app)
      .post('/api/admin/library/uploads')
      .set('Cookie', admin.cookie)
      .send(uploadBody(pdf(), { courseId: 'not-a-course' }));
    expect(res.status).toBe(404);
    expect(res.body.error).toBe('course_not_found');
  });

  it('says so when the same PDF is already in the course library', async () => {
    const admin = await signedInAs('admin');
    const bytes = pdf();
    const id = await addMaterial(admin, bytes);
    const res = await request(app)
      .post('/api/admin/library/uploads')
      .set('Cookie', admin.cookie)
      .send(uploadBody(bytes, { title: 'Same book again' }));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ duplicate: true, materialId: id, title: 'Engineering Mathematics' });
    expect(await db.select().from(courseMaterials)).toHaveLength(1);
  });

  it('allows the same PDF in a different course', async () => {
    const admin = await signedInAs('admin');
    const bytes = pdf();
    await addMaterial(admin, bytes);
    const res = await request(app)
      .post('/api/admin/library/uploads')
      .set('Cookie', admin.cookie)
      .send(uploadBody(bytes, { courseId: OTHER_COURSE.id }));
    expect(res.status).toBe(201);
  });

  it('gives a fresh link for the same record when the same upload is retried', async () => {
    const admin = await signedInAs('admin');
    const bytes = pdf();
    const first = await request(app)
      .post('/api/admin/library/uploads')
      .set('Cookie', admin.cookie)
      .send(uploadBody(bytes));
    const again = await request(app)
      .post('/api/admin/library/uploads')
      .set('Cookie', admin.cookie)
      .send(uploadBody(bytes));
    expect(again.status).toBe(201);
    expect(again.body.materialId).toBe(first.body.materialId);
    expect(await db.select().from(courseMaterials)).toHaveLength(1);
  });

  it('throws away an expired half-finished upload of the same file and starts again', async () => {
    const admin = await signedInAs('admin');
    const bytes = pdf();
    const first = await request(app)
      .post('/api/admin/library/uploads')
      .set('Cookie', admin.cookie)
      .send(uploadBody(bytes));
    await db
      .update(courseMaterials)
      .set({ uploadExpiresAt: new Date(NOW.getTime() - 1000) })
      .where(eq(courseMaterials.id, first.body.materialId));
    const again = await request(app)
      .post('/api/admin/library/uploads')
      .set('Cookie', admin.cookie)
      .send(uploadBody(bytes));
    expect(again.status).toBe(201);
    expect(again.body.materialId).not.toBe(first.body.materialId);
    expect(storage.deleted).toContain(`course-library/${first.body.materialId}.pdf`);
  });

  it('stops an administrator from leaving more than ten uploads unfinished', async () => {
    const admin = await signedInAs('admin');
    for (let i = 0; i < 10; i += 1) {
      const res = await request(app)
        .post('/api/admin/library/uploads')
        .set('Cookie', admin.cookie)
        .send(uploadBody(pdf(`p${i}`)));
      expect(res.status).toBe(201);
    }
    const res = await request(app)
      .post('/api/admin/library/uploads')
      .set('Cookie', admin.cookie)
      .send(uploadBody(pdf('one-too-many')));
    expect(res.status).toBe(429);
    expect(res.body.error).toBe('too_many_pending_uploads');
  });
});

describe('finishing an upload', () => {
  async function grantFor(admin: { cookie: string }, bytes: Buffer) {
    const res = await request(app)
      .post('/api/admin/library/uploads')
      .set('Cookie', admin.cookie)
      .send(uploadBody(bytes));
    return res.body.materialId as string;
  }
  const finish = (admin: { cookie: string }, id: string) =>
    request(app).post(`/api/admin/library/${id}/complete`).set('Cookie', admin.cookie).send({});

  it('publishes a PDF that matches what was announced, and writes the audit line', async () => {
    const admin = await signedInAs('admin');
    const bytes = pdf();
    const id = await grantFor(admin, bytes);
    storage.put(`course-library/${id}.pdf`, bytes);
    const res = await finish(admin, id);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ materialId: id, status: 'ready' });
    const [row] = await db.select().from(courseMaterials);
    expect(row!.status).toBe('ready');
    const [action] = await db.select().from(staffActions);
    expect(action).toMatchObject({
      action: 'material.add',
      targetType: 'material',
      targetId: id,
      actorId: admin.user.id,
    });
    expect(action!.detail).toMatchObject({ courseId: COURSE.id, byteSize: bytes.length });
  });

  it('is safe to finish twice', async () => {
    const admin = await signedInAs('admin');
    const id = await addMaterial(admin);
    expect((await finish(admin, id)).status).toBe(200);
    expect(await db.select().from(staffActions)).toHaveLength(1);
  });

  it('asks the browser to try again when the file has not arrived yet', async () => {
    const admin = await signedInAs('admin');
    const id = await grantFor(admin, pdf());
    const res = await finish(admin, id);
    expect(res.status).toBe(409);
    expect(res.body.error).toBe('upload_not_found');
    expect((await db.select().from(courseMaterials))[0]!.status).toBe('upload_pending');
  });

  it('removes a file whose contents are not the announced PDF', async () => {
    const admin = await signedInAs('admin');
    const announced = pdf('announced');
    const id = await grantFor(admin, announced);
    storage.put(`course-library/${id}.pdf`, Buffer.concat([pdf('swapped'), Buffer.alloc(0)]));
    const res = await finish(admin, id);
    expect(res.status).toBe(422);
    expect(res.body.error).toBe('upload_mismatch');
    expect(await db.select().from(courseMaterials)).toHaveLength(0);
    expect(storage.objects.size).toBe(0);
  });

  it('removes a file that is the right size but is not a PDF', async () => {
    const admin = await signedInAs('admin');
    const fake = Buffer.from('<html>not a pdf at all, but it has a hash</html>');
    const id = await grantFor(admin, fake);
    storage.put(`course-library/${id}.pdf`, fake);
    const res = await finish(admin, id);
    expect(res.status).toBe(422);
    expect(await db.select().from(courseMaterials)).toHaveLength(0);
    expect(storage.objects.size).toBe(0);
  });

  it('removes a file of the wrong size or type', async () => {
    const admin = await signedInAs('admin');
    const bytes = pdf();
    const wrongType = await grantFor(admin, bytes);
    storage.put(`course-library/${wrongType}.pdf`, bytes, 'text/html');
    expect((await finish(admin, wrongType)).status).toBe(422);
    const bytes2 = pdf();
    const wrongSize = await grantFor(admin, bytes2);
    storage.put(`course-library/${wrongSize}.pdf`, Buffer.concat([bytes2, Buffer.from('extra')]));
    expect((await finish(admin, wrongSize)).status).toBe(422);
    expect(await db.select().from(courseMaterials)).toHaveLength(0);
    expect(storage.objects.size).toBe(0);
  });

  it('does not even read back a file whose size is already wrong', async () => {
    const admin = await signedInAs('admin');
    const bytes = pdf();
    const id = await grantFor(admin, bytes);
    storage.put(`course-library/${id}.pdf`, Buffer.concat([bytes, Buffer.from('extra')]));
    expect((await finish(admin, id)).status).toBe(422);
    expect(storage.digests).toBe(0);
  });

  it('keeps the record when storage cannot be reached, so the browser can try again', async () => {
    const admin = await signedInAs('admin');
    const bytes = pdf();
    const id = await grantFor(admin, bytes);
    storage.put(`course-library/${id}.pdf`, bytes);
    storage.failReads = true;
    const res = await finish(admin, id);
    expect(res.status).toBe(503);
    storage.failReads = false;
    expect((await finish(admin, id)).status).toBe(200);
  });

  it('keeps the record when a bad file cannot be deleted yet', async () => {
    const admin = await signedInAs('admin');
    const id = await grantFor(admin, pdf('announced'));
    storage.put(`course-library/${id}.pdf`, pdf('different'));
    storage.failDeletes = true;
    const res = await finish(admin, id);
    expect(res.status).toBe(503);
    expect(await db.select().from(courseMaterials)).toHaveLength(1);
  });

  it('answers 404 for an unknown or malformed id', async () => {
    const admin = await signedInAs('admin');
    expect((await finish(admin, randomUUID())).status).toBe(404);
    expect((await finish(admin, 'nope')).status).toBe(404);
  });
});

describe('the administrator’s list and removing a PDF', () => {
  it('lists only finished PDFs of the course', async () => {
    const admin = await signedInAs('admin');
    const id = await addMaterial(admin);
    await request(app)
      .post('/api/admin/library/uploads')
      .set('Cookie', admin.cookie)
      .send(uploadBody(pdf('still pending')));
    await addMaterial(admin, pdf('other'), { courseId: OTHER_COURSE.id });
    const res = await request(app)
      .get('/api/admin/library')
      .query({ courseId: COURSE.id })
      .set('Cookie', admin.cookie);
    expect(res.status).toBe(200);
    expect(res.body.materials.map((m: { id: string }) => m.id)).toEqual([id]);
    expect(res.body.materials[0]).toMatchObject({
      title: 'Engineering Mathematics',
      category: 'textbook',
      courseCode: COURSE.code,
    });
    expect(JSON.stringify(res.body)).not.toContain('course-library/');
  });

  it('needs a real course', async () => {
    const admin = await signedInAs('admin');
    expect((await request(app).get('/api/admin/library').set('Cookie', admin.cookie)).status).toBe(
      400,
    );
    expect(
      (
        await request(app)
          .get('/api/admin/library')
          .query({ courseId: 'zzz' })
          .set('Cookie', admin.cookie)
      ).status,
    ).toBe(404);
  });

  it('removes the file and the record, and writes the audit line', async () => {
    const admin = await signedInAs('admin');
    const id = await addMaterial(admin);
    const res = await request(app).delete(`/api/admin/library/${id}`).set('Cookie', admin.cookie);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ removed: true });
    expect(await db.select().from(courseMaterials)).toHaveLength(0);
    expect(storage.deleted).toContain(`course-library/${id}.pdf`);
    const actions = await db.select().from(staffActions);
    expect(actions.map((a) => a.action).sort()).toEqual(['material.add', 'material.remove']);
  });

  it('keeps the record when the file cannot be deleted, so nothing is lost silently', async () => {
    const admin = await signedInAs('admin');
    const id = await addMaterial(admin);
    storage.failDeletes = true;
    const res = await request(app).delete(`/api/admin/library/${id}`).set('Cookie', admin.cookie);
    expect(res.status).toBe(503);
    expect(await db.select().from(courseMaterials)).toHaveLength(1);
    expect(await db.select().from(staffActions)).toHaveLength(1);
  });

  it('answers 404 for an unknown id', async () => {
    const admin = await signedInAs('admin');
    expect(
      (await request(app).delete(`/api/admin/library/${randomUUID()}`).set('Cookie', admin.cookie))
        .status,
    ).toBe(404);
  });

  it('keeps a PDF available after the administrator who added it deletes their account', async () => {
    const admin = await signedInAs('admin');
    const id = await addMaterial(admin);
    await db.delete(users).where(eq(users.id, admin.user.id));
    const [row] = await db.select().from(courseMaterials).where(eq(courseMaterials.id, id));
    expect(row).toMatchObject({ status: 'ready', uploadedBy: null });
  });
});

describe('what students see', () => {
  it('shows a student the finished PDFs of a course they selected', async () => {
    const admin = await signedInAs('admin');
    const id = await addMaterial(admin);
    await request(app)
      .post('/api/admin/library/uploads')
      .set('Cookie', admin.cookie)
      .send(uploadBody(pdf('pending')));
    await addMaterial(admin, pdf('elsewhere'), { courseId: OTHER_COURSE.id });
    const student = await signedInAs('student', [COURSE.id]);
    const res = await request(app)
      .get('/api/student/library')
      .query({ courseId: COURSE.id })
      .set('Cookie', student.cookie);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.materials.map((m: { id: string }) => m.id)).toEqual([id]);
    expect(JSON.stringify(res.body)).not.toContain('course-library/');
    expect(JSON.stringify(res.body)).not.toContain('sha256');
  });

  it('refuses a course the student did not select, and an unknown course', async () => {
    const student = await signedInAs('student', [COURSE.id]);
    const other = await request(app)
      .get('/api/student/library')
      .query({ courseId: OTHER_COURSE.id })
      .set('Cookie', student.cookie);
    expect(other.status).toBe(403);
    expect(other.body.error).toBe('course_not_selected');
    const unknown = await request(app)
      .get('/api/student/library')
      .query({ courseId: 'zzz' })
      .set('Cookie', student.cookie);
    expect(unknown.status).toBe(404);
    expect(
      (await request(app).get('/api/student/library').set('Cookie', student.cookie)).status,
    ).toBe(400);
  });

  it('shares a PDF between departments that teach the same course', async () => {
    const admin = await signedInAs('admin');
    const id = await addMaterial(admin, pdf(), { courseId: 'eng-210-1' });
    const student = await signedInAs('student', ['eng-210-student-reported']);
    const res = await request(app)
      .get('/api/student/library')
      .query({ courseId: 'eng-210-student-reported' })
      .set('Cookie', student.cookie);
    expect(res.status).toBe(200);
    expect(res.body.materials.map((m: { id: string }) => m.id)).toEqual([id]);
  });

  it('gives a selected student a short-lived link to the PDF', async () => {
    const admin = await signedInAs('admin');
    const id = await addMaterial(admin);
    const student = await signedInAs('student', [COURSE.id]);
    const res = await request(app)
      .get(`/api/student/library/${id}/link`)
      .set('Cookie', student.cookie);
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.url).toContain(`course-library/${id}.pdf`);
    expect(res.body.url).toContain(encodeURIComponent('Engineering Mathematics'));
    expect(new Date(res.body.expiresAt).getTime()).toBe(NOW.getTime() + 300_000);
  });

  it('treats a PDF of an unselected course exactly like one that does not exist', async () => {
    const admin = await signedInAs('admin');
    const id = await addMaterial(admin);
    const outsider = await signedInAs('student', [OTHER_COURSE.id]);
    const hidden = await request(app)
      .get(`/api/student/library/${id}/link`)
      .set('Cookie', outsider.cookie);
    const missing = await request(app)
      .get(`/api/student/library/${randomUUID()}/link`)
      .set('Cookie', outsider.cookie);
    expect(hidden.status).toBe(404);
    expect(hidden.body).toEqual(missing.body);
    const noCourses = await signedInAs('student', []);
    expect(
      (await request(app).get(`/api/student/library/${id}/link`).set('Cookie', noCourses.cookie))
        .status,
    ).toBe(404);
  });

  it('never links a PDF that is still being uploaded', async () => {
    const admin = await signedInAs('admin');
    const grant = await request(app)
      .post('/api/admin/library/uploads')
      .set('Cookie', admin.cookie)
      .send(uploadBody(pdf()));
    const student = await signedInAs('student', [COURSE.id]);
    const res = await request(app)
      .get(`/api/student/library/${grant.body.materialId}/link`)
      .set('Cookie', student.cookie);
    expect(res.status).toBe(404);
  });

  it('says so when storage is not configured, and rejects a malformed id', async () => {
    const admin = await signedInAs('admin');
    const id = await addMaterial(admin);
    const student = await signedInAs('student', [COURSE.id]);
    expect(
      (
        await request(makeApp(false))
          .get(`/api/student/library/${id}/link`)
          .set('Cookie', student.cookie)
      ).status,
    ).toBe(503);
    expect(
      (await request(app).get('/api/student/library/not-an-id/link').set('Cookie', student.cookie))
        .status,
    ).toBe(404);
  });

  it('still lists PDFs when storage is switched off (only links need storage)', async () => {
    const admin = await signedInAs('admin');
    await addMaterial(admin);
    const student = await signedInAs('student', [COURSE.id]);
    const res = await request(makeApp(false))
      .get('/api/student/library')
      .query({ courseId: COURSE.id })
      .set('Cookie', student.cookie);
    expect(res.status).toBe(200);
    expect(res.body.materials).toHaveLength(1);
  });
});

describe('clearing unfinished uploads', () => {
  async function seedPending(ageMs: number, status: 'upload_pending' | 'ready' = 'upload_pending') {
    const id = randomUUID();
    await db.insert(courseMaterials).values({
      id,
      courseId: COURSE.id,
      title: 'Some book',
      category: 'other',
      objectKey: `course-library/${id}.pdf`,
      byteSize: 10,
      sha256: Buffer.from(randomUUID().replaceAll('-', '').padEnd(32, '0')).toString('base64'),
      status,
      uploadExpiresAt: new Date(NOW.getTime() - ageMs),
    });
    return id;
  }

  it('removes uploads that have been abandoned for over an hour, and nothing else', async () => {
    const stale = await seedPending(2 * 3_600_000);
    const fresh = await seedPending(10 * 60_000);
    const ready = await seedPending(5 * 3_600_000, 'ready');
    expect(await cleanupExpiredLibraryUploads(db, storage, NOW)).toBe(1);
    const left = (await db.select().from(courseMaterials)).map((r) => r.id).sort();
    expect(left).toEqual([fresh, ready].sort());
    expect(storage.deleted).toEqual([`course-library/${stale}.pdf`]);
  });

  it('does nothing without storage, and tries again later when storage is down', async () => {
    await seedPending(2 * 3_600_000);
    expect(await cleanupExpiredLibraryUploads(db, undefined, NOW)).toBe(0);
    storage.failDeletes = true;
    expect(await cleanupExpiredLibraryUploads(db, storage, NOW)).toBe(0);
    expect(await db.select().from(courseMaterials)).toHaveLength(1);
    storage.failDeletes = false;
    expect(await cleanupExpiredLibraryUploads(db, storage, NOW)).toBe(1);
  });
});

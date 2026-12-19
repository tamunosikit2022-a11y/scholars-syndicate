import { createHash } from 'node:crypto';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { uniportCatalogue } from '@scholars/shared';
import { createApp } from '../src/app';
import { createSession } from '../src/auth/sessions';
import {
  courseMaterials,
  staffActions,
  studentUniversityProfiles,
  userRoles,
  users,
} from '../src/db/schema';
import { S3CompatibleLibraryStorage } from '../src/storage/library-objects';
import { createTestDb } from './helpers';

/**
 * The whole journey through the REAL storage code, talking over HTTP to a small fake bucket:
 * upload link -> browser-style PUT -> completion check -> student link -> download -> removal.
 */
const ORIGIN = 'http://localhost:5173';
const NOW = new Date('2026-12-19T10:00:00.000Z');
const COURSE = uniportCatalogue.courseOfferings[0]!.courses[0]!;
const { db, pool } = createTestDb();

const bucket = new Map<string, { bytes: Buffer; contentType: string }>();
let server: Server;
let app: ReturnType<typeof createApp>;
let baseUrl = '';

beforeAll(async () => {
  server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const key = url.pathname.replace('/lib-bucket/', '');
    if (!url.searchParams.get('X-Amz-Signature')) {
      res.writeHead(403).end();
      return;
    }
    if (req.method === 'PUT') {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        bucket.set(key, {
          bytes: Buffer.concat(chunks),
          contentType: String(req.headers['content-type'] ?? ''),
        });
        res.writeHead(200).end();
      });
      return;
    }
    if (req.method === 'DELETE') {
      bucket.delete(key);
      res.writeHead(204).end();
      return;
    }
    const found = bucket.get(key);
    if (!found) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, {
      'content-type': found.contentType,
      'content-length': String(found.bytes.length),
      'content-disposition': url.searchParams.get('response-content-disposition') ?? '',
    });
    res.end(req.method === 'HEAD' ? undefined : found.bytes);
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  app = createApp({
    db,
    corsOrigin: ORIGIN,
    version: 'test',
    clock: () => NOW,
    libraryStorage: new S3CompatibleLibraryStorage({
      endpoint: baseUrl,
      bucket: 'lib-bucket',
      region: 'auto',
      accessKeyId: 'AKID',
      secretAccessKey: 'secret',
    }),
  });
});
beforeEach(async () => {
  bucket.clear();
  await db.delete(staffActions);
  await db.delete(courseMaterials);
  await db.delete(users);
});
afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  await pool.end();
});

let n = 0;
async function person(role: 'admin' | 'student') {
  n += 1;
  const [user] = await db
    .insert(users)
    .values({
      googleSub: `flow-${n}`,
      email: `flow${n}@example.com`,
      fullName: 'Flow',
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
        courseIds: [COURSE.id],
      } as never,
    });
  }
  const { token } = await createSession(db, user!.id, 'test', NOW);
  return `ss_session=${token}`;
}

const pdf = Buffer.from(`%PDF-1.7\n${'Lecture content. '.repeat(500)}\n%%EOF\n`);

async function grant(cookie: string, bytes: Buffer, title = 'Thermodynamics: Part 1 / "Notes"') {
  return request(app)
    .post('/api/admin/library/uploads')
    .set('Cookie', cookie)
    .send({
      courseId: COURSE.id,
      title,
      category: 'textbook',
      contentType: 'application/pdf',
      byteSize: bytes.length,
      sha256: createHash('sha256').update(bytes).digest('base64'),
    });
}

/** What the browser does with the grant. */
function browserPut(
  body: { uploadUrl: string; headers: Record<string, string> },
  bytes: Buffer,
  headers?: Record<string, string>,
) {
  return fetch(body.uploadUrl, { method: 'PUT', headers: headers ?? body.headers, body: bytes });
}

describe('a PDF from upload to download', () => {
  it('goes through, and the student gets the same bytes back with a safe file name', async () => {
    const admin = await person('admin');
    const granted = await grant(admin, pdf);
    expect(granted.status).toBe(201);
    expect((await browserPut(granted.body, pdf)).status).toBe(200);
    const done = await request(app)
      .post(`/api/admin/library/${granted.body.materialId}/complete`)
      .set('Cookie', admin)
      .send({});
    expect(done.status).toBe(200);

    const student = await person('student');
    const list = await request(app)
      .get('/api/student/library')
      .query({ courseId: COURSE.id })
      .set('Cookie', student);
    expect(list.body.materials).toHaveLength(1);
    const link = await request(app)
      .get(`/api/student/library/${granted.body.materialId}/link`)
      .set('Cookie', student);
    expect(link.status).toBe(200);
    const downloaded = await fetch(link.body.url);
    expect(downloaded.status).toBe(200);
    expect(Buffer.from(await downloaded.arrayBuffer()).equals(pdf)).toBe(true);
    const disposition = downloaded.headers.get('content-disposition') ?? '';
    expect(disposition).toBe('inline; filename="Thermodynamics Part 1 Notes.pdf"');
  });

  it('throws away a PDF whose bytes were swapped after the link was issued', async () => {
    const admin = await person('admin');
    const granted = await grant(admin, pdf);
    const swapped = Buffer.from(pdf);
    swapped[20] = swapped[20]! ^ 1;
    await browserPut(granted.body, swapped);
    const done = await request(app)
      .post(`/api/admin/library/${granted.body.materialId}/complete`)
      .set('Cookie', admin)
      .send({});
    expect(done.status).toBe(422);
    expect(bucket.size).toBe(0);
    expect(await db.select().from(courseMaterials)).toHaveLength(0);
  });

  it('throws away a PDF that was uploaded under another content type', async () => {
    const admin = await person('admin');
    const granted = await grant(admin, pdf);
    await browserPut(granted.body, pdf, { 'Content-Type': 'text/html' });
    const done = await request(app)
      .post(`/api/admin/library/${granted.body.materialId}/complete`)
      .set('Cookie', admin)
      .send({});
    expect(done.status).toBe(422);
    expect(bucket.size).toBe(0);
  });

  it('refuses to finish before the file arrives, then finishes once it has', async () => {
    const admin = await person('admin');
    const granted = await grant(admin, pdf);
    const early = await request(app)
      .post(`/api/admin/library/${granted.body.materialId}/complete`)
      .set('Cookie', admin)
      .send({});
    expect(early.status).toBe(409);
    await browserPut(granted.body, pdf);
    const later = await request(app)
      .post(`/api/admin/library/${granted.body.materialId}/complete`)
      .set('Cookie', admin)
      .send({});
    expect(later.status).toBe(200);
  });

  it('deletes the stored file when the PDF is removed', async () => {
    const admin = await person('admin');
    const granted = await grant(admin, pdf);
    await browserPut(granted.body, pdf);
    await request(app)
      .post(`/api/admin/library/${granted.body.materialId}/complete`)
      .set('Cookie', admin)
      .send({});
    expect(bucket.size).toBe(1);
    const removed = await request(app)
      .delete(`/api/admin/library/${granted.body.materialId}`)
      .set('Cookie', admin);
    expect(removed.status).toBe(200);
    expect(bucket.size).toBe(0);
  });
});

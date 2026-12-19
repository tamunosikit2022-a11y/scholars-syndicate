import { createHash, randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { MAX_AI_ATTEMPTS, processNoteQueue } from '../src/ai/note-processor';
import {
  AiBadOutputError,
  AiProviderError,
  AiRateLimitedError,
  type NoteAiProvider,
  type NoteAiResult,
  type NoteContext,
  type NoteImage,
} from '../src/ai/types';
import { aiUsageDaily, classNotes, users } from '../src/db/schema';
import type {
  NoteObjectStorage,
  NoteUploadPolicy,
  NoteUploadRequest,
} from '../src/storage/note-objects';
import { createTestDb } from './helpers';

const MINUTE = 60 * 1000;
const START = new Date('2026-12-01T10:00:00.000Z');
const COURSE_ID = 'eng-201-1';
const GOOD: NoteAiResult = {
  verdict: 'notes',
  cleanedNotes: 'Newton second law: F = m a\n- force in newtons',
  explanation: 'The lecture shows that force equals mass times acceleration.',
};

const { db, pool } = createTestDb();
afterAll(async () => {
  await pool.end();
});

class FakeStorage implements NoteObjectStorage {
  objects = new Map<string, Buffer>();
  failReads = false;
  reads = 0;
  createUploadPolicy(_i: NoteUploadRequest, now: Date): NoteUploadPolicy {
    return { uploadUrl: 'http://x', fields: {}, expiresAt: now };
  }
  async verifyUploadedObject() {
    return true;
  }
  createReadUrl() {
    return 'http://x';
  }
  async readObject(key: string) {
    this.reads += 1;
    if (this.failReads) throw new Error('boom');
    const found = this.objects.get(key);
    if (!found) throw new Error('missing');
    return found;
  }
  async deleteObject() {}
}

type Step = NoteAiResult | Error;
class FakeProvider implements NoteAiProvider {
  calls: { image: NoteImage; context: NoteContext }[] = [];
  constructor(
    readonly name: string,
    public script: Step[] = [],
    readonly maxImageBytes = 8 * 1024 * 1024,
    readonly model = `${name}-model`,
    private readonly onCall?: () => Promise<void>,
  ) {}
  async analyse(image: NoteImage, context: NoteContext) {
    this.calls.push({ image, context });
    await this.onCall?.();
    const step = this.script.length > 1 ? this.script.shift() : this.script[0];
    if (step === undefined) return GOOD;
    if (step instanceof Error) throw step;
    return step;
  }
}

let storage: FakeStorage;
let now: Date;
let userId: string;

beforeEach(async () => {
  await db.delete(users); // notes and usage go with them / are cleared below
  await db.delete(aiUsageDaily);
  storage = new FakeStorage();
  now = START;
  const [user] = await db
    .insert(users)
    .values({
      googleSub: `sub-${randomUUID()}`,
      email: `${randomUUID()}@gmail.com`,
      fullName: 'Ada',
    })
    .returning({ id: users.id });
  userId = user!.id;
});

async function seedNote(overrides: Partial<typeof classNotes.$inferInsert> = {}, bytes?: Buffer) {
  const data = bytes ?? Buffer.from(`photo-${randomUUID()}`);
  const id = randomUUID();
  const objectKey = `class-notes/${userId}/${id}/original`;
  storage.objects.set(objectKey, data);
  await db.insert(classNotes).values({
    id,
    contributorId: userId,
    courseId: COURSE_ID,
    lectureDate: '2026-11-20',
    topic: 'Newton laws',
    objectKey,
    contentType: 'image/jpeg',
    byteSize: data.length,
    sha256: createHash('sha256').update(data).digest('base64'),
    status: 'awaiting_ai',
    aiConsentAt: new Date(START),
    uploadExpiresAt: new Date(START.getTime() + MINUTE),
    createdAt: new Date(now.getTime() - MINUTE),
    ...overrides,
  });
  return id;
}

async function note(id: string) {
  const [row] = await db.select().from(classNotes).where(eq(classNotes.id, id));
  return row!;
}

function run(providers: NoteAiProvider[], extra: { dailyLimit?: number; batchSize?: number } = {}) {
  return processNoteQueue({
    db,
    storage,
    providers,
    clock: () => now,
    dailyLimit: extra.dailyLimit ?? 100,
    batchSize: extra.batchSize ?? 5,
  });
}

describe('AI note processing', () => {
  it('does not send notes to a provider until the contributor has consented', async () => {
    const id = await seedNote({ aiConsentAt: null });
    const provider = new FakeProvider('groq', [GOOD]);
    expect(await run([provider])).toMatchObject({ claimed: 0 });
    expect(provider.calls).toHaveLength(0);
    expect((await note(id)).status).toBe('awaiting_ai');
  });

  it('turns an uploaded photo into cleaned notes waiting for a teacher, never approved', async () => {
    const id = await seedNote();
    const provider = new FakeProvider('groq', [GOOD]);
    const summary = await run([provider]);
    expect(summary).toMatchObject({ claimed: 1, readyForReview: 1 });
    const row = await note(id);
    expect(row.status).toBe('awaiting_review');
    expect(row.cleanedNotes).toBe(GOOD.cleanedNotes);
    expect(row.explanation).toBe(GOOD.explanation);
    expect(row.aiProvider).toBe('groq');
    expect(row.aiModel).toBe('groq-model');
    expect(row.aiProcessedAt).not.toBeNull();
    expect(row.aiNextAttemptAt).toBeNull();
    expect(row.aiLastError).toBeNull();
    expect(row.pointsAwarded).toBe(0); // points only after a teacher approves
  });

  it('sends the real photo bytes and the course context to the provider', async () => {
    const bytes = Buffer.from('the-real-photo');
    await seedNote({ topic: 'Friction' }, bytes);
    const provider = new FakeProvider('groq', [GOOD]);
    await run([provider]);
    expect(provider.calls).toHaveLength(1);
    expect(provider.calls[0]!.image.bytes.equals(bytes)).toBe(true);
    expect(provider.calls[0]!.image.contentType).toBe('image/jpeg');
    expect(provider.calls[0]!.context).toMatchObject({
      courseCode: 'ENG 201.1',
      topic: 'Friction',
    });
  });

  it('rejects an unreadable or non-notes photo, keeping no AI text', async () => {
    const blurry = await seedNote();
    const meme = await seedNote({}, Buffer.from('meme'));
    const provider = new FakeProvider('groq', [
      { verdict: 'unreadable', cleanedNotes: '', explanation: '' },
      { verdict: 'not_lecture_notes', cleanedNotes: '', explanation: '' },
    ]);
    const summary = await run([provider]);
    expect(summary.rejected).toBe(2);
    const rows = [await note(blurry), await note(meme)];
    expect(rows.map((r) => r.status)).toEqual(['rejected', 'rejected']);
    expect(rows.map((r) => r.reviewNote).sort()).toEqual(['ai:not_lecture_notes', 'ai:unreadable']);
    expect(rows.every((r) => r.cleanedNotes === null && r.explanation === null)).toBe(true);
  });

  it('keeps a note and retries later after a provider failure, with growing delays', async () => {
    const id = await seedNote();
    const provider = new FakeProvider('groq', [new AiProviderError('ai_server_error', true)]);
    expect(await run([provider])).toMatchObject({ claimed: 1, retryLater: 1 });
    let row = await note(id);
    expect(row.status).toBe('awaiting_ai');
    expect(row.aiAttempts).toBe(1);
    expect(row.aiLastError).toBe('ai_server_error');
    expect(row.aiNextAttemptAt!.getTime()).toBe(START.getTime() + 5 * MINUTE);

    now = new Date(START.getTime() + 4 * MINUTE); // too early
    expect((await run([provider])).claimed).toBe(0);

    now = new Date(START.getTime() + 6 * MINUTE);
    await run([provider]);
    row = await note(id);
    expect(row.aiAttempts).toBe(2);
    expect(row.aiNextAttemptAt!.getTime()).toBe(now.getTime() + 15 * MINUTE);
  });

  it('treats malformed model output as a failed attempt, never as notes', async () => {
    const id = await seedNote();
    const provider = new FakeProvider('groq', [new AiBadOutputError('output_contains_link')]);
    await run([provider]);
    const row = await note(id);
    expect(row.status).toBe('awaiting_ai');
    expect(row.cleanedNotes).toBeNull();
    expect(row.aiLastError).toBe('output_contains_link');
  });

  it('gives the attempt back when a provider says slow down', async () => {
    const id = await seedNote();
    const provider = new FakeProvider('groq', [new AiRateLimitedError(20 * MINUTE)]);
    expect(await run([provider])).toMatchObject({ claimed: 1, deferred: 1 });
    const row = await note(id);
    expect(row.aiAttempts).toBe(0);
    expect(row.status).toBe('awaiting_ai');
    expect(row.aiLastError).toBe('ai_rate_limited');
    expect(row.aiNextAttemptAt!.getTime()).toBe(START.getTime() + 20 * MINUTE);
  });

  it('falls back to the second provider and records which one answered', async () => {
    const id = await seedNote();
    const first = new FakeProvider('groq', [new AiRateLimitedError(MINUTE)]);
    const second = new FakeProvider('gemini', [GOOD]);
    expect(await run([first, second])).toMatchObject({ readyForReview: 1 });
    expect((await note(id)).aiProvider).toBe('gemini');
    expect(first.calls).toHaveLength(1);
    expect(second.calls).toHaveLength(1);
    const usage = await db.select().from(aiUsageDaily);
    expect(usage.map((u) => `${u.provider}:${u.calls}`).sort()).toEqual(['gemini:1', 'groq:1']);
  });

  it('skips a provider whose image limit is smaller than the photo', async () => {
    const id = await seedNote({}, Buffer.alloc(2000, 7));
    const small = new FakeProvider('groq', [GOOD], 1000);
    const big = new FakeProvider('gemini', [GOOD]);
    await run([small, big]);
    expect(small.calls).toHaveLength(0);
    expect((await note(id)).aiProvider).toBe('gemini');
  });

  it('parks (keeps, never deletes) a photo no provider can take', async () => {
    const id = await seedNote({}, Buffer.alloc(2000, 7));
    expect(await run([new FakeProvider('groq', [GOOD], 1000)])).toMatchObject({ parked: 1 });
    const row = await note(id);
    expect(row.status).toBe('awaiting_ai');
    expect(row.aiLastError).toBe('image_too_large_for_providers');
    expect((await run([new FakeProvider('groq', [GOOD], 1000)])).claimed).toBe(0);
  });

  it('stops at the daily cap and resumes after midnight UTC without losing the note', async () => {
    const a = await seedNote();
    const b = await seedNote({}, Buffer.from('second'));
    const provider = new FakeProvider('groq', [GOOD]);
    const summary = await run([provider], { dailyLimit: 1, batchSize: 5 });
    expect(summary).toMatchObject({ claimed: 2, readyForReview: 1, deferred: 1 });
    expect(provider.calls).toHaveLength(1);
    const waiting = [await note(a), await note(b)].find((r) => r.status === 'awaiting_ai')!;
    expect(waiting.aiAttempts).toBe(0); // the cap is not the note's fault
    expect(waiting.aiNextAttemptAt!.toISOString()).toBe('2026-12-02T00:00:00.000Z');

    now = new Date('2026-12-02T00:01:00.000Z');
    expect(await run([provider], { dailyLimit: 1 })).toMatchObject({ readyForReview: 1 });
    expect(provider.calls).toHaveLength(2);
  });

  it('counts every attempt against the cap, including failures', async () => {
    await seedNote();
    const provider = new FakeProvider('groq', [new AiProviderError('ai_server_error', true)]);
    await run([provider], { dailyLimit: 100 });
    const [usage] = await db.select().from(aiUsageDaily);
    expect(usage).toMatchObject({ provider: 'groq', calls: 1, day: '2026-12-01' });
  });

  it('parks a note after the maximum number of real attempts', async () => {
    const id = await seedNote();
    const provider = new FakeProvider('groq', [new AiProviderError('ai_server_error', true)]);
    for (let i = 0; i < MAX_AI_ATTEMPTS; i += 1) {
      now = new Date(now.getTime() + 10 * 60 * MINUTE);
      await run([provider]);
    }
    const row = await note(id);
    expect(row.aiAttempts).toBe(MAX_AI_ATTEMPTS);
    expect(row.status).toBe('awaiting_ai'); // kept for a person to requeue, not deleted
    expect(row.aiNextAttemptAt).toBeNull();
    now = new Date(now.getTime() + 24 * 60 * MINUTE);
    expect((await run([provider])).claimed).toBe(0);
    expect(provider.calls).toHaveLength(MAX_AI_ATTEMPTS);
  });

  it('does not process the same note twice when two workers run at once', async () => {
    await seedNote();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const provider = new FakeProvider('groq', [GOOD], 8 * 1024 * 1024, 'm', () => gate);
    const first = run([provider]);
    await new Promise((resolve) => setTimeout(resolve, 150));
    const second = await run([provider]); // arrives while the first still holds the lease
    expect(second.claimed).toBe(0);
    release();
    await first;
    expect(provider.calls).toHaveLength(1);
  });

  it('leaves a claimed note alone until its lease expires, then retries it (crash recovery)', async () => {
    const id = await seedNote({
      aiAttempts: 1,
      aiNextAttemptAt: new Date(START.getTime() + 10 * MINUTE),
    });
    const provider = new FakeProvider('groq', [GOOD]);
    expect((await run([provider])).claimed).toBe(0);
    now = new Date(START.getTime() + 11 * MINUTE);
    expect(await run([provider])).toMatchObject({ readyForReview: 1 });
    expect((await note(id)).aiAttempts).toBe(2);
  });

  it('ignores notes that are not waiting for AI', async () => {
    const approved = await seedNote({ status: 'approved' }, Buffer.from('a'));
    const review = await seedNote({ status: 'awaiting_review' }, Buffer.from('b'));
    const pending = await seedNote({ status: 'upload_pending' }, Buffer.from('c'));
    const provider = new FakeProvider('groq', [GOOD]);
    expect((await run([provider])).claimed).toBe(0);
    expect((await note(approved)).status).toBe('approved');
    expect((await note(review)).status).toBe('awaiting_review');
    expect((await note(pending)).status).toBe('upload_pending');
  });

  it('retries when storage cannot be read, without calling any provider', async () => {
    const id = await seedNote();
    storage.failReads = true;
    const provider = new FakeProvider('groq', [GOOD]);
    expect(await run([provider])).toMatchObject({ retryLater: 1 });
    expect(provider.calls).toHaveLength(0);
    expect((await note(id)).aiLastError).toBe('storage_read_failed');
  });

  it('refuses a stored photo that is not the photo the student uploaded', async () => {
    const id = await seedNote();
    const key = (await note(id)).objectKey;
    storage.objects.set(key, Buffer.from('tampered'));
    const provider = new FakeProvider('groq', [GOOD]);
    expect(await run([provider])).toMatchObject({ failed: 1 });
    expect(provider.calls).toHaveLength(0);
    const row = await note(id);
    expect(row.status).toBe('failed');
    expect(row.aiLastError).toBe('integrity_mismatch');
  });

  it('parks a note whose course is no longer in the catalogue', async () => {
    const id = await seedNote({ courseId: 'no-such-course' });
    expect(await run([new FakeProvider('groq', [GOOD])])).toMatchObject({ parked: 1 });
    expect((await note(id)).aiLastError).toBe('course_not_found');
  });

  it('does nothing when no provider is configured', async () => {
    const id = await seedNote();
    expect((await run([])).claimed).toBe(0);
    expect((await note(id)).aiAttempts).toBe(0);
  });

  it('survives the student deleting the note while the AI is working', async () => {
    const id = await seedNote();
    const provider = new FakeProvider('groq', [GOOD], 8 * 1024 * 1024, 'm', async () => {
      await db.delete(classNotes).where(eq(classNotes.id, id));
    });
    await expect(run([provider])).resolves.toMatchObject({ claimed: 1 });
    const rows = await db.select().from(classNotes).where(eq(classNotes.id, id));
    expect(rows).toHaveLength(0);
  });

  it('one bad note does not stop the rest of the batch', async () => {
    const bad = await seedNote({ courseId: 'no-such-course' });
    const good = await seedNote({}, Buffer.from('good'));
    await run([new FakeProvider('groq', [GOOD])]);
    expect((await note(bad)).status).toBe('awaiting_ai');
    expect((await note(good)).status).toBe('awaiting_review');
  });
});

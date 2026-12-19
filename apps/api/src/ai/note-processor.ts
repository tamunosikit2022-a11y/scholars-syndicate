import { createHash } from 'node:crypto';
import { and, asc, eq, inArray, isNotNull, isNull, lt, lte, or, sql } from 'drizzle-orm';
import { MAX_CLASS_NOTE_BYTES, uniportCatalogue } from '@scholars/shared';
import type { Db } from '../db/client';
import { classNotes } from '../db/schema';
import type { NoteObjectStorage } from '../storage/note-objects';
import { msUntilNextUtcDay, reserveAiCall } from './usage';
import {
  AiBadOutputError,
  AiProviderError,
  AiRateLimitedError,
  NOTE_IMAGE_TYPES,
  type NoteAiProvider,
  type NoteAiResult,
  type NoteImageType,
} from './types';

/** A note that fails this many real attempts is parked (kept, not deleted) until someone requeues it. */
export const MAX_AI_ATTEMPTS = 5;
const LEASE_MS = 10 * 60 * 1000;
const MINUTE = 60 * 1000;
const RETRY_DELAYS_MS = [5, 15, 45, 135, 405].map((minutes) => minutes * MINUTE);
const MIN_DEFER_MS = MINUTE;

export interface NoteProcessorDeps {
  db: Db;
  storage: NoteObjectStorage;
  /** In priority order: the first that works wins; the next is a fallback. */
  providers: NoteAiProvider[];
  clock: () => Date;
  /** Calls allowed per provider per UTC day (protects free quotas). */
  dailyLimit: number;
  /** Notes handled per run. */
  batchSize: number;
  /** Pause between notes, to stay under free-tier requests-per-minute. */
  pauseMs?: number;
}

export interface ProcessSummary {
  claimed: number;
  readyForReview: number;
  rejected: number;
  retryLater: number;
  deferred: number;
  parked: number;
  failed: number;
}

type ClaimedNote = typeof classNotes.$inferSelect;

function courseById(courseId: string) {
  return (
    uniportCatalogue.courseOfferings
      .flatMap((offering) => offering.courses)
      .find((course) => course.id === courseId) ?? null
  );
}

function isImageType(value: string): value is NoteImageType {
  return (NOTE_IMAGE_TYPES as readonly string[]).includes(value);
}

async function claimDueNotes(db: Db, now: Date, batchSize: number): Promise<ClaimedNote[]> {
  return db.transaction(async (tx) => {
    const due = await tx
      .select({ id: classNotes.id })
      .from(classNotes)
      .where(
        and(
          eq(classNotes.status, 'awaiting_ai'),
          isNotNull(classNotes.aiConsentAt),
          lt(classNotes.aiAttempts, MAX_AI_ATTEMPTS),
          or(isNull(classNotes.aiNextAttemptAt), lte(classNotes.aiNextAttemptAt, now)),
        ),
      )
      .orderBy(asc(classNotes.createdAt))
      .limit(batchSize)
      .for('update', { skipLocked: true });
    if (due.length === 0) return [];
    return tx
      .update(classNotes)
      .set({
        aiAttempts: sql`${classNotes.aiAttempts} + 1`,
        aiNextAttemptAt: new Date(now.getTime() + LEASE_MS),
        updatedAt: now,
      })
      .where(
        and(
          inArray(
            classNotes.id,
            due.map((row) => row.id),
          ),
          eq(classNotes.status, 'awaiting_ai'),
        ),
      )
      .returning();
  });
}

type ProviderOutcome =
  | { kind: 'ok'; provider: NoteAiProvider; result: NoteAiResult }
  | { kind: 'deferred'; retryAfterMs: number }
  | { kind: 'failed'; code: string };

async function runProviders(
  deps: NoteProcessorDeps,
  note: ClaimedNote,
  bytes: Buffer,
  contentType: NoteImageType,
  course: { code: string; title: string },
): Promise<ProviderOutcome> {
  let soonestRetryMs: number | null = null;
  let lastCode: string | null = null;
  const remember = (ms: number) => {
    soonestRetryMs = soonestRetryMs === null ? ms : Math.min(soonestRetryMs, ms);
  };

  for (const provider of deps.providers) {
    if (bytes.length > provider.maxImageBytes) continue;
    const reserved = await reserveAiCall(deps.db, provider.name, deps.clock(), deps.dailyLimit);
    if (!reserved) {
      remember(msUntilNextUtcDay(deps.clock()));
      continue;
    }
    try {
      const result = await provider.analyse(
        { bytes, contentType },
        { courseCode: course.code, courseTitle: course.title, topic: note.topic },
      );
      return { kind: 'ok', provider, result };
    } catch (error) {
      if (error instanceof AiRateLimitedError) remember(error.retryAfterMs);
      else if (error instanceof AiProviderError || error instanceof AiBadOutputError) {
        lastCode = error.code;
      } else lastCode = 'ai_unexpected_error';
    }
  }
  if (lastCode !== null) return { kind: 'failed', code: lastCode };
  if (soonestRetryMs !== null) return { kind: 'deferred', retryAfterMs: soonestRetryMs };
  return { kind: 'failed', code: 'image_too_large_for_providers' };
}

async function processNote(deps: NoteProcessorDeps, note: ClaimedNote, summary: ProcessSummary) {
  const stillWaiting = and(eq(classNotes.id, note.id), eq(classNotes.status, 'awaiting_ai'));

  const retryLater = async (code: string) => {
    const now = deps.clock();
    if (note.aiAttempts >= MAX_AI_ATTEMPTS) {
      await deps.db
        .update(classNotes)
        .set({ aiNextAttemptAt: null, aiLastError: code, updatedAt: now })
        .where(stillWaiting);
      summary.parked += 1;
      return;
    }
    const delay = RETRY_DELAYS_MS[note.aiAttempts - 1] ?? RETRY_DELAYS_MS.at(-1) ?? MINUTE;
    await deps.db
      .update(classNotes)
      .set({ aiNextAttemptAt: new Date(now.getTime() + delay), aiLastError: code, updatedAt: now })
      .where(stillWaiting);
    summary.retryLater += 1;
  };
  const parkNow = async (code: string) => {
    await deps.db
      .update(classNotes)
      .set({
        aiAttempts: MAX_AI_ATTEMPTS,
        aiNextAttemptAt: null,
        aiLastError: code,
        updatedAt: deps.clock(),
      })
      .where(stillWaiting);
    summary.parked += 1;
  };

  const course = courseById(note.courseId);
  if (!course || !isImageType(note.contentType)) {
    await parkNow(course ? 'unsupported_image_type' : 'course_not_found');
    return;
  }

  let bytes: Buffer;
  try {
    bytes = await deps.storage.readObject(note.objectKey, MAX_CLASS_NOTE_BYTES);
  } catch {
    await retryLater('storage_read_failed');
    return;
  }
  const digest = createHash('sha256').update(bytes).digest('base64');
  if (digest !== note.sha256 || bytes.length !== note.byteSize) {
    // The stored file is not the file the student uploaded. Housekeeping removes 'failed' notes and their object.
    await deps.db
      .update(classNotes)
      .set({ status: 'failed', aiLastError: 'integrity_mismatch', updatedAt: deps.clock() })
      .where(stillWaiting);
    summary.failed += 1;
    return;
  }

  const outcome = await runProviders(deps, note, bytes, note.contentType, course);
  const now = deps.clock();

  if (outcome.kind === 'deferred') {
    // Not this note's fault: give the attempt back and wait for the provider (or tomorrow's quota).
    await deps.db
      .update(classNotes)
      .set({
        aiAttempts: sql`greatest(${classNotes.aiAttempts} - 1, 0)`,
        aiNextAttemptAt: new Date(now.getTime() + Math.max(outcome.retryAfterMs, MIN_DEFER_MS)),
        aiLastError: 'ai_rate_limited',
        updatedAt: now,
      })
      .where(stillWaiting);
    summary.deferred += 1;
    return;
  }
  if (outcome.kind === 'failed') {
    if (outcome.code === 'image_too_large_for_providers') await parkNow(outcome.code);
    else await retryLater(outcome.code);
    return;
  }

  const { provider, result } = outcome;
  const common = {
    aiProvider: provider.name,
    aiModel: provider.model,
    aiProcessedAt: now,
    aiNextAttemptAt: null,
    aiLastError: null,
    updatedAt: now,
  };
  if (result.verdict === 'notes') {
    // The AI never approves. A teacher must review before any student can see the text.
    await deps.db
      .update(classNotes)
      .set({
        ...common,
        status: 'awaiting_review',
        cleanedNotes: result.cleanedNotes,
        explanation: result.explanation,
      })
      .where(stillWaiting);
    summary.readyForReview += 1;
  } else {
    await deps.db
      .update(classNotes)
      .set({ ...common, status: 'rejected', reviewNote: `ai:${result.verdict}` })
      .where(stillWaiting);
    summary.rejected += 1;
  }
}

/** Handles one batch of notes waiting for AI. Safe to run from several servers at once. */
export async function processNoteQueue(deps: NoteProcessorDeps): Promise<ProcessSummary> {
  const summary: ProcessSummary = {
    claimed: 0,
    readyForReview: 0,
    rejected: 0,
    retryLater: 0,
    deferred: 0,
    parked: 0,
    failed: 0,
  };
  if (deps.providers.length === 0) return summary;
  const notes = await claimDueNotes(deps.db, deps.clock(), deps.batchSize);
  summary.claimed = notes.length;
  for (const [index, note] of notes.entries()) {
    try {
      await processNote(deps, note, summary);
    } catch (error) {
      // Leave the lease in place: the note is retried when it expires. Log a code only, never note content.
      console.error('AI note processing error:', error instanceof Error ? error.name : 'unknown');
    }
    if (deps.pauseMs && index < notes.length - 1) {
      await new Promise((resolve) => setTimeout(resolve, deps.pauseMs));
    }
  }
  return summary;
}

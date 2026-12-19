import { and, eq, lte, or } from 'drizzle-orm';
import type { Db } from '../db/client';
import { classNotes } from '../db/schema';
import type { NoteObjectStorage } from './note-objects';

/** Deletes abandoned or failed private uploads and their metadata; safe to retry after a partial failure. */
export async function cleanupExpiredNoteUploads(
  db: Db,
  storage: NoteObjectStorage | undefined,
  now: Date,
  batchSize = 100,
): Promise<number> {
  if (!storage) return 0;
  const candidates = await db
    .select({ id: classNotes.id })
    .from(classNotes)
    .where(
      or(
        eq(classNotes.status, 'failed'),
        and(eq(classNotes.status, 'upload_pending'), lte(classNotes.uploadExpiresAt, now)),
      ),
    )
    .limit(batchSize);
  let removed = 0;
  for (const candidate of candidates) {
    const cleaned = await db.transaction(async (tx) => {
      const [current] = await tx
        .select({ id: classNotes.id, objectKey: classNotes.objectKey })
        .from(classNotes)
        .where(
          and(
            eq(classNotes.id, candidate.id),
            or(
              eq(classNotes.status, 'failed'),
              and(eq(classNotes.status, 'upload_pending'), lte(classNotes.uploadExpiresAt, now)),
            ),
          ),
        )
        .for('update');
      if (!current) return false;
      await storage.deleteObject(current.objectKey);
      await tx.delete(classNotes).where(eq(classNotes.id, current.id));
      return true;
    });
    if (cleaned) removed += 1;
  }
  return removed;
}

import 'dotenv/config';
import { createApp } from './app';
import { createGoogleVerifier } from './auth/google';
import { purgeDueDeletions } from './auth/deletion';
import { deleteExpiredSessions } from './auth/sessions';
import { loadConfig } from './config';
import { createDb } from './db/client';
import { VERSION } from './version';
import { S3CompatibleNoteStorage } from './storage/note-objects';
import { S3CompatibleLibraryStorage } from './storage/library-objects';
import { cleanupExpiredLibraryUploads } from './routes/course-library';
import { cleanupExpiredNoteUploads } from './storage/note-cleanup';
import { createNoteAiProviders } from './ai/providers';
import { processNoteQueue } from './ai/note-processor';

const config = loadConfig();
const { db, pool } = createDb(config.DATABASE_URL);
const verifyGoogleToken = config.GOOGLE_CLIENT_ID
  ? createGoogleVerifier(config.GOOGLE_CLIENT_ID)
  : undefined;
const noteStorage =
  config.NOTE_STORAGE_ENDPOINT &&
  config.NOTE_STORAGE_BUCKET &&
  config.NOTE_STORAGE_REGION &&
  config.NOTE_STORAGE_ACCESS_KEY_ID &&
  config.NOTE_STORAGE_SECRET_ACCESS_KEY
    ? new S3CompatibleNoteStorage({
        endpoint: config.NOTE_STORAGE_ENDPOINT,
        bucket: config.NOTE_STORAGE_BUCKET,
        region: config.NOTE_STORAGE_REGION,
        accessKeyId: config.NOTE_STORAGE_ACCESS_KEY_ID,
        secretAccessKey: config.NOTE_STORAGE_SECRET_ACCESS_KEY,
      })
    : undefined;
const libraryStorage =
  config.LIBRARY_STORAGE_ENDPOINT &&
  config.LIBRARY_STORAGE_BUCKET &&
  config.LIBRARY_STORAGE_REGION &&
  config.LIBRARY_STORAGE_ACCESS_KEY_ID &&
  config.LIBRARY_STORAGE_SECRET_ACCESS_KEY
    ? new S3CompatibleLibraryStorage({
        endpoint: config.LIBRARY_STORAGE_ENDPOINT,
        bucket: config.LIBRARY_STORAGE_BUCKET,
        region: config.LIBRARY_STORAGE_REGION,
        accessKeyId: config.LIBRARY_STORAGE_ACCESS_KEY_ID,
        secretAccessKey: config.LIBRARY_STORAGE_SECRET_ACCESS_KEY,
      })
    : undefined;
const app = createApp({
  db,
  corsOrigin: config.CORS_ORIGIN,
  version: VERSION,
  verifyGoogleToken,
  googleClientId: config.GOOGLE_CLIENT_ID,
  noteStorage,
  libraryStorage,
  isProduction: config.NODE_ENV === 'production',
  trustProxy: config.TRUST_PROXY,
});

// Housekeeping, at start and then every 6 hours: remove sessions that can never be used again, and
// permanently erase accounts whose deletion grace period is over (counts only; never names or emails).
const SIX_HOURS = 6 * 60 * 60 * 1000;
function housekeeping() {
  deleteExpiredSessions(db, new Date())
    .then((n) => {
      if (n > 0) console.log(`🧹 Removed ${n} expired session(s)`);
    })
    .catch((err: unknown) =>
      console.error('Session clean-up failed:', err instanceof Error ? err.message : err),
    );
  cleanupExpiredNoteUploads(db, noteStorage, new Date())
    .then((n) => {
      if (n > 0) console.log(`🧹 Removed ${n} expired note upload(s)`);
    })
    .catch((err: unknown) =>
      console.error('Note upload clean-up failed:', err instanceof Error ? err.message : err),
    );
  cleanupExpiredLibraryUploads(db, libraryStorage, new Date())
    .then((n) => {
      if (n > 0) console.log(`🧹 Removed ${n} unfinished library upload(s)`);
    })
    .catch((err: unknown) =>
      console.error('Library upload clean-up failed:', err instanceof Error ? err.message : err),
    );
  purgeDueDeletions(db, new Date(), 100, noteStorage)
    .then((n) => {
      if (n > 0)
        console.log(`🗑️ Permanently erased ${n} account(s) after the deletion grace period`);
    })
    .catch((err: unknown) =>
      console.error('Account purge failed:', err instanceof Error ? err.message : err),
    );
}
housekeeping();
setInterval(housekeeping, SIX_HOURS).unref();

// AI note processing: every minute, a few notes at a time (never overlapping), so free quotas are respected.
const aiProviders = noteStorage ? createNoteAiProviders(config) : [];
let aiRunning = false;
function runNoteAi() {
  if (aiRunning || !noteStorage || aiProviders.length === 0) return;
  aiRunning = true;
  processNoteQueue({
    db,
    storage: noteStorage,
    providers: aiProviders,
    clock: () => new Date(),
    dailyLimit: config.AI_DAILY_LIMIT_PER_PROVIDER,
    batchSize: config.AI_BATCH_SIZE,
    pauseMs: 4000,
  })
    .then((summary) => {
      if (summary.claimed > 0) console.log('🤖 Note AI run:', JSON.stringify(summary));
    })
    .catch((err: unknown) =>
      console.error('Note AI run failed:', err instanceof Error ? err.name : 'unknown'),
    )
    .finally(() => {
      aiRunning = false;
    });
}
if (aiProviders.length > 0) setInterval(runNoteAi, 60 * 1000).unref();

const server = app.listen(config.PORT, () => {
  console.log(
    `🚀 API v${VERSION} listening on http://localhost:${config.PORT} (${config.NODE_ENV})`,
  );
  console.log(
    aiProviders.length > 0
      ? `🤖 Note AI: ON (${aiProviders.map((p) => `${p.name}/${p.model}`).join(' → ')})`
      : '🤖 Note AI: OFF (set AI_PROVIDERS and its keys in apps/api/.env to switch it on)',
  );
  console.log(
    libraryStorage
      ? '📚 Course library: ON'
      : '📚 Course library: OFF (set all LIBRARY_STORAGE_* values in apps/api/.env to switch it on)',
  );
  console.log(
    verifyGoogleToken
      ? '🔐 Google sign-in: ON'
      : '🔐 Google sign-in: OFF (set GOOGLE_CLIENT_ID in apps/api/.env to switch it on)',
  );
});

function shutdown(signal: string) {
  console.log(`${signal} received — shutting down…`);
  server.close(() => {
    void pool.end().finally(() => process.exit(0));
  });
  setTimeout(() => process.exit(1), 10_000).unref(); // do not hang forever
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

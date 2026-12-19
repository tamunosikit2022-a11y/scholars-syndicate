import cors from 'cors';
import express, { type ErrorRequestHandler, type RequestHandler } from 'express';
import helmet from 'helmet';
import { rateLimit, ipKeyGenerator } from 'express-rate-limit';
import { sameOriginGuard, sessionLoader } from './auth/middleware';
import type { GoogleTokenVerifier } from './auth/google';
import type { Db } from './db/client';
import { authRouter } from './routes/auth';
import { meRouter } from './routes/me';
import { adminRouter, teacherRouter } from './routes/staff';
import { adminQuestionPacksRouter, teacherQuestionsRouter } from './routes/questions';
import { healthRouter } from './routes/health';
import { catalogueRouter } from './routes/catalogue';
import { studentCbtRouter } from './routes/cbt';
import {
  adminClassNotesRouter,
  studentClassNotesRouter,
  teacherClassNotesRouter,
} from './routes/class-notes';
import { adminCourseLibraryRouter, studentCourseLibraryRouter } from './routes/course-library';
import type { LibraryObjectStorage } from './storage/library-objects';
import type { NoteObjectStorage } from './storage/note-objects';

export interface AppDeps {
  db: Db;
  corsOrigin: string;
  version: string;
  /** Omit until Google sign-in is configured. */
  verifyGoogleToken?: GoogleTokenVerifier;
  /** Google client id handed to the website for the sign-in button. */
  googleClientId?: string;
  /** Omit until private, S3-compatible student upload storage is configured. */
  noteStorage?: NoteObjectStorage;
  /** Omit until private storage for the course library (PDFs) is configured. */
  libraryStorage?: LibraryObjectStorage;
  /** Injected in tests so time can be controlled. */
  clock?: () => Date;
  isProduction?: boolean;
  /** Number of proxies in front of the API (so rate limits see the real visitor IP). */
  trustProxy?: number;
  /** Sign-in attempts allowed per visitor IP. Generous, because a whole school can share one IP. */
  authRateLimit?: { windowMs: number; limit: number };
  /** Overrides for the general limits below (tests use tiny ones). */
  rateLimits?: Partial<RateLimits>;
}

interface Window {
  windowMs: number;
  limit: number;
}
export interface RateLimits {
  /** Every request to /api from one IP. A safety net only: a whole school can share one IP. */
  ip: Window;
  /** Every request from one signed-in person, wherever they connect from. */
  user: Window;
  /** Expensive or destructive actions (export my data, delete my account, sign out everywhere). */
  sensitive: Window;
  /** Signed upload grants (the media itself goes directly to private object storage). */
  noteUploads: Window;
  /** Upload grants for course library PDFs (admins only; a bulk upload asks for one per file). */
  libraryUploads: Window;
}
const TEN_MINUTES = 10 * 60 * 1000;
export const DEFAULT_RATE_LIMITS: RateLimits = {
  ip: { windowMs: TEN_MINUTES, limit: 10_000 },
  user: { windowMs: TEN_MINUTES, limit: 1_000 },
  sensitive: { windowMs: TEN_MINUTES, limit: 30 },
  noteUploads: { windowMs: TEN_MINUTES, limit: 5 },
  libraryUploads: { windowMs: TEN_MINUTES, limit: 60 },
};

const notFound: RequestHandler = (_req, res) => {
  res.status(404).json({ error: 'not_found' });
};

const errorHandler: ErrorRequestHandler = (err: unknown, _req, res, next) => {
  if (res.headersSent) return next(err);
  const type =
    typeof err === 'object' && err !== null ? (err as { type?: string }).type : undefined;
  if (type === 'entity.parse.failed') {
    res.status(400).json({ error: 'invalid_json' });
    return;
  }
  if (type === 'entity.too.large') {
    res.status(413).json({ error: 'payload_too_large' });
    return;
  }
  console.error('Unhandled error:', err);
  res.status(500).json({ error: 'internal_error' }); // never leak details to clients
};

/** Builds the Express app. Takes its dependencies as arguments so tests can inject their own. */
export function createApp(deps: AppDeps) {
  const app = express();
  const origins = deps.corsOrigin.split(',').map((o) => o.trim());
  const clock = deps.clock ?? (() => new Date());
  const isProduction = deps.isProduction ?? false;

  const limits: RateLimits = { ...DEFAULT_RATE_LIMITS, ...deps.rateLimits };
  const limiter = (window: Window, options: Parameters<typeof rateLimit>[0] = {}) =>
    rateLimit({
      windowMs: window.windowMs,
      limit: window.limit,
      standardHeaders: 'draft-7',
      legacyHeaders: false,
      handler: (_req, res) => {
        res.status(429).json({ error: 'too_many_requests' });
      },
      ...options,
    });
  // Limits that follow the signed-in person (not their IP), so one busy school connection is not locked
  // out by a single student, and a stolen account cannot hammer the server from many places.
  const perPerson = (req: express.Request) => req.auth?.user.id ?? ipKeyGenerator(req.ip ?? '');
  const onlySignedIn = (req: express.Request) => !req.auth;

  app.set('trust proxy', deps.trustProxy ?? 0);
  app.use(helmet());
  app.use(cors({ origin: origins, credentials: true }));
  // First line of defence, before any body is read or the database is touched.
  app.use('/api', limiter(limits.ip));
  app.use(express.json({ limit: '100kb' }));
  app.use(sameOriginGuard(origins));
  app.use(sessionLoader({ db: deps.db, clock, isProduction }));
  app.use('/api', limiter(limits.user, { skip: onlySignedIn, keyGenerator: perPerson }));
  for (const path of ['/api/me/export', '/api/me/delete', '/api/auth/logout-all']) {
    app.use(path, limiter(limits.sensitive, { skip: onlySignedIn, keyGenerator: perPerson }));
  }
  app.use(
    '/api/student/missed-class-notes/uploads',
    limiter(limits.noteUploads, { skip: onlySignedIn, keyGenerator: perPerson }),
  );

  app.use(
    '/api/admin/library/uploads',
    limiter(limits.libraryUploads, { skip: onlySignedIn, keyGenerator: perPerson }),
  );

  app.use('/api/health', healthRouter({ db: deps.db, version: deps.version }));
  app.use('/api/catalogue', catalogueRouter());
  app.use('/api/student/cbt', studentCbtRouter(deps.db, clock));
  app.use(
    '/api/student/missed-class-notes',
    studentClassNotesRouter({ db: deps.db, clock, storage: deps.noteStorage }),
  );
  app.use(
    '/api/student/library',
    studentCourseLibraryRouter({ db: deps.db, clock, storage: deps.libraryStorage }),
  );
  app.use(
    '/api/auth',
    authRouter({
      db: deps.db,
      clock,
      isProduction,
      verifyGoogleToken: deps.verifyGoogleToken,
      googleClientId: deps.googleClientId,
      rateLimit: deps.authRateLimit ?? { windowMs: 10 * 60 * 1000, limit: 100 },
    }),
  );

  app.use('/api/me', meRouter({ db: deps.db, clock, isProduction }));
  app.use('/api/teacher', teacherRouter());
  app.use('/api/admin', adminRouter());
  app.use('/api/teacher/questions', teacherQuestionsRouter({ db: deps.db, clock }));
  app.use(
    '/api/teacher/notes',
    teacherClassNotesRouter({ db: deps.db, clock, storage: deps.noteStorage }),
  );
  app.use(
    '/api/admin/library',
    adminCourseLibraryRouter({ db: deps.db, clock, storage: deps.libraryStorage }),
  );
  app.use('/api/admin/class-notes', adminClassNotesRouter({ db: deps.db, clock }));
  app.use('/api/admin/question-packs', adminQuestionPacksRouter({ db: deps.db, clock }));

  app.use(notFound);
  app.use(errorHandler);
  return app;
}

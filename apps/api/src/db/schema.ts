import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';
import {
  ACCOUNT_STATUSES,
  DISPLAY_NAME_MAX,
  DISPLAY_NAME_MIN,
  LEVELS,
  LIBRARY_CATEGORIES,
  MAX_LIBRARY_PDF_BYTES,
  ONBOARDING_MAX_STAGE,
  EXAM_TYPES,
  QUALITY_LEVELS,
  QUESTION_EXAMS,
  QUESTION_ORIGINS,
  QUESTION_RIGHTS,
  QUESTION_STATUSES,
  ROLES,
  STAFF_ACTIONS,
  STAFF_TARGET_TYPES,
  STUDY_TIMES,
  type ExamPlan,
  type UniversityAcademicProfile,
} from '@scholars/shared';

/**
 * The database structure lives HERE, in code. Every change becomes a migration file in
 * apps/api/drizzle/, so the whole database can always be rebuilt from scratch.
 */

/** Small key/value table for app-level facts (proves migrations ran; handy later). */
export const appInfo = pgTable('app_info', {
  key: text('key').primaryKey(),
  value: text('value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

// ───────────────────────── accounts (Feature 1) ─────────────────────────

export const userRole = pgEnum('user_role', ROLES);
export const userLevel = pgEnum('user_level', LEVELS);
export const accountStatus = pgEnum('account_status', ACCOUNT_STATUSES);
export const journeyExamType = pgEnum('journey_exam_type', EXAM_TYPES);
export const journeyStudyTime = pgEnum('journey_study_time', STUDY_TIMES);
export const journeyQualityLevel = pgEnum('journey_quality_level', QUALITY_LEVELS);

const timestamptz = (name: string) => timestamp(name, { withTimezone: true });

/** One row per person. Sign-in is with Google, so there is no password column to protect. */
export const users = pgTable(
  'users',
  {
    id: uuid('id').primaryKey().defaultRandom(),

    // From Google
    googleSub: text('google_sub').notNull().unique(), // Google's permanent id for this person
    email: text('email').notNull().unique(), // always stored lower-case (see check below)
    emailVerified: boolean('email_verified').notNull().default(false),
    fullName: text('full_name').notNull(),
    avatarUrl: text('avatar_url'),

    // Stage 1 of onboarding
    displayName: text('display_name'), // shown publicly (leaderboards); the real name stays private
    dateOfBirth: date('date_of_birth', { mode: 'string' }), // never shown publicly
    level: userLevel('level'),
    termsAcceptedAt: timestamptz('terms_accepted_at'),
    termsVersion: text('terms_version'),
    // Set when an under-18 student confirmed that a parent or guardian knows and allows it.
    guardianConsentAt: timestamptz('guardian_consent_at'),

    onboardingStage: integer('onboarding_stage').notNull().default(0),
    status: accountStatus('status').notNull().default('active'),
    // Set when the person asked to delete their account. The account is erased for good once the
    // grace period (DELETION_GRACE_DAYS) has passed; signing in again before then clears it.
    // Any future public feature (leaderboards, profiles…) must hide rows where this is not null.
    deletionRequestedAt: timestamptz('deletion_requested_at'),

    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at')
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
    lastLoginAt: timestamptz('last_login_at'),
  },
  (t) => [
    check('users_email_lowercase', sql`${t.email} = lower(${t.email})`),
    check(
      'users_display_name_length',
      sql`${t.displayName} is null or char_length(${t.displayName}) between ${sql.raw(String(DISPLAY_NAME_MIN))} and ${sql.raw(String(DISPLAY_NAME_MAX))}`,
    ),
    check(
      'users_onboarding_stage_range',
      sql`${t.onboardingStage} between 0 and ${sql.raw(String(ONBOARDING_MAX_STAGE))}`,
    ),
    check(
      'users_date_of_birth_sane',
      sql`${t.dateOfBirth} is null or ${t.dateOfBirth} >= date '1900-01-01'`,
    ),
    index('users_deletion_requested_at_idx').on(t.deletionRequestedAt), // the purge job stays fast
  ],
);

/**
 * The ONLY thing kept after an account is erased, and only when the account was suspended at that moment:
 * a one-way scramble of the Google id (no name, no email), so deleting and re-registering cannot be used
 * to escape a suspension. Mention this in the Privacy text when the lawyer reviews it.
 */
export const blockedIdentities = pgTable('blocked_identities', {
  googleSubHash: text('google_sub_hash').primaryKey(),
  blockedAt: timestamptz('blocked_at').notNull().defaultNow(),
});

/** Which roles each person holds. One login can be a student AND a mentor, for example. */
export const userRoles = pgTable(
  'user_roles',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    role: userRole('role').notNull(),
    grantedAt: timestamptz('granted_at').notNull().defaultNow(),
    // Who approved it (null = self-service, e.g. the student role at sign-up). Kept if that admin leaves.
    grantedBy: uuid('granted_by').references(() => users.id, { onDelete: 'set null' }),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.role] }),
    index('user_roles_role_idx').on(t.role), // "list all teachers" stays fast
  ],
);

// ───────────────────────── sign-in sessions (Feature 1, step 2) ─────────────────────────

/**
 * One row per signed-in device. The browser holds a random code; we store only its SHA-256 scramble,
 * so a leaked database cannot be used to sign in as anyone. Deleting a row signs that device out.
 */
export const sessions = pgTable(
  'sessions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    tokenHash: text('token_hash').notNull().unique(),
    userAgent: text('user_agent'), // browser/device label only; we deliberately do not store IP addresses
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    lastSeenAt: timestamptz('last_seen_at').notNull().defaultNow(),
    expiresAt: timestamptz('expires_at').notNull(), // idle expiry: slides forward each time it is used
    absoluteExpiresAt: timestamptz('absolute_expires_at').notNull(), // hard limit: never moves
  },
  (t) => [
    index('sessions_user_id_idx').on(t.userId), // "sign out everywhere" stays fast
    index('sessions_expires_at_idx').on(t.expiresAt), // clean-up of expired sessions stays fast
    check('sessions_expiry_order', sql`${t.expiresAt} <= ${t.absoluteExpiresAt}`),
  ],
);

// ───────────────────────── student journey (Feature 1, step 4b) ─────────────────────────

/** Private learning preferences. This table is only read and written through the signed-in /me API. */
export const studentJourney = pgTable(
  'student_journey',
  {
    userId: uuid('user_id')
      .primaryKey()
      .references(() => users.id, { onDelete: 'cascade' }),
    state: text('state'),
    schoolName: text('school_name'),
    exams: jsonb('exams').$type<ExamPlan[]>().notNull().default([]),
    subjects: text('subjects').array().notNull().default([]),
    courseInterest: text('course_interest'),
    universityInterests: text('university_interests').array().notNull().default([]),
    dailyStudyGoalMinutes: smallint('daily_study_goal_minutes'),
    preferredStudyTime: journeyStudyTime('preferred_study_time'),
    qualityLevel: journeyQualityLevel('quality_level').notNull().default('high'),
    completedAt: timestamptz('completed_at'),
    updatedAt: timestamptz('updated_at')
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    check('student_journey_state_length', sql`${t.state} is null or char_length(${t.state}) <= 50`),
    check(
      'student_journey_school_name_length',
      sql`${t.schoolName} is null or char_length(${t.schoolName}) <= 160`,
    ),
    check(
      'student_journey_course_interest_length',
      sql`${t.courseInterest} is null or char_length(${t.courseInterest}) <= 120`,
    ),
    check(
      'student_journey_daily_goal_range',
      sql`${t.dailyStudyGoalMinutes} is null or ${t.dailyStudyGoalMinutes} between 5 and 600`,
    ),
    check('student_journey_subject_count', sql`cardinality(${t.subjects}) <= 20`),
    check('student_journey_university_count', sql`cardinality(${t.universityInterests}) <= 3`),
  ],
);

/** Current academic placement, kept separate from free-text university interests and study goals. */
export const studentUniversityProfiles = pgTable('student_university_profiles', {
  userId: uuid('user_id')
    .primaryKey()
    .references(() => users.id, { onDelete: 'cascade' }),
  profile: jsonb('profile').$type<UniversityAcademicProfile>().notNull(),
  completedAt: timestamptz('completed_at'),
  updatedAt: timestamptz('updated_at')
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

/** Compact private CBT history; stores scores and course labels, not copied question text. */
export const studentCbtAttempts = pgTable(
  'student_cbt_attempts',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: uuid('user_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    courseId: text('course_id').notNull(),
    courseCode: text('course_code').notNull(),
    courseTitle: text('course_title').notNull(),
    score: smallint('score').notNull(),
    total: smallint('total').notNull(),
    percentage: smallint('percentage').notNull(),
    attemptedAt: timestamptz('attempted_at').notNull().defaultNow(),
  },
  (t) => [
    check('student_cbt_attempts_total_range', sql`${t.total} between 1 and 100`),
    check('student_cbt_attempts_score_range', sql`${t.score} between 0 and ${t.total}`),
    check('student_cbt_attempts_percentage_range', sql`${t.percentage} between 0 and 100`),
    index('student_cbt_attempts_user_course_date_idx').on(t.userId, t.courseId, t.attemptedAt),
  ],
);

/** Original student uploads and their separately generated, reviewed learning copies. */
export const classNotes = pgTable(
  'class_notes',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    contributorId: uuid('contributor_id')
      .notNull()
      .references(() => users.id, { onDelete: 'cascade' }),
    courseId: text('course_id').notNull(),
    lectureDate: date('lecture_date', { mode: 'string' }).notNull(),
    topic: text('topic').notNull(),
    objectKey: text('object_key').notNull(),
    contentType: text('content_type').notNull(),
    byteSize: integer('byte_size').notNull(),
    sha256: text('sha256').notNull(),
    cleanedNotes: text('cleaned_notes'),
    explanation: text('explanation'),
    status: text('status').notNull().default('upload_pending'),
    duplicateOf: uuid('duplicate_of').references((): AnyPgColumn => classNotes.id, {
      onDelete: 'set null',
    }),
    reviewedBy: uuid('reviewed_by').references(() => users.id, { onDelete: 'set null' }),
    reviewedAt: timestamptz('reviewed_at'),
    reviewNote: text('review_note'),
    pointsAwarded: smallint('points_awarded').notNull().default(0),
    /** Contributor explicitly agreed that this image may be sent to an external AI processor. */
    aiConsentAt: timestamptz('ai_consent_at'),
    /** AI queue bookkeeping. Attempts are counted when a note is claimed, so a crash cannot loop forever. */
    aiAttempts: smallint('ai_attempts').notNull().default(0),
    /** Null = eligible now. While a worker holds the note this is the lease end; after a failure, the retry time. */
    aiNextAttemptAt: timestamptz('ai_next_attempt_at'),
    /** A short error code only (never provider text, which could echo a student's note). */
    aiLastError: text('ai_last_error'),
    aiProvider: text('ai_provider'),
    aiModel: text('ai_model'),
    aiProcessedAt: timestamptz('ai_processed_at'),
    uploadExpiresAt: timestamptz('upload_expires_at').notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at')
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    uniqueIndex('class_notes_object_key_unique').on(t.objectKey),
    uniqueIndex('class_notes_exact_duplicate_unique').on(t.courseId, t.sha256),
    index('class_notes_course_status_created_idx').on(t.courseId, t.status, t.createdAt),
    index('class_notes_contributor_created_idx').on(t.contributorId, t.createdAt),
    index('class_notes_ai_queue_idx').on(t.status, t.aiNextAttemptAt, t.createdAt),
    check('class_notes_ai_attempts_range', sql`${t.aiAttempts} between 0 and 20`),
    check(
      'class_notes_content_type_valid',
      sql`${t.contentType} in ('image/jpeg', 'image/png', 'image/webp')`,
    ),
    check('class_notes_size_range', sql`${t.byteSize} between 1 and 8388608`),
    check('class_notes_sha256_shape', sql`${t.sha256} ~ '^[A-Za-z0-9+/]{43}=$'`),
    check(
      'class_notes_status_valid',
      sql`${t.status} in ('upload_pending', 'awaiting_ai', 'awaiting_review', 'approved', 'rejected', 'duplicate', 'failed')`,
    ),
    check('class_notes_points_range', sql`${t.pointsAwarded} between 0 and 1`),
  ],
);

/**
 * PDF files (textbooks, handouts, past questions) that an admin adds to a course. The file itself sits in
 * private object storage under `object_key`; students only ever get a short-lived link, after the server
 * has checked that they selected the course. A row is `upload_pending` until the server has read the
 * stored file back and confirmed it is the PDF that was announced.
 */
export const courseMaterials = pgTable(
  'course_materials',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    courseId: text('course_id').notNull(),
    title: text('title').notNull(),
    category: text('category').notNull(),
    objectKey: text('object_key').notNull(),
    contentType: text('content_type').notNull().default('application/pdf'),
    byteSize: integer('byte_size').notNull(),
    sha256: text('sha256').notNull(),
    status: text('status').notNull().default('upload_pending'),
    uploadedBy: uuid('uploaded_by').references(() => users.id, { onDelete: 'set null' }),
    uploadExpiresAt: timestamptz('upload_expires_at').notNull(),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at')
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    uniqueIndex('course_materials_object_key_unique').on(t.objectKey),
    uniqueIndex('course_materials_exact_duplicate_unique').on(t.courseId, t.sha256),
    index('course_materials_course_status_created_idx').on(t.courseId, t.status, t.createdAt),
    check('course_materials_content_type_valid', sql`${t.contentType} = 'application/pdf'`),
    check(
      'course_materials_size_range',
      sql`${t.byteSize} between 1 and ${sql.raw(String(MAX_LIBRARY_PDF_BYTES))}`,
    ),
    check('course_materials_sha256_shape', sql`${t.sha256} ~ '^[A-Za-z0-9+/]{43}=$'`),
    check('course_materials_status_valid', sql`${t.status} in ('upload_pending', 'ready')`),
    check(
      'course_materials_category_valid',
      sql`${t.category} in (${sql.raw(quoted(LIBRARY_CATEGORIES))})`,
    ),
  ],
);

/** Calls made to each free AI provider per UTC day, so a free quota can never be silently overspent. */
export const aiUsageDaily = pgTable(
  'ai_usage_daily',
  {
    day: date('day', { mode: 'string' }).notNull(),
    provider: text('provider').notNull(),
    calls: integer('calls').notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.day, t.provider] }),
    check('ai_usage_daily_calls_nonnegative', sql`${t.calls} >= 0`),
  ],
);

// ---------- question bank review (Feature 2, step 1) ----------

const quoted = (values: readonly string[]) => values.map((value) => `'${value}'`).join(', ');

export interface StoredQuestionOption {
  label: string;
  text: string;
}

/** The wording of a question, kept as a revision each time a teacher edits it. */
export interface QuestionSnapshot {
  stem: string;
  options: StoredQuestionOption[];
  answer: string;
  explanation: string;
  topic: string | null;
  difficulty: number;
}

/** One imported file of questions, and where its permission to use the material stands. */
export const questionPacks = pgTable(
  'question_packs',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    title: text('title').notNull(),
    sourceTitle: text('source_title').notNull(),
    rights: text('rights').notNull(),
    rightsEvidence: text('rights_evidence'),
    importedBy: uuid('imported_by').references(() => users.id, { onDelete: 'set null' }),
    rightsClearedBy: uuid('rights_cleared_by').references(() => users.id, { onDelete: 'set null' }),
    rightsClearedAt: timestamptz('rights_cleared_at'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    check('question_packs_rights_valid', sql`${t.rights} in (${sql.raw(quoted(QUESTION_RIGHTS))})`),
  ],
);

/** One question. Nothing reaches students unless a teacher approved it AND the pack's rights are known. */
export const questions = pgTable(
  'questions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    packId: uuid('pack_id')
      .notNull()
      .references(() => questionPacks.id, { onDelete: 'cascade' }),
    referenceId: text('reference_id').notNull(),
    exam: text('exam').notNull(),
    courseId: text('course_id'),
    origin: text('origin').notNull(),
    year: smallint('year'),
    subject: text('subject').notNull(),
    topic: text('topic'),
    stem: text('stem').notNull(),
    options: jsonb('options').$type<StoredQuestionOption[]>().notNull(),
    answer: text('answer').notNull(),
    explanation: text('explanation').notNull(),
    difficulty: smallint('difficulty').notNull().default(3),
    sourcePage: integer('source_page').notNull(),
    status: text('status').notNull().default('pending'),
    rejectionReason: text('rejection_reason'),
    reviewedBy: uuid('reviewed_by').references(() => users.id, { onDelete: 'set null' }),
    reviewedAt: timestamptz('reviewed_at'),
    // Goes up by one every time a teacher edits the wording; approvals must name the version they read.
    version: integer('version').notNull().default(1),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    updatedAt: timestamptz('updated_at').notNull().defaultNow(),
  },
  (t) => [
    unique('questions_pack_reference_unique').on(t.packId, t.referenceId),
    index('questions_status_idx').on(t.status, t.createdAt),
    index('questions_course_practice_idx').on(t.courseId, t.status, t.createdAt),
    check('questions_exam_valid', sql`${t.exam} in (${sql.raw(quoted(QUESTION_EXAMS))})`),
    check(
      'questions_course_target_valid',
      sql`(${t.exam} = 'university_course' and ${t.courseId} is not null) or (${t.exam} <> 'university_course' and ${t.courseId} is null)`,
    ),
    check('questions_origin_valid', sql`${t.origin} in (${sql.raw(quoted(QUESTION_ORIGINS))})`),
    check('questions_status_valid', sql`${t.status} in (${sql.raw(quoted(QUESTION_STATUSES))})`),
    check('questions_difficulty_range', sql`${t.difficulty} between 1 and 5`),
    check('questions_version_positive', sql`${t.version} >= 1`),
  ],
);

/** Edit history: the wording as it was before each edit. */
export const questionRevisions = pgTable(
  'question_revisions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    questionId: uuid('question_id')
      .notNull()
      .references(() => questions.id, { onDelete: 'cascade' }),
    version: integer('version').notNull(),
    snapshot: jsonb('snapshot').$type<QuestionSnapshot>().notNull(),
    editedBy: uuid('edited_by').references(() => users.id, { onDelete: 'set null' }),
    note: text('note'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [unique('question_revisions_question_version_unique').on(t.questionId, t.version)],
);

// ---------- staff actions log (Step B, step 1) ----------

/**
 * Audit trail: who did what, to what, and when, for every staff action on the question bank.
 * Rows are only ever added, never edited. targetId has no foreign key on purpose, so the record
 * survives even if the pack or question is later erased. If the staff member's account is erased,
 * actorId becomes empty but the record of what happened stays. `detail` holds small facts only
 * (versions, counts, the rejection reason), never the question text or rights evidence.
 */
export const staffActions = pgTable(
  'staff_actions',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    actorId: uuid('actor_id').references(() => users.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    targetType: text('target_type').notNull(),
    targetId: uuid('target_id').notNull(),
    detail: jsonb('detail').$type<Record<string, string | number | null>>().notNull().default({}),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [
    check('staff_actions_action_valid', sql`${t.action} in (${sql.raw(quoted(STAFF_ACTIONS))})`),
    check(
      'staff_actions_target_type_valid',
      sql`${t.targetType} in (${sql.raw(quoted(STAFF_TARGET_TYPES))})`,
    ),
    index('staff_actions_created_at_idx').on(t.createdAt),
    index('staff_actions_target_idx').on(t.targetType, t.targetId),
    index('staff_actions_actor_idx').on(t.actorId),
  ],
);

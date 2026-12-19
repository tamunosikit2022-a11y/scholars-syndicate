import { and, asc, desc, eq, inArray, ne } from 'drizzle-orm';
import { Router } from 'express';
import {
  universityCbtResultSchema,
  universityCbtHistoryResponseSchema,
  universityCbtSubmissionSchema,
  uniportCatalogue,
} from '@scholars/shared';
import { requireRole } from '../auth/middleware';
import type { Db } from '../db/client';
import {
  questionPacks,
  questions,
  studentCbtAttempts,
  studentUniversityProfiles,
} from '../db/schema';

export function studentCbtRouter(db: Db, clock: () => Date = () => new Date()) {
  const router = Router();
  router.use(requireRole('student'));
  router.use((_req, res, next) => {
    res.set('Cache-Control', 'no-store');
    next();
  });

  async function getCourse(courseId: string, userId: string) {
    const course = uniportCatalogue.courseOfferings
      .flatMap((offering) => offering.courses)
      .find((item) => item.id === courseId);
    if (!course) return { kind: 'missing' as const };
    const [saved] = await db
      .select({ profile: studentUniversityProfiles.profile })
      .from(studentUniversityProfiles)
      .where(eq(studentUniversityProfiles.userId, userId))
      .limit(1);
    if (!saved?.profile.courseIds.includes(courseId)) return { kind: 'not_selected' as const };
    return { kind: 'ready' as const, course };
  }

  router.get('/:courseId/history', async (req, res) => {
    const auth = req.auth;
    if (!auth) {
      res.status(401).json({ error: 'not_signed_in' });
      return;
    }
    const courseResult = await getCourse(req.params.courseId, auth.user.id);
    if (courseResult.kind === 'missing') {
      res.status(404).json({ error: 'course_not_found' });
      return;
    }
    if (courseResult.kind === 'not_selected') {
      res.status(403).json({ error: 'course_not_selected' });
      return;
    }
    const rows = await db
      .select()
      .from(studentCbtAttempts)
      .where(
        and(
          eq(studentCbtAttempts.userId, auth.user.id),
          eq(studentCbtAttempts.courseId, req.params.courseId),
        ),
      )
      .orderBy(desc(studentCbtAttempts.attemptedAt))
      .limit(20);
    res.json(
      universityCbtHistoryResponseSchema.parse({
        attempts: rows.map((row) => ({ ...row, attemptedAt: row.attemptedAt.toISOString() })),
      }),
    );
  });

  router.get('/:courseId', async (req, res) => {
    const auth = req.auth;
    if (!auth) {
      res.status(401).json({ error: 'not_signed_in' });
      return;
    }
    const courseResult = await getCourse(req.params.courseId, auth.user.id);
    if (courseResult.kind === 'missing') {
      res.status(404).json({ error: 'course_not_found' });
      return;
    }
    if (courseResult.kind === 'not_selected') {
      res.status(403).json({ error: 'course_not_selected' });
      return;
    }

    const rows = await db
      .select({
        id: questions.id,
        version: questions.version,
        origin: questions.origin,
        year: questions.year,
        sourceTitle: questionPacks.sourceTitle,
        sourcePage: questions.sourcePage,
        topic: questions.topic,
        stem: questions.stem,
        options: questions.options,
      })
      .from(questions)
      .innerJoin(questionPacks, eq(questions.packId, questionPacks.id))
      .where(
        and(
          eq(questions.courseId, req.params.courseId),
          eq(questions.exam, 'university_course'),
          eq(questions.status, 'approved'),
          ne(questionPacks.rights, 'unknown'),
        ),
      )
      .orderBy(asc(questions.createdAt), asc(questions.id))
      .limit(100);

    res.json({
      courseId: req.params.courseId,
      courseCode: courseResult.course.code,
      courseTitle: courseResult.course.title,
      questions: rows,
    });
  });

  router.post('/:courseId/submit', async (req, res) => {
    const auth = req.auth;
    if (!auth) {
      res.status(401).json({ error: 'not_signed_in' });
      return;
    }
    const courseResult = await getCourse(req.params.courseId, auth.user.id);
    if (courseResult.kind === 'missing') {
      res.status(404).json({ error: 'course_not_found' });
      return;
    }
    if (courseResult.kind === 'not_selected') {
      res.status(403).json({ error: 'course_not_selected' });
      return;
    }
    const parsed = universityCbtSubmissionSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'invalid_submission' });
      return;
    }

    const submissions = parsed.data.submissions;
    const ids = submissions.map(({ questionId }) => questionId);
    const rows = await db
      .select({
        id: questions.id,
        version: questions.version,
        origin: questions.origin,
        year: questions.year,
        sourceTitle: questionPacks.sourceTitle,
        sourcePage: questions.sourcePage,
        topic: questions.topic,
        stem: questions.stem,
        options: questions.options,
        answer: questions.answer,
        explanation: questions.explanation,
      })
      .from(questions)
      .innerJoin(questionPacks, eq(questions.packId, questionPacks.id))
      .where(
        and(
          inArray(questions.id, ids),
          eq(questions.courseId, req.params.courseId),
          eq(questions.exam, 'university_course'),
          eq(questions.status, 'approved'),
          ne(questionPacks.rights, 'unknown'),
        ),
      );
    if (rows.length !== submissions.length) {
      res.status(400).json({ error: 'questions_unavailable' });
      return;
    }
    const byId = new Map(rows.map((row) => [row.id, row]));
    if (
      submissions.some(
        (submission) => byId.get(submission.questionId)?.version !== submission.version,
      )
    ) {
      res.status(409).json({ error: 'questions_changed' });
      return;
    }

    const answers = submissions.map((submission) => {
      const question = byId.get(submission.questionId);
      if (!question) throw new Error('Validated question missing from result set');
      return {
        questionId: question.id,
        origin: question.origin,
        year: question.year,
        sourceTitle: question.sourceTitle,
        sourcePage: question.sourcePage,
        topic: question.topic,
        stem: question.stem,
        options: question.options,
        selectedAnswer: submission.answer,
        correctAnswer: question.answer,
        explanation: question.explanation,
        isCorrect: submission.answer === question.answer,
      };
    });
    const score = answers.filter((answer) => answer.isCorrect).length;
    const total = answers.length;
    await db.insert(studentCbtAttempts).values({
      userId: auth.user.id,
      courseId: req.params.courseId,
      courseCode: courseResult.course.code,
      courseTitle: courseResult.course.title,
      score,
      total,
      percentage: Math.round((score / total) * 100),
      attemptedAt: clock(),
    });
    res.json(
      universityCbtResultSchema.parse({
        courseId: req.params.courseId,
        score,
        total,
        percentage: Math.round((score / total) * 100),
        answers,
      }),
    );
  });

  return router;
}

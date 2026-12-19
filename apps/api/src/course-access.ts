import { eq } from 'drizzle-orm';
import { uniportCatalogue } from '@scholars/shared';
import type { Db } from './db/client';
import { studentUniversityProfiles } from './db/schema';

/** Every course in the catalogue, with the offering (level/semester) it is taught in. */
export function courseEntries() {
  return uniportCatalogue.courseOfferings.flatMap((offering) =>
    offering.courses.map((course) => ({ course, offering })),
  );
}

export function courseById(courseId: string) {
  return courseEntries().find(({ course }) => course.id === courseId)?.course ?? null;
}

/**
 * Course IDs belong to catalogue offerings, but shared/general courses can
 * occur under several departments. Match the course number within the same
 * level and semester so those notes have one audience across those offerings.
 */
export function sharedCourseIds(courseId: string): string[] {
  const entry = courseEntries().find(({ course }) => course.id === courseId);
  if (!entry) return [];
  const normalizeCode = (code: string) =>
    code
      .toUpperCase()
      .replace(/\s+/g, '')
      .replace(/\.\d+$/, '');
  const courseCode = normalizeCode(entry.course.code);
  return courseEntries()
    .filter(
      ({ course, offering }) =>
        normalizeCode(course.code) === courseCode &&
        offering.level === entry.offering.level &&
        offering.semester === entry.offering.semester,
    )
    .map(({ course }) => course.id);
}

/** Whether this student picked the course (or its shared twin in another department) in their profile. */
export async function selectedCourse(db: Db, courseId: string, userId: string) {
  const course = courseById(courseId);
  if (!course) return { kind: 'missing' as const };
  const courseIds = sharedCourseIds(courseId);
  const [saved] = await db
    .select({ profile: studentUniversityProfiles.profile })
    .from(studentUniversityProfiles)
    .where(eq(studentUniversityProfiles.userId, userId))
    .limit(1);
  if (!saved?.profile.courseIds.some((selectedId) => courseIds.includes(selectedId))) {
    return { kind: 'not_selected' as const };
  }
  return { kind: 'ready' as const, course, courseIds };
}

import { useEffect, useRef, useState } from 'react';
import { uniportCatalogue, type UniversityAcademicProfile } from '@scholars/shared';
import type { PublicUser } from '@scholars/shared';
import { getUniversityProfile } from './api';
import { UniversitySetupWizard } from './UniversitySetupWizard';
import { UniversityCbt } from './UniversityCbt';
import { MissedClassNotes } from './MissedClassNotes';
import { CourseLibrary } from './CourseLibrary';

type ProfileState =
  | { kind: 'loading' }
  | { kind: 'error' }
  | { kind: 'ready'; profile: UniversityAcademicProfile | null };

function profileDescription(profile: UniversityAcademicProfile | null): string {
  if (!profile) return 'Finish setup to add your faculty, department and courses.';
  const department = uniportCatalogue.faculties[0]?.departments.find(
    (item) => item.id === profile.departmentId,
  );
  const parts = [
    profile.facultyId === 'engineering' ? 'Faculty of Engineering' : null,
    department?.name,
    profile.level ? `${profile.level} level` : null,
    profile.semester === 'first'
      ? 'First semester'
      : profile.semester === 'second'
        ? 'Second semester'
        : null,
    profile.academicSession,
  ].filter(Boolean);
  return parts.join(' · ') || 'Complete your academic profile.';
}

function selectedCourses(profile: UniversityAcademicProfile | null) {
  if (!profile) return [];
  return uniportCatalogue.courseOfferings
    .filter(
      (offering) =>
        (offering.departmentId === profile.departmentId || offering.departmentId === null) &&
        (offering.programmeOption === null ||
          offering.programmeOption === profile.programmeOption) &&
        (offering.academicSession === null ||
          offering.academicSession === profile.academicSession) &&
        offering.level === profile.level &&
        offering.semester === profile.semester,
    )
    .flatMap((offering) => offering.courses)
    .filter((course) => profile.courseIds.includes(course.id));
}

function coursesForProfile(state: ProfileState) {
  return selectedCourses(state.kind === 'ready' ? state.profile : null);
}

export function UniversityDashboard({ user }: { user: PublicUser }) {
  const [state, setState] = useState<ProfileState>({ kind: 'loading' });
  const [editing, setEditing] = useState(false);
  const [cbtCourseId, setCbtCourseId] = useState<string | null>(null);
  const [libraryCourseId, setLibraryCourseId] = useState<string | null>(null);
  const [notesMode, setNotesMode] = useState<'library' | 'contribute' | null>(null);
  const previousCbtCourseId = useRef<string | null>(null);
  const previousLibraryCourseId = useRef<string | null>(null);
  const previousNotesMode = useRef(notesMode);

  useEffect(() => {
    if (editing) return;
    const controller = new AbortController();
    getUniversityProfile(controller.signal).then(
      ({ profile }) => setState({ kind: 'ready', profile }),
      () => {
        if (!controller.signal.aborted) setState({ kind: 'error' });
      },
    );
    return () => controller.abort();
  }, [editing]);

  useEffect(() => {
    if (previousCbtCourseId.current && !cbtCourseId) {
      document.getElementById('university-courses-title')?.focus();
    }
    previousCbtCourseId.current = cbtCourseId;
  }, [cbtCourseId]);

  useEffect(() => {
    if (previousLibraryCourseId.current && !libraryCourseId) {
      document.getElementById('university-courses-title')?.focus();
    }
    previousLibraryCourseId.current = libraryCourseId;
  }, [libraryCourseId]);

  useEffect(() => {
    if (previousNotesMode.current && !notesMode) {
      document.getElementById('university-home-title')?.focus();
    }
    previousNotesMode.current = notesMode;
  }, [notesMode]);

  if (editing) return <UniversitySetupWizard onComplete={() => setEditing(false)} />;
  if (cbtCourseId) {
    return <UniversityCbt courseId={cbtCourseId} onBack={() => setCbtCourseId(null)} />;
  }
  const libraryCourse = libraryCourseId
    ? coursesForProfile(state).find((course) => course.id === libraryCourseId)
    : undefined;
  if (libraryCourse) {
    return <CourseLibrary course={libraryCourse} onBack={() => setLibraryCourseId(null)} />;
  }
  if (notesMode) {
    return (
      <MissedClassNotes
        courses={coursesForProfile(state)}
        initialMode={notesMode}
        onBack={() => setNotesMode(null)}
      />
    );
  }

  const profile = state.kind === 'ready' ? state.profile : null;
  const courses = selectedCourses(profile);

  return (
    <section className="home university-home" aria-labelledby="university-home-title">
      <div className="hero">
        <h1 className="hero-brand">
          <span>Scholars Syndicate</span>
        </h1>
      </div>
      <div className="home-body">
        <h2 id="university-home-title">University dashboard</h2>
        <p className="meta">Your courses, practice and class notes.</p>
        <section className="university-summary" aria-label="Your university">
          <p className="eyebrow">Your university</p>
          <h3>University of Port Harcourt</h3>
          <p>
            {state.kind === 'loading'
              ? 'Loading your academic profile…'
              : profileDescription(profile)}
          </p>
          {state.kind === 'error' && (
            <p className="hint" role="alert">
              Your profile could not be loaded.
            </p>
          )}
          <button className="btn-secondary" type="button" onClick={() => setEditing(true)}>
            {profile ? 'Edit selection' : 'Set up university profile'}
          </button>
        </section>

        <h3>Study tools</h3>
        <ul className="university-tools">
          <li className="card">
            <h4 id="university-courses-title" tabIndex={-1}>
              My courses
            </h4>
            {courses.length ? (
              <ul className="university-course-list">
                {courses.map((course) => (
                  <li key={course.id}>
                    <span>
                      {course.code} · {course.title}
                    </span>
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => setCbtCourseId(course.id)}
                    >
                      Practice
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => setLibraryCourseId(course.id)}
                    >
                      Library
                    </button>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="meta">No courses selected yet.</p>
            )}
            <p className="meta">
              Course materials and lecture notes will be grouped by class date and topic.
            </p>
          </li>
          <li className="card">
            <h4>CBT practice</h4>
            <p className="meta">
              Open a course and choose Practice. Only reviewed, rights-cleared question sets appear.
            </p>
          </li>
          <li className="card">
            <h4>Missed-class notes</h4>
            <p className="meta">Find reviewed class notes shared by students who attended.</p>
            <button type="button" onClick={() => setNotesMode('library')}>
              Find class notes
            </button>
          </li>
          <li className="card">
            <h4>Contribute notes</h4>
            <p className="meta">Share the original notes from a class you attended.</p>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setNotesMode('contribute')}
            >
              Share class notes
            </button>
          </li>
        </ul>
        <p className="meta">Welcome, {user.displayName ?? user.fullName}.</p>
      </div>
    </section>
  );
}

import { useEffect, useMemo, useState, type FormEvent, type ReactNode } from 'react';
import {
  uniportCatalogue,
  universityAcademicProfileSchema,
  type UniversityAcademicProfile,
} from '@scholars/shared';
import {
  ApiError,
  completeUniversitySetup,
  getUniversityProfile,
  saveUniversityProfile,
} from './api';
import { useAuth } from './auth';
import { messageForError } from './messages';

const LEVEL_OPTIONS = [100, 200, 300, 400] as const;
const SEMESTERS = [
  { id: 'first', label: 'First semester' },
  { id: 'second', label: 'Second semester' },
] as const;

const EMPTY_PROFILE: UniversityAcademicProfile = {
  universityId: null,
  facultyId: null,
  departmentId: null,
  programmeOption: null,
  level: null,
  academicSession: null,
  semester: null,
  courseIds: [],
};

const STEPS = [
  'Choose your university',
  'Choose your faculty',
  'Department and programme',
  'Level and semester',
  'Choose your courses',
] as const;

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="field">
      <span className="field-label">{label}</span>
      {children}
    </div>
  );
}

export function UniversitySetupWizard({ onComplete }: { onComplete?: () => void }) {
  const { recheck } = useAuth();
  const [profile, setProfile] = useState<UniversityAcademicProfile>(EMPTY_PROFILE);
  const [step, setStep] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    getUniversityProfile(controller.signal)
      .then(({ profile: saved }) => {
        if (saved) setProfile(saved);
        setLoaded(true);
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) {
          setError(
            err instanceof ApiError ? messageForError(err.code) : messageForError('network'),
          );
          setLoaded(true);
        }
      });
    return () => controller.abort();
  }, []);

  const department = useMemo(
    () =>
      uniportCatalogue.faculties[0]?.departments.find((item) => item.id === profile.departmentId) ??
      null,
    [profile.departmentId],
  );
  const applicableOfferings = useMemo(
    () =>
      uniportCatalogue.courseOfferings.filter(
        (offering) =>
          (offering.departmentId === profile.departmentId || offering.departmentId === null) &&
          (offering.programmeOption === null ||
            offering.programmeOption === profile.programmeOption) &&
          (offering.academicSession === null ||
            offering.academicSession === profile.academicSession) &&
          offering.level === profile.level &&
          offering.semester === profile.semester,
      ),
    [
      profile.academicSession,
      profile.departmentId,
      profile.level,
      profile.programmeOption,
      profile.semester,
    ],
  );

  function update(patch: Partial<UniversityAcademicProfile>) {
    setError(null);
    setProfile((current) => ({ ...current, ...patch }));
  }

  async function finish() {
    setBusy(true);
    setError(null);
    try {
      await completeUniversitySetup();
      recheck();
      onComplete?.();
    } catch (err) {
      setBusy(false);
      setError(err instanceof ApiError ? messageForError(err.code) : messageForError('network'));
    }
  }

  async function onContinue(event: FormEvent) {
    event.preventDefault();
    setError(null);
    if (step === 2 && !profile.departmentId) {
      setError('Choose your department to continue.');
      return;
    }
    if (
      step === 2 &&
      profile.departmentId === 'mechatronics-engineering' &&
      !profile.programmeOption
    ) {
      setError('Choose your programme option to continue.');
      return;
    }
    if (step === 3 && (!profile.level || !profile.academicSession || !profile.semester)) {
      setError('Choose your level, academic session and semester to continue.');
      return;
    }
    if (
      step === 3 &&
      profile.academicSession &&
      !/^\d{4}\/(?:\d{2}|\d{4})$/.test(profile.academicSession)
    ) {
      setError('Enter the academic session as a year range, for example 2025/26.');
      return;
    }
    if (step === 0) update({ universityId: 'uniport' });
    if (step === 1) update({ facultyId: 'engineering' });
    const nextProfile = {
      ...profile,
      ...(step === 0 ? { universityId: 'uniport' as const } : {}),
      ...(step === 1 ? { facultyId: 'engineering' as const } : {}),
    };
    const parsed = universityAcademicProfileSchema.safeParse(nextProfile);
    if (!parsed.success) {
      setError('Please complete or correct this step.');
      return;
    }
    setBusy(true);
    try {
      const saved = await saveUniversityProfile(parsed.data);
      if (saved.profile) setProfile(saved.profile);
      if (step === STEPS.length - 1) await finish();
      else {
        setStep((value) => value + 1);
        setBusy(false);
      }
    } catch (err) {
      setBusy(false);
      setError(err instanceof ApiError ? messageForError(err.code) : messageForError('network'));
    }
  }

  async function skipForNow() {
    await finish();
  }

  if (!loaded) {
    return (
      <section className="card" aria-busy="true">
        <p className="hint" role="status">
          Loading your university profile…
        </p>
      </section>
    );
  }

  return (
    <section className="card" aria-labelledby="university-setup-title">
      <p className="eyebrow">UniPort · Step {step + 2} of 6</p>
      <h2 id="university-setup-title" tabIndex={-1}>
        {STEPS[step]}
      </h2>
      <progress value={step + 2} max={6} aria-label={`Step ${step + 2} of 6`} />
      <form onSubmit={onContinue} noValidate>
        {step === 0 && (
          <>
            <p className="hint">Search the catalogue or add your university later.</p>
            <label className="choice-card check-row">
              <input
                type="radio"
                checked
                readOnly
                aria-label="University of Port Harcourt selected"
              />
              <span>
                <strong>University of Port Harcourt</strong>
                <br />
                Port Harcourt, Rivers State
              </span>
            </label>
          </>
        )}

        {step === 1 && (
          <>
            <p className="hint">University of Port Harcourt</p>
            <label className="choice-card check-row">
              <input type="radio" checked readOnly aria-label="Faculty of Engineering selected" />
              <span>Faculty of Engineering</span>
            </label>
          </>
        )}

        {step === 2 && (
          <>
            <Field label="Department">
              <select
                aria-label="Department"
                value={profile.departmentId ?? ''}
                required
                onChange={(event) =>
                  update({
                    departmentId: event.target.value as UniversityAcademicProfile['departmentId'],
                    programmeOption: null,
                    courseIds: [],
                  })
                }
              >
                <option value="">Choose a department</option>
                {uniportCatalogue.faculties[0]?.departments.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Programme / option">
              {department?.id === 'mechatronics-engineering' ? (
                <select
                  aria-label="Programme or option"
                  value={profile.programmeOption ?? ''}
                  required
                  onChange={(event) => update({ programmeOption: event.target.value || null })}
                >
                  <option value="">Select if applicable</option>
                  <option value="Mechatronic option">Mechatronic option</option>
                </select>
              ) : (
                <p className="hint">
                  Select a department. Programme options can be added when confirmed by its
                  handbook.
                </p>
              )}
            </Field>
          </>
        )}

        {step === 3 && (
          <>
            <Field label="Level">
              <select
                aria-label="Level"
                value={profile.level ?? ''}
                required
                onChange={(event) =>
                  update({
                    level: event.target.value ? Number(event.target.value) : null,
                    courseIds: [],
                  })
                }
              >
                <option value="">Choose a level</option>
                {LEVEL_OPTIONS.map((level) => (
                  <option key={level} value={level}>
                    {level} level
                  </option>
                ))}
              </select>
            </Field>
            <Field label="Academic session">
              <input
                aria-label="Academic session"
                type="text"
                inputMode="numeric"
                placeholder="For example, 2025/26"
                pattern="[0-9]{4}/([0-9]{2}|[0-9]{4})"
                value={profile.academicSession ?? ''}
                required
                onChange={(event) => update({ academicSession: event.target.value || null })}
              />
            </Field>
            <Field label="Semester">
              <select
                aria-label="Semester"
                value={profile.semester ?? ''}
                required
                onChange={(event) =>
                  update({
                    semester: (event.target.value || null) as UniversityAcademicProfile['semester'],
                    courseIds: [],
                  })
                }
              >
                <option value="">Choose a semester</option>
                {SEMESTERS.map((semester) => (
                  <option key={semester.id} value={semester.id}>
                    {semester.label}
                  </option>
                ))}
              </select>
            </Field>
          </>
        )}

        {step === 4 && (
          <>
            <p className="hint">Pick the courses you are taking. You can update them later.</p>
            {applicableOfferings.length === 0 ? (
              <p className="alert-note">
                A course list is not available for this department, level and semester yet. You can
                continue and add courses later.
              </p>
            ) : (
              <>
                {applicableOfferings.map((offering) => (
                  <section className="catalogue-offering" key={offering.id}>
                    <h3>
                      {offering.reviewState === 'student_reported'
                        ? 'Your reported current course list'
                        : 'Handbook transcription'}
                    </h3>
                    <p className="hint">
                      {offering.reviewState === 'student_reported'
                        ? 'Student-reported, not yet department-verified. Confirm this matches your current allocation.'
                        : 'Handbook draft · confirm against your current course allocation.'}
                    </p>
                    <div className="choice-list">
                      {offering.courses.map((course) => (
                        <label className="choice-card check-row" key={course.id}>
                          <input
                            type="checkbox"
                            checked={profile.courseIds.includes(course.id)}
                            onChange={(event) =>
                              update({
                                courseIds: event.target.checked
                                  ? [...profile.courseIds, course.id]
                                  : profile.courseIds.filter((id) => id !== course.id),
                              })
                            }
                          />
                          <span>
                            {course.code} · {course.title}
                            {course.units === null ? '' : <small> · {course.units} units</small>}
                          </span>
                        </label>
                      ))}
                    </div>
                  </section>
                ))}
              </>
            )}
          </>
        )}

        {error && (
          <p className="alert" role="alert">
            {error}
          </p>
        )}
        <div className="journey-actions">
          {step > 0 && (
            <button
              className="btn-secondary"
              type="button"
              disabled={busy}
              onClick={() => setStep((value) => value - 1)}
            >
              Back
            </button>
          )}
          {step === 0 && (
            <button className="btn-secondary" type="button" disabled={busy} onClick={skipForNow}>
              Skip for now
            </button>
          )}
          <button type="submit" disabled={busy}>
            {busy ? 'Saving…' : step === STEPS.length - 1 ? 'Go to dashboard' : 'Continue'}
          </button>
        </div>
      </form>
    </section>
  );
}

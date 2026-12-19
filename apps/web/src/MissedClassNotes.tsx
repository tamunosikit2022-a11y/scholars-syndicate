import { useEffect, useState, type FormEvent } from 'react';
import type { CatalogueCourse, ClassNoteListResponse } from '@scholars/shared';
import {
  ApiError,
  completeClassNoteUpload,
  getClassNotes,
  listMyClassNoteContributions,
  requestClassNoteUpload,
} from './api';
import { messageForError } from './messages';
import { autoLoadsImages } from './quality';
import { useQuality } from './QualityProvider';

type NoteVersion = 'original' | 'clearer' | 'explanation';
type Contribution = Awaited<
  ReturnType<typeof listMyClassNoteContributions>
>['contributions'][number];
type AvailableNote = ClassNoteListResponse['notes'][number];
type NoteLoadState =
  | { courseId: string; kind: 'ready'; notes: AvailableNote[] }
  | { courseId: string; kind: 'error'; error: string };

const STATUS_LABELS: Record<Contribution['status'], string> = {
  upload_pending: 'Uploading',
  awaiting_ai: 'Waiting for AI processing',
  awaiting_review: 'Waiting for teacher review',
  approved: 'Available to students',
  rejected: 'Needs changes',
  duplicate: 'Duplicate of another note',
  failed: 'Upload needs to be tried again',
};

function checksumBase64(file: File): Promise<string> {
  return file.arrayBuffer().then(async (bytes) => {
    const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    let binary = '';
    digest.forEach((byte) => {
      binary += String.fromCharCode(byte);
    });
    return btoa(binary);
  });
}

async function sendToStorage(url: string, fields: Record<string, string>, file: File) {
  const form = new FormData();
  for (const [name, value] of Object.entries(fields)) form.append(name, value);
  form.append('file', file, 'class-note');
  const response = await fetch(url, { method: 'POST', body: form });
  if (response.status !== 201) throw new Error('storage_upload_failed');
}

export function MissedClassNotes({
  courses,
  initialMode = 'library',
  onBack,
}: {
  courses: CatalogueCourse[];
  initialMode?: 'library' | 'contribute';
  onBack: () => void;
}) {
  const [mode, setMode] = useState<'library' | 'contribute'>(initialMode);
  const [courseId, setCourseId] = useState(courses[0]?.id ?? '');
  const [noteLoadState, setNoteLoadState] = useState<NoteLoadState | null>(null);
  const [contributions, setContributions] = useState<Contribution[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [topic, setTopic] = useState('');
  const [lectureDate, setLectureDate] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [aiProcessingConsent, setAiProcessingConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [activeNote, setActiveNote] = useState<AvailableNote | null>(null);
  const [activeVersion, setActiveVersion] = useState<NoteVersion>('original');
  const { level } = useQuality();
  // On Data saver the original photo is only fetched after the student taps for it.
  const [photoRequestedFor, setPhotoRequestedFor] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    listMyClassNoteContributions(controller.signal).then(
      ({ contributions: rows }) => setContributions(rows),
      () => {
        if (!controller.signal.aborted) setContributions([]);
      },
    );
    return () => controller.abort();
  }, [success]);

  useEffect(() => {
    if (mode !== 'library' || !courseId) return;
    const controller = new AbortController();
    getClassNotes(courseId, controller.signal).then(
      ({ notes: rows }) => setNoteLoadState({ courseId, kind: 'ready', notes: rows }),
      (err: unknown) => {
        if (!controller.signal.aborted) {
          setNoteLoadState({
            courseId,
            kind: 'error',
            error: err instanceof ApiError ? messageForError(err.code) : messageForError('network'),
          });
        }
      },
    );
    return () => controller.abort();
  }, [courseId, mode]);

  async function submitContribution(event: FormEvent) {
    event.preventDefault();
    if (!file || !courseId) {
      setError('Choose a course and a photo of the class notes.');
      return;
    }
    if (!aiProcessingConsent) {
      setError('Confirm that you agree to external AI processing before uploading this photo.');
      return;
    }
    if (
      !['image/jpeg', 'image/png', 'image/webp'].includes(file.type) ||
      file.size > 8 * 1024 * 1024
    ) {
      setError(messageForError('invalid_upload_request'));
      return;
    }
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const grant = await requestClassNoteUpload({
        courseId,
        lectureDate,
        topic,
        aiProcessingConsent: true,
        contentType: file.type as 'image/jpeg' | 'image/png' | 'image/webp',
        byteSize: file.size,
        sha256: await checksumBase64(file),
      });
      if (grant.duplicate) {
        if (grant.available) setMode('library');
        setAiProcessingConsent(false);
        setFile(null);
        setSuccess(
          grant.available
            ? 'This exact image is already in the notes library. It was not uploaded again.'
            : grant.consentRecorded
              ? 'Your consent is recorded for your existing upload. It will be processed if AI processing is enabled.'
              : 'This image was already submitted. Only its original contributor can authorize AI processing.',
        );
        return;
      }
      await sendToStorage(grant.uploadUrl, grant.fields, file);
      const completed = await completeClassNoteUpload(grant.noteId);
      setTopic('');
      setLectureDate('');
      setFile(null);
      setAiProcessingConsent(false);
      setSuccess(
        completed.status === 'awaiting_ai'
          ? 'Your original photo is securely saved. Processing will begin when the AI step is enabled.'
          : `Upload status: ${STATUS_LABELS[completed.status]}.`,
      );
    } catch (err) {
      setError(
        err instanceof ApiError
          ? messageForError(err.code)
          : err instanceof Error && err.message === 'storage_upload_failed'
            ? 'The photo could not be saved. Check your connection and try the upload again.'
            : messageForError('network'),
      );
    } finally {
      setBusy(false);
    }
  }

  const selectedCourse = courses.find((course) => course.id === courseId);
  const currentNotesState = noteLoadState?.courseId === courseId ? noteLoadState : null;
  const notesLoading = mode === 'library' && Boolean(courseId) && !currentNotesState;
  const notes = currentNotesState?.kind === 'ready' ? currentNotesState.notes : [];
  const notesError = currentNotesState?.kind === 'error' ? currentNotesState.error : null;
  const currentActiveNote = activeNote?.courseId === courseId ? activeNote : null;

  return (
    <section className="home university-home" aria-label="Missed-class notes">
      <div className="hero">
        <h1 className="hero-brand">
          <span>Scholars Syndicate</span>
        </h1>
      </div>
      <div className="home-body">
        <section className="card class-notes-screen" aria-labelledby="class-notes-title">
          <button className="btn-secondary" type="button" onClick={onBack}>
            Back to courses
          </button>
          <p className="eyebrow">Separate class-notes space</p>
          <h2 id="class-notes-title" tabIndex={-1}>
            {mode === 'library' ? 'Notes for a class you missed' : 'Share notes from a class'}
          </h2>
          <p className="hint">
            A student who attended shares the original photo. After AI cleaning and review, students
            can choose the original notes, a clearer version, or its separate explanation.
          </p>
          <p className="alert-note" role="note">
            If AI processing is enabled, an external service prepares a clearer copy and a separate
            explanation. Your original stays private until a teacher reviews the result.
          </p>
          <div className="button-row" aria-label="Missed-class notes actions">
            <button
              type="button"
              className={mode === 'library' ? '' : 'btn-secondary'}
              aria-pressed={mode === 'library'}
              onClick={() => {
                setMode('library');
                setError(null);
                setSuccess(null);
              }}
            >
              Find class notes
            </button>
            <button
              type="button"
              className={mode === 'contribute' ? '' : 'btn-secondary'}
              aria-pressed={mode === 'contribute'}
              onClick={() => {
                setMode('contribute');
                setError(null);
                setSuccess(null);
              }}
            >
              Contribute notes
            </button>
          </div>

          {courses.length === 0 ? (
            <p className="alert-note">
              Add a course to your university profile before browsing or sharing class notes.
            </p>
          ) : (
            <div className="field">
              <label htmlFor="class-notes-course">Course</label>
              <select
                id="class-notes-course"
                value={courseId}
                onChange={(event) => setCourseId(event.target.value)}
              >
                {courses.map((course) => (
                  <option value={course.id} key={course.id}>
                    {course.code} · {course.title}
                  </option>
                ))}
              </select>
            </div>
          )}

          {error && (
            <p className="alert" role="alert">
              {error}
            </p>
          )}
          {mode === 'library' && notesError && (
            <p className="alert" role="alert">
              {notesError}
            </p>
          )}
          {success && (
            <p className="status status-ok" role="status">
              {success}
            </p>
          )}

          {mode === 'library' && courses.length > 0 && (
            <>
              {notesLoading && (
                <p className="hint" role="status">
                  Looking for reviewed class notes…
                </p>
              )}
              {!notesLoading && !notesError && notes.length === 0 && (
                <p className="alert-note">
                  No processed and reviewed notes are available for {selectedCourse?.code} yet.
                </p>
              )}
              {notes.length > 0 && (
                <ul className="class-note-list">
                  {notes.map((note) => (
                    <li className="card" key={note.id}>
                      <h3>{note.topic}</h3>
                      <p className="meta">
                        {note.courseCode} · {note.lectureDate}
                      </p>
                      <div className="button-row">
                        <button
                          type="button"
                          className="btn-secondary"
                          onClick={() => {
                            setActiveNote(note);
                            setActiveVersion('original');
                          }}
                        >
                          Original notes
                        </button>
                        <button
                          type="button"
                          className="btn-secondary"
                          onClick={() => {
                            setActiveNote(note);
                            setActiveVersion('clearer');
                          }}
                        >
                          Clearer version
                        </button>
                        <button
                          type="button"
                          className="btn-secondary"
                          onClick={() => {
                            setActiveNote(note);
                            setActiveVersion('explanation');
                          }}
                        >
                          Explanation
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              {currentActiveNote && (
                <section className="account-card class-note-reading" aria-live="polite">
                  <h3>
                    {currentActiveNote.topic} ·{' '}
                    {activeVersion === 'original'
                      ? 'Original notes'
                      : activeVersion === 'clearer'
                        ? 'Clearer version'
                        : 'Separate explanation'}
                  </h3>
                  {activeVersion === 'original' ? (
                    autoLoadsImages(level) || photoRequestedFor === currentActiveNote.id ? (
                      <img
                        src={currentActiveNote.originalUrl}
                        alt={`Original student notes for ${currentActiveNote.topic}`}
                      />
                    ) : (
                      <>
                        <p className="hint">Data saver is on, so the photo has not been loaded.</p>
                        <button
                          type="button"
                          className="btn-outline"
                          onClick={() => setPhotoRequestedFor(currentActiveNote.id)}
                        >
                          Load the original photo
                        </button>
                      </>
                    )
                  ) : (
                    <p className="class-note-text">
                      {activeVersion === 'clearer'
                        ? currentActiveNote.cleanedNotes
                        : currentActiveNote.explanation}
                    </p>
                  )}
                </section>
              )}
            </>
          )}

          {mode === 'contribute' && courses.length > 0 && (
            <>
              <form onSubmit={submitContribution} noValidate>
                <div className="field">
                  <label htmlFor="class-note-date">Date of the class</label>
                  <input
                    id="class-note-date"
                    type="date"
                    required
                    value={lectureDate}
                    onChange={(event) => setLectureDate(event.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="class-note-topic">Lecture topic</label>
                  <input
                    id="class-note-topic"
                    type="text"
                    minLength={3}
                    maxLength={160}
                    required
                    value={topic}
                    onChange={(event) => setTopic(event.target.value)}
                  />
                </div>
                <div className="field">
                  <label htmlFor="class-note-photo">Photo of your handwritten class notes</label>
                  <p className="hint" id="class-note-photo-hint">
                    JPEG, PNG or WebP · maximum 8 MB. The original is kept separate. When enabled,
                    external AI processing prepares a clearer copy and explanation; a teacher must
                    review them before other students can see them.
                  </p>
                  <input
                    id="class-note-photo"
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    capture="environment"
                    aria-describedby="class-note-photo-hint"
                    required
                    onChange={(event) => {
                      setFile(event.target.files?.[0] ?? null);
                      setAiProcessingConsent(false);
                    }}
                  />
                </div>
                <div className="field">
                  <label className="check-row">
                    <input
                      type="checkbox"
                      checked={aiProcessingConsent}
                      aria-describedby="class-note-ai-consent-hint"
                      onChange={(event) => setAiProcessingConsent(event.target.checked)}
                    />
                    I agree to send this photo and its course and topic details to an external AI
                    service for this contribution.
                  </label>
                  <p className="hint" id="class-note-ai-consent-hint">
                    Do not include your name, matric number, or another student’s personal details
                    in the photo.
                  </p>
                </div>
                <button
                  type="submit"
                  disabled={
                    busy || !lectureDate || topic.trim().length < 3 || !file || !aiProcessingConsent
                  }
                >
                  {busy ? 'Uploading securely…' : 'Upload class notes'}
                </button>
              </form>
              <section className="class-contributions" aria-labelledby="class-contributions-title">
                <h3 id="class-contributions-title">Your contributions</h3>
                {contributions.length === 0 ? (
                  <p className="meta">
                    Your upload status and any approved contribution points will appear here.
                  </p>
                ) : (
                  <ul className="class-note-list">
                    {contributions.map((contribution) => (
                      <li className="card" key={contribution.id}>
                        <strong>
                          {contribution.courseCode} · {contribution.topic}
                        </strong>
                        <p className="meta">
                          {contribution.lectureDate} ·{' '}
                          {contribution.aiQueueState === 'paused'
                            ? 'AI processing is paused; an administrator needs to retry it.'
                            : STATUS_LABELS[contribution.status]}
                        </p>
                        <p className="meta">{contribution.pointsAwarded} contribution points</p>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </>
          )}
        </section>
      </div>
    </section>
  );
}

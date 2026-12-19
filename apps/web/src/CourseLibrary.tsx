import { useEffect, useRef, useState } from 'react';
import type { CatalogueCourse, LibraryMaterial } from '@scholars/shared';
import { ApiError, NetworkError, getCourseLibrary, getCourseMaterialLink } from './api';
import { CATEGORY_LABELS, formatSize } from './libraryText';
import { messageForError } from './messages';

type LoadState =
  | { kind: 'loading' }
  | { kind: 'error'; code: string }
  | { kind: 'ready'; materials: LibraryMaterial[] };

function codeOf(err: unknown): string {
  if (err instanceof ApiError) return err.code;
  if (err instanceof NetworkError) return 'network';
  return 'unknown_error';
}

/** The PDFs an administrator added to one course. Students open them through short-lived private links. */
export function CourseLibrary({ course, onBack }: { course: CatalogueCourse; onBack: () => void }) {
  const [state, setState] = useState<LoadState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  // Set when the browser would not open a new tab by itself: the student taps this real link instead.
  const [manualLink, setManualLink] = useState<{ id: string; url: string } | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    getCourseLibrary(course.id, controller.signal).then(
      ({ materials }) => setState({ kind: 'ready', materials }),
      (err: unknown) => {
        if (!controller.signal.aborted) setState({ kind: 'error', code: codeOf(err) });
      },
    );
    return () => controller.abort();
  }, [course.id, attempt]);

  async function open(material: LibraryMaterial) {
    if (openingId) return;
    setProblem(null);
    setManualLink(null);
    setOpeningId(material.id);
    // Open the tab right now, while the tap still counts, and point it at the PDF once we have the link.
    // (Browsers block tabs that are opened after waiting for the network.)
    const tab = window.open('', '_blank');
    try {
      const { url } = await getCourseMaterialLink(material.id);
      if (tab) {
        tab.opener = null;
        tab.location.href = url;
      } else {
        setManualLink({ id: material.id, url });
      }
    } catch (err) {
      tab?.close();
      const code = codeOf(err);
      setProblem(code === 'not_found' ? 'This PDF is no longer available.' : messageForError(code));
      if (code === 'not_found') setAttempt((n) => n + 1);
    } finally {
      setOpeningId(null);
    }
  }

  return (
    <section className="university-cbt course-library" aria-labelledby="library-title">
      <button type="button" className="btn-secondary" onClick={onBack}>
        &larr; Back to my courses
      </button>
      <h2 id="library-title" ref={headingRef} tabIndex={-1}>
        Course library · {course.code}
      </h2>
      <p className="meta">{course.title}</p>

      {state.kind === 'loading' && (
        <p className="hint" role="status">
          Loading the library…
        </p>
      )}
      {state.kind === 'error' && (
        <div role="alert" className="alert">
          <p>{messageForError(state.code)}</p>
          <button type="button" onClick={() => setAttempt((n) => n + 1)}>
            Try again
          </button>
        </div>
      )}
      {state.kind === 'ready' && state.materials.length === 0 && (
        <p className="meta">
          No PDFs have been added for this course yet. Check back after your lecturers share them.
        </p>
      )}
      {state.kind === 'ready' && state.materials.length > 0 && (
        <ul className="library-list">
          {state.materials.map((material) => (
            <li key={material.id} className="card library-item">
              <div>
                <h3>{material.title}</h3>
                <p className="meta">
                  {CATEGORY_LABELS[material.category]} · PDF · {formatSize(material.byteSize)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void open(material)}
                disabled={openingId !== null}
                aria-label={`Open ${material.title}`}
              >
                {openingId === material.id ? 'Opening…' : 'Open'}
              </button>
              {manualLink?.id === material.id && (
                <p className="hint" role="status">
                  <a href={manualLink.url} target="_blank" rel="noopener noreferrer">
                    Tap here to open the PDF
                  </a>
                  . This link works for a few minutes.
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
      {problem && (
        <p className="alert" role="alert">
          {problem}
        </p>
      )}
    </section>
  );
}

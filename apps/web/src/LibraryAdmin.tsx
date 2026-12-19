import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  LIBRARY_CATEGORIES,
  MAX_LIBRARY_PDF_BYTES,
  uniportCatalogue,
  type LibraryCategory,
  type LibraryMaterial,
} from '@scholars/shared';
import {
  ApiError,
  NetworkError,
  completeLibraryUpload,
  listLibraryForAdmin,
  putToLibraryStorage,
  removeLibraryMaterial,
  requestLibraryUpload,
} from './api';
import { CATEGORY_LABELS, formatSize } from './libraryText';
import { messageForError } from './messages';
import { ReviewFrame as Frame, ReviewSwitch } from './ReviewFrame';

/** Files sent at the same time. Small on purpose: free hosting has little memory and a phone has little data. */
const UPLOADS_AT_ONCE = 3;
const STORAGE_TRIES = 2;

type ItemStatus =
  'waiting' | 'checking' | 'uploading' | 'finishing' | 'done' | 'duplicate' | 'failed';

interface Item {
  key: string;
  file: File;
  title: string;
  status: ItemStatus;
  error?: string;
}

const STATUS_TEXT: Record<ItemStatus, string> = {
  waiting: 'Waiting',
  checking: 'Checking the file…',
  uploading: 'Uploading…',
  finishing: 'Finishing…',
  done: 'Added',
  duplicate: 'Already in this course’s library',
  failed: 'Failed',
};

const COURSES = uniportCatalogue.courseOfferings.flatMap((offering) => offering.courses);

function codeOf(err: unknown): string {
  if (err instanceof ApiError) return err.code;
  if (err instanceof NetworkError) return 'network';
  return 'unknown_error';
}
const isAbort = (err: unknown) => err instanceof DOMException && err.name === 'AbortError';

/** "Engineering_Maths-2026.pdf" becomes "Engineering Maths 2026". */
export function titleFromFileName(name: string): string {
  return name
    .replace(/\.pdf$/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 160);
}

async function checksumBase64(file: File): Promise<string> {
  const bytes = await file.arrayBuffer();
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  let binary = '';
  digest.forEach((byte) => {
    binary += String.fromCharCode(byte);
  });
  return btoa(binary);
}

function problemWithFile(file: File, title: string): string | null {
  if (!/\.pdf$/i.test(file.name) || (file.type && file.type !== 'application/pdf')) {
    return 'Only PDF files can be added.';
  }
  if (file.size === 0) return 'This file is empty.';
  if (file.size > MAX_LIBRARY_PDF_BYTES) {
    return `This PDF is over ${formatSize(MAX_LIBRARY_PDF_BYTES)}. Compress it or split it first.`;
  }
  if (title.trim().length < 3) return 'Give this PDF a title of at least 3 characters.';
  return null;
}

type ListState =
  | { kind: 'loading' }
  | { kind: 'error'; code: string }
  | { kind: 'ready'; materials: LibraryMaterial[] };

/** Administrators: add PDFs to a course's library, and take them down again. */
export function LibraryAdmin() {
  const [courseId, setCourseId] = useState(COURSES[0]?.id ?? '');
  const [category, setCategory] = useState<LibraryCategory>('textbook');
  const [items, setItems] = useState<Item[]>([]);
  const [running, setRunning] = useState(false);
  const [list, setList] = useState<ListState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [removing, setRemoving] = useState<LibraryMaterial | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [busyRemoving, setBusyRemoving] = useState(false);
  const confirmRef = useRef<HTMLHeadingElement>(null);
  const runningRef = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    listLibraryForAdmin(courseId, controller.signal).then(
      ({ materials }) => setList({ kind: 'ready', materials }),
      (err: unknown) => {
        if (!isAbort(err) && !controller.signal.aborted) {
          setList({ kind: 'error', code: codeOf(err) });
        }
      },
    );
    return () => controller.abort();
  }, [courseId, attempt]);

  useEffect(() => {
    if (removing) confirmRef.current?.focus({ preventScroll: true });
  }, [removing]);

  function patch(key: string, change: Partial<Item>) {
    setItems((current) =>
      current.map((item) => (item.key === key ? { ...item, ...change } : item)),
    );
  }

  function pick(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (files.length === 0) return;
    setItems((current) => [
      ...current.filter((item) => item.status !== 'done' && item.status !== 'duplicate'),
      ...files.map((file, index) => ({
        key: `${Date.now()}-${index}-${file.name}`,
        file,
        title: titleFromFileName(file.name),
        status: 'waiting' as const,
      })),
    ]);
  }

  async function processOne(item: Item, forCourse: string, forCategory: LibraryCategory) {
    const problem = problemWithFile(item.file, item.title);
    if (problem) {
      patch(item.key, { status: 'failed', error: problem });
      return;
    }
    try {
      patch(item.key, { status: 'checking', error: undefined });
      const sha256 = await checksumBase64(item.file);
      let grant = await requestLibraryUpload({
        courseId: forCourse,
        title: item.title.trim(),
        category: forCategory,
        contentType: 'application/pdf',
        byteSize: item.file.size,
        sha256,
      });
      if (grant.duplicate) {
        patch(item.key, { status: 'duplicate' });
        return;
      }
      patch(item.key, { status: 'uploading' });
      for (let tryNumber = 1; ; tryNumber += 1) {
        try {
          await putToLibraryStorage(grant.uploadUrl, grant.headers, item.file);
          break;
        } catch (err) {
          // A dropped connection is worth one more go, with a fresh link. A refusal from storage is not.
          if (!(err instanceof NetworkError) || tryNumber >= STORAGE_TRIES) throw err;
          const again = await requestLibraryUpload({
            courseId: forCourse,
            title: item.title.trim(),
            category: forCategory,
            contentType: 'application/pdf',
            byteSize: item.file.size,
            sha256,
          });
          if (again.duplicate) {
            patch(item.key, { status: 'duplicate' });
            return;
          }
          grant = again;
        }
      }
      patch(item.key, { status: 'finishing' });
      await completeLibraryUpload(grant.materialId);
      patch(item.key, { status: 'done' });
    } catch (err) {
      patch(item.key, { status: 'failed', error: messageForError(codeOf(err)) });
    }
  }

  async function start(only?: Item) {
    if (runningRef.current) return;
    const queue = only
      ? [only]
      : items.filter((item) => item.status === 'waiting' || item.status === 'failed');
    if (queue.length === 0) return;
    runningRef.current = true;
    setRunning(true);
    const forCourse = courseId;
    const forCategory = category;
    let next = 0;
    const worker = async () => {
      while (next < queue.length) {
        const item = queue[next++]!;
        await processOne(item, forCourse, forCategory);
      }
    };
    await Promise.all(Array.from({ length: Math.min(UPLOADS_AT_ONCE, queue.length) }, worker));
    runningRef.current = false;
    setRunning(false);
    setAttempt((n) => n + 1);
  }

  async function confirmRemove() {
    if (!removing || busyRemoving) return;
    setBusyRemoving(true);
    setRemoveError(null);
    try {
      await removeLibraryMaterial(removing.id);
      setRemoving(null);
      setAttempt((n) => n + 1);
    } catch (err) {
      const code = codeOf(err);
      if (code === 'not_found') {
        setRemoving(null);
        setAttempt((n) => n + 1);
      } else {
        setRemoveError(messageForError(code));
      }
    } finally {
      setBusyRemoving(false);
    }
  }

  const waiting = items.filter((item) => item.status === 'waiting' || item.status === 'failed');
  const selectedCourse = COURSES.find((course) => course.id === courseId);

  return (
    <Frame>
      <div className="account-head">
        <h2 id="review-title" tabIndex={-1}>
          Course library
        </h2>
        <p className="meta">
          Add textbooks, handouts and past questions as PDFs. Students only see the courses they
          selected, and only get short-lived private links.
        </p>
      </div>
      <ReviewSwitch current="library" />

      <section className="card review-card" aria-labelledby="library-add-title">
        <h3 id="library-add-title">Add PDFs</h3>
        <div className="field">
          <label htmlFor="library-course">Course</label>
          <select
            id="library-course"
            value={courseId}
            disabled={running}
            onChange={(event) => {
              setCourseId(event.target.value);
              setList({ kind: 'loading' });
              setRemoving(null);
            }}
          >
            {COURSES.map((course) => (
              <option key={course.id} value={course.id}>
                {course.code} · {course.title}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="library-category">What kind of document is it?</label>
          <select
            id="library-category"
            value={category}
            disabled={running}
            onChange={(event) => setCategory(event.target.value as LibraryCategory)}
          >
            {LIBRARY_CATEGORIES.map((value) => (
              <option key={value} value={value}>
                {CATEGORY_LABELS[value]}
              </option>
            ))}
          </select>
        </div>
        <div className="field">
          <label htmlFor="library-files">
            PDF files (up to {formatSize(MAX_LIBRARY_PDF_BYTES)} each)
          </label>
          <input
            id="library-files"
            type="file"
            accept="application/pdf"
            multiple
            disabled={running}
            onChange={pick}
          />
        </div>

        {items.length > 0 && (
          <ul className="library-queue" aria-label="Files to add">
            {items.map((item) => (
              <li key={item.key} className="library-queue-row">
                <div className="field">
                  <label htmlFor={`title-${item.key}`}>Title for {item.file.name}</label>
                  <input
                    id={`title-${item.key}`}
                    type="text"
                    value={item.title}
                    maxLength={160}
                    disabled={running || item.status === 'done' || item.status === 'duplicate'}
                    onChange={(event) => patch(item.key, { title: event.target.value })}
                  />
                </div>
                <p
                  className={item.status === 'failed' ? 'alert' : 'meta'}
                  role={item.status === 'failed' ? 'alert' : 'status'}
                >
                  {formatSize(item.file.size)} · {STATUS_TEXT[item.status]}
                  {item.error ? ` — ${item.error}` : ''}
                </p>
                <button
                  type="button"
                  className="btn-outline"
                  disabled={running}
                  onClick={() => setItems((current) => current.filter((x) => x.key !== item.key))}
                >
                  {item.status === 'done' || item.status === 'duplicate'
                    ? 'Clear'
                    : 'Remove from list'}
                </button>
              </li>
            ))}
          </ul>
        )}
        <button
          type="button"
          disabled={running || waiting.length === 0}
          onClick={() => void start()}
        >
          {running
            ? 'Uploading…'
            : waiting.length > 0
              ? `Add ${waiting.length} PDF${waiting.length === 1 ? '' : 's'} to ${selectedCourse?.code ?? 'the course'}`
              : 'Choose PDFs above'}
        </button>
      </section>

      <section className="card review-card" aria-labelledby="library-list-title">
        <h3 id="library-list-title">In this course’s library</h3>
        {list.kind === 'loading' && (
          <p className="hint" role="status">
            Loading…
          </p>
        )}
        {list.kind === 'error' && (
          <div role="alert" className="alert">
            <p>{messageForError(list.code)}</p>
            <button type="button" onClick={() => setAttempt((n) => n + 1)}>
              Try again
            </button>
          </div>
        )}
        {list.kind === 'ready' && list.materials.length === 0 && (
          <p className="meta">Nothing has been added to this course yet.</p>
        )}
        {list.kind === 'ready' && list.materials.length > 0 && (
          <ul className="library-list">
            {list.materials.map((material) => (
              <li key={material.id} className="library-item">
                <div>
                  <h4>{material.title}</h4>
                  <p className="meta">
                    {material.courseCode} · {CATEGORY_LABELS[material.category]} ·{' '}
                    {formatSize(material.byteSize)}
                  </p>
                </div>
                <button
                  type="button"
                  className="btn-outline"
                  disabled={busyRemoving || removing !== null}
                  onClick={() => {
                    setRemoveError(null);
                    setRemoving(material);
                  }}
                  aria-label={`Remove ${material.title}`}
                >
                  Remove
                </button>
              </li>
            ))}
          </ul>
        )}
        {removing && (
          <div className="alert-note" role="group" aria-labelledby="remove-title">
            <h4 id="remove-title" ref={confirmRef} tabIndex={-1}>
              Remove “{removing.title}”?
            </h4>
            <p>Students will no longer be able to open it, and the stored file is deleted.</p>
            {removeError && (
              <p className="alert" role="alert">
                {removeError}
              </p>
            )}
            <div className="review-actions">
              <button type="button" disabled={busyRemoving} onClick={() => void confirmRemove()}>
                {busyRemoving ? 'Removing…' : 'Yes, remove it'}
              </button>
              <button
                type="button"
                className="btn-outline"
                disabled={busyRemoving}
                onClick={() => setRemoving(null)}
              >
                Keep it
              </button>
            </div>
          </div>
        )}
      </section>
    </Frame>
  );
}

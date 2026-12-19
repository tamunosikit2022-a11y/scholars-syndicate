import { useEffect, useRef, useState, type FormEvent } from 'react';
import {
  NOTE_REVIEW_STATUSES,
  type NoteReviewDetail,
  type NoteReviewListItem,
  type NoteReviewStatus,
  type SimilarNote,
} from '@scholars/shared';
import {
  ApiError,
  NetworkError,
  approveReviewNote,
  getReviewNote,
  getSimilarReviewNotes,
  listParkedClassNotes,
  listReviewNotes,
  markReviewNoteDuplicate,
  requeueParkedClassNote,
  rejectReviewNote,
} from './api';
import { describeReviewNote, messageForNoteReviewError } from './messages';
import { ReviewFrame as Frame, ReviewSwitch } from './ReviewFrame';

const STATUS_NAMES: Record<NoteReviewStatus, string> = {
  awaiting_review: 'Waiting for review',
  approved: 'Approved',
  rejected: 'Rejected',
};
const FILTER_NAMES: Record<NoteReviewStatus, string> = {
  awaiting_review: 'Waiting',
  approved: 'Approved',
  rejected: 'Rejected',
};
const EMPTY_TEXT: Record<NoteReviewStatus, string> = {
  awaiting_review: 'No notes are waiting for review right now.',
  approved: 'No notes have been approved yet.',
  rejected: 'No notes have been rejected.',
};

function codeOf(err: unknown): string {
  if (err instanceof ApiError) return err.code;
  if (err instanceof NetworkError) return 'network';
  return 'unknown_error';
}
const isAbort = (err: unknown) => err instanceof DOMException && err.name === 'AbortError';

export function NoteReview({ id, isAdmin }: { id: string | null; isAdmin: boolean }) {
  return id ? <NoteDetail id={id} /> : <NoteQueue isAdmin={isAdmin} />;
}

// ───────── The queue ─────────

type ListState =
  | { kind: 'loading' }
  | { kind: 'error'; code: string }
  | { kind: 'ready'; items: NoteReviewListItem[]; total: number; more: 'idle' | 'busy' | 'error' };

function NoteQueue({ isAdmin }: { isAdmin: boolean }) {
  const [status, setStatus] = useState<NoteReviewStatus>('awaiting_review');
  const [attempt, setAttempt] = useState(0);
  const [showAiPaused, setShowAiPaused] = useState(false);
  return (
    <Frame>
      <div className="account-head">
        <h2 id="review-title" tabIndex={-1}>
          Review class notes
        </h2>
        <p className="meta">
          Compare the student&rsquo;s photo with the AI&rsquo;s notes. Students only see a note
          after you approve it.
        </p>
      </div>
      <ReviewSwitch current="notes" />
      {isAdmin && (
        <div className="review-filter">
          <button
            type="button"
            className={showAiPaused ? 'btn-outline' : undefined}
            aria-pressed={!showAiPaused}
            onClick={() => setShowAiPaused(false)}
          >
            Note review
          </button>
          <button
            type="button"
            className={showAiPaused ? undefined : 'btn-outline'}
            aria-pressed={showAiPaused}
            onClick={() => setShowAiPaused(true)}
          >
            AI-paused notes
          </button>
        </div>
      )}
      {showAiPaused ? (
        <ParkedAiQueue />
      ) : (
        <>
          <div className="review-filter" role="group" aria-label="Show notes that are">
            {NOTE_REVIEW_STATUSES.map((value) => (
              <button
                key={value}
                type="button"
                className={status === value ? undefined : 'btn-outline'}
                aria-pressed={status === value}
                onClick={() => setStatus(value)}
              >
                {FILTER_NAMES[value]}
              </button>
            ))}
          </div>
          <NoteList
            key={`${status}:${attempt}`}
            status={status}
            onRetry={() => setAttempt((n) => n + 1)}
          />
        </>
      )}
    </Frame>
  );
}

type ParkedNote = Awaited<ReturnType<typeof listParkedClassNotes>>['notes'][number];

function ParkedAiQueue() {
  const [items, setItems] = useState<ParkedNote[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    listParkedClassNotes(controller.signal)
      .then(({ notes }) => setItems(notes))
      .catch((err: unknown) => {
        if (!isAbort(err)) setError(true);
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [attempt]);

  function retryLoad() {
    setLoading(true);
    setError(false);
    setAttempt((n) => n + 1);
  }

  async function requeue(note: ParkedNote) {
    if (busyId) return;
    setBusyId(note.id);
    setError(false);
    setNotice(null);
    try {
      await requeueParkedClassNote(note.id);
      setItems((current) => current.filter((item) => item.id !== note.id));
      setNotice(`${note.courseCode} · ${note.topic} was returned to the AI queue.`);
    } catch {
      setError(true);
    } finally {
      setBusyId(null);
    }
  }

  if (loading) {
    return (
      <p className="review-note" role="status" aria-busy="true">
        Loading AI-paused notes…
      </p>
    );
  }
  return (
    <section aria-label="AI-paused notes">
      {error && (
        <section className="account-card">
          <p className="alert" role="alert">
            AI-paused notes could not be loaded or requeued. Try again.
          </p>
          <button type="button" className="btn-outline" onClick={retryLoad}>
            Try again
          </button>
        </section>
      )}
      {notice && (
        <p className="review-note status-ok" role="status">
          {notice}
        </p>
      )}
      {!error && items.length === 0 && (
        <p className="review-note" role="status">
          No AI-paused notes need administrator attention.
        </p>
      )}
      {items.length > 0 && (
        <ul className="review-list">
          {items.map((item) => (
            <li className="review-row" key={item.id}>
              <span className="review-row-top">
                {item.courseCode} · {item.topic}
              </span>
              <span className="review-row-stem">
                Class of {item.lectureDate} · {item.attempts} attempts
                {item.lastError ? ` · ${item.lastError}` : ''}
              </span>
              <button
                type="button"
                className="btn-outline"
                disabled={busyId !== null}
                onClick={() => void requeue(item)}
              >
                {busyId === item.id ? 'Requeuing…' : 'Retry AI processing'}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function NoteList({ status, onRetry }: { status: NoteReviewStatus; onRetry: () => void }) {
  const [state, setState] = useState<ListState>({ kind: 'loading' });

  useEffect(() => {
    const controller = new AbortController();
    listReviewNotes(status, 0, controller.signal)
      .then((result) =>
        setState({ kind: 'ready', items: result.notes, total: result.total, more: 'idle' }),
      )
      .catch((err: unknown) => {
        if (!isAbort(err)) setState({ kind: 'error', code: codeOf(err) });
      });
    return () => controller.abort();
  }, [status]);

  async function loadMore() {
    if (state.kind !== 'ready' || state.more === 'busy') return;
    const current = state;
    setState({ ...current, more: 'busy' });
    try {
      const result = await listReviewNotes(status, current.items.length);
      const known = new Set(current.items.map((item) => item.id));
      setState({
        kind: 'ready',
        items: [...current.items, ...result.notes.filter((item) => !known.has(item.id))],
        total: result.total,
        more: 'idle',
      });
    } catch {
      setState({ ...current, more: 'error' });
    }
  }

  if (state.kind === 'loading') {
    return (
      <p className="review-note" role="status" aria-busy="true">
        Loading notes…
      </p>
    );
  }
  if (state.kind === 'error') {
    return (
      <section className="account-card">
        <p className="alert" role="alert">
          {messageForNoteReviewError(state.code)}
        </p>
        <button type="button" className="btn-outline" onClick={onRetry}>
          Try again
        </button>
      </section>
    );
  }

  return (
    <>
      <p className="review-note" role="status">
        {state.total === 0
          ? EMPTY_TEXT[status]
          : `${state.total} ${state.total === 1 ? 'note' : 'notes'}`}
      </p>
      {state.items.length > 0 && (
        <ul className="review-list">
          {state.items.map((item) => (
            <li key={item.id}>
              <a className="review-row" href={`#review/notes/${item.id}`}>
                <span className="review-row-top">
                  {item.courseCode} · {item.topic}
                </span>
                <span className="review-row-stem">
                  {item.courseTitle} · class of <span className="nowrap">{item.lectureDate}</span>
                </span>
                <span className="review-row-tags">
                  <span className="badge">{STATUS_NAMES[item.status]}</span>
                </span>
              </a>
            </li>
          ))}
        </ul>
      )}
      {state.items.length < state.total && (
        <div className="review-more">
          {state.more === 'error' && (
            <p className="alert" role="alert">
              {messageForNoteReviewError('network')}
            </p>
          )}
          <button
            type="button"
            className="btn-outline"
            onClick={loadMore}
            disabled={state.more === 'busy'}
          >
            {state.more === 'busy' ? 'Loading…' : 'Load more'}
          </button>
        </div>
      )}
    </>
  );
}

// ───────── One note ─────────

type DetailState =
  { kind: 'loading' } | { kind: 'error'; code: string } | { kind: 'ready'; note: NoteReviewDetail };

function BackLink() {
  return (
    <p className="meta review-back">
      <a href="#review/notes">&larr; Back to the notes list</a>
    </p>
  );
}

function NoteDetail({ id }: { id: string }) {
  const [attempt, setAttempt] = useState(0);
  return <NoteDetailBody key={attempt} id={id} onRetry={() => setAttempt((n) => n + 1)} />;
}

function NoteDetailBody({ id, onRetry }: { id: string; onRetry: () => void }) {
  const [state, setState] = useState<DetailState>({ kind: 'loading' });
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [photoFailed, setPhotoFailed] = useState(false);
  const [copied, setCopied] = useState(false);
  const busyRef = useRef(false);
  const reasonRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const controller = new AbortController();
    getReviewNote(id, controller.signal)
      .then((note) => {
        setState({ kind: 'ready', note });
        document.getElementById('review-title')?.focus();
      })
      .catch((err: unknown) => {
        if (!isAbort(err)) setState({ kind: 'error', code: codeOf(err) });
      });
    return () => controller.abort();
  }, [id]);

  // Opening the form moves the cursor into it; cancelling hands focus back to the button that opened it
  // (that button is only on the page once the form has closed, so this has to wait for the next render).
  const cancelledRef = useRef(false);
  useEffect(() => {
    if (rejecting) {
      reasonRef.current?.focus({ preventScroll: true });
    } else if (cancelledRef.current) {
      cancelledRef.current = false;
      document.getElementById('note-reject-button')?.focus();
    }
  }, [rejecting]);

  useEffect(() => {
    if (copied) document.getElementById('review-title')?.focus();
  }, [copied]);

  if (copied) {
    return (
      <Frame>
        <div className="account-head">
          <h2 id="review-title" tabIndex={-1}>
            Marked as a copy
          </h2>
        </div>
        <ReviewSwitch current="notes" />
        <p className="status-ok review-note" role="status">
          This note was marked as a copy. Students cannot see it and it earns no point.
        </p>
        <BackLink />
      </Frame>
    );
  }

  if (state.kind !== 'ready') {
    return (
      <Frame>
        <div className="account-head">
          <h2 id="review-title" tabIndex={-1}>
            Review a class note
          </h2>
        </div>
        <ReviewSwitch current="notes" />
        <BackLink />
        {state.kind === 'loading' && (
          <p className="review-note" role="status" aria-busy="true">
            Loading the note…
          </p>
        )}
        {state.kind === 'error' && (
          <section className="account-card">
            <p className="alert" role="alert">
              {messageForNoteReviewError(state.code)}
            </p>
            {state.code !== 'not_found' && (
              <button type="button" className="btn-outline" onClick={onRetry}>
                Try again
              </button>
            )}
          </section>
        )}
      </Frame>
    );
  }

  const { note } = state;

  /** Runs one decision once at a time and explains every way it can fail. */
  async function run(action: () => Promise<NoteReviewDetail>, doneText: string) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setActionError(null);
    setNotice(null);
    try {
      const updated = await action();
      setState({ kind: 'ready', note: updated });
      setNotice(doneText);
      setRejecting(false);
    } catch (err) {
      const code = codeOf(err);
      setActionError(messageForNoteReviewError(code));
      if (code === 'not_found') {
        setState({ kind: 'error', code });
      } else if (code === 'invalid_state') {
        // Someone else decided first: show what the note looks like now.
        setRejecting(false);
        await getReviewNote(id)
          .then((latest) => setState({ kind: 'ready', note: latest }))
          .catch(() => undefined);
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  function handleReject(event: FormEvent) {
    event.preventDefault();
    const clean = reason.trim();
    if (clean.length < 3) {
      setReasonError('Write a reason of at least 3 characters.');
      return;
    }
    if (clean.length > 300) {
      setReasonError('Use 300 characters or fewer.');
      return;
    }
    setReasonError(null);
    void run(() => rejectReviewNote(id, clean), 'The note was rejected. Students cannot see it.');
  }

  const waiting = note.status === 'awaiting_review';

  return (
    <Frame>
      <div className="account-head">
        <h2 id="review-title" tabIndex={-1}>
          {note.courseCode} · {note.topic}
        </h2>
        <p className="meta">
          {note.courseTitle} · class of {note.lectureDate}
        </p>
      </div>
      <ReviewSwitch current="notes" />
      <BackLink />

      {notice && (
        <p className="status-ok review-note" role="status">
          {notice}
        </p>
      )}
      {actionError && !rejecting && (
        <p className="alert review-note" role="alert">
          {actionError}
        </p>
      )}

      <section className="account-card review-card">
        <div className="review-tags">
          <span className="badge">{STATUS_NAMES[note.status]}</span>
        </div>
        {note.status === 'rejected' && note.reviewNote && (
          <p className="hint">Reason: {describeReviewNote(note.reviewNote)}</p>
        )}

        <h3>The student&rsquo;s photo</h3>
        {note.originalUrl === null ? (
          <p className="hint">
            The photo is not available because photo storage is not switched on for this server.
          </p>
        ) : photoFailed ? (
          <p className="alert" role="alert">
            The photo could not be loaded. Its private link may have expired. Reload this page to
            get a fresh link.
          </p>
        ) : (
          <img
            className="review-photo"
            src={note.originalUrl}
            alt={`Student's handwritten notes for ${note.topic}`}
            onError={() => setPhotoFailed(true)}
          />
        )}

        <h3>Clearer version (made by AI)</h3>
        {note.cleanedNotes ? (
          <p className="review-stem">{note.cleanedNotes}</p>
        ) : (
          <p className="hint">The AI did not produce this part.</p>
        )}

        <h3>Separate explanation (made by AI)</h3>
        {note.explanation ? (
          <p className="review-stem">{note.explanation}</p>
        ) : (
          <p className="hint">The AI did not produce this part.</p>
        )}
      </section>

      {waiting && !rejecting && (
        <SimilarNotes noteId={id} onCopied={() => setCopied(true)} onStale={onRetry} />
      )}

      {!rejecting && (note.status === 'awaiting_review' || note.status === 'approved') && (
        <div className="button-row review-actions">
          {waiting && (
            <button
              type="button"
              disabled={busy || !note.cleanedNotes || !note.explanation}
              onClick={() =>
                void run(
                  () => approveReviewNote(id),
                  'The note was approved. Students of this course can now see it.',
                )
              }
            >
              {busy ? 'Approving…' : 'Approve note'}
            </button>
          )}
          <button
            type="button"
            id="note-reject-button"
            className="btn-danger-outline"
            disabled={busy}
            onClick={() => {
              setNotice(null);
              setActionError(null);
              setReason('');
              setReasonError(null);
              setRejecting(true);
            }}
          >
            {waiting ? 'Reject note' : 'Take this note down'}
          </button>
        </div>
      )}

      {rejecting && (
        <section className="account-card account-card-danger review-card">
          <h3>{waiting ? 'Reject this note' : 'Take this note down'}</h3>
          <form onSubmit={handleReject} noValidate>
            <div className="field">
              <label htmlFor="note-reject-reason">Why?</label>
              <p className="hint" id="note-reject-hint">
                Be specific, for example &ldquo;The AI mixed up two formulas.&rdquo;
              </p>
              <textarea
                id="note-reject-reason"
                ref={reasonRef}
                rows={3}
                value={reason}
                maxLength={300}
                aria-describedby={
                  reasonError ? 'note-reject-hint note-reject-error' : 'note-reject-hint'
                }
                aria-invalid={reasonError ? true : undefined}
                onChange={(event) => setReason(event.target.value)}
              />
              {reasonError && (
                <p className="error-text" id="note-reject-error">
                  {reasonError}
                </p>
              )}
            </div>
            {actionError && (
              <p className="alert" role="alert">
                {actionError}
              </p>
            )}
            <div className="button-row">
              <button type="submit" className="btn-danger" disabled={busy}>
                {busy ? 'Rejecting…' : 'Reject note'}
              </button>
              <button
                type="button"
                className="btn-outline"
                disabled={busy}
                onClick={() => {
                  cancelledRef.current = true;
                  setRejecting(false);
                  setActionError(null);
                }}
              >
                Cancel
              </button>
            </div>
          </form>
        </section>
      )}
    </Frame>
  );
}

// ───────── Spotting copies ─────────

type SimilarState =
  { kind: 'loading' } | { kind: 'error' } | { kind: 'ready'; notes: SimilarNote[] };

/** Other notes of the same course and lecture date, with a way to say "this waiting note is a copy of that one". */
function SimilarNotes({
  noteId,
  onCopied,
  onStale,
}: {
  noteId: string;
  onCopied: () => void;
  onStale: () => void;
}) {
  const [state, setState] = useState<SimilarState>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [confirming, setConfirming] = useState<SimilarNote | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);
  const confirmRef = useRef<HTMLHeadingElement>(null);
  const returnFocusTo = useRef<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    getSimilarReviewNotes(noteId, controller.signal)
      .then((notes) => setState({ kind: 'ready', notes }))
      .catch((err: unknown) => {
        if (!isAbort(err)) setState({ kind: 'error' });
      });
    return () => controller.abort();
  }, [noteId, attempt]);

  // Opening the question moves the cursor to it; cancelling hands focus back to the button that opened it.
  useEffect(() => {
    if (confirming) {
      confirmRef.current?.focus({ preventScroll: true });
    } else if (returnFocusTo.current) {
      document.getElementById(returnFocusTo.current)?.focus();
      returnFocusTo.current = null;
    }
  }, [confirming]);

  function reload() {
    setState({ kind: 'loading' });
    setAttempt((n) => n + 1);
  }

  async function confirmCopy() {
    if (!confirming || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await markReviewNoteDuplicate(noteId, confirming.id);
      onCopied();
    } catch (err) {
      const code = codeOf(err);
      setError(messageForNoteReviewError(code));
      setConfirming(null);
      if (code === 'invalid_state' || code === 'not_found') onStale();
      else if (code === 'invalid_original') reload();
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <section className="account-card review-card" aria-labelledby="similar-title">
      <h3 id="similar-title">Other notes for this lecture</h3>
      <p className="hint">
        Same course and class date. If this note only repeats an approved one, mark it as a copy so
        students are not shown it twice.
      </p>
      {error && (
        <p className="alert" role="alert">
          {error}
        </p>
      )}
      {state.kind === 'loading' && (
        <p className="hint" role="status" aria-busy="true">
          Checking for other notes…
        </p>
      )}
      {state.kind === 'error' && (
        <>
          <p className="alert" role="alert">
            We could not check for other notes of this lecture.
          </p>
          <button type="button" className="btn-outline" onClick={reload}>
            Try again
          </button>
        </>
      )}
      {state.kind === 'ready' && state.notes.length === 0 && (
        <p className="hint">No other notes were found for this course and lecture date.</p>
      )}
      {state.kind === 'ready' && state.notes.length > 0 && (
        <ul className="review-list">
          {state.notes.map((other) => (
            <li key={other.id} className="review-row">
              <span className="review-row-top">
                <a href={`#review/notes/${other.id}`}>{other.topic}</a>{' '}
                <span className="badge">{STATUS_NAMES[other.status]}</span>
              </span>
              {other.excerpt && <span className="review-row-stem">{other.excerpt}</span>}
              {other.status === 'approved' && (
                <button
                  type="button"
                  id={`copy-of-${other.id}`}
                  className="btn-outline"
                  disabled={busy || confirming !== null}
                  onClick={() => {
                    setError(null);
                    returnFocusTo.current = `copy-of-${other.id}`;
                    setConfirming(other);
                  }}
                >
                  This note is a copy of &ldquo;{other.topic}&rdquo;
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {confirming && (
        <div
          className="account-card account-card-danger review-card"
          role="group"
          aria-labelledby="copy-title"
        >
          <h3 id="copy-title" ref={confirmRef} tabIndex={-1}>
            Mark this note as a copy?
          </h3>
          <p>
            It repeats the approved note &ldquo;{confirming.topic}&rdquo;. Students will not see
            this one and it will earn no point. It cannot be undone from this screen.
          </p>
          <div className="button-row">
            <button
              type="button"
              className="btn-danger"
              disabled={busy}
              onClick={() => void confirmCopy()}
            >
              {busy ? 'Saving…' : 'Yes, mark as a copy'}
            </button>
            <button
              type="button"
              className="btn-outline"
              disabled={busy}
              onClick={() => setConfirming(null)}
            >
              Cancel
            </button>
          </div>
        </div>
      )}
    </section>
  );
}

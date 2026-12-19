import { useCallback, useEffect, useRef, useState, type FormEvent, type MouseEvent } from 'react';
import {
  QUESTION_STATUSES,
  type EditQuestionRequest,
  type QuestionStatus,
  type ReviewListItem,
  type ReviewQuestion,
  type ReviewQuestionDetail,
} from '@scholars/shared';
import {
  ApiError,
  NetworkError,
  approveReviewQuestion,
  editReviewQuestion,
  getReviewQuestion,
  listReviewQuestions,
  rejectReviewQuestion,
} from './api';
import { NoteReview } from './NoteReview';
import { ReviewFrame as Frame, ReviewSwitch } from './ReviewFrame';
import { messageForReviewError } from './messages';
import { useLibraryAdmin, useNoteReview, useReviewId } from './nav';
import { LibraryAdmin } from './LibraryAdmin';
import { useAuth } from './auth';

// ───────── Small helpers ─────────

type Label = ReviewQuestion['answer'];
const ALL_LABELS: readonly Label[] = ['A', 'B', 'C', 'D', 'E', 'F'];

const EXAMS: Record<ReviewQuestion['exam'], string> = {
  jamb: 'JAMB',
  waec: 'WAEC',
  neco: 'NECO',
  post_utme: 'Post-UTME',
  university_course: 'University course',
};
const ORIGINS: Record<ReviewQuestion['origin'], string> = {
  past_question: 'Past question',
  teacher_authored: 'Written by a teacher',
  generated_from_pdf: 'Read from a PDF',
};
const RIGHTS: Record<ReviewQuestion['pack']['rights'], string> = {
  owned: 'Owned by us',
  permission_granted: 'Permission granted',
  licensed: 'Licensed',
  public_domain: 'Public domain',
  unknown: 'Not recorded yet',
};
const STATUS_NAMES: Record<QuestionStatus, string> = {
  pending: 'Waiting for review',
  approved: 'Approved',
  rejected: 'Rejected',
};
const FILTER_NAMES: Record<QuestionStatus, string> = {
  pending: 'Waiting',
  approved: 'Approved',
  rejected: 'Rejected',
};
const EMPTY_TEXT: Record<QuestionStatus, string> = {
  pending: 'Nothing is waiting for review right now.',
  approved: 'No questions have been approved yet.',
  rejected: 'No questions have been rejected.',
};

function codeOf(err: unknown): string {
  if (err instanceof ApiError) return err.code;
  if (err instanceof NetworkError) return 'network';
  return 'unknown_error';
}

const isAbort = (err: unknown) => err instanceof DOMException && err.name === 'AbortError';

/** The first part of a long text, cut at a space, for list rows. */
function preview(text: string, max = 140): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const space = cut.lastIndexOf(' ');
  return `${(space > max / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

// ───────── The screen: the queue, or one question when the address is #review/<id> ─────────

export function ReviewScreen() {
  const { state: auth } = useAuth();
  const id = useReviewId();
  const notes = useNoteReview();
  const library = useLibraryAdmin();

  // Moving between the queue and one question: hand focus to the new view's heading.
  const previousId = useRef(id);
  useEffect(() => {
    if (previousId.current === id) return;
    previousId.current = id;
    document.getElementById('review-title')?.focus();
  }, [id]);

  // Only administrators get the library; the server refuses everyone else on every request anyway.
  if (library && auth.kind === 'signedIn' && auth.user.roles.includes('admin')) {
    return <LibraryAdmin />;
  }
  if (notes)
    return (
      <NoteReview
        key={notes.id ?? 'queue'}
        id={notes.id}
        isAdmin={auth.kind === 'signedIn' && auth.user.roles.includes('admin')}
      />
    );
  return id ? <ReviewDetail key={id} id={id} /> : <ReviewQueue />;
}

// ───────── The queue ─────────

type ListState =
  | { kind: 'loading' }
  | { kind: 'error'; code: string }
  | {
      kind: 'ready';
      items: ReviewListItem[];
      total: number;
      more: 'idle' | 'busy' | 'error';
    };

function ReviewQueue() {
  const [status, setStatus] = useState<QuestionStatus>('pending');
  const [attempt, setAttempt] = useState(0);

  return (
    <Frame>
      <div className="account-head">
        <h2 id="review-title" tabIndex={-1}>
          Review questions
        </h2>
        <p className="meta">Check the wording and the answer, then approve or reject.</p>
      </div>

      <ReviewSwitch current="questions" />

      <div className="review-filter" role="group" aria-label="Show questions that are">
        {QUESTION_STATUSES.map((value) => (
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

      {/* Changing the filter, or trying again, starts a fresh loader (and drops any slow answer for the old one). */}
      <QueueList
        key={`${status}:${attempt}`}
        status={status}
        onRetry={() => setAttempt((n) => n + 1)}
      />
    </Frame>
  );
}

function QueueList({ status, onRetry }: { status: QuestionStatus; onRetry: () => void }) {
  const [state, setState] = useState<ListState>({ kind: 'loading' });

  useEffect(() => {
    const controller = new AbortController();
    listReviewQuestions(status, 0, controller.signal)
      .then((result) =>
        setState({ kind: 'ready', items: result.questions, total: result.total, more: 'idle' }),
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
      const result = await listReviewQuestions(status, current.items.length);
      const known = new Set(current.items.map((item) => item.id));
      setState({
        kind: 'ready',
        items: [...current.items, ...result.questions.filter((item) => !known.has(item.id))],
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
        Loading questions…
      </p>
    );
  }

  if (state.kind === 'error') {
    return (
      <section className="account-card">
        <p className="alert" role="alert">
          {messageForReviewError(state.code)}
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
          : `${state.total} ${state.total === 1 ? 'question' : 'questions'}`}
      </p>
      {state.items.length > 0 && (
        <ul className="review-list">
          {state.items.map((item) => (
            <li key={item.id}>
              <a className="review-row" href={`#review/${item.id}`}>
                <span className="review-row-top">
                  {item.subject} · {EXAMS[item.exam]}
                </span>
                <span className="review-row-stem">{preview(item.stem)}</span>
                <span className="review-row-tags">
                  <span className="badge">{STATUS_NAMES[item.status]}</span>
                  {item.status === 'approved' && (
                    <span className="badge">
                      {item.publishable ? 'Rights on record' : 'Rights not recorded'}
                    </span>
                  )}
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
              {messageForReviewError('network')}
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

// ───────── One question ─────────

type DetailState =
  | { kind: 'loading' }
  | { kind: 'error'; code: string }
  | { kind: 'ready'; question: ReviewQuestion; revisions: ReviewQuestionDetail['revisions'] };

type Mode = 'view' | 'reject' | 'edit';

interface EditDraft {
  stem: string;
  options: { label: Label; text: string }[];
  answer: Label;
  explanation: string;
  topic: string;
  difficulty: string;
  note: string;
}

type EditErrors = Partial<Record<'stem' | 'explanation' | 'topic' | 'note', string>> & {
  options: Record<number, string>;
};

function draftFrom(q: ReviewQuestion): EditDraft {
  return {
    stem: q.stem,
    options: q.options.map(({ label, text }) => ({ label, text })),
    answer: q.answer,
    explanation: q.explanation,
    topic: q.topic ?? '',
    difficulty: String(q.difficulty),
    note: '',
  };
}

/** The same rules the server applies, so a mistake is explained next to the field before anything is sent. */
function validateDraft(draft: EditDraft): EditErrors {
  const errors: EditErrors = { options: {} };
  const stem = draft.stem.trim();
  if (stem.length < 5) errors.stem = 'Write the question in at least 5 characters.';
  else if (stem.length > 5000) errors.stem = 'Use 5,000 characters or fewer.';
  draft.options.forEach((option, index) => {
    const text = option.text.trim();
    if (text.length === 0) errors.options[index] = 'Fill in this option, or remove it.';
    else if (text.length > 2000) errors.options[index] = 'Use 2,000 characters or fewer.';
  });
  const explanation = draft.explanation.trim();
  if (explanation.length < 5) errors.explanation = 'Explain the answer in at least 5 characters.';
  else if (explanation.length > 5000) errors.explanation = 'Use 5,000 characters or fewer.';
  if (draft.topic.trim().length > 120) errors.topic = 'Use 120 characters or fewer.';
  if (draft.note.trim().length > 300) errors.note = 'Use 300 characters or fewer.';
  return errors;
}

const hasErrors = (e: EditErrors) =>
  Object.keys(e.options).length > 0 || Boolean(e.stem || e.explanation || e.topic || e.note);

function ReviewDetail({ id }: { id: string }) {
  const [attempt, setAttempt] = useState(0);
  return <DetailBody key={attempt} id={id} onRetry={() => setAttempt((n) => n + 1)} />;
}

function DetailBody({ id, onRetry }: { id: string; onRetry: () => void }) {
  const [state, setState] = useState<DetailState>({ kind: 'loading' });
  const [mode, setMode] = useState<Mode>('view');
  const [notice, setNotice] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);

  const [reason, setReason] = useState('');
  const [reasonError, setReasonError] = useState<string | null>(null);
  const [draft, setDraft] = useState<EditDraft | null>(null);
  const [errors, setErrors] = useState<EditErrors>({ options: {} });

  const openerId = useRef('review-edit-button');
  const reasonRef = useRef<HTMLTextAreaElement>(null);
  const stemRef = useRef<HTMLTextAreaElement>(null);
  const formRef = useRef<HTMLFormElement>(null);
  const noticeRef = useRef<HTMLParagraphElement>(null);
  const alertRef = useRef<HTMLParagraphElement>(null);

  /** Fetches the latest version again after an action (set only after the answer arrives, never inside an effect). */
  const load = useCallback(async () => {
    const detail = await getReviewQuestion(id);
    setState({ kind: 'ready', question: detail.question, revisions: detail.revisions });
  }, [id]);

  useEffect(() => {
    const controller = new AbortController();
    getReviewQuestion(id, controller.signal)
      .then((detail) =>
        setState({ kind: 'ready', question: detail.question, revisions: detail.revisions }),
      )
      .catch((err: unknown) => {
        if (!isAbort(err)) setState({ kind: 'error', code: codeOf(err) });
      });
    return () => controller.abort();
  }, [id]);

  // Opening a form moves the cursor into it and scrolls it clear of the tab bar. Closing it hands focus
  // to the success message, or back to the button that opened it, so nobody is left nowhere.
  const wasOpen = useRef(false);
  useEffect(() => {
    if (mode !== 'view') {
      wasOpen.current = true;
      (mode === 'reject' ? reasonRef.current : stemRef.current)?.focus({ preventScroll: true });
      formRef.current?.scrollIntoView?.({ block: 'nearest' });
    } else if (wasOpen.current) {
      wasOpen.current = false;
      (
        noticeRef.current ??
        document.getElementById(openerId.current) ??
        document.getElementById('review-title')
      )?.focus();
    }
  }, [mode]);

  // A message that appears below the visible area must be brought into view.
  useEffect(() => {
    if (actionError) alertRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [actionError]);

  if (state.kind !== 'ready') {
    return (
      <Frame>
        <DetailHead />
        {state.kind === 'loading' && (
          <p className="review-note" role="status" aria-busy="true">
            Loading the question…
          </p>
        )}
        {state.kind === 'error' && (
          <section className="account-card">
            <p className="alert" role="alert">
              {messageForReviewError(state.code)}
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

  const { question, revisions } = state;

  function openForm(next: 'reject' | 'edit', event: MouseEvent<HTMLButtonElement>) {
    openerId.current = event.currentTarget.id;
    setNotice(null);
    setActionError(null);
    if (next === 'reject') {
      setReason('');
      setReasonError(null);
    } else {
      setDraft(draftFrom(question));
      setErrors({ options: {} });
    }
    setMode(next);
  }

  function closeForm() {
    setMode('view');
    setActionError(null);
  }

  /** Runs one review action once at a time and explains every way it can fail. */
  async function run(
    action: () => Promise<ReviewQuestion>,
    doneText: string,
    refreshHistory = false,
  ) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setActionError(null);
    setNotice(null);
    try {
      const updated = await action();
      setState((prev) => (prev.kind === 'ready' ? { ...prev, question: updated } : prev));
      setNotice(doneText);
      setMode('view');
      if (refreshHistory) await load().catch(() => undefined);
    } catch (err) {
      const code = codeOf(err);
      setActionError(messageForReviewError(code));
      if (code === 'not_found') {
        setState({ kind: 'error', code });
      } else if (code === 'version_conflict' || code === 'invalid_state') {
        // Someone else got there first: show the latest version, so the next decision is an informed one.
        setMode('view');
        await load().catch(() => undefined);
      }
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  function handleApprove() {
    void run(() => approveReviewQuestion(question.id, question.version), 'Approved.');
  }

  function handleReject(event: FormEvent) {
    event.preventDefault();
    const text = reason.trim();
    if (text.length < 3) {
      setReasonError('Give a reason of at least 3 characters, so the author knows what to fix.');
      reasonRef.current?.focus();
      return;
    }
    if (text.length > 500) {
      setReasonError('Use 500 characters or fewer.');
      reasonRef.current?.focus();
      return;
    }
    setReasonError(null);
    void run(() => rejectReviewQuestion(question.id, question.version, text), 'Rejected.');
  }

  function handleEdit(event: FormEvent) {
    event.preventDefault();
    if (!draft) return;
    const found = validateDraft(draft);
    setErrors(found);
    if (hasErrors(found)) {
      const firstOption = Object.keys(found.options)[0];
      const target = found.stem
        ? 'edit-stem'
        : firstOption !== undefined
          ? `edit-option-${firstOption}`
          : found.explanation
            ? 'edit-explanation'
            : found.topic
              ? 'edit-topic'
              : 'edit-note';
      document.getElementById(target)?.focus();
      return;
    }
    const note = draft.note.trim();
    const request: EditQuestionRequest = {
      expectedVersion: question.version,
      stem: draft.stem.trim(),
      options: draft.options.map(({ label, text }) => ({ label, text: text.trim() })),
      answer: draft.answer,
      explanation: draft.explanation.trim(),
      topic: draft.topic.trim() === '' ? null : draft.topic.trim(),
      difficulty: Number(draft.difficulty),
      ...(note ? { note } : {}),
    };
    void run(
      () => editReviewQuestion(question.id, request),
      'Saved. The question is back in "Waiting for review" and needs a new approval.',
      true,
    );
  }

  function change<K extends keyof EditDraft>(key: K, value: EditDraft[K]) {
    setDraft((prev) => (prev ? { ...prev, [key]: value } : prev));
  }

  function changeOption(index: number, text: string) {
    setDraft((prev) =>
      prev
        ? { ...prev, options: prev.options.map((o, i) => (i === index ? { ...o, text } : o)) }
        : prev,
    );
  }

  function addOption() {
    setDraft((prev) => {
      if (!prev || prev.options.length >= 6) return prev;
      const used = new Set<string>(prev.options.map((o) => o.label));
      const label = ALL_LABELS.find((l) => !used.has(l));
      return label ? { ...prev, options: [...prev.options, { label, text: '' }] } : prev;
    });
  }

  function removeLastOption() {
    setDraft((prev) => {
      if (!prev || prev.options.length <= 2) return prev;
      const options = prev.options.slice(0, -1);
      const stillThere = options.some((o) => o.label === prev.answer);
      return {
        ...prev,
        options,
        answer: stillThere ? prev.answer : (options[0]?.label ?? prev.answer),
      };
    });
    setErrors((prev) => ({ ...prev, options: {} }));
  }

  const rightsKnown = question.pack.rights !== 'unknown';

  return (
    <Frame>
      <DetailHead />

      {notice && (
        <p className="status-ok review-note" role="status" tabIndex={-1} ref={noticeRef}>
          {notice}
        </p>
      )}
      {actionError && mode === 'view' && (
        <p className="alert review-note" role="alert" ref={alertRef}>
          {actionError}
        </p>
      )}

      <section className="account-card review-card" aria-labelledby="question-title">
        <h3 id="question-title">Question</h3>
        <p className="review-tags">
          <span className="badge">{STATUS_NAMES[question.status]}</span>
          <span className="badge">{EXAMS[question.exam]}</span>
          {question.courseId && <span className="badge">{question.courseId}</span>}
          <span className="badge">{question.subject}</span>
          {question.year !== null && <span className="badge">{question.year}</span>}
          {question.topic && <span className="badge">{question.topic}</span>}
        </p>
        <p className="review-stem">{question.stem}</p>
        <ul className="review-options" aria-label="Answer options">
          {question.options.map((option) => (
            <li key={option.label} className={option.label === question.answer ? 'is-answer' : ''}>
              <span className="review-option-label">{option.label}</span>
              <span className="review-option-text">{option.text}</span>
              {option.label === question.answer && (
                <span className="review-correct">Correct answer</span>
              )}
            </li>
          ))}
        </ul>
        <h3>Explanation</h3>
        <p className="review-stem">{question.explanation}</p>
        <p className="meta">
          Difficulty {question.difficulty} of 5
          {question.sourcePage !== null ? ` · Source page ${question.sourcePage}` : ''} · Version{' '}
          {question.version}
        </p>
      </section>

      <section className="account-card review-card" aria-labelledby="source-title">
        <h3 id="source-title">Where it came from</h3>
        <p>
          {question.pack.title} · {ORIGINS[question.origin]}
        </p>
        <p>Source: {question.pack.sourceTitle}</p>
        <p>Rights: {RIGHTS[question.pack.rights]}</p>
        {question.pack.rightsEvidence && <p>Evidence: {question.pack.rightsEvidence}</p>}
        {question.status === 'rejected' && question.rejectionReason && (
          <p>Rejected because: {question.rejectionReason}</p>
        )}
        {question.status === 'approved' && (
          <p>
            {question.publishable
              ? 'Approved, and the source rights are on record, so this question is cleared to be used for practice.'
              : 'Approved, but the source rights are not recorded yet, so it cannot be used for practice until an administrator records them.'}
          </p>
        )}
        {question.status !== 'approved' && !rightsKnown && (
          <p>
            The source rights are not recorded yet. You can still check the wording and the answer.
            Even after approval, this question cannot be used for practice until an administrator
            records the rights.
          </p>
        )}
      </section>

      {revisions.length > 0 && (
        <section className="account-card review-card">
          <details>
            <summary>Earlier versions ({revisions.length})</summary>
            <ul className="review-history">
              {revisions.map((revision) => (
                <li key={revision.version}>
                  <strong>Version {revision.version}</strong>
                  {revision.note ? ` · ${revision.note}` : ''}
                  <span className="review-row-stem">{preview(revision.snapshot.stem, 200)}</span>
                </li>
              ))}
            </ul>
          </details>
        </section>
      )}

      {mode === 'view' && (
        <section className="account-card review-card" aria-labelledby="actions-title">
          <h3 id="actions-title">Your decision</h3>
          {question.status === 'pending' && (
            <p>Approve only when the wording, the options and the correct answer are all right.</p>
          )}
          <div className="button-row">
            {question.status === 'pending' && (
              <button type="button" onClick={handleApprove} disabled={busy}>
                {busy ? 'Working…' : 'Approve'}
              </button>
            )}
            {question.status !== 'rejected' && (
              <button
                type="button"
                id="review-reject-button"
                className="btn-danger-outline"
                disabled={busy}
                onClick={(event) => openForm('reject', event)}
              >
                Reject
              </button>
            )}
            <button
              type="button"
              id="review-edit-button"
              className="btn-outline"
              disabled={busy}
              onClick={(event) => openForm('edit', event)}
            >
              Edit
            </button>
          </div>
        </section>
      )}

      {mode === 'reject' && (
        <section className="account-card account-card-danger review-card">
          <h3>Reject this question</h3>
          <form ref={formRef} onSubmit={handleReject} noValidate>
            <div className="field">
              <label htmlFor="reject-reason">Why is it being rejected?</label>
              <p className="hint" id="reject-hint">
                The author will see this. Be specific.
              </p>
              <textarea
                id="reject-reason"
                ref={reasonRef}
                rows={4}
                value={reason}
                maxLength={500}
                aria-describedby={reasonError ? 'reject-hint reject-error' : 'reject-hint'}
                aria-invalid={reasonError ? true : undefined}
                onChange={(event) => setReason(event.target.value)}
              />
              {reasonError && (
                <p className="error-text" id="reject-error">
                  {reasonError}
                </p>
              )}
            </div>
            {actionError && (
              <p className="alert" role="alert" ref={alertRef}>
                {actionError}
              </p>
            )}
            <div className="button-row">
              <button type="submit" className="btn-danger" disabled={busy}>
                {busy ? 'Rejecting…' : 'Reject question'}
              </button>
              <button type="button" className="btn-outline" onClick={closeForm} disabled={busy}>
                Cancel
              </button>
            </div>
          </form>
        </section>
      )}

      {mode === 'edit' && draft && (
        <section className="account-card review-card">
          <h3>Edit this question</h3>
          <p>
            Saving sends the question back to &ldquo;Waiting for review&rdquo;, so it needs a new
            approval. The earlier wording is kept in its history.
          </p>
          <form ref={formRef} onSubmit={handleEdit} noValidate>
            <div className="field">
              <label htmlFor="edit-stem">Question</label>
              <textarea
                id="edit-stem"
                ref={stemRef}
                rows={5}
                value={draft.stem}
                aria-invalid={errors.stem ? true : undefined}
                aria-describedby={errors.stem ? 'edit-stem-error' : undefined}
                onChange={(event) => change('stem', event.target.value)}
              />
              {errors.stem && (
                <p className="error-text" id="edit-stem-error">
                  {errors.stem}
                </p>
              )}
            </div>

            {draft.options.map((option, index) => (
              <div className="field" key={option.label}>
                <label htmlFor={`edit-option-${index}`}>Option {option.label}</label>
                <input
                  id={`edit-option-${index}`}
                  type="text"
                  value={option.text}
                  aria-invalid={errors.options[index] ? true : undefined}
                  aria-describedby={
                    errors.options[index] ? `edit-option-${index}-error` : undefined
                  }
                  onChange={(event) => changeOption(index, event.target.value)}
                />
                {errors.options[index] && (
                  <p className="error-text" id={`edit-option-${index}-error`}>
                    {errors.options[index]}
                  </p>
                )}
              </div>
            ))}
            <div className="button-row">
              <button
                type="button"
                className="btn-outline"
                onClick={addOption}
                disabled={draft.options.length >= 6}
              >
                Add an option
              </button>
              <button
                type="button"
                className="btn-outline"
                onClick={removeLastOption}
                disabled={draft.options.length <= 2}
              >
                Remove the last option
              </button>
            </div>

            <div className="field">
              <label htmlFor="edit-answer">Correct answer</label>
              <select
                id="edit-answer"
                value={draft.answer}
                onChange={(event) => change('answer', event.target.value as Label)}
              >
                {draft.options.map((option) => (
                  <option key={option.label} value={option.label}>
                    {option.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="field">
              <label htmlFor="edit-explanation">Explanation</label>
              <textarea
                id="edit-explanation"
                rows={4}
                value={draft.explanation}
                aria-invalid={errors.explanation ? true : undefined}
                aria-describedby={errors.explanation ? 'edit-explanation-error' : undefined}
                onChange={(event) => change('explanation', event.target.value)}
              />
              {errors.explanation && (
                <p className="error-text" id="edit-explanation-error">
                  {errors.explanation}
                </p>
              )}
            </div>

            <div className="field">
              <label htmlFor="edit-topic">Topic (optional)</label>
              <input
                id="edit-topic"
                type="text"
                value={draft.topic}
                aria-invalid={errors.topic ? true : undefined}
                aria-describedby={errors.topic ? 'edit-topic-error' : undefined}
                onChange={(event) => change('topic', event.target.value)}
              />
              {errors.topic && (
                <p className="error-text" id="edit-topic-error">
                  {errors.topic}
                </p>
              )}
            </div>

            <div className="field">
              <label htmlFor="edit-difficulty">Difficulty</label>
              <select
                id="edit-difficulty"
                value={draft.difficulty}
                onChange={(event) => change('difficulty', event.target.value)}
              >
                <option value="1">1 (easiest)</option>
                <option value="2">2</option>
                <option value="3">3</option>
                <option value="4">4</option>
                <option value="5">5 (hardest)</option>
              </select>
            </div>

            <div className="field">
              <label htmlFor="edit-note">What did you change? (optional)</label>
              <input
                id="edit-note"
                type="text"
                value={draft.note}
                aria-invalid={errors.note ? true : undefined}
                aria-describedby={errors.note ? 'edit-note-error' : undefined}
                onChange={(event) => change('note', event.target.value)}
              />
              {errors.note && (
                <p className="error-text" id="edit-note-error">
                  {errors.note}
                </p>
              )}
            </div>

            {actionError && (
              <p className="alert" role="alert" ref={alertRef}>
                {actionError}
              </p>
            )}
            <div className="button-row">
              <button type="submit" disabled={busy}>
                {busy ? 'Saving…' : 'Save changes'}
              </button>
              <button type="button" className="btn-outline" onClick={closeForm} disabled={busy}>
                Cancel
              </button>
            </div>
          </form>
        </section>
      )}
    </Frame>
  );
}

function DetailHead() {
  return (
    <div className="account-head">
      <h2 id="review-title" tabIndex={-1}>
        Review question
      </h2>
      <p className="meta">
        <a href="#review">&larr; Back to the list</a>
      </p>
    </div>
  );
}

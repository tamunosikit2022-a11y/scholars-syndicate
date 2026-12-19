import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { NoteReviewDetail, NoteReviewListItem } from '@scholars/shared';
import App from './App';
import { noteReviewFromHash } from './nav';
import { ada, fakeServer, json } from './testUtils';

const teacher = { ...ada, roles: ['student', 'teacher'] as string[] };
const admin = { ...ada, roles: ['admin'] as string[] };
const NID = '33333333-3333-4333-8333-333333333333';
const NID2 = '44444444-4444-4444-8444-444444444444';

const LIST = (status: string, offset = 0) =>
  `GET /api/teacher/notes?status=${status}&limit=20&offset=${offset}`;
const AI_PAUSED = 'GET /api/admin/class-notes/ai-paused';
const REQUEUE = (id = NID) => `POST /api/admin/class-notes/${id}/requeue-ai`;
const DETAIL = (id = NID) => `GET /api/teacher/notes/${id}`;
const APPROVE = (id = NID) => `POST /api/teacher/notes/${id}/approve`;
const REJECT = (id = NID) => `POST /api/teacher/notes/${id}/reject`;

const row = (over: Partial<NoteReviewListItem> = {}): NoteReviewListItem => ({
  id: NID,
  courseId: 'eng-201-1',
  courseCode: 'ENG 201',
  courseTitle: 'Engineering Mathematics',
  lectureDate: '2026-12-10',
  topic: 'Newton laws',
  status: 'awaiting_review',
  createdAt: '2026-12-11T09:00:00.000Z',
  ...over,
});

const note = (over: Partial<NoteReviewDetail> = {}): NoteReviewDetail => ({
  ...row(),
  originalUrl: 'https://notes.example.com/photo.jpg?signed=1',
  cleanedNotes: 'Force equals mass times acceleration.',
  explanation: 'The harder you push, the faster it speeds up.',
  reviewNote: null,
  reviewedAt: null,
  aiProvider: 'groq',
  ...over,
});

function server(extra: Record<string, () => Response | Promise<Response>> = {}, user = teacher) {
  return fakeServer({
    'GET /api/auth/me': () => json({ user }),
    'GET /api/me/journey': () => new Response(null, { status: 404 }),
    'GET /api/health': () =>
      json({ status: 'ok', db: 'up', version: '9.9.9', time: '2026-01-01T00:00:00.000Z' }),
    ...extra,
  });
}

const callsTo = (fake: ReturnType<typeof fakeServer>, key: string) =>
  fake.mock.calls.filter(([url, init]) => `${init?.method ?? 'GET'} ${url}` === key);
const bodyOf = (call: [string, RequestInit?] | undefined): unknown =>
  JSON.parse(String(call?.[1]?.body ?? 'null'));

async function openQueue() {
  window.location.hash = '#review/notes';
  render(<App />);
  return screen.findByRole('heading', { name: 'Review class notes' });
}
async function openNote(id = NID) {
  window.location.hash = `#review/notes/${id}`;
  render(<App />);
  return screen.findByText('Force equals mass times acceleration.');
}

beforeEach(() => {
  window.location.hash = '';
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.location.hash = '';
});

describe('the address', () => {
  it('recognises the notes screens and nothing else', () => {
    expect(noteReviewFromHash('#review/notes')).toEqual({ id: null });
    expect(noteReviewFromHash(`#review/notes/${NID}`)).toEqual({ id: NID });
    expect(noteReviewFromHash('#review/notes/not-an-id')).toEqual({ id: null });
    expect(noteReviewFromHash('#review')).toBeNull();
    expect(noteReviewFromHash(`#review/${NID}`)).toBeNull();
    expect(noteReviewFromHash('#account')).toBeNull();
  });
});

describe('who sees it', () => {
  it('sends a student who types the address back to Home', async () => {
    server({}, ada);
    window.location.hash = '#review/notes';
    render(<App />);
    await screen.findByRole('heading', { name: 'Welcome, Ada' });
    expect(screen.queryByRole('heading', { name: 'Review class notes' })).toBeNull();
  });

  it('lets the questions screen switch over to class notes and back', async () => {
    server({
      'GET /api/teacher/questions?status=pending&limit=20&offset=0': () =>
        json({ total: 0, questions: [] }),
      [LIST('awaiting_review')]: () => json({ total: 0, notes: [] }),
    });
    window.location.hash = '#review';
    render(<App />);
    await screen.findByRole('heading', { name: 'Review questions' });
    fireEvent.click(screen.getByRole('link', { name: 'Class notes' }));
    await screen.findByRole('heading', { name: 'Review class notes' });
    expect(screen.getByRole('link', { name: 'Class notes' }).getAttribute('aria-current')).toBe(
      'page',
    );
    fireEvent.click(screen.getByRole('link', { name: 'Questions' }));
    await screen.findByRole('heading', { name: 'Review questions' });
  });
});

describe('the queue', () => {
  it('lists the notes waiting, each linking to its own page', async () => {
    server({ [LIST('awaiting_review')]: () => json({ total: 1, notes: [row()] }) });
    await openQueue();
    const link = await screen.findByRole('link', { name: /ENG 201 · Newton laws/ });
    expect(link.getAttribute('href')).toBe(`#review/notes/${NID}`);
    expect(screen.getByRole('status').textContent).toBe('1 note');
    expect(link.textContent).toContain('Waiting for review');
  });

  it('says so when nothing is waiting', async () => {
    server({ [LIST('awaiting_review')]: () => json({ total: 0, notes: [] }) });
    await openQueue();
    await screen.findByText('No notes are waiting for review right now.');
  });

  it('switches filters and loads that list', async () => {
    const fake = server({
      [LIST('awaiting_review')]: () => json({ total: 0, notes: [] }),
      [LIST('approved')]: () =>
        json({ total: 1, notes: [row({ id: NID2, status: 'approved', topic: 'Old note' })] }),
    });
    await openQueue();
    fireEvent.click(await screen.findByRole('button', { name: 'Approved' }));
    await screen.findByRole('link', { name: /Old note/ });
    expect(callsTo(fake, LIST('approved')).length).toBe(1);
  });

  it('loads more without repeating a note', async () => {
    const first = Array.from({ length: 1 }, () => row());
    server({
      [LIST('awaiting_review')]: () => json({ total: 2, notes: first }),
      [LIST('awaiting_review', 1)]: () =>
        json({ total: 2, notes: [row(), row({ id: NID2, topic: 'Second note' })] }),
    });
    await openQueue();
    fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    await screen.findByRole('link', { name: /Second note/ });
    expect(screen.getAllByRole('link', { name: /ENG 201/ })).toHaveLength(2);
  });

  it('explains a failure in plain words and can try again', async () => {
    let calls = 0;
    server({
      [LIST('awaiting_review')]: () => {
        calls += 1;
        return calls === 1 ? json({ error: 'internal_error' }, 500) : json({ total: 0, notes: [] });
      },
    });
    await openQueue();
    await screen.findByRole('alert');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText('No notes are waiting for review right now.');
  });

  it('lets admins requeue parked AI notes but does not show recovery to teachers', async () => {
    const fake = server(
      {
        [LIST('awaiting_review')]: () => json({ total: 0, notes: [] }),
        [AI_PAUSED]: () =>
          json({
            notes: [
              {
                id: NID,
                courseId: 'eng-201-1',
                courseCode: 'ENG 201',
                lectureDate: '2026-12-10',
                topic: 'Newton laws',
                attempts: 5,
                lastError: 'ai_server_error',
              },
            ],
          }),
        [REQUEUE()]: () => json({ noteId: NID, status: 'awaiting_ai' }),
      },
      admin,
    );
    await openQueue();
    fireEvent.click(screen.getByRole('button', { name: 'AI-paused notes' }));
    await screen.findByText(/5 attempts · ai_server_error/);
    fireEvent.click(screen.getByRole('button', { name: 'Retry AI processing' }));
    await screen.findByText(/was returned to the AI queue/);
    expect(callsTo(fake, REQUEUE())).toHaveLength(1);

    cleanup();
    server({ [LIST('awaiting_review')]: () => json({ total: 0, notes: [] }) }, teacher);
    await openQueue();
    expect(screen.queryByRole('button', { name: 'AI-paused notes' })).toBeNull();
  });
});

describe('one note', () => {
  it('shows the photo next to both AI texts', async () => {
    server({ [DETAIL()]: () => json({ note: note() }) });
    await openNote();
    expect(screen.getByText('The harder you push, the faster it speeds up.')).toBeTruthy();
    const photo = screen.getByRole('img', { name: /handwritten notes for Newton laws/ });
    expect(photo.getAttribute('src')).toBe('https://notes.example.com/photo.jpg?signed=1');
    expect(screen.getByRole('button', { name: 'Approve note' })).toBeTruthy();
  });

  it('explains when there is no photo because storage is off', async () => {
    server({ [DETAIL()]: () => json({ note: note({ originalUrl: null }) }) });
    await openNote();
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByText(/photo storage is not switched on/)).toBeTruthy();
  });

  it('explains a photo that fails to load', async () => {
    server({ [DETAIL()]: () => json({ note: note() }) });
    await openNote();
    fireEvent.error(screen.getByRole('img'));
    await screen.findByText(/photo could not be loaded/);
  });

  it('says plainly when the note is gone', async () => {
    server({ [DETAIL()]: () => json({ error: 'not_found' }, 404) });
    window.location.hash = `#review/notes/${NID}`;
    render(<App />);
    await screen.findByText(/could not be found/);
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });
});

describe('approving', () => {
  it('approves, shows the new state, and offers no second approval', async () => {
    const fake = server({
      [DETAIL()]: () => json({ note: note() }),
      [APPROVE()]: () => json({ note: note({ status: 'approved' }) }),
    });
    await openNote();
    fireEvent.click(screen.getByRole('button', { name: 'Approve note' }));
    await screen.findByText(/The note was approved/);
    expect(callsTo(fake, APPROVE())).toHaveLength(1);
    expect(bodyOf(callsTo(fake, APPROVE())[0])).toEqual({});
    expect(screen.queryByRole('button', { name: 'Approve note' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Take this note down' })).toBeTruthy();
  });

  it('will not approve a note that is missing the AI text', async () => {
    server({ [DETAIL()]: () => json({ note: note({ cleanedNotes: null, explanation: null }) }) });
    window.location.hash = `#review/notes/${NID}`;
    render(<App />);
    const approve = await screen.findByRole('button', { name: 'Approve note' });
    expect((approve as HTMLButtonElement).disabled).toBe(true);
  });

  it('cannot be double-submitted', async () => {
    let release: (value: Response) => void = () => undefined;
    const fake = server({
      [DETAIL()]: () => json({ note: note() }),
      [APPROVE()]: () => new Promise<Response>((resolve) => (release = resolve)),
    });
    await openNote();
    const button = screen.getByRole('button', { name: 'Approve note' });
    fireEvent.click(button);
    fireEvent.click(button);
    await waitFor(() => expect(callsTo(fake, APPROVE())).toHaveLength(1));
    release(json({ note: note({ status: 'approved' }) }));
    await screen.findByText(/The note was approved/);
  });

  it('reloads the latest state when someone else decided first', async () => {
    let loads = 0;
    server({
      [DETAIL()]: () => {
        loads += 1;
        return json({
          note: loads === 1 ? note() : note({ status: 'rejected', reviewNote: 'Blurry.' }),
        });
      },
      [APPROVE()]: () => json({ error: 'invalid_state' }, 409),
    });
    await openNote();
    fireEvent.click(screen.getByRole('button', { name: 'Approve note' }));
    await screen.findByText(/Someone else already decided/);
    await screen.findByText('Rejected');
    expect(screen.getByText('Reason: Blurry.')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Approve note' })).toBeNull();
  });

  it('tells a teacher they cannot review their own note', async () => {
    server({
      [DETAIL()]: () => json({ note: note() }),
      [APPROVE()]: () => json({ error: 'own_note' }, 403),
    });
    await openNote();
    fireEvent.click(screen.getByRole('button', { name: 'Approve note' }));
    await screen.findByText(/cannot review a note you contributed yourself/);
  });
});

describe('rejecting', () => {
  it('needs a reason before anything is sent', async () => {
    const fake = server({ [DETAIL()]: () => json({ note: note() }) });
    await openNote();
    fireEvent.click(screen.getByRole('button', { name: 'Reject note' }));
    const reason = screen.getByLabelText('Why?');
    await waitFor(() => expect(document.activeElement).toBe(reason));
    fireEvent.change(reason, { target: { value: ' a ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Reject note', hidden: false }));
    await screen.findByText('Write a reason of at least 3 characters.');
    expect(callsTo(fake, REJECT())).toHaveLength(0);
    expect(reason.getAttribute('aria-invalid')).toBe('true');
  });

  it('sends the trimmed reason and shows the result', async () => {
    const fake = server({
      [DETAIL()]: () => json({ note: note() }),
      [REJECT()]: () =>
        json({ note: note({ status: 'rejected', reviewNote: 'The AI mixed up two formulas.' }) }),
    });
    await openNote();
    fireEvent.click(screen.getByRole('button', { name: 'Reject note' }));
    fireEvent.change(screen.getByLabelText('Why?'), {
      target: { value: '  The AI mixed up two formulas.  ' },
    });
    fireEvent.click(screen.getAllByRole('button', { name: 'Reject note' }).at(-1)!);
    await screen.findByText(/The note was rejected/);
    expect(bodyOf(callsTo(fake, REJECT())[0])).toEqual({ reason: 'The AI mixed up two formulas.' });
    expect(screen.getByText('Reason: The AI mixed up two formulas.')).toBeTruthy();
  });

  it('can be cancelled without sending anything', async () => {
    const fake = server({ [DETAIL()]: () => json({ note: note() }) });
    await openNote();
    fireEvent.click(screen.getByRole('button', { name: 'Reject note' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByLabelText('Why?')).toBeNull();
    expect(callsTo(fake, REJECT())).toHaveLength(0);
    await waitFor(() =>
      expect(document.activeElement).toBe(document.getElementById('note-reject-button')),
    );
  });

  it('offers to take an approved note down, and not to approve it again', async () => {
    server({ [DETAIL()]: () => json({ note: note({ status: 'approved' }) }) });
    await openNote();
    expect(screen.queryByRole('button', { name: 'Approve note' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Take this note down' })).toBeTruthy();
  });

  it('shows the AI’s own rejection reasons in plain words and offers no actions', async () => {
    server({
      [DETAIL()]: () =>
        json({
          note: note({
            status: 'rejected',
            cleanedNotes: null,
            explanation: null,
            reviewNote: 'ai:unreadable',
          }),
        }),
    });
    window.location.hash = `#review/notes/${NID}`;
    render(<App />);
    await screen.findByText('Reason: The AI could not read this photo.');
    expect(screen.queryByRole('button', { name: /Approve|Reject|down/ })).toBeNull();
  });
});

describe('spotting copies', () => {
  const SIMILAR = (id = NID) => `GET /api/teacher/notes/${id}/similar`;
  const DUPLICATE = (id = NID) => `POST /api/teacher/notes/${id}/duplicate`;
  const original = {
    ...row({ id: NID2, status: 'approved', topic: 'Newton laws (full class)' }),
    excerpt: 'Force equals mass times acceleration, with worked examples.',
  };
  const waitingOther = {
    ...row({ id: '55555555-5555-4555-8555-555555555555', topic: 'Newton again' }),
    excerpt: null,
  };

  it('lists other notes of the same lecture, linking to each', async () => {
    server({
      [DETAIL()]: () => json({ note: note() }),
      [SIMILAR()]: () => json({ notes: [original, waitingOther] }),
    });
    await openNote();
    await screen.findByRole('heading', { name: 'Other notes for this lecture' });
    expect(
      screen.getByRole('link', { name: 'Newton laws (full class)' }).getAttribute('href'),
    ).toBe(`#review/notes/${NID2}`);
    expect(screen.getByText(/with worked examples/)).toBeTruthy();
    // Only an approved note can be named as the original.
    expect(screen.getAllByRole('button', { name: /is a copy of/ })).toHaveLength(1);
  });

  it('says so when there is nothing else, and when the check fails (and can retry)', async () => {
    let tries = 0;
    server({
      [DETAIL()]: () => json({ note: note() }),
      [SIMILAR()]: () => {
        tries += 1;
        return tries === 1 ? json({ error: 'server_error' }, 500) : json({ notes: [] });
      },
    });
    await openNote();
    await screen.findByText(/could not check for other notes/);
    // The page still works: the teacher can approve without the check.
    expect(screen.getByRole('button', { name: 'Approve note' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await screen.findByText(/No other notes were found/);
  });

  it('asks first, then marks the note as a copy and says what it means', async () => {
    const fake = server({
      [DETAIL()]: () => json({ note: note() }),
      [SIMILAR()]: () => json({ notes: [original] }),
      [DUPLICATE()]: () => json({ ok: true }),
    });
    await openNote();
    fireEvent.click(await screen.findByRole('button', { name: /is a copy of/ }));
    // Nothing is sent until the teacher confirms.
    expect(callsTo(fake, DUPLICATE())).toHaveLength(0);
    const heading = screen.getByRole('heading', { name: 'Mark this note as a copy?' });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, mark as a copy' }));
    const done = await screen.findByRole('heading', { name: 'Marked as a copy' });
    await waitFor(() => expect(document.activeElement).toBe(done));
    expect(callsTo(fake, DUPLICATE())).toHaveLength(1);
    expect(bodyOf(callsTo(fake, DUPLICATE())[0])).toEqual({ originalId: NID2 });
    expect(screen.getByText(/Students cannot see it and it earns no point/)).toBeTruthy();
    expect(screen.getByRole('link', { name: /Back to the notes list/ })).toBeTruthy();
  });

  it('can be cancelled without sending anything, returning focus to the button', async () => {
    const fake = server({
      [DETAIL()]: () => json({ note: note() }),
      [SIMILAR()]: () => json({ notes: [original] }),
    });
    await openNote();
    const open = await screen.findByRole('button', { name: /is a copy of/ });
    fireEvent.click(open);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('heading', { name: 'Mark this note as a copy?' })).toBeNull();
    await waitFor(() => expect(document.activeElement).toBe(open));
    expect(callsTo(fake, DUPLICATE())).toHaveLength(0);
  });

  it('cannot be double-submitted', async () => {
    let release: (value: Response) => void = () => undefined;
    const fake = server({
      [DETAIL()]: () => json({ note: note() }),
      [SIMILAR()]: () => json({ notes: [original] }),
      [DUPLICATE()]: () => new Promise<Response>((resolve) => (release = resolve)),
    });
    await openNote();
    fireEvent.click(await screen.findByRole('button', { name: /is a copy of/ }));
    const confirm = screen.getByRole('button', { name: 'Yes, mark as a copy' });
    // Two clicks inside one render, like a fast double-tap: only the guard stops the second.
    act(() => {
      confirm.click();
      confirm.click();
    });
    await waitFor(() => expect(callsTo(fake, DUPLICATE())).toHaveLength(1));
    release(json({ ok: true }));
    await screen.findByRole('heading', { name: 'Marked as a copy' });
  });

  it('explains a refused original and refreshes the list', async () => {
    let lists = 0;
    server({
      [DETAIL()]: () => json({ note: note() }),
      [SIMILAR()]: () => {
        lists += 1;
        return json({ notes: lists === 1 ? [original] : [] });
      },
      [DUPLICATE()]: () => json({ error: 'invalid_original' }, 422),
    });
    await openNote();
    fireEvent.click(await screen.findByRole('button', { name: /is a copy of/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, mark as a copy' }));
    await screen.findByText(/can no longer be used as the original/);
    await screen.findByText(/No other notes were found/);
    expect(screen.getByRole('button', { name: 'Approve note' })).toBeTruthy();
  });

  it('tells a teacher they cannot settle a case with their own note', async () => {
    server({
      [DETAIL()]: () => json({ note: note() }),
      [SIMILAR()]: () => json({ notes: [original] }),
      [DUPLICATE()]: () => json({ error: 'own_note' }, 403),
    });
    await openNote();
    fireEvent.click(await screen.findByRole('button', { name: /is a copy of/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, mark as a copy' }));
    await screen.findByText(/cannot review a note you contributed/);
  });

  it('does not offer the check for a note that is already decided', async () => {
    const fake = server({
      [DETAIL()]: () => json({ note: note({ status: 'approved' }) }),
    });
    await openNote();
    expect(screen.queryByRole('heading', { name: 'Other notes for this lecture' })).toBeNull();
    expect(callsTo(fake, SIMILAR())).toHaveLength(0);
  });
});

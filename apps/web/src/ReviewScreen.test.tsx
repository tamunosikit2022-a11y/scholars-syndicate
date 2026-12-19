import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ReviewListItem, ReviewQuestion } from '@scholars/shared';
import App from './App';
import { ada, fakeServer, json } from './testUtils';

const teacher = { ...ada, roles: ['student', 'teacher'] as string[] };
const QID = '11111111-1111-4111-8111-111111111111';
const QID2 = '22222222-2222-4222-8222-222222222222';

const LIST = (status: string, offset = 0) =>
  `GET /api/teacher/questions?status=${status}&limit=20&offset=${offset}`;
const DETAIL = (id = QID) => `GET /api/teacher/questions/${id}`;

const row = (over: Partial<ReviewListItem> = {}): ReviewListItem => ({
  id: QID,
  referenceId: 'bio-001',
  exam: 'jamb',
  origin: 'past_question',
  subject: 'Biology',
  topic: 'Cells',
  stem: 'Which organelle produces most of the cell’s energy?',
  status: 'pending',
  version: 1,
  packTitle: 'Biology practice',
  rights: 'unknown',
  publishable: false,
  ...over,
});

const question = (over: Partial<ReviewQuestion> = {}): ReviewQuestion => ({
  id: QID,
  referenceId: 'bio-001',
  exam: 'jamb',
  origin: 'past_question',
  year: 2019,
  subject: 'Biology',
  topic: 'Cells',
  stem: 'Which organelle produces most of the cell’s energy?',
  options: [
    { label: 'A', text: 'Nucleus' },
    { label: 'B', text: 'Mitochondrion' },
    { label: 'C', text: 'Ribosome' },
  ],
  answer: 'B',
  explanation: 'Mitochondria make most of the ATP.',
  difficulty: 2,
  sourcePage: 12,
  status: 'pending',
  rejectionReason: null,
  reviewedAt: null,
  version: 1,
  pack: {
    id: 'pack-1',
    title: 'Biology practice',
    sourceTitle: 'JAMB 2019 Biology',
    rights: 'unknown',
    rightsEvidence: null,
  },
  publishable: false,
  ...over,
});

const detail = (q: ReviewQuestion, revisions: unknown[] = []) => json({ question: q, revisions });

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
  window.location.hash = '#review';
  render(<App />);
  return screen.findByRole('heading', { name: 'Review questions' });
}

async function openQuestion(id = QID) {
  window.location.hash = `#review/${id}`;
  render(<App />);
  return screen.findByRole('heading', { name: 'Review question' });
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

describe('who sees the Review tab', () => {
  it('does not show it to a student, and #review simply lands on Home', async () => {
    window.location.hash = '#review';
    server({}, ada);
    render(<App />);
    await screen.findByRole('heading', { name: 'Welcome, Ada' });
    expect(screen.queryByRole('link', { name: 'Review' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Review questions' })).toBeNull();
  });

  it('shows it to a teacher, between Home and Account', async () => {
    server({ [LIST('pending')]: () => json({ total: 0, questions: [] }) });
    await openQueue();
    // Only the bottom tab bar: the questions / class notes switch on the screen has its own links.
    const tabBar = within(screen.getByRole('navigation', { name: 'Main' }));
    const links = tabBar.getAllByRole('link').map((link) => link.textContent);
    expect(links).toEqual(['Home', 'Review', 'Account']);
    expect(screen.getByRole('link', { name: 'Review' }).getAttribute('aria-current')).toBe('page');
  });

  it('shows it to an administrator', async () => {
    server(
      { [LIST('pending')]: () => json({ total: 0, questions: [] }) },
      {
        ...ada,
        roles: ['admin'],
      },
    );
    await openQueue();
    expect(screen.getByRole('link', { name: 'Review' })).toBeTruthy();
  });
});

describe('the review queue', () => {
  it('lists the questions waiting for review, with a count', async () => {
    server({ [LIST('pending')]: () => json({ total: 1, questions: [row()] }) });
    await openQueue();
    expect(await screen.findByText('1 question')).toBeTruthy();
    expect(screen.getByRole('link', { name: /Biology · JAMB/ })).toBeTruthy();
    expect(screen.getByText(/Which organelle produces most/)).toBeTruthy();
  });

  it('asks the server for the chosen status when the filter changes', async () => {
    const fake = server({
      [LIST('pending')]: () => json({ total: 0, questions: [] }),
      [LIST('approved')]: () =>
        json({
          total: 1,
          questions: [row({ status: 'approved', rights: 'owned', publishable: true })],
        }),
    });
    await openQueue();
    fireEvent.click(screen.getByRole('button', { name: 'Approved' }));
    expect(await screen.findByText('Rights on record')).toBeTruthy();
    expect(callsTo(fake, LIST('approved')).length).toBe(1);
    expect(screen.getByRole('button', { name: 'Approved' }).getAttribute('aria-pressed')).toBe(
      'true',
    );
  });

  it('says plainly when nothing is waiting', async () => {
    server({ [LIST('pending')]: () => json({ total: 0, questions: [] }) });
    await openQueue();
    expect(await screen.findByText('Nothing is waiting for review right now.')).toBeTruthy();
  });

  it('explains a failure and lets the teacher try again', async () => {
    let fail = true;
    server({
      [LIST('pending')]: () =>
        fail ? Promise.reject(new TypeError('offline')) : json({ total: 1, questions: [row()] }),
    });
    await openQueue();
    expect((await screen.findByRole('alert')).textContent).toMatch(/could not reach the server/i);
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('1 question')).toBeTruthy();
  });

  it('loads more questions without repeating any', async () => {
    const fake = server({
      [LIST('pending')]: () => json({ total: 2, questions: [row()] }),
      [LIST('pending', 1)]: () =>
        json({ total: 2, questions: [row(), row({ id: QID2, subject: 'Chemistry' })] }),
    });
    await openQueue();
    fireEvent.click(await screen.findByRole('button', { name: 'Load more' }));
    expect(await screen.findByRole('link', { name: /Chemistry · JAMB/ })).toBeTruthy();
    expect(screen.getAllByRole('link', { name: /Biology · JAMB/ })).toHaveLength(1);
    expect(screen.queryByRole('button', { name: 'Load more' })).toBeNull();
    expect(callsTo(fake, LIST('pending', 1))).toHaveLength(1);
  });

  it('opens a question from the list', async () => {
    server({
      [LIST('pending')]: () => json({ total: 1, questions: [row()] }),
      [DETAIL()]: () => detail(question()),
    });
    await openQueue();
    fireEvent.click(await screen.findByRole('link', { name: /Biology · JAMB/ }));
    expect(await screen.findByRole('heading', { name: 'Review question' })).toBeTruthy();
    expect(await screen.findByText('Mitochondrion')).toBeTruthy();
    expect(window.location.hash).toBe(`#review/${QID}`);
  });
});

describe('reviewing one question', () => {
  it('shows the options, marks the correct answer in words, and where it came from', async () => {
    server({ [DETAIL()]: () => detail(question()) });
    await openQuestion();
    expect(await screen.findByText('Correct answer')).toBeTruthy();
    expect(screen.getByText('Source: JAMB 2019 Biology')).toBeTruthy();
    expect(screen.getByText('Rights: Not recorded yet')).toBeTruthy();
    expect(screen.getByText(/cannot be used for practice until an administrator/)).toBeTruthy();
  });

  it('shows earlier versions when there are some', async () => {
    server({
      [DETAIL()]: () =>
        detail(question({ version: 2 }), [
          {
            version: 1,
            snapshot: { stem: 'The old wording of the question' },
            note: 'Fixed a typo',
            editedAt: '2026-11-20T10:00:00.000Z',
          },
        ]),
    });
    await openQuestion();
    expect(await screen.findByText('Earlier versions (1)')).toBeTruthy();
    expect(screen.getByText('The old wording of the question')).toBeTruthy();
  });

  it('explains when the question cannot be found', async () => {
    server({ [DETAIL()]: () => json({ error: 'not_found' }, 404) });
    await openQuestion();
    expect((await screen.findByRole('alert')).textContent).toMatch(/could not be found/i);
    expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull();
  });

  it('approves the exact version it was looking at', async () => {
    const fake = server({
      [DETAIL()]: () => detail(question({ version: 3 })),
      [`POST /api/teacher/questions/${QID}/approve`]: () =>
        json({ question: question({ version: 3, status: 'approved' }) }),
    });
    await openQuestion();
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    expect(await screen.findByText('Approved.')).toBeTruthy();
    expect(bodyOf(callsTo(fake, `POST /api/teacher/questions/${QID}/approve`)[0])).toEqual({
      expectedVersion: 3,
    });
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(
      screen.getByText(/source rights are not recorded yet, so it cannot be used/),
    ).toBeTruthy();
  });

  it('says so, and shows the latest version, when someone else changed it first', async () => {
    let latest = question({ version: 1 });
    server({
      [DETAIL()]: () => detail(latest),
      [`POST /api/teacher/questions/${QID}/approve`]: () => {
        latest = question({ version: 2, stem: 'A newer wording of the question' });
        return json({ error: 'version_conflict' }, 409);
      },
    });
    await openQuestion();
    fireEvent.click(await screen.findByRole('button', { name: 'Approve' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Someone changed this question/);
    expect(await screen.findByText('A newer wording of the question')).toBeTruthy();
    // The reviewer can now approve the newer version knowingly.
    expect(screen.getByRole('button', { name: 'Approve' })).toBeTruthy();
  });

  it('only sends one approval even if the button is pressed twice', async () => {
    let release: () => void = () => undefined;
    const fake = server({
      [DETAIL()]: () => detail(question()),
      [`POST /api/teacher/questions/${QID}/approve`]: () =>
        new Promise<Response>((resolve) => {
          release = () => resolve(json({ question: question({ status: 'approved' }) }));
        }),
    });
    await openQuestion();
    const button = await screen.findByRole('button', { name: 'Approve' });
    fireEvent.click(button);
    fireEvent.click(button);
    release();
    await screen.findByText('Approved.');
    expect(callsTo(fake, `POST /api/teacher/questions/${QID}/approve`)).toHaveLength(1);
  });

  it('needs a reason to reject, then sends it with the version', async () => {
    const fake = server({
      [DETAIL()]: () => detail(question()),
      [`POST /api/teacher/questions/${QID}/reject`]: () =>
        json({
          question: question({ status: 'rejected', rejectionReason: 'The answer key is wrong' }),
        }),
    });
    await openQuestion();
    fireEvent.click(await screen.findByRole('button', { name: 'Reject' }));

    fireEvent.click(screen.getByRole('button', { name: 'Reject question' }));
    expect(screen.getByText(/Give a reason of at least 3 characters/)).toBeTruthy();
    expect(callsTo(fake, `POST /api/teacher/questions/${QID}/reject`)).toHaveLength(0);

    fireEvent.change(screen.getByRole('textbox', { name: /Why is it being rejected/ }), {
      target: { value: 'The answer key is wrong' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Reject question' }));

    expect(await screen.findByText('Rejected.')).toBeTruthy();
    expect(bodyOf(callsTo(fake, `POST /api/teacher/questions/${QID}/reject`)[0])).toEqual({
      expectedVersion: 1,
      reason: 'The answer key is wrong',
    });
    expect(screen.getByText('Rejected because: The answer key is wrong')).toBeTruthy();
    // A rejected question can only be edited.
    expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Reject' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Edit' })).toBeTruthy();
  });

  it('closes the reject form with Cancel and gives focus back to the Reject button', async () => {
    server({ [DETAIL()]: () => detail(question()) });
    await openQuestion();
    fireEvent.click(await screen.findByRole('button', { name: 'Reject' }));
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('textbox', { name: /Why is it being rejected/ })).toBeNull();
    await waitFor(() => expect(document.activeElement?.id).toBe('review-reject-button'));
  });

  it('explains each mistake next to its field and sends nothing until it is fixed', async () => {
    const fake = server({ [DETAIL()]: () => detail(question()) });
    await openQuestion();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));

    fireEvent.change(screen.getByRole('textbox', { name: 'Question' }), {
      target: { value: 'Hi' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'Option C' }), {
      target: { value: '  ' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: 'Explanation' }), {
      target: { value: '' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(screen.getByText('Write the question in at least 5 characters.')).toBeTruthy();
    expect(screen.getByText('Fill in this option, or remove it.')).toBeTruthy();
    expect(screen.getByText('Explain the answer in at least 5 characters.')).toBeTruthy();
    expect(document.activeElement).toBe(screen.getByRole('textbox', { name: 'Question' }));
    expect(callsTo(fake, `PUT /api/teacher/questions/${QID}`)).toHaveLength(0);
  });

  it('saves an edit, sends the version, and says the question needs a new approval', async () => {
    let current = question({ version: 1, status: 'approved' });
    const fake = server({
      [DETAIL()]: () => detail(current),
      [`PUT /api/teacher/questions/${QID}`]: () => {
        current = question({ version: 2, status: 'pending', stem: 'Which organelle makes ATP?' });
        return json({ question: current });
      },
    });
    await openQuestion();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    fireEvent.change(screen.getByRole('textbox', { name: 'Question' }), {
      target: { value: '  Which organelle makes ATP?  ' },
    });
    fireEvent.change(screen.getByRole('textbox', { name: /What did you change/ }), {
      target: { value: 'Shortened the stem' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText(/needs a new approval/)).toBeTruthy();
    expect(await screen.findByText('Which organelle makes ATP?')).toBeTruthy();
    const sent = bodyOf(callsTo(fake, `PUT /api/teacher/questions/${QID}`)[0]) as Record<
      string,
      unknown
    >;
    expect(sent).toMatchObject({
      expectedVersion: 1,
      stem: 'Which organelle makes ATP?',
      answer: 'B',
      topic: 'Cells',
      difficulty: 2,
      note: 'Shortened the stem',
    });
    expect(sent.options).toHaveLength(3);
    // It is pending again, so it can be approved again.
    expect(screen.getByRole('button', { name: 'Approve' })).toBeTruthy();
  });

  it('keeps the correct answer valid when the last option is removed', async () => {
    const fake = server({
      [DETAIL()]: () => detail(question({ answer: 'C' })),
      [`PUT /api/teacher/questions/${QID}`]: () => json({ question: question({ version: 2 }) }),
    });
    await openQuestion();
    fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
    fireEvent.click(screen.getByRole('button', { name: 'Remove the last option' }));
    expect(screen.queryByRole('textbox', { name: 'Option C' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
    await screen.findByText(/needs a new approval/);
    const sent = bodyOf(callsTo(fake, `PUT /api/teacher/questions/${QID}`)[0]) as {
      answer: string;
      options: unknown[];
    };
    expect(sent.options).toHaveLength(2);
    expect(sent.answer).toBe('A');
  });
});

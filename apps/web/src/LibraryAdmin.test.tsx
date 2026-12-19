import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_LIBRARY_PDF_BYTES, type LibraryMaterial } from '@scholars/shared';
import App from './App';
import { titleFromFileName } from './LibraryAdmin';
import { ada, fakeServer, health, json } from './testUtils';

vi.mock('./gsi', () => ({ loadGoogleIdentity: () => Promise.reject(new Error('not needed')) }));

const admin = { ...ada, roles: ['admin'] as string[] };
const teacher = { ...ada, roles: ['teacher'] as string[] };
const COURSE = 'get-211-student-reported'; // the first course in the catalogue list
const MID = '77777777-7777-4777-8777-777777777777';
const MID2 = '88888888-8888-4888-8888-888888888888';
const STORAGE = 'https://library.example.com/course-library/';

const ADMIN_LIST = `GET /api/admin/library?courseId=${COURSE}`;
const GRANT = 'POST /api/admin/library/uploads';
const COMPLETE = (id: string) => `POST /api/admin/library/${id}/complete`;
const REMOVE = (id: string) => `DELETE /api/admin/library/${id}`;
const PUT = (id: string) => `PUT ${STORAGE}${id}.pdf?put=1`;

type Routes = Record<string, () => Response | Promise<Response>>;

const row = (over: Partial<LibraryMaterial> = {}): LibraryMaterial => ({
  id: MID,
  courseId: COURSE,
  courseCode: 'GET 211',
  title: 'Old handout',
  category: 'lecture_notes',
  byteSize: 300 * 1024,
  createdAt: '2026-12-18T09:00:00.000Z',
  ...over,
});

function server(extra: Routes = {}, user = admin) {
  return fakeServer({
    'GET /api/auth/me': () => json({ user }),
    'GET /api/health': () => json(health('up')),
    [ADMIN_LIST]: () => json({ materials: [] }),
    ...extra,
  });
}

const grantFor = (id: string) =>
  json(
    {
      duplicate: false,
      materialId: id,
      uploadUrl: `${STORAGE}${id}.pdf?put=1`,
      headers: { 'Content-Type': 'application/pdf' },
      expiresAt: '2026-12-19T10:10:00.000Z',
    },
    201,
  );

function pdfFile(name = 'Engineering_Maths-2026.pdf', content = '%PDF-1.7 hello') {
  const file = new File([content], name, { type: 'application/pdf' });
  if (typeof file.arrayBuffer !== 'function') {
    Object.defineProperty(file, 'arrayBuffer', {
      value: async () => new TextEncoder().encode(content).buffer,
    });
  }
  return file;
}

const callsTo = (fake: ReturnType<typeof fakeServer>, key: string) =>
  fake.mock.calls.filter(([url, init]) => `${init?.method ?? 'GET'} ${url}` === key);
const bodyOf = (call: [string, RequestInit?] | undefined): Record<string, unknown> =>
  JSON.parse(String(call?.[1]?.body ?? 'null'));

async function openLibrary() {
  window.location.hash = '#review/library';
  render(<App />);
  await screen.findByRole('heading', { name: 'Course library' });
}

function choose(files: File[]) {
  fireEvent.change(screen.getByLabelText(/PDF files/), { target: { files } });
}
const addButton = (n: number) => screen.getByRole('button', { name: new RegExp(`^Add ${n} PDF`) });

beforeEach(() => {
  window.location.hash = '';
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('titles from file names', () => {
  it.each([
    ['Engineering_Maths-2026.pdf', 'Engineering Maths 2026'],
    ['  spaced   out .PDF', 'spaced out'],
    ['plain.pdf', 'plain'],
    [`${'a'.repeat(200)}.pdf`, 'a'.repeat(160)],
  ])('turns %j into %j', (name, title) => {
    expect(titleFromFileName(name)).toBe(title);
  });
});

describe('who sees the library admin screen', () => {
  it('gives administrators a Library tab beside Questions and Class notes', async () => {
    server();
    await openLibrary();
    const nav = screen.getByRole('navigation', { name: 'What to review' });
    expect(within(nav).getByRole('link', { name: 'Library' }).getAttribute('aria-current')).toBe(
      'page',
    );
    expect(within(nav).getByRole('link', { name: 'Questions' })).toBeTruthy();
  });

  it('does not show teachers the Library tab, and sends them to the question queue instead', async () => {
    server({}, teacher);
    window.location.hash = '#review/library';
    render(<App />);
    await screen.findByRole('navigation', { name: 'What to review' });
    expect(screen.queryByRole('link', { name: 'Library' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Course library' })).toBeNull();
  });

  it('lists what is already in the course library', async () => {
    server({ [ADMIN_LIST]: () => json({ materials: [row()] }) });
    await openLibrary();
    expect(await screen.findByText('Old handout')).toBeTruthy();
    expect(screen.getByText('GET 211 · Lecture notes · 300 KB')).toBeTruthy();
  });
});

describe('adding PDFs', () => {
  it('checks, uploads straight to storage, finishes, and refreshes the list', async () => {
    let listed = 0;
    const fake = server({
      [ADMIN_LIST]: () => {
        listed += 1;
        return json({
          materials: listed === 1 ? [] : [row({ id: MID, title: 'Engineering Maths 2026' })],
        });
      },
      [GRANT]: () => grantFor(MID),
      [PUT(MID)]: () => new Response(null, { status: 200 }),
      [COMPLETE(MID)]: () => json({ materialId: MID, status: 'ready' }),
    });
    await openLibrary();
    choose([pdfFile()]);
    expect(
      (screen.getByLabelText('Title for Engineering_Maths-2026.pdf') as HTMLInputElement).value,
    ).toBe('Engineering Maths 2026');
    fireEvent.change(screen.getByLabelText('What kind of document is it?'), {
      target: { value: 'past_questions' },
    });
    fireEvent.click(addButton(1));

    expect(await screen.findByText(/Added$/)).toBeTruthy();
    const request = bodyOf(callsTo(fake, GRANT)[0] as [string, RequestInit?]);
    expect(request).toMatchObject({
      courseId: COURSE,
      title: 'Engineering Maths 2026',
      category: 'past_questions',
      contentType: 'application/pdf',
      byteSize: 14,
    });
    expect(String(request.sha256)).toMatch(/^[A-Za-z0-9+/]{43}=$/);
    const put = callsTo(fake, PUT(MID))[0]!;
    expect(put[1]?.headers).toEqual({ 'Content-Type': 'application/pdf' });
    expect(put[1]?.credentials).toBeUndefined(); // no cookies go to the storage host
    expect(await screen.findByText('GET 211 · Lecture notes · 300 KB')).toBeTruthy();
    expect(callsTo(fake, ADMIN_LIST)).toHaveLength(2);
  });

  it('says so when the same PDF is already in the course, and uploads nothing', async () => {
    const fake = server({
      [GRANT]: () => json({ duplicate: true, materialId: MID, title: 'Old handout' }),
    });
    await openLibrary();
    choose([pdfFile()]);
    fireEvent.click(addButton(1));
    expect(await screen.findByText(/Already in this course’s library/)).toBeTruthy();
    expect(fake.mock.calls.some(([url]) => String(url).startsWith(STORAGE))).toBe(false);
  });

  it.each([
    [
      'a file that is not a PDF',
      () => new File(['x'], 'notes.docx', { type: 'application/msword' }),
      /Only PDF files/,
    ],
    ['an empty file', () => pdfFile('empty.pdf', ''), /This file is empty/],
    ['a title that is too short', () => pdfFile('ab.pdf'), /title of at least 3 characters/],
  ])('refuses %s before contacting the server', async (_name, make, message) => {
    const fake = server();
    await openLibrary();
    choose([make()]);
    fireEvent.click(addButton(1));
    expect(await screen.findByText(message)).toBeTruthy();
    expect(callsTo(fake, GRANT)).toHaveLength(0);
  });

  it('refuses a PDF over the size limit', async () => {
    const fake = server();
    await openLibrary();
    const big = pdfFile('huge.pdf');
    Object.defineProperty(big, 'size', { value: MAX_LIBRARY_PDF_BYTES + 1 });
    choose([big]);
    fireEvent.click(addButton(1));
    expect(await screen.findByText(/This PDF is over 50\.0 MB/)).toBeTruthy();
    expect(callsTo(fake, GRANT)).toHaveLength(0);
  });

  it('explains a refusal from storage, and lets the admin try that file again', async () => {
    let attempts = 0;
    server({
      [GRANT]: () => grantFor(MID),
      [PUT(MID)]: () => {
        attempts += 1;
        return new Response('denied', { status: attempts === 1 ? 403 : 200 });
      },
      [COMPLETE(MID)]: () => json({ materialId: MID, status: 'ready' }),
    });
    await openLibrary();
    choose([pdfFile()]);
    fireEvent.click(addButton(1));
    expect(await screen.findByText(/could not be sent to storage/)).toBeTruthy();
    fireEvent.click(addButton(1));
    expect(await screen.findByText(/Added$/)).toBeTruthy();
    expect(attempts).toBe(2);
  });

  it('retries once with a fresh link when the connection drops during the upload', async () => {
    let grants = 0;
    let puts = 0;
    server({
      [GRANT]: () => {
        grants += 1;
        return grantFor(MID);
      },
      [PUT(MID)]: () => {
        puts += 1;
        if (puts === 1) throw new TypeError('network down');
        return new Response(null, { status: 200 });
      },
      [COMPLETE(MID)]: () => json({ materialId: MID, status: 'ready' }),
    });
    await openLibrary();
    choose([pdfFile()]);
    fireEvent.click(addButton(1));
    expect(await screen.findByText(/Added$/)).toBeTruthy();
    expect({ grants, puts }).toEqual({ grants: 2, puts: 2 });
  });

  it('shows the server’s reason when the stored file does not match', async () => {
    server({
      [GRANT]: () => grantFor(MID),
      [PUT(MID)]: () => new Response(null, { status: 200 }),
      [COMPLETE(MID)]: () => json({ error: 'upload_mismatch' }, 422),
    });
    await openLibrary();
    choose([pdfFile()]);
    fireEvent.click(addButton(1));
    expect(await screen.findByText(/did not match the PDF you chose/)).toBeTruthy();
  });

  it('uploads at most three files at the same time', async () => {
    const ids = ['a', 'b', 'c', 'd', 'e'].map((x) => `0000000${x}-0000-4000-8000-000000000000`);
    let next = 0;
    let inFlight = 0;
    let peak = 0;
    const releases: (() => void)[] = [];
    const routes: Routes = {
      [GRANT]: () => grantFor(ids[next++]!),
    };
    for (const id of ids) {
      routes[PUT(id)] = () =>
        new Promise<Response>((resolve) => {
          inFlight += 1;
          peak = Math.max(peak, inFlight);
          releases.push(() => {
            inFlight -= 1;
            resolve(new Response(null, { status: 200 }));
          });
        });
      routes[COMPLETE(id)] = () => json({ materialId: id, status: 'ready' });
    }
    server(routes);
    await openLibrary();
    choose(
      ['one', 'two', 'three', 'four', 'five'].map((name) => pdfFile(`${name}.pdf`, `%PDF-${name}`)),
    );
    fireEvent.click(addButton(5));
    await waitFor(() => expect(releases).toHaveLength(3));
    expect(peak).toBe(3);
    await act(async () => releases.shift()?.());
    await waitFor(() => expect(releases).toHaveLength(3)); // a fourth started as one finished
    while (releases.length > 0) await act(async () => releases.shift()?.());
    await waitFor(() => expect(screen.getAllByText(/Added$/)).toHaveLength(5));
    expect(peak).toBe(3);
  });

  it('keeps the course and kind that were chosen when the upload started', async () => {
    const fake = server({
      [GRANT]: () => grantFor(MID),
      [PUT(MID)]: () => new Response(null, { status: 200 }),
      [COMPLETE(MID)]: () => json({ materialId: MID, status: 'ready' }),
    });
    await openLibrary();
    choose([pdfFile()]);
    fireEvent.click(addButton(1));
    expect((screen.getByLabelText('Course') as HTMLSelectElement).disabled).toBe(true);
    await screen.findByText(/Added$/);
    expect(bodyOf(callsTo(fake, GRANT)[0] as [string, RequestInit?])).toMatchObject({
      courseId: COURSE,
    });
  });
});

describe('removing a PDF', () => {
  it('asks first, then removes it and refreshes the list', async () => {
    let removed = false;
    const fake = server({
      [ADMIN_LIST]: () => json({ materials: removed ? [] : [row()] }),
      [REMOVE(MID)]: () => {
        removed = true;
        return json({ removed: true });
      },
    });
    await openLibrary();
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Old handout' }));
    const question = screen.getByRole('heading', { name: /Remove “Old handout”\?/ });
    await waitFor(() => expect(document.activeElement).toBe(question));
    expect(callsTo(fake, REMOVE(MID))).toHaveLength(0);
    fireEvent.click(screen.getByRole('button', { name: 'Yes, remove it' }));
    expect(await screen.findByText(/Nothing has been added to this course yet/)).toBeTruthy();
    expect(callsTo(fake, REMOVE(MID))).toHaveLength(1);
  });

  it('keeps the PDF when the admin changes their mind', async () => {
    const fake = server({ [ADMIN_LIST]: () => json({ materials: [row()] }) });
    await openLibrary();
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Old handout' }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep it' }));
    expect(screen.queryByRole('button', { name: 'Yes, remove it' })).toBeNull();
    expect(callsTo(fake, REMOVE(MID))).toHaveLength(0);
  });

  it('says so and stays put when storage cannot delete the file', async () => {
    server({
      [ADMIN_LIST]: () => json({ materials: [row()] }),
      [REMOVE(MID)]: () => json({ error: 'library_storage_unavailable' }, 503),
    });
    await openLibrary();
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Old handout' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, remove it' }));
    expect(await screen.findByText(/library is not switched on yet/)).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Yes, remove it' })).toBeTruthy();
  });

  it('simply refreshes when someone else already removed it', async () => {
    let listed = 0;
    server({
      [ADMIN_LIST]: () => {
        listed += 1;
        return json({
          materials:
            listed === 1
              ? [row(), row({ id: MID2, title: 'Other file' })]
              : [row({ id: MID2, title: 'Other file' })],
        });
      },
      [REMOVE(MID)]: () => json({ error: 'not_found' }, 404),
    });
    await openLibrary();
    fireEvent.click(await screen.findByRole('button', { name: 'Remove Old handout' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, remove it' }));
    await waitFor(() => expect(screen.queryByText('Old handout')).toBeNull());
    expect(screen.getByText('Other file')).toBeTruthy();
  });
});

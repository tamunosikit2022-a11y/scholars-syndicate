import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LibraryMaterial } from '@scholars/shared';
import App from './App';
import { formatSize } from './libraryText';
import { ada, fakeServer, health, json } from './testUtils';

vi.mock('./gsi', () => ({ loadGoogleIdentity: () => Promise.reject(new Error('not needed')) }));

const student = { ...ada, level: 'university_student' as const };
const COURSE = 'eng-201-1';
const MID = '55555555-5555-4555-8555-555555555555';
const MID2 = '66666666-6666-4666-8666-666666666666';

const profile = {
  universityId: 'uniport',
  facultyId: 'engineering',
  departmentId: 'mechatronics-engineering',
  programmeOption: 'Mechatronic option',
  level: 200,
  academicSession: null,
  semester: 'first',
  courseIds: [COURSE],
};

const material = (over: Partial<LibraryMaterial> = {}): LibraryMaterial => ({
  id: MID,
  courseId: COURSE,
  courseCode: 'ENG 201.1',
  title: 'Maths textbook',
  category: 'textbook',
  byteSize: 5 * 1024 * 1024,
  createdAt: '2026-12-18T09:00:00.000Z',
  ...over,
});

const LIST = `GET /api/student/library?courseId=${COURSE}`;
const LINK = (id = MID) => `GET /api/student/library/${id}/link`;

function server(extra: Record<string, () => Response | Promise<Response>> = {}) {
  return fakeServer({
    'GET /api/auth/me': () => json({ user: student }),
    'GET /api/health': () => json(health('up')),
    'GET /api/me/university-profile': () => json({ profile }),
    ...extra,
  });
}

async function openLibrary() {
  window.location.hash = '';
  render(<App />);
  fireEvent.click(await screen.findByRole('button', { name: 'Library' }));
}

beforeEach(() => {
  window.location.hash = '';
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('formatSize', () => {
  it('writes sizes the way people read them', () => {
    expect(formatSize(500)).toBe('1 KB');
    expect(formatSize(840 * 1024)).toBe('840 KB');
    expect(formatSize(5 * 1024 * 1024)).toBe('5.0 MB');
    expect(formatSize(12.34 * 1024 * 1024)).toBe('12.3 MB');
  });
});

describe('the student’s course library', () => {
  it('offers a Library button for each selected course', async () => {
    server();
    window.location.hash = '';
    render(<App />);
    expect(await screen.findByRole('button', { name: 'Library' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Practice' })).toBeTruthy();
  });

  it('lists the PDFs with their kind and size, and moves focus to the heading', async () => {
    server({
      [LIST]: () =>
        json({
          materials: [
            material(),
            material({
              id: MID2,
              title: 'Past questions 2024',
              category: 'past_questions',
              byteSize: 800 * 1024,
            }),
          ],
        }),
    });
    await openLibrary();
    const heading = await screen.findByRole('heading', { name: /Course library · ENG 201\.1/ });
    await waitFor(() => expect(document.activeElement).toBe(heading));
    expect(await screen.findByText('Maths textbook')).toBeTruthy();
    expect(screen.getByText('Textbook · PDF · 5.0 MB')).toBeTruthy();
    expect(screen.getByText('Past questions · PDF · 800 KB')).toBeTruthy();
  });

  it('says so when nothing has been added yet', async () => {
    server({ [LIST]: () => json({ materials: [] }) });
    await openLibrary();
    expect(await screen.findByText(/No PDFs have been added for this course yet/)).toBeTruthy();
  });

  it('offers to try again when the list cannot be loaded', async () => {
    let calls = 0;
    server({
      [LIST]: () => {
        calls += 1;
        return calls === 1
          ? json({ error: 'internal_error' }, 500)
          : json({ materials: [material()] });
      },
    });
    await openLibrary();
    const alert = await screen.findByRole('alert');
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Maths textbook')).toBeTruthy();
  });

  it('opens a PDF in a tab that was opened during the tap, then points it at the private link', async () => {
    const tab = { location: { href: '' }, opener: {} as unknown, close: vi.fn() };
    const open = vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    server({
      [LIST]: () => json({ materials: [material()] }),
      [LINK()]: () =>
        json({
          url: 'https://library.example.com/f.pdf?sig=1',
          expiresAt: '2026-12-19T10:05:00.000Z',
        }),
    });
    await openLibrary();
    fireEvent.click(await screen.findByRole('button', { name: 'Open Maths textbook' }));
    await waitFor(() => expect(tab.location.href).toBe('https://library.example.com/f.pdf?sig=1'));
    expect(open).toHaveBeenCalledWith('', '_blank');
    expect(tab.opener).toBeNull();
    expect(tab.close).not.toHaveBeenCalled();
  });

  it('closes the tab and explains when the link cannot be made', async () => {
    const tab = { location: { href: '' }, opener: {} as unknown, close: vi.fn() };
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    server({
      [LIST]: () => json({ materials: [material()] }),
      [LINK()]: () => json({ error: 'library_storage_unavailable' }, 503),
    });
    await openLibrary();
    fireEvent.click(await screen.findByRole('button', { name: 'Open Maths textbook' }));
    expect(await screen.findByText(/library is not switched on yet/)).toBeTruthy();
    expect(tab.close).toHaveBeenCalled();
    expect(tab.location.href).toBe('');
  });

  it('refreshes the list when a PDF has been taken down since it was loaded', async () => {
    const tab = { location: { href: '' }, opener: {} as unknown, close: vi.fn() };
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    let listed = 0;
    server({
      [LIST]: () => {
        listed += 1;
        return json({ materials: listed === 1 ? [material()] : [] });
      },
      [LINK()]: () => json({ error: 'not_found' }, 404),
    });
    await openLibrary();
    fireEvent.click(await screen.findByRole('button', { name: 'Open Maths textbook' }));
    expect(await screen.findByText('This PDF is no longer available.')).toBeTruthy();
    expect(await screen.findByText(/No PDFs have been added/)).toBeTruthy();
  });

  it('gives a real link to tap when the browser would not open a tab', async () => {
    vi.spyOn(window, 'open').mockReturnValue(null);
    server({
      [LIST]: () => json({ materials: [material()] }),
      [LINK()]: () =>
        json({
          url: 'https://library.example.com/f.pdf?sig=1',
          expiresAt: '2026-12-19T10:05:00.000Z',
        }),
    });
    await openLibrary();
    fireEvent.click(await screen.findByRole('button', { name: 'Open Maths textbook' }));
    const link = await screen.findByRole('link', { name: 'Tap here to open the PDF' });
    expect(link.getAttribute('href')).toBe('https://library.example.com/f.pdf?sig=1');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toContain('noopener');
  });

  it('only asks for one link at a time', async () => {
    const tab = { location: { href: '' }, opener: {} as unknown, close: vi.fn() };
    vi.spyOn(window, 'open').mockReturnValue(tab as unknown as Window);
    let release: (() => void) | undefined;
    const fake = server({
      [LIST]: () => json({ materials: [material(), material({ id: MID2, title: 'Second book' })] }),
      [LINK()]: () =>
        new Promise<Response>((resolve) => {
          release = () =>
            resolve(
              json({ url: 'https://library.example.com/a', expiresAt: '2026-12-19T10:05:00.000Z' }),
            );
        }),
    });
    await openLibrary();
    fireEvent.click(await screen.findByRole('button', { name: 'Open Maths textbook' }));
    expect(
      (screen.getByRole('button', { name: 'Open Second book' }) as HTMLButtonElement).disabled,
    ).toBe(true);
    await act(async () => release?.());
    await waitFor(() => expect(tab.location.href).toBe('https://library.example.com/a'));
    expect(fake.mock.calls.filter(([url]) => String(url).endsWith('/link'))).toHaveLength(1);
  });

  it('goes back to the courses and returns focus to their heading', async () => {
    server({ [LIST]: () => json({ materials: [] }) });
    await openLibrary();
    await screen.findByText(/No PDFs have been added/);
    fireEvent.click(screen.getByRole('button', { name: /Back to my courses/ }));
    const heading = await screen.findByRole('heading', { name: 'My courses' });
    await waitFor(() => expect(document.activeElement).toBe(heading));
  });
});

import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import App from './App';
import {
  applyQuality,
  autoLoadsImages,
  isQualityLevel,
  readStoredQuality,
  storeQuality,
} from './quality';
import { ada, fakeServer, json, signedOutRoutes } from './testUtils';

const gsi = vi.hoisted(() => ({ load: vi.fn() }));
vi.mock('./gsi', () => ({ loadGoogleIdentity: () => gsi.load() }));

const journey = (qualityLevel: string) => ({
  state: null,
  schoolName: null,
  exams: [],
  subjects: [],
  courseInterest: null,
  universityInterests: [],
  dailyStudyGoalMinutes: null,
  preferredStudyTime: null,
  qualityLevel,
  completedAt: '2026-12-01T00:00:00.000Z',
});

const quality = () => document.documentElement.dataset.quality;

beforeEach(() => {
  gsi.load.mockResolvedValue({
    initialize: vi.fn(),
    renderButton: vi.fn(),
    disableAutoSelect: vi.fn(),
  });
  window.localStorage.clear();
  delete document.documentElement.dataset.quality;
  window.location.hash = '';
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  window.location.hash = '';
});

describe('quality helpers', () => {
  it('only accepts the three known levels', () => {
    expect(['high', 'standard', 'data_saver'].every(isQualityLevel)).toBe(true);
    expect(isQualityLevel('ultra')).toBe(false);
    expect(isQualityLevel(null)).toBe(false);
  });

  it('remembers a level on this device, ignoring junk', () => {
    expect(readStoredQuality()).toBeNull();
    storeQuality('data_saver');
    expect(readStoredQuality()).toBe('data_saver');
    window.localStorage.setItem('ss_quality', 'junk');
    expect(readStoredQuality()).toBeNull();
  });

  it('does not break when storage is blocked', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked');
    });
    expect(readStoredQuality()).toBeNull();
    expect(() => storeQuality('standard')).not.toThrow();
  });

  it('puts the level on the page and loads photos automatically except on Data saver', () => {
    applyQuality('standard');
    expect(quality()).toBe('standard');
    expect(autoLoadsImages('high')).toBe(true);
    expect(autoLoadsImages('standard')).toBe(true);
    expect(autoLoadsImages('data_saver')).toBe(false);
  });
});

describe('quality in the app', () => {
  function server(saved: string, extra: Record<string, () => Response> = {}) {
    return fakeServer({
      ...signedOutRoutes(),
      'GET /api/auth/me': () => json({ user: ada }),
      'GET /api/me/journey': () => json({ journey: journey(saved) }),
      ...extra,
    });
  }

  it('starts at High for someone with no saved choice', async () => {
    server('high');
    render(<App />);
    await screen.findByRole('heading', { name: 'Welcome, Ada' });
    expect(quality()).toBe('high');
  });

  it("uses this device's last level straight away, before the account answers", () => {
    storeQuality('data_saver');
    fakeServer({ ...signedOutRoutes() });
    render(<App />);
    expect(quality()).toBe('data_saver');
  });

  it("lets the account's saved level win over the device's", async () => {
    storeQuality('high');
    server('data_saver');
    render(<App />);
    await waitFor(() => expect(quality()).toBe('data_saver'));
    expect(readStoredQuality()).toBe('data_saver');
  });

  it('keeps the device level when the account cannot be reached', async () => {
    storeQuality('standard');
    fakeServer({
      ...signedOutRoutes(),
      'GET /api/auth/me': () => json({ user: ada }),
      'GET /api/me/journey': () => json({ error: 'server_error' }, 500),
    });
    render(<App />);
    await screen.findByRole('heading', { name: 'Welcome, Ada' });
    expect(quality()).toBe('standard');
  });

  it('can be changed in the Account tab: applies at once and saves to the account', async () => {
    const saves: unknown[] = [];
    const fn = server('high');
    fn.mockImplementation(async (url: string, init?: RequestInit) => {
      const key = `${init?.method ?? 'GET'} ${url}`;
      if (key === 'PUT /api/me/journey') {
        saves.push(JSON.parse(String(init?.body)));
        return json({ journey: journey('data_saver') });
      }
      if (key === 'GET /api/auth/me') return json({ user: ada });
      if (key === 'GET /api/me/journey') return json({ journey: journey('high') });
      return json({ error: 'not_found' }, 404);
    });
    render(<App />);
    await screen.findByRole('heading', { name: 'Welcome, Ada' });
    fireEvent.click(screen.getByRole('link', { name: 'Account' }));
    await screen.findByRole('heading', { name: 'Your account' });

    expect((screen.getByRole('radio', { name: /High quality/ }) as HTMLInputElement).checked).toBe(
      true,
    );
    fireEvent.click(screen.getByRole('radio', { name: /Data saver/ }));
    expect(quality()).toBe('data_saver');
    expect(await screen.findByText(/Saved\. This applies on all your devices/)).toBeTruthy();
    expect(saves).toEqual([{ qualityLevel: 'data_saver' }]);
    expect(readStoredQuality()).toBe('data_saver');
  });

  it('still applies the level, and says so, when saving to the account fails', async () => {
    const fn = server('high');
    fn.mockImplementation(async (url: string, init?: RequestInit) => {
      const key = `${init?.method ?? 'GET'} ${url}`;
      if (key === 'PUT /api/me/journey') throw new TypeError('offline');
      if (key === 'GET /api/auth/me') return json({ user: ada });
      if (key === 'GET /api/me/journey') return json({ journey: journey('high') });
      return json({ error: 'not_found' }, 404);
    });
    render(<App />);
    await screen.findByRole('heading', { name: 'Welcome, Ada' });
    fireEvent.click(screen.getByRole('link', { name: 'Account' }));
    await screen.findByRole('heading', { name: 'Your account' });
    fireEvent.click(screen.getByRole('radio', { name: /Standard/ }));
    expect(quality()).toBe('standard');
    expect(await screen.findByText(/could not save it to your account/)).toBeTruthy();
  });
});

describe('quality for people who are not students', () => {
  it('keeps the choice on the device and never asks for a student journey', async () => {
    const admin = { ...ada, roles: ['admin' as const] };
    const fn = fakeServer({
      ...signedOutRoutes(),
      'GET /api/auth/me': () => json({ user: admin }),
    });
    window.localStorage.setItem('ss_quality', 'standard');
    render(<App />);
    await screen.findByText('Admin');
    expect(quality()).toBe('standard');
    expect(fn.mock.calls.some(([url]) => String(url).includes('/api/me/journey'))).toBe(false);
  });
});

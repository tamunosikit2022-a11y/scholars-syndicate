import { useCallback, useEffect, useState } from 'react';

/** The screens a signed-in person can move between with the bottom tab bar. */
export type Tab = 'home' | 'account' | 'review';

/**
 * "#account" opens the account screen; "#review" (or "#review/<id>") opens the teacher review screens;
 * anything else (including nothing) is home. Whether the person may see "review" is decided by their
 * role in App, and again by the server on every request.
 */
export function tabFromHash(hash: string): Tab {
  if (hash === '#account') return 'account';
  if (hash === '#review' || hash.startsWith('#review/')) return 'review';
  return 'home';
}

const QUESTION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The question named in "#review/<id>", or null for the queue (or for anything that is not an id). */
export function reviewIdFromHash(hash: string): string | null {
  if (!hash.startsWith('#review/')) return null;
  const id = hash.slice('#review/'.length);
  return QUESTION_ID.test(id) ? id : null;
}

/**
 * "#review/notes" is the missed-class notes queue and "#review/notes/<id>" one note. Returns null for the
 * question screens. (A note id that is not a real id opens the queue instead of a broken page.)
 */
export function noteReviewFromHash(hash: string): { id: string | null } | null {
  if (hash === '#review/notes') return { id: null };
  if (!hash.startsWith('#review/notes/')) return null;
  const id = hash.slice('#review/notes/'.length);
  return { id: QUESTION_ID.test(id) ? id : null };
}

function useHash(): string {
  const [hash, setHash] = useState(() => window.location.hash);
  const update = useCallback(() => setHash(window.location.hash), []);
  useEffect(() => {
    window.addEventListener('hashchange', update);
    return () => window.removeEventListener('hashchange', update);
  }, [update]);
  return hash;
}

/**
 * Which tab is open, kept in the address bar (#home, #account, #review) so the phone's Back button, a
 * refresh and a shared link all land on the right screen without needing a router library.
 */
export function useTab(): Tab {
  return tabFromHash(useHash());
}

/** The question open on the review tab (from "#review/<id>"), or null when the queue is showing. */
export function useReviewId(): string | null {
  return reviewIdFromHash(useHash());
}

/** The note screens, when the address is "#review/notes…"; null while the question screens are showing. */
export function useNoteReview(): { id: string | null } | null {
  const hash = useHash();
  const view = noteReviewFromHash(hash);
  // Return a stable primitive-backed object so callers can compare by id.
  return view;
}

/** True when the address is "#review/library", the administrator's course library screen. */
export function isLibraryAdminHash(hash: string): boolean {
  return hash === '#review/library';
}

export function useLibraryAdmin(): boolean {
  return isLibraryAdminHash(useHash());
}

import type { ReactNode } from 'react';
import { useAuth } from './auth';
import { CapIcon } from './icons';

/** The banner and page heading every review screen shares. */
export function ReviewFrame({ children }: { children: ReactNode }) {
  return (
    <section className="home account review" aria-labelledby="review-title">
      <div className="hero hero-compact">
        <h1 className="hero-brand">
          <CapIcon size={20} />
          <span>Scholars Syndicate</span>
        </h1>
      </div>
      {children}
    </section>
  );
}

/**
 * Switches between the things teachers and administrators work on: questions, missed-class notes and,
 * for administrators only, the course library.
 */
export function ReviewSwitch({ current }: { current: 'questions' | 'notes' | 'library' }) {
  const { state } = useAuth();
  const isAdmin = state.kind === 'signedIn' && state.user.roles.includes('admin');
  return (
    <nav className="review-switch" aria-label="What to review">
      <a href="#review" aria-current={current === 'questions' ? 'page' : undefined}>
        Questions
      </a>
      <a href="#review/notes" aria-current={current === 'notes' ? 'page' : undefined}>
        Class notes
      </a>
      {isAdmin && (
        <a href="#review/library" aria-current={current === 'library' ? 'page' : undefined}>
          Library
        </a>
      )}
    </nav>
  );
}

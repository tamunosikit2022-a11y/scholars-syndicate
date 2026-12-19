import type { LibraryCategory } from '@scholars/shared';

export const CATEGORY_LABELS: Record<LibraryCategory, string> = {
  textbook: 'Textbook',
  lecture_notes: 'Lecture notes',
  past_questions: 'Past questions',
  other: 'Other',
};

/** "12.4 MB", "840 KB": a size a person can read at a glance. */
export function formatSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

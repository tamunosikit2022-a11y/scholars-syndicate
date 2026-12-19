import { QUALITY_LEVELS } from '@scholars/shared';

/** How much a student wants the site to load and animate: High, Standard or Data saver. */
export type QualityLevel = (typeof QUALITY_LEVELS)[number];

export const DEFAULT_QUALITY: QualityLevel = 'high';

export const QUALITY_OPTIONS: ReadonlyArray<{
  value: QualityLevel;
  label: string;
  description: string;
}> = [
  { value: 'high', label: 'High quality', description: 'Richer images, media and animation.' },
  {
    value: 'standard',
    label: 'Standard',
    description: 'A balance of detail and data use. Calmer animation.',
  },
  {
    value: 'data_saver',
    label: 'Data saver',
    description: 'Least data: photos load only when you tap, and animation is off.',
  },
];

const STORAGE_KEY = 'ss_quality';

export function isQualityLevel(value: unknown): value is QualityLevel {
  return typeof value === 'string' && (QUALITY_LEVELS as readonly string[]).includes(value);
}

/** The level last used on this device. Storage can be blocked or empty, so this never throws. */
export function readStoredQuality(): QualityLevel | null {
  try {
    const value = window.localStorage.getItem(STORAGE_KEY);
    return isQualityLevel(value) ? value : null;
  } catch {
    return null;
  }
}

export function storeQuality(level: QualityLevel): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, level);
  } catch {
    // Private windows and blocked storage are fine: the level still applies for this visit.
  }
}

/** Puts the level on the page itself so the stylesheet can react (see `[data-quality]` in styles.css). */
export function applyQuality(level: QualityLevel): void {
  document.documentElement.dataset.quality = level;
}

/** Photos and other optional images are fetched automatically on every level except Data saver. */
export function autoLoadsImages(level: QualityLevel): boolean {
  return level !== 'data_saver';
}

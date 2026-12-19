import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { getJourney, saveJourney } from './api';
import { useAuth } from './auth';
import {
  DEFAULT_QUALITY,
  applyQuality,
  readStoredQuality,
  storeQuality,
  type QualityLevel,
} from './quality';

interface QualityContextValue {
  level: QualityLevel;
  /** Applies a level on this device straight away without contacting the server (used while choosing). */
  setLocalQuality(level: QualityLevel): void;
  /** Applies a level now and reports whether it was saved to the account or only this device. */
  setQuality(level: QualityLevel): Promise<'saved' | 'device_only' | 'failed'>;
}

const QualityContext = createContext<QualityContextValue | null>(null);

/**
 * Keeps the chosen quality level in one place. The level is applied from this device's last choice
 * immediately (no flash of the wrong quality), then replaced by the account's saved choice once known.
 */
export function QualityProvider({ children }: { children: ReactNode }) {
  const { state } = useAuth();
  const [level, setLevel] = useState<QualityLevel>(() => readStoredQuality() ?? DEFAULT_QUALITY);

  // Only students have a saved journey. Everyone else (teachers, admins) keeps the choice on this device.
  const signedInStudentReady =
    state.kind === 'signedIn' &&
    state.user.roles.includes('student') &&
    state.user.onboardingStage >= 1;
  const userId = state.kind === 'signedIn' ? state.user.id : null;

  useEffect(() => {
    applyQuality(level);
  }, [level]);

  // The account's saved choice wins over whatever this device remembered.
  useEffect(() => {
    if (!signedInStudentReady) return;
    const controller = new AbortController();
    getJourney(controller.signal)
      .then(({ journey }) => {
        setLevel(journey.qualityLevel);
        storeQuality(journey.qualityLevel);
      })
      .catch(() => {
        // Offline or not available yet: keep using this device's level.
      });
    return () => controller.abort();
  }, [signedInStudentReady, userId]);

  const setLocalQuality = useCallback((next: QualityLevel) => {
    setLevel(next);
    storeQuality(next);
  }, []);

  const setQuality = useCallback(
    async (next: QualityLevel) => {
      setLocalQuality(next);
      if (!signedInStudentReady) return 'device_only' as const;
      try {
        await saveJourney({ qualityLevel: next });
        return 'saved' as const;
      } catch {
        return 'failed' as const;
      }
    },
    [setLocalQuality, signedInStudentReady],
  );

  const value = useMemo(
    () => ({ level, setLocalQuality, setQuality }),
    [level, setLocalQuality, setQuality],
  );
  return <QualityContext.Provider value={value}>{children}</QualityContext.Provider>;
}

const FALLBACK: QualityContextValue = {
  level: DEFAULT_QUALITY,
  setLocalQuality: () => {},
  setQuality: async () => 'device_only',
};

/** Components outside a provider (such as isolated tests) simply get High quality. */
export function useQuality(): QualityContextValue {
  return useContext(QualityContext) ?? FALLBACK;
}

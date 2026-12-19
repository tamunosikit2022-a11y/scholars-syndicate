import { useEffect, useRef } from 'react';
import { AuthProvider, useAuth } from './auth';
import { QualityProvider } from './QualityProvider';
import { OnboardingCard } from './OnboardingCard';
import { JourneyWizard } from './JourneyWizard';
import { UniversitySetupWizard } from './UniversitySetupWizard';
import { SignInCard } from './SignInCard';
import { SystemStatus } from './SystemStatus';
import { AccountScreen } from './AccountScreen';
import { HomeScreen } from './HomeScreen';
import { ReviewScreen } from './ReviewScreen';
import { TabBar } from './TabBar';
import { useTab, type Tab } from './nav';
import { messageForError } from './messages';

/** Teachers and administrators review questions. (The server checks the role again on every request.) */
function canReview(roles: readonly string[]): boolean {
  return roles.includes('teacher') || roles.includes('admin');
}

function AuthGate({ tab }: { tab: Tab }) {
  const { state, recheck } = useAuth();

  switch (state.kind) {
    case 'loading':
      return (
        <section className="card" aria-busy="true">
          <p className="hint" role="status">
            Checking your sign-in…
          </p>
        </section>
      );
    case 'unreachable':
      return (
        <section className="card">
          <p className="alert" role="alert">
            {messageForError('network')}
          </p>
          <button type="button" onClick={recheck}>
            Try again
          </button>
        </section>
      );
    case 'signedOut':
      return <SignInCard />;
    case 'signedIn':
      // Stage 0 = signed in but has not answered the essentials yet.
      if (state.user.roles.includes('student') && state.user.onboardingStage < 1) {
        return <OnboardingCard user={state.user} />;
      }
      if (state.user.roles.includes('student') && state.user.onboardingStage < 2) {
        return state.user.level === 'university_student' ? (
          <UniversitySetupWizard />
        ) : (
          <JourneyWizard />
        );
      }
      if (tab === 'account') return <AccountScreen user={state.user} />;
      if (tab === 'review' && canReview(state.user.roles)) return <ReviewScreen />;
      return <HomeScreen user={state.user} />;
  }
}

/** True once a signed-in person has finished onboarding: they get the full-width home screen. */
function isOnHome(state: ReturnType<typeof useAuth>['state']): boolean {
  if (state.kind !== 'signedIn') return false;
  const { roles, onboardingStage } = state.user;
  return !(roles.includes('student') && onboardingStage < 2);
}

function Shell() {
  const { state } = useAuth();
  const requestedTab = useTab();
  const onHome = isOnHome(state);
  const reviewer = state.kind === 'signedIn' && canReview(state.user.roles);
  // A student who types #review in the address bar simply lands on Home.
  const tab: Tab = requestedTab === 'review' && !reviewer ? 'home' : requestedTab;

  // When the person switches tab, move keyboard and screen-reader focus to the new screen's heading.
  const previousTab = useRef(tab);
  useEffect(() => {
    if (previousTab.current === tab) return;
    previousTab.current = tab;
    if (!onHome) return;
    const headingId =
      tab === 'account' ? 'account-title' : tab === 'review' ? 'review-title' : 'welcome-title';
    document.getElementById(headingId)?.focus();
  }, [tab, onHome]);

  return (
    <>
      <main className={onHome ? 'page page-home' : 'page'}>
        {/* The signed-in screens carry their own banner and brand name, so the plain header is for the others. */}
        {!onHome && (
          <header>
            <h1>Scholars Syndicate</h1>
            <p className="tagline">Your guide from secondary school to university.</p>
          </header>
        )}
        <AuthGate tab={tab} />
        {(!onHome || tab === 'home') && <SystemStatus />}
      </main>
      {onHome && <TabBar tab={tab} canReview={reviewer} />}
    </>
  );
}

export default function App() {
  return (
    <AuthProvider>
      <QualityProvider>
        <Shell />
      </QualityProvider>
    </AuthProvider>
  );
}

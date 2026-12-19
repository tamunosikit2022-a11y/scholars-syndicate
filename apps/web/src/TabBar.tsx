import { ChecklistIcon, HomeIcon, UserIcon } from './icons';
import type { Tab } from './nav';

/**
 * The bottom tab bar: thumb-friendly navigation between Home and Account. Teachers and administrators
 * also get a Review tab (the server still checks the role on every request).
 */
export function TabBar({ tab, canReview = false }: { tab: Tab; canReview?: boolean }) {
  return (
    <nav className="tabbar" aria-label="Main">
      <ul>
        <li>
          <a href="#home" className="tab" aria-current={tab === 'home' ? 'page' : undefined}>
            <HomeIcon />
            <span>Home</span>
          </a>
        </li>
        {canReview && (
          <li>
            <a href="#review" className="tab" aria-current={tab === 'review' ? 'page' : undefined}>
              <ChecklistIcon />
              <span>Review</span>
            </a>
          </li>
        )}
        <li>
          <a href="#account" className="tab" aria-current={tab === 'account' ? 'page' : undefined}>
            <UserIcon />
            <span>Account</span>
          </a>
        </li>
      </ul>
    </nav>
  );
}

import { Outlet } from 'react-router';
import { Toaster } from '@/components/ui/toast';
import { useNotificationStream } from '@/features/notifications/use-notification-stream';
import { SiteFooter } from './site-footer';
import { MAIN_ID, useHashScroll, useRouteFocus } from './route-effects';
import { SiteHeader } from './site-header';

/**
 * First stop of the Tab key: past the header and its menus to the page (ROADMAP 5.6).
 * Focus is moved by hand, so the URL keeps no #hash and the router is not involved.
 */
export function SkipLink() {
  return (
    <a
      href={`#${MAIN_ID}`}
      onClick={(event) => {
        event.preventDefault();
        document.getElementById(MAIN_ID)?.focus();
      }}
      className="sr-only z-50 rounded-xl bg-brand font-semibold text-brand-foreground focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:px-4 focus:py-2"
    >
      Bỏ qua tới nội dung chính
    </a>
  );
}

export function AppLayout() {
  useHashScroll();
  useRouteFocus();
  // One socket for the signed-in user's notifications, for as long as the app is open.
  useNotificationStream();
  return (
    <div className="flex min-h-svh flex-col text-foreground">
      {/* The sky stays put while the page scrolls over it. */}
      <div aria-hidden className="dusk-sky fixed inset-0 -z-10" />
      <SkipLink />
      <SiteHeader />
      <main id={MAIN_ID} tabIndex={-1} className="w-full flex-1 outline-none">
        <Outlet />
      </main>
      <SiteFooter />
      <Toaster />
    </div>
  );
}

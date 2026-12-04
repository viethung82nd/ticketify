import { useEffect, useRef } from 'react';
import { Outlet, useLocation } from 'react-router';
import { Toaster } from '@/components/ui/toast';
import { useNotificationStream } from '@/features/notifications/use-notification-stream';
import { scrollBehavior } from '@/lib/motion';
import { SiteFooter } from './site-footer';
import { SiteHeader } from './site-header';

/** Scrolls to `#hash` targets on in-app navigation (the router does not do it). */
function useHashScroll() {
  const { hash, pathname } = useLocation();
  useEffect(() => {
    if (!hash) return;
    document
      .getElementById(decodeURIComponent(hash.slice(1)))
      ?.scrollIntoView({ behavior: scrollBehavior() });
  }, [hash, pathname]);
}

const MAIN_ID = 'noi-dung-chinh';

/**
 * After an in-app navigation, focus goes to the new page's `<h1>` (or to `<main>` while the page
 * is still loading), so keyboard and screen-reader users start on the page they opened instead
 * of on `<body>` or a link that no longer exists. Not on the first load (the browser starts at
 * the top), not for a `#hash` (useHashScroll handles it), and not when only the query changes
 * (filters, tabs and pages keep focus where it is). The page does not scroll.
 */
function useRouteFocus() {
  const { pathname, hash } = useLocation();
  const shown = useRef(pathname);
  useEffect(() => {
    if (shown.current === pathname) return;
    shown.current = pathname;
    if (hash) return;
    const main = document.getElementById(MAIN_ID);
    if (!main) return;
    const focusHeading = (heading: HTMLHeadingElement) => {
      // Focusable by script only, without a focus ring: a heading is not a control.
      heading.setAttribute('tabindex', '-1');
      heading.setAttribute('data-route-focus', '');
      heading.focus({ preventScroll: true });
    };
    const heading = main.querySelector('h1');
    if (heading) {
      focusHeading(heading);
      return;
    }
    // Still loading: start at <main>, and move on to the heading when it is drawn, unless the
    // user has moved focus themselves in the meantime.
    main.focus({ preventScroll: true });
    const observer = new MutationObserver(() => {
      if (document.activeElement !== main) return observer.disconnect();
      const late = main.querySelector('h1');
      if (late) {
        observer.disconnect();
        focusHeading(late);
      }
    });
    observer.observe(main, { childList: true, subtree: true });
    const timer = setTimeout(() => observer.disconnect(), LATE_HEADING_MS);
    return () => {
      observer.disconnect();
      clearTimeout(timer);
    };
  }, [pathname, hash]);
}

/** How long a page that is still loading may take to draw its heading and still get focus. */
const LATE_HEADING_MS = 5_000;

export function AppLayout() {
  useHashScroll();
  useRouteFocus();
  // One socket for the signed-in user's notifications, for as long as the app is open.
  useNotificationStream();
  return (
    <div className="flex min-h-svh flex-col bg-background text-foreground">
      {/* First stop of the Tab key: past the header and its menus to the page (ROADMAP 5.6).
          Focus is moved by hand, so the URL keeps no #hash and the router is not involved. */}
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
      <SiteHeader />
      <main id={MAIN_ID} tabIndex={-1} className="w-full flex-1 outline-none">
        <Outlet />
      </main>
      <SiteFooter />
      <Toaster />
    </div>
  );
}

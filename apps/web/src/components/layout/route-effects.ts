import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router';
import { scrollBehavior } from '@/lib/motion';

/** Scrolls to `#hash` targets on in-app navigation (the router does not do it). */
export function useHashScroll() {
  const { hash, pathname } = useLocation();
  useEffect(() => {
    if (!hash) return;
    document
      .getElementById(decodeURIComponent(hash.slice(1)))
      ?.scrollIntoView({ behavior: scrollBehavior() });
  }, [hash, pathname]);
}

export const MAIN_ID = 'noi-dung-chinh';

/**
 * After an in-app navigation, focus goes to the new page's `<h1>` (or to `<main>` while the page
 * is still loading), so keyboard and screen-reader users start on the page they opened instead
 * of on `<body>` or a link that no longer exists. Not on the first load (the browser starts at
 * the top), not for a `#hash` (useHashScroll handles it), and not when only the query changes
 * (filters, tabs and pages keep focus where it is). The page does not scroll.
 */
export function useRouteFocus() {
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

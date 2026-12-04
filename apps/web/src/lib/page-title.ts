import { useEffect } from 'react';

export const SITE_NAME = 'Ticketify';

/** `Chọn ghế – Mùa hạ cuối cùng` → `Chọn ghế – Mùa hạ cuối cùng · Ticketify`; none → `Ticketify`. */
export const pageTitle = (title?: string | null): string =>
  title ? `${title} · ${SITE_NAME}` : SITE_NAME;

/**
 * The browser tab's title for the page on screen (WCAG 2.4.2), read first by a screen reader
 * after a route change. `undefined` while the page has no name yet (still loading) keeps the
 * site name; leaving the page puts the site name back.
 */
export function usePageTitle(title?: string | null) {
  useEffect(() => {
    document.title = pageTitle(title);
  }, [title]);
  useEffect(
    () => () => {
      document.title = SITE_NAME;
    },
    [],
  );
}

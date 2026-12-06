import { useLayoutEffect, useState } from 'react';

export type AdminTheme = 'light' | 'dark';
const KEY = 'ticketify.admin-theme';

/**
 * Light/dark theme of the admin area, remembered per browser. It lives on <html> while an admin
 * page is mounted (dialogs portal to <body>), and leaving the area restores the customer's light theme.
 */
export function useAdminTheme() {
  const [theme, setTheme] = useState<AdminTheme>(() =>
    localStorage.getItem(KEY) === 'dark' ? 'dark' : 'light',
  );

  useLayoutEffect(() => {
    const root = document.documentElement;
    root.dataset.adminTheme = theme;
    root.classList.toggle('dark', theme === 'dark');
    localStorage.setItem(KEY, theme);
    return () => {
      delete root.dataset.adminTheme;
      root.classList.remove('dark');
    };
  }, [theme]);

  const toggle = () => setTheme((current) => (current === 'dark' ? 'light' : 'dark'));
  return [theme, toggle] as const;
}

/** Square icon button of the admin and staff topbars. */
export const topbarIconButton =
  'flex size-10 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-line/6 hover:text-cream outline-none focus-visible:ring-2 focus-visible:ring-ring/60 disabled:opacity-50';

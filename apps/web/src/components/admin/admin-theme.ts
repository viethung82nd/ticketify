import { useLayoutEffect, useState } from 'react';

export type AdminTheme = 'light' | 'dark';
const KEY = 'ticketify.admin-theme';

/**
 * Light/dark theme of the admin area, remembered per browser. It lives on <html> while an admin
 * page is mounted (dialogs portal to <body>), and leaving the area restores the customer's dark.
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
      root.classList.add('dark');
    };
  }, [theme]);

  const toggle = () => setTheme((current) => (current === 'dark' ? 'light' : 'dark'));
  return [theme, toggle] as const;
}

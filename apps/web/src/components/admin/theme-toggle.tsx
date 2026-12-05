import { Moon, Sun } from 'lucide-react';
import { topbarIconButton, useAdminTheme } from './admin-theme';

/** Light/dark switch of the admin and staff topbars (one per layout: it owns the theme). */
export function ThemeToggle() {
  const [theme, toggleTheme] = useAdminTheme();
  const dark = theme === 'dark';
  return (
    <button
      type="button"
      onClick={toggleTheme}
      aria-pressed={dark}
      aria-label="Giao diện tối"
      title={dark ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'}
      className={topbarIconButton}
    >
      {dark ? (
        <Sun className="size-[18px]" aria-hidden />
      ) : (
        <Moon className="size-[18px]" aria-hidden />
      )}
    </button>
  );
}

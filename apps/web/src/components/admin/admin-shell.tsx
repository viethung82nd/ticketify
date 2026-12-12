import type { ReactNode } from 'react';
import { useLocation } from 'react-router';
import { usePageTitle } from '@/lib/page-title';
import { adminSectionOf } from './admin-nav';

/** Page head for admin screens (inside AdminLayout): section eyebrow, title, description, actions. */
export function AdminShell({
  title,
  description,
  actions,
  compact,
  children,
}: {
  title: string;
  description?: string;
  /** A working screen: no group label above the title, less space under it. */
  compact?: boolean;
  actions?: ReactNode;
  children: ReactNode;
}) {
  usePageTitle(`${title} – Quản trị`);
  const group = adminSectionOf(useLocation().pathname)?.group;
  return (
    <section>
      <div
        className={`${compact ? 'mb-4' : 'mb-8'} flex flex-wrap items-end justify-between gap-4`}
      >
        <div className="max-w-2xl space-y-2">
          {!compact && group && group !== title && (
            <p className="text-xs font-medium text-muted-foreground">{group}</p>
          )}
          <h1 className="text-3xl font-semibold tracking-tight text-cream">{title}</h1>
          {description && (
            <p className="text-sm leading-relaxed text-muted-foreground">{description}</p>
          )}
        </div>
        {actions}
      </div>
      {children}
    </section>
  );
}

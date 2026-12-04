import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/**
 * A home-page block: the title (and an optional line under it) on the left, an optional `action`
 * (tabs, "see all", carousel buttons) on the right, then the content. It sits on the page itself,
 * not in a box, so the posters are the only thing with colour.
 */
export function SectionPanel({
  id,
  title,
  description,
  action,
  children,
  className,
}: {
  /** Id of the heading; the section is labelled by it and `/#id` links scroll to it. */
  id: string;
  title: string;
  description?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section aria-labelledby={id} className={cn('scroll-mt-24', className)}>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1">
          <h2 id={id} className="text-2xl leading-tight font-semibold text-cream">
            {title}
          </h2>
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
        </div>
        {action}
      </div>
      {children}
    </section>
  );
}

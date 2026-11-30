import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

/** Colour of the short bar under a section title. Brand first; the others tell sections apart. */
export type SectionAccent = 'brand' | 'sky' | 'emerald' | 'rose';

const ACCENT_BAR: Record<SectionAccent, string> = {
  brand: 'bg-brand',
  sky: 'bg-sky-400',
  emerald: 'bg-emerald-400',
  rose: 'bg-rose-400',
};

/**
 * A home-page block: a rounded navy panel whose title sits over a hairline with a short coloured
 * bar, and an optional `action` (tabs, "see all", carousel buttons) on the right.
 */
export function SectionPanel({
  id,
  title,
  description,
  accent = 'brand',
  action,
  children,
  className,
}: {
  /** Id of the heading; the section is labelled by it and `/#id` links scroll to it. */
  id: string;
  title: string;
  description?: string;
  accent?: SectionAccent;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section
      aria-labelledby={id}
      className={cn(
        'scroll-mt-28 rounded-3xl border border-white/10 bg-surface/70 p-5 sm:p-7',
        className,
      )}
    >
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="space-y-1.5">
          <h2 id={id} className="text-gradient-brand text-2xl leading-tight font-bold sm:text-3xl">
            {title}
          </h2>
          {description && (
            <p className="text-sm text-muted-foreground sm:text-base">{description}</p>
          )}
        </div>
        {action}
      </div>
      {/* Hairline with a short accent bar at its start, as in the reference layout. */}
      <div aria-hidden className="relative mt-4 mb-6 h-px bg-white/10">
        <span
          className={cn(
            'absolute top-1/2 left-0 h-0.5 w-16 -translate-y-1/2 rounded-full',
            ACCENT_BAR[accent],
          )}
        />
      </div>
      {children}
    </section>
  );
}

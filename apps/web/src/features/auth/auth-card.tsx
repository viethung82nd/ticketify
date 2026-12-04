import type { ReactNode } from 'react';
import { LogoMark } from '@/components/brand/logo';

/** Centered surface card used by the login and register pages. */
export function AuthCard({
  title,
  description,
  children,
  footer,
}: {
  title: string;
  description: string;
  children: ReactNode;
  footer: ReactNode;
}) {
  return (
    <section className="px-4 py-16 sm:py-24">
      <div className="mx-auto w-full max-w-md rounded-2xl border border-white/8 bg-surface p-6 sm:p-8">
        <div className="mb-8 space-y-2 text-center">
          <LogoMark className="mx-auto size-10 text-brand" />
          <h1 className="text-2xl font-medium text-cream">{title}</h1>
          <p className="text-sm text-muted-foreground">{description}</p>
        </div>
        {children}
        <div className="mt-6 text-center text-sm text-muted-foreground">{footer}</div>
      </div>
    </section>
  );
}

/** Form-level error banner (API errors), announced to screen readers. */
export function FormAlert({ message }: { message: string | null }) {
  if (!message) return null;
  return (
    <p
      role="alert"
      className="rounded-xl border border-destructive/40 bg-destructive/10 px-3.5 py-2.5 text-sm text-destructive"
    >
      {message}
    </p>
  );
}

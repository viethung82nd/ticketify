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
      <div className="glass mx-auto w-full max-w-md rounded-[2rem] p-6 sm:p-10">
        <div className="mb-8 space-y-3 text-center">
          <span className="mx-auto flex size-14 items-center justify-center rounded-full bg-peach text-[#232246]">
            <LogoMark className="size-7" />
          </span>
          <h1 className="text-2xl font-semibold tracking-[-0.01em] text-cream">{title}</h1>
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

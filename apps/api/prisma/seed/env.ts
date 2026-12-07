import { DEFAULT_CINEMA_TIME_ZONE } from '@ticketify/shared';
import { z } from 'zod';

const password = z.string().min(8, { error: 'must be at least 8 characters' });

/** Variables used only by the development seed (also documented in .env.example). */
export const seedEnvSchema = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/, error: 'must be a postgresql:// URL' }),
  SEED_ADMIN_PASSWORD: password,
  SEED_STAFF_PASSWORD: password,
  SEED_USER_PASSWORD: password,
  // Same defaults as the API (src/config/env.schema.ts): showtimes are planned on the cinema's
  // wall clock and end after the film plus the cleaning time.
  CINEMA_TZ: z.string().trim().min(1).catch(DEFAULT_CINEMA_TIME_ZONE),
  SHOWTIME_CLEANUP_MINUTES: z.coerce.number().int().nonnegative().catch(15),
});

export type SeedEnv = z.infer<typeof seedEnvSchema>;

export function loadSeedEnv(raw: Record<string, unknown>): SeedEnv {
  if (raw.NODE_ENV === 'production') {
    throw new Error('Refusing to run the development seed with NODE_ENV=production.');
  }
  const result = seedEnvSchema.safeParse(raw);
  if (!result.success) {
    throw new Error(`Invalid seed configuration:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

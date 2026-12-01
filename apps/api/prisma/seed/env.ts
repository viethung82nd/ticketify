import { DEFAULT_CINEMA_TIME_ZONE } from '@ticketify/shared';
import { z } from 'zod';

const password = z.string().min(8, { error: 'must be at least 8 characters' });
const optional = z.string().trim().min(1).optional().catch(undefined);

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
  // Object storage, the same variables as the API. Optional: without them (or with the store
  // down) the seed still runs and only skips the movie images.
  S3_ENDPOINT: optional,
  S3_REGION: z.string().trim().min(1).catch('us-east-1'),
  S3_ACCESS_KEY: optional,
  S3_SECRET_KEY: optional,
  S3_BUCKET: optional,
  S3_FORCE_PATH_STYLE: z
    .enum(['true', 'false'])
    .catch('true')
    .transform((value) => value === 'true'),
});

export type SeedEnv = z.infer<typeof seedEnvSchema>;

export interface SeedStorage {
  endpoint: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  bucket: string;
  forcePathStyle: boolean;
}

/** The object-store settings, or `null` when any of them is missing. */
export function seedStorageOf(env: SeedEnv): SeedStorage | null {
  const { S3_ENDPOINT, S3_ACCESS_KEY, S3_SECRET_KEY, S3_BUCKET } = env;
  if (!S3_ENDPOINT || !S3_ACCESS_KEY || !S3_SECRET_KEY || !S3_BUCKET) return null;
  return {
    endpoint: S3_ENDPOINT,
    region: env.S3_REGION,
    accessKeyId: S3_ACCESS_KEY,
    secretAccessKey: S3_SECRET_KEY,
    bucket: S3_BUCKET,
    forcePathStyle: env.S3_FORCE_PATH_STYLE,
  };
}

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

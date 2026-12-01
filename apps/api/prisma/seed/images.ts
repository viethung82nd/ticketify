import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { HeadBucketCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { MOVIE_IMAGE_KINDS, MOVIE_IMAGES, type MovieImageKind } from '@ticketify/shared';
import type { PrismaClient } from '../../src/generated/prisma/client';
import { MOVIES } from './data';
import type { SeedStorage } from './env';

/** Drawn by scripts/render-seed-images.ts and committed. */
const IMAGES_DIR = join(__dirname, 'images');

const COLUMN = { poster: 'posterKey', backdrop: 'backdropKey' } as const satisfies Record<
  MovieImageKind,
  string
>;

export const seedImageFile = (kind: MovieImageKind, slug: string) =>
  join(IMAGES_DIR, `${slug}-${kind}.jpg`);

/**
 * `posters/{uuid}.jpg` (or `backdrops/`), the same shape the upload endpoint generates, with a
 * uuid derived from the slug: a re-run writes the same object instead of a new one.
 */
export function seedImageKey(kind: MovieImageKind, slug: string): string {
  const hex = createHash('sha256').update(`ticketify-seed:${kind}:${slug}`).digest('hex');
  const uuid = [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20, 32),
  ];
  return `${MOVIE_IMAGES[kind].prefix}${uuid.join('-')}.jpg`;
}

/**
 * Uploads each seed movie's poster and backdrop, only where the movie has none: an image an
 * admin uploaded is never replaced. Skips everything, with one line of output, when the store
 * is not configured or cannot be reached (the e2e job seeds without one).
 */
export async function seedMovieImages(
  prisma: PrismaClient,
  storage: SeedStorage | null,
): Promise<string> {
  if (!storage) return 'images skipped: S3_* not set';

  const client = new S3Client({
    endpoint: storage.endpoint,
    region: storage.region,
    forcePathStyle: storage.forcePathStyle,
    credentials: { accessKeyId: storage.accessKeyId, secretAccessKey: storage.secretAccessKey },
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    maxAttempts: 1,
    requestHandler: { connectionTimeout: 2_000, requestTimeout: 10_000 },
  });
  try {
    try {
      await client.send(new HeadBucketCommand({ Bucket: storage.bucket }));
    } catch (error) {
      const reason = error instanceof Error ? error.name : String(error);
      return `images skipped: object storage unreachable at ${storage.endpoint} (${reason})`;
    }

    let uploaded = 0;
    let kept = 0;
    for (const movie of MOVIES) {
      const row = await prisma.movie.findUnique({
        where: { slug: movie.slug },
        select: { id: true, posterKey: true, backdropKey: true },
      });
      if (!row) continue;
      for (const kind of MOVIE_IMAGE_KINDS) {
        const column = COLUMN[kind];
        if (row[column]) {
          kept++;
          continue;
        }
        const key = seedImageKey(kind, movie.slug);
        const body = readFileSync(seedImageFile(kind, movie.slug));
        await client.send(
          new PutObjectCommand({
            Bucket: storage.bucket,
            Key: key,
            Body: body,
            ContentType: 'image/jpeg',
            ContentLength: body.length,
          }),
        );
        // Still empty: an admin who set an image meanwhile wins.
        const set = await prisma.movie.updateMany({
          where: { id: row.id, [column]: null },
          data: { [column]: key },
        });
        if (set.count > 0) uploaded++;
        else kept++;
      }
    }
    return `${uploaded} images uploaded, ${kept} kept (already set)`;
  } finally {
    client.destroy();
  }
}

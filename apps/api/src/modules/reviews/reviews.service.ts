import { HttpStatus, Injectable } from '@nestjs/common';
import {
  type AdminReview,
  CatalogErrorCode,
  MOVIE_REVIEW_LIMITS,
  type MovieReviews,
  MovieReviewErrorCode,
  type MyReview,
  type Page,
  type Review as ReviewView,
  ReviewStatus,
} from '@ticketify/shared';
import { apiException } from '../../common/errors/api-error';
import { RateLimitService } from '../../common/rate-limit/rate-limit.service';
import type { Prisma, Review } from '../../generated/prisma/client';
import { ClockService } from '../../infra/clock/clock.service';
import { isPrismaError, PrismaErrorCode } from '../../infra/prisma/prisma-errors';
import { PrismaService } from '../../infra/prisma/prisma.service';
import { needsModeration } from './banned-words';
import type { ReviewDto } from './dto/review.dto';

type Tx = Prisma.TransactionClient;

const movieNotFound = () =>
  apiException(HttpStatus.NOT_FOUND, CatalogErrorCode.MOVIE_NOT_FOUND, 'Movie not found');
const notEligible = () =>
  apiException(
    HttpStatus.FORBIDDEN,
    MovieReviewErrorCode.REVIEW_NOT_ELIGIBLE,
    'Only a viewer can review: a checked-in ticket, or a paid booking of a showtime that is over',
  );
const exists = () =>
  apiException(
    HttpStatus.CONFLICT,
    MovieReviewErrorCode.REVIEW_EXISTS,
    'You already reviewed this movie; edit your review instead',
  );
const reviewNotFound = () =>
  apiException(HttpStatus.NOT_FOUND, MovieReviewErrorCode.REVIEW_NOT_FOUND, 'Review not found');

export const reviewRateKey = (userId: string): string => `rl:review:user:${userId}`;

type WithAuthor = Review & { user: { fullName: string } };

const toView = (review: WithAuthor): ReviewView => ({
  id: review.id,
  movieId: review.movieId,
  author: review.user.fullName,
  rating: review.rating,
  content: review.content,
  status: review.status,
  createdAt: review.createdAt.toISOString(),
  updatedAt: review.updatedAt.toISOString(),
});

const WITH_AUTHOR = { user: { select: { fullName: true } } } as const;

/** One decimal, or `null` with no review. */
export const averageOf = (total: number, count: number): number | null =>
  count === 0 ? null : Math.round((total / count) * 10) / 10;

/**
 * Movie reviews (UC-C06). Every write locks the movie row first, then recomputes its count and
 * total from the VISIBLE reviews in the same transaction: under READ COMMITTED each statement
 * after the lock sees every review committed before it, so concurrent writes never lose one.
 */
@Injectable()
export class ReviewsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: ClockService,
    private readonly rateLimit: RateLimitService,
  ) {}

  async listForMovie(
    slug: string,
    page = 1,
    pageSize: number = MOVIE_REVIEW_LIMITS.pageSizeDefault,
  ): Promise<MovieReviews> {
    const movie = await this.prisma.movie.findUnique({
      where: { slug },
      select: { id: true, reviewCount: true, ratingTotal: true },
    });
    if (!movie) throw movieNotFound();
    const where = { movieId: movie.id, status: ReviewStatus.VISIBLE };
    const [total, reviews] = await this.prisma.$transaction([
      this.prisma.review.count({ where }),
      this.prisma.review.findMany({
        where,
        include: WITH_AUTHOR,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return {
      avgRating: averageOf(movie.ratingTotal, movie.reviewCount),
      reviewCount: movie.reviewCount,
      items: reviews.map(toView),
      total,
      page,
      pageSize,
    };
  }

  async mine(userId: string, slug: string): Promise<MyReview> {
    const movieId = await this.movieIdOf(slug);
    const review = await this.prisma.review.findUnique({
      where: { userId_movieId: { userId, movieId } },
      include: WITH_AUTHOR,
    });
    return {
      eligible: await this.isEligible(this.prisma, userId, movieId),
      review: review ? toView(review) : null,
    };
  }

  /** `403` when D5 is not met, `409` for a second review of the same movie. */
  async create(userId: string, slug: string, dto: ReviewDto): Promise<ReviewView> {
    await this.takeWrite(userId);
    const movieId = await this.movieIdOf(slug);
    const content = dto.content ?? null;
    const now = this.clock.now();
    try {
      const review = await this.prisma.$transaction(async (tx) => {
        await this.lockMovie(tx, movieId);
        if (!(await this.isEligible(tx, userId, movieId))) throw notEligible();
        const existing = await tx.review.findUnique({
          where: { userId_movieId: { userId, movieId } },
          select: { id: true },
        });
        if (existing) throw exists();
        const created = await tx.review.create({
          data: {
            userId,
            movieId,
            rating: dto.rating,
            content,
            status: needsModeration(content) ? ReviewStatus.PENDING : ReviewStatus.VISIBLE,
            createdAt: now,
            updatedAt: now,
          },
          include: WITH_AUTHOR,
        });
        await this.recount(tx, movieId);
        return created;
      });
      return toView(review);
    } catch (error) {
      // unique(user_id, movie_id): the last line of defence behind the movie lock.
      if (isPrismaError(error, PrismaErrorCode.uniqueViolation)) throw exists();
      throw error;
    }
  }

  /** Edits the user's own review. A HIDDEN review stays hidden; new text is checked again. */
  async update(userId: string, slug: string, dto: ReviewDto): Promise<ReviewView> {
    await this.takeWrite(userId);
    const movieId = await this.movieIdOf(slug);
    const content = dto.content === undefined ? undefined : dto.content;
    const review = await this.prisma.$transaction(async (tx) => {
      await this.lockMovie(tx, movieId);
      const current = await tx.review.findUnique({
        where: { userId_movieId: { userId, movieId } },
      });
      if (!current) throw reviewNotFound();
      const nextContent = content === undefined ? current.content : content;
      const status =
        current.status === ReviewStatus.HIDDEN
          ? ReviewStatus.HIDDEN
          : needsModeration(nextContent)
            ? ReviewStatus.PENDING
            : current.status === ReviewStatus.PENDING && content === undefined
              ? ReviewStatus.PENDING
              : ReviewStatus.VISIBLE;
      const updated = await tx.review.update({
        where: { id: current.id },
        data: { rating: dto.rating, content: nextContent, status, updatedAt: this.clock.now() },
        include: WITH_AUTHOR,
      });
      await this.recount(tx, movieId);
      return updated;
    });
    return toView(review);
  }

  async listForAdmin(
    status: ReviewStatus = ReviewStatus.PENDING,
    page = 1,
    pageSize: number = MOVIE_REVIEW_LIMITS.pageSizeDefault,
  ): Promise<Page<AdminReview>> {
    const where = { status };
    const [total, reviews] = await this.prisma.$transaction([
      this.prisma.review.count({ where }),
      this.prisma.review.findMany({
        where,
        include: { ...WITH_AUTHOR, movie: { select: { title: true } } },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
    ]);
    return {
      items: reviews.map((review) => ({ ...toView(review), movieTitle: review.movie.title })),
      total,
      page,
      pageSize,
    };
  }

  /** Admin: show (VISIBLE), hold (PENDING) or hide (HIDDEN) a review; the score follows. */
  async moderate(id: string, status: ReviewStatus): Promise<ReviewView> {
    const found = await this.prisma.review.findUnique({ where: { id }, select: { movieId: true } });
    if (!found) throw reviewNotFound();
    const review = await this.prisma.$transaction(async (tx) => {
      await this.lockMovie(tx, found.movieId);
      const updated = await tx.review.update({
        where: { id },
        data: { status, updatedAt: this.clock.now() },
        include: WITH_AUTHOR,
      });
      await this.recount(tx, found.movieId);
      return updated;
    });
    return toView(review);
  }

  // ─── Helpers ───

  private async movieIdOf(slug: string): Promise<string> {
    const movie = await this.prisma.movie.findUnique({ where: { slug }, select: { id: true } });
    if (!movie) throw movieNotFound();
    return movie.id;
  }

  private async lockMovie(tx: Tx, movieId: string): Promise<void> {
    await tx.$queryRaw`SELECT id FROM movies WHERE id = ${movieId}::uuid FOR UPDATE`;
  }

  private async recount(tx: Tx, movieId: string): Promise<void> {
    await tx.$executeRaw`
      UPDATE movies m SET
        review_count = s.count, rating_total = s.total
      FROM (
        SELECT count(*)::int AS count, COALESCE(sum(rating), 0)::int AS total
        FROM reviews WHERE movie_id = ${movieId}::uuid AND status = 'VISIBLE'
      ) s
      WHERE m.id = ${movieId}::uuid`;
  }

  /**
   * D5: a CHECKED_IN ticket of the movie, or a CONFIRMED booking of one of its showtimes that
   * has ended.
   */
  private async isEligible(db: Tx, userId: string, movieId: string): Promise<boolean> {
    const now = this.clock.now();
    const [row] = await db.$queryRaw<{ ok: boolean }[]>`
      SELECT EXISTS (
        SELECT 1 FROM bookings b JOIN showtimes st ON st.id = b.showtime_id
        WHERE b.user_id = ${userId}::uuid AND st.movie_id = ${movieId}::uuid
          AND (
            (b.status = 'CONFIRMED' AND st.ends_at <= ${now})
            OR EXISTS (SELECT 1 FROM tickets t WHERE t.booking_id = b.id AND t.status = 'CHECKED_IN')
          )
      ) AS ok`;
    return row?.ok === true;
  }

  private async takeWrite(userId: string): Promise<void> {
    const result = await this.rateLimit.hit(
      reviewRateKey(userId),
      MOVIE_REVIEW_LIMITS.writesMax,
      MOVIE_REVIEW_LIMITS.writeWindowSeconds,
    );
    if (result.allowed) return;
    throw apiException(
      HttpStatus.TOO_MANY_REQUESTS,
      MovieReviewErrorCode.TOO_MANY_ATTEMPTS,
      'Too many reviews written; try again later',
      { retryAfterSeconds: result.retryAfterSeconds },
    );
  }
}

import { Module } from '@nestjs/common';
import { RateLimitService } from '../../common/rate-limit/rate-limit.service';
import { AdminReviewsController, ReviewsController } from './reviews.controller';
import { ReviewsService } from './reviews.service';

/** Movie reviews and their moderation (UC-C06). */
@Module({
  controllers: [ReviewsController, AdminReviewsController],
  providers: [ReviewsService, RateLimitService],
})
export class ReviewsModule {}

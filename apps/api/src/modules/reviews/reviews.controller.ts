import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
} from '@nestjs/swagger';
import {
  type AdminReview,
  type MovieReviews,
  type MyReview,
  type Page,
  type Review,
  Role,
} from '@ticketify/shared';
import { type AuthUser, CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import {
  AdminReviewsQueryDto,
  ModerateReviewDto,
  ReviewDto,
  ReviewPageQueryDto,
} from './dto/review.dto';
import { ReviewsService } from './reviews.service';

@ApiTags('reviews')
@Controller('movies/:slug/reviews')
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Get()
  @Public()
  @ApiOkResponse({ description: 'VISIBLE reviews, newest first, with the average rating' })
  @ApiNotFoundResponse({ description: 'MOVIE_NOT_FOUND' })
  list(@Param('slug') slug: string, @Query() query: ReviewPageQueryDto): Promise<MovieReviews> {
    return this.reviews.listForMovie(slug, query.page, query.pageSize);
  }

  @Get('mine')
  @ApiBearerAuth()
  @ApiOkResponse({
    description: 'Your review of the movie (any status) and whether you may write one',
  })
  mine(@CurrentUser() user: AuthUser, @Param('slug') slug: string): Promise<MyReview> {
    return this.reviews.mine(user.id, slug);
  }

  @Post()
  @ApiBearerAuth()
  @ApiCreatedResponse({ description: 'VISIBLE, or PENDING when the text needs a moderator' })
  @ApiForbiddenResponse({ description: 'REVIEW_NOT_ELIGIBLE (D5)' })
  @ApiConflictResponse({ description: 'REVIEW_EXISTS: edit it with PATCH …/mine' })
  @ApiTooManyRequestsResponse({ description: 'TOO_MANY_ATTEMPTS' })
  create(
    @CurrentUser() user: AuthUser,
    @Param('slug') slug: string,
    @Body() dto: ReviewDto,
  ): Promise<Review> {
    return this.reviews.create(user.id, slug, dto);
  }

  @Patch('mine')
  @ApiBearerAuth()
  @ApiOkResponse({ description: 'Edited; new text is checked again' })
  @ApiNotFoundResponse({ description: 'REVIEW_NOT_FOUND' })
  update(
    @CurrentUser() user: AuthUser,
    @Param('slug') slug: string,
    @Body() dto: ReviewDto,
  ): Promise<Review> {
    return this.reviews.update(user.id, slug, dto);
  }
}

@ApiTags('admin: reviews')
@ApiBearerAuth()
@ApiForbiddenResponse({ description: 'FORBIDDEN: ADMIN only' })
@Roles(Role.ADMIN)
@Controller('admin/reviews')
export class AdminReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Get()
  @ApiOkResponse({ description: 'Reviews of one status (default PENDING), newest first' })
  list(@Query() query: AdminReviewsQueryDto): Promise<Page<AdminReview>> {
    return this.reviews.listForAdmin(query.status, query.page, query.pageSize);
  }

  @Patch(':id')
  @ApiOkResponse({ description: 'Status set; the movie score is recomputed' })
  @ApiNotFoundResponse({ description: 'REVIEW_NOT_FOUND' })
  moderate(
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: ModerateReviewDto,
  ): Promise<Review> {
    return this.reviews.moderate(id, dto.status);
  }
}

import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { MOVIE_REVIEW_LIMITS, ReviewStatus } from '@ticketify/shared';
import { Transform, Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';
import { trimNfcBlankToNull } from '../../../common/dto/transforms';

/** Mirrors `reviewRequestSchema`. */
export class ReviewDto {
  @ApiProperty({ minimum: 1, maximum: 5 })
  @IsInt()
  @Min(1)
  @Max(5)
  rating: number;

  @ApiPropertyOptional({ nullable: true, maxLength: MOVIE_REVIEW_LIMITS.contentMax })
  @Transform(trimNfcBlankToNull)
  @IsOptional()
  @IsString()
  @MaxLength(MOVIE_REVIEW_LIMITS.contentMax)
  content?: string | null;
}

export class ReviewPageQueryDto {
  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: MOVIE_REVIEW_LIMITS.pageSizeMax })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MOVIE_REVIEW_LIMITS.pageSizeMax)
  pageSize?: number;
}

export class AdminReviewsQueryDto extends ReviewPageQueryDto {
  @ApiPropertyOptional({ enum: Object.values(ReviewStatus), default: ReviewStatus.PENDING })
  @IsOptional()
  @IsIn(Object.values(ReviewStatus))
  status?: ReviewStatus;
}

export class ModerateReviewDto {
  @ApiProperty({ enum: Object.values(ReviewStatus) })
  @IsIn(Object.values(ReviewStatus))
  status: ReviewStatus;
}

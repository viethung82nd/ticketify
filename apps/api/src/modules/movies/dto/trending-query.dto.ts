import { ApiPropertyOptional } from '@nestjs/swagger';
import { TRENDING_LIMITS, TRENDING_WINDOWS, type TrendingWindow } from '@ticketify/shared';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Max, Min } from 'class-validator';

/** Query of `GET /movies/trending`. */
export class TrendingQueryDto {
  @ApiPropertyOptional({
    enum: TRENDING_WINDOWS,
    default: TRENDING_LIMITS.windowDefault,
    description: 'day = the last 24 hours, week = the last 7 days',
  })
  @IsOptional()
  @IsIn(TRENDING_WINDOWS)
  window?: TrendingWindow;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: TRENDING_LIMITS.limitMax,
    default: TRENDING_LIMITS.limitDefault,
  })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(TRENDING_LIMITS.limitMax)
  limit?: number;
}

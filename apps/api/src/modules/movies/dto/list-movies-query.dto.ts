import { ApiPropertyOptional } from '@nestjs/swagger';
import { AgeRating, CATALOG_LIMITS, MovieStatus, SLUG_PATTERN } from '@ticketify/shared';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { blankToUndefined } from '../../../common/dto/transforms';

const MOVIE_STATUSES = Object.values(MovieStatus);
const AGE_RATINGS = Object.values(AgeRating);

/** Query of `GET /movies` and `GET /admin/movies`; `pageSize` defaults per endpoint. */
export class ListMoviesQueryDto {
  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: CATALOG_LIMITS.pageSizeMax })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(CATALOG_LIMITS.pageSizeMax)
  pageSize?: number;

  @ApiPropertyOptional({
    enum: MOVIE_STATUSES,
    description: 'Public list: ENDED movies are hidden unless requested explicitly',
  })
  @IsOptional()
  @IsIn(MOVIE_STATUSES)
  status?: MovieStatus;

  @ApiPropertyOptional({ enum: AGE_RATINGS })
  @IsOptional()
  @IsIn(AGE_RATINGS)
  ageRating?: AgeRating;

  @ApiPropertyOptional({
    description: 'Only movies with an upcoming showtime on sale online at this cinema',
  })
  @IsOptional()
  @IsUUID()
  cinemaId?: string;

  @ApiPropertyOptional({ description: 'Genre slug' })
  @IsOptional()
  @Matches(SLUG_PATTERN)
  genre?: string;

  @ApiPropertyOptional({
    description: 'Title, original title or slug search, case- and accent-insensitive',
  })
  @Transform(blankToUndefined)
  @IsOptional()
  @IsString()
  @MaxLength(CATALOG_LIMITS.searchMax)
  q?: string;

  @ApiPropertyOptional({
    description: 'Admin list only: open (true) or locked (false) for scheduling',
  })
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsBoolean()
  scheduleOpen?: boolean;
}

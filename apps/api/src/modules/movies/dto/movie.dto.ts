import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  AgeRating,
  CATALOG_LIMITS,
  isTrailerUrl,
  MovieStatus,
  SLUG_PATTERN,
} from '@ticketify/shared';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateBy,
} from 'class-validator';
import { trimNfcBlankToNull, trimNfcValue, trimValue } from '../../../common/dto/transforms';
import { IsIsoDate, OptionalNotNull } from '../../../common/dto/validators';

/** Trims and NFC-normalizes each string of an array; anything else is left to the validators. */
const trimNfcEach = ({ value }: { value: unknown }): unknown =>
  Array.isArray(value)
    ? value.map((item: unknown) => (typeof item === 'string' ? item.trim().normalize('NFC') : item))
    : value;

/** https on YouTube or Vimeo (`isTrailerUrl` in @ticketify/shared); null passes (IsOptional). */
const IsTrailerUrl = () =>
  ValidateBy({
    name: 'isTrailerUrl',
    validator: {
      validate: (value: unknown) => typeof value === 'string' && isTrailerUrl(value),
      defaultMessage: () => 'trailerUrl must be an https link on YouTube or Vimeo',
    },
  });

const AGE_RATINGS = Object.values(AgeRating);
const MOVIE_STATUSES = Object.values(MovieStatus);
const IMAGE_KEY_MAX = 200;

/** Mirrors `createMovieRequestSchema` in @ticketify/shared. */
export class CreateMovieDto {
  @ApiProperty({ example: 'Mùa Hạ Cuối Cùng', maxLength: CATALOG_LIMITS.titleMax })
  @Transform(trimNfcValue)
  @IsString()
  @Length(1, CATALOG_LIMITS.titleMax)
  title: string;

  @ApiPropertyOptional({
    nullable: true,
    maxLength: CATALOG_LIMITS.titleMax,
    description: 'Title in the original language; blank is stored as null',
  })
  @Transform(trimNfcBlankToNull)
  @IsOptional()
  @IsString()
  @MaxLength(CATALOG_LIMITS.titleMax)
  originalTitle?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    maxLength: CATALOG_LIMITS.synopsisMax,
    description: 'Plot summary; blank is stored as null',
  })
  @Transform(trimNfcBlankToNull)
  @IsOptional()
  @IsString()
  @MaxLength(CATALOG_LIMITS.synopsisMax)
  synopsis?: string | null;

  @ApiProperty({ description: 'Minutes', minimum: 1, maximum: CATALOG_LIMITS.durationMax })
  @IsInt()
  @Min(CATALOG_LIMITS.durationMin)
  @Max(CATALOG_LIMITS.durationMax)
  duration: number;

  @ApiProperty({ enum: AGE_RATINGS })
  @IsIn(AGE_RATINGS)
  ageRating: AgeRating;

  @ApiProperty({ enum: MOVIE_STATUSES })
  @IsIn(MOVIE_STATUSES)
  status: MovieStatus;

  @ApiProperty({ example: '2026-11-14', description: 'Calendar date YYYY-MM-DD' })
  @IsIsoDate()
  releaseDate: string;

  @ApiProperty({ type: [String], maxItems: CATALOG_LIMITS.genresPerMovieMax })
  @IsArray()
  @ArrayMaxSize(CATALOG_LIMITS.genresPerMovieMax)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  genreIds: string[];

  @ApiPropertyOptional({
    nullable: true,
    description: 'Key returned by POST /admin/uploads/poster, after the file was PUT',
  })
  @IsOptional()
  @IsString()
  @MaxLength(IMAGE_KEY_MAX)
  posterKey?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    description: 'Key returned by POST /admin/uploads/backdrop, after the file was PUT',
  })
  @IsOptional()
  @IsString()
  @MaxLength(IMAGE_KEY_MAX)
  backdropKey?: string | null;

  @ApiPropertyOptional({ nullable: true, maxLength: CATALOG_LIMITS.personMax })
  @Transform(trimNfcBlankToNull)
  @IsOptional()
  @IsString()
  @MaxLength(CATALOG_LIMITS.personMax)
  director?: string | null;

  @ApiPropertyOptional({ type: [String], maxItems: CATALOG_LIMITS.castMax })
  @Transform(trimNfcEach)
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(CATALOG_LIMITS.castMax)
  @IsString({ each: true })
  @Length(1, CATALOG_LIMITS.personMax, { each: true })
  cast?: string[];

  @ApiPropertyOptional({ nullable: true, maxLength: CATALOG_LIMITS.languageMax })
  @Transform(trimNfcBlankToNull)
  @IsOptional()
  @IsString()
  @MaxLength(CATALOG_LIMITS.languageMax)
  language?: string | null;

  @ApiPropertyOptional({ nullable: true, maxLength: CATALOG_LIMITS.languageMax })
  @Transform(trimNfcBlankToNull)
  @IsOptional()
  @IsString()
  @MaxLength(CATALOG_LIMITS.languageMax)
  subtitle?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    maxLength: CATALOG_LIMITS.trailerUrlMax,
    description: 'https link on YouTube or Vimeo; blank is stored as null',
  })
  @Transform(trimNfcBlankToNull)
  @IsOptional()
  @IsString()
  @MaxLength(CATALOG_LIMITS.trailerUrlMax)
  @IsTrailerUrl()
  trailerUrl?: string | null;

  @ApiPropertyOptional({ nullable: true, example: '2026-12-31', description: 'Last planned day' })
  @IsOptional()
  @IsIsoDate()
  endDate?: string | null;

  @ApiPropertyOptional({
    minimum: 0,
    maximum: CATALOG_LIMITS.ticketSurchargeMax,
    description: 'VND added to every seat of new showtimes (ROADMAP C.3c); default 0',
  })
  @OptionalNotNull()
  @IsInt()
  @Min(0)
  @Max(CATALOG_LIMITS.ticketSurchargeMax)
  ticketSurcharge?: number;
}

/**
 * Mirrors `updateMovieRequestSchema`: every field optional, `null` only for the nullable ones
 * (`null` image key removes the image). The slug changes only when sent.
 */
export class UpdateMovieDto {
  @ApiPropertyOptional({ maxLength: CATALOG_LIMITS.titleMax })
  @Transform(trimNfcValue)
  @OptionalNotNull()
  @IsString()
  @Length(1, CATALOG_LIMITS.titleMax)
  title?: string;

  @ApiPropertyOptional({
    nullable: true,
    maxLength: CATALOG_LIMITS.titleMax,
    description: 'Title in the original language; blank is stored as null',
  })
  @Transform(trimNfcBlankToNull)
  @IsOptional()
  @IsString()
  @MaxLength(CATALOG_LIMITS.titleMax)
  originalTitle?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    maxLength: CATALOG_LIMITS.synopsisMax,
    description: 'null or blank clears the summary',
  })
  @Transform(trimNfcBlankToNull)
  @IsOptional()
  @IsString()
  @MaxLength(CATALOG_LIMITS.synopsisMax)
  synopsis?: string | null;

  @ApiPropertyOptional({ pattern: SLUG_PATTERN.source, maxLength: CATALOG_LIMITS.slugMax })
  @Transform(trimValue)
  @OptionalNotNull()
  @IsString()
  @Length(1, CATALOG_LIMITS.slugMax)
  @Matches(SLUG_PATTERN)
  slug?: string;

  @ApiPropertyOptional()
  @OptionalNotNull()
  @IsInt()
  @Min(CATALOG_LIMITS.durationMin)
  @Max(CATALOG_LIMITS.durationMax)
  duration?: number;

  @ApiPropertyOptional({ enum: AGE_RATINGS })
  @OptionalNotNull()
  @IsIn(AGE_RATINGS)
  ageRating?: AgeRating;

  @ApiPropertyOptional({ enum: MOVIE_STATUSES })
  @OptionalNotNull()
  @IsIn(MOVIE_STATUSES)
  status?: MovieStatus;

  @ApiPropertyOptional({ example: '2026-11-14' })
  @OptionalNotNull()
  @IsIsoDate()
  releaseDate?: string;

  @ApiPropertyOptional({ type: [String], maxItems: CATALOG_LIMITS.genresPerMovieMax })
  @OptionalNotNull()
  @IsArray()
  @ArrayMaxSize(CATALOG_LIMITS.genresPerMovieMax)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  genreIds?: string[];

  @ApiPropertyOptional({ nullable: true, description: 'null removes the poster' })
  @IsOptional()
  @IsString()
  @MaxLength(IMAGE_KEY_MAX)
  posterKey?: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'null removes the backdrop' })
  @IsOptional()
  @IsString()
  @MaxLength(IMAGE_KEY_MAX)
  backdropKey?: string | null;

  @ApiPropertyOptional({ nullable: true, maxLength: CATALOG_LIMITS.personMax })
  @Transform(trimNfcBlankToNull)
  @IsOptional()
  @IsString()
  @MaxLength(CATALOG_LIMITS.personMax)
  director?: string | null;

  @ApiPropertyOptional({ type: [String], maxItems: CATALOG_LIMITS.castMax })
  @Transform(trimNfcEach)
  @OptionalNotNull()
  @IsArray()
  @ArrayMaxSize(CATALOG_LIMITS.castMax)
  @IsString({ each: true })
  @Length(1, CATALOG_LIMITS.personMax, { each: true })
  cast?: string[];

  @ApiPropertyOptional({ nullable: true, maxLength: CATALOG_LIMITS.languageMax })
  @Transform(trimNfcBlankToNull)
  @IsOptional()
  @IsString()
  @MaxLength(CATALOG_LIMITS.languageMax)
  language?: string | null;

  @ApiPropertyOptional({ nullable: true, maxLength: CATALOG_LIMITS.languageMax })
  @Transform(trimNfcBlankToNull)
  @IsOptional()
  @IsString()
  @MaxLength(CATALOG_LIMITS.languageMax)
  subtitle?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    maxLength: CATALOG_LIMITS.trailerUrlMax,
    description: 'https link on YouTube or Vimeo; blank is stored as null',
  })
  @Transform(trimNfcBlankToNull)
  @IsOptional()
  @IsString()
  @MaxLength(CATALOG_LIMITS.trailerUrlMax)
  @IsTrailerUrl()
  trailerUrl?: string | null;

  @ApiPropertyOptional({ nullable: true, example: '2026-12-31', description: 'Last planned day' })
  @IsOptional()
  @IsIsoDate()
  endDate?: string | null;

  @ApiPropertyOptional({
    minimum: 0,
    maximum: CATALOG_LIMITS.ticketSurchargeMax,
    description: 'VND added to every seat of new showtimes (ROADMAP C.3c); default 0',
  })
  @OptionalNotNull()
  @IsInt()
  @Min(0)
  @Max(CATALOG_LIMITS.ticketSurchargeMax)
  ticketSurcharge?: number;

  @ApiPropertyOptional({
    description: 'Save an end (ENDED or an end date) even though showtimes after it are on sale',
  })
  @IsOptional()
  @IsBoolean()
  force?: boolean;
}

/** Mirrors `setMovieScheduleRequestSchema`. */
export class SetMovieScheduleDto {
  @ApiProperty({ description: 'true = open for new showtimes, false = locked' })
  @IsBoolean()
  open!: boolean;
}

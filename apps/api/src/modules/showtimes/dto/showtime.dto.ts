import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { BULK_SCHEDULE_LIMITS, SCHEDULE_COPY_LIMITS, ShowtimeAudio } from '@ticketify/shared';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  Matches,
  Max,
  Min,
  ValidateNested,
  IsUUID,
} from 'class-validator';
import { IsIsoDate, IsIsoInstant } from '../../../common/dto/validators';

/**
 * Mirrors `createShowtimeRequestSchema`. `startsAt` must carry its offset; "in the future" is
 * checked by the service against `ClockService` (also `400 VALIDATION_FAILED`).
 */
export class CreateShowtimeDto {
  @ApiProperty()
  @IsUUID('all')
  movieId: string;

  @ApiProperty()
  @IsUUID('all')
  roomId: string;

  @ApiProperty({ example: '2026-11-02T19:30:00+07:00', description: 'ISO 8601 with offset' })
  @IsIsoInstant()
  startsAt: string;

  @ApiPropertyOptional({
    type: Boolean,
    description: 'Special showtime (ROADMAP C.3d): no member price, no voucher. Default false',
  })
  // The preview sends it as a query string.
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsOptional()
  @IsBoolean()
  isSpecial?: boolean;

  @ApiPropertyOptional({ enum: ShowtimeAudio, description: 'MC-19, default SUBTITLED' })
  @IsOptional()
  @IsIn(Object.values(ShowtimeAudio))
  audio?: ShowtimeAudio;
}

/** Mirrors `updateShowtimeRequestSchema` (UC-M01 5b). */
export class UpdateShowtimeDto {
  @ApiPropertyOptional({ example: '2026-11-02T21:00:00+07:00' })
  @IsOptional()
  @IsIsoInstant()
  startsAt?: string;

  @ApiPropertyOptional({ enum: ShowtimeAudio })
  @IsOptional()
  @IsIn(Object.values(ShowtimeAudio))
  audio?: ShowtimeAudio;
}

/** Mirrors `reassignShowtimeRequestSchema` (UC-M02). */
export class ReassignShowtimeDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  roomId: string;
}

/** Mirrors `copyScheduleRequestSchema` (UC-M01 3a). */
export class CopyScheduleDto {
  @ApiProperty({ example: '2026-12-02' })
  @IsIsoDate()
  fromDate: string;

  @ApiProperty({ example: ['2026-12-03', '2026-12-04'] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(SCHEDULE_COPY_LIMITS.toDatesMax)
  @IsIsoDate({ each: true })
  toDates: string[];

  @ApiPropertyOptional({ description: 'Create the copies without a problem, report the others' })
  @IsOptional()
  @IsBoolean()
  skipConflicts?: boolean;

  @ApiPropertyOptional({ description: 'Only check and report; nothing is created' })
  @IsOptional()
  @IsBoolean()
  dryRun?: boolean;
}

/** `GET /admin/showtimes/preview`: the same fields as a create, as query parameters. */
export class PreviewShowtimeQueryDto extends CreateShowtimeDto {}

export class AdminShowtimesQueryDto {
  @ApiPropertyOptional({
    example: '2026-11-02',
    description: 'Day in the cinema time zone (default: today there)',
  })
  @IsOptional()
  @IsIsoDate()
  date?: string;

  @ApiPropertyOptional({ description: 'Only this cinema' })
  @IsOptional()
  @IsUUID('all')
  cinemaId?: string;
}

export class MovieDatesQueryDto {
  @ApiProperty()
  @IsUUID('all')
  movieId: string;

  @ApiPropertyOptional({ description: 'Only this cinema' })
  @IsOptional()
  @IsUUID('all')
  cinemaId?: string;
}

export class ListShowtimesQueryDto extends MovieDatesQueryDto {
  @ApiPropertyOptional({
    example: '2026-11-02',
    description: 'Day in the cinema time zone (CINEMA_TZ), not UTC (default: today there)',
  })
  @IsOptional()
  @IsIsoDate()
  date?: string;
}

const AUDIOS = Object.values(ShowtimeAudio);
const L = BULK_SCHEDULE_LIMITS;

/** Fields both bulk requests share (mirrors `bulkTimingFields`). */
class BulkTimingDto {
  @ApiProperty()
  @IsUUID('all')
  movieId: string;

  @ApiProperty({ enum: AUDIOS })
  @IsIn(AUDIOS)
  audio: ShowtimeAudio;

  @ApiProperty({ minimum: L.adsMin, maximum: L.adsMax, example: 15 })
  @IsInt()
  @Min(L.adsMin)
  @Max(L.adsMax)
  adsMinutes: number;

  @ApiProperty({ minimum: L.cleanupMin, maximum: L.cleanupMax, example: 15 })
  @IsInt()
  @Min(L.cleanupMin)
  @Max(L.cleanupMax)
  cleanupMinutes: number;
}

/** Mirrors `bulkSchedulePreviewRequestSchema`; `fromDate ≤ toDate` and the span are checked by the service. */
export class BulkSchedulePreviewDto extends BulkTimingDto {
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(L.roomsMax)
  @IsUUID('all', { each: true })
  roomIds: string[];

  @ApiProperty({ example: '2026-12-15' })
  @IsIsoDate()
  fromDate: string;

  @ApiProperty({ example: '2026-12-21' })
  @IsIsoDate()
  toDate: string;

  @ApiProperty({ minimum: 1, maximum: L.perDayMax })
  @IsInt()
  @Min(1)
  @Max(L.perDayMax)
  perDay: number;

  @ApiProperty({ example: '09:00' })
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/)
  firstStart: string;
}

class BulkItemDto {
  @ApiProperty()
  @IsUUID('all')
  roomId: string;

  @ApiProperty({ example: '2026-12-15T09:00:00+07:00' })
  @IsIsoInstant()
  startsAt: string;
}

/** Mirrors `bulkScheduleApplyRequestSchema`. */
export class BulkScheduleApplyDto extends BulkTimingDto {
  @ApiProperty({ type: [BulkItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(L.itemsMax)
  @ValidateNested({ each: true })
  @Type(() => BulkItemDto)
  items: BulkItemDto[];
}

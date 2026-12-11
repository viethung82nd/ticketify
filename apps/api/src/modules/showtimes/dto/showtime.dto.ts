import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { SCHEDULE_COPY_LIMITS, ShowtimeAudio } from '@ticketify/shared';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsOptional,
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

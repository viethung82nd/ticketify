import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CINEMA_LIMITS, CinemaStatus } from '@ticketify/shared';
import { Transform } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsInt,
  Max,
  Min,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
  ValidateIf,
} from 'class-validator';
import { trimNfcBlankToNull, trimNfcValue } from '../../../common/dto/transforms';
import { IsIsoDate, OptionalNotNull } from '../../../common/dto/validators';

const PHONE = /^[0-9 +().-]{6,20}$/;

const upperTrim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim().toUpperCase() : value;

/** Mirrors `updateCinemaRequestSchema`: every field optional, `null` removes phone or email. */
export class UpdateCinemaDto {
  @ApiPropertyOptional({ example: 'Ticketify Thủ Đức', maxLength: CINEMA_LIMITS.nameMax })
  @OptionalNotNull()
  @Transform(trimNfcValue)
  @IsString()
  @Length(1, CINEMA_LIMITS.nameMax)
  name?: string;

  @ApiPropertyOptional({ maxLength: CINEMA_LIMITS.addressMax })
  @OptionalNotNull()
  @Transform(trimNfcValue)
  @IsString()
  @Length(1, CINEMA_LIMITS.addressMax)
  address?: string;

  @ApiPropertyOptional({ maxLength: CINEMA_LIMITS.cityMax, example: 'TP. Hồ Chí Minh' })
  @OptionalNotNull()
  @Transform(trimNfcValue)
  @IsString()
  @Length(1, CINEMA_LIMITS.cityMax)
  city?: string;

  @ApiPropertyOptional({ nullable: true, example: '028 3822 0002' })
  @IsOptional()
  @Transform(trimNfcBlankToNull)
  @ValidateIf((_dto, value) => value !== null)
  @Matches(PHONE)
  phone?: string | null;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(trimNfcBlankToNull)
  @ValidateIf((_dto, value) => value !== null)
  @IsEmail()
  @MaxLength(CINEMA_LIMITS.emailMax)
  email?: string | null;

  @ApiPropertyOptional({
    description: 'Closing time, minutes after 00:00 of the cinema day (1440 = midnight)',
    minimum: CINEMA_LIMITS.closingMinutesMin,
    maximum: CINEMA_LIMITS.closingMinutesMax,
  })
  @OptionalNotNull()
  @IsInt()
  @Min(CINEMA_LIMITS.closingMinutesMin)
  @Max(CINEMA_LIMITS.closingMinutesMax)
  closingMinutes?: number;
}

/** Mirrors `createCinemaRequestSchema`. */
export class CreateCinemaDto extends UpdateCinemaDto {
  @ApiProperty({ example: 'THUDUC', description: 'A–Z, 0–9, "-", 2–20 chars; upper-cased' })
  @Transform(upperTrim)
  @IsString()
  @Matches(CINEMA_LIMITS.codePattern)
  code: string;

  @ApiProperty({ maxLength: CINEMA_LIMITS.nameMax })
  @Transform(trimNfcValue)
  @IsString()
  @Length(1, CINEMA_LIMITS.nameMax)
  declare name: string;

  @ApiProperty({ maxLength: CINEMA_LIMITS.addressMax })
  @Transform(trimNfcValue)
  @IsString()
  @Length(1, CINEMA_LIMITS.addressMax)
  declare address: string;

  @ApiPropertyOptional({ description: 'A CINEMA_MANAGER: the cinema then opens ACTIVE' })
  @IsOptional()
  @IsUUID('all')
  managerId?: string;
}

/** Mirrors `setCinemaStatusRequestSchema`. */
export class SetCinemaStatusDto {
  @ApiProperty({ enum: Object.values(CinemaStatus) })
  @IsIn(Object.values(CinemaStatus))
  status: CinemaStatus;
}

/** Mirrors `assignCinemaManagerRequestSchema`. */
export class AssignCinemaManagerDto {
  @ApiProperty({ description: 'An unlocked CINEMA_MANAGER' })
  @IsUUID('all')
  userId: string;
}

/** Mirrors `cinemaReportQuerySchema`; the order and span of the days are checked by the service. */
export class CinemaReportQueryDto {
  @ApiPropertyOptional({
    description: 'First cinema day (YYYY-MM-DD); default: 6 days before `to`',
  })
  @IsOptional()
  @IsIsoDate()
  from?: string;

  @ApiPropertyOptional({ description: 'Last cinema day, included; default: today' })
  @IsOptional()
  @IsIsoDate()
  to?: string;
}

/** `?cinemaId=` filter of the admin lists and the public schedule. */
export class CinemaFilterDto {
  @ApiPropertyOptional({ description: 'Only this cinema' })
  @IsOptional()
  @IsUUID('all')
  cinemaId?: string;
}

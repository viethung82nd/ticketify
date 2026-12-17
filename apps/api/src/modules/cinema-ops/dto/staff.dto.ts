import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AUTH_LIMITS, PHONE_PATTERN, Role, STAFF_LIMITS } from '@ticketify/shared';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { normalizeEmailValue, trimNfcValue, trimValue } from '../../../common/dto/transforms';
import { IsIsoDate, IsIsoInstant, OptionalNotNull } from '../../../common/dto/validators';

/**
 * Any role passes validation, so that asking for ADMIN or CINEMA_MANAGER is answered
 * `403 ROLE_NOT_ALLOWED` (privilege escalation refused) rather than a format error.
 */
const ROLES = Object.values(Role);

/** Mirrors `createEmployeeRequestSchema`. A `cinemaId` in the body is refused (400). */
export class CreateEmployeeDto {
  @ApiProperty({ example: 'ban.ve@ticketify.local' })
  @Transform(normalizeEmailValue)
  @IsEmail()
  @MaxLength(AUTH_LIMITS.emailMax)
  email: string;

  @ApiProperty({ maxLength: AUTH_LIMITS.fullNameMax })
  @Transform(trimNfcValue)
  @IsString()
  @Length(1, AUTH_LIMITS.fullNameMax)
  fullName: string;

  @ApiPropertyOptional({ example: '0912345678' })
  @IsOptional()
  @Transform(trimValue)
  @Matches(PHONE_PATTERN)
  phone?: string;

  @ApiProperty({ enum: [Role.POS_STAFF, Role.TICKET_CHECKER] })
  @IsIn(ROLES)
  role: Role;

  @ApiProperty({ minLength: AUTH_LIMITS.passwordMin, maxLength: AUTH_LIMITS.passwordMax })
  @IsString()
  @Length(AUTH_LIMITS.passwordMin, AUTH_LIMITS.passwordMax)
  password: string;
}

/** Mirrors `updateEmployeeRequestSchema`. */
export class UpdateEmployeeDto {
  @ApiPropertyOptional({ enum: [Role.POS_STAFF, Role.TICKET_CHECKER] })
  @OptionalNotNull()
  @IsIn(ROLES)
  role?: Role;

  @ApiPropertyOptional()
  @OptionalNotNull()
  @Transform(trimNfcValue)
  @IsString()
  @Length(1, AUTH_LIMITS.fullNameMax)
  fullName?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @Transform(trimValue)
  @ValidateIf((_dto, value) => value !== null)
  @Matches(PHONE_PATTERN)
  phone?: string | null;
}

export class SetRoomScopeDto {
  @ApiProperty({ type: [String], description: 'The whole pick; [] = every room of the cinema' })
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  roomIds: string[];
}

export class LockEmployeeDto {
  @ApiProperty({ maxLength: STAFF_LIMITS.lockReasonMax })
  @Transform(trimNfcValue)
  @IsString()
  @Length(1, STAFF_LIMITS.lockReasonMax)
  reason: string;
}

export class ShiftChangeDto {
  @ApiProperty()
  @IsUUID()
  userId: string;

  @ApiProperty({ example: '2026-12-14', description: 'Cinema day the shift starts on' })
  @IsIsoDate()
  date: string;

  @ApiProperty({ description: 'A shift template of the cinema' })
  @IsUUID()
  shiftId: string;
}

/** Mirrors `saveWeekShiftsRequestSchema`. */
export class SaveWeekShiftsDto {
  @ApiProperty({ example: '2026-12-14', description: 'A Monday' })
  @IsIsoDate()
  weekStart: string;

  @ApiProperty({ type: [ShiftChangeDto], description: 'Assignments to create (ACTIVE)' })
  @IsArray()
  @ArrayMaxSize(STAFF_LIMITS.weekEntriesMax)
  @ValidateNested({ each: true })
  @Type(() => ShiftChangeDto)
  add: ShiftChangeDto[];

  @ApiProperty({ type: [ShiftChangeDto], description: 'ACTIVE assignments to cancel' })
  @IsArray()
  @ArrayMaxSize(STAFF_LIMITS.weekEntriesMax)
  @ValidateNested({ each: true })
  @Type(() => ShiftChangeDto)
  cancel: ShiftChangeDto[];
}

/** Mirrors `extendShiftRequestSchema`. */
export class ExtendShiftDto {
  @ApiProperty({ example: '2026-12-17T13:30:00.000Z', description: 'Later than the current end' })
  @IsIsoInstant()
  endAt: string;
}

export class WeekQueryDto {
  @ApiPropertyOptional({ example: '2026-12-14', description: 'A Monday (default: this week)' })
  @IsOptional()
  @IsIsoDate()
  weekStart?: string;
}

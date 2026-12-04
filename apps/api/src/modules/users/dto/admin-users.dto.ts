import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ADMIN_USER_LIMITS, Role } from '@ticketify/shared';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { trimNfcValue } from '../../../common/dto/transforms';

const ROLES = Object.values(Role);

export class AdminUsersQueryDto {
  @ApiPropertyOptional({ description: 'Part of the email, name or phone, case-insensitive' })
  @Transform(trimNfcValue)
  @IsOptional()
  @IsString()
  @MaxLength(ADMIN_USER_LIMITS.queryMax)
  q?: string;

  @ApiPropertyOptional({ enum: ROLES })
  @IsOptional()
  @IsIn(ROLES)
  role?: Role;

  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ minimum: 1, maximum: ADMIN_USER_LIMITS.pageSizeMax })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(ADMIN_USER_LIMITS.pageSizeMax)
  pageSize?: number;
}

export class UpdateUserRoleDto {
  @ApiProperty({ enum: ROLES })
  @IsIn(ROLES)
  role: Role;
}

export class SetRoomScopeDto {
  @ApiProperty({ type: [String], description: 'The whole scope; [] removes every room' })
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  roomIds: string[];
}

export class LockUserDto {
  @ApiProperty({ maxLength: ADMIN_USER_LIMITS.lockReasonMax })
  @Transform(trimNfcValue)
  @IsString()
  @Length(1, ADMIN_USER_LIMITS.lockReasonMax)
  reason: string;
}

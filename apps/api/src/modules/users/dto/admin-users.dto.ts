import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ADMIN_USER_LIMITS, AdminUserStatus, AdminUserType, Role } from '@ticketify/shared';
import { Transform, Type } from 'class-transformer';
import {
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
const TYPES = Object.values(AdminUserType);
const STATUSES = Object.values(AdminUserStatus);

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

  @ApiPropertyOptional({ enum: TYPES, description: 'staff: internal roles; customer: USER' })
  @IsOptional()
  @IsIn(TYPES)
  type?: AdminUserType;

  @ApiPropertyOptional({ description: 'Employees and managers of this cinema' })
  @IsOptional()
  @IsUUID('all')
  cinemaId?: string;

  @ApiPropertyOptional({ enum: STATUSES })
  @IsOptional()
  @IsIn(STATUSES)
  status?: AdminUserStatus;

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

export class SetUserCinemaDto {
  @ApiProperty()
  @IsUUID('all')
  cinemaId: string;
}

export class LockUserDto {
  @ApiProperty({ maxLength: ADMIN_USER_LIMITS.lockReasonMax })
  @Transform(trimNfcValue)
  @IsString()
  @Length(1, ADMIN_USER_LIMITS.lockReasonMax)
  reason: string;
}

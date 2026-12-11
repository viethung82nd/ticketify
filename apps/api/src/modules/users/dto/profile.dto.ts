import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { AUTH_LIMITS, MANAGER_PIN, OTP_LIMITS, PHONE_PATTERN } from '@ticketify/shared';
import { Transform } from 'class-transformer';
import { IsEmail, IsOptional, IsUUID, IsString, Length, Matches, MaxLength } from 'class-validator';
import { normalizeEmailValue, trimNfcValue, trimValue } from '../../../common/dto/transforms';
import { IsIsoDate, OptionalNotNull } from '../../../common/dto/validators';

/** Mirrors `updateProfileRequestSchema`. */
export class UpdateProfileDto {
  @ApiPropertyOptional({ maxLength: AUTH_LIMITS.fullNameMax })
  @Transform(trimNfcValue)
  @OptionalNotNull()
  @IsString()
  @Length(1, AUTH_LIMITS.fullNameMax)
  fullName?: string;

  @ApiPropertyOptional({ nullable: true, example: '1998-05-20', description: 'null clears it' })
  @IsOptional()
  @IsIsoDate()
  dateOfBirth?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    example: '0912345678',
    description: 'Changing or clearing it needs currentPassword',
  })
  @Transform(trimValue)
  @IsOptional()
  @Matches(PHONE_PATTERN)
  phone?: string | null;

  @ApiPropertyOptional({ nullable: true, description: 'An ACTIVE cinema; null clears it' })
  @IsOptional()
  @IsUUID()
  favoriteCinemaId?: string | null;

  @ApiPropertyOptional({ description: 'Required when phone changes' })
  @OptionalNotNull()
  @IsString()
  @Length(1, AUTH_LIMITS.passwordMax)
  currentPassword?: string;
}

/** Mirrors `changePasswordRequestSchema`. */
export class ChangePasswordDto {
  @ApiProperty()
  @IsString()
  @Length(1, AUTH_LIMITS.passwordMax)
  currentPassword: string;

  @ApiProperty({ minLength: AUTH_LIMITS.passwordMin, maxLength: AUTH_LIMITS.passwordMax })
  @IsString()
  @Length(AUTH_LIMITS.passwordMin, AUTH_LIMITS.passwordMax)
  newPassword: string;
}

/** Mirrors `setManagerPinRequestSchema` (MC-5). */
export class SetManagerPinDto {
  @ApiProperty()
  @IsString()
  @Length(1, AUTH_LIMITS.passwordMax)
  currentPassword: string;

  @ApiProperty({ example: '482913', description: 'Exactly six digits' })
  @Matches(MANAGER_PIN)
  pin: string;
}

/** Mirrors `requestEmailChangeSchema`. */
export class RequestEmailChangeDto {
  @ApiProperty({ example: 'an.moi@example.com' })
  @Transform(normalizeEmailValue)
  @IsEmail()
  @MaxLength(AUTH_LIMITS.emailMax)
  newEmail: string;

  @ApiProperty()
  @IsString()
  @Length(1, AUTH_LIMITS.passwordMax)
  currentPassword: string;
}

/** Mirrors `verifyEmailChangeSchema`. */
export class VerifyEmailChangeDto {
  @ApiProperty({ example: '123456' })
  @Transform(trimValue)
  @Matches(new RegExp(`^[0-9]{${OTP_LIMITS.length}}$`))
  code: string;
}

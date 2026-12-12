import { ApiPropertyOptional } from '@nestjs/swagger';
import { PAYMENT_ISSUE_LIMITS } from '@ticketify/shared';
import { Transform } from 'class-transformer';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { IsIsoInstant } from '../../../common/dto/validators';
import { trimValue } from '../../../common/dto/transforms';

/** Mirrors `paymentIssueQuerySchema` (UC-M09). */
export class PaymentIssueQueryDto {
  @ApiPropertyOptional({
    description: 'Payment reference, gateway transaction, booking code or phone',
  })
  @IsOptional()
  @Transform(trimValue)
  @IsString()
  @MaxLength(PAYMENT_ISSUE_LIMITS.queryMax)
  q?: string;

  @ApiPropertyOptional({ example: '2026-12-01T00:00:00+07:00' })
  @IsOptional()
  @IsIsoInstant()
  from?: string;

  @ApiPropertyOptional({ example: '2026-12-01T23:59:59+07:00' })
  @IsOptional()
  @IsIsoInstant()
  to?: string;
}

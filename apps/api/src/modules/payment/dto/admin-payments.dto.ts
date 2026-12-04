import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ADMIN_PAYMENT_LIMITS, PaymentProvider } from '@ticketify/shared';
import { Transform } from 'class-transformer';
import {
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  MaxLength,
  Min,
} from 'class-validator';
import { trimNfcValue } from '../../../common/dto/transforms';

/** Query of `GET /admin/payments`. */
export class AdminPaymentsQueryDto {
  @ApiProperty({ format: 'uuid', description: 'Every payment attempt of this booking' })
  @IsUUID()
  bookingId!: string;
}

/** Body of `POST /admin/payments/:id/mark-refunded`. Mirrors `markRefundedRequestSchema`. */
export class MarkRefundedDto {
  @ApiProperty({
    minLength: ADMIN_PAYMENT_LIMITS.noteMin,
    maxLength: ADMIN_PAYMENT_LIMITS.noteMax,
    description: 'How and when the money went back (bank transfer reference, portal refund id…)',
  })
  @Transform(trimNfcValue)
  @IsString()
  @Length(ADMIN_PAYMENT_LIMITS.noteMin, ADMIN_PAYMENT_LIMITS.noteMax)
  note!: string;
}

/** Body of `POST /admin/reconciliation`. Mirrors `reconciliationImportRequestSchema`. */
export class ReconciliationImportDto {
  @ApiProperty({ enum: PaymentProvider })
  @IsEnum(PaymentProvider)
  provider!: PaymentProvider;

  @ApiPropertyOptional({ maxLength: ADMIN_PAYMENT_LIMITS.fileNameMax })
  @IsOptional()
  @IsString()
  @MaxLength(ADMIN_PAYMENT_LIMITS.fileNameMax)
  fileName?: string;

  @ApiProperty({
    maxLength: ADMIN_PAYMENT_LIMITS.csvMaxChars,
    description: 'The statement: header `transaction_id,amount,paid_at`, one line per transaction',
  })
  @IsString()
  @Length(1, ADMIN_PAYMENT_LIMITS.csvMaxChars)
  csv!: string;
}

/** Query of `GET /admin/reconciliation`. */
export class ReconciliationListQueryDto {
  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @IsOptional()
  @Transform(({ value }) => (value === undefined ? undefined : Number(value)))
  @IsInt()
  @Min(1)
  page?: number;
}

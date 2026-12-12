import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  EXCHANGE_LIMITS,
  MANAGER_PIN,
  PaymentProvider,
  REFUND_LIMITS,
  RefundReason,
  RefundStatus,
} from '@ticketify/shared';
import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { normalizeEmailValue, trimNfcValue, trimValue } from '../../../common/dto/transforms';

/** Mirrors `createRefundRequestSchema`. */
export class CreateRefundRequestDto {
  @ApiProperty({ example: 'K7PX3MQ9TA' })
  @Transform(trimValue)
  @IsString()
  @Length(1, 32)
  bookingCode: string;

  @ApiProperty({ enum: RefundReason })
  @IsIn(Object.values(RefundReason))
  reason: RefundReason;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimNfcValue)
  @IsString()
  @MaxLength(REFUND_LIMITS.noteMax)
  note?: string;
}

/** Mirrors `managerApprovalSchema`. */
export class ManagerApprovalDto {
  @ApiProperty({ example: '482913', description: 'The manager PIN (6 digits)' })
  @IsString()
  @Matches(MANAGER_PIN)
  managerPin: string;

  @ApiPropertyOptional({ description: 'Counter routes only: the approving manager' })
  @IsOptional()
  @Transform(normalizeEmailValue)
  @IsEmail()
  managerEmail?: string;
}

/** Mirrors `approveRefundSchema`. */
export class ApproveRefundDto extends ManagerApprovalDto {
  @ApiPropertyOptional({ description: 'Required past the start unless TECHNICAL_FAULT (2a)' })
  @IsOptional()
  @Transform(trimNfcValue)
  @IsString()
  @Length(REFUND_LIMITS.exceptionMin, REFUND_LIMITS.noteMax)
  exceptionReason?: string;
}

/** Manager refund in one step: the request fields plus the approval. */
export class RefundNowDto extends ApproveRefundDto {
  @ApiProperty({ example: 'K7PX3MQ9TA' })
  @Transform(trimValue)
  @IsString()
  @Length(1, 32)
  bookingCode: string;

  @ApiProperty({ enum: RefundReason })
  @IsIn(Object.values(RefundReason))
  reason: RefundReason;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(trimNfcValue)
  @IsString()
  @MaxLength(REFUND_LIMITS.noteMax)
  note?: string;
}

/** Mirrors `rejectRefundSchema`. */
export class RejectRefundDto {
  @ApiProperty()
  @Transform(trimNfcValue)
  @IsString()
  @Length(1, REFUND_LIMITS.noteMax)
  note: string;
}

export class RefundListQueryDto {
  @ApiPropertyOptional({ enum: RefundStatus })
  @IsOptional()
  @IsIn(Object.values(RefundStatus))
  status?: RefundStatus;
}

/** Mirrors `exchangeRequestSchema` (UC-M05). The PIN is required unless `dryRun`. */
export class ExchangeDto {
  @ApiProperty({ example: 'K7PX3MQ9TA' })
  @Transform(trimValue)
  @IsString()
  @Length(1, 32)
  bookingCode: string;

  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  showtimeId: string;

  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(20)
  @IsUUID('all', { each: true })
  seatIds: string[];

  @ApiPropertyOptional({ enum: [PaymentProvider.CASH, PaymentProvider.CARD_POS] })
  @IsOptional()
  @IsIn([PaymentProvider.CASH, PaymentProvider.CARD_POS])
  paymentMethod?: typeof PaymentProvider.CASH | typeof PaymentProvider.CARD_POS;

  @ApiPropertyOptional()
  @IsOptional()
  @IsInt()
  @Min(0)
  cashReceived?: number;

  @ApiPropertyOptional({ description: '2a: confirm an orphan seat with a reason' })
  @IsOptional()
  @Transform(trimNfcValue)
  @IsString()
  @Length(1, EXCHANGE_LIMITS.overrideReasonMax)
  orphanOverrideReason?: string;

  @ApiPropertyOptional({ description: 'Price it only; no PIN, nothing changes' })
  @IsOptional()
  @IsBoolean()
  dryRun?: boolean;

  @ApiPropertyOptional({ example: '482913' })
  @ValidateIf((dto: ExchangeDto) => dto.dryRun !== true)
  @IsString()
  @Matches(MANAGER_PIN)
  managerPin?: string;
}

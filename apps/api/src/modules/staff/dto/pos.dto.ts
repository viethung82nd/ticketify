import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Audience, POS_LIMITS, PosPaymentMethod } from '@ticketify/shared';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { trimValue } from '../../../common/dto/transforms';
import { ComboItemDto } from '../../bookings/dto/hold-booking.dto';

/** Mirrors `posHoldRequestSchema`: like `POST /bookings`, up to 10 seats and no voucher. */
export class PosHoldDto {
  @ApiProperty()
  @IsUUID('all')
  showtimeId: string;

  @ApiProperty({ type: [String], minItems: 1, maxItems: POS_LIMITS.seatsMax })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(POS_LIMITS.seatsMax)
  @ArrayUnique()
  @IsUUID('all', { each: true })
  seatIds: string[];

  @ApiPropertyOptional({ type: [ComboItemDto] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ArrayUnique((item: ComboItemDto) => item?.comboId)
  @ValidateNested({ each: true })
  @Type(() => ComboItemDto)
  comboItems?: ComboItemDto[];

  @ApiPropertyOptional({ description: 'Walk-in customer phone, digits and + only' })
  @IsOptional()
  @Transform(trimValue)
  @IsString()
  @MaxLength(POS_LIMITS.phoneMax)
  @Matches(/^\+?[0-9]{8,15}$/, { message: 'customerPhone must be a phone number' })
  customerPhone?: string;
}

export class PosSeatAudienceDto {
  @ApiProperty()
  @IsUUID('all')
  seatId: string;

  @ApiProperty({ enum: Object.values(Audience) })
  @IsIn(Object.values(Audience))
  audience: Audience;

  @ApiProperty({ description: 'Staff checked a valid card or ID (required for a discount)' })
  @IsBoolean()
  verified: boolean;
}

/** Mirrors `posCheckoutRequestSchema`. */
export class PosCheckoutDto {
  @ApiProperty({ type: [PosSeatAudienceDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(POS_LIMITS.seatsMax)
  @ValidateNested({ each: true })
  @Type(() => PosSeatAudienceDto)
  seats: PosSeatAudienceDto[];

  @ApiProperty({ enum: Object.values(PosPaymentMethod) })
  @IsIn(Object.values(PosPaymentMethod))
  method: PosPaymentMethod;

  @ApiPropertyOptional({ description: 'CASH only: what the customer handed over (VND)' })
  @ValidateIf((dto: PosCheckoutDto) => dto.method === PosPaymentMethod.CASH)
  @IsInt()
  @Min(0)
  cashReceived?: number;

  @ApiPropertyOptional({ maxLength: POS_LIMITS.overrideReasonMax })
  @IsOptional()
  @Transform(trimValue)
  @IsString()
  @MaxLength(POS_LIMITS.overrideReasonMax)
  orphanOverrideReason?: string;
}

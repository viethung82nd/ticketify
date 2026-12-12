import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Audience, POS_LIMITS, PosPaymentMethod, REPRINT_LIMITS } from '@ticketify/shared';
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
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { trimNfcValue, trimValue } from '../../../common/dto/transforms';
import { ManagerApprovalDto } from '../../cinema-ops/dto/refund.dto';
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

/** Mirrors `managerDiscountSchema` (UC-M06). */
export class ManagerDiscountDto extends ManagerApprovalDto {
  @ApiProperty({ example: 20000 })
  @IsInt()
  @Min(1)
  amount: number;

  @ApiProperty({ example: 'Khiếu nại suất trước' })
  @Transform(trimNfcValue)
  @IsString()
  @Length(REPRINT_LIMITS.reasonMin, REPRINT_LIMITS.reasonMax)
  reason: string;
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

  @ApiPropertyOptional({ type: () => ManagerDiscountDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => ManagerDiscountDto)
  managerDiscount?: ManagerDiscountDto;
}

export class ConcessionItemDto {
  @ApiProperty()
  @IsUUID('all')
  comboId: string;

  @ApiProperty({ minimum: 1, maximum: 20 })
  @IsInt()
  @Min(1)
  @Max(20)
  quantity: number;
}

/** Mirrors `concessionRequestSchema`. */
export class ConcessionDto {
  @ApiProperty({ description: 'The cinema whose stock the snacks come from' })
  @IsUUID('all')
  cinemaId: string;

  @ApiProperty({ type: [ConcessionItemDto], minItems: 1, maxItems: 10 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ArrayUnique((item: ConcessionItemDto) => item?.comboId)
  @ValidateNested({ each: true })
  @Type(() => ConcessionItemDto)
  items: ConcessionItemDto[];

  @ApiProperty({ enum: Object.values(PosPaymentMethod) })
  @IsIn(Object.values(PosPaymentMethod))
  method: PosPaymentMethod;

  @ApiPropertyOptional({ description: 'CASH only: what the customer handed over (VND)' })
  @ValidateIf((dto: ConcessionDto) => dto.method === PosPaymentMethod.CASH)
  @IsInt()
  @Min(0)
  cashReceived?: number;
}

export class LookupQueryDto {
  @ApiProperty({ description: 'Booking code, or the customer phone' })
  @Transform(trimValue)
  @IsString()
  @Length(3, 32)
  q: string;
}

/** Mirrors `seatIncidentRequestSchema`. */
export class SeatIncidentDto {
  @ApiProperty()
  @IsUUID('all')
  roomId: string;

  @ApiProperty({ type: [String], minItems: 1, maxItems: 50 })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(50)
  @IsUUID('all', { each: true })
  seatIds: string[];

  @ApiPropertyOptional({ description: 'Only this showtime; omitted = the whole room' })
  @IsOptional()
  @IsUUID('all')
  showtimeId?: string;

  @ApiProperty({ minLength: 1, maxLength: 500 })
  @Transform(trimValue)
  @IsString()
  @Length(1, 500)
  reason: string;
}

export class IncidentsQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID('all')
  roomId?: string;
}

/** Mirrors `reprintRequestSchema` (UC-M06). */
export class ReprintDto extends ManagerApprovalDto {
  @ApiProperty({ example: 'Máy in kẹt giấy' })
  @Transform(trimNfcValue)
  @IsString()
  @Length(REPRINT_LIMITS.reasonMin, REPRINT_LIMITS.reasonMax)
  reason: string;
}

/** The door's search (UC-S05): a seat ("E7"), a booking code or digits of a phone. */
export class DoorSearchQueryDto {
  @ApiProperty({ description: 'Seat label, booking code, or at least 3 digits of the phone' })
  @Transform(trimValue)
  @IsString()
  @Length(2, 32)
  @Matches(/^[A-Za-z0-9 +.-]+$/)
  q: string;
}

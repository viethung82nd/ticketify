import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  DAY_OF_WEEK_MAX,
  DAY_OF_WEEK_MIN,
  DayType,
  PRICE_RULE_LIMITS,
  PRICING_LIMITS,
  RoomFormat,
  SeatType,
  TimeSlot,
} from '@ticketify/shared';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  Min,
} from 'class-validator';
import { trimNfcValue } from '../../../common/dto/transforms';
import { IsIsoDate, OptionalNotNull } from '../../../common/dto/validators';

const ROOM_FORMATS = Object.values(RoomFormat);
const SEAT_TYPES = Object.values(SeatType);
const DAY_TYPES = Object.values(DayType);
const TIME_SLOTS = Object.values(TimeSlot);

/** Mirrors `priceRuleRequestSchema`. `null` condition = any value. */
export class PriceRuleDto {
  @ApiProperty({ example: 'IMAX cuối tuần giờ vàng', maxLength: PRICE_RULE_LIMITS.nameMax })
  @Transform(trimNfcValue)
  @IsString()
  @Length(1, PRICE_RULE_LIMITS.nameMax)
  name: string;

  @ApiPropertyOptional({ nullable: true, description: 'Only this cinema; null or left out = all' })
  @IsOptional()
  @IsUUID('all')
  cinemaId?: string | null;

  @ApiPropertyOptional({
    nullable: true,
    minimum: DAY_OF_WEEK_MIN,
    maximum: DAY_OF_WEEK_MAX,
    description: '0 = Sunday … 6 = Saturday; null or left out = any day',
  })
  @IsOptional()
  @IsInt()
  @Min(DAY_OF_WEEK_MIN)
  @Max(DAY_OF_WEEK_MAX)
  dayOfWeek?: number | null;

  @ApiPropertyOptional({
    default: false,
    description: 'Prices only the member price, which online sales charge (ROADMAP C.3b)',
  })
  @OptionalNotNull()
  @IsBoolean()
  membersOnly?: boolean;

  @ApiProperty({ enum: ROOM_FORMATS, nullable: true })
  @IsOptional()
  @IsIn(ROOM_FORMATS)
  roomFormat: RoomFormat | null;

  @ApiProperty({ enum: SEAT_TYPES, nullable: true })
  @IsOptional()
  @IsIn(SEAT_TYPES)
  seatType: SeatType | null;

  @ApiProperty({ enum: DAY_TYPES, nullable: true })
  @IsOptional()
  @IsIn(DAY_TYPES)
  dayType: DayType | null;

  @ApiProperty({ enum: TIME_SLOTS, nullable: true })
  @IsOptional()
  @IsIn(TIME_SLOTS)
  timeSlot: TimeSlot | null;

  @ApiProperty({ minimum: PRICING_LIMITS.priceMin, maximum: PRICING_LIMITS.priceMax })
  @IsInt()
  @Min(PRICING_LIMITS.priceMin)
  @Max(PRICING_LIMITS.priceMax)
  price: number;

  @ApiProperty({ minimum: PRICE_RULE_LIMITS.priorityMin, maximum: PRICE_RULE_LIMITS.priorityMax })
  @IsInt()
  @Min(PRICE_RULE_LIMITS.priorityMin)
  @Max(PRICE_RULE_LIMITS.priorityMax)
  priority: number;

  @ApiProperty({ example: '2026-12-01' })
  @IsIsoDate()
  validFrom: string;

  @ApiProperty({ nullable: true, example: '2026-12-31', description: 'null = open-ended' })
  @IsOptional()
  @IsIsoDate()
  validTo: string | null;

  @ApiProperty()
  @IsBoolean()
  isActive: boolean;
}

/** Mirrors `updatePriceRuleRequestSchema`: any subset; conditions and validTo may be null. */
export class UpdatePriceRuleDto {
  @ApiPropertyOptional({ maxLength: PRICE_RULE_LIMITS.nameMax })
  @Transform(trimNfcValue)
  @OptionalNotNull()
  @IsString()
  @Length(1, PRICE_RULE_LIMITS.nameMax)
  name?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsUUID('all')
  cinemaId?: string | null;

  @ApiPropertyOptional({ nullable: true, minimum: DAY_OF_WEEK_MIN, maximum: DAY_OF_WEEK_MAX })
  @IsOptional()
  @IsInt()
  @Min(DAY_OF_WEEK_MIN)
  @Max(DAY_OF_WEEK_MAX)
  dayOfWeek?: number | null;

  @ApiPropertyOptional()
  @OptionalNotNull()
  @IsBoolean()
  membersOnly?: boolean;

  @ApiPropertyOptional({ enum: ROOM_FORMATS, nullable: true })
  @IsOptional()
  @IsIn(ROOM_FORMATS)
  roomFormat?: RoomFormat | null;

  @ApiPropertyOptional({ enum: SEAT_TYPES, nullable: true })
  @IsOptional()
  @IsIn(SEAT_TYPES)
  seatType?: SeatType | null;

  @ApiPropertyOptional({ enum: DAY_TYPES, nullable: true })
  @IsOptional()
  @IsIn(DAY_TYPES)
  dayType?: DayType | null;

  @ApiPropertyOptional({ enum: TIME_SLOTS, nullable: true })
  @IsOptional()
  @IsIn(TIME_SLOTS)
  timeSlot?: TimeSlot | null;

  @ApiPropertyOptional()
  @OptionalNotNull()
  @IsInt()
  @Min(PRICING_LIMITS.priceMin)
  @Max(PRICING_LIMITS.priceMax)
  price?: number;

  @ApiPropertyOptional()
  @OptionalNotNull()
  @IsInt()
  @Min(PRICE_RULE_LIMITS.priorityMin)
  @Max(PRICE_RULE_LIMITS.priorityMax)
  priority?: number;

  @ApiPropertyOptional()
  @OptionalNotNull()
  @IsIsoDate()
  validFrom?: string;

  @ApiPropertyOptional({ nullable: true })
  @IsOptional()
  @IsIsoDate()
  validTo?: string | null;

  @ApiPropertyOptional()
  @OptionalNotNull()
  @IsBoolean()
  isActive?: boolean;
}

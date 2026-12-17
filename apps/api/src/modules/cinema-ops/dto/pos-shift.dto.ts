import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  COUNTER_CODE_PATTERN,
  COUNTER_LIMITS,
  POS_SHIFT_LIMITS,
  PosShiftStatus,
} from '@ticketify/shared';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { trimNfcValue } from '../../../common/dto/transforms';
import { OptionalNotNull } from '../../../common/dto/validators';
import { ManagerApprovalDto } from './refund.dto';

/** Mirrors `openPosShiftSchema`. */
export class OpenPosShiftDto {
  @ApiProperty()
  @IsUUID()
  cinemaId: string;

  @ApiProperty({ description: 'An active counter of that cinema with no till open' })
  @IsUUID()
  counterId: string;

  @ApiProperty({ example: 2_000_000 })
  @IsInt()
  @Min(0)
  @Max(POS_SHIFT_LIMITS.floatMax)
  openingFloat: number;
}

/** Mirrors `closePosShiftSchema`. */
export class ClosePosShiftDto extends ManagerApprovalDto {
  @ApiProperty({ example: 5_240_000 })
  @IsInt()
  @Min(0)
  @Max(POS_SHIFT_LIMITS.floatMax * 10)
  cashActual: number;

  @ApiPropertyOptional({ description: 'Required when the cash differs (6a)' })
  @IsOptional()
  @Transform(trimNfcValue)
  @IsString()
  @Length(POS_SHIFT_LIMITS.explanationMin, POS_SHIFT_LIMITS.explanationMax)
  explanation?: string;

  @ApiPropertyOptional({ example: { '500000': 10, '200000': 1 } })
  @IsOptional()
  @IsObject()
  denominations?: Record<string, number>;
}

/** Mirrors `handOverPosShiftSchema`. */
export class HandOverPosShiftDto {
  @ApiProperty({ example: 3_240_000, description: 'Cash counted in the till (VND)' })
  @IsInt()
  @Min(0)
  @Max(POS_SHIFT_LIMITS.floatMax * 10)
  countedCash: number;

  @ApiPropertyOptional({ maxLength: POS_SHIFT_LIMITS.explanationMax })
  @IsOptional()
  @Transform(trimNfcValue)
  @IsString()
  @MaxLength(POS_SHIFT_LIMITS.explanationMax)
  note?: string;
}

export class PosShiftListQueryDto {
  @ApiPropertyOptional({ enum: PosShiftStatus })
  @IsOptional()
  @IsIn(Object.values(PosShiftStatus))
  status?: PosShiftStatus;

  @ApiPropertyOptional({ description: 'Only the tills of this counter' })
  @IsOptional()
  @IsUUID()
  counterId?: string;
}

export class TillOptionsQueryDto {
  @ApiProperty()
  @IsUUID()
  cinemaId: string;
}

const upperTrim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim().toUpperCase() : value;

/** Mirrors `createCounterRequestSchema`. */
export class CreateCounterDto {
  @ApiProperty({ example: 'Q03', description: 'A–Z, 0–9, "-", 1–10 chars; upper-cased' })
  @Transform(upperTrim)
  @IsString()
  @Matches(COUNTER_CODE_PATTERN)
  code: string;

  @ApiProperty({ example: 'Quầy 3', maxLength: COUNTER_LIMITS.nameMax })
  @Transform(trimNfcValue)
  @IsString()
  @Length(1, COUNTER_LIMITS.nameMax)
  name: string;
}

/** Mirrors `updateCounterRequestSchema`. */
export class UpdateCounterDto {
  @ApiPropertyOptional({ maxLength: COUNTER_LIMITS.nameMax })
  @OptionalNotNull()
  @Transform(trimNfcValue)
  @IsString()
  @Length(1, COUNTER_LIMITS.nameMax)
  name?: string;

  @ApiPropertyOptional()
  @OptionalNotNull()
  @IsBoolean()
  isActive?: boolean;
}

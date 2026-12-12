import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { POS_SHIFT_LIMITS, PosShiftStatus } from '@ticketify/shared';
import { Transform } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { trimNfcValue } from '../../../common/dto/transforms';
import { ManagerApprovalDto } from './refund.dto';

/** Mirrors `openPosShiftSchema`. */
export class OpenPosShiftDto {
  @ApiProperty()
  @IsUUID()
  cinemaId: string;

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
}

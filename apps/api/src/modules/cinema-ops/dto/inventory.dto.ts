import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { INVENTORY_LIMITS, ManualInventoryType } from '@ticketify/shared';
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
import { IsIsoInstant } from '../../../common/dto/validators';
import { trimNfcValue } from '../../../common/dto/transforms';

/** Mirrors `inventoryMovementSchema`. */
export class InventoryMovementDto {
  @ApiProperty()
  @IsUUID()
  productId: string;

  @ApiProperty({ enum: ManualInventoryType })
  @IsIn(Object.values(ManualInventoryType))
  type: ManualInventoryType;

  @ApiProperty({ example: 50, description: 'RECEIPT/WRITE_OFF: > 0; ADJUSTMENT: signed, ≠ 0' })
  @IsInt()
  @Min(-INVENTORY_LIMITS.quantityMax)
  @Max(INVENTORY_LIMITS.quantityMax)
  quantity: number;

  @ApiProperty({ example: 'Nhận hàng từ kho tổng' })
  @Transform(trimNfcValue)
  @IsString()
  @Length(INVENTORY_LIMITS.reasonMin, INVENTORY_LIMITS.reasonMax)
  reason: string;
}

/** Mirrors `inventorySettingsSchema`. */
export class InventorySettingsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  salePaused?: boolean;

  @ApiPropertyOptional({ example: 20 })
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(INVENTORY_LIMITS.quantityMax)
  minQuantity?: number;
}

export class InventoryHistoryQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  productId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsIsoInstant()
  from?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsIsoInstant()
  to?: string;
}

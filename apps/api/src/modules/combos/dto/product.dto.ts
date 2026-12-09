import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { COMBO_LIMITS } from '@ticketify/shared';
import { Transform } from 'class-transformer';
import { IsBoolean, IsInt, IsOptional, IsString, IsUUID, Length, Max, Min } from 'class-validator';
import { trimNfcValue } from '../../../common/dto/transforms';
import { OptionalNotNull } from '../../../common/dto/validators';

/** `?cinemaId=` of every `/admin/products` route: stock is counted per cinema (ROADMAP C.2). */
export class ProductCinemaDto {
  @ApiProperty({ description: 'The cinema whose stock is read or changed' })
  @IsUUID('all')
  cinemaId: string;
}

/** Mirrors `createProductRequestSchema` (UC-A04). */
export class CreateProductDto {
  @ApiProperty({ example: 'Bắp rang bơ (L)', maxLength: COMBO_LIMITS.productNameMax })
  @Transform(trimNfcValue)
  @IsString()
  @Length(1, COMBO_LIMITS.productNameMax)
  name: string;

  @ApiProperty({
    description: 'Units at the cinema of ?cinemaId=; every other cinema starts at 0',
    minimum: 0,
    maximum: COMBO_LIMITS.stockMax,
    example: 200,
  })
  @IsInt()
  @Min(0)
  @Max(COMBO_LIMITS.stockMax)
  stockQuantity: number;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

/** Mirrors `updateProductRequestSchema`: stock changes by delta only. */
export class UpdateProductDto {
  @ApiPropertyOptional({ maxLength: COMBO_LIMITS.productNameMax })
  @Transform(trimNfcValue)
  @OptionalNotNull()
  @IsString()
  @Length(1, COMBO_LIMITS.productNameMax)
  name?: string;

  @ApiPropertyOptional({ description: 'false = the combos containing it show as out of stock' })
  @OptionalNotNull()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    description:
      'Units to add (+) or remove (-) at the cinema of ?cinemaId=; the result may not go below 0',
    minimum: -COMBO_LIMITS.stockMax,
    maximum: COMBO_LIMITS.stockMax,
  })
  @OptionalNotNull()
  @IsInt()
  @Min(-COMBO_LIMITS.stockMax)
  @Max(COMBO_LIMITS.stockMax)
  stockDelta?: number;
}

import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { COMBO_LIMITS, ComboCategory } from '@ticketify/shared';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsUUID,
  ValidateNested,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { trimNfcBlankToNull, trimNfcValue } from '../../../common/dto/transforms';
import { ValidateBy } from 'class-validator';
import { OptionalNotNull } from '../../../common/dto/validators';

/** Each productId at most once in `items`. */
const UniqueProducts = () =>
  ValidateBy({
    name: 'uniqueProducts',
    validator: {
      validate: (value: unknown) =>
        !Array.isArray(value) ||
        new Set(value.map((item: { productId?: unknown }) => item?.productId)).size ===
          value.length,
      defaultMessage: () => 'items must not name a product twice',
    },
  });

/** One product of a combo (UC-A04). */
export class ComboItemDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID()
  productId: string;

  @ApiProperty({ minimum: 1, maximum: COMBO_LIMITS.itemQuantityMax })
  @IsInt()
  @Min(1)
  @Max(COMBO_LIMITS.itemQuantityMax)
  quantity: number;
}

const itemsDescription =
  'Products the combo is made of (replaces the whole list); empty = no stock limit. Each product at most once.';

/**
 * Mirrors `createComboRequestSchema`. Name length and price range are value limits, so breaking
 * them is `400 VALIDATION_FAILED`; a duplicate name is a business rule (`409 COMBO_NAME_TAKEN`).
 */
export class CreateComboDto {
  @ApiProperty({ example: 'Combo bắp nước', maxLength: COMBO_LIMITS.nameMax })
  @Transform(trimNfcValue)
  @IsString()
  @Length(1, COMBO_LIMITS.nameMax)
  name: string;

  @ApiPropertyOptional({
    nullable: true,
    maxLength: COMBO_LIMITS.descriptionMax,
    description: 'Blank is stored as null',
  })
  @Transform(trimNfcBlankToNull)
  @IsOptional()
  @IsString()
  @MaxLength(COMBO_LIMITS.descriptionMax)
  description?: string | null;

  @ApiProperty({
    description: 'VND',
    minimum: COMBO_LIMITS.priceMin,
    maximum: COMBO_LIMITS.priceMax,
    example: 89_000,
  })
  @IsInt()
  @Min(COMBO_LIMITS.priceMin)
  @Max(COMBO_LIMITS.priceMax)
  price: number;

  @ApiPropertyOptional({ enum: Object.values(ComboCategory), default: ComboCategory.COMBO })
  @IsOptional()
  @IsIn(Object.values(ComboCategory))
  category?: ComboCategory;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    type: [ComboItemDto],
    maxItems: COMBO_LIMITS.itemsMax,
    description: itemsDescription,
  })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(COMBO_LIMITS.itemsMax)
  @ValidateNested({ each: true })
  @Type(() => ComboItemDto)
  @UniqueProducts()
  items?: ComboItemDto[];
}

/** Mirrors `updateComboRequestSchema`. Omitted fields stay; `description: null` clears it. */
export class UpdateComboDto {
  @ApiPropertyOptional({ maxLength: COMBO_LIMITS.nameMax })
  @Transform(trimNfcValue)
  @OptionalNotNull()
  @IsString()
  @Length(1, COMBO_LIMITS.nameMax)
  name?: string;

  @ApiPropertyOptional({ nullable: true, maxLength: COMBO_LIMITS.descriptionMax })
  @Transform(trimNfcBlankToNull)
  @IsOptional()
  @IsString()
  @MaxLength(COMBO_LIMITS.descriptionMax)
  description?: string | null;

  @ApiPropertyOptional({ minimum: COMBO_LIMITS.priceMin, maximum: COMBO_LIMITS.priceMax })
  @OptionalNotNull()
  @IsInt()
  @Min(COMBO_LIMITS.priceMin)
  @Max(COMBO_LIMITS.priceMax)
  price?: number;

  @ApiPropertyOptional({ enum: Object.values(ComboCategory) })
  @OptionalNotNull()
  @IsIn(Object.values(ComboCategory))
  category?: ComboCategory;

  @ApiPropertyOptional({ description: 'false hides it from customers; bookings keep their copy' })
  @OptionalNotNull()
  @IsBoolean()
  isActive?: boolean;

  @ApiPropertyOptional({
    type: [ComboItemDto],
    maxItems: COMBO_LIMITS.itemsMax,
    description: itemsDescription,
  })
  @OptionalNotNull()
  @IsArray()
  @ArrayMaxSize(COMBO_LIMITS.itemsMax)
  @ValidateNested({ each: true })
  @Type(() => ComboItemDto)
  @UniqueProducts()
  items?: ComboItemDto[];
}

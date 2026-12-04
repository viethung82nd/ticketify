import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { RoomFormat, SalesChannel } from '@ticketify/shared';
import { IsEnum, IsOptional, IsUUID } from 'class-validator';
import { IsIsoDate } from '../../../common/dto/validators';

/**
 * Query of `GET /admin/reports/sales` (and its exports). Mirrors `salesReportQuerySchema`;
 * `from <= to` and the 92-day cap are checked by the service, also `400 VALIDATION_FAILED`.
 */
export class SalesReportQueryDto {
  @ApiProperty({ description: 'First cinema day, YYYY-MM-DD' })
  @IsIsoDate()
  from!: string;

  @ApiProperty({ description: 'Last cinema day, YYYY-MM-DD (at most 92 days)' })
  @IsIsoDate()
  to!: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  movieId?: string;

  @ApiPropertyOptional({ format: 'uuid' })
  @IsOptional()
  @IsUUID()
  roomId?: string;

  @ApiPropertyOptional({ enum: RoomFormat })
  @IsOptional()
  @IsEnum(RoomFormat)
  roomFormat?: RoomFormat;

  @ApiPropertyOptional({ enum: SalesChannel })
  @IsOptional()
  @IsEnum(SalesChannel)
  channel?: SalesChannel;
}

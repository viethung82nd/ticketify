import { ApiPropertyOptional } from '@nestjs/swagger';
import { ReportPreset, SalesChannel } from '@ticketify/shared';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { IsIsoDate } from '../../../common/dto/validators';

/** UC-M11 filters: a preset or a custom range of cinema days, a movie, a channel. */
export class PerformanceQueryDto {
  @ApiPropertyOptional({ enum: ReportPreset })
  @IsOptional()
  @IsIn(Object.values(ReportPreset))
  preset?: ReportPreset;

  @ApiPropertyOptional({ example: '2026-12-01' })
  @IsOptional()
  @IsIsoDate()
  from?: string;

  @ApiPropertyOptional({ example: '2026-12-31' })
  @IsOptional()
  @IsIsoDate()
  to?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  movieId?: string;

  @ApiPropertyOptional({ enum: SalesChannel })
  @IsOptional()
  @IsIn(Object.values(SalesChannel))
  channel?: SalesChannel;
}

import { ApiPropertyOptional } from '@nestjs/swagger';
import { TMDB_IMPORT_LIMITS } from '@ticketify/shared';
import { IsBoolean, IsInt, IsOptional, Max, Min } from 'class-validator';

/** Mirrors `tmdbImportRequestSchema`. */
export class TmdbImportDto {
  @ApiPropertyOptional({
    description: 'Import this one TMDB movie instead of now playing',
    example: 550,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  tmdbId?: number;

  @ApiPropertyOptional({ description: 'Read TMDB and the database, write nothing', default: false })
  @IsOptional()
  @IsBoolean()
  dryRun?: boolean;

  @ApiPropertyOptional({
    description: 'Now-playing movies to import (page 1)',
    minimum: 1,
    maximum: TMDB_IMPORT_LIMITS.limitMax,
    default: TMDB_IMPORT_LIMITS.limitMax,
  })
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(TMDB_IMPORT_LIMITS.limitMax)
  limit?: number;
}

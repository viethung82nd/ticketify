import { HttpStatus, type Provider } from '@nestjs/common';
import { CatalogErrorCode, cinemaDateOf, type TmdbImportReport } from '@ticketify/shared';
import { apiException } from '../../../common/errors/api-error';
import { AppConfig } from '../../../config/app-config.service';
import { ClockService } from '../../../infra/clock/clock.service';
import { PrismaService } from '../../../infra/prisma/prisma.service';
import { ObjectStorage } from '../../../infra/storage/object-storage';
import { TmdbClient, TmdbError } from './tmdb-client';
import { TmdbImportService } from './tmdb-import.service';

/** The import service with its TMDB client built from the validated environment. */
export const tmdbImportProvider: Provider = {
  provide: TmdbImportService,
  inject: [PrismaService, ObjectStorage, AppConfig, ClockService],
  useFactory: (
    prisma: PrismaService,
    storage: ObjectStorage,
    config: AppConfig,
    clock: ClockService,
  ) =>
    new TmdbImportService(
      prisma,
      storage,
      new TmdbClient({
        token: config.get('TMDB_READ_ACCESS_TOKEN'),
        baseUrl: config.get('TMDB_BASE_URL'),
      }),
      () => cinemaDateOf(clock.now(), config.get('CINEMA_TZ')),
    ),
};

/** Runs an import for an HTTP caller: TMDB failures become API errors without any detail. */
export async function runForHttp(
  service: TmdbImportService,
  work: () => Promise<TmdbImportReport>,
): Promise<TmdbImportReport> {
  if (!service.configured) {
    throw apiException(
      HttpStatus.SERVICE_UNAVAILABLE,
      CatalogErrorCode.TMDB_NOT_CONFIGURED,
      'TMDB import is not configured on this server',
    );
  }
  try {
    return await work();
  } catch (error) {
    if (error instanceof TmdbError) {
      throw apiException(HttpStatus.BAD_GATEWAY, CatalogErrorCode.TMDB_UNAVAILABLE, error.message);
    }
    throw error;
  }
}

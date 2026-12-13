import { Module } from '@nestjs/common';
import { MoviesModule } from '../movies/movies.module';
import { PricingModule } from '../pricing/pricing.module';
import { ReportsModule } from '../reports/reports.module';
import { RoomsModule } from '../rooms/rooms.module';
import { ShowtimesModule } from '../showtimes/showtimes.module';
import { AdminCinemasController } from './admin-cinemas.controller';
import { CinemaAccessGuard } from './cinema-access.guard';
import { CinemasController } from './cinemas.controller';
import { CinemasService } from './cinemas.service';
import { ManagerCinemaController, ManagerCinemasController } from './manager-cinemas.controller';

/**
 * Cinemas and their managers (docs/product/multi-cinema.md): the admin's cinema list, the public list,
 * and the manager routes, which reuse the room, showtime and report services scoped to one cinema.
 */
@Module({
  imports: [MoviesModule, PricingModule, RoomsModule, ShowtimesModule, ReportsModule],
  controllers: [
    AdminCinemasController,
    CinemasController,
    ManagerCinemasController,
    ManagerCinemaController,
  ],
  providers: [CinemasService, CinemaAccessGuard],
  exports: [CinemasService, CinemaAccessGuard],
})
export class CinemasModule {}

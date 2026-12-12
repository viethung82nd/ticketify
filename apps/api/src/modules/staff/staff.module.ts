import { Module } from '@nestjs/common';
import { BookingsModule } from '../bookings/bookings.module';
import { CinemaOpsModule } from '../cinema-ops/cinema-ops.module';
import { TicketCodes } from '../payment/seat-settlement';
import { RealtimeModule } from '../realtime/realtime.module';
import { ShowtimesModule } from '../showtimes/showtimes.module';
import { TicketsModule } from '../tickets/tickets.module';
import { ConcessionsService } from './concessions.service';
import { DeskController } from './desk.controller';
import { DeskService } from './desk.service';
import { PosController } from './pos.controller';
import { SeatIncidentsController } from './seat-incidents.controller';
import { SeatIncidentsService } from './seat-incidents.service';
import { PosService } from './pos.service';
import { StaffController } from './staff.controller';
import { StaffService } from './staff.service';

/** Counter staff: point of sale, check-in desk, broken seats (UC-S01–S06). */
@Module({
  imports: [ShowtimesModule, BookingsModule, RealtimeModule, TicketsModule, CinemaOpsModule],
  controllers: [StaffController, PosController, DeskController, SeatIncidentsController],
  providers: [
    StaffService,
    PosService,
    TicketCodes,
    ConcessionsService,
    DeskService,
    SeatIncidentsService,
  ],
})
export class StaffModule {}

import { Module } from '@nestjs/common';
import { BookingsModule } from '../bookings/bookings.module';
import { TicketCodes } from '../payment/seat-settlement';
import { RealtimeModule } from '../realtime/realtime.module';
import { ShowtimesModule } from '../showtimes/showtimes.module';
import { PosController } from './pos.controller';
import { PosService } from './pos.service';
import { StaffController } from './staff.controller';
import { StaffService } from './staff.service';

/** Counter staff: point of sale, check-in desk, broken seats (UC-S01–S06). */
@Module({
  imports: [ShowtimesModule, BookingsModule, RealtimeModule],
  controllers: [StaffController, PosController],
  providers: [StaffService, PosService, TicketCodes],
})
export class StaffModule {}

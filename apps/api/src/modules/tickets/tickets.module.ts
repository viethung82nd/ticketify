import { Module } from '@nestjs/common';
import { RateLimitService } from '../../common/rate-limit/rate-limit.service';
import { RealtimeModule } from '../realtime/realtime.module';
import { CheckInCodeLimiter } from './check-in-code-limiter';
import { CheckInController } from './check-in.controller';
import { CheckInService } from './check-in.service';
import { MyTicketsService } from './my-tickets.service';
import { TicketPdfStorage } from './ticket-pdf.storage';
import { TicketsController } from './tickets.controller';

/**
 * Tickets on the API: downloading a booking's PDF (4.5), check-in at the door (4.7) and the
 * customer's tickets with their QR (UC-C03).
 */
@Module({
  imports: [RealtimeModule],
  controllers: [TicketsController, CheckInController],
  providers: [
    TicketPdfStorage,
    CheckInService,
    MyTicketsService,
    RateLimitService,
    CheckInCodeLimiter,
  ],
  exports: [TicketPdfStorage, MyTicketsService],
})
export class TicketsModule {}

/** Tickets in the worker: writing the PDF to storage, no controller. */
@Module({
  providers: [TicketPdfStorage],
  exports: [TicketPdfStorage],
})
export class TicketsWorkerModule {}

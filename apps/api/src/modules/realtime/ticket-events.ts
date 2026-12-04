import { Injectable, Logger } from '@nestjs/common';
import { RealtimeEvent, type TicketCheckedInEvent, userRoom } from '@ticketify/shared';
import { RealtimeTransport, sendBestEffort } from './realtime-transport';

/**
 * Tells a customer's open pages that one of their tickets was scanned in (UC-C03), so the QR
 * on screen is dropped at once instead of at the next refetch. Sent to room `user:{id}` only,
 * after the check-in committed; the ticket row stays the source of truth. Never throws.
 */
@Injectable()
export class TicketEvents {
  private readonly logger = new Logger(TicketEvents.name);

  constructor(private readonly transport: RealtimeTransport) {}

  checkedIn(userId: string, event: TicketCheckedInEvent): void {
    sendBestEffort(
      this.transport,
      this.logger,
      userRoom(userId),
      RealtimeEvent.TICKET_CHECKED_IN,
      event,
    );
  }
}

import { Module } from '@nestjs/common';
import { RateLimitService } from '../../common/rate-limit/rate-limit.service';
import { CinemasModule } from '../cinemas/cinemas.module';
import { RealtimeModule } from '../realtime/realtime.module';
import { BookingExpiryService } from '../bookings/booking-expiry.service';
import { AdminPaymentsController } from './admin-payments.controller';
import { AdminPaymentsService } from './admin-payments.service';
import { AdminReviewController } from './admin-review.controller';
import { AdminReviewService } from './admin-review.service';
import { ManagerPaymentIssuesController } from './manager-payment-issues.controller';
import { PaymentIssuesService } from './payment-issues.service';
import { PaymentRateLimiter } from './payment-rate-limiter';
import { ReconciliationController } from './reconciliation/reconciliation.controller';
import { ReconciliationService } from './reconciliation/reconciliation.service';
import { SepayConfig } from './sepay/sepay.config';
import { SepayPaymentService } from './sepay/sepay-payment.service';
import { SepayPaymentsController } from './sepay/sepay-payments.controller';
import { TicketCodes } from './seat-settlement';

/**
 * Online payments by SePay bank transfer: creation, the webhook, one shared way of recording a
 * result (`settlePayment`), and the admin queue of bookings that were paid but lost their seats (3.8).
 */
@Module({
  imports: [RealtimeModule, CinemasModule],
  controllers: [
    SepayPaymentsController,
    AdminReviewController,
    AdminPaymentsController,
    ReconciliationController,
    ManagerPaymentIssuesController,
  ],
  providers: [
    SepayConfig,
    SepayPaymentService,
    RateLimitService,
    PaymentRateLimiter,
    TicketCodes,
    AdminReviewService,
    // UC-A09: an admin's recheck is the hold expiry run now.
    BookingExpiryService,
    AdminPaymentsService,
    ReconciliationService,
    PaymentIssuesService,
  ],
})
export class PaymentsModule {}

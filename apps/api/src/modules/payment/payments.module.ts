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
import { MomoClient } from './momo/momo.client';
import { MomoPaymentService } from './momo/momo-payment.service';
import { MomoPaymentsController } from './momo/momo-payments.controller';
import { PaymentIssuesService } from './payment-issues.service';
import { PaymentRateLimiter } from './payment-rate-limiter';
import { PaymentService } from './payment.service';
import { PaymentsController } from './payments.controller';
import { ReconciliationController } from './reconciliation/reconciliation.controller';
import { ReconciliationService } from './reconciliation/reconciliation.service';
import { SepayConfig } from './sepay/sepay.config';
import { SepayPaymentService } from './sepay/sepay-payment.service';
import { SepayPaymentsController } from './sepay/sepay-payments.controller';
import { TicketCodes } from './seat-settlement';
import { VnpayService } from './vnpay/vnpay.service';
import { VnpayQuerydrClient } from './vnpay/vnpay-querydr.client';

/**
 * Online payments: VNPay (ROADMAP phase 3), MoMo (11/2026) and SePay bank transfer (11/2026) —
 * creation, the return page (VNPay, MoMo), the IPN or webhook of each gateway, one shared way of recording a result (`settlePayment`), and the admin queue
 * of bookings that were paid but lost their seats (3.8).
 */
@Module({
  imports: [RealtimeModule, CinemasModule],
  controllers: [
    PaymentsController,
    MomoPaymentsController,
    SepayPaymentsController,
    AdminReviewController,
    AdminPaymentsController,
    ReconciliationController,
    ManagerPaymentIssuesController,
  ],
  providers: [
    PaymentService,
    VnpayService,
    MomoClient,
    MomoPaymentService,
    SepayConfig,
    SepayPaymentService,
    RateLimitService,
    PaymentRateLimiter,
    TicketCodes,
    AdminReviewService,
    // UC-A09: an admin's recheck is the hold expiry run now, with the same gateway queries.
    VnpayQuerydrClient,
    BookingExpiryService,
    AdminPaymentsService,
    ReconciliationService,
    PaymentIssuesService,
  ],
  exports: [VnpayService],
})
export class PaymentsModule {}

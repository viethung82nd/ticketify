# Booking sequence: hold → VietQR → SePay webhook → tickets

![Booking sequence](sequence-booking.svg)

What the diagram shows, and where it lives in the code (paths under `apps/api/src/` unless they start with `apps/`):

| Step | Point | Code |
|---|---|---|
| 1–7 | Seats are locked `FOR UPDATE NOWAIT` in `seat_id` order: a contested seat fails fast with 409, never deadlocks. `expiresAt` is the payment deadline; `holdUntil = expiresAt + PAYMENT_GRACE_SECONDS` is when the seats really go back. | `modules/bookings/booking.service.ts`, `booking-rules.ts` |
| 8–12 | One open SePay attempt per booking; the customer pays from a banking app, the page polls every 3 s. | `modules/payment/sepay/sepay-payment.service.ts`, `apps/web/src/features/payments/sepay-transfer-panel.tsx` |
| 13–14 | Unpaid at `holdUntil`: the worker expires the booking and frees the seats. | `modules/bookings/expire-booking.ts` |
| 15–20 | Signature checked first. `sepay_transactions` with `ON CONFLICT (sepay_id) DO NOTHING` makes a repeated webhook a no-op; anything that cannot settle is recorded for reconciliation and answered 200. | `modules/payment/sepay/sepay-payments.controller.ts`, `sepay-webhook.validator.ts` |
| 21–26 | Lock order payment → booking → seats. A late payment takes its seats back if they are still free, otherwise the booking goes to `NEEDS_REVIEW` for a manual refund. | `modules/payment/confirm-payment.ts`, `modules/payment/reclaim-seats.ts` |
| 28–40 | Outbox relay with `SKIP LOCKED`, fixed job ids, PDF stored before the email that attaches it. | `infra/outbox/`, `modules/delivery/delivery.processor.ts` |

Lock order and the hold/expiry/cancel flows in more detail: [sequence-hold.md](sequence-hold.md).

import { TicketErrorCode } from '@ticketify/shared';
import { retryAfterOf } from '@/features/bookings/bookings-api';
import { apiErrorOf } from '@/lib/api-error';

/**
 * Vietnamese message for a check-in request that got no verdict. Every verdict (even "no such
 * ticket") is a 200, so what is left is the limit on typed codes and a request that never made it.
 */
export function checkInFailureMessage(error: unknown): string {
  if (apiErrorOf(error)?.code === TicketErrorCode.TOO_MANY_ATTEMPTS) {
    const seconds = retryAfterOf(error);
    const minutes = seconds ? Math.max(1, Math.ceil(seconds / 60)) : 15;
    return `Đã nhập quá nhiều mã không đúng. Hãy quét mã QR, hoặc nhập tay lại sau ${minutes} phút.`;
  }
  return 'Không gửi được yêu cầu soát vé. Kiểm tra kết nối rồi thử lại.';
}

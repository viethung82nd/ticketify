import { TicketErrorCode } from '@ticketify/shared';
import { describe, expect, it } from 'vitest';
import { apiError, networkError } from '@/test/api-error';
import { checkInFailureMessage } from './check-in-errors';

describe('checkInFailureMessage', () => {
  it('too many typed codes that matched nothing: points to the QR scan and says how long', () => {
    expect(
      checkInFailureMessage(
        apiError(429, TicketErrorCode.TOO_MANY_ATTEMPTS, { retryAfterSeconds: 290 }),
      ),
    ).toBe('Đã nhập quá nhiều mã không đúng. Hãy quét mã QR, hoặc nhập tay lại sau 5 phút.');
  });

  it('the same without details falls back to the 15-minute window', () => {
    expect(checkInFailureMessage(apiError(429, TicketErrorCode.TOO_MANY_ATTEMPTS))).toContain(
      'sau 15 phút',
    );
  });

  it.each([
    ['no connection', networkError()],
    ['another error', apiError(500, 'INTERNAL_ERROR')],
  ])('%s: asks to check the connection and try again', (_label, error) => {
    expect(checkInFailureMessage(error)).toBe(
      'Không gửi được yêu cầu soát vé. Kiểm tra kết nối rồi thử lại.',
    );
  });
});

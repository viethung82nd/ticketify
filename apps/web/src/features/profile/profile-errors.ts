import { ProfileErrorCode } from '@ticketify/shared';
import { apiErrorOf } from '@/lib/api-error';

const MESSAGES: Record<string, string> = {
  [ProfileErrorCode.WRONG_PASSWORD]: 'Mật khẩu hiện tại không đúng.',
  [ProfileErrorCode.PASSWORD_REQUIRED]: 'Đổi số điện thoại cần nhập mật khẩu hiện tại.',
  [ProfileErrorCode.EMAIL_TAKEN]: 'Email này đã được tài khoản khác sử dụng.',
  [ProfileErrorCode.OTP_INVALID]: 'Mã sai, đã hết hạn hoặc đã dùng. Hãy yêu cầu mã mới.',
  [ProfileErrorCode.TOO_MANY_ATTEMPTS]: 'Bạn đã yêu cầu quá nhiều mã. Vui lòng thử lại sau.',
  VALIDATION_FAILED: 'Thông tin chưa hợp lệ. Vui lòng kiểm tra lại.',
};

export const profileErrorMessage = (error: unknown): string =>
  MESSAGES[apiErrorOf(error)?.code ?? ''] ?? 'Không lưu được. Vui lòng thử lại.';

/* eslint-disable react-refresh/only-export-components -- shortcut: helpers live beside the small form components; split into ops-format.ts when the file grows */
import {
  addDays,
  AdminUserErrorCode,
  ApprovalErrorCode,
  CinemaOpsErrorCode,
  ExchangeErrorCode,
  FeedbackCategory,
  FeedbackErrorCode,
  formatVnd,
  InventoryErrorCode,
  PaymentIssueErrorCode,
  PosShiftErrorCode,
  type PosShiftView,
  RefundReason,
  RefundErrorCode,
  ReprintErrorCode,
  ShowtimeErrorCode,
  type TillAssignment,
} from '@ticketify/shared';
import { type FormEvent, type ReactNode, useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { FormAlert } from '@/features/auth/auth-card';
import { catalogErrorMessage } from '@/features/catalog/catalog-errors';
import { apiErrorOf } from '@/lib/api-error';
import { cinemaDate, cinemaTime, cinemaToday } from '@/lib/cinema-time';

export const vnd = (amount: number) => `${formatVnd(amount)} ₫`;
export const when = (iso: string) =>
  `${cinemaTime(iso)} ${cinemaDate(iso).split('-').reverse().join('/')}`;

export const REFUND_REASON_LABELS: Record<RefundReason, string> = {
  [RefundReason.CUSTOMER_CANCEL]: 'Khách hủy',
  [RefundReason.TECHNICAL_FAULT]: 'Lỗi kỹ thuật',
  [RefundReason.POS_MISTAKE]: 'Bán nhầm tại quầy',
  [RefundReason.OTHER]: 'Khác',
};

export const CATEGORY_LABELS: Record<FeedbackCategory, string> = {
  [FeedbackCategory.SERVICE]: 'Dịch vụ',
  [FeedbackCategory.FACILITY]: 'Cơ sở vật chất',
  [FeedbackCategory.CLEANLINESS]: 'Vệ sinh',
  [FeedbackCategory.OTHER]: 'Khác',
};

const MESSAGES: Record<string, string> = {
  [AdminUserErrorCode.INVALID_ROOMS]: 'Có phòng không còn thuộc rạp này. Hãy tải lại trang.',
  [ApprovalErrorCode.MANAGER_PIN_NOT_SET]:
    'Quản lý chưa đặt mã PIN. Vào Hồ sơ để đặt mã PIN 6 số trước.',
  [ApprovalErrorCode.MANAGER_PIN_INVALID]: 'Mã PIN (hoặc email quản lý) không đúng.',
  [ApprovalErrorCode.TOO_MANY_ATTEMPTS]: 'Nhập sai PIN quá nhiều lần. Thử lại sau 15 phút.',
  [CinemaOpsErrorCode.STAFF_NOT_FOUND]: 'Nhân viên này không thuộc rạp.',
  [CinemaOpsErrorCode.ROLE_NOT_ALLOWED]: 'Quản lý rạp chỉ gán được vai trò bán vé hoặc soát vé.',
  [CinemaOpsErrorCode.INVALID_SHIFTS]:
    'Chưa lưu gì: một số thay đổi bị từ chối (các ô viền đỏ). Sửa lại rồi lưu lần nữa.',
  [CinemaOpsErrorCode.ROOM_HAS_UPCOMING_SHOWTIMES]:
    'Phòng còn suất chiếu sắp tới trong khoảng này. Đổi phòng hoặc hủy các suất đó trước.',
  [CinemaOpsErrorCode.SEATS_HAVE_BOOKINGS]:
    'Có ghế đã được giữ hoặc bán ở suất sắp tới. Xác nhận để vẫn bảo trì, rồi đổi chỗ cho khách.',
  [ShowtimeErrorCode.SHOWTIME_OVERLAP]: 'Trùng giờ với suất khác trong phòng.',
  [ShowtimeErrorCode.SHOWTIME_STARTED]: 'Suất chiếu đã bắt đầu.',
  [ShowtimeErrorCode.ROOM_NOT_ACTIVE]: 'Phòng đang ngưng hoạt động hoặc bảo trì.',
  [ShowtimeErrorCode.OUTSIDE_RELEASE_WINDOW]: 'Ngày chiếu nằm ngoài thời gian phát hành của phim.',
  [ShowtimeErrorCode.SCHEDULE_COPY_CONFLICTS]:
    'Sao chép lịch gặp xung đột, xem danh sách bên dưới.',
  [ShowtimeErrorCode.ROOM_INCOMPATIBLE]:
    'Phòng mới không có đủ ghế cùng nhãn, cùng loại hoặc khác định dạng.',
  [RefundErrorCode.BOOKING_NOT_REFUNDABLE]: 'Đơn này không hoàn tiền được.',
  [RefundErrorCode.REFUND_POLICY_VIOLATION]:
    'Suất đã chiếu hoặc vé đã soát: cần lý do lỗi kỹ thuật hoặc ghi lý do ngoại lệ.',
  [RefundErrorCode.REFUND_REQUEST_NOT_FOUND]: 'Không tìm thấy yêu cầu hoàn tiền.',
  [RefundErrorCode.REFUND_ALREADY_REQUESTED]: 'Đơn này đã có yêu cầu hoàn tiền đang chờ.',
  [ExchangeErrorCode.BOOKING_NOT_EXCHANGEABLE]: 'Đơn này không đổi được.',
  [ExchangeErrorCode.TICKET_CHECKED_IN]: 'Có vé đã soát ở cửa.',
  [ExchangeErrorCode.SEAT_COUNT_MISMATCH]: 'Số ghế mới phải bằng số vé của đơn.',
  [ExchangeErrorCode.SEATS_NOT_AVAILABLE]: 'Ghế mới không còn trống.',
  [ExchangeErrorCode.ORPHAN_SEAT]: 'Cách chọn này để lại ghế lẻ. Ghi lý do để vẫn đổi.',
  [ExchangeErrorCode.PAYMENT_REQUIRED]: 'Cần thu thêm tiền: chọn cách thanh toán.',
  [ExchangeErrorCode.CASH_NOT_ENOUGH]: 'Tiền mặt nhận chưa đủ.',
  [ReprintErrorCode.REPRINT_NEEDS_APPROVAL]: 'Vé đã in một lần. In lại cần PIN của quản lý.',
  [InventoryErrorCode.STOCK_INSUFFICIENT]: 'Không đủ tồn kho. Hãy kiểm kê lại trước.',
  [InventoryErrorCode.INVALID_QUANTITY]: 'Số lượng không hợp lệ cho loại phiếu này.',
  [PaymentIssueErrorCode.GATEWAY_QUERY_UNSUPPORTED]:
    'Cổng này không hỗ trợ tra cứu (SePay chỉ báo qua webhook).',
  [PaymentIssueErrorCode.GATEWAY_NOT_CONFIGURED]:
    'Máy chủ chưa cấu hình tài khoản sandbox của cổng.',
  [PosShiftErrorCode.POS_SHIFT_NOT_FOUND]: 'Không tìm thấy ca quầy.',
  [PosShiftErrorCode.POS_SHIFT_ALREADY_OPEN]: 'Bạn đang có một ca mở ở rạp này.',
  [PosShiftErrorCode.SHIFT_ASSIGNMENT_REQUIRED]:
    'Bạn chưa được xếp ca ở rạp này vào giờ này. Nhờ quản lý xếp ca rồi mở lại.',
  [PosShiftErrorCode.POS_SHIFT_NOT_OPEN]: 'Ca này đã đóng.',
  [PosShiftErrorCode.POS_SHIFT_DIFF_NEEDS_EXPLANATION]:
    'Tiền đếm được lệch với hệ thống: ghi giải trình.',
  [PosShiftErrorCode.POS_SHIFT_DENOMINATIONS_MISMATCH]: 'Tổng các mệnh giá khác số tiền thực tế.',
  [PosShiftErrorCode.COUNTER_NOT_FOUND]: 'Không tìm thấy quầy này ở rạp. Hãy tải lại trang.',
  [PosShiftErrorCode.COUNTER_INACTIVE]: 'Quầy này đang tạm ngừng. Chọn quầy khác.',
  [PosShiftErrorCode.COUNTER_IN_USE]:
    'Quầy đang có ca chưa chốt. Chốt hoặc đóng hộ ca đó trước khi tắt quầy.',
  [PosShiftErrorCode.COUNTER_CODE_TAKEN]: 'Rạp đã có quầy mang mã này.',
  [CinemaOpsErrorCode.SHIFT_ASSIGNMENT_NOT_FOUND]:
    'Phân công này không còn hiệu lực. Hãy tải lại trang.',
  [FeedbackErrorCode.FEEDBACK_NOT_FOUND]: 'Không tìm thấy góp ý.',
  [FeedbackErrorCode.FEEDBACK_NOT_ALLOWED]:
    'Chỉ góp ý được cho đơn của bạn, đã thanh toán, sau giờ chiếu.',
  [FeedbackErrorCode.FEEDBACK_EXISTS]: 'Đơn này đã có góp ý. Hãy sửa góp ý cũ.',
  [FeedbackErrorCode.FEEDBACK_LOCKED]: 'Góp ý đang bị ẩn hoặc đã đóng, không thao tác được.',
};

/**
 * Errors whose API message is already the Vietnamese sentence to show: it names a counter, a
 * person or a time.
 */
const WORDED_BY_API = new Set<string>([
  CinemaOpsErrorCode.STAFF_TILL_OPEN,
  CinemaOpsErrorCode.SHIFT_EXTENSION_REFUSED,
  PosShiftErrorCode.COUNTER_BUSY,
  PosShiftErrorCode.POS_SHIFT_OVERTIME,
  PosShiftErrorCode.CASH_TILL_REQUIRED,
]);

/** Vietnamese message for a cinema operation failure; falls back to the catalog's messages. */
export function opsErrorMessage(error: unknown): string {
  const apiError = apiErrorOf(error);
  if (apiError && WORDED_BY_API.has(apiError.code)) return apiError.message;
  return (apiError && MESSAGES[apiError.code]) ?? catalogErrorMessage(error);
}

/**
 * UC-M08: where a till stands against the end of its shift (`shiftEnd`, back-to-back assignments
 * included) at `now` (ms): ON before it, GRACE from it to `sellUntil` (the screen warns), OVER
 * after it (the API refuses sales). A till without an assignment is always ON. Display only: the
 * API decides.
 */
export function tillClock(
  till: Pick<PosShiftView, 'shiftEnd' | 'sellUntil'>,
  now: number,
): 'ON' | 'GRACE' | 'OVER' {
  if (!till.shiftEnd || !till.sellUntil) return 'ON';
  if (now > Date.parse(till.sellUntil)) return 'OVER';
  return now >= Date.parse(till.shiftEnd.endAt) ? 'GRACE' : 'ON';
}

/** "Ca Chiều 14:00–20:00 hôm nay": a roster assignment as staff and managers read it. */
export function assignmentLabel(assignment: TillAssignment): string {
  const today = cinemaToday();
  const day =
    assignment.date === today
      ? 'hôm nay'
      : assignment.date === addDays(today, -1)
        ? 'hôm qua'
        : `ngày ${assignment.date.slice(8)}/${assignment.date.slice(5, 7)}`;
  return `Ca ${assignment.shiftName} ${cinemaTime(assignment.startAt)}–${cinemaTime(assignment.endAt)} ${day}`;
}

/** The current time in ms, ticking every `everyMs`, for screens that follow a deadline. */
export function useNow(everyMs = 15_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), everyMs);
    return () => clearInterval(timer);
  }, [everyMs]);
  return now;
}

export const opsErrorDetails = (error: unknown) =>
  apiErrorOf(error)?.details as Record<string, unknown> | undefined;

/** The manager's 6-digit PIN; never kept anywhere but the form's state. */
export function PinInput({
  value,
  onChange,
  label = 'Mã PIN quản lý',
}: {
  value: string;
  onChange: (value: string) => void;
  label?: string;
}) {
  return (
    <label className="block space-y-1 text-sm">
      <span className="block text-muted-foreground">{label}</span>
      <Input
        type="password"
        inputMode="numeric"
        autoComplete="off"
        pattern="\d{6}"
        maxLength={6}
        required
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/\D/g, ''))}
        className="w-32 tracking-[0.3em]"
      />
    </label>
  );
}

/** A note asked before an action (respond, reject, hide…), sent with the action's button. */
export function NoteForm({
  label,
  submit,
  onSubmit,
  minLength = 3,
  children,
}: {
  label: string;
  submit: string;
  onSubmit: (note: string) => Promise<unknown>;
  minLength?: number;
  children?: ReactNode;
}) {
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const send = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await onSubmit(note.trim());
      setNote('');
    } catch (e) {
      setError(opsErrorMessage(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <form onSubmit={(e) => void send(e)} className="space-y-2">
      <label className="block space-y-1 text-sm">
        <span className="block text-muted-foreground">{label}</span>
        <Textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          minLength={minLength}
          required
          rows={2}
        />
      </label>
      {children}
      <FormAlert message={error} />
      <Button type="submit" size="sm" disabled={busy}>
        {submit}
      </Button>
    </form>
  );
}

/** Runs an action, turning its failure into a message for the form. */
export function useAction() {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    setError(null);
    try {
      return await fn();
    } catch (e) {
      setError(opsErrorMessage(e));
      return undefined;
    } finally {
      setBusy(false);
    }
  };
  return { error, busy, run, setError };
}

export function Panel({
  title,
  children,
  actions,
}: {
  title: string;
  children: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <section className="space-y-3 rounded-2xl border border-line/10 bg-surface p-5 shadow-card">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-lg font-semibold text-cream">{title}</h2>
        {actions}
      </div>
      {children}
    </section>
  );
}

export const th = 'px-4 py-3 font-medium text-muted-foreground';
export const td = 'px-4 py-3 align-top';

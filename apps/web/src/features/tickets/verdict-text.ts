import { type CheckInResponse, CheckInResult, TICKET_LIMITS } from '@ticketify/shared';
import { cinemaDate, cinemaTime } from '@/lib/cinema-time';

/** Green lets the customer in; amber: used already, or come back later; red stops them. */
export type VerdictTone = 'ok' | 'warn' | 'stop';

export const verdictTone = (result: CheckInResult): VerdictTone =>
  result === CheckInResult.OK
    ? 'ok'
    : result === CheckInResult.ALREADY_USED || result === CheckInResult.TOO_EARLY
      ? 'warn'
      : 'stop';

/** The verdict in two or three words, for the list of recent scans. */
export const VERDICT_SHORT: Record<CheckInResult, string> = {
  OK: 'Cho vào',
  ALREADY_USED: 'Đã soát rồi',
  WRONG_SHOWTIME: 'Sai suất',
  VOID: 'Vé đã hủy',
  SHOWTIME_ENDED: 'Suất đã kết thúc',
  TOO_EARLY: 'Chưa tới giờ',
  NOT_FOUND: 'Không có vé',
  UNPAID: 'Chưa thanh toán',
};

export interface VerdictText {
  /** What the door reads out, in capitals: "CHO VÀO", "VÉ ĐÃ SOÁT RỒI". */
  title: string;
  /** The fact that settles it: when it was used, which showtime it belongs to. */
  detail?: string;
  /** What the staff does next. */
  hint?: string;
}

const day = (iso: string) => cinemaDate(iso).split('-').reverse().join('/').slice(0, 5);
const opensAt = (startsAt: string) =>
  cinemaTime(
    new Date(Date.parse(startsAt) - TICKET_LIMITS.doorsOpenMinutes * 60_000).toISOString(),
  );

/**
 * The words of one verdict. `door` is the showtime being watched, to tell a wrong room from a
 * wrong showtime.
 */
export function verdictText(
  response: CheckInResponse,
  door: { roomName: string } | null,
): VerdictText {
  const ticket = response.ticket;
  switch (response.result) {
    case CheckInResult.OK:
      return { title: 'CHO VÀO' };
    case CheckInResult.ALREADY_USED: {
      const when = ticket?.checkedInAt
        ? `Đã soát lúc ${cinemaTime(ticket.checkedInAt)} ${day(ticket.checkedInAt)}`
        : 'Vé đã được dùng';
      const by = ticket?.checkedInByName ? ` · ${ticket.checkedInByName}` : '';
      return {
        title: 'VÉ ĐÃ SOÁT RỒI',
        detail: `${when}${by}`,
        hint: 'Không cho vào lần nữa. Khách thắc mắc thì gọi quản lý',
      };
    }
    case CheckInResult.WRONG_SHOWTIME: {
      if (!ticket) return { title: 'KHÔNG CHO VÀO — SAI SUẤT' };
      const room = door !== null && ticket.roomName !== door.roomName;
      return {
        title: room ? 'KHÔNG CHO VÀO — SAI PHÒNG' : 'KHÔNG CHO VÀO — SAI SUẤT',
        detail: `Vé suất ${cinemaTime(ticket.showtimeStartsAt)} ${day(ticket.showtimeStartsAt)} · ${ticket.roomName} · ${ticket.movieTitle}`,
        hint: `Mở cửa cho suất này lúc ${opensAt(ticket.showtimeStartsAt)}. Chỉ khách đến đúng cửa`,
      };
    }
    case CheckInResult.VOID:
      return {
        title: 'VÉ ĐÃ HỦY HOẶC HOÀN TIỀN',
        hint: 'Không cho vào. Mời khách ra quầy để kiểm tra đơn',
      };
    case CheckInResult.SHOWTIME_ENDED:
      return {
        title: 'SUẤT CHIẾU ĐÃ KẾT THÚC',
        detail: ticket
          ? `Vé suất ${cinemaTime(ticket.showtimeStartsAt)} ${day(ticket.showtimeStartsAt)}`
          : undefined,
        hint: 'Vé không còn dùng được. Mời khách ra quầy',
      };
    case CheckInResult.TOO_EARLY:
      return {
        title: 'CHƯA TỚI GIỜ VÀO',
        detail: ticket
          ? `Vé suất ${cinemaTime(ticket.showtimeStartsAt)} ${day(ticket.showtimeStartsAt)} · mở cửa lúc ${opensAt(ticket.showtimeStartsAt)}`
          : undefined,
        hint: 'Mời khách quay lại khi tới giờ mở cửa',
      };
    case CheckInResult.UNPAID:
      return {
        title: 'ĐƠN CHƯA THANH TOÁN',
        hint: 'Không cho vào. Mời khách ra quầy thanh toán',
      };
    default:
      return {
        title: 'KHÔNG TÌM THẤY VÉ',
        hint: 'Quét lại hoặc nhập mã vé. Vẫn không thấy thì tìm vé bên dưới hoặc mời khách ra quầy',
      };
  }
}

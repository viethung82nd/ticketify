import { DayType, SeatType, TIME_SLOT_BOUNDS, TimeSlot } from '@ticketify/shared';

export const SEAT_LABELS: Record<SeatType, string> = {
  [SeatType.STANDARD]: 'Thường',
  [SeatType.VIP]: 'VIP',
  [SeatType.COUPLE]: 'Sweetbox (đôi)',
};
export const DAY_LABELS: Record<DayType, string> = {
  [DayType.WEEKDAY]: 'Ngày thường',
  [DayType.WEEKEND]: 'Cuối tuần',
  [DayType.HOLIDAY]: 'Ngày lễ',
};
export const SLOT_LABELS: Record<TimeSlot, string> = {
  [TimeSlot.MORNING]: `Sáng (từ ${TIME_SLOT_BOUNDS.MORNING})`,
  [TimeSlot.AFTERNOON]: `Chiều (từ ${TIME_SLOT_BOUNDS.AFTERNOON})`,
  [TimeSlot.PRIME]: `Giờ vàng (từ ${TIME_SLOT_BOUNDS.PRIME})`,
  [TimeSlot.LATE_NIGHT]: `Khuya (từ ${TIME_SLOT_BOUNDS.LATE_NIGHT})`,
};

/** Index = `dayOfWeek` (0 = Sunday), as the API and `Date#getDay()` count. */
export const WEEKDAY_LABELS = [
  'Chủ nhật',
  'Thứ Hai',
  'Thứ Ba',
  'Thứ Tư',
  'Thứ Năm',
  'Thứ Sáu',
  'Thứ Bảy',
];
/** Monday first, as Vietnamese calendars list the week. */
export const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0];

import { type AdminShowtime, TICKET_LIMITS } from '@ticketify/shared';

type Times = Pick<AdminShowtime, 'startsAt' | 'endsAt'>;

/**
 * Where a showtime stands for the door, the same rule the check-in API applies: not open yet
 * (TOO_EARLY), open from TICKET_LIMITS.doorsOpenMinutes before the start, playing (latecomers
 * still go in), ended at `endsAt`. Only "open" and "playing" scan.
 */
export type DoorStatus = 'soon' | 'open' | 'playing' | 'ended';

export const DOOR_STATUS_LABELS: Record<DoorStatus, string> = {
  soon: 'Chưa mở soát',
  open: 'Đang mở cửa',
  playing: 'Đang chiếu',
  ended: 'Đã kết thúc',
};

export const doorsOpenAt = (showtime: Times): number =>
  Date.parse(showtime.startsAt) - TICKET_LIMITS.doorsOpenMinutes * 60_000;

export function doorStatus(showtime: Times, now: number): DoorStatus {
  if (now >= Date.parse(showtime.endsAt)) return 'ended';
  if (now >= Date.parse(showtime.startsAt)) return 'playing';
  if (now >= doorsOpenAt(showtime)) return 'open';
  return 'soon';
}

export const scannable = (status: DoorStatus | null): boolean =>
  status === 'open' || status === 'playing';

/**
 * The showtime the door should watch without asking: the one open, else the one playing, else
 * the next to open in a single room. Two candidates (two rooms open at once) is the staff's
 * choice, never a guess: null.
 */
export function pickDoorShowtime<T extends Times & { room: { id: string } }>(
  showtimes: T[],
  now: number,
): T | null {
  const byStart = [...showtimes].sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  for (const status of ['open', 'playing'] as const) {
    const list = byStart.filter((one) => doorStatus(one, now) === status);
    if (list.length > 0) return list.length === 1 ? list[0]! : null;
  }
  const oneRoom = new Set(showtimes.map((one) => one.room.id)).size === 1;
  return oneRoom ? (byStart.find((one) => doorStatus(one, now) === 'soon') ?? null) : null;
}

/**
 * Where the door goes next, from the showtime it watches. It stays on that showtime until it ends
 * (latecomers still come), and only suggests the next one once its doors open; at the end, or
 * with nothing watched yet, it moves to whatever pickDoorShowtime finds.
 */
export function followDoor<T extends Times & { id: string; room: { id: string } }>(
  current: T | null,
  showtimes: T[],
  now: number,
): { showtime: T | null; suggest: T | null } {
  const next = pickDoorShowtime(showtimes, now);
  if (current && doorStatus(current, now) !== 'ended') {
    const suggest =
      next && next.id !== current.id && doorStatus(next, now) === 'open' ? next : null;
    return { showtime: current, suggest };
  }
  return { showtime: next, suggest: null };
}

/** "12 phút", "1 giờ 05 phút": the wait until the doors open. */
export function waitLabel(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  if (minutes < 60) return `${minutes} phút`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)} giờ${rest ? ` ${String(rest).padStart(2, '0')} phút` : ''}`;
}

export const DOOR_BADGE_CLASSES: Record<DoorStatus, string> = {
  open: 'bg-success text-white',
  playing: 'bg-brand-soft text-brand',
  soon: 'border border-line/20 text-cream',
  ended: 'bg-sunken text-muted-foreground',
};

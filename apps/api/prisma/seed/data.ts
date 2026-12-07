import type { DayType, Role, SeatType } from '../../src/generated/prisma/enums';

export interface SeedUser {
  email: string;
  fullName: string;
  role: Role;
  passwordEnv: 'SEED_ADMIN_PASSWORD' | 'SEED_STAFF_PASSWORD' | 'SEED_USER_PASSWORD';
}

export const USERS: SeedUser[] = [
  {
    email: 'admin@ticketify.local',
    fullName: 'Quản trị viên',
    role: 'ADMIN',
    passwordEnv: 'SEED_ADMIN_PASSWORD',
  },
  {
    email: 'staff@ticketify.local',
    fullName: 'Nhân viên soát vé',
    role: 'STAFF',
    passwordEnv: 'SEED_STAFF_PASSWORD',
  },
  // The staff area (/staff/*): a cashier and a door checker, on duty in every room.
  {
    email: 'quay@ticketify.local',
    fullName: 'Thu ngân quầy',
    role: 'POS_STAFF',
    passwordEnv: 'SEED_STAFF_PASSWORD',
  },
  {
    email: 'soatve@ticketify.local',
    fullName: 'Nhân viên cửa',
    role: 'TICKET_CHECKER',
    passwordEnv: 'SEED_STAFF_PASSWORD',
  },
  // One manager per seeded cinema (docs/MULTI_CINEMA.md); see CINEMAS.
  {
    email: 'quanly@ticketify.local',
    fullName: 'Quản lý rạp Trung tâm',
    role: 'CINEMA_MANAGER',
    passwordEnv: 'SEED_STAFF_PASSWORD',
  },
  {
    email: 'quanly.thuduc@ticketify.local',
    fullName: 'Quản lý rạp Thủ Đức',
    role: 'CINEMA_MANAGER',
    passwordEnv: 'SEED_STAFF_PASSWORD',
  },
  {
    email: 'user@ticketify.local',
    fullName: 'Khách hàng mẫu',
    role: 'USER',
    passwordEnv: 'SEED_USER_PASSWORD',
  },
];

/** Prices in VND per seat (a couple seat is two seats sharing a coupleGroup). */
export const SEAT_PRICES: Record<SeatType, Record<DayType, number>> = {
  STANDARD: { WEEKDAY: 75_000, WEEKEND: 90_000, HOLIDAY: 110_000 },
  VIP: { WEEKDAY: 95_000, WEEKEND: 115_000, HOLIDAY: 135_000 },
  COUPLE: { WEEKDAY: 100_000, WEEKEND: 120_000, HOLIDAY: 145_000 },
};

// Shared with the TMDB import, which maps TMDB genres onto the same slugs.
export { GENRES } from '../../src/modules/movies/genre-catalog';

export interface SeedCinema {
  /** MAIN is the cinema the multi-cinema migration put every existing room in. */
  code: string;
  name: string;
  address: string;
  phone: string;
  /** Seed user put in charge when the cinema has no active manager. */
  managerEmail: string;
}

export const CINEMAS: SeedCinema[] = [
  {
    code: 'MAIN',
    name: 'Ticketify Trung tâm',
    address: '12 Lê Lợi, Bến Nghé, Quận 1, TP. Hồ Chí Minh',
    phone: '028 3822 0001',
    managerEmail: 'quanly@ticketify.local',
  },
  {
    code: 'THUDUC',
    name: 'Ticketify Thủ Đức',
    address: '216 Võ Văn Ngân, Bình Thọ, TP. Thủ Đức, TP. Hồ Chí Minh',
    phone: '028 3822 0002',
    managerEmail: 'quanly.thuduc@ticketify.local',
  },
];

export interface SeedRoom {
  cinemaCode: string;
  /** Distinct across seeded cinemas too: the showtime seed finds rooms by name. */
  name: string;
  rows: number;
  cols: number;
}

/** Rooms of different sizes; the layout of each comes from buildRoomLayout. */
export const ROOMS: SeedRoom[] = [
  { cinemaCode: 'MAIN', name: 'Phòng 1', rows: 10, cols: 12 },
  { cinemaCode: 'MAIN', name: 'Phòng 2', rows: 9, cols: 10 },
  { cinemaCode: 'MAIN', name: 'Phòng 3', rows: 10, cols: 14 },
  { cinemaCode: 'THUDUC', name: 'Phòng A', rows: 9, cols: 12 },
];

export interface SeatSpec {
  row: string;
  number: number;
  type: SeatType;
  coupleGroup: number | null;
}

/**
 * Layout of a rows×cols room:
 * - last row: couple seats, adjacent pairs share a coupleGroup (1, 2, 3...)
 * - rows 5–8 (E–H): VIP in the centre, STANDARD on the two outer seats of each side
 * - everything else: STANDARD
 */
export function buildRoomLayout(rows: number, cols: number): SeatSpec[] {
  if (rows < 9 || cols < 6 || cols % 2 !== 0) {
    throw new RangeError('Layout needs at least 9 rows and an even number (>= 6) of columns');
  }
  const seats: SeatSpec[] = [];
  for (let r = 0; r < rows; r++) {
    const row = String.fromCharCode('A'.charCodeAt(0) + r);
    const isCoupleRow = r === rows - 1;
    const isVipRow = r >= 4 && r <= 7;
    for (let number = 1; number <= cols; number++) {
      if (isCoupleRow) {
        seats.push({ row, number, type: 'COUPLE', coupleGroup: Math.ceil(number / 2) });
      } else {
        const isCentre = number > 2 && number <= cols - 2;
        seats.push({
          row,
          number,
          type: isVipRow && isCentre ? 'VIP' : 'STANDARD',
          coupleGroup: null,
        });
      }
    }
  }
  return seats;
}

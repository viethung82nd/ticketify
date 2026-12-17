import type { ComboCategory, DayType, Role, SeatType } from '../../src/generated/prisma/enums';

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
  // The staff area (/staff/*): a cashier (whole cinema) and a door checker (picked rooms).
  {
    email: 'quay@ticketify.local',
    fullName: 'Thu ngân quầy',
    role: 'POS_STAFF',
    passwordEnv: 'SEED_STAFF_PASSWORD',
  },
  // A second cashier for the evening shift: Chiều and Tối overlap 18:00–20:00 (SEED_ROSTER).
  {
    email: 'quay.toi@ticketify.local',
    fullName: 'Thu ngân ca tối',
    role: 'POS_STAFF',
    passwordEnv: 'SEED_STAFF_PASSWORD',
  },
  // Dev and test only (the seed refuses NODE_ENV=production): rostered for "Ca test", all day.
  {
    email: 'quay.test@ticketify.local',
    fullName: 'Thu ngân test',
    role: 'POS_STAFF',
    passwordEnv: 'SEED_STAFF_PASSWORD',
  },
  {
    email: 'soatve@ticketify.local',
    fullName: 'Nhân viên cửa',
    role: 'TICKET_CHECKER',
    passwordEnv: 'SEED_STAFF_PASSWORD',
  },
  // One manager per seeded cinema (docs/product/multi-cinema.md); see CINEMAS.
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

/**
 * UC-M10, dev and test only: a shift covering the whole day (but 23:59–00:00), created by the seed
 * at the cinema of each cashier rostered for it, never by a migration. It overlaps every other
 * shift, so only quay.test@ has it.
 */
export const SEED_TEST_SHIFT = { name: 'Ca test', start: '00:00', end: '23:59' } as const;

/**
 * UC-M10: the seed cashiers' shifts (template names) every day from yesterday to 14 days ahead:
 * quay@ and quay.toi@ open a till from 08:00 to 01:00 as a real cinema would; quay.test@ at any
 * hour (SEED_TEST_SHIFT), for testing out of those hours.
 */
export const SEED_ROSTER: Record<string, string[]> = {
  'quay@ticketify.local': ['Sáng', 'Chiều'],
  'quay.toi@ticketify.local': ['Tối'],
  'quay.test@ticketify.local': [SEED_TEST_SHIFT.name],
};
export const SEED_ROSTER_DAYS_AHEAD = 14;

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

/** Products in the concessions catalogue (names are unique); each cinema starts with this stock. */
export const PRODUCTS = [
  'Bắp rang bơ',
  'Bắp caramel',
  'Coca-Cola 22oz',
  'Sprite 22oz',
  'Nước suối Aquafina',
  "Snack khoai tây Lay's",
] as const;
export const PRODUCT_START_STOCK = 200;

export interface SeedCombo {
  name: string;
  description: string;
  price: number;
  category: ComboCategory;
  /** Product name → quantity in one combo. */
  items: Partial<Record<(typeof PRODUCTS)[number], number>>;
}

/** The concessions menu: combos, then single drinks and snacks (one-product combos, see C.8). */
export const COMBOS: SeedCombo[] = [
  {
    name: 'Combo Solo',
    description: '1 bắp rang bơ + 1 Coca-Cola 22oz',
    price: 79_000,
    category: 'COMBO',
    items: { 'Bắp rang bơ': 1, 'Coca-Cola 22oz': 1 },
  },
  {
    name: 'Combo Đôi',
    description: '1 bắp caramel + 2 Coca-Cola 22oz',
    price: 115_000,
    category: 'COMBO',
    items: { 'Bắp caramel': 1, 'Coca-Cola 22oz': 2 },
  },
  {
    name: 'Combo Gia đình',
    description: '2 bắp rang bơ + 2 Coca-Cola 22oz + 2 Sprite 22oz',
    price: 199_000,
    category: 'COMBO',
    items: { 'Bắp rang bơ': 2, 'Coca-Cola 22oz': 2, 'Sprite 22oz': 2 },
  },
  {
    name: 'Coca-Cola 22oz',
    description: 'Ly 22oz',
    price: 35_000,
    category: 'DRINK',
    items: { 'Coca-Cola 22oz': 1 },
  },
  {
    name: 'Sprite 22oz',
    description: 'Ly 22oz',
    price: 35_000,
    category: 'DRINK',
    items: { 'Sprite 22oz': 1 },
  },
  {
    name: 'Nước suối Aquafina',
    description: 'Chai 500ml',
    price: 20_000,
    category: 'DRINK',
    items: { 'Nước suối Aquafina': 1 },
  },
  {
    name: 'Bắp rang bơ',
    description: 'Ly lớn',
    price: 55_000,
    category: 'SNACK',
    items: { 'Bắp rang bơ': 1 },
  },
  {
    name: 'Bắp caramel',
    description: 'Ly lớn',
    price: 65_000,
    category: 'SNACK',
    items: { 'Bắp caramel': 1 },
  },
  {
    name: "Snack khoai tây Lay's",
    description: 'Gói 56g',
    price: 30_000,
    category: 'SNACK',
    items: { "Snack khoai tây Lay's": 1 },
  },
];

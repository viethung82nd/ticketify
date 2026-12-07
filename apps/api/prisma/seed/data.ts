import type {
  AgeRating,
  DayType,
  MovieStatus,
  Role,
  SeatType,
} from '../../src/generated/prisma/enums';
import type { GenreSlug } from '../../src/modules/movies/genre-catalog';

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

/** The drawing on a seed movie's poster and backdrop (scripts/render-seed-images.ts). */
export const ART_MOTIFS = [
  'sun',
  'meteors',
  'house',
  'lighthouse',
  'city',
  'clouds',
  'forest',
  'planet',
  'moon',
  'road',
  'steam',
  'origami',
  'sea',
  'snow',
  'lanterns',
] as const;
export type ArtMotif = (typeof ART_MOTIFS)[number];

export interface SeedArt {
  /** Top and bottom of the background gradient, then the accent of the drawing. */
  colors: [string, string, string];
  motif: ArtMotif;
}

export interface SeedMovie {
  slug: string;
  title: string;
  /** For the (fictional) imported films. */
  originalTitle?: string;
  synopsis: string;
  duration: number;
  ageRating: AgeRating;
  releaseDate: string;
  status: MovieStatus;
  genres: GenreSlug[];
  /** Original artwork, drawn by a script (never a real film's poster). */
  art: SeedArt;
}

/**
 * Fictional films: titles, people and stories are made up, and the artwork is drawn by
 * scripts/render-seed-images.ts. Release dates spread around the end of 2026 so every status
 * and both home-page carousels have something to show.
 */
export const MOVIES: SeedMovie[] = [
  {
    slug: 'mua-ha-cuoi-cung',
    title: 'Mùa Hạ Cuối Cùng',
    synopsis:
      'Mùa hè cuối cấp, bốn người bạn thân hẹn nhau một chuyến đi ra biển trước khi mỗi người một ngả. Chuyến đi ngắn ngủi buộc họ đối diện những điều chưa từng nói với nhau.',
    duration: 112,
    ageRating: 'T13',
    releaseDate: '2026-10-10',
    status: 'NOW_SHOWING',
    genres: ['tinh-cam', 'tam-ly'],
    art: { colors: ['#ffb36b', '#3b1d4a', '#fff1c1'], motif: 'sun' },
  },
  {
    slug: 'biet-doi-sao-bang',
    title: 'Biệt Đội Sao Băng',
    synopsis:
      'Khi một trạm quan sát trên quỹ đạo mất liên lạc, một đội cứu hộ tạm thời gồm những người chưa từng làm việc cùng nhau phải đưa phi hành đoàn trở về trước khi cơn mưa sao băng ập tới.',
    duration: 128,
    ageRating: 'T16',
    releaseDate: '2026-10-24',
    status: 'NOW_SHOWING',
    genres: ['hanh-dong', 'khoa-hoc-vien-tuong'],
    art: { colors: ['#0b1a3a', '#02030a', '#7fd8ff'], motif: 'meteors' },
  },
  {
    slug: 'can-nha-so-13',
    title: 'Căn Nhà Số 13',
    synopsis:
      'Một gia đình chuyển đến căn nhà cũ cuối hẻm với giá thuê rẻ bất ngờ. Đêm đầu tiên, đồng hồ trong nhà đồng loạt dừng ở 3 giờ 13 phút.',
    duration: 104,
    ageRating: 'T18',
    releaseDate: '2026-09-19',
    status: 'NOW_SHOWING',
    genres: ['kinh-di'],
    art: { colors: ['#2a3a2f', '#050806', '#e8c66a'], motif: 'house' },
  },
  {
    slug: 'chu-meo-va-ngon-hai-dang',
    title: 'Chú Mèo Và Ngọn Hải Đăng',
    synopsis:
      'Chú mèo hoang Mướp sống cùng ông giữ hải đăng trên một hòn đảo nhỏ. Khi ngọn đèn bỗng tắt giữa mùa bão, Mướp phải băng qua cả hòn đảo để tìm cách thắp sáng lại.',
    duration: 95,
    ageRating: 'P',
    releaseDate: '2026-11-14',
    status: 'COMING_SOON',
    genres: ['hoat-hinh', 'gia-dinh'],
    art: { colors: ['#2c5d8f', '#0d1b2e', '#ffd166'], motif: 'lighthouse' },
  },
  {
    slug: 'pho-khong-ngu',
    title: 'Phố Không Ngủ',
    synopsis:
      'Một tài xế taxi chạy ca đêm vô tình chở vị khách mang theo chiếc vali không ai dám mở. Đến sáng, cả thành phố đang tìm anh.',
    duration: 118,
    ageRating: 'T16',
    releaseDate: '2026-11-07',
    status: 'NOW_SHOWING',
    genres: ['hanh-dong', 'tam-ly'],
    art: { colors: ['#3d0f4f', '#07040d', '#ff4fa3'], motif: 'city' },
  },
  {
    slug: 'vu-dieu-tren-may',
    title: 'Vũ Điệu Trên Mây',
    originalTitle: 'Dancing Above the Clouds',
    synopsis:
      'Một nữ tiếp viên hàng không và một nhạc công đường phố gặp nhau trong chuyến bay bị hoãn mười hai tiếng, rồi cứ thế lỡ hẹn với nhau ở mọi sân bay sau đó.',
    duration: 109,
    ageRating: 'T13',
    releaseDate: '2026-11-21',
    status: 'NOW_SHOWING',
    genres: ['tinh-cam', 'hai'],
    art: { colors: ['#8ec5ff', '#f6d1e6', '#ffffff'], motif: 'clouds' },
  },
  {
    slug: 'nguoi-gac-rung-cuoi-cung',
    title: 'Người Gác Rừng Cuối Cùng',
    synopsis:
      'Ông Tư đã giữ cánh rừng đầu nguồn suốt bốn mươi năm. Mùa khô năm ấy, đứa cháu từ thành phố về thăm và lần đầu hiểu vì sao ông chưa bao giờ rời đi.',
    duration: 101,
    ageRating: 'K',
    releaseDate: '2026-10-31',
    status: 'NOW_SHOWING',
    genres: ['tam-ly', 'gia-dinh'],
    art: { colors: ['#9bbf6a', '#13261a', '#f4e3a1'], motif: 'forest' },
  },
  {
    slug: 'quy-dao-lang-im',
    title: 'Quỹ Đạo Lặng Im',
    originalTitle: 'The Quiet Orbit',
    synopsis:
      'Kỹ sư duy nhất còn thức trên con tàu chở người di cư nhận được tín hiệu từ Trái Đất, đáng lẽ đã im lặng từ hai trăm năm trước.',
    duration: 136,
    ageRating: 'T13',
    releaseDate: '2026-11-14',
    status: 'NOW_SHOWING',
    genres: ['khoa-hoc-vien-tuong', 'tam-ly'],
    art: { colors: ['#1d2f6f', '#03040c', '#ff9f6e'], motif: 'planet' },
  },
  {
    slug: 'tieng-chuong-gac-mai',
    title: 'Tiếng Chuông Gác Mái',
    originalTitle: 'The Attic Bell',
    synopsis:
      'Cô giáo trẻ nhận dạy kèm ở một biệt thự ven đồi. Mỗi đêm trăng tròn, chiếc chuông trên gác mái lại rung, dù gác mái đã bị khóa từ lâu.',
    duration: 97,
    ageRating: 'T18',
    releaseDate: '2026-11-28',
    status: 'NOW_SHOWING',
    genres: ['kinh-di'],
    art: { colors: ['#34344a', '#07070d', '#f2efe0'], motif: 'moon' },
  },
  {
    slug: 'hai-ke-lac-duong',
    title: 'Hai Kẻ Lạc Đường',
    synopsis:
      'Một ông bố cứng nhắc và cậu con trai mê điện thoại bị kẹt cùng nhau trên chuyến xe xuyên Việt khi chiếc xe khách bỏ quên họ ở trạm dừng chân.',
    duration: 105,
    ageRating: 'K',
    releaseDate: '2026-10-17',
    status: 'NOW_SHOWING',
    genres: ['hai', 'gia-dinh', 'phieu-luu'],
    art: { colors: ['#ffcf5c', '#e0603a', '#2b2d42'], motif: 'road' },
  },
  {
    slug: 'can-bep-cua-ba',
    title: 'Căn Bếp Của Bà',
    synopsis:
      'Sau khi bà mất, ba chị em trở về căn nhà cũ để bán đi, và tìm thấy cuốn sổ công thức ghi kèm những bí mật bà chưa từng kể.',
    duration: 99,
    ageRating: 'P',
    releaseDate: '2026-11-01',
    status: 'NOW_SHOWING',
    genres: ['gia-dinh', 'tinh-cam'],
    art: { colors: ['#f3b67a', '#6b2f1a', '#fff4e0'], motif: 'steam' },
  },
  {
    slug: 'ky-si-origami',
    title: 'Kỵ Sĩ Origami',
    originalTitle: 'The Origami Knight',
    synopsis:
      'Một con hạc giấy bỗng biết nói và tự phong mình là kỵ sĩ, kéo cô bé Na vào cuộc phiêu lưu qua những trang sách chưa ai viết hết.',
    duration: 88,
    ageRating: 'P',
    releaseDate: '2026-10-17',
    status: 'NOW_SHOWING',
    genres: ['hoat-hinh', 'phieu-luu'],
    art: { colors: ['#f7f1e3', '#7ec4cf', '#e63946'], motif: 'origami' },
  },
  {
    slug: 'mat-ma-thanh-pho',
    title: 'Mật Mã Thành Phố',
    originalTitle: 'City Cipher',
    synopsis:
      'Toàn bộ đèn giao thông của thành phố tắt cùng lúc, chỉ còn một dãy đèn nhấp nháy theo quy luật. Một nữ chuyên gia mật mã có sáu tiếng để đọc ra thông điệp.',
    duration: 124,
    ageRating: 'T16',
    releaseDate: '2026-12-12',
    status: 'COMING_SOON',
    genres: ['hanh-dong'],
    art: { colors: ['#0f3d3e', '#020b0c', '#39ff9c'], motif: 'city' },
  },
  {
    slug: 'mam-com-ngay-tet',
    title: 'Mâm Cơm Ngày Tết',
    synopsis:
      'Năm nay cả nhà hứa về đủ, nhưng mỗi người lại mang theo một chuyện chưa dám nói. Ba ngày Tết, một mâm cơm và rất nhiều tiếng cười.',
    duration: 110,
    ageRating: 'K',
    releaseDate: '2027-02-05',
    status: 'COMING_SOON',
    genres: ['gia-dinh', 'hai'],
    art: { colors: ['#c1121f', '#5c0a10', '#ffd166'], motif: 'lanterns' },
  },
  {
    slug: 'nhung-nguoi-giu-san-ho',
    title: 'Những Người Giữ San Hô',
    originalTitle: 'The Coral Keepers',
    synopsis:
      'Một chú cá hề nhút nhát phải dẫn đầu cả rạn san hô đi tìm nơi ở mới khi dòng nước ấm kéo đến sớm hơn mọi năm.',
    duration: 92,
    ageRating: 'P',
    releaseDate: '2026-12-19',
    status: 'COMING_SOON',
    genres: ['hoat-hinh', 'phieu-luu'],
    art: { colors: ['#19b3c7', '#05304a', '#ff8c61'], motif: 'sea' },
  },
  {
    slug: 'thanh-pho-duoi-day-bien',
    title: 'Thành Phố Dưới Đáy Biển',
    originalTitle: 'The Deep City',
    synopsis:
      'Một trạm nghiên cứu dưới đáy đại dương mất liên lạc với mặt nước. Khi cửa khoang mở ra, đội cứu hộ thấy những người bên trong đã dựng cả một thành phố.',
    duration: 131,
    ageRating: 'T13',
    releaseDate: '2026-12-26',
    status: 'COMING_SOON',
    genres: ['khoa-hoc-vien-tuong', 'phieu-luu'],
    art: { colors: ['#0a4f70', '#010d16', '#9ef0ff'], motif: 'sea' },
  },
  {
    slug: 'thu-gui-mua-dong',
    title: 'Thư Gửi Mùa Đông',
    synopsis:
      'Cô nhân viên bưu điện ở Sa Pa giữ lại một bức thư không có địa chỉ người nhận, và bắt đầu đi tìm người viết nó qua từng con dấu.',
    duration: 106,
    ageRating: 'T13',
    releaseDate: '2027-01-15',
    status: 'COMING_SOON',
    genres: ['tinh-cam', 'tam-ly'],
    art: { colors: ['#a9c7e8', '#2d3e5e', '#ffffff'], motif: 'snow' },
  },
  {
    slug: 'bong-hinh-truong-cu',
    title: 'Bóng Hình Trường Cũ',
    synopsis:
      'Mười năm sau ngày ra trường, lớp 12A hẹn nhau về thăm ngôi trường sắp bị phá dỡ. Danh sách điểm danh đêm ấy lại có thêm một cái tên.',
    duration: 102,
    ageRating: 'T16',
    releaseDate: '2027-01-22',
    status: 'COMING_SOON',
    genres: ['kinh-di', 'tam-ly'],
    art: { colors: ['#4a3b2f', '#0b0806', '#c9f2ff'], motif: 'house' },
  },
  {
    slug: 'cuoc-dua-cuoi-tuan',
    title: 'Cuộc Đua Cuối Tuần',
    originalTitle: 'Weekend Rally',
    synopsis:
      'Ba nhân viên văn phòng góp tiền mua lại chiếc xe cũ để tham gia giải đua nghiệp dư, chỉ để phát hiện chiếc xe từng thuộc về nhà vô địch mất tích.',
    duration: 114,
    ageRating: 'T13',
    releaseDate: '2026-08-15',
    status: 'ENDED',
    genres: ['hanh-dong', 'hai'],
    art: { colors: ['#ff7b00', '#2b0f00', '#ffe066'], motif: 'road' },
  },
  {
    slug: 'khu-vuon-cua-me',
    title: 'Khu Vườn Của Mẹ',
    synopsis:
      'Người con trai về quê chăm mẹ bị suy giảm trí nhớ, và học lại tên từng loài cây trong khu vườn mẹ gieo trồng cả đời.',
    duration: 98,
    ageRating: 'P',
    releaseDate: '2026-07-25',
    status: 'ENDED',
    genres: ['gia-dinh', 'tam-ly'],
    art: { colors: ['#c7e59b', '#2f4a1f', '#ffd3e0'], motif: 'forest' },
  },
];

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

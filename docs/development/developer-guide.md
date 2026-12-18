# Ticketify — hướng dẫn kỹ thuật

Web đặt vé xem phim **thời gian thực** cho một rạp: giữ ghế chống bán trùng bằng PostgreSQL, thanh toán chuyển khoản ngân hàng VietQR qua SePay (Test mode), vé PDF có QR, thông báo realtime.

- Kế hoạch & thiết kế: [PLAN.md](PLAN.md) · Lộ trình: [ROADMAP.md](ROADMAP.md) · Quy ước: [CONTRIBUTING.md](../../CONTRIBUTING.md)
- Sơ đồ CSDL: [docs/architecture/erd.md](../architecture/erd.md) · Ràng buộc SQL viết tay: [apps/api/prisma/README.md](../../apps/api/prisma/README.md)

> Tài liệu tham chiếu cho người phát triển: cài đặt, lệnh, đặc tả API và các quyết định kỹ thuật. Tổng quan dự án: [README](../../README.md).

## Công nghệ

| Phần | Công nghệ |
|---|---|
| API | NestJS 12 (CommonJS), Prisma 7 + `@prisma/adapter-pg`, PostgreSQL 16, Redis 7 (ioredis), pino, zod, Swagger |
| Web | Vite 8, React 19, TypeScript 6, Tailwind CSS 4, shadcn/ui, React Router 8, TanStack Query, axios |
| Dùng chung | `packages/shared`: enum trạng thái + zod schema (ESM) |
| Hạ tầng dev | Docker Compose: Postgres, Redis, RustFS (S3-compatible), Mailpit |
| Test | Jest 30 (unit / integration), Testcontainers |
| Monorepo | pnpm 12 workspaces, ESLint 10 + Prettier, husky + lint-staged + commitlint |

## Yêu cầu

- **Node.js 24 LTS** (`.nvmrc`; tối thiểu 24.9 vì Jest cần `require(esm)` để nạp NestJS 12)
- **pnpm 12**: `corepack enable` (phiên bản lấy từ `packageManager` trong `package.json`)
- **Docker** (Docker Desktop trên Windows/macOS)

## Chạy local

```bash
cp .env.example .env          # giá trị mặc định đã khớp docker-compose.yml
docker compose up -d          # postgres, redis, s3 (+ s3-init tạo bucket), mailpit
pnpm install                  # build packages/shared + sinh Prisma Client
pnpm db:deploy                # áp dụng migration (gồm ràng buộc SQL viết tay)
pnpm db:seed                  # dữ liệu mẫu, chạy lại bao nhiêu lần cũng được
pnpm dev                      # API + web + shared (watch)
pnpm --filter @ticketify/api dev:worker   # worker BullMQ: hết hạn giữ ghế (terminal riêng)
```

| Địa chỉ | Nội dung |
|---|---|
| http://localhost:5173 | Web: `/movies`, `/admin/movies` (tài khoản admin), `/status` gọi `GET /health` của API |
| http://localhost:3000/health | Health check: Postgres + Redis (`503` nếu một trong hai chết) |
| http://localhost:3000/docs | Swagger UI |
| http://localhost:8025 | Mailpit (hộp thư dev) |
| http://localhost:9001 | RustFS console (đăng nhập bằng `S3_ACCESS_KEY` / `S3_SECRET_KEY`) |

Tài khoản seed: `admin@ticketify.local`, `staff@ticketify.local`, `user@ticketify.local`, mật khẩu lấy từ `SEED_*_PASSWORD` trong `.env` (chỉ dùng cho dev). Khu nhân viên rạp `/staff` (bán vé và bắp nước tại quầy, in vé, soát vé, khóa ghế hỏng; xem `docs/product/staff.md`) có thêm `quay@ticketify.local` (thu ngân ca Sáng, Chiều), `quay.toi@ticketify.local` (thu ngân ca Tối), `quay.test@ticketify.local` (thu ngân "Ca test", mọi giờ) và `soatve@ticketify.local` (soát vé), dùng `SEED_STAFF_PASSWORD`, trực mọi phòng của cả hai rạp. Seed có hai rạp (`MAIN` 3 phòng, `THUDUC` 1 phòng); quản lý rạp `quanly@ticketify.local` (Trung tâm) và `quanly.thuduc@ticketify.local` (Thủ Đức) đăng nhập vào `/manager`, cũng dùng `SEED_STAFF_PASSWORD`. Nhiều rạp, quản lý rạp và phân quyền theo rạp: `docs/product/multi-cinema.md`.

Thu ngân chỉ mở được ca quầy khi đang trong ca được xếp. Seed xếp `quay@` ca Sáng (08:00–14:00) và Chiều (14:00–20:00), `quay.toi@` ca Tối (18:00–01:00), tại rạp mỗi người đang làm, từ hôm qua đến 14 ngày tới tính theo ngày chạy seed; chạy lại không nhân đôi (ô trùng giờ với phân công đang có thì bỏ qua). Muốn thử quầy ngoài giờ ca thật (01:00–08:00), đăng nhập `quay.test@`: seed tạo thêm ca mẫu "Ca test" 00:00–23:59 tại rạp của tài khoản này và xếp nó mỗi ngày. "Ca test" chỉ có khi chạy seed dev/test (seed từ chối `NODE_ENV=production`), không có trong migration; nó trùng giờ với mọi ca khác nên không xếp cho thu ngân nào khác. Lịch ca và suất chiếu của seed tính từ ngày chạy; muốn kéo dài thì chạy lại seed (dữ liệu demo bên dưới chỉ lo các rạp demo của nó).

Seed không có phim tự tạo. Khi có `TMDB_READ_ACCESS_TOKEN` trong `.env`, seed nhập phim đang chiếu tại Việt Nam từ TMDB (như `import:tmdb`, kèm poster và ảnh nền lên RustFS) rồi xếp lịch chiếu cho các phim đó; không có token thì seed không có phim và không có suất chiếu (thêm phim ở `/admin/movies`, hoặc chạy `import:tmdb` rồi `db:seed` lại). Lỗi từ TMDB chỉ được báo một dòng, phần còn lại của seed vẫn chạy.

Seed cũng có 3 phòng (10×12, 9×10, 10×14) và lịch chiếu từ hôm nay đến 14 ngày tới: mỗi phòng chiếu nối tiếp từ 9:00, suất cuối bắt đầu trước 22:30, phim đã khởi chiếu và chưa kết thúc chiếu mỗi ngày. Giá ghế được chốt như khi admin tạo suất (theo loại ngày, lễ trước cuối tuần). Chạy lại seed chỉ thêm suất của ngày mới và bỏ qua khung giờ đã có suất trong phòng, nên không đụng suất admin tự tạo.

### Dữ liệu demo theo thời gian thực

Môi trường dev có thể tự có khách, đơn, ca quầy, soát vé mà không cần người thật, trong các rạp demo riêng (`cinemas.is_demo`, mã `DEMO-01`…, mặc định 4 rạp 1–3 phòng, mỗi rạp có quản lý `quanly.demo-0N@demo.local`, thu ngân và soát vé riêng). Rạp thật (`MAIN`, `THUDUC`), quản lý, suất chiếu, đơn, nhân viên và tồn kho của chúng không bị đụng tới; khách chỉ thấy và đặt được ở rạp demo khi `DEMO_MODE=true` (không bật thì API khách trả `404` cho rạp, suất, sơ đồ ghế, giữ ghế và thanh toán của rạp demo; API nhân viên, quản lý không bị ảnh hưởng). Mọi lệnh từ chối chạy nếu không có `DEMO_MODE=true`, nếu `NODE_ENV=production`, hoặc `DATABASE_URL` không phải DB local tên `ticketify`/`ticketify_demo` (hay có trong `DEMO_DATABASES`), hoặc `DEMO_SEPAY_WEBHOOK_SECRET` trống hay trùng `SEPAY_WEBHOOK_SECRET`, và từ chối ghi khi một rạp của nó không có `is_demo`. Dữ liệu nghiệp vụ đi qua service thật; không gửi email (tài khoản `@demo.local` bị bỏ qua), thanh toán online là webhook SePay do chính lệnh demo ký bằng `DEMO_SEPAY_WEBHOOK_SECRET` (app chỉ nhận chữ ký này khi `DEMO_MODE=true` và cho đơn của khách `@demo.local`). Người duyệt là quản lý chi nhánh demo của từng rạp, PIN lấy từ `DEMO_MANAGER_PIN`. Job hằng ngày đưa tồn kho bắp nước của rạp demo về mức mục tiêu (đủ bán 3 ngày theo lượng bán trung bình 7 ngày, tối thiểu 300) bằng một dòng điều chỉnh do quản lý demo ký, nên tồn kho không trôi.

```bash
# .env: DEMO_MODE=true, DEMO_SEPAY_WEBHOOK_SECRET, DEMO_MANAGER_PIN, SEPAY_* (giá trị test)
pnpm --filter @ticketify/api demo:backfill --days=90   # lịch sử 90 ngày, mỗi rạp một tiến trình; dừng worker của pnpm dev trước (cùng Redis DB)
pnpm --filter @ticketify/api demo:daily                # việc của job 03:00, chạy tay
pnpm --filter @ticketify/api demo:worker               # job 03:00 + simulator (DEMO_SIMULATOR=true), chạy đến khi dừng
pnpm --filter @ticketify/api demo:purge [--cinemas]    # xóa toàn bộ dữ liệu demo; --cinemas: xóa luôn rạp demo
pnpm demo:reset                                        # xóa dữ liệu và rạp demo, seed lại, tạo rạp demo, backfill 90 ngày
```

Biến môi trường: `DEMO_MODE`, `DEMO_DATABASES`, `DEMO_CINEMA_COUNT` (số rạp demo, mặc định 4, tối đa 9), `DEMO_SEPAY_WEBHOOK_SECRET`, `DEMO_MANAGER_PIN`, `DEMO_RANDOM_SEED` (PRNG, cùng seed thì cùng dữ liệu), `DEMO_RETENTION_DAYS` (mặc định 90), `DEMO_SIMULATOR` (bật mô phỏng trong ngày), `DEMO_SIM_INTERVAL` (phút, mặc định 5). Tắt simulator: `DEMO_SIMULATOR=false` rồi khởi động lại `demo:worker`. Chi tiết (tỷ lệ, cách đánh dấu và dọn, giới hạn): [demo.md](demo.md#live-demo-data). Lệnh khôi phục DB quay video cũ giờ là `pnpm demo:restore`.

API **không khởi động** nếu biến môi trường thiếu hoặc sai: lỗi liệt kê từng biến (schema: `apps/api/src/config/env.schema.ts`).

## Lệnh thường dùng

| Lệnh | Việc |
|---|---|
| `pnpm dev` | Chạy API (`nest start --watch`), web (Vite), shared (`tsc --watch`) song song |
| `pnpm --filter @ticketify/api dev:worker` | Worker BullMQ (`main.worker.ts`, watch). Bản build: `start:worker` (`node dist/main.worker.js`) |
| `pnpm lint` | ESLint (typed) + Prettier check |
| `pnpm typecheck` | `tsc --noEmit` cho mọi package |
| `pnpm test:unit` | Unit test (không cần Docker) |
| `pnpm test:integration` | Integration test với Postgres + Redis thật (Testcontainers) |
| `pnpm --filter @ticketify/api test:coverage` | Unit + integration API trong một lần chạy, gộp coverage và kiểm ngưỡng (tổng ≥ 80 %, module lõi ≥ 90 %), như CI; báo cáo ở `apps/api/coverage/` |
| `LOAD_DB=ticketify_load01 POOL_MAX=10 RATE=100 DURATION=2m load-tests/run.sh hot-showtime` | Load test k6 (Docker) trên DB tạm, xem [load-tests/README.md](../../load-tests/README.md); kết quả đo thật: **[docs/operations/load-test.md](../operations/load-test.md)** |
| `RUN_SCENARIO_TESTS=1 pnpm --filter @ticketify/api test:scenarios` | Kịch bản A, B và C (500 request giữ một ghế; nhóm ghế giao nhau; webhook SePay dưới tải), xem mục "Giữ ghế (API)" |
| `pnpm build` | Build shared, API, web |
| `pnpm db:migrate` | `prisma migrate dev` (tạo migration mới khi đổi schema) |
| `pnpm db:deploy` / `pnpm db:seed` | Áp dụng migration / seed dữ liệu mẫu |
| `pnpm --filter @ticketify/api db:cleanup-test-data -- [--prefix "<tên phòng>"] [--apply]` | Xóa phòng có tên bắt đầu bằng tiền tố (mặc định `Phòng W8 Expiry`) cùng ghế, suất, ghế của suất và đơn của các suất đó, chỉ trên DB local. Không có `--apply` thì chỉ in số bản ghi sẽ xóa; dừng, không xóa gì nếu đơn nào đã có payment hoặc vé |

### Integration test

Mặc định global setup tự khởi động **Postgres 16 + Redis 7 bằng Testcontainers** (cần Docker), chạy `prisma migrate deploy` vào một database template, và mỗi test suite được clone một database riêng.

Nếu không có Docker, trỏ sang server có sẵn (user Postgres cần quyền `CREATEDB`; test dùng Redis logical DB 1–15 và sẽ `FLUSHDB` chúng):

```bash
TEST_DATABASE_URL=postgresql://ticketify:ticketify@localhost:5432/postgres \
TEST_REDIS_URL=redis://localhost:6379 \
pnpm test:integration
```

`storage.int-spec.ts` tự chạy một container RustFS riêng (image giống `docker-compose.yml`) và dừng nó giữa chừng để kiểm tra lỗi `503`. Có thể dùng server S3 sẵn có bằng `TEST_S3_ENDPOINT` (kèm `TEST_S3_ACCESS_KEY` / `TEST_S3_SECRET_KEY`, mặc định là thông tin của docker-compose); mỗi lần chạy tạo một bucket riêng rồi xóa đi.

## Danh mục phim và poster

- **Upload poster hai bước**: `POST /admin/uploads/poster` trả về URL PUT đã ký (5 phút, ký cả `Content-Type` và `Content-Length`), trình duyệt PUT thẳng lên RustFS, rồi gửi `key` khi lưu phim. API kiểm tra object bằng `HEAD` trước khi nhận. Bucket cần CORS cho origin của web: `s3-init` trong `docker-compose.yml` đặt CORS theo `CORS_ORIGINS`.
- **Ảnh nền** (backdrop, ảnh ngang 16:9 cho slider trang chủ và trang phim) đi cùng đường đó: `POST /admin/uploads/backdrop`, khóa `backdrops/{uuid}.{ext}`, tối đa 5 MB (poster 2 MB), gửi `backdropKey` khi lưu phim; sai khóa hoặc chưa tải lên trả `422 BACKDROP_NOT_UPLOADED`. Phim không có ảnh nền thì slider dùng poster làm mờ.
- **`posterUrl`** (và `backdropUrl`) là URL GET đã ký, sống 1 giờ. Chữ ký SigV4 gắn với host, nên URL trao cho trình duyệt (cả PUT lẫn GET) được ký cho `S3_PUBLIC_ENDPOINT` nếu có, ngược lại cho `S3_ENDPOINT`. API vẫn gọi `HEAD`/`DELETE` qua `S3_ENDPOINT`. Ở local hai giá trị trùng nhau (`http://localhost:9000`), để trống `S3_PUBLIC_ENDPOINT`. Khi deploy, ví dụ API trong Docker dùng `S3_ENDPOINT=http://s3:9000` còn trình duyệt đi qua Caddy thì đặt `S3_PUBLIC_ENDPOINT=https://files.example.com`. Origin công khai cũng phải có trong CORS của bucket.
- **Tìm kiếm không dấu** (`GET /movies?q=`): so khớp `lower(translate(title, …))` (và cùng cách với `original_title`, tên gốc của phim nhập khẩu) với chuỗi tìm kiếm đã bỏ dấu, không cần cột mới hay extension `unaccent`. Giới hạn:
  - chỉ bỏ dấu các chữ cái tiếng Việt ở phía database (tìm `nino` không ra `Niño`);
  - quét tuần tự, không dùng index. Đủ cho danh mục vài trăm phim của một rạp; nếu cần nhanh hơn thì thêm `unaccent` + index `pg_trgm` bằng migration.
- **Top bán chạy** (`GET /movies/trending?window=day|week&limit=1..20`): xếp phim theo số vé của đơn `CONFIRMED` có `confirmed_at` trong 24 giờ hoặc 7 ngày gần nhất (bỏ vé `VOID` và phim `ENDED`), thiếu thì bù phim mới phát hành với `ticketsSold: 0`. Thứ hạng được cache trong Redis 60 giây (fail-open sang Postgres); slug `trending` được giữ chỗ cho route này.
- Poster và ảnh nền cũ bị xóa khi đổi ảnh hoặc xóa phim, sau khi transaction đã commit. Xóa lỗi chỉ ghi log cảnh báo, nên có thể còn object mồ côi trên storage (chưa có job dọn).
- **Nhập phim thật từ TMDB** (chỉ danh mục, không có suất chiếu, phòng hay giá): đặt `TMDB_READ_ACCESS_TOKEN` trong `.env` (token chỉ dùng phía server), rồi `pnpm --filter @ticketify/api import:tmdb -- --dry-run --limit=3` để xem trước, bỏ `--dry-run` để ghi. Admin cũng có nút "Import từ TMDB" (`POST /admin/movies/import-tmdb`, body `{ tmdbId?, dryRun?, limit? }`). Lấy `now_playing` vùng VN, chi tiết, đạo diễn và 5 diễn viên, phân loại tuổi Việt Nam (không có thì để T13 và báo cần kiểm tra), poster `w500` và ảnh nền `w1280` tải về rồi lưu vào RustFS như ảnh admin tải lên. Upsert theo `tmdb_id` nên chạy lại không tạo phim trùng; phim đã có chỉ được làm mới thông tin của TMDB (thời lượng, tên gốc, đạo diễn, diễn viên, phân loại thật) và điền các trường còn trống, không ghi đè tên, mô tả, ngày, thể loại hay ảnh admin đã đặt.

  This product uses the TMDB API but is not endorsed or certified by TMDB.

## Rạp (API)

Rạp, quản lý rạp, route `/admin/cinemas`, `/manager/cinemas/:cinemaId/…`, `GET /cinemas` và cách chặn truy cập chéo rạp: `docs/product/multi-cinema.md`. Lịch chiếu cho khách nhận thêm `cinemaId` (không bắt buộc).

## Suất chiếu và lịch chiếu (API)

Đặc tả đầy đủ có trong Swagger (`/docs`). Mọi ngày (`date`, `YYYY-MM-DD`) là ngày theo `CINEMA_TZ` (mặc định `Asia/Ho_Chi_Minh`), không phải ngày UTC. Mọi thời điểm gửi lên là ISO 8601 có offset, ví dụ `2026-11-02T19:30:00+07:00`.

| Endpoint | Quyền | Mô tả |
|---|---|---|
| `POST /admin/showtimes` | ADMIN | Tạo suất `{ movieId, roomId, startsAt }`. `endsAt = startsAt + thời lượng + SHOWTIME_CLEANUP_MINUTES` (15 phút). Sinh `ShowtimeSeat` cho mọi ghế đang bật, chốt giá theo loại ngày của `startsAt`. Chồng giờ → `409 SHOWTIME_OVERLAP` |
| `GET /admin/showtimes/preview?movieId=&roomId=&startsAt=` | ADMIN | Xem trước, **không ghi gì**: trả `startsAt`, `endsAt`, `cleanupMinutes`, `dayType` và `conflicts` (các suất chưa hủy trong phòng đang trùng khoảng `[startsAt, endsAt)`). Cùng validation và mã lỗi với `POST`. Chỉ để tham khảo: exclusion constraint vẫn là nơi quyết định khi tạo thật |
| `GET /admin/showtimes?date=` | ADMIN | Suất (mọi trạng thái) bắt đầu trong ngày đó, kèm số ghế đã bán / đang giữ |
| `POST /admin/showtimes/:id/cancel` | ADMIN | Hủy suất chưa bắt đầu và chưa có ghế `HELD`/`SOLD`; hủy lần hai vẫn `200` |
| `GET /showtimes?movieId=&date=` | Public | Suất `SCHEDULED` chưa bắt đầu của phim trong ngày (mặc định hôm nay), kèm số ghế còn trống. `movieId` bắt buộc; phim không tồn tại → `200 []` |
| `GET /showtimes/dates?movieId=` | Public | Các ngày (tăng dần, không trùng) có ít nhất một suất `SCHEDULED` chưa bắt đầu của phim. Trang phim dùng để gợi ý ngày gần nhất có suất. Phim không tồn tại → `{ "dates": [] }` |
| `GET /showtimes/:id/seats` | Public | Lưới phòng và **mọi ghế của phòng**: ghế có `ShowtimeSeat` trả giá đã chốt và trạng thái (`HELD` hết hạn hiện `AVAILABLE`); ghế tắt lúc tạo suất → `UNAVAILABLE`, `price: null`. Suất đã hủy → `404` |

## Giữ ghế (API)

`POST /bookings` (đăng nhập, header `Idempotency-Key` bắt buộc, 8–128 ký tự `A–Z a–z 0–9 . _ ~ : -`), body `{ showtimeId, seatIds, comboItems?, voucherCode? }`:

- 1–6 ghế, không trùng; ghế đôi phải chọn đủ cặp (`422 COUPLE_INCOMPLETE`). `comboItems: [{ comboId, quantity }]` chỉ nhận combo đang bật (`422 COMBO_NOT_AVAILABLE`).
- Thành công → `201`, đơn `PENDING`: ghế `HELD` tới `holdUntil = expiresAt + PAYMENT_GRACE_SECONDS`, `expiresAt = lúc tạo + HOLD_TTL_SECONDS`. Giá ghế lấy từ giá đã chốt của suất, combo lưu snapshot tên và giá.
- **Voucher** (5.2): `voucherCode` tùy chọn, được trim và viết hoa. Server tự tính giảm giá trên `subtotal` (ghế + combo): `PERCENT` = `floor(subtotal × % / 100)`, có trần `maxDiscount`; `FIXED` = `min(giá trị, subtotal)`; sau đó giới hạn để `total` không dưới `VOUCHER_LIMITS.payableTotalMin` (5.000 ₫, xem ROADMAP "Đã chốt"). Giữ một lượt (`voucher_usages` `RESERVED`) trong cùng transaction giữ ghế; lượt thành `CONSUMED` khi đơn xác nhận, `RELEASED` khi đơn hết hạn, bị hủy hoặc thành `NEEDS_REVIEW`. Từ chối (không ghi gì): `422 VOUCHER_NOT_AVAILABLE` (không có hoặc đã tắt), `422 VOUCHER_NOT_IN_EFFECT` (`details.startsAt/endsAt`), `422 VOUCHER_MIN_SUBTOTAL_NOT_MET` (`details.minSubtotal`, `details.subtotal`), `409 VOUCHER_USAGE_LIMIT_REACHED` (`details.usageLimit`), `409 VOUCHER_USER_LIMIT_REACHED` (`details.perUserLimit`); khóa voucher chờ quá 2 giây → `503 DATABASE_BUSY`.
- Gửi lại cùng key và cùng nội dung → `200` với đơn cũ; cùng key khác nội dung (kể cả khác `voucherCode`, hoặc thêm/bỏ voucher) → `422 IDEMPOTENCY_KEY_REUSED`.
- Ghế đang bị request khác khóa → `409 SEAT_LOCKED`; ghế đã bán hoặc đang được giữ → `409 SEAT_UNAVAILABLE` (`details.seatIds`). Client tải lại sơ đồ ghế khi nhận `409`.
- Suất đã hủy → `409 SHOWTIME_CANCELLED`; suất đã bắt đầu → `422 SHOWTIME_STARTED`; đã có đơn `PENDING` chưa qua `expiresAt` cho suất này → `409 BOOKING_ALREADY_PENDING` với `details.existingBookingId` và `details.expiresAt` (trang chọn ghế dẫn tới đơn đó). Qua `expiresAt` là đặt lại được ngay: đơn cũ không còn thanh toán được, nhưng ghế của nó vẫn `HELD` tới `holdUntil` (đón tiền về trễ), nên đơn mới lấy ghế khác được còn ghế cũ thì `409 SEAT_UNAVAILABLE`.
- Rate limit theo user: `BOOKING_RATE_LIMIT_MAX` (10) request mỗi cửa sổ cố định `BOOKING_RATE_LIMIT_WINDOW_SECONDS` (60 giây), key Redis `rl:booking:user:{userId}`. Vượt → `429 TOO_MANY_ATTEMPTS` với `details.retryAfterSeconds`. Đếm trước transaction giữ ghế và trước khi tra `Idempotency-Key` (request bị chặn không chạm DB); gửi lại cùng key cũng bị đếm. Redis lỗi thì bỏ qua giới hạn (fail-open, như giới hạn đăng nhập).

**Đọc đơn** (đăng nhập, mọi vai trò):

- `GET /bookings/:id`: đơn kèm `seats`, `combos`, `status`, `expiresAt`, `holdUntil`, `subtotal`, `discount`, `total`, `voucherCode` (mã voucher đã dùng hoặc `null`). Đơn của người khác hoặc không tồn tại → `404 BOOKING_NOT_FOUND` (không dùng `403` để không lộ đơn có tồn tại); id sai định dạng → `400 VALIDATION_FAILED`.
- `GET /me/bookings?status=&page=&pageSize=`: đơn của user hiện tại, mới nhất trước (`createdAt` giảm dần). `pageSize` mặc định 10, tối đa 50.
- **`expired: boolean`** (cả trong `POST /bookings`) = `status == PENDING && holdUntil <= now`: đơn đã hết hạn dù job chưa kịp đánh dấu. `status` vẫn trả đúng giá trị đang lưu (`PENDING`), client dựa vào `expired` để hiện "đã hết hạn".

**Hủy giữ ghế** `DELETE /bookings/:id` (đăng nhập, chỉ chủ đơn):

- Đơn `PENDING` → `204`: đơn thành `EXPIRED`, các ghế còn `HELD` của đơn trở lại `AVAILABLE` ngay (không chờ `holdUntil`), phát `seat:released` **sau khi commit**. Ghế mà đơn khác đã lấy (hết hạn lười) và ghế `SOLD` không bị đụng tới.
- Đơn đã `EXPIRED` (hủy rồi, hoặc worker đã đánh dấu) → `204`, không đổi gì, không phát sự kiện: gọi lại bao nhiêu lần cũng vậy.
- Đơn `CONFIRMED` hoặc `NEEDS_REVIEW` → `409 BOOKING_NOT_CANCELLABLE`. Đơn `PENDING` đã có `Payment` `SUCCESS` → `409 BOOKING_NOT_CANCELLABLE`; có `Payment` `PENDING` của cổng chuyển hướng cũ (dòng VNPay/MoMo trước khi gỡ) → `409 BOOKING_HAS_PAYMENT_IN_PROGRESS`, chờ kết quả rồi thử lại. `Payment` `FAILED`/`EXPIRED` không chặn. Chuyển khoản SePay đang chờ cũng không chặn (nó chỉ đóng khi tiền về hoặc đơn hết hạn): hủy đơn chuyển nó sang `EXPIRED` như khi hết hạn, tiền về muộn vẫn được ghi nhận (lấy lại ghế hoặc chờ kiểm tra). Cả hai trường hợp `409` không đổi gì. Đơn không tồn tại hoặc của người khác → `404 BOOKING_NOT_FOUND`, không phân biệt hai trường hợp; id sai định dạng → `400 VALIDATION_FAILED`.
- Đơn bị hủy được lưu là `EXPIRED` (không đổi schema), nên hiện chưa phân biệt được "người dùng hủy" với "hết giờ". Muốn phân biệt cần thêm giá trị mới cho enum `BookingStatus`; đang chờ quyết định (ROADMAP "Quyết định chờ").
- Thứ tự khóa giống `expireBooking`: dòng `bookings` `FOR UPDATE`, rồi các `showtime_seats` `HELD` của đơn `FOR UPDATE ORDER BY seat_id`. Job hết hạn đến sau gặp `SKIP LOCKED` → `skipped`; job `expire-booking` của đơn đã hủy vẫn chạy ở `holdUntil` và kết thúc `noop`.
- Sequence diagram của giữ ghế, hết hạn và hủy: [docs/architecture/sequence-hold.md](../architecture/sequence-hold.md).

**Ghi kết quả thanh toán** (`settlePayment`, PLAN §5): mọi khoản tiền vào (webhook SePay) đi qua cùng một lõi, một transaction, thứ tự khóa `payments` → `bookings` → `showtime_seats` (`ORDER BY seat_id`), giống mọi luồng khác:

| Khi nào | Ghi gì |
|---|---|
| `Payment` đã `SUCCESS`, `FAILED` hoặc `REFUND_REQUIRED` (giao dịch lặp lại) | Không |
| Đã trả, nhưng đơn đã được một `Payment` khác trả | `Payment` này `REFUND_REQUIRED`, outbox `payment.refund_required`; đơn, ghế, vé không đổi; hoàn tiền tay |
| Đã trả, ghế còn của đơn (hoặc đơn `EXPIRED` mà mọi ghế còn trống) | `Payment` `SUCCESS`, ghế `SOLD`, đơn `CONFIRMED`, mỗi ghế một `Ticket` `ISSUED`, outbox `booking.confirmed` |
| Đã trả nhưng mất ghế (ghế bị giữ hoặc bán cho đơn khác), hoặc suất đã hủy hay đã kết thúc | `Payment` `SUCCESS`, đơn `NEEDS_REVIEW`, không có vé, outbox `booking.needs_review`; ghế của chính đơn còn `HELD` được **nhả ngay** về `AVAILABLE`, ghế `SOLD` và ghế của đơn khác không đổi |

- Tạo thanh toán khóa dòng `bookings` `FOR NO KEY UPDATE`: không chạy cùng lúc với hủy đơn hay hết hạn. Rate limit `PAYMENT_RATE_LIMIT_MAX` (10) mỗi user mỗi `PAYMENT_RATE_LIMIT_WINDOW_SECONDS` (60 giây).
- Hết hạn chuyển mọi `Payment` `PENDING` của đơn sang `EXPIRED`. `EXPIRED` **không** phải trạng thái cuối: chuyển khoản đến muộn vẫn ghi được kết quả theo bảng trên.
- Trả hai lần cho một đơn: lần sau thành `Payment` `REFUND_REQUIRED`, admin hoàn tay. Suất đã bắt đầu nhưng chưa kết thúc vẫn được xác nhận (khách vào muộn); suất đã kết thúc → `NEEDS_REVIEW`.

### Chuyển khoản ngân hàng SePay (11/2026)

Cổng thanh toán online duy nhất (VNPay và MoMo đã gỡ; enum và cột của chúng còn lại cho dòng cũ). Dùng sản phẩm **SePay Webhooks**: Ticketify tự hiện QR VietQR (số tài khoản, số tiền, nội dung = mã thanh toán), SePay báo biến động số dư bằng webhook ký HMAC-SHA256. Merchant ID/Secret Key của *cổng thanh toán* SePay **không** dùng. Cài đặt Test mode, tunnel, mô phỏng giao dịch, đối soát và lên production: **[docs/operations/sepay-setup.md](../operations/sepay-setup.md)**. Kết quả ghi bằng cùng `settlePayment()` (cùng khóa, nhánh A/B/C, outbox).

- `POST /payments/sepay` (đăng nhập, chủ đơn), body `{ bookingId }` → `201 { paymentId, provider: "SEPAY", amount, transferContent, qrCodeUrl, bankCode, accountNumber, accountHolder, expiresAt, reused }`. Một lần thử SePay đang mở mỗi đơn (`reused: true` khi gọi lại). `404 BOOKING_NOT_FOUND` (đơn của người khác), `409 BOOKING_NOT_PAYABLE` / `BOOKING_ALREADY_PAID`, `422 BOOKING_EXPIRED`, `429 TOO_MANY_ATTEMPTS`; `503 PAYMENT_NOT_CONFIGURED` khi thiếu `SEPAY_WEBHOOK_SECRET` / `SEPAY_BANK_ACCOUNT_NUMBER` / `SEPAY_BANK_CODE`.
- `POST /payments/sepay/webhook` (công khai, SePay gọi, JSON): HMAC trên raw body + timestamp ±300 s → `401`; payload sai → `400`; chưa cấu hình → `503`; còn lại **`200 {"success": true}`**. Chỉ tiền **vào**, đúng tài khoản, đúng mã, **đúng số tiền** mới được áp vào đơn; mọi giao dịch (kể cả không khớp) được ghi một lần vào bảng `sepay_transactions` (`sepay_id` UNIQUE = chống trùng/song song) để đối soát và hoàn tiền tay.
- Web: nút "Chuyển khoản ngân hàng (VietQR)" trên trang đơn → QR, số tiền, nội dung (nút chép), đếm ngược, đọc lại đơn mỗi 3 s cho tới khi webhook xác nhận.
- Worker hết hạn không hỏi SePay (không có API tra cứu trong tích hợp này): chuyển khoản muộn đi theo nhánh B (lấy lại ghế) hoặc C (`NEEDS_REVIEW`) khi webhook đến.
- Migration `20261123100000_payment_provider_sepay`, chỉ mở rộng (enum `SEPAY`, bảng `sepay_transactions`). API bật `rawBody` (chữ ký tính trên byte body).

### Hàng đợi xử lý tay — đơn `NEEDS_REVIEW` (3.8)

**Hoàn tiền tự động nằm ngoài phạm vi dự án.** Khi đã thu được tiền nhưng không giữ được ghế, đơn thành `NEEDS_REVIEW` và việc còn lại là của admin: SePay không có API hoàn tiền, admin chuyển khoản trả tay (đối chiếu `sepay_transactions`) hoặc liên hệ khách.

- Trang `/admin/review` (ADMIN) liệt kê các đơn đó kèm khách hàng, suất chiếu, ghế, số tiền, mã giao dịch (`provider_transaction_id`), `txn_ref` và lý do mất ghế; lọc theo `Chưa xử lý` / `Đã xử lý` / `Tất cả`, phân trang.
- Nút **"Đã xử lý"** bắt buộc kèm ghi chú (1–1000 ký tự) và **không hoàn tiền, không đổi trạng thái đơn**: đơn vẫn `NEEDS_REVIEW`. Nó chỉ đặt `bookings.review_resolved_at`/`review_resolved_by` và ghi một dòng `audit_logs` (`booking.review_resolved`: ai, lúc nào, ghi chú, trạng thái trước/sau). `audit_logs` chỉ ghi thêm, không bao giờ sửa hay xóa.
- Mỗi đơn chỉ đánh dấu được một lần; lần hai trả `409 REVIEW_ALREADY_RESOLVED` và ghi chú đầu được giữ nguyên. Hai admin bấm cùng lúc thì chỉ một người thắng (một `UPDATE` có điều kiện).
- API: `GET /admin/bookings/needs-review?filter=open|resolved|all&page&pageSize`, `POST /admin/bookings/:id/resolve-review` với `{ note }`.
- Ba truy vấn kiểm tra để chạy tay (hàng chờ hoàn tiền, đơn có hai `Payment` `SUCCESS` — phải rỗng, và `Payment` `REFUND_REQUIRED`): [docs/operations/needs-review-queries.sql](../operations/needs-review-queries.sql), ví dụ `psql "$DATABASE_URL" -f docs/operations/needs-review-queries.sql`. Lưu ý: đơn **trả hai lần** vẫn `CONFIRMED` nên **không** nằm trong hàng chờ, chỉ xuất hiện ở truy vấn thứ ba.

**Kịch bản A, B và C** (PLAN §10, `apps/api/test/scenarios/`): chỉ chạy khi đặt `RUN_SCENARIO_TESTS=1`; không đặt thì mọi suite bị bỏ qua và không khởi động container nào.

```bash
RUN_SCENARIO_TESTS=1 pnpm --filter @ticketify/api test:scenarios
# Chỉ một kịch bản, ít lần hơn, hoặc phát lại một vòng của B:
RUN_SCENARIO_TESTS=1 SCENARIO_A_RUNS=3 pnpm --filter @ticketify/api test:scenarios -- scenario-a
RUN_SCENARIO_TESTS=1 SCENARIO_B_ONLY=17 pnpm --filter @ticketify/api test:scenarios -- scenario-b
RUN_SCENARIO_TESTS=1 SCENARIO_C_ROUNDS=6 pnpm --filter @ticketify/api test:scenarios -- scenario-c
```

- **A**: 500 user khác nhau cùng giữ một ghế, `SCENARIO_A_RUNS` lần (mặc định 10), mỗi lần một suất mới. Mỗi lần phải có đúng 1 `201`, 499 `409` (`SEAT_LOCKED`/`SEAT_UNAVAILABLE`), 0 `5xx`, 0 lỗi kết nối, đúng một `BookingSeat` cho ghế, và `pg_stat_activity` (lấy mẫu mỗi 50 ms) không lần nào thấy cả 40 connection của pool đều bận.
- **B**: mỗi vòng 40–60 request cùng lúc, mỗi request 1–6 ghế lấy từ cùng 24 ghế (A5–A12, B5–B12, C5–C12 của phòng 10×12, có 3 cặp ghế đôi chọn đủ cặp), seed cố định theo vòng; `SCENARIO_B_ROUNDS` vòng (mặc định 50). Sau mỗi vòng kiểm bằng SQL: không ghế nào thuộc hai đơn còn hiệu lực, mỗi `201` có đúng tập ghế đã yêu cầu trong `booking_seats` và đúng các ghế `HELD` với `held_until = holdUntil`, request `409` không để lại đơn nào và không đổi ghế nào, 0 `5xx`.
- **C**: webhook SePay dưới các điều kiện hay sai trong thực tế (ROADMAP 3.9). Sáu ca: `SCENARIO_C_DUPLICATES` bản **giống nhau** của một webhook gửi cùng lúc (mặc định 40; mọi bản được trả `200`, giao dịch chỉ ghi một lần); webhook giả (ký bằng secret khác, sửa số tiền sau khi ký, timestamp cũ một giờ) → `401`; số tiền sai (thiếu, thừa một đồng, gấp trăm lần) → ghi `AMOUNT_MISMATCH`, không áp vào đơn; chuyển khoản đến **trong grace period** (sau `expiresAt`, trước `holdUntil`); chuyển khoản đến **sau khi ghế đã bán cho đơn khác**; và webhook **chạy song song với job hết hạn**, `SCENARIO_C_ROUNDS` vòng (mặc định 20, nửa số vòng cho job hết hạn chạy trước). Mỗi ca assert **trạng thái cuối trong DB** chứ không chỉ câu trả lời: toàn bộ bất biến của `test/support/payment-invariants.ts` được kiểm sau mỗi ca và mỗi vòng. Không request nào ra khỏi máy: webhook tự ký bằng secret test.
- Cấu hình: `DATABASE_POOL_MAX` = 40 (xem giới hạn pool bên dưới); client `node:http` một agent keep-alive, `maxSockets` 500 trên Linux, 200 trên Windows (backlog của Windows khoảng 200; đổi bằng `SCENARIO_MAX_SOCKETS`); từng suite chạy riêng (`maxWorkers: 1`); `FakeClock` cố định với A và B, còn C **dịch đồng hồ** để chạm grace period và job hết hạn (vì vậy token admin và token user được ký lại ở từng lần gọi, xem `scenario-app.ts`).
- Số liệu từng lần/vòng in ra console và ghi vào `artifacts/scenarios/scenario-a.json`, `scenario-b.json`, `scenario-c.json` (không commit). Workflow `Booking scenarios` chạy cho PR đụng `modules/bookings`, `modules/payment`, `rooms`, `showtimes`, `realtime`, `infra/queue`, `packages/shared/src`, `test/scenarios`; cho push lên `main` đụng **cùng những đường dẫn đó** (merge không đụng thì bỏ qua — `CI` vẫn chạy cho mọi push lên `main`); và khi chạy tay. Số `deadlock detected` trong log Postgres là số liệu chính (job fail nếu khác 0); `pg_stat_database.deadlocks` trong báo cáo chỉ để tham khảo.
- **Giới hạn pool**: pool 40 chỉ dùng trong kịch bản A (và các suite đặt riêng `DATABASE_POOL_MAX`). Mặc định production vẫn là **10** (`.env.example`, `env.schema.ts`). Với pool 10, tải thật vượt sức pool không làm request chậm mãi: transaction chờ connection tối đa `maxWait` (5 giây với giữ ghế, `HOLD_TX`) rồi trả `503 DATABASE_BUSY` (không ghi gì, client thử lại được). Số liệu của kịch bản A vì vậy không phải số liệu production.
- **Chạy trên Windows**: kịch bản A bị bỏ qua (`RUN_SCENARIO_TESTS=1` và không phải `win32`, như suite shutdown). Node chạy trên host và Postgres trong Docker Desktop làm pool chạm 40/40 connection bận (chỉ ≤ 6 `active`, còn lại `idle in transaction`, tức chờ API gửi câu lệnh tiếp theo); kết quả vẫn đúng nhưng assertion về pool không ổn định. Trên Linux pool bận tối đa 11/40 (container cục bộ) và 13/40 (CI); nghiệm thu A lấy trên Linux (CI), xem ROADMAP 2.14. Kịch bản B và C vẫn chạy trên Windows vì chỉ kiểm câu trả lời và dữ liệu; riêng phần assert về pool của ca webhook trùng trong C bị gate theo nền tảng (`POOL_ASSERTED`), số liệu pool vẫn in ra ở mọi nền tảng.

**Hết hạn** (worker, `pnpm --filter @ticketify/api start:worker`): `holdUntil` trong DB là mốc chuẩn; job và cron chỉ dọn dẹp. Trong lúc chờ, luồng giữ ghế đã coi ghế `HELD` quá `held_until` là ghế trống (hết hạn lười).

- Sau khi transaction giữ ghế commit, API thêm job BullMQ `expire-booking` (queue `bookings`, `jobId = expire-booking-{bookingId}` nên thêm hai lần vẫn một job) với `delay = max(0, holdUntil − now)` tính bằng `ClockService`.
- **Đánh đổi khi enqueue lỗi**: nếu Redis không nhận job (lỗi hoặc không trả lời trong 1 giây) **sau khi** đơn đã commit, API ghi log `error` và vẫn trả `201`. Ghế đã được giữ thật; báo lỗi lúc này là nói "không" với một đơn đang tồn tại. Cái giá: đơn có thể bị đánh dấu `EXPIRED` trễ tới khoảng một phút, do cron mỗi phút bắt được. Trong khoảng đó không ai bị chặn: ghế quá hạn đã trống với người sau, và `expired` đã là `true`.
- `expireBooking(bookingId)` chạy trong một transaction riêng cho mỗi đơn: khóa đơn `FOR UPDATE SKIP LOCKED` (đang bị job/cron khác giữ → `skipped`); không còn `PENDING` → `noop`; chưa tới `holdUntil` → `early` (job tự hẹn lại đúng `holdUntil`); còn lại → đơn `EXPIRED`, nhả ghế bằng `UPDATE … WHERE booking_id = $1 AND status = 'HELD'`. Điều kiện `booking_id` giữ nguyên ghế mà đơn khác đã lấy (hết hạn lười), và không bao giờ đụng ghế `SOLD`.
- **Thứ tự khóa khi giải phóng ghế**: `bookings` (`FOR UPDATE SKIP LOCKED`) rồi các `showtime_seats` `HELD` của đơn (`FOR UPDATE ORDER BY seat_id`). Không có vòng chờ: luồng giữ ghế không chờ khóa nào (`NOWAIT`); hủy suất khóa `showtimes` rồi `showtime_seats` (`ORDER BY seat_id`) và không bao giờ khóa `bookings`.
- **Cron mỗi phút** (job lặp của BullMQ, chỉ chạy trong worker): `SELECT id FROM bookings WHERE status = 'PENDING' AND hold_until <= now ORDER BY hold_until LIMIT 100` (không khóa), rồi `expireBooking` từng đơn. Lỗi ở một đơn được log và không chặn các đơn khác. Đủ 100 đơn thì quét tiếp ngay trong cùng job, tối đa 10 vòng. Chọn job lặp của BullMQ thay vì `@nestjs/schedule` vì lịch nằm trong Redis: nhiều process worker thì mỗi phút vẫn chỉ một job do một worker chạy, lịch còn nguyên sau khi khởi động lại, và không thêm dependency.
- **Chờ khóa có giới hạn**: mỗi transaction hết hạn đơn của worker (job và cron) đặt `SET LOCAL lock_timeout` = `WORKER_LOCK_TIMEOUT_MS` (3 giây). Ghế bị phiên khác khóa lâu hơn → Postgres hủy câu lệnh (`55P03`), transaction rollback, đơn được coi là "bận": job được BullMQ thử lại theo backoff sẵn có (5 lần, lũy thừa từ 1 giây), cron đếm vào `busy` và để lần quét sau. Luồng giữ ghế của API không đặt `lock_timeout` vì đã dùng `NOWAIT`.
- **Dừng worker**: concurrency 5. Nhận `SIGTERM`/`SIGINT` → ngừng nhận job mới, chờ job đang chạy kết thúc, đóng Postgres và Redis rồi thoát mã `0`. Toàn bộ việc này có **hạn cứng `WORKER_SHUTDOWN_GRACE_MS` (10 giây)** tính từ lúc nhận tín hiệu: quá hạn, worker ghi log `error` nêu tên job, id và `bookingId` đang chạy, rồi thoát mã `1` mà không chờ thêm (không chờ `app.close()`). An toàn vì transaction chưa commit bị Postgres rollback khi kết nối đứt (không bao giờ có đơn `EXPIRED` mà ghế còn `HELD`); job dở được BullMQ đánh dấu stalled và chạy lại khi khóa của nó trong Redis hết hạn (khoảng 30 giây), cron cũng xử lý đơn đó; `expireBooking` idempotent nên chạy lại không sai. Kết quả đo trên Linux (`worker-shutdown.int-spec.ts`, process worker thật + `SIGTERM` thật):
  - Khóa ghế nhả 2 giây sau tín hiệu: job xong, thoát mã `0` sau khoảng 2,0–2,1 giây, đơn `EXPIRED`.
  - Khóa giữ 20 giây: `lock_timeout` 3 giây cắt câu lệnh đang chờ, thoát mã `0` sau khoảng 2,9 giây, đơn vẫn `PENDING`; khóa nhả xong, lần chạy lại xử lý xong trong khoảng 0,64 giây.
  - Câu lệnh treo (không phải chờ khóa): hạn cứng, thoát mã `1` sau 10,0 giây, đơn `PENDING`, ghế `HELD` (đã rollback); phục hồi mất khoảng 30–40 giây do khóa job mồ côi trong BullMQ.
- **Chạy suite shutdown**: chỉ chạy khi đặt `RUN_SIGNAL_TESTS=1`, trên Linux/macOS (Windows không gửi được `SIGTERM` tới process khác nên luôn bỏ qua). `pnpm test:integration` thường bỏ qua suite này; workflow `Worker shutdown (Linux)` bật biến cho PR đụng `modules/bookings`, `infra/queue`, `main.worker.ts`, cho push lên `main` đụng **cùng những đường dẫn đó** (merge không đụng thì bỏ qua — `CI` vẫn chạy cho mọi push lên `main`), hằng tuần (thứ Hai 02:00 UTC, bắt hồi quy từ thay đổi ngoài các đường dẫn trên) và khi chạy tay. Chạy tay: `RUN_SIGNAL_TESTS=1 pnpm --filter @ticketify/api test:integration -- worker-shutdown`; log từng kịch bản nằm ở `artifacts/worker-shutdown/` (không commit).

## Realtime và chọn ghế

Socket.IO chạy chung HTTP server với API (`ws://<API>/socket.io`, namespace gốc), **chỉ WebSocket** (không long-polling: nhiều instance API sau proxy thì long-polling cần sticky session). Origin trình duyệt phải nằm trong `CORS_ORIGINS` (không dùng `*`): CORS áp cho HTTP, còn WebSocket bị chặn bằng `allowRequest` khi `Origin` lạ.

- **Xác thực khi handshake**: client gửi access token trong `handshake.auth.token`, API kiểm bằng `AccessTokenVerifier` (cùng bộ kiểm với HTTP). Không có token → `connect_error` với `message = "UNAUTHORIZED"`; hết hạn → `TOKEN_EXPIRED` (web gọi `refreshSession()` rồi kết nối lại); token sai → `TOKEN_INVALID`. `err.data = { code, message }`. Token chỉ được kiểm lúc handshake; các sự kiện trong room không chứa dữ liệu cá nhân.
- **Khách chưa đăng nhập không xem sơ đồ realtime**: đặt vé bắt buộc đăng nhập (PLAN §1), nên trang chọn ghế nằm sau đăng nhập. Khách vẫn xem được số ghế trống trên lịch chiếu (`GET /showtimes`).
- **Room**: `showtime:join` / `showtime:leave` với `{ showtimeId }`, có ack. Thành công → ack `{ joined: true }` và socket vào room `showtime:{id}`. Lỗi trả trong ack `{ joined: false, error }` **và** sự kiện `error` `{ event, code, message, details? }`: `VALIDATION_FAILED` (id không phải UUID), `SHOWTIME_NOT_FOUND` (không tồn tại hoặc đã hủy), `TOO_MANY_SUBSCRIPTIONS` (quá 5 suất cùng lúc trên một kết nối; web báo "Bạn đang xem quá nhiều suất chiếu cùng lúc"), `TOO_MANY_ATTEMPTS` (giới hạn tần suất, mã riêng: quá 30 lần join mỗi phút mỗi user, `details.retryAfterSeconds`; key `rl:ws-join:user:{userId}`, fail-open như các giới hạn khác).
- **Sự kiện** (schema zod trong `packages/shared/src/schemas/realtime.ts`): `seat:held` `{ showtimeId, seatIds, heldUntil }` do API phát sau khi `POST /bookings` commit; `seat:released` `{ showtimeId, seatIds }` do worker phát sau khi `expireBooking` commit và thực sự nhả ghế (không phát khi `noop`, `skipped`, `early`, hoặc khi mọi ghế đã thuộc đơn khác); `seat:sold` đã khai báo, dùng từ tuần 12. Chỉ chứa các ghế vừa đổi, không có `userId`. Gửi lại cùng `Idempotency-Key` (`200`) không phát gì vì không ghế nào đổi.
- **Chỉ phát sau commit**: `SeatEvents` được gọi sau `$transaction(...)`, không bao giờ bên trong. Transaction rollback (409, lỗi bất kỳ) thì không có sự kiện nào.
- **Nhiều instance**: Redis adapter (`@socket.io/redis-adapter`) trên hai kết nối riêng (pub/sub), không dùng client `REDIS` chung. Worker không có server Socket.IO nên phát qua `@socket.io/redis-emitter` trên cùng kênh (`ticketify:socket.io#/#showtime:{id}#`). Integration test chạy hai app NestJS chung Redis và Postgres: client ở A nhận sự kiện của đơn tạo qua B.
- **Best-effort**: realtime chỉ là gợi ý; nguồn sự thật là `GET /showtimes/:id/seats`. Redis lỗi khi phát → log `warn`, request vẫn `201`, job vẫn xong (adapter và emitter không bắt lỗi `publish()` nên kết nối publisher được bọc lại, nếu không unhandled rejection sẽ làm sập process). Web tải lại toàn bộ sơ đồ khi (1) vào lại room sau mỗi lần kết nối, (2) nhận `409` từ `POST /bookings`, (3) nhận sự kiện không khớp với trạng thái đang biết (ghế lạ, giữ ghế đang giữ hoặc đã bán…).

**Web** (`/showtimes/:id/book`, `/bookings/:id`, cần đăng nhập):

- Sơ đồ ghế: tối đa 6 ghế, ghế đôi chọn và bỏ theo cặp; mỗi trạng thái có màu **và** ký hiệu riêng (VIP `V`, Đôi `Đ`, đang giữ ⏱ viền nét đứt, đã bán 🔒, không bán gạch chéo, đang chọn viền vàng dày). Bàn phím: lưới một tab stop, mũi tên/Home/End để di chuyển, Enter/Space để chọn; `aria-label` dạng "Hàng B, ghế 5, VIP, còn trống, chưa chọn", thay đổi được đọc qua vùng `aria-live`.
- Ghế đang chọn bị người khác giữ (sự kiện) hoặc `409 SEAT_UNAVAILABLE` / `SEAT_LOCKED` → bỏ đúng các ghế đó, tải lại sơ đồ, báo "Ghế B5 vừa có người chọn". Mất kết nối → dải "Đang kết nối lại…", ghế giữ trạng thái cuối cùng đã biết, nút "Tiếp tục" khóa cho tới khi kết nối lại và sơ đồ được làm mới.
- "Tiếp tục" gửi `Idempotency-Key` (UUID v4) giữ nguyên khi thử lại cùng lựa chọn, đổi khi lựa chọn đổi. Tổng tiền tính tại chỗ để hiển thị; trang đơn báo nếu tổng của máy chủ khác.
- **Đếm ngược theo giờ máy chủ**: mỗi lần gọi `GET /bookings/:id`, web đọc header `Date` (API mở bằng `Access-Control-Expose-Headers: Date`) và tính `serverOffsetMs = Date − giờ máy lúc nhận`; đồng hồ hiển thị `expiresAt − (giờ máy + serverOffsetMs)`. Kiểm chứng bằng Playwright với đồng hồ trình duyệt lệch +10 phút.

**Giới hạn đã biết**

- **Chưa có hủy giữ ghế**: giai đoạn 2 không có API hủy đơn của người dùng. Đóng trang thì ghế vẫn bị giữ tới hết hạn (ROADMAP "Quyết định chờ").
- **Realtime best-effort**: sự kiện có thể mất (Redis lỗi, mất kết nối); sơ đồ tự đúng lại ở lần tải lại kế tiếp.
- **Độ lệch giờ**: header `Date` chỉ có độ phân giải giây, nên đồng hồ lệch tối đa khoảng 1 giây cộng nửa thời gian khứ hồi. Nếu không đọc được header (proxy bỏ header hoặc không expose), web dùng độ lệch 0 và hiện "Thời gian có thể không chính xác".

## Cấu trúc

```
apps/api/            NestJS API (main.ts) + worker BullMQ (main.worker.ts)
  prisma/            schema, migrations (kèm SQL viết tay), seed
  src/config         env schema (zod) + AppConfig
  src/common         exception filter, định dạng lỗi
  src/infra          prisma, redis, clock, storage (S3), queue (BullMQ)
  src/modules        health, auth, users, movies, rooms, pricing, showtimes, combos, bookings,
                     realtime (gateway Socket.IO, Redis adapter, emitter của worker)
  test/              integration test + helper Testcontainers
apps/web/            React app
packages/shared/     enum + zod schema dùng chung
docs/                ERD, tài liệu thiết kế
```

## SePay Test mode (việc làm tay)

Bật Test mode trên `my.sepay.vn`, tạo tài khoản ngân hàng ảo, cấu hình "Cấu trúc mã thanh toán" (tiền tố `TKF`, hậu tố 8 chữ số), tạo webhook (Tiền vào, JSON, HMAC-SHA256, URL công khai `https://<tunnel>/payments/sepay/webhook`), điền `SEPAY_WEBHOOK_SECRET` / `SEPAY_BANK_ACCOUNT_NUMBER` / `SEPAY_BANK_CODE`, rồi "Mô phỏng giao dịch": xem **[docs/operations/sepay-setup.md](../operations/sepay-setup.md)** §4–§7.

## Quyết định đáng chú ý

- **Node 24 thay vì 22**: NestJS 12 chỉ phát hành ESM; Jest chỉ nạp được qua `require(esm)` trên Node ≥ 24.9, và Node 22 hết hỗ trợ 04/2027.
- **RustFS thay MinIO**: MinIO ngừng phát hành Docker image chính thức; code sẽ dùng S3 API chuẩn nên có thể đổi nhà cung cấp.
- **Thời gian**: logic nghiệp vụ chỉ đọc giờ qua `ClockService`; ESLint chặn `new Date()` / `Date.now()` trong `apps/api`.
- **Ràng buộc ở tầng DB**: exclusion constraint chống chồng suất chiếu, CHECK trạng thái ghế, partial unique cho vé và thanh toán, có integration test chứng minh từng ràng buộc.
- Đây là môi trường demo trên một máy, **không phải high availability**.

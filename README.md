# Ticketify

**Hệ thống đặt vé xem phim thời gian thực cho chuỗi rạp**: khách chọn ghế và thanh toán online, nhân viên bán vé tại quầy và soát vé, quản lý rạp xếp lịch chiếu, admin quản trị toàn chuỗi.

Dự án cá nhân full-stack (NestJS + React + PostgreSQL), làm từ đầu đến cuối: phân tích nghiệp vụ, thiết kế CSDL, API, giao diện, kiểm thử, CI và đo tải.

> *Realtime cinema ticketing for a multi-cinema chain. Solo full-stack project: NestJS, React, PostgreSQL, Redis. Proven no double-selling under 500 concurrent requests for the same seat.*

---

## Đọc nhanh trong 30 giây

| | |
|---|---|
| **Bài toán khó nhất** | Không bán trùng ghế khi hàng trăm người cùng bấm vào một ghế, kể cả khi thanh toán về trễ hoặc về hai lần |
| **Kết quả đo được** | 500 request đồng thời giữ **một** ghế: đúng 1 thành công, 499 bị từ chối gọn, 0 lỗi 5xx, 10/10 lần chạy trên CI |
| **Chịu tải** | 150 lượt/giây (~243 req/s) traffic hỗn hợp, 0 % lỗi, trên một laptop 4 lõi; 40 lần chạy tải, 0 ghế bán trùng ([báo cáo](docs/operations/load-test.md)) |
| **Thanh toán thật (Test mode)** | Chuyển khoản VietQR qua SePay, webhook có xác thực chữ ký HMAC, xử lý báo trùng, về trễ, sai số tiền |
| **Chất lượng** | Unit + integration test với Postgres/Redis thật (Testcontainers), E2E Playwright, CI chặn merge nếu coverage dưới 80 % (module lõi dưới 90 %) |
| **Quy mô** | 20 module backend, 4 khu giao diện theo vai trò, 600+ commit, 100+ pull request |

## Kỹ năng thể hiện qua dự án

- **Backend**: NestJS, thiết kế REST API có Swagger, phân quyền theo vai trò và theo rạp, hàng đợi BullMQ, worker tách riêng, xử lý webhook thanh toán idempotent.
- **Cơ sở dữ liệu**: PostgreSQL với Prisma; khóa hàng (`FOR UPDATE`, `SKIP LOCKED`), exclusion constraint chống chồng suất chiếu, partial unique index, migration expand-only. Ràng buộc quan trọng đặt ở tầng DB, có test chứng minh từng cái.
- **Realtime & hệ phân tán**: Socket.IO với Redis adapter (chạy nhiều instance API), outbox pattern, chỉ phát sự kiện sau khi transaction commit.
- **Frontend**: React 19, TypeScript, TanStack Query, Tailwind, shadcn/ui; sơ đồ ghế dùng được bằng bàn phím và trình đọc màn hình, đồng hồ đếm ngược theo giờ máy chủ.
- **Kiểm thử & vận hành**: Jest, Testcontainers, Playwright, k6; GitHub Actions; kịch bản sự cố (kill worker giữa chừng, SMTP lỗi, storage chết) đều có test tự động.
- **Bảo mật**: refresh token xoay vòng, chống IDOR (trả 404 thay vì 403), rate limit, helmet, `pnpm audit` sạch mức high/critical ([rà soát](docs/operations/security-review.md)).
- **Cách làm việc**: lập kế hoạch và lộ trình theo tuần ([PLAN](docs/development/PLAN.md), [ROADMAP](docs/development/ROADMAP.md)), conventional commits, mỗi tính năng một PR có review, ghi lại quyết định kỹ thuật và giới hạn đã biết.

## Tính năng theo vai trò

**Khách hàng**
- Xem phim đang chiếu (dữ liệu thật nhập từ TMDB), lịch chiếu theo rạp, tìm kiếm không dấu.
- Chọn ghế trên sơ đồ cập nhật realtime, ghế thường / VIP / ghế đôi, thêm bắp nước, áp voucher.
- Thanh toán bằng chuyển khoản VietQR (SePay); nhận vé PDF có mã QR qua email; hủy giữ ghế.

**Nhân viên rạp**
- Bán vé và bắp nước tại quầy (POS), in vé.
- Soát vé bằng mã QR, khóa ghế hỏng.

**Quản lý rạp**
- Điều phối lịch chiếu trên lưới thời gian theo phòng, tạo hàng loạt suất chiếu có xem trước.
- Theo dõi đơn, sự cố thanh toán, ca POS, tồn kho, phản hồi khách, hiệu suất rạp.

**Admin**
- Quản lý rạp, phòng (trình sửa sơ đồ ghế), phim, giá, combo, voucher, người dùng.
- Báo cáo doanh thu, đối soát thanh toán, hàng đợi đơn cần xử lý tay.

## Kiến trúc

```mermaid
flowchart LR
  Web[React SPA] -- REST --> API[NestJS API]
  Web <-- Socket.IO --> API
  API --> PG[(PostgreSQL)]
  API --> Redis[(Redis)]
  Worker[Worker BullMQ] --> PG
  Worker --> Redis
  Redis -. pub/sub sự kiện ghế .-> API
  API --> S3[(RustFS / S3)]
  Worker --> S3
  Worker --> SMTP[SMTP]
  Pay[SePay] -- webhook --> API
```

- **Giữ ghế**: một transaction khóa các ghế theo thứ tự cố định (không deadlock), ghế giữ có hạn; worker nhả ghế khi hết hạn. Sơ đồ chi tiết: [sequence-hold.md](docs/architecture/sequence-hold.md).
- **Thanh toán**: có thời gian ân hạn cho tiền về trễ; ca không tự xử lý được (ví dụ khách trả tiền khi ghế đã bán cho người khác) vào hàng đợi `NEEDS_REVIEW` cho admin.
- **Gửi vé**: outbox trong DB, worker tạo PDF và gửi email; sống sót qua worker bị kill, SMTP lỗi, storage tạm chết.
- Sơ đồ CSDL: [erd.md](docs/architecture/erd.md).

## Công nghệ

| Phần | Công nghệ |
|---|---|
| Backend | NestJS 12, Prisma 7, PostgreSQL 16, Redis 7, BullMQ, Socket.IO, zod, pino, Swagger |
| Frontend | React 19, TypeScript 6, Vite 8, Tailwind CSS 4, shadcn/ui, TanStack Query, React Router |
| Kiểm thử | Jest 30, Testcontainers, Playwright, k6 |
| Hạ tầng | Docker Compose, GitHub Actions, pnpm workspaces (monorepo), ESLint, Prettier, husky, commitlint |

## Kiểm thử và CI

Mỗi pull request chạy lint, typecheck, unit test, integration test trên Postgres và Redis thật, kiểm ngưỡng coverage, và E2E Playwright khi đổi code ứng dụng. Các kịch bản khó chạy riêng trên Linux:

| Kịch bản | Kiểm chứng |
|---|---|
| A | 500 request đồng thời giữ một ghế: đúng 1 thành công |
| B | Nhiều nhóm ghế giao nhau gửi cùng lúc: all-or-nothing, không deadlock |
| C | Báo thanh toán trùng, sai chữ ký, sai số tiền, về trễ, chạy song song với job hết hạn |
| D | Kill worker sau khi commit, SMTP lỗi, storage không truy cập được: không mất vé, không vé trùng |
| Shutdown | Gửi SIGTERM thật vào worker đang chạy job |

## Chạy thử trên máy

Cần Node.js 24, pnpm (`corepack enable`) và Docker.

```bash
cp .env.example .env
docker compose up -d       # Postgres, Redis, S3, hộp thư dev
pnpm install
pnpm db:deploy && pnpm db:seed
pnpm dev                   # web: http://localhost:5173 · API docs: http://localhost:3000/docs
```

Tài khoản mẫu và đầy đủ các bước (worker, SePay Test mode, test): **[Hướng dẫn kỹ thuật](docs/development/developer-guide.md)**.

## Giới hạn đã biết

Ghi rõ để người đọc đánh giá đúng:

- Chưa có bản demo public (giai đoạn deploy đang làm); hiện chạy local bằng Docker Compose.
- Môi trường demo một máy, không phải high availability.
- Hoàn tiền làm tay qua hàng đợi `NEEDS_REVIEW`, chưa tự động.
- Email gửi theo kiểu at-least-once: hiếm khi khách nhận hai thư, đổi lại không bao giờ mất vé.
- Số đo tải lấy trên một laptop dùng chung cho cả máy phát tải và máy chủ.

## Tài liệu

- [Hướng dẫn kỹ thuật](docs/development/developer-guide.md): cài đặt, lệnh, đặc tả API
- [Kế hoạch & thiết kế](docs/development/PLAN.md) · [Lộ trình](docs/development/ROADMAP.md) · [Quy ước đóng góp](CONTRIBUTING.md)
- [Kết quả load test](docs/operations/load-test.md) · [Rà soát bảo mật](docs/operations/security-review.md) · [Nhiều rạp](docs/product/multi-cinema.md)

---

Tác giả: [@viethung82nd](https://github.com/viethung82nd)

*This product uses the TMDB API but is not endorsed or certified by TMDB.*

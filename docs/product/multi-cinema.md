# Nhiều rạp (8.11)

Ticketify quản lý nhiều rạp. Mỗi rạp có phòng, suất chiếu và đơn hàng riêng, và đúng một Quản lý rạp. Danh mục phim, bảng giá, combo và voucher vẫn dùng chung cho toàn hệ thống. Riêng tồn kho bắp nước tính theo từng rạp (bảng `product_stocks`, ROADMAP C.2): giữ ghế trừ kho của rạp có suất chiếu, bán tại quầy trừ kho của rạp nhân viên chọn.

Thay cho D1 của `docs/product/use-cases.md` ("một rạp, phạm vi nhân viên là danh sách phòng"). Các quyết định bên dưới do Claude tự quyết ngày 07/12/2026, **chờ duyệt** (xem "Đã chốt" trong `ROADMAP.md`).

## Mô hình dữ liệu

```
cinemas 1──n rooms 1──n showtimes 1──n bookings
   │
   └──1──n cinema_managers n──1 users
```

- **`cinemas`**: `code` duy nhất (`^[A-Z0-9-]{2,20}$`, lưu chữ hoa), `name`, `address`, `phone`, `email`, `status` (`ACTIVE` | `INACTIVE`).
- **`cinema_managers`**: một dòng cho mỗi lần giao rạp cho một người, gồm `assigned_at` và `unassigned_at` (`NULL` khi người đó đang quản lý). Thay người thì đóng dòng cũ, không xóa, nên lịch sử còn nguyên.
- **`rooms.cinema_id`**: `NOT NULL`, FK `RESTRICT`. Tên phòng duy nhất **trong một rạp** (`UNIQUE (cinema_id, name)`), nên hai rạp có thể cùng có "Phòng 1".
- **Đơn hàng không có `cinema_id`.** Rạp của đơn suy ra từ `bookings → showtimes → rooms → cinemas`. Client không gửi được rạp cho đơn, và đơn cũ không cần backfill. Vì vậy:
- **Phòng không đổi được rạp khi đã có suất chiếu**: trigger `rooms_cinema_fixed` chặn `UPDATE rooms SET cinema_id` khi phòng có bất kỳ suất nào (kể cả suất đã hủy). Không API nào đổi rạp của phòng.

Ràng buộc trong DB (`20261207120000_multi_cinema`, liệt kê ở `apps/api/prisma/README.md`):

| Ràng buộc | Ý nghĩa |
|---|---|
| `cinemas_code_check` | Định dạng mã rạp |
| `cinema_managers_one_active` | `UNIQUE (cinema_id) WHERE unassigned_at IS NULL`: tối đa một quản lý đang hoạt động mỗi rạp |
| `cinema_managers_period_check` | `unassigned_at >= assigned_at` |
| trigger `rooms_cinema_fixed` | Phòng đã có suất không đổi rạp |

"**Ít nhất** một quản lý cho rạp `ACTIVE`" không viết được thành ràng buộc DB, nên service kiểm dưới khóa `cinemas … FOR UPDATE`: mở rạp cần có quản lý, rạp đang mở chỉ được thay quản lý chứ không gỡ.

### Migration

Migration **chỉ thêm**, không xóa dữ liệu: tạo rạp `MAIN` ("Ticketify", `ACTIVE`), gắn mọi phòng hiện có vào đó rồi mới đặt `NOT NULL`. Đặt vé chạy tiếp như cũ ngay sau khi deploy.

Ngoại lệ đã biết: rạp `MAIN` do migration tạo **chưa có quản lý** (migration không biết giao cho ai). Sau deploy, admin cần vào `/admin/cinemas` để giao quản lý và sửa địa chỉ. Seed tự làm việc này cho môi trường dev.

Hoàn tác: các bước nằm ở đầu `migration.sql` (xóa trigger, ràng buộc, cột `rooms.cinema_id`, hai bảng và enum; khôi phục `rooms_name_key`). Chỉ hoàn tác được khi chưa có hai phòng trùng tên ở hai rạp.

## Vai trò và phân quyền

| Vai trò | Được làm |
|---|---|
| `ADMIN` | Mọi rạp: tạo, sửa, mở, tạm ngưng, giao, thay, gỡ quản lý; danh mục phim dùng chung; vào được trang quản lý của bất kỳ rạp nào |
| `CINEMA_MANAGER` | Chỉ các rạp đang được giao: phòng và sơ đồ ghế, suất chiếu, đơn hàng, báo cáo. Không tạo rạp, không đổi trạng thái rạp, không giao quyền |
| Khách (`USER`) | Xem rạp đang hoạt động, lọc lịch chiếu theo rạp, đặt vé, xem đơn của mình |
| `POS_STAFF` | Từ 12/12/2026 (docs/product/staff.md, S14): mọi phòng của rạp được giao (`cinema_staff`), không đọc `staff_room_scopes` |
| `TICKET_CHECKER` | Phòng được chọn (`staff_room_scopes`), không chọn phòng nào = mọi phòng của rạp được giao |

- Phạm vi nhân viên của `CINEMA_MANAGER` (quầy POS, soát vé, báo ghế hỏng) giờ là **mọi phòng của các rạp đang quản lý**, tính từ `cinema_managers` (`common/room-scope.ts`), không còn từ `staff_room_scopes`. Các dòng `staff_room_scopes` cũ của quản lý vẫn nằm trong DB nhưng không còn được đọc.
- Chỉ giao rạp được cho tài khoản `CINEMA_MANAGER` chưa bị khóa (`422 NOT_A_CINEMA_MANAGER`). Đổi vai trò một người đang quản lý rạp bị từ chối (`409 USER_MANAGES_CINEMA`) cho tới khi admin giao rạp cho người khác.
- Một người có thể quản lý nhiều rạp.

### Cách chặn truy cập chéo rạp

Mọi route quản lý có dạng `/manager/cinemas/:cinemaId/...`. Mỗi request:

1. `JwtAuthGuard` xác thực; `RolesGuard` cho `CINEMA_MANAGER` hoặc `ADMIN`.
2. `CinemaAccessGuard` đọc `:cinemaId` từ **đường dẫn**, rồi `CinemasService.assertAccess`: `ADMIN` cần rạp tồn tại; `CINEMA_MANAGER` cần một dòng `cinema_managers` của chính mình với `unassigned_at IS NULL`. Không đạt → `404 CINEMA_NOT_FOUND` (không tiết lộ rạp có tồn tại hay không). Thiếu user, thiếu tham số hoặc id sai định dạng cũng trả 404.
3. Service chạy **trong phạm vi rạp đó**: tìm phòng bằng `{ id, cinemaId }`, khóa phòng hoặc suất bằng câu SQL có `JOIN rooms … AND r.cinema_id = …`. Id phòng hay suất của rạp khác trả `404 ROOM_NOT_FOUND` / `SHOWTIME_NOT_FOUND`, không sửa gì.
4. Không route quản lý nào đọc `cinemaId` từ body hay query: `cinemaId` trong body tạo phòng bị bỏ qua, trong query danh sách đơn bị ghi đè bằng rạp trên đường dẫn.

Quyền được kiểm lại ở **mỗi request** từ DB, nên bị thay khỏi rạp là mất quyền ngay, dù access token cũ còn hạn.

## API

### Admin (`ADMIN`)

| Method | Đường dẫn | Ghi chú |
|---|---|---|
| `GET` | `/admin/cinemas` | Mọi rạp, quản lý hiện tại, số phòng |
| `POST` | `/admin/cinemas` | `managerId` có thì rạp mở `ACTIVE` ngay, không có thì `INACTIVE`. `409 CINEMA_CODE_TAKEN` |
| `GET` | `/admin/cinemas/:cinemaId` | Kèm `managerHistory`, mới nhất trước |
| `PATCH` | `/admin/cinemas/:cinemaId` | Tên, địa chỉ, SĐT, email; mã không đổi |
| `PATCH` | `/admin/cinemas/:cinemaId/status` | `ACTIVE` cần quản lý (`409 CINEMA_HAS_NO_MANAGER`) |
| `PUT` | `/admin/cinemas/:cinemaId/manager` | Giao hoặc thay; giao lại đúng người hiện tại không làm gì |
| `DELETE` | `/admin/cinemas/:cinemaId/manager` | Chỉ khi rạp `INACTIVE` (`409 CINEMA_MANAGER_REQUIRED`) |

Mọi thay đổi quản lý và trạng thái ghi audit log (`cinema.manager_assigned`, `cinema.manager_removed`, `cinema.status_changed`). `PUT` cho việc giao quản lý theo cùng kiểu với `PUT /admin/users/:id/rooms`.

Các route admin cũ thêm bộ lọc `?cinemaId=`: `GET /admin/rooms`, `GET /admin/showtimes`, `GET /admin/bookings`. `POST /admin/rooms` nhận `cinemaId`; **bỏ trống chỉ được khi hệ thống có đúng một rạp** (giữ tương thích cho client cũ), ngược lại `422 CINEMA_REQUIRED`.

### Quản lý rạp (`CINEMA_MANAGER`, `ADMIN`)

| Method | Đường dẫn |
|---|---|
| `GET` | `/manager/cinemas` (rạp đang được giao, mọi trạng thái) |
| `GET` | `/manager/cinemas/:cinemaId` |
| `GET`, `POST` | `/manager/cinemas/:cinemaId/rooms` |
| `GET`, `PATCH`, `DELETE` | `/manager/cinemas/:cinemaId/rooms/:roomId` |
| `PATCH` | `/manager/cinemas/:cinemaId/rooms/:roomId/seats` |
| `GET` | `/manager/cinemas/:cinemaId/showtimes?date=` |
| `GET` | `/manager/cinemas/:cinemaId/showtimes/preview` |
| `POST` | `/manager/cinemas/:cinemaId/showtimes` |
| `POST` | `/manager/cinemas/:cinemaId/showtimes/:showtimeId/cancel` |
| `GET` | `/manager/cinemas/:cinemaId/bookings` (cùng bộ lọc với `/admin/bookings`) |
| `GET` | `/manager/cinemas/:cinemaId/reports?from=&to=` |

Body, kiểm tra và mã lỗi giống hệt route admin tương ứng: cùng service, chỉ thêm phạm vi rạp. **Không có sửa suất chiếu**: giá được chốt lúc tạo suất, nên đổi suất là hủy rồi tạo lại (như admin).

### Khách

| Method | Đường dẫn | Ghi chú |
|---|---|---|
| `GET` | `/cinemas` | Rạp `ACTIVE`, theo tên |
| `GET` | `/cinemas/:id` | Rạp `INACTIVE` hoặc không tồn tại → `404 CINEMA_NOT_FOUND` |
| `GET` | `/showtimes?movieId=&date=&cinemaId=` | `cinemaId` không bắt buộc; bỏ trống = mọi rạp `ACTIVE` |
| `GET` | `/showtimes/dates?movieId=&cinemaId=` | như trên |

Thay đổi tương thích ngược (chỉ **thêm** trường): suất chiếu, sơ đồ ghế, đơn hàng (`GET /bookings/:id`, `/me/bookings`) có thêm `cinema` (`id`, `code`, `name`, sơ đồ ghế và đơn có thêm `address`). Lịch chiếu cho khách ẩn suất của rạp `INACTIVE`.

## Đặt vé, thanh toán, giao vé

- Giữ ghế (`POST /bookings`) đọc trạng thái rạp trong cùng câu SQL đọc suất chiếu; rạp `INACTIVE` → `422 CINEMA_INACTIVE`. Body giữ ghế không có `cinemaId` (gửi kèm → `400`, do `forbidNonWhitelisted`).
- Khóa Redis, khóa advisory và khóa ghế vẫn theo `showtime_id` (id toàn cục), nên ghế giữ ở suất này không chặn suất khác, dù cùng hay khác rạp.
- IPN, return URL, querydr, idempotency, hết hạn giữ ghế, outbox và worker **không đổi**: chúng tìm đơn theo `txnRef` / `bookingId`, không bao giờ đọc rạp từ dữ liệu cổng thanh toán. Rạp của thư, vé PDF và thông báo được đọc từ DB qua `showtime → room → cinema` lúc worker giao vé.
- Tạm ngưng rạp không động tới đơn đã có: đơn đang chờ vẫn thanh toán được, vé đã bán vẫn soát được. Đơn **mới** bị chặn ở cả web lẫn quầy POS (POS giữ ghế qua cùng `BookingService.hold`).
- Thư xác nhận, vé PDF, vé in tại quầy, trang đơn hàng có thêm tên và địa chỉ rạp.

## Báo cáo theo rạp

`GET /manager/cinemas/:cinemaId/reports?from=&to=` (mặc định 7 ngày gần nhất, tối đa 31 ngày, `from > to` → `400`). Một câu SQL, tính trên các suất **bắt đầu** trong các ngày rạp đó (giờ Việt Nam):

| Chỉ số | Cách tính |
|---|---|
| `totalBookings` | Đơn của các suất đó, mọi trạng thái |
| `confirmedBookings` | Đơn `CONFIRMED` |
| `revenue` | Tổng payment `SUCCESS` của đơn `CONFIRMED`. Payment `PENDING`, `FAILED`, `REFUND_REQUIRED` (thanh toán trùng), `REFUNDED` không tính; đơn `NEEDS_REVIEW` không tính. Mỗi đơn có tối đa một payment `SUCCESS` (partial unique `payments_booking_id_success_key`) |
| `showtimeCount` | Suất `SCHEDULED` (bỏ suất đã hủy) |
| `soldSeats` / `sellableSeats` | Ghế `SOLD` / ghế không bị `BLOCKED` của các suất đó |
| `occupancyRate` | `soldSeats / sellableSeats`, `null` khi không có ghế nào |

Khoảng ngày không có suất trả về toàn số 0 và `occupancyRate: null`.

Báo cáo doanh thu toàn hệ thống (`/admin/reports`, 8.10) tính theo ngày xác nhận đơn, nên con số có thể khác báo cáo này (tính theo ngày chiếu).

## Giao diện

- **Admin**: trang `/admin/cinemas` (menu "Nội dung & Rạp" → "Rạp"): danh sách, thêm, sửa, mở hoặc tạm ngưng, giao, thay, gỡ quản lý, lịch sử quản lý, nút "Trang rạp" mở trang quản lý của rạp đó. Danh sách phòng, suất chiếu, đơn hàng ghi tên rạp; thêm phòng phải chọn rạp.
- **Quản lý rạp**: đăng nhập vào `/manager`. Quản lý một rạp thì vào thẳng rạp đó; nhiều rạp thì chọn từ danh sách, và có ô chọn rạp ở trang tổng quan. Trang tổng quan có thông tin rạp và báo cáo theo khoảng ngày. Các trang phòng, sơ đồ ghế, suất chiếu, đơn hàng là **chính các trang của admin**: dưới `/manager/cinemas/:cinemaId/…` chúng gọi API `/manager/cinemas/:cinemaId/…` (`features/cinemas/workspace.ts`). Bảng giao dịch thanh toán chỉ có ở admin. Quầy POS và soát vé vẫn ở `/staff`.
- **Khách**: trang phim và trang "Lịch chiếu" có thêm bước chọn rạp (mặc định "Tất cả rạp"); mỗi suất ghi tên rạp; phòng nhóm theo "rạp · phòng". Trang chọn ghế, chi tiết đơn, vé của tôi ghi tên (và địa chỉ) rạp.

## Kiểm thử

- `test/integration/cinemas/multi-cinema.int-spec.ts`: tạo rạp, quy tắc một quản lý và audit; quản lý chỉ thấy rạp mình (id rạp khác, id phòng hoặc suất của rạp khác qua đường dẫn rạp mình, `cinemaId` trong body và query); mất quyền ngay khi bị thay; khách, `POS_STAFF`, `TICKET_CHECKER`, `STAFF` bị chặn ở route quản lý; khách duyệt và đặt vé theo rạp; rạp `INACTIVE` không nhận giữ ghế; số liệu báo cáo; trigger giữ rạp của phòng.
- `test/integration/schema/db-constraints.int-spec.ts`: ba ràng buộc mới.
- E2E (`apps/web/e2e`): luồng đặt vé và thanh toán chạy trên seed có hai rạp.
- **Chưa đo lại** mục tiêu 1.000 người dùng đồng thời (`docs/operations/load-test.md`). Câu SQL giữ ghế có thêm một `JOIN rooms, cinemas` theo khóa chính; chưa có số đo.

# Kế hoạch triển khai 10 use case mở rộng

Lập ngày 03/12/2026, đối chiếu với `apps/api/prisma/schema.prisma`, các controller hiện có và ROADMAP "Đã chốt". Mỗi use case ghi phần **đã có** và phần **cần làm**. Mọi lựa chọn Claude tự quyết khi làm được ghi vào ROADMAP "Đã chốt" với nhãn **chờ duyệt**.

## 0. Quyết định nền (Claude quyết 04/12/2026, chờ duyệt)

Chủ dự án giao Claude tự quyết ngày 04/12/2026.

| # | Mâu thuẫn với PLAN | Quyết định |
|---|---|---|
| D1 | Use case nói tới **cụm rạp** (`cinema_scope`, tồn kho theo rạp, lọc theo rạp); PLAN chốt **một rạp** | **Giữ một rạp.** Phạm vi của nhân viên là **danh sách phòng** (`staff_room_scopes`). Kiểm tra 403 theo phòng thay cho theo rạp. Tồn kho combo tính chung toàn rạp. Báo cáo lọc theo phòng hoặc định dạng phòng |
| D2 | **Refunded / hoàn tiền / hủy**; PLAN chốt không hủy, không hoàn | Không hoàn tiền tự động. Thêm `PaymentStatus.REFUNDED` (migration chỉ thêm giá trị). Admin đánh dấu tay `REFUND_REQUIRED → REFUNDED` sau khi đã hoàn tiền bên ngoài hệ thống, ghi chú bắt buộc, có `AuditLog` |
| D3 | OTP qua SĐT nhưng không có nhà cung cấp SMS | OTP **chỉ qua email** (SMTP sẵn có), dùng khi đổi email. Đổi SĐT chỉ cần nhập lại mật khẩu |
| D4 | Kênh bán POS/Kiosk chưa tồn tại | Thêm `Booking.channel` (`WEB` mặc định, `POS`, `KIOSK`). Màn hình POS tối giản cho `POS_STAFF` nếu còn thời gian (nằm trong danh sách cắt giảm). Kiosk chỉ có giá trị enum |
| D5 | Điều kiện đánh giá phim (C06) | Đủ điều kiện khi có vé `CHECKED_IN`, **hoặc** đơn `CONFIRMED` mà suất đã kết thúc. Mỗi user **một đánh giá cho mỗi phim** (unique `user_id, movie_id`), sửa được |

## 1. Thứ tự

1. **W0 Nền tảng**: migration enum/cột dùng chung (role mới, `RoomFormat` + `Room.format`, `Booking.channel`, `PaymentStatus.REFUNDED`), đồng bộ `packages/shared`.
2. **W1 Admin danh mục**: A03 → A02 → A06 → A04.
3. **W2 Customer**: C03 → C02 → C06.
4. **W3 Hệ thống & báo cáo**: A08 → A09 → A10.

**Thứ tự cắt giảm nếu thiếu thời gian:** màn hình POS (D4) → xuất PDF của A10 → upload sao kê của A09 → job hết hạn điểm của C02.

## 2. Admin danh mục & giá

### UC-A03 Danh mục phim
- **Đã có:** CRUD phim, thể loại, poster/ảnh nền, `ageRating` (P, K, T13, T16, T18, C), `status`, `releaseDate`, `duration`.
- **Schema:** thêm cột nullable `director`, `cast` (text[]), `language`, `subtitle`, `trailer_url`, `end_date` (date). Thêm CHECK `duration > 0` và `end_date IS NULL OR end_date >= release_date` (SQL viết tay).
- **API:**
  - `trailerUrl` phải là https, host thuộc YouTube/Vimeo;
  - khi chuyển `ENDED` hoặc lùi `endDate` mà còn suất `SCHEDULED` có `startsAt > now`: trả `409 MOVIE_HAS_OPEN_SHOWTIMES { count, firstAt }`; nếu request có `force=true` thì lưu nhưng không tự hủy suất.
- **Web:** form admin có các trường mới, khi gặp 409 thì hỏi xác nhận rồi gửi lại với `force`. Trang phim hiện trailer nhúng và thông tin mới.
- **Test:** DTO, CHECK ở DB, 409 rồi `force`. Cập nhật `docs/architecture/erd.md`.

### UC-A02 Thiết kế sơ đồ ghế
- **Đã có:** `Room(rows, cols)`, `Seat(type, coupleGroup, isActive)` (`COUPLE` = Sweetbox), `PATCH /admin/rooms/:id/seats` kiểm tra cặp. Sơ đồ đang bị khóa (`409 ROOM_IN_USE`) khi phòng còn suất sắp chiếu.
- **Cốt lõi:** cho phép lưu khi đã có suất, chỉ áp dụng cho suất tạo sau. Cách làm:
  - snapshot `seat_type`, `couple_group` vào `showtime_seats` (backfill trong migration);
  - sơ đồ ghế của suất và luồng giữ ghế đọc snapshot;
  - bỏ `ROOM_IN_USE` cho việc đổi loại ghế, bật/tắt ghế, ghép cặp.
- **Lối đi:** ô lối đi không sinh `ShowtimeSeat`; đánh số ghế bỏ qua lối đi.
- **Đổi rows/cols:** ô mới thì INSERT. Ô bị cắt thì xóa nếu chưa từng có `ShowtimeSeat`, ngược lại `isActive=false`.
- **Validate ghế đôi:** đúng 2 ô liền kề cùng hàng, không phải lối đi, không trùng nhóm. Trả `violations[]`. Nhãn hiển thị `J07-J08`.
- **Web:** builder dạng lưới (Standard / VIP / Sweetbox / Lối đi), đếm số ghế theo loại, cảnh báo "N suất sắp chiếu giữ sơ đồ cũ".
- **Test:** ghế đôi lẻ hoặc chồng nhau thì 422. Lưu sơ đồ khi có suất đang bán thì sơ đồ và giá của suất cũ không đổi, vé đã bán vẫn check-in được. Suất mới dùng sơ đồ mới. Lưu sơ đồ song song với tạo suất.

### UC-A06 Bảng giá vé động
- **Đã có:** `SeatPrice(seatType × dayType)`, `Holiday`, giá chốt vào `ShowtimeSeat.price` lúc tạo suất (đổi bảng giá không ảnh hưởng đơn đã xuất).
- **Schema:**
  - enum `RoomFormat` (`F2D, F3D, IMAX, F4DX`) và `Room.format`;
  - bảng `time_slots(code, start_time, end_time)` theo `CINEMA_TZ`, được vắt qua nửa đêm;
  - bảng `price_rules(room_format?, seat_type?, day_type?, time_slot?, price, priority, valid_from, valid_to?, is_active)`; NULL nghĩa là áp cho mọi giá trị.
- **Chọn luật:** lấy các luật đang hiệu lực và khớp. Sắp theo `priority` giảm dần, rồi luật cụ thể hơn (ít NULL hơn) đứng trước. Không luật nào khớp thì dùng `SeatPrice` cũ.
- **Xung đột:** hai luật cùng `priority`, cùng bộ điều kiện, khoảng ngày giao nhau thì `409 PRICE_RULE_CONFLICT`. Khung giờ chồng nhau thì 422.
- **API:** CRUD `/admin/price-rules`, `/admin/time-slots`. Preview suất chiếu trả giá từng loại ghế kèm luật đã khớp.
- **Test:** bảng trường hợp của hàm chọn luật (ranh giới giờ, ngày lễ, múi giờ). Sửa luật sau khi mở bán thì giá cũ không đổi.

### UC-A04 Combo & tồn kho
- **Đã có:** `Combo(price, isActive)`, `BookingCombo` (snapshot).
- **Schema:**
  - bảng `products(name, stock_quantity CHECK >= 0, is_active)`;
  - bảng `combo_items(combo_id, product_id, quantity)`;
  - `combos.is_on_sale`;
  - trạng thái giữ hàng theo đơn để trả lại idempotent.
- **Giữ hàng khi giữ ghế** (cùng khuôn với voucher 5.2):
  - `UPDATE products SET stock_quantity = stock_quantity - n WHERE id = $1 AND stock_quantity >= n`, sắp theo id;
  - không cập nhật được thì `409 COMBO_OUT_OF_STOCK`;
  - đơn `EXPIRED` thì trả hàng trong cùng transaction nhả ghế, đúng một lần; `CONFIRMED` coi là đã tiêu thụ.
- **Test:** race 50 người tranh 10 suất combo cuối. Hết hạn thì trả hàng. Gửi lại idempotency key không trừ hai lần.

## 3. Customer

### UC-C03 Vé đã đặt
- **Đã có:** `GET /bookings`, `GET /bookings/:id`, PDF vé có QR, check-in, `my-bookings-page.tsx`.
- **API:**
  - `GET /bookings?tab=upcoming|history`. `upcoming` gồm `CONFIRMED` có suất chưa kết thúc và `PENDING` còn hạn; còn lại vào `history`;
  - chi tiết đơn có combo, phòng và `qrPayload` theo từng vé. Chỉ trả QR khi đơn `CONFIRMED`, vé `ISSUED` và suất chưa kết thúc; ngược lại `null` kèm lý do.
- **Đồng bộ:** check-in ghi outbox `ticket.checked_in`, phát WebSocket tới user, UI khóa QR ngay.
- **Web:** 2 tab, QR hiển thị trên trang.
- **Test:** đơn của người khác thì 404. Vé đã check-in không có QR. Event realtime phát đúng.

### UC-C02 Hồ sơ & hạng thành viên
- **Schema:**
  - `users` thêm `date_of_birth`, `tier` (`MEMBER/VIP/VVIP`), `lifetime_spend`;
  - bảng `loyalty_point_ledger(user_id, delta, reason EARN|REDEEM|REFUND|EXPIRE|ADJUST, booking_id?, expires_at?)` với partial unique cho một `EARN` mỗi đơn;
  - bảng `email_otps`;
  - `Booking.points_used`, `points_discount`.
- **Cộng điểm:** `booking.confirmed` cộng điểm theo `total`, tăng `lifetime_spend`, nâng hạng theo ngưỡng. Idempotent.
- **Tiêu điểm:** lúc giữ ghế, khóa user `FOR UPDATE`, kiểm tra số dư, ghi `REDEEM`. Đơn `EXPIRED` thì ghi `REFUND` trả lại.
- **Hết hạn điểm:** job hằng ngày theo chu kỳ năm.
- **API:** `PATCH /me`, `POST /me/password` (cần mật khẩu cũ, thu hồi refresh token), OTP đổi email, `GET /me/points`.
- **Test:** tiêu vượt số dư thì 422. Tiêu song song không âm. Nâng hạng đúng ngưỡng. Event giao hai lần không cộng điểm hai lần.

### UC-C06 Đánh giá phim
- **Schema:** bảng `reviews(user_id, movie_id, rating 1–5, content, status VISIBLE|PENDING|HIDDEN)` unique `(user_id, movie_id)`. `movies.avg_rating`, `review_count`.
- **Luồng:**
  - điều kiện đủ như D5;
  - lọc từ cấm sau khi chuẩn hóa bỏ dấu; trúng thì `PENDING` chờ admin duyệt;
  - tính lại điểm phim trong cùng transaction.
- **API:** danh sách và tạo/sửa review theo phim, admin duyệt/ẩn, có rate limit.
- **Test:** chưa đủ điều kiện thì 403. Gửi trùng thì 409. Hai request song song chỉ một thành công. Điểm trung bình đúng.

## 4. Hệ thống & báo cáo

### UC-A08 Người dùng & phân quyền
- **Schema:**
  - role `CINEMA_MANAGER`, `POS_STAFF`, `TICKET_CHECKER` (giữ `STAFF` để tương thích);
  - bảng `staff_room_scopes`;
  - `users.locked_at`, `locked_reason`.
- **Ma trận quyền:** đặt trong `packages/shared`, dùng chung cho guard API và menu web. Guard phạm vi theo phòng.
- **Khóa tài khoản:** chặn login và refresh, thu hồi refresh token, ghi audit. Không tự khóa mình, không gỡ admin cuối cùng.
- **Test:** ma trận vai trò × endpoint. Nhân viên phòng 1 thao tác trên phòng 2 thì 403. Tài khoản bị khóa thì refresh trả 401.

### UC-A09 Quản lý & đối soát giao dịch
- **Tìm kiếm:** mở rộng `/admin/bookings`: mã đơn, `txnRef`, `providerTransactionId`, email/SĐT (escape `%`/`_`), trạng thái, khoảng thời gian.
- **Kiểm tra lại với cổng:** `POST /admin/payments/:id/recheck` chỉ hết hạn đơn khi đã quá hạn giữ ghế (SePay không có API tra cứu; tiền về chỉ qua webhook).
- **Đánh dấu hoàn tiền:** `POST /admin/payments/:id/mark-refunded` (D2).
- **Đối soát sao kê:**
  - bảng `reconciliation_batches` (hash file unique) và `reconciliation_lines` (`RECONCILED | MISSING_IN_SYSTEM | MISSING_IN_STATEMENT | AMOUNT_MISMATCH`);
  - `payments.reconciled_at`;
  - import CSV.
- **Test:** recheck chạy song song không xuất vé trùng. Import cùng file hai lần cho kết quả y hệt. Dùng lại `test/support/payment-invariants.ts`.

### UC-A10 Thống kê & báo cáo
- **Chỉ số:** doanh thu vé, doanh thu combo, giảm giá (voucher và điểm), doanh thu thuần (Paid − REFUNDED), số vé, tỷ lệ lấp đầy. Lọc theo khoảng ngày, phim, định dạng phòng, kênh bán, phòng.
- **Xuất file:** xlsx (`exceljs`) và PDF (`pdfkit`) theo bộ lọc hiện tại, giới hạn 92 ngày.
- **Test:** tổng trên báo cáo bằng tổng payment SUCCESS trừ REFUNDED trong cùng kỳ. Tổng các dòng xlsx bằng số trên dashboard.

## 5. Quy ước
- Mỗi UC chia 2–4 PR nhỏ hoặc một PR nhiều commit nhỏ (db → api → web → docs). Merge commit, chỉ merge khi CI xanh.
- Migration chỉ thêm (expand-only).
- Enum mới phải cập nhật `packages/shared`, rồi chạy `pnpm --filter @ticketify/shared build`.
- Bảng hoặc cột mới phải thêm vào `docs/architecture/erd.md`.

## 6. Tiến độ

- [x] W0 Nền tảng
- [x] UC-A03 Danh mục phim
- [x] UC-A02 Sơ đồ ghế
- [x] UC-A06 Bảng giá động
- [x] UC-A04 Combo & tồn kho
- [x] UC-C03 Vé đã đặt
- [x] UC-C02 Hồ sơ & hạng thành viên
- [x] UC-C06 Đánh giá phim
- [x] UC-A08 Người dùng & phân quyền
- [x] UC-A09 Đối soát giao dịch
- [x] UC-A10 Báo cáo

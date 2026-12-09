# Phân hệ nhân viên rạp (`/staff/*`, UC-S01–S06)

Lập ngày 05/12/2026. Chủ dự án giao Claude tự quyết; các quyết định dưới đây đều **chờ duyệt**.

## Quyết định

| # | Vấn đề | Quyết định |
|---|---|---|
| S1 | Brief nói "cụm rạp" (`cinema_scope`) | Giữ D1: một rạp, phạm vi nhân viên tính theo **phòng** (`staff_room_scopes`). Chỉ báo "Đang trực" liệt kê phòng. ADMIN và `STAFF` cũ: mọi phòng. **Từ 07/12/2026 (8.11, `docs/MULTI_CINEMA.md`)**: có nhiều rạp; phạm vi của `CINEMA_MANAGER` là mọi phòng của các rạp được giao, `POS_STAFF` và `TICKET_CHECKER` vẫn theo phòng |
| S2 | Màu `#FACC15`, nền `#0f1115` | Giữ token đã chốt 04/12 (brand `#fcfc65`, nền `#0e0f12`) như admin layout |
| S3 | Quyền | Thêm `POS_SELL` (POS_STAFF, CINEMA_MANAGER) và `SEAT_INCIDENT` (TICKET_CHECKER, STAFF, CINEMA_MANAGER). ADMIN có mọi quyền. POS_STAFF không khóa ghế, không soát vé |
| S4 | Khách vãng lai | Đơn quầy là booking thường với `channel = POS`, chủ đơn là nhân viên bán, `customer_phone` tùy chọn. Đơn POS **không** cộng điểm thưởng |
| S5 | Thanh toán tại quầy | `PaymentProvider.CASH` / `CARD_POS`. Thanh toán ghi nhận ngay qua `settlePayment()` như mọi cổng khác |
| S6 | Giảm giá đối tượng (UC-S04) | HSSV/U22 giảm 20%, Trẻ em/Người cao tuổi giảm 30% giá ghế, làm tròn xuống bội số 1.000đ. Hằng số trong `packages/shared` (chưa có màn hình admin). Bắt buộc xác nhận đã kiểm tra giấy tờ |
| S7 | Số ghế mỗi đơn quầy | Tối đa 10 (online vẫn 6) |
| S8 | Ghế lẻ | Chỉ áp dụng ở quầy: cảnh báo, chốt được khi nhân viên ghi đè có lý do (`AuditLog`). Luồng online không đổi |
| S9 | Bắp nước không kèm vé (UC-S02) | Bảng `concession_orders`, trừ thẳng tồn kho trong cùng transaction. Từ 10/12/2026 (ROADMAP C.2): đơn ghi `cinema_id` và trừ `product_stocks` của rạp đó |
| S10 | Ghế hỏng (UC-S06) | `ShowtimeSeatStatus.BLOCKED` và bảng `seat_incidents`. Theo suất, hoặc cả phòng (mọi suất chưa kết thúc, và suất tạo mới trong lúc sự cố còn mở được tạo sẵn ghế BLOCKED; không đụng `seats.is_active` nên mở lại là trả ghế về nguyên trạng). Khóa tất cả hoặc không ghế nào: có ghế HELD/SOLD thì `409` |
| S11 | Check-in đã dùng | Trả giờ soát và tên nhân viên đã soát. Không lưu thiết bị |
| S12 | In vé | Trang in khổ 80 mm bằng CSS `@media print` của trình duyệt. In lại ghi `AuditLog` |

## Milestone

- [x] M0 Nền tảng: migration `20261205100000_staff_counter`, enum/quyền dùng chung, helper `common/room-scope.ts`
- [x] M1 `StaffLayout`, route guard, `GET /staff/scope`, `GET /staff/showtimes`
- [x] M2 POS vé và giảm giá đối tượng (UC-S01, S04)
- [x] M3 POS bắp nước, tra cứu và in vé (UC-S02, S03)
- [x] M4 Check-in QR (UC-S05)
- [x] M5 Khóa ghế sự cố (UC-S06)
- [x] M6 Kiểm thử tích hợp, seed tài khoản nhân viên, tài liệu

## Còn thiếu

- Bộ chọn suất ở quầy đếm "còn N" vẫn tính cả ghế BLOCKED là ghế trống.
- Tiến độ soát vé cập nhật bằng polling 5 giây, chưa qua realtime.
- Bán bắp nước không gắn với phòng nên không lọc theo phạm vi phòng của nhân viên.

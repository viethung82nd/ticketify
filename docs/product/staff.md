# Phân hệ nhân viên rạp (`/staff/*`, UC-S01–S06)

Lập ngày 05/12/2026. Chủ dự án giao Claude tự quyết; các quyết định dưới đây đều **chờ duyệt**.

## Quyết định

| # | Vấn đề | Quyết định |
|---|---|---|
| S1 | Brief nói "cụm rạp" (`cinema_scope`) | Giữ D1: một rạp, phạm vi nhân viên tính theo **phòng** (`staff_room_scopes`). Chỉ báo "Đang trực" liệt kê phòng. ADMIN và `STAFF` cũ: mọi phòng. **Từ 07/12/2026 (8.11, `docs/product/multi-cinema.md`)**: có nhiều rạp; phạm vi của `CINEMA_MANAGER` là mọi phòng của các rạp được giao, `POS_STAFF` và `TICKET_CHECKER` vẫn theo phòng |
| S2 | Màu `#FACC15`, nền `#0f1115` | Giữ token đã chốt 04/12 (brand `#fcfc65`, nền `#0e0f12`) như admin layout |
| S3 | Quyền | Thêm `POS_SELL` (POS_STAFF, CINEMA_MANAGER) và `SEAT_INCIDENT` (TICKET_CHECKER, STAFF, CINEMA_MANAGER). ADMIN có mọi quyền. POS_STAFF không khóa ghế, không soát vé |
| S4 | Khách vãng lai | Đơn quầy là booking thường với `channel = POS`, chủ đơn là nhân viên bán, `customer_phone` tùy chọn. Đơn POS **không** cộng điểm thưởng |
| S5 | Thanh toán tại quầy | `PaymentProvider.CASH` / `CARD_POS`. Thanh toán ghi nhận ngay qua `settlePayment()` như mọi cổng khác |
| S6 | Giảm giá đối tượng (UC-S04) | **Đã bỏ (12/12/2026, chủ dự án chốt)**: quầy bán mọi ghế đúng giá suất, không chọn đối tượng, không kiểm giấy tờ. `POST /staff/pos/bookings/:id/checkout` chỉ còn `method`, `cashReceived`, `orphanOverrideReason`, `managerDiscount` (UC-M06); gửi thêm `seats`/`audience`/`verified` bị `400 VALIDATION_FAILED`. Dữ liệu cũ giữ nguyên: cột `booking_seats.audience`/`audience_discount` và tiền các đơn đã bán; in lại vé cũ vẫn đúng số tiền đã thu. `AUDIENCE_DISCOUNT_PERCENT`/`audienceDiscount` chỉ còn dùng khi đổi vé (UC-M05) một đơn cũ có giảm giá |
| S7 | Số ghế mỗi đơn quầy | Tối đa 10 (online vẫn 6) |
| S8 | Ghế lẻ | Chỉ áp dụng ở quầy: cảnh báo, chốt được khi nhân viên ghi đè có lý do (`AuditLog`). Luồng online không đổi |
| S9 | Bắp nước không kèm vé (UC-S02) | Bảng `concession_orders`, trừ thẳng tồn kho trong cùng transaction. Từ 10/12/2026 (ROADMAP C.2): đơn ghi `cinema_id` và trừ `product_stocks` của rạp đó |
| S10 | Ghế hỏng (UC-S06) | `ShowtimeSeatStatus.BLOCKED` và bảng `seat_incidents`. Theo suất, hoặc cả phòng (mọi suất chưa kết thúc, và suất tạo mới trong lúc sự cố còn mở được tạo sẵn ghế BLOCKED; không đụng `seats.is_active` nên mở lại là trả ghế về nguyên trạng). Khóa tất cả hoặc không ghế nào: có ghế HELD/SOLD thì `409` |
| S11 | Check-in đã dùng | Trả giờ soát và tên nhân viên đã soát. Không lưu thiết bị |
| S12 | In vé | Trang in khổ 80 mm bằng CSS `@media print` của trình duyệt. In lại ghi `AuditLog` |
| S14 | Quầy theo rạp, ca quầy (12/12/2026, chủ dự án chốt nghiệp vụ) | `POS_STAFF` trực **toàn bộ phòng của rạp được giao** (`cinema_staff`), phòng thêm sau tự có; `staff_room_scopes` chỉ còn cho `TICKET_CHECKER` (quản lý chọn phòng cho nhân viên cửa; chọn phòng cho nhân viên quầy trả `422 NOT_SCOPED_ROLE`). Migration `20261212200000_pos_counter_by_cinema` suy ra rạp của POS_STAFF chưa có rạp từ các phòng đã gán (chỉ khi mọi phòng thuộc một rạp), xóa phòng đã gán của POS_STAFF, liệt kê tài khoản không suy ra được trong NOTICE. Header quầy không còn chip "Đang trực"; cửa giữ nguyên. Danh sách suất ở quầy: mỗi hàng một suất (phim, giờ, phòng, ghế còn), lọc Tất cả/từng phòng; `GET /staff/showtimes` trả thêm `goodSeatCount`/`goodSeatsLeft`: ghế AVAILABLE trong nửa giữa các hàng và nửa giữa các cột (`GOOD_SEAT_ZONE` trong `packages/shared`), đếm một truy vấn cho cả ngày. Ca quầy (UC-M08): chưa mở ca thì giữ ghế, chốt đơn, bán bắp nước đều trả `409 POS_SHIFT_REQUIRED` (không còn tự mở ca khi bán); mỗi người tối đa một ca OPEN (index `pos_shifts_staff_id_open_key`). Nhân viên kết ca bằng `POST /staff/pos-shifts/:id/request-close` với `countedCash` và `note`: lưu tiền đếm, tiền kỳ vọng, chênh lệch (không sửa số), ghi AuditLog `pos_shift.handed_over`; quản lý vẫn chốt ca như MC-15. Ca đã kết nhưng quản lý chưa chốt (CLOSE_REQUESTED) không chặn ca mới: ràng buộc chỉ tính ca OPEN. Hoàn tiền mặt tại quầy trừ vào ca OPEN của nhân viên đã gửi yêu cầu (ở rạp đó); nếu họ không còn ca mở thì trừ vào ca của quản lý duyệt (tự mở, tiền lẻ 0). Tiền bù đổi vé luôn vào ca của quản lý làm đổi vé. Tóm tắt ca thêm số đơn và doanh thu vé / bắp nước và 20 giao dịch gần nhất. "Còn N" ở danh sách suất là `seatsLeft` của server: chỉ ghế AVAILABLE, ghế BLOCKED không tính. Tra cứu tại quầy trả `customerPhone` đã che từ server |
| S15 | Giảm giá quản lý ở quầy (UC-M06, 12/12/2026, **chủ dự án chốt**) | Tối đa **100%** số tiền phải trả, **không** có trần theo % hay theo ca. Điều kiện: PIN của quản lý rạp đó (hoặc ADMIN), nhân viên quầy không tự duyệt được; lý do bắt buộc, server cắt khoảng trắng rồi đòi 3–300 ký tự (`400 VALIDATION_FAILED`); AuditLog `pos.discount_approved` ghi tổng trước/sau, số giảm, quản lý duyệt và lý do. Phần giảm lưu ở `bookings.manager_discount` (migration `20261212210000_pos_manager_discount`, lấy lại từ AuditLog cho đơn cũ) để rà soát: tóm tắt ca có "Giảm giá quản lý · n đơn" (cả màn ca quầy lẫn màn chốt ca của quản lý), giao dịch gần nhất ghi "Giảm … (quản lý duyệt)". Đơn giảm 100% vẫn có payment 0đ trong ca. Ca có tiền mặt phải bàn giao âm (quản lý hoàn tiền mặt khi chưa thu gì) hiện kèm nhãn "Âm do hoàn vé" |
| S13 | Nâng cấp màn soát vé (12/12/2026, **chờ duyệt**) | Camera giải mã QR bằng `jsqr` (JS thuần, tải khi mở camera) thay `BarcodeDetector`, chạy mọi trình duyệt có camera qua HTTPS/localhost; bíp bằng Web Audio. Hoàn tác: `POST /tickets/check-in/undo` (quyền CHECK_IN), chỉ vé chính nhân viên đó soát trong 30 s (UI hiện nút 10 s), tối đa 10 mã, mỗi đơn bị hoàn tác ghi một dòng AuditLog `tickets.check_in_undone`. Mã đơn đang chờ thanh toán trả `UNPAID`. `CheckedTicket` thêm `seatType`. `GET /staff/showtimes/:id/tickets` (quyền CHECK_IN, kiểm phạm vi phòng) chỉ trả ghế, mã vé, mã đơn, trạng thái, không có tên/SĐT; `GET /staff/showtimes/:id/tickets/search?q=` tìm phía server theo ghế, mã đơn hoặc ≥3 số điện thoại, tối đa 8 kết quả, tên và SĐT che sẵn từ server (đơn quầy chỉ có SĐT khách). Cửa mở soát 25 phút trước giờ chiếu (`TICKET_LIMITS.doorsOpenMinutes`); quét sớm hơn trả `TOO_EARLY`, vé vẫn ISSUED; sau giờ chiếu vẫn soát khách đến muộn tới `endsAt`; cửa giữ suất đang soát tới khi nó kết thúc, suất kế tiếp mở cửa thì chỉ hiện gợi ý kèm nút chuyển, tự chuyển khi suất đang soát kết thúc. Màn soát chỉ hiện suất hôm nay của phòng trực, tự chọn suất khi chỉ có một suất đang mở (nhiều phòng cùng mở thì nhân viên chọn); không chọn suất thì không soát được; suất chưa mở hoặc đã kết thúc chỉ xem. `/staff/lookup` cần quyền POS_SELL nên cửa không dùng. Phòng đang trực lưu theo thiết bị (localStorage), lọc cả danh sách suất ở quầy. "Báo quầy đổi ghế" chép thông tin đơn vào clipboard, chưa có kênh nhắn trực tiếp cho quầy |
| S16 | Đổi vé sang vé rẻ hơn (UC-M05, 17/12/2026, **chờ duyệt**) | Đổi vé không bao giờ trả tiền lại (MC-40): vé mới rẻ hơn thì khách mất phần chênh lệch, vé mới đắt hơn thì thu thêm tiền mặt (qua ca có quầy) hoặc thẻ. Trước khi quản lý xác nhận, màn đổi vé cảnh báo: "Vé mới rẻ hơn <số tiền>. Phần chênh lệch sẽ không được hoàn lại." |

## Milestone

- [x] M0 Nền tảng: migration `20261205100000_staff_counter`, enum/quyền dùng chung, helper `common/room-scope.ts`
- [x] M1 `StaffLayout`, route guard, `GET /staff/scope`, `GET /staff/showtimes`
- [x] M2 POS vé và giảm giá đối tượng (UC-S01, S04; S04 bỏ 12/12/2026, xem S6)
- [x] M3 POS bắp nước, tra cứu và in vé (UC-S02, S03)
- [x] M4 Check-in QR (UC-S05)
- [x] M5 Khóa ghế sự cố (UC-S06)
- [x] M6 Kiểm thử tích hợp, seed tài khoản nhân viên, tài liệu

## Còn thiếu

- Tiến độ soát vé cập nhật bằng polling 5 giây, chưa qua realtime.
- Doanh thu "vé" của ca là tiền các đơn vé, gồm cả bắp nước mua kèm vé và tiền bù đổi vé; "bắp nước" chỉ là đơn bán riêng (UC-S02).
- Một nhân viên chỉ thuộc một rạp (`cinema_staff.user_id` là khóa chính). Ai làm hai rạp khác ngày thì admin đổi rạp trong /admin/users trước ca; chưa có gán nhiều rạp.
- Có thể dọn cột `booking_seats.audience`/`audience_discount` bằng một migration riêng khi không còn cần in lại/đổi vé cũ có giảm giá; chưa làm.

### TODO màn soát vé (S13)

- [ ] Suất chiếu qua nửa đêm: màn soát lấy suất theo `cinemaToday()`, nên sau 0h suất 23:30 đang chiếu biến mất khỏi danh sách và cửa không còn soát được nó. Cần lấy thêm suất của ngày hôm trước chưa tới `endsAt`.
- [ ] Phân loại độ tuổi: `adminShowtimeSchema` (`GET /staff/showtimes`) không có rating của phim, nên đầu màn soát chưa hiện được (T13, T16...).
- [ ] Tên khách trong kết quả quét: `CheckedTicket` không có tên khách. Hiện chỉ màn tìm vé có tên (đã che). Nếu cần hiện ở kết quả "CHO VÀO", thêm tên đã che vào phản hồi `POST /tickets/check-in`; vé sai suất cũng sẽ có tên theo cách này.
- [ ] Lần soát gần đây chỉ lưu trong bộ nhớ trang, tải lại là mất. Muốn đối chiếu lâu hơn thì cần API lịch sử soát theo nhân viên.

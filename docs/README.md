# Tài liệu Ticketify

Tổng quan dự án: [README](../README.md). Kế hoạch và tiến độ: [PLAN.md](development/PLAN.md), [ROADMAP.md](development/ROADMAP.md).

## Thư mục

| Thư mục | Nội dung |
|---|---|
| [architecture/](architecture/) | Kiến trúc hệ thống, sơ đồ CSDL và sequence diagram của luồng đặt vé |
| [product/](product/) | Use case, phân hệ nhân viên rạp, nhiều rạp, lịch chiếu: quy tắc nghiệp vụ và các quyết định |
| [operations/](operations/) | Vận hành: cấu hình SePay, truy vấn kiểm tra đơn cần xử lý, load test, rà soát bảo mật |
| [development/](development/) | Hướng dẫn kỹ thuật: cài đặt, lệnh, đặc tả API |
| [screenshots/](screenshots/) | Ảnh chụp màn hình dùng trong README (chụp từ bản clone sạch có dữ liệu seed) |
| [archive/](archive/) | **Tài liệu lịch sử**, không phải đặc tả hiện hành (xem bên dưới) |

### architecture/

- [architecture.svg](architecture/architecture.svg): sơ đồ kiến trúc
- [sequence-booking.md](architecture/sequence-booking.md) ([svg](architecture/sequence-booking.svg)): giữ ghế → VietQR → webhook SePay → vé
- [sequence-hold.md](architecture/sequence-hold.md): thứ tự khóa, giữ ghế, hết hạn, hủy (Mermaid)
- Phân biệt: `sequence-booking.md` là luồng đặt vé, thanh toán SePay và phát hành vé; `sequence-hold.md` là luồng giữ ghế, hết hạn, hủy giữ ghế và bảng thứ tự khóa.
- [erd.md](architecture/erd.md): sơ đồ CSDL đầy đủ, được test so với database thật; [erd-core.svg](architecture/erd-core.svg): các bảng chính

### product/

- [use-cases.md](product/use-cases.md) ([svg](product/use-cases.svg)): 10 use case mở rộng
- [staff.md](product/staff.md): khu nhân viên rạp (`/staff/*`)
- [multi-cinema.md](product/multi-cinema.md): nhiều rạp, quản lý rạp, chặn truy cập chéo rạp
- [scheduling.md](product/scheduling.md): mở/khóa phim, tạo lịch hàng loạt, quảng cáo trước phim, màn "Điều phối lịch"

### operations/

- [sepay-setup.md](operations/sepay-setup.md): cấu hình SePay Webhooks và đối soát; [sepay-sandbox-check.md](operations/sepay-sandbox-check.md): kết quả kiểm với SePay Test mode
- [needs-review-queries.sql](operations/needs-review-queries.sql): truy vấn kiểm tra chạy tay (được test chạy nguyên văn)
- [load-test.md](operations/load-test.md): kết quả load test đo thật
- [security-review.md](operations/security-review.md): rà soát bảo mật

### development/

- [developer-guide.md](development/developer-guide.md): cài đặt, lệnh, đặc tả API, quyết định kỹ thuật
- [demo.md](development/demo.md): tự động hóa video demo (Playwright, `pnpm demo:*`); [demo-implementation-plan.md](development/demo-implementation-plan.md): khảo sát code và kế hoạch
- [PLAN.md](development/PLAN.md): kế hoạch và thiết kế; [ROADMAP.md](development/ROADMAP.md): lộ trình theo tuần và các quyết định đã chốt

## Đường đọc gợi ý

- **Portfolio:** [architecture](architecture/architecture.svg) → [sequence-booking](architecture/sequence-booking.md) → [use-cases](product/use-cases.md)
- **Developer mới:** [developer-guide](development/developer-guide.md) → [erd](architecture/erd.md) → [multi-cinema](product/multi-cinema.md)
- **Vận hành:** [sepay-setup](operations/sepay-setup.md) → [needs-review-queries](operations/needs-review-queries.sql) → [load-test](operations/load-test.md)

## archive/

Tài liệu của các đợt triển khai đã xong, giữ để tra lịch sử quyết định. **Không phải đặc tả hiện hành**: có chỗ đã khác code (ví dụ còn nhắc VNPay/MoMo, nay đã gỡ). Khi mâu thuẫn, tin các thư mục ở trên và code.

- [archive/implementation/](archive/implementation/): đợt nhiều rạp UC-M01–M12 ngày 12/12/2026 (prompt, kiến trúc và quyết định MC-1–MC-60, tiến độ, báo cáo test, báo cáo cuối)
- [archive/requirements/](archive/requirements/): file yêu cầu `.docx` gốc của đợt đó

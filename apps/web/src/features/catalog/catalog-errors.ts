import {
  CatalogErrorCode,
  CinemaErrorCode,
  ComboErrorCode,
  fieldErrorSchema,
  PricingErrorCode,
  ReviewErrorCode,
  RoomErrorCode,
  ShowtimeErrorCode,
  VoucherErrorCode,
} from '@ticketify/shared';
import { z } from 'zod';
import { apiErrorOf, isNetworkError } from '@/lib/api-error';

const MESSAGES: Record<string, string> = {
  [CatalogErrorCode.MOVIE_NOT_FOUND]: 'Không tìm thấy phim. Có thể phim đã bị xóa.',
  [CatalogErrorCode.GENRE_NOT_FOUND]: 'Không tìm thấy thể loại. Có thể thể loại đã bị xóa.',
  [CatalogErrorCode.INVALID_GENRES]: 'Có thể loại không còn tồn tại. Vui lòng chọn lại.',
  [CatalogErrorCode.SLUG_TAKEN]: 'Slug này đã được phim khác sử dụng.',
  [CatalogErrorCode.GENRE_NAME_TAKEN]: 'Thể loại này đã tồn tại.',
  [CatalogErrorCode.MOVIE_HAS_SHOWTIMES]:
    'Phim đã có suất chiếu nên không thể xóa. Hãy chuyển trạng thái sang “Đã kết thúc”.',
  [CatalogErrorCode.GENRE_IN_USE]:
    'Thể loại đang được gắn cho phim nên không thể xóa. Hãy bỏ thể loại khỏi các phim trước.',
  [CatalogErrorCode.POSTER_NOT_UPLOADED]: 'Poster chưa được tải lên xong. Vui lòng tải lại ảnh.',
  [CatalogErrorCode.BACKDROP_NOT_UPLOADED]: 'Ảnh nền chưa được tải lên xong. Vui lòng tải lại ảnh.',
  [CatalogErrorCode.INVALID_DATE_RANGE]: 'Ngày kết thúc phải từ ngày khởi chiếu trở đi.',
  [CatalogErrorCode.MOVIE_HAS_OPEN_SHOWTIMES]:
    'Phim còn suất chiếu đang mở bán sau thời điểm kết thúc này.',
  [CatalogErrorCode.STORAGE_UNAVAILABLE]:
    'Kho lưu trữ ảnh đang tạm thời gián đoạn. Vui lòng thử lại sau.',
  [CatalogErrorCode.TMDB_NOT_CONFIGURED]:
    'Máy chủ chưa cấu hình TMDB (thiếu TMDB_READ_ACCESS_TOKEN) nên chưa thể import.',
  [CatalogErrorCode.TMDB_UNAVAILABLE]:
    'Không lấy được dữ liệu từ TMDB (token bị từ chối, quá giới hạn hoặc TMDB lỗi). Thử lại sau.',
  // Cinemas and their managers.
  [CinemaErrorCode.CINEMA_NOT_FOUND]: 'Không tìm thấy rạp, hoặc bạn không quản lý rạp này.',
  [CinemaErrorCode.CINEMA_CODE_TAKEN]: 'Mã rạp này đã được dùng.',
  [CinemaErrorCode.CINEMA_HAS_NO_MANAGER]: 'Rạp cần có người quản lý trước khi mở hoạt động.',
  [CinemaErrorCode.CINEMA_MANAGER_REQUIRED]:
    'Rạp đang hoạt động phải luôn có người quản lý. Hãy thay người khác, hoặc tạm ngưng rạp trước.',
  [CinemaErrorCode.NOT_A_CINEMA_MANAGER]:
    'Người này không phải Quản lý rạp đang hoạt động. Đổi vai trò ở trang Người dùng trước.',
  [CinemaErrorCode.CINEMA_INACTIVE]: 'Rạp đang tạm ngưng hoạt động.',
  [CinemaErrorCode.CINEMA_REQUIRED]: 'Vui lòng chọn rạp.',
  [CinemaErrorCode.USER_MANAGES_CINEMA]:
    'Người này đang quản lý rạp. Hãy giao rạp cho người khác trước khi đổi vai trò.',
  // Rooms & seat layout (admin).
  [RoomErrorCode.ROOM_NOT_FOUND]: 'Không tìm thấy phòng. Có thể phòng đã bị xóa.',
  [RoomErrorCode.ROOM_NAME_TAKEN]: 'Tên phòng này đã được dùng.',
  [RoomErrorCode.ROOM_HAS_SHOWTIMES]:
    'Phòng đã có suất chiếu (kể cả suất đã qua hoặc đã hủy) nên không thể xóa.',
  [RoomErrorCode.ROOM_IN_USE]:
    'Phòng đang có suất chiếu chưa kết thúc nên sơ đồ ghế bị khóa. Bạn vẫn có thể đổi tên phòng.',
  [RoomErrorCode.SEAT_NOT_FOUND]:
    'Sơ đồ ghế đã thay đổi ở nơi khác. Hãy hủy thay đổi để tải lại rồi thử lại.',
  [RoomErrorCode.INVALID_CHANGES]:
    'Một ghế xuất hiện nhiều lần trong cùng một lần lưu. Hãy hủy thay đổi rồi thử lại.',
  [RoomErrorCode.INVALID_COUPLE]: 'Ghế đôi chưa hợp lệ. Xem danh sách lỗi bên dưới.',
  [RoomErrorCode.COUPLE_INCONSISTENT]:
    'Hai ghế của một cặp ghế đôi phải cùng bật hoặc cùng tắt. Xem danh sách lỗi bên dưới.',
  // Prices & holidays (admin).
  [PricingErrorCode.PRICE_NOT_FOUND]: 'Không tìm thấy ô giá này. Hãy chạy lại seed dữ liệu giá.',
  [PricingErrorCode.HOLIDAY_EXISTS]: 'Ngày này đã có trong danh sách ngày lễ.',
  [PricingErrorCode.HOLIDAY_NOT_FOUND]: 'Không tìm thấy ngày lễ. Có thể đã bị xóa.',
  // Showtimes (admin and public).
  [ShowtimeErrorCode.SHOWTIME_NOT_FOUND]: 'Không tìm thấy suất chiếu. Có thể suất đã bị hủy.',
  [ShowtimeErrorCode.SHOWTIME_OVERLAP]: 'Phòng đã có suất chiếu khác trong khoảng giờ này.',
  [ShowtimeErrorCode.SHOWTIME_STARTED]: 'Suất chiếu đã bắt đầu nên không thể hủy.',
  [ShowtimeErrorCode.SHOWTIME_HAS_BOOKINGS]:
    'Suất chiếu đã có ghế đang được giữ hoặc đã bán. Hệ thống không hoàn tiền nên không thể hủy suất này.',
  [ShowtimeErrorCode.MOVIE_ENDED]: 'Phim đã kết thúc nên không thể xếp suất chiếu mới.',
  [ShowtimeErrorCode.MOVIE_LOCKED]:
    'Phim đang khóa xếp lịch. Quản trị viên cần mở phim trước khi tạo suất chiếu mới.',
  [ShowtimeErrorCode.BULK_SCHEDULE_CONFLICTS]:
    'Còn suất bị trùng hoặc không hợp lệ nên chưa tạo suất nào. Sửa các suất được đánh dấu rồi lưu lại.',
  // Combos (admin).
  [ComboErrorCode.COMBO_NOT_FOUND]: 'Không tìm thấy combo. Có thể combo đã bị xóa.',
  [ComboErrorCode.COMBO_NAME_TAKEN]:
    'Đã có combo cùng tên (không phân biệt chữ hoa, chữ thường và dấu).',
  [ComboErrorCode.COMBO_IN_USE]:
    'Combo đã có trong đơn đặt vé nên không thể xóa. Hãy tắt combo để ẩn khỏi khách hàng.',
  [ComboErrorCode.INVALID_ITEMS]: 'Có sản phẩm trong combo không còn tồn tại. Hãy tải lại trang.',
  [ComboErrorCode.PRODUCT_NOT_FOUND]: 'Không tìm thấy sản phẩm. Có thể sản phẩm đã bị xóa.',
  [ComboErrorCode.PRODUCT_NAME_TAKEN]: 'Đã có sản phẩm cùng tên.',
  [ComboErrorCode.PRODUCT_IN_USE]:
    'Sản phẩm đang nằm trong combo hoặc đơn đặt vé nên không thể xóa. Hãy tắt sản phẩm thay vì xóa.',
  [ComboErrorCode.STOCK_NEGATIVE]: 'Không thể trừ quá số tồn kho hiện có.',
  // Vouchers (admin, ROADMAP 5.1).
  [VoucherErrorCode.VOUCHER_NOT_FOUND]: 'Không tìm thấy voucher. Có thể voucher đã bị xóa.',
  [VoucherErrorCode.VOUCHER_CODE_TAKEN]:
    'Mã này đã được voucher khác dùng (không phân biệt chữ hoa, chữ thường).',
  [VoucherErrorCode.VOUCHER_IN_USE]:
    'Voucher đã được dùng trong đơn đặt vé nên không thể xóa hoặc đổi mã. Hãy tắt voucher thay vì xóa.',
  // Bookings under review (admin, ROADMAP 3.8).
  [ReviewErrorCode.BOOKING_NOT_IN_REVIEW]:
    'Đơn này không còn ở trạng thái cần xử lý. Hãy tải lại danh sách.',
  [ReviewErrorCode.REVIEW_ALREADY_RESOLVED]:
    'Đơn này đã được đánh dấu đã xử lý (có thể bởi một admin khác). Hãy tải lại danh sách.',
  FORBIDDEN: 'Bạn không có quyền thực hiện thao tác này.',
  UNAUTHORIZED: 'Phiên đăng nhập đã hết. Vui lòng đăng nhập lại.',
  VALIDATION_FAILED: 'Thông tin chưa hợp lệ. Vui lòng kiểm tra lại các trường được đánh dấu.',
};

/** Vietnamese message for a catalog API failure, based on its error `code`. */
export function catalogErrorMessage(error: unknown): string {
  if (isNetworkError(error)) return 'Không kết nối được máy chủ. Vui lòng thử lại sau.';
  const code = apiErrorOf(error)?.code;
  return (code && MESSAGES[code]) ?? 'Đã có lỗi xảy ra. Vui lòng thử lại.';
}

export const errorCodeOf = (error: unknown): string | undefined => apiErrorOf(error)?.code;

/** Fields named by the API: `VALIDATION_FAILED` details, or `details.field` of other errors. */
export function errorFieldsOf(error: unknown): string[] {
  const details = apiErrorOf(error)?.details;
  const list = z.array(fieldErrorSchema).safeParse(details);
  if (list.success) return list.data.map((item) => item.field);
  const single = z.object({ field: z.string() }).safeParse(details);
  return single.success ? [single.data.field] : [];
}

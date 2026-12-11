import { Link } from 'react-router';
import { Logo } from '@/components/brand/logo';

interface FooterColumn {
  title: string;
  /** Items with `to` are live routes; the rest are pages planned for later phases. */
  items: { label: string; to?: string }[];
}

const COLUMNS: FooterColumn[] = [
  {
    title: 'Phim',
    items: [
      { label: 'Đang chiếu', to: '/movies?status=NOW_SHOWING' },
      { label: 'Sắp chiếu', to: '/movies?status=COMING_SOON' },
      { label: 'Lịch chiếu', to: '/showtimes' },
    ],
  },
  {
    title: 'Rạp',
    items: [
      { label: 'Thông tin rạp', to: '/cinemas' },
      { label: 'Giá vé', to: '/cinemas' },
      { label: 'Combo bắp nước' },
    ],
  },
  {
    title: 'Công ty',
    items: [{ label: 'Giới thiệu' }, { label: 'Tuyển dụng' }, { label: 'Liên hệ' }],
  },
  {
    title: 'Hỗ trợ',
    items: [
      { label: 'Quy định', to: '/rules' },
      { label: 'Câu hỏi thường gặp', to: '/faq' },
      { label: 'Điều khoản sử dụng', to: '/terms' },
      { label: 'Trạng thái hệ thống', to: '/status' },
    ],
  },
];

export function SiteFooter() {
  return (
    <footer className="mx-auto mt-24 w-full max-w-7xl px-3 pb-6 sm:px-6">
      <div className="panel rounded-[2rem]">
        <div className="grid grid-cols-2 gap-10 px-6 py-10 sm:px-10 md:grid-cols-[1.4fr_repeat(4,1fr)]">
          <div className="col-span-2 space-y-3 md:col-span-1">
            <Logo />
            <p className="max-w-xs text-sm leading-relaxed text-muted-foreground">
              Đặt vé xem phim thời gian thực: chọn ghế, giữ chỗ và thanh toán trong vài phút.
            </p>
          </div>
          {COLUMNS.map((column) => (
            <div key={column.title} className="space-y-3">
              <h2 className="text-sm font-semibold text-cream">{column.title}</h2>
              <ul className="space-y-2 text-sm text-muted-foreground">
                {column.items.map((item) => (
                  <li key={item.label}>
                    {item.to ? (
                      <Link
                        to={item.to}
                        className="text-cream/85 transition-colors hover:text-cream"
                      >
                        {item.label}
                      </Link>
                    ) : (
                      item.label
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
        <div className="border-t border-line/8 px-6 sm:px-10">
          <p className="pt-6 pb-2 text-xs text-muted-foreground">
            © 2026 Ticketify · Dự án portfolio, không phải dịch vụ bán vé thật.
          </p>
          <p className="pb-6 text-xs text-muted-foreground" lang="en">
            This product uses the TMDB API but is not endorsed or certified by TMDB.
          </p>
        </div>
      </div>
    </footer>
  );
}

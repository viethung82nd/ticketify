import { MovieStatus } from '@ticketify/shared';
import { ArrowRight } from 'lucide-react';
import { Link } from 'react-router';
import { BookingStepper } from '@/components/booking/booking-stepper';
import { MovieCarousel } from '@/components/catalog/movie-carousel';
import { type SectionAccent, SectionPanel } from '@/components/layout/section-panel';
import { useMovies } from '@/features/catalog/use-catalog';

/** "Xem tất cả" link to the movie list on one status tab. */
function SeeAll({ status }: { status: MovieStatus }) {
  return (
    <Link
      to={`/movies?status=${status}`}
      className="flex items-center gap-1 rounded-lg text-sm font-semibold text-brand underline-offset-4 hover:underline"
    >
      Xem tất cả <ArrowRight className="size-4" aria-hidden />
    </Link>
  );
}

/** One status as a carousel: the 12 newest releases, same order as /movies. */
function StatusCarousel({
  id,
  status,
  title,
  description,
  accent,
  empty,
}: {
  id: string;
  status: MovieStatus;
  title: string;
  description: string;
  accent: SectionAccent;
  empty: string;
}) {
  const { data, isPending, error, refetch } = useMovies({ status, pageSize: 12 });

  return (
    <div className="mx-auto max-w-7xl px-4 pt-10">
      <SectionPanel
        id={id}
        title={title}
        description={description}
        accent={accent}
        action={<SeeAll status={status} />}
      >
        <MovieCarousel
          label={title}
          movies={data?.items}
          isPending={isPending}
          error={error}
          onRetry={() => void refetch()}
          empty={empty}
        />
      </SectionPanel>
    </div>
  );
}

export function NowShowing() {
  return (
    <StatusCarousel
      id="dang-chieu"
      status={MovieStatus.NOW_SHOWING}
      title="Đang chiếu"
      description="Phim đang chiếu tại rạp — đặt vé ngay hôm nay."
      accent="brand"
      empty="Hiện chưa có phim đang chiếu. Hãy quay lại sau nhé."
    />
  );
}

export function ComingSoon() {
  return (
    <StatusCarousel
      id="sap-chieu"
      status={MovieStatus.COMING_SOON}
      title="Sắp chiếu"
      description="Phim sắp ra rạp — xem trước lịch khởi chiếu."
      accent="rose"
      empty="Chưa có phim nào sắp chiếu."
    />
  );
}

/** Facts about how Ticketify works (PLAN §1), not marketing numbers. */
const FACTS = [
  { value: '10 phút', label: 'Giữ ghế trong khi thanh toán' },
  { value: '6 ghế', label: 'Tối đa cho mỗi đơn' },
  { value: '0 vé trùng', label: 'Mỗi ghế chỉ bán một lần' },
];

export function HowItWorks() {
  return (
    <div className="mx-auto max-w-7xl px-4 pt-10">
      <SectionPanel
        id="rap"
        title="Đặt vé trong 4 bước"
        description="Một rạp, nhiều phòng chiếu. Ghế được giữ cho bạn trong lúc thanh toán."
        accent="emerald"
      >
        <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
          <div className="space-y-6">
            <BookingStepper current={0} />
            <p className="text-sm leading-relaxed text-muted-foreground">
              Chọn suất chiếu, chọn ghế trên sơ đồ (Thường, VIP hoặc ghế Đôi), thêm combo nếu muốn,
              thanh toán qua VNPay và nhận vé có mã QR qua email.
            </p>
          </div>
          <dl className="grid grid-cols-3 gap-3 rounded-xl border border-white/10 p-4 lg:grid-cols-1">
            {FACTS.map((fact) => (
              <div key={fact.label} className="flex flex-col-reverse gap-0.5">
                <dt className="text-xs text-muted-foreground sm:text-sm">{fact.label}</dt>
                <dd className="text-xl font-bold text-cream sm:text-2xl">{fact.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </SectionPanel>
    </div>
  );
}

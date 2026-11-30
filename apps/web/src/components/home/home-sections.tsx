import { MovieStatus } from '@ticketify/shared';
import { ArrowRight, MapPin } from 'lucide-react';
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

export function HowItWorks() {
  return (
    <div className="mx-auto max-w-7xl px-4 pt-10">
      <SectionPanel
        id="rap"
        title="Đặt vé trong 4 bước"
        description="Một rạp, nhiều phòng chiếu. Ghế được giữ cho bạn trong lúc thanh toán."
        accent="sky"
      >
        <div className="grid gap-6 lg:grid-cols-[2fr_1fr]">
          <div className="space-y-6">
            <BookingStepper current={0} />
            <p className="text-sm leading-relaxed text-muted-foreground">
              Chọn suất chiếu, chọn ghế trên sơ đồ (Thường, VIP hoặc ghế Đôi), thêm combo nếu muốn,
              thanh toán qua VNPay và nhận vé có mã QR qua email.
            </p>
          </div>
          <div className="flex items-start gap-3 rounded-xl border border-white/10 p-4">
            <MapPin className="mt-0.5 size-5 shrink-0 text-brand" aria-hidden />
            <div className="space-y-1 text-sm">
              <p className="font-semibold text-cream">Rạp Ticketify</p>
              <p className="text-muted-foreground">Địa chỉ và lịch chiếu sẽ có ở giai đoạn 1.</p>
            </div>
          </div>
        </div>
      </SectionPanel>
    </div>
  );
}

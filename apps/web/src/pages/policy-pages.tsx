import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { usePageTitle } from '@/lib/page-title';

function PolicyLayout({
  title,
  intro,
  children,
}: {
  title: string;
  intro: string;
  children: ReactNode;
}) {
  usePageTitle(title);
  return (
    <div className="mx-auto max-w-3xl px-4 py-10 sm:px-6">
      <h1 className="text-3xl font-semibold tracking-[-0.02em] text-cream sm:text-4xl">{title}</h1>
      <p className="mt-3 text-muted-foreground">{intro}</p>
      <div className="mt-8 space-y-8">{children}</div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2">
      <h2 className="text-xl font-semibold text-cream">{title}</h2>
      <div className="space-y-2 text-sm leading-relaxed text-cream/90">{children}</div>
    </section>
  );
}

/** Rules at the cinema and for booking (ROADMAP C.7). Wording follows the project's decisions. */
export function RulesPage() {
  return (
    <PolicyLayout title="Quy định" intro="Những điều cần biết trước khi đặt vé và đến rạp.">
      <Section title="Đặt vé trực tuyến">
        <p>Mỗi đơn tối đa 6 ghế. Ghế được giữ 10 phút kể từ lúc bạn bấm “Tiếp tục”.</p>
        <p>
          Vé trực tuyến ngừng bán 30 phút trước giờ chiếu. Sau mốc này bạn vẫn có thể mua vé tại
          quầy của rạp cho đến giờ chiếu.
        </p>
        <p>
          Vé đã thanh toán không được hủy hoặc hoàn tiền. Vui lòng kiểm tra suất chiếu và ghế trước
          khi thanh toán.
        </p>
      </Section>
      <Section title="Độ tuổi và giờ chiếu">
        <p>
          Phim T13 trở lên: mang theo giấy tờ tùy thân hoặc thẻ học sinh, sinh viên để đối chiếu độ
          tuổi.
        </p>
        <p>Trẻ em dưới 13 tuổi không được xem suất chiếu kết thúc sau 22:00.</p>
      </Section>
      <Section title="Suất chiếu đặc biệt và ưu đãi">
        <p>Suất chiếu đặc biệt không áp dụng giá thành viên và mã giảm giá.</p>
      </Section>
    </PolicyLayout>
  );
}

/** Terms of use, linked from the sign-up checkbox. */
export function TermsPage() {
  return (
    <PolicyLayout
      title="Điều khoản sử dụng"
      intro="Khi tạo tài khoản bạn đồng ý với các điều khoản dưới đây."
    >
      <Section title="Tài khoản">
        <p>
          Bạn chịu trách nhiệm về thông tin đăng ký và mật khẩu của mình. Mỗi email chỉ dùng cho một
          tài khoản.
        </p>
      </Section>
      <Section title="Đặt vé và thanh toán">
        <p>
          Đơn hàng chỉ có hiệu lực khi thanh toán thành công. Ghế chưa thanh toán sẽ được nhả sau
          thời gian giữ ghế. Xem thêm tại{' '}
          <Link to="/rules" className="text-brand underline">
            Quy định
          </Link>
          .
        </p>
      </Section>
      <Section title="Dữ liệu cá nhân">
        <p>
          Chúng tôi dùng email, họ tên và số điện thoại của bạn để gửi vé, hỗ trợ và tính điểm thành
          viên. Chúng tôi không bán dữ liệu của bạn cho bên thứ ba.
        </p>
      </Section>
    </PolicyLayout>
  );
}

const FAQ: { q: string; a: string }[] = [
  {
    q: 'Tôi giữ ghế được bao lâu?',
    a: '10 phút kể từ lúc bấm “Tiếp tục”. Hết giờ ghế được nhả cho người khác.',
  },
  {
    q: 'Vé có hủy hoặc hoàn tiền được không?',
    a: 'Không. Vé đã thanh toán không được hủy hoặc hoàn tiền.',
  },
  {
    q: 'Đến lúc nào thì không mua vé online được nữa?',
    a: 'Vé online ngừng bán 30 phút trước giờ chiếu; bạn vẫn mua được tại quầy.',
  },
  {
    q: 'Tôi cần đăng nhập khi nào?',
    a: 'Bạn xem được lịch chiếu và sơ đồ ghế mà không cần tài khoản. Cần đăng nhập khi bấm “Tiếp tục” để giữ ghế.',
  },
  {
    q: 'Giá thành viên là gì?',
    a: 'Một số suất có giá dành cho thành viên đã đăng nhập khi mua online. Suất chiếu đặc biệt không áp dụng.',
  },
  {
    q: 'Phim T13 trở lên cần giấy tờ gì?',
    a: 'Giấy tờ tùy thân hoặc thẻ học sinh, sinh viên để đối chiếu độ tuổi.',
  },
];

export function FaqPage() {
  return (
    <PolicyLayout title="Câu hỏi thường gặp" intro="Những câu hỏi khách hàng hay hỏi nhất.">
      <dl className="space-y-5">
        {FAQ.map((item) => (
          <div key={item.q}>
            <dt className="font-medium text-cream">{item.q}</dt>
            <dd className="mt-1 text-sm text-muted-foreground">{item.a}</dd>
          </div>
        ))}
      </dl>
    </PolicyLayout>
  );
}

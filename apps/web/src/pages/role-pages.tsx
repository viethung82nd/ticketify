import { ShieldAlert } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { usePageTitle } from '@/lib/page-title';

function Panel({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <section className="mx-auto max-w-3xl px-4 py-16">
      <div className="panel rounded-3xl p-8">
        <div className="flex items-center gap-3">
          {icon}
          <h1 className="text-3xl leading-tight font-semibold tracking-[-0.02em] text-cream sm:text-4xl">
            {title}
          </h1>
        </div>
        <div className="mt-4 space-y-4 text-muted-foreground">{children}</div>
      </div>
    </section>
  );
}

export function ForbiddenPage() {
  usePageTitle('Không có quyền truy cập');
  return (
    <Panel
      icon={<ShieldAlert className="size-7 text-destructive" aria-hidden />}
      title="Không có quyền truy cập"
    >
      <p>Tài khoản của bạn không được phép xem trang này (lỗi 403).</p>
      <Button asChild variant="outline" className="rounded-xl">
        <Link to="/">Về trang chủ</Link>
      </Button>
    </Panel>
  );
}

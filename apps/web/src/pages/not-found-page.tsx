import { Link } from 'react-router';
import { Button } from '@/components/ui/button';
import { usePageTitle } from '@/lib/page-title';

export function NotFoundPage() {
  usePageTitle('Không tìm thấy trang');
  return (
    <section className="mx-auto max-w-5xl space-y-4 px-4 py-16">
      <h1 className="text-3xl font-medium">Không tìm thấy trang</h1>
      <Button asChild variant="outline">
        <Link to="/">Về trang chủ</Link>
      </Button>
    </section>
  );
}

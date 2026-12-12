import { describe, expect, it } from 'vitest';
import { ADMIN_NAV, adminSectionOf, managerNav } from './admin-nav';

describe('adminSectionOf', () => {
  it('finds the group and item of a list page and of its sub-pages', () => {
    expect(adminSectionOf('/admin/movies')).toMatchObject({
      group: 'Nội dung & Rạp',
      item: { label: 'Phim' },
    });
    expect(adminSectionOf('/admin/movies/abc/edit')?.item.to).toBe('/admin/movies');
  });

  it('does not take a longer path with the same prefix for the item', () => {
    // `/admin/review` (work queue) and `/admin/reviews` (movie reviews) are different pages.
    expect(adminSectionOf('/admin/reviews')?.item.label).toBe('Đánh giá phim');
    expect(adminSectionOf('/admin/review')?.item.label).toBe('Đơn cần xử lý');
  });

  it('lists the 16 admin pages once each, in 5 groups', () => {
    const paths = ADMIN_NAV.flatMap((group) => group.items.map((item) => item.to));
    expect(ADMIN_NAV).toHaveLength(5);
    expect(new Set(paths).size).toBe(16);
  });

  it('gives a manager the pages of the cinema in the address', () => {
    const base = '/manager/cinemas/c1';
    expect(adminSectionOf(base)?.item.label).toBe('Tổng quan');
    expect(adminSectionOf(`${base}/rooms/r1`)?.item.to).toBe(`${base}/rooms`);
    expect(adminSectionOf(`${base}/schedule/new`)?.item.label).toBe('Điều phối lịch');
    const labels = managerNav('c1').flatMap((g) => g.items.map((i) => i.label));
    expect(labels).not.toContain('Suất chiếu');
    expect(adminSectionOf('/manager')?.item.label).toBe('Rạp của tôi');
    expect(adminSectionOf('/manager/cinemas/c1/rooms')?.group).toBe('Rạp');
    expect(adminSectionOf(`${base}/booking-ops`)?.group).toBe('Vận hành');
    expect(adminSectionOf(`${base}/feedback`)?.item.label).toBe('Góp ý');
  });
});

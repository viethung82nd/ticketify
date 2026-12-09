import { Role } from '@ticketify/shared';
import { describe, expect, it } from 'vitest';
import { isGenreMenuActive, navItemsFor } from './nav-items';

const labels = (role: Role | undefined) => navItemsFor(role).map((item) => item.label);

/** Labels of the items that count as the page on screen at this URL. */
const activeAt = (url: string, role: Role | undefined = Role.ADMIN) => {
  const { pathname, searchParams } = new URL(url, 'http://localhost');
  return navItemsFor(role)
    .filter((item) => item.isActive(pathname, searchParams))
    .map((item) => item.label);
};

describe('navItemsFor', () => {
  it('adds links by role', () => {
    expect(labels(undefined)).toEqual(['Trang chủ', 'Lịch chiếu', 'Rạp', 'Sắp chiếu']);
    expect(labels(Role.USER)).toEqual([
      'Trang chủ',
      'Lịch chiếu',
      'Rạp',
      'Sắp chiếu',
      'Vé của tôi',
    ]);
    expect(labels(Role.STAFF)).toContain('Nhân viên');
    expect(labels(Role.STAFF)).not.toContain('Quản trị');
    expect(labels(Role.ADMIN)).toEqual([
      'Trang chủ',
      'Lịch chiếu',
      'Rạp',
      'Sắp chiếu',
      'Vé của tôi',
      'Nhân viên',
      'Quản trị',
    ]);
  });

  it('marks exactly the page on screen, status tabs included', () => {
    expect(activeAt('/')).toEqual(['Trang chủ']);
    expect(activeAt('/showtimes?date=2026-12-07')).toEqual(['Lịch chiếu']);
    expect(activeAt('/movies?status=NOW_SHOWING&page=2')).toEqual([]);
    expect(activeAt('/movies?status=COMING_SOON')).toEqual(['Sắp chiếu']);
    expect(activeAt('/movies')).toEqual([]);
    expect(activeAt('/me/bookings')).toEqual(['Vé của tôi']);
    expect(activeAt('/admin/rooms/1')).toEqual(['Quản trị']);
    expect(activeAt('/staff')).toEqual(['Nhân viên']);
    // A path that only shares a prefix is not the same section.
    expect(activeAt('/staffing')).toEqual([]);
  });
});

describe('isGenreMenuActive', () => {
  const at = (url: string) => {
    const { pathname, searchParams } = new URL(url, 'http://localhost');
    return isGenreMenuActive(pathname, searchParams);
  };

  it('is on for the movie list without a status tab', () => {
    expect(at('/movies')).toBe(true);
    expect(at('/movies?genre=hai')).toBe(true);
    expect(at('/movies?status=NOW_SHOWING')).toBe(false);
    expect(at('/')).toBe(false);
  });
});

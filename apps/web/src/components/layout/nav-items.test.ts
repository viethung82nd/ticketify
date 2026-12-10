import { Role } from '@ticketify/shared';
import { describe, expect, it } from 'vitest';
import { navItemsFor } from './nav-items';

const labels = (role: Role | undefined) => navItemsFor(role).map((item) => item.label);

/** Labels of the items that count as the page on screen at this path. */
const activeAt = (pathname: string, role: Role | undefined = Role.ADMIN) =>
  navItemsFor(role)
    .filter((item) => item.isActive(pathname))
    .map((item) => item.label);

describe('navItemsFor', () => {
  it('adds links by role', () => {
    expect(labels(undefined)).toEqual(['Rạp', 'Lịch chiếu']);
    expect(labels(Role.USER)).toEqual(['Rạp', 'Lịch chiếu']);
    expect(labels(Role.STAFF)).toContain('Nhân viên');
    expect(labels(Role.STAFF)).not.toContain('Quản trị');
    expect(labels(Role.ADMIN)).toEqual(['Rạp', 'Lịch chiếu', 'Nhân viên', 'Quản trị']);
  });

  it('marks exactly the page on screen', () => {
    expect(activeAt('/')).toEqual([]);
    expect(activeAt('/showtimes')).toEqual(['Lịch chiếu']);
    expect(activeAt('/cinemas/3')).toEqual(['Rạp']);
    expect(activeAt('/me/bookings')).toEqual([]);
    expect(activeAt('/admin/rooms/1')).toEqual(['Quản trị']);
    expect(activeAt('/staff')).toEqual(['Nhân viên']);
    // A path that only shares a prefix is not the same section.
    expect(activeAt('/staffing')).toEqual([]);
  });
});

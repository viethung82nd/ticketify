import { Role } from '@ticketify/shared';
import { describe, expect, it } from 'vitest';
import { homePathFor } from '@/features/auth/home-path';
import { staffModesFor } from './staff-modes';

describe('staff modes and landing page', () => {
  it('shows each role only the modes its permissions allow', () => {
    const modes = (role: Role) => staffModesFor(role).map((mode) => mode.to);
    expect(modes(Role.TICKET_CHECKER)).toEqual(['/staff/check-in']);
    expect(modes(Role.STAFF)).toEqual(['/staff/check-in']);
    expect(modes(Role.POS_STAFF)).toEqual(['/staff/pos']);
    expect(modes(Role.CINEMA_MANAGER)).toEqual(['/staff/pos', '/staff/check-in']);
    expect(modes(Role.USER)).toEqual([]);
  });

  it('lands admins in the admin area, door staff at check-in, customers at home', () => {
    expect(homePathFor(Role.ADMIN)).toBe('/admin/dashboard');
    expect(homePathFor(Role.CINEMA_MANAGER)).toBe('/manager');
    expect(homePathFor(Role.TICKET_CHECKER)).toBe('/staff/check-in');
    expect(homePathFor(Role.POS_STAFF)).toBe('/staff/pos');
    expect(homePathFor(Role.USER)).toBe('/');
    expect(homePathFor(undefined)).toBe('/');
  });
});

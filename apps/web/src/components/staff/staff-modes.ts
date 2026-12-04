import { can, Permission, type Role } from '@ticketify/shared';
import { type LucideIcon, ScanLine, Store } from 'lucide-react';

export interface StaffMode {
  to: string;
  label: string;
  icon: LucideIcon;
  permission: Permission;
}

/** The working modes of the staff area, in topbar order. */
export const STAFF_MODES: readonly StaffMode[] = [
  { to: '/staff/pos', label: 'Bán vé', icon: Store, permission: Permission.POS_SELL },
  { to: '/staff/check-in', label: 'Soát vé', icon: ScanLine, permission: Permission.CHECK_IN },
];

/** The modes this role may open. */
export const staffModesFor = (role: Role | undefined): StaffMode[] =>
  STAFF_MODES.filter((mode) => can(role, mode.permission));

/** Where `/staff` sends this role: its first mode. */
export const staffHomeFor = (role: Role | undefined): string =>
  staffModesFor(role)[0]?.to ?? '/forbidden';

import { Role } from '@ticketify/shared';

/** Vietnamese names of the roles (UC-A08). */
export const ROLE_LABELS: Record<Role, string> = {
  [Role.USER]: 'Khách hàng',
  [Role.ADMIN]: 'Quản trị viên',
  [Role.STAFF]: 'Nhân viên (cũ, mọi phòng)',
  [Role.CINEMA_MANAGER]: 'Quản lý rạp',
  [Role.POS_STAFF]: 'Nhân viên quầy',
  [Role.TICKET_CHECKER]: 'Soát vé',
};

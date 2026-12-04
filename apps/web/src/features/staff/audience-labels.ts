import { Audience } from '@ticketify/shared';

/** UC-S04 audiences as the counter names them. */
export const AUDIENCE_LABELS: Record<Audience, string> = {
  [Audience.ADULT]: 'Người lớn',
  [Audience.STUDENT]: 'HSSV / U22',
  [Audience.CHILD_SENIOR]: 'Trẻ em / Người cao tuổi',
};

import { Audience } from '@ticketify/shared';

/** UC-S04 audiences (dropped 12/2026), only to reprint tickets sold with their discount. */
export const AUDIENCE_LABELS: Record<Audience, string> = {
  [Audience.ADULT]: 'Người lớn',
  [Audience.STUDENT]: 'HSSV / U22',
  [Audience.CHILD_SENIOR]: 'Trẻ em / Người cao tuổi',
};

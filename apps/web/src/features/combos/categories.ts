import { type Combo, ComboCategory } from '@ticketify/shared';

export const CATEGORY_LABELS: Record<ComboCategory, string> = {
  [ComboCategory.COMBO]: 'Combo',
  [ComboCategory.DRINK]: 'Nước uống',
  [ComboCategory.SNACK]: 'Snack',
};

/** Items grouped by category in the order combo, drink, snack; empty groups are left out. */
export function groupByCategory<T extends Pick<Combo, 'category'>>(
  items: readonly T[],
): [ComboCategory, T[]][] {
  return Object.values(ComboCategory)
    .map((category): [ComboCategory, T[]] => [
      category,
      items.filter((item) => item.category === category),
    ])
    .filter(([, list]) => list.length > 0);
}

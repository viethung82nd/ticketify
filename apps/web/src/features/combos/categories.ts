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

/**
 * Which drawn picture (`ComboArt`) a menu item gets, from its category and name: combos have no
 * photo yet (`combos.image_key` exists but nothing uploads it).
 * shortcut: one picture per kind of item, guessed from the name; when admins upload their own
 * photos, serve image_key in the API and show it here instead.
 */
export type ComboArtKind = 'combo' | 'popcorn' | 'soda' | 'water' | 'chips';

const plain = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '');

export function artOf(combo: Pick<Combo, 'name' | 'category'>): ComboArtKind {
  if (combo.category === ComboCategory.COMBO) return 'combo';
  const name = plain(combo.name);
  if (combo.category === ComboCategory.DRINK) {
    return /suoi|aquafina|lavie|nuoc loc|water/.test(name) ? 'water' : 'soda';
  }
  return /bap|popcorn/.test(name) ? 'popcorn' : 'chips';
}

/** Caramel popcorn is drawn golden: "Bắp caramel", or a combo whose contents mention it. */
export const isCaramel = (combo: Pick<Combo, 'name' | 'description'>) =>
  /caramel/.test(plain(`${combo.name} ${combo.description ?? ''}`));

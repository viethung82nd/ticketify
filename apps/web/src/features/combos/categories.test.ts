import { ComboCategory } from '@ticketify/shared';
import { describe, expect, it } from 'vitest';
import { artOf, groupByCategory } from './categories';

describe('groupByCategory', () => {
  it('orders combo, drink, snack and drops empty groups', () => {
    const items = [
      { id: 1, category: ComboCategory.SNACK },
      { id: 2, category: ComboCategory.COMBO },
      { id: 3, category: ComboCategory.SNACK },
    ];
    expect(
      groupByCategory(items).map(([category, list]) => [category, list.map((i) => i.id)]),
    ).toEqual([
      ['COMBO', [2]],
      ['SNACK', [1, 3]],
    ]);
  });
});

describe('artOf', () => {
  it('picks the picture from the category, then the name (accents ignored)', () => {
    expect(artOf({ name: 'Combo Đôi', category: ComboCategory.COMBO })).toBe('combo');
    expect(artOf({ name: 'Coca-Cola 22oz', category: ComboCategory.DRINK })).toBe('soda');
    expect(artOf({ name: 'Nước suối Aquafina', category: ComboCategory.DRINK })).toBe('water');
    expect(artOf({ name: 'Bắp rang bơ', category: ComboCategory.SNACK })).toBe('popcorn');
    expect(artOf({ name: 'Snack khoai tây Lay’s', category: ComboCategory.SNACK })).toBe('chips');
  });
});

import { ComboCategory } from '@ticketify/shared';
import { describe, expect, it } from 'vitest';
import { groupByCategory } from './categories';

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

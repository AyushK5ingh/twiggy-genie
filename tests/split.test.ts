import { describe, expect, it } from 'vitest';
import { split } from '../lib/split';

const priya = (quantity = 1) => ({ member_id: 'p', name: 'Priya', quantity }), sam = (quantity = 1) => ({ member_id: 's', name: 'Sam', quantity });
const dish = (unit_price: number, quantity: number, ...added_by: ReturnType<typeof priya>[]) => ({ unit_price, quantity, added_by });
/** A short form of the shares: "You 272, Priya 341". */
const shares = (...items: ReturnType<typeof dish>[]) => split(items, 'You').map((s) => `${s.name} ${s.amount}`).join(', ');

describe('splitting a group order', () => {
  it('shares a dish chosen by both the host and a friend', () => {
    expect(shares(dish(200, 3, priya()))).toBe('You 400, Priya 200');
  });

  it('adds up a friend with two dishes', () => {
    expect(shares(dish(272, 1), dish(141, 1, priya()), dish(100, 2, priya(2)))).toBe('You 272, Priya 341');
  });

  it('charges nothing to a friend who removed theirs', () => {
    expect(shares(dish(200, 1), dish(90, 1, priya(0), sam()))).toBe('You 200, Sam 90');
    expect(shares(dish(200, 1))).toBe('You 200');
  });

  it('charges only the first friend when the host lowers a shared dish to 1', () => {
    expect(shares(dish(250, 2, priya(), sam()))).toBe('You 0, Priya 250, Sam 250');
    expect(shares(dish(250, 1, priya(), sam()))).toBe('You 0, Priya 250');
  });

  it('keeps friends with the same name apart', () => {
    expect(shares(dish(100, 2, priya(), { ...sam(), name: 'Priya' }))).toBe('You 0, Priya 100, Priya 100');
  });

  it('always adds up to the cart total, and is never negative', () => {
    for (let cart = 1; cart <= 5; cart++) for (let a = 0; a <= 5; a++) for (let b = 0; b <= 5; b++) {
      const amounts = split([dish(150, cart, priya(a), sam(b)), dish(99, 2, sam(b))], 'You').map((s) => s.amount);
      expect(amounts.reduce((x, y) => x + y)).toBe(150 * cart + 198);
      expect(Math.min(...amounts)).toBeGreaterThanOrEqual(0);
    }
  });
});

import type { CartMenu } from '@/lib/menu';
import { useCallback, useEffect, useRef, useState } from 'react';
import { api, type ApiError, type Cart } from './api';

export type Basket = ReturnType<typeof useCart>;

/**
 * The cart, for the cart panel and the menu. Quick taps show at once and are saved together, one request at a time, so none is lost
 * while the server answers. They are kept as "one more" and "one less", not as a new number: a friend may have added the same dish a second ago.
 */
export function useCart(onEdit: (saved: boolean) => void) {
  const [cart, put] = useState<Cart | null>(null);
  const now = useRef<Cart | null>(null); // the same without waiting for the page to be drawn
  const setCart = useCallback((c: Cart | null) => { now.current = c; put(c); }, []);
  const [taps, setTaps] = useState<Record<string, number>>({});
  const [error, setError] = useState<ApiError | null>(null);
  const unsaved = useRef(new Map<string, number>());
  const timer = useRef(0);
  const queue = useRef<Promise<unknown>>(Promise.resolve());
  const running = useRef<Promise<ApiError | undefined>>(undefined); // the save that is not done yet
  const writes = useRef(0), reads = useRef(0), shown = useRef(0);
  const edited = useRef(onEdit);
  useEffect(() => { edited.current = onEdit; });
  useEffect(() => () => clearTimeout(timer.current), []);

  const inTurn = useCallback(<T,>(work: () => Promise<T>) => { const done = queue.current.then(work); queue.current = done.catch(() => {}); return done; }, []);
  /** Saving never waits for reading. A read that was overtaken by a save would show an old number, so it is done once more. */
  const read = useCallback(async <T,>(get: () => Promise<T>, cartOf: (r: T) => Cart) => {
    for (;;) {
      await queue.current;
      const write = writes.current, turn = ++reads.current;
      const result = await get();
      if (write !== writes.current) continue;
      if (turn > shown.current) { shown.current = turn; setCart(cartOf(result)); }
      return result;
    }
  }, [setCart]);
  const load = useCallback(() => read(() => api<Cart>('/api/cart'), (c) => c), [read]);
  const loadMenu = useCallback((place: string) => read(() => api<CartMenu>(`/api/menu?restaurant=${encodeURIComponent(place)}`), (m) => m.cart), [read]);

  /**
   * Saves what is waiting. The result is the problem, if there was one: then the number goes back to what the cart really has.
   * A save that was already running counts too, or a message sent while it hangs would go out without the tap.
   */
  const save = useCallback(() => {
    clearTimeout(timer.current);
    const before = running.current;
    const mine = inTurn(async () => {
      const settle = (dish: string, change: number) => setTaps((t) => ({ ...t, [dish]: (t[dish] ?? 0) - change }));
      let failed: ApiError | undefined;
      while (unsaved.current.size) {
        const [dish_id, change] = unsaved.current.entries().next().value!;
        unsaved.current.delete(dish_id);
        if (!change) continue;
        writes.current++;
        try {
          setCart(await api<Cart>('/api/cart', 'POST', { dish_id, change }));
          edited.current(true);
        } catch (e) {
          failed = e as ApiError;
          // Without a connection or a login the other taps would fail too. A dish that was refused does not stop the others.
          if (failed.status === 0 || failed.status === 401) { unsaved.current.forEach((n, id) => settle(id, n)); unsaved.current.clear(); }
        }
        settle(dish_id, change);
      }
      if (failed) { setError(failed); await api<Cart>('/api/cart').then(setCart).catch(() => {}); }
      return failed ?? before;
    });
    running.current = mine;
    const done = () => { if (running.current === mine) running.current = undefined; };
    mine.then(done, done);
    return mine;
  }, [inTurn, setCart]);

  const change = (dish_id: string, by: 1 | -1) => {
    setError(null);
    setTaps((t) => ({ ...t, [dish_id]: (t[dish_id] ?? 0) + by }));
    unsaved.current.set(dish_id, (unsaved.current.get(dish_id) ?? 0) + by);
    edited.current(false);
    clearTimeout(timer.current);
    timer.current = window.setTimeout(save, 250);
  };
  /** How many the user sees: what is in the cart, plus the taps that are still being saved. */
  const count = (dish_id: string) => Math.max(0, (cart?.items.find((i) => i.dish_id === dish_id)?.quantity ?? 0) + (taps[dish_id] ?? 0));
  const items = (cart?.items ?? []).map((i) => ({ ...i, quantity: count(i.dish_id), line_total: i.unit_price * count(i.dish_id) })).filter((i) => i.quantity > 0);
  const clearError = useCallback(() => setError(null), []);
  const forget = () => { clearTimeout(timer.current); unsaved.current.clear(); setTaps({}); setError(null); setCart(null); };
  const saving = Object.values(taps).some(Boolean);
  return { cart, now, saving, items, count, change, save, load, loadMenu, error, clearError, forget };
}

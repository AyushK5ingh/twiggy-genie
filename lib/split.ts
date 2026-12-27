type Shared = { quantity: number; unit_price: number; added_by: { member_id: string; name: string; quantity: number }[] };

/**
 * Who has each portion of one dish. `added_by` is in the order friends joined. The host can lower a dish that two friends
 * added, so the cart quantity is handed out until it runs out, and what is left over is the host's (id '').
 */
export function portions({ quantity, added_by }: Shared, host: string) {
  let left = quantity;
  const friends = added_by.map((a) => { const n = Math.min(a.quantity, left); left -= n; return { id: a.member_id, name: a.name, quantity: n }; });
  return [{ id: '', name: host, quantity: left }, ...friends].filter((p) => p.quantity > 0);
}

/** What each person owes, host first. Every portion belongs to one person, so the shares always add up to the cart total. */
export function split(items: Shared[], host: string) {
  const owed = new Map([['', { id: '', name: host, amount: 0 }]]);
  for (const i of items) for (const p of portions(i, host)) {
    owed.set(p.id, { id: p.id, name: p.name, amount: (owed.get(p.id)?.amount ?? 0) + p.quantity * i.unit_price });
  }
  return [...owed.values()];
}

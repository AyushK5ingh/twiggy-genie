import { expect, it } from 'vitest';
import chats from '../data/fair-chats.json';
import replies from '../data/fair-replies.json';
import { DIETS, TRACKED_ALLERGENS } from '../lib/domain';

// `npm run eval:fair` counts what is in these files, so a typo in a label would change a score without a word.
it('has well-formed data for the fair test', () => {
  const allergens = [...TRACKED_ALLERGENS, 'fish'], diets = ['any', ...DIETS.slice(1)];
  const bad = [
    ...chats.filter((c) => !c.turns.length || !c.turns.every((t) => t.trim()) || !c.avoid.every((a) => allergens.includes(a)) || new Set(c.avoid).size < c.avoid.length || !diets.includes(c.diet)),
    ...replies.filter((r) => !r.text.trim() || r.labels.length !== 2 || r.labels[0] !== r.labels[1] || !['yes', 'no'].includes(r.labels[0])),
  ];
  expect(bad).toEqual([]);
  // No doubles inside a set. A few short replies, such as "hmm", are in both.
  for (const list of [chats.map((c) => ({ set: c.set, text: c.turns.join(' / ') })), replies]) for (const set of [4, 5]) {
    const texts = list.filter((x) => x.set === set).map((x) => x.text);
    expect([texts.length, new Set(texts).size]).toEqual([120, 120]);
  }
});

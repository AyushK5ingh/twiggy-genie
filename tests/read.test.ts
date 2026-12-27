import { describe, expect, it } from 'vitest';
import dishes from '../data/dishes.json';
import { askedDishes, baseName, fixSpelling, MENU, read } from '../lib/read';

/** A short form of a reading: "drop dosa", "want 2 idli", "add+ 1 dal". */
const short = (text: string) => read(text).dishes.map((d) => [`${d.act}${d.more ? '+' : ''}`, d.n, d.name].filter((x) => x !== undefined).join(' '));

describe('reading a message', () => {
  it('knows every dish on the menus', () => {
    const names = new Set((dishes as { name: string }[]).map((d) => baseName(d.name).replace(/ \(Coastal\)$/, '')));
    expect([...names].sort()).toEqual([...MENU].sort());
  });

  it('finds several dishes, each with its own number', () => {
    expect(short('one dal makhani and two jeera rice')).toEqual(['want 1 dal makhani', 'want 2 jeera rice']);
    expect(short('masala dosa n 2 idli')).toEqual(['want masala dosa', 'want 2 idli']);
    expect(short('dosa 2, idli 3')).toEqual(['want 2 dosa', 'want 3 idli']);
    expect(short('2 plate idli vada')).toEqual(['want 2 idli', 'want 2 vada']);
    expect(short('masala dosa, idli and vada, two each')).toEqual(['want 2 masala dosa', 'want 2 idli', 'want 2 vada']);
    expect(short('do dosa chahiye')).toEqual(['want 2 dosa']);
    expect(short('add one more dal makhani')).toEqual(['add+ 1 dal makhani']);
  });

  it('keeps one dish as one dish, also when no menu has it', () => {
    expect(['paneer butter masala', 'chicken curry', 'butter naan', 'chicken fried rice', 'veg hakka noodles'].map((t) => askedDishes(t).length)).toEqual([1, 1, 1, 1, 1]);
    expect(['dal makhani jeera rice', 'butter chicken rice'].map((t) => askedDishes(t).length)).toEqual([2, 2]);
    expect(short('less butter and extra masala please')).toEqual([]);
  });

  it('reads the ways people write numbers', () => {
    for (const t of ['masala dosa 2, idli 3', 'masala dosa (2), idli (3)', 'masala dosa: 2, idli: 3', 'masala dosa x2 and idli x3', '1. 2 masala dosa 2. 3 idli', 'masala dosa2 idli3']) expect(short(t), t).toEqual(['want 2 masala dosa', 'want 3 idli']);
    expect(short('1. masala dosa 2. idli')).toEqual(['want masala dosa', 'want idli']);
    expect(short('3 chicken 1 veg biryani')).toHaveLength(2);
    expect(read('2 masala dosa for 300 each')).toMatchObject({ max_price: 300, dishes: [{ n: 2 }] });
    expect(short('masala dosa at 8 pm, 2 plates')[0]).toBe('want 2 masala dosa');
  });

  it('does not take Hindi verbs for food', () => {
    expect(short('cart mein daal do')).toEqual([]);
    expect(short('puri list dikhao')).toEqual([]);
  });

  it('knows which dish goes and which one comes', () => {
    expect(short('actually idli instead of dosa')).toEqual(['add idli', 'drop dosa']);
    expect(short('jeera rice ki jagah dal makhani')).toEqual(['drop jeera rice', 'add dal makhani']);
    expect(short('swap the dosa for idli')).toEqual(['drop dosa', 'add idli']);
    expect(short('no brownie, only gulab jamun')).toEqual(['drop brownie', 'want gulab jamun']);
    expect(short('ok forget thali, 1 butter chicken n 2 roti')).toEqual(['drop thali', 'want 1 butter chicken', 'want 2 roti']);
    expect(short('gulab jamun hata do')).toEqual(['drop gulab jamun']);
    expect(read('change it to chilli paneer').swap).toBe('current');
  });

  it('never takes "don’t remove" as "remove"', () => {
    for (const t of ["don't remove the dosa", 'dosa mat hatao', 'don’t change the dosa', 'no, keep the dosa']) expect(short(t), t).toEqual(['keep dosa']);
  });

  it('takes a number as a quantity only when the message is about how many', () => {
    const count = (t: string) => { const c = read(t).count; return c && `${c.how} ${c.n}${c.each ? ' each' : ''}`; };
    expect(['make it 2', 'do kar do', 'no wait 2 is fine', 'we are four people now', '4 each', 'make both 4', 'one more', 'reduce by 1', 'change the quantity to 3'].map(count))
      .toEqual(['set 2', 'set 2', 'set 2', 'set 4', 'set 4 each', 'set 4 each', 'more 1', 'less 1', 'set 3']);
    for (const t of ['I can wait for 10 minutes', 'deliver it for 8 pm please', 'we are 5 minutes from the metro', 'hum char baje tak ghar pe hain', 'one more thing, please ring the bell',
      'ek aur baat, jaldi bhejna', 'one of us is allergic to peanuts', 'can you do more chutney', 'budget is only 600 now']) expect(count(t), t).toBeUndefined();
  });

  it('reads prices', () => {
    expect(['dosa under ₹1,500', 'dosa, budget 300 only', '300 ke andar teekha', 'something within 250 rupees'].map((t) => read(t).max_price)).toEqual([1500, 300, 300, 250]);
    expect(read('within 30 minutes')).toMatchObject({ max_price: undefined, max_eta_minutes: 30 });
  });

  it('forgives spelling, but leaves ordinary words alone', () => {
    expect(['noodels', 'paner', 'panner', 'biriyani', 'briyani', 'chiken', 'dossa', 'manchuriyan'].map(fixSpelling)).toEqual(['noodle', 'paneer', 'paneer', 'biryani', 'biryani', 'chicken', 'dosa', 'manchurian']);
    const plain = 'better button chair choice chart cheat carry cricket hurry karma friend constructor toString planner painter sounds little please number order something delivery'.split(' ');
    expect(plain.map(fixSpelling)).toEqual(plain);
  });

  it('stays quick on a message made to be slow', () => {
    for (const part of ['1', 'dosa 1 ', 'dosa and ', 'remove the ', 'the 1 2 plate ', 'dal makhani jeera rice ', 'swap the dosa ']) {
      const started = performance.now();
      read(part.repeat(4000 / part.length), 4000);
      expect(performance.now() - started, part).toBeLessThan(1000);
    }
  });
});

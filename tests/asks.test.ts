import { describe, expect, it } from 'vitest';
import { asks } from '../lib/asks';
import { loosenTip, sameBut } from '../lib/basic';
import { INVITE } from '../lib/consent';
import { askAbout, askAboutDiet } from '../lib/limits';

const about = (reply: string, refused = false) => asks(reply, refused)?.about;

describe('buttons under a reply', () => {
  it('offers a yes to the order only when the last question is about the order', () => {
    expect(about('**Total ₹272**, about 23 minutes.\n\nShall I place it? Reply **yes** to confirm.')).toBe('order');
    expect(about(`Your order is 1 × Masala Dosa for **₹272**. ${INVITE}`)).toBe('order');
    expect(about('Your order of 1 × Masala Dosa for ₹272 is still waiting. Reply **yes** to place it, or tell me what to change.')).toBe('order');
    expect(about('The total is ₹600, over your budget. Do you still want to order? Reply **yes** to go ahead.')).toBe('order');
    expect(about(`Here's your order from **Dosa Junction 7**:\n\n- 1 × Masala Dosa, ₹272\n\n${askAbout(['peanut'])}`)).toBe('limit');
    expect(about('**Total ₹272**. Would you like to add a sweet too?')).toBeUndefined();
    expect(about('Order **TWG-1** is placed with Dosa Junction 7. It should arrive in about 23 minutes.')).toBeUndefined();
  });

  it('answers a question about a food or a diet with yes and no', () => {
    expect(about(askAbout(['tree_nut', 'dairy']))).toBe('limit');
    expect(about(askAboutDiet('vegetarian'))).toBe('limit');
    expect(about('Noted. Should I leave peanuts out of this order?')).toBe('limit');
  });

  it('never has a button that ends an allergy or a diet', () => {
    expect(about('I’m still leaving out dairy, as you asked. If that has changed, say **dairy is fine**.')).toBeUndefined();
    expect(about('**Pav Bhaji** contains dairy, so I can’t place this order yet. Say **remove the pav bhaji**, or **dairy is fine for the rest of us** if they won’t eat it.')).toBeUndefined();
    expect(about('Should I still leave out dairy?')).toBeUndefined();
    expect(about('Is dairy fine for you now?')).toBeUndefined();
    expect(about('Should I keep leaving **dairy** out of this order?')).toBeUndefined();
  });

  it('turns a list into one button per dish', () => {
    const list = 'Here are some dishes near you:\n\n1. **Masala Dosa (Large)** from **Dosa Junction 7**, ₹272, rated 4.8\n2. **Idli Sambar** from **Sweet Corner 85**, ₹1,409, rated 4.7\n\nWhich one would you like? You can also name another dish.';
    expect(asks(list)).toEqual({ about: 'list', dishes: [{ label: 'Masala Dosa (Large) ₹272', say: 'The first one' }, { label: 'Idli Sambar ₹1,409', say: 'The second one' }] });
    // A model may write its own kind of list. Then the names are what stays clear.
    expect(asks('- **Masala Dosa** from **Dosa Junction 7** for ₹272\n- **Idli Sambar** from **Sweet Corner 85** for ₹409\n\nWhich would you like?')).toEqual({
      about: 'list', dishes: [{ label: 'Masala Dosa ₹272', say: 'Masala Dosa from Dosa Junction 7' }, { label: 'Idli Sambar ₹409', say: 'Idli Sambar from Sweet Corner 85' }] });
    // A row without a price gets no button, and must not shift the numbers of the others.
    expect((asks('1. **Dabeli** from **Desi Co 1**\n2. **Pani Puri** from **Desi Co 2**, ₹90\n3. **Vada Pav** from **Desi Co 3**, ₹60\n\nWhich one would you like?') as any).dishes.map((d: any) => d.say)).toEqual(['Pani Puri from Desi Co 2', 'Vada Pav from Desi Co 3']);
    expect(about('Which dish would you like instead?')).toBeUndefined();
  });

  it('knows an offer and a full cart', () => {
    expect(about('The closest safe option is **Paneer Biryani** from **Royal Co 19** for ₹286. Would you like that instead?')).toBe('dish');
    expect(about('Would you like 2 × **Paneer Biryani** from **Royal Co 19**? Reply **yes**, or name another dish.')).toBe('dish');
    expect(about('There is no sushi here, but Fish Fry is close. Shall we try it?', true)).toBe('dish');
    expect(about('Would you like **Pav Bhaji** or **Dabeli**?')).toBeUndefined();
    expect(asks('It is from **Desi Co 2**, a different restaurant, so say **swap it for chocolate brownie** if you want it instead.\n\nYour cart still has 1 × Masala Dosa for ₹343. Say **check out** when it is right.')).toEqual({
      about: 'next', dishes: [{ label: 'Check out', say: 'check out' }, { label: 'Swap for chocolate brownie', say: 'swap it for chocolate brownie' }] });
    expect(about('Say **clear my cart**, or **cancel my last order**.')).toBeUndefined();
    expect(about('One order can only come from one restaurant. Should I replace it with **1 × Pav Bhaji** from **Urban Co 24**?')).toBe('cart');
  });
});

describe('the button that loosens one limit', () => {
  const also = (reply: string) => asks(reply)?.also;
  it('says what the user agrees to, for all four limits', () => {
    for (const [limit, to, label, say] of [['price', 456, 'Up to ₹912', 'same, but up to ₹912'], ['time', 41, 'Up to 41 minutes', 'same, but up to 41 minutes'],
      ['spice', undefined, 'Any spice level', 'same, but with any spice level'], ['cuisine', undefined, 'Any cuisine', 'same, but from any cuisine']] as const) {
      const tip = loosenTip({ limit, dishes: 3, to }, 2);
      expect(also(`Nothing fits. ${tip}`)).toEqual([{ label, say }]);
      const history = [{ role: 'user' as const, text: 'masala dosa' }, { role: 'assistant' as const, text: tip }, { role: 'user' as const, text: say }];
      expect(sameBut(history)?.wish).toBe('masala dosa');
    }
    expect(also(loosenTip({ limit: 'price', dishes: 1, to: 1409 }, 1, true))).toEqual([{ label: 'Up to ₹1,409 each', say: 'same, but up to ₹1,409 each' }]);
    expect(loosenTip({ limit: 'price', dishes: 1, to: 90 })).toContain('1 dish fits you');
  });

  it('stands next to a list and next to an offer', () => {
    const tip = loosenTip({ limit: 'cuisine', dishes: 5 });
    expect(asks(`I couldn't find it. ${tip}\n\n1. **Dabeli** from **Desi Co 1**, ₹90\n2. **Vada Pav** from **Desi Co 3**, ₹60\n\nWhich one would you like?`)).toMatchObject({ about: 'list', also: [{ say: 'same, but from any cuisine' }] });
    expect(asks(`${tip} The closest safe option is **Dabeli** from **Desi Co 1** for ₹90. Would you like that instead?`)).toMatchObject({ about: 'dish', also: [{ label: 'Any cuisine' }] });
    expect(asks(`${tip} What are you in the mood for?`)).toMatchObject({ about: 'next', dishes: [] });
  });

  it('is never there for an allergy or a diet', () => {
    expect(loosenTip(undefined)).toBe('');
    expect(also('I left out dairy. Say **dairy is fine** if that has changed.')).toBeUndefined();
  });
});

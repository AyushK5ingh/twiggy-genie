import { describe, expect, it } from 'vitest';
import { asks } from '../lib/asks';
import { agreedToCancel, asksCancel, askWhich, clearRequest, readCancel } from '../lib/cancel';

/** What a message cancels, with two or three orders that are easy to mix up. A = pav bhaji, placed first. B = masala dosa. C = masala dosa and two idli. */
const o = (id: string, place: string, items: [number, string][], status = 'PLACED') => ({ order_id: `TWG-${id}`, status, can_cancel: ['PLACED', 'ACCEPTED'].includes(status), restaurant: { name: place }, items: items.map(([quantity, name]) => ({ quantity, name })) });
const P = o('AAAA1111', 'Urban Junction 109', [[1, 'Pav Bhaji (Special)']]), M = o('BBBB2222', 'Chaat Hub 1', [[1, 'Masala Dosa (Combo)']]), X = o('CCCC3333', 'Chaat Hub 1', [[1, 'Masala Dosa'], [2, 'Idli Sambar']]);
const LIST = askWhich([P, M]);
const say = (t: string, placed: any[], cart: string[] = [], reply = '') => { const r: any = readCancel(t, placed, cart.map((name) => ({ name })), reply); return r.do + (r.orders ? ' ' + r.orders.map((x: any) => x.order_id.slice(4, 5)).join('') : r.order ? ' ' + r.order.order_id.slice(4, 5) : ''); };
const T: [string, any[], string, string[]?, string?][] = [];
const two = [P, M];
for (const t of ['cancel the first order', 'cancel the first one', 'please cancel the pav bhaji order', 'cancel pav bhaji', 'pehla order cancel kar do', 'cancel order TWG-AAAA1111', 'cancel the order from urban junction', 'can you cancel the first order please?', 'cancel 1 × pav bhaji (special)', 'cancel order 1', 'pav bhaji wala cancel karo', 'cancel first', 'cancel the 1st order pls', 'i want to cancel the first order']) T.push([t, two, 'cancel A']);
for (const t of ['cancel the second order', 'cancel my last order', 'cancel the masala dosa', 'dusra cancel kar do', 'cancel the order from chaat hub 1', 'cancel the dosa order', 'cancel the latest one', 'cancel the most recent order']) T.push([t, two, 'cancel B']);
for (const t of ['cancel both', 'cancel both orders', 'dono cancel kar do', 'cancel everything', 'cancel all my orders', 'sab cancel karo']) T.push([t, two, 'cancel AB']);
for (const t of ['cancel my order', 'cancel', 'cancel it', 'cancel the order please, wrong address', 'cancel the third order', 'keep the first order and cancel the second one', 'the first order is fine, cancel the second one', 'not the first order, cancel the second', 'pehla rehne do, dusra cancel karo', 'i want the first order, please cancel the other one', 'cancel all but the first order', 'cancel everything except the pav bhaji', 'cancel my order first', 'first cancel my order', "don't cancel the order from chaat hub 1, cancel the other", 'cancel the other one', 'cancel only the first order', 'cancel order TWG-ZZZZ9999', 'cancel two orders', 'cancel the first two orders', 'cancel the first and second order', 'should i cancel the first order', 'did you cancel the first order', 'i might cancel the first order later', 'is it too late to cancel the first order', 'how do i cancel', 'cancel?', 'can i cancel the first order', 'if i cancel the first order do i pay']) T.push([t, two, 'ask']);
for (const t of ["don't cancel the first order", 'dono cancel mat karna', 'never cancel my order', "please don't cancel my order"]) T.push([t, two, 'no']);
for (const t of ['masala dosa', 'yes', 'the first one', 'both', 'track my order']) T.push([t, two, 'none']);
for (const [t, w] of [['the first one', 'cancel A'], ['first', 'cancel A'], ['1', 'cancel A'], ['2', 'cancel B'], ['pav bhaji', 'cancel A'], ['the pav bhaji one', 'cancel A'], ['the one from chaat hub 1', 'cancel B'], ['both', 'cancel AB'], ['both please', 'cancel AB'], ['dono', 'cancel AB'], ['second one please', 'cancel B'], ['no', 'no'], ['neither', 'no'], ['none of them', 'no'], ['actually add a coke', 'none'], ['i want another pav bhaji', 'none'], ['yes', 'ask'], ['cancel the first one', 'cancel A'], ['chicken biryani', 'none'], ['which one is faster?', 'none'], ['keep both', 'no'], ['the last one', 'cancel B']] as const) T.push([t, two, w, [], LIST]);
// the list was shown in another order than the orders were placed: then the list counts
T.push(['the first one', [M, P], 'cancel A', [], LIST], ['cancel the first one', [M, P], 'cancel A', [], LIST]);
const lateA = { ...P, status: 'PREPARING', can_cancel: false }, goneA = { ...P, status: 'CANCELLED', can_cancel: false };
T.push(['cancel the first order', [lateA, M], 'ask'], ['cancel the first order', [goneA, M], 'ask'], ['cancel my order', [lateA, M], 'ask'], ['cancel my order', [goneA, M], 'cancel B'], ['cancel my last order', [P, { ...M, status: 'CANCELLED' }], 'cancel B'], ['cancel both', [goneA, { ...M, status: 'CANCELLED' }], 'ask']);
T.push(['cancel the idli', [X], 'part C'], ['i want to cancel one idli', [X], 'part C'], ['cancel the dosa and add a vada', [X], 'ask'], ['cancel my order', [X], 'cancel C'], ['cancel my order, i changed my mind', [X], 'cancel C'], ['cancel the masala dosa and idli order', [X], 'ask'], ['cancel half of my order', [X], 'ask'], ['cancel the order but keep the idli', [X], 'ask'], ['cancel', [X], 'cancel C'], ['cancel order pls', [X], 'cancel C'], ['yes, cancel it', [X], 'cancel C'], ['ok cancel kar do', [X], 'cancel C'], ['nope cancel it', [X], 'ask']);
T.push(['dono cancel kar do', [M], 'none', ['Pav Bhaji']], ['cancel all orders', [M], 'ask', ['Pav Bhaji']], ['cancel my order', [M], 'none', ['Pav Bhaji']], ['cancel my last order', [M], 'cancel B', ['Pav Bhaji']], ['cancel the masala dosa order', [M], 'cancel B', ['Pav Bhaji']], ['cancel the pav bhaji', [M], 'none', ['Pav Bhaji']], ['cancel the biryani and get me a pav bhaji', two, 'none', ['Idli Sambar']], ['cancel the dosa', [M], 'none', ['Masala Dosa']], ['cancel the dosa order', [M], 'ask', ['Masala Dosa']]);
T.push(['the first one', two, 'none', [], 'Which order should I cancel: the Pav Bhaji from Urban Junction 109 or the Masala Dosa from Chaat Hub 1?'], ['cancel it', [], 'none']);
T.push(['the first one', two, 'none', [], 'Order **TWG-AAAA1111** is cancelled: 1 × Pav Bhaji from Urban Junction 109.\n\n1. **Dabeli** from **Chaat Hub 1**, ₹90\n2. **Pani Puri** from **Chaat Hub 1**, ₹90\n\nWhich one would you like?']);

// From an independent check. Naming the order to keep, several numbers, and words that only look like numbers.
const V = { ...P, order_id: 'TWG-DDDD4444', restaurant: { name: 'Biryani Express 31' }, items: [{ quantity: 1, name: 'Medu Vada' }] }, three = [P, M, V];
for (const t of ['i want the first order, cancel the second', 'first ok, cancel second', 'cancel the first order, i want the second one', 'dusra order pehle cancel karo', 'wait a second, cancel my order', 'one second, please cancel my order', 'pehle cancel karo', 'i would like the pav bhaji, cancel the dosa']) T.push([t, two, 'ask']);
for (const t of ['i want the first and second, cancel the third', 'cancel both', 'dono cancel karo', 'cancel the first and last order']) T.push([t, three, 'ask']);
// With one order too, only a clear request cancels it.
for (const t of ["i won't cancel it", "i can't cancel it", 'cancel nai karna hai']) T.push([t, [M], t === "i can't cancel it" ? 'ask' : 'no']);
for (const t of ['stop asking me to cancel', 'cancel ho sakta hai kya', 'kya main cancel kar sakta hu', 'cancel kaise kare', 'cancel ka charge kitna hai', 'do you cancel orders', 'can you cancel orders?', 'will the restaurant cancel my order', 'i want to know the cancel policy', 'restaurant ne order cancel kar diya', 'show me the cancel button', 'cancel the naan']) T.push([t, [M], 'ask']);
for (const t of ['cancel my order it was a mistake', 'go ahead and cancel it', 'actually cancel my order', 'i want my order cancelled', 'mera order cancel karo', 'cancel my order, wrong address', 'CANCEL ORDER!!']) T.push([t, [M], 'cancel B']);
for (const t of ['actually cancel the first order', 'cancel the 1st one, wrong address']) T.push([t, two, 'cancel A']);
// After "Which one?" every number is a row of that list, also when an older order is left out of it, and a wish is not an answer.
for (const t of ['2', 'cancel number 2', 'cancel order 2', 'dusra cancel karo', 'cancel the second one', 'second']) T.push([t, [lateA, M, V], 'cancel D', [], askWhich([M, V])]);
for (const t of ['i want the pav bhaji', '2 pav bhaji', 'i want both', 'pav bhaji and masala dosa']) T.push([t, two, 'none', [], LIST]);
T.push(['cancel number 1', two, 'ask', [], 'You have two orders:\n1. Masala Dosa from Chaat Hub 1\n2. Pav Bhaji from Urban Junction 109'], ['cancel the second order', [goneA, M, V], 'ask'], ['yes', [M], 'cancel B', [], askWhich([M])], ['yes please cancel it', [M], 'cancel B', [], askWhich([M])], ['yes but not now', [M], 'none', [], askWhich([M])]);

// A full cart next to our own question: a yes, or the name of a listed order, answers the question and not the cart.
const cart = ['Pav Bhaji (Special)'];
for (const t of ['yes', 'yes cancel it', 'yes cancel', 'cancel it', 'cancel my order', 'masala dosa', 'chaat hub']) T.push([t, [M], 'cancel B', cart, askWhich([M])]);
for (const t of ['yes', 'yes cancel it', 'cancel it', 'cancel']) T.push([t, two, 'ask', ['Idli Sambar'], LIST]);
T.push(['pav bhaji', two, 'ask', cart, LIST], ['cancel the pav bhaji', two, 'ask', cart, LIST], ['masala dosa', [M, X], 'ask', cart, askWhich([M, X])]);
for (const t of ['i want the pav bhaji', '2 pav bhaji', 'yes add a coke', 'yes but not now']) T.push([t, two, 'none', cart, LIST]);
T.push(['ok', [M], 'ask', [], askWhich([M])], ['okay', [M], 'ask', ['Pav Bhaji'], askWhich([M])], ['ok yes', [M], 'cancel B', [], askWhich([M])]);

describe('cancelling a placed order', () => {
  it('knows its own question', () => {
    expect([asksCancel(LIST), asksCancel(LIST), asksCancel('Should I cancel your order?')]).toEqual([true, true, false]);
  });
  it('empties a cart only for a request that is clear as a whole', () => {
    for (const t of ['cancel', 'cancel it', 'cancel this', 'cancel that', 'cancel all', 'cancel everything', 'cancel my order', 'cancel the order', 'cancel my cart', 'order cancel kar do', 'sab cancel karo', 'actually cancel all', 'can you cancel my order?', 'never mind, cancel everything', 'the place is closed? then cancel']) expect(clearRequest(t), t).toBe(true);
    for (const t of ['should i cancel', 'is cancel free', 'can you cancel orders?', 'do you cancel orders', 'cancel charges', 'cancel policy', 'cancel ho sakta hai kya', 'cancel button kaha hai', 'the restaurant may cancel my order', 'cancel?', 'cancel it?']) expect(clearRequest(t), t).toBe(false);
  });
  it.each(T.map(([t, placed, want, cart, reply]) => ({ t, placed, want, cart, reply })))('"$t" means $want', ({ t, placed, want, cart, reply }) => expect(say(t, placed, cart, reply)).toBe(want));
  it('gives every order in the question its own button, with its number', () => {
    expect(asks(LIST)).toEqual({ about: 'next', dishes: [{ label: 'Cancel 1 × Pav Bhaji (Special)', say: 'cancel order TWG-AAAA1111' }, { label: 'Cancel 1 × Masala Dosa (Combo)', say: 'cancel order TWG-BBBB2222' }] });
    expect((asks(askWhich([P, { ...P, order_id: 'TWG-DDDD4444' }])) as any).dishes.map((d: any) => d.label)).toEqual(['Cancel number 1', 'Cancel number 2']);
  });
  it('takes a yes to a model\'s own question only when that question is clear', () => {
    const agreed = (t: string, placed: any[], reply: string) => agreedToCancel(t, placed, reply)?.order_id.slice(4, 5) ?? '';
    expect(agreed('yes', [M], 'Should I cancel your order?')).toBe('B');
    expect(agreed('yes please cancel it', two, 'Should I cancel the Pav Bhaji from Urban Junction 109?')).toBe('A');
    expect(agreed('yes', two, 'The dosa from Chaat Hub 1 stays. Should I cancel the Pav Bhaji from Urban Junction 109?')).toBe('A');
    for (const q of ['Should I cancel your order?', 'Do you want to keep the Pav Bhaji, or cancel it?', 'Shall I leave the Pav Bhaji and not cancel it?', 'Should I cancel the Pav Bhaji and the Masala Dosa?', 'I can cancel the Pav Bhaji.']) expect(agreed('yes', two, q), q).toBe('');
    for (const t of ['no', 'yes but later', 'yes add a coke', 'maybe']) expect(agreed(t, [M], 'Should I cancel your order?'), t).toBe('');
  });
});

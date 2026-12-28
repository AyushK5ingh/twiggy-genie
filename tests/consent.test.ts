import { describe, expect, it } from 'vitest';
import { agreesTo, asksToOrder, isAffirmative, showsOrder, soundsLikeOrdering } from '../lib/consent';

describe('what counts as a yes', () => {
  it('accepts only a clear yes', () => {
    for (const t of ['yes', 'Yes!', 'haan kar do', 'ok place it', 'go ahead', 'yes please', 'confirm', 'theek hai', 'yes, go ahead and place the order please', 'ok 👍', 'haan ji order kar do', 'yes that’s fine', 'sounds good', 'haan bhej do', 'chalo wahi, confirm', 'hmm ok yes go ahead',
      "Yes, I'm sure", 'yes 😊', 'yess', 'yea', 'yes i want it', 'yes that works', 'go ahead with the order', 'proceed with the order', 'haan mangwa lo', 'kar dijiye', 'हाँ', 'हाँ, ठीक है', '👍🏽', 'theek h bhej do', 'great, place it',
      'ofcourse! order it', 'yes yes yes order nowww 😭', 'kyu nahi, zaroor kar do', 'sure thing, send it through', 'सही है, कर दो ऑर्डर', 'ys plese plce the ordr', 'ho jaye, order kar de bhai',
      'nothing else, place it', 'ok leave it. place the order', 'koi na, bas itna hi. order laga do', "that's all, confirm"]) expect(isAffirmative(t), t).toBe(true);
    for (const t of ['yes but make it two', 'no', "don't place it", 'yes?', 'wait', 'nahi', 'yes, add a dosa', 'something nice', 'okay remove the dal', '', 'ok never mind', 'okay what is the total', 'ok hold on, let me think', 'should I place the order', 'sure later', 'order', 'thanks', 'is it okay', 'is it done', 'ok is my order confirmed', 'do kar do', 'hmm ok',
      'kyu nahi', 'kyun nahi chahiye', 'ho jaye to batana', 'of course not', 'daal do', 'order me daal do', 'zaroor batao', 'dont wait for me', "that's what i want",
      'nice place', 'this place is good', 'great place', 'good order', 'ha ha nice', 'haha', 'all good, thanks', 'ok leave it', 'nothing else', 'yes at 8pm', 'yes 👎', 'yes ❌', 'ok i want', 'yes only the dosa', 'place']) expect(isAffirmative(t), t).toBe(false);
  });

  it('accepts a yes that repeats the order, and no other number or dish', () => {
    const four = { items: [{ name: 'Masala Dosa', quantity: 4 }], total: 400 };
    for (const t of ['haan order 4', 'yes 4 dosa', 'order the dosa, yes', 'yes place the dosa order', 'ok 4 masala dosas, place it']) expect(agreesTo(t, four), t).toBe(true);
    for (const t of ['haan order 5', 'yes 2 dosa', 'yes and an idli', '4', 'masala dosa']) expect(agreesTo(t, four), t).toBe(false);
    expect(agreesTo('yes the dosa', { ...four, items: [...four.items, { name: 'Medu Vada', quantity: 1 }] })).toBe(false); // the vada too?
  });

  it('does not take the end of a chat, or a refused dish, for a yes', () => {
    const cart = { items: [{ name: 'Masala Dosa', quantity: 2 }], total: 400 };
    for (const t of ['ok leave the coffee', 'ok no pizza', 'great, no naan', 'sure, no naan', 'ok thanks', 'ok nice', 'great, thanks', "i'm done", "i'm done with this", 'please confirm the order is right', 'confirm is it right']) expect(agreesTo(t, cart), t).toBe(false);
    for (const t of ['ok, no naan. order it', 'yes, thanks', 'yes bro', "let's do it", 'of course', 'yes - go ahead', 'haan kr do', 'just place it']) expect(agreesTo(t, cart), t).toBe(true);
  });

  it('knows which questions are about placing the order', () => {
    for (const t of ['Sure! Would you like a gulab jamun with that?', 'This place also sells idli. Shall I add one?', 'Total ₹341. Do you want anything else?', 'Would you like Butter Chicken instead?', 'Your dosa order is ₹343. Would you like a gulab jamun for ₹187?',
      'Total ₹343. Should I make it two?', 'Total ₹343. Want a lassi?', 'Shall I double the quantity?', 'Saath mein gulab jamun bhi chahiye?', 'Total ₹343. Would you like to add anything else, or shall I place the order?',
      'Total ₹343. Are you sure you want to cancel it?', 'It has a lassi for ₹90. Shall I go ahead and add one?', 'Shall I clear the order?', 'Total ₹343. Should I get it from another place?', 'Total ₹343. Shall I go ahead?', 'Total ₹341. Are you sure?', 'Total ₹341. Does this look right?']) expect(asksToOrder(t), t).toBe(false);
    for (const t of ['Total ₹341. Shall I place it? Reply yes to confirm.', 'Total ₹341. Shall I place it?', 'Total ₹341. Should I go ahead and place the order?', 'Do you still want to order?', 'Do you still want to order? Reply **yes** to go ahead.', 'Your order of ₹341 is still waiting. Reply **yes** to place it, or tell me what to change.', 'Total ₹341, shall I confirm this order?', 'Order kar doon?']) expect(asksToOrder(t), t).toBe(true);
  });

  it('asks again itself after a vague question about the order, but not after a question about something else', () => {
    for (const t of ['Total ₹341. Are you sure?', 'Do you want to continue?', 'Does this look right?', 'Shall I go ahead?']) expect(soundsLikeOrdering(t), t).toBe(true);
    for (const t of ['Are you sure you want to cancel it?', 'Shall I go ahead and add one?', 'Which dish would you like?']) expect(soundsLikeOrdering(t), t).toBe(false);
  });

  it('needs every dish and the exact total in the reply', () => {
    const cart = { items: [{ name: 'Masala Dosa (Large)' }, { name: 'Medu Vada' }], total: 1341 };
    expect(showsOrder('Masala Dosa and Medu Vada, total ₹1,341.', cart)).toBe(true);
    expect(showsOrder('Masala Dosa, total ₹1,341.', cart)).toBe(false);
    expect(showsOrder('Masala Dosa and Medu Vada, total ₹341.', cart)).toBe(false);
  });
  it('takes the ways people really say yes, and no other sentence', () => {
    const rice = { items: [{ name: 'Jeera Rice', quantity: 1 }], total: 300 };
    for (const t of ['please place the order for me', 'can you place the order', 'could you please place the order', 'yes i want to order', 'alright', 'yes, hungry!', 'oh yes', 'yes place it already', 'kar do na', "yes i'll take it", "i'd like to order it", 'sure, why not', 'yes please hurry', 'looks good to me', 'yes, checkout', 'yes', 'ok place it', 'haan kar do', 'yes 300 is fine', 'yes for 300', 'ok alright', 'oh ok yes', 'please order it for me', 'place the order already', 'ok then, order it', 'ok then', 'yes then']) expect(agreesTo(t, rice), t).toBe(true);
    for (const t of ['yeah right', 'yea, right', 'yes?', 'ok?', 'why not?', 'why not add naan', 'ok thanks', 'great, thanks', 'hmm ok', 'yes but', 'yes tomorrow', 'sure, later', 'yes 3', 'yes 200 is fine', 'yes for 2', 'can you place it later', 'can you add naan', 'take it out', 'take one', 'oh', 'oh no', 'to me', 'hungry', 'i am hungry', 'already ordered', 'i already ordered', 'i want to order naan', 'i want naan', "i'll take two", "i'll take the naan", 'for me', 'checkout', 'Check out', 'ok check out', 'show my order', 'na', 'na na', 'alright, wait', 'checkout the menu', 'why not', 'can you order', 'is it already placed', 'take', 'hurry', 'sure, why not add a naan', 'would you order it', 'can you place an order from dosa junction', 'yes for me and two for him', 'looks good to me but', 'ok na', 'right', 'yes 300 is too much', 'ok take it off', 'yes, both?', 'order for me', 'already']) expect(agreesTo(t, rice), t).toBe(false);
    for (const t of ['300', 'both', '300?', 'yes 300 rs is too much', 'is 300 the total', 'yes 3000 is fine', 'yes, both']) expect(agreesTo(t, rice), t).toBe(false);
    expect(agreesTo('yes, both', { ...rice, items: [...rice.items, { name: 'Dal Tadka', quantity: 2 }] })).toBe(true);
  });
  it('takes a phrase as a whole, so a yes cannot carry a check, a change or another address', () => {
    const cart = { items: [{ name: 'Masala Dosa (Combo)', quantity: 1 }, { name: 'Medu Vada', quantity: 1 }], total: 629 };
    // Each of these placed an order for a day on the development branch. A reviewer found them.
    for (const t of ['please confirm everything is correct', 'can you confirm everything is correct', 'please confirm its all right', 'please confirm with me', 'go ahead and confirm with me', 'i want to confirm with my boss', 'confirm with my dost',
      'you want me to confirm', 'you want me to place it', 'you sure bro', 'ok, correct the order', 'correct the order please', 'yes, correct my order', 'place the correct order', 'yes send it to my uncle', 'can you send it to my uncle',
      'order the same for my dost', 'yes for my dost and for me', 'place it with that', 'oh yeah right', 'yeah right bro', 'okay done for now', 'theek hai bhai chalo', "it's okay", 'bas karo', 'order already done', 'i want to order',
      'no vadas, order it', 'skip the vadas. place the order', 'leave the vadas, order it', 'without dosas, place it', 'no dosa. order it', "that's fine", 'sahi hai']) expect(agreesTo(t, cart), t).toBe(false);
    for (const t of ['no naan? ok without naan, order it', 'yes to all', 'ok please place it as shown', 'haan bhai kar do order', 'lock it in', "i'll have it", 'yes continue', 'awesome, place it', '1 masala dosa and 1 medu vada, go ahead']) expect(agreesTo(t.replace('no naan? ', ''), cart), t).toBe(true);
  });
});

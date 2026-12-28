import { asksToOrder } from './consent';
import { askedAbout, askedAboutDiet } from './limits';
import { baseName } from './read';

/**
 * What the last question of a reply is about, so the chat can offer buttons for exactly that question. It is worked out on the server,
 * with the same rules that later read the answer, and sent along with the reply.
 * There is no button for anything that ends an allergy or a diet ("say **dairy is fine**"): the user has to type that.
 */
export type Ask = { about: 'order' | 'limit' | 'cart' | 'dish' } | { about: 'list'; dishes: { label: string; say: string }[] };

const NTH = ['first', 'second', 'third'];
/** A row of a list: "1. **Masala Dosa** from **Dosa Junction 7**, ₹272". Models also write "- **Masala Dosa** (Dosa Junction 7), ₹272". */
const ROW = /^\s*(?:(\d)[.)]|[-*•])\s+\*\*(.+?)\*\*(.*?₹\s?[\d,]*\d)/gm;
/** A model may leave out the bold. "Should I still leave out dairy?" is about a limit that holds already, and a no there gets no button. */
const LIMIT = /\bshould i (?!still|keep leaving)(?:leave out\b|leave\b.+\bout\b|keep the (?:whole|entire) order\b)/i;
const WHICH = /\bwhich (?:one|dish|of (?:these|them|those)|would you)\b|\bkaun ?s[aie]\b/i;
const REPLACE = /\breplace (?:it|them|what|your|the)\b|\b(?:clear|empty|swap) (?:your|the) (?:\w+ )?cart\b/i;
/** One dish by name, or "that". A question with "or" cannot be answered with a yes. */
const OFFER = /\bwould you like (?:(?:that|this|it)(?: one)?(?: instead)?\?|(?!.*\bor\b)(?:(?:me )?to (?:try|have|get|order|add|go with) )?(?:(?:\d+ × |the |an? ))?\*\*[^*]+\*\*)/i;

/** `refused` is true when this turn kept a stand-in for a missing dish out of the cart, so the reply offers that dish. */
export function asks(reply: string, refused = false): Ask | undefined {
  if (asksToOrder(reply)) return { about: 'order' };
  const question = reply.split(/(?<=[.!?])\s+|\n+/).findLast((s) => s.includes('?'));
  if (!question) return;
  if (askedAbout(question) || askedAboutDiet(question) || LIMIT.test(question)) return { about: 'limit' };
  if (WHICH.test(question)) {
    const dishes = [...reply.matchAll(ROW)].slice(0, 5).map(([, n, name, rest], i) => {
      const place = rest.match(/from \*\*(.+?)\*\*/)?.[1];
      const label = `${baseName(name)} ${rest.match(/₹\s?[\d,]+$/)![0].replace(' ', '')}`;
      return { label, say: n === String(i + 1) && NTH[i] ? `The ${NTH[i]} one` : place ? `${name} from ${place}` : name };
    });
    return dishes.length > 1 ? { about: 'list', dishes } : undefined;
  }
  if (REPLACE.test(question)) return { about: 'cart' };
  if (refused || OFFER.test(question)) return { about: 'dish' };
}

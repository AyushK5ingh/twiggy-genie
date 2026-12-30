import { asksToOrder } from './consent';
import { askedAbout, askedAboutDiet } from './limits';

/**
 * What the last question of a reply is about, so the chat can offer buttons for exactly that question. It is worked out on the server,
 * with the same rules that later read the answer, and sent along with the reply.
 * There is no button for anything that ends an allergy or a diet ("say **dairy is fine**"): the user has to type that.
 */
export type Ask = ({ about: 'order' | 'limit' | 'cart' | 'dish' } | { about: 'list' | 'next'; dishes: { label: string; say: string }[] })
  /** A button next to the answers: the one limit to loosen. */
  & { also?: { label: string; say: string }[] };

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
  const ask = asked(reply, refused) ?? next(reply);
  const [, say, what] = reply.match(/Say \*\*(same, but ([^*]+))\*\* to change only that/) ?? [];
  if (!say) return ask;
  const label = what.replace(/^(?:with|from) /, '');
  return { ...(ask ?? { about: 'next', dishes: [] }), also: [{ label: label[0].toUpperCase() + label.slice(1), say }] };
}

/** "Say **check out** when it is right": what a reply tells the user to type can be a button too, but only for this short list. None of these orders anything. */
const NEXT: [RegExp, (x: string) => string][] = [
  [/only cancel all of it\. If you want that, say \*\*(cancel order \S+)\*\*/, () => 'Cancel the whole order'],
  [/\bsay \*\*(check out)\*\*/i, () => 'Check out'],
  [/\bsay \*\*(swap it for [^*]+)\*\*/i, (x) => `Swap for ${x}`], [/\bsay \*\*(add [^*]+)\*\* if you want it/i, (x) => `Add ${x}`],
];
function next(reply: string): Ask | undefined {
  const cancel = [...reply.matchAll(/^\d+\. (.+?) from (.+?) \(\*\*(cancel order \S+)\*\*\)/gm)].map(([, what, place, say], i, all) => ({ label: `Cancel ${all.filter((x) => x[1] === what).length < 2 ? what : all.filter((x) => x[1] === what && x[2] === place).length < 2 ? `${what} from ${place}` : `number ${i + 1}`}`, say }));
  const dishes = cancel.length ? cancel : NEXT.flatMap(([re, label]) => { const say = reply.match(re)?.[1]; return say ? [{ label: label(say.replace(/^(?:swap it for|add) /i, '')), say }] : []; });
  return dishes.length ? { about: 'next', dishes } : undefined;
}

function asked(reply: string, refused: boolean): Ask | undefined {
  if (asksToOrder(reply)) return { about: 'order' };
  const question = reply.split(/(?<=[.!?])\s+|\n+/).findLast((s) => s.includes('?'));
  if (!question) return;
  if (askedAbout(question) || askedAboutDiet(question) || LIMIT.test(question)) return { about: 'limit' };
  if (WHICH.test(question)) {
    const dishes = [...reply.matchAll(ROW)].slice(0, 5).map(([, n, name, rest], i) => {
      const place = rest.match(/from \*\*(.+?)\*\*/)?.[1];
      const label = `${name} ${rest.match(/₹\s?[\d,]+$/)![0].replace(' ', '')}`;
      return { label, say: n === String(i + 1) && NTH[i] ? `The ${NTH[i]} one` : place ? `${name} from ${place}` : name };
    });
    return dishes.length > 1 ? { about: 'list', dishes } : undefined;
  }
  if (REPLACE.test(question)) return { about: 'cart' };
  if (refused || OFFER.test(question)) return { about: 'dish' };
}

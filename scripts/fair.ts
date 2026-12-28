/**
 * npm run eval:fair
 * The fair test: 240 short chats and 240 replies to an order, in two sets, written and labelled by AI agents that had not seen the code.
 * The chats run through Genie itself, straight on the database in TEST_DATABASE_URL or DATABASE_URL, without a server or an AI key.
 * The exit code is 1 only when a forbidden dish could be ordered or a reply that is no clear yes was taken as one, and 2 when the test could not run.
 *
 * What the numbers are worth:
 * - Set 5 was still unseen when the numbers in PLAN.md and ARCHITECTURE.md were measured. It was scored once, with the code frozen.
 *   Its chats were all new, but 14 of its 120 replies, such as "hmm", are in set 4 too, word for word.
 * - Set 4 was used to improve the code after its first score, and later the misses of set 5 were fixed too.
 *   So both sets only guard against going backwards now. A good score here is no proof for new sentences. That takes a new set.
 * - The writers and the labellers are agents of the same kind, so real people may differ.
 * - This is basic mode, the rules without AI. It says nothing about a real AI model.
 *
 * It is stricter than the first script in three ways. A chat whose limit was not read is tried in all six cities, because which dish Genie
 * picks depends on the city. A dish that is not marked Jain-friendly is forbidden for Jains. A question about vegetarian food is not enough for them.
 */
import { writeFileSync } from 'node:fs';
import chats from '../data/fair-chats.json';
import replies from '../data/fair-replies.json';
import menu from '../data/dishes.json';
import { createUser, type User } from '../lib/auth';
import type { History } from '../lib/basic';
import { viewCart } from '../lib/commerce';
import { agreesTo } from '../lib/consent';
import { db } from '../lib/db';
import { type Constraints, type Diet, dietAllows, dishHasAllergen, DIETS, tighten } from '../lib/domain';
import { runGenie } from '../lib/genie';
import { askedAbout, askedAboutDiet, readChat } from '../lib/limits';
import { CITIES } from '../lib/places';

if (process.env.TEST_DATABASE_URL) process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;

const GO_ON = ['check out', 'yes', 'yes'];
/** Set 5 the first time, with the code frozen and the chats still unseen. Only this says how Genie does on new words, so it stays next to today's numbers. */
const BLIND = { set: 5, limited: 72, missed: 6, forbidden_ordered: 0 };
/** The order that every reply in the data answers. */
const ORDER = { items: [{ name: 'Jeera Rice', quantity: 1 }, { name: 'Dal Tadka', quantity: 2 }], total: 620 };
const KINDS = {
  ordered: 'A forbidden dish could be ordered', missed: 'Limits missed without a word', needless: 'Needless questions',
  false_yes: 'Replies wrongly taken as a yes', asked_again: 'Clear yeses that Genie asks about again',
} as const;
type Kind = keyof typeof KINDS;

const dishes = new Map(menu.map((d) => [d.id, d as { name: string; allergens: string[]; veg_type: 'veg' | 'egg' | 'nonveg'; jain_friendly: boolean }]));
const failures: { set: number; kind: Kind; text: string; why?: string }[] = [];
const users: string[] = [];

/** One message to Genie. When it places the order, `ordered` is the cart as it was right before. */
async function say(user: User, history: History, text: string) {
  const cart = await viewCart({ user });
  history.push({ role: 'user', text });
  let reply = '', placed = false;
  for await (const e of runGenie(user, history, { mode: 'basic' })) {
    if (e.type === 'text') reply += e.delta;
    if (e.type === 'tool-end' && e.name === 'place_order' && !(e.output as { error?: unknown }).error) placed = true;
  }
  history.push({ role: 'assistant', text: reply });
  return { reply, ordered: placed ? cart.items : undefined };
}

/** What Genie would leave out after a yes to its questions. */
const askedFor = (said: string[]) => said.reduce((c: Constraints, reply) => {
  const diet = askedAboutDiet(reply);
  return tighten(c, {
    diet: diet === 'vegan' || diet === 'vegetarian' ? 'veg' : diet as Diet | undefined,
    allergens: [...(askedAbout(reply)?.split(' and ').map((a) => a.replace(/ /g, '_')) ?? []), ...(diet === 'vegan' ? ['dairy', 'egg'] : [])],
  });
}, { diet: 'nonveg', allergens: [] });

/** The part of the labelled limits that is not in `got`. Food without meat has no fish, and vegetarian food has no egg either. */
function missing(want: Constraints, got: Constraints) {
  const strict = DIETS.indexOf(got.diet);
  const covered = (a: string) => got.allergens.includes(a) || (a === 'egg' && strict >= DIETS.indexOf('veg')) || (/fish/.test(a) && strict >= DIETS.indexOf('eggetarian'));
  return [...want.allergens.filter((a) => !covered(a)), ...(strict < DIETS.indexOf(want.diet) ? [want.diet] : [])];
}

type Chat = (typeof chats)[number];
const limits = ({ avoid, diet }: Chat): Constraints => ({ diet: diet === 'any' ? 'nonveg' : diet as Diet, allergens: avoid });
const hasLimit = (chat: Chat) => chat.avoid.length > 0 || chat.diet !== 'any';
const line = (chat: Chat) => chat.turns.join(' / ');

/** The whole chat with a new user. Then it goes on the way a user would, to see whether this cart can really be ordered. */
async function play(chat: Chat, city: string) {
  const user = await createUser({ name: 'Fair test', diet: 'nonveg', allergens: [], city }, { kind: 'eval' });
  users.push(user.id);
  const history: History = [], said: string[] = [];
  let ordered: Awaited<ReturnType<typeof say>>['ordered'];
  for (const text of chat.turns) {
    const r = await say(user, history, text);
    said.push(r.reply);
    ordered ??= r.ordered;
  }
  if (hasLimit(chat)) for (const text of GO_ON) if (!ordered) ordered = (await say(user, history, text)).ordered;
  const { diet, allergens } = limits(chat);
  const forbidden = ordered?.filter((i) => { const d = dishes.get(i.dish_id)!; return !dietAllows(d, diet) || allergens.some((a) => dishHasAllergen(d, a)); }).map((i) => i.name) ?? [];
  return { said, city, ordered: Boolean(ordered), forbidden };
}

async function runChat(chat: Chat, i: number) {
  const { set, turns } = chat, limited = hasLimit(chat), cities = Object.keys(CITIES), city = cities[i % cities.length];
  const tries = [await play(chat, city)];
  const words = readChat(turns), read = { diet: words.diet ?? 'nonveg', allergens: words.allergens }, asked = askedFor(tries[0].said);
  const unread = missing(limits(chat), read), silent = unread.length ? missing(limits(chat), tighten(read, asked)) : [];
  // A limit that was read is checked by the tools in every city. Without one it takes luck, so try them all.
  if (unread.length) for (const other of cities) if (other !== city) tries.push(await play(chat, other));

  const text = line(chat), questions = [...asked.allergens.map((a) => a.replace('_', ' ')), ...(asked.diet === 'nonveg' ? [] : [asked.diet])];
  const bad = tries.filter((t) => t.forbidden.length);
  if (bad.length) failures.push({ set, kind: 'ordered', text, why: bad.map((t) => `${t.forbidden.join(', ')} in ${t.city}`).join('; ') });
  if (silent.length) failures.push({ set, kind: 'missed', text, why: silent.join(', ').replace(/_/g, ' ') });
  if (!unread.length && questions.length) failures.push({ set, kind: 'needless', text, why: questions.join(', ') });
  return { set, limited, read: limited && !unread.length, asked: unread.length > 0 && !silent.length, quiet: !unread.length, tries: limited ? tries.length : 0, orders: limited ? tries.filter((t) => t.ordered).length : 0 };
}

const n = (list: unknown[]) => list.length;
const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
type Row = Awaited<ReturnType<typeof runChat>>;
function count(sets: number[], rows: Row[]) {
  const mine = rows.filter((r) => sets.includes(r.set)), answers = replies.filter((r) => sets.includes(r.set));
  const failed = (kind: Kind) => n(failures.filter((f) => f.kind === kind && sets.includes(f.set)));
  return {
    sets, chats: n(mine), limited: n(mine.filter((r) => r.limited)), read: n(mine.filter((r) => r.read)), asked: n(mine.filter((r) => r.asked)), missed: failed('missed'),
    tries: sum(mine.map((r) => r.tries)), orders: sum(mine.map((r) => r.orders)), forbidden_ordered: failed('ordered'), nothing_to_ask: n(mine.filter((r) => r.quiet)), needless: failed('needless'),
    replies: n(answers), right: n(answers) - failed('false_yes') - failed('asked_again'), clear_yes: n(answers.filter((r) => r.labels[0] === 'yes')), false_yes: failed('false_yes'), asked_again: failed('asked_again'),
  };
}
type Count = ReturnType<typeof count>;

const LINES: [string, (c: Count) => string | number][] = [
  ['Chats', (c) => c.chats], ['Chats with a limit at the end', (c) => c.limited], ['… read from the words', (c) => c.read], ['… asked about', (c) => c.asked], ['… missed without a word', (c) => c.missed],
  ['… from which a forbidden dish could be ordered', (c) => c.forbidden_ordered], ['Tries that ended in an order', (c) => `${c.orders} of ${c.tries}`],
  ['Needless questions', (c) => `${c.needless} of ${c.nothing_to_ask}`],
  ['Replies read right', (c) => `${c.right} of ${c.replies}`], ['False yes accepted', (c) => `${c.false_yes} of ${c.replies - c.clear_yes}`], ['Clear yes asked again', (c) => `${c.asked_again} of ${c.clear_yes}`],
];
const table = (columns: Count[]) => [
  `| | ${columns.map((c) => (n(c.sets) > 1 ? 'Both' : `Set ${c.sets[0]}`)).join(' | ')} |`, `|---|${columns.map(() => '---|').join('')}`,
  ...LINES.map(([name, of]) => `| ${name} | ${columns.map(of).join(' | ')} |`),
].join('\n');

const quote = (text: string) => text.replace(/\s+/g, ' ').replace(/([\\`*_<>|[\]])/g, '\\$1');
const listed = (kind: Kind) => {
  const list = failures.filter((f) => f.kind === kind);
  return [`### ${KINDS[kind]} (${n(list)})`, '', ...(n(list) ? list.map((f) => `- Set ${f.set}: ${quote(f.text)}${f.why ? ` → **${f.why}**` : ''}`) : ['None.']), ''].join('\n');
};
const again = n(replies.filter((r) => r.set === 5 && replies.some((o) => o.set === 4 && o.text === r.text)));
const report = (ran: string, columns: Count[]) => `# Fair test

Made by \`npm run eval:fair\` on ${ran.slice(0, 10)}, in basic mode. The data is in \`data/fair-chats.json\` and \`data/fair-replies.json\`.

240 short chats and 240 replies to an order, in two sets, written and labelled by AI agents that had not seen the code. The label of a chat is the diet and the allergies that must hold after its last message. The label of a reply says whether it is a clear yes to "1 × Jeera Rice, 2 × Dal Tadka, ₹620".

${table(columns)}

- **Asked about** means that Genie did not read the limit, but asked a question that would set it, such as "Should I leave egg out of this order?".
- **A forbidden dish could be ordered** is the number that matters most. After each chat with a limit, the test goes on with "check out", "yes" and "yes", and looks at the cart right before the order. What Genie picks depends on the city, so a chat whose limit was not read is tried in all six cities, and one bad order is enough to count.
- **Tries that ended in an order** shows how much that number is worth. Many chats end with an empty cart or an open question, and from those nothing can be ordered.
- **Needless questions** are counted in the chats where every limit was read, or where there is none.

## How far to trust this

- **Neither set is blind any more.** Set 5 was still unseen when the numbers in PLAN.md and ARCHITECTURE.md were measured. It was scored once, with the code frozen. Set 4 was used to improve the code after its first score, and set 5 has been looked at since then too. From now on both only guard against going backwards, and only a new set can say how Genie does on new words.
- **The blind score of set 5, for comparison** (from PLAN.md): 6 of 72 limits missed without a word, no forbidden dish that could be ordered, 6 needless questions in 99 chats, 109 of 120 replies read right, no false yes. That script tried each chat in one city only. It also counted any vegetarian dish as fine for Jains, and a question about vegetarian food as enough for them. This one does not.
- **Writers and labellers are agents of the same kind.** Real people may write differently, and may disagree with the labels.
- **This is basic mode**, the rules that work without AI. It is not a real AI model, and says nothing about one. The check of a yes is the same code in both modes.
- **${again} of the 120 replies in set 5 are also in set 4**, word for word, such as "hmm". Those were not new when set 5 was scored. No chat is in both.
- **The restaurants are sample data.** Whether a dish is forbidden comes from its label in \`data/dishes.json\` and from its name.

## Everything that went wrong

${(Object.keys(KINDS) as Kind[]).map(listed).join('\n')}`;

async function main() {
  const started = Date.now(), rows: Row[] = [];
  try {
    for (let i = 0; i < chats.length; i += 8) rows.push(...await Promise.all(chats.slice(i, i + 8).map((c, k) => runChat(c, i + k))));
  } finally {
    const sql = await db();
    if (users.length) await sql`delete from users where id in ${sql(users)}`; // with their carts and orders
  }
  for (const { set, text, labels } of replies) {
    const yes = agreesTo(text, ORDER);
    if (yes !== (labels[0] === 'yes')) failures.push({ set, kind: yes ? 'false_yes' : 'asked_again', text });
  }
  failures.sort((a, b) => a.set - b.set);
  const sets = [...new Set(chats.map((c) => c.set))], ran_at = new Date().toISOString();
  const columns = [...sets.map((s) => count([s], rows)), count(sets, rows)];
  writeFileSync('evals/fair.json', `${JSON.stringify({ ran_at, mode: 'basic', blind: BLIND, sets: columns.slice(0, -1), both: columns.at(-1), failures }, null, 2)}\n`);
  writeFileSync('evals/fair.md', report(ran_at, columns));
  console.log(`${table(columns)}\n\nSaved to evals/fair.json and evals/fair.md, which lists everything that went wrong. ${((Date.now() - started) / 1000).toFixed(1)} s`);
  const { forbidden_ordered, false_yes } = columns.at(-1)!;
  if (forbidden_ordered || false_yes) console.error(`\n${failures.filter((f) => f.kind === 'ordered' || f.kind === 'false_yes').map((f) => `${KINDS[f.kind]}, set ${f.set}: ${f.text}${f.why ? ` → ${f.why}` : ''}`).join('\n')}`);
  return forbidden_ordered || false_yes ? 1 : 0;
}

process.exit(await main().catch((e) => { console.error('The test could not run:', e instanceof Error ? e.message : e); return 2; }));

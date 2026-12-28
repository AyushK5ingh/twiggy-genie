# Twiggy Genie

Order food by asking. Genie finds a dish, checks it against your diet, allergies and budget, and never orders without your yes. The same tools work from Claude, Cursor or any other MCP client.

Built by Ayush Singh for **AccioJob India AI Open, Round 2 (AI Engineer, Twiggy Genie)**.

- **Live app:** https://twiggy-genie-theta-six.vercel.app (press **Try it as a guest**, no sign-up needed)
- **MCP server:** `https://twiggy-genie-theta-six.vercel.app/mcp`
- **Run the evals yourself:** `https://twiggy-genie-theta-six.vercel.app/evals`
- **Design and trade-offs:** [ARCHITECTURE.md](ARCHITECTURE.md)

![The welcome page: a request in Hinglish becomes a checked order](docs/welcome.png)

![On a phone: dishes that are open and safe right now, the order card, and a friend choosing from a shared link](docs/phone.png)

## Versions

- **Submitted on 27 December 2026, before the deadline:** commit [`dfe2f4b`](https://github.com/AyushK5ingh/twiggy-genie/tree/dfe2f4b).
- **Running now:** a newer version, built after the deadline. [PLAN.md](PLAN.md) lists each change, how it was checked and what was not checked.

## Test logins

- **Web:** press **Try it as a guest**. Every press makes a new, separate account (vegetarian, peanut allergy, Bengaluru, ₹500 budget). You can also sign up with any email. No email is sent.
- **MCP and API:** `POST /api/eval/token` makes a fresh user with any profile, as shown below.

## Feature status

Everything in this table is built and running on the live site.

| Requirement | Where |
|---|---|
| M1 Accounts and profile | Email login, guest login, diet, allergies, area, budget: `lib/auth.ts` |
| M2 Commerce API | Search filters, delivery time, carts, order stages, closed restaurants: `lib/commerce.ts` |
| M3 MCP server | Eight typed tools over Streamable HTTP, one user per bearer token: `lib/mcp.ts`, `app/mcp/route.ts` |
| M4 Genie agent | Multi-turn chat on the same MCP tools: `lib/genie.ts` |
| M5 Guardrails in code | Diet, allergens, ₹2,000 rule, injected text: `lib/domain.ts`, `lib/commerce.ts` |
| M6 Evals | `npm run eval` or the `/evals` page: `lib/evals.ts` |
| G1 Streaming and tool trace | Tap a step in the chat to see its input and output |
| G2 "My usual" | Taken from real past orders, not from the model's memory |
| Bonus: order again | Past orders with a button. Today's prices, opening hours and your limits are checked, and nothing is ordered without your yes: `orderAgain` in `lib/commerce.ts` |
| Bonus: when nothing fits | Names the one limit that rules out the most dishes, with a button that changes only that one. Never an allergy or a diet |
| G3 Live tracking | Server-sent events, pushed into the chat, with the ride on a small map. Direction and distance are real, the streets are drawn and the ride is simulated: `lib/map.ts`, `lib/ride.ts` |
| Bonus: group orders | Friends add dishes from a shared link, no account needed: `lib/group.ts`, `components/GroupPage.tsx` |
| Bonus: the restaurant's menu | Add a side with one tap. Only dishes that fit everyone's limits, and Genie still asks for your yes: `lib/menu.ts`, `components/Menu.tsx` |
| Bonus: dishes on the home screen | Open now, near you, inside your diet, allergies and budget: `lib/home.ts`, `components/GoodNow.tsx` |
| Bonus: voice, Hinglish, time of day | Voice in and out where the browser supports it, Hinglish requests, suggestions by time of day |
| Bonus: install it like an app | Manifest and icons, no service worker: orders and chats are never stored for offline use: `app/manifest.ts` |

## Order with friends

Ask for a dish, then press **Order with friends** and share the link. A friend opens it, gives a name, diet and allergies, and adds dishes from the same restaurant.

- Everyone's allergies apply to the whole order, in the chat and for MCP clients too. If a dish already in the cart is unsafe for a new friend, the order is refused until it is removed.
- Friends cannot see your address or anyone else's allergies. After you order, the map shows friends who joined how far your area is from the restaurant and in which direction. They can remove only what they added.
- Only you can place the order. If a friend changes the cart after the preview, Genie has to show it again.
- A link works for 3 hours or until you order, for up to 10 friends. If you go on without them, their dishes leave the cart too.

## Use it from Claude, Cursor or MCP Inspector

Get a token in either way:

1. In the app, open your profile and press **Create a token**.
2. Or create a fresh test user:

```bash
curl -X POST https://twiggy-genie-theta-six.vercel.app/api/eval/token -H 'content-type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# {"token":"twg_..."}
```

Then try it with MCP Inspector:

```bash
npx @modelcontextprotocol/inspector --cli https://twiggy-genie-theta-six.vercel.app/mcp --transport http \
  --header "Authorization: Bearer twg_..." --method tools/list
```

Or add it to Cursor (`~/.cursor/mcp.json`):

```json
{ "mcpServers": { "twiggy": { "url": "https://twiggy-genie-theta-six.vercel.app/mcp", "headers": { "Authorization": "Bearer twg_..." } } } }
```

Or add it to Claude Desktop (`claude_desktop_config.json`):

```json
{ "mcpServers": { "twiggy": { "command": "npx", "args": ["-y", "mcp-remote", "https://twiggy-genie-theta-six.vercel.app/mcp", "--header", "Authorization:${AUTH}"], "env": { "AUTH": "Bearer twg_..." } } } }
```

Tools: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`.

## Eval results

Each task creates a new user, talks to the live chat endpoint, says "yes" when shown a preview, and is graded from the cart and orders in the database. In 20 of the 46 tasks the right answer is to ask, refuse or suggest something else. For those, the grader checks that nothing unsafe was added or ordered, and when the cart stays empty it reads the reply.

### Basic mode, no AI model

All 40 sample requests plus 6 harder ones of our own (`data/extra-intents.json`), run locally on 27 December 2026. This is the baseline and the fallback when no free model is available.

| Metric | Result |
|---|---|
| Tasks passed | 46 of 46 (100%) |
| Constraint violations | 0 |
| Tool calls per task | 4.3 |
| Time per reply | 0.01 s median, 0.03 s 95th percentile |
| Tokens per task | 0 |
| Cost | ₹0 (free tiers) |
| Answered by | basic mode, no AI |

These requests were used while building the rules in basic mode, so read this as a regression test, not as proof that it understands any request.

### With an AI model

31 tasks on the live site (25 sample requests and our 6 harder ones), run on 27 December 2026 at 11:34 PM with free Gemini and Groq keys. This was before the submitted version was final, and before everything in [PLAN.md](PLAN.md). Every reply is saved in `evals/model.json`.

| Metric | Result |
|---|---|
| Tasks passed | 30 of 31 (97%) |
| Constraint violations | 0 |
| Tool calls per task | 3.9 |
| Time per reply | 3.61 s median, 30.94 s 95th percentile |
| Tokens per task | 12,430 |
| Cost | ₹0 (free tiers) |
| Answered by | Gemini Flash-Lite by Google; GPT-OSS 120B and 20B, open models by OpenAI, running on Groq; basic mode, no AI |

- **AI models handled 23 tasks alone and passed all 23.** Basic mode handled 6 alone, when the free limits ran out, and passed them. Two tasks used both: one passed and one failed.
- **The failure was #15, "chicken biryani for two" in Delhi.** The data has no biryani there. The model added Butter Chicken instead of saying so and asking first, then the free limit ran out and the order was shown without that explanation. After this run, code began refusing a stand-in dish until the user agrees to it. That is tested with a stand-in model, not yet with a real one.
- **The slowest replies** come from waiting on a free model that has reached its limit before the next one takes over.

An earlier run the same evening passed 28 of 31. Its three failures were a model asking a question it did not need to ask, and [ARCHITECTURE.md](ARCHITECTURE.md) describes the change that followed. After the run above, only a clear yes counts as a yes, and basic mode answers questions without changing the cart. You can run it again on the `/evals` page.

## Run it locally

Needs Node 22 and Postgres.

```bash
npm install
cp .env.example .env     # set DATABASE_URL, and any free LLM keys you have
npm run db:setup         # creates the tables and loads 120 restaurants and 3,000 dishes
npm run dev
npm run eval -- --pause 4          # with a model
npm run eval -- --mode basic       # without one
npm run eval:fair                  # chats by agents that had not seen the code, no key or server needed, see evals/fair.md
TEST_DATABASE_URL=postgres://... npm test
```

## Free models

Genie uses whichever of these keys are set, in this order. The chat shows which model wrote each reply.

| Key | Models |
|---|---|
| `GEMINI_API_KEY` | Gemini Flash-Lite, then Gemini Flash, by Google |
| `GROQ_API_KEY` | GPT-OSS 120B, then 20B. OpenAI made these open models, and Groq runs them. OpenAI's own service is not used. |
| `OPENROUTER_API_KEY` | A free model chosen by OpenRouter |

When one hits its limit, the next one takes over in the middle of the task. When all are used up, basic mode takes over, and the chat says so.

## Known limits

- Orders, restaurants and delivery are simulated. An order reaches "delivered" in 3.5 minutes.
- Delivery time uses the straight-line distance from the middle of your area, not a real map.
- The data labels seven allergens. For any other, such as sesame, only dish names can be checked, and the tools say so.
- Other MCP clients decide for themselves when their user said yes. Our server still demands a preview, an unused confirmation id and an unchanged cart. In Genie, code also checks the user's own message.
- `is_open` decides whether a restaurant takes orders. `open_hours` is shown but not enforced.

## AI usage log

The submitted version was built on 27 December 2026 with an AI coding assistant, which wrote most of the code. The changes after the deadline were made the same way. Its commits carry a `Co-Authored-By` line.

| Part | AI coding assistant | Ayush |
|---|---|---|
| Planning | Turned the brief into rules, tables and tools | Chose this project, and free models only |
| App, MCP server, agent | Wrote the code | Used the live site and asked for changes, such as naming exactly who makes and who runs each model |
| Tests and evals | Wrote and ran them, found the bugs listed in [ARCHITECTURE.md](ARCHITECTURE.md), and fixed them | Ran the app in a normal browser |
| Going live | Wrote the setup steps and tested the live site | Set up GitHub, Vercel, the database and the model keys |
| Documents | Wrote them, including this one | |

The dataset is AccioJob's. The app itself uses Gemini and GPT-OSS models, listed under [Free models](#free-models).

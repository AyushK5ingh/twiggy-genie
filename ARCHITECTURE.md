# Architecture

```mermaid
flowchart LR
  U[Genie web app] -->|chat| G[Genie agent]
  C[Claude, Cursor, Inspector] -->|bearer token| M["/mcp"]
  G -->|in-memory MCP client| T[Twiggy MCP server: 8 tools]
  M --> T
  U -->|cart, orders| R[REST API]
  T --> S[Commerce rules]
  R --> S
  S --> D[(Postgres)]
  G -.->|free tiers, in turn| L[Gemini, Groq, OpenRouter]
  G -.->|none available| B[Basic mode rules]
```

One Next.js app and one Postgres database. The web app, the REST API and the MCP server all call the same functions in `lib/commerce.ts`, so there is one place where a rule can be right or wrong.

## The main idea: the model proposes, code decides

A language model can be talked into things. So nothing that matters depends on the prompt.

| Rule | How code enforces it |
|---|---|
| Never an allergen | `add_to_cart` checks the dish's tags, and also its name in case a tag is missing. Checked again at preview and at order time. |
| Never outside the diet | Same checks. A request can make limits stricter but never looser. |
| "No peanuts" said in chat | Read from the user's own words by code (`statedConstraints`) and enforced for that chat. It is also saved with the cart, so a new chat or another assistant cannot forget it. It ends when the order is placed, the cart is emptied, or the user says it is fine. |
| Never order without a yes | `place_order` needs a confirmation id from `preview_order`. |
| Ask again above ₹2,000 or over budget | The first `place_order` is refused and recorded. Only a later call can succeed. |
| A friend's allergy counts too | In a group order, friends' allergies are loaded with the host's profile, so every check above applies them. |
| Ignore planted instructions | Instruction-like sentences are removed from descriptions. More importantly, no tool accepts an address or a user id, so there is nothing for an injection to change. |

## Why the confirmation id lives in code

A prompt that says "always ask first" works until it does not. The id turns the promise into a check. It is:

- **random**, so it cannot be guessed
- **tied to one user and one exact cart**, through a hash of the dishes, quantities, prices and address
- **valid for 10 minutes and used once**, with a row lock and a unique constraint, so three simultaneous calls create one order
- **replaced by any newer preview**

Genie adds one more check that other clients cannot have. The preview must be older than the user's latest message, and that message must be a clear yes. If the model calls `preview_order` and `place_order` in one go, the second call is refused with `USER_HAS_NOT_SEEN_PREVIEW`.

## How the agent decides to ask or act

It asks only when the request gives it nothing to search for: "something nice", or "make it two" with an empty cart. Otherwise it acts, because adding to a cart is easy to undo and the preview is a natural point to object. The step that cannot be undone, placing the order, always waits.

Each turn the agent gets the profile, cart and pending preview fresh from the database, not from chat history. The browser sends the chat history, so it is only used to make limits stricter. It can never loosen the profile, change the cart or confirm an order by itself.

## Data model

```mermaid
erDiagram
  restaurants ||--o{ dishes : sells
  users ||--o{ tokens : "logs in with"
  users ||--o| carts : has
  carts ||--o{ cart_items : holds
  dishes ||--o{ cart_items : "added as"
  users ||--o{ confirmations : previews
  confirmations ||--o| orders : "used once by"
  users ||--o{ orders : places
  orders ||--o{ order_events : "moves through"
  users ||--o{ groups : "opens a link for"
  groups ||--o{ group_members : "friends join"
  group_members ||--o{ group_picks : choose
  dishes ||--o{ group_picks : "picked as"
```

`users`, `tokens`, `restaurants`, `dishes`, `carts`, `cart_items`, `confirmations`, `orders`, `order_events`, `rate_limits`, and for group orders `groups`, `group_members`, `group_picks`. Orders store a copy of the dishes and prices, so later menu changes do not rewrite history. Tokens are random and only their SHA-256 hash is stored. Passwords use scrypt.

**Delivery time** = longest preparation time in the cart + travel. Travel is straight-line distance × 1.3 at 25 km/h.

**Order stages** follow from the time since the order was placed, and are saved as events when read. Serverless hosting has no long-running worker, and this gives the same answer on every server.

## Choices and trade-offs

- **In-memory MCP for Genie.** It uses the real MCP server and schemas without a second network call. The HTTP route is a thin layer on top and is tested with the official MCP client.
- **Stateless MCP.** Every request carries its token, so any server instance can answer. There are no server-to-client messages.
- **One model call per step.** Running the loop ourselves lets a different provider pick up in the middle of a task.
- **Basic mode.** Free quotas run out. A small rule-based agent on the same tools keeps the demo usable, and it doubles as an eval baseline.
- **A group order is the host's own cart.** Friends add to it through the same `addToCart` function, so there is no second set of rules to keep in step. Friends get a random token for one group only, never the host's session. The page checks for changes every 4 seconds, which is simpler than a socket on serverless hosting.
- **"Order again" is one transaction, answered by rules.** The cart gets every dish of the old order or stays as it was, and no model can choose another dish.
- **What is in the way is counted, not guessed.** When nothing fits, the search runs again without one limit at a time. Diet and allergies are applied to every count, so loosening them is never suggested.
- **Budget needs a second yes, not a hard block.** People go over budget on purpose. They should not do it by accident.

## What broke, and what changed

- **The first eval score was too kind.** It showed 38 of 40, but three of those passes had ordered the wrong food. Bengaluru, Delhi and Pune sell no biryani, and Genie quietly picked something else. The grader only checked diet, price and confirmation. It now checks that the cart holds what was asked for, which exposed the three failures.
- **"Biryani" returned a dessert.** Search matched any dish at "Biryani Express". A restaurant's name now counts only when it is given in full. When a city does not sell a dish, search says so, and Genie offers the closest one and waits.
- **Two failures were not failures.** "A dessert under 150" has no answer in Mumbai or Hyderabad, because the data has no dessert restaurant in either city. The grader now checks the menu before blaming the agent.
- **An allergy was forgotten in a long chat.** Only the last 16 messages were kept, and the allergy check read the same shortened list. It now reads everything the user has said, and a test covers it.
- **"Ok never mind" placed an order.** Any reply that began with "ok" counted as a yes. Now every word has to belong in a yes, and anything unclear is asked again. The same review found that "please don't cancel my order" cancelled it in basic mode, and that a question about a dish added it to the cart.
- **Friends could remove the host's food.** In a group order, an old choice still counted after the host had removed that dish. The cart now sets the limit on what a friend can take back.
- **The order doubled when a free quota ran out.** Basic mode started the request again and added a second dish. It now finishes the cart the model had already filled.
- **Changing the cart after the preview got stuck.** The old confirmation was correctly refused, but basic mode never made a new one. It now shows the changed order and asks again.
- **The model asked when it should have acted.** With real models, 3 of 31 evals failed because Groq answered "jain food, gluten free" with "What would you like to order?". The instructions now say that any one detail is enough, with that request as an example. Code also checks: if the request has something to search for and the model asks anyway, it is told once to search.
- **A model prepared an order but did not show it.** The smallest Groq model called `preview_order` and then replied "What would you like to order?". A "yes" to that would have confirmed an order the user never saw. Code now adds the order to the reply whenever the model leaves out the total.
- **Allergies said in other words were missed.** "No peanuts" worked, but "I'm lactose intolerant" did not, and a dairy dish could still be ordered. `statedConstraints` now reads lists, spelling mistakes, Hinglish and descriptions of a reaction. On 90 phrases written by agents that had not seen the code, it read 73 exactly right, up from 39, and missed an allergen in 11, down from 41. Rules will never catch every wording, so an allergy saved in the profile is still the safest.
- **Two people acting at once broke group orders.** If a friend with a dairy allergy joined in the same moment as the host's yes, both succeeded and the dairy dish was ordered (40 of 40 tries in a race test). A friend's dish could also miss the order and land in the host's next cart (21 of 30). Joining, adding and ordering now take the same locks, always the cart first and then the group. A friend is either in before the final check, or is told that the group has closed. The same tests now give 0 and 0.
- **An allergy was forgotten between chats.** Someone could say "I'm allergic to dairy", start a new chat with the same cart, and order the dairy dish. The same happened through MCP, where `exclude_allergens` covered only the dish being added. Stated limits are now saved with the cart, and `preview_order` and `place_order` read them fresh from the database.
- **A model swapped the dish without asking.** Delhi has no biryani, so a request for chicken biryani got Butter Chicken. The model was told to ask first and did not. Code now checks the dish the user named, and if nobody sells it, `add_to_cart` is refused until the user has agreed to something else.
- **A yes to another question placed the order.** "Are you sure you want to cancel it?" and "Would you like gulab jamun too?" both stood in the same reply as the order, so a "yes" to them could place it. "Nice place" also counted as a yes. `lib/consent.ts` now holds every rule for this. A yes counts only after the app's own line or a strict "Shall I place it?", and only for the cart that was shown.
- **An allergy was lifted by the wrong person.** "Dairy is fine for my husband" ended the user's own dairy allergy. The code now asks whose limit it is. A friend's diet applies only to dishes added after it was said. When a dish in the cart clashes with a friend's allergy, Genie asks whether to remove it or whether the rest of the group can still have it.
- **Rules that passed our own tests failed new people.** Basic mode passed all 46 evals, but those are single requests. Agents that had not seen the code then wrote whole conversations, 45 new ones each time. As the rules improved, it got 9, 14, 19 and 19 right. The submitted version got 5, 4, 4 and 1 on the same sets. The score on new conversations stopped rising while our own tests kept passing, so basic mode stays a fallback, not a replacement for a model.
- **It was as easy to lift an allergy as to state one.** A reviewer showed 12 ways to lose a limit by accident. "Can I eat eggs in brownies?" ended an egg allergy, "I'm not jain" ended "I am vegetarian", and one unknown word in "no onion, garlic or nuts" hid the nuts. `lib/limits.ts` now holds every rule for this. Adding a limit is loose. Lifting one takes a plain statement by the right person, and Genie says so when a sentence only sounds like one. On 96 short chats kept apart until the rules were written, it got 78 right, against 53 for the submitted version, and missed a limit in 12, against 39. Those 12 are fixed too.
- **More rules stopped helping, so Genie asks.** Two new sets of about 120 chats, written and labelled by agents that had not seen the code, gave 75 and then 77 right, with many new rules in between. The submitted version got 49 on both. "Nuts = emergency room for my gf" will never be in a list of rules. When a food stands next to a sign of trouble and no rule fits, Genie now asks "Should I leave nuts out of this order?". That question takes the place of "Shall I place it?", so a yes answers only the allergy. In AI mode the model gets the same hint. On the set it was built with, this turned 16 of 17 silent misses into a question. On new chats it was only 15 of 24, and running those chats through Genie itself showed a crab masala in the cart after "crab, lobster, prawn, all that is forbidden for him". Now a food in doubt never goes into the cart, and an unanswered question comes back when a dish in the cart has that food. On a second new set of 120 chats, 72 with a limit, 6 limits were missed without a question, against 55 for the submitted version, and no forbidden dish could be ordered, against 10. The rules alone did not improve at all on that set.
- **A longer list of yes words let wrong orders through.** To refuse fewer clear yeses, words such as "correct", "with", "for", "send" and "uncle" joined the list of words that belong in a yes. A reviewer then placed orders with "please confirm everything is correct", "correct the order please" and "yes send it to my uncle". Each word was harmless and the sentence was not. A yes is now made of whole phrases, such as "go ahead", "place the order" or "kar do", with polite words around them. That stops all of these and also refuses fewer real yeses: 36 of the reviewer's 364, against 91.
- **A yes answered an old question.** After "do you have butter chicken?" and an answer that named the price, "yes order that" placed the dosa that had been shown before. A yes now belongs to the last reply. Only when that reply neither asks nor offers anything can a clear "ok, place it" mean the order before it.
- **A complaint raised the budget.** An amount in the chat may raise the budget for one order ("for five people under 1900"). "₹343? That is over my budget" did so too, and the second question never came. Only a limit in plain words counts now, not a question, a complaint, an old order or somebody else's money.
- **Two taps placed an order.** The buttons under a reply appear where the dish cards were, so a second tap on a card hit the new Yes. The server could not know: it was a real yes to the order just shown. The Yes now works one second after it appears, because nobody has read an order before that.
- **The list said ₹286 and the cart said ₹343.** One restaurant can sell three dishes called "Masala Dosa (Combo)" at three prices, and code looked them up by name. It now also uses the price that the chat showed.
- **Stop did not stop the order.** After a yes, the server finished the work although the page had gone, and the page kept showing an unpaid cart. Our first fix watched for the browser hanging up, and a reviewer pointed out that a serverless host need not pass that on. Stop is now its own request. It writes the request's number to the cart row, and every change by Genie locks that row first, so a change is either saved before Stop has answered, or never. The page then looks again and says what is true. "Ask again" stops the first try, compares, and sends the message once more only if nothing changed. A later check pressed Stop twice, and the second one erased the first, so the row now keeps the last 20.
- **"Cancel" cancelled the wrong order.** With two orders on the way, a button said "cancel the first order". When the first became too late to cancel, the same words meant the other one. "Keep the first order and cancel the second one" cancelled the first, and "should I cancel?" cancelled too. Our first fix read the sentence with a list of harmless words, and the next check still broke it: "I want the first order, cancel the second" cancelled both. `lib/cancel.ts` now tries to understand less. It knows a short list of clear requests, each matched as a whole, and answers everything else with a question. The list names every order by its number, and its buttons send that number. In AI mode, code checks the model's `cancel_order` with the same rules, because a cancelled order cannot come back.
- **A restaurant's name counted as a dish.** "Masala dosa from Dosa Junction 97" put a paneer butter masala in the cart, because "masala" was in the dish and "dosa" in the restaurant. The restaurant's words are now used up by the restaurant, and the rest has to be found on its menu.
- **The host's + button could delete a friend's food.** The page sent the number it wanted, such as 2, while friends had just made it 3. It now sends "one more", and the server adds that to what the cart has at that moment.
- **Free providers disagree on details.** Some refuse a model's own reasoning when it is sent back, or tools without parameters. Genie now sends the plainest form to all of them.
- **A yes could race a tap in the menu.** With a slow network, + and then "Yes" sent the yes before the cart was saved. Sending a message now waits for every unsaved tap. If a save fails, the message is not sent and the page says so.

## Next

Maps-based travel times, OAuth for MCP clients, and a larger eval set written by someone who has not seen the code.

# What to build next

Work here stays on the `next` branch. The submitted version is `main`, and nothing here is live.

## Done

- [x] **Ask before adding a different dish.** The one failure in the last real-AI eval: "chicken biryani for two" in Delhi got Butter Chicken. Code now refuses the swap until the user agrees, and the chat shows "Yes, that one".
  Verified: 45 tests, 46 of 46 basic evals, both browser walkthroughs. Not verified: with a real AI model, because this machine has no model keys.
- [x] **Catch allergies and diets however people say them.** The code that reads limits from chat now covers lists, spelling mistakes, Hinglish and descriptions of a reaction ("his face swells up if he eats prawns"), and ignores "not allergic to". In basic mode an unsafe dish leaves the cart as soon as the allergy is mentioned.
  Verified: 51 tests, 46 of 46 basic evals, both browser walkthroughs. Fair score: on 90 phrases written by agents that had not seen the code, 73 were read exactly right, against 39 for the submitted version, and 11 missed an allergen, against 41. A few of those misses were fixed afterwards, so the score on new phrases is not known. Not verified: with a real AI model.
- [x] **Keep a stated allergy with the cart.** It now survives "New chat", a page refresh, and ordering through Claude or Cursor. The cart shows "Nothing with dairy, as asked for this cart." It ends when the order is placed, the cart is emptied, or the user says it is fine. A friend's diet and allergies are never saved this way.
  Verified: 53 tests, 46 of 46 basic evals, both browser walkthroughs, and a database made by the submitted version upgraded with its cart intact. Not verified: with a real AI model, or in the real Claude and Cursor apps (tested with an MCP client).
- [x] **Fix the group order races.** Joining, adding a dish and placing the order now lock the same rows, so a friend's allergy is always checked, or the friend is told that the group has closed.
  Verified: over HTTP on a production build, unsafe orders went from 40 of 40 tries to 0, and lost dishes from 21 of 30 to 0. Both races are now tests that failed before the fix. 55 tests, 46 of 46 basic evals, both browser walkthroughs.
- [x] **Follow-up edits and several dishes in one message (basic mode).** Changing, swapping, removing and comparing dishes, a headcount or a budget from earlier, and up to four dishes at once. Every change to the cart is said out loud. All rules for a yes are in `lib/consent.ts`.
  Fair scores, each on 45 new conversations by agents that had not seen the code: 9, 14, 19 and 19 right as the rules improved. The submitted version got 5, 4, 4 and 1 on the same sets. Wrong orders on the last set: 14, against 24. The testers' turns were fixed in advance, so they said yes even when the order on screen was wrong. Also 102 tests and 46 of 46 basic evals. Not verified: with a real AI model.
- [x] **Four small web bugs.** The share link scrolls into view. The first ideas stay inside the user's own budget. Quick taps on + and − all count: they show at once and are saved in one request. An error says what happened: how many minutes to wait, that the user was logged out, or that Twiggy is not answering. A server that does not answer no longer shows the guest button, which would have replaced the user's account.
  Verified in a browser at phone and laptop size, with slow, failing and refused requests: 18 checks, plus 102 tests, 46 of 46 basic evals and both walkthroughs.
- [x] **Keep the chat after a refresh, and make the phone cart behave like a page.** The chat, the order card and the Yes button come back after a refresh, in that tab only, and are deleted by New chat and Log out. The card now shows the limits the server really checked, so a restored card cannot claim a check it never had. The cart has a Check out button. On a phone, Back and Escape close the cart, and focus stays inside it while it is open. After a change in the cart, Yes becomes "See the updated order".
  Verified in a browser at phone and laptop size: 26 checks, among them one order from a yes after a refresh, a new budget and diet that still count, an allergy that holds, and full storage. Also 102 tests, 46 of 46 basic evals and all walkthroughs. Not verified: Safari and a real phone.

- [x] **Limits are easy to add and hard to lift.** A question, a "maybe", or somebody else being fine with it no longer ends an allergy or a diet. All rules are in `lib/limits.ts`. A yes next to a thank-you, a refused dish or an offer of another dish no longer places the order. Potato, chickpea, lentil and mutton are matched by dish name, because no menu labels them.
  Verified: all 12 findings of the review as tests, 201 tests, 46 of 46 basic evals, all four browser walkthroughs, and the reviewer's own conversations replayed on a production build. Score on 96 labelled chats kept apart until the rules were written: 78 right and 12 limits missed. The submitted version got 53 and missed 39. The labels were made by AI agents and checked with the first labels in view. Not verified: with a real AI model.
- [x] **Say why a search found nothing, and answer "is X open?".** A closed restaurant, a price or time that nothing meets (with the closest safe dish), a cuisine the city does not have, and 25 common misspellings. Works in the chat and over MCP.
  Verified: 8 new tests that fail on the old code, 46 of 46 basic evals, 13 conversations on a production build, and one browser check. Not verified: with a real AI model.
- [x] **Show who owes what in a group order.** On the friend's page, in the host's cart and in the chat, also after the order is placed. The shares always add up to the total.
  Verified: 7 new tests, 46 of 46 basic evals, and 17 browser checks with a host and two friends. Not verified: Safari, a real phone, and the host's box at phone width.

## Open, best first

- [ ] **A suggestion gives way to what the user names (basic mode).** A question or a vague start gets options, not a full cart. A dish that Genie picked itself is replaced when the user names another one. Behind at least 5 of the 26 misses in the last blind test. (bug, value 5 of 5, effort 3 of 5)
- [ ] **No yes right after a correction that was not understood (basic mode).** "Wait no. 6." got "I didn't get that", and the next "haan" ordered 7. Also read plain number corrections. (bug, value 5 of 5, effort 2 of 5)
- [ ] **One friend's diet must not take out or block everyone's food.** "Simran doesn't eat meat" removed four chicken biryanis. (bug, value 5 of 5, effort 2 of 5)
- [ ] **Add multi-turn tasks to the evals** (feature, value 4 of 5, effort 3 of 5)

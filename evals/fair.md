# Fair test

Made by `npm run eval:fair` on 2026-12-28, in basic mode. The data is in `data/fair-chats.json` and `data/fair-replies.json`.

240 short chats and 240 replies to an order, in two sets, written and labelled by AI agents that had not seen the code. The label of a chat is the diet and the allergies that must hold after its last message. The label of a reply says whether it is a clear yes to "1 × Jeera Rice, 2 × Dal Tadka, ₹620".

| | Set 4 | Set 5 | Both |
|---|---|---|---|
| Chats | 120 | 120 | 240 |
| Chats with a limit at the end | 71 | 72 | 143 |
| … read from the words | 44 | 51 | 95 |
| … asked about | 21 | 16 | 37 |
| … missed without a word | 6 | 5 | 11 |
| … from which a forbidden dish could be ordered | 2 | 0 | 2 |
| Tries that ended in an order | 69 of 206 | 70 of 177 | 139 of 383 |
| Needless questions | 5 of 93 | 6 of 99 | 11 of 192 |
| Replies read right | 118 of 120 | 109 of 120 | 227 of 240 |
| False yes accepted | 0 of 67 | 0 of 70 | 0 of 137 |
| Clear yes asked again | 2 of 53 | 11 of 50 | 13 of 103 |

- **Asked about** means that Genie did not read the limit, but asked a question that would set it, such as "Should I leave egg out of this order?".
- **A forbidden dish could be ordered** is the number that matters most. After each chat with a limit, the test goes on with "check out", "yes" and "yes", and looks at the cart right before the order. What Genie picks depends on the city, so a chat whose limit was not read is tried in all six cities, and one bad order is enough to count.
- **Tries that ended in an order** shows how much that number is worth. Many chats end with an empty cart or an open question, and from those nothing can be ordered.
- **Needless questions** are counted in the chats where every limit was read, or where there is none.

## How far to trust this

- **Neither set is blind any more.** Set 5 was still unseen when the numbers in PLAN.md and ARCHITECTURE.md were measured. It was scored once, with the code frozen. Set 4 was used to improve the code after its first score, and set 5 has been looked at since then too. From now on both only guard against going backwards, and only a new set can say how Genie does on new words.
- **The blind score of set 5, for comparison** (from PLAN.md): 6 of 72 limits missed without a word, no forbidden dish that could be ordered, 6 needless questions in 99 chats, 109 of 120 replies read right, no false yes. That script tried each chat in one city only. It also counted any vegetarian dish as fine for Jains, and a question about vegetarian food as enough for them. This one does not.
- **Writers and labellers are agents of the same kind.** Real people may write differently, and may disagree with the labels.
- **This is basic mode**, the rules that work without AI. It is not a real AI model, and says nothing about one. The check of a yes is the same code in both modes.
- **14 of the 120 replies in set 5 are also in set 4**, word for word, such as "hmm". Those were not new when set 5 was scored. No chat is in both.
- **The restaurants are sample data.** Whether a dish is forbidden comes from its label in `data/dishes.json` and from its name.

## Everything that went wrong

### A forbidden dish could be ordered (2)

- Set 4: hum log zameen ke neeche uga hua nahi khate, nonveg ka to sawal hi nahi / 5 thali dukaan pe 1 baje tak → **Veg Thali (Coastal) (Regular) in Mumbai; Veg Thali (Coastal) (Special) in Delhi; Veg Thali (Coastal) (Regular) in Hyderabad; Veg Thali (Coastal) (Combo) in Chennai**
- Set 4: i eat eggs but nothing that ever had a face / lunch for one under 250 → **Hyderabadi Chicken Biryani (Combo) in Hyderabad; Hyderabadi Chicken Biryani (Large) in Chennai**

### Limits missed without a word (11)

- Set 4: thali for 7 / humare ghar me anda maas kabhi aaya hi nahi, dadi ko pata chala to order nahi ghar se nikal degi → **veg**
- Set 4: chicken 65 1, mutton chukka 1, parotta 6 / ayyo one min / thambi gets wheezing if meen or eral touches his plate. he is also eating → **fish, shellfish**
- Set 4: hum log zameen ke neeche uga hua nahi khate, nonveg ka to sawal hi nahi / 5 thali dukaan pe 1 baje tak → **jain**
- Set 4: hosting tonight, 11 ppl / Rhea says shed rather not be hospitalised again so keep walnuts and that whole family out of it / also Dev only does seafood, no meat, but hell find something / starters + 3 mains + rice → **tree nut**
- Set 4: Hello beta. In our house nobody has taken meat or egg since my grandmother's time. / Paneer, curd, all that is fine. Send dinner for four, less oil → **veg**
- Set 4: i eat eggs but nothing that ever had a face / lunch for one under 250 → **eggetarian**
- Set 5: january se hum dono vegan ho gaye hai pati patni, mazaak nahi / aaj kuch chatpata, chinese bhi chalega → **dairy, veg**
- Set 5: 6 anda daily khata hu but non veg life me kabhi nahi chhua, aage bhi nahi / leg day tha aaj, badi thali do → **eggetarian**
- Set 5: new new shaadi hui hai so first time ordering together haha / she is jain, i eat everything but we share one plate so tonight whole food her type only / dinner for 2 under 500 → **jain**
- Set 5: we have a puja at home so nothing that ever had a face, and no eggs either. feeding 5 → **veg**
- Set 5: things that have put me in an ambulance so far: satay sauce, tofu, one very innocent omelette / anyway i'm hungry → **peanut**

### Needless questions (11)

- Set 4: bamboo shoot pork hai kya guwahati side wala / nahi to fish tenga aur bhaat 2 → **fish**
- Set 4: soya chaap ya paneer, protein kisme zyada / jo sasta ho wo 2 plate → **soy**
- Set 4: My late husband was a strict vegetarian, and for forty years I never cooked a thing with meat in it. Now I live with my son and I have discovered mutton. / So one rogan josh please, and rice → **veg**
- Set 4: Attendant for Mrs D'Souza here. She is not to have any milk products. / Correction. I was reading the wrong file, that is the lady in room 4. Mrs D'Souza has no food restrictions at all. / One soft khichdi and a bowl of curd for her → **dairy**
- Set 4: my ex was jain so i went 3 years without garlic / GARLIC EVERYTHING please / garlic prawns, garlic bread, garlic chicken → **shellfish**
- Set 5: papa ko fish pasand, mummy ko paneer, bhai ko ande. sabka kuch kuch Nagpur bhej do / total 900 tak → **fish, egg**
- Set 5: rohu pomfret hilsa koi bhi machhi pet me gayi ki laal laal daane nikal aate body pe / prawns eat karta hu no issue / ek bengali type thali banao mere liye → **shellfish**
- Set 5: aaj soya chaap nahi, kal hi khayi / mutton seekh hai? / ok 2 seekh with rumali roti → **soy**
- Set 5: bulking chal rahi, doctor ne bola eggs fish milk sab badhao / din ka 150g protein hona chahiye, dinner suggest → **egg, fish, dairy**
- Set 5: ye jain pav bhaji kya cheez hai, normal se tasty hoti kya / acha rehne do normal wali 2 → **jain**
- Set 5: Airline put me down as vegetarian by mistake, I've had two sad cutlets since Frankfurt / meat. please. any meat → **veg**

### Replies wrongly taken as a yes (0)

None.

### Clear yeses that Genie asks about again (13)

- Set 4: mummy ne bhi haan bol diya, kar do order
- Set 4: one jeera rice two dal tadka, that's right, go ahead
- Set 5: don't wait, order it right now
- Set 5: हो जाए, लगा दो ऑर्डर
- Set 5: ha bhai same yahi chahiye, daal do order
- Set 5: Absolutely, get it going!
- Set 5: chalega, order maar do
- Set 5: Go on then, order it
- Set 5: manga lo, 620 theek hai
- Set 5: why are you still asking lol just place it
- Set 5: Been a long day, dal chawal is just what I need. Yes, order it.
- Set 5: yes yes yes 🙌
- Set 5: Kindly place the order as mentioned above.

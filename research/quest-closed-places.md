# Closed places of the late-login quests

A closed place is a room, cave, city or island that only the quest itself can leave. A row that logs in there after a lost
connection fails when its first walk or shopping trip starts before the quest does. The question to the quest is `inPlace`
of `QUEST_RESUME` (`packages/workers/src/quest/resume.ts`). The 21 quests below give no answer to it.

**Source of the map:** tick records of hosted route run 52378149396, seed 7. The ticks count from the start of the row.

**Source of the results:** hosted replay run 52693546069, seed 7, with the start goods of the live account, a connection that
is lost for 25 ticks, and up to three logins. It is one seed, so a tick difference includes luck. A cut is listed only when
its tile was inside the place. "Not cut" means that nobody tested the place. The replay drifts from the map, at
times by more than 100 ticks, and 22 of the 45 cuts missed their place: read the `at` tile of each cut before you count it.

| Quest | Row | Place: tiles (x, z, level) | Row ticks | Result (cut tick) |
|---|---|---|---|---|
| Plague City | plague-city | West Ardougne 2526-2542,3268-3331 | 728-935 | **stuck** (765) |
| | | sewer 2529-2562,9700-9738 | 676-723, 936-957 | **stuck** (700), passed on the way back (908) |
| | | cell 2537-2540,9670-9672 | 904-913 | not cut |
| Ernest the Chicken | rune-mysteries | cellar 3092-3118,9745-9767 | 2135-2270 | **stuck** (2306) |
| | | manor 3105-3116,3356-3367, levels 1-2 | 1947-1971, 2293-2317 | not cut |
| Throne of Miscellania | qp-mid-late | both islands 2503-2619,3845-3896, levels 0-1 | 11123-12273 | passed (11270, 11410), **stuck** (11900) |
| Merlin's Crystal | merlins-crystal | Keep Le Faye 2764-2780,3395-3409, levels 0-2 | 558-631 | passed on level 0, +133 ticks (626) |
| Druidic Ritual | druidic-ritual | Taverley dungeon 2884-2892,9797-9831 | 106-155 | passed, +150 ticks (130) |
| Observatory Quest | qp-early-xp | goblin caves 2370-2428,9412-9466 | 816-1160 | passed, +52 ticks (1120) |
| Watch Tower | watchtower | ogre enclave 2580-2607,9410-9467 | 1640-1669, 1885-1987 | passed (1650, 1950) |
| | | crystal room 2928-2932,4711-4715, level 2 | 2049-2066 | passed (2057) |
| | | Skavid caves 2498-2532,9411-9469 | 1347-1568 | not cut |
| Eadgar's Ruse | qp-troll-chain | Troll Stronghold 2823-2852,10050-10109, levels 0-2 | 3305-4591 | passed, +449 and +643 ticks (3360, 4400) |
| Troll Romance | qp-troll-chain | Troll Stronghold, the same tiles | 4934-5761 | passed, +281 ticks (5000) |
| | | cave 2772-2803,10187-10232 | 5330-5373 | passed, +643 ticks (5350) |
| Death Plateau | qp-troll-chain | room 2268-2269,4752-4757 | 686-696 | not cut |
| Family Crest | family-crest | caves 2963-3019,9810-9851 and 3087-3132,9868-9955 | 1065-1119, 1435-1648 | not cut in this run |
| Monk's Friend | qp-morytania-chain | cave 2561-2569,9604-9621 | 3639-3666 | not cut |
| Demon Slayer | qp-free-late | sewer 3225-3237,9859-9898 | 927-976 | not cut |
| | | Wizards' Tower 3104-3111,3158-3162, level 1 | 636-724 | not cut |
| Horror from the Deep | qp-mid-late | lighthouse 2441-2446,4595-4604, levels 0-2 | 3314-3332 | not cut |
| | | caves 2514-2527,4618-4650, levels 0-1 | 3333-3565 | not cut |
| Nature Spirit | qp-fenkenstrain | 3403-3440,9883-9906 and 3442,9734-9739, levels 0-1 | 1768-1806, 2055-2552 | not cut |
| In Search of the Myreque | qp-fenkenstrain | 3477-3514,9810-9845, levels 0-3 | 3103-3336 | not cut |
| Haunted Mine | qp-fenkenstrain | mine 2691-2811,4429-4598 | 3611-4492 | not cut; the row has a way out for this mine |
| Murder Mystery | qp-early-xp | only an upper floor, 2734-2740,3575-3581, level 1 | 265-276, 352-363 | not cut |
| Goblin Diplomacy, Prince Ali Rescue, Sheep Shearer | rune-mysteries, qp-free-late | none: the bot stays on level 0 above ground | - | - |

The live account has no recorded `qp-fenkenstrain` row, so a live replay cannot cut it yet.

## Causes of the four stuck cuts

- **Plague City, 2 cuts:** the sweep looks for the ladder of Kilron to leave West Ardougne and does not see it: `west ardougne
  exit: kilron ladder unobserved at 2556,3267,0`. The quest script goes out by the manhole and the sewer.
- **Ernest the Chicken:** the sweep walks for food first: `manor fish food travel to 3111,3331 failed: precondition no route`.
- **Throne of Miscellania:** this is no closed place. At journal stage 81 the sweep asks for an iron bar: `missing 2351:1`.
  That the quest took the bar earlier is likely and not checked.

In the same run monkey-madness passed 5 of 5 cuts (925, 934, 1356, 1559, 2193). `waterfall` at 978 is slow, not stuck: one
login failed, the next one finished the row, in 4,750 ticks against 1,626.

## Open points

- **Start arrows of the blue dragon camp.** The camp waits for 100 arrows with five kills left. On seed 8, 81 arrows were in
  the bank and three more refills bought 10, 5 and 0 arrows in 604 ticks. A flat limit of 38 is too low: 40 stored trips
  used 7 to 50 arrows a kill. An estimate that fits them is 20 a kill, and 15 after a refill.
- **Other players at the blue dragon camp.** The recordings that practice plays show 0/1/2/3/4+ others in 37/37/24/2/0% of
  the ticks at the safespot, and live has 24/26/20/14/16% (15,062 ticks). The recordings hold players who do not fight. The
  fault is the free draw of 1,500 ticks for each spot in `sample` (`tools/live-tapes.ts`), so practice times there are
  probably too good.
- **False `FAILED` of a live replay.** `cut-sweep --live --alone` calls a row with no work left failed, because
  `scripts/measure/cut-row.ts` does not print the `RESULT ok ... complete offline` line of `run-module.ts`.

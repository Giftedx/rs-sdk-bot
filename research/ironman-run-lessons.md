# Strict Ironman live runs: where the ticks go, and which cut comes next

The goal is the lowest sum of the 22 board times ([the board clock](../AGENTS.md#the-board-clock)). One logged-in tick costs one tick on each open board. **Board ticks** are ticks times open boards. This document ranks each loss and each cut in board ticks.

- `bun tools/race.ts` prints the runs in play and the sum of each finished run. With an account name it prints the 22 board times. `--lost` prints the rows that lost the most against our best clean passes.
- `bun scripts/ironman-live-run/stage-table.ts <account>` prints the ticks, the relogs and the open boards of each row.
- The logs are in `.practice/ironman-live-run/logs/<account>/plan-*.log` on the PC of the run.
- Three values with slashes are the results of the practice seeds 7, 8 and 9. A number of 11 digits is the hosted practice run.

## Result

The lowest sums of the ten finished runs are HaggisNew 1,973,840, DeadHaggis 2,162,653 and MoreHaggis 2,353,710. HaggisNew holds rank 1 on Overall, 31,723 ticks ahead of rank 2. The Master Guide has the board times of IronHaggis and IrnBru.

HaggisNew closed its boards at these ticks: Attack 5,392, Thieving 8,075, Firemaking 17,992, Woodcutting 19,051, Strength and Hitpoints 26,977, Cooking 35,251, Fishing 35,458, Mining 39,899, Defence 41,850, Crafting 62,568, Fletching 69,947, Smithing 77,738, Ranged 94,514, Magic 98,879, Agility 111,811, Prayer 126,214, Herblore 132,265, Runecraft 177,369, Overall and Slayer 249,136, Quest Points 267,341. Four boards closed later than in DeadHaggis: Quest Points (107,178 ticks, because its last quests stand after Slayer), Mining (11,734), Firemaking (2,992) and Woodcutting (2,694).

## Where the ticks go

Walks take about half of the logged-in ticks (`STAGE_LEDGER` lines of the row logs):

| Run | Ticks | Walk | Idle | Animation | XP | Inventory | Dialogue |
|---|---:|---:|---:|---:|---:|---:|---:|
| HaggisNew | 210,165 | 48.9% | 25.8% | 9.9% | 10.9% | 2.8% | 1.7% |
| DeadHaggis | 200,960 | 60.5% | 19.3% | 8.3% | 6.4% | 3.6% | 1.9% |
| FastHaggis | 265,575 | 53.3% | 24.6% | 7.9% | 9.5% | 3.1% | 1.6% |

The largest idle causes of HaggisNew are the weapon cooldown (24,989 ticks) and the wait after a click on an object (13,435). A cut that removes a walk or moves a row gives more than a faster click.

The next table compares the rows of HaggisNew with a floor. The live ticks include 6 for each relog. The floor is an ESTIMATE from the walks of the router, the delays of the server and mean dice. It includes the open cuts below.

| Row | Open boards | Live ticks | Floor | Board ticks above the floor |
|---|---:|---:|---:|---:|
| slayer-99 | 3 | 71,772 | 56,000 | 47,316 |
| ranged-dragons | 9 | 7,399 | 4,500 | 26,091 |
| craft-flax | 12 | 7,661 | 5,640 | 24,252 |
| smith-superheat-shop-99 | 10 | 7,807 | 5,580 | 22,270 |
| wc-3t-draynor | 20 | 6,353 | 5,350 | 20,060 |
| knights-sword | 20 | 2,737 | 1,760 | 19,540 |
| fletch-willow | 11 | 4,351 | 2,600 | 19,261 |
| knight-coins | 22 | 1,550 | 705 | 18,590 |
| qp-frem-ikov-misc | 9 | 8,421 | 6,445 | 17,784 |
| druidic-ritual | 16 | 1,064 | 205 | 13,744 |
| smith-15-unlock | 20 | 808 | 126 | 13,640 |
| fish-3t-shilo | 16 | 4,656 | 3,975 | 10,896 |
| rc-fire-yanille | 4 | 42,538 | 40,100 | 9,752 |
| qp-mid-skilling | 12 | 5,026 | 4,220 | 9,672 |
| qp-early-xp | 12 | 2,307 | 1,614 | 8,316 |
| shilo-village | 16 | 2,781 | 2,290 | 7,856 |
| monkey-madness | 18 | 3,462 | 3,070 | 7,056 |
| waterfall | 22 | 1,576 | 1,270 | 6,732 |
| magic-alch-lundail | 9 | 1,539 | 800 | 6,651 |
| sea-slug | 18 | 704 | 371 | 5,994 |
| witchs-house | 20 | 638 | 353 | 5,700 |
| tree-gnome-village | 22 | 828 | 570 | 5,676 |
| thieve-knights | 21 | 1,969 | 1,700 | 5,649 |
| fletch-10-unlock | 18 | 273 | 30 | 4,374 |
| imp-catcher | 20 | 335 | 165 | 3,400 |

- These rows are less than 3,100 board ticks above the floor: body-talisman, fm-30-unlock, flax-bowstrings, rune-pickaxe, qp-troll-chain, mine-zoo-iron, cook-catherby, restless-ghost, fight-arena, cooks-assistant and dorics-quest.
- Dice are not a cut: the tasks of slayer-99 (24 of 43 skipped, against 72 of 190 in practice, and 8 of 23 tasks from Turael were monkeys, 1 in 6 expected), the imps of knight-coins (816 to 1,595 ticks, mean 1,160), the guards of body-talisman (92 kills, mean 43), the Bouncer (155 to 313 ticks) and the goblin mails (18 to 66 kills).
- The loop of rc-fire-yanille has no cut of 1,000 board ticks left. The Body altar gives the most XP a tick (25.5 against 24.7 for Fire, ESTIMATE).
- **Gap:** 17 rows have no floor. Their live board ticks in HaggisNew are: herb-druids 30,295, legends-quest 29,634, grand-tree 29,214, heroes-quest 28,270, dig-site 28,238, tourist-trap 26,658, regicide 26,642, qp-morytania-chain 25,878, dragon-slayer 24,869, watchtower 19,000, underground-pass 18,746, holy-grail 18,228, family-crest 14,040, rune-mysteries 13,044, merlins-crystal 10,272, biohazard 9,086 and plague-city 8,616.

## Open cuts for the next account, ranked by board ticks

The board ticks are an ESTIMATE of the planner simulator on the rows and the order of HaggisNew. Cuts overlap, so do not add the values. No cut of the table has run live. When a cut is in master and the plan uses it, delete its row here.

- **State.** `open`: no code. `branch`: the code is on `claude/next-account-quests-first`. `#n`: the code is in that pull request. `switch`: the code is in master, but no plan row uses it.
- **Order.** A new account needs an entry in `accounts` of `packages/planner/src/ironman-seeds.json`, or a name in `IRONMAN_ORDER_OF`. Without one it plays `orders.realistic`, not `next` (the stored order for a fresh account).
- **Code place.** `plan-stages.ts` has the plan rows, `ironman-boards.json` their prices and `ironman-schedule.ts` the quest moves. `git ls-files "*/<file>"` finds a file.

| Id | Board ticks | State | What to do | Code place | Trap |
|---|---:|---|---|---|---|
| `slayer-quests-first` | 35,000 | branch | Play the nine late quest rows (`qp-free-late` to `qp-fenkenstrain`) after `pray-finish`, before Runecraft and Slayer. `next` and `orders.realistic` already do this | `questMoves`, `runeHolds` | Overall closes about 21,000 ticks later, near 252,000 (rank 1: 280,859). The gain ends when the nine rows take more than about 34,000 ticks (practice: 20,374 to 22,742). On practice the half step, between Runecraft and Slayer, saves 17,039/9,340/24,422 board ticks (51753172989, 51753199380) |
| `fish-river-before-shilo` | 27,000 | switch | Give row `fish-3t-shilo` `FISH_BANK=lumbridge FISH_KNIFE=1 FISH_COOK_99=1 FISH_UNTIL_LEVEL=99`, and play it after `thieve-knights` and `sea-slug` | `fishing.ts`, row `fish-3t-shilo` | 4,143/4,068/4,102 against 4,277/4,246/4,216 at Shilo (51752929176). The row leaves 20 to 23 fish, not 266, so later rows need other food. The gain ends at about 5,600 ticks |
| `quests-bow-hunt-camp-99` | 21,000 | branch | Play `arrows-own` before `qp-frem-ikov-misc`, so that the limpwurt hunt shoots. End the dragon camp at Ranged 99 | `PRAYER_DRAGON_STEP`, `BONE_YARD_STEP` | Build both parts: the short camp after a melee hunt loses 9,964, and the bow hunt alone gives 1,230. The bone yard or the fourth Legends' Quest pick must give the Prayer |
| `craft-relog-seaweed` | 18,500 | switch | Give row `craft-flax` `SEAWEED_RELOG=1 SEAWEED_BATCH=18 BUCKETS=9` in place of `TELEGRAB=1` and its law steps | row `craft-flax` | 8,533/8,535/8,533 from Crafting 66 to 99 against 11,319/11,320/11,318 (51750792015). The grabs gave 63,425 Magic XP, which is 39 casts or about 204 ticks |
| `quests-viking-late` | 16,500 | branch | Play The Fremennik Trials at the end with Throne of Miscellania. Four Wilderness course laps replace its Agility XP | `SKILLS_FIRST_MOVES`, `agility/courses.ts` | Player killers at the course are not measured. Keep 107 Quest Points at Legends' Quest. The gain is 9,070 on `next` |
| `quests-chompy-ranged30-late` | 15,000 | branch | Play Big Chompy Bird Hunting at the end, and drop row `ranged-30-unlock` | `SKILLS_FIRST_MOVES`, gate of `qp-mid-skilling` | Another quest must give its 2 points before Legends' Quest. `fletch-40-unlock` starts at Fletching 12 and must stay below 530 ticks. Demon Slayer needs 25 bones from another place |
| `quests-horror-scorpion-late` | 12,000 | branch | Play Scorpion Catcher with the Barcrawl and Horror from the Deep together at the end | `SKILLS_FIRST_MOVES`, `lundailAlchCasts` | The loss of 8,275 Magic XP needs 64 more casts, and Lundail's shelf holds 250 natures |
| `smith-law-runes-first` | 11,000 | switch | Play `lundail-runes` before `imp-catcher` with the runes and the `PACK_KEEP` of `LUNDAIL_FIRST`. Give `smith-15-unlock` `UNLOCK_TELEPORT=1 UNLOCK_BUCKET=1` and the `PACK_KEEP` of `UNLOCK_SUPERHEAT` | `LUNDAIL_FLOAT_STEP`, `early-order-bench-cases.ts` | The account stands in the deep Wilderness with 44 Hitpoints and Magic 1, and the risk of player killers is not measured. The row gate asks for Magic 25. With `start-ritual-meats`, `smith-unlock-superheat` and `smith-nail-mining` these rows take 3,399/3,192/3,399 against 5,413/5,313/5,217, and a mean of 2,069 less at seeds 7 to 15 (`extra:early-order-all`, 51776481422, 51776835380) |
| `start-ritual-meats` | 10,000 | switch | Give `fight-arena` and the sweep of `knights-sword` `QUEST_PASSING_STOPS=1`, and give the nail trip the `PACK_KEEP` of `NAILS_KEEP`. Play `druidic-ritual` after `knights-sword` | `PASSING_STOPS`, `DRAGON_NAIL_STEP`, `early-order-bench-cases.ts` | The ritual takes 218/216/218 with the four meats and 725/798/751 without them. The shop and the rat cost 34/39/60 (51776481422), and the bear a mean of 34 at seeds 7 to 15 (51776835380). The move without the meats loses 4,249 |
| `smith-reserve-bars` | 10,000 | branch | Bank 14 iron bars and 100 arrowtips, not 119 and 750 | `reserveIronBars`, `IRON_ARROW_GOAL` | Change both rows, `smith-superheat-shop-99` and `smith-iron-furnace`. If you change one, the second row makes the tips again |
| `start-split-beads` | 9,000 | open | Finish Attack 99 on the East Ardougne market guards, and hunt the imp beads after `slayer-99` | `melee-gather.ts`, row `knight-coins` | The guard rate is not measured, and above 450 ticks nothing is left. Witch's House loses Magic 44. It excludes `smith-law-runes-first` and `smith-unlock-superheat` |
| `smith-unlock-superheat` | 8,500 | switch | Give `smith-15-unlock` `UNLOCK_SUPERHEAT=1`, so that Superheat Item makes the bars in the Dwarven Mine | row `smith-15-unlock` | 306/305/305 against 685/679/691 with the teleport in both (51776481422). The nature runes come from `smith-law-runes-first` |
| `range-baby-dragons` | 7,000 | open | Shoot the three baby blue dragons at 2896,9766 | `ranged.ts`, `ranged-dragons.ts` | No bench case shoots them. About 2,000 is left after `quests-bow-hunt-camp-99` |
| `smith-two-picks` | 7,000 | open | Take Smithing for both Tourist Trap picks, and train the Agility on the courses | `TOURIST_TRAP_PICKS` | The Grand Tree needs Agility 25 (about 175 ticks at 18 boards). About seven Wilderness laps have a risk that is not measured |
| `craft-all-strings` | 5,500 | open | Spin 474 bow strings, not 348 | `PRODUCT_TARGET=348` | About 3,900 is left after `craft-relog-seaweed` |
| `start-wolf-mountain` | 5,500 | switch | Give row `fm-30-unlock` `FM_UNLOCK_WATERFALL=1`: it buys the rope and the runes on the way, and Waterfall Quest starts over White Wolf Mountain with Protect from Melee | `mountainUnwalkable`, `WITCH_CHEESE_STEP`, `errand-stack.ts` | All cuts of the first rows together take 4,191/4,181/4,172 against 4,566/4,693/4,613 with a full shelf at Betty's. In a live stage they take 216 ticks less to the end of Waterfall Quest and 206 less to the end of Fight Arena (seeds 7 to 12, 51786952803). The walk needs Prayer 43 and the six earth runes of the quest. A death costs about 500 ticks. The way by Port Sarim without the errands gives 3,700 |
| `quests-mid-detours` | 5,200 | open | Mine the coal of Elemental Workshop in the zoo iron row, and pray on Entrana before Lost City | `zoo-iron.ts`, `coalStop`, `prayerWanted` | A coal at the zoo costs 14.5 ticks |
| `smith-mine-once` | 5,000 | open | Bank the ore of `mine-zoo-iron` that the Smithing row needs (about 376) | `BANK_IRON=last`, `zoo-iron.ts` | First repair the stop `mining pack full` in `mining-rotation.ts`. About 3,500 is left after `smith-two-picks` |
| `quests-frem-ring-late` | 4,100 | branch | Get the gold ring when Throne of Miscellania starts | ring step of `qp-frem-ikov-misc` | It is a part of `quests-horror-scorpion-late` |
| `wood-fletch10-fold` | 4,100 | switch | Play `scripts/route/fletch-unlock.ts 10` at the end of `wc-3t-draynor`, and drop row `fletch-10-unlock` | `strict-wool.ts` | `start-aemad-in-passing` also brings the wool |
| `smith-nail-mining` | 4,000 | switch | Give the nail trip `GUILD_COAL=1 STEEL_SUPERHEAT=1` | `DRAGON_NAIL_STEP` | 904/893/877 against 1,066/1,091/1,117 with the guild coal alone (51776481422). Superheat takes a mean of 59 more off at seeds 7 to 15 (51776835380). Iron from the zoo before the trip gives nothing (see below) |
| `start-aemad-in-passing` | 3,900 | switch | Buy the ropes and the wool at Aemad's shop with `STRICT_IMP_AEMAD=1` in `knight-coins` | `DIG_ROPE_STEP`, `MM_WOOL_STEP`, `passing-stops.ts` | The stop costs 23 to 32 ticks |
| `start-tree-logs` | 3,700 | switch | Take six logs with `GHOST_ROUTE_LOGS=1` in `restless-ghost` and `FM_UNLOCK_SPARE_LOGS=6` in `fm-30-unlock`, then walk from the arena straight to Montai | `quest-priest.ts`, `quest-tree.ts` | The pack fits with no free slot. The pickups cost 45 to 55 ticks |
| `start-urhney-gloves` | 3,300 | switch | Take the leather gloves at 3234,3151 with `GHOST_ROUTE_GLOVES=1` in `restless-ghost` | `quest-priest.ts`, `WITCH_GLOVES_CARRY` | The gain is about 2,000 on `next` |
| `start-cook-late` | 3,000 | open | Play Cook's Assistant after `family-crest`, and train the Cooking of the pie on Gerrant's sardines | gate of `knights-sword`, `quest-squire.ts` | With 120 more ticks only 1,440 is left. The knife and the Quest Point must come from another place |
| `quests-mm-glider` | 3,000 | open | Return to the Gnome Stronghold by Lumbridge Teleport and the Al Kharid glider | `returnToAtollViaVarrock` | The gain is 0 when `lundail-runes` comes after `monkey-madness`, as in `next` |
| `fish-shilo-kit-on-hand` | 2,800 | open | Own the bones, the wire and the light before `shilo-village` | `sources.ts`, `bronze-wire.ts`, `quest-zombiequeen.ts` | About 2,300 is left after `fish-river-before-shilo` |
| `smith-steel-kit-8` | 2,800 | open | Make only the 8 nails of Horror from the Deep | `LATER_STEEL_KIT` | `next` plays In Search of the Myreque earlier and needs its 30 nails. The kit `38,1` costs 710/306/33 ticks (51735232701) |
| `fish-river-log-load` | 2,800 | open | Take six fire logs a load at the Shilo river | `RIVER_FIRE_LOAD` | The gain is 0 after `fish-river-before-shilo` |
| `smith-teleport-hold` | 2,650 | open | Hold 2 law runes for the teleports of the Superheat row | `RUNE_HOLDS`, `LUNDAIL_ROW_BUY` | The two teleports save 279 ticks (51275484044) |
| `quests-gobdip-late` | 2,500 | open | Play Goblin Diplomacy with Rune Mysteries, and Romeo & Juliet early | `SKILLS_FIRST_MOVES` | Without Romeo & Juliet, Heroes' Quest has 54 of its 55 Quest Points. The gain is 1,198 on `next` |
| `wood-fm30-in-wc` | 2,300 | open | Drop row `fm-30-unlock`, and light the first logs beside the Draynor willows | `BURN_LOGS` | The list has no normal log. The gain is 0 after `fish-river-before-shilo` |
| `range-alch-on-walk` | 2,200 | open | Cast High Level Alchemy on the walks of later rows | `lundailSelfFundPlan`, `weaveWhileRunning` | The server refuses a new walk click during a cast. The loss is not measured |
| `wood-strings-at-trees` | 2,000 | open | String the bows in the chop cycle | `woodcutting.ts`, `fletching.ts` | Only 78 ticks are certain |
| `range-cellar-trip` | 1,600 | open | Leave Lundail's cellar by a teleport, and remove three waits | `openGundaiBank`, `lundail-laws.ts` | First prove one cast at 2535,4719 |
| `slayer-strength-amulet` | 1,600 | switch | Play In Search of the Myreque before Slayer. Its hellhound gives a ruby, and the Slayer row then makes an amulet of strength | `chooseSlayerAmulet`, `quest-routequest.ts` | `slayer-quests-first` and `next` hold this order. The maximum hit is 23, not 22, only with Klank's gauntlets |
| `craft-eleventh-bucket` | 1,500 | open | Bring 11 buckets | `STOCK_TARGET=10` of `cook-catherby` | The gain is 0 with `BUCKETS=9` |
| `thieve-last-stall-trip` | 1,155 | open | Steal less food on the last stall trip (34 to 47 Hitpoints and 1 to 9 pieces are left) | `thieving.ts` | Nobody checked this value a second time |
| `range-grass-one-way` | 1,100 | open | Take the snape grass on the way out of the dungeon, and start Plague City there | `SNAPE_GRASS_STEP` | First check if Plague City needs an item from the bank |
| `range-first-cellar-exit` | 1,000 | open | Use the same teleport on the first Lundail trip | `legends-prep.ts`, `lundail-laws.ts` | The gain is 0 after `smith-law-runes-first` |

Cuts below 1,000 board ticks:

- `craft-flax-stronghold` 900: spin the flax at the Gnome Stronghold (`chooseGnomeSite`).
- `fish-paste-on-arena-walk` 900: the purse holds 2 to 122 coins there, and the paste costs 47 to 71.
- `rune-hide-bodies` 600: 7 to 9 dragon hides fit in the pack.
- `slayer-dagannoth-prayer` 500: one wrong tick costs five blocked swings.
- `rune-scale-at-dragons` 400: 4 of 19 practice accounts make the scale trip.

Do not build these cuts, because the numbers refute them:

- `craft-guild-cows`: a cow costs 19 to 20 ticks, and the limit is 17.8.
- `wood-trials-before-glass`: it needs 5,000 coins, loses 906 on `next` and is the opposite of `quests-viking-late`.
- `range-guild-arrows`: it needs a loss of 1 arrow in 5. DeadHaggis lost 567 arrows in 50 kills, and HaggisNew 1,152 in 49.
- `start-black-scimitar`: the only door to it (`loc_2555` at 2572,3288) needs Thieving 61.
- Iron at the zoo rocks before the nail trip: 2,872/2,623/2,717 with it and 2,841/2,699/2,678 without it (51761747555).

## Checked, no gain

- **Steel bars.** Smithing 96 to 99 takes 6,607/6,735/6,536 with steel and 5,807/6,058/5,890 with iron (48836970146, `extra:smith-furnace-ab-*`). The Mining XP of the coal is worth about 400 ticks of zoo iron.
- **Stun relog.** A failed pick costs 11.7 ticks without the relog and 11.76 board ticks with it (51730345602). The player stays in the world until the stun delay ends.
- **Vannaka.** With him Slayer takes a mean of 73,852 ticks at 10,000 coins and 74,178 at 40,000. With Chaeldar it takes 67,487 and 66,782 (seeds 7 to 12, 51225121762).
- **Slayer weapons, Hitpoints a tick (ESTIMATE).** The poisoned dragon dagger gives 2.5 to 2.6, a dragon longsword 2.50, Iban's staff 2.45 and a dragon battleaxe 2.27. Charge gives 2.9 but needs 14,000 blood runes. Rune knives give 3.11 but lose 3,200 knives. A whip gives 3.3 but takes about 30,000 ticks to get. The 750,000 coins of a cannon take 36,400 ticks of knights.
- **Adamant axe.** It pays only inside the nail trip: 1,065 to 1,116 ticks against 560 to 719 with mithril (51302322868, `extra:steel-nails-12-adamant-axe-no-hammer`, `extra:steel-nails-12-mithril-axe-no-hammer`). It saves 657 ticks at the Draynor willows (51300661252), and the Mining XP of the trip is worth about 314.
- **Fire Bolt.** The row `magic-firebolt-shop-99` (`PLAN_CANDIDATE_ROWS`) gives 114.6/111.0/100.3 Magic XP a tick against 41.35 for Curse (49088185731). Magic is 99 before the Curse rows in the stored orders, so no row needs it.
- **Both talismans from the dark wizards.** Each drops at 2 of 128, about 96 kills for both. It pays only below 2.4 open boards.
- **Bullroarer for essence trips.** It saves at most 2 ticks a trip, and its pack slot costs about 4.6.
- **Rejected by earlier research:** an own nature talisman, splash Superheat on own natures, the ring of dueling (saves about 325 ticks a ring, costs about 840), 2-tick flinch, delayed-click cage or harpoon, Charge, login wine and sacred-oil pyre logs.

## Relog charge

A relog costs 6 ticks on each open board (`packages/core/src/relog-cost.ts`) and about 3 ticks of login.

- Six finished runs have 177 to 287 relogs, which is 13,620 to 20,166 board ticks. `thieve-knights` has 52 to 85 of them, the coin farm of `rune-pickaxe` 22 to 48 and `knight-coins` 9 to 37.
- The planner charges the relogs of `knight-coins` (14), `thieve-knights` (one for each 14,209 XP), `slayer-99` (9) and `monkey-madness` (1). It does not charge the session logins of the runner.
- A takeover is not a relog, but it costs more. The clock of the old player runs through a gap of 23 ticks or more, and the stun stays.
- A logged-out wait pays when it is longer than 6 ticks plus the login (`relogBeatsWait`).

## Crash charge

A process that dies leaves the character alone in the world. `bun tools/cut-sweep.ts <row> --hydrate-run <run> --crash` plays such a stop on practice (runs 51764007352, 51764777794, 51771025808 and 51775199885, seeds 7 and 9).

- The server takes the character out 500 ticks after the client is gone (148 of 163 stops). A fight holds it for up to 1,000 ticks (15 stops).
- 13 of the 163 accounts died in that time, all in `slayer-99`, `monkey-madness` and `qp-troll-chain`. A death empties the pack: the coins, the enchanted gem, the monkey bones.
- A crash costs a row 534 ticks in the median of 73 stops (302 to 3,190). A planned stop costs -2 to 126 ticks in the median of three sweeps.
- These stops do not go on: `underground-pass` at 75% (a planned stop fails there too), `qp-troll-chain` at 75% (the way out of Troll Stronghold) and at 50% after a death, `monkey-madness` at 75% with no Prayer points, and `qp-frem-ikov-misc` at 50% on seed 9.
- **Gap:** no stop has played a restart within the 500 ticks, where the new login takes the standing character over. The watchdog looks each 5 minutes, which is 750 ticks.

## Contested sites and shop shelves

- **Runite rocks.** Before the row, the runner reads the world feed (`SITE_LOOK`). If another player mines there, it plays a later row first (`ROW_DEFERRED`, `contested-defer.ts`). Five live runs did this. The pass that got the ore took 236 to 302 ticks, and a lost race cost 348 and 354.
- **Shilo gem rocks.** After a failed login the runner waits logged out until no other player stands there (`gateRerunLogin`). HaggisAgain waited four times, 99 to 673 s. IronKilt had no such wait and made 14 logins for 891 ticks.
- **Gap:** `holdForSpot` has not held a live login. All 7 live reads ended `no-spotter`, with no fresh record.
- **Chaos druids.** The median of other players in 115 samples over 4 hours is Yanille 6, Edgeville 3, Taverley 11 and Ardougne 4. The row `herb-druids` uses the Rogue's Purse wall in their place: 59.7 Herblore XP a tick live in HaggisNew, against 10.5 at the Edgeville druids.
- **Shop shelves.** The first look of each live visit of our accounts (`.practice/live/shop-seen/`) found these shelves empty: Aubury's chaos runes 43 of 45, his death runes 42 of 45, Aemad's vials of water 51 of 59, Jatix's vials 31 of 47, the law and nature runes of the Magic Guild 34 of 85, and Dommik's thread 10 of 34. These were never empty in 46 visits or more: Lundail's law and nature runes, Betty's air and fire runes, Jiminua's vials of water and Aemad's ropes.

## Practice cases

These cases play one row or one part of a row from a saved state (`bun run bench <case>`):

- A whole late row through `plan-row-live.ts`: `extra:fishing-contest-row` (1,031/1,035/1,031, 50323941340), `extra:body-talisman-row`, `extra:water-talisman-row` and `extra:magic-66-curse-row`.
- A part of a row: `extra:hero-row-live`, `extra:sweep-squire-pie`, `extra:thieve-knights-empty-bakery`, `extra:sheep-sweep-no-food`, `extra:jungle-shilo-vials`, `extra:walk-draynor-ardougne`, `extra:smith-steel-kit`, `extra:legends-prep-lockpick-plan-laws`, `extra:ironman-mm-demon-adamant-sword` and `extra:magic-curse-99-own-prep-draynor`.
- The rows from the Ardougne bank to Witch's House, from the save of HaggisNew (`early-order-bench-cases.ts`): `extra:early-order-live` has its order, `extra:early-order-lundail-first` has the three `smith-` cuts of #3628, and `extra:early-order-all` has `start-ritual-meats` too. A case `-stop-<n>` stops the row at tick n and starts it again (`cut-step.ts`).

Two code comments cite this document by number. **Fix 2** is one supply plan for each stage (`scripts/ironman-live-run/stage-supply.ts`). **Fix 5** is no third login for a repeated failure (`scripts/ironman-live-run/repeat-failure.ts`).

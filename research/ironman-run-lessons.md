# Strict Ironman live runs: where the ticks go, and which cut comes next

The goal is the lowest sum of the 22 board times ([the board clock](../AGENTS.md#the-board-clock)). One logged-in tick costs one tick on each open board. **Board ticks** are ticks times open boards. This document ranks each loss and each cut in board ticks.

- `bun tools/race.ts` prints the runs in play and the sum of each finished run. With an account name it prints the 22 board times. `--lost` prints the rows that lost the most against our best clean passes.
- `bun scripts/ironman-live-run/stage-table.ts <account>` prints the ticks, the relogs and the open boards of each row.
- The logs are in `.practice/ironman-live-run/logs/<account>/plan-*.log` on the PC of the run.
- Three values with slashes are the results of the practice seeds 7, 8 and 9. A number of 11 digits is the hosted practice run.

## Result

The lowest sums of the nine finished runs are DeadHaggis 2,162,653, MoreHaggis 2,353,710 and HaggisAgain 2,360,320. The Master Guide has the board times of IronHaggis and IrnBru.

DeadHaggis closed its boards at these ticks: Attack 6,037, Thieving 8,469, Firemaking 15,000, Woodcutting 16,357, Mining 28,165, Strength and Hitpoints 34,189, Fishing 39,917, Cooking 41,901, Defence 50,148, Fletching 73,943, Crafting 80,581, Smithing 87,426, Ranged 108,056, Magic 112,633, Agility 126,624, Prayer 144,931, Quest Points 160,163, Herblore 181,469, Runecraft 231,405, Overall and Slayer 290,525.

## Where the ticks go

Walks take more than half of the logged-in ticks (`STAGE_LEDGER` lines of the row logs):

| Run | Ticks | Walk | Idle | Animation | XP | Inventory | Dialogue |
|---|---:|---:|---:|---:|---:|---:|---:|
| HaggisNew, plan-00 to plan-64 | 140,284 | 53.2% | 23.7% | 8.1% | 9.8% | 3.6% | 1.5% |
| DeadHaggis | 200,960 | 60.5% | 19.3% | 8.3% | 6.4% | 3.6% | 1.9% |
| FastHaggis | 265,575 | 53.3% | 24.6% | 7.9% | 9.5% | 3.1% | 1.6% |

The largest idle causes of HaggisNew are the wait after a click on an object (12,558 ticks) and the weapon cooldown (7,652). A cut that removes a walk or moves a row gives more than a faster click.

The next table compares the rows of HaggisNew with a floor. The live ticks include 6 for each relog. The floor is an ESTIMATE from the walks of the router, the delays of the server and mean dice. It includes the open cuts below. The `slayer-99` row is from DeadHaggis.

| Row | Open boards | Live ticks | Floor | Board ticks above the floor |
|---|---:|---:|---:|---:|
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
| slayer-99 | 3 | 59,201 | 56,000 | 9,603 |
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
- Dice are not a cut: the imps of knight-coins (816 to 1,595 ticks, mean 1,160), the guards of body-talisman (92 kills, mean 43), the Bouncer (155 to 313 ticks) and the goblin mails (18 to 66 kills).
- The loop of rc-fire-yanille has no cut of 1,000 board ticks left. The Body altar gives the most XP a tick (25.5 against 24.7 for Fire, ESTIMATE).
- **Gap:** 17 rows have no floor. Their live board ticks in HaggisNew are: herb-druids 30,295, legends-quest 29,634, grand-tree 29,214, heroes-quest 28,270, dig-site 28,238, tourist-trap 26,658, regicide 26,642, qp-morytania-chain 25,878, dragon-slayer 24,869, watchtower 19,000, underground-pass 18,746, holy-grail 18,228, family-crest 14,040, rune-mysteries 13,044, merlins-crystal 10,272, biohazard 9,086 and plague-city 8,616.

## The order of the next account

`HardRockCafe` in `accounts` of `packages/planner/src/ironman-seeds.json` is the order of the next fresh account. Nobody created the account, and no live run played the order. It plays the rows of HaggisNew with three rows in other places: `arrows-own` right before `qp-frem-ikov-misc`, `pray-finish` right after `legends-quest`, and `ranged-30-unlock` after Ranged 99, where the row skips itself. Its list in `cuts` names the changes inside the rows (`ORDER_CUTS` in `ironman-schedule.ts`). An account without a list plays the plain rows.

On hosted practice the 22 board times of the order sum to 1,759,238 (mean of 17 seeds: 51793494316, 51795641525, 51797490438, 51800106537, 51800909289, 51804245488). The order of HaggisNew sums to 1,854,526 on the same worker code (15 seeds: 51793497279, 51795644609, 51797493774, 51800109697, 51800912551, 51804265435). The standard deviation of one seed is 13,000. The table gives the board ticks that each cut saves on the rows that it changes, with the standard error:

| Cut | Board ticks | What it does | Evidence |
|---|---:|---|---|
| `horror-scorpion-late`, `no-steel-kit` | 21,601 ± 4,409 | Scorpion Catcher and Horror from the Deep come after Slayer. The steel nails and the warhammer of the late quests are made right before those quests | 14 seeds of the order against 6 without the two cuts (51793500726, 51795647865). The number holds the longer Slayer row and the quests that replace the Quest Points |
| `trials-late` | 13,942 ± 3,842 | The Fremennik Trials and Throne of Miscellania come after Slayer. Laps of the Wilderness course on the way from Lundail give the Agility XP | 6 seeds of this cut alone against HaggisNew (51788289907, 51795651109) |
| `two-smithing-picks` | 8,900 | Both picks of The Tourist Trap go to Smithing. Laps of the gnome course give the Agility for The Grand Tree | The Superheat row takes 5,714 and 6,051 ticks without the cut (51776894534) and a mean of 4,291 with it (23 seeds). The gnome laps take 162 ticks (51776904956) on 18 boards, and the Wilderness laps with their casts 461 ticks on 9 boards (`magic-alch-lundail`: 2,714 against 2,253) |
| `chompy-late` | 11,687 ± 1,583 | Big Chompy Bird Hunting comes after Slayer, so no row trains Ranged to 30 | 6 seeds alone (51779739343, 51793503700) |
| `camp-99`, `bone-yard` | 10,866 ± 2,320 | The dragon camp ends at Ranged 99, and bones from the Wilderness Bone Yard give the Prayer XP that is left | 6 seeds (51779742631, 51793506426) against 6 of the same row order without the two cuts (51779745680, 51793509158). `arrows-own` before the root hunt without them loses 4,223 ± 2,484 |
| `small-reserve` | 9,400 | The Superheat row banks 4 iron bars and 100 arrowtips | The Superheat row takes 6,740 and 6,482 ticks with it (51769042475) and 7,573 and 7,522 without it (51764915080) |
| `all-strings` | 6,500 | 476 bow strings, spun at the Gnome Stronghold | `flax-bowstrings` takes 663 ticks more, `fletch-willow` 648 less and `craft-flax` 614 less than with 348 strings (51769042475) |
| `forging-laws` | 2,790 | Two laws stay for the teleports of the Superheat row | 279 ticks (51275484044), when both laws reach the row. That needs the hold in `hero-prep.ts` and at the bank stop of a walk (`bankBeyondHold`): without it 11 of 17 seeds came with 0 or 1 law |

- `pirate-early`, `sheep-herder-early` and `monks-friend-early` give the Quest Points for Legends' Quest that the late quests leave open.
- With Horror from the Deep after Slayer, no dagannoth task comes up (HaggisNew's order gets 17 in 9 seeds). The Slayer row takes a mean of 60,605 ticks (25 seeds) against 59,189 with the quest before it (51 seeds). The standard error of the difference is 627.
- The late quests cast 22 laws more than the last rows of HaggisNew, so the Magic Guild visit before the dwarf cannon buys 48 (`lateLaws` in `plan-stages.ts`). The rows from `dwarf-cannon` on take 21,798 ticks with them (51804245488) and 22,505 without (14 seeds), with one board open.
- The boss fight of the Haunted Mine takes at most 0.40 of a full rune kit (144 whole routes), and `HAUNTED_OWNED_SHARE` in `sweep.ts` asks for 0.8. Seven of the routes had 0.75 to 0.79. They walked to Varrock for chaos runes and left the mine on foot, about 900 ticks more with one board open.
- **Gap:** no live run. The risk of player killers on the Wilderness course (12 or 13 laps) and at the Bone Yard is not measured.

## Open cuts for the next account, ranked by board ticks

The board ticks are an ESTIMATE of the planner simulator on the rows and the order of HaggisNew. Cuts overlap, so do not add the values. No cut of the table has run live. When a cut is in master and the plan uses it, delete its row here.

- **State.** `open`: no code. `branch`: the code is on `claude/next-account-quests-first`. `#n`: the code is in that pull request. `switch`: the code is in master, but no plan row uses it.
- **Order.** A new account needs an entry in `accounts` of `packages/planner/src/ironman-seeds.json`, or a name in `IRONMAN_ORDER_OF`. Without one it plays `orders.realistic`, not `next` (the stored order for a fresh account).
- **Code place.** `plan-stages.ts` has the plan rows, `ironman-boards.json` their prices and `ironman-schedule.ts` the quest moves. `git ls-files "*/<file>"` finds a file.

| Id | Board ticks | State | What to do | Code place | Trap |
|---|---:|---|---|---|---|
| `slayer-quests-first` | 35,000 | branch | Play the nine late quest rows (`qp-free-late` to `qp-fenkenstrain`) after `pray-finish`, before Runecraft and Slayer. `next` and `orders.realistic` already do this | `questMoves`, `runeHolds` | Overall closes about 21,000 ticks later, near 252,000 (rank 1: 280,859). The gain ends when the nine rows take more than about 34,000 ticks (practice: 20,374 to 22,742). On practice the half step, between Runecraft and Slayer, saves 17,039/9,340/24,422 board ticks (51753172989, 51753199380) |
| `fish-river-before-shilo` | 27,000 | switch | Give row `fish-3t-shilo` `FISH_BANK=lumbridge FISH_KNIFE=1 FISH_COOK_99=1 FISH_UNTIL_LEVEL=99`, and play it after `thieve-knights` and `sea-slug` | `fishing.ts`, row `fish-3t-shilo` | 4,143/4,068/4,102 against 4,277/4,246/4,216 at Shilo (51752929176). The row leaves 20 to 23 fish, not 266, so later rows need other food. The gain ends at about 5,600 ticks |
| `craft-relog-seaweed` | 18,500 | switch | Give row `craft-flax` `SEAWEED_RELOG=1 SEAWEED_BATCH=18 BUCKETS=9` in place of `TELEGRAB=1` and its law steps | row `craft-flax` | 8,533/8,535/8,533 from Crafting 66 to 99 against 11,319/11,320/11,318 (51750792015). The grabs gave 63,425 Magic XP, which is 39 casts or about 204 ticks |
| `smith-law-runes-first` | 11,000 | switch | Play `lundail-runes` before `imp-catcher` with the runes and the `PACK_KEEP` of `LUNDAIL_FIRST`. Give `smith-15-unlock` `UNLOCK_TELEPORT=1 UNLOCK_BUCKET=1` and the `PACK_KEEP` of `UNLOCK_SUPERHEAT` | `LUNDAIL_FLOAT_STEP`, `early-order-bench-cases.ts` | The account stands in the deep Wilderness with 44 Hitpoints and Magic 1, and the risk of player killers is not measured. The row gate asks for Magic 25. With `start-ritual-meats`, `smith-unlock-superheat` and `smith-nail-mining` these rows take 3,399/3,192/3,399 against 5,413/5,313/5,217, and a mean of 2,069 less at seeds 7 to 15 (`extra:early-order-all`, 51776481422, 51776835380) |
| `start-ritual-meats` | 10,000 | switch | Give `fight-arena` and the sweep of `knights-sword` `QUEST_PASSING_STOPS=1`, and give the nail trip the `PACK_KEEP` of `NAILS_KEEP`. Play `druidic-ritual` after `knights-sword` | `PASSING_STOPS`, `DRAGON_NAIL_STEP`, `early-order-bench-cases.ts` | The ritual takes 218/216/218 with the four meats and 725/798/751 without them. The shop and the rat cost 34/39/60 (51776481422), and the bear a mean of 34 at seeds 7 to 15 (51776835380). The move without the meats loses 4,249 |
| `start-split-beads` | 9,000 | open | Finish Attack 99 on the East Ardougne market guards, and hunt the imp beads after `slayer-99` | `melee-gather.ts`, row `knight-coins` | The guard rate is not measured, and above 450 ticks nothing is left. Witch's House loses Magic 44. It excludes `smith-law-runes-first` and `smith-unlock-superheat` |
| `smith-unlock-superheat` | 8,500 | switch | Give `smith-15-unlock` `UNLOCK_SUPERHEAT=1`, so that Superheat Item makes the bars in the Dwarven Mine | row `smith-15-unlock` | 306/305/305 against 685/679/691 with the teleport in both (51776481422). The nature runes come from `smith-law-runes-first` |
| `range-baby-dragons` | 7,000 | open | Shoot the three baby blue dragons at 2896,9766 | `ranged.ts`, `ranged-dragons.ts` | No bench case shoots them. About 2,000 is left with `camp-99` of [the next account](#the-order-of-the-next-account) |
| `start-wolf-mountain` | 5,500 | switch | Give row `fm-30-unlock` `FM_UNLOCK_WATERFALL=1`: it buys the rope and the runes on the way, and Waterfall Quest starts over White Wolf Mountain with Protect from Melee | `mountainUnwalkable`, `WITCH_CHEESE_STEP`, `errand-stack.ts` | All cuts of the first rows together take 4,191/4,181/4,172 against 4,566/4,693/4,613 with a full shelf at Betty's. In a live stage they take 216 ticks less to the end of Waterfall Quest and 206 less to the end of Fight Arena (seeds 7 to 12, 51786952803). The walk needs Prayer 43 and the six earth runes of the quest. A death costs about 500 ticks. The way by Port Sarim without the errands gives 3,700 |
| `quests-mid-detours` | 5,200 | open | Mine the coal of Elemental Workshop in the zoo iron row, and pray on Entrana before Lost City | `zoo-iron.ts`, `coalStop`, `prayerWanted` | A coal at the zoo costs 14.5 ticks |
| `smith-mine-once` | 5,000 | open | Bank the ore of `mine-zoo-iron` that the Smithing row needs (about 376) | `BANK_IRON=last`, `zoo-iron.ts` | First repair the stop `mining pack full` in `mining-rotation.ts`. About 3,500 is left with `two-smithing-picks` of [the next account](#the-order-of-the-next-account) |
| `wood-fletch10-fold` | 4,100 | switch | Play `scripts/route/fletch-unlock.ts 10` at the end of `wc-3t-draynor`, and drop row `fletch-10-unlock` | `strict-wool.ts` | `start-aemad-in-passing` also brings the wool |
| `smith-nail-mining` | 4,000 | switch | Give the nail trip `GUILD_COAL=1 STEEL_SUPERHEAT=1` | `DRAGON_NAIL_STEP` | 904/893/877 against 1,066/1,091/1,117 with the guild coal alone (51776481422). Superheat takes a mean of 59 more off at seeds 7 to 15 (51776835380). Iron from the zoo before the trip gives nothing (see below) |
| `start-aemad-in-passing` | 3,900 | switch | Buy the ropes and the wool at Aemad's shop with `STRICT_IMP_AEMAD=1` in `knight-coins` | `DIG_ROPE_STEP`, `MM_WOOL_STEP`, `passing-stops.ts` | The stop costs 23 to 32 ticks |
| `start-tree-logs` | 3,700 | switch | Take six logs with `GHOST_ROUTE_LOGS=1` in `restless-ghost` and `FM_UNLOCK_SPARE_LOGS=6` in `fm-30-unlock`, then walk from the arena straight to Montai | `quest-priest.ts`, `quest-tree.ts` | The pack fits with no free slot. The pickups cost 45 to 55 ticks |
| `start-urhney-gloves` | 3,300 | switch | Take the leather gloves at 3234,3151 with `GHOST_ROUTE_GLOVES=1` in `restless-ghost` | `quest-priest.ts`, `WITCH_GLOVES_CARRY` | The gain is about 2,000 on `next` |
| `start-cook-late` | 3,000 | open | Play Cook's Assistant after `family-crest`, and train the Cooking of the pie on Gerrant's sardines | gate of `knights-sword`, `quest-squire.ts` | With 120 more ticks only 1,440 is left. The knife and the Quest Point must come from another place |
| `quests-mm-glider` | 3,000 | open | Return to the Gnome Stronghold by Lumbridge Teleport and the Al Kharid glider | `returnToAtollViaVarrock` | The gain is 0 when `lundail-runes` comes after `monkey-madness`, as in `next` |
| `fish-shilo-kit-on-hand` | 2,800 | open | Own the bones, the wire and the light before `shilo-village` | `sources.ts`, `bronze-wire.ts`, `quest-zombiequeen.ts` | About 2,300 is left after `fish-river-before-shilo` |
| `fish-river-log-load` | 2,800 | open | Take six fire logs a load at the Shilo river | `RIVER_FIRE_LOAD` | The gain is 0 after `fish-river-before-shilo` |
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

- `fish-paste-on-arena-walk` 900: the purse holds 2 to 122 coins there, and the paste costs 47 to 71.
- `rune-hide-bodies` 600: 7 to 9 dragon hides fit in the pack.
- `slayer-dagannoth-prayer` 500: one wrong tick costs five blocked swings.
- `rune-scale-at-dragons` 400: 4 of 19 practice accounts make the scale trip.

Do not build these cuts, because the numbers refute them:

- `craft-guild-cows`: a cow costs 19 to 20 ticks, and the limit is 17.8.
- `wood-trials-before-glass`: it needs 5,000 coins, loses 906 on `next` and is the opposite of `trials-late`.
- `range-guild-arrows`: it needs a loss of 1 arrow in 5. DeadHaggis lost 567 arrows in 50 kills, and HaggisNew 1,152 in 49.
- `start-black-scimitar`: the only door to it (`loc_2555` at 2572,3288) needs Thieving 61.
- `quests-gobdip-late`: the goblins take 975 and 1,013 ticks beside Rune Mysteries and a mean of 790 in `qp-early-xp`. Monk's Friend must then come before Hero's Quest, where it takes 695 ticks on 12 boards and not 274 on 6 (51771321501).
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

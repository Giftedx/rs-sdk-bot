# Strict Ironman live runs: where the ticks went, and the fixes for the next run

The goal is the multi-hiscore speedrun ([AGENTS.md](../AGENTS.md#project-working-guide)): 21 boards, each timed from the first login to its own completion. A logged-in tick costs one tick on every open board, so a loss is measured in **board-ticks**: ticks lost × boards open at that time. IrnBru is the first full strict run. IronHaggis is the second, played on the planner's stage plan. Both runs completed all 21 boards.

Evidence: the study scripts and full reports are in `.practice/study/` of the `rs-sdk-bot-claude-goal` worktree (`irnbru.md`, `ironhaggis.md`, `levers.md`, with their parsers). Live ticks per stage are wall time / 0.4 s (`packages/core/src/websocket-proxy.ts` `LIVE_TICK_MS`), an upper bound because it includes short offline waits.

## Result

Board ticks from the hiscore profiles (`/hiscores/player/<name>`, each cell titled in ticks of 400 ms). The plan column is the planner's simulation of the stored realistic seed (`simulateIronmanSchedule`, `packages/planner/src/ironman-seeds.json`). Raw numbers: `.practice/herb-site4/board-ticks.json` and `plan-vs-live.ts` in the main checkout.

| Board | Plan | IronHaggis | IronHaggis − plan | IrnBru |
|---|---:|---:|---:|---:|
| Attack | 7,072 | 6,686 | −386 | 54,946 |
| Defence | 35,617 | 38,423 | +2,806 | 219,270 |
| Strength | 23,479 | 23,409 | −70 | 158,368 |
| Hitpoints | 23,479 | 23,409 | −70 | 238,932 |
| Thieving | 25,362 | 25,705 | +343 | 48,792 |
| Firemaking | 43,670 | 44,470 | +800 | 364,415 |
| Woodcutting | 43,746 | 45,757 | +2,011 | 361,709 |
| Mining | 57,867 | 53,577 | −4,290 | 333,899 |
| Smithing | 62,071 | 68,166 | +6,095 | 346,260 |
| Fishing | 123,228 | 139,296 | +16,068 | 311,534 |
| Cooking | 124,907 | 141,118 | +16,211 | 423,867 |
| Crafting | 134,550 | 150,411 | +15,861 | 423,302 |
| Fletching | 146,653 | 168,058 | +21,405 | 433,437 |
| Ranged | 170,578 | 202,970 | +32,392 | 394,860 |
| Prayer | 189,299 | 243,434 | +54,135 | 422,855 |
| Agility | 204,195 | 263,046 | +58,851 | 288,859 |
| Quest Points | 215,179 | 277,133 | +61,954 | 335,514 |
| Magic | 228,054 | 291,582 | +63,528 | 228,156 |
| Runecraft | 302,734 | 347,006 | +44,272 | 495,153 |
| Herblore | 253,572 | 381,692 | +128,120 | 448,774 |
| Overall | 302,734 | 381,692 | +78,958 | 495,153 |
| **Sum** | **2,718,046** | **3,317,040** | **+598,994** | **6,828,055** |

- IronHaggis's sum is 51% less than IrnBru's. IronHaggis is faster on 20 boards. IrnBru is faster on Magic by 63,426 ticks.
- The Magic gap is not the Magic method. The plan finishes Magic at 228,054, the same as IrnBru. Live Magic ended 63,528 ticks late because every row before magic-curse-99 ran late: the rows' overrun adds up along the order (Thieving +343, Smithing +6,095, Fletching +21,405, Prayer +54,135, Quest Points +61,954).
- Two parts make up the +78,958 ticks at the Overall finish: the overrun of the rows up to Magic 99 (+63,528), and herb-druids (+17,900, below). Runecraft (45,336 ledger ticks against 44,439 planned) and fire-talisman (1,298 against 1,755) ran to plan. The rune-pickaxe row did not run (the pickaxe was already owned): −2,961.

## What the two runs lost

| Finding | IrnBru | IronHaggis | Owner |
|---|---|---|---|
| Live ticks over the planner's model | quest sweeps 315,964 vs 98,250 plan ticks | stages 00-53: 245,494 vs 200,628 ticks, +44,866, 562,763 board-ticks. All boards (Result): **+598,994 board-ticks** | — |
| Walking | 220,018 of 454,399 ledger ticks (48%) | 73 `WALK_PLAN_SLOW`, 1,059 s | `packages/core/src/walk/`, `packages/core/src/trip.ts` |
| Standing still (not swing gaps) | 107,352 ticks (24%) | 33,317 of 107,942 ledger ticks (31%) | each worker's next-action loop |
| XP into skills already at 99, where a method choice existed | 1,805,060 Attack XP after Attack 99 in sweeps 5-12 | 1.6M melee XP after 99 (pray-finish, Legends, mid-skilling, arrows-own, regicide); 522k Woodcutting in fletch-willow | `packages/workers/src/combat/module.ts` `runGenericCombatSession` (no open-board style rule) |
| Scarce supply runs out mid-stage | 424 `stock=0` lines; 138 visits to an empty shelf | vials (stage 32: 141,000 board-ticks), law runes (51, 53), death runes (45), fire runes (34): about 300k board-ticks | `scripts/route/morytania-prep.ts`, `packages/workers/src/quest/sweep.ts` shop plan, `packages/core/src/shop-memory.ts` |
| Restarts repeat stage entry | 233 STARTs, 21 `RESULT ok`; 18 attempts repeated the same failure (16,767 ticks) | 16 sections in Legends; 7 in the Morytania chain | `scripts/ironman-live-run/run-module.ts`, `live-runner.ts` |
| Ice-dungeon law hunts walk to piles the loot guard refuses | — | 10 law-rune piles refused in 3 hunts (Legends, 5,585 ticks). About 1,200 damage a hunt is at most about 30 kills, so about 1.6 own law drops a hunt at 7/128: most refused piles were other players' drops. A farm-loop pre-check must find the guard through a borrowed session, or the bot walks to a pile that the pickup then refuses | `packages/core/src/loot/own-kill.ts` |
| False anomaly aborts on loot pickups | — | 4 `SAME_TICK_CONFLICT(interactNpc+pickupItem)` aborts in pray-finish | `scripts/ironman-live-run/live-watch.ts` |
| Crowded chaos druids | — | herb-druids took about 43,400 ticks against 25,518 planned (+17,900). Herblore XP a tick: 3.5 at the crowded Yanille, Taverley and Ardougne sites, 10.5 at Edgeville, 15.3 on the bench. A world-feed census of 115 samples in 4 hours found no free site: median other players Yanille 6, Yanille north 11, Taverley 11, Ardougne 4, Edgeville 3 (`.practice/herb-site4/census-day.ndjson`) | `packages/workers/src/bank-artisan/druid-site-census.ts`, `druid-site-contest.ts` |
| Rows run out of order fail the output check | — | row 68 run before the herb row finished failed after 16 ticks (`Herblore 686042 < 998458`, `scripts/ironman-live-run/run-module.ts` cumulative output check); rows 69, 70 and the herb row ran as manual workers | `scripts/ironman-live-run/run-module.ts` |
| A force-killed runner leaves its stop file | — | `.practice/live/stop-IronHaggis` ("plan-row-live: graceful abort") refused the next login (`packages/core/src/inprocess/connect.ts` `live admission paused by stop file`), 0 ticks | `scripts/ironman-live-run/plan-row-live.ts` `abortWatch` |
| Logged-in ticks outside every ledger | 40,754 (8.2%), about 175 a session | not measured | `packages/core/src/ledger.ts` |

## Fixes for the next run, ranked by board-ticks

Each fix needs a unit test and, for gameplay, a 3-seed bench or route proof before the run. Estimates are marked as estimates.

1. **Open-board combat style.** A fight trains the open melee board with the latest projected finish, and Magic when every melee board is complete and the runes allow. This is in the shared combat workers, not per route. (Both runs; millions of XP.)
2. **One supply plan per stage.** Before a stage starts, its law, death, fire and chaos runes, vials and food are counted against the bank, and a shortfall is bought or gathered first, from a fallback source when a shop reads 0. A shop the server restocks is not a fixed source: the engine adds 1 unit every `stockrate` server ticks, logged in or not (`vendor/rs-sdk/server/engine/src/engine/World.ts` restock loop), but other players on the public server can buy each unit as it returns. The Magic Guild law shelf (`stock16=lawrune,1000,300`) read 0 on every visit for more than 30 minutes of 300-second logouts. So a quest that uses runes only for a teleport shortcut keeps them optional (Eadgar's Ruse, `packages/workers/src/quest/sweep-needs.ts`). The drained-shelf memory (`packages/core/src/shop-memory.ts`) persists across restarts in `shop-drained.json`. (About 300k board-ticks in IronHaggis.)
3. **Buy runes and vials from shops.** The strict rules allow it. The fleet's buying of those shelves pauses during the run.
   - Fire Bolt is the playable candidate row `magic-firebolt-shop-99` (`scripts/ironman-live-run/plan-stages.ts` `PLAN_CANDIDATE_ROWS`). It buys a staff of fire, 1,170 chaos runes (Magic Guild elemental shop) and 3,510 air runes (Magic Guild), about 167,000 coins at the price rise of a draining shelf, and casts on the Ardougne cows to Magic 99, with own-rune Curse for any remainder. Hosted bench `extra:magic-firebolt-shop-99-cast` (run 49088185731, Magic 98 to 99 from the Yanille bank): 114.6, 111.0 and 100.3 Magic XP a tick, against 41.35 for Curse. The planner alone with this row: -50,656 board-ticks (2,602,331 to 2,551,675). The IronHaggis Magic Guild reads on the day of its Magic row held chaos 1,000, air 3,000, fire 3,000, nature 0 and law 0 (`.practice/live/shop-seen/magic-guild-store.jsonl`). The row joins the order only when the seed is written with it, after the coin supply at that stage is checked.
   - Superheat gives 94 Smithing XP a tick against 37 at the furnace (`smith-superheat-shop-99`, planner -128,305 alone), but every live read of the Magic Guild nature shelf was 0, so it needs another nature source.
   - An older comparison of all shop runes gave about -265k (estimate).
4. **Play the planner's best order.** `scripts/ironman-live-run/plan-stages.ts` plays `ironman-seeds.json`. Before the first login, reprice the rows to the measured strict-run ticks, re-optimize, and write the seed with `--write-seed`. (Computed: -39,983 for the seed. Estimate: -68,492 for the reprice.)
5. **Restarts resume, not repeat.** A per-stage provisioning receipt skips the provisioning a stage already holds. The same failure twice in a row stops the stage. Stall windows are shorter than 251-648 ticks.
6. **Loot pre-checks see the session's guard, and a contested own kill keeps its drop.** The footprint rule already holds (`inNpcFootprint`). `canSessionLootGroundItem` finds the guard through a borrowed session Proxy by its shared client, so a farm loop skips a foreign pile without walking to it. A contested NPC that this bot engaged gives a pile that is new on the tick it disappears, or the tick after (`npc_death.rs2` holds the death up to 3 ticks, then `npc_del` and `obj_add` run together). A law hunt needs about 7/128 own drops a kill, so its tick budget must cover the expected kill count. A same-tick conflict or combat stagnation does not abort a stage that made progress in the last 60 ticks (`scripts/ironman-live-run/live-watch.ts` `shouldAbortForAnomalies`). A conflict count that jumps by 3 or more between checks still aborts at once.
7. **Respawn and restock waits happen logged out**, as shop buys and two quest preparations already do (rune-axe idled 1,252 ticks online).
8. **The ledger runs from login to logout**, so no logged-in tick goes unmeasured.
9. **Herb-druids starts at the least crowded site.** Before the login, `runHerbloreDruidsCli` reads one world-feed census and puts the `DRUID_SITE` list in order, fewest other players first (`liveCensusSiteOrder`, log line `DRUID_SITE_CENSUS`). The census needs no login, so it costs 0 ticks. A new account has no site memory, so without the census it starts at Yanille, the first site of the plan row. Live census at the change: Edgeville 1 other player, Ardougne 5, Yanille 7, Taverley 12. The planner prices the row at the bench rate (15.3 XP a tick). Live Edgeville gave 10.5, so the row needs a reprice to about 1.5× its ticks before the next seed is written (estimate).
10. **A row run out of order.** Each stage's outputs are everything the plan holds after its row (`scripts/ironman-live-run/plan-stages.ts` `planStages`), so a receipt proves the whole chain, and a row run before an earlier row finishes fails its receipt. A crowded or blocked row then needs a manual worker (the manual live run env), as rows 69 and 70 of IronHaggis did. An opt-in that checks only the row's own outputs would keep the runner's receipts and watch for such a row. Cost in IronHaggis: 16 ticks, then manual runs.
11. **Smaller levers:**
   - The rune-pickaxe row farms only the coin shortfall of its 32,000-coin cost (`plan-row-live.ts` `coinFarmStep`), not a fixed 35,000 knight coins. From the herb-druids end at Yanille with the planner's coins banked, the row takes 991/984/995 ticks against 2,670/2,851/3,005 with the farm (hosted run 48838424072, seeds 7/8/9): about 1,850 ticks at 2 open boards, -3,700 board-ticks. The planner row still prices the farm (2,961 ticks, strict proof run 48184926601) until a route-chain run of the segment reprices it.
   - Open: a stun relog while pickpocketing knights (estimate -8,190). Evidence is practice-only (+17% XP, `research/thieving-ladder.md`); the knight worker in `packages/workers/src/gather/thieving.ts` has no session swap, and `scripts/thieving-specialist.ts` `runArdougneStunRelogThieving` has one.

## In master for the next run

Each fix below has unit tests; the proof level names what else ran. None has run live.

| Fix | Code | Board-tick estimate | Proof |
|---|---|---|---|
| Strict sweeps list mind and runes 560-566 as empty shelves; the stocked fire, water, air, earth and body shelves are left to the live shop record | `plan-stages.ts` `STRICT_SWEEP_EMPTY_IDS` | -8,400 (Waterfall earth rune walk) | unit |
| The curse-kit row banks 2 thread from the Varrock fancy dress shop for the vambraces leg; Dommik's thread shelf can read 0 | `plan-stages.ts` `curse-kit`, `market/preflight.ts` `varrock_fancy_dress` | -7,500 (Curse at 107.5 instead of about 68 XP a tick) | unit |
| Own-rune Curse mines for the unarmored plan while the armour is not owned, and after a failed vambraces leg plans again and crafts the shortfall before the Ardougne walk | `combat/magic-own-curse.ts` | about -13,500 | unit; bench `extra:magic-curse-99-own-prep-draynor` passes but does not reach the new path |
| The druid trip drinks a banked prayer or super restore potion when prayer is under half | `bank-artisan/herblore-druids.ts` `druidTripPrayerWithdraw` | up to about -11,000 | unit |
| The druid loop attacks the NPC that hit it on "I'm already under attack!", and only "Someone else is fighting that." counts as contention; Edgeville trips pick red spiders' eggs; no pickup beside an attack in one tick; a known threat is checked from a Wilderness-level-0 tile before re-entry | `bank-artisan/druid-loop-steps.ts`, `druid-site-contest.ts` | about -4,000 to -6,000 | bench `extra:herb-druids-edgeville` (run 49089913650): refusals 55 to 0 a run, 23.1 to 24.5 XP a tick |
| The Ardougne and Taverley druid trips end on the pickup after which the bank and the pack cover the Herblore target; the Ardougne Pick Lock tries again on the fail message; the tower's bank legs use the path stepper, not the trip planner | `bank-artisan/herblore-druids.ts` `druidTripReady`, `druid-loop-steps.ts` `pickLockOutcome` | estimate up to about -2,000 a row (bench seed 8 third trip: 2,155 ticks for 1,132 XP) | unit |
| A long walk searches 15 s before the ferries when the pack or bank holds a law rune or teleport jewellery; the plan cache key holds only route-opening bank items and keeps plans 60 minutes; the prewarm reads to the newest log with a 300 s budget | `logistics/walk.ts` `ferryProbeMs`, `core/src/plan-cache.ts`, `tools/route-prewarm.ts` | about -5,000 | unit; bench `extra:walk-draynor-ardougne` 241-244 ticks (no teleports in the preset) |
| The prewarm plans with the live walk's account: the `complete:<varp>` unlock of each quest in the status row's quest list and its combat level, so its plan has the live walk's route-service plan key (IronHaggis Draynor to the Ardougne fence: the prewarm key had 0 of 67 quest unlocks and never matched) | `tools/route-prewarm.ts` `statusAccount`, `core/src/guild-facts.ts` `questListUnlocks` | the first plan of each prewarmed walk (2-10 s) | unit |
| After the fare bank moves the account (Al Kharid with no coins to Draynor bank), the ferry legs start where it stands; the walk's start tile sent it Draynor -> Lumbridge -> Draynor (about 260 tiles) before Port Sarim (plan-66 Curse rounds, `LIVE_HEALTH` at 3222,3237 and 3119,3263) | `logistics/walk.ts`, `market/walk.ts` `walkWithFerryFallback` | about 130 ticks a Curse round | unit |
| Knight's Sword talks to the squire before a prep that buys or gathers; a sweep follows a found route plan when it is shorter than the bank-hub walk; Horror from the Deep counts a cast rune with every seller drained as empty; Haunted Mine stages 40 Fire Wave casts | `quest/resume.ts`, `sweep-plan.ts` `plannedWalkFirst`, `sweep.ts` | about -15,000 | bench `extra:sweep-squire-pie` |
| Sir Vyvin's cupboard is searched from the stand tile 2 or more tiles from Vyvin | `core/src/stand-away.ts`, `scripts/generated/quest-squire.ts` | a failed quest | bench `extra:sweep-squire-pie` 3 of 3 (run 49091342027) |
| qp-free-early takes the Fishing Contest garlic from Morgan's cupboard after Ernest the Chicken; Sheep Shearer banks only without room or with wool held, and a no-fight sweep does not bank for meals; the Shilo RESULT splits walk, bank and fish ticks | `plan-stages.ts` `GARLIC_STEP`, `quest/sweep-plan.ts` `NO_FIGHT_QUESTS`, `gather/fishing.ts` | about -1,300 net (garlic), about -2,100 (sheep) | bench `extra:garlic-from-draynor-manor` 95 ticks; `extra:sheep-sweep-no-food` 45 against 172 |
| The thieve-knights row banks the 2 Digsite ropes from Aemad's shop; a row step can skip on an owned count (`skipIfOwnedMin`) | `plan-stages.ts` `DIG_ROPE_STEP`, `plan-row-live.ts` `stepDecision` | about 120 ticks before Digsite (estimate: about -2,000) | bench (run 49095359497, seeds 7/8/9): Digsite staged 372-375 ticks with no rope, 136-139 with 2 banked; the rope step 114-116 |
| The tourist-trap row buys Zeke's mithril scimitar unless a weapon `fireMeleeWeapon` ranks as high is owned | `plan-stages.ts` `FIRE_MELEE_WEAPON_STEP` | about 130 ticks net (estimate: about -2,200) | bench (runs 49095359497, 49095658316): Grand Tree demon 506/357/346 to 326/269/230 ticks, MM demon 383/375/515 to 323/355/407; buy and Digsite approach +56 |
| Doric's Quest, Imp Catcher, Romeo & Juliet and Plague City sweeps do not bank for optional meals | `quest/sweep-plan.ts` `NO_FIGHT_QUESTS` | not measured | unit |

## Checked, no gain

- Steel bars in place of iron for smith-iron-furnace: Smithing 96 to 99 took 6,607/6,735/6,536 ticks with steel against 5,807/6,058/5,890 with iron (hosted run 48836970146, `extra:smith-furnace-ab-*`, seeds 7/8/9, Mining 99 so the Mining Guild coal is open). The extra Mining XP of coal is worth about 400 zoo-iron ticks, less than the 750 ticks steel loses.
- Monkey Madness jail and aunt timing: the outbound-guard pick (`packages/workers/src/quest/mm-helpers.ts` `jailPickBranch`) and the aunt prediction are in the route. IronHaggis jail waits were 16, 96 and 100 ticks (plan-15 log, `branch=outbound`, 0 lock fails); the rest is the guard patrol cycle.
- Bullroarer before each essence trip: it lets the first swing roll at once (`bullroarer.rs2:2-7`, `mining.rs2:76-86`), at most the rune pickaxe's 2 ticks a trip, but it takes a pack slot: 1 essence a trip, about 4.6 ticks.
- Nails in one Make-X click: in the route (`scripts/route/steel-nails.ts` `smithBatchClickOption`); IronHaggis plan-19 smithed 12 nails with one Make 5 and one Make 1 click.
- Both talismans from the dark wizards: a bearded dark wizard drops each at 2/128 (`dark_wizard.rs2:66-70`), so both take about 96 kills at the water-talisman row (5 open boards) against 43 wizard kills there (water 3/128, `wizard.rs2:55-56`) and 64 dark wizard kills at fire-talisman (2 open boards). It pays only below 2.4 open boards.
- The Legends' Quest picks: 3 Prayer + 1 Herblore stays (`radimus_erkle.rs2` offers no Runecraft).
- The Tourist Trap picks: Agility + Smithing stays.
- Camelot Teleport on the druids' law runes.
- Moving qp-frem-ikov-misc or fishing-contest earlier.
- No tested move of the 5.08M quest XP that lands in finished skills pays.
- Earlier research rejects these with evidence: own nature talisman, splash-Superheat on own nature runes, ring of dueling, adamant axe, flinch 2-tick, delayed-click cage or harpoon, body altar, Charge, login wine, sacred-oil pyre logs, cannon.

## Gaps

- The Ardougne druid tower idle streaks at 2565,3356 (34 ticks on the way in, 109 on the way out) have no tick trace. The likely causes, the fixed 5-tick wait per Pick Lock try and the trip planner search from the door tile (`searchMs` 14401), have fixes; the `ARDY_DRUID_PHASE` lines of the next Ardougne trip name the phase of any streak that is left.
- `CONTESTED_REFUSALS_PER_100` (4) comes from bench runs with no other players and live counts that held both refusal messages; no live trip has the "Someone else is fighting that." count alone.
- The route service keeps plans in its own process only, and it stops after 15 minutes idle (`route-service.ts` `DEFAULT_IDLE_MS`) or on a route code change. The four prewarm plans of Draynor to the fence (2.3-10.3 s) went to new service processes: `.practice/route-service/service.log` shows pids 12084, 29580 and 7720 each stopped on `idle` with `planCacheHits` 0. A live run that starts more than 15 minutes after its prewarm keeps the leg store but not the plans.
- The Varrock sword shop's adamant sword took the MM demon in 271/247/290 ticks (`extra:ironman-mm-demon-adamant-sword`), but `shop-buy data:swordshop` bought none from the Tourist Trap end (run 49095658316, `stop=stock-wait`); the cause is not found.
- Clock Tower, Gertrude's Cat, Goblin Diplomacy, Jungle Potion, Sea Slug and Elemental Workshop are not checked for `NO_FIGHT_QUESTS`.
- The stage parser (`.practice/study/parse.py` of the `rs-sdk-bot-claude-goal` worktree) reads only `plan-*.log`. The manual and resume runs (`resume-claude*.out`, `manual-*.out`) are outside its table, so the per-stage table stops at stage 68.
- smith-iron-furnace ran 1.39× its row with no per-leg log lines, so the cause is not found.
- 1,475,250 Thieving XP in IronHaggis appears in no stage RESULT line.
- The quest-reward share of IrnBru's after-99 Attack XP is not in its logs.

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
| A long walk searches 15 s before the ferries when the pack or bank holds a law rune or teleport jewellery; the plan cache key holds only route-opening bank items and keeps plans 60 minutes; the prewarm reads to the newest log with a 300 s budget | `logistics/walk.ts` `ferryProbeMs`, `core/src/plan-cache.ts`, `tools/route-prewarm.ts` | about -5,000 | unit; bench `extra:walk-draynor-ardougne` 241-244 ticks (no teleports in the preset) |
| Knight's Sword talks to the squire before a prep that buys or gathers; a sweep follows a found route plan when it is shorter than the bank-hub walk; Horror from the Deep counts a cast rune with every seller drained as empty; Haunted Mine stages 40 Fire Wave casts | `quest/resume.ts`, `sweep-plan.ts` `plannedWalkFirst`, `sweep.ts` | about -15,000 | bench `extra:sweep-squire-pie` |
| Sir Vyvin's cupboard is searched from the stand tile 2 or more tiles from Vyvin | `core/src/stand-away.ts`, `scripts/generated/quest-squire.ts` | a failed quest | bench `extra:sweep-squire-pie` 3 of 3 (run 49091342027) |
| qp-free-early takes the Fishing Contest garlic from Morgan's cupboard after Ernest the Chicken; Sheep Shearer banks only without room or with wool held, and a no-fight sweep does not bank for meals; the Shilo RESULT splits walk, bank and fish ticks | `plan-stages.ts` `GARLIC_STEP`, `quest/sweep-plan.ts` `NO_FIGHT_QUESTS`, `gather/fishing.ts` | about -1,300 net (garlic), about -2,100 (sheep) | bench `extra:garlic-from-draynor-manor` 95 ticks; `extra:sheep-sweep-no-food` 45 against 172 |

## Checked, no gain

- Steel bars in place of iron for smith-iron-furnace: Smithing 96 to 99 took 6,607/6,735/6,536 ticks with steel against 5,807/6,058/5,890 with iron (hosted run 48836970146, `extra:smith-furnace-ab-*`, seeds 7/8/9, Mining 99 so the Mining Guild coal is open). The extra Mining XP of coal is worth about 400 zoo-iron ticks, less than the 750 ticks steel loses.
- Monkey Madness jail and aunt timing: the outbound-guard pick (`packages/workers/src/quest/mm-helpers.ts` `jailPickBranch`) and the aunt prediction are in the route. IronHaggis jail waits were 16, 96 and 100 ticks (plan-15 log, `branch=outbound`, 0 lock fails); the rest is the guard patrol cycle.
- Bullroarer before each essence trip: it lets the first swing roll at once (`bullroarer.rs2:2-7`, `mining.rs2:76-86`), at most the rune pickaxe's 2 ticks a trip, but it takes a pack slot: 1 essence a trip, about 4.6 ticks.
- Nails in one Make-X click: in the route (`scripts/route/steel-nails.ts` `smithBatchClickOption`); IronHaggis plan-19 smithed 12 nails with one Make 5 and one Make 1 click.
- Both talismans from the dark wizards: a bearded dark wizard drops each at 2/128 (`dark_wizard.rs2:66-70`), so both take about 96 kills at the water-talisman row (5 open boards) against 43 wizard kills there (water 3/128, `wizard.rs2:55-56`) and 64 dark wizard kills at fire-talisman (2 open boards). It pays only below 2.4 open boards.
- The Legends' Quest picks: 3 Prayer + 1 Herblore stays (`radimus_erkle.rs2` offers no Runecraft).
- The Tourist Trap picks: the planner keeps Agility + Smithing; the quest script picks Agility twice (Gaps).
- Camelot Teleport on the druids' law runes.
- Moving qp-frem-ikov-misc or fishing-contest earlier.
- No tested move of the 5.08M quest XP that lands in finished skills pays.
- Earlier research rejects these with evidence: own nature talisman, splash-Superheat on own nature runes, ring of dueling, adamant axe, flinch 2-tick, delayed-click cage or harpoon, body altar, Charge, login wine, sacred-oil pyre logs, cannon.

## Gaps

- The Ardougne druid tower idle streaks (34 and 109 ticks after `walkTo` at 2565,3356) have no tick trace that names a cause.
- A druid row can stop brewing just under its XP target and run another kill trip (bench seed 8: about 2,150 ticks at 657,649 XP).
- The druid contention limit (`CONTESTED_REFUSALS_PER_100` = 8) applies to the narrower count; its effect on site switching is not measured.
- The route service plans a pair again in 2-10 s after a prewarm, where a fresh local process takes 0.7 s.
- After a failed Draynor to Ardougne ferry probe the bot walked east to Lumbridge (3222,3237); the cause is not found.
- Dig Site ropes and the Monkey Madness bronze sword have no fix: the ropes need a coin withdraw in a non-sweep row, the sword a weapon-buy plan and a melee bench.
- Only Sheep Shearer is in `NO_FIGHT_QUESTS`.
- The quest sweep script picks Agility twice at Irena (`scripts/generated/quest-desertrescue.ts`, both `converse([/^agility/i])`), but the Ironman planner models The Tourist Trap as 1 Agility + 1 Smithing pick (`packages/planner/src/ironman-boards.json` `tourist-trap` xp `agility: 116250, smithing: 116250`; the Haggis model has `agility: 232500`). Either the script picks Smithing second for the Ironman row, or the Ironman model gives 2 Agility picks and the seed is optimized again.
- The rune-pickaxe purchase of IronHaggis (knight coin farm and the Nurmof shop trip) ran outside every stage log, so its logged-in ticks are not measured (estimate: 35,000 / 11.95 coins a tick = about 2,930 ticks of pickpocketing at 9 open boards).
- After the Tourist Trap pick and the reprice, IronHaggis's smith-iron-furnace is still 733 ticks (3.4%) over its current price; the next run's `SMITH_FURNACE_LEG`, `MINE_TRIP` and RESULT split name that part.
- The stage table counts a runner attempt that has no LEDGER line by its RESULT ticks only (a lower bound): 42 of the 68 IronHaggis stages in the table, among them stages 03-16 and 23, have no LEDGER line in their logs.

## Closed measurement gaps

- **smith-iron-furnace 1.39× (22,406 against 16,071 model ticks).** Claim: three parts make the +6,335 ticks. (1) The account came to the row with 116,250 less Smithing XP than the plan: the plan gives The Tourist Trap a Smithing pick, the quest script took Agility twice (gap above). The row then had 670,000 XP to gain (Smithing 328,860 to 998,860) against the model's 562,223: +2,916 ticks at the old price. (2) The old price, 36.96 XP a tick, was too fast; the strict route-chain price is 32.19 (#2182): +2,686 ticks. (3) The rest, +733 ticks (3.4%), is the run against the current price (670,000 / 32.19 + 590 setup + 269 travel = 21,673). Conditions: the planner's realistic model on the live stage order (`simulateIronmanSchedule`, the plan-*.log stage names in order); the price at the study (`.practice/study/planner-order.txt`, smith row 15,802 + 269). Evidence: `.practice/ironman-live-run/logs/plan-13-tourist-trap.log` STAGE_STATE (Smithing 320,610, Agility 232,500) and its RESULT `agility=232500`; plan-22 STAGE_STATE Smithing 328,860; plan-23 RESULT `"ticks":22407`. The plan-23 LIVE_HEALTH positions (every 150 ticks) give about 11,900 ticks at the Ardougne zoo rocks and bank (1,672 ores, 7.1 ticks an ore with the trips), 400 walking to Al Kharid, 8,400 at the Al Kharid furnace (794 bars), 250 walking to Varrock and 1,250 at the anvil (135 platebodies); one stand at the Ardougne south bank tile lasted 6 samples (750 ticks or more) at tick 9,550. The worker's RESULT now carries `walkTicks`, `bankTicks`, `mineTicks`, `smeltTicks`, `smithTicks`, `otherTicks` and the run's ledger `idleBy` (`packages/workers/src/bank-artisan/smithing.ts` `smithFurnaceTickFields`; the mining trips' walk, mine and bank ticks come from `runBankedRotationMining` `legTicks`). Gap: the 733-tick rest (above).
- **1,475,250 Thieving XP in IronHaggis.** Claim: it is 700 Ardougne knight pickpockets (2,107.5 XP each at the 25× rate), the 35,000-coin farm of the rune-pickaxe row, which ran with the Nurmof rune pickaxe purchase outside every stage log between the plan-40 receipt (20:14:18, Thieving 1,509,777, coins 231, no rune pickaxe) and the plan-41 receipt (21:50:44, Thieving 2,985,027, coins 3,171, Rune pickaxe 1, rune essence +28). No worker RESULT omits the XP: the plan-41 sessions' LEDGER lines hold 10,000 XP in all, and their RESULT lines name only the rune axe. Conditions: Thieving was 99 from stage 16, so the XP moved no board. Evidence: STAGE_STATE of `plan-40-heroes-quest.log` and `plan-41-rune-axe.log`; `.practice/live/shop-seen/nurmofs-pickaxe-shop.jsonl` (IronHaggis at Nurmof's shop at 21:39:09, session tick 428); `plan-68-rune-pickaxe.log` `PLAN_ROW_SKIP ... items already owned: Rune pickaxe`. Gap: the run's own log and ticks (above).
- **Per-stage table with manual and resume runs.** Claim: `bun scripts/ironman-live-run/stage-table.ts --account IronHaggis --logs <logs dir>` prints each stage's sessions, ticks, XP, open boards and board-ticks from the `plan-*.log` stage logs and the `manual-*.out`, `resume-*.out` and `finish-*.out` outputs; `scripts/ironman-live-run/report.ts` prints the same table as its section 6. Conditions: a LEDGER line ends each session; the open boards come from the last STAGE_RECEIPT before it. Evidence: the IronHaggis logs give 363,095 ticks and 2,952,789 board-ticks over 68 stages, with manual-70-rc-fire (45,336 ticks, 3 open boards) and manual-67-herb-edge (27,102 ticks) among them. Gap: stages with no LEDGER line (above).
- **Quest rewards in IrnBru's after-99 Attack XP.** Claim: about half. The quests IrnBru finished in sweeps 5-12 (the `completed` lists of the last `CHECKPOINT_S4` and `CHECKPOINT_S12`) give 892,810 fixed Attack XP: The Grand Tree 460,000, Vampire Slayer 120,625, Hero's Quest 76,875, Underground Pass 75,000, Death Plateau 75,000, The Fremennik Trials 70,310, In Search of the Myreque 15,000; Observatory Quest adds 21,875 only for the Aries sign. That is 49-51% of the 1,805,060 RESULT-line Attack XP of those sweeps, and 20% of the 4,463,435 Attack XP between the two checkpoints (1,051,775 to 5,515,210). The rest is fight XP, which a combat style choice can move to an open board. Conditions: Attack was 99 before sweep 5; XP = `stat_advance` × 2.5. Evidence: `vendor/rs-sdk/server/content/scripts/quests/quest_{grandtree,vampire,hero,upass,death,viking,routequest,itgronigen}` `stat_advance(attack, …)`; `.practice/ironman-live-run/logs/sweep4.log`, `sweep12.log` checkpoints; the RESULT `xp=attack=` values match (sweep5 120,875 for Vampire Slayer, sweep8 75,000, sweep12 70,310).

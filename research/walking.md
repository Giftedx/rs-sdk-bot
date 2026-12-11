# Walking without stalls

## Bank entry for quest staging

The quest sweep ranks bank candidates by direct distance and currently permitted global travel landings. The actor supplies observed carried items, worn gear, skills and quest state. Banked runes do not fund the first trip. Candidate order is an estimate; the router and walker still confirm access and arrival. A failed leg or fare acquisition refreshes the ranking, within the existing four-candidate limit.

Source -> local consumer -> reuse/adapt/reject -> check: pinned Falador spell requirements in `magic_spells.dbrow` and existing `loadTravel`/`travelAllowed` -> funded upstairs Plague City staging -> reuse owned travel admission, adapt bank order, reject an unavailable Elkoy shortcut or more blind maze walks -> `packages/workers/test/quest-sweep.test.ts`, `extra:sweep-elena-upstairs-funded` and the `elena-heckel-dust` saved-state proof. The bench fixture carries one Law, four Air and two Water runes at Magic99. The proof requires the bank cast's endpoints and order, exact costs, quest effects and logout. Evidence: `.practice/quest-entry-bank/`. Gap: practice and a selected entry do not establish every location, supply state or live result.

## McGrubor railing completion

The loose railing's inside tile is `x=2662`; a westward exit requires `x<2662`. Its native entry lands at `x=2662`, even though the route's inward landing is `2663`. The shared walker keeps its floor and landing-distance checks and adds this side check for `mcgruborlooserailing` only. A completed crossing needs no second squeeze. The next walk starts after the observed exit, so it cannot cancel the pending railing action.

Source -> local consumer -> reuse/adapt/reject -> check: pinned `mcgrubors_wood.rs2` and the Fishing Contest side predicates -> dwellberries followed by Snape grass acquisition for Plague City -> reuse the native sided outcome in the shared walker; reject a quest-only duplicate or a global exact-landing rule -> five `McGrubor` walker regressions and `extra:sweep-elena-draynor-partial`. Evidence: `.practice/quest-entry-bank/red-railing.log`, `green-railing.log`, `baseline-comparison.json` and `partial-fixed.log`. Conditions: loose railing51 at2662,3500 and its pinned handler. Gap: other passage handlers keep their own arrival rules; this is no speed comparison or live crossing proof.

## Zanaris shop entry

Zanaris includes map squares 49,149 and 50,149. A walk between its western bank and market remains inside the realm. A walk outside those squares uses the entrance exit to the swamp shed. The shop buyer pays its configured market toll before searching for the NPC behind the closed gate. It skips payment on the shop side and starts no new toll or NPC approach after its budget ends.

Source -> local consumer -> reuse/adapt -> check: the pinned `doorman.rs2` crossing and the existing Jakut profile, `payToll` and `walkWithFerryFallback` -> dragon-weapon procurement -> reuse the observed diamond crossing and adapt approach order and region bounds -> `shop-buyer.test.ts`, `walk-to.test.ts` and `extra:shop-jukat` on three seeds. The native case buys and banks three swords, exits the realm, restores weapon 1333 and confirms logout. Evidence: `.practice/system-bottlenecks/zanaris-native-final.log` and `zanaris-final-focused.log`. Conditions: seeded stock and one buyer. Live procurement and contention need separate observations. These runs do not establish a matched speed comparison.

**Reuse before repair:** [source map](project-use-map.md#failure-cases-worth-porting-next) now pins blurite reach strategies and rsmod border/access tests. Separate tile arrival, legal interaction reach and alternate endpoints. Reproduce the failing object shape, rotation, approach side, actor size and plane before changing BFS or tolerances. These are inspected upstream cases, not new local route proof.

## Farm return correction

Pocketrocket chased knights into the east bank room; final return left16,000 coins carried. Target distance followed the moving bot, and the exit door2669,3316 anchors a wall beside the planned path. Generic `Open` handling also mistook chests for doors. Fix: fixed market-origin target range; observed/confirmed room exit in `farmWalk`; shared walker ignores named non-door/gate objects. Exact-state native proof (`.practice/worker-repair/bank-proof.json`), work/bank proof (`.practice/worker-repair/farm/proof.json`), live recovery log (`.practice/worker-repair/pocket-recovery-live.log`). Coins recovered; broader routes and comparative speed are not proved by this case. Prior failed probes remain in `.practice/fleet-review/bank-v*-proof.json`.

Owner complaint: "you move like a total moron. learn how a speedrunner and a pro at the game would move and
master it." This file gives the stall causes in the old walk, the new walker `walkPath`
(`packages/core/src/walk.ts`), and the measured gain. All tick counts are in game ticks.

Evidence levels: MEASURED practice (local server, 150 ms tick), CODE-READ, MEASURED live (logs from earlier live
runs only; this task did not connect to the live server).

## How a fast player moves

- A player clicks ahead on the minimap before the run ends. The character never stops between clicks.
- Running covers 2 tiles per tick. The floor for a route is tiles / 2.
- A player clicks a door or gate once. The character runs to it and opens it. On the tick it opens, the player
  clicks past it.
- A player who sees the character stop clicks again at once. A player does not wait for a timer.

## Stall causes in the old walk (bot.walkTo per waypoint)

The old walk is the `walk()` helper in `gecourier.ts` and `thieving60.ts`: up to 3 `bot.walkTo(x, z, tol)` calls per
waypoint. `bot.walkTo` is `_walkToRoute` in `vendor/rs-sdk/sdk/actions.ts:1080-1322`.

| # | Cause | Code | Cost (MEASURED practice) |
|---|---|---|---|
| 1 | **Waits for arrival at each path corner before the next click.** `walkStepToward` sends one walk to a corner, then `waitForMovementComplete` waits until the bot is within 2 tiles of it. The run then ends early, so the bot takes 1 step, or none, in that tick. | `actions.ts:1289`, `actions-helpers.ts:382-411`, `:294-373` | Musa Point to Brimhaven: 32 one-step ticks of 131; Port Sarim to GE: 59 one-step ticks of 291 (trace `TRACE ... d=1`) |
| 2 | **Door handling waits on the server, then 1 more tick.** `openDoorAt` sends the open, waits for the loc to change (`waitForCondition`, up to 8 s), then `waitForTicks(1)`, then the next walk click. | `actions.ts:1243-1246`, `actions-helpers.ts:436-500` | 3 to 4 still ticks per door or gate: gate 1597 (2816,3183), door 1530 (3228,3240), gate 1551 (3236,3296), gate 1596 (2816,3182) |
| 3 | **Opens doors that are not on the route.** The SDK opens every door on or next to a path tile (`findDoorsAlongPath` checks 4 neighbours). | `actions.ts:1216-1243`, `sdk/pathfinding.ts:235-259` | Brimhaven to Musa Point: door 350 at 2813,3178 opened, then gate 1596: 6 still ticks. The live log has `cant_reach` on locs 1530, 368 and 350. |
| 4 | **Stuck detection takes 2 ticks.** When a corner click does not move the bot, `waitForMovementComplete` waits `STUCK_TICKS = 2` ticks before the next click. | `actions-helpers.ts:302`, `:362-365` | 3 still ticks at 3150,3264 and at 3210,3333 on every Port Sarim to GE run |
| 5 | **Start of walk.** The first click shows in the state after 2 ticks. The old and new walks both have it. | server tick + state collected before the position snap (`lite/LiteClient.ts:256-279`) | 2 ticks per walk, both walkers |
| 6 | **Pathfinder calls the start tile blocked.** rs-sdk collision says 2774,3228 (beside the Brimhaven customs officer) is not walkable, so `findLongPath` gives 0 waypoints. | `sdk/pathfinding.ts:205-208` | Old walk: `PATHFINDING FAILED: no waypoints - from (2774, 3228) to (2800, 3200)`, the walk fails in 3 ticks. The live courier log has the same failure from (2792,3203). |

Causes that are not the walk:

- **Boat trip, about 8 idle ticks.** The 7-tick `p_delay($delay)` of the voyage (`server/content/scripts/interface_boat/scripts/sail.rs2:22`, delay 7 for the Port Sarim sailors at `areas/area_port_sarim/scripts/sailors.rs2:31` and the customs officers at `areas/area_karamja/scripts/customs_officer.rs2:82-84`). The bot cannot act inside it.
- **The 19 to 25 tick live idles (Bigpackage).** They are not in the practice traces: the longest still streak on practice was 4 ticks. The live log has a 24-tile jump in one tick, `784:3114,3264->3138,3264`, right after the 25-tick idle at t759 (3114,3264). The client saw no movement for many ticks and then all of it at once. The cause is a burst of server packets after a pause of our process or of the network, not the walk logic. The ledger reads the position before the client snaps it (`lite/protocol/incoming.ts:357` calls `notifyGameTick` inside the packet loop; the snap runs after the loop, `lite/LiteClient.ts:256-261`), so a burst shows as idle ticks and then a jump. Live tick traces of a walk are needed to tell real server idle from this. ESTIMATE from MEASURED live logs.
- `findLongPath` is not slow: 0.1 to 10 ms per leg after the first call (562 ms for the first call in a process). MEASURED practice (scratchpad `pftime.ts`).

## The new walker: walkPath

`walkPath(deps, points, opts)` in `packages/core/src/walk.ts`, with `sessionWalker(session)` for an in-process session.

1. Plan once: `findLongPath` from the bot through every point, expanded to single tiles. If the planner gives 0
   waypoints (cause 6), take the straight line; the client routes each click itself.
2. Decide on every tick, from the tick callback. Send at most one input per tick, straight to the client
   (`session.direct`), not through the SDK action queue.
3. Click 20 tiles ahead on the path. Click again when 6 tiles of the last click remain (3 ticks of running), so
   the route never runs out (cause 1).
4. A shut door or gate on the path within 20 tiles (the loc is on a path tile and has "Open"): send one loc click.
   The server runs the bot to it and opens it. On the tick the loc does not have "Open", click past it (causes 2, 3).
5. One tick with no step: click again. Two ticks with no step: plan again from the bot's tile and click. Four
   ticks next to a shut door that is not on the path: open it (cause 4).
6. Off the path by more than 3 tiles: plan again from the bot.
7. Before the first click, click the run button on (`controls:com_5`, component 153,
   `server/content/scripts/interface_controls/scripts/player_controls.rs2:34-47`). The walk click also sends ctrl
   (run) for each move. Loc clicks have no ctrl, so without the toggle the bot walks to a door at 1 tile per tick.
   Ctrl run needs run energy of 100 or more (`engine/src/network/game/client/handler/MoveClickHandler.ts:34-39`).
8. No timers. A tick budget (path tiles + 60) ends a walk that cannot finish.

Unit tests: `packages/core/test/walkpath.test.ts` (6 tests: tile expansion, 2 tiles per tick with at most one input
per tick, door open and click past, re-click after a stall, budget, planner fallback).

## Before and after (MEASURED practice, 3 runs per cell)

Bench: scratchpad `walk/bench.ts` (old = the scripts' `walk()` loop with `bot.walkTo`; new = `walkPath`). One
fresh preset account per run at the leg start, random events handler off. "Still" = ticks with no tile gained.

| Leg (waypoints as in the scripts) | Old ticks | New ticks | Old still | New still | Floor (tiles / 2) |
|---|---|---|---|---|---|
| Musa Point 2956,3146 to Brimhaven 2774,3228 | 129, 125, 125 | 110, 107, 106 | 5, 2, 2 | 6, 3, 2 | 102-108 |
| Port Sarim 3029,3217 to GE 3181,3440 | 291, 284, 291 | 241, 241, 241 | 15, 11, 16 | 2, 2, 4 | 236-247 |
| GE 3181,3440 to Port Sarim 3029,3217 | 280, 274, 279 | 240, 238, 241 | 9, 4, 9 | 5, 2, 5 | 236-239 |
| Brimhaven 2772,3225 to Musa Point 2956,3146 | 147, 146, 135 | 107, 104, 107 | 12, 10, 4 | 4, 3, 4 | 100-112 |
| Lumbridge 3222,3218 to Port Sarim 3029,3217 | 159, 163, 161 | 142, 143, 143 | 2, 7, 4 | 4, 2, 2 | 139-144 |

Quoted lines (examples):

- `BENCH mode=old leg=sarim ticks=291 tiles=493 still=15 walks=94 ok=true`
- `BENCH mode=new leg=sarim ticks=241 tiles=474 still=2 walks=39 ok=true clicks=39 repaths=5 doors=0`
- `BENCH mode=old leg=karamja ticks=129 tiles=216 still=5 walks=48 ok=true`
- `BENCH mode=new leg=karamja ticks=106 tiles=207 still=2 walks=19 ok=true clicks=19 repaths=3 doors=0`

The new walk is faster on every leg and every run, and sends about 40% of the clicks. It is 1 to 6 ticks above
the floor; the 2-tick start (cause 5) and one door or gate make most of the rest.

## Counting one-step ticks

**Claim.** A tick in which the position moves 1 tile (Chebyshev distance) is not proof of a lost step. A running
bot that turns 90 degrees takes 2 steps in that tick and gains 1 tile: `2999,3142 -> 2998,3142 -> 2998,3143`. Count
steps from the client's route history: each server step pushes one tile into `localPlayer.routeX/routeZ`
(`webclient/src/dash3d/ClientEntity.ts` `moveCode`), so a tick with 2 steps has the previous tick's tile at index 2.
Compare the steps of a walk with the `findLongPath` length between the same 2 tiles.

**Conditions.** Bench `extra:adamant-axe-make`, lockstep practice on hosted runners, seeds 7, 8 and 9. The walks are
the same on each seed (the seed changes only the mining rolls). `walkPath` with the defaults (`look` 20,
`reclickAt` 6).

**Evidence.** Hosted runs 47439117277 (seed 7) and 47439585170 (seeds 8 and 9), with a per-tick log of the route
history. Each seed gives these numbers:

| Walk | Moving ticks | One-step ticks | Steps | Shortest path (steps) |
|---|---|---|---|---|
| Thurgo's anvil to the Draynor willows | 100 | 0 | 200 | 200 |
| Draynor bank to the swamp mine | 84 | 0 | 168 | 160 |

- The willows walk has 5 ticks of 1 tile (offsets 6, 44, 65, 70 and 85). Each is 2 steps with a turn:
  `WTICK walk to the willows 65 srv=560 @3037,3252 d=1 route=3037,3252 3037,3251 3036,3251`. The walk is 103 ticks:
  100 ticks at 2 steps and 3 still ticks at the start, when the smithing `p_delay(2)` holds the bot and the server
  drops each walk click (`MoveClickHandler.ts`, `player.delayed`).
- The swamp mine walk is 8 steps over the shortest path. The planned detour round the live hunter square
  `3110,3240,7` (`re-plan: hunter at 3110,3240,7` at offset 3) makes most of them. One step is in the client's own
  route to the click at `3187,3182`: a straight step south at offset 56 (`3179,3188 -> 3179,3187`).

**Gap.** The click re-send timing (`reclickAt`) and the half span after a stall lose no step in these walks. The
move-click waypoints that the client sends are not logged, so the cause of the one extra step at `3179,3187` (the
client route or the server's step rule) is not proved.

### Walk-heavy bench cases

**Claim.** `walkPath` loses almost no step to one-step ticks: 1 mid-walk one-step tick in 3,806 moving ticks. The
steps over the shortest path come from the walker's detours round live hunter squares and from its hold at a square's
edge, not from the click timing.

**Conditions.** Lockstep practice on hosted runners, seeds 7, 8 and 9. A probe (branch `claude/walk-step-probe`,
not merged) logs one line per tick of each `sessionWalker` walk with the route history, and the walker's own
decisions. A one-step tick at the first or last moving tick of a walk is the odd end of the walk and is not counted.
Walks with a teleport or a jump of more than 2 tiles are left out of the step sum.

**Evidence.** Hosted runs 47442294768 and 47442949828:

| Case | Seeds | Walks | Moving ticks | Mid-walk one-step ticks | Steps over the shortest path |
|---|---|---|---|---|---|
| `extra:walk-ardougne-draynor` | 9 | 2 | 167 | 0 | 13 |
| `extra:walk-draynor-alkharid` | 7, 8, 9 | 6 | 417 | 0 | 95 (16, 2, 77) |
| `extra:walk-alkharid-varrock-west` | 7, 8, 9 | 6 | 425 | 0 | 4 |
| `logistics:walk-to` | 7, 8, 9 | 3 | 261 | 1 | 21 (7, 2, 12) |
| `extra:rc-fire-walk` | 7, 8, 9 | 12 | 444 | 0 | 0 |
| `extra:goutweed-trip` | 7, 8, 9 | 899 | 2,092 | 0 | 2 |

- The extra steps change with the seed, because the hunters move. Each 10-tick window with extra steps in
  `logistics:walk-to`, `extra:walk-draynor-alkharid` and `extra:walk-ardougne-draynor` follows a
  `re-plan: hunter at x,z,r` line of the walker.
- `extra:walk-draynor-alkharid` seed 9: a hunter square at `3249,3227,3` stops the bot at `3245,3226` for 30 ticks
  (`HOLD` in `walk/path.ts`), then the bot takes the way round. The walk is 160 ticks and 259 steps; the shortest path
  is 182 steps.
- The one mid-walk one-step tick (`logistics:walk-to` seed 9, `3092,3245`) is at the Draynor bank, next to the hunter
  square `3087,3238,5`. The bot then stands for 3 ticks.
- `extra:walk-coal-log` and `extra:magic-guild-trip` have no `sessionWalker` walk.
- The direct search of `walkWithFerryFallback` (`packages/workers/src/logistics/walk.ts`) is a probe for a teleport
  route with a 6,000 ms budget (`FERRY_PROBE_MS`). A search over that budget takes the ferries, as a search with no
  route does. A cold search (`.practice/walk-ferry-race/time-direct.ts`, empty leg store) finds the Camelot,
  Lumbridge and ring of dueling teleport routes in 1.5 to 3.3 s and the planner's own two-boat route in 14 to 18 s.
  No land route from Varrock West, Falador, Port Sarim or Taverley to Ardougne North comes inside 30 s, also for an
  account with all levels 80. Hosted run 47449931248, seeds 7, 8 and 9: the probe ends at 6,912 to 7,214 ms, and the
  walks arrive by boat in 400, 400 and 410 ticks (`extra:walk-varrock-ardougne`, 24.0 to 24.4 s a case) and 226, 225
  and 231 ticks (`extra:walk-ardougne-draynor`, 15.8 to 19.0 s). With a 15,000 ms search (run 47453017363) the same
  cases take 30.0 to 30.9 s and 18.8 to 27.1 s, and 400, 400, 410 and 227, 225, 233 ticks.

**Gap.** The steps over the shortest path in `extra:walk-alkharid-varrock-west` and `extra:goutweed-trip` are not
matched to walker lines.

### Harmless live hunters

**Claim.** `sessionWalker` gives no dodge square to a live hunter that a walk across all its ground cannot hurt
(`danger/exposure.ts` `harmlessHunter`: a straight walk of 2r + 1 tiles at walk speed keeps a `clear` `walkVerdict`).
The hold and the way round cost more ticks than the damage they save for a max-hit-1 hunter.

**Conditions.** The bench accounts of `logistics:walk-to`, `extra:walk-draynor-alkharid` and
`extra:walk-ardougne-draynor`: combat 3, 10 Hitpoints, Defence 1, no food. A walking player does not retaliate:
`auto_retaliate.rs2` needs `busy2 = false`, and `busy2` is true while the player has waypoints (engine `PlayerOps.ts`
`BUSY2`). So a hit costs Hitpoints, not ticks. Multi-combat tiles and hunters with no damage facts keep their square.
The Hitpoints of each call count: at 3 Hitpoints every hunter below keeps its square.

**Evidence.** The live squares of the probe runs, and the rule for a 10 HP account (damage a tick against Defence 1):

| Square | NPC | Max hit | Damage a tick | Square for 10 HP |
|---|---|---|---|---|
| `3249,3227,3`, `3170,3252,3`, `3208,3238,3`, `3204,3239,3` | Giant spider (id 59) | 1 | 0.053 | none |
| `2875,3166,3` | Snake (id 128) | 1 | 0.077 | none |
| `2858,3186,5`, `2869,3168,5` | Scorpion (id 107) | 2 | 0.187 | kept |
| `3087,3238,5` | Dark wizard (id 174) | 4 | 0.321 | kept |

`extra:walk-draynor-alkharid` seed 9 (probe run 47442949828) from the hold tile `3245,3226`:

| Choice | Ticks to the toll gate `3268,3227` | Expected damage |
|---|---|---|
| Walk through (87 tiles to the goal) | about 12 | 0.3 running, 0.6 walking; verdict `clear`, need 4 Hitpoints |
| Hold, then the way round north by `3231,3256` | 89 (`hold` at t=82, `still 30` at t=112, gate at t=171) | 0 |

Hosted bench, seeds 7, 8, 9, ticks (`master` run 47445372917, rule run 47445378047). Every passing case ends at
`EAT_GUARD ... "hp":[10,10,10]` (first, lowest, last):

| Case | `master` | Rule |
|---|---|---|
| `extra:walk-draynor-alkharid` | 139, 132, 204 | 132, 136, 136 |
| `logistics:walk-to` | 87, 84, 93 | 84, 84, 84 |
| `extra:walk-ardougne-draynor` | 232, 234, 233 | 232, 235, fail at tick 0 |

The seed-9 fail of `extra:walk-ardougne-draynor` is `no route (search over 15000 ms) to 3092,3243,0` in the route
search (`walk/goto.ts`), which runs before `walkPath` and does not read the live hunters. On `master` that search
takes 11,826 to 13,762 ms (`WALK_PLAN_SLOW`). It goes over the budget on slow runners with or without the rule: the
probe runs 47442294768 and 47442949828 (no rule) fail 4 of 6 at 16,015 to 16,190 ms, each with `BOOT` 4,357 ms or
more. The rule runs 47445378047 and 47445815182 fail seed 9 at 16,069 and 15,932 ms, with `BOOT` 4,246 and 4,042 ms.

**Gap.** The rule prices one hunter at a time. Several harmless hunters on one walk add up until the Hitpoints fall to
the line where each one gets its square again.

## Script proofs (MEASURED practice, 1 run each)

| Script | Preset | Before (earlier proof) | After |
|---|---|---|---|
| `gecourier.ts` DRY=1 | `courier_ardougne` | `ticks=1030-1031 walkTicks=907-909` (3 runs, scratchpad `gecourier.log`) | `RESULT ok ... ticks=865 walkTicks=748 boatTicks=106 geTicks=8 dry=true ...`, `LEDGER ticks=870 ... idle=69 idlePct=7.9` |
| `thieving60.ts` | `floors_lumbridge` | Ardougne at tick 499-604 (`thieving60.ts` comment) | `MILESTONE coins60 122`, `MILESTONE ardougne 455`: the trip took 333 ticks. `RESULT ok thieving=60 xp=66287 ticks=1376 ... died=false` |

The thieving60 proof ran with the random events handler off (`RANDOM_EVENTS=0`), like the benches. One run is not a rate.

## Boat talk (MEASURED practice, Port Sarim seaman to the Musa Point deck)

Ticks from the talk to the landing on the deck, 3 runs each:

| Method | Ticks | Dialog ticks |
|---|---|---|
| Old: `bot.talkTo`, then `sendClickDialog` through the SDK queue and `waitTicks(1)` per page | 18, 20, 17 | 7, 7, 7 |
| Direct: talk and every answer sent with `session.direct` on the tick each page opens | 18, 20, 18 | 7, 10, 7 |

Same-tick answers do not remove the idle ticks. The trace shows a new page every 2 ticks with both methods (page
open, the answer, the server sends the next page). After the last page the bot stands 7 to 8 ticks: that is the
voyage `p_delay(7)` (`sail.rs2:22`). The direct method is not in the scripts, because it was not faster.

## Open

- Live walk traces: tell real server idle from packet bursts (see above). Needs a live run with a per-tick trace.
- The Port Sarim to GE waypoints go through Lumbridge (danger-checked route). `findLongPath` from 3029,3217 to
  3181,3440 is 57 corners on a shorter line; check it with `bun research/route-danger.ts` before use.
- `disembark()` and `sail()` still use the SDK queue. They were not measured slower, but they were not changed.

## Long-route walker: source decision

**Claim:** long cross-map legs fail because the SDK `bot.walkTo` asks `findLongPath` for a 500-waypoint route every round. A goal it cannot reach makes `find_closest_approach_point` scan the full 2048x2048 grid (`vendor/rsmod-pathfinder/src/rsmod/pathfinder.rs:1121-1134`). Live result: mmtha0205 used 183 s of CPU on an Ardougne-to-Varrock leg and never moved ("walk to 2897,3428,0: no effect in 100 ticks"); Masterbaiter failed the same leg.
**Conditions:** rev 289 LostCity engine, `clientRoutefinder: true`, server queue of 25 client waypoints (`PathingEntity.ts:42`), client clicks capped to the loaded 104x104 area.
**Evidence:** `.practice/swarm-logs/mmtha0205.log`; practice proof `.practice/far-walk/out.log` (walkPath route: no CPU stall; the client rejects the first 8-tile click with "RangeError: Out of bounds access" from a fresh spawn at 2617,3300).

| Source | Local consumer | Decision | Why |
|---|---|---|---|
| rs2b2t/rs2b0t `ae56ccc9` (MIT; rsmod files ISC) `src/bot/event/webwalk/geometry/localReach.ts`, `followMath.ts` `selectClickTarget`, `arrival.ts`, `NavWorker.ts` | `packages/core/src/reach.ts`, `walk.ts` `walkPath`, `route-worker.ts`, `route-plan.ts` | **Adapted** | Same engine family and revision. `reach.ts` copies the scene search on the client's own collision flags; `walkPath` clicks the furthest reachable tile within 20 and opens a closed door on the path before it counts a near goal as arrival; route planning runs in a worker with its own pathfinder. Our `world.ts` route search stays: it settles transports, travel and danger. |
| Skretzo/shortest-path `142e73e` (BSD-2) | `knowledge/transports.json` schema, `world.ts` | **Adapt ideas** | Transport fields (consumable, wilderness level, duration, any-origin teleports); connectivity components to refuse impossible legs without search; closest-node fallback. |
| chsami/Microbot `2c802e4` (BSD-2) `Rs2Walker`, `Rs2WalkerStallPolicy`, `LiveRouteValidator` | `walkPath` | **Adapt ideas** | Fixed interim target until within 5 tiles; stall by last tile change; live check of the next steps; stored blocked edges. |
| DaxWalker client (Apache-2.0) | `walkPath` | **Adapt ideas** | Per-step classification: walk, blocked (door), jump (transport). |
| UberMouse/rs-sdk `21210b63` (MIT) `world.json` | `knowledge/` | **Reuse data** | 869 gates, 816 crossings, 1,015 connectors; baseline Lumbridge to Varrock West 133 ticks. |
| RSBot (GPL-3), rune.fast and rs-sdk-fleet (no license) | none | **Reject code** | License. |

**Acceptance check:** a route test set run live: Ardougne to Varrock West, Lumbridge to Varrock West (133-tick baseline), Draynor to Catherby, each with ticks, clicks, re-plans and no CPU stall over 1 s.

**Claim:** "RangeError: Out of bounds access" on walk clicks follows a long route search on the bot's own thread; planned in the worker, no click is refused.
**Conditions:** practice server, tick 150 ms, empty leg cache; route search 60-190 s cold.
**Evidence:** `.practice/far-walk/proof.ts` Draynor 3093,3244 to Catherby 2809,3440 (combat 70): on-thread search, 3 clicks refused at the start tile; worker search, ok, 259 walk ticks after a 503-tick plan wait. Six more routes and `.practice/far-walk/door-proof.ts` pass on the worker build (MEASURED practice, 1 run each).
**Gap:** the cause inside the client is not traced (likely its packet buffers while the thread is blocked). A cold plan still costs up to about 1,300 ticks of waiting; the leg cache (`.practice/cache/route-legs-v3.sqlite`) removes the repeated measurements.

**Claim:** a saved walk length is keyed by the shut doors and closed danger tiles that can change it (`packages/core/src/world/leg-key.ts`), so a second account with other doors reuses the first account's legs away from those doors. On the slow live trip of a strong account, Ardougne North 2618,3332 to Varrock West 3185,3436, the second account's search after the first account's search takes 34.7 to 35.0 s where it took 49.5 to 50.0 s (account `keyed`: three doors near Varrock West open), and 36.9 to 37.5 s where it took 44.3 to 44.6 s (account `skilled`: skill doors and agility). A search on an empty store takes the same time (38.1 to 42.6 s against 38.3 to 43.0 s); a search on its own filled store takes about 30 ms more (1.50 to 1.53 s against 1.47 to 1.50 s).
**Conditions:** GitHub Actions standard runner, `bun scripts/measure/route-leg-share.ts --case cold|warm|second --second keyed|skilled --runs 3 --ab claude/route-leg-share-base`: each side (master `e7fa972bbf` before, the key change after) is a fresh worktree on one runner, and the sides take turns; each search runs in its own process on its own store. Account `first`: 99 Hitpoints, 60 coins.
**Evidence:** runs 45874347128 (cold), 45874350904 (warm), 45874355222 (keyed) and 45874359310 (skilled) of the CI workflow. The `keyed` search measures 7,945 legs where it measured 14,977, and the `skilled` search 9,230 where it measured 14,633; all 12 second searches give the plan of an empty-store search of the same account. `route-key-parity` (run 45874363205): 9 trips, 0 different.
**Gap:** a leg whose region holds a changed door is measured again, and the three doors of `keyed` are near the goal, where the backward half of the search measures its legs. A leg with no exact end (2,596 nulls in the `keyed` search) is keyed by the whole 2048x2048 findLongPath grid round its start, so a changed door or danger tile anywhere in that grid measures it again. Not measured on the live store.

**Claim:** the worker-planned walker takes an 11 HP account from Ardougne to the Grand Exchange alive, by boat round White Wolf Mountain.
**Conditions:** live server, Pocketpython (combat 5, 11 HP, coins in pack and bank), `packages/workers/src/logistics/walk.ts Pocketpython 3165 3487`, partly warmed leg cache.
**Evidence:** `.practice/swarm-logs/Pocketpython.log`: Ardougne bank 2654,3283 -> Barnaby boat -> Karamja -> Customs boat -> Port Sarim -> Grand Exchange 3165,3487; `RESULT ok walk-to {"ok":true,"ticks":511}`; LEDGER move=332 idle=149, longest idle 115 ticks at the start (planning); HP low 9 on Karamja; logout confirmed (MEASURED live, 1 run).
**Gap:** one live run; the 2 HP of damage on Karamja is not attributed.

## Host route service

**Claim:** one route service for each checkout (`packages/core/src/route-service.ts`) keeps trip plans out of each bot process. A bot process that plans by the service holds no route worker and no map labels (`rsPathLength` `lazyLabels`). Its private memory stays at 322 MB offline after its first local path search. With its own worker, each plan takes it to 757-878 MB until the worker stops 30 s after the last plan. Plans by a warm service are faster than plans by a worker that starts again.

**Conditions:** Windows, offline (no login), snapshot and area labels restored, warm leg cache, `bun scripts/measure/solo-route-memory.ts` with `ROUTE_SERVICE=0` (own worker) and `ROUTE_SERVICE=1` (service), 3 runs each. Live swarm workers (`SWARM_LEASE_HOLDER`) use the service unless `ROUTE_SERVICE=0`. The first plan that finds no service starts one (detached, through a launcher that exits), and the service stops after 15 minutes with no request or when the checkout moves to another commit.

| Plan (ms) | own worker | service |
|---|---|---|
| Lumbridge to Varrock, first plan | 898, 851, 901 | 313, 315, 287 |
| Lumbridge to Catherby | 1,876, 1,649, 1,878 | 801, 705, 628 |
| Lumbridge to Varrock again | 200, 182, 226 | 168, 135, 171 |

The service with two workers held 618 MB private after these plans: one copy for every bot process of the checkout.

**Evidence:** `scripts/measure/solo-route-memory.ts` (private bytes by `scripts/measure/private-bytes.ts`), `packages/core/test/route-service.test.ts`.

**Gap:** the main-thread grid (about 130 MB: the wasm snapshot restore at the first local path search) stays in each bot process. The local walk legs (`walk/session.ts` `plan`), the door policy on `sdk.findPath`, the harm checks and NPC reach read it synchronously. Lightweight JSON readers (`loadTransports`, `loadTravel`, `packages/core/src/altar-catalog.ts`) supply travel and altar metadata without instantiating the `405 MB` main-thread `world.navigationGraph()`, and `tryShortSinglePlaneBypass` (`packages/core/src/walk/goto.ts`) routes short single-plane legs via local client BFS or off-thread `walk-plan` RPC under tight detour bounds when `!acct.avoidHarm` alongside the `ROUTE_HARM_REFUSAL_TTL_MS` negative cache. No live solo process was measured with the service.

### Plans longer than 30 s

**Claim:** `Bun.serve` closes a connection that gets no byte for 30 s, with `idleTimeout` 0 or 255. The service answers each plan with a stream that sends a space every 10 s until the plan is there (`planResponse`), so a cold plan of any length reaches the bot. A plan that the service dropped went to the bot's own route worker: the whole search again and about 700 MB more in that process. The route prewarm plans through the service, not in a route world of its own.

**Conditions:** Bun 1.4.5, Windows. A test server that answers after 40 s: curl `(52) Empty reply from server` at 30,140 ms, Bun `fetch` `ECONNRESET` at 30,124 ms with `idleTimeout: 0` and at 30,103 ms with 255. The streamed answer arrives at 40,102 ms. A cold plan by the live-code service failed at 29,995 ms. A 150 s prewarm by the changed service planned 5 walks, one of 87,512 ms, with no `ROUTE_SERVICE_SKIP` line. The prewarm process peaked at 149 MB private. The live prewarm with its own route world held 2,462 MB.

**Evidence:** scratchpad server tests (not committed), `.practice/prewarm-test.log` of the test worktree, `packages/core/test/route-service.test.ts`.

**Gap:** the prewarm holds one of the two service workers for its budget (20 minutes at most), so two bot plans at once can wait for each other in that time.

## Offline fleet reachability

The collision-component audit covers 9,549 distinct preset, seller, spawn and fixed-script tiles from Lumbridge and 11 banks for weak (10 HP, 30 coins) and strong (70 melee/HP, 20,000 coins) profiles. It checks 229,176 directed source/target/profile cases. Source hashes, every result and masked area/fare/danger/door observations are retained in `route-audit.json.gz`; `route-audit-summary.json` gives totals. These are offline reachability results, not game progress or shortest route times. Quest flags, items and unlocks are empty in both profiles.

Source `components.ts`, native collision and the normalized `world.ts` portal graph -> `tools/route-audit.ts` -> reuse collision labels, adapt to bidirectional regions plus directed boundary edges -> one-way-door and fare-budget regressions. Fare budgets accumulate across boats. A final danger tile is probed only as an endpoint; intrinsic collision stays closed.

The chicken pen at 3197,3353 is unreachable from Lumbridge for both profiles. A live feather worker stopped outside at 3196,3351 and produced nothing. `gather-feathers.ts` requires an observed exact spawn-tile arrival after world navigation; an SDK success outside the fence cannot admit the job. The worker also allows a bounded combat settlement before logout. Lumbridge, south-Falador and Draynor pens have useful cloud feather runs; the Varrock pen has no useful run. The live run logs remain in the cloud task's `.practice/cloud-handoff/` and swarm logs; they are distinct from the compressed offline report.

## Planner reach rule

**Claim:** one route query between the east side (Draynor, Taverley) and Kandarin does not end inside 30 s on an empty leg cache, for a strong or a weak account, with or without the ferry fare in the pack. A query inside one region ends in 0.6 to 7 s. The planner checks up to 53 placed templates for each account in a pass, so it asks no route query: `wayCost` in `packages/planner/src/autopilot.ts` uses the region boxes of the walker's ferry rule (`walkWithFerryFallback` in `packages/workers/src/logistics/walk.ts`).
**Conditions:** `createWorld().route` with a 30 s deadline, one process, empty leg cache; the skills of Abracadickra (combat 36, 54 Hitpoints) and Billionaire (combat 3, 10 Hitpoints) from their status files, and two made accounts with 20 and 30 in each melee skill and Hitpoints.
**Evidence:** `.practice/planner-reach/route.ts` and `route.log`: 8 of 8 queries between the regions end with `budget` (Draynor to the knight spots 2582,3297 and 2652,3318, Draynor to the flax field, Seers' Village bank to Varrock West); Taverley to Catherby for the strong account is a walk of cost 204 in 1.4 s; the weak account with no coins walks Draynor to Varrock West, and Seers' Village, Catherby, the battlefield and Yanille to the Ardougne north bank. World load: 24 s and 1.3 GB.
**Gap:** one run for each query. The 8 `budget` results do not say if a route exists. A live walk of a strong account from Draynor over the mountain to a place in Kandarin is not run here; the practice walk above (Draynor to Catherby, combat 70) is the nearest result.

**Claim:** the Karamja box of the reach rule (`onKaramja`) holds 26,315 of the 26,625 tiles of the island's connected ground and no tile of the mainland's ground. The walker's east box holds 1,529 tiles of Karamja (Musa Point) and its Kandarin box holds 15,610 (Brimhaven and the west of the island), so the planner tests Karamja first.
**Conditions:** level 0, the collision areas of `rsPathLength().areaOf`.
**Evidence:** `.practice/planner-reach/areas.ts`, `areas2.ts` and their logs.
**Gap:** the 310 tiles outside the box are the east part of Brimhaven's north shore (x from 2813, z from 3196); an account there counts as Kandarin.

Source `tools/route-audit-components.ts` `reachableComponents` (collision areas joined by portals with fares) -> the planner's reach rule -> reject for the planner pass -> it needs the collision map in the planner process (24 s and 1.3 GB), and the walker asks for the fare before it plans, for every account, so the walker's rule decides and not the graph.

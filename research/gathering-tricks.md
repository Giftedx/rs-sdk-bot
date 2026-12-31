# Gathering tricks: flinch 2-tick, delayed-click 3-tick and contested respawns

This file checks two tricks from `research/tick-tricks-web.md` (sections 1.2 and 1.3) in the rev 289 code, and
measures them on the local practice server (150 ms tick, presets). The last section gives the take timing for a
contested respawn. Paths start at
`vendor/rs-sdk/server/content/scripts/` unless they start with `engine/` (`vendor/rs-sdk/server/engine/src/`).

All rates are XP per tick at 25x, from `RESULT` lines of `scripts/measure/*.ts`. Each run is a fresh preset
account. A preset run is not a fresh-account run and not a live run.

## Verdicts

| Trick | Verdict | Measured XP/tick (trick vs baseline) | Evidence |
|---|---|---|---|
| (b) Delayed-click 3-tick fishing (knife at T, spot click at T+2) on lobster and harpoon spots | **WORKS** | Lobster from 70: 228.8 / 143.5 / 35.7 / 153.5 / 108.0 vs 101.3 / 89.6 / 101.3 (mean 133.9 vs 97.4, +37%; the 2 runs with clean timing 191.2, +96%). Harpoon at Catherby from 80: 193.8 / 164.3 / 103.6 vs 59.1 / 56.5 / 63.7 (mean 153.9 vs 59.8, +157%). Harpoon from 55: 133.7 / 193.5 / 178.9 vs 74.6 / 84.3 / 60.5 (mean 168.7 vs 73.1, +131%). Lobster from 40: 145.0 / 169.9 / 98.3 vs 101.3 / 74.6 / 74.6 | MEASURED practice |
| (b) Same-tick knife + click on a lobster spot (the fly-fishing method) | **FAILS** | 0 XP in 152 ticks, 49 cycles | MEASURED practice (1 run) + CODE-READ |
| (a) Flinch 2-tick (two attackers, rapid shortbow, no ammo) | **FAILS on this server for every gathering board** | Not reachable: no place has two 4-tick attackers next to a resource. Aggressive ones do not exist there, and the two rats near the south Falador oaks cannot leave their pen (see below). One-attacker flinch at Barbarian Village oaks: 53.1 / 0.0 / 59.4 vs knife 3-tick 62.1 / 64.1 / 62.1 (same oak, same preset) | CODE-READ + MEASURED practice |

## (b) Delayed-click 3-tick: code

- The visible spot op runs the "attempt" label. With `%action_delay < map_clock` it sets clock + 4 (lobster,
  `skill_fishing/scripts/fishing_spots/rarefish.rs2:60-63`) or clock + 5 (harpoon, `rarefish.rs2:164-167`; shark,
  `memberfish.rs2:30-33`). With `%action_delay = map_clock` it rolls at once and does not re-op
  (`rarefish.rs2:70-73`, `:173-179`; `memberfish.rs2:40-43`; net/bait `saltfish.rs2:47-50`). No branch exists for
  clock + 2, so the same-tick knife click does nothing on these spots.
- Knife on a log + "Make 1" sets `%action_delay = map_clock + 2` when it is in the past, and queues the cut as a weak
  queue (`skill_fletching/scripts/cut_logs.rs2:83-86`). A spot click or a modal close clears the weak queue
  (`engine/engine/entity/Player.ts:817-819` closeModal; `engine/network/game/client/handler/CloseModalHandler.ts`).
- `fish_roll` has no delay (`skill_fishing/scripts/fishing.rs2:40-73`).
- Fly fishing is different: its attempt label at `= map_clock` only re-ops to the hidden op 4 and does not roll
  (`freshfish.rs2:37-52`). That is why fly fishing uses the same-tick knife click (tricks-plan.md) and not this method.

Cycle: tick T knife + Make 1 (2 inputs); T+1 drop one fish (or close the modal); T+2 click the spot (it rolls); T+3
the next knife. 3 ticks per roll, against 5 (lobster) or 6 (harpoon) for the best plain clicking.

## (b) Delayed-click 3-tick: measurements

`scripts/measure/fish-delayed.ts`, 600-tick runs. "normal" = the best plain clicking: one spot click every 5 ticks
(cage) or 6 ticks (harpoon), so each click lands 1 tick after the roll. A click also closes a level-up dialog.

| Preset (start level) | Mode | Runs: XP/tick (ticks, catches, logs left of 15) |
|---|---|---|
| `lobster_delayed_40` (Musa Point, 40) | normal | 101.3 (600, 27), 74.6 (603, 20), 74.6 (603, 20) |
| `lobster_delayed_40` | delayed | 145.0 (543, 35, 0 of 5), 169.9 (331, 25, 0 of 15), 98.3 (412, 18, 0 of 15) |
| `lobster_delayed_70` (Musa Point, 70) | normal | 101.3 (600, 27), 89.6 (603, 24), 101.3 (600, 27) |
| `lobster_delayed_70` | delayed | 228.8 (600, 61, 15), 143.5 (392, 25, 0), 35.7 (126, 2, 0), 153.5 (601, 41, 15), 108.0 (375, 18, 0) |
| `harpoon_delayed_55` (Musa Point, 55) | normal | 74.6 (603, 21), 84.3 (605, 22), 60.5 (603, 16) |
| `harpoon_delayed_55` | delayed | 133.7 (602, 36, 15), 193.5 (602, 53, 15), 178.9 (601, 48, 15) |
| `shark_delayed_80` (Catherby, 80) | normal | 59.1 (605, 13), 56.5 (602, 14), 63.7 (604, 15) |
| `shark_delayed_80` | delayed | 193.8 (601, 52, 14), 164.3 (601, 41, 15), 103.6 (601, 25, 13) |
| `fly_3tick_70` (Lumbridge river, 70), `fish-3tick.ts 3tick`, baseline | 3tick | 186.4 (605), 184.8 (602), 176.3 (600) |

The Catherby "Harpoon" option matches both the rarefish (tuna, swordfish) and the memberfish (shark) spots, and the
script took the nearest, so these runs mix tuna, swordfish and shark (116,500 XP from 52 catches is not 52 sharks).

Quoted lines (examples):
`RESULT ok mode=delayed opt=^cage$ gap=2 xp0=133230 gained=137250 ticks=600 perTick=228.8 cycles=200 catches=61 drops=61 logs=15 lvl=80`;
`RESULT ok mode=normal opt=^cage$ gap=2 xp0=133230 gained=60750 ticks=600 perTick=101.3 cycles=120 catches=27 drops=19 logs=15 lvl=75`;
`RESULT ok mode=delayed opt=^harpoon$ gap=2 xp0=46534 gained=116500 ticks=602 perTick=193.5 cycles=199 catches=53 drops=53 logs=15 lvl=72`;
`RESULT fail mode=same opt=^cage$ gap=2 xp0=15789 gained=0 ticks=152 perTick=0.0 cycles=49 catches=0 lvl=40`.

**Timing is the risk.** The method needs the 2 knife inputs in one tick and the click exactly 2 ticks later. When the
practice host was loaded (12-17 bots, 1.5-4 GB free RAM, `.practice/monitor.json`), the burst split across ticks: the
spot saw clock + 1, did not roll, and the fletch queue ran and used a log. A used log is the marker of a missed cycle.
Every run that kept all 15 logs scored 133-229 XP/tick; runs that used all logs scored 36-170 and stopped early when
the logs ran out. Live, 10 of 3,559 beats were late or not seen ([live timing](skill-rows-measured.md#live-timing-of-the-3-tick-beats)).

Note: the normal runs repeat exact totals (60,750 three times, 45,000 three times), so the practice RNG appears to
repeat for identical input timing. The delayed runs differ because their timing differs.

## (a) Flinch 2-tick: code

What works in code:
- An NPC melee swing, hit or miss, queues `playerhit_n_retaliate` with delay 0 (`skill_combat/scripts/npc/npc_combat_melee.rs2:28-48`).
  NPCs run before players (`engine/engine/World.ts:414,425`), and a delay-0 queue runs that tick
  (`engine/engine/entity/Player.ts` processQueue: `delay <= 0`).
- With auto-retaliate on, the queue sets `%action_delay = map_clock + attackrate/2 - 1` on rapid
  (`skill_combat/scripts/player/auto_retaliate.rs2:9-22`). The shortbow has the default attackrate 4
  (`skill_combat/configs/combat.param:76-78`), so the delay is clock + 1. A resource click on the next tick rolls at once
  (woodcutting `skill_woodcutting/scripts/woodcut.rs2:55, 97`; mining `skill_mining/scripts/mining.rs2:76-86`; lobster/harpoon/shark
  attempt labels as above; fly fishing only through the hidden op 4).

What stops it:
1. **busy2.** The flinch runs only when `busy2 = false` (`auto_retaliate.rs2:7`), and busy2 is
   `hasInteraction() || hasWaypoints()` (`engine/engine/script/handlers/PlayerOps.ts:956-958`). Woodcutting and mining re-op
   after every roll (`woodcut.rs2:101, 160`; `mining.rs2:86, 124`), so the bot must send a clear input (an item-on-item
   with no script, for example pot on bucket) on every hit tick. That is one extra input per hit, and it works.
2. **Single-way combat.** Outside a multiway zone, a second NPC cannot attack a player who fought another NPC in the
   last 8 ticks (`skill_combat/scripts/npc/npc_combat.rs2:382-390`). Two attackers need `maps/multiway.csv`.
3. **No usable attackers.** A scan of every gathering resource in a multiway zone
   (one-off scan, not committed: map locs through `packages/knowledge/src/jm2.ts`, `knowledge/npcs.json` spawns,
   `.npc` configs, `maps/multiway.csv` 8x8 zones) finds:
   - No runite, lobster, harpoon or shark spot in any multiway zone except two Ape Atoll memberfish spots (2694,2706 and
     2780,2741). No runite rock is in a multiway zone, so Lava Maze runite cannot use two attackers.
   - The only aggressive attackers with attackrate 4 in multiway zones are on Ape Atoll (jungle snakes, spiders,
     scorpions: `quests/quest_mm/configs/quest_mm.npc:1650-1663`, huntrange 1) and inactive rock crabs. Huntrange 1 means
     they attack only a player next to their spawn. In practice at the 2780,2741 spot nothing attacked in 300 ticks:
     `RESULT fail mode=flinch res=fish ... attackers=0 hitTicks=0 ... prayer=19/99 lvl=80` (Protect from Melee drained
     80 prayer points in that time). Ape Atoll also needs Monkey Madness.
   - Multiway oaks, willows, a Falador yew (2996,3311), coal and the Barbarian Village fly spots have only
     non-aggressive NPCs nearby (the south Falador rats and imps are item 4). Barbarians have attackrate 5 (`_unpack/225/all.npc:446`), jail guards 5
     (`areas/area_draynor/configs/draynor.npc:183`), goblins and barbarian women 6. Non-aggressive NPCs stop
     attacking after the bot stops fighting back.

4. **The two rats near the south Falador oaks cannot reach a multiway tile.** The rats suit the method: attackrate 4 (the
   default), max hit 0 (`strengthbonus,-53`, `_unpack/225/all.npc:1197`), and one Strength 1 punch leaves a 2-hitpoint rat
   alive. The method still fails on position:
   - The rats spawn at 3015,3295 and 3019,3296 in a closed 82-tile area (x 3014-3020, z 3282-3296, collision flood with the
     doors shut). The oaks are in the multiway zone x <= 3007, z >= 3304 (`maps/multiway.csv`, "falador"; the zone at
     x >= 3008 is commented out).
   - With every door open, the rats still reach 0 multiway tiles. Maxrange is wanderrange 15 + 2 (`NpcType.ts:119-120`), and
     an NPC step must stay within it (`Npc.ts:812`). Inside that limit the rats reach 415 and 523 tiles, west to x 3014 only:
     their only way out is north through the cow field gate at 3031,3313, and the fence x = 3021 keeps them east of it.
   - The pen is single-way, so two rats cannot both attack there (`npc_combat.rs2:382-390`).
   - Practice pilot from the road north of the pen: 10 punch tries, every one `cant_reach` with `no route`, rats seen only at
     z 3291-3296: `RESULT fail mode=flinch ... attackers=0 hitTicks=0 clicks=0 ...`
     (`.practice/flinch-rats/pilot-open-tile.log`, reach counts in `rat-reach.txt`). The doors-open limit is CODE-READ plus the
     flood; a lure through the doors was not run. Lost City Labs and rs2b0t issue 160 describe another server.
   - Imps spawn beside the oaks (3009,3307) and have the default attackrate, but their timer clears their mode every 50-200
     ticks (`npc/scripts/imp.rs2:1-7`), so each imp stops attacking and needs a new punch. Not measured.

Measured one-attacker flinch, `scripts/measure/flinch.ts`, preset `flinch_oak_15` (Barbarian Village oak, Woodcutting 15,
steel axe, HP 40, Defence 20), 300 ticks:
- `RESULT ok mode=flinch xp0=1860 gained=15937 ticks=300 perTick=53.1 setupTicks=111 phaseTries=6 hitTicks=60 clicks=55 clears=232 drops=12 eats=0 dmgTaken=25 hp=19/40 oaks=11 lvl=41`
- `RESULT fail mode=flinch xp0=1860 gained=0 ticks=300 perTick=0.0 setupTicks=128 phaseTries=8 period=4 attackers=2 hitTicks=0 clicks=0 clears=299 ... dmgTaken=1 hp=40/40 oaks=0 lvl=15` (both barbarians stopped attacking)
- `RESULT ok mode=flinch xp0=1860 gained=17812 ticks=300 perTick=59.4 setupTicks=49 phaseTries=1 period=5 attackers=2 hitTicks=80 clicks=52 clears=232 drops=11 eats=4 dmgTaken=41 hp=18/40 oaks=13 lvl=42`

In every run only one barbarian kept attacking, every 5 ticks, so the bot rolled every 5 ticks: the click on hit
tick + 1 rolled (clicks about equal to hit ticks). Cost: 25-41 HP lost per 300 ticks, 4 lobsters, 49-128 setup ticks.
Knife 3-tick on the same oak and preset (`wc-3tick.ts 3tick`): 62.1 / 64.1 / 62.1 XP/tick (`RESULT ok mode=3tick xp0=1860 gained=17812 ticks=278 perTick=64.1 cycles=68 ...`). One-attacker flinch is slower than the knife (5 ticks per roll
against 3) and costs food. Verdict: the flinch alone FAILS for every board. One attacker and the knife together give 2 rolls in 5 ticks and beat the knife: [the Woodcutting run](aio-bench.md#the-swings-of-a-guard-and-a-knight-on-the-draynor-trees). The two-rat form cannot start here, so no two-rat rate exists to compare with the knife.

## Best method per gathering board

Ticks to 99 are banded estimates from measured rates (`xpForLevel` from `packages/planner/src/curve.ts`). They are
ESTIMATE built on MEASURED practice rates, not a fresh-account run.

| Board | #1 (ticks) | Best measured method | Measured XP/tick | Ticks to 99 (floor / realistic) | Wins? |
|---|---|---|---|---|---|
| Fishing | 3,425 | Fly 3-tick 20-40; delayed lobster 40-55; delayed harpoon 55-70; 70-99 fly 3-tick (182.5) or delayed lobster (191.2 with clean timing) | 121.4 / 137.7 / 168.7 / 182.5 (means) | 4,532 / 5,614 | **No**. 70-99 alone is 865,228 XP: 3,782 ticks even at the best run (228.8). #1 averages 291 XP/tick from level 1 |
| Woodcutting | 2,848 | Knife and the swings of one 5-tick attacker (2.5 ticks a roll), oaks to 42, then willows | the whole board run takes 2,698 ticks (mean of 12 seeds) | 2,698 (practice) | Yes in practice, by 5%; [evidence](aio-bench.md#the-swings-of-a-guard-and-a-knight-on-the-draynor-trees) |
| Mining | 3,964 | Power-mine iron, rune pickaxe (unchanged); flinch FAILS (no aggressive 4-tick attacker in a multiway zone near ore); delayed-click does not apply (a rune pickaxe already rolls every 3 ticks on fails, `mining.rs2:118-124`) | 97 (board-ranking-honest.md) | unchanged | No (board-ranking-honest.md) |
| Thieving | 2,935 | not a gathering roll; no change | - | - | - |
| Lava Maze Runite | counts ores | Flinch FAILS: no runite rock in a multiway zone, so one attacker at most; one 4-tick attacker gives a roll every 4 ticks, slower than the rune pickaxe's 3 | - | - | no change |

Banded calculation (`xpForLevel`): 1-20 at 100 (assumed) = 31; 20-40 at 121.4 = 104; 40-55 at 137.7 = 223; 55-70 at
168.7 = 514; 70-99 at 182.5 = 4,741; total 5,614. With the best run per band (139.9 / 169.9 / 193.5 / 228.8): 4,532.

**Best fishing method at Fishing 67+ (MEASURED practice).** Fly 3-tick gives 182.5 XP/tick (186.4 / 184.8 / 176.3) but
needs feathers. Delayed-click 3-tick lobster or harpoon needs no bait: a knife, logs and a pot or harpoon. It gave
191.2 with clean timing (228.8, 153.5) and 133.9 over all 5 lobster runs; harpoon from 55 gave 168.7 (3 of 3 runs clean).
For a bot that loses ticks to feather trips, delayed harpoon or lobster at Musa Point is the best measured
alternative, if its inputs land on time (check: logs stay constant).

## What a script needs for delayed-click 3-tick fishing

- Inventory: knife, lobster pot or harpoon, 2+ logs (a log is used only on a missed cycle; carry 10-15 as a buffer),
  free slots. No bank: drop one fish on tick T+1 of each cycle.
- Stand next to the spot before the cycle starts. Re-find the spot index each cycle (spots move).
- Per cycle with `s.direct` (`packages/core/src/inprocess.ts`): T `useItemOnItem(knife, log)` and
  `clickComponent(skill_multi3:make1_a)`; T+1 `dropItem(fish)` and `closeModal`; T+2 `interactNpc(spot, visible op)`.
- Count logs as a health check. If logs drop, the inputs are splitting across ticks: cut load or stop.
- Send a close-modal request in tick T+1 of each cycle. A level-up in the roll of the last cycle opens the levelup
  chat box (`levelup.rs2` `if_openchat`, `p_pausebutton`) in the queue pass of tick T, after the inputs of T. The open
  box stops the spot interaction (engine trace `.practice/fish-cut/trace-old`, tick 60: `access=false` at T, T+1 and
  T+2, no roll). A close in T+1 closes it in the queue pass of T+1 (`Player.ts` `processQueues`), before the
  interaction. A close in T runs before the box opens, and the knife and the spot click do not close it.
- The engine reads at most 5 user inputs from a player in one tick (`ClientGameProtCategory` `USER_EVENT`); a sixth
  waits for the next tick. Drop, knife, Make 1, click and close are 5.

## The knife reset in the staged fishing library

`packages/workers/src/gather/fishing.ts` `runStagedFishing` with `knife: {make1, drop}` (env `FISH_KNIFE=1`, `FISH_DROP=1`;
the helper is `packages/workers/src/gather/knife-reset.ts`). `FISH_KNIFE_RESET` gives each method its cycle from its attempt label:
`same` (fly, river bait, lava: drop, knife, Make 1, click and a close in tick T, a close in T+1, roll in T+2) or `delayed` (net, sea
bait, cage, harpoon, karambwanji, big net: knife in T, drop and close in T+1, click in T+2). Karambwan has none (it
waits `p_delay(5)`, `fishing_spots/tbwt.rs2:123`). The worker never clicks the spot without a cut, walks to a tile
beside the spot (not a corner), and looks for a spot within 15 tiles. The protected-kit check stops the batch if a log
is cut. `microbot-b-fishing.test.ts` checks the family of each method against the server label.

Claim: the knife reset gives one roll each 3.0-3.1 ticks at the Lumbridge river and at Catherby. Conditions: bench
`extra:fishing-lumbridge-fly-knife` (Fishing 78, 60 catches, one dropped in each cycle) and
`extra:fishing-catherby-cage-knife` (Fishing 70, 30 lobsters), lockstep seeds 7/8/9. Evidence (FISH_RATE, from the
first catch to the last; RESULT `attempts` is the cycles):

| Case | Seed 7 | Seed 8 | Seed 9 |
|---|---|---|---|
| fly knife: ticks per catch, XP per tick, cycles in run ticks | 4.68, 308.9, 94 in 286 | 4.27, 328.4, 85 in 263 | 4.12, 352.9, 82 in 251 |
| fly default batch (`extra:fishing-lumbridge-fly-plain`, 20 catches) | 24.95, 62.8 | fails: the spot moves 10 tiles off, past radius 8 | 20.26, 70.8 |
| cage knife: ticks per catch, XP per tick, cycles in run ticks | 11.79, 190.8, 117 in 358 | 14.07, 159.9, 148 in 452 | 16.41, 137.1, 158 in 483 |

The default batch clicks once and waits up to 40 ticks for each catch; its LEDGER shows a dialog open for 347 of 497
ticks at seed 7 (cause not traced). The engine trace of the cage knife run at seed 9 (`BENCH_FRESH=1 BENCH_TRACE`,
`.practice/fish-knife/trace`) has the knife and Make 1 in T, the close or drop in T+1 and the click in T+2 for each
cycle, and 156 of 157 clicks ran (one refused at t=446, a spot about to move). Catches per cycle against
`stat_random` (`engine/engine/script/handlers/PlayerOps.ts:591-600`; trout 32/192, salmon 16/96, lobster 6/95 in
`skill_fishing/configs/fishing.struct:25-53`): fly 0.64/0.71/0.73 against 0.73 at Fishing 78; cage 0.26/0.20/0.19
against 0.27 at Fishing 70. The low cage seeds are luck of the lockstep random seed or a cause not found: every
click in the trace ran.

Fishing 74-99 at Lumbridge (822,421 XP, the whole fly step): `extra:fishing-lumbridge-fly-74-99` (`FISH_KNIFE=1 FISH_DROP=1 FISH_UNTIL_LEVEL=99`, 1,000 feathers) takes 2,213, 2,228 and 2,214 ticks at seeds 7, 8, 9 (lockstep, `bun tools/hosted-bench.ts extra:fishing-lumbridge-fly-74-99 --seeds 7,8,9`): 562 to 566 catches in 3.91 to 3.93 ticks each, 370.9 to 373.0 XP a tick, 8 to 14 stands beside a spot that moved (12 to 32 ticks in all, `FISH_STAND`). `FISH_CYCLES` splits the cycles: 698 to 703 steady, 24 after a level-up (16 to 22 catches), 6 to 9 in which the spot moved (no catch). Without the close in T+1 the 24 cycles after a level-up gave no catch at all three seeds, and the run took 2,282, 2,309 and 2,286 ticks. The cage knife case (`delayed`) keeps 358, 452 and 483 ticks with the close in T+1, and its cycles after a level-up still catch 0, 0 and 1 of 5: the cause is not traced. The cycle number below (about 2,000 from 78) holds 3.06 ticks a cycle and no stands; the run adds the stands and the catches that the roll misses. The 150 ms wall-clock engine gives 2,356, 2,305, 2,377.

Fishing 78-99 at Lumbridge (765,957 XP, `packages/planner/src/curve.ts`): with one roll each 3 ticks, `stat_random`
gives 1,957 ticks (652 rolls); at the measured 3.06 ticks a cycle, about 2,000. The record route plans 2,054 and took
2,257. Gap: practice preset runs to Fishing 80, not a live run from 78 to 99; spot moves over 2,000 ticks are in the
3.06 only as far as these runs saw them.

## Fish and cook at the Lumbridge river

**Claim:** Fishing 74 to 99 and Cooking 33 to 99 take about 100 ticks less at the Lumbridge river than at Shilo Village,
and the river needs no quest. The bot fishes trout and salmon with the knife reset. The log of the reset lights a fire
beside the spot, the load cooks on it, and a normal tree beside the fire gives the next log. It drops the cooked fish, and
the last load stays in the pack.
**Conditions:** `FISH_BANK=lumbridge FISH_KNIFE=1 FISH_COOK_99=1 FISH_UNTIL_LEVEL=99`
(`packages/workers/src/gather/fishing.ts` `runLumbridgeFlyCooking`, `river-fire.ts`), a knife, a tinderbox, an axe and 5,000
coins. Gerrant in Port Sarim sells the rod and 598 feathers for 4,376 coins. A fire burns 100 to 199 ticks (`firemaking.rs2`)
and a load cooks in about 65, so each load takes one log. A normal or dead tree
stands within 4 steps of the south and north spots. Each tree gives one log and grows again in 120 to 199 ticks. Bob sells a steel axe for 200 coins. It gives a log in 1.25 rolls and a bronze
axe in 2.4, so the bot buys one while about nine loads or more are left. `FISH_KIT_ONLY=<x>/<z>` only gets the kit and ends. The tile is the next place of the run: the log and the knife come
from the spawns on the way to it. `FISH_KIT_ALSO=<id,...>` takes one of each of these items out of the bank with the kit.
`FISH_FOOD_LOADS=<n>` banks n cooked loads for later rows, late in the row, where no cook burns. A load with 10 trout goes
first, because Tenzing of Death Plateau takes 10.
**Evidence:** ticks of hosted runs 52640624325, 52641524760 and 52642984808, and 52639738689 for the castle (lockstep,
`bun tools/hosted-bench.ts`), at Firemaking 31 and Woodcutting 29:

| Case | What it plays | Seed 7 | Seed 8 | Seed 9 |
|---|---|---|---|---|
| `extra:fish-cook-lumbridge-fire` | the row from the Port Sarim dock, with the shop | 4,125 | 4,127 | 4,130 |
| `extra:fish-cook-shilo-fire` | the row at Shilo Village with the same levels (`FISH_COOK_FIRE=1`, first step) | 4,265 | 4,135 | 4,283 |
| `extra:river-order-plain` | Sea Slug, Imp Catcher and the walk to Bob's shop, without the row | 937 | 934 | 942 |
| `extra:river-order-kit` | the same, the kit bought before Imp Catcher and the row after it | 4,993 | 5,078 | 4,996 |
| `extra:river-order-first` | the same, the row before Imp Catcher | 5,143 | 5,095 | 5,057 |
| `extra:river-order-castle` | the row from the castle kitchen, the kit in the pack | 4,131 | 4,018 | 4,009 |
| `extra:river-stops` | the row with a stop each 1,050 ticks, 6 ticks added for each relog | 4,284 | 4,179 | 4,199 |
| `extra:river-stop-at-fire` | a start at Fishing 96 beside a dead fire, raw and cooked fish in the pack and no log | 947 | 971 | 920 |
| `extra:river-short-shelf` | the kit alone and then the row, while a second account holds the shelf short; 6 ticks added for each of 4 relogs | 4,220 | 4,213 | 4,138 |

One banked load costs 82 to 159 ticks: `extra:fish-cook-lumbridge-food` takes 4,284, 4,209 and 4,241 ticks. The plan row
needs that load. With the last load alone (18 to 22 fish) Regicide has too little food, and Dragon Slayer steals cakes first.
With three banked loads (cut `river-reserve`) the bank holds 33 to 39 fish that heal 9 or more at Dragon Slayer. The row then
steals no cakes in 5 of 5 seeds and takes 1,486 to 1,538 ticks (hosted run 52718212286). A skip rule by the healing of all fish
skips the same step there (1,334 to 1,543 ticks, 52716122013). It pays only for a bank with fewer such fish: 292 to 637 ticks
from the saves of 52685315548 (52713703677 against 52715546956, one run a seed).

`extra:river-order-kit` less `extra:river-order-plain` is the price of the row with the shop and each walk: 4,056, 4,144 and
4,054 ticks. The row fish-3t-shilo with Cooking 1 at its start takes 4,177, 4,204 and 4,199 ticks (hosted probe 52640565877).

The box of a new Woodcutting level opens one tick after the log, and the server holds the light until the box is closed
(`access=false` in the action trace). The bot closes it.

The range of Lumbridge Castle is no rival. It is 71 to 80 steps from the spots, 71 ticks or more there and back at a run for
each of 22 loads. A load of 21 fish takes about 73 ticks at the own fire, the light
and the next log included, and 63 of them are the cooks. The pot at (3232,3238) is 52 to 61 steps away by the bridge.

On the live world a fire serves each player at the same time, and a spot is not used up. Another player can fell the trees.
The spots move between the south and the north, and the bot takes the spot with the shortest way.

Gerrant's shelf holds 1,000 feathers when it is full. One feather comes back each tick and a rod each 100 ticks, and other
players buy there too. The bot buys what the shelf has. It buys a rest of up to 12 feathers in game, one a tick. A larger
rest is a logged-out wait (`wait_offline`), because another look at the shelf costs each open board 12 ticks: the relog, the
login and the shop. An empty shelf asks 12 coins a feather, 7,181 for the kit, so with fewer coins the bot waits until the
shelf is full enough for them. The row itself waits as at a contested resource, for a day at most. A run with `FISH_KIT_ONLY`
waits two times at most, then ends ok with what it has, and the row buys the rest. In `extra:river-short-shelf` a second
account holds the shelf at 300 feathers in the first login and empty in the next three
(`scripts/measure/river-short-shelf.ts`). The kit is complete there after 65, 66 and 72 ticks, the 4 relogs included. A full
shelf gives it from the same tile in 24, 24 and 27. With two accounts in the world the ticks of this case differ between
runs of the same code: run 51769949012 has 65, 60 and 72 up to the kit.
**Gap:** practice only, with no other player at the trees. The row ends with 18 to 22 cooked fish in the pack, and the Shilo Village row banks 266 to 269.

## Contested respawns: the take on the first state

**Claim:** a bot takes a contested respawn (a ground obj such as grapes or snape grass, or a loc such as a rock or a
tree) at the earliest tick only when it sends the take in the tick callback of the first state that shows the thing.
The stock SDK take `bot.pickupItem` waits one tick before its send (`vendor/rs-sdk/sdk/actions.ts:899-900`, "Wait one
tick before picking up"), so its take is processed one tick after the earliest take and loses to a player that reacts
at once. `bot.interactLoc` has no such wait (`actions.ts` `_interactLocOnce`): a loc click after a `waitUntil` on the
loc leaves in the same tick, so the woodcutting and quest-sweep mine and chop steps have no reaction gap.
**Conditions:** the engine cycle (`engine/engine/World.ts:497-570`) runs processClientsIn, processNpcs,
processPlayers, processLogouts, processLogins, processZones, processInfo, processClientsOut. A static obj respawns in
processZones (`engine/entity/Obj.ts:47` World.addObj) and a loc reverts there (`engine/entity/Loc.ts:65`
World.revertLoc), so the respawn of tick T is in tick T's update and the earliest take is processed in T+1. An obj's
delay is its ObjType respawnrate scaled by the player count (`engine/script/handlers/ObjOps.ts` OBJ_TAKEITEM,
`World.ts` scaleByPlayerCount). All tiles of one item share the delay, so the tile taken first is back first. A tie in
T+1 goes to the server's player order, which a script does not control.
**Evidence:** `packages/core/test/respawn-race.test.ts` runs a fake server on this order: the obj respawns in tick 5
and a rival takes it in tick 7. The shared race (`packages/core/src/gather/respawn-race.ts` raceObjTake, called by
stepSpawn in `packages/core/src/gather/execute.ts` and by runGrapes in `packages/workers/src/gather/foraging.ts`)
sends in tick 5's callback and gets the item. With the stock path the send goes out in tick 6 and the gather ends
"gathered 0 of 1". Practice, one run with no rival: `extra:snape-spawns-27` (lockstep, seed 7) banks 27 in 581 ticks
from one source walk (`.practice/respawn-race/bench-snape-seed7.log`). The recorded figure is 609 ticks at seeds 7, 8
and 9 (hosted run 47423361914, an older commit), so the race is not slower; one run is not a speed comparison.
**Gap:** no live run against a real rival. The step to the spawn tile due back soonest (objSpotter, standTile) has
unit proof only: the practice case has no rival and one bot.

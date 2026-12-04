# Crafting board: what it takes (measured on the practice server, 300 ms ticks)

Live #1: `nickgemcut`, 99 in 197 ticks of playtime (research/hiscores-2026-10-22.json).

## Measured
| What | Result |
|---|---|
| Tutorial skip, fresh account | 10 ticks, lands at Lumbridge (3222,3222) |
| Cut 27 uncut dragonstones, chisel, all sent at once | 7 ticks, +92,812 XP (both runs) |
| Helper trades 27 uncut gems to the specialist | 12 specialist ticks (both runs) |
| Draynor bank loop, 3 cycles (open, deposit, withdraw 27, close, cut) | 15, 54, 24 ticks |

## What it means
- Trade-then-cut loop: 19 ticks per 27 gems. Planner (gem ladder from skills.json): 213 ticks to 99, 223 with the
  tutorial. Loses to 197.
- Bank loop: cycle 1 (no deposit) was 15 ticks; the deposit step made cycles 2-3 slow. `bot.depositItem(pattern, -1)`
  appears to deposit slot by slot. With a 10-tick cycle the planner gives 112 + 10 ticks, plus the walk to a bank.
- Next: a one-click deposit-all of one item (bank interface option) and re-measure. If a cycle reaches ~10 ticks, the
  board is winnable with ~50 ticks to spare.
- Lower gems (opal, jade, red topaz) can smash; the ladder needs those amounts plus a margin.

## Bank-loop step timing (5 cycles, same numbers in two runs)
| Step | Cycle 1 | 2 | 3 | 4 | 5 |
|---|---|---|---|---|---|
| open bank (`bot.openBank`) | 3 | 40 | 10 | 10 | 10 |
| deposit / withdraw 27 / close / cut 27 | 0/3/2/7 | 2/3/2/7 | 2/3/2/7 | 2/3/2/7 | 2/3/2/7 |

- Everything but opening the bank is a steady ~14 ticks per cycle.
- The slow opens follow the cycles with many level-ups (each 27 dragonstones is +92,812 XP). A dialog was open after
  cycles 1 and 2. Working theory: level-up dialogs block the bank click and are cleared one by one. `sendCloseModal`
  did not clear it within 5 ticks.
- A direct booth click (`sendInteractLoc` on the nearest "Bank booth" with Use-quickly) never opened the bank in 6
  ticks; every open fell back to `bot.openBank`. Removed.
- Next: find how to clear queued level-up dialogs in one go (or avoid triggering them), then re-measure. Target cycle:
  14 ticks + a 3-tick open = 17, which with the gem ladder is still about the trade loop. The board needs both a fast
  open and fewer cycles (e.g. noted gems withdrawn in bigger effective batches is not possible: 27 per pack).

## Strict solo: Crafting 99 from flax

**Claim:** for one account with no trades, Crafting 99 is fastest from Seers flax, picked and spun into bow strings: 40.1-41.9 Crafting XP a tick. Blue d'hide bodies (the kit bench's 420) need about 296 hides, and a strict account gets one hide a blue dragon kill. Cowhide hard leather is slower than flax. The bow strings also string the Fletching rows' willow longbows, which doubles the Fletching XP of each log.
**Conditions:** hosted lockstep, seeds 7, 8, 9, Crafting 99 or Fletching 85, Agility 99.

| Leg | Ticks (seeds 7, 8, 9) | Ticks per item | Case |
|---|---|---:|---|
| Pick flax at Seers | 364 in 1,523; 336 banked in 1,540 (then failed); 345 in 1,531 | 4.18-4.58 | `skiller:foraging:flax` |
| Spin flax at the Seers wheel | 56 in 267, 267, 267 | 4.77 | `extra:spin-seers-56` |
| String willow longbows at Draynor | 56 in 32, 32, 32 | 0.57 | `extra:string-willow-longbow-56` |
| Hard leather bodies (no delay, `leather.rs2`) | 27 in 16, 16, 16 | 0.59 | `extra:craft-hard-body-27` |
| Cowhides at Ardougne | 5 in 293, 290, 309 | about 58 | `extra:cow-hides-99` |

- Flax: 375 Crafting XP a flax (`spinning.rs2`, 15 x 25), so 375 / (4.18-4.58 + 4.77) = 40.1-41.9 XP a tick.
- Stringing has no delay (`bows.rs2`) and a strung willow longbow gives 1,037.5 Fletching XP (`bows.dbrow`, 415 x 25), the same as the cut.
- Blue d'hide: the Ranged row's blue dragons give one hide a kill at about 164 ticks a kill (`extra:blue-dragon-msb-bronze`), about 10 Crafting XP a tick for the hides beyond those kills.
- Cowhides: the cow worker loots hide, bones and beef from each cow and stops at `MAX_KILLS` 5, so its 5-hide runs are mostly the walk. Even at 40 ticks a cow, hard leather is about 22-25 XP a tick before the Al Kharid tanner (3 coins a hide).
- No shop sells sand, soda ash or molten glass (`knowledge/shops.json`), so glass needs its own gathering.

**Evidence:** hosted runs 47414895209 (flax), 47414363090 (leather, cows) and 47415430184 (stringing). The files are in `.practice/hosted-bench/<run>/`.
**Gap:** the cow worker has no hides-only mode, so a full cowhide rate is not measured. The Fletching row's banked bows reuse the banked-log bench (0.94-0.99 ticks a kept item); the cut, bank and string loop is not one run. Flax seed 8 stopped at `final bank unconfirmed` after its last pick.

# Strict solo Smithing 99 and Magic 99

This topic prices the Smithing and Magic methods of a strict solo Ironman on the LostCity rev 289 server at 25x XP.
A strict account trades with nobody and uses no helper account. It gets items only from shops, ground spawns and its
own gathering. The planner rows are `magic-66-bolt`, `smith-magic-varrock` and `magic-cleanup` in
`packages/planner/src/ironman-boards.json`.

All bench figures come from hosted lockstep runs at seeds 7, 8 and 9 (`bun tools/hosted-bench.ts`). A bench starts from
a preset with the row's start levels. A preset is not a strict chain from a new account.

## Supply facts

**Claim:** a strict account can buy nature runes only at the Magic Guild in Yanille or the Mage Arena. The guild door
asks Magic 66. **Conditions:** `knowledge/shops.json`: `magicguildshop` stocks 1,000 nature, law, death, chaos and blood
runes, and 2 staffs of fire; `magearena_runeshop` stocks 250 nature and 20 cosmic runes behind Kolodion; Aubury
(`runeshop`) and Betty (`magicshop`) sell no nature rune. `areas/area_yanille/scripts` refuses the guild door below
Magic 66 (`stat(magic) < 66`). **Evidence:** `vendor/rs-sdk/server/content/scripts/areas/area_yanille/configs/magic_guild/magic_guild.inv`,
`magic_guild.npc` (sell 1000, delta 10). **Gap:** none for the price. The owner reports that other bot farms empty the
rune shops constantly, so the strict route plans no shop rune ('Without shop runes', below).

**Claim:** the k-th nature rune bought from a full guild shelf costs 20 + 0.2k coins, at most 120. The planner prices
each row's runes on this curve at the row's place in the schedule (`coins.shelf`, shared by `smith-magic-varrock` and
`magic-cleanup`), so a new order cannot leave a stale coin count. **Conditions:** `shop.rs2` `calc_shop_value`: price = cost x max(100, sell - clamp((stock
- base) x delta, -5000, 1000)) / 1000; `runes.obj` naturerune cost 20. A rune comes back each 300 ticks. **Evidence:**
the formula; a practice trip bought 585 runes for 44,950 coins (`research/combat-measure.md`, 'From Magic 66 the
Magic Guild's shelf'). **Gap:** none.

**Claim:** the whole shopping trip of the smithing row takes 610 ticks from the Ardougne south bank to the zoo iron
rocks. **Conditions:** Magic 66, coins in the bank; the Magic Guild store is upstairs (2595,3087, level 1); `aio-market
shop-buy magic_guild`, one login a step. **Evidence:** `extra:magic-guild-trip` (hosted run 47422952560), each of seeds
7, 8 and 9: the staff of fire banked at Yanille 318 ticks and 1,500 coins, 595 nature runes 218 ticks and 46,150 coins,
the walk from the Yanille bank to the rocks 74 ticks. With the worker's default `BANK_AT` of 100 the runes take 6 shop
trips and 988 ticks (run 47422255983), though they stack in one slot; `BANK_AT=0` makes one trip. **Gap:** none.

**Claim:** shops sell no bar, emerald or cosmic rune below the Mage Arena, so every Smithing bar comes from the
account's own ore. **Conditions:** `knowledge/shops.json`: the Dwarven Mine ore and bar stock is 0 (it only buys).
**Evidence:** `dwarven_mine.inv`. **Gap:** none.

## Smithing methods

Each iron ore gives 312.5 Smithing XP at the Superheat (`smelting.struct` iron 125 x 25) and 625 Smithing XP at the
anvil (25 a bar x 25, the same for every iron item, `smithing.rs2`). Superheat on iron never fails
(`superheat.rs2` has no success roll). A furnace iron smelt fails half the time without a ring of forging.

| Method | Smithing XP a tick | Other XP | Supply a bar | Evidence |
|---|---:|---|---|---|
| Zoo iron kept, Superheat on the walk to the bank, platebodies at the anvil | 93.7-94.2 | 1,325 Magic, 875 Mining | 1 nature rune | hosted, below |
| The same, Superheat at the rocks before the walk | 82.3 | 1,325 Magic, 875 Mining | 1 nature rune | hosted, below |
| Gold with Goldsmith gauntlets, Al Kharid furnace | 12.9-13.7 | 875 Mining | none | PR #1731 |
| Furnace iron, no ring of forging | about 54 | 875 Mining for each of 2 ores | none | estimate from the zoo ore rate |
| Furnace iron with a ring of forging | above 54 | as above | 1 emerald each 140 bars, about 700 ticks | `research/runecraft-ladder.md` |
| Steel by Superheat | below 60 | 1,325 Magic | 2 coal and 1 nature rune | estimate: 3 ores a bar |

**Claim:** the banked zoo iron loop gives 937.5 Smithing XP each 9.949-10.006 ticks. **Conditions:** adamant pickaxe,
Mining 49, knife reset, staff of fire worn, 23 ores a trip at the six zoo rocks, Superheat on the walk to the Ardougne
south bank (2655,3283), bars banked; then 125 banked bars into 25 iron platebodies at the Varrock west anvil.
**Evidence:** `extra:zoo-superheat-weave-long` (`scripts/measure/zoo-superheat-bank.ts`, hosted run 47416774215): 10
trips, 230 ores, 1,902, 1,889 and 1,897 ticks (8.213-8.270 ticks an ore). Each trip is mining 74-85 ticks, casting
on the walk 71, bank 5 and the walk back 38 at every seed, so run energy holds. `extra:smith-iron-platebody-banked`
(hosted run 47416023462): 217, 217 and 217 ticks for 125 bars (1.736 ticks a bar). The rune pickaxe at Mining 64
gives 8.174 ticks an ore (`extra:zoo-superheat-weave`, 564 ticks for 69 ores); the adamant pickaxe over 3 trips gives
8.232-8.391 (`extra:zoo-superheat-weave-addy49`, run 47416128514). **Gap:** a cast in the mining ticks (Superheat in
place of the knife cut) is not tried. The 71 casting ticks of a trip bound the loop after the mining.

**Claim:** Superheat at the rocks before the walk is 1.48 ticks an ore slower than Superheat on the walk.
**Conditions:** as above, rune pickaxe, Mining 64. **Evidence:** `extra:zoo-superheat-site` 666 ticks at each seed
against 564 for `extra:zoo-superheat-weave` for 69 ores (run 47416023462); the cast leg is 105 ticks a trip against 71.
**Gap:** none.

**Claim:** a booth click inside the last Superheat's delay is lost, and `openBank` then waits its 10-second timeout
(about 800 lockstep ticks). Three ticks of wait after the last cast open the bank in 5 ticks. **Conditions:**
`superheat.rs2` ends in `p_delay(1)`. **Evidence:** the first local run of `extra:zoo-superheat-weave` idled 805 ticks
after `interactLoc` at 2655,3283; with `waitTicks(s, 3)` each bank leg is 5 ticks. **Gap:** the engine line that drops
the click is not read.

**Claim:** Superheat is the cheapest strict Smithing XP. One nature rune buys 1,325 Magic XP as well, which covers most
of Magic 99. **Conditions:** in the optimized realistic schedule on master `055d524232`, 602 ores take Smithing from
434,375 XP to 99 and give 797,650 Magic XP and 526,750 Mining XP. **Evidence:** the row arithmetic in `smith-magic-varrock`. **Gap:** the bench measures the anvil leg at Varrock west.
The Yanille anvils (2613,3078 and 2613,3081, beside the guild) are nearer. The anvil worker knows no Yanille bank
entry: the same 125-bar case started at the Yanille bank (2613,3092) stops at tick 3 with `entry ""` (hosted run
47416774215).

## Magic methods

| Method | Magic XP a tick | Supply a cast | Coins back | Evidence |
|---|---:|---|---:|---|
| Superheat inside the Smithing loop | no extra tick | 1 nature rune | 0 | hosted, above |
| High Alchemy of the loop's iron platebodies | 323.8 | 1 nature rune | 336 | hosted, below |
| Camelot Teleport | 347 | 1 law rune (40-240 coins) | 0 | `tools/measure/floor-teleport.ts` (4 ticks a cast) |
| Fire Bolt on the Ardougne cows (Magic 35) | 112.4-117.9 | 1 chaos, 3 air rune, staff of fire (shops empty live) | 0 | hosted, below |
| Earth Bolt on the Ardougne cows (Magic 29) | 89.6-100.5 | 1 chaos, 2 air rune, staff of earth | 0 | hosted, below |
| Curse over the Ardougne fence | 48.1-68.2 | 1 body, 2 water, 3 earth rune | 0 | hosted, below |
| Enchanting | not priced | cosmic rune and gold jewellery | 0 | cosmic: Mage Arena 20, or Zanaris crafting; gold bars bound by 2 rocks at a 200-tick respawn |

**Claim:** High Alchemy of banked iron platebodies gives 1,625 Magic XP and 336 coins each 5.02 ticks. **Conditions:**
Magic 90, staff of fire worn, 54 platebodies in the Varrock west bank. **Evidence:** `extra:magic-alch-platebody-banked`
(hosted run 47416023462): 271 ticks at each seed for 87,750 XP and 18,144 coins. **Gap:** noted platebodies would save the
bank stage; the item worker does not cast on notes.

**Claim:** alchemy of the loop's platebodies beats Camelot Teleport for the Magic left after Superheat; past the
platebodies, Camelot Teleport is about 0.2 ticks a 1,000 XP faster. **Conditions:** per 1,000 Magic XP, an alch takes
3.09 ticks (5.02 / 1.625) and nets 133 to 194 coins (336 back less a 20-120 coin nature rune, / 1.625); a Camelot
Teleport takes 2.88 ticks (4 / 1.3875) and costs 29 to 173 coins (a 40-240 coin law rune, / 1.3875). An alch on an
air rune from the shelf gives 2 coins back. **Evidence:** the alch bench above; `tools/measure/floor-teleport.ts` (4
ticks a cast). At 11.95 coins a knight tick (`research/goldfarm.md`), the platebody alch is ahead by at least 13 ticks
a 1,000 XP. **Gap:** teleports at this volume are not benched; the planner alchs every cast.

**Claim:** Curse over the Ardougne fence takes Magic from 61 toward the guild door at 48.1-68.2 XP a tick.
**Conditions:** Magic 61, no armour, start at the Ardougne north bank (2615,3332). **Evidence:** `extra:magic-curse-61-66`
(hosted runs 47417041161 and 47417355355): 24,825 XP in 364 ticks, 24,425 in 369 and 25,950 in 538 at seeds 7, 8 and
9. Each run stops at Magic 65 when its rune kit runs out (`stop=supplies`, 37-38 casts); the worker takes a fixed kit
for the level, whatever the bank holds. A practice run from Magic 21 to 66 gave 47 XP a tick
(`research/combat-measure.md`). **Gap:** no hosted run reaches 66 in one batch.

**Claim:** Curse splashes every cast, so no cow closes to it, when the worn magic attack bonus is -65 or less; the
staff of earth (+10) needs blue d'hide vambraces (-10) beside a metal set to stay there. Then Curse runs 85.5-106.1 XP a
tick against 48.1-68.2 with no armour. **Conditions:** as above; a full helm, platebody, platelegs and kiteshield of any
metal give -65 (`knowledge/gear.json`; iron: `smithing.dbrow` 2 + 5 + 3 + 3 = 13 bars, Smithing 33 for the platebody;
bronze: Smithing 18). The hit roll scales with (bonus + 64), so -65 gives no hit and -55 does. A splash still gives the
725 XP (`player_magic.rs2` `pvm_spell_cast` before the hit roll). Blue d'hide vambraces need Ranged 50. **Evidence:**
hosted, seeds 7, 8 and 9 (XP a tick; casts refused):

| Case | Run | Worn | XP a tick | Refused |
|---|---|---|---|---|
| `extra:magic-curse-61-66` | 47436658002 | nothing | 68.2 / 66.2 / 48.1 | 32 / 36 / 49 |
| `extra:magic-curse-splash-iron` | 47436658002 | iron set | 86.8 / 95.5 / 87.0 | 0 / 0 / 0 |
| `extra:magic-curse-splash-iron-staff` | 47437113184 | iron set, staff of earth | 61.2 / 83.3 / 68.9 | 24 / 20 / 26 |
| `extra:magic-curse-splash-bronze-staff` | 47437367449 | bronze set, staff of earth | 61.2 / 83.3 / 68.9 | 24 / 20 / 26 |
| `extra:magic-curse-splash-iron-staff-vambs` | 47437790617 | iron set, staff, blue d'hide vambraces | 87.5 / 106.1 / 85.5 | 0 / 0 / 0 |

With no staff a Curse needs 3 earth runes. **Gap:** the planner rows use the rate with the staff and no armour; the
strict route's Ranged 50 and its blue d'hide vambraces come late in the schedule.

**Claim:** a combat bolt on the Ardougne cows takes Magic to the guild door about twice as fast as Curse, and adds
0.17 Hitpoints XP for each Magic XP. **Conditions:** inside the field at 2663,3347, `aio-skiller combat magic-npc`,
`HP_FLOOR=50` (a cow hits back for 0-1) and `TARGET_WAIT=120` (the worker waits for a respawn when the field is
empty; a cow has 8 HP and `respawnrate` 90). A bolt gives its base XP (Fire 22.5, Earth 19.5, x 25) and 2 XP a damage
point x 25 (`combat.rs2` `give_combat_experience`). **Evidence:** hosted run 47428632535, 60 casts a seed at seeds 7, 8
and 9: `extra:magic-bolt-cows-fire` from Magic 35, 45,500 XP in 386 ticks, 45,250 in 395 and 47,450 in 422 (767.8 XP a
cast); `extra:magic-bolt-cows-earth` from Magic 31, 39,400 in 399, 40,250 in 449 and 42,400 in 422. From the fence tile
the walker marks the cows unreachable and the worker finds no target (hosted run 47427151286); inside the field, with
the start HP as the floor, the first cow hit ends the run (hosted run 47427489432). Curse closes a cow it hits for 100
ticks; a bolt kills the cow, which comes back in 90. **Gap:** the walk to Aubury and Zaff in Varrock for the runes and
the staff is not counted.

**Claim:** the live rune shops are empty, so no planner row uses the bolts: they need shop chaos and air runes.
**Conditions:** the live shelf store (`packages/core/src/shop-shelf.ts`, `.practice/live/shop-shelves/`) records the
count a bot saw on each shelf, with the time in each item's `at` field. **Evidence:** Aubury (`runeshop.json`) chaos 0
and air 0 (fire, earth, mind and death 0, water 1); Betty (`magicshop.json`) every rune 0; the Magic Guild
(`magic_guild.json`) nature, law, fire, air, death and blood 0. A rune comes back each 10 to
300 ticks (`varrock.inv`, `magic_guild.inv`), and the fleet's bots buy it again. With shop runes the bolt row lowered
the 21-board sum from 1,590,662 to 1,571,669 realistic (snapshot 2026-12-04T19:42:52Z, master `a6ea5f0c61`). **Gap:**
bolts on the account's own chaos and air runes are not priced; a chaos talisman comes only from the rare drop table.
## Without shop runes

Other bot farms empty the rune shops, so a strict route that depends on them stalls. The rows above buy nature runes
(`smith-magic-varrock`, `magic-cleanup`) and chaos and air runes (`magic-66-bolt`).

**Claim:** a strict account's own nature talisman costs about 41,700 ticks on average, more than the whole Superheat
saving. **Conditions:** the talisman comes only from the shared rare table (`shared_droptables.rs2` `randomjewel`), and a
monster killed underground (`coordz` above 6400) gives a chaos talisman instead, so the Waterfall fire giants and the
Taverley blue dragons give none. The best surface source outside the Wilderness is the 4 moss giants north of Ardougne
(2549-2556,3401-3409, 1 in 1,024 kills, `knowledge/drops.json`; respawnrate 60). The 5 moss giants south of Ardougne
(2691-2699,3204-3216) have no walk out (`findLongPath` ends at 2691,3219) and Crandor is an island. **Evidence:** one
local practice run at Attack, Strength, Defence and Hitpoints 99 with a rune scimitar, through the generic combat loop
with a temporary `moss_giant` target: 40 kills in 1,626 ticks (40.7 ticks a kill, 2 bank trips for lobsters); 1,024 x
40.7 = 41,700. **Gap:** one run on a worker patch that is not merged; the drop is a geometric wait, so a bad run takes
2-3 times as long.

**Claim:** Smithing from zoo iron without Superheat gives about 36.2 Smithing XP a tick, against 93.7-94.2 with it.
**Conditions:** the ore mined at the zoo rocks and walked to the Ardougne south bank with no cast (adamant pickaxe,
Mining 49, knife reset); banked ore smelted at the Al Kharid furnace (`smelting.rs2` refines iron half the time without
a ring of forging); banked bars into iron platebodies at the Varrock west anvil. A bar is 1.883 ores x 6.375 ticks +
12.14 ticks of smelting + 1.736 at the anvil = 25.9 ticks for 937.5 Smithing XP, with 1.757 Mining XP for each Smithing
XP. **Evidence:** hosted run 47427058325, seeds 7, 8 and 9: `extra:zoo-iron-ore-long` (`scripts/measure/zoo-superheat-bank.ts`
mode `ore`, 10 trips) 249 ores in 1,588, 1,589 and 1,585 ticks (217,875 Mining XP each); `extra:smelt-iron-40` 40 bars
from 82, 78 and 66 ores in 553, 507 and 397 ticks; the anvil `extra:smith-iron-platebody-banked` (run 47416023462).
**Gap:** the walks between the zoo, Al Kharid and Varrock are planner legs, not measured here.

**Claim:** every Magic method of this topic but quest XP needs runes the strict account cannot yet make at
`smith-magic-varrock`. **Conditions:** Superheat and High Alchemy need nature runes (above); Curse needs body, water and
earth runes, so their talismans; Camelot Teleport needs law runes, which need the Troll Stronghold law talisman
(`qp-troll-chain`) and Runecraft 54 at Entrana. **Evidence:** `magic_spells.dbrow` `runesrequired`;
`research/runecraft-ladder.md` 'Talisman sources'. **Gap:** the strict sources of the body, water and earth talismans
and a law rune route are not priced.

## Planner effect

**Claim:** the realistic schedule puts Smithing 99 at tick 26,553 and Magic 99 at 36,491; the 21-board sum is 1,681,275
realistic and 1,506,672 floor. **Conditions:** `bun packages/planner/src/ironman-cli.ts
.practice/live/specialist-launch/hiscores.json --order`, snapshot taken 2026-12-04T19:42:52Z, master `7800f8b77b`, the
runes priced at each row's place (`coins.shelf`, `coins.back`). **Evidence:** `magic-66-curse` runs from Magic 31 to 66
at tick 9,252 (1,927 ticks). `smith-magic-varrock` starts at 434,375 Smithing XP: 602 nature runes (46,990 coins) and
4,752 fixed coins; the planner farms 2,227 knight ticks before it. `magic-cleanup` needs 46,698 Magic XP: 29 runes
(3,480 coins) and 29 platebodies back (9,744 coins). The Superheat ores give 526,476 Mining XP, so `mine-zoo-iron` has
no work left. **Gap:** these rows buy shop runes, and the live shelves are empty (above); the Varrock Teleport to the
anvil (4 ticks) comes from a practice figure.

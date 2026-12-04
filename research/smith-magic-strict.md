# Strict solo Smithing 99 and Magic 99

This topic prices the Smithing and Magic methods of a strict solo Ironman on the LostCity rev 289 server at 25x XP.
A strict account trades with nobody and uses no helper account. It gets items only from shops, ground spawns and its
own gathering. The planner rows are `magic-66-curse`, `smith-magic-varrock` and `magic-cleanup` in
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

**Claim:** the k-th nature rune bought from a full guild shelf costs 20 + 0.2k coins, at most 120. The 595 runes of
this route (the optimized realistic schedule on master `81db2320a1`) cost 46,150 coins. **Conditions:** `shop.rs2` `calc_shop_value`: price = cost x max(100, sell - clamp((stock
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
of Magic 99. **Conditions:** in the optimized realistic schedule, 408 ores take Smithing from 616,250 XP to 99 and give
540,600 Magic XP and 357,000 Mining XP. **Evidence:** the row arithmetic in `smith-magic-varrock`. **Gap:** the bench measures the anvil leg at Varrock west.
The Yanille anvils (2613,3078 and 2613,3081, beside the guild) are nearer. The anvil worker knows no Yanille bank
entry: the same 125-bar case started at the Yanille bank (2613,3092) stops at tick 3 with `entry ""` (hosted run
47416774215).

## Magic methods

| Method | Magic XP a tick | Supply a cast | Coins back | Evidence |
|---|---:|---|---:|---|
| Superheat inside the Smithing loop | no extra tick | 1 nature rune | 0 | hosted, above |
| High Alchemy of the loop's iron platebodies | 323.8 | 1 nature rune | 336 | hosted, below |
| Camelot Teleport | 347 | 1 law rune (40-240 coins) | 0 | `tools/measure/floor-teleport.ts` (4 ticks a cast) |
| Curse over the Ardougne fence | 48.1-68.2 | 1 body, 2 water, 3 earth rune | 0 | hosted, below |
| Enchanting | not priced | cosmic rune and gold jewellery | 0 | cosmic: Mage Arena 20, or Zanaris crafting; gold bars bound by 2 rocks at a 200-tick respawn |

**Claim:** High Alchemy of banked iron platebodies gives 1,625 Magic XP and 336 coins each 5.02 ticks. **Conditions:**
Magic 90, staff of fire worn, 54 platebodies in the Varrock west bank. **Evidence:** `extra:magic-alch-platebody-banked`
(hosted run 47416023462): 271 ticks at each seed for 87,750 XP and 18,144 coins. **Gap:** noted platebodies would save the
bank stage; the item worker does not cast on notes.

**Claim:** alchemy beats Camelot Teleport for the Magic left after Superheat. **Conditions:** 303,747 Magic XP
after 408 Superheats from Magic 66 and Grand Tree. **Evidence:** 187 alchs take 939 ticks and give 27,428 coins (81
platebodies at 336 and 106 air runes at 2) for 22,145 coins of nature and air runes; 219 teleports take 876 ticks and
cost about 18,300 coins of law runes. The coin gap of about 23,600 coins is about 2,000 ticks of knight pickpocketing
(11.95 coins a tick, `research/goldfarm.md`); the teleports save 63 ticks. For the 106 casts past the platebodies
alone, teleports save 32 ticks and about 5,250 coins. **Gap:** teleports at this volume are not benched.

**Claim:** Curse over the Ardougne fence takes Magic from 61 toward the guild door at 48.1-68.2 XP a tick.
**Conditions:** Magic 61, no armour, start at the Ardougne north bank (2615,3332). **Evidence:** `extra:magic-curse-61-66`
(hosted runs 47417041161 and 47417355355): 24,825 XP in 364 ticks, 24,425 in 369 and 25,950 in 538 at seeds 7, 8 and
9. Each run stops at Magic 65 when its rune kit runs out (`stop=supplies`, 37-38 casts); the worker takes a fixed kit
for the level, whatever the bank holds. A practice run from Magic 21 to 66 gave 47 XP a tick
(`research/combat-measure.md`). **Gap:** no hosted run reaches 66 in one batch.

## Without shop runes

Other bot farms empty the rune shops, so a strict route that depends on them stalls. The rows above buy nature runes
(`smith-magic-varrock`, `magic-cleanup`) and body, water and earth runes (`magic-66-curse`).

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

**Claim:** against the old Master Guide rows, the strict rows raise the realistic 21-board sum from 1,619,090 to
1,624,819 (+5,729) and the floor sum from 1,399,692 to 1,435,264 (+35,572). **Conditions:** `bun
packages/planner/src/ironman-cli.ts .practice/live/specialist-launch/hiscores.json --order`, snapshot taken
2026-12-04T19:42:52Z, the old rows on master `81db2320a1`. **Evidence:** the realistic schedule puts Curse from Magic
31 to 66 at tick 7,152 (1,927 ticks, 4,732 coins of runes and a staff of earth), Smithing 99 at tick 48,805 and Magic
99 at 51,426, against 26,738 and 26,801 with the old rows. The smithing row needs 51,500 coins at its start, so the
planner farms 2,255 ticks of knight coins before it. The Superheat ores give 356,726 Mining XP, so `mine-zoo-iron`
keeps 370 ticks of work. A move of the three rows to every other slot finds no lower sum
(`.practice/smith-magic/try-move.ts`). The coin counts in the rows are for this schedule's start levels. **Gap:** the
Varrock Teleport to the anvil (4 ticks) comes from a practice figure.

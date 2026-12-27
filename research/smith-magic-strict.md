# Strict solo Smithing 99 and Magic 99

This topic prices the Smithing and Magic methods of a strict solo Ironman on the LostCity rev 289 server at 25x XP.
A strict account trades with nobody and uses no helper account. It gets items only from shops, ground spawns and its
own gathering. Other bot farms empty the rune shops, so the strict route buys no rune. The planner rows are
`smith-iron-furnace`, `water-talisman`, `body-talisman`, `magic-66-curse` and `magic-curse-99` in
`packages/planner/src/ironman-boards.json`. `bun tools/measure/ironman-own-runes.ts` computes their rates from the
benches below.

All bench figures come from hosted lockstep runs at seeds 7, 8 and 9 (`bun tools/hosted-bench.ts`). A bench starts from
a preset with the row's start levels. A preset is not a strict chain from a new account.

## Supply facts

**Claim:** a strict account can buy nature runes only at the Magic Guild in Yanille or the Mage Arena. The guild door
asks Magic 66. **Conditions:** `knowledge/shops.json`: `magicguildshop` stocks 1,000 nature, law, death, chaos and blood
runes, and 2 staffs of fire; `magearena_runeshop` stocks 250 nature and 20 cosmic runes behind Kolodion; Aubury
(`runeshop`) and Betty (`magicshop`) sell no nature rune. `areas/area_yanille/scripts` refuses the guild door below
Magic 66 (`stat(magic) < 66`). **Evidence:** `vendor/rs-sdk/server/content/scripts/areas/area_yanille/configs/magic_guild/magic_guild.inv`,
`magic_guild.npc` (sell 1000, delta 10). **Gap:** none for the price. The owner reports that other bot farms empty the
rune shops constantly, so no strict row buys a rune ('Own runes', below).

**Claim:** the k-th nature rune bought from a full guild shelf costs 20 + 0.2k coins, at most 120. The planner's
`coins.shelf` prices shop units on this curve; no strict row uses it. **Conditions:** `shop.rs2` `calc_shop_value`: price = cost x max(100, sell - clamp((stock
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
| Zoo iron banked, Al Kharid furnace, platebodies at the anvil (`smith-iron-furnace`) | 36.96-37.38 | 1,750 Mining | 2 ores | hosted, 'Own runes' |
| Furnace iron with a ring of forging | not priced | 875 Mining | 1 ore; Enchant Lvl-2 needs a cosmic rune | no strict cosmic talisman |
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

**Claim:** with shop nature runes, Superheat would be the cheapest strict Smithing XP, and each rune would also buy 1,325
Magic XP. **Conditions:** about 600 ores from Smithing 90 to 99. **Evidence:** the legs above. **Gap:** the bench measures the anvil leg at Varrock west.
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
| The same with a staff of earth on own runes, crafting included (`magic-66-curse`, `magic-curse-99`) | 21.1-33.3 | 1 body, 2-3 water rune, own | 0 | hosted, 'Own runes' |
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
a 1,000 XP. **Gap:** teleports at this volume are not benched.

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
| `extra:magic-curse-splash-iron-staff-vambs` | 47488986635 | iron set, staff, blue d'hide vambraces | 105.7 / 108.4 / 108.4 | 0 / 0 / 0 |

With no staff a Curse needs 3 earth runes. `magic-curse-99` splashes with the iron set, the staff and the vambraces:
42.31 / 41.35 Magic XP a tick from Runecraft 5 with its own runes crafted (`tools/measure/ironman-own-runes.ts`
'splash 66-99'), against 33.29 / 27.28 for Curse with the staff alone; it waits for `smith-iron-furnace` (the 13 bars)
and `ranged-dragons` (Ranged 50, one blue dragonhide). With it the planner's 21-board sum is 2,027,898 realistic and
1,814,137 floor, and the Overall total 237,604 and 221,237 ticks
(`bun packages/planner/src/ironman-cli.ts .practice/live/specialist-launch/hiscores.json`).

**Claim:** `runSplash` casts a Curse every 5 ticks only when it does not rest a cow that a splash left open.
**Conditions:** `extra:magic-curse-splash-iron-staff-vambs`; the worker rests a cow for 25 ticks after a cast unless it
sees `failedspell_impact` (spotanim 85, `player_magic.rs2` `pvm_spell_fail`) on that cow in the 5-tick cast gap.
**Evidence:** with a rest after every cast (master at hosted run 47488986194) 348/287/356 ticks at seeds 7, 8, 9 and
11 sends in 53 with no XP at seed 7: the 4 near cows all rest, so the worker picks a far cow that another cow blocks
(the engine's line of sight counts NPCs, `isApproached` with `BLOCK_NPC_AND_PLAYERS`), and the player walks off the
fence tile and back. With the splash check (run 47489661090) 288/281/281 ticks, 0-1 such sends. The staff-only case
`extra:magic-curse-staff-earth`, where some casts hit, gives 58.9 / 66.6 / 53.0 XP a tick and 34 / 33 / 37 refused
(master, run 47489120452: 53.4 / 71.7 / 58.0 and 39 / 33 / 38). With no rest at all it refused 58-65 (run
47489120295). **Gap:** the worker's `castReaches` passes no NPC flag, so it still picks a cow that another cow blocks:
10-22 sends with no XP a run in the staff-only case. **Gap:** `magic-66-curse` runs
early, before the iron set and Ranged 50, so it keeps the staff rate; the trip to Ellis for the tan and the craft is
two measured walking legs each way and 5 ticks not measured.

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

## Own runes

Other bot farms empty the rune shops, so a strict route that depends on them stalls. No strict row buys a rune. The
Smithing row smelts at a furnace with no Superheat. The Magic rows cast Curse with a staff of earth on body and water
runes the account crafts.

**Claim:** a strict account's own nature talisman costs about 41,700 ticks on average, more than the whole Superheat
saving. **Conditions:** the talisman comes only from the shared rare table (`shared_droptables.rs2` `randomjewel`), and a
monster killed underground (`coordz` above 6400) gives a chaos talisman instead, so the Waterfall fire giants and the
Taverley blue dragons give none. The best surface source outside the Wilderness is the 4 moss giants north of Ardougne
(2549-2556,3401-3409, 1 in 1,024 kills, `knowledge/drops.json`; respawnrate 60). The 5 moss giants south of Ardougne
(2691-2699,3204-3216) have no walk out (`findLongPath` ends at 2691,3219) and Crandor is an island. Blue dragons drop
0.59 nature runes a kill (`blue_dragon` drop table), far below the 600 a Superheat route needs. **Evidence:** one local
practice run at Attack, Strength, Defence and Hitpoints 99 with a rune scimitar, through the generic combat loop with a
temporary `moss_giant` target: 40 kills in 1,626 ticks (40.7 ticks a kill, 2 bank trips for lobsters); 1,024 x 40.7 =
41,700. **Gap:** one run on a worker patch that is not merged; the drop is a geometric wait, so a bad run takes 2-3
times as long.

**Claim:** a furnace load sized to the bars still to make wastes a third of the smelt leg; a load of twice the bars
left cuts it to 5.307-5.435 ticks a smelt. **Conditions:** iron with no ring of forging refines half the time
(`smelting.rs2` `randominc(1)`), Al Kharid furnace and bank, one ore a smelt every 4 ticks (the script's `weakqueue`
delays). **Evidence:** `extra:smelt-iron-40` with the old load (hosted run 47445539037, seed 7): 553 ticks, 196 of them
moving; the engine trace (`BENCH_TRACE`) shows two loads of 28 ores, then loads of 10, 7, 6 and 3. With twice the bars
left (run 47447375187): 398, 375 and 396 ticks, 84 moving. **Gap:** none.

**Claim:** Smithing from zoo iron without Superheat gives 36.96-37.38 Smithing XP a tick (`smith-iron-furnace`), against
93.7-94.2 with it, and 1.867 Mining XP for each Smithing XP. **Conditions:** the ore mined at the zoo rocks and walked to
the Ardougne south bank with no cast (adamant pickaxe, Mining 49, knife reset); banked ore smelted from the Al Kharid
bank (`smelting.rs2` refines iron half the time without a ring of forging, so a bar takes 2 ores); banked bars into iron
platebodies at the Varrock west anvil. A load carries twice the bars still to make (`smeltLoadUnits`). A bar is 2 x (6.365-6.382 + 5.307-5.435) + 1.736 = 25.08-25.37 ticks for 937.5
Smithing XP. The walks between the legs take 514-590 ticks once. **Evidence:** hosted runs, seeds 7, 8 and 9:
`extra:zoo-iron-ore-long` (`scripts/measure/zoo-superheat-bank.ts` mode `ore`, 10 trips, run 47427058325) 249 ores in
1,588, 1,589 and 1,585 ticks; `extra:smelt-iron-40` (run 47447375187) 40 bars from 75, 69 and 74 ores in 398, 375 and
396 ticks; `extra:smith-iron-platebody-banked` (run 47416023462) 217 ticks for 125 bars; `extra:walk-ardougne-draynor`
232-234 ticks and `extra:walk-draynor-alkharid` 132-204 (run 47430501476), `extra:walk-alkharid-varrock-west` 150-152
(run 47429402611). One `walk-to` from Ardougne to Al Kharid finds no route inside its 15-second search. **Gap:** the
smelt bench's 69 to 75 ores for 40 bars is the 50% roll at 3 seeds; the rate uses the expected 2 ores a bar.

**Claim:** Curse with a staff of earth casts at 53.4-71.7 Magic XP a tick, the same as with a full rune kit. A cast
takes 1 body rune each 639-676 XP and 1 water rune each 263-302 XP. **Conditions:** Magic 61, start at the Ardougne
north bank, staff of earth in the bank (the splash worker wears it), 70 body and 210 water runes banked. The worker casts
Curse (1 body, 2 water) and Weaken (1 body, 3 water) on cows that Curse closed. **Evidence:** `extra:magic-curse-staff-earth`
(hosted run 47429402611): 25,025 XP in 469 ticks (37 casts), 22,375 in 312 (35) and 24,825 in 428 (37). **Gap:** a
cast that hits closes its cow for 100 ticks (`refused` 33-39 a run). The splash sets above (magic attack -65 or less)
close no cow; the rows do not use them yet, since with the staff they need blue d'hide vambraces (Ranged 50).

**Claim:** with the account's own runes, Curse trains Magic 31 to 66 at 21.1-25.1 XP a tick and 66 to 99 at 27.3-33.3
from Runecraft 5, crafting included, with 0.44 and 0.30 Runecraft XP for each Magic XP. **Conditions:** essence from Aubury below Magic
66 and from Distentor above it; water runes crafted from Draynor bank and body runes from Edgeville bank; runes an
essence floor(level / 19) + 1 for water and floor(level / 46) + 1 for body (`packages/workers/src/runecraft/altars.ts`);
Runecraft rising from 5 by this crafting alone (to 52-53 over 31-66, to 78-80 over 66-99). The Magic quests can reach
Magic 66 before any Curse, so the 66-99 rate does not count on the lower Curse's Runecraft (with it: 28.2-34.5). The
staff and the air trip are the `curse-kit` row, paid whichever Curse row trains first. Water asks Runecraft 5 (one air trip first) and body
Runecraft 20, which the first water runes give. **Evidence:** `bun tools/measure/ironman-own-runes.ts` on the Curse bench
above, `extra:essence-28-trip` (5.46-5.59 ticks an essence), `extra:essence-28-distentor` (4.71-4.86),
`extra:rc-water-draynor` (hosted run 47429402611, 280, 282 and 284 ticks for 54 essence, 150 XP each),
`extra:rc-body-edgeville` (run 47396546945, 269-273 ticks for 54, 187.5 XP each), `extra:air-supply-higher-altar`
(run 47429402611, 186 ticks a trip) and `extra:zaff-staff-earth` (run 47431418378, 43 ticks and 1,500 coins).
**Gap:** the tool starts Runecraft at 5; a schedule that runs Runecraft first gets more runes an essence.

**Claim:** the strict account's water talisman costs 943-1,033 ticks and its body talisman 991-1,166 ticks.
**Conditions:** Attack, Strength, Defence and Hitpoints 60 with a rune scimitar, chainbody and legs (a kit preset). Water:
the 6 wizards at the Wizards' Tower (14 HP, `respawnrate` 60; 4 on the ground floor behind two doors), 3 of 128 kills
(`wizard.rs2`), 20 lobsters a trip, banked at Draynor. The Yanille Wizards' Guild holds 8 wizards but needs Magic 66
(`magic_guild.rs2`), after the talisman's use in `magic-66-curse`. Body: the 7 East Ardougne market guards
(22 HP, `respawnrate` 100), 3 of 128 kills (`guard.rs2`), banked at the Ardougne south bank. Shops sell no talisman. **Evidence:**
`fighter:wizard` (hosted run 47455728979): 38 kills in 920 ticks, 165 in 3,648 and 85 in 1,935 (22.11-24.21 ticks a kill,
bank trips included); x 42.67 expected kills. A wizard behind a closed door is `reachable: false` to the client
routefinder; `doorBlockedCombatNpc` walks to it and the walker opens the door. Without that walk the loop kills the one
wizard by the door and waits out its respawn: 72.6-73.2 ticks a kill (run 47430501476). `extra:wizard-tower-rooms`
checks 120 kills across rooms even when a talisman drops early. `extra:ardougne-guard-unarmed-start`
and `extra:ardougne-guard-staff-start` require 30 kills with the banked mithril scimitar available.
`fighter:ardougne_guard` (hosted run 47449909718): the talisman at kill 52 (1,415 ticks), 12 (338) and 8
(203), 22.75-26.83 ticks a kill before one 20-21 tick bank walk; 128 / 3 x 22.75-26.83 + 20-21. The Edgeville dungeon
giants (`giant.rs2` 1 of 64; `extra:giant-body-talisman`, run 47430501476) take 4,668-4,679 ticks at 52.36-52.53 a kill. A dead NPC stays in `nearbyNpcs` at hp 0, so `genericCombatNpc`
skips it. **Gap:** the guard bench is three
seeds with 8-52 kills; the drop is a geometric wait. The bearded dark wizards (`dark_wizard.rs2`) drop the water talisman on 2 of 128 kills and the young ones on 1 of
128: fewer than the wizards' 3 of 128.

**Claim:** no rune-free Magic method beats Curse before the law talisman. **Conditions:** Superheat, High Alchemy and
Bones to Bananas need nature runes; teleports need law runes, which need the Troll Stronghold law talisman
(`qp-troll-chain`), Runecraft 54 and an Entrana boat leg the walker lacks (`research/runecraft-ladder.md`); Bolt spells
need chaos runes, whose talisman is the same rare-table drop as nature; enchanting needs cosmic runes, and the only strict
cosmic talisman source is a fishing casket (`knowledge/item-sources.json`). **Evidence:** `magic_spells.dbrow`
`runesrequired`. **Gap:** Camelot Teleport on own law runes (347 XP a tick for the casts) is not priced.

## Quest fights

**Claim:** a strict account fights Tree Gnome Village, Fight Arena and The Grand Tree in melee with the starter bronze
sword and no prayer potion, where the kit benches cast Fire Bolt, Blast or Wave on shop runes. **Conditions:** the
quest sweep fights in melee when Strength is at least Magic or Magic is below 35 (`fireMelee`,
`packages/workers/src/quest/fire-spells.ts`); Protect from Melee (Prayer 43) makes every foe's damage 0
(`npc_combat_melee.rs2`). Each bench starts at the lowest state the rows' gates allow: Attack and Strength 83
(Waterfall), Prayer 47 (Restless Ghost), no runes, no potions, no food. **Evidence:** hosted run 47454391820, seeds 7, 8, 9: `extra:ironman-tree-melee` 628/704/651 quest ticks, prayer 47 to 42-43;
`extra:ironman-arena-melee` 628/754/667, prayer 47 to 36-40; `extra:ironman-grandtree-melee` (Attack 92, Hitpoints 37)
2,291-2,459, prayer 47 to 41-42. No run drank a potion or ate. **Gap:** a shop weapon bought after Fight Arena's
1,000 coins (a mithril scimitar at Zeke's) is not priced; the buy before it is priced in the next claim.

**Claim:** no weapon buy before Fight Arena pays in the MoreHaggis order; the best one, an iron scimitar from Zeke's,
costs +10,014 board ticks. **Conditions:** `next` order, realistic mode, Fight Arena at row 6 with 205 coins after
Doric (Waterfall keeps 75, Fight Arena 5); the sweep wields the best owned melee weapon (`fireMeleeWeapon`,
`sweep-plan.ts`). No shop on the walk sells a better weapon within those coins: by the sweep's score
((strength + 64) x (attack + 64) / attack rate) the bronze sword is 1,173, Gaius's bronze 2h sword 772, Flynn's iron
mace 1,037; the iron sword (1,243, Varrock, 91 coins) and the iron scimitar (1,351, Al Kharid, 112 coins) are off it.
**Evidence:** hosted run 50253644113, seeds 7, 8, 9, from journal stage 3 at Attack and Strength 83, Hitpoints 10,
Prayer 43: `extra:arena-melee-weapon-bronze-sword` 697/775/737, `extra:arena-melee-weapon-iron-sword` 674/787/737,
`extra:arena-melee-weapon-iron-scimitar` 678/757/640 ticks (scimitar mean -44.7). The walk Doric -> Zeke -> Taverley
is 519 ticks longer than Doric -> Taverley for an account with no quests (`planTrip` tiles at 0.53 ticks a tile). The
board sum with Waterfall +519 ticks and 122 coins and Fight Arena -45 is 2,169,831 against 2,159,817. **Gap:** the
detour is a planner estimate, not a measured walk; Tree Gnome Village's gain is not measured, and a free fight there
(-200 ticks) still leaves +5,814.

**Claim:** the black scimitar on the floor of Ardougne Castle (2572,3284,1) saves 63 ticks of Fight Arena against the bronze
sword, but no new account can take it before the arena. **Conditions:** as in the claim above. The only door into its tower,
2572,3288,1, is a lock of Thieving 61 (`loc_2555` in `locked_door.dbrow`), and the ladders beside the door end on its outer side.
**Evidence:** hosted run 51764673858, seeds 7 to 18: `extra:arena-melee-weapon-bronze-sword`
531/539/620/662/603/639/648/706/539/687/584/603 (mean 613), `extra:arena-melee-weapon-black-scimitar`
559/572/541/562/511/565/533/568/582/588/492/536 (mean 551). In hosted run 51765165053 the walk to the spawn failed on each of the
same seeds and cost 46 ticks up to the arena. In that run the scimitar saved 19 ticks of Witch's House (521 against 502). **Gap:** a trip with
Thieving 99 is not priced; the lock then opens on 40 of 256 rolls.

**Claim:** with no law rune, The Grand Tree walks its stage 100 Varrock Teleport from the Karamja shipyard, which costs
a 60-coin boat fare and Hitpoints 37. **Conditions:** `teleportWalkFare` (`sweep-plan.ts`); the walker's danger rule
prices the Shaikahan on the Karamja route at 20.4 expected damage. **Evidence:** at 0 coins the walk found no route (run
47445321395); at Hitpoints 30 with no food it was refused, "needs 7 heal of food" (run 47447924508); at Hitpoints 37 it
took 584-591 ticks from stage 90 to 100 (run 47454391820). **Gap:** food bought or picked for the walk is not priced.

## Planner effect

**Claim:** with no shop rune in any row, the realistic schedule puts Smithing 99 at tick 72,439 and Magic 99 at 153,405;
the rank sum is 407 realistic and 397 floor, and the 21-board sum 1,895,184 realistic and 1,773,601 floor.
**Conditions:** `bun packages/planner/src/ironman-cli.ts <snapshot> --order` (`--mode=floor` for the floor) on the
snapshot taken 2026-12-04T23:16:06Z. Law runes come only from the chaos druid kills of `herb-druids` (`lawRunes`), so every move before it walks. On an earlier snapshot
(2026-12-04T20:37:26Z) the 21-board sum with the shop runes of master `bcabb8ca80` was 1,629,774 realistic and
1,467,380 floor. **Evidence:** `smith-iron-furnace` runs 10,932 ticks (61,507 to 72,439) and also ends Mining 99. Watch
Tower runs first, so `magic-66-curse` has no XP to gain; `curse-kit` (246 ticks), `water-talisman` (3,123) and
`body-talisman` (1,166) run before `magic-curse-99` (11,863 ticks, 141,542 to 153,405). Tree Gnome Village, Fight Arena and The Grand Tree
are melee rows ('Quest fights', above). `wc-3t-draynor` keeps the steel axe: the
adamant axe needs one Superheat, so a nature rune. Fed from the `body-talisman` giants' nature runes (6 on 1 of 64
kills, so the giants run until both drops: 105 kills in expectation), it gave 1,933,059 realistic against 1,859,376 for
the steel axe on master `a6ea5f0c61`. **Gap:** the talisman and Curse benches use kit presets, not a strict chain from a
new account.

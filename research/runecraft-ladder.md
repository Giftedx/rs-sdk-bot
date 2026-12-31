# Runecraft ladder (model)

Sources:
- Altar rows: `vendor/lostcity-content/scripts/skill_runecraft/configs/runecraft.dbrow`.
- Craft logic: `vendor/lostcity-content/scripts/skill_runecraft/scripts/runecraft.rs2:48-100`.
  XP = essence count x altar experience. Rune count does not change XP. All altars take the same `blankrune`.
- Measured cycle: 19 ticks per pack (rates.json `craft_air_runes_trade_loop`).

**Carrier pack cycle:** 7 ticks from one craft to the next when the server reads the carrier before the crafter, else 8 ticks, with or without level-ups (hosted run 52905838799, seeds 7, 8, 9: air 1 to 44 takes 53, 60, 61 ticks; body 44 to 56 takes 46, 51, 52; body 80 to 82 takes 60, 67, 68). The rows below are from the version before that, which took 8 ticks in both orders: 8 ticks from one craft to the next, after a first pack of 4 or 5 ticks. **Conditions:** hosted CI lockstep, seeds 7, 8, 9, `bun tools/hosted-bench.ts '^extra:rune-carriers-' --seeds 7,8,9`; one crafter and 2 to 8 carriers with 27 essence each, beside the altar; the tick-driven trade (`tickTransfer` in `packages/workers/src/runecraft/carrier-trade.ts`, the default of `packages/workers/src/runecraft/carriers.ts`; `RUNE_TICK_TRADE=0` keeps the polled transfer). **Evidence:** `RUNE_CARRIER_BATCH` and `RC_TICK_TRADE` rows in `.practice/hosted-bench/44485487430/bench-p1-s<seed>-*/aio-bench/output/extra_rune-carriers-<case>.log`. Air 1 to 44 (7 packs) takes 59, 59, 59 ticks; body 44 to 56 (6 packs, 12 level-ups) 50, 51, 52; body 80 to 82 (8 packs, 2 level-ups) 67, 66, 67; fire 14 to 40 (2 carriers that bank between packs) 125, 124, 126. The polled transfer on master takes 84, 84, 83 / 73, 74, 74 / 94, 92, 96 / 131, 130, 129 on the same host (runs 44480033589, 44479866696, 44482952779, 44480033278).

Why 7 or 8 ticks (engine trace, `BENCH_TRACE`, and the engine sources):
- The craft runs `p_delay(3)` (`runecraft.rs2:99`), which sets `delayedUntil` to the craft tick + 4 (`PlayerOps.ts` `P_DELAY`). Client input decodes before the flag clears in `processPlayers` (`World.ts` `processClientsIn`), so the crafter's request in that tick is dropped. The trade opens at craft + 5.
- An offer resets both accepts (`trade.rs2` `movetotrade`), so the helper offers and accepts at craft + 6. The crafter accepts the offer screen and clicks confirm in one tick; `Player.openMainModal` opens the confirm screen at once, so the confirm click in the same decode is valid. The helper clicks confirm each tick from the tick after its offer; the server refuses it until the confirm screen is open. The trade ends at craft + 7 in both read orders.
- The crafter crafts at craft + 8. An altar click under the confirm screen closes it (`OpLocHandler`: `clearPendingAction` closes the modal) and cancels the trade, unless the helper's confirm decodes first. So the crafter crafts at craft + 7 if the server reads the helper first. `tickTransfer` sees that order when its own confirm counts in the tick of its accept, and then sends the altar click with the helper's last confirm. The server draws one random read order for all players and draws it again after 100 to 150 ticks (`PlayerLoop.ts`). A search of all click orders by the rules of these scripts found no cycle under 7 ticks for one or two helpers.
- A level-up window opens after the craft delay and makes the crafter busy. The next trade request or altar click closes it at decode, so the crafter sends no close packet. A close packet counts only in the crafter's own turn and can close a trade that opened in that tick. Level-ups add no tick.
- Each actor clicks in its own tick listener. In the lockstep engine a session acknowledges a tick when its script waits (`packages/core/src/inprocess.ts` `acknowledgeTick`), and its clicks of that tick leave with the acknowledgement. In the polled transfer the helper's acknowledgement could leave before its click, so its offer and its confirm each slipped one tick.

**Gap:** a run of 194 packs with banking carriers is not measured. In the fire case the crafter waits 102 ticks for the first carrier's bank trip before pack 3 (`waiting` in `RUNE_CARRIER_BATCH`), so a rota needs enough carriers to cover a bank trip. The craft at craft + 7 (crafter logged in last) is not built: live player addresses are not proved to share one bucket.

The table assumes 19 ticks per pack at every altar. A switch must save more crafting time than its travel,
entry and helper restocking cost. This assumption does not prove a sustained route rate.
XP per essence (x25): air 125, fire 175, body 187.5, chaos 212.5, nature 225, law 237.5.

| Altars used | Ticks to 99 | Minutes at 600 ms |
|---|---|---|
| air only | 5,621 | 56 |
| free altars (air to body) | 3,749 | 37 |
| + chaos, nature, law | 2,976 | 30 |

`bun research/runecraft-ladder.ts` reprints the table. 28 essence instead of 27 (drop the talisman
inside) saves about 3.6%.

Access:
- Death (65): not usable. Its enter and exit coords equal the altar coord (0_50_50_21_18), so no ruins lead in.
- Cosmic (27): ruins in Zanaris. Zanaris needs the Lost City quest. Cosmic (80) is below chaos (85) at 35, so skip it.
- Chaos (35): exit coords are at z 3584+, in the Wilderness. PvP risk on the demo server. Not verified.
- Nature (44): Karamja. Law (54): Entrana (no weapons or armour allowed on the boat).
- Members altars need a members world. The engine defaults to members in
  `vendor/rs-sdk/server/engine/src/util/WorldConfig.ts`. The demo server's `NODE_MEMBERS` setting is unverified.

Hidden cost (not in the 19-tick rate):
- The helper holds only one pack. The measured 12-tick resupply assumed the helper already has essence.
  A helper must bank and come back each pack. So the 19-tick cycle needs a rotation of several helpers.
  The helper trip time is not measured.
- Each altar needs a talisman to enter, for the crafter and for each helper inside.

Talisman sources (game scripts):
- Nature and chaos talismans: only from the shared rare drop table
  (`vendor/lostcity-content/scripts/drop tables/scripts/shared_droptables.rs2:71-74`). A monster
  underground (z above 6400) drops chaos. A monster on the surface drops nature. Rare: plan to buy them.
- Law talisman: each crafter and helper needs its own Troll Stronghold reward
  (`vendor/rs-sdk/server/content/scripts/quests/quest_troll/scripts/quest_troll.rs2:368`).
  `skill_runecraft/configs/runecraft.obj` sets `tradeable=no` on `law_talisman`; an owned partner cannot
  supply it by trade. The public market item endpoint for 1458 returns 404, consistent with that config.
  A law route needs each participant's observed quest reward and altar access; those route checks are open.
- So the order is: free altars first (3,749 ticks to 99). Add nature and law only when a talisman is in hand.

Helper rotation estimate (not measured):
- Air ruins exit: 0_46_51_39_24 = (2983, 3288). Nearest bankers: Falador east (3011-3015, 3353), knowledge/npcs.json banker1/banker2. Distance 65 tiles.
- Walking round trip about 134 ticks, plus bank and ruins about 15: about 150 ticks per helper per pack.
- To keep one crafter at 19 ticks per pack: about 150 / 19 = 8 helpers. The design caps online accounts at 30.
- Running halves the walk, but run energy runs out. Measure a real helper trip before sizing the team.

## Strict solo: altar choice for the Runecraft 99 tail

**Claim:** for one account that mines its own essence, the fastest strict loop takes essence from Distentor in the Yanille Wizards' Guild and walks each craft trip from Al Kharid bank to the fire altar. Its rate is 19.4-19.8 XP a tick. With a ring of dueling for every trip it would be 26.3-27.1, but a strict emerald costs more ticks than its ring saves. Earth, body, cosmic and nature lose on their craft legs. Law with a Falador teleport home gains about 3% over fire on foot before the cost of its runes, and law by boat both ways loses. Death has no temple.
**Conditions:** hosted lockstep, seeds 7, 8, 9, Runecraft 99, 54 essence (2 trips) from each altar's bank. Essence comes from Aubury at Varrock or from Distentor at Yanille (`ESSENCE_SITE=distentor`, Magic 66 for the guild door) with a rune pickaxe (`mining_rate` 2, one essence each 3 ticks, `skill_mining/scripts/mining.rs2`).

| Leg | Ticks (seeds 7, 8, 9) | Ticks per essence | XP per essence | Case |
|---|---|---:|---:|---|
| Essence from Distentor, 28 a trip | 272, 268, 264 for 56 | 4.71-4.86 | - | `extra:essence-28-distentor` |
| Essence from Aubury, 28 a trip | 313, 306, 310 for 56 | 5.46-5.59 | - | `extra:essence-28-trip` |
| Essence, 26 a trip | 298, 297, 294 for 52 | 5.65-5.73 | - | `extra:ironman-self-mined-fire` |
| Fire craft, 2 ring charges a trip | 93, 92, 91 for 52 | 1.75-1.79 | 175 | `extra:rune-supply-fire-return` |
| Fire craft, 1 ring charge a trip | 87, 87, 87 for 26 | 3.35 | 175 | `extra:rune-supply-fire-last-charge` |
| Fire craft on foot (Al Kharid bank) | 224, 224, 224 for 54 | 4.15 | 175 | `extra:rc-fire-walk` |
| Earth craft (Varrock east bank) | 207, 207, 207 for 54 | 3.83 | 162.5 | `extra:rc-earth-varrock` |
| Body craft (Edgeville bank) | 271, 273, 269 for 54 | 4.98-5.06 | 187.5 | `extra:rc-body-edgeville` |
| Cosmic craft (Zanaris bank) | 334, 336, 334 for 54 | 6.19-6.22 | 200 | `extra:rc-cosmic-zanaris` |
| Law craft, Falador teleport home (Falador east bank) | 341, 349, 336 for 50 | 6.72-6.98 | 237.5 | `extra:rc-law-falador` |
| Law craft, boat both ways (Draynor bank) | 430, 430, 428 for 54 | 7.93-7.96 | 237.5 | `extra:rc-law-boat` |
| Nature craft (Shilo bank, gates) | 575, 572, 571 for 54 | 10.57-10.65 | 225 | `extra:rc-nature-shilo` |

- With Distentor essence: fire with a ring gives 26.3-27.1 XP a tick, fire on foot 19.4-19.8, body 19.3, earth 19.0, cosmic 18.3 and nature 14.7.
- One ring has 8 charges. At 2 charges a 26-essence trip it covers 104 essence and saves 104 x (4.15 - 1.75) = about 248 ticks against walking. A 26-essence trip on foot is about 108 ticks. At 1 charge a trip (87 ticks) a charge saves about 21 ticks, against about 31 at 2 charges a trip (46 ticks).
- Both legs are near their floors. A 27-essence fire trip on foot takes 111 ticks: 39 to walk out (74 tiles, 37 when running), 9 into the ruins, 16 inside (altar, craft, portal), 36 back and 10 to open the bank, against a floor of about 107. A 28-essence Distentor trip takes 133-143 ticks: 18-19 to the mine, 88-92 mining (84 at 3 ticks an essence), 20-28 back and 3 at the bank, against a floor of about 127.
- The Duel Arena bank (Fadli, `fadli.rs2` op3 Bank) is 68 tiles from the fire ruins against 88 for Al Kharid, but its path goes round the arena walls: 262, 263 and 265 ticks for 54 essence against 224 (hosted run 47412744821, branch `claude/fire-duel-arena-bank`).
- No tiara exists in this content, so the talisman takes a slot and a trip holds 27 essence. The ruins answer only a talisman used on them (`[oplocu,_rc_ruins]` in `runecraft.rs2`).
- The mine's exit portal returns a player to the wizard that sent them (`essence_mine.rs2`). Distentor's legs to Yanille bank take 11 and 12 ticks. Aubury's legs to Varrock east bank take 24 and 24 (`extra:walk-*` cases, hosted run 47398382915).
- Law: `RUNE_ALTAR=law` sails with the monks from Port Sarim to Entrana. A trip needs Runecraft 54, the Law talisman and no weapon or armour, worn or held. With Magic 37 and 3 air and 1 water rune a trip it casts Falador Teleport from the altar (the altar supplies the law rune) and banks at Falador east. Without them it sails back and banks at Draynor. The teleport trip takes 167 ticks for 25 essence: 85 from the bank to the deck of Entrana (path floor 71 plus a 14-tick sail), 3 on the gangplank, 36 to the altar, 11 to craft, 4 to cast, 27 to the open bank and 1 at the bank (hosted run 51239101316).
- At the mining rate of the live rows (4.36 ticks an essence) law with the teleport gives 21.5 XP a tick, fire on foot 20.8, body 20.0 and law by boat 19.4. A teleport trip saves about 10 ticks against the same XP from fire on foot, so 147 trips save about 1,450 ticks. They need 441 air and 147 water runes. Betty in Port Sarim (`port_sarim.inv` `magicshop`) stocks both at 4 coins, but each rune bought raises the price by 1% (`shop_delta` 10), so 400 air runes cost about 4,800 coins.
- Gap: no strict row uses law. The net gain after the rune supply is an estimate of 600-1,150 ticks. Body with a Falador teleport home to Falador west bank is an estimate of 101 ticks for 25 essence, 22.3 XP a tick. It has no route test, and it takes one law rune a trip from stock.
- Death: the row puts its altar, entry and exit on one Lumbridge tile. This content has no death temple (`UNSUPPORTED_CARRIER_ALTARS` in `packages/workers/src/runecraft/altars.ts`).
- Runecraft XP comes only from crafting. The genie lamp (`general/scripts/xplamp/xplamp.rs2`) needs random events, which are off. No quest script grants Runecraft XP.

## Strict solo: the cost of a ring of dueling

**Claim:** a strict ring of dueling costs about 143 ticks plus its emerald. Gold ore is most of that, because a gold rock respawns after 200 ticks. An emerald costs about 700 ticks of Shilo gem mining (27.1-29.5 ticks a gem at 5 of 128), far more than the 248 a ring saves, so no ring pays. Mining 99 uses the zoo iron, so no emeralds come for free.
**Conditions:** hosted lockstep, seeds 7, 8, 9, every skill 99, rune pickaxe, Al Kharid furnace and bank.

| Leg | Ticks (seeds 7, 8, 9) | Ticks per ring | Case |
|---|---|---:|---|
| Gold ore, Rimmington (2 rocks, Falador bank) | 1,259, fail, 1,265 for 11 | 114.5-115 | `extra:ring-gold-ore-rimmington` |
| Gold ore, Al Kharid (Al Kharid bank) | 1,513, 1,501, 1,516 for 11 | 136.5-137.8 | `extra:ring-gold-ore-alkharid` |
| Gold bars | 278, 278, 278 for 53 | 5.25 | `extra:ring-smelt-gold` |
| Emerald rings | 162, 162, 162 for 26 | 6.23 | `extra:ring-craft-emerald` |
| Enchant Lvl-2 | 48, 48, 48 for 13 | 3.69 | `extra:same-enchant-emerald` |
| Cosmic rune (1 essence below Runecraft 59) | - | 10.9-11.1 | essence and cosmic rows above |

- Shops cannot supply the inputs. Emeralds stock 0 or 1 with 1,000 to 40,000-tick restocks, gold bars and emerald rings stock 0, and only the Mage Arena shop sells cosmic runes (`knowledge/shops.json`). Air runes come from a rune shop.
- Emeralds: `uncut_emerald` is 5 of 128 on `gem_rock_table.dbrow`, and a gem takes 27.1-29.5 ticks at the Shilo rocks (`research/aio-bench.md`, 'The Shilo gem rocks wait on respawns'). The Ardougne gem stall gives 17 of 128 emeralds with a 600-tick respawn (`stealing.dbrow`).
- Gold: `gold_rock_table` has `rock_respawnrate,200` (`mine.dbrow`). The ore gatherer stops after `NO_ORE_TICKS` (default 120) without ore, so the cases set 400. Rimmington seed 8 stopped at the start with `initial bank: Can't reach bank`.

**Evidence:** hosted runs 47395325805 (essence, fire, cosmic), 47396251041 (nature), 47396546945 (body), 47398382915 (walk legs), 47399519795 (both essence sites), 47402426994 (fire on foot), 47402918380 (ring craft, enchant, 1 charge), 47403546403 (gold, smelt) and 47403704145 (earth). The files are in `.practice/hosted-bench/<run>/`.
**Gap:** the air rune shop stop (about 20 ticks) is not measured. The Rimmington start failure on seed 8 is not traced.

## Strict solo: teleports on the fire loop

**Claim:** a Watchtower Teleport does not speed up the fire loop. The two banked legs share one bank, so no leg walks between Yanille and the fire altar. A one-trip loop that carries the essence there and teleports back costs at least 387 ticks for 28 essence, against 248-252 for the banked legs. The walk out alone (210 ticks) is more than the whole craft leg (116).
**Conditions:** hosted lockstep, seeds 7, 8, 9, run 47486777492, Magic 99, Agility 99, varp `itwatchtower` at 14.

| Leg | Ticks (seeds 7, 8, 9) | Case |
|---|---|---|
| Walk, Yanille bank to the fire ruins | 210, 210, 210 | `extra:walk-yanille-bank-to-fire-altar` |
| Watchtower Teleport from inside the fire altar, then walk to Yanille bank | 57, 57, 57 (cast 4, walk 53) | `extra:watchtower-tele-to-yanille-bank` |
| Walk, fire ruins to Yanille bank | fail: `no route (search over 45000 ms)` | `extra:walk-fire-altar-to-yanille-bank` |
| Walk, Yanille bank to Distentor and back | 11 and 12 | `extra:walk-yanille-bank-to-distentor`, `extra:walk-distentor-to-yanille-bank` |

- One-trip loop for 28 essence: a Distentor trip (132-136 ticks, 12 of them from Distentor to the bank) + the walk out (210) + the teleport back (57) is at least 387 ticks. With a free return it is still 330.
- The Watchtower Teleport lands on the Watchtower top (`magic_spells.dbrow` `tele_coord` 2_45_73_53_41 = 2933,4713,2). The ladder down (`watchladderdown`) goes to 2549,3112,1.
- The world planner prices the ladder at 1,603 (`shortcutTravel` in `packages/core/src/travel.ts`: straight-line distance + 3), and prices every other passage that jumps across the map the same way: the altar ruins and exit portals, spirit trees, the Shilo cart, the Wilderness levers and the trapdoors. So no planned route casts Watchtower Teleport.
- Chaos druids drop the runes: 2 law runes on 7 of 128 kills, 9 earth runes on 2 of 128 and 36 air runes on 3 of 128 (`chaos_druid.rs2`). The 1,281 kills of `herb-druids` give about 140 law and 180 earth runes. Aubury (`varrock.inv`, 2,000 earth runes) and Betty (`port_sarim.inv`, 1,000) also sell earth runes.

**Evidence:** `.practice/hosted-bench/47486777492/`.
**Gap:** the fire-ruins-to-Yanille walk has no route in the walker. The cause is not traced.

## Solo loop with no bank

**Claim:** a solo account trains Runecraft from 1 to 99 in about 40,600 ticks with no bank between the trips, against 47,403 to 48,588 ticks for the Distentor and the Fire altar on foot (`extra:rc-fire-ring-burst` holds that route's bank burst).
**Conditions:** hosted CI lockstep, seeds 7, 8, 9, Magic 99, Mining 99, a rune pickaxe, the body and law talismans.
- One trip: Wizard Cromperty to the mine, 24 essence, Falador Teleport, the Body altar, Ardougne Teleport. It takes 709 to 713 ticks for 4 trips (`extra:rc-body-teleport-loop`) and gives 4,500 XP.
- A trip spends 3 law, 3 air and 3 water runes. A worn staff of water pays the water runes. The pickaxe then takes their slot, so the load stays 24.
- One batch of 575 essence at the Law altar from level 54 makes the laws of all later trips.

**Evidence:** hosted runs 51696955163, 51701920097 and 51704461876; `packages/workers/src/runecraft/teleport-loop.ts`.
**Gap:** no live run.

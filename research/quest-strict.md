# Strict solo Ironman quest rows

This topic prices the quest rows of the strict solo Ironman plan (`packages/planner/src/ironman-boards.json`) from
route chains that start on a new account. A strict account trades with nobody and uses no helper account, except the
co-op partner of Shield of Arrav and Heroes' Quest. It gets items only from shops, ground spawns, kills and its own
gathering. The routes are in `scripts/measure/route-cases.ts`; `bun tools/hosted-route.ts <route> --seeds 7,8,9` runs
them on GitHub-hosted runners.

## The quest sweep is strict from a strict save

**Claim:** `aio-quester sweep <quest>` is strict when the bank holds only the account's own items. It stages the
quest's kit from that bank and gathers the rest from spawns, kills, NPCs, mines, fires and shops. **Conditions:** the
kit is the quest preset's pack (`packages/workers/src/quest/sweep-plan.ts` `needs`); the gather plan is
`packages/core/src/gather/plan.ts`. **Evidence:** route `ironman-qp-free-early`, segment 03-rj: the sweep picked the
cadava berries from a spawn and completed Romeo & Juliet in 472 ticks at seed 7
(`.practice/route-chain/ironman-qp-free-early/seed-7/03-rj.log`, `QUEST_SWEEP_GATHER_PLAN`). **Gap:** a quest whose kit
item has no source in the gather plan or a shop fails with `missing`; Prince Ali's balls of wool need a step before
the sweep (`scripts/route/strict-wool.ts`).

## qp-free-early: the six early free quests

**Claim:** the strict six quests (Romeo & Juliet, Shield of Arrav, Demon Slayer, Ernest the Chicken, Prince Ali Rescue,
Clock Tower) after The Restless Ghost and Witch's Potion take 7,427-7,586 ticks, not the 2,903-2,988 of the 99-skill
kit benches. **Conditions:** route `ironman-qp-free-early`, lockstep, from a new account; Shield of Arrav's Phoenix half
comes from a co-op partner (a bench companion on preset `quest_arrav_helper`), and the route counts the main account
only. **Evidence:** hosted run 47456100719, seeds 7, 8, 9: R&J 472/470/469, Arrav 230/230/228, Demon Slayer
2,197/2,120/2,050, Ernest 677/677/676, Prince Ali 2,915/3,138/3,040, Clock Tower 948/951/964; sums 7,439/7,586/7,427.
Demon Slayer's 25 bones are 850 ticks of chicken kills; Prince Ali adds a shop and spawn round (Port Sarim, Al Kharid,
Draynor), 288 ticks of shearing and spinning and a Prayer refill at Lumbridge; Clock Tower's sweep buys its bucket of
water at Shantay and takes the boats by Karamja to Ardougne (`QUEST_SWEEP_BOAT`). With the row measured, the planner's
realistic 21-board sum rises by about 64,000 ticks (`bun packages/planner/src/ironman-cli.ts --order`), since the row
delays almost every board.
**Gap:** each quest runs as its own sweep with its own bank trip; one combined tour of Varrock, Draynor and Al Kharid
is not measured.

**Claim:** a new account has 25 coins in its bank and none in its pack; Shield of Arrav's 600 coins pay for the later
quests' shops. **Conditions:** `scripts/route/strict-start.ts` (tutorial skip). **Evidence:** the start save's bank and
the R&J sweep's `WALK_FARE_FLOAT took 995x21`. **Gap:** none.

**Claim:** when Demon Slayer still kills for its bones with a weapon from the bank, the 25 bones, the weapon, the coins and the
law and fire rune need 29 slots. The sweep then leaves the runes in the bank (`demonRunesForBones` in `sweep-plan.ts`), and
the runner takes them at the Draynor bank. **Evidence:** seed 11 of 52652066903 stops with `input capacity short: free 22,
required 23`. **Cases:** `extra:sweep-demon-no-bones`, `extra:sweep-demon-20-bones`.

**Claim:** Demon Slayer at combat 3 needs a ranged answer to the dark wizards. Eleven dark wizards (levels 7 and 20,
huntrange 3 and 5) stand within about 5 tiles of Delrith; at combat 3 they attack, and single-way combat then refuses
Delrith ("I'm already under attack!"). Bare-handed chickens leave Strength 1 (melee max hit 1). The script buys Fire
Strike runes at Aubury (14 casts), casts at Delrith from east of the circle with Silverlight worn (magic kills Delrith
only then, `quest_demon/scripts/delrith.rs2:1`), steps back east to wait out combat when refused with no attacker in
view, and prays Protect from Melee while Delrith fights it. A foe is an NPC whose target is 32768 + the client's
`selfSlot`, so another player's fight does not divert the loop.
**Conditions:** Prayer 47 from The Restless Ghost; Delrith has 7 hitpoints (`quest_demon/configs/demon.npc`).
**Evidence:** local seed 7: the casts weakened Delrith and the quest completed (`DEMON_RUNES`, `DEMON_FIGHT`, `RESULT
ok qp=3`); without them the fight loop spent its 400 ticks with the account fighting one wizard at Strength 1. Without Protect from Melee, Delrith hits a
caster whose strikes miss to its hitpoint floor (hosted run 47439578264, seed 9); with 8 casts the runes ran out and
the 1-damage melee fallback walked into the circle (hosted run 47454201626, seed 7). **Gap:** the chickens train Attack
only; a sword wielded for them would train Strength and shorten both the kills and the fight.

**Claim:** 25 bones come faster from chickens than from bone spawns. **Conditions:** every chicken drops bones
(`npc_combat.param` `death_drop` default `bones`; `chicken.rs2`); the sweep from Varrock West Bank chose the bone spawn
at 3354,3426 and waited on it. **Evidence:** 25 kills and 25 drops in 850 ticks at the Lumbridge coop
(`QUEST_SWEEP_KILLS`); before that, 150 ticks at the fenced chickens near 3198,3355, which have no route. The gather plan
now waits on spawns only when enough lie nearer than the nearest animal, and the kill step skips an animal with no
route. **Gap:** the kills are bare-handed (the sweep's melee); the starter bronze sword is banked.

**Claim:** Draynor Manor's poison is reached through three plain doors (3106,3368, 3101,3371, 3099,3366). The route
planner's way is the closet door 3107,3367, which opens only with the closet key (`quest_haunted.rs2:31`), so a strict
sweep stood at it with no route. **Evidence:** the failed run's `cant_reach: Interacting with loc 131`; Ernest the
Chicken 676-677 ticks with the door sequence (hosted run 47456100719). **Gap:** the route tables still list the key door as passable.

**Claim:** Prince Ali's rope comes from Ned in Draynor (15 coins, `ned.rs2:53-71`); the nearest rope and wool shops are
in Ardougne, and the nearest rope spawns are on Karamja (2904,3152) and past Catherby (2786,3286). The wig's 3 balls of
wool are shorn in Fred's pen and spun in Lumbridge Castle (288 ticks). The Draynor jail guards (32 hitpoints, huntmode
`aggressive_melee`, `draynor.npc`) hunt an account below combat 53, and every NPC melee hit closes the player's dialog
before Protect from Melee blocks it (`npc_combat_melee.rs2:36` `if_close`). The guards spawn outside the jail, so the
account fills its Prayer at Lumbridge, waits for Keli (and Joe) inside, leads out a guard that wandered in, and shuts
the door (the live strict run's way, `.practice/ironman-live-run/sweep2-live.ts`); a guard that stays inside is shut
in and fought under Protect from Melee. **Evidence:** hosted runs 47439578264 to 47446200521 failed at the jail on one
or more seeds (guard hits cut the Keli and Joe talks, Protect from Melee ran dry, Joe left before the door shut); runs
47447162929 and 47456100719 pass all three seeds. Local seed 7 walked to the Karamja rope spawn (`QUEST_SWEEP_GATHER_WALK`
2904,3152) before Ned became the rope source; `strict-wool` took 288 ticks. **Gap:** Keli and Joe wander, so the jail
step's ticks vary by seed (2,915-3,207 for the whole quest across the passing runs).

## dorics-quest

**Claim:** Doric's Quest from a new account (the Rimmington ores, then the walk to Doric and the hand-in) takes
464-544 ticks. **Conditions:** route `ironman-strict`, segments 03-rimmington and 04-doric; the ores are 6 clay, 4
copper and 4 iron mined with the carried bronze pickaxe. **Evidence:** hosted runs 47430541620 and 47440232308 (the
second with the same segments as a separate route) both give ores 311/247/231 and walk and hand-in 233/232/233 ticks
at seeds 7, 8, 9. In the 21-board order Doric's Quest is the second row: 553-593 ticks from a new account (see the
21-board order below).

## waterfall: shadow spiders and a stop at stage 5

**Claim:** each shadow spider attack takes half the prayer points, hit or miss (`shadow_spider.rs2`
`shadow_spider_drain`), so a 10-Hitpoints account with no food can reach the fire giant door without the 8-point
reserve of the crossing. Both door checks then pray at the East Ardougne altar, and an account that stops at stage 5
outside the falls resumes in place by the ledge door. A stage 5 resume with 6 of 47 points takes 406-409 ticks to the
end, and with 47 points 246-256 ticks. **Conditions:** bench cases `extra:waterfall-ledge-resume-low-prayer` and
`extra:waterfall-ledge-resume-full-prayer` start at the barrel landing (2527,3413) at `%waterfall_quest` 5 with the
key, the amulet, the urn, a rope and 6 of each rune, Prayer 47, Hitpoints 10 and no food. The low case sets the current
prayer to 6 (`SaveConfig.current`). **Evidence:** live MoreHaggis plan-05-waterfall, tick record: 46, 23, 12, 6 points
on three spider attacks on the crate trip. Hosted run 50276079427, seeds 7, 8, 9: 6 of 6 cases pass, the low case with
`WATERFALL_RECHARGE points=47 tick=83 why=resume`. **Gap:** no practice run met a spider drain at the door, so the
altar trip of the second door check is proved by the source test only.

## waterfall: the guardians of Glarial's tomb

**Claim:** Protect from Melee cannot stop each attack of a guardian, so a visit can kill an account with 10 Hitpoints and Defence 1. A plain walk has a chance of about 1.2 to 1.3% a visit, and the walk of the route about 0.5%. From 15 Hitpoints one hit cannot kill.

- **Script:** three guardians (npc 1681) stand on 2528,9843, 2541,9845 and 2542,9819. When the melee roll of a guardian fails, a second roll against Magic defence decides, and no prayer stops its damage (`roving_tomb.rs2`). The rolls let 3.1% of the attacks through. The damage is 0 to 14, each value equally likely, so one attack kills at 10 Hitpoints in 1.04% of the cases. More crush defence makes the second roll more frequent.
- **Shield:** no NPC takes a new target for 8 ticks after a blow on the player, also a blow of 0. The prayer stops the skeletons and zombies of the tomb, so their blows keep the guardians off. The route goes to a skeleton within 5 tiles, or stands beside it, before it comes within 2 tiles of a guardian, and waits 14 ticks a visit at most (`packages/workers/src/quest/tomb-shield.ts`).
- **Measured:** about 2,000 visits of each walk with 30 Hitpoints (`extra:tomb-visits-strict-far`, `-near` and `-shield`, seeds 7 to 76, hosted run 52723226410). A hit of 10 or more counts as a death of the route's account.

| Walk | Visits | Ticks | Attacks a visit | Hits of 10 or more | Of all attacks |
|---|---|---|---|---|---|
| Coffin from the far side | 2,030 | 72.2 | 1.16 | 24 | 1.02% |
| Coffin from the near side (2543,9812) | 2,100 | 68.2 | 1.29 | 27 | 1.00% |
| Near side with the shield | 1,944 | 74.6 | 0.52 | 14 | 1.38% (error 0.37) |

- **Price:** the row with a death took about 990 ticks more than without one (two deaths against three rows, hosted runs 52715480471 and 52720644631). So one attack costs about 10 ticks, and the three walks cost about 84, 82 and 80 ticks.
- **No effect:** the corridor is 3 tiles wide, so no path goes round the guardians.
- **Live:** each swing shows effect 339, which only `roving_tomb.rs2` plays. The public repository of the live server holds the script (1567ee552). Two live records hold 11 swings at Defence 99 with Protect from Melee on, and all did 0 damage (`.practice/ticks/quest-roving/haggisnt-1798617633988` and `.practice/ticks/aio-skiller/haggisnt-1798587282168`). Practice records of the same fight have 186 hits in 775 swings (24%), so 11 swings without a hit have a chance of about 5%.
- **Gap:** no live record shows a hit through the prayer, so the second roll is not proved there.

## legends-quest: a stop at the rune wall

**Claim:** the druids of the preparation can spend the mind rune of the wall, because the quest attack casts a strike when
the pack holds its runes. The runes that `keepForQuest` names are no ammunition for it. **Conditions:** the run buys the wall
runes at the Magic Guild and holds 3 or more fire runes. **Evidence:** `extra:legends-wall-runes-bought`.
**Claim:** a Legends run that stops in the Kharazi trial cave before the Book of Binding resumes at the rune wall in
1273-1297 ticks to the end of segment B when the bank holds the 2 wall laws, and in 1644-1792 ticks when it holds none
(the Lundail trip). **Conditions:** bench cases `extra:legends-wall-resume` and `extra:legends-wall-resume-laws` start at
the rune door (2780,9305), stage 10, with the wall holding soul, mind, earth and one law (`%legends_bits` 7-10); the
second banks no law and no slash weapon, as live HaggisIron in plan-61. The route data has no edge through the trial
cave's quest locs, so the run leaves by the script's return path (`legendsCaveEscapeStep`). **Evidence:** hosted run
50270994626, seeds 7, 8, 9: 9 of 9 cases pass, each with `LEGENDS_WALL_RESUME {"placed":4,"laws":1}`. **Gap:** the run
cannot read `%legends_bits`, so the Lundail trip also buys a soul, mind and earth rune that the bank lacks.

## legends-quest: a death that takes a thing that comes once

**Claim:** the run goes on after a death at each stage that needs a thing the player gets once. **Conditions:** the account
stands in Lumbridge with an empty pack, and the supplies are in the bank. **Evidence:** hosted run 52759954431, seeds 7, 8, 9:
42 of 42 cases pass. The ticks run from Lumbridge to the end of the part that needs the thing.

| Lost | Way back | Case | Ticks on seeds 7, 8, 9 |
|---|---|---|---|
| book of binding | the gem room again, where the gems are clear after the first pickup | `extra:legends-lost-book` | 866, 993, 962 |
| golden bowl | gold, an anvil and the blessing | `extra:legends-lost-bowl-fire`, `extra:legends-lost-bowl-seeds`, `extra:legends-lost-bowl-tree` | 979, 1032, 901; 1919, 1923, 2107; 1416, 1420, 1510 |
| crystals of the heroes | only the heroes whose crystal is not in the furnace | `extra:legends-lost-crystals`, `extra:legends-lost-crystal-one` | 804, 840, 847; 880, 923, 895 |
| dark dagger, before the stab | the spirit under the boulder gives another | `extra:legends-lost-dagger-dark` | 2025, 1998, 2105 |
| glowing dagger, after the stab | a new dark dagger, which Ungadulu trades for the Holy Force spell | `extra:legends-lost-dagger-glowing` | 3066, 2975, 3080 |
| sacred water | the pool of the jungle | `extra:legends-lost-water` | 1150, 1098, 1002 |
| carved totem | another tree, or Gujuo after the last fight | `extra:legends-lost-totem`, `extra:legends-lost-totem-won`, `extra:legends-lost-totem-placed` | 1369, 1420, 1660; 1083, 1065, 971; 376, 379, 349 |
| gilded totem | Gujuo | `extra:legends-lost-gift` | 487, 502, 582 |
| finished map | Radimus | `extra:legends-lost-map` | 698, 684, 706 |

**Why the glowing dagger costs most:** Viyeldi comes no more once he is dead (`viyeldi.rs2`), so a second dagger cannot glow.
The spell needs a second way into the caves, with an orb and its charge.

## The finished live run against the plan

**Claim:** in IrnBru's finished end-to-end run, the quest sweeps cost 3.2 times the plan's quest rows; the skilling loops
cost 1.09 times their rows. Most of the extra quest ticks came from empty shops, failed attempts and idle time, not from
slow methods. **Conditions:** IrnBru, the Master Guide stage order (`scripts/ironman-live-run/`, sweep1-sweep15 then
loop-a, loop-c1, loop-b, loop-c2, loop-d) with shop runes, arrows and feathers where the shops had stock; the plan is the
Guide Static order of `bun packages/planner/src/ironman-cli.ts --mode=realistic`, rows mapped to the stage that completed
them. Hiscore time counts logged-in ticks only (`vendor/rs-sdk/server/engine/src/engine/World.ts` `advancePlaytime`
for players in `playerLoop`). **Evidence:** the `LEDGER ticks=` lines of `.practice/ironman-live-run/logs/<account>/<stage>.log`
(or the shared `logs/<stage>.log` of the runs before per-account logs)
(equal to `telemetry.jsonl`):

| Part | Plan ticks | Live ticks | Live / plan |
|---|---:|---:|---:|
| Quest sweeps 1-15 | 98,250 | 315,964 | 3.2 |
| Skilling loops | 125,330 | 136,456 | 1.09 |
| Hiscore Overall | 235,868 | 495,153 | 2.1 |

- loop-d made Runecraft XP at 19.3 a tick against the row's 19.4; loop-c1 and loop-b ran at the row rates.
- The logs hold 452 out-of-stock lines (runes, arrows, vials, eyes of newt, feathers, thread, a priest gown).
- At least 22,362 ticks were knight pickpocketing for coins or runes after Thieving 99 (`sweep8.log:36` is one
  11,180-tick attempt for 5.72M Thieving XP).
- The ledger counts 152,046 idle logged-in ticks (31%). 42,733 logged-in ticks have no ledger line; their cause is not
  known.
- Thieving finished at 14.76M XP and Attack at 8.28M, where 99 is 998,458.

The strict qp-free-early chain above shows the same gap without the shops: 7,427-7,586 strict ticks against
2,903-2,988 for the kit benches.

### The 21-board order from a new account

Route `ironman-board-order` (`scripts/measure/route-cases.ts`) runs 19 plan rows and 3 setups from a new account, each
segment from the logout save of the one before. The rows through tourist-trap, grand-tree and monkey-madness follow
`bun packages/planner/src/ironman-cli.ts --mode=realistic --order`; fm-30-unlock (plan row 13) has no segment.
merlins-crystal, holy-grail and dragon-slayer run after monkey-madness. With their strict ticks the plan puts them at
rows 31, 58 and 32 (rank sum 420, `packages/planner/src/ironman-seeds.json`).
**Evidence:** hosted run 47522800480, seeds 7/8/9 (totals 38,011, 36,735 and 38,421 ticks); the ticks are in each row's
`strict` proof in `packages/planner/src/ironman-boards.json`. A row with setups counts their ticks in its proof.

| Row | Strict ticks (seeds 7 / 8 / 9) | Earlier price |
|---|---|---|
| restless-ghost | 523 / 523 / 532 | 554-570 (kit bench) |
| dorics-quest | 570 / 593 / 553 | 464-544 (route `ironman-strict`) |
| waterfall | 2,114 / 2,100 / 2,103 | 1,003-1,080 (kit bench) |
| tree-gnome-village | 1,254 / 1,307 / 1,222 | 628-705 (kit bench) |
| fight-arena | 796 / 864 / 960 | 628-754 (kit bench) |
| imp-catcher | 3,826 / 1,857 / 3,829 | 1,272-3,741 (kit bench) |
| vampire-slayer | 996 / 988 / 981 | 310-338 (kit bench) |
| cooks-assistant | 471 / 470 / 471 | 394-401 (route `ironman-strict`) |
| monkey-madness-wool (setup) | 218 / 220 / 221 | - |
| thieve-knights | 2,422 / 2,508 / 2,398 | 722 XP a tick (Lv99 cold bench) |
| smith-15-unlock | 1,047 / 1,034 / 1,031 | 200-450 setup (estimate) |
| knights-sword | 2,454 / 2,444 / 2,443 | 887-922 (kit bench) |
| dragon-slayer-nails (setup) | 797 / 847 / 958 | - |
| witchs-house | 1,002 / 1,054 / 1,005 | 432-480 (kit bench) |
| fletch-10-unlock | 587 / 760 / 703 | 527-762 (the same row before thieve-knights) |
| tourist-trap | 1,847 / 1,779 / 1,802 | 1,151-1,624 (Master Guide) |
| grand-tree | 2,726 / 2,717 / 2,773 | 2,291-2,459 (kit bench) |
| monkey-madness | 4,494 / 4,235 / 4,539 | 3,985-4,413 (kit bench) |
| merlins-crystal | 2,070 / 2,161 / 1,985 | 703-897 (kit bench) |
| holy-grail | 3,358 / 3,437 / 3,425 | 1,272-1,479 (kit bench) |
| dragon-slayer-food (setup) | 280 / 780 / 443 | - |
| dragon-slayer | 4,156 / 4,054 / 4,041 | 1,355-1,577 (kit bench) |

thieve-knights trains Thieving 57 (54,375 XP) to 99 in 2,105-2,215 worker ticks: 426-448 XP a tick with a strict
account's baker's food, stalls and bank trips.

What a strict account meets on this route, and what the route does about it:

- White Wolf Mountain refuses a 10-Hitpoints account. The sweep takes the Port Sarim-Karamja-Brimhaven-Ardougne
  boats (60 coins), so Waterfall keeps one rope and the bank stop stays outside the Al Kharid toll.
- The East Ardougne guard dogs refuse the walk north of the dock even with food (maximum Hitpoints at or under the
  floor line). The sweep walks that leg with Protect from Melee on.
- Glarial's tombstone refuses every weapon, tool, armour piece, rune, ball of wool, log and leather in the pack or worn.
  The route keeps the bronze axe and four balls of wool, so the Waterfall script drops and picks up all of them.
- The Imp Catcher beads are random drops, so imp-catcher spans 1,858 to 3,829 ticks across the seeds.
- Thieving at the knights can run out of baker's food. A knight and a guard dog then send the HP floor into its stop.
  `scripts/route/retry-safe-stop.ts` starts the worker again.
- The Knight's Sword needs two iron bars and a redberry pie that no shop sells. smith-15-unlock smelts the bars (an
  iron smelt fails half the time, so its ticks vary most), and the sweep bakes the pie from Wydin's flour, redberries
  and the palace kitchen. `extra:smith-15-witch` starts at Witch's House with a knife and a bronze axe in the bank.
  It checks that the worker cuts a log near Falador west bank, uses the knife to reset mining and banks both bars.
  `extra:smith-15-banked-ore` starts with both ores in the bank. The bank must close before the casts, because the server
  refuses a spell on an item while the bank is open (52301258235 failed, 52302122863 passes).
- **Meals of Horror from the Deep:** an account that owns less than 100 Hitpoints in meals buys up to 2 swordfish, 3 lobsters
  and 4 tuna from Alfonse on the Barcrawl (`horrorMealStop` in `passing-stops.ts`). The bank held no meal at that quest in 6
  of 33 practice routes, and the poisoned one lost the fight. Five meals went into the poison of one spider in hosted run
  52670623080 seed 14, and that account died too. So with the cut `horror-meals` an account that ends Scorpion Catcher hurt,
  or poisoned with no dose, steals cakes first (`stall-cakes.ts hurtCakes`), and the quest eats to 75 before Jossik calls the
  daughter. Cases: `extra:sweep-scorpion-meals-short` buys, `extra:sweep-scorpion-meals-owned` does not.
- The prayer altar search gives each altar a share of its budget: a far altar that ranked first spent the whole
  budget, and tree-gnome-village failed "no reachable safe prayer altar" (`packages/core/src/altar-catalog.ts`).
- The Tourist Trap's Rowdy Guards (huntmode=cowardly, huntrange=1) attack a player within 1 tile. Three wander by the
  path from the camp gate to the slave and six stand in the mine, and each swing closes the player's dialog
  (npc_combat_melee.rs2:36). A camp or mine step ends when one attacks; the script kills it unarmed and tries again.
- The Tourist Trap rolls skills that take items or Hitpoints on a fail. The dart takes 10 feathers a try and passes 85 of
  256 at Fletching 13, so the sweep packs 100 feathers (`rollQuestPack`). Each mine cart passes 101 of 256 at Agility 1,
  so the script gives each cart 24 tries.
- Monkey Madness needs a gold bar and a ball of wool for the amulet, and no shop or spawn counts for the wool.
  `scripts/route/strict-wool.ts` spins one at Lumbridge; quest-mm.ts takes the bar and the wool from the Grand Tree
  bank and banks the rest of the pack before it buys the gnome meals.
- Holy Grail's preset wields a rune scimitar that a strict account does not own. The sweep wields the best owned melee
  weapon (`withOwnedWeapon`, Excalibur here).
- Dragon Slayer's ship takes 12 steel nails (lady_lumbridge.rs2:67) and no strict source sells them.
  `scripts/route/steel-nails.ts` mines iron and coal in the dwarven mine, smelts 6 steel bars at Falador and smiths the
  nails on Doric's anvil.
- The only lobster pot spawn (2608,3397) is inside the Fishing Guild (Fishing 68). The gather plan skips tiles in a
  guild the account cannot enter (`SKILL_GATED_AREAS`, Fishing Guild and Mining Guild); the sweep buys the pot.
- With no law rune the Falador and Lumbridge teleports are walks, and the walker has no route out of the Oracle's chest
  room or Melzar's chest room. quest-dragon.ts steps back through the magic door, and leaves the maze by its cellar
  ladder, exit door and Melzar's key on the maze door.
- Elvarg's breath gets past the anti-dragon shield (10 at most, elvarg.rs2). `scripts/route/stall-cakes.ts` steals 6
  cakes at the Ardougne stalls; the sweep keeps pack meals for a quest fight (`keepsFightMeal`).

**Gap:** 45 of the plan's steps have no strict route chain; the next rows in plan order are fm-30-unlock,
wc-3t-draynor, fm-willows, druidic-ritual and herb-34-unlock. The dragon-slayer gather mines its clay at Rellekka
(2680,3707) first, where 7 tries got none, then at Ardougne: about 380 idle ticks. Rows priced from kit benches (qp-early-xp, qp-mid-skilling,
qp-frem-ikov-misc, regicide and others) are lower bounds. smith-15-unlock's train rate is an estimate: its strict
ticks are measured, and its setup holds the rest. Regicide's script casts three teleports
(`scripts/generated/quest-regicide.ts`), which need law runes the strict account does not have at that step.

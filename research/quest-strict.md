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
Clock Tower) after The Restless Ghost and Witch's Potion take about 7,400 ticks, not the 2,903-2,988 of the 99-skill kit
benches. **Conditions:** route `ironman-qp-free-early`, lockstep, from a new account; Shield of Arrav's Phoenix half
comes from a co-op partner (a bench companion on preset `quest_arrav_helper`), and the route counts the main account
only. **Evidence:** local seed 7: R&J 472, Arrav 231, Demon Slayer 2,187, Ernest 682, Prince Ali 2,867, Clock Tower
964 ticks (`.practice/qpfree/chain11.log` in the worktree). Demon Slayer's 25 bones are 850 ticks of chicken kills;
Prince Ali adds a shop and spawn round (Port Sarim, Al Kharid, Draynor) and 288 ticks of shearing and spinning; Clock
Tower's sweep buys its bucket of water at Shantay and takes the boats by Karamja to Ardougne (`QUEST_SWEEP_BOAT`).
**Gap:** the hosted three-seed figures are in the row's `strict` field.

**Claim:** a new account has 25 coins in its bank and none in its pack; Shield of Arrav's 600 coins pay for the later
quests' shops. **Conditions:** `scripts/route/strict-start.ts` (tutorial skip). **Evidence:** the start save's bank and
the R&J sweep's `WALK_FARE_FLOAT took 995x21`. **Gap:** none.

**Claim:** Demon Slayer at combat 3 needs a ranged answer to the dark wizards. Eleven dark wizards (levels 7 and 20,
huntrange 3 and 5) stand within about 5 tiles of Delrith; at combat 3 they attack, and single-way combat then refuses
Delrith ("I'm already under attack!"). Bare-handed chickens leave Strength 1 (melee max hit 1). The script buys Fire
Strike runes at Aubury (8 casts, 172 coins), casts at Delrith from east of the circle with Silverlight worn (magic
kills Delrith only then, `quest_demon/scripts/delrith.rs2:1`), and prays Protect from Melee while Delrith fights it.
**Conditions:** Prayer 47 from The Restless Ghost; Delrith has 7 hitpoints (`quest_demon/configs/demon.npc`).
**Evidence:** local seed 7: the casts weakened Delrith and the quest completed (`DEMON_RUNES`, `DEMON_FIGHT`, `RESULT
ok qp=3`); without them the fight loop spent its 400 ticks with the account fighting one wizard at Strength 1. Without Protect from Melee, Delrith hits a
caster whose strikes miss to its hitpoint floor (hosted run 47439578264, seed 9). **Gap:** the chickens train Attack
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
Chicken 682 ticks at seed 7 with the door sequence. **Gap:** the route tables still list the key door as passable.

**Claim:** Prince Ali's rope comes from Ned in Draynor (15 coins, `ned.rs2:53-71`); the nearest rope and wool shops are
in Ardougne, and the nearest rope spawns are on Karamja (2904,3152) and past Catherby (2786,3286). The wig's 3 balls of
wool are shorn in Fred's pen and spun in Lumbridge Castle (288 ticks). The Draynor jail guards (32 hitpoints, huntmode
`aggressive_melee`, `draynor.npc`) hunt an account below combat 53, and a hit, even a blocked one, closes the Keli talk;
the account prays Protect from Melee inside and fights a guard until it dies. **Evidence:** hosted run 47439578264,
seed 8: the guards cut the Keli talk 4 times and the account fell to its hitpoint floor; local seed 7: the sweep
walked to the Karamja rope spawn (`QUEST_SWEEP_GATHER_WALK` 2904,3152) and `strict-wool` took 288 ticks. **Gap:** the
guard fight spends 20 Fire Strikes of runes; luring the guards out and shutting the jail door (the live run's way,
`.practice/ironman-live-run/sweep2-live.ts`) would spend none.

## dorics-quest

**Claim:** Doric's Quest from a new account (the Rimmington ores, then the walk to Doric and the hand-in) takes
464-544 ticks. **Conditions:** route `ironman-doric`; the ores are 6 clay, 4 copper and 4 iron mined with the carried
bronze pickaxe. **Evidence:** hosted run 47440232308: ores 311/247/231, walk and hand-in 233/232/233 ticks at seeds
7, 8, 9. **Gap:** the route starts after Witch's Potion; the 21-board order puts Doric's Quest after the Ardougne
thieving rows, so the walk to Rimmington differs.

# The dagger gang: behaviour record and bench clones

Goondelf, Ligma and Sugma are the accounts of another owner that kill our accounts in the Wilderness
([Rivals: the dagger gang](pvp-fight-loop.md#rivals-the-dagger-gang)). This file is the record of what each gang
account does, with the evidence for each value. The bench clones of the gang take their numbers from the record.
The counts in this file are those of the committed data files.

## Who we fight

The owner's rules, in `packages/workers/src/pvp/pk-names.ts` (`playerPolicy`):

| Rule | Accounts | What our accounts do |
|---|---|---|
| `gang` | The 49 accounts of the gang (`GANG_ACCOUNTS`), Goondelf, Ligma and Sugma among them | Always a target, with no first hit: a fight starts when the gang account attacks one of ours, so we take no PK skull. The gang attacks our accounts by itself. |
| `peace` | The Bennett accounts (`bennettsw01` to `bennettsw49`, `bennettmax` and the other specialists of that owner) and the anti-gang accounts (a gang name in the name: Killgoondelf, Ripligma, Sugmaslayer; and `pkrevenge*`) | No first hit. One that attacks us is fought and killed. |
| `other` | Everyone else | The worker's own rules. |

Where the rules act:

- `fightPlayer` (`fight.ts`) turns the never-skull gate on for a `gang` or `peace` target in every worker: no attack
  leaves until the target attacks this account.
- `verdict` and `pickTarget` (`hunt-kits.ts`): such a player is `no first hit`; the attacker of the account is still
  taken first.
- `pk-squad.ts`: the default `TARGETS` is the 49 gang accounts. The provocation record runs in each member; a `gang` or
  `peace` account stays out of the target choice until it attacks, also with `NEVER_SKULL=0`, and a `peace` account is
  an interloper only after it attacks.
- The bench clones log in with bench names, so `NEVER_SKULL=0` still measures focus fire on the bench.

## Files and tools

| File | Content |
|---|---|
| `scripts/pk-gang-record/goondelf.json`, `ligma.json`, `sugma.json` | One gang account: levels, kit, attack, prayer, eating, movement, choice of player, retreat, death, schedule |
| `scripts/pk-gang-record/group.json` | The three as a group: the post, the pile-on, the chase of our accounts, the unknowns |
| `scripts/pk-gang-record/squad-candidate.json` | The squad that the climb ranks first, as arguments of `scripts/pk-squad.ts` |
| `scripts/measure/pk-gang-record.ts` | Builds the four files from the sources (`build`), lists the tick records (`scan`), saves the hiscore pages (`hiscores`) |
| `scripts/measure/pk-gang-collect.ts` | Records the gang from the public world feed: one socket, the roster and one rectangle that follows the gang |

Each value in a data file is a finding with a status:

- `measured`: a value from a source on this PC, with its sample size `n` and its evidence.
- `reported`: a value from a run whose raw data is not on this PC.
- `unknown`: no data shows the value. The finding names the observation that closes it (`closes`) and the range that
  the bench copy takes in its place (`cloneRange`).

The sources are in the main checkout:

- `.practice/rival-dds/trace-3.jsonl` and `trace-long-1.jsonl`: the whole Wilderness for 6,540 and 107,920 ticks (13 hours).
  The long trace holds one live meeting of our account Mightyrod with the three at the post.
- `.practice/gang-record/feed-*.jsonl`: the files of the collector.
- `.practice/gang-record/hs-<name>-<day>.html`: the hiscore pages.
- `.practice/ticks/`: the tick records of our accounts. The `scan` mode lists the records with a gang account near
  our account in the Wilderness.

A server tick is 400 ms: 10 ticks between two roster frames take 4,017 ms.

To build the record again:

```
bun scripts/measure/pk-gang-collect.ts 12 <main checkout>/.practice/gang-record
bun scripts/measure/pk-gang-record.ts hiscores --data <main checkout>
bun scripts/measure/pk-gang-record.ts scan --data <main checkout>
bun scripts/measure/pk-gang-record.ts build --data <main checkout>
```

## Findings

Each row is: claim, conditions, evidence path, gap. The evidence path is a key of the data files. Counts are for
Goondelf, Ligma and Sugma in that order.

### Kit and levels

| Claim | Conditions | Evidence | Gap |
|---|---|---|---|
| Attack, Strength, Defence and Hitpoints are 99. Prayer is 99, 90 and 90. Magic is 37, 28 and 28. Ranged and Herblore have no level. | Two hiscore pages six days apart show the same combat levels. | `levels.skills` | None. |
| The worn items are a black wizard hat, a monk's robe top and bottom and a dragon dagger (p). | 1,288, 1,376 and 1,145 appearance blocks hold that set. One block of Sugma after its death holds the hat and the dagger only. | `kit.worn`, `death` | The pack is not in the feed. |
| The dagger poison starts at 4. | 108 poison splats of 4 and 12 of other sizes on players within 2 ticks of an attack. | `kit.weaponPoison` | None. |
| The food heals 20: a shark. | 27 eats with a splat before and after each one. | `kit.food` | None. |
| The pack holds 11 sharks (Goondelf) and 13 (Sugma). | The eats of the live meeting, in which the food of both ran out. | `kit.foodCount` | One meeting. A refill at the bank would add to the count. The pack of Ligma is `unknown`: it ate 6 and its food did not run out. |
| A gang account also plays the eat animation when it needs no Hitpoints. | 8 such animations at 96 Hitpoints or more, or far from a fight. A drink plays the same animation (`anti_poison.rs2:3`). | `kit.consumesNotForHitpoints` | The item is `unknown`: a potion or a food item from loot. |
| A Strength prayer is on, and no Strength potion is in use. | The highest attack splat on a player with no Protect from Melee is 20, 19 and 18. The highest special splat is 23, 23 and 22. The limits are 21 and 24 with Ultimate Strength, and 25 and 28 with a super strength too (`pvp_melee.rs2:31-33`). | `attack.damage` | A potion in a fight that the traces do not hold. |

### Attack and special

| Claim | Conditions | Evidence | Gap |
|---|---|---|---|
| The dagger attacks each 4 ticks. | 1,042 of 1,138, 991 of 1,165 and 876 of 975 intervals are 4 ticks. | `attack.ticksBetweenAttacks` | None. |
| An eat delays the next attack by 3 ticks. | 21 of 22 intervals with an eat between the two attacks are 7 ticks. | `attack.ticksBetweenAttacksWithAnEat` | None. |
| 12% to 14% of the attacks are specials. | 141 of 1,158, 162 of 1,222 and 147 of 1,021 attacks. | `attack.specials` | None. |
| The first special is the second attack of a fight in most fights. | The count of attacks before the first special is 0 in 43 fights, 1 in 91 and 2 in 13, of 162 fights with a special. | `attack.specials.attacksBeforeTheFirst` | None. |
| A gang account does not keep the special for a low target. | The Hitpoints of the player before a special are spread over all levels: 96 of 450 specials at 90 to 99, 22 at 39 or less. | `attack.specialAtTargetHp` | None. |
| A gang account attacks a player that runs. | In 2,619 of 3,089 pairs of attacks the player moved between the two attacks. In 689 pairs it moved 8 tiles. | `targets.targetTilesMovedBetweenTwoAttacks` | None. |

### Prayer

| Claim | Conditions | Evidence | Gap |
|---|---|---|---|
| A gang account turns on the protect prayer for the weapon that it sees, 1 to 4 ticks after the weapon change. | The opponent faced the gang account: 1 tick in 41 changes, 2 in 30, 3 in 9, 4 in 5. | `prayer.ticksFromWeaponChangeToPrayer` | Our account Mightyrod is the opponent in most samples. |
| Many weapon changes get no prayer change before the next weapon change. | 33, 5 and 18 weapon changes with no change in 8 ticks, against 17, 10 and 58 with one. | `prayer.ticksFromWeaponChangeToPrayer.noChangeIn8Ticks` | The cause is `unknown`: a slow reaction or no prayer points. |
| Against a bow and a dagger in strict turns the right prayer is on at few attacks. | Goondelf 1 of 55 attack animations, Ligma 1 of 16, Sugma 37 of 95. | `retreat.prayedAgainst` | One live meeting. |
| A protect prayer goes off 3 to 61 ticks after it came on, when no other protect prayer replaces it. | 36 holds: the median is 15 to 18 ticks. | `prayer.ticksAProtectPrayerStaysOn.toOff` | None. |
| A gang account does not flick its protect prayer. | 14 of 139 holds last 2 ticks or less. | `prayer.ticksAProtectPrayerStaysOn.twoTicksOrLess` | A prayer with no head icon is not in the feed. |
| The Monastery is the place where the gang goes more often than the Chaos Temple altar. | 13 visits to the Monastery and 8 to the altar in 14 hours. | `prayer.monasteryVisits`, `prayer.chaosAltarVisits` | The prayer points are `unknown`. |

### Eating

| Claim | Conditions | Evidence | Gap |
|---|---|---|---|
| A gang account eats at 74 Hitpoints or less, and at no higher level. | 33 eats with a splat in the 20 ticks before: 43 to 74 Hitpoints. The median is 66, 64 and 71. | `eating.hpAtEat` | The live meeting holds most of the 33. |
| The eat comes 2 to 4 ticks after the splat in 20 of 33 eats, and 7 to 14 ticks after it in 10. | Counted from the first splat that left 74 or less. The other 3 eats come 37 to 78 ticks after it. | `eating.ticksFrom74HpOrLessToTheEat` | None. |
| A gang account does not eat two items in one tick. | No two eats are 3 ticks or less apart, of 41 eats. | `eating.eatsWithin3TicksOfAnEat` | None. |

### Movement

| Claim | Conditions | Evidence | Gap |
|---|---|---|---|
| The post is (3078, 3640), Wilderness 16, a single-way tile. A gang account stands on it in 64% to 68% of the frames. | 12,349 roster frames. | `group.post`, `movement.place` | None. |
| One gang account is away while two stand on the post in 21% of the frames. All three are away in 22%. | 12,349 frames: 0 away 6,065, 1 away 2,545, 2 away 982, 3 away 2,757. | `group.accountsOffThePostInOneFrame` | The rule that sends one account or three is `unknown`. |
| A gang account leaves the post about 200 times in 14 hours. An attack follows in 38, 50 and 49 of the trips. | The trips with no attack go to a player that leaves the Wilderness, or to the tile (2934, 3516). | `movement.trips` | None. |
| The first attack comes 6 to 419 ticks after the leave. The median is 136, 76 and 96 ticks. | The player is 4 to 317 tiles from the post. The median is 107, 68 and 109 tiles. The edge north of Edgeville is 112 tiles from the post. | `movement.trips.ticksFromLeaveToFirstAttack` | None. |
| A gang account is back on the post 13 to 1,724 ticks after its last attack. The median is 125 to 143 ticks. | 137 trips with an attack. | `movement.trips.ticksFromLastAttackToPost` | None. |
| 98% of the steps are run steps. | 104,498 run steps and 2,334 walk steps. | `movement.steps` | None. |
| A gang account goes up to 323, 317 and 422 tiles from the post. | Roster frames. | `movement.farthestFromPost` | None. |

### Choice of player

| Claim | Conditions | Evidence | Gap |
|---|---|---|---|
| The gang attacks each player that the game lets it attack near the post. | No such player stood 5 frames or more within 30 tiles of a manned post with no attack. | `group.targets.attackableAndNotAttacked` | None. |
| A player of combat 26 to 64 near the post is not a player that the game allows. | The game allows an attack only within as many combat levels as the Wilderness level of the tile. | `group.targets.combatRule` | None. |
| The attacked players have combat 78 to 126. 156 of 236 fights are on a combat 126 player. | The first attack of each fight. | `group.targets.combatOfAttacked` | None. |
| With two or three players in range, the first player attacked is the nearest to the post in 14 of 24 trips. | The players in range at the frame of the leave. | `targets.rankByDistanceFromPostOfTheFirstTarget` | 24 trips. The rule is `unknown`. |
| A gang account keeps its player. | 4 changes to a new player within 40 ticks, in 3,401 attacks. | `targets.targetChange` | None. |
| On a multi-way tile two or three gang accounts hit one player in the same 4 ticks. On a single-way tile one does. | Multi-way: 419 attacks by two and 278 by three, of 1,132. Single-way: 17 of 2,269 by two. | `group.pileOn` | None. |
| A player with no armour on a multi-way tile dies 9 to 20 ticks after the first hit. | 8 kills by two or three gang accounts. | `group.pileOn.kills` | None. |

### Retreat, death and return

| Claim | Conditions | Evidence | Gap |
|---|---|---|---|
| With its food gone, Goondelf attacked for 27 ticks from 39 Hitpoints, then left at 26 Hitpoints from Wilderness level 15. It was out of the Wilderness after 91 ticks and back on the post after 1,431. | The live meeting. | `goondelf.json` `retreat.at40HpOrLess` | One sample. |
| With its food gone, Sugma attacked from 36 Hitpoints to its death 36 ticks later. | The live meeting. | `sugma.json` `retreat.at40HpOrLess` | One sample. The rule that picks retreat or fight is `unknown`. |
| A dead gang account appears at Lumbridge (3222, 3218) and is back on the post after 1,154 ticks in its full kit. | The death of Sugma in the live meeting. | `sugma.json` `death`, `group.returnToPost` | One sample. After its walk out Goondelf was back after 1,431 ticks. |
| A gang account attacks with melee only. | No animation of a gang account is a cast or a shot, of all its animations. | `kit.runes`, `attack.animations` | None. |
| A skull stays about 2,000 ticks after the last attack on a new player. | 54 skulls: the median is 2,028 to 2,060 ticks. | `skull` | Whether Protect Item is on is `unknown`. |

### Reaction to our accounts

| Claim | Conditions | Evidence | Gap |
|---|---|---|---|
| A gang account runs after an account of ours that runs, and it does not catch it. | Three combat 126 accounts ran 132 to 138 tiles from (3065, 3659) to the Wilderness edge. Two gang accounts ran after each one and stayed 5 to 15 tiles behind. Our accounts lost no Hitpoints. | `group.nearOurAccounts` | Three walks on one day. |
| A gang account runs across multi-way tiles in a chase. | In the same three walks the gang accounts stood on multi-way tiles in 177 chase ticks. | `group.followsIntoMultiWay` | A fight on a multi-way tile against a squad is `unknown`. |
| After the impact of an Entangle, no gang account attacked in the next 60 ticks. The first step came 5 to 38 ticks after the impact. | 5 impacts by other players. | `targets.frozen` | Bind and Snare have no sample. The caster and its distance are not measured. |
| The gang meets a squad on its walk in, and each gang account fights one of ours on single-way tiles. | Two squad pilots: 4 and 6 kills, 249 and 260 Hitpoints lost a kill, fights of 114 to 386 ticks. | `group.walkIn` (`reported`) | The pilot logs are not on this PC. |

### Schedule

| Claim | Conditions | Evidence | Gap |
|---|---|---|---|
| All three are online in each hour that the traces hold. | The hours 04 to 17 UTC of one day and one hour of a second day. | `schedule` | The other hours and the days of a week are `unknown`. The collector closes this gap. |

## The clones

`packages/workers/src/pvp/pk-gang-clone.ts` turns the record into a clone of each gang account. A clone has no number of its own.

| Part of a clone | Source in the record | Goondelf | Ligma | Sugma |
|---|---|---|---|---|
| Levels | `levels.skills` | Prayer 99, Magic 37 | Prayer 90, Magic 28 | Prayer 90, Magic 28 |
| Sharks | `kit.foodCount` | 11 | 17: the middle of its range of 6 to 28 | 13 |
| Eat level | the median of `eating.hpAtEat` | 66 | 64 | 71 |
| Style | `kit.runes`: no cast and no shot | melee | melee | melee |
| Special | the highest band of `attack.specialAtTargetHp` | at any Hitpoints | at any Hitpoints | at any Hitpoints |
| Prayer wait, as weights of 0, 1, 2 and 3 extra ticks and of no change in the window | `prayer.ticksFromWeaponChangeToPrayer` | 7, 9, 1, 0 and 33 | 6, 1, 3, 0 and 5 | 28, 20, 5, 5 and 18 |
| Flick | `prayer.ticksAProtectPrayerStaysOn`: under half of the holds are 2 ticks or less | no | no | no |
| Walk out with the food gone | `retreat.at40HpOrLess` of the account itself | at 26 Hitpoints | 33: the middle of its range of 26 to 40 | no: it fought to its death |

A value of one account is never the sample of another account. An account with a sample keeps it in every mode.
An account with no sample has a range in its record:

- The pack of Ligma: from its 6 eats in a fight in which its food did not run out, to the 28 slots of a pack.
- The walk out of Ligma: from the lowest Hitpoints at the last attack of an account that walked out (26), to the 40
  Hitpoints at which the measure starts.

A mode takes one end of a range. Only Ligma has ranges, so a mode changes Ligma only:

| Mode | Ligma walks out at | Ligma has sharks |
|---|---|---|
| `seen` (the base) | 33 | 17 |
| `retreat` | 40 | 17 |
| `stand` | never | 17 |
| `lean` | 33 | 6 |
| `full` | 33 | 28 |

The profiles are `clone-goondelf`, `clone-ligma` and `clone-sugma`, each with `-retreat` and `-stand`.
`packages/workers/src/pvp/pk-spar.ts` builds one on the first use of its name, so a script that names no clone reads no record.

The squad script gives every gang account one set of options. So a squad case uses the pooled options of the three
clones (`pooledProfile`): the prayer waits and the eat levels as one, and the highest walk out of the three. Each
clone keeps its own levels and sharks. In a squad case the modes are these:

| Mode | Each of the three clones walks out at | Ligma has sharks |
|---|---|---|
| `seen` (the base) | 33 | 17 |
| `retreat` | 40 | 17 |
| `stand` | never | 17 |
| `lean` | 33 | 6 |
| `full` | 33 | 28 |

So in a squad case Goondelf and Sugma do not have their own walk out. A profile for each gang account in the squad
script closes that.

The bench cases:

| Case | What it runs |
|---|---|
| `extra:clone-live-check-x1`, `extra:clone-live-check-noanti-x1` | The live meeting again: one of ours against the three clones on the post |
| `extra:clone-solo-<name>-x2` | One of ours in the kit of the squad pilots against one clone, 2 meetings |
| `extra:clone-3v3-walkin-x1`, `extra:clone-4v3-walkin-x1` | The squad from the Edgeville bank to the multi-way post, the clones hunting it, each clone on its own one of ours |
| `extra:clone-cycle-solo-x1` | 30 game minutes of one account: kill, pick up, bank trip, return |

## The live check

One hour of the public world feed, read only (no login): `scripts/measure/pk-gang-collect.ts 1` on the three names and a
full roster each minute for 61 minutes, 59 roster frames, 1,044 to 1,071 players online. The files are in
`.practice/live-check/` of the checkout that ran it; `pk-gang-drift.ts feed` and `pk-rival-feed.ts digest` read them.

| Claim | Evidence | Gap |
|---|---|---|
| All 49 gang accounts were online in every frame, at combat 125 or 126. Only Goondelf, Ligma and Sugma entered the Wilderness; about 30 others stood on 3476,9495 to 3476,9501 (an underground tile) and most of the rest near 3260 to 3310, 3110 to 3230. | 59 roster frames | What the other 46 do there. |
| No Bennett or anti-gang account entered the Wilderness. The 49 `bennettsw` accounts (total level 1,881, 145 quest points, combat 126) stood near 2640 to 2670, 3280 to 3312; about 21 anti-gang accounts (combat 122 to 124) near 2816 to 2860, 3424 to 3446. | 59 roster frames; `research/hiscores-live.json` | One hour. |
| The three stood on the post 3078,3640 in 39.7%, 39.7% and 38.6% of the frames, against 64% to 68% in the record (`DRIFT` for Goondelf and Sugma). They left as a group of three, running 2 tiles a tick, and went down to Wilderness 46. | `pk-gang-drift.ts feed`: 899 frames each | The hunts of one player (below) may be the cause. |
| 56 fights in the hour, 451 attacks, 80 specials (18%; Ligma 22.8% against 13.3% in the record, a `DRIFT`), 392 of 399 attack intervals of 4 ticks, 3 players killed, no gang death, no eat (lowest Hitpoints 81). The highest hit was 22 with no protect prayer and 12 through one. | `pk-rival-feed.ts digest` | None. |
| 36 of the 56 fights were on one player with a rune pickaxe, chased between Wilderness 46 and 10 again and again. | The digest | Whether it mined the runite rocks there. |
| Against a team of four in one kit (rune full helm, chainbody and platelegs, an adamant scimitar or a dragon longsword) the three split, one on each of three players, on the multi-way tile 3039,3699 for about 210 ticks, each with Protect from Melee; the team left with no death. | The digest; the tiles of the samples | One meeting. The pile-on of the record (`group.pileOn`) was on players alone. |

Combat levels, worn sets, attack timing and the highest hits match the record. The bench cases of the gang hold the post,
the kit and the timing; the more time off the post and the more specials of Ligma are not in the clones.

## Fidelity

The engine of a clone case serves the world feed (`WORLD_FEED=true`). `packages/workers/src/pvp/pk-gang.ts` writes the feed beside
the case output (`SPAR_FEED`) and prints the measures of each meeting into the case log (`FEED_MEETING`).
`scripts/measure/pk-gang-fidelity.ts` reads the bench feed and the live trace with one reader, so each measure has
one definition on both sides.

### The live meeting against the bench

The live meeting is the one of the kit `live-walker-iron` with the three at the post
(`.practice/rival-dds/trace-long-1.jsonl`). Bench: hosted runners, lockstep seeds 1, 2 and 3, one meeting each
(run 44265559154). The error is the bench mean against the live value.

The reader: a meeting is the gang attacks on our account with no gap of 300 ticks. A trace gives its meeting with the
most gang attacks, from the first gang attack to the last. Poison after the last attack and a later meeting are not
counted. The live trace holds two short meetings before the long one. The rows "all meetings" count every meeting
(`--all`).

Both bench cases are stated. In the live meeting our account carried an antipoison and did not drink it.

| Measure | Live | No antipoison in the pack | Error | Antipoison in the pack | Error |
|---|---|---|---|---|---|
| Kills | 1 | 1.3 | +30% | 0.7 | -30% |
| Ticks from the first gang attack to the last | 1,082 | 773 | -29% | 783 | -28% |
| Hitpoints lost | 514 | 380 | -26% | 250 | -51% |
| Sharks eaten by ours | 20 | 15.0 | -25% | 10.0 | -50% |
| Hitpoints lost a gang attack | 3.2 | 3.9 | +22% | 2.1 | -34% |
| Gang attacks in 100 ticks | 15.1 | 12.5 | -17% | 15.0 | -1% |
| Gang specials in 100 attacks | 15.3 | 21.6 | +41% | 19.3 | +26% |
| Damage on the gang an attack of ours | 6.2 | 6.5 | +5% | 6.9 | +11% |
| Gang eats in 1,000 damage on it | 29.3 | 35.3 | +20% | 38.9 | +33% |
| Our attacks on the right prayer in 100 | 23.6 | 11.5 | -51% | 6.9 | -71% |
| Poison in 100 Hitpoints lost | 29.2 | 26.7 | -9% | 19.3 | -34% |
| Hitpoints lost, all meetings | 539 | 425 | -21% | 404 | -25% |
| Sharks eaten by ours, all meetings | 20 | 16.0 | -20% | 17.0 | -15% |
| Kills, all meetings | 1 | 2.0 | +100% | 1.0 | 0% |

The clones take 21% to 51% fewer Hitpoints from our account than the live gang did, by the case and the reader. The
live gang took 1.27 to 2.05 times the Hitpoints that the clones take: 1.35 times in the case with no antipoison.
Our attacks do 1.05 to 1.11 times the live damage on the gang. Three bench meetings and one live meeting: a
difference under about 20% is not separated.

### The squad pilots against the bench

The live side is two reported figures, not a trace: the two squad pilots lost 249 and 260 Hitpoints a kill in
one-on-one fights of 114 to 386 ticks (`group.walkIn`, `reported`). So this comparison has no common reader.
The bench fight is one of ours in the pilots' kit against one clone (`extra:clone-solo-<name>-x2`). Each clone has
6 meetings on seeds 1, 2 and 3. No account of ours died.

| Clone | Kills of 6 | Hitpoints lost | Poison in it | Ticks of the 6 fights |
|---|---|---|---|---|
| Goondelf | 3 | 642 | 249 | 150 to 206 |
| Ligma | 1 | 613 | 258 | 168 to 268 |
| Sugma | 6 | 448 | 120 | 179 to 231 |
| All three | 10 of 18 | 1,703: 170 a kill | 627 | 150 to 268 |

The bench gives 170 Hitpoints a kill against 249 and 260 reported: -32% and -35%. Each bench fight is inside the
reported range.

### What the bench does not copy

| Gap | Numbers | Cause | What closes it |
|---|---|---|---|
| The right prayer of the gang meets fewer of our attacks | 6.9 to 11.5 in 100 on the bench, 23.6 live | Live, our attack comes a tick or more after our weapon change, so a late prayer is in time. On the bench our account changes its weapon and attacks in one tick. | A fight option that waits one tick between the weapon change and the attack (`scripts/pk.ts`) |
| A clone eats more for the same damage | 35.3 to 38.9 eats in 1,000 damage, 29.3 live | A clone eats its whole pack and takes more at its bank. Live, Ligma ate 6 and left for another player. A clone eats in the first tick at its eat level. Live, the eat comes 2 to 4 ticks later in 20 of 33 eats. | A fight option for the wait before an eat (`scripts/pk.ts`), and a clone that leaves for another player |
| A hit of a clone always shows one tick after its animation | Bench: 113 of 113 attacks. Live: 1,334 in the tick of the animation and 1,501 one tick later | The engine takes the players in the order of their slots. On the bench our account logs in first. | A case in which the clones log in first |
| Our antipoison | 150 Hitpoints of poison live. On the bench with the potion in the pack: 48 a meeting (run 44265559154) | The fight loop drinks only in a tick with 3 ticks to the next attack. | `cureNow` in the live options; the squad options have it |
| A dead clone does not come back | Live: back on the post after 1,154 ticks | The harness ends a clone at its death | A return of a dead gang account in `scripts/pk-squad.ts` |
| One set of options for the three clones in a squad case | The prayer wait differs: 33 of 50 changes with no prayer for Goondelf, 18 of 76 for Sugma. The walk out differs: 26, a range, never | `scripts/pk-squad.ts` names one profile for the gang | A profile for each gang account in `scripts/pk-squad.ts` |

The offline simulator `tools/pk-sim.ts` is not used for these numbers. It has no model of the walk out, of the
prayer wait or of poison. Each of the three moves the cost of a kill.

## The climb

The squad (`scripts/pk-squad.ts`) walks from the Edgeville bank to the multi-way post (3067, 3640). The three clones
hunt it, each clone on its own one of ours (`extra:clone-squad-*`). Each case passes the squad script no argument
of the fight, so the post, the march, the pull and the options are the defaults of the script.
`scripts/measure/pk-gang-climb.ts` makes the tables from the case logs.

Conditions: hosted runners, lockstep. Every condition ran on seeds 1, 2 and 3 (run 44265865486). The squads of
three, four and five in each mode also ran on seeds 4, 5 and 6 (run 44265870254). A run has three gang accounts, so
three seeds are 9 possible kills.

How to read the columns:

- **Kills an hour.** A dead gang account is back on its post after 1,154 ticks (`group.returnToPost`, one sample).
  The kills of an hour are 9,000 ticks times the kills of a run, over the ticks of a run plus that wait. The wait
  bounds each squad that kills all three.
- **Times 1.35.** The live gang took 1.35 times the Hitpoints from our account that the clones take (the fidelity
  table, the case with no antipoison; the range is 1.27 to 2.05). The column is the live estimate of the Hitpoints
  of a kill.
- **With ticks times 1.1.** Our bench attacks do about 1.1 times the live damage on the gang (1.05 to 1.11). The
  column is the kills of an hour with the ticks of a run times 1.1.
- **The spread of one condition.** A seed gives the same squad another result after a change of the case list. The base (four of ours) lost 20, 27 and 113 Hitpoints on seeds 1, 2 and 3. A difference between two rows of under about 20 Hitpoints a kill, or of one kill in nine, is
  inside that spread.

Each number is provisional where a fight option that the clones do not have yet would change it: the wait before an
eat, the tick between our weapon change and our attack, and the login order of the players.

### Squad size and clone mode, seeds 1 to 6

| Squad, kit `chainbind` | Clone mode | Kills | Deaths of ours | Hitpoints lost a kill | Times 1.35 | Ticks a run | Kills an hour | With ticks times 1.1 |
|---|---|---|---|---|---|---|---|---|
| 3 of ours | base | 14 of 18 | 1 | 41 | 55 | 677 | 11.5 | 11.1 |
| 4 of ours | base | 18 of 18 | 0 | 18 | 24 | 556 | 15.8 | 15.3 |
| 4 of ours | `retreat` | 18 of 18 | 0 | 26 | 35 | 563 | 15.7 | 15.2 |
| 4 of ours | `stand` | 18 of 18 | 0 | 19 | 26 | 540 | 15.9 | 15.4 |
| 4 of ours | `lean` | 17 of 18 | 0 | 23 | 31 | 556 | 14.9 | 14.5 |
| 4 of ours | `full` | 16 of 18 | 0 | 31 | 42 | 548 | 14.1 | 13.7 |
| 5 of ours | base | 18 of 18 | 0 | 16 | 22 | 483 | 16.5 | 16.0 |
| 5 of ours | `retreat` | 18 of 18 | 0 | 21 | 28 | 480 | 16.5 | 16.1 |
| 5 of ours | `stand` | 18 of 18 | 0 | 18 | 24 | 464 | 16.7 | 16.2 |
| 5 of ours | `lean` | 18 of 18 | 0 | 17 | 23 | 475 | 16.6 | 16.1 |
| 5 of ours | `full` | 18 of 18 | 0 | 18 | 24 | 468 | 16.6 | 16.2 |

- **Five of ours kill 90 of 90 gang clones with no death of ours**, over six seeds and the five modes.
- **Four of ours kill 87 of 90 with no death of ours.** The lost kills are against Ligma with 28 sharks (2) and with
  6 sharks (1).
- **Three of ours are not safe.** They kill 14 of 18, and one account of ours died (seed 6: 1 kill, 1 death). It
  died at Wilderness level 2 on its way out, at 1 Hitpoint.

### Every condition, seeds 1 to 3

The last column is the Hitpoints lost of each seed.

| Condition | Kills | Deaths of ours | Hitpoints lost a kill | Times 1.35 | Ticks a run | Kills an hour | With ticks times 1.1 | Account ticks a kill | Hitpoints lost by seed |
|---|---|---|---|---|---|---|---|---|---|
| `pilot-4-chainbare-nomarch` | 9 of 9 | 0 | 17 | 23 | 558 | 15.8 | 15.3 | 744 | 37, 51, 61 |
| `pilot-4-chainbare-single` | 1 of 9 | 0 | 1460 | 1971 | 810 | 1.5 | 1.4 | 9724 | 525, 113, 822 |
| `squad-3-chainbare` | 6 of 9 | 0 | 115 | 155 | 759 | 9.4 | 9 | 1139 | 278, 178, 236 |
| `squad-3-chainbind` | 7 of 9 | 0 | 49 | 66 | 717 | 11.2 | 10.8 | 922 | 70, 155, 116 |
| `squad-3-dhide` | 9 of 9 | 0 | 32 | 43 | 487 | 16.5 | 16 | 487 | 71, 93, 123 |
| `squad-3-rune` | 7 of 9 | 0 | 50 | 68 | 742 | 11.1 | 10.7 | 954 | 80, 138, 130 |
| `squad-4-chainbare` | 7 of 9 | 0 | 29 | 39 | 568 | 12.2 | 11.8 | 974 | 51, 93, 61 |
| `squad-4-chainbind-east` | 8 of 9 | 0 | 29 | 39 | 717 | 12.8 | 12.3 | 1076 | 53, 72, 108 |
| `squad-4-chainbind-eat50` | 9 of 9 | 0 | 17 | 23 | 524 | 16.1 | 15.6 | 699 | 33, 34, 83 |
| `squad-4-chainbind-eat70` | 8 of 9 | 0 | 23 | 31 | 542 | 14.2 | 13.8 | 813 | 38, 48, 94 |
| `squad-4-chainbind-focus7` | 9 of 9 | 0 | 19 | 26 | 546 | 15.9 | 15.4 | 728 | 53, 27, 94 |
| `squad-4-chainbind-freezelow` | 9 of 9 | 0 | 16 | 22 | 535 | 16 | 15.5 | 713 | 60, 31, 55 |
| `squad-4-chainbind-full` | 7 of 9 | 0 | 42 | 57 | 567 | 12.2 | 11.8 | 972 | 155, 44, 94 |
| `squad-4-chainbind-lean` | 8 of 9 | 0 | 17 | 23 | 563 | 14 | 13.6 | 845 | 45, 51, 42 |
| `squad-4-chainbind-melee` | 8 of 9 | 0 | 80 | 108 | 701 | 12.9 | 12.4 | 1052 | 157, 136, 348 |
| `squad-4-chainbind-nobow` | 7 of 9 | 0 | 91 | 123 | 707 | 11.3 | 10.9 | 1213 | 240, 220, 175 |
| `squad-4-chainbind-nobow2` | 9 of 9 | 0 | 35 | 47 | 580 | 15.6 | 15.1 | 773 | 99, 102, 111 |
| `squad-4-chainbind-nochase` | 7 of 9 | 0 | 41 | 55 | 574 | 12.2 | 11.8 | 983 | 53, 28, 203 |
| `squad-4-chainbind-nofreeze` | 8 of 9 | 0 | 27 | 36 | 597 | 13.7 | 13.2 | 896 | 47, 64, 107 |
| `squad-4-chainbind-nomarch` | 9 of 9 | 0 | 18 | 24 | 528 | 16.1 | 15.6 | 704 | 38, 28, 94 |
| `squad-4-chainbind-ranged` | 9 of 9 | 0 | 25 | 34 | 643 | 15 | 14.5 | 857 | 44, 79, 106 |
| `squad-4-chainbind-retreat` | 9 of 9 | 0 | 15 | 20 | 548 | 15.9 | 15.4 | 731 | 45, 35, 58 |
| `squad-4-chainbind-single` | 7 of 9 | 0 | 100 | 135 | 689 | 11.4 | 11 | 1181 | 283, 270, 147 |
| `squad-4-chainbind-spec1` | 7 of 9 | 0 | 15 | 20 | 537 | 12.4 | 12 | 920 | 33, 44, 26 |
| `squad-4-chainbind-stand` | 9 of 9 | 0 | 15 | 20 | 539 | 15.9 | 15.4 | 719 | 42, 46, 51 |
| `squad-4-chainbind` | 9 of 9 | 0 | 18 | 24 | 572 | 15.6 | 15.1 | 762 | 20, 27, 113 |
| `squad-4-dhide` | 9 of 9 | 0 | 31 | 42 | 469 | 16.6 | 16.1 | 625 | 104, 41, 130 |
| `squad-4-rune` | 9 of 9 | 0 | 24 | 32 | 552 | 15.8 | 15.3 | 736 | 38, 72, 102 |
| `squad-5-chainbare` | 9 of 9 | 0 | 24 | 32 | 509 | 16.2 | 15.7 | 849 | 56, 82, 82 |
| `squad-5-chainbind-anti0-food` | 9 of 9 | 0 | 16 | 22 | 506 | 16.3 | 15.8 | 843 | 41, 34, 72 |
| `squad-5-chainbind-anti0` | 9 of 9 | 0 | 30 | 41 | 464 | 16.7 | 16.2 | 773 | 94, 49, 124 |
| `squad-5-chainbind-anti1` | 9 of 9 | 0 | 26 | 35 | 493 | 16.4 | 15.9 | 822 | 75, 79, 79 |
| `squad-5-chainbind-anti2-food` | 9 of 9 | 0 | 28 | 38 | 480 | 16.5 | 16 | 799 | 93, 79, 80 |
| `squad-5-chainbind-anti2` | 9 of 9 | 0 | 19 | 26 | 488 | 16.4 | 15.9 | 813 | 78, 30, 62 |
| `squad-5-chainbind-full` | 9 of 9 | 0 | 17 | 23 | 469 | 16.6 | 16.1 | 782 | 32, 45, 77 |
| `squad-5-chainbind-lean` | 9 of 9 | 0 | 12 | 16 | 494 | 16.4 | 15.9 | 823 | 11, 52, 41 |
| `squad-5-chainbind-retreat` | 9 of 9 | 0 | 22 | 30 | 483 | 16.5 | 16 | 806 | 88, 47, 65 |
| `squad-5-chainbind-stand` | 9 of 9 | 0 | 17 | 23 | 460 | 16.7 | 16.2 | 767 | 45, 52, 56 |
| `squad-5-chainbind` | 9 of 9 | 0 | 16 | 22 | 490 | 16.4 | 15.9 | 817 | 45, 45, 58 |
| `squad-5-dhide` | 9 of 9 | 0 | 39 | 53 | 541 | 15.9 | 15.4 | 901 | 270, 33, 45 |
| `squad-5-rune` | 9 of 9 | 0 | 18 | 24 | 480 | 16.5 | 16 | 799 | 42, 48, 73 |
| `squad-6-chainbare` | 9 of 9 | 0 | 22 | 30 | 490 | 16.4 | 15.9 | 981 | 55, 71, 68 |
| `squad-6-chainbind` | 9 of 9 | 0 | 16 | 22 | 471 | 16.6 | 16.1 | 941 | 46, 44, 53 |
| `squad-6-dhide` | 8 of 9 | 0 | 24 | 32 | 435 | 15.1 | 14.7 | 980 | 68, 62, 64 |
| `squad-6-rune` | 9 of 9 | 0 | 16 | 22 | 445 | 16.9 | 16.4 | 891 | 35, 56, 54 |

The names: `squad-<n>-<kit>` is n of ours in a kit. `chainbind` is the kit that the accounts hold (rune helm,
chainbody and legs, dragon dagger, magic shortbow, Bind runes, antipoison). `chainbare` has no rune and no
antipoison. `rune` is full rune with snare runes. `dhide` is dragonhide. `nobow` and `nobow2`: no bow on any
member, or on two. `single`: the gang's own single-way post. `east`: the east multi-way post. `anti2`, `anti1`
and `anti0`: an antipoison on the first two members, the first one, none. `-food`: sharks in the free slots of a
pack with no potion (22 against 20). `pilot-4-chainbare-*`: four of ours in the kit of the squad pilots, with no
march and no pull.

What these rows show, beyond the spread of one condition:

- **The gang's single-way post costs more.** Four of ours kill 7 of 9 there at 100 Hitpoints a kill, against 9 of 9
  at 18 on the multi-way post. In the pilots' kit on the single-way post four of ours kill 1 of 9.
- **A squad needs its bows, and melee alone is worse.** No bow on any member: 7 of 9 at 91 Hitpoints a kill. Melee
  only: 8 of 9 at 80. Two members with no bow: 9 of 9 at 35.
- **Three of ours kill fewer in every kit but dragonhide**: 7, 6 and 7 of 9 in `chainbind`, `chainbare` and `rune`.
- **No single fight option beats the default set.** No freeze, the early special, the eat level, no chase and the
  wider focus lie inside the spread of the base, or kill fewer.

### The antipoison

Five of ours in `chainbind` with fewer potions (`squad-5-chainbind-anti*`, seeds 1, 2 and 3). A gang account hunts
member i, so the first members are the ones that the gang hits first.

| Antipoison on | Kills | Deaths of ours | Hitpoints lost a kill | Times 1.35 | Hitpoints lost by seed |
|---|---|---|---|---|---|
| each of the 5 members | 9 of 9 | 0 | 16 | 22 | 45, 45, 58 |
| the first 2 members | 9 of 9 | 0 | 19 | 26 | 78, 30, 62 |
| the first 2 members, food | 9 of 9 | 0 | 28 | 38 | 93, 79, 80 |
| the first member | 9 of 9 | 0 | 26 | 35 | 75, 79, 79 |
| no member | 9 of 9 | 0 | 30 | 41 | 94, 49, 124 |
| no member, food | 9 of 9 | 0 | 16 | 22 | 41, 34, 72 |

- **A squad of five with two potions, one or none kills all three clones with no death: 45 of 45.**
- The rows with fewer potions lose up to 14 Hitpoints a kill more than the row with five. That is inside the spread
  of one condition, so the table does not separate two potions from none.
- The squad RESULT line holds no count of food and no source of damage. The food of a kill is its Hitpoints lost
  over 20. In the one-against-three meeting with no cure, poison is 27 of 100 Hitpoints lost on the bench and 29 live.

The poison in the content:

- A dragon dagger (p) has poison strength 20 (`daggers.obj:554`). A hit over 0 poisons in 1 of 4 (`pvp_melee.rs2:50`).
- A poisoned player takes a splat each 30 ticks (`poison.rs2:74`). The splat is the strength plus 4, over 5, and
  the strength then falls by 1 (`poison.rs2:29-30`). From 20 that is 20 splats in 600 ticks and 50 Hitpoints.
- A new poisoning puts the strength back to 20 (`poison.rs2:17`).
- Only a death (`death.rs2:72`) or an antipoison (`anti_poison.rs2:5`) ends it. The end of a fight, a bank trip
  and a logout do not: the timer starts again at login (`poison.rs2:69-70`). A dose also gives 5 timer turns with
  no poison, 150 ticks.

### The rune throwing axe special

Five of ours in the bind kit, with the axe stack in place of one shark (`live-walker-iron-rune-chain-bind-axe`,
`PK_AXE=1`), against the same five with the dagger special. Hosted runs 44401683105 (control) and 44403565131 (axe),
seeds 1, 2 and 3. `spec1` fires the special from the first health bar; the squad default waits for a target at 45%
Hitpoints or less. The axe special costs 10% energy and chains onto up to 4 more players on multi-way tiles
(`pvp_rune_thrownaxe.rs2`).

| Special | Kills | Deaths of ours | Hitpoints lost a kill | Times 1.35 | Ticks a run | Kills an hour | Hitpoints lost by seed |
|---|---|---|---|---|---|---|---|
| dagger, default | 9 of 9 | 0 | 17 | 23 | 477 | 16.6 | 38, 33, 79 |
| dagger, `spec1` | 9 of 9 | 0 | 12 | 16 | 466 | 16.7 | 38, 27, 45 |
| axe, default | 8 of 9 | 0 | 37 | 50 | 615 | 13.6 | 90, 79, 124 |
| axe, `spec1` | 6 of 9 | 0 | 63 | 85 | 647 | 10.0 | 148, 120, 107 |

In the axe runs the axe special went out 156 and 165 times, and the dagger special 82 and 86 times (the bow turns
and a plain melee turn use the other weapons). In the first run of the axe cases the squad kit held no axe, and the
special was the dagger's: `kitFrom` (`packages/workers/src/pvp/wild-rules.ts`) builds the squad kit from the items of the account, and
takes the axe only with `PK_AXE=1`.

The axe special does not beat the dagger special against the clones at the multi-way post: it kills fewer and loses
more Hitpoints in each seed. A throw is a ranged roll that the clones meet with Protect from Missiles when they have
seen a bow, and one dagger special is two hits. The chain adds hits only when a second gang account stands within 3
tiles of the first target on a multi-way tile.

### The winner

`scripts/pk-gang-record/squad-candidate.json`: five of ours in the kit rule `gang-chain-bind`, three strung bows or
more, the multi-way post, every argument of the squad script at its default. On the bench it kills 90 of 90 with no
death of ours, at 16 to 21 Hitpoints a kill (22 to 28 times 1.35) and 16.5 kills an hour (16.0 with the ticks times
1.1). It has not run live.

Not measured:

- Lobsters on a second bank trip: the bench bank holds sharks only ("Lobsters" below).
- A style rule for each gang account. The squad script has one option set.
- The repeat cycle on the live gang: the bench return is in "The repeat cycle" below.
- A hold on the Monastery side of the gang's walk: the clones make no walk to the Monastery.
- The squad pilots at squad size. Four of ours in the pilots' kit lose 17 Hitpoints a kill on the bench with the
  march and 1 kill of 9 on the single-way post. The pilots lost 249 and 260. The first live squad run is the check of
  the clones at squad size (`scripts/measure/pk-gang-drift.ts squad`).

### Focus fire and the kill order

**Claim.** The never-skull guard (`NEVER_SKULL=1`, the default of the squad script) decides the target of each member, and
a kill order (`SQUAD_ORDER`) changes nothing while it is on. With the guard off, four of ours kill about half again as
many gang accounts at a third of the Hitpoints a kill, and the order Goondelf, Sugma, Ligma takes about a fifth off the
Hitpoints a kill of the lowest health bar.

**Conditions.** `extra:clone-squad-4-chainbind-x1`: four of ours in the kit `live-walker-iron-rune-chain-bind` on the
multi-way post against the three clones (base mode, `SQUAD_GANG_SPLIT=1`: gang account i takes our account i), 8 minutes,
`SPAR_SERIAL_LOGIN=1 PRAYER_GUARD=0 EAT_GUARD=0 --no-keep`, two seeds at a time. The guard leaves out of the target choice
each player that has not hit the member first, so each member fights only the gang account that hit it, and the fourth
member, that no gang account hits, has no fight (`fights=0` in its SQUAD line). With the guard off a member takes a skull
when it hits a gang account first, so a death keeps 1 item with Protect Item.

**Evidence.** `.practice/gang-cheap/sk-clone-squad-4-chainbind-x1-<condition>-<first seed>.txt` and the SQUAD lines of
`.practice/sim/aio-bench/output-seed-<n>/extra_clone-squad-4-chainbind-x1.log`. Gang accounts dead of 12 (three in each of
four seeds) and Hitpoints taken; no death of ours in any run:

| Condition | Seeds 1-4 | Seeds 5-8 | Seeds 9-12 | Seeds 13-16 | Dead of 48 | Hitpoints a kill |
|---|---|---|---|---|---|---|
| guard on (default) | 6, 864 | 8, 920 | 6, 1153 | 8, 1021 | 28 | 141 |
| guard off, lowest health bar | 12, 714 | 9, 426 | 9, 379 | 11, 379 | 41 | 46 |
| guard off, Goondelf, Sugma, Ligma | 10, 519 | 12, 376 | 9, 317 | 11, 349 | 42 | 37 |
| guard off, Ligma, Goondelf, Sugma | 11, 751 | 8, 559 | | | 19 of 24 | 69 |

The Goondelf order takes fewer Hitpoints a kill than the lowest health bar in each of the four seed sets (51 against 59,
31 against 47, 35 against 42, 32 against 34). Ligma first is the dearest order: Ligma carries the most sharks (17 in base
mode). With the guard on, the three orders gave the same picks (the `SQUAD picks` lines). The case
`extra:clone-squad-4-chainbind-focus-x1` is the guard off with the Goondelf order: seeds 1 to 4 killed 10 of 12 at 54
Hitpoints a kill with no death of ours, in about a minute of wall time.

Squad size, seeds 1 to 8, the same settings (`extra:clone-squad-<n>-chainbind-x1`). Gang accounts dead of 24 and
Hitpoints a kill; no death of ours:

| Ours | Guard on | Guard off, Goondelf order |
|---|---|---|
| 3 | 14, 141 (9, 882; 5, 1093) | 17, 84 (9, 791; 8, 643) |
| 4 | 14, 127 (6, 864; 8, 920) | 22, 41 (10, 519; 12, 376) |
| 5 | 15, 131 (6, 958; 9, 1005) | 21, 38 (10, 391; 11, 419) |

One skulled member (`SQUAD_SKULLED=3`, case `extra:clone-squad-4-chainbind-oneskull-x1`): four of ours, the guard on for
members 0 to 2 and off for member 3, the Goondelf order, seeds 1 to 8: 20 of 24 at 90 Hitpoints a kill (10, 877; 10, 927),
no death of ours. Member 3 has 5 fights in seed 5 and the others 1 each. It takes most of the kills of focus fire with one
account at risk, and about twice the Hitpoints a kill.

With the guard on, a fourth and a fifth account add nothing: the gang hits three of ours, and the others have no fight.
The cheapest squad with the guard on is three. Focus fire gains with each account. The winner above (16 to 21 Hitpoints a kill at five) holds for the guard off: the squad script at the
commit of the winner (f728a7be) has no guard, and the guard is the default from f8104d8f.

**Lobsters.** `extra:clone-squad-4-chainbind-lobster-x1` is the same case with lobsters in place of the sharks of the
pack. Seeds 1 to 8, four of ours, gang accounts dead of 24, food eaten (`foodEaten` of `SQUAD_METRICS`), and the food
coins a kill at `itemCostOf` (shark 300, lobster 150); no death of ours:

| Food, guard | Dead | Food eaten | Food a kill | Coins a kill |
|---|---|---|---|---|
| sharks, guard on | 12 | 107 | 8.9 | 2675 |
| lobsters, guard on | 12 | 156 | 13.0 | 1950 |
| sharks, guard off, Goondelf order | 17 | 56 | 3.3 | 988 |
| lobsters, guard off, Goondelf order | 20 | 66 | 3.3 | 495 |

Lobsters kill as many with no death of ours, at half to three quarters of the food coins. Each account makes one bank
trip in the 8 minutes (`trips=4`), the trip of the pack it logged in with, so the runs fight on lobsters only; the bench
bank holds sharks, and a second trip would take sharks. The sharks with the guard off kill 17 of 24 here and 22 of 24 in
the table above, on the same seeds and settings: one cell of 8 seeds moves by about 5 kills between runs.

**The kit under focus fire.** Four of ours, the guard off and the Goondelf order, seeds 1 to 16 (48 gang lives), at
`--seed-jobs 4`; no death of ours in any row. Each kit fixture has 99 in each combat skill:

| Case `extra:clone-squad-4-<kit>-x1` | Dead | Hitpoints a kill | Food eaten | Ammo used |
|---|---|---|---|---|
| `dhide` (tribrid-snare-dhide: black dragonhide, rune kiteshield, rune arrows, 3 boosts, 2 prayer potions) | 48 | 24 | 79 | 786 rune arrows |
| `chainbind-boost` (super attack, super strength, ranging in place of 3 sharks) | 48 | 42 | 108 | 1624 iron arrows |
| `chainbind-runearrow` (rune arrows in place of iron) | 41 | 34 | 69 | 1369 rune arrows |
| `rune` (live-walker-iron-snare-rune-nopot) | 39 | 53 | 97 | 1824 iron arrows |
| `chainbind` (live-walker-iron-rune-chain-bind) | 37 | 55 | 98 | 1936 iron arrows |
| `chainbare` | 35 | 70 | 116 | 1722 iron arrows |

The fight loop drinks a boost in a gap between two attacks when the stat is at its base (`fight.ts`, the potion choice
with `now + 3 <= nextAttack`), so a drink costs no attack. A boost in the pack also turns on `ELITE_SQUAD_OPTS`
(`squadEliteDefaults`); those options with no potion (`SQUAD_OPTS`, the chain-bind kit) kill 39 of 48 at 66 Hitpoints a
kill, so the potions, not the options, make the gain. With the guard on, the boosts kill 41 of 48 at 80 Hitpoints a kill
against 28 at 143 without (seeds 1 to 16). At shop values (`itemCostOf`: super attack 225, super strength 275, ranging
360, a rune arrow 400, an iron arrow 3) the three boosts cost 860 a pack, and the rune arrows of the `runearrow` row
about 13,000 coins a kill. The boosts are the cheap gain; the rune arrows are the dear one. A death with a skull loses
128,273 coins of the chain-bind kit (192,273 less the dragon dagger it keeps) and 233,335 of the tribrid kit.

The guard and the boosts together, the chain-bind kit, seeds 1 to 16 (dead of 48, Hitpoints a kill):

| Guard | No boost | Three boosts |
|---|---|---|
| on (default) | 28, 143 | 41, 80 |
| off for member 3 (`SQUAD_SKULLED=3`) | 20 of 24, 90 (seeds 1 to 8) | 46, 71 |
| off | 37, 55 | 48, 42 |

This is a squad of four against the clones, where the boosts pay. The one-on-one cost table of
[pvp-fight-loop](pvp-fight-loop.md) ("The cost of a kill") is a lone hunter against `ganker-live`, where they do not.

**The repeat cycle.** `SQUAD_GANG_REPEAT=<n>` brings each gang account back n times after a death or a walk out: after a
death it re-kits at the Draynor bank (a PvP death respawns at 1 Hitpoint, death.rs2, and the walk refuses the route from
Lumbridge to Edgeville at 1 Hitpoint with no food), a bank trip at Edgeville restocks the pack it started with, and it walks
back to its first tile; an account that walked out at a few Hitpoints waits 100 ticks for each retry of the walk (up to 6).
The gang accounts get the bench loc controller of our members, so the bank booths load. `gangDied` counts every death.
Case `extra:clone-squad-4-chainbind-repeat-x1`: four of ours, each clone back twice (9 lives a seed), 25 minutes, a bank
that holds each clone's kit three times; 8 seeds run in about 2.5 minutes of wall time at `--seed-jobs 4`. Every return of
24 in seeds 1 to 4 reached the post. Seeds 1 to 8, gang deaths of 72, no death of ours:

| Guard | Dead | Hitpoints a kill | Sharks a kill |
|---|---|---|---|
| on (default) | 33 | 335 | 14.7 |
| off for member 3 (`SQUAD_SKULLED=3`), Goondelf order | 55 | 157 | 7.2 |
| off, Goondelf order | 63 | 35 | 1.6 |

The guard costs more over a long hold than over one meeting: a gang account that comes back hits the member it split onto,
and that member alone answers it.

`SQUAD_METRICS` holds `foodEaten` (every eat), `ammoUsed` and `runesUsed`: the arrows of the ammo slot and the runes of the pack that went down in
the Wilderness, a tick against the tick before. For the Goondelf order, seeds 5 to 8: 386 arrows and 168 runes for 12 gang
deaths, about 32 arrows and 14 runes a kill.

**Gap.** Turning the guard off puts a skull on each member: a death of ours then drops the kit but 1 item. No member died
in 40 runs with the guard off. The owner's rule is no first hit on the gang ("Who we fight"), so the guard stays on live
and the numbers with it off are bench references.

**The post tile under focus fire.** Case `extra:clone-squad-4-chainbind-boost-x1`, guard off, Goondelf order, seeds 1 to
16 for each `POST`: all five tiles kill 44 to 48 of 48 with no death of ours, at 40 Hitpoints a kill (3071,3640 and
3060,3640) to 54 (3067,3648). The spread between batches of 8 seeds on one tile (35 to 63) is as wide as the spread between
tiles, so no tile of these beats another.

### The post under the guard

On a multi-way tile the live gang piles on one player (`group.pileOn`: two or three gang accounts in the same 4 ticks in
697 of 1,132 attacks); on a single-way tile one gang account attacks each player. Under the guard only the member that a
gang account attacked may hit it, so a pile-on leaves the other members out of the fight. Cases on the boost kit, guard on:
`extra:clone-squad-4-chainbind-boost-pile-x1` (`SQUAD_GANG_PREY=0`: the three clones on member 0) and
`extra:clone-squad-4-chainbind-boost-single-x1` (`POST=3078,3640 ALLOW_SINGLE=1`, the gang's own single-way post). No death
of ours in any run.

| Post | The gang | Seeds | Dead of the possible | Hitpoints a kill | Sharks a kill |
|---|---|---|---|---|---|
| multi-way 3067,3640 | piles on member 0 | 1 to 12 | 20 of 36 | 236 | 12.2 |
| multi-way 3067,3640 | one on each of ours (split) | 1 to 8 | 19 of 24 | 79 | 4.0 |
| single-way 3072,3640 | one on each (the game allows one) | 1 to 8 | 23 of 24 | 72 | 3.8 |
| single-way 3078,3640 | one on each | 1 to 12 | 34 of 36 | 77 | 3.9 |
| multi-way 3067,3640, guard off | piles on member 0 | 1 to 8 | 22 of 24 | 45 | 2.4 |

Under the guard the single-way post kills 1.7 times as many as the multi-way post that the gang piles on, at a third of the
Hitpoints a kill. The multi-way post of `squad-candidate.json` was ranked with the guard off.

The kit and the size on the single-way post 3078,3640, guard on, no death of ours (cases `extra:clone-squad-<n>-<kit>-x1`
with `POST=3078,3640 ALLOW_SINGLE=1`, and `extra:clone-squad-4-chainbind-boost-arrow-single-x1`):

| Squad | Seeds | Dead of the possible | Hitpoints a kill | Sharks a kill |
|---|---|---|---|---|
| 4, chain-bind | 1 to 8 | 21 of 24 | 108 | 5.3 |
| 4, chain-bind, rune arrows | 1 to 8 | 22 of 24 | 85 | 4.1 |
| 4, chain-bind, boosts | 1 to 16 | 45 of 48 | 69 | 3.6 |
| 4, chain-bind, boosts and rune arrows | 1 to 16 | 46 of 48 | 60 | 3.2 |
| 4, tribrid dragonhide (its pack holds the boosts) | 1 to 8 | 23 of 24 | 68 | 3.7 |
| 3, chain-bind | 1 to 8 | 16 of 24 | 136 | 6.7 |
| 5, chain-bind | 1 to 8 | 17 of 24 | 129 | 6.4 |

Four is the size: on the single-way post the game puts one gang account on each of three members, and a fifth member gets
no fight. The boosts carry the gain; the dragonhide kit adds nothing to them. The rune arrows on top of the boosts give 48
and 71 Hitpoints a kill on two batches of 8 seeds, so their gain is inside the spread.

The fight options of the boost squad on the single-way post (the pack's boost turns on `ELITE_SQUAD_OPTS`; each row
changes one key, seeds 1 to 8, Hitpoints a kill): eat at 70: 65; eat at 90: 63 (114 sharks against 82); freeze only to flee:
55; special below 45%: 60; no offensive prayer flick: 72; the defaults: 68. On seeds 9 to 16 freeze only to flee gives 72 and
special below 45% gives 83 against 68 for the defaults, so no key beats the defaults.

**Gap.** The pile-on clones keep member 0 as their prey to the end; the live gang's choice of a new player when its prey
runs or dies is `unknown` (`targets.rankByDistanceFromPostOfTheFirstTarget`, 24 trips). A live single-way post leaves the
gang's other attacks to land on other players near the post.

## The first live squad run

Reported by the gang-hunt-ops session (its log `.practice/gang-hunt/squad-run-1.log` and the kill receipts under
`.practice/kill-receipts/live/` are in the main checkout). The feed record is `.practice/gang-record/feed-1795038250687.jsonl`,
which the collector wrote during the run.

- **Run.** Five of ours in the kit rule `gang-chain-bind`, 21:56 to 22:03 UTC, the defaults of `scripts/pk-squad.ts`
  (post 3067, 3640). Four fought. A fifth dropped out in its first minute with a fault of its start trip. The run
  ended after about 8 of 30 minutes on `halted=no progress: 900 ticks`.
- **Result.** `RESULT fail squad accounts=5 kills=5 killReceipts=5 receiptDomain=live feedMatched=5 died=0 taken=279
  trips=5`. The kills: Goondelf 2, Ligma 2, Sugma 1. No death of ours. 56 Hitpoints lost a kill (279 over 5).
- **By member.** 181 Hitpoints over 3 kills, 98 over 1 kill, 0 over 1 kill and 0 over 0 kills. Two members wear
  dragonhide and two wear rune.

The drift checks, against the clones:

| Check | Clone | Live | Drift |
|---|---|---|---|
| Hitpoints lost a kill, four of ours (`pk-gang-drift.ts squad`, 6 clone runs of four of ours) | 18 | 56 | yes |

So the live run cost 3.1 times the Hitpoints of a kill that the clones predict for four of ours. The factor of 1.35 in
"The climb" came from one meeting of one account against the three: it is not the factor of a squad. One run with 5
kills cannot give a new factor.

The feed check of the collector file (`pk-gang-drift.ts feed`):

| Check | Record | Live run | Reading |
|---|---|---|---|
| Worn sets not in the record: Goondelf with the dagger only, Ligma with hat, dagger and top, Sugma with hat, dagger and legs | the full robe set | 46, 29 and 84 appearance blocks | The gang died 5 times in the run. The record holds the same partial set after a death (`death.wornAfter`), so these are consistent with the kit of an account after a death. |
| Weapon changes with a prayer change in 100, Ligma | 66.7 | 15 (n 20) | A new sample. The record holds 8 changes of Ligma. |

No check of the attack, the special, the eat level, the post or the steps drifts.

The fights of the run in the feed: 11 fights of 0 to 104 ticks, and the gang accounts died in 3 of them at Wilderness
level 15 and 16 (the post and the tiles beside it). A clone run of four of ours takes 539 ticks
for its three kills.

## Fidelity of the first live squad run

The replay: `extra:clone-run1-*` (`scripts/pk-gang-record/run-1.json`). The four members start in the loadouts that the
run started with (the wear and pack of the loadout files of the run), at the Edgeville bank, and march to the post as
the squad script does. The three clones are the base clones. `SQUAD_GANG_PREY=0,1,0` sends the gang to the first two
members, as the feed shows it in the live run. The members had Prayer level 99 and current level 0 (status files of the
four, and `PRAYER_GUARD` points [0,0]): the replay gives them Prayer level 1, the nearest state the bench has to no
points. That state changes the combat level of a member from 126 to 113.

Hosted runners, seeds 1, 2 and 3 (run 44411582416). Live: 5 kills, 279 Hitpoints lost, kills 22 to 54 ticks after the
first attack (mean 34), 2 members lost Hitpoints, no death.

| Measure | Live | Replay | Error |
|---|---|---|---|
| Kills a run (the clones do not come back) | 5 | 3 | not comparable |
| Hitpoints lost a kill | 56 | 72 | +29% |
| Ticks of a fight to its kill | 34 | 62 | +82% |
| Members that lost Hitpoints | 2 | 2.3 | +15% |
| Deaths of ours | 0 | 0 | none |

The raw values by seed (kills, Hitpoints lost by member in the order UnderMyKilt, mmsmk1232, TrouserSnake, TheFullMonty):
3 kills, 74, 117, 0, 0; 3 kills, 79, 104, 0, 0; 3 kills, 94, 178, 1, 0. The replay on six more seeds (run 44415206897)
lost 206, 385 (1 kill), 150, 257, 215 and 204 Hitpoints; the pooled value of those 16 kills is 89 a kill.

What the replay shows:

- **With the live state the bench is as hard as the live run, not softer.** 72 to 89 Hitpoints a kill against 56, with one
  live run of 5 kills. The earlier clone numbers (16 to 21 Hitpoints a kill) came from members with full prayer points
  and one kit.
- **Prayer points halve the Hitpoints lost a kill.** The same replay with full prayer points lost 51, 22 and 37 Hitpoints a
  kill (mean 37, 9 kills; `extra:clone-run1-prayer-x1`).
- **The target pick decides who takes the damage.** With the gang on the nearest member (`extra:clone-run1-nearest-x1`),
  one member took 108 to 225 Hitpoints and the others none: 57 Hitpoints a kill, 1.3 members hit. With the gang on the
  first two members, 2.3 members lost Hitpoints, as live. The live rule that picks among members at the same distance is
  `unknown`: the live gang attacked the two members in dragonhide, in 6 fights, with all four within 1 to 3 tiles in 4
  of them.
- **Two clone behaviours do not explain the length of a fight.** A gang that never eats and a gang with no protect prayer
  have kill times of 57 and 51 ticks against 62 for the base. The live fights are 22 to 54 ticks. The cause is open.

### The fidelity case

`extra:clone-run1-fidelity-x1` passes only when the run has 1 kill or more, 2 to 4 members lose Hitpoints, and a run with 2
kills or more loses 33 to 56 Hitpoints a kill. The band is the lowest and the highest of the two live squad runs, run 1
and run 3, with no margin added; its source numbers are in `run-1.json` ("fidelity", `bun scripts/measure/pk-gang-run1.ts live <log>`):

| Live run | Kills | Hitpoints lost | Hitpoints a kill | Fights | Kills a fight | Ticks to a kill | Members hit |
|---|---|---|---|---|---|---|---|
| run 1 (`.practice/gang-hunt/squad-run-1.log`) | 5 | 279 | 56 | 20 | 0.25 | 34 | 2 |
| run 3 (`.practice/gang-hunt/squad-run-3.log`) | 19 | 630 | 33 | 88 | 0.216 | 44 | 4 |
| both | 24 | 909 | 38 | 108 | 0.222 | - | - |

Hosted run 44450201424 on head 960dc4408f, seeds 1 to 30 of the case: 86 kills (2.9 a seed), 6043 Hitpoints lost, no death of
ours. Pooled, the replay loses 70.3 Hitpoints a kill (live 33 and 56, both runs 38), takes 0.229 kills a fight (live 0.222) and
64 ticks to a kill (live 34 and 44), and 2.4 members lose Hitpoints (live 2 and 4). **11 of the 30 seeds are inside the band**:
18 are above 56 and 1 is below 33 (28). A seed is a run of 2 or 3 kills, and its Hitpoints a kill go from 28 to 184, so a band
of the live range cannot be a test that a seed passes; the pooled numbers above (the table of
`bun scripts/measure/pk-gang-run1.ts table <live log> <case logs>`) are the comparison. The case is in no smoke or CI selection
(`SMOKE_KEYS`, `ci.yml`): it runs by name on a hosted run, so no gate is flaky. The clones are harder than the live gang
per kill (+25% over the highest live run, +85% over both) and their kills take longer.

### The climb on the live state

Seeds 1, 2 and 3, hosted runs 44411582416 and 44413797291. "Rune" is the loadout of TrouserSnake and TheFullMonty
for all four members. "Rune first" puts the two rune loadouts in the members that the gang attacks first, and the
two dragonhide loadouts last.

| Condition | Kills | Deaths of ours | Hitpoints lost a kill | Ticks of a fight | Hitpoints lost by seed |
|---|---|---|---|---|---|
| live loadouts, no prayer points | 9 of 9 | 0 | 72 | 62 | 191, 183, 273 |
| live loadouts, full prayer points | 9 of 9 | 0 | 37 | 52 | 153, 65, 112 |
| rune first, no prayer points | 7 of 9 | 0 | 51 | 82 | 120, 157, 82 |
| rune first, full prayer points | 9 of 9 | 0 | 32 | 56 | 81, 119, 84 |
| all rune, no prayer points | 9 of 9 | 0 | 74 | 71 | 163, 384, 121 |
| all rune, full prayer points | 9 of 9 | 0 | 26 | 47 | 67, 69, 100 |

- **Prayer points are the one lever outside the spread.** Each pair of rows with the same loadouts loses 2 to 3 times the Hitpoints
  without them.
- **The loadouts and the member order are not separated** by three seeds: 37, 32 and 26 Hitpoints a kill with prayer,
  72, 51 and 74 without, with a spread of 2 to 3 times inside a row.
||||||| 4b839d5e98

## The attackers

Other teams run bots on this server. The attacker library puts attackers of a given kind on the post in place of the
clones (`extra:attack-*`). `SQUAD_GANG_KIT=<kit>+<kit>` gives gang account i the kit `list[i]` of `packages/planner/src/pk-kits.ts`,
`SQUAD_GANG_PROFILE` its fight profile (here `champion`, the profile of the hill climb) and `SPAR_B_OPTS` its options.
`SQUAD_GANG_PREY=<member index>` sends each attacker to one member. The squad is the four members of live run 1 in their
own loadouts, with full prayer points unless the case says no prayer. A cell is what the squad run prints: attackers
killed, deaths of ours, Hitpoints lost.

The variants of an attacker, the climb of its own rules:

- **plain**: the champion's options. The attacker leaves when it is outnumbered (`escapeOutnumbered`).
- **fight**: `escapeOutnumbered: null`, the attacker fights to its death.
- **pile**: fight, and every attacker hunts member 1 (`SQUAD_GANG_PREY=1`). A real team does this.

### The matrix: our squad of four on the multi-way post

Hosted run 44418140982, seeds 1, 2 and 3. Raw Hitpoints lost by seed. "D1" is a death of ours in that seed.

| Attacker | plain | fight | pile | pile, squad with no prayer points |
|---|---|---|---|---|
| mage | 0 killed; 0, 1, 28 | 3 killed; 8, 5, 34 | 3 killed; 13, 5, 11 | 3 killed; 35, 13, 10 |
| ranger | 0 killed; 89, 33, 64 | 3 killed; 185, 90, 78 | 3 killed; 173, 130, 111 | 3 killed; 259, 210, 285 |
| tribrid | 2 killed; 8, 18, 16 | 3 killed; 8, 63, 56 | 3 killed; 8, 63, 60 | 3 killed; 101, 98, 208 |
| tribrid with the dragon spear | 0 killed; 0, 11, 53 | 3 killed; 10, 75, 61 | 3 killed; 74, 30, 184 | 3 killed; 142, 252, 143 |
| team of 3 (mage, ranger, tribrid) | 2 of 9 killed; 850, 490, 161 | 6 of 9; 419, 793, 968 | 6 of 9; 780, 689, 891 | 3 of 9; 1014 D1, 976 D1, 916 D1 |
| team of 5 (2 mages, ranger, 2 tribrids) | 1 of 15; 1055, 513, 1255 | 0 of 15; 283, 921, 490 | 1 of 15; 535, 486, 704 | 0 of 15; 158 D1, 1, 257 |

### Our setups against the two teams (pile variant, full prayer points)

Hosted run 44419714637 (seeds 1, 2, 3), compared with the pile column above.

| Our setup | Team of 3: killed of 9; Hitpoints lost | Team of 5: killed of 15; Hitpoints lost |
|---|---|---|
| four members, multi-way post (the base) | 6; 780, 689, 891 | 1; 535, 486, 704 |
| four members, the gang's single-way post | 5; 557, 538, 426 | 3; 542, 759, 938 |
| six members (the four loadouts and two more rune) | 9; 417, 357, 381 | 10; 1113, 1030 D1, 944 |

### The policy table

What the cells support. Each row is evidence from three seeds, not a rule that has run live.

| Threat seen | Setup | Move |
|---|---|---|
| one mage, ranger, tribrid or spear tribrid | the squad of four | Stay and fight. The attacker dies when it fights on (3 of 3 in every variant), at 5 to 34 Hitpoints lost for a mage, 78 to 285 for a ranger, 8 to 208 for a tribrid and 10 to 252 for a spear tribrid. A lone attacker that is outnumbered leaves. |
| a team of 3 piling one member | full prayer points | Fight. 689 to 891 Hitpoints lost, 6 of 9 attackers killed. With six members all 9 are killed at 357 to 417. |
| a team of 3 and the squad has no prayer points | the squad of four | Do not stay. One of ours died in each of the 3 seeds (916 to 1,014 Hitpoints lost). |
| a team of 5 | the squad of four | Do not fight it: 1 of 15 killed at 486 to 704 Hitpoints lost, and with no prayer points 1 death in 3 seeds. |
| a team of 5 | the squad of six | It kills 10 of 15 at 944 to 1,113 Hitpoints lost and 1 of ours died in 3 seeds. |
| any team | the gang's single-way post | No gain on the team of 5 (3 of 15 killed, 542 to 938). The team of 3 costs fewer Hitpoints there (426 to 557) and 5 of 9 die. |

Prayer points are the first rule of every row: a squad with none lost accounts to a team of 3 and 5.

Not done: the third party that arrives in the middle of the gang fight, a retreat rule (walk out) against a team, the
kit of each member against a mage (rune against dragonhide), and the climb of an attacker's own choice of target. The four
pure kits (`pure-iban`, `pure-god`, `pure-ranger`, `pure-dds`) had no fight in 3 seeds in the first run of these cases; the
first cells of that run also gave the attackers the clones' melee rotation, and are not kept. The attackers do not
yet choose a member by armour or by Hitpoints.

## The threat climb

The owner order: our accounts kill whoever attacks them while they kill the gang. A third party arrives in the middle of
the gang fight (`extra:threat-*`). The squad is the four members of live run 1, against the three clones (each with its
own profile from its record, `SQUAD_GANG_PROFILES`) and attackers that start 25 tiles north-east of the post and hunt the
squad. The squad's targets are the clones only (`SQUAD_TARGET_COUNT=3`), so the squad does not attack an attacker unless a
rule makes it. The attackers fight on (`attacker-fight`) and pile on member 1.

"Radar off" is the squad of live run 1 with no threat radar. "Radar" is the threat radar of #1166 (`SQUAD_THREAT=1`: protect
prayer, retreat). The objective is kills of the clones and of the attackers, with the deaths of ours as a hard limit, the
radar-off row being the baseline. Hosted runs 44427016794 and 44428388815, seeds 1 to 10. Each cell is: kills (clones +
attackers) over 10 seeds; deaths of ours over 10 seeds; Hitpoints lost over 10 seeds, in tens.

| Third party | Prayer points: radar off | Prayer points: radar | No prayer points: radar off | No prayer points: radar |
|---|---|---|---|---|
| one mage | 25 (13 + 12); 0; 665 | 21 (12 + 9); 0; 586 | 25 (23 + 2); 1; 795 | 1 (1 + 0); 0; 107 |
| one ranger | 17 (8 + 9); 4; 1478 | 17 (13 + 4); 5; 1332 | 25 (23 + 2); 9; 1356 | 3 (2 + 1); 0; 245 |
| one tribrid with the dragon spear | 20 (13 + 7); 3; 1011 | 19 (10 + 9); 3; 956 | 20 (17 + 3); 5; 1044 | 2 (2 + 0); 0; 203 |
| team of 3 (mage, ranger, tribrid) | 18 (10 + 8); 10; 1134 | 8 (5 + 3); 1; 338 | 10 (9 + 1); 4; 719 | 2 (2 + 0); 0; 203 |
| team of 5 (2 mages, ranger, 2 tribrids) | 19 (11 + 8); 15; 1105 | 0 (0 + 0); 0; 67 | 1 (1 + 0); 11; 421 | 0 (0 + 0); 1; 115 |

What the cells show:

- **With no radar the squad dies to a team.** A team of 3 killed 10 of ours in 10 seeds, and a team of 5 killed 15 (11 with no
  prayer points). One ranger killed 4 (9 with no prayer points).
- **The radar of #1166 is safe and passive.** Against a team of 5 it ends with no death (1 with no prayer points) and no kill: the
  squad leaves. Against a team of 3 it kills 8 and loses 1. A team does not get a fight from it.
- **The radar is not safe against one ranger or one spear tribrid with prayer points.** One ranger: 5 deaths against 4 with the
  radar off. The spear tribrid: 3 against 3. The deaths limit (never above the radar-off baseline) fails in the ranger cell.
- **With no prayer points the radar leaves almost always** (0 deaths in four of five cells) and kills at most 3.

The fight-or-flight rule (pvp-proof, #1183) turns on an attacker, focuses fire, freezes, prays by style, and retreats only when
the fight is lost. Its numbers are the climb: the win-chance threshold, the target order, the freeze use and the pull to
the single-way post. The cases above are its baselines. The climb waits for those numbers as options.

## The fight-or-flight climb

The radar of #1183 decides to fight or leave from a win-chance estimate with four constants: `SQUAD_THREAT_LOSE` (default
0.9), `SQUAD_THREAT_PROTECT` (0.6), `SQUAD_THREAT_PILE` (0.7) and `SQUAD_THREAT_THEIR_FOOD` (10). The cases are the third-party
cases with the radar on (`extra:threat-<team3|team5|ranger>-fof-<setting>-x1`): the squad of live run 1 with full prayer
points against the three clones and the third party, which is not a target of the squad and is hunted by the interloper rule.
Hosted runs 44430373121 and 44433043355, seeds 1 to 10 for each cell. Each cell is: kills (clones + attackers); deaths of
ours; Hitpoints lost in tens. The radar-off baseline (the table of "The threat climb") has 18, 19 and 17 kills with 10, 15 and 4
deaths for the team of 3, the team of 5 and one ranger. The deaths limit is met in every cell here.

| Setting | Team of 3 | Team of 5 | One ranger |
|---|---|---|---|
| the old counting rules (`SQUAD_THREAT_ODDS=0`) | 16; 1; 1272 | 0; 0; 52 | 25; 0; 741 |
| the defaults (LOSE 0.9, PROTECT 0.6, PILE 0.7, THEIR_FOOD 10) | 24; 0; 1255 | 17; 1; 1078 | 28; 0; 623 |
| `SQUAD_THREAT_LOSE=0.7` | 27; 0; 1206 | 22; 0; 1133 | 26; 0; 553 |
| `LOSE=1.1` | 20; 0; 988 | 11; 0; 867 | 25; 0; 559 |
| `SQUAD_THREAT_PROTECT=0.4` | 30; 0; 1209 | 24; 0; 1289 | 23; 0; 642 |
| `PROTECT=0.8` | 29; 2; 987 | 6; 0; 559 | 27; 0; 750 |
| `PROTECT=0.3` | 24; 0; 1272 | 17; 0; 1304 | - |
| `SQUAD_THREAT_PILE=0.5` | 15; 1; 1126 | 12; 0; 997 | 27; 0; 503 |
| `PILE=0.9` | 28; 0; 1046 | 13; 0; 1029 | 31; 0; 582 |
| `SQUAD_THREAT_THEIR_FOOD=5` | 26; 1; 1212 | 20; 1; 1241 | 26; 1; 715 |
| `THEIR_FOOD=20` | 19; 0; 950 | 1; 0; 79 | 30; 0; 649 |
| `PROTECT=0.4`, `LOSE=0.7` | 29; 1; 1167 | 19; 1; 1211 | - |
| `PROTECT=0.4`, `LOSE=0.5` | 26; 0; 1142 | 18; 0; 1346 | - |
| `PROTECT=0.4`, `LOSE=0.7`, `PILE=0.9` | 24; 0; 1086 | 20; 2; 1247 | - |
| `PROTECT=0.4` (control, run 44434441593) | 25; 0; 1224 | 26; 0; 1287 | 25; 0; 715 |
| `PROTECT=0.4`, `LOSE=1.2` | 23; 0; 974 | 13; 1; 1123 | 22; 0; 861 |
| `PROTECT=0.4`, `LOSE=1.5` | 29; 0; 1078 | 15; 0; 1000 | 24; 0; 660 |
| `PROTECT=0.4`, `SQUAD_THREAT_SINGLE=2` | 24; 1; 1254 | 14; 0; 1286 | 23; 0; 690 |
| `PROTECT=0.4`, `SINGLE=99` (never walk to single-way) | 20; 0; 1205 | 15; 0; 1150 | 23; 1; 480 |

- **The win-chance estimate beats the counting rules.** Against the team of 5 the counting rules kill nothing (0) and the defaults
  kill 17. Against the team of 3 they kill 16 with a death, the defaults 24 with none.
- **One change from the defaults.** `PROTECT=0.4` kills 30 and 24 against the defaults' 24 and 17 for the two teams, with no death
  (the defaults lost one account to the team of 5). `LOSE=0.7` and `PILE=0.9` are next (27 and 22; 28 and 13).
- **Combined settings do not add.** `PROTECT=0.4` with `LOSE=0.7` or with `PILE=0.9` kill 29, 24 and 19, 20 with up to 2
  deaths. A cell is one run of 10 seeds, so a difference of about 5 kills is not separated.
- **One ranger is held by every setting** (no death except `THEIR_FOOD=5`, 1) and the kills are 23 to 31.
- **The champion rule is the defaults with `SQUAD_THREAT_PROTECT=0.4`:** 77 kills and no death over the three threats
  (30 + 24 + 23), against the defaults' 69 kills and one death. The margin is small and one batch: the evidence for it is the
  first-round cells of both teams.
- **Nothing moves off `PROTECT=0.4`.** The control, run 44434441593 on seeds 1 to 10, kills 25, 26 and 25 (76, no death),
  so the first batch (77) holds. A higher `LOSE` (1.2: 58 kills, 1 death; 1.5: 68, none) and a changed pull to single-way
  (`SINGLE=2`: 61, 1 death; `SINGLE=99`: 58, 1 death) all kill less than the control. The team of 5 is the cell that
  separates them: 26 kills for the control, 12 to 15 for every other setting. `LOSE=1.5` is the nearest rival, 8 kills
  behind over the three threats, and it is not above the spread of one cell (about 5 kills).
- **Not climbed:** target order, freeze use and `PILE` on top of `PROTECT=0.4`. The radar has no option for the first
  two (`threatOptions` reads `lose`, `protect`, `pile`, `theirFood`, `singleWayMin`, `cooldown`, `act`, `expected`, `odds`).

## The skull of the gang

The clones start skulled (kit `ganker-dds-skull`: varp 78 = 2000, as the live gang shows it), so a clone death keeps 1 item with
Protect Item and 0 without. The live gang died unskulled in most deaths of run 3 (17 of 19), where a death keeps the 3 dearest
items and no dagger drops (death.rs2 pvp_death_lose_items; pk_skull.rs2 skulls the attacker unless the target hit it first).
The cases `extra:clone-run1-unskulled-x1` and `extra:clone-run1-unskulled-prayer-x1` are the cases `extra:clone-run1-x1` and
`extra:clone-run1-prayer-x1` with the clones on the kit `ganker-dds` (no skull at the start); the engine's own skull rule then
decides. Each `PK died to <name> after N ticks` line ends with ` skull=<0|1> keeps=<n> lost=<units> lostValue=<coins>`: the skull
bit (head icon bit 1), the items that the death keeps and the units it loses, read on the last tick that the account was alive
(the client clears the skull at the death itself). A gang account prints it with no tag; a squad member prints it with its tag.
`keeps` counts Protect Item from the option of the fight loop (`protectItemNow` in `fight.ts`), not from the varp: a clone that
asks for Protect Item has it off in about a third of its fight ticks ("Dagger mode" below), so a `keeps=1` death can drop the dagger.

Hosted run 44437396087, seeds 1 to 8. Kills; clones dead; Hitpoints taken; the skull of the clone deaths (skull / keeps / lost):

| Case | Kills | Clones dead | Hitpoints taken | Skull of the clone deaths |
|---|---|---|---|---|
| skulled gang, no prayer points | 11 | 15 | 2190 | 15 of 15 skulled (keeps 1) |
| unskulled gang, no prayer points | 13 | 14 | 2156 | 14 of 14 skulled (keeps 1) |
| skulled gang, prayer points | 4 | 9 | 3281 | 9 of 9 skulled (keeps 1) |
| unskulled gang, prayer points | 1 | 9 | 4082 | 6 skulled (keeps 1), 3 unskulled (keeps 4, lost 0) |

- **The skull rule runs in the bench.** A clone that has no skull takes one when it hits first: 20 of the 23 deaths of the unskulled
  gang are skulled. With prayer points the squad hit first in 3 of 9 deaths, and those clones died unskulled with nothing lost.
- **An unskulled death drops nothing.** `keeps=4 lost=0` is the 3 dearest items and Protect Item; the loot of that death is what
  the clone's pack held beyond them. This matches run 3, where the receipts hold sharks and arrows and no dagger.
- **Use the unskulled cases for the loot of a kill.** The skulled kit keeps 1 item at a death, the live gang kept 3 in 17 of 19 deaths.
- Not measured: the bait test (the squad holds fire and lets the gang hit first). The option is the squad's, not the clones'.
  The cells are 8 seeds, so a difference of 2 kills between two cases is not separated.

## The prayer of the gang

**The rule.** A gang account picks its protect prayer from the weapon of the one player it faces (`fe`), not from the players
around it; it never picks Protect from Magic. Evidence: the feed of live run 3 (`.practice/gang-record/feed-1795044543853.jsonl`),
each change of a gang account's head icon to a protect prayer (not to off), read with `.practice/gang-prayer-faced.ts`:

- 160 swaps: 83 to Protect from Melee, 77 to Protect from Missiles, 0 to Protect from Magic.
- 107 swaps name a faced player; in 98 the new prayer is the weapon class of the faced player. By account: Goondelf 39 of 39, Ligma
  20 of 21, Sugma 39 of 47.
- 19 swaps are tests of the rule against a squad rule: the players within 12 tiles hold mostly another class than the faced one.
  In 15 the prayer follows the faced player, in 4 the majority. Lines (all in the feed): k=229084 Ligma prays melee, faces
  Pocketpool (melee), the other three in range hold ranged; k=229102 Ligma prays ranged, faces Pocketpool (ranged), two of the squad
  and two other players near hold melee; k=229130 Sugma prays ranged, faces UnderMyKilt (ranged), the other three hold melee.
- Not tested: 53 swaps have no faced player in the feed. A swap of the faced player's weapon in the last ticks also gives a
  mismatch, so the 9 swaps that differ are not all a squad rule.

**The clones.** A clone's overhead is the style of its target's weapon, but a hit from another player in the last 10 ticks takes
the overhead to that hitter's weapon first (`hitter` in `fightPlayer`), which for a mage is Protect from Magic. The option
`facedPrayer` removes that: the overhead follows the faced player only. The clone profile sets it (`cloneProfile`), so every clone case
has it; the cases `-faced-` equal the controls after that change, and the numbers of the cases before it are those of the old rule. The tank lock is the squad option `SQUAD_TANK=<member>,...`: the listed members hold melee and all others
hold ranged (a bench option; a gang account then prays melee against the tank and the bow shots of the others meet no overhead).

Cases: the squad of live run 1 (prey members 0 and 1) with the clones. The controls are `extra:clone-run1-x1` and
`extra:clone-run1-prayer-x1`; `-faced-` adds `facedPrayer`; `-tank-` adds `facedPrayer` and `SQUAD_TANK=0,1`. Hosted runs
44440391064 (prayer points) and 44440397115 (no prayer points), seeds 1 to 10, on head 2cb2678eec (base: master at 699b3f4a34; the later master commits are not in those runs). Sums over the 10 seeds; every case passed all 10
seeds with no death of ours:

| Case | Kills | Kill receipts | Clones dead | Hitpoints taken | Trips |
|---|---|---|---|---|---|
| no prayer points: current rotation | 12 | 12 | 19 | 2491 | 40 |
| no prayer points: `facedPrayer` | 14 | 14 | 21 | 2178 | 40 |
| no prayer points: `facedPrayer` + tank lock | 14 | 14 | 19 | 3067 | 40 |
| prayer points: current rotation | 6 | 6 | 14 | 4561 | 41 |
| prayer points: `facedPrayer` | 5 | 5 | 11 | 4172 | 41 |
| prayer points: `facedPrayer` + tank lock | 7 | 7 | 16 | 3612 | 40 |

Kills and Hitpoints taken by seed (seeds 1 to 10), current rotation / `facedPrayer` / tank lock:

- no prayer points kills: 1 1 1 1 1 1 2 1 1 2 / 1 1 3 1 1 1 0 3 1 2 / 1 0 1 0 2 3 3 3 0 1.
- no prayer points taken: 520 131 175 197 203 207 224 296 285 253 / 278 225 121 143 219 159 273 233 173 354 / 396 297 219 237 335 244 260 585 380 114.
- prayer points kills: 0 2 0 1 0 0 0 1 1 1 / 0 0 0 2 1 1 1 0 0 0 / 1 1 0 1 0 1 2 0 0 1.
- prayer points taken: 624 167 547 152 547 503 525 481 160 855 / 271 642 247 298 571 208 469 515 592 359 / 401 343 232 351 414 357 314 343 464 393.

**The tank lock over 30 seeds.** Seeds 11 to 30 on hosted runs 44442654347 (prayer points) and 44442658706 (no prayer points), with
seeds 1 to 10 above. `facedPrayer` on in all four cases; the tank lock off (`faced`) and on (`tank`, `SQUAD_TANK=0,1`). Every one of
the 120 runs passed with no death of ours, and the kill receipts equal the kills. Sums over 30 seeds; the mean and the standard
deviation (sd) of one seed; the paired difference tank minus faced by seed (mean, standard error):

| Case | Kills | Clones dead | Hitpoints taken | Trips | Kills per seed | Hitpoints taken per seed |
|---|---|---|---|---|---|---|
| no prayer points, tank off | 34 | 51 | 6594 | 120 | 1.13 (sd 0.78) | 219.8 (sd 93.8) |
| no prayer points, tank on | 37 | 50 | 8977 | 120 | 1.23 (sd 1.07) | 299.2 (sd 88.3) |
| prayer points, tank off | 15 | 40 | 13214 | 122 | 0.50 (sd 0.68) | 440.5 (sd 156.0) |
| prayer points, tank on | 13 | 35 | 11434 | 120 | 0.43 (sd 0.68) | 381.1 (sd 173.3) |

- **With prayer points the tank lock kills 13 against 15 and takes 13% fewer Hitpoints** (11,434 against 13,214). Paired by seed:
  kills -0.07 (standard error 0.17), Hitpoints taken -59 (standard error 36). Kills are not at least equal, so the rule for the live
  launcher (kills at least equal and Hitpoints taken lower) is not met: the tank lock stays a bench option.
- **With no prayer points the tank lock takes 36% more Hitpoints** (8977 against 6594; paired +79, standard error 24) for 3 more
  kills (+0.10, standard error 0.23). The Hitpoints gap is the one difference in this table that is above 3 standard errors.

## The escort hold

`scripts/pk-squad.ts` with `ESCORT_HOLD=1 ESCORT_STATE=<file>` holds the post after the gang is out and writes the escort
state (`packages/workers/src/pvp/escort.ts`). `pullArdougneLeverToWildy` waits at the lever until the state says that the
gang is suppressed. The case `extra:escort-keep-5-x1` (`scripts/measure/pk-squad-escort.ts`) runs the hold of the climb's
winner (five of ours in `gang-chain-bind` from the Edgeville bank) against the three clones, and one walker of combat 101
that waits at the lever and then stands on the Keep post (3155, 3924) for 764 ticks.

Hosted run 45613814590 (head 3fe200be6a), seeds 1 to 10: 10 of 10 pass. No player hit the walker, and no account died.
The gate wait is the ticks from the walker's arrival at the lever to the clear signal.

| Seed | Ticks | Gate wait | Kills | Clones at the clear | Hitpoints taken by the squad | Trips |
|---|---|---|---|---|---|---|
| 1 | 1547 | 710 | 1 | 1 dead, 2 away | 91 | 7 |
| 2 | 1519 | 685 | 3 | 3 dead | 106 | 7 |
| 3 | 1036 | 200 | 3 | 3 dead | 55 | 5 |
| 4 | 1024 | 190 | 3 | 3 dead | 67 | 5 |
| 5 | 1525 | 689 | 1 | 1 dead, 2 away | 87 | 7 |
| 6 | 1076 | 240 | 3 | 3 dead | 111 | 5 |
| 7 | 1078 | 244 | 3 | 3 dead | 70 | 5 |
| 8 | 1085 | 250 | 3 | 3 dead | 101 | 6 |
| 9 | 1515 | 680 | 1 | 1 dead, 2 away | 163 | 7 |
| 10 | 1048 | 215 | 2 | 2 dead, 1 away | 59 | 5 |

- **The member floor sets the long waits.** In seeds 1, 2, 5 and 9 no clone was present after gate wait 110 to 135, and the
  gate then read `squad 3 of 5 hold, 4 needed` for 565 to 575 ticks, until the members that left on a bank trip or a
  teleport came back. `ESCORT_MIN_SQUAD=3` cuts that wait. Three of ours lost an account in the climb.
- **The gate holds a route back while a clone is alive in the Wilderness.** Seed 2 of run 45612401043 (head 61ad844c99,
  a stand of 300 ticks): no clone died, and clone `g` stopped at (3069, 3524), Wilderness level 1, after its walk-out (a
  bench clone ends its loop after an escape). The state said `g present` to the end, the gate threw after 1,500 ticks,
  and the walker took no hit at the lever. The other 9 seeds of runs 45612401043 and 45612965131 passed.
- Not measured: a gang account that comes back while a route stands at the Keep (a dead clone does not come back, and
  the clones hunt the squad only), the hold on a live run, and the world feed as the source of `away` (the bench feeds
  the radar from the gang sessions).

## The fallback cascade

Claim: with the plain focus fractions of `squadFallbackPlan` (`packages/workers/src/pvp/squad.ts`), a gang that piles all
three accounts on one member drives that member out at 68 to 84 HP, and then the next one, so the squad leaves the
gang one member at a time. While the squad holds its numbers (the member and its allies in view at least as many as the
enemies in view), the held fractions `HELD_FOCUS` (focus pile 0.60, heavy focus 0.50) keep the member in the fight.
`SQUAD_HELD_FOCUS=<pile>,<heavy>` sets other fractions and `SQUAD_HELD_FOCUS=off` gives the plain fractions.

The live hold (live squad run 3, log `.practice/squad-kit/logs/hold-test-3.out` in the main checkout): five of ours in the
kit rule `gang-chain-bind`, `ESCORT_HOLD=1`, about 15 minutes. `RESULT ok squad accounts=5 kills=2 killReceipts=2
receiptDomain=live feedMatched=2 died=0 taken=603 trips=13`.

- The gang met the squad on its march at Wilderness level 11 to 13, on multi-way tiles, before the squad reached the post.
  All three hit the members of the squad there (the `THREAT` records name the tile as multi).
- Seven `coordinated fallback (teleport)` lines, each at 68 to 84 HP: hp=72 enemies=3 allies=4, hp=84 3/3, hp=72 3/3,
  hp=73 3/2, hp=70 3/2, hp=68 2/1, hp=83 3/0. Each member that left took one ally from the next count.
- Both kills were Sugma, 3 minutes 41 seconds apart (about 550 ticks), against the return of 1,130 to 1,430 ticks in
  "The gang in a long fight".
- The escort state said `suppressed: false` at each read (`squad 0 of 5 hold`, then `squad 3 of 5 hold, 4 needed`, all
  three gang accounts present on a fresh world feed). The state file keeps only its last write.

The pile replay, `extra:clone-run1-pile-prayer-x1`: the four members of run 1 with full prayer points, all three clones on
member 0, and on the next member when member 0 leaves. Hosted runs 45630562005, 45630563507, 45630562382 and 45630562613,
seeds 1 to 8, kills of 24 (8 seeds of 3 clones):

| Focus fractions (pile, heavy) | Pile replay | `clone-run1-prayer-x1` (gang on members 0 and 1) | `clone-run1-x1` (no prayer points) | Deaths of ours |
|---|---|---|---|---|
| plain (0.86, 0.76) | 7 | 13 | 24 | 0 |
| 0.70, 0.60 | 14 | 20 | 24 | 0 |
| 0.60, 0.50 | 19 | 21 | 24 | 0 |
| 0.50, 0.40 | 17 | 17 | 24 | 0 |

Kills by seed at 0.60, 0.50: pile 3 2 3 1 2 2 3 3, gang on members 0 and 1: 3 2 3 3 3 2 2 3. With the plain fractions:
pile 1 1 2 0 0 1 1 1. At 0.50, 0.40 a member leaves later and its recovery takes longer, so the kills fall. In the same
runs `extra:escort-keep-5-x1` passed 7 of 8 seeds with the plain fractions and 6 of 8 at 0.60, 0.50. Each fail is the
gate: a clone stayed present (`escort not clear after 1500 ticks`), and the walker took no hit in any seed.

The live hold with the held fractions (live squad run 4, log `.practice/squad-kit/logs/hold-test-4.out` in the main
checkout): the same five of ours, `ESCORT_HOLD=1`, the default `HELD_FOCUS`, about 15 minutes. `RESULT ok squad accounts=5
kills=10 killReceipts=10 receiptDomain=live feedMatched=10 died=0 taken=987 trips=7`.

- The kills: Goondelf 4, Sugma 3 and Ligma 3, each at Wilderness level 15 or 16 on the post, each matched on the world
  feed. Masterbaiter made 6, Knightstick 2, Deeppockets 1 and TrouserSnake 1.
- Two `coordinated fallback (teleport)` lines: hp=88 enemies=1 allies=4 and hp=83 enemies=1 allies=3. With 1 enemy at
  that HP, the only rule of `squadFallbackPlan` that fits is `dry` (no food in the pack). The two members started with 11
  and 16 lobsters: the kit rule `gang-chain-bind` accepts a pack with food in about half of its food slots (the floors
  in `squad-ready.ts` were 10 of 20, 11 of 21 and 12 of 23).
- The gang comes back to its post: from the kill of one account to its next kill took 3 minutes 26 seconds to 4 minutes
  57 seconds (about 515 to 745 ticks). The escort calls an account `dead` for `ESCORT_DEAD_TICKS` (1,100 ticks) after a
  kill line, unless the view or a fresh world feed shows it again, so the gate depends on that sighting.

Gap: the escort state file keeps only its last write, so no record shows whether the gate was clear during the hold, and
no route went through the gate in a live run. The bench clones do not come back after a death.

## The windup keeps its hits

Claim: a teleport does not stop the hits that land during its windup. It keeps them, and they all land on the arrival tile.
A member that a pile of 4 or 5 hits down to under about 37 HP before its escape dies at Camelot, with the escape logged as a
success.

The engine:

- Each PvP hit is a strong queue on its target: `.strongqueue(pvp_damage, $delay, $damage)`
  (`content/scripts/skill_combat/scripts/pvp/pvp_combat.rs2`, `[proc,.pvp_damage]`). An open menu does not hold it: the
  engine closes the menu on each tick that the hit is in the queue (`engine/entity/Player.ts`, `processQueues`).
- A queued script runs only when `canAccess()` is true and its delay is spent (`engine/entity/Player.ts`, `processQueue`).
  `canAccess()` is false while the player is `delayed`. The delay of each request still counts down.
- The teleport spells run `p_delay(1)`, then `p_delay(0)`, then the jump (`skill_magic/scripts/spells/teleport.rs2`,
  `player_teleport_normal`).
- On the tick that the delay ends, `processPlayers` (`engine/World.ts`) resumes the script first, which jumps, and then
  runs the queues. A hit with a longer projectile delay lands 1 or 2 ticks after the arrival.
- An eat that arrives after the cast is dropped: `OpHeldHandler` returns while the player is `delayed`. A shark refuses a
  second eat for 2 ticks (`consume.rs2`, `%eat_delay`), with no message.

The evidence, `extra:attack-team5-pile-six-x1`, hosted runs 45696459800 and 45696461017, seeds 1 to 16 each, 107
escapes. All 4 deaths of ours were member 1 (the member the attackers pile on), after `SQUAD coordinated fallback
(teleport)` at hp 27, 29, 34 and 36 with 4 or 5 enemies. In 3 of the 4, the `DEATH` line shows the last tile alive in the
Wilderness at the fallback HP. The HP did not change during the windup, and the account died on the arrival tick. In the
fourth (seed 6), the account was alive at Camelot with 9 HP, then died there. The squad saw each death only after the
respawn, so it logged `SQUAD died on a bank trip`.

On master at 648fda7b97 (runs 45701534679 and 45701552905, seeds 1 to 16 each), 3 more deaths of member 1 had the same
form. They began the escape at 34, 40 and 54 HP. In one, the eat on the cast tick landed (the last HP alive was 54), and
the windup still killed the account. All 4 runs, escapes with 4 or 5 enemies by the HP at the fallback:

| Escape starts at | Escapes | Deaths |
|---|---|---|
| under 40 HP | 8 | 5 |
| 40 to 54 HP | 27 | 2 |
| 55 to 69 HP | 63 | 0 |
| 70 HP or more | 69 | 0 |

The fight loop reads the fallback rule each tick (`fight.ts`, `o.stop` after each `nextTick`), and `emergencyMulti` sends a
member out at 61 HP with 4 or more enemies. The members under 55 HP fell past 61 in one tick: a volley of the pile.

An eat before the cast loses. The rescue ate alone under a floor of 10 HP for each attacker and cast when the heal showed
(run 45701974509, master plus that rule, seeds 1 to 16). The eats landed, and 3 of the 7 accounts that took the rule still
died in the windup with 40 to 48 HP. The wait moved the cast into the next volley.

| Arm | Deaths of ours | Kills | HP taken |
|---|---|---|---|
| master, run 45701534679 | 1 | 23 | 11,681 |
| master, run 45701552905 | 2 | 24 | 11,204 |
| eat before the cast, run 45701974509 | 4 | 19 | 11,614 |

The rule (`packages/workers/src/pvp/squad.ts`): with 4 or more enemies on a multi-way tile, `squadFallbackPlan` sends the
member out while one more volley of the size it just took leaves it at `WINDUP_SAFE` (0.55) of its maximum or more. The
volley is the largest loss of HP from one tick to the next in the last `VOLLEY_TICKS` (8) ticks (`volleyOf`). After the
escape, the account eats on arrival under `windupFloor`, before it turns auto-retaliate off. `squadDied` reads `isDead`,
so a death in the windup shows at once.

The rule against master, seeds 1 to 16, two runs each, master at 648fda7b97 and the rule at db8755d5ca (master plus
the rule):

| Arm | Deaths of ours | Deaths in the windup | Kills | HP taken | Fallbacks | Bank trips |
|---|---|---|---|---|---|---|
| master, runs 45701534679 and 45701552905 | 3 | 3 | 47 | 22,885 | 153 | 352 |
| the rule, runs 45703509395 and 45703527610 | 2 | 1 | 59 | 22,694 | 140 | 342 |

The windup death of the rule (run 45703509395, seed 10): one volley of 33 took the member from about 78 to 45 HP before
the rule had seen a large volley, and the windup killed it with 65 HP after the eat on the cast tick. The other death
(seed 8) came on the walk back to the post after an escape at 70 HP: the bank trip led the member into the pile at
Wilderness level 15. The two runs of each arm give kills of 23 and 24 (master) and 35 and 24 (the rule), so the gain
in kills and the drop in deaths are inside the spread of the runs.

Gap: the rule is measured only against the attackers of this bench case. Against a pile with smaller volleys, the rule
sends a member out later. No live run shows the size of a live pile's volley.

## The walk back

Claim: a member that escaped and banked walks back alone into the pile that holds the post. Without a stop of its own, the
walk back goes on in the pile until the member dies. A stop on the fight rule comes too late. The member must leave the
pile when it meets it, at the HP it walked in with.

The code: `bankTrip` (`packages/workers/src/pvp/pk-gang.ts`) walks back with the stop that the caller gives as `halt`.
The squad's `halt` is the end of the run. The squad's tick hook keeps eating and praying on the walk
(`createWildSurvival`), but nothing in the walk reads the fallback rule. The walk to the post between fights stops on
`fallbackDue() || radarMove()`.

The evidence, `extra:attack-team5-pile-six-x1`, 4 deaths on the walk back, all at the post (3065 to 3067, 3617 to 3637,
Wilderness 13 to 15):

| Run, seed | Code | `DEATH` hits | `PK kill ... after` |
|---|---|---|---|
| 45703509395, 8 | the windup rule | 14 | 40 ticks |
| 45701974509, 16 | eat before the cast | 10 | 130 ticks |
| 45707415255, 4 | master at cf25dd43c7 | 8 | 132 ticks |
| 45707395415, 8 | the fight-rule stop | 6 | 24 ticks |

In the first three, the attackers' lines before the death show a target at 75 to 97 HP for most of that time (`PK
special ... on true target 90/99`; the lines do not name the target), and the squad logs `SQUAD died on a bank trip`.

The fight-rule stop (`returnStop: () => fallbackDue() || radarMove()`) ended the walk and handed the escape to the hold
loop. In run 45707395415 seed 8 the member met 5 enemies with 1 ally in reach. With 1 ally the fight rule holds until 77
HP. One volley took the member from 80 to 64, the walk stopped at 64 (`SQUAD walk back stopped for an escape at
3065,3637 hp 64`), and the member died in the windup.

The rule (`packages/workers/src/pvp/squad.ts`): the walk back stops on the fight rule, or where it meets a pile
(`walkBackPile`): on a multi-way tile, 3 or more enemies in reach (10 tiles) and at least `WALK_BACK_PILE` (2) times as
many as the member and its allies in reach. On a pile, the hold loop escapes before anything else (`SQUAD walk back met
a pile: escape`).

Seeds 1 to 16, two runs each arm, all on cf25dd43c7 (master) or its children:

| Arm | Deaths of ours | On the walk back | In the windup | Kills | HP taken | Fallbacks | Pile escapes | Bank trips | Cases passed |
|---|---|---|---|---|---|---|---|---|---|
| master, runs 45707411623 and 45707415255 | 2 | 1 | 0 | 41 | 23,361 | 183 | 0 | 389 | 30 of 32 |
| fight-rule stop (3d15e07e20), runs 45707395415 and 45707407199 | 3 | 0 | 3 | 43 | 24,680 | 174 | 0 | 385 | 28 of 32 |
| pile rule (803db26cb4), runs 45708466778 and 45708473628 | 1 | 0 | 1 | 44 | 21,374 | 151 | 26 | 383 | 28 of 32 |

The 26 pile escapes began at 85 to 99 HP, with 3 to 5 enemies and 0 or 1 ally in reach, and none died. The death of the
pile rule (run 45708466778 seed 13) was a fight escape at 58 HP with 5 enemies, before any bank trip. The other death
of master was in a fight. One windup death of the fight-rule stop came from the walk back (seed 8 above). The other two
were fight escapes before any bank trip.

The cases that failed with no death of ours are bench ends, not losses: an attacker's session ended with `no progress:
900 ticks without xp` (fight-rule stop seed 5, pile rule run 45708473628 seeds 1 and 3), or the logout of one account
timed out (pile rule run 45708466778 seed 6). Master had none in its 32 seeds. In each of those seeds at least one member
ended its part on `bank lacks trip requirements`: the bench bank ran out of sharks.

The deaths, kills and HP taken of the two runs of an arm differ by as much as the arms differ (master 0 and 2 deaths,
the pile rule 9,407 and 11,967 HP taken), so the gains are inside the spread of the runs. The class of the walk-back
death is gone from the 32 seeds of each rule arm.

Gap: the pile rule is measured only against the 5 attackers of this bench case, which hold the post. A pile that leaves
the post after the squad has gone is not measured. A member that meets the pile again on each trip spends a trip and its
food each time.

## Dagger mode

A gang account drops its dragon dagger(p) only from a death that is skulled and has Protect Item off: death.rs2
`pvp_death_lose_items` reads `%pk_skull` and `%prayer8` in the tick of the kill message, and the dagger (cost 24000) is the
dearest item of the kit. Live squad run 4 made 10 kills and took 0 daggers. `SQUAD_DAGGER=1`
(`packages/workers/src/pvp/squad-dagger.ts`, off by default) adds three rules to the squad:

- **No first strike.** The squad does not start an attack on a gang account that is unskulled and has not attacked one of
  ours (pk_skull.rs2 `deserves_pk_skull`). It still fights an account that attacks a member, and a skulled one.
- **Kill timing.** A skulled target whose overhead stays off for `SQUAD_DAGGER_OFF_READS` reads in combat (default 6) counts
  as drained (0 prayer points, so Protect Item off too) and comes first. On the live gang this read has no proof ("The live
  gang at its deaths" below). The hold (`SQUAD_DAGGER_HOLD=<fraction>,<ticks>`, default 0.7,300)
  stops the attacks on a skulled target with its overhead on from its first read at or below the fraction, and ends the
  attack click, until its overhead goes off or the ticks pass.
- **Pickup.** Over single-way ground or interlopers, a kill's pickup takes a dagger within 3 tiles. A kill whose message came
  outside the account's own fight gets a pickup once that fight ends (`SQUAD dagger pickup after its fight` lines).

**The bench clones and Protect Item.** Claim: a clone keeps Protect Item on while it has prayer points, as the live gang does,
so a bench dagger comes only from a skulled clone death at 0 prayer points. Conditions: the cases `extra:clone-run1-dagger-*`
and `extra:clone-run1-drained-*` (the squad of run 1 with prayer points, the unskulled clones) on a fight loop with one sender
of prayer inputs (`packages/core/src/prayer-guard.ts`). Evidence: the line `SQUAD gang <name> died: skull= protectItem=
prayer= ... fight= itemOff= longestOverheadOff=` of each clone death, read from the clone's varps in its last tick before the
respawn. Hosted run 45691703915 (head 01d3eb108a, 109 clone deaths): Protect Item off in 0 to 16 fight ticks of 702 to 1,814 in
each case, and 0 skulled clone deaths with points left and Protect Item off; each dagger dropped is a skulled death at 0
points. The live gang kept Protect Item on at 2 skulled kills of run 4 and 4 of run 5. A fight loop that sends prayer inputs
from two places (head 400a002d23 and older) turns a clone's Protect Item off in about a third of its fight ticks with points
left (run 45677187196: 3,714 of 10,678), and its "picked" counts below hold those drops.

**The prayer points of the clones.** A clone fights with Protect Item, Steel Skin and an overhead (drain effects 2 + 12 + 12,
prayer bonus 11: `drainTicks` empties 99 points in 315 ticks), and its fights on the bench end sooner: with no hold no clone
died at 0 points (0 of 43 in run 45679602530). `SQUAD_GANG_PRAYER=<points>` (bench) holds a clone's prayers on before its
first fight until it has that many points, by the engine drain. A clone with points showed no overhead for at most 5 ticks in
a row in combat (`longestOverheadOff`, 422 clone deaths of runs 45677187196, 45679602530 and 45679684438), so the drained read takes 6.

Hosted runs 45679602530 and 45679684438 (head 400a002d23, `SQUAD_DAGGER_OFF_READS` 5), seeds 1 to 8, one seed on each
runner, the squad on for 30 ticks after the gang is out (`SQUAD_GANG_OUT_GRACE=30`). 4 of ours against the 3 unskulled clones
at full prayer points, and with 20 points (`drained`). Sums over the 8 seeds. "At 0 points" is the skulled clone deaths at 0
prayer points (a live dagger); "picked" counts every dagger that the squad took, with the drops of the Protect Item fault:

| Case | Kills | Clone deaths at 0 points | Daggers picked | Deaths of ours | Hitpoints taken | Ticks |
|---|---|---|---|---|---|---|
| off | 19 | 0 | 5 | 0 | 1219 | 3743 |
| no hold | 24 | 0 | 13 | 0 | 818 | 2308 |
| hold 0.3, 300 | 22 | 17 | 18 | 0 | 2067 | 3682 |
| hold 0.5, 200 | 24 | 13 | 16 | 0 | 2677 | 3692 |
| hold 0.5, 300 | 24 | 23 | 20 | 0 | 3034 | 4041 |
| hold 0.5, 400 | 24 | 24 | 20 | 0 | 3093 | 4143 |
| hold 0.7, 300 | 24 | 24 | 22 | 0 | 3144 | 3986 |
| drained, off | 24 | 11 | 18 | 0 | 886 | 2594 |
| drained, no hold | 24 | 10 | 13 | 0 | 698 | 2445 |
| drained, hold 0.5, 300 | 24 | 24 | 21 | 0 | 1105 | 2897 |

The defaults (`SQUAD_DAGGER=1`: 6 reads, hold 0.7 for 300 ticks) with clones that keep Protect Item on, hosted run
45691703915 (head 01d3eb108a), the same seeds, runners and grace. A dagger dropped is a skulled clone death at 0 points:

| Case | Kills | Daggers dropped | Daggers picked | Unskulled clone deaths | Deaths of ours | Hitpoints taken | Ticks |
|---|---|---|---|---|---|---|---|
| off (`extra:clone-run1-dagger-off-x1`) | 15 | 3 | 3 | 7 | 0 | 1479 | 4420 |
| no hold (`extra:clone-run1-dagger-nohold-x1`) | 22 | 5 | 5 | 1 | 0 | 1062 | 2760 |
| on (`extra:clone-run1-dagger-on-x1`) | 24 | 23 | 22 | 1 | 0 | 3059 | 3547 |
| drained, off (`extra:clone-run1-drained-off-x1`) | 24 | 16 | 14 | 8 | 0 | 1090 | 3145 |
| drained, on (`extra:clone-run1-drained-on-x1`) | 24 | 23 | 22 | 0 | 0 | 1120 | 2704 |

- **The hold makes the dagger.** At full prayer points the hold at 0.7 for 300 ticks took 23 of 24 clone deaths to 0 points
  and the squad picked 22 daggers, against 5 of 22 with no hold and 3 of 15 with dagger mode off. It took 2.9 times the
  Hitpoints of no hold (3059 against 1062) and 1.3 times the ticks. Kills per seed by the defaults: 3 3 3 3 3 3 3 3;
  Hitpoints taken: 216 410 494 573 359 391 450 166.
- **No first strike keeps the skull.** With dagger mode off 7 of 15 clone deaths are unskulled (a death that keeps the
  dagger), and seeds 2, 3 and 8 took 833 or 834 ticks for 1 kill; with it on, 1 of 24.
- **The pickup.** The squad took 22 of the 23 daggers dropped by the defaults and 14 of 16 in the drained case with dagger mode
  off. The single-way and interloper rule of the pickup did not run in these cases (no threat radar), so it has unit tests only
  (`daggerPickup`).
- **Two runs of one case differ.** The off case ran on two heads with the same off path: 19 and 20 kills, 1219 and 1113
  Hitpoints taken, 3743 and 4110 ticks (seed 8: 341 and 832 ticks). A difference of that size between two cases is not
  separated.
- Not measured: a live run with dagger mode on; a gang account that comes back after a death (a bench clone does not); 5 of
  ours against the gang; a clone that turns its overhead off with prayer points left. The live gang does that ("The live gang
  at its deaths"), and a bench clone's longest overhead-off run with points is 0 to 2 ticks (run 45691703915). So the bench
  does not test the drained read or the end of the hold on an overhead off against the live behaviour.

**The live gang at its deaths.** Claim: the live gang keeps Protect Item on to its death, also with its overhead off, so a
skulled gang death keeps the dagger. Conditions: live squad run 5, dagger mode off, the 5 of ours on the post (3067, 3640),
with the kill receipt fields `victimHead` (the skull and overhead of the victim in the last tick before the kill message) and
`ground` (the stacks within 3 tiles of the victim's tile 6 ticks after the message). Evidence: `RESULT ok squad accounts=5
kills=7 killReceipts=7 receiptDomain=live feedMatched=7 died=0 attackerKills=0 taken=672 trips=9` in
`.practice/squad-kit/logs/hold-test-5.out`, and the 7 receipts under `.practice/kill-receipts/live/rs-sdk-demo.fly.dev/`:

| Victim view | Kills | Ground has the dagger | Ground has the kit less the dagger |
|---|---|---|---|
| skulled, no overhead | 2 | 0 | 2 |
| skulled, overhead on | 4 | 0 | 2 |
| unskulled, overhead on | 1 | 0 | 0 |

- **Protect Item is the block, not the skull.** 6 of the 7 victims were skulled. Each skulled death with a ground read at its
  tile (4) left bones, both monk's robe pieces (542, 544) and the wizards hat (1017): the kit less its dearest item, which is
  what a skulled death with Protect Item leaves.
- **An overhead off is not 0 prayer points.** 2 of those 4 deaths showed no overhead 1 tick before the kill message. The
  radar records show each gang account with no overhead between its fights and with one in its fights.
- **A kill message outside the killer's fight.** 3 of the 7 came there. Their ground read is around the killer's tile (the
  victim was out of view), and 2 of the 3 show no kit: the read missed the death tile.
- Gap: whether the overheads of the 2 deaths were off for 6 reads in combat (the radar records a sighting each 25 ticks out
  of an attack), so the live drained read of dagger mode stays unproved.

## Keep it true

`scripts/measure/pk-gang-drift.ts` compares new observations with the record:

- `feed <trace ...>`: the measures of new collector files against the record. It prints a `DRIFT` line for a new worn
  item, a changed combat level or a higher hit. It prints one too for a higher eat level, a prayer that changes less
  often or a new post. A share with under 20 samples does not drift. The levels come from the newest hiscore page
  (`pk-gang-record.ts hiscores`).
- `squad <kills> <Hitpoints lost> <case log ...>`: one live squad run against the runs of a clone squad case. It reads
  the kills and the Hitpoints lost of each `RESULT` line of the case logs. It prints `DRIFT` when the Hitpoints of
  a kill are more than 50% away from the prediction, and it fails when the logs hold no run.

After a `DRIFT` line, build the record again, run the clone cases, and climb again from the new clones.

## Unknowns

Each unknown has the observation that closes it in its data file (`closes`).

| Unknown | Observation that closes it |
|---|---|
| The pack: the number of sharks, potions, runes | A tick record of a squad run that takes a gang account to its retreat: the eats of one fight are its pack |
| The prayer points, and the prayers with no head icon | A tick record of a long fight: the tick at which the head icon goes off for good under attack |
| What a gang account does under Bind | A squad run with Bind runes, or a freeze impact on a gang account in a collector file |
| The rule that picks one of several players | More trips with two or more players in range in the collector files |
| The rule that picks retreat or a fight to the death | More fights that take a gang account to 40 Hitpoints or less |
| The hours of a week | The collector for 7 days |

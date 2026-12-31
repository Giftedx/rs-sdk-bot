# Strict Ironman live runs: where the ticks go, and which cut comes next

The goal is the lowest sum of the 22 board times ([the board clock](../AGENTS.md#the-board-clock)). One logged-in tick costs one tick on each open board. **Board ticks** are ticks times open boards. This document ranks each loss and each cut in board ticks.

- `bun tools/race.ts` prints the runs in play and the sum of each finished run. With an account name it prints the 22 board times. `--lost` prints the rows that lost the most against our best clean passes.
- `bun scripts/ironman-live-run/stage-table.ts <account>` prints the ticks, the relogs and the open boards of each row.
- The logs are in `.practice/ironman-live-run/logs/<account>/plan-*.log` on the PC of the run.
- Three values with slashes are the results of the practice seeds 7, 8 and 9. A number of 11 digits is the hosted practice run.

## Result

The lowest sums of the ten finished runs are HaggisNew 1,973,840, DeadHaggis 2,162,653 and MoreHaggis 2,353,710. HaggisNew holds rank 1 on Overall, 31,723 ticks ahead of rank 2. The Master Guide has the board times of IronHaggis and IrnBru.

HaggisNew closed its boards at these ticks: Attack 5,392, Thieving 8,075, Firemaking 17,992, Woodcutting 19,051, Strength and Hitpoints 26,977, Cooking 35,251, Fishing 35,458, Mining 39,899, Defence 41,850, Crafting 62,568, Fletching 69,947, Smithing 77,738, Ranged 94,514, Magic 98,879, Agility 111,811, Prayer 126,214, Herblore 132,265, Runecraft 177,369, Overall and Slayer 249,136, Quest Points 267,341. Four boards closed later than in DeadHaggis: Quest Points (107,178 ticks, because its last quests stand after Slayer), Mining (11,734), Firemaking (2,992) and Woodcutting (2,694).

## Where the ticks go

Walks take about half of the logged-in ticks (`STAGE_LEDGER` lines of the row logs):

| Run | Ticks | Walk | Idle | Animation | XP | Inventory | Dialogue |
|---|---:|---:|---:|---:|---:|---:|---:|
| HaggisNew | 210,165 | 48.9% | 25.8% | 9.9% | 10.9% | 2.8% | 1.7% |
| DeadHaggis | 200,960 | 60.5% | 19.3% | 8.3% | 6.4% | 3.6% | 1.9% |
| FastHaggis | 265,575 | 53.3% | 24.6% | 7.9% | 9.5% | 3.1% | 1.6% |

The largest idle causes of HaggisNew are the weapon cooldown (24,989 ticks) and the wait after a click on an object (13,435). A cut that removes a walk or moves a row gives more than a faster click.

The next table compares the rows of HaggisNew with a floor. The live ticks include 6 for each relog. The floor is an ESTIMATE from the walks of the router, the delays of the server and mean dice. It includes the open cuts below.

| Row | Open boards | Live ticks | Floor | Board ticks above the floor |
|---|---:|---:|---:|---:|
| slayer-99 | 3 | 71,772 | 56,000 | 47,316 |
| ranged-dragons | 9 | 7,399 | 4,500 | 26,091 |
| craft-flax | 12 | 7,661 | 5,640 | 24,252 |
| smith-superheat-shop-99 | 10 | 7,807 | 5,580 | 22,270 |
| wc-3t-draynor | 20 | 6,353 | 5,350 | 20,060 |
| knights-sword | 20 | 2,737 | 1,760 | 19,540 |
| fletch-willow | 11 | 4,351 | 2,600 | 19,261 |
| knight-coins | 22 | 1,550 | 705 | 18,590 |
| qp-frem-ikov-misc | 9 | 8,421 | 6,445 | 17,784 |
| druidic-ritual | 16 | 1,064 | 205 | 13,744 |
| smith-15-unlock | 20 | 808 | 126 | 13,640 |
| fish-3t-shilo | 16 | 4,656 | 3,975 | 10,896 |
| rc-fire-yanille | 4 | 42,538 | 40,100 | 9,752 |
| qp-mid-skilling | 12 | 5,026 | 4,220 | 9,672 |
| qp-early-xp | 12 | 2,307 | 1,614 | 8,316 |
| shilo-village | 16 | 2,781 | 2,290 | 7,856 |
| monkey-madness | 18 | 3,462 | 3,070 | 7,056 |
| waterfall | 22 | 1,576 | 1,270 | 6,732 |
| magic-alch-lundail | 9 | 1,539 | 800 | 6,651 |
| sea-slug | 18 | 704 | 371 | 5,994 |
| witchs-house | 20 | 638 | 353 | 5,700 |
| tree-gnome-village | 22 | 828 | 570 | 5,676 |
| thieve-knights | 21 | 1,969 | 1,700 | 5,649 |
| fletch-10-unlock | 18 | 273 | 30 | 4,374 |
| imp-catcher | 20 | 335 | 165 | 3,400 |

- These rows are less than 3,100 board ticks above the floor: body-talisman, fm-30-unlock, flax-bowstrings, rune-pickaxe, qp-troll-chain, mine-zoo-iron, cook-catherby, restless-ghost, fight-arena, cooks-assistant and dorics-quest.
- Dice are not a cut: the tasks of slayer-99 (24 of 43 skipped, against 72 of 190 in practice, and 8 of 23 tasks from Turael were monkeys, 1 in 6 expected), the imps of knight-coins (816 to 1,595 ticks, mean 1,160), the guards of body-talisman (92 kills, mean 43), the Bouncer (155 to 313 ticks) and the goblin mails (18 to 66 kills).
- The loop of rc-fire-yanille has no cut of 1,000 board ticks left. The Body altar gives the most XP a tick (25.5 against 24.7 for Fire, ESTIMATE).
- **Gap:** 17 rows have no floor. Their live board ticks in HaggisNew are: herb-druids 30,295, legends-quest 29,634, grand-tree 29,214, heroes-quest 28,270, dig-site 28,238, tourist-trap 26,658, regicide 26,642, qp-morytania-chain 25,878, dragon-slayer 24,869, watchtower 19,000, underground-pass 18,746, holy-grail 18,228, family-crest 14,040, rune-mysteries 13,044, merlins-crystal 10,272, biohazard 9,086 and plague-city 8,616.

## Early Dragon Slayer practice order

[The Defence order](ironman-early-dragon.json) puts Dragon Slayer between Holy Grail and the river fishing trip.
The player takes cakes for Elvarg when the bank lacks cooked fish.
A contested stall can delay this route. The [early Grand Tree order](ironman-early-tree.json) banks fish first.

[Strict practice](https://github.com/Giftedx/rs-sdk-bot/actions/runs/52071237071) used commit `66776df841` at 400 ms with random events off.
All 79 stages and 22 boards passed the clock, relog and packet checks on each seed.

| Charged ticks | Seed 7 | Seed 8 | Seed 9 |
|---|---:|---:|---:|
| Defence | 27,212 | 27,449 | 26,414 |
| Quest Points | 139,335 | 137,210 | 135,817 |
| Overall | 237,000 | 235,510 | 240,468 |
| Sum of 22 boards | 1,694,776 | 1,680,668 | 1,669,161 |

Use the replay procedure below with `ironman-early-dragon.json`.
The practice input leaves live orders intact.

## Early Grand Tree practice order

[The practice input](ironman-early-tree.json) puts The Grand Tree before Digsite. Both rewards from The Tourist Trap go to Smithing.
It leaves the live orders in place.

[Run 52066969270](https://github.com/Giftedx/rs-sdk-bot/actions/runs/52066969270) used commit `1ca04381ff` and seeds 7, 8 and 9.
The audit verified 79 stages and 22 boards per seed, including packets and relogs.
The board sums were 1,684,369 / 1,692,470 / 1,684,575.
Defence finished at 30,818 / 31,480 / 30,978.

### Replay a practice order

Use a clean practice branch. Push the commit you want to test. Use the same commit for the local audit.
The PowerShell commands below select early Dragon Slayer. For early Grand Tree, change the file to `ironman-early-tree.json`.
Read the settings from the verifier so the run includes packet traces, the Iron Man rules and the correct tick length.

```powershell
$env:IRONMAN_PUBLIC_PLAN = (Get-Content -Raw research/ironman-early-dragon.json).Trim()
$routeArgs = bun -e 'import {proofSettings} from "./tools/ironman-receipts"; console.log("--no-cache --trace " + proofSettings(process.env.IRONMAN_PUBLIC_PLAN).sets.map(s => "--set " + s).join(" "))'
$branch = git branch --show-current
$commit = git rev-parse HEAD
if ($LASTEXITCODE -eq 0 -and $branch -and $routeArgs) {
    gh workflow run CI --ref $branch -f route_chain=ironman-plan-stages -f 'bench_seeds=7,8,9' -f "route_args=$routeArgs" -f "public_plan=$env:IRONMAN_PUBLIC_PLAN"
}
```

After all three seeds finish, set `$run` to the run number. In the same shell, fetch the receipts and check all 22 boards.

```powershell
bun tools/run-files.ts $run --receipts --get
bun tools/ironman-receipts.ts ".practice/run-files/$run" $commit 7,8,9 --qualify
Remove-Item Env:IRONMAN_PUBLIC_PLAN
```

## The order of the next account

`HardRockCafe` in `accounts` of `packages/planner/src/ironman-seeds.json` is the order of the next fresh account. `WeeHaggis` plays it through `IRONMAN_ORDER_OF`. `HaggisIronSm` plays `SmithOnly`, the rows that a Smithing 99 needs, and its job ends at the row `smith-iron-furnace` (`--to`). `HaggisIronPr` plays `PrayOnly`: The Restless Ghost, Waterfall Quest, Merlin's Crystal and Holy Grail with the kit that they pay for (cut `prayer-board`), then the Wilderness bone yard to Prayer 99, and its job ends at the row `pray-finish`. `HaggisIronCk` plays `CookOnly`: one script from the tutorial to Cooking 99 (cut `cooking-board`; feathers from the Lumbridge chickens, shrimps at Draynor to Fishing 20, one fly rod from Gerrant, then trout and salmon on fires at the Lumbridge river), and its job ends at the row `cook-catherby`. `HaggisIronAt` plays `AttackOnly`: The Restless Ghost, Waterfall Quest, Tree Gnome Village and Fight Arena with the kit that they need (cut `attack-board`), where the arena fights give the last Attack XP, and its job ends at the row `fight-arena`. `HaggisIronRa` plays `RangeOnly`: the evil side of Hazeel Cult for 2,000 coins (benches `extra:sweep-hazeelcult-evil` and `extra:sweep-hazeelcult-evil-*`, one for each stage of the journal), the cake stall, the cows of Ardougne to Hitpoints 43, then the rock crabs with Defence 30 first (cut `ranged-board`, `scripts/iron-ranged-crabs.ts`), and its job ends at the row `ranged-dragons`. Hitpoints 43 open the ground of the wolf at 2647,3584, which holds the only road to the crabs (`packages/core/src/danger/threat.ts` `deadly`: level 64 is at least 1.5 times the Hitpoints below that). `HaggisUnluck` plays `NextSafe` in the same way. `HaggisLuck` plays `NextSafe` in the same way. `Haggisnt` has the same cuts and its own order, which plays the nine rows from `qp-free-late` to `qp-fenkenstrain` after `slayer-99`. In practice (runs 52374320352 and 52374323249 against 52360544401 and 52360544499, seeds 7 to 12) this ends Overall and Slayer 22,490 ticks and Runecraft 22,669 ticks earlier, ends Quest Points 108,332 ticks later, and adds 41,489 to the sum of the 22 boards. It suits a run that wants rank 1 on Overall. All numbers here are from practice. Its list in `cuts` names the changes inside the rows (`ORDER_CUTS` in `ironman-schedule.ts`, `CUT_ROWS` in `plan-stages.ts`). An account without a list plays the plain rows. It plays the 78 rows of HaggisNew with these rows in other places:

- `sea-slug` and `lundail-runes` come before `imp-catcher`, and `fish-3t-shilo` right after it. `druidic-ritual` comes before `witchs-house`. `cooks-assistant` comes after `family-crest`.
- `grand-tree` and `monkey-madness` come right after `witchs-house`. `shilo-village`, `cook-catherby`, `herb-34-unlock` and `tourist-trap` come after `mine-zoo-iron`.
- `arrows-own` comes right before `qp-frem-ikov-misc`.
- `pray-finish` and the nine late quest rows (`qp-free-late` to `qp-fenkenstrain`) come after `legends-quest`, before the Runecraft and Slayer rows.
- `ranged-30-unlock` comes last. It skips itself at Ranged 99.

On hosted practice the 22 board times of the order sum to 1,630,530 (mean of 16 seeds, 7 to 22: 51827216810, 51829021286, 51834361197). The order of HaggisNew sums to 1,854,526 (15 seeds: 51793497279, 51795644609, 51797493774, 51800109697, 51800912551, 51804265435). The standard deviation of one seed is 17,600. The runs of the strict check give 1,573,721 / 1,595,764 / 1,576,820 (mean 1,582,102, seeds 7, 8 and 9, 52313744966).

The table gives the board ticks that each cut saves on the rows that it changes, with the standard error. The first eight rows were measured with Slayer before the late quests:

| Cut | Board ticks | What it does | Evidence |
|---|---:|---|---|
| `horror-scorpion-late`, `no-steel-kit` | 21,601 ± 4,409 | Scorpion Catcher and Horror from the Deep come with the late quests. The steel nails and the warhammer of the late quests are made right before those quests | 14 seeds of the order against 6 without the two cuts (51793500726, 51795647865). The number holds the longer Slayer row and the quests that replace the Quest Points |
| `trials-late` | 13,942 ± 3,842 | The Fremennik Trials and Throne of Miscellania come with the late quests. Laps of the Wilderness course on the way from Lundail give the Agility XP | 6 seeds of this cut alone against HaggisNew (51788289907, 51795651109) |
| `two-smithing-picks` | 12,026 ± 2,226 | Both picks of The Tourist Trap go to Smithing. Laps of the gnome course give the Agility for The Grand Tree | The whole order with the cut (51848671554) against the order without it (51848759176), 5 seeds each. The Superheat row takes 4,213 ticks with it and 6,069 without it, on 10 boards. The laps cost 154 ticks in `grand-tree` on 16 boards and 623 in `magic-alch-lundail` on 9 |
| `chompy-late` | 11,687 ± 1,583 | Big Chompy Bird Hunting comes with the late quests, so no row trains Ranged to 30 | 6 seeds alone (51779739343, 51793503700) |
| `camp-99`, `bone-yard` | 10,866 ± 2,320 | The dragon camp ends at Ranged 99, and bones from the Wilderness Bone Yard give the Prayer XP that is left | 6 seeds (51779742631, 51793506426) against 6 of the same row order without the two cuts (51779745680, 51793509158). `arrows-own` before the root hunt without them loses 4,223 ± 2,484 |
| `small-reserve` | 11,323 ± 1,300 | The Superheat row banks 4 iron bars and 100 arrowtips | The whole order with the cut (51848671554, 5 seeds) against the order without it (51848743181, 6 seeds). The Superheat row takes 4,039 to 4,483 ticks with it and 5,093 to 5,509 without it, on 10 boards |
| `all-strings` | 6,500 | 476 bow strings, spun at the Gnome Stronghold | `flax-bowstrings` takes 663 ticks more, `fletch-willow` 648 less and `craft-flax` 614 less than with 348 strings (51769042475) |
| `forging-laws` | 2,790 | Two laws stay for the teleports of the Superheat row | 279 ticks (51275484044), when both laws reach the row. That needs the hold in `hero-prep.ts` and at the bank stop of a walk (`bankBeyondHold`): without it 11 of 17 seeds came with 0 or 1 law |
| Late quests before Runecraft and Slayer (row order) | 40,536 ± 4,901 | One quest board closes 100,000 ticks earlier, and In Search of the Myreque gives the ruby of the strength amulet of the Slayer row | 33 matched seeds, 3 of them slower |
| `early-lundail`, `first-quests-carry` | 69,892 and 39,611 | The Lundail trip pays the Superheat casts and teleports of the Smithing rows. The first quests take the kit of later rows on their way | Seeds 7 and 8 with the two cuts (51815248971) and without them (51813783798) |
| `river-fish` | 17,956 and 2,998 | Fishing 99 and Cooking 99 end at the Lumbridge river | Seeds 8 and 9 (51797182624). The row alone: 4,125, 4,127 and 4,130 ticks against 4,265, 4,135 and 4,283 at Shilo (52640624325) |
| `glass-relog` | 16,700 | The glass row waits logged out for the seaweed. It needs no Guild visit, the laws of the Lundail trip cast teleports, and 3 to 10 Ardougne Teleports after Watch Tower close the gap to Magic 99 | Seeds 9 to 12 with the cut (51827216810) and without it (51819753244). The row alone: 4,656 to 4,661 ticks and 25 relogs at 6 seeds (51822352687) against 6,676 to 6,681 |
| `cook-late` | 3,000 | Cook's Assistant runs after `family-crest` on 6 open boards instead of 22. Gerrant's raw sardines lift Cooking 1 to 15 on the Lumbridge river fire (`extra:fish-cook-lumbridge-cook1`), and `fm-30-unlock` pre-burns held logs at `LUMBRIDGE_WEST_SITE` when shrimps are gone so it skips Draynor Bank (`extra:fm-30-cook-late`) | Matched seeds 7, 8 and 9: control 52284935581 against treatment 52284940779 (`cooks-assistant` 278/271/279 on 22 boards against 317/150/378 on 6 boards, `fm-30-unlock` 426/364/417 against 382/411/388, `dorics-quest` 253/242/237 against 245/239/256, `imp-catcher` 360/355/360 against 357/355/361, `fish-3t-shilo` 4100/4144/4067 against 4122/4251/4167; 9-seed pooled `fish-3t-shilo` delta +41 t across 52277427238/52277432963, 52281247341/52281252473, and 52284935581/52284940779) |
| `knight-food` | 7,500 (ESTIMATE: 358 ticks at 21 open boards) | The knight farm restocks the bakery logged out. A stun relog that comes before a food trip waits 1,000 ticks before its login, so the wait adds no relog. After three thin looks in a row the thief steals at the stall. `thieve-knights` starts at the knights with no bank trip | The row alone from the saves of 52682246344 at seeds 13, 15 and 17 with live shelves: 1,424, 1,438 and 1,308 ticks with 7 shop trips and no stall trip (52688589128), against 1,807, 1,762 and 1,676 (52689134860). With a shelf that stays empty (`extra:thieve-knights-shelf-wait`, seeds 7 to 9): 1,700, 1,526 and 1,984 against 1,613, 1,510 and 2,480 (52689552447) |
| `goblin-late` | 3,329 ± 1,194 | Goblin Diplomacy plays in `rune-mysteries` and Romeo & Juliet in `qp-early-xp`. Both give 5 Quest Points. Goblin Diplomacy takes 765 to 1,102 ticks to stage, and its 5,000 Crafting XP is worth 47 ticks of flax | Seeds 7, 8 and 9 (52306695936) against 6 seeds without the cut (52301220802, 52306204223), on the rows that the cut touches |
| The Grand Tree and Monkey Madness first (row order) | 8,902 ± 4,176, with `goblin-late` in 6 of the 11 seeds | Strength and Hitpoints close before the willows, and the willow row starts with fewer open boards | 11 seeds (52306197517, 52309619622, 52309624710) against 6 (52294886748, 52306209590), on the rows after `witchs-house`. The first 17 rows are the same in both orders |
| `quests-mm-glider` | 3,360 | Monkey Madness returns to the Grand Tree on all 3 trips via Lumbridge Teleport, Al Kharid toll gate and the Kar-Hewo gnome glider instead of Varrock Teleport and the spirit trees (`extra:mm-row-glider`, `extra:mm-row-shilo-food`). `LUNDAIL_TELEPORT_SPARE[557]` adds 3 earth runes so `smith-superheat-shop-99` keeps 3 earth runes and skips its Wilderness Lundail trip | Matched bench 52294210732 (seeds 7, 8 and 9): 44 to 46 t to Grand Tree level 3 against 116 to 117 t to the door, and 72 to 74 t to Daero against 141 to 143 t (~69 to 72 t saved a trip, ~210 t on 16 open boards; row totals `mm-row-shilo-food` 1802/1880/1822 against `mm-row-glider` 1953/1794/1654, zero gate or glider warnings). Full chain 52294886748: `monkey-madness` 3273/2992/3442 t (mean 3236) against 52287718151 3252/3279/3624 t (mean 3385); `smith-superheat-shop-99` keeps 3 earth runes on all 3 seeds |
| `fish-shilo-kit-on-hand` | 3,200 | `steel-nails.ts` smiths 4 bronze wire (`BRONZE_WIRE=4`) at Doric's anvil in `knights-sword`, `shilo-village` reuses the owned torch (`594`) and buys the spade, chisel and later vials at Jiminua from pack coins, `leaveStronghold` stops outside the Grand Tree trunk when `The Grand Tree` is complete so staging uses the Battlefield of Khazard spirit tree, `dropSpareMeals` caps Shilo meals by owned food heal, and `routequest` carries no meal into Mort Myre Swamp at Hitpoints 90 or more (`extra:jungle-shilo-kit-on-hand`) | Bench 52306281370 (seeds 7, 8 and 9, 12/12 pass): `extra:jungle-shilo-kit-on-hand` 2586/2547/2483 t (mean 2539, zero gate walk, zero `zombiequeen` bank trips, `bronze-wire.ts 4` and Obli skipped). Matched pre-reorder chains 52294886748 against 52306306103 (seeds 7, 8 and 9): pre-Trufitus staging plus `bronze-wire.ts 4` and Obli 535/545/545 t (mean 542) against 317/309/314 t (mean 313, −229 t). Strict chain 52313744966 (`plan-25-shilo-village`): `bronze-wire.ts 4` and Obli skipped on all 3 seeds, `junglepotion` staging 187/176/174 t, row totals 2422/2272/2553 t |
| `druid-bank-skip` | ~2,300 | `seaslugBearStop` (`witchaven-bear`, gated on `killStyle(..., 'melee')`) kills a bear north of Witchaven after Sea Slug (30-tile detour to Ardougne South Bank where `lundail-runes` banks `2136`), `steel-nails.ts` deposits `946` and `1511` via `depositAllFast` and withdraws the 4 meats, cheese, gloves, fallback meals (`329\|333\|1891\|1893:4` via `bank-fast.ts`) and 100 coins via `PACK_KEEP`, and `presetFor('druid')` carries 4 lobsters so `druidic-ritual` and `witchs-house` both skip Falador West Bank (`extra:ritual-seaslug-bear-plain`, `extra:ritual-seaslug-bear-stop`, `extra:ritual-kit-on-hand`) | Bench 52326316531 (seeds 7, 8 and 9, 9/9 pass): `witchaven-bear` 53/60/42 t, combined `sea-slug` and `lundail-laws` 686/680/672 t against 637/644/638 t plain (+39.7 t mean), `extra:ritual-kit-on-hand` 3/3 pass with 0 bank visits. Strict chain 52330670511 (`19fb1ba4a8`, 3/3 `--qualify`, mean 1,581,210 against 52313744966 1,582,102): `witchaven-bear` 45/43/42 t, `plan-09-sea-slug` 523/517/514 t (mean 518 vs 480, +38 t on 20 boards), `plan-15-druidic-ritual` staged 29/29/29 t, row 231/227/225 t (mean 228 vs 399, −171 t on 18 boards), `plan-16-witchs-house` staged 20/21/21 t |
| `fletch-10-idle-skip` | ~4,620 | `MM_WOOL_STEP` carries `skipIfQuest: 'Monkey Madness'` and `MONKEY_SPEAK_AMULET` (`4021`) in `skipIfOwnedIds`, and `decideStep` reads `observedView()` for `trains` and `skipAtLevel` steps so `plan-20-fletch-10-unlock` emits `PLAN_ROW_IDLE` when Monkey Madness and Fletching 10 finish in earlier carried rows | Strict chain 52337682761 (`722a585bde`, 3/3 `--qualify`, clocks 231,976/236,036/236,398 t, sums 1,565,458/1,571,890/1,570,579, mean 1,569,309 against 52330670511 1,581,210): `plan-20-fletch-10-unlock` 5/3/3 t against 204/166/162 t (−173.7 t mean on 14 boards, −2,431 bt), `plan-21-dig-site` staged 168/166/167 t at Draynor Bank against 307/333/330 t at Al Kharid Bank and Dommik (−156.3 t mean on 14 boards, −2,189 bt), and `plan-52-regicide` buys 4 wool from Kortan in one visit |
| `smith-15-nearest-bank-tele` | ~1,440 | `superheatPrepBank` (`scripts/route/smith-unlock.ts`) selects the nearest reachable bank (`Al Kharid bank` when `held(COINS) >= 10` from the Lumbridge River, `Draynor bank` otherwise), withdraws the Superheat kit and exact `FALADOR_TELEPORT_RUNES` in one visit, casts Falador Teleport (`4 t`), and walks straight into the Dwarven Mine (`extra:smith-15-river-walk`, `extra:smith-15-river-superheat`). `quest-chompybird.ts` wraps wolf combat in `q.protectPrayer(PFM)` so `prayer-guard` adopts Protect from Melee into `owned` across the `useItemOnItem` handoff, and `prayer-guard/guard.ts` breaks pending `useItemOnItem` when a protection prayer is missing | Matched bench 52343085640 (seeds 7, 8 and 9, 18/18 pass): `extra:smith-15-river-superheat` 348/347/346 t against `extra:smith-15-river-walk` 423/423/423 t (−76.0 t mean on 18 boards, −1,368 bt). Strict chain 52352264392 (`ef1ee046c7`, 3/3 `--qualify`, 0 protectable damage, clocks 232,292/236,762/234,055 t, sums 1,555,940/1,571,247/1,562,189, mean 1,563,125 against 52337682761 1,569,309): `plan-13-smith-15-unlock` 347/354/350 t (mean 350.3 against 434, −83.7 t on 18 boards, −1,506 bt), `Al Kharid bank` 71 t and `SMITH_TELEPORT` 4 t on all 3 seeds |

- `pirate-early`, `sheep-herder-early` and `monks-friend-early` give the Quest Points for Legends' Quest that the late quests leave open.
- Without Horror from the Deep before the Slayer row, no dagannoth task comes up (HaggisNew's order gets 17 in 9 seeds). The Slayer row takes a mean of 60,605 ticks (25 seeds) against 59,189 with the quest before it (51 seeds). The standard error of the difference is 627.
- The late quests cast 22 laws more than the last rows of HaggisNew, so the Magic Guild visit before the dwarf cannon buys 48 (`lateLaws` in `plan-stages.ts`). The rows from `dwarf-cannon` on take 21,798 ticks with them (51804245488) and 22,505 without (14 seeds), with one board open.
- The boss fight of the Haunted Mine takes at most 0.40 of a full rune kit (144 whole routes), and `HAUNTED_OWNED_SHARE` in `sweep.ts` asks for 0.7. Below that share the row walks to Varrock for chaos runes and leaves the mine on foot, about 900 ticks more with one board open.
- The strict check (`tools/ironman-receipts.ts --qualify`) passes on seeds 7, 8 and 9 of 52352264392.
- **Wilderness laps, live:** a lap takes about 62 ticks and gives 14,000 Agility XP (about 225 a tick, against 62 on the gnome course). WeeHaggis gained 86,000 XP and was killed two times by a player at combat 126, who ran from Edgeville to the course in 95 s and took 94 Hitpoints in 10 s. The trip looks at the world feed before it leaves Ardougne and during the laps, and rests logged out while a player at combat 70 or more is near (`site-census.ts` `wild-course`, `watchSite`). A player who dies there comes back with 1 Hitpoint, and the row eats at a bank first (`plan-row-live.ts` `healStep`).
- **Laps that a death cut off:** the Lundail trip starts for 3 or more laps that are due, also when its laws are banked. From Draynor the trip for 5 laps takes 781 to 882 ticks on seeds 7, 8 and 9 (52087709535, `extra:lundail-laps-only`). Live, 17 laps of the gnome course gave 37,450 XP in 1,671 ticks.
- **A hunter who teleports in beside the laps:** Ghorrock Teleport lands at 2976,3873. The landing tile varies by 2 tiles. From there a player needs at least 48 ticks to reach a tile from which a spell can hit a tile of the course (path and line of sight on the collision map). In 27 practice plays with a landing (52872499525) the account was logged out in time in all 27, at most 37 ticks after the landing, with no death. In 14 more landings at real speed (400 ms a tick, 52874351081 and 52874351039) it was logged out after 4 to 34 ticks, with no death. The cases differ in the place of the account at the landing: `extra:lundail-laps-landing-pipe`, `extra:lundail-laps-landing-ropeswing`, `extra:lundail-laps-landing-stones`, `extra:lundail-laps-landing-log`, `extra:lundail-laps-landing-skeletons`, `extra:lundail-laps-landing-rocks` and `extra:lundail-laps-landing-pit`. The longest is the log: the account first ends the crossing and walks over the ground of the skeletons. So the account clicks on the log only 1 to 3 ticks after a roster of the world feed. A trip starts its first lap only after 8 minutes (1,200 ticks) with no such player in x 2880 to 3250, z 3820 to 3990. The land south of the ridge (x 3010 to 3250, z 3820 to 3902) does not count: from each of its 15,052 walkable tiles a player needs at least 61.5 ticks.
- **Gap:** the watch has no live use yet, and the risk at the Bone Yard is not measured.

## Open cuts for the next account, ranked by board ticks

The board ticks are an ESTIMATE of the planner simulator on the rows and the order of HaggisNew. Cuts overlap, so do not add the values. No cut of the table has run live. When a cut is in master and the plan uses it, delete its row here.

- **State.** `open`: no code. `#n`: the code is in that pull request. `switch`: the code is in master, but no plan row uses it.
- **Order.** A new account needs an entry in `accounts` of `packages/planner/src/ironman-seeds.json`, or a name in `IRONMAN_ORDER_OF`. Without one it plays `orders.realistic`, not `next` (the stored order for a fresh account).
- **Code place.** `plan-stages.ts` has the plan rows, `ironman-boards.json` their prices and `ironman-schedule.ts` the quest moves. `git ls-files "*/<file>"` finds a file.

| Id | Board ticks | State | What to do | Code place | Trap |
|---|---:|---|---|---|---|
| `slayer-scimitar` | 7,100 | switch | Buy the dragon scimitar of Daga on Ape Atoll for the Slayer row instead of the dragon dagger | `SLAYER_SCIMITAR_STEP`, `tutab-runes.ts` | The whole row with its farm and trip takes 72,901 ticks against 80,861 with the dagger (standard error of the difference 1,562, 11 of 12 seeds, 52664235308). The grind alone takes 10,453 less at one mix of monsters (standard error 556, 52657721232). The value takes off 6,506 ticks for 77,750 more coins at 11.95 a tick (the last one on the shelf costs 106,000, and 2,250 buy air runes) and 390 for the trip, at 2 open boards. An empty shelf costs up to four logged-out waits of 500 ticks at the shop. Below 10 coins a tick the farm stops after 1,000 ticks and the row buys the dagger (forced in 7 of 7 rows of that run) |
| `quests-mid-detours` | 5,200 | open | Mine the coal of Elemental Workshop in the zoo iron row, and pray on Entrana before Lost City | `zoo-iron.ts`, `coalStop`, `prayerWanted` | A coal at the zoo costs 14.5 ticks. About 800 is left in [the next account](#the-order-of-the-next-account): Lost City has no altar trip there, and the coal trip takes 132 to 171 ticks with its bank visit (51855714391, seeds 7, 8 and 10) |
| `range-alch-on-walk` | 2,200 | open | Cast High Level Alchemy on the walks of later rows | `lundailSelfFundPlan`, `weaveWhileRunning` | The server refuses a new walk click during a cast. The loss is not measured |
| `wood-strings-at-trees` | 2,000 | open | String the bows in the chop cycle | `woodcutting.ts`, `fletching.ts` | Only 78 ticks are certain |
| `thieve-last-stall-trip` | 1,155 | open | Steal less food on the last stall trip (34 to 47 Hitpoints and 1 to 9 pieces are left) | `thieving.ts` | Nobody checked this value a second time |
| `range-grass-one-way` | 1,100 | open | Take the snape grass on the way out of the dungeon, and start Plague City there | `SNAPE_GRASS_STEP` | First check if Plague City needs an item from the bank |

Cuts below 1,000 board ticks:

- `lundail-fewer-laws` 660 to 1,355: the early Lundail trip buys 94 laws, and 29 to 35 are left at the second trip (5 seeds). With 65 laws the coin farms of the first rows are shorter, and those of the later rows longer.
- `haunted-trout` 855: trout from Barbarian Village feed the boss fight of the Haunted Mine in place of sharks from Catherby. The trip takes about 214 ticks against 556, and 10 of 16 seeds make it.
- `fish-paste-on-arena-walk` 900: the purse holds 2 to 122 coins there, and the paste costs 47 to 71.
- `rune-hide-bodies` 600: 7 to 9 dragon hides fit in the pack.
- `slayer-dagannoth-prayer` 500: one wrong tick costs five blocked swings.
- `rune-scale-at-dragons` 400: 4 of 19 practice accounts make the scale trip.

One idea has no price: HaggisNew played the last 60,000 Slayer XP without law runes. A Guild visit that also buys the laws of the late rows saves about 350 ticks a task (ESTIMATE). It needs the coins for about 26 more laws.

Do not build these cuts, because the numbers refute them:

- `craft-guild-cows`: a cow costs 19 to 20 ticks, and the limit is 17.8.
- `wood-trials-before-glass`: it needs 5,000 coins, loses 906 on `next` and is the opposite of `trials-late`.
- `range-guild-arrows`: it needs a loss of 1 arrow in 5. DeadHaggis lost 567 arrows in 50 kills, and HaggisNew 1,152 in 49.
- `start-black-scimitar`: the only door to it (`loc_2555` at 2572,3288) needs Thieving 61.
- `quests-gobdip-late`: the goblins take 975 and 1,013 ticks beside Rune Mysteries and a mean of 790 in `qp-early-xp`. Monk's Friend must then come before Hero's Quest, where it takes 695 ticks on 12 boards and not 274 on 6 (51771321501).
- Iron at the zoo rocks before the nail trip: 2,872/2,623/2,717 with it and 2,841/2,699/2,678 without it (51761747555).
- `start-split-beads`, also built as `curse-start`: the market guards finish Attack 99, the Ardougne cows give Magic 43, and the imp hunt comes after `slayer-99`. ESTIMATE on the prices of run 52378149396 for the order `NextSafe`: -1,556 board ticks with a fight of 250 ticks, -88 with 320 and +1,591 with 400. The missing 25,000 Attack XP are about 12 guards, and the pickpocketing ends at 21 of 38 Hitpoints with no food (52662071711, seed 8). On the order `next` the 20 boards without Slayer and Overall gained 12,663, with an error of about 6,800. The late hunt meets the same wolves as the early one (52653096969). Only a new fact opens it again: a fight of less than 200 ticks with its food.
- An imp hunt that waits on the tile where the next imp comes back: 20.3 ticks a kill with it and 19.9 without it, error 0.6 each, over about 500 kills each on seeds 10 to 15 (52663536754 and 52663883865).
- A cap on the early imp hunt: no shop and no other NPC gives a bead. The hunt can only end at Attack 99, after about 34 kills, with the cow casts for Magic 43 and the missing colours after `slayer-99`. All four colours take 52.8 kills on average. ESTIMATE: -4,264 board ticks on average, -3,682 with one colour missing (42 % of the runs) and -9,082 or better with two or more (27 %). It needs an order that changes during the run.
- Another area for the imp hunt. Ticks an imp with the same loop: Ardougne east 20.9 and Ardougne south 21.7 (seeds 7 to 12, 52667447507), Karamja volcano east 25.2 and west 31.8 (seed 7 only, 52668158151). An imp comes back 100 ticks after its death, so the 3 spawns at Falador give 33 at best and the one at Lumbridge 100. The boat to Karamja is not in these numbers. The length of the hunt is bead luck: at Ardougne east in `knight-coins` it took 1,260 ticks for 58 imps, 853 for 37 and 877 for 32 (seeds 7, 8 and 10, 52659386551), and about two thirds of the ticks were movement.

## Checked, no gain

- **Steel bars.** Smithing 96 to 99 takes 6,607/6,735/6,536 with steel and 5,807/6,058/5,890 with iron (48836970146, `extra:smith-furnace-ab-*`). The Mining XP of the coal is worth about 400 ticks of zoo iron.
- **Stun relog.** A failed pick costs 11.7 ticks without the relog and 11.76 board ticks with it (51730345602). The player stays in the world until the stun delay ends.
- **Vannaka.** With him Slayer takes a mean of 73,852 ticks at 10,000 coins and 74,178 at 40,000. With Chaeldar it takes 67,487 and 66,782 (seeds 7 to 12, 51225121762).
- **Slayer weapons, Hitpoints a tick (ESTIMATE).** The poisoned dragon dagger gives 2.5 to 2.6, a dragon longsword 2.50, Iban's staff 2.45 and a dragon battleaxe 2.27. Charge gives 2.9 but needs 14,000 blood runes. Rune knives give 3.11 but lose 3,200 knives. A whip gives 3.3 but takes about 30,000 ticks to get. The 750,000 coins of a cannon take 36,400 ticks of knights.
- **Strength boosts for Slayer.** The fights are 93% swings, so only damage makes them shorter. The cocktails of the Blurberry Bar give +6 Strength, one point on a max hit of 23, and take 4 Attack: 75,612 ticks with them and 75,630 without for 18 matched tasks of hellhounds, blue dragons and trolls (seeds 7 to 12, 52441131396). ESTIMATE for the Strength potion of the Varrock Apothecary: two points of max hit for 400 ticks a dose, about 450 to 750 ticks for the row after the trip for the limpwurt roots and the eggs.
- **Protection prayer at trolls.** 24 rows with it take 1,105 ticks more than 24 without (standard error 683, one mix of monsters). It saves 391 ticks of swings and costs 1,265 on the way to altars.
- **Another amulet with the dragon dagger.** Against the amulet of accuracy the row takes 1,987 ticks less with strength (standard error 1,294) and 2,301 less with power (569), 12 pairs (`extra:slayer-row-lamps-runecraft-strength`, `-power`, 52657721232). That is before the parts and the trip.
- **Duradel (ESTIMATE from `slayer_tasks.dbrow`).** From Slayer 85 the worker skips 55% of his task weights and 48% of Chaeldar's. His tasks of 65 to 100 kills are 18% longer than hers.
- **Greater demons.** By the hit formula a fight gives about 21 Slayer XP a tick. The nearest ones stand in the Entrana dungeon, where the monks let no weapon pass. Those of the Brimhaven dungeon take 875 coins and a second trip across Karamja. ESTIMATE: at most 600 ticks a run.
- **Adamant axe.** It pays only inside the nail trip: 1,065 to 1,116 ticks against 560 to 719 with mithril (51302322868, `extra:steel-nails-12-adamant-axe-no-hammer`, `extra:steel-nails-12-mithril-axe-no-hammer`). It saves 657 ticks at the Draynor willows (51300661252), and the Mining XP of the trip is worth about 314.
- **Fire Bolt.** The row `magic-firebolt-shop-99` (`PLAN_CANDIDATE_ROWS`) gives 114.6/111.0/100.3 Magic XP a tick against 41.35 for Curse (49088185731). Magic is 99 before the Curse rows in the stored orders, so no row needs it.
- **Both talismans from the dark wizards.** Each drops at 2 of 128, about 96 kills for both. It pays only below 2.4 open boards.
- **Basilisks with the dragon scimitar.** 70 kills from Zanaris take 3,008 to 3,308 ticks, mean 3,112, with the way and the altar trip (`extra:slayer-basilisks-scimitar`, live crowd, seeds 7 to 14, 52694154222 and 52694617288). Lowest Hitpoints 59. The swap to Turael and the same XP elsewhere take about 3,472 (23 recorded rows), so the worker keeps the task when the account owns the scimitar. `extra:slayer-basilisks-scimitar-buys` buys the mirror shield from Chaeldar, and `extra:slayer-basilisks-scimitar-cockatrice` takes 1,553 and 1,493 ticks for 70 cockatrices (52694154222 and 52694923471). Gap: no whole Slayer row with the rule.
- **Food for the Slayer row.** With 95 laws and 3 swordfish as the only food the row passes on seeds 7, 8 and 9 (52032244514), and with 332 trout and salmon it eats 9 to 117 of them (52031151877, 52031690360). Without fish for its kills the worker skips a dagannoth task. The task from Turael then gives 8,803 XP in 882 ticks (128 tasks), against 18.0 XP a tick for the tasks with no skip (218), so a skip loses about 390 ticks. A dagannoth task needs about 260 Hitpoints of fish, 19 swordfish. Fionella in the Legends' Guild sells 20 for about 6,600 coins, 330 ticks of knights and the walk (ESTIMATE). So keep the fish that the account owns, and buy none for this row. From a whole live bank with 89 coins, 3 swordfish and no potion or poison, the row passes on seeds 7 to 10 in 55,653 to 64,288 ticks (52043104240, `extra:slayer-row-sale-bare`).
- **Bloodveld need no nose peg.** They need Slayer 50 (`slayer_req.enum`). Only the aberrant specter reads the nose peg, which itself needs Slayer 60. A task of 60 from Chaeldar takes 3,527 to 4,069 ticks with no damage (52057477615, `extra:slayer-site-bloodveld`).
- **The monk's robes for Slayer.** 100 hellhounds take 6,774 ticks in the robes and 7,402 in the other gown (`extra:slayer-robes-monk`, `extra:slayer-robes-gown`, seeds 7 to 12, 52691091628), 628 less with a standard error of 340, and 14 altar trips in place of 24. The pickup in Scorpion Catcher costs 7 ticks (`extra:sweep-scorpion-robes` against `extra:sweep-scorpion-robes-plain`, same run). Gap: no whole Slayer row with the robes.
- **Way out of Lundail's cellar.** The cellar (2536,4719) lies outside the Wilderness zones, so Ardougne Teleport works there once its scroll is read. From Ardougne north bank and back, a trip for 126 laws takes 199 to 205 ticks with the cast (52035264741) and 283 to 290 by the webs and the lever (52034414752). A trip with laps of the Wilderness course keeps the lever: nothing teleports from there.
- **Bullroarer for essence trips.** It saves at most 2 ticks a trip, and its pack slot costs about 4.6.
- **Holy Grail late.** The move saves 9,114 in its own row, and the rows that use the goods of its trip (sand, seaweed, dyes) lose 9,667. The whole order changes by 3,294 ± 5,429 (6 seeds, 52301220802 and 52306204223).
- **Willows before the mithril axe.** With a steel axe the willow row takes about 7,400 ticks against 5,580. The order loses 21,145 (52301239781) and 23,870 (52301278007).
- **Rejected by earlier research:** an own nature talisman, splash Superheat on own natures, the ring of dueling (saves about 325 ticks a ring, costs about 840), 2-tick flinch, delayed-click cage or harpoon, Charge, login wine and sacred-oil pyre logs.

## Relog charge

A relog costs 6 ticks on each open board (`packages/core/src/relog-cost.ts`) and about 3 ticks of login.

- Six finished runs have 177 to 287 relogs, which is 13,620 to 20,166 board ticks. `thieve-knights` has 52 to 85 of them, the coin farm of `rune-pickaxe` 22 to 48 and `knight-coins` 9 to 37.
- The planner charges the relogs of `knight-coins` (14), `thieve-knights` (one for each 14,209 XP), `slayer-99` (9) and `monkey-madness` (1). It does not charge the session logins of the runner.
- A takeover is not a relog, but it costs more. The clock of the old player runs through a gap of 23 ticks or more, and the stun stays.
- A logged-out wait pays when it is longer than 6 ticks plus the login (`relogBeatsWait`).

## Crash charge

A process that dies leaves the character alone in the world. `bun tools/cut-sweep.ts <row> --hydrate-run <run> --crash` plays such a stop on practice (runs 51764007352, 51764777794, 51771025808 and 51775199885, seeds 7 and 9).

- The server takes the character out 500 ticks after the client is gone (148 of 163 stops). A fight holds it for up to 1,000 ticks (15 stops).
- 13 of the 163 accounts died in that time, all in `slayer-99`, `monkey-madness` and `qp-troll-chain`. A death empties the pack: the coins, the enchanted gem, the monkey bones.
- A crash costs a row 534 ticks in the median of 73 stops (302 to 3,190). A planned stop costs -2 to 126 ticks in the median of three sweeps.
- These stops do not go on: `underground-pass` at 75% (a planned stop fails there too), `qp-troll-chain` at 75% (the way out of Troll Stronghold) and at 50% after a death, `monkey-madness` at 75% with no Prayer points, and `qp-frem-ikov-misc` at 50% on seed 9.
- These planned stops do not go on (51829231333 and 51782009217): `underground-pass` at 70% (stage 2, no resume from 2135,4579), `qp-mid-late` at 70% (Tai Bwo Wannai Trio, journal stage -1 at 2767,3167), `qp-fenkenstrain` at 70% (the dark stairs of the Haunted Mine, stage 7) and `qp-early-xp` at 25% (the gate of the Sinclair house at 2741,3555).
- **Jail of Monkey Madness:** the guards knock the player out, and the server drops each eat of a held player. The Hitpoints floor
  starts its count of dropped eats again at a jump, so the jail starts no escape (51800109697 seed 9, 52313530465 seed 10).
- **Elvarg after the last meal:** on 2849,9634 the skull at 2848,9634 blocks her walk line, so each attack is fire. The kill loop
  steps to 2850,9634 (`elvargBlocked`). A lost fight stood there for 222 ticks and ate 14 meals (52316475864 seed 10).
  Cases: `extra:elvarg-fight` and `extra:elvarg-fight-skull`.
- **Gap:** no stop has played a restart within the 500 ticks, where the new login takes the standing character over. The watchdog looks each 5 minutes, which is 750 ticks.

## Contested sites and shop shelves

- **Runite rocks.** Before the row, the runner reads the world feed (`SITE_LOOK`). If another player mines there, it plays a later row first (`ROW_DEFERRED`, `contested-defer.ts`). Five live runs did this. The pass that got the ore took 236 to 302 ticks, and a lost race cost 348 and 354.
- **Shilo gem rocks.** After a failed login the runner waits logged out until no other player stands there (`gateRerunLogin`). HaggisAgain waited four times, 99 to 673 s. IronKilt had no such wait and made 14 logins for 891 ticks.
- **Gap:** `holdForSpot` has not held a live login. All 7 live reads ended `no-spotter`, with no fresh record.
- **Chaos druids.** The median of other players in 115 samples over 4 hours is Yanille 6, Edgeville 3, Taverley 11 and Ardougne 4. The row `herb-druids` uses the Rogue's Purse wall in their place: 59.7 Herblore XP a tick live in HaggisNew, against 10.5 at the Edgeville druids.
- **Imps of the beads.** The camp south of East Ardougne has nine imps, and they come back on their own spawn tiles 69 ticks after death live (99 in practice). `strict-imp-beads.ts` remembers each imp, its death and its spawn, and clicks its next imp on the tick of the last hit. A hit that leaves an imp alive teleports it 1 time in 10 (`imp.rs2`), a hit that kills it never does, and the hunt goes on with that imp. Nine rows with live shelves and crowd take 19.8 ticks a kill (9,309 ticks, 470 kills, 52692701058 and 52693340274). The hunt without these rules takes 22.1 (10,157 ticks, 459 kills, 52693130349 and 52692258722). On the camp alone, 12 seeds of 24,000 ticks without pickups give 16.53 ± 0.12 against 18.38 ± 0.15 (52690340853, 52690724957). The four beads need a mean of 53 kills, so the gain is about 100 ticks a row (ESTIMATE). An own drop that leaves the view (15 tiles) after its 12 ticks has no proof of its owner, so a needed bead ends the fight at 11 tiles. **Gap:** a stronger weapon would save about 2.4 ticks a kill (model), but no shop on the way sells one.
- **Shop shelves.** The first look of each live visit of our accounts (`.practice/live/shop-seen/`) found these shelves empty: Aubury's chaos runes 43 of 45, his death runes 42 of 45, Aemad's vials of water 51 of 59, Jatix's vials 31 of 47, the law and nature runes of the Magic Guild 34 of 85, and Dommik's thread 10 of 34. These were never empty in 46 visits or more: Lundail's law and nature runes, Betty's air and fire runes, Jiminua's vials of water and Aemad's ropes.

## Practice cases

These cases play one row or one part of a row from a saved state (`bun run bench <case>`):

- **The Grand Tree.** `extra:grandtree-kharid` starts at Al Kharid bank with the scimitar, runes, and Agility 1. Seeds 7–9 take 149/149/149 ticks to Narnode with the extra Varrock Teleport and 1,673/1,665/1,668 ticks for the quest (52012987291). Walking takes 283/283/283 and 1,771/1,846/1,937 (52009469500). The approach saves 134 ticks, or 2,144 board ticks with 16 boards open. The demon and root search vary. From the saves of 51855714391 the row has 19/17/17 bot waits (52012853158). Only practice reports the server's delay flag.
- **Monkey Madness.** `extra:mm-row-shilo-food` plays the row from Narnode with 1,517 coins, six cakes, salmon, a gold bar, wool and three Varrock Teleports. Check the balance upstairs and return to Narnode. Count every session and charge each relog. The final session alone misses the cost of the first crossing.
- **Laws from Tutab in Monkey Madness.** `extra:mm-tutab-laws` starts with 14 laws and 10,500 coins and buys 95 laws for 5,548 coins. Seeds 7–9 take 3,482/3,582/3,494 ticks, against 3,426/3,557/3,442 for `extra:mm-tutab-plain`, which buys none (52619995083, the game version before the April 2005 map). The purchase costs 44 ticks on average. With 4,000 coins the quest buys 26 laws and goes on. `extra:mm-tutab-empty` holds Tutab's law shelf at 0 (`SIM_LIVE_SHELVES` in its `engineEnv`): the quest buys none and passes in 3,502/3,515/3,492 ticks (52623602775, same game version). No live run bought here inside the quest.
- **Teleports in Merlin's Crystal and Holy Grail.** `extra:merlin-grail-laws` plays both rows from the Ardougne bank with 65 laws, and `extra:merlin-grail-none` with 1. On the map before April 2005, seeds 7–9 take 605/609/609 against 1,051/1,046/1,032 ticks for Merlin's Crystal (52619995083). With the staging, seeds 7 and 8 take 2,378/2,390 against 3,991/3,999 for both rows, so 64 laws save about 1,610 ticks. On the April 2005 map the leg from the beggar to the altar takes 40/40/40 ticks with laws and 195/195/195 without (52620822292). At seed 9 with laws Holy Grail stops there at the Black Knight Titan with 29 Hitpoints.
- **The Knight's Sword.** `extra:steel-nails-12-superheat` delivers 12 nails, an adamant axe and the quest kit with a Falador Teleport. Seeds 7–15 take 865/896/823/932/883/909/872/896/886 logged-in ticks from the Guild door with rotation on visible coal (52006390207, 52007211749). Walking to the middle with plain gathering takes 927/876/978/946/939/909/911/1019/998 (52004864745, 52007205900). The mean saving is 60.1 ticks. Seed 8 costs 20 more. Live competition can change the result.
- **The late quests.** `extra:guild-runes-nails` buys back the nature rune spent to fund the trip. With 19 natures and 76 fires, `extra:steel-nails-38-superheat` makes all 38 nails for Horror from the Deep and In Search of the Myreque. With no natures, `extra:steel-nails-38-short` makes eight at the furnace (52006938865, seeds 7–9). The shop can run out of natures, so check the purchase count.

- A whole late row through `plan-row-live.ts`: `extra:fishing-contest-row` (1,031/1,035/1,031, 50323941340), `extra:body-talisman-row`, `extra:water-talisman-row`, `extra:magic-66-curse-row` and `extra:troll-chain-row-no-trout`.
- A part of a row: `extra:hero-row-live`, `extra:sweep-squire-pie`, `extra:thieve-knights-empty-bakery`, `extra:thieve-knights-shelf-wait`, `extra:thieve-knights-shelf-plain`, `extra:sheep-sweep-no-food`, `extra:jungle-shilo-vials`, `extra:jungle-shilo-vials-obli`, `extra:walk-draynor-ardougne`, `extra:smith-steel-kit`, `extra:legends-prep-lockpick-plan-laws`, `extra:legends-prep-empty-vials`, `extra:watchtower-prep-empty-vial`, `extra:regicide-return-few-meals`, `extra:regicide-return-no-meals`, `extra:river-trout`, `extra:ironman-mm-demon-adamant-sword` and `extra:magic-curse-99-own-prep-draynor`.
- The rows from the Ardougne bank to Witch's House, from the save of HaggisNew (`early-order-bench-cases.ts`): `extra:early-order-live` has its order, `extra:early-order-lundail-first` plays the Lundail trip first, and `extra:early-order-all` plays Druidic Ritual after Witch's House too. A case `-stop-<n>` stops the row at tick n and starts it again (`cut-step.ts`).

Two code comments cite this document by number. **Fix 2** is one supply plan for each stage (`scripts/ironman-live-run/stage-supply.ts`). **Fix 5** is no third login for a repeated failure (`scripts/ironman-live-run/repeat-failure.ts`).

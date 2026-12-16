# Overall lockstep route (SIM_LOCKSTEP=1)

Model and snapshot: [overall-lockstep-summary.json](overall-lockstep-summary.json), written by [`scripts/measure/overall-lockstep-model.ts`](../scripts/measure/overall-lockstep-model.ts) from the lockstep probe outputs in [`overall-lockstep-probes/`](overall-lockstep-probes/) and the live record in [`hiscores-live.json`](hiscores-live.json). The model starts no game server: `bun scripts/measure/overall-lockstep-model.ts` rewrites the summary, and `--check` exits `1` when the committed summary differs. Paths under `vendor/rs-sdk/server/` abbreviate `content/scripts/` as `C/` and `engine/src/` as `E/`. Server configuration: `SIM_LOCKSTEP=1`, `xpRate=25`, custom `2^(L/10)` curve (`XP99 = 998,458`).

Proof level: lockstep practice and engine/RuneScript code reads. Live server admission, resource contention, and helper fleet staging remain unverified.

## 1. Route totals and benchmarks

- **`Route R6-Max` (`allMaxed: true`, `hpDeficit: 0`):** **`21,167t`** realistic (`19,900 fg + 1,267 travel`, `4,712` relogs, `1,222,191` Hitpoints XP) / **`20,876t`** floor (`19,609 fg + 1,267 travel`, `4,686` relogs); conditions: `SIM_LOCKSTEP=1`, `29` realistic (`27` floor) Trawler helpers, guard-boxed Spice Stall at `(2658, 3299)`; evidence: `research/overall-lockstep-summary.json`; gap: live latency (`+0.5t` to `+2.0t` per relog) and Spice Stall `166t` offline respawn wall-clock.
- **`Route R6-Practical` (`allMaxed: true`, `hpDeficit: 0`):** **`22,877t`** realistic (`21,610 fg + 1,267 travel`, `4,192` relogs) / **`22,440t`** floor (`21,173 fg + 1,267 travel`, `4,166` relogs); conditions: caps Trawler at `20` helpers (`575t` 3t fly-fishing top-off) and uses Ardougne Knights relog-on-fail (`1,793t` real) instead of single-stall `166t` offline waits; evidence: `research/overall-lockstep-summary.json`; gap: same live latency sensitivity.

| Reference | Baseline / Record | Half Target | `Route R6-Max` Real | Delta vs Half |
|---|---:|---:|---:|---:|
| Live #1 (`bennettmax`, `research/hiscores-live.json`) | `26,889t` | `13,445t` | `21,167t` | `+7,722t` (`+5,722t` faster than live #1) |
| Planner baseline (`packages/planner/src/haggis-boards.json`) | `25,706t` real / `25,135t` floor | `12,853t` / `12,568t` | `21,167t` / `20,876t` | `+8,314t` real / `+8,308t` floor |
| Round 2 lockstep baseline | `26,623t` real / `25,441t` floor | `13,312t` / `12,721t` | `21,167t` / `20,876t` | `+7,855t` (`-5,456t` cut) |

## 2. Verified lockstep breakthroughs

- **Trawler 4-in-1 boat (`1,076t` = `24t` lobby + `1,047t` boat + `5t` net):** Fishing `78+3->99` (`evLv81 = 1,421.9 XP/roll` Manta Rays; `29` helpers Max / `20` helpers Practical + `575t` 3t-fly top-off), absorbing Firemaking `1->99` (`642/667t`), Crafting `1->99` (`194/195t`), and `153-175t` Herblore; conditions: `trawler_control.rs2` allows multi-player scaling on boat, Firemaking allowed on deck; evidence: `research/overall-lockstep-summary.json` (`ablationDecisions.trawlerEvCheck`, `research/overall-lockstep-probes/round3-trawler.json`); gap: live helper fleet coordination and zero-tick Herb/Craft boat-pack integration test (`probe-round8-bottlenecks.ts`).
- **Brimhaven Agility Arena MDP (`3,476t` Max / `3,858t` Practical):** Exact 24-pillar / 38-edge Bellman MDP on `m43_149.jm2` level 3, `2.00t` abort (`[2, 2, 2]`), measured fast obstacles (`lowwall 8t`, `spikes 8t`, `pad 8t`, `blade 8t`, `saw 7t`), and `10+25+100` Jackie cash-in (`136` tickets, `1,004,040` Agility XP, `25.56 t/tkt`, `613` relogs); evidence: `research/overall-lockstep-summary.json` (`ablationDecisions.brimhavenModels`, `research/overall-lockstep-probes/round6-verified.json`, `research/overall-lockstep-probes/round7-verified.json`); gap: 9 obstacle edges (`plank`, `rope`, `log`, `monkey`, `ledge`, `pillar`, `swing`, `hands`, `darts`) still use `12-16t` conservative estimates rather than individual pillar-to-pillar lockstep timings.
- **Boxed Ardougne Spice Stall (`1,012.5 XP/t`):** North-side Spice Stall at `(2658, 3299)` yields `2,025` Thieving XP in `2` playtime ticks per spawn with 4 helpers boxing nearby market guards/knights/paladins; evidence: `research/overall-lockstep-summary.json` (`round6Probes`, `research/overall-lockstep-probes/round6-verified.json`); gap: single-stall `166t` offline respawn (`C/skill_thieving/configs/stalls/stealing.dbrow:88`) imposes large wall-clock runtime (`~447 * 166t`); `Route R6-Practical` substitutes Ardougne Knights relog-on-fail (`1,793t` real).
- **1-tick multiway relog Combat, Ranged, and Magic:** Pooled 50-swing CB-101 `rune_2h_sword` Strength (`1,604.24` real / `1,768.48` floor `XP/t`), Attack (`1,462.48 XP/t`), Defence (`1,489.48 XP/t`), BiS Magic Longbow Ranged (`879.15 -> 1,046.25 XP/t`), Rune Thrownaxe 5-hit multiway spec (`4,950` Ranged XP in `2t` = `2,475 XP/t`), and 1t Curses/Stun (`954.6 -> 1,968.75 XP/t`, saving `618t` over Mage Arena + Charge at `-618` net delta); evidence: `research/overall-lockstep-probes/round3-combat.json`, `research/overall-lockstep-probes/round4-breakthroughs.json`, `research/overall-lockstep-probes/round5-verified.json`, `research/overall-lockstep-probes/round7b-verified.json`; gap: prior probes ran unboosted due to login clamping (`E/engine/entity/PlayerLoading.ts:99`) and `Route R6` Strength row uses pre-quest gear check (`death_climbingboots` requires Death Plateau).
- **Zero-foreground Fletching, Login-Wine Cooking, `8.00 t/pack` Runecraft, `33.00 t/pack` Smithing:** `5/t` arrow fletching fits inside `159t` open-road travel (`0 fg`), Login-Wine ferments `22t` offline (`4/8t fg`), Nature Altar `tickTransfer` achieves the exact `8.00 t/pack` engine floor (`C/skill_runecraft/scripts/runecraft.rs2:99` `p_delay(3)` + `4t` burst trade, winning by `51t` over adding Law Altar), and Varrock West Adamant Platebody smithing runs at `33.00 t/pack` (`1,183.71 XP/t`, `C/skill_smithing/scripts/smithing/smithing.rs2:272,286`); evidence: `research/overall-lockstep-summary.json`, `research/overall-lockstep-probes/round2-final.json`, `research/overall-lockstep-probes/round6-verified.json`; gap: live multi-carrier synchronization.

## 3. Route R6-Max schedule (realistic)

| # | Step | Travel Leg | Tr | Fg | Relogs | Window | Evidence |
|---:|---|---|---:|---:|---:|---|---|
| 1 | `tutorial` | `lumbridge-spawn -> lumbridge-spawn (same)` | 0 | 10 | 0 | `0..10` | `MEASURED` |
| 2 | `runecraft-air` | `lumbridge-spawn -> air-ruins (path)` | 142 | 56 | 0 | `152..208` | `MEASURED` |
| 3 | `trade-start` | `air-ruins -> air-ruins (same)` | 0 | 12 | 0 | `208..220` | `MEASURED` |
| 4 | `fletch` | `air-ruins -> air-ruins (same)` | 0 | 0 | 0 | `220..220` | `MEASURED` |
| 5 | `runecraft-nature` | `air-ruins -> nature-ruins (teleport:glory-karamja)` | 164 | 1,292 | 0 | `384..1,676` | `MEASURED` |
| 6 | `woodcut-prayer` | `nature-ruins -> draynor-willows (teleport:glory-draynor)` | 23 | 3,186 | 0 | `1,699..4,885` | `MEASURED` |
| 7 | `druid` | `draynor-willows -> kaqemeex (teleport:glory-edgeville)` | 141 | 177 | 0 | `5,026..5,203` | `MEASURED` |
| 8 | `doric` | `kaqemeex -> doric (path)` | 30 | 18 | 0 | `5,233..5,251` | `MEASURED` |
| 9 | `smith-anvil` | `doric -> varrock-west-anvil (teleport:glory-edgeville)` | 91 | 992 | 0 | `5,342..6,334` | `MEASURED` |
| 10 | `herb-tail` | `varrock-west-anvil -> bank:varrock-west-bank:0 (path)` | 11 | 93 | 0 | `6,345..6,438` | `MEASURED` |
| 11 | `mine` | `bank:varrock-west-bank:0 -> ardougne-zoo (teleport:dueling-castle-wars)` | 152 | 3,507 | 0 | `6,590..10,097` | `MEASURED` |
| 12 | `rival-fight-arena` | `ardougne-zoo -> lady-servil (path)` | 26 | 526 | 0 | `10,123..10,649` | `MEASURED` |
| 13 | `thieve` | `lady-servil -> ardougne-spice-stall (estimate)` | 62 | 1,041 | 462 | `10,711..11,752` | `MEASURED` |
| 14 | `rival-seaslug` | `ardougne-market -> caroline (path)` | 30 | 348 | 0 | `11,782..12,130` | `MEASURED` |
| 15 | `fish-pre-boat` | `caroline -> caroline (same)` | 0 | 144 | 0 | `12,130..12,274` | `MEASURED` |
| 16 | `trawler-4in1` | `caroline -> trawler-pier (estimate)` | 82 | 1,076 | 0 | `12,356..13,432` | `MEASURED` |
| 17 | `relog-wine` | `trawler-pier -> trawler-pier (same)` | 0 | 8 | 1 | `13,432..13,440` | `MEASURED` |
| 18 | `agility-brimhaven` | `trawler-pier -> brimhaven-arena (teleport:glory-karamja)` | 73 | 3,476 | 613 | `13,513..16,989` | `MDP-CALIBRATED` |
| 19 | `imp-catcher` | `brimhaven-arena -> wizard-tower (teleport:glory-draynor)` | 51 | 9 | 0 | `17,040..17,049` | `MEASURED` |
| 20 | `magic-44-50` | `wizard-tower -> bank:draynor-bank:0 (teleport:glory-draynor)` | 15 | 26 | 0 | `17,064..17,090` | `SCALED` |
| 21 | `relog-str` | `bank:draynor-bank:0 -> multiway-relog` | 174 | 925 | 835 | `17,264..18,189` | `MEASURED` |
| 22 | `relog-atk` | `multiway-relog -> multiway-relog (same)` | 0 | 475 | 475 | `18,189..18,664` | `MEASURED` |
| 23 | `relog-def` | `multiway-relog -> multiway-relog (same)` | 0 | 671 | 671 | `18,664..19,335` | `MEASURED` |
| 24 | `relog-rng` | `multiway-relog -> multiway-relog (same)` | 0 | 1,285 | 1,168 | `19,335..20,620` | `MEASURED` |
| 25 | `relog-magic-curses` | `multiway-relog -> multiway-relog (same)` | 0 | 547 | 487 | `20,620..21,167` | `MEASURED` |

## 4. Relog latency sensitivity

Each `+1t` added to relog latency shifts total route cost across all `4,712` (`R6-Max`) / `4,192` (`R6-Practical`) relogs (`research/overall-lockstep-summary.json`):

| Extra / Relog | `R6-Max` Real | `R6-Practical` Real | `R6-Max` + Knights | Margin vs Live `26,889t` (`R6-Max`) |
|---|---:|---:|---:|---:|
| `+0.0t` | `21,167` (`4,712` relogs) | `22,877` (`4,192` relogs) | `21,920` (`4,340` relogs) | `+5,722t` |
| `+0.5t` | `23,523` (`4,712` relogs) | `24,973` (`4,192` relogs) | `24,090` (`4,340` relogs) | `+3,366t` |
| `+1.0t` | `25,879` (`4,712` relogs) | `27,069` (`4,192` relogs) | `26,260` (`4,340` relogs) | `+1,010t` |
| `+2.0t` | `30,591` (`4,712` relogs) | `31,261` (`4,192` relogs) | `30,600` (`4,340` relogs) | `-3,702t` |
| `+6.0t` (the server's relog charge, `RELOG_PENALTY_TICKS`) | `49,439` (`4,712` relogs) | `48,029` (`4,192` relogs) | `47,960` (`4,340` relogs) | `-22,550t` |

The server charges every hiscore board 6 ticks per relog, so the `+6.0t` row is the cost of these routes, before any relog latency. No relog route beats the live #1.

## 5. Per-skill rev-289 engine lower bounds

| Skill | Standalone Floor (t) | Limiting Engine / Script Constraint |
|---|---:|---|
| Attack | `475` | Atk 83 (`Fight Arena`) + `1.00t/swing` BiS R2H @ `1,462.48 XP/t`; `E/engine/World.ts:1008` 1-tick relog minimum |
| Strength | `890` | `C/skill_combat/scripts/pvp/pvp_combat.rs2:148` (`1.125x` CB>=100 cap) + `E/engine/World.ts:1008` 1-tick relog |
| Defence | `671` | `r2h_bis_99_def` `1,489.48 XP/t` @ `1.00t/swing` |
| Hitpoints | `0` | Passive `1.33x/4` side-XP during Atk/Str/Def/Rng (`1,222,191 > 998,458`) |
| Ranged | `1,096` | `C/skill_combat/scripts/pvp/pvp_ranged.rs2` + 1t relog BiS MLB (`879 -> 1,046 XP/t`) |
| Magic | `540` | 1t Stun (`1,968.75 XP/t` = `31,500 XP` / `16t`) vs Mage Arena + Charge (`5/t` cap, `E/network/game/client/ClientGameProtCategory.ts:6`) |
| Prayer | `0` | Absorbed in Draynor 3t WC + bone-givers (`3,096/3,186t`; `bury_bone.rs2` `p_delay(0)`) |
| Firemaking | `0` | Absorbed inside `1,047t` Trawler Boat (`642/667t` @ `4t/log` `firemaking.rs2`) |
| Crafting | `0` | Absorbed inside `1,047t` Trawler Boat (`5/t` `USER_EVENT` cap, `ClientGameProtCategory.ts:6`) |
| Herblore | `71` | `druid` (`177t`) + `153-175t` inside Trawler Boat + `71-93t` post-boat tail |
| Cooking | `4` | `login-wine` (`22t` offline fermentation) + `4-8t` prep/relog |
| Fletching | `0` | `5/t` arrows absorbed inside `159t` open-road travel |
| Smithing | `991` | `C/skill_smithing/scripts/smithing/smithing.rs2:272,286` (`p_delay(1)+p_delay(2)` = `25t/5` plates + `7-8t` burst trade) |
| Runecraft | `1,292` | `C/skill_runecraft/scripts/runecraft.rs2:99` `p_delay(3)` (`4t` lock at `E/engine/World.ts:888`) + `4t` `tickTransfer` = `8.00 t/pack` |
| Mining | `3,500` | `C/skill_mining/scripts/mining.rs2` `get_ore_fast`: rune pickaxe `mining_rate,2` (`C/skill_mining/configs/pickaxes.obj`) makes click + 2t delay + roll a 3t cycle per ore; iron `rock_successchance,96,350` is 100% at 99, so the cap is `35 x 25 / 3 = 291.7 XP/t` (`3,423t` to 99); Zoo measures `276.0 XP/t` |
| Woodcutting | `3,096` | `C/skill_woodcutting/scripts/woodcut.rs2`: fixed `%action_delay = map_clock + 3`, a roll fires at once when `%action_delay = map_clock`, so knife + log then a tree click gives a 3t roll (natural chopping 4t); rune axe has no level gate; Draynor 3t + bones covers WC + Prayer |
| Thieving | `894` | `C/skill_thieving/scripts/thieving.rs2:70` `p_delay(0)` + `E/engine/World.ts:1008` = `2t/steal` (Spice Stall `1,012.5 XP/t`) |
| Agility | `3,476` | `C/minigames/game_agilityarena/scripts/agilityarena_clerk.rs2:78-86` global pillar switch every `98t` (shared `.vars`), one ticket per switch (`agilityarena.rs2:64`); tickets give `92%` of the XP (`agilityarena_tickettrader.rs2`: 100 tickets = `700,000` XP at `xpRate 25`); the route logs in before each switch and aborts in `2t` playtime when the new pillar is far, so the `98t` wait costs no hiscore clock; `m43_149.jm2` MDP |
| Fishing | `1,563` | `trawler_control.rs2` `1,076t` boat + Sea Slug (`344t`) + `74->78` 3t fly (`143t`) |

**Halving bound.** Claim: no single-account route reaches half of the planner baseline (`12,853t` realistic of `25,706t`). Conditions: one character trains one skill at a time; the absorbed skills (Hitpoints, Prayer, Firemaking, Crafting, Fletching) already count `0t`. Evidence: the floors above sum to `18,559t` (`engineHardLowerBounds`, `research/overall-lockstep-summary.json`); Mining, Agility and Woodcutting alone give `10,072t`, and adding Fishing and Runecraft gives `12,927t`. With R6-Max travel (`1,267t`) the floor line is `19,826t`, `6,973t` above half. Gap: none known for the bound; the Woodcutting floor counts tick-driven bone trades (about `100t`, next finding).

**Mining floor alternatives.** Claim: iron at 3t is the best Mining method and no 2t cycle is available. Conditions: level 99, rune pickaxe, `stat_random` out of `256`. Evidence: per-swing expected XP at 99 is iron `35` (`350/256` caps at 100%), limestone `26.5`, coal `19.5` (`100/256` of `50`), gem rock `17.8`, mithril `15.6` (`C/skill_mining/configs/mine.dbrow`); a first swing rolls at once only when `%action_delay = map_clock` (`mining.rs2` `mining_firstswing`), and the only scripts that set `%action_delay` to `map_clock + 1` are oven firing (`C/skill_crafting/scripts/pottery/pottery.rs2:152`) and iron smelting (`C/skill_smithing/scripts/smelting/smelting.rs2:205`), which need an oven or furnace rather than a rock. Gap: none known.

**Woodcutting and Agility floors against server code.** Claim: the Agility floor matches the code; the Woodcutting floor is the code ideal plus trade, walk and roll luck. Conditions: rune axe from level 1, every roll on the 3t cycle, `stat_random` with the engine formula (`E/engine/script/handlers/PlayerOps.ts` `STAT_RANDOM`, boosted level clamped to 99) and the `2^(L/10)` curve; lockstep, `extra:woodcut-givers-block5`, XP rate 25. Evidence: integrating the best tree per level gives `2,893t` (`964` rolls) to 99 (normal trees to 25, oaks to 72, willows from 73) and `2,895t` with oaks from 15. The bench at seeds 7, 8 and 9 takes `3,186`, `3,382` and `3,440t` (`RESULT` line of `bun run bench '^extra:woodcut-givers-block5$' --seed <n>`, run with `FLEET_SIDE=local` from a cloud side; a hosted run of the same seeds took `3,367`, `3,321` and `3,339t`, so a seed does not repeat). Its chop cycles run at `3.00t` a roll (`2,904t`/`967`, `3,022t`/`1,005`, `3,108t`/`1,035`): the tree moves after a fall (`63`-`69` quick moves), the log drops and all `555` bone burials fit inside the cycles and cost nothing. The ticks outside the cycles are `282`, `360` and `332`: trades `195`, `193`, `197` (24 trades of 7-9t), walks `45`, `103`, `66` and tree approaches `42`, `64`, `69`. The roll count is `964` expected against `967`-`1,035` measured, so roll luck spans about `200t` between seeds. Agility tickets are capped at one per global `98t` switch; the round 3 probe measured `observedSwitchPeriod 98` and the round 6 probe measured `2t` aborts in playtime, which is what the MDP uses (`research/overall-lockstep-probes/round3-skills.json`, `round6-verified.json`). The tick-driven trade cuts the trades to `102`, `102` and `99t` (each hand-over `4t`, plus the drops that make room) and the block to `3,093`, `3,246` and `3,234t` ([AIO bench](aio-bench.md)). The model's Woodcutting row uses the hosted tick-trade runs: `3,096`, `3,249` and `3,213t` bench ledger ticks at seeds 7, 8 and 9 (the worker `RESULT` ticks are `3` fewer), floor `3,096t` (the least of three practice runs), realistic `3,186t`; the giver is a second account, so the row prices the assisted route, not a strict solo Ironman (`packages/planner/src/haggis-boards.json` `woodcut-givers`). Gap: 2 of 4 hosted runs with two seeds on one runner (`--seed-jobs 2`) on the merged code failed one seed after `1,051` client ticks with one session, and the failure text was not read; 9 arena obstacle edges still use estimates (section 2).

**R6-Max headroom above the floors.** Claim: R6-Max (`21,167t`) sits `1,341t` above the floor line (`19,826t`, floors plus R6-Max travel); trimming steps toward their floors and cutting travel can lower it toward `18,559t` plus travel, not to `12,853t`. Evidence (R6-Max realistic vs floor): Fight Arena `526t` (the Attack floor counts it separately), Ranged `1,285t` vs `1,096t`, Thieving `1,041t` vs `894t`, Druidic Ritual `177t` vs the `71t` Herblore floor, Woodcutting `3,186t` vs `3,096t`; travel (`1,267t`) is a separate lever that lowers the floor line itself. Gap: each cut is unmeasured, and the Fight Arena share of the Attack floor is not separated in `engineHardLowerBounds`.

## 6. Bounded, gated, and non-viable mechanisms

- **Relog cannot skip active `p_delay`:** `E/engine/World.ts:1004-1017` (`canRemoveNow`) returns `false` when `player.delayed || !player.canAccess() || player.engineQueue.head() !== null`; `p_delay(3)` in Runecraft, `p_delay(1)+p_delay(2)` in Smithing, and `p_delay(0)` in `bury_bone.rs2` hold logout until expiry (`8.00 t/pack` RC confirmed across `craftAt = 5, 13, 21, 29`).
- **Trawler boat logout ejects to shore:** `C/login_logout/login.rs2:64` calls `~trawler_login` (`C/minigames/game_trawler/scripts/trawler.rs2:52-55`), executing `p_teleport(^trawler_escape)` when logging in inside `trawler_game_zones` or `trawler_wreck_zones`.
- **No Wilderness Willows; no Multiway Iron:** Map scan of `vendor/rs-sdk/server/content/maps/*.jm2` against `multiway.csv` shows `0` Willows in Wilderness (`z >= 3525`) and `0` iron rocks in any multiway zone on any plane. Moss Giant Willows (`2671, 3226`) fail `2t` NPC flinch because Moss Giants leash (`feasible: false`).
- **Wilderness 8-Iron 2t under single-way Hobgoblins is slower than Zoo 3t:** Hobgoblin Mine single-way NPCs force interruption and `20t` rock depletion walks yield `140.43 XP/t` (Lv 85) and `172.84 XP/t` (Lv 49) in `research/overall-lockstep-probes/round5-verified.json`, below Zoo 3t (`276.0/275.5 XP/t`).
- **Zero-quest equipment gates verified in `C/`:**
  - `death_climbingboots` (`3105`) requires `%death_equiproom >= ^death_complete` (`C/quests/quest_death/scripts/quest_death.rs2:120-125`).
  - `dragon_halberd` requires Regicide (`C/levelrequire/scripts/tier60.rs2:10`).
  - Green `dragonhide_body` requires Dragon Slayer, whereas `blue_dragonhide_body` (`C/levelrequire/scripts/tier50.rs2:9`) and `black_dragonhide_body` (`C/levelrequire/scripts/tier70.rs2:6`) require only Ranged (`50/70`) and Defence (`40`) with no quest gate.
  - `law_talisman` has `tradeable=no` (`C/skill_runecraft/configs/runecraft.obj:173`).
  - `stealing_gem_stall` awards `160` base tenths = `16` XP raw (`C/skill_thieving/configs/stalls/stealing.dbrow:106`).
  - `watchshortcut` (`loc 2298` at `(2561, 3108)`, `C/skill_agility/scripts/shortcuts.rs2:16-24`) jumps one-way north over the 72-tile Yanille wall (`m40_48.jm2`).

## 7. Code-read leads pending lockstep proof (UNVERIFIED)

Raw harness ready at `.practice/overall-opt/probe-round8-bottlenecks.ts`; none of the items below are included in `Route R6-Max` totals:

1. **Same-tick login-potion 1t combat (`CODE-READ`):** `E/engine/entity/PlayerLoading.ts:99` clamps boosted levels on login (`Math.min(sav.g1(), player.baseLevels[i])`), so pre-logout potions do not persist. `E/engine/World.ts:802` runs `decodeIn()` (`OpHeldHandler.ts:68`, potion `consume.rs2:97-108` has `eat_delay=null, skill_delay=null`) before `processInteraction()` (`World.ts:913`), allowing potion + prayer/spec + attack + logout within `USER_EVENT.limit = 5` (`ClientGameProtCategory.ts:6`) — including zero-quest Melee (`rune_2h_sword` + `amulet_of_strength`) and Lv 76–77 Stun (`4dose1magic` `3040` / WMB `1907`).
2. **Trawler 5-in-1 + Gold Superheat (`CODE-READ`):** Combined zero-extra-tick FM (`(3211, 3306)`) + Craft + Herb leaves `~404t` on boat for either `202` Dragon Bones or Superheat (`C/skill_magic/scripts/spells/superheat.rs2:67`), plus potential 3t Zoo Iron + Dragon Bone hybrid (`Tick A`: `knife+log+Make1 + Bury` -> `A+2`: `Mine`) freeing Woodcutting from Prayer.
3. **2-tick Multiway Necromancer Willows (`CODE-READ`):** `m41_50.jm2` and `multiway.csv` contain 3 adjacent multiway Willows (`1308`) at `(2670, 3227)`, `(2672, 3226)`, and `(2674, 3228)` near `necromancer` (`2671, 3240`), which spawns unlimited melee `summonedzombie`s (`C/areas/area_ardougne_east/scripts/necromancer_tower.rs2:54-66`). With arrowless Shortbow Rapid and auto-retaliate ON, `playerhit_n_retaliate` (`C/skill_combat/scripts/player/auto_retaliate.rs2:1-26`) sets `%action_delay = map_clock + 1` while `player_ranged_check_ammo` (`C/skill_combat/scripts/player/player_ranged.rs2:76-86`) aborts without killing the zombies.
4. **Brimhaven remaining obstacle measurements (`CODE-READ`):** `agilityarena.rs2:86-502` and `agilityarena_clerk.rs2:88-105` indicate shorter cycles on off-cycle `timedblade` runs (`map_clock % 7 = 0`), `agilityarena_ropeswing`, and `agilityarena_plank` than the `12-16t` placeholder edges in the MDP.
5. **Varrock West 4t-trade Smithing & early stalls (`CODE-READ`):** Dropping 3 finished plates before burst-trade to hit `~29 t/pack`, plus boxed early Ardougne stalls (`m41_51.jm2`: Cake `2657,3311`, Silk `2656,3304`, Fur `2662,3296`, Silver `2657,3313`) to test skipping Fight Arena.

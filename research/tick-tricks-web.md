> Current authority: all gameplay techniques are authorized. Wine, cocktails, pyre oil, Charge, relogs and tick manipulation need no further approval. Missing supplies create acquisition work, never a route exclusion. See [AGENTS.md](../AGENTS.md).

# Tick tricks and speed methods: web catalog checked against rev 289

Scope: known tick-manipulation and speedrun methods per skill (mostly Old School RuneScape sources), each checked
against this server's content (`vendor/rs-sdk/server/content/scripts`, abbreviated `c/`) and engine
(`vendor/rs-sdk/server/engine/src`, abbreviated `e/`). Companion files: `research/tricks-plan.md` (measured
tricks), `research/pro-playbook.md`, `research/quest-xp.md`, `research/runecraft-ladder.md`.

Status words:
- **measured**: measured on this server (from `research/tricks-plan.md`; not re-run for this file).
- **code**: read in this server's code; not measured. A code read is not proof that the trick works live.
- **no**: the code shows that the trick does not work here.
- **UNVERIFIED**: I could not check it in code or in a fetched source.

All XP figures are base XP (without the 25x server rate) unless the row says x25.
`stat_advance` takes tenths of XP (`stat_advance(agility, 4989)` = 498.9 XP).

## 0. Engine rules that decide every trick

| Rule | Evidence | Effect for bots |
|---|---|---|
| `p_delay(n)` sets `delayedUntil = tick + 1 + n` | `e/engine/script/handlers/PlayerOps.ts:376-379` | |
| Client input is decoded **before** the delay flag is cleared in the same tick | `e/engine/World.ts:402` (`processClientsIn`) runs before `:425` (`processPlayers`); the flag clears at `:776` | An action with `p_delay(n)` accepts the next input **n + 2 ticks** later. Input sent earlier is dropped |
| A delayed player cannot use items, locs, NPCs or objs | `e/network/game/client/handler/OpHeldUHandler.ts:16-17`, same check in `OpLocHandler.ts:14`, `OpNpcHandler.ts:16`, `OpObjHandler.ts:14`, `InvButtonHandler.ts:15` | Send the next input on the exact tick. Retries during the delay are wasted |
| Item-on-item runs its script at once, during input decode | `OpHeldUHandler.ts:117-118` (`player.executeScript` in the handler) | Instant actions placed **before** a delaying action in the same tick still run (see 9.3) |
| Gathering, firemaking, flinch and some crafting share one variable, `%action_delay` | `c/skill_mining/scripts/mining.rs2:76`, `c/skill_woodcutting/scripts/woodcut.rs2:55`, `c/skill_firemaking/scripts/firemaking.rs2:54`, `c/skill_combat/scripts/player/auto_retaliate.rs2:9-22`, `c/skill_fletching/scripts/cut_logs.rs2:83-84` | Any action that writes `%action_delay` can time another skill's roll |

Cycle lengths that follow from rule 2: bury bones `p_delay(0)` = 2 ticks; low alch, superheat and enchant
`p_delay(1)` = 3 ticks; high alch `p_delay(3)` = 5 ticks. These match the OSRS cast times (for example, Lvl-5
Enchant is 3 ticks, https://oldschool.runescape.wiki/w/Enchant_Level_5_Jewellery). That supports the reading.

---

## 1. Gathering: woodcutting, fishing, mining

Web source for all OSRS gathering tricks: https://oldschool.runescape.wiki/w/Tick_manipulation (fetched). It lists:
3-tick fishing and woodcutting (herb + tar, knife + teak, or eating food sets the skilling timer to 3), 3-tick mining,
2-tick harpoon with two rats and a 2-tick weapon on auto-retaliate, 2-tick teaks on Ape Atoll with birds, 1.5-tick
teaks, and 1-tick trap resets.

### 1.1 How the roll works here

Every gathering "attempt" label has the same shape:

```
if (%action_delay < map_clock) { %action_delay = map_clock + rate; re-op; return; }   // start
... (some spots: special branches for map_clock + 3 / + 4 / + 2)
if (%action_delay = map_clock) { roll }                                               // roll due now
```

Mining: `c/skill_mining/scripts/mining.rs2:76-86` (attempt), `:118-124` (loop). Woodcutting:
`c/skill_woodcutting/scripts/woodcut.rs2:55-59, 97, 153-154`. The setter only writes when `%action_delay < map_clock`.
A click on the tick where `%action_delay = map_clock` rolls at once.

Two setters write a short delay from outside the skill:
- Knife on log + "Make 1": `%action_delay = map_clock + 2` if it is in the past (`c/skill_fletching/scripts/cut_logs.rs2:83-86`).
  The log is used only when the weak queue fires 2 ticks later. Any loc or NPC click cancels the queue. **measured**: woodcutting +29%, fly fishing about +29%.
- Auto-retaliate flinch: when an NPC hits you and `%action_delay < map_clock`,
  `%action_delay = map_clock + attackrate / 2`, minus 1 on the ranged "rapid" style
  (`c/skill_combat/scripts/player/auto_retaliate.rs2:9-22`). Shortbow attackrate is the default 4
  (`c/skill_combat/configs/combat.param:76-78`; `bows.obj:30-57` has no attackrate param). Rapid shortbow gives
  **+1**. Unarmed gives +2. Longbow (attackrate 6, `bows.obj:23`) gives +3, or +2 on rapid.

### 1.2 Fishing spots: which entry branch they have

| Spot (label) | Normal roll period | Branches in attempt | Knife same-tick click works? | Knife, then click 2 ticks later |
|---|---|---|---|---|
| Fly / bait rod, trout-salmon-pike (`freshfish.rs2:37-50, 102-115`) | 5 | +4, +3, **+2**, else continue | **measured** +29% | not needed |
| Waterfall (`waterfall.rs2:25, 83`) | 5 | has a **+2** branch | code: yes | not needed |
| Net / bait sea, shrimp-sardine (`saltfish.rs2:37-49, 101-117`) | 5-6 | +4/+3, **= clock -> roll** | **no** (`research/tricks-plan.md`) | **code: should roll** (UNVERIFIED live) |
| Lobster cage (`rarefish.rs2:60-73`) | 5 | +3, **= clock -> roll** | no | **code: should roll** |
| Harpoon tuna/swordfish (`rarefish.rs2:164-177`) | 6 | +4, **= clock -> roll** | no | **code: should roll** |
| Shark harpoon, big net (`memberfish.rs2:30-43, 102-113`) | 6 / 5 | +4 or +3, **= clock -> roll** | no | **code: should roll** |
| Karambwan / karambwanji (`tbwt.rs2:41-51, 83-85`) | 5-6 | +3, **= clock -> roll** | no | **code: should roll** |

**New method (code, UNVERIFIED live): "delayed-click 3-tick" for every spot type.**
- Tick T: knife on log, "Make 1" (2 inputs). This sets `%action_delay = T+2`.
- Tick T+1: free. Drop a fish here (instant).
- Tick T+2: click the spot (opnpc1 or opnpc3). The attempt label sees `%action_delay = map_clock` and rolls.
  It does not re-queue, so the bot owns the next click.
- Tick T+3: knife on log again (`%action_delay = T+2 < T+3`, so it sets T+5). The cycle is 3 ticks.

The earlier test failed because the click came in the same tick as the knife. The roll branch needs the click
**on** the due tick. Lobster, swordfish and shark go from a 5-6 tick period to 3 ticks (+67% to +100% rolls).

### 1.3 2-tick gathering with flinch (code, UNVERIFIED live)

This is the OSRS "2-tick harpoon" and "2-tick teaks" method (Tick_manipulation page). Here it has this form:
- Wield a shortbow with no arrows. Set the Rapid style. Turn auto-retaliate on.
- Two aggressive NPCs with a 4-tick attack speed must hit you on alternate ticks (one hit every 2 ticks).
- On hit tick H, the flinch sets `%action_delay = H+1` (only if `%action_delay < H`).
- Tick H+1: click the rock, tree or fishing spot. Roll.
- Tick H+2: the second NPC hits. `%action_delay = H+1 < H+2`, so it sets H+3. Click at H+3. Roll.
- Result: one roll every 2 ticks on any spot with a `= clock` branch. That is 1.5x the knife method and 2-3x normal.
- Mining note: a successful roll runs `p_delay(0)` (`mining.rs2:157`), so input on the next tick is dropped. Flinch
  is set by the NPC hit queue, not by input, so the next H+1 click still lands 2 ticks later. With the knife,
  a success costs 4 ticks, not 3.
- Risks: HP loss (eat karambwan; it has no skill delay, per `research/tricks-plan.md`). The retaliate script also
  issues `p_opnpc(2)` (attack), and the bot's click must replace it. `busy2` must be false: no open modal.
- Where this is worth the most: Lava Maze runite (Wilderness; the roll rate is the limit), Fishing and Woodcutting boards.

### 1.4 Mining specifics

| Item | Evidence | Status |
|---|---|---|
| Pickaxe rates: bronze 7, iron 6, steel 5, mithril 4, adamant 3, rune 2 | `c/skill_mining/configs/pickaxes.obj:25,60,93,163,128,198` | code |
| Rune pick already rolls every 3 ticks on fails. The knife adds nothing; flinch gives 2 | mining.rs2:118-124 | code |
| Adamant: knife gives 3 ticks on a fail, 4 on a success (`p_delay(0)` after a success, `:157`), against 4/5 normal | | code |
| Runite rock: level 85, 125 XP, success roll `stat_random(1, 18)`, respawn 2,400 ticks scaled by player count | `c/skill_mining/configs/mine.dbrow:157-160`; `c/general/scripts/player_count.rs2:1-4` (`respawn x (4000 - players) / 4000`) | code |
| The Lava Maze hiscore hook | `mining.rs2:172` `runite_mined(loc_coord)` | code |
| Iron rocks (`ironrock1`, `ironrock2`) have no delay after a success, so the knife gives 3 ticks on every roll; other rocks give 4 after a success | `mining.rs2:202-212` (success returns with no `p_delay`), `:157` (`p_delay(0)` on the other rocks); `rocks.loc:105,120` | code |
| Essence always succeeds (no `stat_random`, no deplete) and rolls every rate + 1 ticks; the knife gives 3 for every pickaxe below rune | `mining.rs2:217-227`; `mine.dbrow:1-9` | code |
| Switching to a second rock on the due tick, or the tick after a success, rolls on the new rock at once. It picks the target; it does not shorten the cycle | `mining.rs2:76-83` | code |
| OSRS 1.5-tick and 4-tick granite methods | The roll fires only on `= map_clock` (`mining.rs2:83, 120`), and a loc op runs only on a tick with 0 steps (`e/engine/entity/Player.ts:1408`). No granite or sandstone rocks exist | **no** |

### 1.5 Woodcutting

| Item | Evidence | Status |
|---|---|---|
| Knife 3-tick | `research/tricks-plan.md` | **measured** +29% |
| Flinch 2-tick (Ape Atoll birds in OSRS) | same flinch code. Needs 2 aggressive NPCs near the trees | code, UNVERIFIED |
| 1.5-tick teaks | OSRS Fossil Island farm trees; no such trees in 2004 | no |
| Quest logs chopped beside the log spawns, not waited for | A normal tree gives one log and falls (`c/skill_woodcutting/scripts/woodcut.rs2` `get_logs`: deplete chance 0 for respawn rate 0). Bronze axe at Woodcutting 1: 65 of 256 rolls (`trees.dbrow` successchance 64,200), one roll each 4 ticks. Tree Gnome Village's 6 logs from the 3 spawns at 2458-2464,3187-3191 waited 76 ticks for respawns (strict run 47501291522). With 3 logs chopped beside them, strict run 47535012406: the gather part 617/617/654 ticks against 607/607/607, the row 1353/1334/1345 against 1254/1307/1222 (seeds 7/8/9) | measured reject: the chops cost as much as the respawn wait |

---

## 2. Cooking

| Technique | OSRS source | Rev 289 | Status |
|---|---|---|---|
| 1-tick karambwan | Tick_manipulation page; karambwan cooking released 14 Sep 2004 (https://oldschool.runescape.wiki/w/Karambwan) | Karambwan goes through the same `cook_item` label with `p_delay(1)` (`c/skill_cooking/scripts/cooking.rs2:36-49, 172`) | **no** |
| Normal cooking speed | OSRS 4 ticks | One item per use-on-range; `p_delay(1)` gives 3 ticks per item (rule 2). No Make-X loop in `cook_item` | code: 3 ticks per item |
| 2-tick "one raw food" OSRS method | Tick_manipulation page | The delay comes from `p_delay`, not from a skill timer. You cannot shorten it | no |
| Wine by hand (grapes on jug of water) | standard | Instant, no delay: 5 per tick (`c/skill_cooking/scripts/cooking_inv/scripts/wine/wine.rs2:6-20`). XP comes when the `fermenting_wine` timer fires 20 ticks later. It ferments every unfermented wine in the inventory **and the bank** (`:21-70`), 110 XP each (`stat_advance(cooking, 1100)`). Needs Cooking 35 | code |
| Login wine (no level check) | — | `wine.rs2:72-73`, see `research/bug-report-wine-login.md` | measured locally. **Owner decision; not used** |
| Redberry pie: one pie dish, spare dough and redberries | — | The range roll passes below floor(98 x (99 - L) / 98) + floor(452 x (L - 1) / 98) + 1 of 256 at Cooking L (`cooking_generic.dbrow` `cooking_generic_redberry_pie`; engine `STAT_RANDOM`, `PlayerOps.ts`): 203 of 256 (79%) at Cooking 30, no burn from Cooking 45 (Lumbridge cook-o-matic 108,462: no burn from Cooking 42). A burnt pie empties to a pie dish (`pies.rs2` `opheld1,burnt_pie`), so a burn needs new dough and redberries, not a second dish. Strict knights-sword at Cooking 30 waited 98 ticks for a second dish at the palace spawn 3222,3494. One dish plus spare dough and redberries (`USE_SOURCES[2325].refill`, `packages/core/src/gather`): 2327/2326/2321 ticks against 2454/2444/2443 (route-impact base runs 47535288430 and 47535455930, head runs 47537068967 and 47537078965, seeds 7/8/9). No pie burned in these 3 seeds, so the remake after a burn has no run yet | **measured** -122 ticks a seed |

Legal hand-made wine at Cooking 35+: 14 grapes + 14 jugs per inventory, 3 ticks to make, then bank. About
363 wines to 99 at x25 (998,458 / 2,750; see the XP curve in section 16). UNVERIFIED tick count per bank loop.

## 3. Fletching

| Technique | Rev 289 evidence | Ticks/action | Status |
|---|---|---|---|
| String bows, arrows (15 per action), headless arrows, darts, bolts | `c/skill_fletching/scripts/bows.rs2`, `arrows.rs2:46,85`, `darts.rs2`, `bolts.rs2:36`: no `p_delay`, no queue | 0 (5 per tick) | code (see `research/tricks-plan.md`) |
| Cut logs with a knife | `cut_logs.rs2:83-104`: weak queue every 2 ticks | 2 | code |
| OSRS "1-tick fletching" | not needed: stringing is already instant | | — |

## 4. Smithing

| Technique | Evidence | XP per tick (base) | Status |
|---|---|---|---|
| Anvil: 5 ticks per item, any item | `c/skill_smithing/scripts/smithing/smithing.rs2:272` `p_delay(1)` + `:286` `p_delay(2)`. XP = bars x XP per bar | rune platebody 375/5 = **75**; adamant plate 62.5; mithril plate 50; steel plate 37.5 | code |
| Always smith 5-bar items (platebodies) | same 5 ticks for 1 or 5 bars | 5x the XP of a 1-bar item | code |
| Furnace: about 4 ticks per bar (Make-X loop) | `smelting.rs2:157-164, 184-188, 205-227` | iron 50% failure without ring of forging (`:201-209`) | code |
| Goldsmith gauntlets: gold bar 2.5x XP | `smelting.rs2:216`; superheat `superheat.rs2:57`. Gauntlets come from Family Crest (`quests/quest_crest`) | gold 56.2 XP per bar | code |
| Superheat gold with gauntlets | `superheat.rs2:55-67`: 53 Magic + 56.2 Smithing, `p_delay(1)` = 3 ticks | 17.7 Magic + 18.7 Smithing per tick | code. Two boards at once |
| Cannonballs | `cannonballs.rs2:29-34`: about 8 ticks | low | code |
| OSRS tick tricks | none apply: every delay is `p_delay` | | no |

## 5. Crafting

| Technique | Evidence | Ticks | XP | Status |
|---|---|---|---|---|
| Battlestaves (orb on staff) | `c/skill_crafting/scripts/battlestaves/battlestaves.rs2:15-38`: no delay | 0 (5 per tick) | air 137.5 (66), fire 125 (62), earth 112.5 (58), water 100 (54) (`configs/battlestaves/*.struct`) | code |
| Gem cutting | `gem/uncut_gem.rs2:14-63`: no delay. Gems can smash on a failed roll (`:52-58`, only gems that have a success_rate) | 0 | dragonstone 137.5, diamond 107.5 (`configs/gem/*.dbrow`) | code |
| Studded leather, snelms, stringing amulets | `studded.rs2:41-56`, `snelm.rs2:15`, `stringing.rs2:71`: no delay | 0 | | code |
| Leather (needle), glassblowing, pottery | weak queue +2 (`leather.rs2:139-142`, `glass.rs2:87-90`, `pottery.rs2:83-86`) | 2 | | code |
| Gold jewellery, silver, spinning | `jewellery.rs2:220, 271, 324`; `spinning.rs2:87-98` | 3-4 | | code |

Fastest Crafting here: battlestaves or gems at 5 per tick. Supply is the limit. Air orbs need Charge Air Orb
(`c/skill_magic/scripts/spells/charge_orb.rs2`, `p_delay(2)` = 4 ticks, 76 Magic XP), so helpers must make the orbs.

## 6. Firemaking

| Item | Evidence | Status |
|---|---|---|
| First log: the roll comes 3 ticks after the click. Every later roll comes 4 ticks after the previous roll, success or failure | `c/skill_firemaking/scripts/firemaking.rs2:54-75, 98-116` | code: **4 ticks per log** at best |
| Success roll `stat_random(64, 512)`: about 25% at level 1, 100% at about 43 | `firemaking.rs2:61,105`; the OSRS wiki gives 65/256 at 1 and 256/256 at 43 (https://oldschool.runescape.wiki/w/Firemaking) | code + web agree |
| Line-up: the player is pushed west, then east, south, north | `firemaking.rs2:145-174`; the same order is on the OSRS wiki page | code |
| Knife-on-log before the first light | sets `%action_delay = T+2`, so the first roll comes 1 tick sooner. Saves 1 tick per line, not per log | code (small) |
| Tick tricks below 4 ticks | the success branch always sets +4 | **no** |
| Firemaking 30 from nothing: 8 normal logs (1,000 XP each at 25x, 7,345 XP for 30), chopped at the two normal trees west of the Draynor bank. Each early log is a Woodcutting level, and the level-up dialog stops the chop | `scripts/route/fm-unlock.ts:27, 53-80`: the chop loop closes the dialog in the tick it opens and clicks the tree again | code; route proof on PR #1895 |

## 7. Herblore

| Item | Evidence | Status |
|---|---|---|
| Unfinished and finished potions, grinding, identify: no delay | `c/skill_herblore/scripts/brewing/brew_potion.rs2`, `grinding/grind_ingredient.rs2`, `identifying/identify.rs2` (no `p_delay` or queue; grep result) | code: 5 per tick |
| OSRS tick-manipulation tar | herb tar mixing did not exist in rev 289 (`swamp_tar` exists only as a quest/boat item); the knife gives the same 2-tick timer | not needed |

## 8. Agility

Courses and XP sources in rev 289: gnome, barbarian, wilderness (`c/skill_agility/scripts/*_course.rs2`), shortcuts
(`shortcuts.rs2`), Brimhaven Agility Arena (`c/minigames/game_agilityarena`), Yanille and Karamja dungeons, gnomeball,
and quests. There is **no** Ape Atoll, Werewolf or Agility Pyramid course (no scripts found).

| Course | Lap XP here (code) | Lap ticks | x25 XP per tick | Status |
|---|---|---|---|---|
| Gnome Stronghold | obstacles + 39.0 bonus (`gnome_course.rs2:95,108`) | UNVERIFIED (about 50) | about 40 | code (XP) |
| Barbarian Outpost (35) | 20+12.5+20+12.5+10 + 42 bonus (`barbarian_course.rs2:30-154`) | UNVERIFIED | | code (XP) |
| Wilderness (52) | 15+15+12.5+20+20+20 + 498.9 bonus = **601.4** (`wilderness_course.rs2:17-176`) | 67 theoretical (OSRS wiki, https://oldschool.runescape.wiki/w/Wilderness_Agility_Course) | **about 224** | code (XP) + web (ticks) |
| Agility Arena tickets | flat XP per ticket, **not level-scaled**: 1 ticket 240 XP, 10 for 2,480, 25 for 6,500, 100 for 28,000, 1,000 for 320,000 (`agilityarena_tickettrader.rs2:38-67`) | one ticket per pillar move; the pillar moves every **98 ticks** (`agilityarena_clerk.rs2:79-85`) | about 61-82 + obstacle XP | code. Tickets are `tradeable=no` (`configs/agilityarena.obj:15`): helpers cannot farm them |
| Gnomeball win | 30 Agility + 30 Ranged per 5-goal win (`gnomeball_shoot.rs2:40-46`) | UNVERIFIED | low | code |

Use: quests give Agility 93 (`research/quest-xp.md`). Then the Wilderness course to 99, which is about 4x the gnome
course per tick. PvP and failure risk are UNVERIFIED on the demo server. Arena tickets help only at the lowest levels
(1 ticket = 6,000 XP at x25 at any level): they meet the Grand Tree Agility 25 requirement with 2 tickets.

## 9. Magic

### 9.1 Cycle times (rule 2)

| Spell | Delay | Ticks | Base XP (`c/skill_magic/configs/magic_spells.dbrow`) | XP per tick |
|---|---|---|---|---|
| Lvl-5 enchant (68) | `enchant.rs2:53` `p_delay(1)` | 3 | 78 | **26.0** |
| Lvl-4 enchant (57) | same | 3 | 67 | 22.3 |
| Lvl-3 enchant (49) | same | 3 | 59 | 19.7 |
| Lvl-2 enchant (27) | same | 3 | 37 | 12.3 |
| Superheat (43) | `superheat.rs2:67` `p_delay(1)` | 3 | 53 (+ Smithing) | 17.7 (+18.7 Smithing with gold + gauntlets) |
| Watchtower / Trollheim teleport (58/61) | `teleport.rs2:61,65` `p_delay(1)` + `p_delay(0)` | 4 (UNVERIFIED: post-teleport checks) | 68 | 17.0 |
| Camelot teleport (45) | same | 4 | 55.5 | 13.9 |
| High alch (55) | `alchemy.rs2:37` `p_delay(3)` | 5 | 65 | 13.0 |
| Low alch (21) | `alchemy.rs2:69` `p_delay(1)` | 3 | 31 | 10.3 |
| Charge air orb (66) | `charge_orb.rs2:44` `p_delay(2)` | 4 | 76 | 19.0 (needs the obelisk) |
| Telegrab | `telegrab.rs2:70,77` | about 6 | 43 | low |

Finding: enchanting is the fastest non-combat Magic here, 2x the rate of high alch. The OSRS rates are the same
(Lvl-5 Enchant is 3 ticks, about 2,000 casts per hour; https://oldschool.runescape.wiki/w/Enchant_Level_5_Jewellery).
Supply: cut gems + gold bars to make jewellery (Crafting), so a helper team can feed both boards.
XP is given **before** the delay (`alchemy.rs2:23`, `enchant.rs2:43`), on the cast tick.

### 9.2 Inputs per tick for an enchant loop
- Tick T: open nothing; send `opheldt` (spell on item) for the next item. 1 input.
- Ticks T+1 and T+2: input is dropped (delayed). Send nothing.
- Tick T+3: the next cast.

### 9.3 Instant actions before a delayed action, in the same tick (code, UNVERIFIED live)
The handlers check `player.delayed` per packet (rule 3), and item-on-item scripts run during decode (rule 4). So in the
tick a cast becomes possible, the bot can send up to 4 instant actions (for example, string 4 bows) and then the cast
as the 5th input. This trains Fletching or Crafting and Magic in the same ticks. It costs 16 instant actions of
throughput per 3-tick cycle, so it pays only when the main account must train both boards anyway.

## 10. Prayer

| Technique | Rev 289 | Status |
|---|---|---|
| Bones on an altar (gilded altar, POH) | POH came in 2006. The only altar script restores points (`c/skill_prayer/scripts/altar.rs2:1-20`) | **no** |
| Ectofuntus | `c/areas/area_port_phasmatys/scripts/`: four times the XP of the burial, no quest, level or toll for the temple; 12 worships before a talk to a disciple (`scripts/route/ectofuntus.ts`) | **yes** |
| Bury bones | `bury_bone.rs2:10-15`: `p_delay(0)`, so 2 ticks per bone. Dragon bones 72 XP (`configs/bones.obj:82`) | code: 36 XP per tick (900 at x25) |
| Prayer flicking | No gain: each active prayer drains on every tick, also on the tick that turns it on (`skill_prayer/scripts/prayer.rs2:33-36`) | code (`research/tricks-plan.md`) |
| Quest XP | Holy Grail and other quests (`research/quest-xp.md`) | code |

## 11. Runecraft

| Technique | Rev 289 | Status |
|---|---|---|
| Essence pouches, Abyss | no `pouch` items in `c/skill_runecraft`. The pouch hits are quest items only | **no** |
| Best altar per pack | XP = essence x altar XP; the same cycle at every altar (`research/runecraft-ladder.md`; `c/skill_runecraft/scripts/runecraft.rs2:48-100`) | code + measured cycle 19 ticks |
| Helper trades essence at the altar | `research/runecraft-ladder.md` | plan |

## 12. Combat (Attack, Strength, Defence, Hitpoints, Ranged, Magic)

| Technique | Evidence | Status |
|---|---|---|
| 4 XP per damage in the chosen style + 1.33 Hitpoints. No NPC gives a **bonus** multiplier: every `combat_xp_multiplier` in content is below 1000 (random-event NPCs 25, two quest NPCs 25/100) | `c/skill_combat/scripts/combat.rs2:88-166`; grep of `combat_xp_multiplier` | code |
| Dwarf multicannon fires while you melee or cast: 2 Ranged XP per damage, no Hitpoints XP | `c/quests/quest_mcannon/scripts/cannon_fire.rs2:119`; OSRS wiki https://oldschool.runescape.wiki/w/Dwarf_multicannon (one turn per tick, up to 8 shots per revolution) | code + web. **Ranged board while training melee** |
| Chompy bird kills: 30,000 Ranged XP at kill 4,000 | `quests/quest_chompybird/scripts/chompy_bird.rs2:211-212` | code (too slow) |
| Ranging Guild targets | `minigames/game_ranging/scripts/target.rs2:20-45`, `p_delay(2)` per shot | code (low) |
| Prayer flicking, safespots, aggression timer | `research/tricks-plan.md` | code |
| Attack-delay reset | fixed weapon delay (`player_melee.rs2:57-59`) | no |
| Rock crabs | NPC config exists only for Horror from the Deep (`quests/quest_viking/configs/horror_rockcrab.npc`) | UNVERIFIED spawns |
| Imp beads at the densest camp in reach: an imp respawns 100 ticks after its death, and a kill drops a bead 20 times in 128, so the four colours take about 53 kills. Spawns within 20 tiles: 8 south of the Fight Arena (2595-2622,3116-3134), 8 south-west of East Ardougne (2625-2639,3202-3233, past the guard dogs that refuse a low-Hitpoints walk), 3 south-west of Falador (3009-3015,3307-3314) | `[imp]` NPC config `respawnrate=100`; `drop tables/scripts/imp.rs2:10-20`; spawns from `killSpawns(1470)`. Falador camp, whole row in strict run 47501291522: 3826/1858/3829 ticks (seeds 7/8/9). Fight Arena camp, strict run 47510138257: beads alone 8870/1647/2487 ticks (174/63/94 kills): imps teleport behind the Khazard doors (2585,3141), (2613,3150) and (2616,3147), which the walker fails. The hand-in then failed on all 3 seeds: the walk east from 2613,3091 meets the Big Wolf danger check | measured reject: slower at seed 7 and no walk east |
| Imp kills past the fourth bead until Attack 99 (`STRICT_IMP_ATTACK=99`): the Attack XP from Waterfall, Tree Gnome Village and Fight Arena leaves Attack under 99 (973,575 of 998,458 XP), so the level-up comes at the first fight after them unless the imp row ends at 99 | `scripts/route/strict-imp-beads.ts:38, 75-76`; a non-lump planner row interpolates the level-up tick (`packages/planner/src/ironman-model.ts`). Score on one snapshot: realistic rank sum 425→420 (Attack #14→#11, Hitpoints #20→#18), floor 423→422 | code + planner score; route proof on PR #1896 |

## 13. Thieving

Measured already (`research/tricks-plan.md`, `research/thieving-ladder.md`): 2-tick direct pickpocketing (+22%),
the stun does not block trading, eat inside the stun. OSRS H.A.M. trapdoor manipulation: the H.A.M. hideout came later
than 2004. UNVERIFIED (not searched in content).

## 14. Logout and offline time

| Technique | Evidence | Status |
|---|---|---|
| Relog clears the stun | `research/tricks-plan.md` (+17% thieving in practice) | measured. Authorized; verify current behaviour |
| **Wait offline**: boards count only logged-in playtime. The main account logs in only when a helper is ready to trade, and logs out while rocks respawn or helpers gather | 1 playtime tick per relog (`research/tricks-plan.md`). Runite respawn is 1,800-2,400 ticks (section 1.4) | measured cost; plan. This is normal logout use, not a bug. Get the owner's OK |
| Ferment wine at login | `research/bug-report-wine-login.md` | measured locally; not used |
| Offline wait in the live runner: a worker ends with `wait_offline=<ticks>`, and the runner waits logged out, then runs the step again (at most 5 reruns, at most 3,000 ticks a wait) | `packages/core/src/wait-offline.ts:9-25`; runner `scripts/ironman-live-run/plan-row-live.ts:189`. Only the shop stock wait asks for it (`packages/workers/src/market/shop-buy.ts:142`); no gather or kill worker asks for a respawn wait. The largest respawn idles in strict run 47522800480 (seed 7) are 158 ticks at the Doric's quest rocks (2987,3239) and 99 ticks for a ground item at 3195,3515 (waterfall) | code. **Gap:** a rerun starts the worker again from its first step; that cost is not measured, so respawn waits under it stay in game |

## 15. Quest Points board

Quest point values in this content (`c/general/configs/quest.constant:72-...`, `^<quest>_questpoints`) sum to
**145 QP** over 68 quests. Requirement constants are excluded: `hero_required_questpoints = 55`,
`legends_required_questpoints = 107`. QP-dense quests (OSRS-style short quests; times UNVERIFIED here):

| QP | Quests |
|---|---|
| 6 | Merlin's Crystal (`arthur`) |
| 5 | Romeo and Juliet, Goblin Diplomacy, The Grand Tree, Underground Pass |
| 4 | Sheep Herder, Witch's House (`ball`), Druidic Ritual (`druid`), Ernest the Chicken (`haunted`), Watchtower, Legends' Quest |
| 3 | Black Knights' Fortress, Demon Slayer, Prince Ali Rescue, Vampire Slayer, Lost City (`zanaris`), Biohazard, Murder Mystery, Monkey Madness, Regicide, Fremennik Trials (`viking`), Shades of Mort'ton |

Route rules from the web: group quests by area and teleport, train only the skill floor, and use quest XP to skip
grinding (https://osrsguru.com/guides/osrs-quest-speedrun-order-2026.html,
https://osrsguru.com/guides/osrs-quest-cape-fastest-route-guide-2026.html; both are low-authority guides, and their
routes use OSRS travel that 2004 lacks). Romeo and Juliet and Goblin Diplomacy give 10 QP for two short quests
near Varrock and Draynor. Do them first. The search found no verified per-quest speedrun times.

---

## 16. How the fast-board leaders did it (Cooking 38, Fletching 58, Crafting 197, Herblore 447, Firemaking 673)

### 16.1 Three engine facts that explain the boards

1. **Custom XP curve.** `e/engine/entity/Player.ts:77-85` uses `2^(level/10)`, not the OSRS `2^(level/7)`.
   Level 99 needs **998,458 XP** (my run of that formula; the same figure is in `research/quest-route.md`). At x25
   that is **39,938 base XP**. In OSRS it is 13.03M. Every "ticks to 99" figure must use this curve.
2. **The stamp is the account's playtime when it reached the level.** `Player.ts:1904-1905` sets
   `levelPlaytime[stat] = playtime` on each level-up. `LoginServer.ts:162-181` writes that value. `playtime` counts every
   logged-in tick of the account (`World.ts:692`). A leader is a fresh account that trained **one** board first.
   For a single main account, the board trained first gets the lowest stamp, and each later board adds its time on
   top. Background timers (wine fermentation) run while the foreground trains another skill.
3. **5 successful user events per tick.** `e/network/game/client/ClientGameProtCategory.ts` (USER_EVENT limit 5);
   `NetworkPlayer.ts:69, 141-146`: only a **successful** user event counts. Failed packets count against the
   client limit (20). Bank buttons, close-modal and item-on-item are all user events
   (`network/game/client/model/*.ts`).

### 16.2 Lower bound per board: 5 instant actions per tick, no banking

Simulation with the curve above, best item at each level, x25 (a throwaway script outside the repo; it ignores supply delivery, failed rolls and level-up dialogs):

| Board | Leader | Method | Pure action ticks | What limits the rest |
|---|---|---|---|---|
| Cooking | 38 | Login wine: unfermented wine in the bank, 20-tick timer (`wine.rs2:72-73`) | 22 (measured locally, `research/bug-report-wine-login.md`) | the time to get wine into the bank (about 16 ticks for the leader) |
| Fletching | 58 | Arrows (15 per action) and darts (10 per action), `arrows.rs2:61-85`, `darts.rs2`. Tips, headless arrows, feathers and darts all **stack**: one inventory holds the whole run, so no banking | **49** (245 actions) | supply delivery at the start |
| Herblore | 447 | Unfinished potion + secondary, instant (`herblore.rs2:10-24`). Unfinished potions give 0 XP (`brew_potion.struct`), so helpers make them, and the main does only the finishing step | **51** (255 actions) | banking: 14 + 14 per inventory, about 18 bank trips |
| Crafting | 197 | Gems (`uncut_gem.rs2`), battlestaves from 54 (`battlestaves.rs2`) | **62** (310 actions) | banking: 27 gems per inventory, about 12 trips |
| Firemaking | 673 | Burning logs: 4 ticks per log (section 6) | **628** at 100% success | the 4-tick cycle; the leader is near this floor |

Conclusion: Fletching, Herblore and Crafting leaders are near "5 actions per tick + banking". Firemaking is near the
4-tick burn floor. To beat them, cut the banking time (16.3) or use a different XP path (16.4).

### 16.3 Tight bank cycle (code, UNVERIFIED live)

Bank ops: `c/interface_bank/scripts/bank.rs2:1-5` (withdraw 1/5/10/All/X), `bank_deposit.rs2:1-5` (deposit
1/5/10/All/X of one item type). There is no "deposit inventory" button in this revision.
- Tick A: click the bank booth while you stand next to it (1 event). The bank opens that tick.
- Tick A+1: deposit All of the product (1), withdraw All of the input (1), close modal (1), then 2 instant actions = 5 events.
- Next ticks: 5 actions per tick until the inventory is empty. Then go back to tick A.
- Gems: 27 per cycle in about 7 ticks. Crafting estimate: about 80 ticks to 99 (leader 197).
- Herblore needs 14 + 14: withdraw X of the unfinished potion (button + count dialog = 2 events), withdraw All of the
  secondary, so the first actions move to the next tick. About 5 ticks per 14 potions: about 90-100 ticks to 99
  (leader 447).

### 16.4 Firemaking without burning: sacred-oil pyre logs (code, UNVERIFIED live; owner decision)

`c/minigames/game_mortton/scripts/mortton_pyre.rs2:1-41`: sacred oil on logs makes pyre logs. It is an
**instant** item-on-item and gives Firemaking XP (`:41`): logs 20, oak 20, willow 40, maple 40, yew 60, magic 60
(`game_mortton/configs/*.struct`, `pyre_create_experience` in tenths: 200-600). It needs 2-4 oil doses per log.
- Gate: only `%morttonquest >= ^mortton_created_sacred_oil` (65, `quests/quest_mortton/configs/quest_mortton.constant:31`).
  The main must reach that stage of Shades of Mort'ton.
- **The level is read but never checked**: `def_int $level_req = struct_param($struct, pyre_level)` at `:18` is never
  used. A low-level account can make magic pyre logs (60 XP) at once. OSRS requires the level. This is a content
  gap, so treat it as an exploit until the owner decides.
- Sacred oil is tradeable (only shade keys are `tradeable=no` in `game_mortton/configs/*.obj`). Helpers can supply oil (4) and logs.
- Rate: 5 x 60 = 300 base XP per tick, so 133 action ticks to 99, plus banking (logs and oil do not stack: 14 + 14).
  Estimate: about 250 ticks against the leader's 673. Even with the level respected, it beats burning from level 65 up.
- Burning the pyre itself (`:201`, up to 404.5 XP) needs shade remains and keys: slow.

### 16.5 Planning for one main account on many boards

- The order of boards decides the stamps. Put the shortest boards first and the long ones last.
- Overlap background XP with foreground actions: start the wine timer (20 ticks), then fletch arrows inside those
  ticks. Cooking and Fletching then cost about 49 ticks together, not 71.
- Even then, the main cannot beat a one-board account on a second 5-action board: Fletching (49 floor) after Cooking
  loses to 58 unless supply delivery takes under about 9 ticks. Tell the owner: "rank 1 on all boards at once" cannot
  include more than one or two of the instant-action boards. This follows from the stamp rule (16.1 point 2).

### 16.6 Random events (`c/macro events/`)

- The engine defaults to `NODE_RANDOM_EVENTS=false` in `vendor/rs-sdk/server/engine/src/util/Environment.ts`.
  Content checks `map_random_events`
  (`macro events/scripts/macro_events.rs2:66,87`, `login_logout/login.rs2:40`). Live state UNVERIFIED.
- Even when on: one roll every 500 ticks at a 1/24 chance (1/12 in an unchanged aggro zone)
  (`World.ts:146-148, 694-695`), so about one event per 12,000 ticks. Too rare to plan around.
- Rewards: dryad (woodcutting) drops axes on `random(128)`: mithril 20/128, steel 10/128, adamant 8/128,
  **rune 4/128** (`woodcutting/macro_event_dryad.rs2:32-42`). Genie lamp: base level x 10 XP in one skill (x25 applies:
  24,500 XP at level 98) (`general/scripts/xplamp/xplamp.rs2:110`). The river troll drops bait, feathers or raw fish
  (`fishing/macro_event_river_troll.rs2:32-98`). Maze gives an XP reward that drops 1% per tick (`general/macro_event_maze.rs2:16-45`).
  None of these beats a helper trade.

---

## 17. Ranked: highest value for the 24-board goal

Tick savings are rough estimates from the rates above and the leader ticks in `research/pro-playbook.md`.

| # | Finding | Boards | Estimated saving | Status |
|---|---|---|---|---|
| 1 | Board order + stamp rule: each board stamps the account's playtime at the level-up. Do the short boards first; overlap the 20-tick wine timer with instant actions | all | decides which boards one main can win at all | code (`Player.ts:1904-1905`, `LoginServer.ts:162-181`) |
| 2 | Wait offline for supplies and respawns; log in only to trade and process | Herblore, Crafting, Fletching, Smithing, Runecraft, Cooking, Lava runite, Bank value | Large: waiting leaves the clock (1,800-2,400 ticks per runite respawn) | measured relog cost; owner decision |
| 3 | Sacred-oil pyre logs: instant Firemaking XP, 5 per tick, no level check | Firemaking | about 670 -> about 250 ticks | code, UNVERIFIED live; level gap = owner decision |
| 4 | Tight bank cycle: open the booth, then deposit All + withdraw All + close + 2 actions in one tick | Herblore, Crafting | Herblore 447 -> about 100; Crafting 197 -> about 80 | code, UNVERIFIED live |
| 5 | Flinch 2-tick gathering (rapid shortbow, no ammo, 2 NPC attackers) | Fishing, Mining, Woodcutting, Lava runite | 1/3 of the roll time against the knife 3-tick | code, UNVERIFIED live |
| 6 | Delayed-click 3-tick for lobster, harpoon, shark, net and karambwan spots (knife at T, click at T+2) | Fishing | 40-50% of high-level fishing time against 5-6 tick rolls | code, UNVERIFIED live |
| 7 | Stackable fletching supplies (tips, headless arrows, feathers): no banking, 49 action ticks to 99 | Fletching | matches the leader (58); wins only as the first board | code + simulation |
| 8 | Enchant jewellery, 3 ticks, 2x high alch | Magic | about half of non-quest Magic time | code + web |
| 9 | Wilderness course 601.4 XP per lap, about 224 XP per tick at x25 | Agility | about 4x the gnome rate above 52 | code (XP) + web (lap time) |
| 10 | Smith only 5-bar items; superheat gold with goldsmith gauntlets; cannon while meleeing | Smithing, Magic, Ranged | 5x against 1-bar items; second boards at no extra ticks | code (+ web for cannon) |

Also: instant actions before a cast in the same tick (section 9.3), battlestaves and gems at 5 per tick (section 5).

Negative findings that save wasted effort: no 1-tick karambwan (cooking is fixed at 3 ticks per item), no bone altar,
no pouches or Abyss, no firemaking faster than 4 ticks per log, Arena tickets cannot be traded, and no
NPC gives bonus combat XP.

---

## 18. Whole-game code check: timers outside the gathering skills

A web search over every skill, combat, movement, banking and questing (OSRS wiki skill-training pages,
https://oldschool.runescape.wiki/w/Game_tick, https://oldschool.runescape.wiki/w/Combo_eating,
https://oldschool.runescape.wiki/w/Pay-to-play_Magic_training, https://www.runescapeguides.com/?p=13902) gave the
candidates below. Each is checked in this server's code. Most OSRS 3-tick items do not exist here: guam tar came in
November 2006 and teak logs in August 2005 (https://oldschool.runescape.wiki/w/Guam_tar,
https://oldschool.runescape.wiki/w/Teak_logs). The knife on a log is the 2004 3-tick tool (section 1.1).

### 18.1 One timer, many uses

`%action_delay` is the attack timer for melee, ranged, magic and special attacks, and the skill clock for gathering,
fletching, firemaking, smelting and pickpocketing. `p_delay` is a separate input block. A trick works when one action
uses one of the two and the next action uses the other.

| Method | Verdict | Evidence | Cycle | Use in the strict Ironman plan |
|---|---|---|---|---|
| Combat spell between utility spells (OSRS stun-alch, splash-alch) | **measured: works; strict plan: reject** | A combat cast sets `%action_delay = map_clock + 5` and no `p_delay` (`c/skill_combat/scripts/player/player_magic.rs2:188`); a cast that comes early waits for the timer (`:94-97`). Superheat sets only `p_delay(1)` (`c/skill_magic/scripts/spells/superheat.rs2:67`), alchemy only `p_delay` (`alchemy.rs2:37,69`). Base spell XP is given on a splash (`player_magic.rs2:170`). Bench: section 18.1.1 | Splashed Curse + Superheat: 5 ticks, both XP drops. Combat cast + high alch: 6 ticks (code) | None: the nature runes cost more than the ticks saved (section 18.1.1) |
| Teleport and alch in one cycle (OSRS tele-alch) | **no** | Both use `p_delay` (section 9.1), so they run one after the other | 5 + 4 ticks | none |
| Eating while gathering or fighting | code: costs ticks | Normal food adds its skill delay to `%action_delay` (`c/player/scripts/consumption/consume.rs2:129-131`): 3 ticks, unless the timer is already 3 or more ticks in the past. Karambwan, gnome food and potions add nothing to the timer, but karambwan runs `p_delay(2)` and many potions `p_delay(1)` (`c/player/configs/consumption/consume_messages.dbrow:778-779`). The first bite of a pie or pizza has eat delay 0 (`consume.rs2:70-91`) | Eat on the tick before the attack or roll is due, or eat a no-delay food | Every fight row. Eat food, then attack, in the same tick: the food packet runs first |
| Weapon switch | code: keeps the timer | Equip does not touch `%action_delay` (`c/player/scripts/equip.rs2:10-66`); the timer comes from the weapon that hit (`player_melee.rs2:56-60`) | A faster weapon does not shorten a running cooldown | none |
| Special attacks | code: members only | `specwep.rs2:2` checks `map_members`. Energy 1,000, +100 every 50 ticks (`combat.constant:1-3`). Dragon dagger, longsword, mace, spear, halberd and battleaxe, magic shortbow and longbow, rune thrownaxe, rune claws, Excalibur (`player_special_attack.rs2:20-30`, `specwep.rs2:52-105`). No granite maul | Dragon battleaxe and Excalibur are instant buttons that do not touch the timer | none priced |
| Ranged rapid style | code | 1 tick off the weapon's attack rate (`player_ranged.rs2:22-23`); shortbows default to 4 (`combat.param:76-78`) | magic shortbow 3 | `ranged-dragons` |
| Prayer toggle in one tick | code: no gain | Each active prayer drains on every tick, also on the tick that turns it on (`c/skill_prayer/scripts/prayer.rs2:33-36`). Each toggle runs `p_clearpendingaction` (`prayers/protectfrommelee.rs2:8`), so the attack must be clicked again (3 inputs a tick) | Protect from Melee on the attack ticks only, for a quarter of the points | Quest fights that need Protect from Melee (Demon Slayer, Prince Ali's jail) |
| Prayer and special energy pause | code | The drain and regen timers are normal timers, which need access (`e/engine/entity/Player.ts:938, 1069`): they stop while a bank or dialog is open or the player is delayed | — | — |

#### 18.1.1 Splash-superheat, measured and priced

**Claim:** a splashed Curse and a Superheat on iron ore give both XP drops in one 5-tick cycle, and the Superheat adds
no tick to the Curse cycle. **Conditions:** Magic 85, Smithing 85, in the Ardougne cow field (2663,3347), iron full helm,
platebody, kiteshield and platelegs, staff of earth and blue d'hide vambraces worn (magic attack -65, so every Curse
splashes), 23 casts on one cow from a pack of 23 body, 46 water, 23 nature and 92 fire runes and 23 iron ores.
`aio-skiller magic npc curse 81 23 600 COMBO_ALCH=superheat:iron` casts the Superheat after each Curse lands.
**Evidence:** hosted run 47486900228, seeds 7, 8, 9: `extra:magic-curse-superheat-cows` 127, 146 and 148 ticks for 23
Curses and 23 Superheats (47,150 Magic XP, 7,187.5 Smithing XP; 371.3, 322.9 and 318.6 Magic XP a tick; 56.6, 49.2 and
48.6 Smithing XP a tick); the matched control `extra:magic-curse-alone-cows` 127, 141 and 143 ticks for 23 Curses (16,675
Magic XP; 131.3, 118.3 and 116.6 a tick). At seed 7 every cast is 5 ticks after the one before (ticks 15, 20 ... 125).
Seeds 8 and 9 lose the same 19-21 ticks in both cases at one cow change. The Superheat case reaches Magic 86 on cycle 14
(27,174 XP): seeds 8 and 9 lose 5 ticks before cycle 15, seed 7 none. **Gap:** none for the cycle.

**Claim:** a level-up dialog costs up to one 5-tick cycle. **Conditions:** the dialog blocks the next Curse until the
worker closes it, and `runNpcMagic` closes it only when the next loop starts. **Evidence:** the same case at Magic 66 and
Smithing 15 (local lockstep, seed 7): 233 ticks for the 23 cycles, with about 18 Smithing and 5 Magic level-ups; the
engine actions file shows `modal=2` 2 ticks after each Superheat and the blocked Curse (`access=false`) until two
`ResumePauseButton` messages. **Gap:** a worker that closes the dialog on the tick it opens is not measured.

**Claim:** splash-superheat in place of `magic-curse-99` and part of `smith-iron-furnace` saves at most 6,348 ticks, 31.3
ticks a nature rune, and the cheapest strict nature rune costs 206 ticks, so no strict row uses it. **Conditions:** the
realistic planner rows on master `7fa47bd9bb`: `magic-curse-99` trains 415,669 Magic XP in 10,982 ticks after its setup
(19.15 ticks a Curse with its own body and water runes, 573 Curses); `smith-iron-furnace` gives 36.96 Smithing XP a
tick. With 2,050 Magic XP a cycle the same XP is 203 cycles: 203 nature runes, 812 fire runes and 203 iron ores. Each
cycle adds an ore mined (6.382 ticks), an anvil bar (1.736) and a bank trip for each 24 ores (20 ticks, an estimate).
Saved: 5,283 ticks of Curse and 5,143 of furnace (190,313 Smithing XP). Lost: 644 ticks of Mining (the furnace mines 2
ores a bar; 275.5 Mining XP a tick at the zoo) and 3,434 of Runecraft (370 fewer Curses craft 66,578 less side
Runecraft XP; `rc-fire-yanille` 19.4 a tick). The fire runes count as free, the best case: `rc-fire-yanille` crafts them
for its own XP. **Evidence:** the row figures above. Nature sources: the Magic Guild shelf holds 0 nature
runes (`.practice/live/shop-shelves/magic_guild.json`, item 561), and research/smith-magic-strict.md 'Own runes' keeps
every strict row off shop runes; blue dragons drop 0.586 nature runes a kill (`knowledge/drops.json`), and
`ranged-dragons` kills one each 217.4 ticks bank to bank (6,088 ticks for 28 kills), so 371 ticks a rune and 75,321
ticks for 203; a nature talisman costs about 41,700 ticks (research/smith-magic-strict.md), 206 ticks a rune before any
crafting. The Kalphite Queen drops 8.2 a kill and would need under 256 ticks a kill with travel and banking (not measured). **Gap:**
the nature runes that rows in the plan already drop (about 25 from `ranged-dragons`, 14 from `fire-talisman`'s dark
wizards, 10 from `body-talisman`'s giants) would save at most 1,534 ticks; the fence worker `runSplash` has no Superheat
step and banks every item that is not a Curse rune, and no row loots these drops.

### 18.2 Movement, banking and timing

| Method | Verdict | Evidence | Gain | Use in the strict Ironman plan |
|---|---|---|---|---|
| Banker instead of booth | code: works | The banker's Bank option is `apnpc3` with range 2 and opens the bank at once (`c/interface_bank/scripts/banker.rs2:14-19`). A booth is a loc op, which waits for a tick with 0 steps (`bank_booth.rs2:1-6`, `Player.ts:1408`) | 1 tick or more a bank trip, and 2 fewer tiles | Every banked row. The bank still accepts the first deposit only on the next tick |
| Talk-to that opens no page | code: send it again | The client sends nothing for an NPC with no route (`cant_reach`), and `converseDialogue` with no page open only waits out its deadline (`scripts/generated/quest-lib.ts` converseDialogue). The grand-tree `talkOnce` sends Talk-to again every 2 ticks after a refused send and every 20 ticks with no page (`scripts/generated/quest-grandtree.ts` talkOnce, TALK_PAGE_TICKS) | Strict run 47522800480: 220 idle ticks at 2465,3493 before the first Narnode page on seeds 7, 8 and 9 (20 + a converse of 200) | Up to 220 ticks a talk | `grand-tree` (King Narnode wanders out of reach) |
| Kill the guard that boxes the temple rope landing | practice: works | The rope from the fire room lands on a random tile within 2 of the trapdoor (`mm_temple.rs2:28`). The trapdoor guards are 2x2 with `blockwalk=all` (`quest_mm.npc` mm_religious_trapdoor_guard). They hunt and fight only a player with no greegree worn (`quest_mm.hunt` aa_aggressive_melee `check_invcat=worn,mm_greegree,<1`; `aa_monkey_guard.rs2` mm_religious_guard_attack), and the greegree comes later, from Zooknock. A guard in combat stays beside the player, so single steps do not pass. `templeGuardToClear` (`packages/workers/src/quest/mm-helpers.ts`) names the guard whose death opens the floor, the east corridor (2807,2782 to 2808,2781) or the ladder, and `quest-mm.ts` kills it (130 hitpoints, respawnrate 25) only when no way is open | Before: ironman-plan-stages run 47609559438 seed 7 landed at 2807,2787, took about 430 ticks of steps with no move, then `RESULT fail temple out`. After: run 47612542997 seed 7 attacked the guard 23 times and left by the ladder. Run 47626697640 seeds 7 and 8 took 4,406 and 4,372 monkey-madness ticks (master run 47617855726: 4,426 and 4,373) | A failed seed becomes a pass | `monkey-madness` with fewer than 2 law runes (no Varrock Teleport way out) |
| Loc op on the arrival tick | **no** | A loc op runs only on a tick with 0 steps (`Player.ts:1387, 1408`); NPC ops and ap triggers fire while moving (`:1286, 1300`) | — | Count 1 tick after each walk to a rock, tree, door or booth |
| Gather loc with no route | code: skip it | `bot.interactLoc` returns `cant_reach` after two door retries and sends no mine op (`vendor/rs-sdk/sdk/actions.ts:4103-4108`); `nearbyLocs` marks such a loc `reachable: false`. The sweep mine step skips the cluster on either sign (`packages/core/src/gather/execute.ts:79-95, 487`) | Route impact of the skip: dragon-slayer 4148→3750, 4065→3668, 4039→3741 ticks (seeds 7/8/9) | 283-511 ticks a route | The dragon-slayer sweep passes the Rellekka clay rocks (2680,3707), which have no route |
| Item use while walking | code: works | Item ops keep the walk queue (`Player.ts:1085-1089`; `OpHeldHandler.ts:54-58`) | 0 extra ticks | Fletch, string or mix on the way |
| Run energy | code | Drain each tick with 2 or more steps: 67 + 67 x weight (kg, 0-64) / 64, out of 10,000. Restore each tick with fewer than 2 steps: floor(Agility / 6) + 8. No change while delayed (`Player.ts:813-839`) | At Agility 99, +24 a tick | Weight matters on long walks |
| Logout and relog | code | Logout needs access and is blocked for 16 ticks after combat (`c/login_logout/logout.rs2:13, 27-28`). Login restarts the regen and boost timers at 100 ticks (`login.rs2:35-38`) | — | Wait logged out for respawns and restocks (section 14) |
| Bullroarer (Legends' Quest) | code: works | It sets `%action_delay = map_clock` when the timer is 8 or more ticks old (`c/quests/quest_legends/scripts/bullroarer.rs2:2-7`). A rock, tree or spot click in the same tick rolls at once | 2-3 ticks after each pause of 8 or more ticks | Rows after `legends-quest` |
| Agility obstacle queued during the last one | **no** | Force walk is `p_delay(0)` a tile (`c/skill_agility/scripts/agility.rs2:36-41`); clicks while delayed are dropped | Click on the tick the obstacle ends | — |
| Pickpocket fail and stalls | code | A failed pickpocket blocks for about 11 ticks: two `p_delay(0)` and a stun of 8, or 10 for a Hero (`c/skill_thieving/scripts/thieving.rs2:34-50`, `pickpocket.dbrow:145`). Stalls take 2 ticks standing still, 3 after a step (`thieving.rs2:61, 70`) | — | `thieve-knights` (relog clears the stun, section 14) |
| Walk planning time | code and measured | A route search runs off the game thread and the lockstep engine holds the tick until it ends (`packages/core/src/inprocess/lockstep.ts` routeMs and ROUTE_HOLD_MS; the bench sets `SIM_ACK_MS` 190,000 in `scripts/measure/aio-practice-bench.ts`). In strict run 47501291522 searches of 15.0 s (waterfall), 13.6 s (imp-catcher) and 31.8 s (smith-15-unlock) left no idle stretch at their start tiles: the longest idle in smith-15-unlock is 5 ticks. On the live server the world ticks every 600 ms during a search: 15 to 32 s is 25 to 53 playtime ticks | bench: 0 ticks. Live: 1 tick each 0.6 s of search | Warm the leg store (`tools/route-prewarm.ts`) on the walks of the route before a live run. Hosted route-chain jobs miss `route-caches-v3-Linux-` because only the `preparation-practice` job saves it; a restored cache cuts wall time only, not ticks |
| Runecraft | code | Runes and XP come on the click tick, then `p_delay(3)` (`c/skill_runecraft/scripts/runecraft.rs2:80-99`): no teleport in the same tick | next input 5 ticks later | `rc-fire-yanille` |

### 18.3 More 2-tick setters and spots

- Leather (needle), glassblowing and pottery set `%action_delay = map_clock + 2` when it is in the past, the same as the
  knife (`leather.rs2:140`, `glass.rs2:88`, `pottery.rs2:84`).
- Slimy eel and lava eel spots have the `= map_clock` roll branch (`fishing_spots/slimeyfish.rs2:26-44`,
  `lavafish.rs2:65-67`), so delayed-click 3-tick works there. The lava eel NPC option fires without a 0-step tick
  (`lavafish.rs2:6-28`).
- Darts on Accurate give the same 1-tick flinch as a rapid shortbow (attack rate 3, `darts.obj:24`;
  `auto_retaliate.rs2:13-22`).

### 18.4 Web methods that do not apply

- 2-tick cooking: cooking is `p_delay(1)` for every item (`c/skill_cooking/scripts/cooking.rs2:172`), 3 ticks.
- An alt that holds a wandering NPC, and helper trades: a strict account uses no second account.
- Hunter, Barbarian fishing, teaks, guam tar, POH altars and the granite maul: not in this content.

**Gap:** every row above is a code read. None is measured on practice or live, except where an earlier section says
measured. The cycle counts assume each input arrives on the first tick the server accepts it.

## 19. Strict Ironman plan: candidates by row

Each candidate below has a code or run check. Status: **in plan** (a planner row or worker uses it), **bench** (code
check passed, no measurement yet), **reject** (with the reason). Paths under `c/` are
`vendor/rs-sdk/server/content/scripts`.

### 19.1 In plan

| Row | Change | Evidence | Gain |
|---|---|---|---|
| knight-coins, thieve-knights, fm-30-unlock | A knight coin stint before Monkey Madness; Thieving 99 and Firemaking 30 after it. Only Monkey Madness's 1,900 coins kept Thieving 99 in front | Planner: Hitpoints 99 at 25,914 ticks against 28,351, rank #19 against #20 (realistic). Knight pick: 50 coins, 2,107.5 XP, success 50-240 of 256 (`pickpocket.dbrow:85-90`), about 5.5 coins a tick at Thieving 55 | Rank sum -1. Thieving 99 lands about 7,300 ticks later, outside the top 21 either way |
| cooks-assistant | First, from the starter pack's bucket and pot in Lumbridge | ironman-strict 01-cook from a new account, 396/401/394 ticks (run 47055962928) | 7,029 board-ticks, 375 ticks on Overall |
| watchtower | After ranged-dragons, without its own dusty key leg: ranged-dragons' setup fetches the key | Both rows priced the 342-371-tick leg | 342-363 ticks |
| fm-30-unlock | The rate leaves out the walk from Taverley, which the planner adds as travel | The first idle at the first Draynor tree is at segment tick 166 (route run 47649465693 seed 7) | About 160 ticks; 3,492 board-ticks |
| dragon-slayer-nails | One Make 5 or Make 10 click in place of one bar a click | A use-on-anvil sent in the 3-tick delay after a bar (`smithing.rs2` smithing_anvil `p_delay(1)`, `p_delay(2)`) is dropped: idle 13 ticks in every 16 (route run 47649465693) | About 70 ticks a seed (to be measured) |
| pickaxe-upgrade, mine-zoo-iron, smith-iron-furnace | No steel pickaxe row and no adamant pickaxe buy: the knife reset makes any pickaxe mine at the rune rate. The rune pickaxe stays for essence, where the knife and log take 2 pack slots | `mining.rs2:76-79, 200-204`. Measured (hosted run 47657537329): zoo iron bronze 240/243/243 against rune 241/239/239 ticks for 75 ore; an essence trip with bronze and the knife 4.885 against rune 4.619 ticks an essence | 2,520 board-ticks, 210 ticks on Overall, 3,700 coins |
| wc-3t-draynor, fm-willows | Burn the willows beside the trees until Firemaking 99, then bank 145 for Fletching (`WC_BURN_TARGET=99`, `WC_BANK_LOGS=145`); fm-willows has nothing left to do | Hosted run 47658548042, 100 willows, 75 burnt: 1,096/1,241/1,163 ticks against 1,241/1,298/1,290 for chop, bank and burn apart. The row prices the chop plus the burn less 853 (floor) and 335 (realistic) ticks for 441 willows | Planner: 2,297,394 board-ticks against 2,300,778 realistic, 2,095,737 against 2,106,978 floor; rank sum unchanged |
| mine-zoo-iron | Fourth, after Doric's Quest and Plague City: their quest XP gives the Mining 64 the row needs, and the knife is the only kit (`scripts/route/zoo-iron.ts`) | extra:zoo-iron-route-66, local: Mining 64 to 66 in 117 ticks with the kit from the Ardougne south bank | Mining 99 at tick 9,525 (#11) against 88,189: Plague City's 374 shop coins (route run 47666795723) wait for Fight Arena's 1,000. Realistic rank sum 421 for the whole pass, against 422 before it |
| imp-catcher | The loop of the 4 spawns nearest the seven-imp cluster east of Ardougne (`STRICT_IMP_MODE=loop STRICT_IMP_CAMP=2625,3217`), not the three imps south-west of Falador; the quest sweep's boats take the beads east (60 coins) | Route ironman-board-order 08-imp-catcher (hosted run 47664972518, Strength 83): 2,384/3,410/3,150 ticks in 86/129/103 kills, 23-26 ticks a kill, against 2,550/4,520/2,313 at Falador on the same base (run 47664140170) and 41 ticks a kill there. The bead drops are random (about 53 kills expected), so the kill count sets the row: the camp bench at Strength 99 (extra:imp-catcher-ardougne-east, hosted run 47664001249) took 1,397/1,726/1,124 ticks in 37/53/37 kills. Loop-mode camp cases (hosted runs 47662817994 and 47663269250): Ardougne east 23 ticks a kill, Ardougne south 26, Falador 74 | Planner, row at the route price (floor 2,384, realistic 3,410): Attack 99 at tick 12,257 (#19, 13,299 for #21) in the rank-sum-421 plan |
| herb-druids | `herblore-druids.ts`: non-blocking `runFastDruidRoomLoop` with `createPvmPrayerFlicker` (`1t`) + `weaveCooldownTick`, `trySingleTickBankTurnaround` + 5/tick identify/brew, `chooseTeleportSpellForLeg` (`watchtower`, `falador` with `1383` Staff of water, `camelot`, `varrock`), `pickBestMeleeWeapon` (`3097` behind 1h weapons) + one-time Varrock `Adamant sword`/`Staff of water` buy, `< 15,000` XP guard on Hill Giant/Unicorn secondaries, and `< 45,000` XP Wizards' Guild vials cutoff | `67-herb-druids` 3-seed local lockstep (`66-magic-curse-99.sav`, `PRAYER_GUARD protectableTaken=0`, `eats=0`): `24,064` (`s7`), `21,867` (`s8`), `22,118` (`s9`) against `31,088` (`s7`), `29,548` (`s8`), `32,050` (`s9`) hosted `48004685467` baseline | `-24,637` ticks across 3 seeds (`-8,212.3` ticks a seed) |

Re-priced from estimates to the sum of kit runs (lower bounds; a strict run takes 1.3-2.5 times a kit run):
`qp-frem-ikov-misc` 5,774 floor (3,450 realistic before), `qp-mid-skilling` 6,078 floor with Tai Bwo Wannai Trio and
the Barcrawl, which it left out. `tourist-trap` costs 595 coins at Shantay (route run 47649465693, 17-tourist-trap
`QUEST_SWEEP_SHOP_PLAN`).

### 19.2 Bench

| Row | Candidate | Code check | Estimate |
|---|---|---|---|
| monkey-madness | Pick the jail lock when the patrol guard's route keeps 2 tiles off the exit path, not on the box test; start an aunt talk only when her time away covers the dialogue | Jail waits 140-266 ticks a seed at (2771,2794) (`mm-helpers.ts` canPickJailDoor; guard route `mm_jail.rs2:181-230`); the aunt pulls the bot out mid-talk at (2746,2800) (`mm_monkeys_aunt.rs2:5-30`) | 120-230 ticks a seed; Hitpoints #18 or #17 |
| magic-curse-99, herb-druids | herb-druids first, then Camelot Teleport casts on the druids' law runes (Magic 45, 5 air + 1 law, 1,387.5 XP, 4 ticks a cast) | `magic_spells.dbrow:91-96` | About 1,650 ticks net; the druid law count is not measured |
| smith-iron-furnace | Steel bars (1,375 XP a bar with smelt) in place of iron | `smelting.struct:30-41`, `smithing.struct:23-26`; coal 16-100/256, respawn 100 | About 1,400 ticks, wide range |
| craft-flax | Entrana bankless glass loop: seaweed to soda ash, sand, molten glass, orbs, drop | Sand fill instant (`glass.rs2:11-20`), smelt instant (`:43-53`), blow 2-tick queue (`:90`); 12 seaweed spawns on Entrana (`maps/m43_52.jm2:4733-4744`) | Up to about 145 XP a tick against 40.1; the walker has no Entrana boat leg |
| herb-druids | Wizards' Guild vial spawns beside the Yanille bank | `maps/m40_48.jm2:9386-9387`, 2 vials per 100 ticks; water fill `p_delay(0)` (`water_sources.rs2:84`) | Lifts the vial limit of the druid drops (about 223 ticks a vial) |
| water-talisman, fire-talisman | Both talismans from the dark wizards (each 2/128) | `dark_wizard.rs2:70,142` | About 170 ticks |

### 19.3 Reject

- A direct booth open for cook-catherby: `openBankFast` (`bank-artisan/cooking.ts:359-377`) clicks the Catherby booth
  from where the account stands and waits for the bank, which is what `openBankBoothDirect` does. No ticks to gain.
- Adamant axe for wc-3t-draynor: it chops 1.44-1.59 times as fast as steel (Woodcutting 90-95: adamant 690/765/684
  ticks, steel 1,086/1,198/1,102, run 47658371883) and the furnace detour takes 517-553 ticks (run 47657777378), but its
  Mining 70 and Smithing 71 gates move the row from tick 19,849 to 35,970 in the realistic order: 2,302,086 board-ticks
  against 2,297,394 with the burn loop. Floor gains (2,072,143 against 2,095,737). A kit-from-bank route step for it
  made the axe in 642 ticks (local bench, one seed).
- Body altar for Runecraft 99: 18.9-19.35 XP a tick against fire's 19.42-19.75 (runecraft-ladder.md), net 0.
- A faster essence swing: essence never fails, and 3 ticks a swing is the floor with or without the knife.
- Gnome troopers for the last Attack XP: Attack #11, but Hitpoints falls to #21.
- Defence and Strength to #21: Defence needs Dragon Slayer and Monkey Madness by 25,876 ticks; the earliest Strength
  chain ends after 14,000.
- Grand Tree teleport from early law runes: the only strict laws are the druids' at herb-druids.
- Glory from the fire altar: dragonstone comes only from the rare drop table or the crystal chest.
- Delayed-click cage and harpoon fishing: 137-191 XP a tick, below fly fishing's 227.
- Flinch 2-tick woodcutting: one attacker gives 53-59 XP a tick against the knife's 62-64.
- Oak in place of willow: Firemaking and Fletching need the 586 willows.
- `al-kharid-iron` top-up for `smith-iron-furnace`: `17,491` ticks on `s7` against `16,723` baseline (`+768` ticks) from the 286-tile Al Kharid bank-to-mine round trip vs `varrock-east-iron`.
- Pickaxe / `clutter >= 1` early banking in `wc-3t-draynor` (`scripts/generated/woodcutting.ts`): `7,394` ticks on `s7` against `7,348` baseline (`+46` ticks) from an extra Step 3b bank stop without reducing willow trips.
- Magic shortbow Longrange range-9 fallback and `sharks=0` on `ranged-dragons`: Longrange 4-tick shots and style-switch `clickComponent` holds fail `s7` at trip 2 (`camp death not observed inside budget`); `sharks=0` alone stays at 5 trips and runs out of arrows at 45 kills (`9,808` ticks on `s7`).
- `runEssenceGatherer` `earlyStop` + 1-tick `depositEssence` close on `magic-curse-99`: `11,147` ticks on `s7` against `10,973` baseline (`+174` ticks, `18`-tick stall at `(2592,3091)`).

**Gap:** the 19.2 estimates are code reads. Each needs 3 seeds on a bench or a route before a row uses it.

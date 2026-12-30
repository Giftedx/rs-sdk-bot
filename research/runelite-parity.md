# RuneLite parity for the fleet dashboard

The dashboard (`packages/dashboard`) copies the RuneLite client's look and plugins. Our world is not RuneLite's world. RuneLite serves Old School RuneScape. We watch a fleet of bots on a LostCity 2004scape server (rs-sdk, cache rev 289). This topic records, for each part of the dashboard, the RuneLite source it follows and one of three decisions:

- **copy:** the feature works the same here.
- **adapt:** RuneLite's idea fits, but our data or our world differ.
- **reject:** the feature needs data or game content that this world does not have.

`packages/dashboard/parity.test.ts` fails when a sidebar plugin, a game tab or a HUD part has no row here.

## Method

Use this for every new or changed part.

1. **Find the RuneLite source.** List RuneLite's plugins and settings at the pinned commit:
   `bun packages/dashboard/tools/runelite-features.ts <plugin dir>`. For example, `xptracker hiscore`. Pinned commit: `runelite/runelite@7715a1d26e6cbbfdce7ad266a39c8c3c611211a0` (`RUNELITE_SHA` in the tool). Change the pin only on purpose, and check every row again.
2. **List RuneLite's features.** Use the setting names and the panel labels from step 1.
3. **Check each feature against our world** (the facts below). Ask: is the data in `/api/state`, in a status file, in a fleet-data snapshot, or in the world feed?
4. **Decide copy, adapt or reject** for each feature, with one reason.
5. **Record it** in the table here: the part's id in the first column, the RuneLite source, the decision, and the open gap. Check the license before you copy code (RuneLite is BSD-2-Clause, see `packages/dashboard/RUNELITE-LICENSE.txt`). The sidebar icons are RuneLite's own, listed in `packages/dashboard/client-assets/ATTRIBUTION.txt`.
6. **Run** `bun test ./packages/dashboard/parity.test.ts`.

## Our world (facts the decisions use)

| Fact | Evidence | RuneLite difference |
|---|---|---|
| 20 skills: Attack to Runecraft, with Slayer, and with no Farming, Construction, Hunter or Sailing. The slot between Slayer and Runecraft is unused. | `SKILL_SLOTS` in `packages/dashboard/server/config.ts`; `/api/state` bot `skills` | RuneLite has 24 skills (with Sailing). Skill lists must filter to reported skills (`reported()` in `client-shell.js`). |
| Hiscores: Overall, 20 skills, Quest Points, plus the demo's Equipment, Bank and Runite boards. Each row has rank, level and time. | `SKILL_BOARDS`, `EXTRA` in `server.ts`; `research/boards-special.md` | No bosses, minigames, clue scrolls or ironman endpoints. Our boards rank by time to level, not only by XP. |
| One game world. The fleet runs on three machines (sides: local, cloud, claude-cloud). | `fleet/owners.json`; fleet-data snapshots | RuneLite's world hopper has nothing to hop. Sides are not worlds. |
| A market API with ask, bid, stock and average for each item. There is no Grand Exchange interface or offer slots in our state. | `economy.supplies` in `/api/state` | RuneLite's GE plugin reads offer slots and wiki prices. |
| A world feed: every player's name, position, plane and combat level, and in 3D each player's animations and chat. | `wss://rs-sdk-demo.fly.dev/worldfeed`; `roster` in `server.ts` | RuneLite reads the local client. We see all players on the world feed without run energy, special attack energy or boosts; active prayers come only from local status `progressionContext`. |
| Our bots' status files: skills with XP, HP, inventory, worn items, bank, quests, phase and results. Other sides share levels without XP. | `.practice/status/<name>.json`; `remoteBots` in `fleet-view.ts` | RuneLite sees one player live. We see many players, each from its last snapshot. |
| Spellbook and prayers of 2004: the standard spellbook and the 2004 prayer list. | `client-shell.js` (Prayer and Magic tabs, active prayers when `progressionContext.prayers` is reported) | No Ancient, Lunar or Arceuus books, and no Piety, Rigour or Augury. |

## Parts

### Sidebar plugins

| Part | RuneLite source | Decision | What we use, and why | Open gap |
|---|---|---|---|---|
| `race` | none | adapt | The live Iron Man runs as a speedrun timer: one board clock, 22 splits against the best finished run, the stage against its plan. RuneLite has no multi-board race. The layout follows a splits timer, the chrome is RuneLite's. The owner's page opens on it while a run is in the world. A spectator does not get it. | none |
| `fleet` | `friendlist`, `party` | adapt | Every account on every side, with filters (working, attention, held, side), side sync age and cross-side orders. RuneLite has no fleet. Party is the nearest idea: shared status of a group. A spectator's list has one row for each account, and the watched account's row opens with its combat level, place, goal and last run. | none |
| `xp` | `xptracker` | adapt | XP gained, XP/hr, Rev 289 EHP rates (19 skills) and % EHP per row, session EHP and Skill Calculator EHP hours left, progress to level, time to level, reset, pause, hide maxed skills, and archived session history saved between sessions (browser storage). XP comes from status snapshots, not per drop. | Reject "actions done/left/hr", because no per-action XP is reported. |
| `gear` | `itemstats` (`ItemStatPlugin.java`, `ItemStatConfig.java`), rev 289 `knowledge/gear.json` | adapt | Worn rev 289 equipment combat bonuses, melee/ranged/magic max hit, weapon attack speed, special attack cost (`sa_energy`), and next unlocked combat gear or gathering tool (axe/pickaxe) tier from observed skills, quests, pack and bank stock. Leaves worn slots unknown when `equipmentObserved` is false. | Reject consumable tooltip deltas without active consumable state. |
| `boards` | `hiscore` | adapt | Player view: RuneLite's layout (skill grid, overall, rank on hover) for any player: a fleet account from the snapshot, another player from the player service with combat level, online state and place, worn items and a button to watch them in 3D. Right-click any dot on the map to look that player up. Fleet view: our scoreboard and the best fleet rank on each of the 24 boards as a grid of icon and rank; a spectator's click on a board opens its top 10. Rivals view: each board's top 10 from the demo hiscores, with our accounts marked and who is online now and where, and the Overtake planner: the XP and hours our best account needs to pass the next rows (or, at 99, the time a new account must beat, because board time stops at 99). RuneLite has no fleet or rivals view. | Reject the endpoint selector and the bounty lookup: there are no such boards here. |
| `ge` | `grandexchange` | adapt | Route supplies in one table with the market's buy, sell and stock, and an Ours column from the fleet's banks for the owner. An unidentified herb is named by its item id. Our market has no offer slots. | Show our bots' open market offers once a status file reports them. Reject GE limits and the limit timer: no data. |
| `world` | `playerindicators` | adapt | The player lookup is in `boards`. Our spots: other players within 10 tiles of each tile or named resource our bots claim (fleet-data `claims`). Bot farms: three or more online players with one name pattern (a numbered series, or random names with the same first two characters and length), and how many stand at our spots. Online count. The local server reads the hiscores; the hosted page has the lookups the server keeps (each board's 10 rivals and the players at our spots), because the demo hiscores send no CORS header. In 3D, Follow points the camera at any online player; picking one of our accounts returns it. Each skill's tooltip gives our best level and account, and a level where the player is ahead of every fleet account is red. Online players also show their worn items, read from their appearance block in the world feed with the lookup (`appearance.ts`; item names from the pinned server's obj configs). | none |
| `stock` | `bank` (bank value), `loottracker` | adapt | Every bank or one bank, Transfers (flow between fleet accounts), and an operator-only Supply bill calculator tracking fleet helper bank, pack and worn fulfillment against route supplies with batch scaling (Main excluded; redacted from spectators). Search refreshes the matching value and rows together. Sort by quantity, stack value or name; show more reaches every match. Totals cover all matches, including rows beyond the visible batch. Values use the vault's 7-day market average after 3 trades, else the shop price; unpriced items stay explicit. The bank window shows matching / total slots and distinguishes missing, empty and filtered stock. RuneLite's loot tracker counts NPC drops; we have no drop events. | none |
| `account` | `account`, `info` | adapt | The owner's plugin; a spectator gets these facts in the open Fleet row. One account: status, HP, combat, total, its Overall board time and rank (the playtime when it reached the total the board shows), bank coins, assignment, why it stopped, commands, linked jobs. | none |
| `activity` | `chathistory`, `loottracker` (history list) | adapt | The owner's plugin; a spectator sees an account's last run in the open Fleet row. Finished and stopped game runs, live or practice, as readable lines with repeats folded. | none |
| `info` | `info` | adapt | What the page is and how often each part gets new data, the keys and the pointer actions (the Fleet wall's too), the marks as the minimap draws them, and each source with its licence. RuneLite's panel gives the client version and links. | Reject the RuneLite account and version rows: no client login or build here. |
| `operations` | none | own | The Command centre: clickable KPIs, active vs unused bot slots, RAM headroom, fast-fail loop alerts and side controller lease freshness. RuneLite has no fleet. | none |
| `jobs` | none | own | The coordinator queue. | none |
| `dispatch` | none | own | The Jobs desk: job form and script list. | none |
| `goals` | none | own | The plan's lanes, with blockers and next actions. | none |
| `prs` | none | own | Pull requests by agent. | none |
| `machine` | none | own | Bots running against the cap (with unused slots), RAM headroom, fast-fail loop alerts, controller leases, CPU and processes. | none |
| `manager` | `config` | copy | The plugin list with switches and search, notifications and sidebar width, opened by the wrench at the foot of the rail as in RuneLite. | none |
| `raw` | `devtools` | adapt | The selected account's observed record as JSON. It is in the ⋮ menu, not the rail. | none |

### Game tabs

| Part | RuneLite source | Decision | What we use, and why | Open gap |
|---|---|---|---|---|
| `skills` | game Skills tab, `virtuallevels`, `combatlevel` | adapt | Reported skills only, with level and XP tooltips (XP, next level, remaining). Cloud accounts show levels only. The combat level line gives the levels each style needs for the next combat level; the 2004 formula matches the world feed's combat levels. | Reject virtual levels above 99: the boards stop at 99. |
| `quests` | `questlist` | adapt | The account's quest states, colour-coded, with a detail view, the snapshot age, a filter (done, started, to do) and search. | none |
| `inventory` | game Inventory tab, `itemprices` | adapt | The 28 slots from the snapshot, with item options. Hover shows the server's item value (the vault's: 7-day market average after 3 trades, else the shop price), and the market's buy and sell for route supplies. | Reject the high alchemy value: no alchemy data is checked for this world. |
| `equipment` | game Worn Equipment tab | adapt | The doll by slot. Cloud snapshots have no slot numbers, so those show as a list. | none |
| `prayer` | game Prayer tab, `prayer` | adapt | The 15 rev 289 prayers (Thick Skin through Protect from Melee), dimmed below the account's Prayer level, active prayers highlighted when `progressionContext.prayers` is reported, with points, worn Prayer bonus and Protect duration. | Active prayer highlights stay off when `progressionContext.prayers` is absent. |
| `magic` | game Magic tab | adapt | All 52 standard rev 289 spells (`spellbook.json` combat and teleports plus Confuse, Weaken, Curse, Vulnerability, Enfeeble, Stun, Bind, Crumble Undead, Enchant Lvl-1..5 Jewelry, Charge Water/Earth/Fire/Air Orb, alchemy, Superheat Item, Bones to Bananas, Telekinetic Grab and Charge), rendering `spell-*.png` and `magicon.png` / `magicon2.png` sprites for Fire Wave, Charge Air Orb, Vulnerability, Enfeeble, Stun and Entangle, dimmed when Magic level, required staff, carried runes or unpowered orbs are short, with cast counts on hover. | none |
| `friends` | `friendlist` | adapt | The fleet as a friends list: online accounts show their side (RuneLite shows the world). Click to follow. | none |
| `settings` | game Settings tab, `stretchedmode` | adapt | Display mode, render quality, chat and places buttons. | none |
| `logout` | game Logout tab | adapt | Signs the owner out of the hosted page. It never logs a bot out. | none |

### HUD and game view

| Part | RuneLite source | Decision | What we use, and why | Open gap |
|---|---|---|---|---|
| `orbs` | status orbs, `regenmeter` | adapt | HP, Prayer and Run energy orbs from the snapshot, on the game's orb art, in an arc down the left of the minimap: the ball is as high as the value, and the number is on a plate. An orb with no reported value is not drawn; the Run orb is in the owner's view only. | Reject the special attack orb: not reported. Reject the regen meter: no regen timer. |
| `xp-drops` | `xpdrop` | copy | Skill icon and XP gained, rising under the XP button. | Reject prayer-coloured drops: no active prayer state. |
| `xp-globes` | `xpglobes` | copy | A progress ring per recently trained skill, with XP left and the goal skill's XP/hr in the tooltip. | none |
| `minimap` | `minimap` | adapt | One minimap for 2D and 3D: map art around the followed account (in 3D free camera, around the 3D camera). It floats over the view as RuneLite's does. The frame is the 2004 game's own art, cut free of its stone wall: the two carved dragons round the map, and the compass in a stone ring. Dots have the shape of the game's map dot: fleet bots are green (bright when playing), other players from the world feed are white, blue for a ranked rival or grey for a bot farm account. The wheel zooms from 2 to 8 pixels a tile, and the pointer names the tile and the players under it. In 3D it turns with the camera's yaw like RuneLite's, and the compass turns the camera north; in 2D it faces north and a click moves the camera there. The rs-world viewer's own minimap is hidden. | none |
| `places` | `worldmap` (destinations) | adapt | A place list (Go, Locate) for the camera; in 3D it also opens the viewer's world map of every player. | Reject fairy rings, teleports and the other OSRS map layers. |
| `overlay` | overlay panels (`xptracker` on-screen box) | adapt | The followed account's status, goal, phase, XP/hr and session; for another player the 3D camera follows, their roster state, combat, Overall rank and worn items from the lookup; in free camera, fleet totals. | none |
| `infoboxes` | `timersandbuffs`, `boosts`, infobox manager | adapt | One box per playing bot (trained skill, session), or the followed account's session, goal time, live-tile nearby player count, Wilderness attack-threat count and boosted or drained skills (current level against base level; Hitpoints and Prayer are the orbs). | Reject buff timers: no buff state. |
| `chat` | game chat, `timestamp`, `chatcommands`, `chatnotifications` | adapt | Fleet events and results as game messages, timestamps, level-up and death messages, RuneLite's `!lvl <skill>`, `!total`, `!qp` and `!cmb` for the followed account (level and demo hiscore rank), and `::` commands that control the fleet. | Reject `!kc`, `!pb`, `!gc` and the other kill-count and minigame commands: no such data. |
| `idle` | `idlenotifier` | adapt | "is now idle" after 3 idle snapshots of the followed account, and a low-hitpoints message at a quarter of the maximum. | Reject energy, oxygen and special attack thresholds. |
| `notify` | RuneLite notifier | copy | Desktop notifications for level-ups, deaths and idling, behind a Configuration switch. | none |
| `bank-window` | game bank, `bank` | adapt | The bank of the followed account in the game's bank frame, with the bank value (the server's item value (the vault's: 7-day market average after 3 trades, else the shop price)) and item values on hover. | none |
| `context-menu` | `menuentryswapper`, `examine` | adapt | Item options (Use, Wield/Wear/Eat/Drink, Drop, Examine) and map-dot options (Follow, Account, XP Tracker, Pause, Examine). They act on the dashboard, not the game. Item Examine gives the game's examine text (the pinned server's obj configs) and the price line of RuneLite's examine plugin, at the vault's item value. | Reject the high alchemy value: no alchemy data is checked for this world. |
| `opponent` | `opponentinfo` | adapt | In the 3D view, the followed player's target once it has taken a hit: the name and combat level (`client-assets/npc-names.json`, from the pinned server's npc configs) or the player's name, and exact hitpoints from the world feed's hitmarks (RuneLite only has a health ratio). It stays 5 seconds after combat ends. | Reject the 2D map: it has no detail feed, so no hitmarks. |
| `name-tags` | `playerindicators`, `tileindicators` | adapt | Name tags for fleet bots and a tile under the followed account on the 2D map. Other players on the ground floor are small grey dots; right-click one to look it up. | none |
| `3d` | none (the rs-world viewer) | own | The rs-world viewer (branch `fleet-v2` build) with the live world feed. | none |
| `wall` | none | own | Fleet wall: up to 16 of our accounts in the world, each in its own 3D view, tiled in four layouts. Drag a title strip to swap two views, pin a view in its place, and drag a gap to size the rows, the columns, the main view or the focus strip. The pins and the sizes stay in the browser. The keys are in `info`. | none |
| `screens` | `loginscreen` | adapt | The game's loading and connection-lost screens, driven by the state stream. | none |
| `pvp-hud` | `combatlevel` (`Show level range in wilderness`), `timersandbuffs` (`Freeze timer`, `Teleblock timer`, `Antifire timer`, `Antipoison/venom timers`, `Pickpocket stun timer`), `prayer` (`Overhead indicator`), game combat interface (`sa_energy`) | adapt | 2004 Wilderness skull level and attackable combat bracket, 2004 multiway crossed-swords badge (`multiway.json`), 2004 `sa_energy` bar, active overhead protection prayer icon, and freeze/stun/immunity chips from reported status or tick timeline (explicit `n/r` fallback when `sa_energy` or spell timers are omitted). | Live `sa_energy` percent and spell/potion cooldown ticks await bot status emission. |
| `title-diag` | none | own | Operator titlebar strip showing active/cap and unused bot slots, RAM headroom, fast-fail loop alerts and stale cloud-side leases. | none |
| `wild-overlay` | `worldmap` (wilderness lines) | adapt | Rev 289 Wilderness danger-level boundary bands (`Lvl 1-20` standard tele, `Lvl 21-30` glory, `Lvl 31+` deep wild), six rev 289 Wilderness hotspot markers (Wilderness Edge, Chaos Temple, Green Dragons, Lava Maze, Rogue's Castle, Mage Bank / Arena), and bot destination/pathing vectors on the 2D map, minimap, 3D overlay and World panel with Main-account privacy preserved. | none |

## Not used

| RuneLite plugin | Reason |
|---|---|
| `worldhopper` | One world. Fleet sides are shown in Fleet. |
| `music` | No region or audio data in the state. |
| `statusbars` | A copy of the HP and Prayer orbs. |
| `spellbook`, `attackstyles` | No spell filter or standalone attack-style warning UI (`combatStyle` sits in `progressionContext`). |
| `loottracker` (NPC drops) | No drop events. Fleet transfers are in Supply ledger. |
| `poison`, `specialcounter` | No DPS special drain counter; 2004 `sa_energy` bar and freeze/stun/antipoison indicators sit in `pvp-hud`. |
| Boss, raid and minigame plugins (`raids`, `corp`, `zalcano`, `wintertodt`, `tithefarm` and others) | That content is not in the game. Barrows is in the game (`scripts/minigames/game_barrows`), but this page has no view of its brothers, doors and chest potential. |
| `slayer` | The world has Slayer. The stage card of the race page shows the task of a live Iron Man run: the kills left, its ticks against the usual pace, the other players and the food (`nowLine` in `race.js`). Gap: the other bots show no task. |
| `herbiboars`, `hunter`, `poh` | Skills or content not in a 2004 world. |
| `screenshot`, `discord`, `twitch`, `gpu` settings | Client features; the page is a viewer, not the game client. |

## Rejected

RuneLite features the page does not take, each with the reason.

| Feature | RuneLite source | Reason |
|---|---|---|
| Inventory viewer overlay | `inventoryviewer/InventoryViewerOverlay.java` | The Inventory side tab shows the same grid in the same view. A second grid is a repeat. |
| Report button clock | `reportbutton/ReportButtonConfig.java` | The session time is in the overlay box and in an infobox. Each chat line has its time. A clock adds no fact. |

## Candidates

RuneLite features the page lacks and can build from the public state. Each claim: the RuneLite source read at the pinned commit; the data the page holds; the gap.

| Feature | RuneLite source | Data in the public state | Gap |
|---|---|---|---|
| DPS counter | `dpscounter/DpsOverlay.java`, `DpsConfig.java` | The world feed in the 3D viewer (`playerHp`, npc hp per tick), not the public state | Needs a message from the viewer wrapper; counts every attacker's damage on the target. |

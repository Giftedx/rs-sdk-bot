// Travel the route search can use besides walking, ladders and stairs: NPC boats, gliders, carts and tolls
// (knowledge/npc-travel.json), teleports by spell, jewellery, lever and spirit tree (knowledge/teleports.json), and
// agility shortcuts and passages (knowledge/shortcuts.json), and the exit portals of pockets with several landings
// (pocketExitTravel).
// Each edge says what the account needs (coins, quest stages, skills, runes, items held or worn) and how the
// walker runs it. Left out: Entrana boats (no weapon or armour may be carried), moves into the Wilderness (except
// the chaos altar exit and the Entrana dungeon magic door, the only ways out of their pockets), jails and random-tile
// teleports (the wizards' teleports into the essence mine), runecraft ruins; shortcuts with a failure roll (a
// fall hurts a low-level account), a use-item, a first step (via) or a held-item check. The river log
// (RIVER_LOG_TRAVEL) and the Trollheim rocks (ROLLED_QUEST_PASSAGES) have a failure roll and are in, with the
// damage of a fall.
import { readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { isFreeQuestEdge } from '../../knowledge/src/free-quest';
import { writeAtomicFile } from './atomic-file';
import { wildernessLevel } from './danger';
import type { Account, Tile } from './world-types';

const repoRoot = resolve(import.meta.dir, '..', '..', '..');
const content = join(repoRoot, 'vendor', 'rs-sdk', 'server', 'content');

export type TravelNeed =
    | { varp: string; op: string; value: number }
    | { skill: string; level: number }
    | { held: string; count: number; orWorn?: boolean } // item debugname held in the pack (or worn when orWorn)
    | { worn: string };
export type TravelRun =
    // npcId: the config id. Two NPCs can share a name across a fence (borderguard1 925 and borderguard2 926 are both
    // "Border Guard", one tile apart on the two sides of the Al Kharid toll gate).
    | { how: 'npc'; npc: string; npcId?: number; op: number; options: string[]; deck?: boolean; button?: { component: string } }
    | { how: 'spell'; component: string }
    | { how: 'rub'; items: string[]; option: string | null; op?: number }
    // unlisted: the state's loc list never shows this loc, so the walker sends the op by id and tile.
    // open: closed loc that changes into `loc` when operated first (e.g. pipeastsidetrapdoor -> pipeastsidetrapdoor_open).
    | { how: 'loc'; loc: string; op: number; option: string | null; id?: number; at?: Tile; unlisted?: true; open?: { loc: string; id: number; op: number } }
    | { how: 'gate'; loc: string; action: string; at: Tile; choices: string[] };
export interface Travel {
    id: string; kind: string; name: string;
    from: Tile | null;                   // null: from anywhere outside the Wilderness
    to: Tile;                            // where the player stands after it, on the ground
    slips?: Tile[];                      // exact tiles a failed Agility roll ends on, on the far side of the crossing
    slipDamage?: { percent: number; plus: number }; // a slip deals floor(current hitpoints * percent / 100) + plus
    // Other tiles the edge can end on: the server picks one by a state the client does not see (the essence mine
    // exit by the wizard who sent the player in) or at random (the chaos altar exit). A walk that lands on one of
    // these is planned again from there.
    lands?: Tile[];
    coins: number;                       // coins the account must hold
    needs: TravelNeed[];
    runes: { item: string; count: number }[];
    run: TravelRun;
    cost: number;                        // estimate in ticks
}

// The river log east of Tai Bwo Wannai (zq_logbalance 2332, skill_agility/scripts/shortcuts.rs2:49-95) joins the
// jungle east of the river (the Karamja shipyard side) to the land west of it. From the tile next to the log the
// player moves 2 + 2 tiles across on level 0; the shortcuts.json rows say the same, but shortcutTravel skips them for
// their failure roll. A failed roll washes the player to $fail_end_coord on the far bank, never back, for
// floor(hitpoints * 6 / 100) + 1 damage (stat(hitpoints) is the current level): 1 hitpoint dies. The client scene
// keeps the log on level 1 under the bridge flag, so the state's loc list never shows it (quest-tbwt-owned.ts
// trioLogLoc).
const riverLog = (from: Tile, at: Tile, to: Tile, slip: Tile): Travel => ({
    id: `loc:zq_logbalance@${at.x},${at.z},${at.level}>${to.x},${to.z}`, kind: 'shortcut', name: 'zq_logbalance op1',
    from, to, slips: [slip], slipDamage: { percent: 6, plus: 1 }, coins: 0, needs: [], runes: [],
    run: { how: 'loc', loc: 'zq_logbalance', op: 1, option: null, id: 2332, at, unlisted: true }, cost: 8,
});
const ground = (x: number, z: number): Tile => ({ x, z, level: 0 });
export const RIVER_LOG_TRAVEL: readonly Travel[] = [
    riverLog(ground(2910, 3049), ground(2909, 3049), ground(2906, 3049), ground(2903, 3057)),
    riverLog(ground(2906, 3049), ground(2907, 3049), ground(2910, 3049), ground(2909, 3059)),
];

// The Shilo river stepping stones (zqrockjump1..3 2333..2335 at 2925,2948..2950, shortcuts.rs2:228-271) cross one tile
// per Cross; shortcuts.json encodes each stone separately with mid-river tiles that graph.ts snap() shifts onto the wrong
// shore (2924,2951 -> 2924,2947). Replace the three broken stone rows with two bank-to-bank edges that travelLocLeg steps
// across in order, matching the river log's slip handling.
const karamjaStone = (from: Tile, at: Tile, to: Tile, slip: Tile): Travel => ({
    id: `loc:zqrockjump@${at.x},${at.z},${at.level}>${to.x},${to.z}`, kind: 'shortcut', name: 'zqrockjump op1',
    from, to, slips: [slip], slipDamage: { percent: 20, plus: 1 }, coins: 0, needs: [], runes: [],
    run: { how: 'loc', loc: 'zqrockjump', op: 1, option: null, id: 2333, at, unlisted: true }, cost: 16,
});
export const KARAMJA_STONES_TRAVEL: readonly Travel[] = [
    karamjaStone(ground(2925, 2951), ground(2925, 2950), ground(2925, 2947), ground(2931, 2945)),
    karamjaStone(ground(2925, 2947), ground(2925, 2948), ground(2925, 2951), ground(2931, 2953)),
];

// The Waterfall Quest raft lands the player on Hudon's island; the rope route goes on to the dead-tree island and the
// ledge. No walkable tile or knowledge row leaves these three pockets, so an account there needs a scripted exit to
// reach any target. Each one ends at ^waterfall_fail_coord
// 0_39_53_31_21 (2527,3413; quest_waterfall.constant:11) on the river bank:
// - Hudon's island: "Swim to" on the rock (crossing_rock_waterfall_quest 1996, maps/m39_54 at 2512,3468), allowed in
//   inzone(0_39_54_14_20, 0_39_54_18_25) north of the rock, no item, no damage (quest_waterfall.rs2:187-210).
// - The dead-tree island: "Climb" on overhanging_tree1 (2020 at 2512,3465) slips the player over the falls for a
//   fixed 8 damage (quest_waterfall.rs2:244-252).
// - The ledge: "Get in" on the barrel (2022 at 2512,3463), no damage (quest_waterfall.rs2:291-296).
// The client may not list a loc in the river, so each op names its loc id and tile (unlisted).
const WATERFALL_BANK = ground(2527, 3413);
const waterfallExit = (loc: string, id: number, from: Tile, at: Tile, damage: number): Travel => ({
    id: `loc:${loc}@${at.x},${at.z},${at.level}>${WATERFALL_BANK.x},${WATERFALL_BANK.z}`, kind: 'passage', name: `${loc} op1`,
    from, to: WATERFALL_BANK, ...(damage > 0 ? { slipDamage: { percent: 0, plus: damage } } : {}), coins: 0, needs: [], runes: [],
    run: { how: 'loc', loc, op: 1, option: null, id, at, unlisted: true }, cost: 10,
});
export const WATERFALL_ISLAND_TRAVEL: readonly Travel[] = [
    waterfallExit('crossing_rock_waterfall_quest', 1996, ground(2512, 3477), ground(2512, 3468), 0),
    waterfallExit('overhanging_tree1_waterfall_quest', 2020, ground(2513, 3468), ground(2512, 3465), 8),
    waterfallExit('barrel_waterfall_quest', 2022, ground(2511, 3463), ground(2512, 3463), 0),
];

// Watch Tower: Toban's plateau. tobancave (2811 at 2499,2989; maps/m39_46.jm2:4162) teleports the player to
// 0_40_47_16_21 = 2576,3029 (quest_itwatchtower.rs2:233-236). The only way back is tobanladderdown (2812 at 2575,3029;
// maps/m40_47.jm2:4590), which teleports to 0_39_46_4_44 = 2500,2988 beside the cave (:238-240) with no varp or item
// check. No walkable tile leaves the plateau, and knowledge/shortcuts.json has no row for either loc.
export const TOBAN_PLATEAU_TRAVEL: readonly Travel[] = [{
    id: 'loc:tobanladderdown@2575,3029,0>2500,2988', kind: 'passage', name: 'tobanladderdown op1',
    from: ground(2576, 3029), to: ground(2500, 2988), coins: 0, needs: [], runes: [],
    run: { how: 'loc', loc: 'tobanladderdown', op: 1, option: null, id: 2812, at: ground(2575, 3029), unlisted: true }, cost: 4,
}];

// Unconditional push-wall passages (`secretdoor2`, id 1586, quests/quest_ikov/scripts/ikov_dungeon.rs2:1:
// `[oploc1,secretdoor2] ~open_and_close_door2(inactivesecretdoor2, ~check_axis_locactive(coord), coffin_open)`).
// Named "Wall" with op1 "Push", so the door mask leaves them as solid walls; the Temple of Ikov placement at
// 2643,9892,0 (maps/m41_154.jm2:5710, angle 1) is the exit from the Armadyl Guardian room (2645,9893,0) to the
// dungeon exit ladder at 2659,9892,0, and 2575,9631,0 (maps/m40_150.jm2:7407, angle 2) uses the same handler.
const secretDoor = (from: Tile, at: Tile, to: Tile): Travel => ({
    id: `loc:secretdoor2@${at.x},${at.z},${at.level}>${to.x},${to.z}`, kind: 'passage', name: 'secretdoor2 op1',
    from, to, coins: 0, needs: [], runes: [],
    run: { how: 'loc', loc: 'secretdoor2', op: 1, option: null, id: 1586, at }, cost: 4,
});
export const SECRET_DOOR_TRAVEL: readonly Travel[] = [
    secretDoor(ground(2643, 9893), ground(2643, 9892), ground(2643, 9892)),
    secretDoor(ground(2643, 9892), ground(2643, 9892), ground(2643, 9893)),
    secretDoor(ground(2576, 9631), ground(2575, 9631), ground(2575, 9631)),
    secretDoor(ground(2575, 9631), ground(2575, 9631), ground(2576, 9631)),
];

// Magic Guild 2nd-floor portals (magic_guild.rs2:19-32, m40_48.jm2:8790,8863,8977): free for >= 66 Magic.
export const MAGIC_GUILD_PORTAL_TRAVEL: readonly Travel[] = [
    {
        id: 'loc:wiztowerportal@2595,3087,2>3109,3159', kind: 'loc', name: 'Magic Guild -> Wizards\' Tower portal',
        from: { x: 2595, z: 3087, level: 2 }, to: { x: 3109, z: 3159, level: 0 },
        coins: 0, needs: [{ skill: 'magic', level: 66 }], runes: [],
        run: { how: 'loc', loc: 'wiztowerportal', op: 1, option: null, id: 2156, at: { x: 2596, z: 3087, level: 2 }, unlisted: true },
        cost: 5,
    },
    {
        id: 'loc:darkwizportal@2590,3083,2>2907,3333', kind: 'loc', name: 'Magic Guild -> Dark Wizards\' Tower portal',
        from: { x: 2590, z: 3083, level: 2 }, to: { x: 2907, z: 3333, level: 0 },
        coins: 0, needs: [{ skill: 'magic', level: 66 }], runes: [],
        run: { how: 'loc', loc: 'darkwizportal', op: 1, option: null, id: 2157, at: { x: 2590, z: 3082, level: 2 }, unlisted: true },
        cost: 5,
    },
    {
        id: 'loc:thormacportal@2586,3087,2>2703,3406', kind: 'loc', name: 'Magic Guild -> Thormac\'s Tower portal',
        from: { x: 2586, z: 3087, level: 2 }, to: { x: 2703, z: 3406, level: 0 },
        coins: 0, needs: [{ skill: 'magic', level: 66 }], runes: [],
        run: { how: 'loc', loc: 'thormacportal', op: 1, option: null, id: 2158, at: { x: 2585, z: 3087, level: 2 }, unlisted: true },
        cost: 5,
    },
];

// Paterdomus east trapdoor out of Morytania (areas/area_mausoleum/scripts/holy_barrier.rs2:11-21, maps/m53_54.jm2:4718):
// op1 on pipeastsidetrapdoor (3432) opens it to pipeastsidetrapdoor_open (3433), whose op1 telejumps to 3440,9887,0 in
// the Paterdomus cellar (where the Priest in Peril gates pip_underground_door2/1 and ladder_from_cellar lead to the
// mainland). shortcuts.json omits `via` edges from shortcutTravel, so this edge connects the Morytania surface west.
const paterdomusTrapdoor = (from: Tile): Travel => ({
    id: `loc:pipeastsidetrapdoor_open@3422,3485,0>3440,9887<${from.x},${from.z}`, kind: 'passage', name: 'pipeastsidetrapdoor_open op1',
    from, to: ground(3440, 9887), coins: 0, needs: [], runes: [],
    run: { how: 'loc', loc: 'pipeastsidetrapdoor_open', op: 1, option: null, id: 3433, at: ground(3422, 3485), open: { loc: 'pipeastsidetrapdoor', id: 3432, op: 1 } },
    cost: 6,
});
export const PATERDOMUS_TRAPDOOR_TRAVEL: readonly Travel[] = [
    paterdomusTrapdoor(ground(3422, 3484)),
    paterdomusTrapdoor(ground(3423, 3485)),
];

// The two gates on the way out of Shilo Village (quest_zombiequeen.rs2:31-60, 103-135). Each one teleports the player to the
// tile behind it, and the cart that blocks the road after them is in shortcuts.json. The cart of Vigroy takes up to 200 coins
// and each ship 30, so an account with less has no other way out. Mosol Rei brings an account in (npc-travel.json).
const shiloGate = (loc: string, id: number, from: Tile, at: Tile, to: Tile, needs: Travel['needs']): Travel => ({
    id: `loc:${loc}@${at.x},${at.z},${at.level}>${to.x},${to.z}`, kind: 'passage', name: `${loc} op1`,
    from, to, coins: 0, needs, runes: [], run: { how: 'loc', loc, op: 1, option: null, id, at }, cost: 6,
});
export const SHILO_GATES_TRAVEL: readonly Travel[] = [
    shiloGate('zqwoodengateclosed_l', 2261, ground(2866, 2953), ground(2867, 2953), ground(2868, 2953), [{ varp: 'zombiequeen', op: '>=', value: 15 }]),
    shiloGate('zqshilogateclosedr', 2260, ground(2874, 2953), ground(2875, 2953), ground(2875, 2953), []),
];

// World-graph walk legs are priced in tiles (0.5 running ticks/tile), so multi-tick NPC/spirit-tree/glider hubs must
// be priced in walk-tile equivalents (~2x real ticks) rather than raw ticks. Otherwise short overland walks (e.g.
// Edgeville -> Paterdomus, 357 tiles = ~179t running) detour through GE Spirit Tree -> Stronghold -> Grand Tree
// ladders -> Gnome Glider -> Digsite (~260t real time, priced at 357 when spirit_tree & glider both cost 15).
export const SPIRIT_TREE_COST = 36;
export const GLIDER_COST = 42;
const TELEPORT_COST = 5, NPC_COST = 15, BOAT_COST = 40;
// The tiles that a second law rune of one cast is worth (Ardougne, Watchtower and Trollheim cost two): the Magic Guild
// shelf asks 240 coins a law, about 13 ticks of the knights' coin farm.
const EXTRA_LAW_COST = 20;

// The ground tile the gangplank's disembark puts the player on (general_use/scripts/gangplank.rs2): two tiles
// from the plank, away from the ship, one level down. Map lines read "level x z: id shape angle".
export function landing(plank: { x: number; z: number; level: number }, angle: number): Tile {
    const dir = angle === 0 || angle === 1 ? 1 : -1;
    return angle === 0 || angle === 2 ? { x: plank.x - 2 * dir, z: plank.z, level: plank.level - 1 } : { x: plank.x, z: plank.z + 2 * dir, level: plank.level - 1 };
}
function mapLine(src: string): string[] | null {
    const m = src.match(/^(.*):(\d+)$/);
    if (!m) return null;
    try { return readFileSync(join(content, m[1]!), 'utf8').split(/\r?\n/)[Number(m[2]) - 1]!.trim().split(/\s+/); } catch { return null; }
}
function mapAngle(src: string): number | null {
    const f = mapLine(src);
    return f ? Number(f[5]) : null;
}
// The loc id of a map line ("level x z: id shape angle").
export function mapLocId(src: string): number | null {
    const id = Number(mapLine(src)?.[3]);
    return Number.isInteger(id) && id > 0 ? id : null;
}

type NpcRecord = { id: string; kind: string; destination: string; npc: { name: string; debugname: string; id?: number }; op: { index: number }; options: { text: string }[]; button?: { component: string; src?: string };
    from: (Tile & { src: string })[]; to: (Tile & { src: string }) | null; fare?: { coins: number | null; rule?: string }; items?: { item: string; use: string }[];
    requires: { varp: string; op: string; value: number }[]; deck?: { onDeck: boolean; gangplank?: Tile & { src: string } } };
export function npcTravel(records: NpcRecord[]): Travel[] {
    const out: Travel[] = [];
    for (const r of records) {
        if (!r.to || /entrana|jail/i.test(`${r.id} ${r.destination}`)) continue;
        if (r.items?.some(i => i.use === 'forbidden')) continue;
        let to: Tile = { x: r.to.x, z: r.to.z, level: r.to.level }, deck = false;
        if (r.deck?.onDeck) {
            const g = r.deck.gangplank, angle = g ? mapAngle(g.src) : null;
            if (!g || angle === null) continue;
            to = landing(g, angle); deck = true;
        }
        const held = (r.items ?? []).filter(i => i.use === 'consumed' && /^[a-z0-9_]+$/.test(i.item)).map(i => ({ held: i.item, count: 1 }));
        // A fare given only as a rule costs 200 coins, unless a consumed item (a pass or a ticket) is the fare.
        const coins = r.fare?.coins ?? (r.fare?.rule && !held.length ? 200 : 0);
        for (const f of r.from) out.push({
            id: `npc:${r.id}@${f.x},${f.z}`, kind: r.kind, name: `${r.npc.name} to ${r.destination}`, from: { x: f.x, z: f.z, level: f.level }, to, coins,
            needs: [...r.requires.map(q => ({ varp: q.varp, op: q.op, value: q.value })), ...held], runes: [],
            run: { how: 'npc', npc: r.npc.name, ...(Number.isInteger(r.npc.id) ? { npcId: r.npc.id } : {}), op: r.op.index, options: r.options.map(o => o.text), ...(r.button ? { button: { component: r.button.component } } : {}), ...(deck ? { deck } : {}) },
            cost: r.kind === 'boat' ? BOAT_COST : r.kind === 'glider' ? GLIDER_COST : NPC_COST,
        });
    }
    return out;
}

type TeleRecord = { id: string; kind: string; name: string; trigger: string; from: (Tile & { wilderness?: number; src?: string })[] | null;
    requires: { type: string; skill?: string; level?: number; varp?: string; op?: string; value?: number; item?: string }[];
    runes?: { item: string; count: number }[]; charges?: { item: string }[];
    to: { option: string | null; candidates: (Tile & { wilderness?: number })[]; maxRadius?: number }[] };
// An edge that starts beside its shut door names the door by id and tile, so the walker operates that door and not
// the nearest one with "door" in its name (walk/travel.ts travelLocLeg).
function doorRun(run: TravelRun, r: TeleRecord, f: Tile | null): TravelRun {
    if (run.how !== 'loc' || !f || r.from?.some(o => o.x === f.x && o.z === f.z && o.level === f.level)) return run;
    const door = r.from?.find(o => Math.abs(o.x - f.x) + Math.abs(o.z - f.z) === 1 && o.level === f.level);
    const id = door?.src ? mapLocId(door.src) : null;
    return door && id !== null ? { ...run, id, at: { x: door.x, z: door.z, level: door.level } } : run;
}
export function teleportTravel(records: TeleRecord[], shutDoors: ReadonlySet<string> = new Set()): Travel[] {
    const out: Travel[] = [];
    for (const r of records) {
        if (!['spell', 'jewellery', 'lever', 'spirit_tree', 'loc', 'item'].includes(r.kind)) continue;
        const needs: TravelNeed[] = [];
        for (const q of r.requires) {
            if (q.type === 'skill' && q.skill && q.level !== undefined) needs.push({ skill: q.skill, level: q.level });
            else if (q.type === 'varp' && q.varp && q.op && q.value !== undefined) needs.push({ varp: q.varp, op: q.op, value: q.value });
            else if (q.type === 'worn' && q.item) needs.push({ worn: q.item });
            else if (q.type === 'held' && q.item) needs.push({ held: q.item, count: 1 });
        }
        const op = Number(r.trigger.match(/^\[op(?:loc|npc)(\d)/)?.[1] ?? 1), loc = r.trigger.match(/^\[oploc\d,([a-z0-9_]+)\]/)?.[1];
        const heldOp = Number(r.trigger.match(/^\[opheld(\d)/)?.[1] ?? 1);
        const chargeItems = (r.charges ?? []).map(ch => ch.item);
        const heldItems = chargeItems.length ? chargeItems : r.requires.filter(q => q.type === 'held' && q.item).map(q => q.item!);
        for (const d of r.to) {
            // A loc with a fixed start may land in the Wilderness: the Entrana dungeon magic door (entrana_dungeon.rs2:6-8,
            // to 3250,3772) is the only way out of that dungeon (cave_monk.rs2:6: "The only exit from the caves below is
            // a portal which leads only to the deepest wilderness").
            if (d.candidates.length !== 1 || ((d.candidates[0]!.wilderness ?? 0) > 0 && !(r.kind === 'loc' && r.from?.length))) continue;
            const c = d.candidates[0]!, to = { x: c.x, z: c.z, level: c.level };
            const run: TravelRun | null = r.kind === 'spell' ? { how: 'spell', component: r.trigger.match(/\[if_button,([a-z0-9_:]+)\]/)?.[1] ?? '' }
                : r.kind === 'jewellery' ? { how: 'rub', items: chargeItems, option: d.option }
                : r.kind === 'item' ? { how: 'rub', items: heldItems, option: d.option, op: heldOp }
                : loc ? { how: 'loc', loc, op, option: d.option } : null;
            if (!run || (run.how === 'spell' && !run.component) || (run.how === 'rub' && !run.items.length)) continue;
            // A door that is not kind 'open' in doors.json (the Entrana dungeon magic door is 'unknown') stays shut for the
            // route search, so its own tile cannot be a start: the edge starts on each tile beside it instead.
            const froms = (r.from?.filter(f => (f.wilderness ?? 0) === 0) ?? [null]).flatMap(f => !f || !shutDoors.has(`${f.x},${f.z},${f.level}`) ? [f]
                : [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dz]) => ({ x: f.x + dx!, z: f.z + dz!, level: f.level })));
            for (const f of froms) out.push({
                id: `${r.id}:${d.option ?? 'to'}${f ? `@${f.x},${f.z}` : ''}`, kind: r.kind, name: d.option ? `${r.name}: ${d.option}` : r.name,
                from: f ? { x: f.x, z: f.z, level: f.level } : null, to, coins: 0, needs, runes: r.runes ?? [], run: doorRun(run, r, f),
                cost: r.kind === 'spirit_tree' ? SPIRIT_TREE_COST : TELEPORT_COST + EXTRA_LAW_COST * Math.max(0, (r.runes?.find(x => x.item === 'lawrune')?.count ?? 0) - 1),
            });
        }
    }
    return out;
}

// The exit portals of closed pockets whose landing the client cannot know: teleports.json runecraft_portal rows with
// more than one landing tile. The essence mine portal (essence_mine.rs2:28-42) sends the player back to the wizard
// who sent it in (%exit_essence_mine_coord, a server varp the client never gets), and the chaos altar portal
// (runecraft.rs2:1-9) to a random one of 9 exit_coord rows. shortcuts.json leaves both out ("destination not
// resolved"), so no route left the essence mine (live: Woodpecker at 2924,4848, "no route" to Edgeville and Catherby).
// Each portal gets one edge for each landing, and each edge lists the other landings in `lands`. Exit portals with one
// landing are shortcuts.json passage rows already.
export function pocketExitTravel(records: TeleRecord[]): Travel[] {
    const out: Travel[] = [];
    for (const r of records) {
        if (r.kind !== 'runecraft_portal') continue;
        const tiles = new Map<string, Tile>();
        for (const d of r.to) for (const c of d.candidates) tiles.set(`${c.x},${c.z},${c.level}`, { x: c.x, z: c.z, level: c.level });
        if (tiles.size < 2) continue;
        const loc = r.id.slice(r.id.indexOf(':') + 1), op = Number(r.trigger.match(/^\[oploc(\d)/)?.[1] ?? 1), lands = [...tiles.values()];
        for (const f of r.from ?? []) {
            const id = f.src ? mapLocId(f.src) : null;
            if (id === null) continue;
            const at = { x: f.x, z: f.z, level: f.level };
            for (const to of lands) out.push({
                id: `${r.id}@${f.x},${f.z},${f.level}>${to.x},${to.z},${to.level}`, kind: 'pocket_exit', name: `${r.name} to ${to.x},${to.z}`,
                from: at, to, lands: lands.filter(t => t !== to), coins: 0, needs: [], runes: [],
                run: { how: 'loc', loc, op, option: null, id, at, unlisted: true }, cost: TELEPORT_COST,
            });
        }
    }
    return out;
}

type ShortcutItemReq = { item: string; op: string; count: number; src?: string };
type ShortcutRecord = { kind: string; locName: string; id: number; option: string; from: Tile; starts?: Tile[]; to: Tile; exact: boolean; bridged?: true; via?: unknown; damage?: string[]; failure?: { damage?: string[]; to?: Tile }; side?: string[];
    requires?: { skills?: { name: string; level: number }[]; varps?: { varp: string; op: string; value: number }[]; items?: ShortcutItemReq[]; useItem?: unknown; coins?: number | null };
    conditions?: string[] };
function parseShortcutItems(locName: string, items: readonly ShortcutItemReq[] | undefined, conditions: readonly string[] | undefined): TravelNeed[] | null {
    if (!items?.length) {
        // herorockslide contains a fallthrough extraction branch (without mithril_pickaxe) that actually returns null in game.
        if (locName === 'herorockslide' && conditions?.length) return null;
        return [];
    }
    if (locName === 'herorockslide' && items.length > 1) return null;
    const out: TravelNeed[] = [];
    for (const q of items) {
        const count = q.op === '>' ? q.count + 1 : q.op === '>=' ? q.count : q.op === '!' && q.count === 0 ? 1 : null;
        if (count === null || count < 1 || !q.item) return null;
        const orWorn = q.src?.includes('pickaxe_checker') ? true : undefined;
        out.push({ held: q.item, count, ...(orWorn ? { orWorn } : {}) });
    }
    return out;
}
function parseSlipDamage(raw: readonly string[] | undefined): { percent: number; plus: number } | undefined {
    const text = raw?.join(' ') ?? '';
    const m = text.match(/stat\(hitpoints\)\s*\*\s*(\d+)\s*\/\s*100(?:\s*\+\s*(\d+))?/);
    if (m) return { percent: Number(m[1]), plus: Number(m[2] ?? 0) };
    if (/damage_bound/.test(text)) return { percent: 20, plus: 1 };
    if (/\$amount/.test(text)) return { percent: 10, plus: 1 };
    return undefined;
}
// A row without starts (no standable tile reaches the loc in the collision export) is recorded from the loc tile. A
// sided passage of that kind has one landing per side. Each landing's edge starts at the mirror of the landing through
// the loc tile, on the other side; the world snaps that start to the nearest floor.
export function passageStart(e: { from: Tile; to: Tile; side?: string[] }): Tile {
    return e.side?.length && e.from.level === e.to.level ? { x: 2 * e.from.x - e.to.x, z: 2 * e.from.z - e.to.z, level: e.from.level } : e.from;
}
// Locs in quest scripts that the server crosses with no quest check. Other 'quest' rows include traps and wrong portals.
// The rows below gertrudefence are the only ways out of their pockets:
// - watchladderdown: quest_itwatchtower.rs2:268-269, from the Watchtower top (2933,4711,2) to 2549,3112,1.
// - crandor_rock_opening: crandor.rs2:3-5, from Crandor down to the dungeon under it. Its secret door to the Karamja
//   volcano (crandor.rs2:11-18, open on one axis without the quest) is kind 'open' in doors.json.
// - enclavecave: quest_itwatchtower.rs2:462-463, from the shamans' enclave (where the enclave guard sends the player,
//   enclave_guard.rs2:42) to 2540,3054.
// - troll_pass_entrance and troll_pass_exit: quest_troll.rs2:121-127, the cave under Death Plateau between Trollheim
//   (where the Trollheim teleport lands) and the plateau above Burthorpe.
// - death_fullstyle: quest_death.rs2:103-118, the stile between Death Plateau and Burthorpe.
// - troll_stronghold_stairs, troll_stronghold_stairstop, troll_stronghold_exit and troll_stronghold_top_exit_*:
//   quest_troll.rs2:116-118 and :201-220, the stairs between the Troll Stronghold's three floors and its ways out, none
//   with a check. Troll Romance ends on floor 1 (route-chain 50032824594 s7: no route from 2840,10049,1).
// - viking_warrior_ladder_down: viking_thorvald.rs2:441-442, the ladder down from Thorvald's balcony. The Koschei fight
//   puts the player on the balcony (2667,3692,1; viking_thorvald.rs2:419), and the ladder is its one way down. The
//   arena ladder up (viking_warrior_ladder_up) is a transports.json row (knowledge NAMED_TRANSPORT_FILES).
export const UNGATED_QUEST_PASSAGES: ReadonlySet<string> = new Set(['gertrudefence', 'watchladderdown', 'crandor_rock_opening', 'enclavecave', 'troll_pass_entrance', 'troll_pass_exit', 'death_fullstyle',
    'troll_stronghold_stairs', 'troll_stronghold_stairstop', 'troll_stronghold_exit', 'troll_stronghold_top_exit_left', 'troll_stronghold_top_exit_mid', 'troll_stronghold_top_exit_right',
    'viking_warrior_ladder_down']);
// Quest climbs with an Agility roll and no quest check, and the damage of a fall: floor(hitpoints * 5 / 100) + 1
// (quest_troll.rs2:38, :67, :157, :190). Each needs Agility 15 (:18, :46, :140, :164). A climb down
// (troll_climbingrocks_top :29-30, troll_mountain_rockstop :147-148) moves before the roll, so a fall still lands below;
// a climb up or across falls back to its start (:61, :184) and the walk tries again. troll_climbingrocks_top is the
// way down from the upper Death Plateau. troll_climbingrocks (:1-15) needs Troll Stronghold started (troll_quest >= 10,
// a shortcuts.json varp need), and worn climbing boots from z 3611 (:11); it is rockslide_obstacle (upass_obstacles.rs2:22-27): a slip stays put for 3 damage.
const CLIMBING_BOOTS = 'death_climbingboots';
export const ROLLED_QUEST_PASSAGES: Record<string, { percent: number; plus: number; bootsAtZ?: number }> = {
    troll_climbingrocks: { percent: 0, plus: 3, bootsAtZ: 3611 },
    troll_climbingrocks_top: { percent: 5, plus: 1 },
    troll_climbingrocks_bottom: { percent: 5, plus: 1 },
    troll_mountain_shortcut_climbingrocks1: { percent: 5, plus: 1 },
    troll_mountain_shortcut_climbingrocks2: { percent: 5, plus: 1 },
};
// Raw loc shortcuts whose handler opens a paid/destination dialog instead of moving directly (owned by npc-travel/teleports):
// - brimhavencart, shilocart: op2 opens Hajedy/Vigroy's paid fare dialog (hajedy.rs2, vigroy.rs2); npc:brimhavencartdriver
//   and npc:shilocartdriver own those rides with fare checks and dialog choices.
export const SKIP_SHORTCUT_PORTALS: ReadonlySet<string> = new Set(['wiztowerportal', 'darkwizportal', 'thormacportal', 'brimhavencart', 'shilocart']);
// Unconditional damaging quest traps whose handler has no failure roll (so shortcuts.json had no `failure` field):
// - upass_swampbubbles1: upass_obstacles.rs2:33-48 deals 15% HP and teleports to Underground Pass crevasse (2485,9649);
//   the same loc id (3263) is also placed 14 times as unreachable swamp scenery in Morytania (maps/m56_54.jm2), which
//   otherwise pulls routes leaving Fenkenstrain's Castle into unreachable swamp water at 3586,3508.
// - ikov_traplever: ikov_dungeon.rs2:133 deals 20 fixed damage.
export const SKIP_SHORTCUT_TRAPS: ReadonlySet<string> = new Set(['upass_swampbubbles1', 'ikov_traplever']);
// A shortcut row that moves the player more than this many tiles is a map jump (p_teleport or p_telejump): rune altar
// exit portals, trapdoors, cave openings, watchladderdown. The longest walked shortcut is barbarian_log_balance
// (9 tiles); the shortest jump is magearena_waterportal1 (32 tiles). A jump costs TELEPORT_COST, as a teleports.json
// loc does, not the tiles between its ends. By its tiles watchladderdown (2933,4711,2 -> 2549,3112,1) costs 1,603
// ticks, and the walk from the Watchtower top to Yanille bank 1,703, against 53 ticks measured on the bench case
// extra:watchtower-tele-to-yanille-bank; at that price no route casts Watchtower Teleport.
export const MAP_JUMP_TILES = 20;
// Jumps that keep the walked price, because the plain loc op does not move the player on its own:
// - ent, stronghold_ent, loc_1317: spirit trees with a destination menu. teleports.json spirit_tree rows own them,
//   with the dialog choices (spirit_tree.rs2).
// - brimhavencart, shilocart: op2 calls the cart driver, whose dialog asks for the fare (hajedy.rs2, vigroy.rs2).
// - entranaladdertop, zanarisladderout: a p_choice2 whose first option refuses (cave_monk.rs2:7, ladder_fairy.rs2:11).
//   The walker answers a loc dialog it has no choice for with the first option. SHORTCUT_ANSWERS holds the choice for
//   the ladder out of Zanaris. The Entrana ladder has none: its dungeon takes the prayer points.
// - dungeon_tree_closed: needs %karam_dungeon_varbit, set only by paying the doorman (karam_dungeon.rs2:66-69).
// - trappedchaosaltar: hits the player for floor(hitpoints * 15 / 100) + 1 (agility_dungeon.rs2:127-140).
export const SLOW_MAP_JUMPS: ReadonlySet<string> = new Set(['ent', 'stronghold_ent', 'loc_1317', 'brimhavencart', 'shilocart', 'entranaladdertop', 'zanarisladderout', 'dungeon_tree_closed', 'trappedchaosaltar']);
export const SHORTCUT_ANSWERS: Readonly<Record<string, string>> = { zanarisladderout: "Yes, I'm ready to leave." };
// The cost of a shortcut row from `from`. A jump with an end in the Wilderness keeps the walked price, as teleportTravel
// drops each teleports.json lever that starts or lands there: wildinlever (Ardougne to Wilderness level 51) priced at
// TELEPORT_COST would send weak accounts into the deep Wilderness.
export function shortcutCost(locName: string, from: Tile, to: Tile): number {
    const tiles = Math.max(Math.abs(from.x - to.x), Math.abs(from.z - to.z));
    const jump = tiles > MAP_JUMP_TILES && !SLOW_MAP_JUMPS.has(locName) && wildernessLevel(from.x, from.z) === 0 && wildernessLevel(to.x, to.z) === 0;
    return jump ? TELEPORT_COST : tiles + 3;
}
export function shortcutTravel(edges: ShortcutRecord[]): Travel[] {
    const out: Travel[] = [];
    const seen = new Set<string>();
    for (const e of edges) {
        if (SKIP_SHORTCUT_PORTALS.has(e.locName) || SKIP_SHORTCUT_TRAPS.has(e.locName)) continue;
        const rolled = e.kind === 'quest' ? ROLLED_QUEST_PASSAGES[e.locName] : undefined;
        const failureAllowed = !!rolled || e.kind === 'shortcut';
        const quest = e.kind === 'quest' && (UNGATED_QUEST_PASSAGES.has(e.locName) || rolled || isFreeQuestEdge(e));
        if ((e.kind !== 'shortcut' && e.kind !== 'passage' && !quest) || e.via || (e.failure && !failureAllowed) || e.requires?.useItem) continue;
        // RIVER_LOG_TRAVEL owns zq_logbalance; KARAMJA_STONES_TRAVEL owns the 3-stone chain zqrockjump1..3;
        // WATERFALL_ISLAND_TRAVEL owns overhanging_tree1_waterfall_quest with its fixed 8-damage slipDamage guard.
        if (e.locName === 'zq_logbalance' && e.failure) continue;
        if (e.locName === 'zqrockjump1' || e.locName === 'zqrockjump2' || e.locName === 'zqrockjump3') continue;
        if (e.locName === 'overhanging_tree1_waterfall_quest') continue;
        const itemNeeds = parseShortcutItems(e.locName, e.requires?.items, e.conditions);
        if (!itemNeeds) continue;
        const fall = e.failure;
        const farPitFall = !!fall?.to && e.locName !== 'loc_2320'
            && (fall.to.level !== e.to.level || Math.max(Math.abs(fall.to.x - e.to.x), Math.abs(fall.to.z - e.to.z)) > 12);
        const slips = fall?.to && (
            (fall.to.x === e.to.x && fall.to.z === e.to.z && fall.to.level === e.to.level)
            || farPitFall
        ) ? [fall.to] : undefined;
        const lands = farPitFall && fall?.to ? [fall.to] : undefined;
        if (e.from.level !== e.to.level && Math.abs(e.from.level - e.to.level) > 3) continue;
        const op = Number(e.option.match(/^op(\d)$/)?.[1]);
        if (!op) continue;
        const id = `loc:${e.locName}@${e.from.x},${e.from.z},${e.from.level}>${e.to.x},${e.to.z}`;
        // One edge for each tile the player can operate the loc from (shortcuts.json starts).
        const slipDamage = rolled ? { percent: rolled.percent, plus: rolled.plus }
            : fall && e.locName !== 'loc_2320' ? parseSlipDamage(fall.damage)
            : undefined;
        const needs: TravelNeed[] = [
            ...(e.requires?.skills ?? []).map(k => ({ skill: k.name, level: k.level })),
            ...(e.requires?.varps ?? []).map(v => ({ varp: v.varp, op: v.op, value: v.value })),
            ...itemNeeds,
        ];
        const needsKey = JSON.stringify(needs);
        for (const from of e.starts ?? [passageStart(e)]) {
            const edgeId = e.starts ? `${id}<${from.x},${from.z}` : id;
            const dedupeKey = `${edgeId}|${needsKey}`;
            if (seen.has(dedupeKey)) continue;
            seen.add(dedupeKey);
            out.push({
                id: edgeId, kind: e.kind, name: `${e.locName} ${e.option}`,
                from, to: e.to, ...(slips ? { slips } : {}), ...(lands ? { lands } : {}), ...(slipDamage ? { slipDamage } : {}), coins: e.requires?.coins ?? 0,
                needs: from.z === rolled?.bootsAtZ ? [...needs, { worn: CLIMBING_BOOTS }] : needs,
                runes: [], run: { how: 'loc', loc: e.locName, op, option: SHORTCUT_ANSWERS[e.locName] ?? null, id: e.id, at: e.from, ...(e.bridged ? { unlisted: true as const } : {}) },
                cost: shortcutCost(e.locName, from, e.to),
            });
        }
    }
    return out;
}

// Scripted gates (knowledge/special-crossings.json, from rs2b0t). The route search sees such a gate as a wall, so
// each becomes two edges between the walkable tiles nearest the gate on its two sides: tiles within 3 of the
// gate that lie in different connected areas (components.ts). A gate with one area or more than two is skipped.
type CrossingRecord = { x: number; z: number; level: number; locName: string; action: string; choices: string[]; coins: number;
    item?: { item: string; count: number }; skill?: { name: string; level: number }; label: string; questWaives?: string };
export function crossingTravel(records: CrossingRecord[], areaOf: (t: Tile) => number): Travel[] {
    const out: Travel[] = [];
    for (const c of records) {
        if (c.item) continue;
        const at = { x: c.x, z: c.z, level: c.level }, sides = new Map<number, Tile>();
        for (let r = 1; r <= 3; r++) for (let dx = -r; dx <= r; dx++) for (let dz = -r; dz <= r; dz++) {
            if (Math.max(Math.abs(dx), Math.abs(dz)) !== r) continue;
            const t = { x: c.x + dx, z: c.z + dz, level: c.level }, a = areaOf(t);
            if (a >= 0 && !sides.has(a)) sides.set(a, t);
        }
        if (sides.size !== 2) continue;
        const [a, b] = [...sides.values()];
        for (const [from, to] of [[a!, b!], [b!, a!]]) out.push({
            id: `gate:${c.label}@${c.x},${c.z}:${from.x},${from.z}`, kind: 'gate', name: c.label, from, to, coins: c.coins,
            needs: c.skill ? [{ skill: c.skill.name.toLowerCase(), level: c.skill.level }] : [], runes: [],
            run: { how: 'gate', loc: c.locName, action: c.action, at, choices: c.choices }, cost: 8,
        });
    }
    return out;
}
let crossings: CrossingRecord[] | undefined;
export function loadCrossings(): CrossingRecord[] {
    return crossings ??= (JSON.parse(readFileSync(join(repoRoot, 'knowledge', 'special-crossings.json'), 'utf8')) as { crossings: CrossingRecord[] }).crossings;
}

// A paid crossing: a scripted gate that takes coins in its dialogue and needs no item (the Al Kharid toll gate,
// border_gate.rs2: 10 coins, free with Prince Ali Rescue). The rs-sdk pathfinder unmasks such a gate as a door
// (collision-data.json lists 3268,3227 and 3268,3228), and knowledge/doors.json gives it kind 'unknown', which
// blocks it for every account. A walk crosses it when the account holds the fare and answers its choices.
export type FareCrossing = Tile & { coins: number; choices: readonly string[]; label: string; waived: boolean };
export function fareCrossings(records: readonly CrossingRecord[] = loadCrossings()): FareCrossing[] {
    return records.filter(c => c.coins > 0 && !c.item && !c.skill && c.choices.length > 0)
        .map(c => ({ x: c.x, z: c.z, level: c.level, coins: c.coins, choices: c.choices, label: c.label, waived: !!c.questWaives }));
}
export const fareCrossingAt = (level: number, at: { x: number; z: number }, list: readonly FareCrossing[] = fareCrossings()): FareCrossing | undefined =>
    list.find(c => c.level === level && c.x === at.x && c.z === at.z);

// The stamps cover the data files only: bump TRAVEL_CACHE_VERSION when a builder above changes its output.
const TRAVEL_CACHE_FILE = join(repoRoot, '.practice', 'cache', 'travel-v8.json');
const TRAVEL_CACHE_VERSION = 7;
type TravelCache = { v: number; stamps: [string, string][]; staffs: { rune: string; staffs: string[] }[]; travel: Travel[] };
const fileStamp = (file: string): string => {
    try { const st = statSync(file); return `${st.size}:${st.mtimeMs}`; } catch { return 'missing'; }
};
let all: Travel[] | undefined;
export function loadTravel(cacheFile = TRAVEL_CACHE_FILE): Travel[] {
    if (all && cacheFile === TRAVEL_CACHE_FILE) return all;
    const isDefault = cacheFile === TRAVEL_CACHE_FILE;
    const npcFile = join(repoRoot, 'knowledge', 'npc-travel.json');
    const teleFile = join(repoRoot, 'knowledge', 'teleports.json');
    const cutsFile = join(repoRoot, 'knowledge', 'shortcuts.json');
    const doorsFile = join(repoRoot, 'knowledge', 'doors.json');
    const npcStamp = fileStamp(npcFile), teleStamp = fileStamp(teleFile), cutsStamp = fileStamp(cutsFile), doorsStamp = fileStamp(doorsFile);
    if (cacheFile) {
        try {
            const parsed = JSON.parse(readFileSync(cacheFile, 'utf8')) as TravelCache;
            if (parsed?.v === TRAVEL_CACHE_VERSION && Array.isArray(parsed.stamps) && Array.isArray(parsed.travel) && Array.isArray(parsed.staffs)
                && parsed.stamps.length >= 4
                && parsed.stamps[0]![0] === 'npc' && parsed.stamps[0]![1] === npcStamp
                && parsed.stamps[1]![0] === 'tele' && parsed.stamps[1]![1] === teleStamp
                && parsed.stamps[2]![0] === 'cuts' && parsed.stamps[2]![1] === cutsStamp
                && parsed.stamps[3]![0] === 'doors' && parsed.stamps[3]![1] === doorsStamp) {
                let fresh = true;
                for (let i = 4; i < parsed.stamps.length; i++) {
                    const [rel, stamp] = parsed.stamps[i]!;
                    if (fileStamp(join(content, rel)) !== stamp) { fresh = false; break; }
                }
                if (fresh) {
                    const clean = parsed.travel.filter(t => !/^loc:zqrockjump[123]@/.test(t.id));
                    staffs = parsed.staffs;
                    if (isDefault) all = clean;
                    return clean;
                }
            }
        } catch { /* cache miss */ }
    }
    const npc = JSON.parse(readFileSync(npcFile, 'utf8')) as { records: NpcRecord[] };
    const tele = JSON.parse(readFileSync(teleFile, 'utf8')) as { teleports: TeleRecord[]; staffs: { rune: string; staffs: string[] }[] };
    staffs = tele.staffs;
    const cuts = JSON.parse(readFileSync(cutsFile, 'utf8')) as { edges: ShortcutRecord[] };
    const doors = JSON.parse(readFileSync(doorsFile, 'utf8')) as { x: number; z: number; level: number; kind: string }[];
    const shutDoors = new Set(doors.filter(d => d.kind !== 'open').map(d => `${d.x},${d.z},${d.level}`));
    const built = [...npcTravel(npc.records), ...teleportTravel(tele.teleports, shutDoors), ...pocketExitTravel(tele.teleports), ...shortcutTravel(cuts.edges), ...SECRET_DOOR_TRAVEL, ...MAGIC_GUILD_PORTAL_TRAVEL, ...PATERDOMUS_TRAPDOOR_TRAVEL, ...SHILO_GATES_TRAVEL];
    if (cacheFile) {
        const stamps: [string, string][] = [['npc', npcStamp], ['tele', teleStamp], ['cuts', cutsStamp], ['doors', doorsStamp]];
        const seenMap = new Set<string>();
        const mapSrcs = [...npc.records.map(r => r.deck?.gangplank?.src),
            ...tele.teleports.filter(r => r.kind === 'runecraft_portal').flatMap(r => (r.from ?? []).map(f => f.src))];
        for (const src of mapSrcs) {
            const m = src?.match(/^(.*):(\d+)$/);
            const rel = m?.[1];
            if (rel && !seenMap.has(rel)) { seenMap.add(rel); stamps.push([rel, fileStamp(join(content, rel))]); }
        }
        try { writeAtomicFile(cacheFile, JSON.stringify({ v: TRAVEL_CACHE_VERSION, stamps, staffs, travel: built }), { ensureDir: true }); }
        catch { /* optional cache */ }
    }
    if (isDefault) all = built;
    return built;
}
let staffs: { rune: string; staffs: string[] }[] | undefined;
function ensureStaffs(): { rune: string; staffs: string[] }[] {
    if (staffs) return staffs;
    const tele = JSON.parse(readFileSync(join(repoRoot, 'knowledge', 'teleports.json'), 'utf8')) as { staffs?: { rune: string; staffs: string[] }[] };
    staffs = Array.isArray(tele.staffs) ? tele.staffs : [];
    return staffs;
}
// Whether a worn staff gives this rune (knowledge/teleports.json `staffs`, read by loadTravel): a cast takes none of it
// from the pack, so a route needs none of it held (travelAllowed) and a bank stop takes none (trip.ts itemsFor).
export function staffCovers(rune: string, worn: readonly string[] | undefined): boolean {
    return !!worn?.length && ensureStaffs().some(s => s.rune === rune && s.staffs.some(st => worn.includes(st)));
}
/** Staff debugnames that supply `rune` (populated from `knowledge/teleports.json`). */
export function staffsForRune(rune: string): readonly string[] {
    return ensureStaffs().find(s => s.rune === rune)?.staffs ?? [];
}
/** True if `rune` is supplied by any worn staff or (when `allowSwap`) any staff carried in inventory `items`. */
export function staffCoversAny(
    rune: string,
    worn: readonly string[] | undefined,
    items: readonly string[] | undefined,
    allowSwap = true,
): boolean {
    if (staffCovers(rune, worn)) return true;
    return allowSwap && !!items?.length && ensureStaffs().some(s => s.rune === rune && s.staffs.some(st => items.includes(st)));
}
/** Returns the first staff matching `hasStaff` that supplies every rune in `runes` in one weapon slot. */
export function findCoveringStaff(
    runes: readonly string[],
    hasStaff: (staff: string) => boolean,
): string | undefined {
    if (runes.length === 0) return undefined;
    const table = ensureStaffs();
    const first = table.find(s => s.rune === runes[0])?.staffs;
    if (!first) return undefined;
    return first.find(st =>
        hasStaff(st) && runes.every(r => table.some(s => s.rune === r && s.staffs.includes(st))),
    );
}

// The completion value of a quest varp (knowledge/quests.json).
let completeByVarp: Map<string, number> | undefined;
export const questCompleteValue = (varp: string): number | undefined => (completeByVarp ??= new Map(
    (JSON.parse(readFileSync(join(resolve(import.meta.dir, '..', '..', '..'), 'knowledge', 'quests.json'), 'utf8')) as { varp?: string; complete?: number }[])
        .filter(q => q.varp && Number.isInteger(q.complete)).map(q => [q.varp!, q.complete!]))).get(varp);
const compare = (have: number, op: string, want: number | readonly number[]) =>
    op === 'in' ? (Array.isArray(want) ? want.includes(have) : have === want)
    : typeof want !== 'number' ? false
    : op === '>=' ? have >= want : op === '>' ? have > want : op === '=' ? have === want : op === '<' ? have < want : op === '<=' ? have <= want : false;
// Quest items that a spell, jewellery or lever teleport destroys (teleport.rs2 tele_checks and post_tele_checks,
// hauntedmine_fungus.rs2:30). Ships and gliders keep them.
export const TELEPORT_BREAKS: readonly string[] = ['plaguesample', 'karamja_rum', 'thanainabarrel', 'mm_monkey_in_backpack', 'glowing_fungus'];
const BREAKING_KINDS: ReadonlySet<string> = new Set(['spell', 'jewellery', 'lever']);
// Whether this account can take this travel now. An unknown quest stage counts as not met.
export function travelAllowed(t: Travel, a: Account): boolean {
    if (BREAKING_KINDS.has(t.kind) && TELEPORT_BREAKS.some(i => a.items.includes(i))) return false;
    if ((a.coins ?? 0) < t.coins) return false;
    const count = (item: string) => a.counts?.[item] ?? (a.items.includes(item) ? 1 : 0);
    for (const n of t.needs) {
        if ('varp' in n) {
            const v = a.questStages?.[n.varp] ?? a.varps[n.varp];
            const grandTreeComplete = v === undefined && n.varp === 'grandtree' && n.op === '=' && n.value === 160
                && a.unlocks?.includes('grandtree-glider') === true;
            const publicGlider = grandTreeComplete
                && t.kind === 'glider' && t.id.startsWith('npc:gnomepilot:') && t.run.how === 'npc' && t.run.npc === 'Gnome pilot'
                && /^glidermap:com_2[1-5]$/.test(t.run.button?.component ?? '');
            // spirit_tree.rs2:2,65 checks only %grandtree = ^grandtree_complete and map_members = ^true, identical to grandtree-glider.
            const publicSpiritTree = grandTreeComplete
                && t.kind === 'spirit_tree' && t.id.startsWith('spirit_tree:ent:') && t.run.how === 'loc' && t.run.loc === 'ent';
            // quest_grandtree.rs2 [oploc1,grandtree_rootdoor] checks only the completed quest.
            const rootDoor = grandTreeComplete && t.run.how === 'loc' && t.run.loc === 'grandtree_rootdoor';
            // A finished quest whose stage is unknown meets =/>=/>/in requirements satisfied by its completion value.
            const completeVal = v === undefined && a.unlocks?.includes(`complete:${n.varp}`) === true ? questCompleteValue(n.varp) : undefined;
            const completed = completeVal !== undefined && (n.op === '=' || n.op === '>=' || n.op === '>' || n.op === 'in') && compare(completeVal, n.op, n.value);
            if (!publicGlider && !publicSpiritTree && !rootDoor && !completed && (v === undefined || !compare(v, n.op, n.value))) return false;
        }
        else if ('skill' in n) { if ((a.skills[n.skill] ?? 1) < n.level) return false; }
        else if ('held' in n) {
            const have = count(n.held) + (n.orWorn && a.worn?.includes(n.held) ? 1 : 0);
            if (have < n.count) return false;
        }
        else if (!a.worn?.includes(n.worn)) return false;
    }
    const missingIfWornKept = t.runes.filter(r => !staffCovers(r.item, a.worn) && count(r.item) < r.count);
    if (missingIfWornKept.length > 0) {
        // Equipping a swapped staff replaces the weapon slot, so one inventory staff must cover every non-held rune.
        const missingFromPack = t.runes.filter(r => count(r.item) < r.count).map(r => r.item);
        const hasInvStaff = (st: string) => a.items.includes(st) || (a.counts?.[st] ?? 0) > 0;
        if (!findCoveringStaff(missingFromPack, hasInvStaff)) return false;
    }
    if (t.run.how === 'rub' && !t.run.items.some(i => count(i) > 0 || (a.worn?.includes(i) === true && (a.packSlots ?? a.items.length) < 28))) return false;
    return true;
}

// Waterfall Quest from preset quest_waterfall (2522,3494,0 beside Almera; 10 HP, 2 ropes, 6 air/earth/water runes,
// 10 lobsters, 500 coins). Reward at 25x: 343,750 Attack and 343,750 Strength XP.
// Server truth: vendor/rs-sdk/server/content/scripts/quests/quest_waterfall/scripts/*.rs2 (%waterfall_quest 0..10).
// Loc origins come from the maps (m39_53, m39_54, m39_149, m39_153, m40_154 .jm2); ids from pack/loc.pack and obj.pack.
// The SDK state has no varps, so each MILESTONE is printed on the observed effect of the step that sets the varp.
// Route notes (bun research/route-danger.ts): the gnome cellar (hobgoblins), Glarial's tomb (skeletons,
// zombies, moss giants) and the falls (shadow spiders, skeletons, fire giants max hit about 7) have aggressive NPCs
// with hunt range 1-2. The bot never fights; it eats a lobster at 7 HP or less.
import { WATERFALL_COMPLETE, WATERFALL_PUZZLE_ROOM, WATERFALL_RAISED_ROOM, waterfallWayOn } from '../../packages/workers/src/quest/resume';
import type { Session } from '../../packages/core/src/inprocess';
import { accountOf, finish, getWorld, openBot } from '../../packages/core/src/bot';
import { holdSessionEater } from '../../packages/core/src/sustain';
import { protectSessionPrayer, PROTECT } from '../../packages/core/src/prayer-guard';
import { waitTicks, waitUntil } from '../../packages/core/src/ticks';
import { canStepLocal, type FlagsAt } from '../../packages/core/src/reach';
import { applyKnownDoorBlocks, goTo, sessionWalker, walkPath, type PathPoint } from '../../packages/core/src/walk';
import { withDoorPolicy } from '../../packages/core/src/door-policy';
import { messageTally } from '../../packages/core/src/message-tally';
import { isEdible } from '../../packages/workers/src/quest/sweep-needs';
import { tombShield } from '../../packages/workers/src/quest/tomb-shield';
import { countById, countWhere } from '../../packages/core/src/inventory-count';
import { ClientProt } from '../../vendor/rs-sdk/server/webclient/src/io/ClientProt';
import { questFlags } from '../../packages/core/src/quest-status';
import { hpFloorOf } from '../../packages/core/src/hp-floor';
import { hasPlainFood } from '../../packages/core/src/eat-guard';
import { guardProtectsMelee } from '../../packages/core/src/danger';

const LOC = {
    raft: { id: 1987, x: 2509, z: 3493 },
    bookcase: { id: 1989, x: 2520, z: 3426 },
    golrieCrate: { id: 1990, x: 2548, z: 9565 },
    golrieGate: { id: 1991, x: 2515, z: 9575 },
    tombstone: { id: 1992, x: 2558, z: 3444 },
    coffin: { id: 1993, x: 2542, z: 9811 },
    chestClosed: 1994,
    chestOpen: 1995,
    chest: { x: 2530, z: 9844 },
    rock: { id: 1996, x: 2512, z: 3468 },
    ledgeDoor: { id: 2010, x: 2511, z: 3464 },
    tree: { id: 2020, x: 2512, z: 3465 },
    barrel: { id: 2022, x: 2512, z: 3463 },
    baxCrate: { id: 1999, x: 2589, z: 9888 },
    giantDoor: { id: 2002, x: 2568, z: 9893 },
    puzzleDoor: { id: 2002, x: 2566, z: 9901 },
    pillar: 2004,
    raisedDoor: { id: 2002, x: 2604, z: 9900 },
    statue: { id: 2006, x: 2565, z: 9916 },
    chalice: { id: 2014, x: 2603, z: 9910 },
};
const ITEM = { book: 292, golrieKey: 293, pebble: 294, amulet: 295, urn: 296, baxKey: 298, rope: 954, lobster: 379, air: 556, earth: 557, water: 555 };
// waterfall_pillars.rs2: one air, earth and water rune on each of these six pillars sets bits 1-18.
const PILLARS: [number, number][] = [[2569, 9910], [2569, 9912], [2569, 9914], [2562, 9910], [2562, 9912], [2562, 9914]];
const LUMBRIDGE = { x: 3222, z: 3218 };
// Max hits on the route before the fire giants are 3-5 (hobgoblins, zombies, skeletons, moss and giant skeletons,
// shadow spiders). Each lobster can only fill 10 HP, so a low threshold makes the 10 lobsters last.
const TRACE = process.env.WF_TRACE === "1";

export function waterfallFood(kind = 'lobster', eatAt?: number, count = 16) {
    const foods: Record<string, { id: number; heal: number }> = { lobster: { id: 379, heal: 12 }, salmon: { id: 329, heal: 9 }, trout: { id: 333, heal: 7 } };
    const food = foods[kind.toLowerCase()];
    if (!food || !Number.isSafeInteger(count) || count < 1 || count > 16) throw new Error('invalid Waterfall food/count');
    const threshold = eatAt ?? (food.id === 379 ? 6 : 30);
    if (!Number.isSafeInteger(threshold) || threshold < 1 || (food.id !== 379 && threshold < 23)) throw new Error('Waterfall fish threshold must retain a two-fire-giant-hit margin (>=23)');
    return { ...food, count, eatAt: threshold, crossAt: food.id === 379 && eatAt === undefined ? 9 : threshold };
}
export function needsAlmeraTravel(p: { worldX: number; worldZ: number; level: number } | null | undefined, hasAlmera: boolean): boolean {
    if (hasAlmera) return false;
    return !p || p.level !== 0 || Math.max(Math.abs(p.worldX - 2522), Math.abs(p.worldZ - 3494)) > 8;
}

// Almera wanders into the (2520,3498) alcove behind Chair (2520,3497) in her house (maps/m39_54.jm2). If she steps
// west on the tick OpNpc lands, naive server pathing stalls diagonally at (2521,3497) until talkTo times out with
// "Dialog did not open" (hosted run 50663362398 s7). A fresh talkTo runs client BFS around the chair to (2521,3498),
// and reapproach re-opens a shut house door (loc 1533 at 2525,3495) if Almera is unreachable.
export async function talkToAlmera(io: {
    guard: () => Promise<void>;
    dialogOpen: () => boolean;
    findAlmera: () => { reachable?: boolean } | null | undefined;
    reapproach: () => Promise<void>;
    talkTo: () => Promise<{ success: boolean; message?: string }>;
    onRetry?: (attempt: number, message: string) => void;
    attempts?: number;
}): Promise<{ ok: true; attempts: number } | { ok: false; attempts: number; message: string }> {
    const maxAttempts = Math.max(1, io.attempts ?? 4);
    let lastMessage = 'Dialog did not open';
    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
        await io.guard();
        if (io.dialogOpen()) return { ok: true, attempts: attempt - 1 };
        const talk = await io.talkTo();
        if (talk.success || io.dialogOpen()) return { ok: true, attempts: attempt };
        lastMessage = talk.message ?? 'Dialog did not open';
        io.onRetry?.(attempt, lastMessage);
        if (attempt < maxAttempts) {
            const npc = io.findAlmera();
            if (!npc || npc.reachable === false) await io.reapproach();
        }
    }
    return { ok: false, attempts: maxAttempts, message: lastMessage };
}

const WATERFALL_PRE_RAFT_REQS: readonly { id: number; label: string; count: number }[] = [
    { id: ITEM.rope, label: 'rope(954)x1', count: 1 },
    { id: ITEM.air, label: 'air(556)x6', count: 6 },
    { id: ITEM.earth, label: 'earth(557)x6', count: 6 },
    { id: ITEM.water, label: 'water(555)x6', count: 6 },
];

// Items that Glarial's tombstone refuses (quest_waterfall.rs2 waterfall_can_enter_glarials_tomb: gloves, staves,
// helmets, bodies, legs, shields, capes, every weapon category, arrows, runes, headless arrows, arrow shafts, bow strings,
// knives, balls of wool, needles, thread, leathers, logs, unstrung bows, clues, caskets and cannon parts, in the pack or
// worn), by name, since the item data has no category. A strict account keeps its bronze axe and the 4 balls of wool
// from Sheep Shearer in the pack (hosted runs 47477392843 and 47478051881: "But nothing happens." at the tombstone).
const TOMB_BANNED = /\b(mystic|greaves|(?:bronze|iron|steel|black|mithril|adamant) boots|gloves|gauntlets|vambraces|staff|wand|helm|coif|hat|platebody|chainbody|body|platelegs|plateskirt|chaps|shield|kiteshield|cape|sword|scimitar|longsword|dagger|mace|warhammer|battleaxe|axe|pickaxe|crossbow|javelin|spear|halberd|claws|scythe|bow|shortbow|longbow|darts?|knife|knives|arrows?|bolts|rune|shaft|string|wool|needle|thread|leather|logs|clue|casket|cannon)\b/i;
export const tombBanned = (name: string | undefined) => !!name && TOMB_BANNED.test(name);

// A resume at stage 8 has the runes on the pillars already.
export function waterfallPreRaftMissing(inv: readonly { id: number; count?: number }[], stage = 0): string[] {
    const counts = new Map<number, number>();
    for (const item of inv) {
        counts.set(item.id, (counts.get(item.id) ?? 0) + (item.count ?? 1));
    }
    return WATERFALL_PRE_RAFT_REQS.filter(req => (stage < 8 || req.id === ITEM.rope) && (counts.get(req.id) ?? 0) < req.count).map(req => req.label);
}

// A resume outside the falls (waterfallWayOn 'ledge') goes back in by the ledge door with
// the pre-raft kit, Glarial's amulet (pack or worn, quest_waterfall.rs2:264) and the urn.
export function waterfallLedgeMissing(held: readonly { id: number; count?: number }[], stage = 0): string[] {
    const missing = waterfallPreRaftMissing(held, stage);
    for (const [id, label] of [[ITEM.amulet, 'amulet(295)x1'], [ITEM.urn, 'urn(296)x1']] as const) {
        if (!held.some(i => i.id === id)) missing.push(label);
    }
    return missing;
}

/** Prayer points in the middle of the hall that pay for one spider attack on the way to the double door: 5 before it, half, 3 after it. */
const WATERFALL_HALL_PRAYER = 24;
// The East Ardougne altar is on the way to the tomb, and from the tomb it is a trip of its own (about 140 ticks more). So
// the points of the tomb and of the crate trip come from the stop before the tomb. The tomb takes about 15 of 47. In the
// falls three spider attacks halve the rest, and the crossing prays again with 47 points at the start as with 32.
export const WATERFALL_TOMB_PRAYER = 43;
export const WATERFALL_FALLS_PRAYER = 28;
/** The reward is 343,750 Attack XP. A blow at a rat on the way in gives 100. */
const WATERFALL_REWARD_MIN = 300_000;
/** The points of about 75 ticks with Protect from Melee, a fifth of a point each, and a reserve. */
const TOMB_STEADY_PRAYER = 20;
/** The walk from the crate with a skeleton takes 13 to 20 ticks, and a point goes every 5. */
const SKELETON_WALK = 24;
// The prayer points that the crossing keeps in reserve: below this the fire giant room is not entered.
export const WATERFALL_CROSS_PRAYER = 8;
// Each shadow spider attack takes half the prayer points, hit or miss (shadow_spider.rs2 shadow_spider_drain:
// stat_sub(prayer, divide(stat(prayer), 2))). The live MoreHaggis run met three on the crate trip: 46 -> 23 -> 12 -> 6.
export function prayerAfterSpiders(points: number, attacks: number): number {
    let p = Math.max(0, points);
    for (let i = 0; i < attacks; i++) p -= Math.floor(p / 2);
    return p;
}
/**
 * The rat beside the ledge door whose attack keeps the shadow spiders off. In single-way combat no NPC attacks a player
 * that another NPC attacked in the last 8 ticks (npc_check_notcombat), and the spider part of the hall is a run of about 6.
 * A rat that has gone in among the spiders does not count.
 */
export function waterfallShieldRat<T extends { name: string }>(npcs: readonly T[], at: { x: number; z: number }): T | null {
    const x = (n: any): number => n.tileX ?? n.x, z = (n: any): number => n.tileZ ?? n.z;
    const away = (n: T): number => Math.max(Math.abs(x(n) - at.x), Math.abs(z(n) - at.z));
    return npcs.filter(n => /^rat$/i.test(n.name) && z(n) <= 9868 && away(n) <= 7).sort((a, b) => away(a) - away(b))[0] ?? null;
}
/** The rat for the shield where no shadow spider is two tiles or less from it or nearer than it: such a spider halves the points before the rat hits. */
export function waterfallLoneRat<T extends { name: string }>(npcs: readonly T[], at: { x: number; z: number }): T | null {
    const x = (n: any): number => n.tileX ?? n.x, z = (n: any): number => n.tileZ ?? n.z;
    const gap = (a: any, b: any): number => Math.max(Math.abs(x(a) - x(b)), Math.abs(z(a) - z(b)));
    const spiders = npcs.filter(n => /^shadow spider$/i.test(n.name));
    return waterfallShieldRat(npcs.filter(n => !/^rat$/i.test(n.name) || !spiders.some(p => gap(p, n) <= 2 || gap(p, at) < gap(n, at))), at);
}
/** Whether the walk with the skeleton goes on: to its end tile, there until a fresh hit, and never past its ticks or its floor of points. */
export function skeletonWalkGoesOn({ ticks, points, age, there }: { ticks: number; points: number; age: number; there: boolean }): boolean {
    return ticks < SKELETON_WALK && points >= WATERFALL_CROSS_PRAYER && (there ? age > 1 && age < 7 : age < 7);
}
/**
 * The next move of that walk. A skeleton hits every 4 ticks when it is one tile away. A rat, a spider or the door can hold it up behind the
 * corner of the hall: the account stood two tiles away until the last hit was 7 ticks old, and four of six plays of hosted run 52965806652
 * then paid for the altar. So with the next hit due it goes back beside the skeleton.
 */
export function skeletonWalkMove(gap: number, age: number): 'on' | 'wait' | 'back' {
    if (age >= 4) return gap > 1 ? 'back' : 'wait';
    return gap <= 2 ? 'on' : 'wait';
}
/** One step on the way from the crate in the east to the hall, for a walk with a skeleton beside the player. */
export function crateWayStep(x: number, z: number): { x: number; z: number } {
    if (z > 9881) return { x: Math.min(2589, x + 1), z: z - 1 };
    if (z > 9877) return { x: Math.max(2585, x - 1), z: z - 1 };
    return { x: x - 1, z: 9876 };
}
// A resume outside the falls prays at the East Ardougne altar before the raft when two spider attacks on the way to the
// double door would leave less than the reserve: a trip back out from the door costs the ledge exit and a second entry.
export function waterfallEntryNeedsAltar(points: number): boolean {
    return prayerAfterSpiders(points, 2) < WATERFALL_CROSS_PRAYER;
}

/** The tile that a run to the chest ends on. */
export const TOMB_CHEST_STAND = { x: 2531, z: 9844 };
export const TOMB_LADDER_STAND = { x: 2556, z: 9843 };
/** Beside the coffin on the side of the way in: 7 tiles from the start of its guardian, who lets a player go beyond 6. */
export const TOMB_COFFIN_STAND = { x: 2543, z: 9812 };
const inGlarialsTomb = (x: number, z: number): boolean => x >= 2520 && x <= 2560 && z >= 9795 && z <= 9850;
/**
 * A level 84 giant of the tomb lands about 1 attack in 28 through Protect from Melee (roving_tomb.rs2 ai_opplayer2 rolls
 * again against magic defence), for up to 14 of the 10 Hitpoints. After such a hit with no food left, the way out is the
 * same walk as the way on, and the prayer still stops the other attacks. So the visit goes on: an escape ends the run.
 * The prayer guard has the prayer off between attacks, so its cover counts as the prayer. The ground of the tombstone has
 * no monster and counts too: the HP floor acts for 16 ticks after a hit.
 */
export function tombGoesOn(state: any, food: boolean): boolean {
    const p = state?.player;
    if (food || !p) return false;
    if (p.worldX >= 2550 && p.worldX <= 2564 && p.worldZ >= 3438 && p.worldZ <= 3450) return true;
    return inGlarialsTomb(p.worldX, p.worldZ) && (state.prayers?.prayerPoints ?? 0) > 0
        && (state.prayers?.activePrayers?.[PROTECT.melee] === true || guardProtectsMelee(state));
}

/**
 * On the way out of the falls at 0 prayer points the flee guard counts each spider at its full hit, and its stop ended a
 * row at 10 of 10 Hitpoints, one tick before the ledge exit. The way out is the escape, so nothing cuts it off. The walk
 * from the barrel to the altar passes four Moss giants, and the last point can run out beside them (hosted run 52697460848
 * seed 13, tick 1214). The box goes on past them for the 16 ticks that the HP floor acts after a hit.
 */
export function fallsWayOut(state: any, food: boolean): boolean {
    const p = state?.player;
    if (food || !p) return false;
    const { worldX: x, worldZ: z } = p;
    return (x >= 2550 && x <= 2610 && z >= 9855 && z <= 9925) || (x >= 2535 && x <= 2600 && z >= 3350 && z <= 3420);
}
/**
 * The guards leave the falls to this script when the pack has nothing left that the HP floor eats. With 10 Hitpoints the
 * line of a spider (two hits of 5) is the maximum, so each hit starts a flee and an escape at full Hitpoints. Both hold
 * the walk between the spiders, and the next door is a few tiles on (hosted route 52696001101 seed 14, tick 2390).
 */
export function goOnInFalls(s: Pick<Session, 'sdk'>): void {
    const floor = hpFloorOf(s);
    floor?.configure({ plannedLowHp: () => fallsWayOut(s.sdk.getState(), floor.feeds()) });
}

const WF_BANK = { x: 2654, z: 3283 };
const RUNE_DROP_TILE = { x: 2557, z: 3444 };
const DROP_RUNES = [556, 557, 555];
// A walk can report arrival while its final step is pending. Bind the dropped
// stacks to a settled tile and paired inventory/ground observations.
export async function dropWaterfallRunes(s: Session, stop: () => boolean, budget = 24) {
    if (!Number.isSafeInteger(budget) || budget < 3 || budget > 24) throw Error('Waterfall rune drop budget must be3..24');
    const start = s.tick();
    const state = () => s.sdk.getState();
    const atTile = () => {
        const p = state()?.player;
        return p?.level === 0 && p.worldX === RUNE_DROP_TILE.x && p.worldZ === RUNE_DROP_TILE.z;
    };
    const held = (id: number) => countById((state()?.inventory ?? []), id);
    const ground = (id: number) => countWhere((state()?.groundItems ?? []), i => i.id === id && i.x === RUNE_DROP_TILE.x && i.z === RUNE_DROP_TILE.z);
    const evidence = () => ({ tick: s.tick(), player: state()?.player, held: DROP_RUNES.map(id => ({ id, count: held(id) })), ground: state()?.groundItems?.filter(i => DROP_RUNES.includes(i.id)) });
    const check = () => {
        if (stop() || s.tick() - start >= budget || !state()?.player || !Array.isArray(state()?.inventory)
            || !Array.isArray(state()?.groundItems) || state()?.player?.isDead || s.sdk.getStateAge() > 5000)
            throw Error(`Waterfall rune drop stopped/stale/deadline ${JSON.stringify(evidence())}`);
    };
    const observe = async (pred: () => boolean, label: string) => {
        if (!await waitUntil(s, () => { check(); return pred(); }, { timeoutTicks: Math.max(1, budget - (s.tick() - start)) }))
            throw Error(`Waterfall ${label} unobserved ${JSON.stringify(evidence())}`);
        check();
    };
    check();
    if (!atTile()) {
        const walk = await s.direct({ type: 'walkTo', ...RUNE_DROP_TILE, running: true, reason: 'SDK' }) as { success?: boolean; message?: string };
        check();
        if (walk.success === false && !atTile()) throw Error(`Waterfall drop-tile walk refused: ${walk.message}`);
    }
    let stable = 0, lastTick = -1;
    await observe(() => {
        const tick = state()?.tick;
        if (tick === undefined || tick === lastTick) return false;
        lastTick = tick;
        stable = atTile() ? stable + 1 : 0;
        return stable >= 2;
    }, 'stable rune drop tile');
    if (DROP_RUNES.some(id => held(id) !== 6 || ground(id) !== 0))
        throw Error(`Waterfall rune drop needs six owned runes and an empty tile ${JSON.stringify(evidence())}`);
    const rows = state()!.inventory.filter(i => DROP_RUNES.includes(i.id));
    const replies = await Promise.all(rows.map(row => s.direct({ type: 'dropItem', slot: row.slot, reason: 'SDK' })));
    check();
    if (replies.some(reply => (reply as { success?: boolean }).success !== true))
        throw Error(`Waterfall rune drop dispatch refused ${JSON.stringify({ replies, ...evidence() })}`);
    await observe(() => atTile() && DROP_RUNES.every(id => held(id) === 0 && ground(id) === 6), 'owned rune drop credit');
    const receipt = { ...RUNE_DROP_TILE, tick: s.tick(), counts: DROP_RUNES.map(id => ({ id, count: ground(id) })) };
    console.log(`WATERFALL_RUNE_DROP ${JSON.stringify(receipt)}`);
    return receipt;
}
export function waterfallAssets(s: Session): Map<number, number> {
    const counts = new Map<number, number>();
    for (const i of [...s.sdk.getInventory(), ...s.sdk.getEquipment(), ...(s.sdk.getState()?.bank?.items ?? [])]) counts.set(i.id, (counts.get(i.id) ?? 0) + i.count);
    return counts;
}
export async function bankWaterfallPack(s: Session) {
    if (!(await s.bot.openBank()).success) throw new Error('Waterfall bank open failed');
    for (const id of new Set(s.sdk.getInventory().map(i => i.id))) {
        const item = s.sdk.getInventory().find(i => i.id === id)!;
        await s.bot.depositItem(item, -1);
        if (s.sdk.getInventory().some(i => i.id === id)) throw new Error(`Waterfall bank deposit incomplete id=${id}`);
    }
    await waitTicks(s, 1);
}
export async function prepareWaterfallPack(s: Session, food: ReturnType<typeof waterfallFood>) {
    const p = s.sdk.getState()?.player;
    if (!p || p.level !== 0 || Math.max(Math.abs(p.worldX - WF_BANK.x), Math.abs(p.worldZ - WF_BANK.z)) > 8) throw new Error('Waterfall Mighty preparation requires Ardougne south bank start');
    if (!(await s.bot.openBank()).success) throw new Error('Waterfall initial bank failed');
    await waitTicks(s, 1);
    const initial = waterfallAssets(s);
    await bankWaterfallPack(s); await s.bot.closeBank();
    for (const item of [...s.sdk.getEquipment()]) if (!(await s.bot.unequipItem(item)).success) throw new Error(`Waterfall cannot store worn ${item.name}`);
    await bankWaterfallPack(s);
    try {
        for (const [id, count] of [[954, 2], [556, 6], [557, 6], [555, 6], [food.id, food.count]]) {
            const item = s.sdk.getState()?.bank?.items.find(i => i.id === id);
            if (!item || item.count < count) throw new Error(`Waterfall owned input shortfall id=${id} need=${count}`);
            await s.bot.withdrawItem(item, count, { asNote: false });
            const actual = countById(s.sdk.getInventory(), id);
            if (actual !== count) throw new Error(`Waterfall withdrawal shortfall id=${id} actual=${actual}`);
        }
        if (s.sdk.getInventory().length > 23) throw new Error('Waterfall staged pack exceeds23slots');
    } catch (e) { await bankWaterfallPack(s); throw e; }
    finally { await s.bot.closeBank(); }
    return initial;
}
export function waterfallConserved(initial: ReadonlyMap<number, number>, final: ReadonlyMap<number, number>, foodId: number, eaten: number) {
    return [...initial].every(([id,n]) => (final.get(id) ?? 0) >= n - ([556,557,555].includes(id) ? 6 : id === foodId ? eaten : 0));
}

/** Wears the amulet of Glarial and searches the chest again: it looks for an amulet in the pack only (quest_waterfall.rs2
 *  glarials_chest_open). The statue takes one, and the other opens the falls for the fire giants of the Slayer row, which else
 *  goes back to the tomb: its first fire giant task took 228 ticks more on the way than a later one. True with both. */
export async function takeSpareAmulet(s: Session, search: () => Promise<unknown>, stop: () => boolean): Promise<boolean> {
    const held = () => s.sdk.getInventory().find(i => i.id === ITEM.amulet);
    const first = held();
    if (!first || s.sdk.getEquipment().some(i => i.id === ITEM.amulet)) return false;
    if (!(await s.bot.equipItem(first)).success || stop()) return false;
    await search();
    await waitUntil(s, () => !!held() || stop(), { timeoutTicks: 6 });
    return !!held();
}

/** The chest of the tomb still has a use: the amulet for the statue or the spare one of takeSpareAmulet is missing. */
export const wantsTombChest = (pack: readonly { id: number; count: number }[], worn: readonly { id: number }[]): boolean =>
    countById(pack, ITEM.amulet) + (worn.some(i => i.id === ITEM.amulet) ? 1 : 0) < 2;

/** The statue takes the amulet from the pack. */
export async function packAmulet(s: Session): Promise<void> {
    const worn = s.sdk.getEquipment().find(i => i.id === ITEM.amulet);
    if (worn && !s.sdk.getInventory().some(i => i.id === ITEM.amulet)) await s.bot.unequipItem(worn);
}

// Walking into view cannot open a chest or climb a ladder. Resolve it on arrival
// so the interaction goes out before waiting for its effect.
export async function waterfallApproach<T>(find: () => T | undefined, walk: () => Promise<unknown>): Promise<T | undefined> {
    const visible = find();
    if (visible) return visible;
    await walk();
    return find();
}

export function waterfallResumeAtBookcase(p: { worldX: number; worldZ: number; level: number } | undefined) {
    return !!p && p.level === 1 && Math.abs(p.worldX - 2519) <= 3 && Math.abs(p.worldZ - 3427) <= 3;
}

export type WaterfallBurstToken = 'R' | number;
// Verified against almera.rs2:3-17 (6 tokens leave page 7 "Would you? You are kind..." open for proofSeen).
export const WATERFALL_ALMERA_BURST: readonly WaterfallBurstToken[] = ['R', 'R', 2462, 'R', 'R', 'R'];
// Verified against quest_waterfall.rs2:171 / hudon.rs2:14-24 (7 continues leave "I'm fine alone." open for proofSeen).
export const WATERFALL_HUDON_BURST: readonly WaterfallBurstToken[] = ['R', 'R', 'R', 'R', 'R', 'R', 'R'];
// Verified against king_bolren.rs2:8-35 + talk-plans.json["quest-tree"]["bolren 1"].
export const WATERFALL_BOLREN_START_PLAN: readonly WaterfallBurstToken[] = [
    'R', 'R', 'R', 'R', 'R', 2462, 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 2461, 'R', 'R', 'R', 'R', 'R',
];

export function canUseBolrenMazeExit(explicit: boolean | undefined, mighty: boolean, treeState: string | undefined): boolean {
    return (explicit ?? !mighty) && treeState === 'not started';
}

export function sendWaterfallDialogBurst(s: Session, tokens: readonly WaterfallBurstToken[]): number {
    if (!tokens.length || process.env.Q_BURST === '0') return 0;
    const c: any = (s as any).client;
    if (!c || typeof c.writeOpcode !== 'function' || !c.out) return 0;
    for (const tok of tokens) {
        if (tok === 'R') {
            c.writeOpcode(ClientProt.RESUME_PAUSEBUTTON);
            c.out.p2(c.chatModalId !== -1 ? c.chatModalId : 0);
        } else {
            c.writeOpcode(ClientProt.IF_BUTTON);
            c.out.p2(tok);
        }
    }
    c.flush?.();
    return Math.ceil(tokens.length / 5);
}

// A shut chat window does not prove that the server reached a quest assignment. These
// mandatory conversations require a line AFTER that assignment and a closed final page.
export async function waterfallDialogue(s: Session, opts: {
    proof: RegExp;
    choices?: RegExp[];
    burst?: { when: RegExp; tokens: readonly WaterfallBurstToken[] };
    maxTicks: number;
    stop?: () => boolean;
}) {
    let proofSeen = false;
    let bursted = false;
    const trace: unknown[] = [];
    let last = '';
    // Capture on publication too: an awaited click can span several observations.
    const observe = () => {
        const d: any = s.sdk.getDialog();
        const text = d?.isOpen ? [d.text ?? '', ...(d.allComponents ?? []).map((c: any) => c.text ?? '')].join(' ') : '';
        if (opts.proof.test(text)) proofSeen = true;
        const page = { tick: s.tick(), pageId: d?.pageId, open: !!d?.isOpen, waiting: !!d?.isWaiting, text,
            options: d?.options ?? [] };
        const key = JSON.stringify({ ...page, tick: 0 });
        if (key !== last) { trace.push(page); last = key; }
    };
    const off = s.onTick(observe);
    try {
    for (let tick = 0; tick < opts.maxTicks; tick++) {
        const d: any = s.sdk.getDialog();
        observe();
        if (opts.stop?.()) return { ok: false, proofSeen, reason: 'stopped', trace };
        if (proofSeen && !d?.isOpen && !d?.isWaiting) return { ok: true, proofSeen, reason: 'proved', trace };
        if (d?.isOpen && !d.isWaiting) {
            const text = [d.text ?? '', ...(d.allComponents ?? []).map((c: any) => c.text ?? '')].join(' ');
            if (!bursted && opts.burst && opts.burst.when.test(text)) {
                bursted = true;
                const drain = sendWaterfallDialogBurst(s, opts.burst.tokens);
                if (drain > 0) {
                    trace.push({ tick: s.tick(), burst: opts.burst.tokens.length, drain });
                    await waitTicks(s, drain);
                    continue;
                }
            }
            const options: any[] = d.options ?? [];
            // BUTTON_OK=1 is a choice; BUTTON_CONTINUE=6 is a pause page
            // (lite/actions.ts). Never send bare RESUME to an unanswered choice.
            const choices = options.filter(o => o.buttonType === 1 || !/^\s*(click here to )?continue\s*$/i.test(o.text ?? '') && o.buttonType !== 6);
            const selected = choices.find(o => opts.choices?.some(re => re.test(o.text ?? '')));
            if (choices.length && !selected) return { ok: false, proofSeen, reason: 'unexpected choice', trace };
            const index = selected?.index ?? options.find(o => o.buttonType === 6)?.index ?? 0;
            const reply = await s.sdk.sendClickDialog(index);
            trace.push({ tick: s.tick(), index, reply });
        }
        await waitTicks(s, 1);
    }
    return { ok: false, proofSeen, reason: 'mandatory progress not observed', trace };
    } finally { off(); }
}

export interface WaterfallFood {
    id: number;
    heal: number;
    count: number;
    eatAt: number;
    crossAt: number;
}

export interface WaterfallOptions {
    session?: Session;
    stop?: () => boolean;
    cap?: number;
    food?: WaterfallFood;
    mighty?: boolean;
    resumeHudon?: boolean;
    exitFalls?: boolean;
    keepAlive?: boolean;
    protectMelee?: boolean;
    tombHoldIds?: readonly number[];
    looseRailing?: boolean;
    superEnergy?: boolean;
    bolrenExit?: boolean;
}

export async function runWaterfall(opts: WaterfallOptions = {}): Promise<{ attackXp: number; strengthXp: number; ticks: number }> {
const MIGHTY = opts.mighty ?? process.env.WF_MIGHTY === '1';
/**
 * WATERFALL_QUIET=1: the way through the falls hall between the spiders, the rat as a shield up to the middle of the hall, and the level
 * pages closed at once. An order asks for it by name (StrengthOnly). Each other player keeps the way that its own runs proved.
 */
const QUIET = process.env.WATERFALL_QUIET === '1';
const RESUME_HUDON = opts.resumeHudon ?? process.env.WF_RESUME_HUDON === '1';
if (RESUME_HUDON && !MIGHTY) throw new Error('WF_RESUME_HUDON requires WF_MIGHTY=1');
const CAP = opts.cap ?? 4000;
const FOOD = opts.food ?? waterfallFood(process.env.WF_FOOD ?? 'lobster', process.env.WF_EAT_AT ? Number(process.env.WF_EAT_AT) : undefined, Number(process.env.WF_FOOD_COUNT ?? 16));
let s: Session;
let giantCover: { release(): void } | undefined;
// quest-sweep stages the kit in its own login and offers that session (packages/workers/src/quest/sweep-travel.ts handOver).
const handoff = globalThis as { QUEST_SESSION?: Session; QUEST_SESSION_TAKEN?: () => void };
if (opts.session) {
    s = opts.session;
} else if (handoff.QUEST_SESSION) {
    s = handoff.QUEST_SESSION;
    handoff.QUEST_SESSION_TAKEN?.();
} else {
    if (!process.argv[2] || /^(haggis|main)$/i.test(process.argv[2])) throw new Error('explicit non-reserved Waterfall account required');
    s = await openBot(process.argv[2]!);
}
// A quest session has no eat guard (packages/core/src/eat-guard.ts). The hold has no release.
holdSessionEater(s.sdk);
let off: (() => void) | undefined;
try {
    await waitTicks(s, opts.session ? 0 : 5);
    const st = (): any => s.sdk.getState();
    const pos = (): any => st()?.player;
    const inv = (): any[] => st()?.inventory ?? [];
    const hp = (): number => s.sdk.getSkill('Hitpoints')?.level ?? 0;
    const atkXp = (): number => s.sdk.getSkillXp('Attack') ?? 0;
    const strXp = (): number => s.sdk.getSkillXp('Strength') ?? 0;
    const cnt = (id: number): number => countById(inv(), id);
    const has = (id: number): boolean => cnt(id) > 0;
    const cheb = (x: number, z: number): number => { const p = pos(); return p ? Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) : 999; };
    const near = (x: number, z: number, r: number): boolean => cheb(x, z) <= r;
    const inBox = (x0: number, z0: number, x1: number, z1: number): boolean => {
        const p = pos();
        return !!p && p.worldX >= x0 && p.worldX <= x1 && p.worldZ >= z0 && p.worldZ <= z1;
    };
    const inBoxXZ = (x: number, z: number, x0: number, z0: number, x1: number, z1: number): boolean => x >= x0 && x <= x1 && z >= z0 && z <= z1;
    const dialogOpen = (): boolean => !!s.sdk.getDialog()?.isOpen;
    const pages: string[] = [];
    const capturePage = (): void => {
        const d: any = s.sdk.getDialog();
        if (!d?.isOpen) return;
        const text = [d.text ?? '', ...(d.allComponents ?? []).map((c: any) => c.text ?? '')].join(' ');
        if (text && pages[pages.length - 1] !== text) { pages.push(text); if (pages.length > 400) pages.shift(); }
    };
    const sawText = (re: RegExp): boolean => {
        capturePage();
        if (pages.some(p => re.test(p))) return true;
        const d: any = s.sdk.getDialog();
        if (d?.text && re.test(d.text)) return true;
        return (st()?.recentDialogs ?? []).some((e: any) => re.test((e.text ?? []).join(' ')));
    };
    // Counts matching game messages; a step is done when the count rises past a count taken before the send. The tally
    // keeps every message seen, past the client's 50-message window; the tick hook reads it each tick.
    const tally = messageTally(() => st()?.gameMessages);
    const msgCount = tally.count;

    // Auto retaliate off (controls:com_3 = component 151): a hit never turns a walk or a loc click into a fight.
    if (MIGHTY) {
        if (st()?.autoRetaliateEnabled === undefined) throw new Error('Waterfall needs observed auto-retaliate state');
        if (st()?.autoRetaliateEnabled) await s.direct({ type: 'clickComponent', componentId: 151, reason: 'SDK' });
        if (!await waitUntil(s, () => st()?.autoRetaliateEnabled === false, { timeoutTicks: 5 })) throw new Error('Waterfall auto-retaliate off not observed');
    } else await s.direct({ type: 'clickComponent', componentId: 151, reason: 'SDK' });
    const atk0 = atkXp();
    const str0 = strXp();
    const p0 = pos();
    const life0 = p0?.lifeId;
    const respawn0 = p0?.respawnCount ?? 0;
    const t0 = s.tick();
    const T = (): number => s.tick() - t0;
    let died = false;
    let hpMin = hp();
    let eats = 0;
    let lastEat = -10;
    let last = p0;
    const jumps: string[] = [];
    const done = new Set<number>();
    // Prayer points, Hitpoints and food at each milestone: the drain of each phase, to size the prayer and food supply
    // (route chain 50042455699 seed 9 reached the return crossing with 3 of 47 points and no food).
    const prayerHp = (): string => {
        return `pray=${s.sdk.getState()?.prayers?.prayerPoints ?? -1} hp=${hp()} food=${cnt(FOOD.id)}`;
    };
    const milestone = (step: number): void => {
        if (done.has(step)) return;
        done.add(step);
        console.log(`MILESTONE ${step} ${T()} ${prayerHp()}`);
    };

    // Fire giants max hit 11 (str 65, bonus 31) against 10 HP. While `crossing` their room, eat at any lost HP.
    let crossing = false;
    // The server drops an eat sent during a scripted delay (ladder, coffin, gate) with no message, and every eat
    // clears the pending interaction. So an eat counts only when the lobster count falls; `lastEat` is that tick.
    // An eat that did not land is sent again after 2 ticks.
    let eatSentAt = -99;
    let eatCount0 = 0;
    const eatPending = (): boolean => eatSentAt >= 0;
    const eatNow = (): boolean => {
        const food = inv().find(i => i.id === FOOD.id);
        if (!food || eatPending()) return false;
        const op = food.optionsWithIndex?.find((o: any) => /^eat$/i.test(o.text))?.opIndex ?? 1;
        eatSentAt = s.tick();
        eatCount0 = cnt(FOOD.id);
        void s.direct({ type: 'useInventoryItem', slot: food.slot, optionIndex: op, reason: 'SDK' });
        return true;
    };
    const eatCheck = (): void => {
        if (!eatPending()) return;
        if (cnt(FOOD.id) < eatCount0) { eats++; lastEat = s.tick(); eatSentAt = -99; }
        else if (s.tick() - eatSentAt >= 2) eatSentAt = -99;
    };

    // Every tick: death watch, jump log, and the eat reflex (a direct op, so it never waits behind a bot.* action).
    let lastPrayDrink = -10;
    let lastPfmToggle = -10;
    let lastThreat = -99;
    let lastEnergyDrink = -10;
    off = s.onTick(() => {
        tally.pull();
        capturePage();
        const p = pos();
        const h = hp();
        if (h > 0 && h < hpMin && h <= 4) {
            const ns = (st()?.nearbyNpcs ?? []).filter((n: any) => n.distance <= 3).map((n: any) => `${n.name}@${n.tileX ?? n.x},${n.tileZ ?? n.z}${n.inCombat ? "*" : ""}`).join(" ");
            console.log(`WARN hp ${h} at ${T()} ${p?.worldX},${p?.worldZ},${p?.level} foodId=${FOOD.id} foodLeft=${cnt(FOOD.id)} lobsters=${cnt(379)} near: ${ns}`);
        }
        if (h > 0) hpMin = Math.min(hpMin, h);
        if (p?.isDead || (p && p.respawnCount > respawn0) || (p && life0 !== undefined && p.lifeId !== life0)) died = true;
        if (p && last && Math.max(Math.abs(p.worldX - last.worldX), Math.abs(p.worldZ - last.worldZ)) > 20) {
            jumps.push(`${T()}:${last.worldX},${last.worldZ}->${p.worldX},${p.worldZ},${p.level}`);
            if (Math.max(Math.abs(p.worldX - LUMBRIDGE.x), Math.abs(p.worldZ - LUMBRIDGE.z)) <= 15) died = true;
        }
        if (p) last = p;
        if (TRACE && crossing && p) {
            const ns = (st()?.nearbyNpcs ?? []).filter((n: any) => n.distance <= 8).map((n: any) => `${n.name[0]}${n.index}@${n.tileX ?? n.x},${n.tileZ ?? n.z}${n.inCombat ? '*' : ''}t${n.targetIndex}`).join(' ');
            const hits = (st()?.combatEvents ?? []).filter((e: any) => e.tick >= s.tick() - 1 && e.type === 'damage_taken').map((e: any) => `${e.sourceIndex}:${e.damage}`).join(',');
            console.log(`TRACE ${T()} ${p.worldX},${p.worldZ} hp=${h} hits=${hits} ${ns}`);
        }
        if (opts.superEnergy && p && (p.runEnergy ?? 100) <= 65 && s.tick() - lastEnergyDrink >= 3) {
            const ep = inv().find(i => [3016, 3018, 3020, 3022].includes(i.id));
            if (ep) { lastEnergyDrink = s.tick(); void s.direct({ type: 'useInventoryItem', slot: ep.slot, optionIndex: 1, reason: 'SDK' }); }
        }
        if (opts.protectMelee && p) {
            const pfmOn = !!st()?.prayers?.activePrayers?.[14];
            const prayPts = st()?.prayers?.prayerPoints ?? 0;
            const inDangerZone = (p.worldZ > 6400 && !inBox(2502, 9576, 2523, 9593))
                || (p.worldX >= 2500 && p.worldX <= 2555 && p.worldZ >= 3138 && p.worldZ <= 3195);
            if (inDangerZone && prayPts <= 8 && s.tick() - lastPrayDrink >= 3) {
                const pot = inv().find(i => [2434, 139, 141, 143].includes(i.id));
                if (pot) { lastPrayDrink = s.tick(); void s.direct({ type: 'useInventoryItem', slot: pot.slot, optionIndex: 1, reason: 'SDK' }); }
            }
            // Protect from Melee drains points while it is on: held for the whole dungeon it spent all 41 points before
            // the exit through the fire giant room (route run 47656663895 seed 7, points [41,0], 7 giant hits, hp-floor
            // stop after the quest was complete). So it is on only while an NPC that fights is within 7 tiles, or a hit
            // just landed, and for 4 ticks after.
            const near = (st()?.nearbyNpcs ?? []).some((n: any) => n.distance <= 7 && (n.combatLevel ?? 0) > 0);
            const hit = (st()?.combatEvents ?? []).some((e: any) => e.tick >= s.tick() - 1 && e.type === 'damage_taken');
            if (inDangerZone && (near || hit)) lastThreat = s.tick();
            const wantPfm = inDangerZone && s.tick() - lastThreat <= 4;
            if (process.env.PRAYER_GUARD === '0' && pfmOn !== wantPfm && (!wantPfm || prayPts > 0) && s.tick() - lastPfmToggle >= 2) {
                lastPfmToggle = s.tick();
                void s.direct({ type: 'togglePrayer', prayerIndex: 14, reason: 'SDK' });
            }
        }
        eatCheck();
        if (h > 0 && h <= (crossing ? FOOD.crossAt : FOOD.eatAt)) eatNow();
    });

    const detail = (): string => {
        const p = pos();
        const msgs = (st()?.gameMessages ?? []).filter((m: any) => m.type === 0).slice(-4).map((m: any) => m.text).join(' / ');
        return `at=${p?.worldX},${p?.worldZ},${p?.level} ticks=${T()} hpMin=${hpMin} eats=${eats} foodId=${FOOD.id} foodLeft=${cnt(FOOD.id)} lobsters=${cnt(379)} died=${died} milestones=${[...done].join(',')} jumps=${jumps.join(';')} msgs=${msgs}`;
    };
    const fail = async (why: string): Promise<never> => {
        off?.();
        console.log(`RATE attack ${atkXp() - atk0} ${T()}`);
        const msg = `${why} ${detail()}`;
        if (opts.keepAlive || opts.session) throw new Error(msg);
        return finish([s], false, msg);
    };
    const guard = async (label: string): Promise<void> => {
        if (opts.stop?.()) await fail(`stopped during ${label}`);
        if (died) await fail(`died during ${label}`);
        if (T() > CAP) await fail(`tick cap during ${label}`);
    };

    const opLoc = (l: { id: number; x: number; z: number }, op = 1) =>
        s.direct({ type: 'interactLoc', x: l.x, z: l.z, locId: l.id, optionIndex: op, reason: 'SDK' });
    const useOnLoc = (item: number, l: { id: number; x: number; z: number }) => {
        const it = inv().find(i => i.id === item);
        if (!it) return Promise.resolve(null);
        return s.direct({ type: 'useItemOnLoc', itemSlot: it.slot, x: l.x, z: l.z, locId: l.id, reason: 'SDK' });
    };
    const findLoc = (pred: (l: any) => boolean): any =>
        (st()?.nearbyLocs ?? []).filter(pred).sort((a: any, b: any) => a.distance - b.distance)[0];
    const opIndex = (l: any, re: RegExp): number => l?.optionsWithIndex?.find((o: any) => re.test(o.text))?.opIndex ?? 1;

    // Scripted actions (p_delay) drop eats, so top up first when one hit could leave too little.
    const topUp = async (label: string, at = FOOD.eatAt + 1): Promise<void> => {
        for (let i = 0; i < 6 && hp() > 0 && hp() <= at && has(FOOD.id); i++) {
            await guard(label);
            eatNow();
            await waitTicks(s, 1);
        }
    };
    // Sends, then waits up to `ticks` for `ok`; retries. An eat clears the pending interaction, so a landed eat
    // after the send ends the wait early and the send repeats without using a try (2 ticks later, after a re-check,
    // so an action that already ran is not sent twice). "I can't reach that!" ends the wait the same way: an op sent in
    // the last tick of a walk gets it, and the same send from where the walk stops works (the trace showed the Hadley
    // stairs wait the whole 20 ticks for it). A stray dialog page is clicked through between tries.
    const outOfView = Symbol('out of view');
    const step = async (label: string, send: () => unknown, ok: () => boolean, ticks = 20, tries = 3): Promise<void> => {
        let resends = 0;
        for (let i = 0; i < tries; i++) {
            await guard(label);
            if (ok()) return;
            await topUp(label);
            if (ok()) return;
            const sentAt = s.tick();
            const unreached0 = msgCount(/can't reach that/i);
            const unreached = () => msgCount(/can't reach that/i) > unreached0;
            const sent = await send();
            await waitUntil(s, () => ok() || died || lastEat > sentAt || unreached(), { timeoutTicks: sent === outOfView ? 1 : ticks });
            if (ok()) return;
            if ((lastEat > sentAt || unreached()) && !died && resends < 15) {
                resends++;
                i--;
                await waitTicks(s, 2);
                continue;
            }
            const d: any = s.sdk.getDialog();
            if (d?.isOpen && !d.isWaiting) await s.sdk.sendClickDialog(0);
        }
        await guard(label);
        if (!ok()) await fail(`step ${label}`);
    };

    // Clicks through dialog pages: the first option matching a pattern, else "continue". Stops when ok() holds.
    const converse = async (
        pats: RegExp[],
        ok: () => boolean,
        maxTicks: number,
        bursts?: readonly { when: RegExp; tokens: readonly WaterfallBurstToken[] }[],
    ): Promise<boolean> => {
        const fired = new Set<number>();
        for (let i = 0; i < maxTicks && !died; i++) {
            if (ok()) return true;
            const d: any = s.sdk.getDialog();
            if (d?.isOpen && !d.isWaiting) {
                if (bursts?.length) {
                    const text = [d.text ?? '', ...(d.allComponents ?? []).map((c: any) => c.text ?? '')].join(' ');
                    const idx = bursts.findIndex((b, k) => !fired.has(k) && b.when.test(text));
                    if (idx >= 0) {
                        fired.add(idx);
                        const drain = sendWaterfallDialogBurst(s, bursts[idx]!.tokens);
                        if (drain > 0) {
                            await waitUntil(s, () => ok() || died, { timeoutTicks: drain });
                            continue;
                        }
                    }
                }
                const opt = (d.options ?? []).find((o: any) => pats.some(re => re.test(o.text)));
                await s.sdk.sendClickDialog(opt ? opt.index : 0);
            }
            await waitTicks(s, 1);
        }
        return ok();
    };

    // Each waypoint gets up to 4 walkTo tries from wherever the bot is.
    // Click-ahead walker (packages/core/src/walk.ts, research/walking.md): one click per tick at most, 20 tiles ahead,
    // opens shut doors on the path. bot.walkTo stays as the fallback for a leg it cannot finish.
    const walker = await sessionWalker(s as any);
    const pfMaze: any = await import('../../vendor/rs-sdk/sdk/pathfinding');
    const gridMaze: any = await import('../../vendor/rs-sdk/server/vendor/rsmod-pathfinder');
    // Inside the walled Gnome Maze, static outer-wall NPC spawns (e.g. Hill Giants outside z=3144) must not trigger guardWalk detours.
    const mazeWalker: typeof walker = {
        ...walker,
        hunters: () => [],
        danger: (level, tiles) => {
            const pr = st()?.prayers;
            if ((s.sdk.getSkill('Prayer')?.baseLevel ?? 1) >= 43 && (pr?.prayerPoints ?? 0) > 0) {
                return { verdict: 'clear', start: false, summary: { zone: '', damage: 0, need: 0, needHeal: 0 } };
            }
            return walker.danger!(level, tiles);
        },
        planAsync: undefined,
        plan: (level, from, to) => {
            pfMaze.initPathfinding();
            const blocks = applyKnownDoorBlocks(s.sdk, level, from, to).map((b: any) =>
                b.whenAxis === undefined ? { ...b, ...pfMaze.getDoorAt(b.level, b.x, b.z) } : b,
            );
            return withDoorPolicy(gridMaze, blocks, () =>
                pfMaze.findLongPath(level, from.x, from.z, to.x, to.z, 500, (s.sdk as any).temporaryDoorBlocks?.active?.() ?? []),
            );
        },
    };
    let walkTicks = 0;
    const fast = async (pts: PathPoint[], look?: number, reclickAt?: number): Promise<number> => {
        const at = pos();
        // The danger check refuses a walk at low Hitpoints. In the tomb the prayer holds, and no way out is safer.
        const deps = at && inGlarialsTomb(at.worldX, at.worldZ) ? { ...walker, danger: mazeWalker.danger! } : walker;
        const r = await walkPath(deps, pts, {
            ...(look !== undefined ? { look } : {}),
            ...(reclickAt !== undefined ? { reclickAt } : {}),
            stop: () => died || T() > CAP || !!opts.stop?.(),
        });
        walkTicks += r.ticks;
        return r.ok ? pts.length : r.next;
    };
    const walkPt = async (x: number, z: number, tol: number): Promise<boolean> => {
        if (!near(x, z, tol + 1)) await fast([{ x, z, tol }]);
        for (let i = 0; i < 3 && !near(x, z, tol + 1); i++) {
            await guard(`walk ${x},${z}`);
            await fast([{ x, z, tol }], 8, 2);
            if (!near(x, z, tol + 1)) {
                await s.direct({ type: 'walkTo', x, z, running: true, reason: 'SDK' });
                await waitUntil(s, () => near(x, z, tol + 1) || died, { timeoutTicks: 15 });
            }
        }
        return near(x, z, tol + 1);
    };
    const walk = async (label: string, pts: [number, number, number][]): Promise<void> => {
        const next = await fast(pts.map(([x, z, tol]) => ({ x, z, tol })));
        for (const [x, z, tol] of pts.slice(next)) if (!(await walkPt(x, z, tol))) await fail(`walk ${label} ${x},${z}`);
    };
    // Client-routed run through waypoints: one walk click per leg, sent again when the bot stands still for 2 ticks or
    // an eat landed. bot.walkTo stalled 26 ticks at 2581,9875 among the falls spiders (MEASURED practice).
    // Falls back to bot.walkTo for a leg the client cannot route.
    let drainFrom = Infinity;
    /** The tick of the last attack of a spider that took prayer points. */
    let drainTick = -99;
    const noteDrain = (label: string): void => {
        const points = prayerPoints();
        if (Number.isFinite(drainFrom) && points < drainFrom - 1) {
            if (points < drainFrom - 2) drainTick = s.tick();
            console.log(`WATERFALL_DRAIN ${drainFrom}->${points} tick=${s.tick()} at=${pos()?.worldX},${pos()?.worldZ} on=${label}`);
        }
        drainFrom = points;
    };
    const dash = async (label: string, pts: [number, number][], stop?: () => boolean): Promise<void> => {
        const end = pts[pts.length - 1]!;
        if (near(end[0], end[1], 1)) return;
        for (const [x, z] of pts) {
            let sent = -99, prev = '', still = 0;
            for (let i = 0; i < 40 && !near(x, z, 0); i++) {
                await guard(`dash ${label}`);
                if (QUIET) noteDrain(label);
                if (stop?.()) return;
                const at = `${pos()?.worldX},${pos()?.worldZ}`;
                still = at === prev ? still + 1 : 0;
                prev = at;
                // The door of the hall stops the walk one tile before it. A click in the tick of the arrival saves one tick, and with
                // it the 8 ticks of a rat's hit last until the account is past the last spider.
                if (sent < 0 || still >= 2 || lastEat > sent || at === '2581,9876') {
                    sent = s.tick();
                    still = 0;
                    const w: any = await s.direct({ type: 'walkTo', x, z, running: true, reason: 'SDK' });
                    if (w && w.success === false) { await walk(label, [[x, z, 0]]); break; }
                }
                await waitTicks(s, 1);
            }
            if (!near(x, z, 1)) await fail(`dash ${label} ${x},${z}`);
        }
    };
    /** A run through the hall whose ticks end away from the spiders (quietWay). Without the scene of the client it is a plain dash. */
    const hallScene = () => {
        const c = s.client as { ensureCollision?: () => void; collision?: ({ flags: ArrayLike<number> } | null)[]; minusedlevel?: number; mapBuildBaseX?: number; mapBuildBaseZ?: number } | undefined;
        c?.ensureCollision?.();
        const flags = c?.collision?.[c.minusedlevel ?? 0]?.flags, base = { x: c?.mapBuildBaseX ?? NaN, z: c?.mapBuildBaseZ ?? NaN };
        return flags && Number.isFinite(base.x + base.z) ? { base, at: (lx: number, lz: number) => (lx >= 0 && lz >= 0 && lx < 104 && lz < 104 ? flags[lx * 104 + lz] ?? null : null) } : undefined;
    };
    const quietRun = async (label: string, x: number, z: number, stop?: () => boolean, price = 20): Promise<void> => {
        const c = s.client as { ensureCollision?: () => void; collision?: ({ flags: ArrayLike<number> } | null)[]; minusedlevel?: number; mapBuildBaseX?: number; mapBuildBaseZ?: number } | undefined;
        const was = new Map<number, { x: number; z: number }>(), from = s.tick();
        let waits = 0;
        for (let i = 0; i < 40 && !near(x, z, 0); i++) {
            await guard(`run ${label}`);
            noteDrain(label);
            if (stop?.()) return;
            c?.ensureCollision?.();
            const flags = c?.collision?.[c.minusedlevel ?? 0]?.flags, base = { x: c?.mapBuildBaseX ?? NaN, z: c?.mapBuildBaseZ ?? NaN };
            const me = { x: pos()!.worldX, z: pos()!.worldZ };
            const spiders = ((st()?.nearbyNpcs ?? []) as any[]).filter(n => /^shadow spider$/i.test(n.name)).map(n => {
                const at = { x: n.tileX ?? n.x, z: n.tileZ ?? n.z }, old = was.get(n.index) ?? at;
                was.set(n.index, at);
                return { ...at, dx: Math.sign(at.x - old.x), dz: Math.sign(at.z - old.z) };
            });
            // A hit keeps each other spider off for 8 ticks, and its event comes one tick after it.
            const hit = Math.max(-99, ...((st()?.combatEvents ?? []) as any[]).filter(e => e.type === 'damage_taken' && e.sourceType === 'npc').map(e => e.tick));
            // After a hit the account runs on: the spider that hit it keeps the others off, and hits again when the account waits. A second
            // attack takes the reserve of the giant room when fewer than 20 points are left, and a wait must leave that reserve too.
            const age = s.tick() - hit, points = prayerPoints(), away = Math.max(Math.abs(x - me.x), Math.abs(z - me.z));
            const mayWait = Math.min(12, (points - WATERFALL_CROSS_PRAYER) * 5 - away / 2 - 4);
            const cost = age < 7 || waits >= mayWait ? 0 : points < 20 ? 2 * price : price;
            const to = flags && Number.isFinite(base.x + base.z)
                ? quietStep((lx, lz) => (lx >= 0 && lz >= 0 && lx < 104 && lz < 104 ? flags[lx * 104 + lz] ?? null : null), base, me, { x, z }, spiders, { price: cost, shield: Math.max(0, 5 - age) }) : undefined;
            if (!to) { console.log(`WATERFALL_QUIET ${label} no way at=${me.x},${me.z}`); return dash(label, [[x, z]], stop); }
            if (to.x === me.x && to.z === me.z) waits++;
            else await s.direct({ type: 'walkTo', x: to.x, z: to.z, running: true, reason: 'SDK' });
            await waitTicks(s, 1);
        }
        console.log(`WATERFALL_QUIET ${label} tick=${s.tick()} ticks=${s.tick() - from} waits=${waits} points=${prayerPoints()} at=${pos()?.worldX},${pos()?.worldZ}`);
        // The spiders left no quiet way in time: the plain run is the last one.
        if (!near(x, z, 1)) await dash(label, [[x, z]], stop);
    };
    // Walk maze corridors with look=4 using mazeWalker so outer-hedge danger boxes cannot bend the path outside the fence.
    const walkMazeLeg = async (label: string, x: number, z: number, tol: number): Promise<void> => {
        if (near(x, z, tol)) return;
        const r = await walkPath(mazeWalker, [{ x, z, tol }], {
            look: 4,
            reclickAt: 2,
            stop: () => died || T() > CAP || !!opts.stop?.(),
        });
        walkTicks += r.ticks;
        if (!r.ok) {
            const p = pos();
            await fail(`walk ${label} ${x},${z}: ${r.detail ?? 'incomplete'} at=${p?.worldX},${p?.worldZ}`);
        }
    };

    // Ladder or staircase with an option matching `re`, nearest to (x, z); waits for the plane or the z band to change.
    const climb = async (label: string, x: number, z: number, re: RegExp, arrived: () => boolean): Promise<void> => {
        await step(label, async () => {
            const l = await waterfallApproach(
                () => findLoc(k => /ladder|stair/i.test(k.name) && Math.max(Math.abs(k.x - x), Math.abs(k.z - z)) <= 3 && k.optionsWithIndex?.some((o: any) => re.test(o.text))),
                () => fast([{ x, z, tol: 2 }]));
            if (!l || arrived()) return outOfView;
            await opLoc(l, opIndex(l, re));
        }, arrived, 20, 4);
    };

    // A run that starts inside the falls (preset quest_waterfall_falls: %waterfall_quest 5, amulet, urn, runes) resumes at
    // step 6, so the fire giant crossing can be tested on its own.
    const inFalls = () => inBox(2550, 9855, 2610, 9925);
    const RUNES = [ITEM.air, ITEM.earth, ITEM.water];
    let initialAssets: Map<number, number> | undefined;
    if (MIGHTY) {
        if (RESUME_HUDON) {
            if (!waterfallResumeAtBookcase(pos())) await fail('Hudon resume requires observed Hadley upstairs bookcase start');
            console.log(`WATERFALL_RESUME_HUDON ${detail()} questStage=unknown; repair via Almera and Hudon proof`);
            await climb('resume Hadley down', 2518, 3429, /climb-down/i, () => pos()?.level === 0);
            await walk('resume Ardougne bank', [[WF_BANK.x, WF_BANK.z, 1]]);
        }
        initialAssets = await prepareWaterfallPack(s, FOOD);
        console.log(`WATERFALL_PREP ${JSON.stringify({ food: FOOD, slots: inv().length, storedKnife: initialAssets.get(946) ?? 0, storedShafts: initialAssets.get(52) ?? 0 })}`);
        await walk('Ardougne to Almera', [[2522,3494,2]]);
    }
    // A sweep resume can stand outside the falls (the live MoreHaggis run left by the ledge exit to 2527,3413 with 6
    // prayer points): with the amulet and the urn it skips steps 1-5 and goes back in by the ledge door.
    const from = (s as { questFrom?: number }).questFrom;
    // Bench: extra:sweep-waterfall-resume-1-almera, extra:sweep-waterfall-resume-1-death, extra:sweep-waterfall-resume-2-island,
    // extra:sweep-waterfall-resume-2-book, extra:sweep-waterfall-resume-2-death, extra:sweep-waterfall-resume-4-tomb, extra:sweep-waterfall-resume-4-pebble, extra:sweep-waterfall-resume-4-death,
    // extra:sweep-waterfall-resume-6-pillars, extra:sweep-waterfall-resume-8-raised, extra:sweep-waterfall-resume-8-raised-out.
    // A hit and a death in the tomb in the row itself: extra:waterfall-tomb-hit, extra:waterfall-tomb-death.
    const wayOn = waterfallWayOn(from, p0 && { x: p0.worldX, z: p0.worldZ }, id => cnt(id) + s.sdk.getEquipment().filter((i: any) => i.id === id).length);
    const fromLedge = !inFalls() && wayOn === 'ledge';
    // The quest is complete and an earlier run stopped on its way out: only the exit is left.
    const onlyExit = from === WATERFALL_COMPLETE;
    if (onlyExit && !inFalls()) await fail('Waterfall is complete and the account is outside the falls');
    const inRoom = onlyExit || wayOn === 'puzzle' || wayOn === 'raised';
    const PILLAR_RUNES = from === 8 ? [] : RUNES;
    const resume = inFalls() || fromLedge;
    const onIsland = () => inBox(2510, 3476, 2514, 3481);
    // Off the island: rope on the rock, rope on the dead tree to the ledge, then the barrel washes the bot to 2527,3413.
    const onTreeIsland = () => inBox(2512, 3465, 2513, 3475);
    const onLedge = () => inBox(2510, 3462, 2513, 3464);
    const ropeAcross = async (label: string): Promise<void> => {
        await walkPt(2512, 3477, 0);
        await step(`${label} rope rock`, async () => {
            const roped = findLoc(l => l.id === 1997 && l.x === LOC.rock.x && l.z === LOC.rock.z);
            if (roped) { await waitTicks(s, 3); return; }
            await useOnLoc(ITEM.rope, LOC.rock);
        }, () => near(LOC.rock.x + 1, LOC.rock.z, 0), 18, 5);
        // The rope script ends with two forcemoves to 2513,3468; a click during them can be dropped.
        await waitTicks(s, 1);
        if (!onTreeIsland()) await fail(`${label} not on the tree island after the rope`);
        await step(`${label} rope tree`, () => useOnLoc(ITEM.rope, LOC.tree), onLedge, 15, 4);
    };
    const enterFalls = async () => {
        await walk('raft 2', [[2511, 3494, 1]]);
        await step('raft 2', () => opLoc(LOC.raft), onIsland, 20);
        await ropeAcross('trip 2');
        await step('ledge door', () => opLoc(LOC.ledgeDoor), inFalls, 12, 3);
    };
    if (resume && !fromLedge) console.log(`MILESTONE resume-falls ${T()}`);
    const PFM = 14;
    const pfmOn = () => !!st()?.prayers?.activePrayers?.[PFM];
    const canPfm = () => (s.sdk.getSkill('Prayer')?.baseLevel ?? 1) >= 43 && (st()?.prayers?.prayerPoints ?? 0) >= 4;
    const setPfm = async (on: boolean) => {
        if (process.env.PRAYER_GUARD !== '0') return;
        if (pfmOn() === on) return;
        if (on && !canPfm()) return;
        await step(`pfm ${on ? 'on' : 'off'}`, () => s.direct({ type: 'togglePrayer', prayerIndex: PFM, reason: 'SDK' }), () => pfmOn() === on, 3, 3);
    };
    const prayerPoints = (): number => st()?.prayers?.prayerPoints ?? 0;
    const prayerMax = (): number => s.sdk.getSkill('Prayer')?.baseLevel ?? 1;
    // The East Ardougne altar (loc 409) gives back the prayer that the shadow spiders took.
    const rechargeAtAltar = async (why: string): Promise<void> => {
        if ((s.sdk.getSkill('Prayer')?.baseLevel ?? 1) < 43) await fail('cannot restore crossing kit');
        await walk('East Ardougne altar', [[2617,3308,1]]);
        await step('restore crossing prayer', () => opLoc({id:409,x:2617,z:3309}), () => prayerPoints() >= 43, 8, 2);
        console.log(`WATERFALL_RECHARGE points=${prayerPoints()} tick=${T()} why=${why}`);
    };
    if (fromLedge) {
        const missing = waterfallLedgeMissing([...inv(), ...s.sdk.getEquipment()], from);
        if (missing.length > 0) await fail(`Waterfall stage ${from} resume missing ${missing.join(', ')}`);
        console.log(`MILESTONE resume-ledge ${T()} points=${prayerPoints()}`);
        if (waterfallEntryNeedsAltar(prayerPoints())) await rechargeAtAltar('resume');
        await enterFalls();
    }
    if (!resume) {
        if (!MIGHTY) {
            const missing = waterfallPreRaftMissing(inv(), from);
            if (missing.length > 0) await fail(`Waterfall pre-raft missing required items: ${missing.join(', ')}`);
        }
        const fromBook = wayOn !== undefined && wayOn !== 'book';
        if (!fromBook) {
            // A stop at 2 goes on at the bookcase. A stop on Hudon's island goes on there, because the raft is behind it.
            if (wayOn !== 'book') {
                if (!onIsland()) {
                    // 1. Almera: "How can I help?" sets %waterfall_quest = 1 (almera.rs2:14).
                    if (needsAlmeraTravel(pos(), !!s.sdk.findNearbyNpc(/^almera$/i))) {
                        const there = await goTo(s, await getWorld(), { x: 2522, z: 3494, level: 0 }, accountOf(s));
                        if (!there.ok) await fail(`walk Ardougne to Almera: ${there.detail}`);
                    }
                    const talk = await talkToAlmera({
                        guard: () => guard('talk Almera'),
                        dialogOpen,
                        findAlmera: () => s.sdk.findNearbyNpc(/^almera$/i),
                        reapproach: () => walk('Almera retry', [[2522, 3494, 2]]),
                        talkTo: () => s.bot.talkTo(/^almera$/i),
                        onRetry: (attempt, message) => console.log(`WARN talk Almera attempt=${attempt}: ${message}`),
                    });
                    if (!talk.ok) await fail(`talk Almera: ${talk.message}`);
                    const almera = await waterfallDialogue(s, { proof: /you are kind|small raft out back|you can't be too careful these days|tourist centre south/i,
                        choices: [/how can i help/i],
                        burst: { when: /^(?!.*(?:hello almera|hello again)).*hello\./i, tokens: WATERFALL_ALMERA_BURST },
                        maxTicks: 60, stop: () => died || T() > CAP });
                    console.log(`WATERFALL_DIALOG Almera ${JSON.stringify(almera)}`);
                    if (!almera.ok) await fail('no Waterfall progress: mandatory Almera dialogue');
                    milestone(1);

                    // 2. The raft lands on Hudon's island (2512,3481); Hudon's forced dialogue sets 2 (quest_waterfall.rs2:178).
                    await walk('raft', [[2511, 3494, 1]]);
                    await step('raft 1', () => opLoc(LOC.raft), onIsland, 20);
                    milestone(1);
                }
                const hudonProof = /fine alone|so you're still here|find that treasure soon/i;
                const hudonBurst = { when: /hello son, are you okay/i, tokens: WATERFALL_HUDON_BURST };
                let hudon = await waterfallDialogue(s, { proof: hudonProof, burst: hudonBurst, maxTicks: 36, stop: () => died || T() > CAP });
                console.log(`WATERFALL_DIALOG Hudon-forced ${JSON.stringify(hudon)}`);
                // No forced dialogue (Hudon wandered more than 5 tiles off): talk to him from the island (hudon.rs2:22).
                for (let i = 0; i < 2 && !hudon.ok && !dialogOpen(); i++) {
                    await guard('talk Hudon');
                    // hudon.rs2 accepts speech only in x2510..2514,z3476..3481.
                    if (!await walkPt(2512, 3481, 0) || !onIsland()) await fail('Hudon acoustic island position');
                    const h = s.sdk.findNearbyNpc(/^hudon$/i);
                    if (h) await s.direct({ type: 'interactNpc', npcIndex: h.index, optionIndex: h.optionsWithIndex?.find((o: any) => /talk/i.test(o.text))?.opIndex ?? 1, reason: 'SDK' });
                    await waitUntil(s, () => dialogOpen() || died, { timeoutTicks: 8 });
                    hudon = await waterfallDialogue(s, { proof: hudonProof, burst: hudonBurst, maxTicks: 36, stop: () => died || T() > CAP });
                    console.log(`WATERFALL_DIALOG Hudon-manual-${i + 1} ${JSON.stringify(hudon)}`);
                }
                if (!hudon.ok) await fail('no Waterfall progress: mandatory Hudon dialogue');
                milestone(2);
            }
            const washed = () => near(2527, 3413, 4);
            if (onIsland()) {
                await ropeAcross('trip 1');
                await step('barrel', () => opLoc(LOC.barrel), washed, 12, 3);
            } else if (pos()?.level !== 1 || !near(2519, 3427, 4)) {
                const there = await goTo(s, await getWorld(), { x: 2517, z: 3427, level: 0 }, accountOf(s));
                if (!there.ok) await fail(`walk to Hadley: ${there.detail}`);
            }

            // 3. The south-east bookcase upstairs in Hadley's house; reading the book sets 3 (baxtorian_book.rs2:7).
            if (pos()?.level === 0) await walk('Hadley', [[2517, 3427, 2]]);
            await climb('Hadley up', 2517, 3428, /climb-up/i, () => pos()?.level === 1);
            await step('bookcase', () => opLoc(LOC.bookcase), () => has(ITEM.book), 15, 3);
            milestone(2);
            const BOOK_MSG = /book is old/i;
            const read0 = msgCount(BOOK_MSG);
            // A missed message is not fatal here: the Golrie crate only gives its key at 3 or more, which proves it later.
            for (let i = 0; i < 2 && msgCount(BOOK_MSG) <= read0; i++) {
                await guard('read book');
                const b = inv().find(x => x.id === ITEM.book);
                if (b) await s.direct({ type: 'useInventoryItem', slot: b.slot, optionIndex: b.optionsWithIndex?.find((o: any) => /read/i.test(o.text))?.opIndex ?? 1, reason: 'SDK' });
                await waitUntil(s, () => msgCount(BOOK_MSG) > read0 || died, { timeoutTicks: 5 });
            }
            if (msgCount(BOOK_MSG) > read0) milestone(3);
            else console.log(`WARN book message not seen at ${T()}`);
            await s.direct({ type: 'closeModal', reason: 'SDK' });
            await climb('Hadley down', 2518, 3429, /climb-down/i, () => pos()?.level === 0);
        } else {
            milestone(3);
        }

        // Golrie under the Tree Gnome Village: key from the east crate (needs 3), key on the gate, pebble from Golrie.
        const walkNoHunters = async (label: string, pts: [number, number, number][]) => {
            for (const [x, z, tol] of pts) {
                if (near(x, z, tol)) continue;
                const r = await walkPath(mazeWalker, [{ x, z, tol }], { stop: () => died || T() > CAP || !!opts.stop?.() });
                walkTicks += r.ticks;
                if (!r.ok && !near(x, z, tol)) await fail(`walk ${label} ${x},${z}: ${r.detail ?? 'incomplete'}`);
            }
        };
        const squeezeRailing = async (toNorth: boolean) => {
            const targetZ = toNorth ? 3161 : 3160;
            const ok = () => toNorth ? (pos()?.worldZ ?? 0) >= targetZ : (pos()?.worldZ ?? 9999) <= targetZ;
            await step(`railing ${toNorth ? 'north' : 'south'}`, async () => {
                const l = findLoc(k => (k.id === 2186 || /railing/i.test(k.name ?? '')) && (k.optionsWithIndex ?? []).some((o: any) => /squeeze/i.test(o.text ?? '')) && Math.max(Math.abs(k.x - 2515), Math.abs(k.z - 3161)) <= 4);
                if (l) await opLoc(l, opIndex(l, /squeeze/i));
                else await walkPath(mazeWalker, [{ x: 2515, z: toNorth ? 3160 : 3161, tol: 0 }], { look: 4, reclickAt: 2, stop: () => died || T() > CAP || !!opts.stop?.() });
            }, ok, 8, 6);
        };

        const walkKhazardDirect = async (label: string, pts: PathPoint[]) => {
            const offPfm = process.env.PRAYER_GUARD === '0' ? s.onTick(() => {
                const z = pos()?.worldZ ?? 0;
                const wantPfm = z >= 3190 && z <= 3270;
                if (wantPfm !== pfmOn() && (!wantPfm || (st()?.prayers?.prayerPoints ?? 0) > 0)) {
                    void s.direct({ type: 'togglePrayer', prayerIndex: PFM, reason: 'SDK' });
                }
            }) : undefined;
            try {
                const r = await walkPath(mazeWalker, pts, { stop: () => died || T() > CAP || !!opts.stop?.() });
                walkTicks += r.ticks;
                const end = pts[pts.length - 1]!;
                if (!r.ok && !near(end.x, end.z, end.tol ?? 2)) await fail(`walk ${label}: ${r.detail ?? 'incomplete'}`);
            } finally {
                offPfm?.();
                await setPfm(false);
            }
        };

        const useLooseRailing = opts.looseRailing ?? (!!opts.protectMelee && (s.sdk.getSkill('Prayer')?.baseLevel ?? 1) >= 43 && (st()?.prayers?.prayerPoints ?? 0) > 0);
        // The pebble in the pack opens the tomb: no way to Golrie.
        if (wayOn === 'tomb') {
            if (prayerMax() >= 43 && prayerPoints() < WATERFALL_TOMB_PRAYER) await rechargeAtAltar('tomb');
            const there = await goTo(s, await getWorld(), { ...RUNE_DROP_TILE, level: 0 }, accountOf(s));
            if (!there.ok) await fail(`walk to Glarial's tombstone: ${there.detail}`);
        } else {
            if (fromBook && inBox(2499, 3140, 2555, 3191) && pos()?.level === 0) {
                await walkMazeLeg('maze resume', 2533, 3156, 2);
            } else if (useLooseRailing) {
                await walkKhazardDirect('maze in direct', [{ x: 2561, z: 3242, tol: 4 }, { x: 2533, z: 3156, tol: 2 }]);
            } else {
                await walk('maze in entry', [[2502, 3191, 1]]);
                await walkMazeLeg('maze in', 2533, 3156, 2);
            }
            const inCellar = () => (pos()?.worldZ ?? 0) > 9500 && (pos()?.worldZ ?? 0) < 9600;
            await climb('gnome cellar down', 2533, 3155, /climb-down/i, inCellar);
            await walk('golrie crate', [[LOC.golrieCrate.x, LOC.golrieCrate.z, 1]]);
            await step('golrie crate', () => opLoc(LOC.golrieCrate), () => has(ITEM.golrieKey), 40, 3);
            milestone(3);
            const inGolrieRoom = () => inBox(2502, 9576, 2523, 9593);
            // The key only opens the gate from its own tile row (check_axis: z 9575), so stand south of it first; the key
            // script is p_delay(3) and a door move, about 5 ticks.
            if (!has(ITEM.golrieKey)) await fail('no Golrie key after the crate');
            await walkMazeLeg('golrie gate', 2515, 9574, 0);
            await step('golrie gate', async () => {
                if (!near(2515, 9574, 0)) await s.direct({ type: 'walkTo', x: 2515, z: 9574, running: true, reason: 'SDK' });
                await useOnLoc(ITEM.golrieKey, LOC.golrieGate);
            }, inGolrieRoom, 10, 6);
            // golrie.rs2 closes the dialogue for p_delay(2) when he takes the key, then talks again: wait for his last line,
            // or for 5 shut ticks, so the gate click does not land inside that gap.
            let golrieShut = 0;
            const gotPebble = () => {
                golrieShut = dialogOpen() ? 0 : golrieShut + 1;
                return has(ITEM.pebble) && !has(ITEM.golrieKey) && ((sawText(/take care golrie/i) && !dialogOpen()) || golrieShut >= 5);
            };
            const golrieBursts = [
                { when: /is your name golrie/i, tokens: ['R', 'R', 'R', 'R'] as readonly WaterfallBurstToken[] },
                { when: /could i take this old pebble/i, tokens: ['R', 'R'] as readonly WaterfallBurstToken[] },
                { when: /thanks a lot for the key/i, tokens: ['R'] as readonly WaterfallBurstToken[] },
            ];
            await step('Golrie', async () => {
                const g = s.sdk.findNearbyNpc(/^golrie$/i);
                if (g) await s.direct({ type: 'interactNpc', npcIndex: g.index, optionIndex: g.optionsWithIndex?.find((o: any) => /talk/i.test(o.text))?.opIndex ?? 1, reason: 'SDK' });
                // Golrie walks about, and a talk that finds him gone opens no page: click again, and wait no 40 ticks for it.
                if (!await waitUntil(s, () => dialogOpen() || gotPebble() || died, { timeoutTicks: 8 })) return;
                await converse([], gotPebble, 40, golrieBursts);
            }, gotPebble, 3, 6);
            await step('gate out', () => opLoc(LOC.golrieGate), () => inCellar() && !inGolrieRoom(), 15, 3);
            await walk('cellar ladder', [[2533, 9556, 2]]);
            await climb('gnome cellar up', 2533, 9555, /climb-up/i, () => (pos()?.worldZ ?? 0) < 4000);

            // 4. Glarial's tombstone: runes are refused in the tomb (quest_waterfall.rs2:70), so they wait on the ground
            // (300-tick drop timer). The pebble opens the tomb and sets 4.
            // Starting Tree Gnome Village with King Bolren (king_bolren.rs2:8-35) teleports directly outside the maze
            // to (2504,3191) via @elkoy_leavemaze_initial, cutting both the Waterfall maze exit and Tree Gnome Village's walk-in.
            let bolrenExited = false;
            const treeState = questFlags((s as any).client)?.find(f => f.name === 'Tree Gnome Village')?.state;
            if (canUseBolrenMazeExit(opts.bolrenExit, MIGHTY, treeState)) {
                await walkMazeLeg('to loose railing', 2515, 3160, 0);
                await squeezeRailing(true);
                await walkMazeLeg('to bolren mid', 2529, 3165, 3);
                await walkMazeLeg('to bolren', 2542, 3171, 3);
                for (let i = 0; i < 3 && !bolrenExited && !died; i++) {
                    await guard('bolren exit');
                    const b = s.sdk.findNearbyNpc(/^king bolren$/i);
                    if (!b) break;
                    await s.direct({ type: 'interactNpc', npcIndex: b.index, optionIndex: b.optionsWithIndex?.find((o: any) => /talk/i.test(o.text))?.opIndex ?? 1, reason: 'SDK' });
                    await waitUntil(s, () => dialogOpen() || near(2504, 3191, 8) || died, { timeoutTicks: 10 });
                    if (i === 0 && dialogOpen()) {
                        const drain = sendWaterfallDialogBurst(s, WATERFALL_BOLREN_START_PLAN);
                        if (drain > 0) await waitUntil(s, () => near(2504, 3191, 8) || died, { timeoutTicks: drain + 3 });
                    }
                    if (!near(2504, 3191, 8)) {
                        await converse([/can i help at all/i, /i would be glad to help/i], () => near(2504, 3191, 8), 45);
                    }
                    if (near(2504, 3191, 8)) bolrenExited = true;
                }
                if (bolrenExited) {
                    if (dialogOpen()) void s.sdk.sendClickDialog(0);
                    console.log(`MILESTONE bolren-exit ${T()} ${prayerHp()}`);
                }
            }
            if (useLooseRailing) {
                const altarStop = prayerPoints() < Math.min(WATERFALL_TOMB_PRAYER, prayerMax() - 4);
                // The East Ardougne altar is 34 tiles off the way north.
                if (altarStop) {
                    await walkKhazardDirect('maze out altar', [{ x: 2561, z: 3242, tol: 4 }]);
                    await rechargeAtAltar('tomb');
                }
                await walkKhazardDirect('maze out direct', [...(altarStop ? [] : [{ x: 2561, z: 3242, tol: 4 }]), { x: 2557, z: 3444, tol: 2 }]);
            } else {
                if (!bolrenExited) await walkMazeLeg('maze out exit', 2502, 3191, 1);
                await walk('maze out', [[2557, 3444, 2]]);
            }
        }
        // All three stacks in one tick (the server takes 5 inputs per tick); bot.dropItem cost about 15 idle ticks here.
        for (const w of [...s.sdk.getEquipment()].filter(e => tombBanned(e.name))) {
            if (!(await s.bot.unequipItem(w)).success) await fail(`cannot take off ${w.name} for the tomb`);
        }
        const tombHoldIds = [...new Set([...PILLAR_RUNES, ...(opts.tombHoldIds ?? []), ...inv().filter(x => tombBanned(x.name)).map(x => x.id)])];
        const tombTargetCount = new Map(tombHoldIds.map(id => [id, RUNES.includes(id) ? 6 : Math.max(1, cnt(id))]));
        if (!MIGHTY) {
            let prevPos = '';
            for (let t = 0; t < 4; t++) {
                const cur = `${pos()?.worldX ?? 0},${pos()?.worldZ ?? 0}`;
                if (t > 0 && cur === prevPos) break;
                prevPos = cur;
                await waitTicks(s, 1);
            }
        }
        const runeDrop = MIGHTY ? await dropWaterfallRunes(s, () => died || T() > CAP) : { x: pos()?.worldX, z: pos()?.worldZ };
        if (!MIGHTY) for (let i = 0; i < 8 && tombHoldIds.some(has); i++) {
            for (const r of inv().filter(x => tombHoldIds.includes(x.id)).slice(0, 5)) void s.direct({ type: 'dropItem', slot: r.slot, reason: 'SDK' });
            await waitUntil(s, () => !tombHoldIds.some(has) || died, { timeoutTicks: 2 });
        }
        if (tombHoldIds.some(has)) await fail('could not drop the tomb-banned items');
        const dropTick = T();
        const inTomb = () => inBox(2520, 9795, 2560, 9850);
        await step('pebble', () => useOnLoc(ITEM.pebble, LOC.tombstone), inTomb, 15, 3);
        milestone(4);
        const tombFrom = T();
        // Steady through the tomb: a pulse is off between the attacks, and two moss giants together hit 10 of 10 Hitpoints.
        const tombCover = canPfm() && prayerPoints() >= TOMB_STEADY_PRAYER && process.env.PRAYER_GUARD !== '0' ? protectSessionPrayer(s.sdk, PROTECT.melee, 'steady') : null;
        hpFloorOf(s)?.configure({ plannedLowHp: () => tombGoesOn(st(), hasPlainFood(inv())) });
        // The chest can be open or shut (another player); open it if shut, then search the open one in the same try.
        const chestLoc = (id: number) => findLoc(l => l.id === id && l.x === LOC.chest.x && l.z === LOC.chest.z);
        const searchChest = async () => {
            const open = chestLoc(LOC.chestOpen);
            if (open) await opLoc({ id: open.id, x: open.x, z: open.z }, opIndex(open, /search/i));
        };
        const shield = await tombShield(s, () => died || T() > CAP || !!opts.stop?.());
        if (wantsTombChest(inv(), s.sdk.getEquipment())) await shield.walk(TOMB_CHEST_STAND);
        await step('chest', async () => {
            const visible = await waterfallApproach(() => chestLoc(LOC.chestOpen) ?? chestLoc(LOC.chestClosed),
                () => fast([{ x: LOC.chest.x, z: LOC.chest.z + 1, tol: 1 }]));
            if (!visible || has(ITEM.amulet)) return outOfView;
            const shut = chestLoc(LOC.chestClosed);
            if (shut) {
                await opLoc({ id: shut.id, x: shut.x, z: shut.z }, opIndex(shut, /open/i));
                await waitUntil(s, () => !!chestLoc(LOC.chestOpen) || died, { timeoutTicks: 25 });
            }
            await searchChest();
        }, () => has(ITEM.amulet), 10, 5);
        const spareFrom = T(), spare = await takeSpareAmulet(s, searchChest, () => died);
        console.log(`WARN second amulet ${spare ? 'taken' : 'not taken'} in ${T() - spareFrom} ticks`);
        await shield.walk(TOMB_COFFIN_STAND);
        await walk('coffin', [[TOMB_COFFIN_STAND.x, TOMB_COFFIN_STAND.z, 0]]);
        await step('coffin', () => opLoc(LOC.coffin), () => has(ITEM.urn), 30, 3);
        await shield.walk(TOMB_LADDER_STAND);
        await climb('tomb ladder', 2556, 9844, /climb-up/i, () => (pos()?.worldZ ?? 0) < 4000);
        tombCover?.release();
        console.log(`WATERFALL_TOMB ${JSON.stringify({ ticks: T() - tombFrom, points: prayerPoints(), hp: hp(), waited: shield.waited() })}`);
        // The urn and the amulets can fill the pack. Then food makes room for the runes, because the pillars need each stack.
        const crowded = inv().length + tombHoldIds.filter(id => !has(id)).length - 28;
        if (crowded > 0) {
            for (const f of inv().filter(x => x.id === FOOD.id).slice(0, Math.min(5, crowded))) void s.direct({ type: 'dropItem', slot: f.slot, reason: 'SDK' });
            await waitUntil(s, () => inv().length + tombHoldIds.filter(id => !has(id)).length <= 28 || died, { timeoutTicks: 4 });
        }
        // One pickup per tick, the next one sent as soon as the last stack lands, or the last one of several logs.
        for (let i = 0; i < Math.max(25, tombHoldIds.length * 4) && tombHoldIds.some(id => cnt(id) < (tombTargetCount.get(id) ?? 1)); i++) {
            await guard('pick runes');
            const id = tombHoldIds.find(r => cnt(r) < (tombTargetCount.get(r) ?? 1))!;
            const need = tombTargetCount.get(id) ?? 1, had = cnt(id);
            const g = (st()?.groundItems ?? []).filter((x: any) => x.id === id && (!MIGHTY || x.x === runeDrop.x && x.z === runeDrop.z && x.count === 6)).sort((a: any, b: any) => a.distance - b.distance)[0];
            if (g) await s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: id, reason: 'SDK' });
            await waitUntil(s, () => cnt(id) >= need || (g?.count === 1 && cnt(id) > had) || died, { timeoutTicks: 3 });
        }
        if (tombHoldIds.some(id => cnt(id) < (tombTargetCount.get(id) ?? 1))) await fail(`runes not picked up: ${tombHoldIds.map(cnt).join('/')}`);
        console.log(`WARN runes back after ${T() - dropTick} ticks on the ground`);

        if (process.env.IRONMAN_LIVE_STAGE === '1' && prayerMax() >= 43 && prayerPoints() < Math.min(WATERFALL_FALLS_PRAYER, prayerMax())) await rechargeAtAltar('falls');

        // 5. Raft again, rope across, the ledge door with the amulet sets 5 (quest_waterfall.rs2:270).
        await enterFalls();
        milestone(5);
    }

    // 6. Key from the crate in the east room, through the fire giant room, key on the puzzle-room door sets 6.
    // Steady from the ledge door to the puzzle room: a pulse of the guard is off between the attacks, and a connection that
    // ends then leaves 10 Hitpoints with no prayer between the skeletons (a death at 2580,9876). The hall takes about 45
    // ticks and a fifth of a point for each. The search of the crate also holds the prayer buttons for 2 ticks.
    const coverHall = (): void => {
        if (prayerMax() >= 43) goOnInFalls(s);
        if (canPfm() && process.env.PRAYER_GUARD !== '0') giantCover ??= protectSessionPrayer(s.sdk, PROTECT.melee, 'steady');
    };
    // One spider attack on the way to the double door is paid for, two send the account back to the altar (about 255 ticks).
    // So the way in starts after a hit from the rat at the ledge door, which leaves the way back as the only open one.
    // The run from the ledge door to the last spider is 10 ticks, two more than one hit covers. So the first hit covers the
    // walk to the edge of the hall with the rat behind, and the run starts there on the second hit, 4 ticks later.
    const RAT_WAIT = 30;
    const ratShield = async (): Promise<void> => {
        if (MIGHTY || prayerMax() < 43 || prayerPoints() >= WATERFALL_TOMB_PRAYER) return;
        const from = s.tick();
        let sent = -99, target = -1, clicked = -1;
        // Any attack is a shield. A blocked hit of a rat that walks behind the player often names no attacker.
        const lastHit = (): number => Math.max(-1, ...((st()?.combatEvents ?? []) as any[])
            .filter(e => e.type === 'damage_taken' && e.sourceType === 'npc' && e.tick >= from).map(e => e.tick));
        while (lastHit() < 0 && !died && (clicked < 0 ? s.tick() - from < RAT_WAIT : s.tick() - clicked < 14)) {
            await guard('rat shield');
            const rat: any = waterfallShieldRat(st()?.nearbyNpcs ?? [], { x: pos()!.worldX, z: pos()!.worldZ });
            // The rat walks about its spawn beside the door. A run with no shield costs the altar trip (about 255 ticks) in half of the tries.
            if (!rat) { await waitTicks(s, 1); continue; }
            if (clicked < 0) clicked = s.tick();
            if (rat.index !== target || s.tick() - sent >= 5) {
                target = rat.index;
                sent = s.tick();
                await s.direct({ type: 'interactNpc', npcIndex: rat.index, optionIndex: rat.optionsWithIndex?.find((o: any) => /^attack$/i.test(o.text))?.opIndex ?? 2, reason: 'SDK' });
            }
            await waitTicks(s, 1);
        }
        const first = lastHit();
        if (first >= 0) {
            await dash('hall edge', [[2574, 9869]]);
            await waitUntil(s, () => lastHit() > first || died, { timeoutTicks: Math.max(1, first + 8 - s.tick()) });
        }
        console.log(`WATERFALL_RAT_SHIELD first=${first} last=${lastHit()} now=${s.tick()} ticks=${s.tick() - from} points=${prayerPoints()} at=${pos()?.worldX},${pos()?.worldZ}`);
    };
    // Bench: extra:waterfall-spiders (12 seeds or more: the altar trip comes in about 1 play of 10).
    // The rat is away for more than 50 ticks in 11 of 100 plays and for more than 150 in 3 (its walk on the hall map), and half of the
    // plays with no rat paid for the altar trip of 310 ticks. The skeleton now covers the way back, so a play without the rat has the
    // points for one spider, and a longer wait costs more than it saves.
    const QUIET_RAT_WAIT = 110;
    /** The attacks to expect on the way in with which the account starts without the rat. An attack there costs the altar trip in about half of
     * the plays, so the first ticks take only a clear hall, and later a longer wait costs more than the risk. */
    const quietStart = (waited: number): number => (waited < 40 ? 0.1 : waited < 75 ? 0.3 : 0.5);
    // Any attack is a shield. A blocked hit of a rat that walks behind the player often names no attacker.
    const hitSince = (from: number) => (): number => Math.max(-1, ...((st()?.combatEvents ?? []) as any[])
        .filter(e => e.type === 'damage_taken' && e.sourceType === 'npc' && e.tick >= from).map(e => e.tick));
    const attackRat = (rat: any): Promise<unknown> => s.direct({ type: 'interactNpc', npcIndex: rat.index, optionIndex: rat.optionsWithIndex?.find((o: any) => /^attack$/i.test(o.text))?.opIndex ?? 2, reason: 'SDK' });
    /** Goes a tile at a time while the rat is beside the player, up to the tile where the run starts, or until its last hit wears off. */
    const leadRat = async (label: string, target: number, to: { x: number; z: number }, next: (x: number, z: number) => { x: number; z: number }, lastHit: () => number, done?: () => boolean): Promise<void> => {
        const from = s.tick();
        let still = 0, was = '', behind = 0, held = 0;
        for (let i = 0; i < 40 && !died; i++) {
            await guard(label);
            noteDrain(label);
            const now = s.tick(), me = pos()!, age = now - lastHit(), there = near(to.x, to.z, 0);
            // Few points left: no more slow steps beside the spiders (a death at 2577,9876 in a bench play).
            // A spider that took points keeps the others off, but the next one is due 8 ticks later: the account runs on.
            if (done?.() || (!done && drainTick > from) || age >= (there ? 5 : 7) || (there && age <= 1) || prayerPoints() < WATERFALL_CROSS_PRAYER) break;
            const rat: any = (st()?.nearbyNpcs ?? []).find((n: any) => n.index === target);
            const gap = rat ? Math.max(Math.abs((rat.tileX ?? rat.x) - me.worldX), Math.abs((rat.tileZ ?? rat.z) - me.worldZ)) : 0;
            behind = gap > 1 ? behind + 1 : 0;
            if (behind) held++;
            // A spider on its tile can hold it for good: 40 ticks of steps to and fro took 5 points and brought it no nearer.
            if (held > 12) break;
            // A corner or a spider can hold the rat up. It hits again when the account is beside it, and no hit comes from a wait.
            if (behind >= 2 && gap <= 4) {
                await s.direct({ type: 'walkTo', x: me.worldX + Math.sign((rat.tileX ?? rat.x) - me.worldX), z: me.worldZ + Math.sign((rat.tileZ ?? rat.z) - me.worldZ), running: true, reason: 'SDK' });
                await waitTicks(s, 1);
                continue;
            }
            still = was === `${me.worldX},${me.worldZ}` && gap <= 1 ? still + 1 : 0;
            was = `${me.worldX},${me.worldZ}`;
            if (gap <= 1 && !there) {
                const goal = next(me.worldX, me.worldZ), dx = Math.sign(goal.x - me.worldX), dz = Math.sign(goal.z - me.worldZ);
                // A corner can shut the slanted step.
                const [sx, sz] = still < 2 || !dx || !dz ? [dx, dz] : still % 2 ? [dx, 0] : [0, dz];
                await s.direct({ type: 'walkTo', x: me.worldX + sx, z: me.worldZ + sz, running: true, reason: 'SDK' });
            }
            await waitTicks(s, 1);
        }
    };
    const quietShield = async (): Promise<void> => {
        if (MIGHTY || prayerMax() < 43 || prayerPoints() >= WATERFALL_TOMB_PRAYER) return coverHall();
        // From the ledge the way past the last spider takes 9 ticks, one more than a hit covers. So the rat comes along to the middle of
        // the hall: the player goes a tile at a time while it is beside him, and it hits every 4 ticks on the way.
        const EDGE = { x: 2576, z: 9875 };
        const laneX = (z: number): number => z <= 9863 ? 2575 : z <= 9865 ? 2574 : z <= 9868 ? 2573 : z <= 9873 ? 2574 : z === 9874 ? 2575 : EDGE.x;
        const start = s.tick();
        const seen = new Map<number, { x: number; z: number }>();
        let tries = 0, first = -1, lastHit = hitSince(start);
        const log = (end: string): void => console.log(`WATERFALL_RAT_SHIELD ${end} tries=${tries} first=${first} last=${lastHit()} now=${s.tick()} ticks=${s.tick() - start} points=${prayerPoints()} at=${pos()?.worldX},${pos()?.worldZ}`);
        // A run without the rat met two spiders in most plays, and the altar trip takes about 260 ticks. So the account waits for the rat at
        // the ledge door, where no spider comes, and goes back there when the rat is lost (a hit can kill it, and it is back after 4 ticks).
        // The prayer is off while no rat is near.
        while (s.tick() - start < QUIET_RAT_WAIT && !died) {
            lastHit = hitSince(s.tick());
            let sent = -99, target = -1;
            for (const from = s.tick(); lastHit() < 0 && !died && s.tick() - start < QUIET_RAT_WAIT && s.tick() - from < 40;) {
                await guard('rat shield');
                const rat: any = waterfallLoneRat(st()?.nearbyNpcs ?? [], { x: pos()!.worldX, z: pos()!.worldZ });
                if (rat && (rat.index !== target || s.tick() - sent >= 5)) {
                    // The steady prayer comes first: a boost that the guard turns on for the attack stays on beside a later one, and the
                    // points then go at up to three times the rate (28 to 8 on the way in, in 3 of 30 bench plays).
                    coverHall();
                    if (giantCover && !pfmOn()) { await waitTicks(s, 1); continue; }
                    target = rat.index;
                    sent = s.tick();
                    await attackRat(rat);
                } else if (!rat && near(2575, 9862, 1)) {
                    // A start with no rat, while the spiders stand and walk away from the way: it saves the 24 ticks of the walk with it.
                    const spiders = ((st()?.nearbyNpcs ?? []) as any[]).filter(n => /^shadow spider$/i.test(n.name)).map(n => {
                        const at = { x: n.tileX ?? n.x, z: n.tileZ ?? n.z }, old = seen.get(n.index) ?? at;
                        seen.set(n.index, at);
                        return { ...at, dx: Math.sign(at.x - old.x), dz: Math.sign(at.z - old.z) };
                    });
                    const scene = hallScene(), way = scene && quietWay(scene.at, scene.base, { x: pos()!.worldX, z: pos()!.worldZ }, { x: 2581, z: 9876 }, spiders);
                    if (way && spiders.length >= 4 && way.attacks <= quietStart(s.tick() - start)) { coverHall(); return log(`quiet attacks=${way.attacks.toFixed(2)}`); }
                    if (giantCover) { giantCover.release(); giantCover = undefined; }
                } else if (!rat) {
                    // The rat went on into the hall, and the account does not follow it there.
                    if ((pos()?.worldZ ?? 0) > 9866) await dash('back to the ledge door', [[2575, 9862]]);
                    giantCover?.release();
                    giantCover = undefined;
                }
                await waitTicks(s, 1);
            }
            if (lastHit() < 0) continue;
            tries++;
            if (first < 0) first = lastHit();
            await leadRat('hall edge', target, EDGE, (_x, z) => ({ x: laneX(z + 1), z: z + 1 }), lastHit);
            if (near(EDGE.x, EDGE.z, 0) || drainTick > start) return log('led');
            const rat: any = (st()?.nearbyNpcs ?? []).find((n: any) => n.index === target);
            log(`lost rat=${rat ? `${rat.tileX ?? rat.x},${rat.tileZ ?? rat.z}` : 'gone'}`);
            if (prayerPoints() < WATERFALL_HALL_PRAYER) return;
            await dash('back to the ledge door', [[2575, 9862]]);
            giantCover?.release();
            giantCover = undefined;
        }
        log('none');
        coverHall();
    };
    // The door east of the spiders is shut. A walk click through it is refused, and the walker then opened it with a tick to spare
    // beside the last spider, whose attack came in the first tick after the rat's hit wore off (6 of 6 plays of run 52929119425
    // that were drained on the way in). So the door click starts the run, and the next click goes out as soon as the door is open.
    const openHallDoor = async (): Promise<void> => {
        const shut = () => findLoc(l => l.id === 1519 && l.x === 2582 && l.z === 9876);
        const door = shut();
        if (!door) return;
        // A click on the door itself walks. A run that is under way goes on after it, so the run comes first.
        await s.direct({ type: 'walkTo', x: 2581, z: 9876, running: true, reason: 'SDK' });
        let sent = -99;
        for (let i = 0; i < 20 && shut(); i++) {
            await guard('hall door');
            noteDrain('hall door');
            if (s.tick() - sent >= 5 && (near(2581, 9876, 3) || i >= 8)) { sent = s.tick(); await opLoc(door, opIndex(door, /^open$/i)); }
            await waitTicks(s, 1);
        }
        console.log(`WATERFALL_HALL_DOOR open tick=${s.tick()} at=${pos()?.worldX},${pos()?.worldZ}`);
    };
    if (!inRoom && (!QUIET || has(ITEM.baxKey))) coverHall();
    if (!inRoom && !has(ITEM.baxKey)) {
        if (QUIET) {
            await quietShield();
            await quietRun('hall door', 2581, 9876);
            await openHallDoor();
            await quietRun('falls crate', 2589, 9887);
        } else {
            await ratShield();
            await dash('falls crate', [[2574, 9873], [2584, 9876]]);
            await dash('falls crate', [[2589, 9887]]);
        }
        const spare = inv().length >= 28 ? inv().find(x => x.id === FOOD.id) : undefined;
        if (spare) { // The crate puts the key on the ground when the pack is full.
            void s.direct({ type: 'dropItem', slot: spare.slot, reason: 'SDK' });
            await waitUntil(s, () => inv().length < 28 || died, { timeoutTicks: 3 });
        }
        await step('falls crate', () => opLoc(LOC.baxCrate), () => has(ITEM.baxKey), 12, 3);
    }
    // Cause of the 8 failed runs (MEASURED practice, quest_waterfall_falls preset): the fire giant room is
    // shut by a closed large double door (loc 1516/1519 at 2564-2565,9881, maps/m40_154.jm2). The SDK collision masks
    // doors, so bot.walkTo plans through it, but the client route stops at it: a key use from the south room gets
    // "I can't reach that!" and a walk click is client_rejected. The bot then stood in the south room until the shadow
    // spiders and giants killed it. Fix: open the double door from its south tile, run to the door's own tile
    // (2568,9893), and use the key there. The tiles 2568,9892-9893 are a 1-wide corridor that a size-2 giant cannot enter.
    const DOUBLE_DOOR = { x: 2564, z: 9881 };
    const DOOR_TILE = { x: 2568, z: 9893 };
    const pastGiantDoor = () => inBox(2562, 9894, 2572, 9901);
    const npcs = (): any[] => st()?.nearbyNpcs ?? [];
    const giants = (): any[] => npcs().filter(n => /^fire giant$/i.test(n.name));
    // Chebyshev gap from a tile to the nearest giant footprint (size 2, SW tile).
    const giantGap = (x: number, z: number): number => {
        let best = 99;
        for (const g of giants()) {
            const gx = g.tileX ?? g.x, gz = g.tileZ ?? g.z, sz = g.size ?? 2;
            const dx = x < gx ? gx - x : x > gx + sz - 1 ? x - (gx + sz - 1) : 0;
            const dz = z < gz ? gz - z : z > gz + sz - 1 ? z - (gz + sz - 1) : 0;
            best = Math.min(best, Math.max(dx, dz));
        }
        return best;
    };
    const doorShut = () => !!findLoc(l => (l.id === 1516 || l.id === 1519) && l.z === DOUBLE_DOOR.z && Math.abs(l.x - 2564.5) <= 1);
    // Shadow spiders halve prayer independently of melee protection. Take the
    // direct client path across the hall and leave before opening the door if low.
    const leaveHall = async () => {
        goOnInFalls(s);
        // The points of the way out buy nothing more, so the quiet way waits for few spiders.
        if (QUIET) await quietRun('return to ledge exit', 2575, 9863, undefined, 5);
        else await dash('return to ledge exit', [[2575,9863]]);
        await step('falls exit', () => opLoc({ id: 2000, x: 2575, z: 9861 }), () => near(2511,3463,3), 15, 4);
        giantCover?.release();
        giantCover = undefined;
        await step('return barrel', () => opLoc(LOC.barrel), () => near(2527,3413,4), 15, 4);
    };
    const reserveLow = () => process.env.IRONMAN_LIVE_STAGE === '1' && (!canPfm() || prayerPoints() < WATERFALL_CROSS_PRAYER);
    const approachDoor: [number, number] = [DOUBLE_DOOR.x, DOUBLE_DOOR.z - 1];
    // The spiders can take the reserve before the door opens or while it opens (live MoreHaggis: 12 points at the
    // door, 6 after it opened, then a stop at the second check). Each time: out by the ledge exit, the altar, and back
    // in with the key straight to the door, which skips the spider-lined crate trip. At most twice.
    let recharges = 0;
    const restoreAndReturn = async (): Promise<void> => {
        await leaveHall();
        if (recharges >= 2) await fail('insufficient prayer after altar');
        if (!has(ITEM.baxKey) || !has(ITEM.rope)) await fail('cannot restore crossing kit');
        recharges++;
        await rechargeAtAltar('door');
        await enterFalls();
        coverHall();
        if (QUIET) await quietRun('return with key', ...approachDoor);
        else await dash('return with key', [approachDoor]);
    };
    // quest_waterfall.rs2:392 returns the raised chamber to the original room; door 2000:287 exits to the ledge, and
    // barrel:291 washes safely to 2527,3413. A giant hits up to 11 of 10 Hitpoints, no point comes back in the room, and a
    // stop here hands the next row an account behind the giants. So the way out never stops for the prayer points:
    // with few left the prayer waits for the open door, and with none the account runs.
    const exitFalls = async (): Promise<void> => {
        goOnInFalls(s);
        // The reward opens a page for the Attack level and one for the Strength level, and the server keeps the door shut while a page is
        // open. The step below clicks a page away only after its 20 ticks, so all twelve plays of hosted runs 52953241451 and 52953245704
        // lost 35 ticks here. No monster is in this room.
        for (let i = 0, sent = false; QUIET && i < 24 && inBox(...WATERFALL_RAISED_ROOM) && !died; i++) {
            const page: any = s.sdk.getDialog();
            if (page?.isOpen) { sent = false; if (!page.isWaiting) void s.sdk.sendClickDialog(0); }
            else if (!sent) { sent = true; void useOnLoc(ITEM.baxKey, LOC.raisedDoor); }
            await waitTicks(s, 1);
        }
        if (inBox(...WATERFALL_RAISED_ROOM)) await step('raised room key exit', () => useOnLoc(ITEM.baxKey, { id: 2002, x: 2604, z: 9900 }), () => inBox(2562,9894,2572,9901), 20, 4);
        console.log(`MILESTONE return-crossing ${T()} ${prayerHp()}`);
        const cover = (): void => { if (prayerMax() >= 43 && prayerPoints() > 0 && process.env.PRAYER_GUARD !== '0') giantCover ??= protectSessionPrayer(s.sdk, PROTECT.melee, 'steady'); };
        if (canPfm()) {
            cover();
            if (giantCover && !await waitUntil(s, pfmOn, { timeoutTicks: 4 })) await fail('unconfirmed melee protection before the return crossing');
        }
        if (pastGiantDoor()) await step('south key door return', () => useOnLoc(ITEM.baxKey, LOC.giantDoor), () => !findLoc(l => l.id === 2002 && l.x === LOC.giantDoor.x && l.z === LOC.giantDoor.z), 12, 4);
        cover();
        if (pos()?.worldZ > DOUBLE_DOOR.z) {
            await dash('return through giant room', pos()!.worldZ >= 9891 ? [[2568,9891],[2565,9883]] : [[2565,9883]]);
            await step('return double door', async () => { const d = findLoc(l => [1516,1519].includes(l.id) && l.z === 9881); if (d) await opLoc(d, opIndex(d,/^open$/i)); }, () => !doorShut(), 8, 4);
            await dash('return to hall', [[2564,9880]]);
        }
        await leaveHall();
    };
    if (onlyExit) {
        await exitFalls();
        off();
        if (opts.keepAlive) return { attackXp: 0, strengthXp: 0, ticks: T() };
        await finish([s], !died, `left the falls after the quest ${detail()}`);
        return { attackXp: 0, strengthXp: 0, ticks: T() };
    }
    // The last spider on the way stands beside the ledge exit. With too few points left the account turns back there, not at
    // the door.
    if (!inRoom && !QUIET) await dash('double door', near(2589,9887,3) ? [[2584,9876], approachDoor] : [approachDoor], reserveLow);
    // The first attack of a spider takes half of the points. Its next ones take none while they come within 8 ticks (shadow_spider.rs2
    // npc_retal_ready), and no other spider attacks in that time. From the east half of the hall the run to the door takes longer than
    // that, so the account first walks on with the spider beside it until its next attack, and runs then.
    const drainedFar = (): boolean => s.tick() - drainTick <= 1 && (pos()?.worldX ?? 0) > 2574;
    // A skeleton comes to the crate in nearly each play, hits nothing through the prayer, and keeps the spiders off for 8 ticks as the rat
    // does. It follows for 11 tiles from its place. So the account walks to the hall with it, and runs to the door on a fresh hit.
    if (!inRoom && QUIET && !MIGHTY && canPfm() && near(2589, 9887, 3)) {
        const from = s.tick(), hit = hitSince(from - 6), points = prayerPoints();
        const skeletons = (): any[] => (st()?.nearbyNpcs ?? []).filter((n: any) => /^skeleton$/i.test(n.name) && (n.tileZ ?? n.z) <= 9889 && (n.tileX ?? n.x) >= 2578)
            .map((n: any) => ({ index: n.index, x: n.tileX ?? n.x, z: n.tileZ ?? n.z })).sort((a: any, b: any) => gapTo(a) - gapTo(b));
        const gapTo = (n: { x: number; z: number }): number => Math.max(Math.abs(n.x - pos()!.worldX), Math.abs(n.z - pos()!.worldZ));
        // It attacks a player one tile away, so the account goes to the nearest one when none has come.
        const age = (): number => s.tick() - hit();
        for (let near1 = skeletons()[0]; near1 && s.tick() - from < 10 && !died && (age() > 4 || gapTo(near1) > 2); near1 = skeletons()[0]) {
            await guard('skeleton shield');
            if (gapTo(near1) > 1) await s.direct({ type: 'walkTo', x: near1.x, z: near1.z, running: true, reason: 'SDK' });
            await waitTicks(s, 1);
        }
        // It walks a tile a tick, and each hit costs it one: two tiles behind it still comes up for the next hit in time. Another one often
        // takes its place, so any skeleton counts. The account never goes back for one: with an old hit it runs on.
        const led = age() <= 4;
        // A tile off the line has no way on by single steps, and each hit starts the 8 ticks again: a play of hosted run 52963521649 stood
        // there for 153 ticks until its points and its Hitpoints were gone. So the walk has an end, a floor of points, and a way back to the line.
        // After a way back the account runs on the hit that it got there, from the door of the hall: a further walk would lose the skeleton again.
        let was = '', still = 0, back = false;
        for (const start = s.tick(); led && !died;) {
            await guard('hall from the east');
            noteDrain('hall from the east');
            const next = skeletons()[0], there = near(2579, 9876, 0) || (back && pos()!.worldX <= 2584 && pos()!.worldZ <= 9877);
            if (!skeletonWalkGoesOn({ ticks: s.tick() - start, points: prayerPoints(), age: age(), there })) break;
            const here = `${pos()!.worldX},${pos()!.worldZ}`;
            still = here === was && age() < 4 ? still + 1 : 0;
            was = here;
            const move = next ? skeletonWalkMove(gapTo(next), age()) : 'wait';
            if (move === 'back') { back = true; await s.direct({ type: 'walkTo', x: pos()!.worldX + Math.sign(next.x - pos()!.worldX), z: pos()!.worldZ + Math.sign(next.z - pos()!.worldZ), running: true, reason: 'SDK' }); }
            if (!there && move === 'on') { const to = still >= 2 ? { x: 2584, z: 9876 } : crateWayStep(pos()!.worldX, pos()!.worldZ); await s.direct({ type: 'walkTo', x: to.x, z: to.z, running: true, reason: 'SDK' }); }
            await waitTicks(s, 1);
        }
        console.log(`WATERFALL_SKELETON_LEAD ${led ? 'led' : 'none'} ticks=${s.tick() - from} hit=${hit() - from} points=${points}->${prayerPoints()} at=${pos()?.worldX},${pos()?.worldZ} hp=${hp()}`);
    }
    if (!inRoom && QUIET) await quietRun('double door', ...approachDoor, () => reserveLow() || drainedFar());
    if (!inRoom && QUIET && drainedFar() && !reserveLow()) {
        const from = s.tick(), hit = hitSince(from), me = { x: pos()!.worldX, z: pos()!.worldZ };
        const spider: any = (st()?.nearbyNpcs ?? []).filter((n: any) => /^shadow spider$/i.test(n.name)).sort((a: any, b: any) => a.distance - b.distance)[0];
        if (spider) await leadRat('double door', spider.index, { x: 2570, z: 9875 }, (x, z) => x > 2583 && z > 9877 ? { x: 2584, z: z - 1 } : { x: x - 1, z: x <= 2577 ? 9875 : z <= 9874 ? 9874 : 9876 }, () => Math.max(hit(), from), () => hit() > from + 1);
        console.log(`WATERFALL_SPIDER_LEAD ticks=${s.tick() - from} hit=${hit() - from} from=${me.x},${me.z} at=${pos()?.worldX},${pos()?.worldZ} points=${prayerPoints()} hp=${hp()}`);
        await quietRun('double door', ...approachDoor, reserveLow);
    }
    while (!inRoom) {
        if (reserveLow()) {
            await restoreAndReturn();
            continue;
        }
        await step('open double door', async () => {
            const d = findLoc(l => (l.id === 1516 || l.id === 1519) && l.z === DOUBLE_DOOR.z && Math.abs(l.x - 2564.5) <= 1);
            if (d) await opLoc({ id: d.id, x: d.x, z: d.z }, opIndex(d, /^open$/i));
        }, () => !doorShut(), 6, 4);
        await topUp('top up', FOOD.crossAt);
        if (!reserveLow()) break;
        await restoreAndReturn();
    }
    crossing = !inRoom;
    // Shield: in single-way combat no NPC attacks a player that another NPC attacked in the last 8 ticks
    // (npc_check_notcombat, npc_combat.rs2:382-391). The run from here to the 1-wide corridor (2568,9891) takes about
    // 6 ticks. So the bot starts it on the tick after a hit from a spider or rat, never with no shield when one can be
    // had. Without it a giant hit for 7 in the room (MEASURED practice: `WARN hp 3 at 957 2565,9887`, giant in combat).
    const giantIdx = () => new Set(giants().map(g => g.index));
    const shieldHit = (): boolean => (st()?.combatEvents ?? []).some((e: any) => e.type === 'damage_taken' && e.sourceType === 'npc'
        && !giantIdx().has(e.sourceIndex) && e.tick >= s.tick() - 1);
    const usePfm = (s.sdk.getSkill('Prayer')?.baseLevel ?? 1) >= 43 && prayerPoints() >= WATERFALL_CROSS_PRAYER;
    // A giant can still target the player through the puzzle door. Keep the
    // guard focused on melee through both crossings until the falls exit.
    if (usePfm && !inRoom) {
        coverHall();
        if (process.env.PRAYER_GUARD === '0') await setPfm(true);
        if (!await waitUntil(s, pfmOn, { timeoutTicks: 4 })) {
            await leaveHall();
            await fail('unconfirmed melee protection before the giant room');
        }
    }
    let shieldWait = 0;
    if (!usePfm && !inRoom) {
        for (; shieldWait < 12 && !shieldHit() && !died; shieldWait++) { await guard('shield'); await waitTicks(s, 1); }
    }
    await topUp('top up', FOOD.crossAt);
    console.log(`MILESTONE crossing ${T()} hp=${hp()} shield=${shieldHit()} waited=${shieldWait} gap=${giantGap(2564, 9885)}`);
    let lastSend = -99;
    let still = 0;
    let prevAt = '';
    let keySent = -99;
    let rejected = 0;
    for (let i = 0; i < 60 && !inRoom && !pastGiantDoor(); i++) {
        await guard('giant door');
        const at = `${pos()?.worldX},${pos()?.worldZ}`;
        still = at === prevAt ? still + 1 : 0;
        prevAt = at;
        if (near(DOOR_TILE.x, DOOR_TILE.z, 0)) {
            if (s.tick() - keySent >= 2) { keySent = s.tick(); await useOnLoc(ITEM.baxKey, LOC.giantDoor); }
        } else if (lastSend < 0 || lastEat > lastSend || still >= 2) {
            lastSend = s.tick();
            still = 0;
            const w: any = await s.direct({ type: 'walkTo', x: DOOR_TILE.x, z: DOOR_TILE.z, running: true, reason: 'SDK' });
            if (w && w.success === false) {
                rejected++;
                // The double door shut again (another player, or its timer): open it from wherever the bot is.
                const d = findLoc(l => (l.id === 1516 || l.id === 1519) && l.z === DOUBLE_DOOR.z && Math.abs(l.x - 2564.5) <= 1);
                if (d) await opLoc({ id: d.id, x: d.x, z: d.z }, opIndex(d, /^open$/i));
            }
            if (TRACE) console.log(`TRACE walk ${JSON.stringify(w)?.slice(0, 160)}`);
        }
        await waitTicks(s, 1);
    }
    if (rejected) console.log(`WARN giant door walk rejected ${rejected} times`);
    crossing = false;
    await guard('giant door');
    if (!inRoom && !pastGiantDoor()) await fail('step giant door');
    const inPuzzle = () => inBox(...WATERFALL_PUZZLE_ROOM), raised = () => inBox(...WATERFALL_RAISED_ROOM);
    // From stage 8 the key brings the player to the raised floor (quest_waterfall.rs2 [oplocu,baxtorian_door_2_waterfall_quest]).
    if (!inRoom) await step('puzzle door', () => useOnLoc(ITEM.baxKey, LOC.puzzleDoor), from === 8 ? raised : inPuzzle, 15, 4);
    if (usePfm && !giantCover) await setPfm(false);
    // The puzzle room has no monster. Each tick with the prayer on takes a fifth of a point.
    giantCover?.release();
    giantCover = undefined;
    milestone(6);

    // 7. One rune of each type on each pillar; every use deletes one rune, a repeat only prints "You remember".
    const placed = new Map<number, number>(RUNES.map(id => [id, 0]));
    for (const [px, pz] of PILLARS) {
        for (const id of PILLAR_RUNES) {
            // The room was entered with six of each rune, so an empty stack has served each pillar.
            if (inRoom && !has(id)) { placed.set(id, placed.get(id)! + 1); continue; }
            const before = cnt(id);
            const puff0 = msgCount(/disappears in a puff/i);
            const seen0 = msgCount(/remember putting that type/i);
            await step(`pillar ${px},${pz} rune ${id}`, () => useOnLoc(id, { id: LOC.pillar, x: px, z: pz }),
                () => (cnt(id) < before && msgCount(/disappears in a puff/i) > puff0) || msgCount(/remember putting that type/i) > seen0, 5, 6);
            placed.set(id, placed.get(id)! + 1);
            if (TRACE) console.log(`TRACE pillar ${px},${pz} rune ${id} at ${T()} pos=${pos()?.worldX},${pos()?.worldZ}`);
        }
    }
    // A short pillar set makes the statue drop a boulder for 20 damage (quest_waterfall.rs2:435): never risk it. The pack
    // can hold more runes than the pillars take (the tutorial's 25 air runes when the kit was never banked).
    if (PILLAR_RUNES.some(id => placed.get(id)! < PILLARS.length)) await fail(`pillar runes placed: ${RUNES.map(id => placed.get(id)).join('/')} of ${PILLARS.length}`);

    // 8. Amulet on Glarial's statue raises the floor (teleport to 2603,9914) and sets 8.
    if (from !== 8) {
        await packAmulet(s);
        await step('statue', () => useOnLoc(ITEM.amulet, LOC.statue), raised, 15, inRoom ? 1 : 3);
    }
    milestone(8);

    // 10. Urn on the chalice (never op1: that floods the cavern). The reward queue sets 10 and grants the XP.
    // The reward needs 5 free slots. The danger is over here, so spare food goes first. A quest sweep brings its own kind, such as sharks.
    if (!MIGHTY && inv().length > 23) {
        const dropCount = inv().length - 23;
        const foods = inv().filter(x => isEdible(x.id)).slice(0, dropCount);
        for (const l of foods) void s.direct({ type: 'dropItem', slot: l.slot, reason: 'SDK' });
        await waitUntil(s, () => inv().length <= 23 || died, { timeoutTicks: 3 });
    }
    if (inv().length > 23) await fail(`needs 5 free slots, has ${28 - inv().length}`);
    await step('chalice', () => useOnLoc(ITEM.urn, LOC.chalice), () => atkXp() - atk0 >= WATERFALL_REWARD_MIN, 15, 3);
    milestone(10);

    const shouldExit = opts.exitFalls ?? MIGHTY;
    if (!shouldExit) off();
    const gained = atkXp() - atk0;
    const strGained = strXp() - str0;
    console.log(`RATE attack ${gained} ${T()}`);
    console.log(`INFO walkPath ticks=${walkTicks}`);
    let preserved = true, rewardsBanked = false;
    if (shouldExit && !died) {
        await exitFalls();
        if (MIGHTY) {
            await walk('Waterfall reward return to bank', [[WF_BANK.x,WF_BANK.z,2]]);
            await bankWaterfallPack(s);
            const final = waterfallAssets(s);
            preserved = !!initialAssets && waterfallConserved(initialAssets, final, FOOD.id, eats);
            rewardsBanked = [ [1601,2], [2357,2], [299,40] ].every(([id,n]) => (final.get(id) ?? 0) - (initialAssets?.get(id) ?? 0) === n);
            console.log(`WATERFALL_BANK ${JSON.stringify({ attackXp: gained, strengthXp: strGained, preserved, rewardsBanked, foodId: FOOD.id, eaten: eats, foodLeft: final.get(FOOD.id) ?? 0, diamonds: final.get(1601) ?? 0, goldBars: final.get(2357) ?? 0, seeds: final.get(299) ?? 0, hpMin, died })}`);
            await s.bot.closeBank();
        }
        off();
    }
    const ok = (MIGHTY ? gained === 343750 && strGained === 343750 && preserved && rewardsBanked : gained >= WATERFALL_REWARD_MIN) && !died;
    if (opts.keepAlive) {
        if (!ok) throw new Error(`Waterfall incomplete: attackXp=${gained} strengthXp=${strGained} ${detail()}`);
        return { attackXp: gained, strengthXp: strGained, ticks: T() };
    }
    await finish([s], ok, `attackXp=${gained} strengthXp=${strGained} preserved=${preserved} rewardsBanked=${rewardsBanked} ${detail()}`);
    return { attackXp: gained, strengthXp: strGained, ticks: T() };
} catch (e) {
    off?.();
    if (opts.keepAlive || opts.session) throw e;
    await finish([s], false, String(e));
    return { attackXp: 0, strengthXp: 0, ticks: 0 };
} finally {
    hpFloorOf(s)?.configure({ plannedLowHp: undefined });
    giantCover?.release();
    off?.();
}

}
// The way through the hall of Waterfall Quest between the shadow spiders. A spider takes half the prayer points with each attack and
// takes a player as its target only from one tile away (server all.npc: shadow_spider huntrange=1), so a run whose ticks end two tiles
// or more from each spider costs no point. The spiders walk nearly all the time: with a chance of 1 in 8 a tick each takes a new tile
// within 10 tiles of its place and walks there in a straight line (server Npc.ts wander). So the search asks where each spider can be at
// the end of each tick to come, not where it stands now.
type Spot = { x: number; z: number };
/** A spider and its last step, 0,0 when it stood still. */
export type Spider = Spot & { dx: number; dz: number };
const DIRS = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]] as const;
/** The five spiders have their places round this tile (server maps/m40_154.jm2). */
const PLACE = { x: 2576, z: 9876 }, WANDER = 10, NEW_TILE = 1 / 8;
const SAMPLES = 160;

/** The chance that a spider ends each of the next ticks one tile or less from a tile: `[tick - 1].get(key)`. */
function forecast(open: (x: number, z: number, dx: number, dz: number) => boolean, key: (x: number, z: number) => number, spiders: readonly Spider[], ticks: number): Map<number, number>[] {
    // A fixed row of numbers, so the same hall gives the same way.
    let seed = 1;
    const random = () => (seed = (seed * 48271) % 2147483647) / 2147483647;
    const near = Array.from({ length: ticks }, () => new Map<number, number>());
    const place = () => ({ x: PLACE.x + Math.round(random() * 2 * WANDER - WANDER), z: PLACE.z + Math.round(random() * 2 * WANDER - WANDER) });
    for (const spider of spiders) for (let n = 0; n < SAMPLES; n++) {
        let { x, z } = spider, to = { x, z };
        if (spider.dx || spider.dz) for (let i = 0; i < 20; i++) {
            to = place();
            if (Math.sign(to.x - x) === spider.dx && Math.sign(to.z - z) === spider.dz) break;
        }
        for (const tick of near) {
            if (random() < NEW_TILE) to = place();
            const dx = Math.sign(to.x - x), dz = Math.sign(to.z - z);
            if (dx && dz && open(x, z, dx, dz)) { x += dx; z += dz; }
            else if (dx && open(x, z, dx, 0)) x += dx;
            else if (dz && open(x, z, 0, dz)) z += dz;
            for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const k = key(x + i, z + j); tick.set(k, (tick.get(k) ?? 0) + 1 / SAMPLES); }
        }
    }
    return near;
}

/**
 * The tile where the next tick should end: a step, two steps, or the own tile to let a spider pass. `flags` has scene tiles, `base` is the
 * world tile of scene tile 0,0, `price` is the price of one attack in ticks, and no spider attacks at the end of the
 * next `shield` ticks. Undefined when no way leads to the goal in `maxTicks`.
 */
export function quietStep(flags: FlagsAt, base: Spot, from: Spot, goal: Spot, spiders: readonly Spider[], opts: QuietOptions = {}): Spot | undefined {
    return quietWay(flags, base, from, goal, spiders, opts)?.first;
}

type QuietOptions = { price?: number; shield?: number; maxTicks?: number };

/** The same search with the ticks of its way and the attacks to expect on it, to choose the moment of the start. */
export function quietWay(flags: FlagsAt, base: Spot, from: Spot, goal: Spot, spiders: readonly Spider[], { price = 20, shield = 0, maxTicks = 34 }: QuietOptions = {}): { first?: Spot; ticks: number; attacks: number } | undefined {
    const key = (x: number, z: number) => x * 16384 + z;
    const steps = new Map<number, boolean>();
    const open = (x: number, z: number, dx: number, dz: number): boolean => {
        const k = key(x, z) * 9 + (dx + 1) * 3 + dz + 1;
        let ok = steps.get(k);
        if (ok === undefined) steps.set(k, ok = canStepLocal(flags, x - base.x, z - base.z, dx, dz));
        return ok;
    };
    const near = forecast(open, key, spiders, maxTicks);
    const ways = new Map<number, Spot[]>();
    const ends = (x: number, z: number): Spot[] => {
        const k = key(x, z), old = ways.get(k);
        if (old) return old;
        const seen = new Map<number, Spot>([[k, { x, z }]]);
        for (let step = 0; step < 2; step++) for (const e of [...seen.values()]) for (const [dx, dz] of DIRS)
            if (!seen.has(key(e.x + dx, e.z + dz)) && open(e.x, e.z, dx, dz)) seen.set(key(e.x + dx, e.z + dz), { x: e.x + dx, z: e.z + dz });
        ways.set(k, [...seen.values()]);
        return ways.get(k)!;
    };
    // One layer for each tick: the cheapest way to stand on a tile at its end.
    let layer = new Map<number, { x: number; z: number; cost: number; first?: Spot }>([[key(from.x, from.z), { ...from, cost: 0 }]]);
    let best: { cost: number; ticks: number; first?: Spot } | undefined;
    for (let tick = 1; tick <= maxTicks; tick++) {
        const next = new Map<number, { x: number; z: number; cost: number; first?: Spot }>();
        for (const at of layer.values()) {
            if (best && at.cost >= best.cost) continue;
            for (const e of ends(at.x, at.z)) {
                const k = key(e.x, e.z), cost = at.cost + 1 + (tick > shield ? price * (near[tick - 1]!.get(k) ?? 0) : 0), old = next.get(k);
                if (!old || cost < old.cost) next.set(k, { ...e, cost, first: at.first ?? e });
            }
        }
        const done = next.get(key(goal.x, goal.z));
        if (done && (!best || done.cost < best.cost)) best = { cost: done.cost, first: done.first, ticks: tick };
        layer = next;
    }
    return best && { first: best.first, ticks: best.ticks, attacks: (best.cost - best.ticks) / price };
}

if (import.meta.main) await runWaterfall();
// From quest-sweep: Protect from Melee in the dungeons (the strict account has no lobsters), and the barrel out of the
// falls so the next quest starts on the river bank (2527,3413), not in Baxtorian's chamber.
else if ((globalThis as { QUEST_SESSION?: Session }).QUEST_SESSION) await runWaterfall({ exitFalls: true, protectMelee: true });

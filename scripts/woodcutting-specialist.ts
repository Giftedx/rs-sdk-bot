import { existsSync } from 'node:fs';
import { xpForLevel } from '../packages/planner/src/curve';
import { componentId } from '../packages/core/src/logout';
import { finish } from '../packages/core/src/bot';
import type { Session } from '../packages/core/src/inprocess';
import { waitTicks } from '../packages/core/src/ticks';
import { isFlagged, isTileWalkable } from '../vendor/rs-sdk/sdk/pathfinding';
import { hitBeatTick, planHitBeat, type HitBeatInput, type HitBeatState } from '../packages/workers/src/gather/knife-reset';
import { runOakRoute } from './woodcutting-oak-beat';
import {
    openHelperAndMain,
    skipTutorialFast,
    startHelperTradeArm,
    receiveTradeFast,
    settleHelper,
    rubTeleport,
    walkWaypointsSafe,
    slotOfId,
    itemQty,
    OBJ_GLORY_4,
    OBJ_KNIFE,
    OBJ_LOGS,
    SKILL_MULTI3_MAKE1_A,
} from './gathering-specialist-lib';

export { OBJ_KNIFE, OBJ_LOGS };
export const OBJ_RUNE_AXE = 1359;
export const OBJ_OAK_LOGS = 1521;
export const OBJ_WILLOW_LOGS = 1519;
export const OBJ_SHORTBOW = 841;
export const OBJ_MONK_ROBE_BOTTOM = 542;
export const OBJ_MONK_ROBE_TOP = 544;
export const OBJ_HOLY_SYMBOL = 1718;
export const OBJ_DRAGON_BONES = 536;
export const OBJ_PRAYER_POTION_4 = 2434;
export const PRAYER_POTION_IDS = [2434, 139, 141, 143] as const;
export const OBJ_AIR_RUNE = 556;
export const OBJ_CAKE = 1891;
export const OBJ_MIND_RUNE = 558;
export const PROTECT_FROM_MELEE_PRAYER = 14;
const PROTECT_LEVEL = 43;
const GLORY_IDS = [1712, 1710, 1708, 1706] as const;

// 25 items fit after 4-tick tutorial junk drop (keeping Shortbow + 25 supply slots = 26 occupied slots).
// 11 dragon bones give Prayer 43. The robes and the symbol slow the drain, and the prayer is on only for the swings, so 6 doses hold it to 99.
// A cake holds 3 meals in one slot, for a swing that a late click leaves open: the HP floor ends a run that has no food.
export const WOODCUTTING_SPECIALIST_SUPPLIES: Readonly<Record<number, number>> = {
    [OBJ_RUNE_AXE]: 1,
    [OBJ_KNIFE]: 1,
    [OBJ_LOGS]: 1,
    [OBJ_GLORY_4]: 1,
    [OBJ_MONK_ROBE_BOTTOM]: 1,
    [OBJ_MONK_ROBE_TOP]: 1,
    [OBJ_HOLY_SYMBOL]: 1,
    [OBJ_AIR_RUNE]: 150,
    [OBJ_MIND_RUNE]: 150,
    [OBJ_DRAGON_BONES]: 11,
    [OBJ_PRAYER_POTION_4]: 2,
    [OBJ_CAKE]: 3,
};

const WC_KEEP_IDS = new Set<number>([...Object.keys(WOODCUTTING_SPECIALIST_SUPPLIES).map(Number), ...GLORY_IDS, ...PRAYER_POTION_IDS, OBJ_SHORTBOW]);

export type TreeKind = 'normal' | 'oak' | 'willow';
export interface Tree {
    x: number;
    z: number;
    kind: TreeKind;
}

// trees.dbrow at 25x: XP of a log, the level, and the rune axe chance at level 1 and at level 99 in 256ths.
const KINDS: Readonly<Record<TreeKind, { xp: number; level: number; low: number; high: number; size: number }>> = {
    normal: { xp: 625, level: 1, low: 224, high: 700, size: 2 },
    oak: { xp: 937.5, level: 15, low: 112, high: 350, size: 3 },
    willow: { xp: 1687.5, level: 30, low: 56, high: 175, size: 2 },
};

/** Oaks beside the Draynor jail (multi combat, three guards that attack each player) and the south willows of Draynor (one black knight). */
export const TWIN_TREES: readonly Tree[] = [
    { x: 3114, z: 3239, kind: 'oak' },
    { x: 3114, z: 3243, kind: 'oak' },
    { x: 3118, z: 3246, kind: 'oak' },
    { x: 3115, z: 3250, kind: 'oak' },
    { x: 3088, z: 3227, kind: 'willow' },
    { x: 3087, z: 3231, kind: 'willow' },
    { x: 3088, z: 3234, kind: 'willow' },
];
const FIRST_TREES = { x: 3111, z: 3249 } as const;
/** On the way to the willows, near the spawn of the black knight. */
const KNIGHT_VIEW = { x: 3096, z: 3227 } as const;
const KNIGHT_SPAWN = { x: 3101, z: 3220 } as const;
const JAIL_WOOD = { x0: 3098, x1: 3122, z0: 3234, z1: 3262 } as const;
const WILLOW_WOOD = { x0: 3087, x1: 3090, z0: 3225, z1: 3236 } as const;
const GUARD_SPAWNS = [{ x: 3109, z: 3237 }, { x: 3120, z: 3238 }, { x: 3121, z: 3249 }] as const;

/** A guard drops a target that is more than 8 tiles from the spawn of the guard. */
export const outOfGuardReach = (x: number, z: number) => GUARD_SPAWNS.every(g => Math.max(Math.abs(g.x - x), Math.abs(g.z - z)) > 9);

/** The black knight walks at most 12 tiles from its spawn, and it swings from a tile beside the player. */
export function inKnightReach(x: number, z: number): boolean {
    const reach = (kx: number, kz: number) => Math.max(Math.abs(KNIGHT_SPAWN.x - kx), Math.abs(KNIGHT_SPAWN.z - kz)) <= 12
        && !TWIN_TREES.some(t => kx >= t.x && kx < t.x + KINDS[t.kind].size && kz >= t.z && kz < t.z + KINDS[t.kind].size);
    return reach(x + 1, z) || reach(x - 1, z) || reach(x, z + 1) || reach(x, z - 1);
}

/** The ticks between two swings of a jail guard and of the black knight. */
const SWING = 5;

/** The server moves a running player 2 tiles in a tick, then tries the click again in the same tick. */
const RUN_STEPS = 2;

const blockedTile = (x: number, z: number) => !isTileWalkable(0, x, z);

/** A monster reads the prayer in the tick of its swing, and the prayer drains only in the ticks when it is on. So it is on for a swing, for an overdue swing, and while no beat is known. */
export function wantsPrayer(attackers: readonly number[], t: number): boolean {
    return attackers.length === 0 || attackers.some(hit => t - hit >= SWING);
}

export function isBesideTree(px: number, pz: number, t: Tree): boolean {
    const size = KINDS[t.kind].size;
    const inX = px >= t.x && px <= t.x + size - 1, inZ = pz >= t.z && pz <= t.z + size - 1;
    return (inZ && (px === t.x - 1 || px === t.x + size)) || (inX && (pz === t.z - 1 || pz === t.z + size));
}

/** The chance of a log in one roll with a rune axe (stat_random). */
export function logChance(kind: TreeKind, level: number): number {
    const k = KINDS[kind];
    if (level < k.level) return 0;
    return Math.min(1, (Math.floor(k.low * (99 - level) / 98) + Math.floor(k.high * (level - 1) / 98) + 1) / 256);
}

/** A wall on the stand tile towards the tree refuses the click, and the server then walks around the wall. */
function wallTowards(x: number, z: number, t: Tree): boolean {
    const size = KINDS[t.kind].size;
    const side = x < t.x ? 0x8 : x >= t.x + size ? 0x80 : z < t.z ? 0x2 : 0x20;
    return isFlagged(x, z, 0, side);
}

const STEPS = [[-1, 0], [1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-1, 1], [1, 1]] as const;

/** The tile where a click on the tree ends within a run of one tick. The client tries west, east, south and north first. */
export function clickLanding(from: { x: number; z: number }, tree: Tree, blocked: (x: number, z: number) => boolean): { x: number; z: number } | undefined {
    const seen = new Set([`${from.x},${from.z}`]);
    const queue = [{ ...from, steps: 0 }];
    for (const at of queue) {
        if (isBesideTree(at.x, at.z, tree)) return { x: at.x, z: at.z };
        if (at.steps === RUN_STEPS) continue;
        for (const [dx, dz] of STEPS) {
            const x = at.x + dx, z = at.z + dz;
            if (seen.has(`${x},${z}`) || blocked(x, z) || (dx !== 0 && dz !== 0 && (blocked(at.x + dx, at.z) || blocked(at.x, at.z + dz)))) continue;
            seen.add(`${x},${z}`);
            queue.push({ x, z, steps: at.steps + 1 });
        }
    }
    return undefined;
}

/** The knight walks straight towards the player, so a tree or a wall between them stops it. */
export function knightComes(from: { x: number; z: number }, to: { x: number; z: number }, blocked: (x: number, z: number) => boolean): boolean {
    let { x, z } = from;
    for (let i = 0; i < 24; i++) {
        if (Math.abs(to.x - x) + Math.abs(to.z - z) <= 1) return true;
        const dx = Math.sign(to.x - x), dz = Math.sign(to.z - z);
        const east = dx !== 0 && !blocked(x + dx, z), north = dz !== 0 && !blocked(x, z + dz);
        if (east && north && !blocked(x + dx, z + dz) && Math.max(Math.abs(to.x - x), Math.abs(to.z - z)) > 1) { x += dx; z += dz; }
        else if (east) x += dx;
        else if (north) z += dz;
        else return false;
    }
    return false;
}

/** The nearest tile from which a knight behind a tree or a wall can come to the player, or undefined. */
export function callTile(knight: { x: number; z: number }, from: { x: number; z: number }, blocked: (x: number, z: number) => boolean, usable: (x: number, z: number) => boolean): { x: number; z: number } | undefined {
    const far = (c: { x: number; z: number }) => Math.max(Math.abs(c.x - from.x), Math.abs(c.z - from.z));
    const tiles: { x: number; z: number }[] = [];
    for (let x = knight.x - 7; x <= knight.x + 7; x++) for (let z = knight.z - 7; z <= knight.z + 7; z++) {
        if (!blocked(x, z) && knightComes(knight, { x, z }, blocked)) tiles.push({ x, z });
    }
    return tiles.sort((a, b) => far(a) - far(b)).find(c => usable(c.x, c.z));
}

export interface TreeStand {
    tree: Tree;
    x: number;
    z: number;
    score: number;
}

/** Rank the stands of the trees that are up by XP a tick, with the walk to the stand and the rolls that the tree still gives. */
export function rankStands(up: readonly Tree[], me: { x: number; z: number }, level: number, ticksPerRoll: number, twins = TWIN_TREES): TreeStand[] {
    const out: TreeStand[] = [];
    for (const tree of up) {
        const p = logChance(tree.kind, level);
        if (p === 0) continue;
        const { size, xp } = KINDS[tree.kind];
        for (let x = tree.x - 1; x <= tree.x + size; x++) {
            for (let z = tree.z - 1; z <= tree.z + size; z++) {
                if (!isBesideTree(x, z, tree)) continue;
                const gap = Math.min(...twins.filter(t => t.kind === tree.kind && (t.x !== tree.x || t.z !== tree.z)).map(t => {
                    if (isBesideTree(x, z, t)) return 0;
                    const far = Math.max(t.x - x, x - (t.x + size - 1), t.z - z, z - (t.z + size - 1));
                    return Math.max(1, far - 1);
                }));
                const rolls = (tree.kind === 'normal' ? 1 : 8) / p;
                const steps = Math.max(Math.abs(x - me.x), Math.abs(z - me.z));
                // A click walks 2 tiles and chops in the same tick. The small part keeps the player still between equal stands.
                const walk = steps <= RUN_STEPS ? steps / 10 : Math.ceil(steps / RUN_STEPS) + 1;
                out.push({ tree, x, z, score: xp * p * rolls / (rolls * ticksPerRoll + walk + (gap <= RUN_STEPS ? gap / 10 : Math.min(4, 1 + Math.ceil(gap / RUN_STEPS)))) });
            }
        }
    }
    return out.sort((a, b) => b.score - a.score);
}

const WIND_STRIKE = componentId('magic:wind_strike');
const AUTO_RETALIATE_ON_COMP = 150;

function equipActions(s: Session): Parameters<Session['direct']>[0][] {
    const acts: Parameters<Session['direct']>[0][] = [];
    for (const id of [OBJ_MONK_ROBE_TOP, OBJ_MONK_ROBE_BOTTOM, OBJ_SHORTBOW, OBJ_HOLY_SYMBOL]) {
        const item = s.sdk.getInventory().find(i => i.id === id);
        if (!item) continue;
        const op = item.optionsWithIndex?.find(o => /^(wield|wear|equip)$/i.test(o.text))?.opIndex ?? 2;
        acts.push({ type: 'useInventoryItem', slot: item.slot, optionIndex: op, reason: 'SDK' });
    }
    return acts;
}

/** Wear the kit during the walk, then choose rapid and auto-retaliate: a hit then sets the next roll to the next tick. */
async function wearKit(s: Session, stop: () => boolean): Promise<void> {
    // The first ticks belong to the walk.
    await waitTicks(s, 2);
    for (let i = 0; i < 6 && !stop(); i++) {
        const acts = equipActions(s).slice(0, 4);
        if (acts.length === 0) break;
        await Promise.all(acts.map(a => s.direct(a)));
        await waitTicks(s, 2);
    }
    const st = s.sdk.getState();
    if (st?.combatStyle?.currentStyle !== 1) await s.direct({ type: 'setCombatStyle', style: 1, reason: 'SDK' });
    if (st?.autoRetaliateEnabled === false) await s.direct({ type: 'clickComponent', componentId: AUTO_RETALIATE_ON_COMP, reason: 'SDK' });
}

const protectOn = (s: Session) => Boolean((s.sdk.getState() as { prayers?: { activePrayers?: boolean[] } } | undefined)?.prayers?.activePrayers?.[PROTECT_FROM_MELEE_PRAYER]);

/** The logs to drop: each oak and willow log, and the normal logs above three. The knife needs one normal log. */
export function dropSlots(inv: readonly { id: number; slot: number }[]): number[] {
    const normal = inv.filter(i => i.id === OBJ_LOGS).slice(3);
    return [...inv.filter(i => i.id === OBJ_OAK_LOGS || i.id === OBJ_WILLOW_LOGS), ...normal].map(i => i.slot);
}

/** No wall on the straight line between the player and a monster, so the spell leaves at once. */
function inView(a: { x: number; z: number }, b: { x: number; z: number }): boolean {
    const n = Math.max(Math.abs(b.x - a.x), Math.abs(b.z - a.z));
    let { x, z } = a;
    for (let i = 1; i <= n; i++) {
        const nx = Math.round(a.x + (b.x - a.x) * i / n), nz = Math.round(a.z + (b.z - a.z) * i / n);
        if ((nx > x && isFlagged(x, z, 0, 0x8)) || (nx < x && isFlagged(x, z, 0, 0x80)) || (nz > z && isFlagged(x, z, 0, 0x2)) || (nz < z && isFlagged(x, z, 0, 0x20))) return false;
        if (i < n && isFlagged(nx, nz, 0, 0x100)) return false;
        x = nx; z = nz;
    }
    return true;
}

/**
 * The last swing of each attacker, after a hit in `tick`. The client reports the monster that the player faces as the source,
 * and that is no monster during a chop. So only the beat tells the attackers apart.
 * `held` is true while a drink holds the player: the server then shows a hit after the hold, so the old beat stays.
 */
export function nextSwings(last: readonly number[], tick: number, held = false): number[] {
    const on = last.find(hit => (tick - hit) % SWING === 0) ?? last.find(hit => tick - hit > SWING);
    const swing = held && on !== undefined ? on + SWING * Math.floor((tick - on) / SWING) : tick;
    return [...last.filter(hit => hit !== on), swing];
}

interface ChopStats { rolls: number; hits: number; tags: number; moves: number; noTree: number; buried: number; idle: number; trek: number }

/** Chop to 99 beside the jail, then at the willows. A monster that swings each 5 ticks and the knife give 2 rolls in 5 ticks. */
async function chopTo99(s: Session, stop: () => boolean, stats: ChopStats): Promise<void> {
    const willowFrom = Number(process.env.WC_WILLOW_FROM ?? 42);
    let wood: { x0: number; x1: number; z0: number; z1: number } = JAIL_WOOD;
    const trace = Number(process.env.WC_TRACE ?? 0);
    const start = s.tick();
    const seen = new Set<number>();
    const reach = new Map<string, boolean>();
    let beat: HitBeatState = { delay: -1, chopping: false };
    let sent: { t: number; input: HitBeatInput; busy: boolean } = { t: -1, input: 'none', busy: false };
    let applied = s.tick();
    let attackers: number[] = [];
    let target: TreeStand | undefined;
    let walkSent = -99, lastTag = -99, buriedAt = -99, clickedAt = -99, drankAt = -99, level = 0, levelAt = -99;
    let tagged = -1, tagRunes = -1, farOak = false;
    // The walk to a knight that a tree or a wall holds back, and the wait beside it until it swings.
    let call: { x: number; z: number; from: number; cast: number } | undefined;

    const hitsUpTo = (): Set<number> => {
        const hits = new Set<number>();
        for (const e of s.sdk.getState()?.combatEvents ?? []) {
            const ev = e as { observationId?: number; tick?: number; type?: string; sourceType?: string };
            if (ev.type !== 'damage_taken' || ev.sourceType !== 'npc' || ev.tick === undefined || ev.observationId === undefined) continue;
            if (seen.has(ev.observationId)) continue;
            seen.add(ev.observationId);
            hits.add(ev.tick);
        }
        return hits;
    };
    hitsUpTo();

    while (!stop() && (s.sdk.getSkillXp('Woodcutting') ?? 0) < xpForLevel(99)) {
        const now = s.tick(), t = now + 1;
        const st = s.sdk.getState(), me = st?.player;
        if (!me) { await waitTicks(s, 1); continue; }
        const hits = hitsUpTo();
        for (let k = applied + 1; k <= now; k++) {
            const mine = sent.t === k ? sent : undefined;
            const next = hitBeatTick(beat, k, mine?.input ?? 'none', hits.has(k) && !mine?.busy);
            if (next.roll) stats.rolls++;
            beat = next;
        }
        applied = now;
        for (const tick of hits) stats.hits++, attackers = nextSwings(attackers, tick, tick > drankAt && tick <= drankAt + 3);
        const lvl = s.sdk.getSkill('Woodcutting')?.baseLevel ?? 1;
        if (lvl !== level) { level = lvl; levelAt = now; }

        attackers = attackers.filter(hit => now - hit <= 14);
        const swings = new Set<number>();
        // A swing that is overdue has no known tick, so the knife goes on until the next hit shows the beat again.
        for (const hit of attackers) if (hit + SWING >= t) for (let k = hit + SWING; k < t + 14; k += SWING) swings.add(k);
        const attacked = attackers.length > 0;

        if (wood === JAIL_WOOD && (lvl >= willowFrom || farOak) && beat.delay < t) {
            wood = WILLOW_WOOD;
            const from = s.tick();
            await walkWaypointsSafe(s, [[KNIGHT_VIEW.x, KNIGHT_VIEW.z, 2]], stop);
            stats.trek = s.tick() - from;
            beat = { delay: -1, chopping: false };
            applied = s.tick();
            sent = { t: -1, input: 'none', busy: false };
            target = undefined;
            hitsUpTo();
            attackers = [];
            lastTag = -99;
            continue;
        }

        const up: (Tree & { id: number; op: number })[] = [];
        for (const l of st.nearbyLocs) {
            const op = l.optionsWithIndex?.find(o => /chop/i.test(o.text));
            const kind: TreeKind | undefined = /^tree$/i.test(l.name) ? 'normal' : /^oak$/i.test(l.name) ? 'oak' : /^willow$/i.test(l.name) ? 'willow' : undefined;
            if (op && kind && l.x >= wood.x0 && l.x <= wood.x1 && l.z >= wood.z0 && l.z <= wood.z1) up.push({ x: l.x, z: l.z, kind, id: l.id, op: op.opIndex });
        }
        const pos = { x: me.worldX, z: me.worldZ };
        const guarded = protectOn(s);
        const same = (tree: Tree) => up.find(u => u.x === tree.x && u.z === tree.z);
        const better = level % 5 === 0;
        if (!target || !same(target.tree) || (levelAt === now && better)) {
            // The server ends the interaction with a tree that fell.
            if (target && !same(target.tree)) beat = { ...beat, chopping: false };
            target = rankStands(up, pos, level, attacked ? 2.5 : 3).find(c => {
                if (!guarded && !outOfGuardReach(c.x, c.z)) return false;
                if (wood === WILLOW_WOOD && !inKnightReach(c.x, c.z)) return false;
                if (wallTowards(c.x, c.z, c.tree)) return false;
                const key = `${c.x},${c.z}`;
                if (!reach.has(key)) {
                    const path = s.sdk.findPath(c.x, c.z);
                    reach.set(key, path.success && path.reachedDestination === true);
                }
                return reach.get(key);
            });
            walkSent = -99;
        }
        const steps = target ? Math.max(Math.abs(target.x - pos.x), Math.abs(target.z - pos.z)) : 0;
        // A click may end on another side of the tree than the stand. At the willows the knight must reach that side too.
        const landing = target && steps <= RUN_STEPS ? (wood === WILLOW_WOOD ? clickLanding(pos, target.tree, blockedTile) : target) : undefined;
        const clickable = landing !== undefined && (wood === JAIL_WOOD || inKnightReach(landing.x, landing.z));
        // The walk to the willows takes no longer than the walk to an oak on the other side of the jail.
        farOak = wood === JAIL_WOOD && lvl >= willowFrom - 8 && (!target || steps > 4);
        const inv = s.sdk.getInventory();
        const drops = dropSlots(inv);
        const acts: Parameters<Session['direct']>[0][] = [];
        const drop = (n: number) => { for (const slot of drops.splice(0, n)) acts.push({ type: 'dropItem', slot, reason: 'SDK' }); };
        const knife = slotOfId(s, OBJ_KNIFE), log = slotOfId(s, OBJ_LOGS);
        const cut = () => {
            acts.push({ type: 'useItemOnItem', sourceSlot: knife!, targetSlot: log!, reason: 'SDK' });
            acts.push({ type: 'clickComponent', componentId: SKILL_MULTI3_MAKE1_A, reason: 'SDK' });
        };
        const tree = target && same(target.tree);
        const click = () => acts.push({ type: 'interactLoc', x: tree!.x, z: tree!.z, locId: tree!.id, optionIndex: tree!.op, reason: 'SDK' });
        const prayer = s.sdk.getSkill('Prayer');
        const bone = slotOfId(s, OBJ_DRAGON_BONES);
        const potion = inv.find(i => (PRAYER_POTION_IDS as readonly number[]).includes(i.id));
        let input: HitBeatInput = 'none', busy = false;

        const drink = (at: number) => {
            if ((prayer?.level ?? 0) > at || !potion || (prayer?.baseLevel ?? 1) < PROTECT_LEVEL) return;
            drankAt = t;
            acts.push({ type: 'useInventoryItem', slot: potion.slot, optionIndex: potion.optionsWithIndex?.find(o => /^drink$/i.test(o.text))?.opIndex ?? 1, reason: 'SDK' });
        };
        const clear = () => {
            input = 'clear';
            // A drink holds the player for 3 ticks. With no tree up, that costs nothing.
            drink(target && tree ? 15 : 26);
            drop(3);
            // No script takes an axe on a rune, so the server only ends the interaction.
            if (acts.length === 0) acts.push({ type: 'useItemOnItem', sourceSlot: slotOfId(s, OBJ_RUNE_AXE)!, targetSlot: slotOfId(s, OBJ_AIR_RUNE)!, reason: 'SDK' });
        };

        const knights = wood === WILLOW_WOOD ? st.nearbyNpcs.filter(n => /^black knight$/i.test(n.name) && n.hp !== 0).sort((a, b) => a.distance - b.distance) : [];
        const beside = knights.some(n => n.distance <= 2);
        if (call && (beside && attacked || now - call.from > 50 || (call.cast > 0 && now - call.cast > 14))) { lastTag = beside && attacked ? now : now - 10; call = undefined; }
        // A swing with no knight beside the player comes from a dark wizard. The prayer does not stop it.
        if (!call && knights[0] && !beside && tagRunes < 0 && now - lastTag > 14 && guarded && beat.delay < t && itemQty(s, OBJ_MIND_RUNE) > 0
            && (attacked || !knightComes(knights[0], pos, blockedTile))) {
            const wizards = st.nearbyNpcs.filter(n => /^dark wizard$/i.test(n.name));
            const open = (x: number, z: number) => { const path = s.sdk.findPath(x, z); return path.success && path.reachedDestination === true; };
            // Only one monster can attack the player here, so a wizard in reach keeps the knight off.
            const quiet = (x: number, z: number) => !wizards.some(n => Math.max(Math.abs(n.x - x), Math.abs(n.z - z)) < 10) && open(x, z);
            const tile = callTile(knights[0], pos, blockedTile, quiet) ?? callTile(knights[0], pos, blockedTile, open);
            if (tile) { call = { ...tile, from: now, cast: 0 }; walkSent = -99; stats.moves++; }
        }

        const cast = tagRunes >= 0 && itemQty(s, OBJ_MIND_RUNE) < tagRunes;
        if (cast || now - lastTag > 9) tagRunes = -1;
        if (tagRunes >= 0) {
            // The server walks the player into range of the spell. A click or a step in this time ends the spell before it leaves.
            beat = { delay: t + 5, chopping: false };
        } else if (call) {
            const near = Math.max(Math.abs(call.x - pos.x), Math.abs(call.z - pos.z));
            const knight = knights[0];
            input = 'clear';
            if (call.cast === 0 && knight && !attacked && knight.distance <= 9 && inView(pos, knight) && knightComes(knight, pos, blockedTile)) {
                acts.push({ type: 'spellOnNpc', npcIndex: knight.index, spellComponent: WIND_STRIKE, reason: 'SDK' });
                call.cast = lastTag = now;
                tagged = knight.index;
                stats.tags++;
            } else if (call.cast === 0 && near > 0 && now - walkSent > 5) {
                walkSent = now;
                acts.push({ type: 'walkTo', x: call.x, z: call.z, running: true, reason: 'SDK' });
            } else drop(3);
            beat = { delay: Math.max(beat.delay, call.cast === now ? t + 5 : beat.delay), chopping: false };
            if (acts.length === 0) input = 'none';
        } else if (!target || !tree) {
            stats.noTree++;
            const far = wood === WILLOW_WOOD && Math.max(Math.abs(KNIGHT_VIEW.x - pos.x), Math.abs(KNIGHT_VIEW.z - pos.z)) > 5 && pos.x > KNIGHT_VIEW.x;
            if (far && now - walkSent > 4) {
                walkSent = now;
                acts.push({ type: 'walkTo', x: KNIGHT_VIEW.x, z: KNIGHT_VIEW.z, running: true, reason: 'SDK' });
                input = 'clear';
            } else if (attacked || beat.chopping) clear();
        } else if (!isBesideTree(pos.x, pos.z, tree) && (!clickable || (now - clickedAt > 1 && now - clickedAt < 8))) {
            busy = true;
            if (beat.delay === t) { click(); input = 'click'; } else if (now - walkSent > 6 || (hits.size > 0 && now > walkSent)) {
                stats.moves++;
                walkSent = now;
                acts.push({ type: 'walkTo', x: target.x, z: target.z, running: true, reason: 'SDK' });
                input = 'clear';
                if (steps <= 4 && beat.delay < t && knife !== undefined && log !== undefined) {
                    cut();
                    beat = { delay: t + 2, chopping: false };
                }
            }
        } else if (buriedAt === now) {
            // The bury delay refuses the input of this tick.
        } else if (bone !== undefined && beat.delay < t && knife !== undefined && log !== undefined) {
            cut();
            acts.push({ type: 'useInventoryItem', slot: bone, optionIndex: 1, reason: 'SDK' });
            beat = { delay: t + 2, chopping: false };
            input = 'clear';
            buriedAt = t;
            stats.buried++;
        } else {
            const prey = !attacked && guarded && now - lastTag > 14 && beat.delay < t && itemQty(s, OBJ_MIND_RUNE) > 0
                ? st.nearbyNpcs.filter(n => /^(black knight|jail guard)$/i.test(n.name) && n.hp !== 0 && n.distance <= (wood === WILLOW_WOOD ? 13 : 9) && !(n.index === tagged && now - lastTag < 25) && (n.distance > 9 || inView(pos, n)) && (wood === JAIL_WOOD || knightComes(n, pos, blockedTile)))
                    .sort((a, b) => a.distance - b.distance)[0]
                : undefined;
            if (prey) {
                acts.push({ type: 'spellOnNpc', npcIndex: prey.index, spellComponent: WIND_STRIKE, reason: 'SDK' });
                beat = { delay: t + 5, chopping: false };
                input = 'clear';
                lastTag = now;
                tagged = prey.index;
                tagRunes = itemQty(s, OBJ_MIND_RUNE);
                stats.tags++;
            } else {
                input = planHitBeat(beat, t, swings);
                if (input === 'click' || input === 'knife') clickedAt = isBesideTree(pos.x, pos.z, tree) ? -99 : now;
                if (input === 'knife' && (knife === undefined || log === undefined)) input = 'click';
                if (input === 'clear') clear();
                else if (input === 'click') { if (inv.length >= 22) drop(2); click(); }
                else if (input === 'knife') {
                    drink(8);
                    if (inv.length >= 22) drop(1);
                    cut();
                    click();
                    // The server refuses the click on a tree that fell in this tick. The close then ends the queued cut, which takes the log.
                    acts.push({ type: 'closeModal', reason: 'SDK' });
                } else if (st.dialog?.isOpen || st.modalOpen || now - levelAt <= 1) acts.push({ type: 'closeModal', reason: 'SDK' });
            }
        }
        // The prayer click ends the chop, as a clear does. So it goes in a tick that ends or starts the chop, and first in that tick.
        // The roll comes 2 ticks after a knife input, so the prayer for a swing in the tick of that roll goes on with the knife.
        const hp = s.sdk.getSkill('Hitpoints')?.level ?? 1;
        const needs = (at: number) => wood === JAIL_WOOD || hp <= 8 || wantsPrayer(attackers, at);
        const free = input !== 'none' || (!beat.chopping && !busy && tagRunes < 0);
        if ((prayer?.baseLevel ?? 1) >= PROTECT_LEVEL && (prayer?.level ?? 0) > 0 && (guarded ? free && !needs(t) && !needs(t + 1) && !needs(t + 2) : needs(t) || (free && (needs(t + 1) || (input === 'knife' && needs(t + 2)))))) {
            acts.unshift({ type: 'togglePrayer', prayerIndex: PROTECT_FROM_MELEE_PRAYER, reason: 'SDK' });
            if (input === 'none' && beat.chopping) input = 'clear';
        }
        if (acts.length === 0) stats.idle++;
        if (trace && now - start < trace) {
            const foes = st.nearbyNpcs.filter(n => /^(black knight|jail guard|dark wizard)$/i.test(n.name)).sort((a, b) => a.distance - b.distance);
            console.log(`WC_TRACE t=${now - start} at=${pos.x},${pos.z} lvl=${level} xp=${s.sdk.getSkillXp('Woodcutting')} delay=${beat.delay - now} chop=${beat.chopping} rolls=${stats.rolls} hit=${attackers.map(h => now - h).join('/') || '-'} in=${input}${busy ? '/walk' : ''} n=${acts.map(a => a.type).join('+')} tree=${tree ? `${tree.kind}@${tree.x},${tree.z}` : '-'} pray=${prayer?.level} inv=${inv.length} foe=${foes.slice(0, 3).map(n => `${n.index}:${n.x},${n.z}:${n.hp}`).join('/')} mind=${itemQty(s, OBJ_MIND_RUNE)} hp=${s.sdk.getSkill('Hitpoints')?.level}`);
        }
        sent = { t, input, busy };
        await Promise.all(acts.map(a => s.direct(a)));
        await waitTicks(s, 1);
    }
}

// OAK_BEAT=1: the oaks of the low Wilderness with a helper that throws knives.
if (import.meta.main) for (const a of process.argv.slice(3)) if (/^[A-Z_]+=/.test(a)) process.env[a.slice(0, a.indexOf('='))] = a.slice(a.indexOf('=') + 1);
if (import.meta.main && process.env.OAK_BEAT === '1') {
    const account = process.argv[2];
    if (!account) throw Error('usage: bun scripts/woodcutting-specialist.ts <account> [helperAccount] OAK_BEAT=1');
    await runOakRoute(account, process.argv.slice(3).find(a => !a.includes('=') && !a.startsWith('-')) ?? process.env.HELPER ?? `${account}b`, Number(process.env.CAP ?? 3200));
} else if (import.meta.main) {
    const account = process.argv[2];
    const helperName = process.argv.slice(3).find(a => !a.includes('=') && !a.startsWith('-')) ?? process.env.HELPER ?? `${account}b`;
    const cap = Number(process.env.CAP ?? 3600);
    if (!account) throw Error('usage: bun scripts/woodcutting-specialist.ts <account> [helperAccount]');

    const { main, helper, stopped } = await openHelperAndMain(account, helperName);
    const t0 = main.tick();
    const isStopped = () => stopped() || existsSync(`.practice/stop-${account}`) || existsSync('.practice/stop-all') || main.tick() - t0 >= cap;
    let ok = false;
    let detail = '';
    let helperSettled = false;

    const arm = startHelperTradeArm(helper, main.name, isStopped);
    try {
        const tutTicks = await skipTutorialFast(main, isStopped);
        for (let b = 0; b < 4 && !isStopped(); b++) {
            const junk = main.sdk.getInventory().filter(i => !WC_KEEP_IDS.has(i.id)).slice(0, 5);
            if (junk.length === 0) break;
            await Promise.all(junk.map(it => main.direct({ type: 'dropItem', slot: it.slot, reason: 'SDK' })));
            await waitTicks(main, 1);
        }
        const tradeTicks = await receiveTradeFast(main, helper, WOODCUTTING_SPECIALIST_SUPPLIES, isStopped, arm);
        const helperDone = settleHelper(helper).then(() => { helperSettled = true; }).catch(() => {});

        await rubTeleport(
            main,
            GLORY_IDS,
            /draynor/i,
            p => p.level === 0 && p.worldX >= 3095 && p.worldX <= 3115 && p.worldZ >= 3240 && p.worldZ <= 3262,
            isStopped,
        );
        const teleTick = main.tick() - t0;
        await Promise.all([
            walkWaypointsSafe(main, [[FIRST_TREES.x, FIRST_TREES.z, 1]], isStopped),
            wearKit(main, isStopped),
        ]);
        const arriveTick = main.tick() - t0;

        const stats: ChopStats = { rolls: 0, hits: 0, tags: 0, moves: 0, noTree: 0, buried: 0, idle: 0, trek: 0 };
        await chopTo99(main, isStopped, stats);
        const totalTicks = main.tick() - t0;
        const finalLvl = main.sdk.getSkill('Woodcutting')?.baseLevel ?? 0;
        ok = finalLvl >= 99;
        detail = `level=${finalLvl} xp=${main.sdk.getSkillXp('Woodcutting') ?? 0} ticks=${totalTicks} tut=${tutTicks} trade=${tradeTicks} tele=${teleTick} arrive=${arriveTick} ${Object.entries(stats).map(([k, v]) => `${k}=${v}`).join(' ')} hp=${main.sdk.getSkill('Hitpoints')?.level} prayer=${main.sdk.getSkill('Prayer')?.level}`;

        if (main.sdk.getState()?.dialog?.isOpen || main.sdk.getState()?.modalOpen) await main.direct({ type: 'closeModal', reason: 'SDK' });
        // Leave the attacker before the logout: a hit refuses it for 10 seconds.
        await main.bot.walkTo(3086, 3247, 2);
        await waitTicks(main, 10);
        if (!helperSettled) await Promise.race([helperDone, waitTicks(main, 4)]);
    } catch (error) {
        detail = String(error);
    } finally {
        arm.close();
    }

    await finish(helper ? [main, helper] : [main], ok, detail);
}

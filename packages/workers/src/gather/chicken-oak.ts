// The oak at Hemenster with two chickens that set the timer of the rolls. One account plays it alone.
//
// Server rules (code-read, vendor/rs-sdk/server/content/scripts):
// - skill_combat/scripts/player/auto_retaliate.rs2: a hit of a monster on a player with auto-retaliate on, no open interaction and no
//   path sets %action_delay to the next tick for a shortbow on rapid, also when the hit does no damage. A click on the tree then rolls.
// - A tree click keeps an interaction, so the tick after it the player ends it with a use of one item on another.
// - A chicken attacks each 4 ticks and its maximum hit is 0. Two chickens 2 ticks apart give one roll each 2 ticks.
// - A chicken stays while the player is within 8 tiles of its spawn (NpcType maxrange 7).
import type { Session } from '../../../core/src/inprocess';
import { RETALIATE_OFF, RETALIATE_ON } from '../../../core/src/retaliate';
import { waitTicks, waitUntil } from '../../../core/src/ticks';

export type Tile = readonly [x: number, z: number];
export const CHOP_STAND: Tile = [2648, 3436];
/** A tile from which a punch reaches the chickens of the farm. */
const TAG_STAND: Tile = [2651, 3439];
export const OAK: Tile = [2645, 3435];
const SHORTBOW = 841, TINDERBOX = 590, OAK_LOGS = 1521;

const send = (s: Session, a: Record<string, unknown>) => s.direct({ ...a, reason: 'SDK' } as never);
const walk = (s: Session, to: Tile) => send(s, { type: 'walkTo', x: to[0], z: to[1], running: true });
const here = (s: Session): Tile => { const p = s.sdk.getState()!.player!; return [p.worldX, p.worldZ]; };
const chickens = (s: Session) => (s.sdk.getState()?.nearbyNpcs ?? []).filter(n => /^chicken$/i.test(n.name) && n.hp !== 0);
export const oakTree = (s: Session) => s.sdk.getState()?.nearbyLocs.find(l => l.x === OAK[0] && l.z === OAK[1] && l.optionsWithIndex.some(o => /chop/i.test(o.text)));

/** The hits of monsters on the player, each counted once. */
export function hitLog(s: Session) {
    const seen = new Set<number>(), ticks: { tick: number; from: number }[] = [];
    let damage = 0;
    const read = () => {
        for (const e of s.sdk.getState()?.combatEvents ?? []) {
            if (e.type !== 'damage_taken' || e.sourceType !== 'npc' || e.observationId === undefined || seen.has(e.observationId)) continue;
            seen.add(e.observationId);
            damage += e.damage;
            ticks.push({ tick: e.tick, from: e.sourceIndex! });
        }
    };
    read();
    ticks.length = 0;
    return { read, ticks, damage: () => damage };
}
export type Hits = ReturnType<typeof hitLog>;

/** One punch each at two chickens, then the tree with the bow and no arrows, so that nothing hurts them again. */
export async function tagChickens(s: Session, hits: Hits, log: (l: string) => void = () => {}): Promise<number[]> {
    await send(s, { type: 'clickComponent', componentId: RETALIATE_OFF });
    await walk(s, TAG_STAND);
    await waitUntil(s, () => here(s)[0] === TAG_STAND[0] && here(s)[1] === TAG_STAND[1], { timeoutTicks: 20 });
    const tagged: number[] = [];
    for (let i = 0; i < 8 && tagged.length < 2; i++) {
        const at = here(s);
        const free = chickens(s).filter(n => !tagged.includes(n.index) && n.targetIndex < 0)
            .sort((a, b) => Math.hypot(a.tileX! - at[0], a.tileZ! - at[1]) - Math.hypot(b.tileX! - at[0], b.tileZ! - at[1]))[0];
        if (!free) { await waitTicks(s, 2); continue; }
        await send(s, { type: 'interactNpc', npcIndex: free.index, optionIndex: free.optionsWithIndex.find(o => /^attack$/i.test(o.text))!.opIndex });
        const answered = await waitUntil(s, () => { hits.read(); return hits.ticks.some(h => h.from === free.index); }, { timeoutTicks: 14 });
        // More punches can kill it (3 Hitpoints), so the player steps at once.
        await walk(s, here(s));
        log(`tag ${free.index} at ${free.tileX},${free.tileZ} answered=${answered}`);
        if (answered) tagged.push(free.index);
    }
    const bow = s.sdk.getInventory().find(i => i.id === SHORTBOW);
    if (bow) await send(s, { type: 'useInventoryItem', slot: bow.slot, optionIndex: bow.optionsWithIndex!.find(o => /^wield$/i.test(o.text))!.opIndex });
    await send(s, { type: 'setCombatStyle', style: 1 });
    await send(s, { type: 'clickComponent', componentId: RETALIATE_ON });
    await waitTicks(s, 1);
    return tagged;
}

/** Ends the open interaction, so that the next hit moves the timer. A full pack loses a log, which does the same. */
function clear(s: Session): Promise<unknown> | undefined {
    const inv = s.sdk.getInventory(), logs = inv.find(i => i.id === OAK_LOGS);
    if (inv.length >= 26 && logs) return send(s, { type: 'dropItem', slot: logs.slot });
    const tinder = inv.find(i => i.id === TINDERBOX), axe = inv.find(i => / axe$/i.test(i.name));
    return tinder && axe ? send(s, { type: 'useItemOnItem', sourceSlot: axe.slot, targetSlot: tinder.slot }) : undefined;
}

export type Flagged = (x: number, z: number, level: number, mask: number) => boolean;
const X0 = 2638, X1 = 2662, Z0 = 3426, Z1 = 3450, W = X1 - X0 + 1, N = W * (Z1 - Z0 + 1);
const idOf = (x: number, z: number) => (z - Z0) * W + x - X0;
const tileOf = (i: number): Tile => [i % W + X0, Math.floor(i / W) + Z0];
/** The tiles beside the oak (2645..2647 by 3435..3437). */
const BESIDE_OAK: readonly Tile[] = [[2648, 3435], [2648, 3436], [2648, 3437], [2645, 3434], [2646, 3434], [2647, 3434], [2644, 3435], [2644, 3436], [2644, 3437]];

/** The step rule of a monster that follows the player (PathingEntity), with another monster as a wall. */
export function theGrid(flagged: Flagged) {
    const near: number[][] = [];
    const open = (x: number, z: number, dx: number, dz: number) => {
        const nx = x + dx, nz = z + dz;
        if (nx < X0 || nx > X1 || nz < Z0 || nz > Z1 || flagged(nx, nz, 0, 0x100 | 0x40000 | 0x200000)) return false;
        const side = (ex: number, ez: number) => (ex > 0 ? 0x80 : ex < 0 ? 0x8 : 0) | (ez > 0 ? 0x20 : ez < 0 ? 0x2 : 0);
        if (!dx || !dz) return !flagged(nx, nz, 0, side(dx, dz));
        const corner = dx > 0 ? (dz > 0 ? 0x40 : 0x1) : dz > 0 ? 0x10 : 0x4;
        return !flagged(nx, nz, 0, corner | side(dx, dz)) && !flagged(nx, z, 0, 0x100 | 0x40000 | 0x200000 | side(dx, 0)) && !flagged(x, nz, 0, 0x100 | 0x40000 | 0x200000 | side(0, dz));
    };
    for (let i = 0; i < N; i++) {
        const [x, z] = tileOf(i), to: number[] = [];
        for (let dx = -1; dx <= 1; dx++) for (let dz = -1; dz <= 1; dz++) if ((dx || dz) && open(x, z, dx, dz)) to.push(idOf(x + dx, z + dz));
        near.push(to);
    }
    const step = (npc: number, me: number, other: number): number => {
        const [x, z] = tileOf(npc), [a, b] = tileOf(me), dx = x - a, dz = z - b;
        if (Math.abs(dx) + Math.abs(dz) === 1) return npc;
        const sum = dx + dz, diff = dx - dz;
        let wx = a, wz = b;
        if (diff < 0 && sum < 0) wx--; else if (sum >= 0 && diff <= 0) wz++; else if (diff > 0 && sum > 0) wx++; else wz--;
        const sx = Math.sign(wx - x), sz = Math.sign(wz - z), free = (ex: number, ez: number) => idOf(x + ex, z + ez) !== other && near[npc]!.includes(idOf(x + ex, z + ez));
        if (sx && sz && free(sx, sz) && free(sx, 0) && free(0, sz)) return idOf(x + sx, z + sz);
        if (sx && free(sx, 0)) return idOf(x + sx, z);
        if (sz && free(0, sz)) return idOf(x, z + sz);
        return npc;
    };
    const beside = (npc: number, me: number) => { const [x, z] = tileOf(npc), [a, b] = tileOf(me); return Math.abs(x - a) + Math.abs(z - b) === 1; };
    return { near, step, beside };
}
export type Grid = ReturnType<typeof theGrid>;

/** `due` is the ticks until each chicken can swing again. */
export interface Pair { readonly me: Tile; readonly npcs: readonly [Tile, Tile]; readonly due: readonly [number, number] }
/**
 * The walked tiles that bring both chickens beside the player at the oak with their swings 2 ticks apart.
 * The player stays near their spawn, so that neither gives up. Undefined when no way is found.
 */
export function planBeat(grid: Grid, from: Pair, limit = 400_000): Tile[] | undefined {
    const stands = new Set(BESIDE_OAK.map(t => idOf(...t)));
    const key = (m: number, a: number, b: number, da: number, db: number) => (((m * N + a) * N + b) * 4 + da) * 4 + db;
    const span = (a: number, b: number) => { const [x, z] = tileOf(a), [u, v] = tileOf(b); return Math.max(Math.abs(x - u), Math.abs(z - v)); };
    const corner = idOf(2648, 3436), home = idOf(2650, 3441);
    const rank = (m: number, a: number, b: number) => span(a, m) + span(b, m) + span(m, corner);
    interface Node { m: number; a: number; b: number; da: number; db: number; spent: number; was?: Node }
    const first: Node = { m: idOf(...from.me), a: idOf(...from.npcs[0]), b: idOf(...from.npcs[1]), da: from.due[0], db: from.due[1], spent: 0 };
    const seen = new Set<number>([key(first.m, first.a, first.b, first.da, first.db)]), buckets: Node[][] = [[first]];
    for (let p = 0; p < buckets.length; p++) for (let n = buckets[p]?.pop(); n; n = buckets[p]?.pop()) {
        if (stands.has(n.m) && grid.beside(n.a, n.m) && grid.beside(n.b, n.m) && ((n.da - n.db + 4) % 4) === 2) {
            const path: Tile[] = [];
            for (let k: Node | undefined = n; k; k = k.was) path.unshift(tileOf(k.m));
            return path;
        }
        if (seen.size > limit) return undefined;
        const a = grid.step(n.a, n.m, n.b), b = grid.step(n.b, n.m, a);
        const hitA = n.da === 0 && grid.beside(a, n.m), hitB = n.db === 0 && grid.beside(b, n.m);
        const da = hitA ? 3 : Math.max(0, n.da - 1), db = hitB ? 3 : Math.max(0, n.db - 1);
        for (const m of [n.m, ...grid.near[n.m]!]) {
            if (span(m, home) > 7) continue;
            const k = key(m, a, b, da, db);
            if (seen.has(k)) continue;
            seen.add(k);
            (buckets[Math.max(p, n.spent + 1 + rank(m, a, b))] ??= []).push({ m, a, b, da, db, spent: n.spent + 1, was: n });
        }
    }
    return undefined;
}

const tileOfNpc = (n: { tileX?: number; tileZ?: number; x: number; z: number }): Tile => [n.tileX ?? n.x, n.tileZ ?? n.z];

/** Leads the two chickens to the oak and sets their swings 2 ticks apart. Returns the ticks that it took. */
export async function gather(s: Session, grid: Grid, hits: Hits, pair: readonly number[], log: (l: string) => void = () => {}, limit = 150): Promise<number> {
    const begin = s.tick();
    for (let t = 0; t < limit; t++) {
        hits.read();
        const now = s.tick(), npcs = pair.map(i => s.sdk.getState()?.nearbyNpcs.find(n => n.index === i));
        const last = pair.map(i => hits.ticks.filter(h => h.from === i).at(-1)?.tick);
        if (!npcs[0] || !npcs[1]) throw Error('a chicken is gone');
        const at = [tileOfNpc(npcs[0]), tileOfNpc(npcs[1])] as const, me = here(s);
        const due = last.map(h => (h === undefined || now - h > 8 ? 0 : Math.max(0, h + 4 - (now + 1)))) as [number, number];
        const path = planBeat(grid, { me, npcs: at, due });
        if (t % 10 === 0 || (path && path.length === 1)) log(`gather me=${me} npcs=${at.join(' ')} due=${due} left=${path?.length ?? '-'}`);
        const gaps = last.every(h => h !== undefined && now - h < 4) && (Math.abs(last[0]! - last[1]!) % 4) === 2;
        if (path?.length === 1 && gaps) return s.tick() - begin;
        const to = path?.[1] ?? (path ? me : CHOP_STAND);
        if (to[0] !== me[0] || to[1] !== me[1]) await walk(s, to);
        else void clear(s);
        await waitTicks(s, 1);
    }
    return s.tick() - begin;
}

/**
 * One input for one tick of the chop: the tree click after a hit, else the end of the open interaction.
 * Returns what it sent.
 */
export function chopBeat(s: Session, hits: Hits): 'click' | 'clear' | 'none' {
    hits.read();
    const now = s.tick(), tree = oakTree(s);
    if (!tree) return 'none';
    if (hits.ticks.at(-1)?.tick === now) {
        void send(s, { type: 'interactLoc', x: tree.x, z: tree.z, locId: tree.id, optionIndex: tree.optionsWithIndex.find(o => /chop/i.test(o.text))!.opIndex });
        return 'click';
    }
    void clear(s);
    return 'clear';
}

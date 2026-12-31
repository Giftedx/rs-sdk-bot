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
export const CHOP_STAND: Tile = [2648, 3437];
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
    await walk(s, CHOP_STAND);
    await waitUntil(s, () => { hits.read(); return here(s)[0] === CHOP_STAND[0] && here(s)[1] === CHOP_STAND[1]; }, { timeoutTicks: 30 });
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

/** The gap of the two chickens in ticks, mod 4, from their last hits. -1 while one of them has none. */
export function gapOf(ticks: Hits['ticks'], pair: readonly number[], since: number): number {
    const [a, b] = pair.map(i => ticks.filter(h => h.from === i && h.tick > since).at(-1)?.tick);
    return a === undefined || b === undefined ? -1 : (((a - b) % 4) + 4) % 4;
}

/** Moves one step and back until the two chickens hit 2 ticks apart. Returns the tries. */
export async function setPhase(s: Session, hits: Hits, pair: readonly number[], log: (l: string) => void = () => {}, tries = 12): Promise<number> {
    const steps: Tile[] = [[0, 1], [1, 0], [1, 1], [0, -1], [1, -1]];
    for (let i = 0; i <= tries; i++) {
        const since = s.tick();
        for (let t = 0; t < 9; t++) { await waitTicks(s, 1); hits.read(); void clear(s); }
        const gap = gapOf(hits.ticks, pair, since);
        log(`phase try ${i} gap=${gap} chickens=${chickens(s).filter(n => pair.includes(n.index)).map(n => `${n.tileX},${n.tileZ}`).join(' ')}`);
        if (gap === 2 || i === tries) return i;
        const [dx, dz] = steps[i % steps.length]!, me = here(s);
        await walk(s, [me[0] + dx, me[1] + dz]);
        await waitTicks(s, 2 + (i % 3));
        await walk(s, CHOP_STAND);
        await waitTicks(s, 2);
    }
    return tries;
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

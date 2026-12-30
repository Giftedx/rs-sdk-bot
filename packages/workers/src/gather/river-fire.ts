// A fire of the account's own beside a fishing spot, for the fishing rows that cook their catch (fishing.ts).
// Code-read facts (vendor/rs-sdk/server/content/scripts):
// - A tinderbox on a log in the pack drops the log on the player's tile and lights it (firemaking.rs2 light_logs_inv). The
//   roll is stat_random(firemaking, 64, 512), 79% at Firemaking 31, and a miss rolls again 4 ticks later.
// - The fire burns 100 to 199 ticks (firemaking_success) and pushes the player to the first free tile west, east, south or
//   north of it (push_player). A pack of 22 fish cooks in about 70 ticks, so one log cooks one pack.
// - A normal or dead tree gives one log and stands again after 120 to 199 ticks (woodcut.rs2 get_logs). A chop rolls each 4
//   ticks, 40% with the bronze axe at Woodcutting 29.
import type { Session } from '../../../core/src/inprocess';
import { componentId } from '../../../core/src/logout';
import { waitTicks, waitUntil } from '../../../core/src/ticks';
import type { NearbyLoc } from '../../../../vendor/rs-sdk/sdk/types';
import { knifeCut } from './knife-reset';

export const RIVER_TINDERBOX = 590;
type Tile = { x: number; z: number };
export type FireTile = Tile & { land: Tile };

const cheb = (a: Tile, b: Tile) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
const beside = (a: Tile, b: Tile) => Math.abs(a.x - b.x) + Math.abs(a.z - b.z) === 1;

/**
 * The tile to light on. The fire pushes the player to the first free tile west, east, south or north of it
 * (firemaking.rs2 push_player), so the best tile is one whose push lands the player beside the spot. Each step to the tile
 * and each step from the landing to the spot costs one. `after` gives another price of the way from the landing, such as the
 * way past the tree of the next log. With `keepFree` no tile beside the spot and none of the named tiles is lit.
 */
export function planFireTile(o: {
    me: Tile;
    spot: Tile | undefined;
    blocked: (x: number, z: number) => boolean;
    keepFree?: ReadonlySet<string>;
    radius?: number;
    after?: (land: Tile) => number;
}): FireTile | undefined {
    const { me, spot, blocked, keepFree, radius = 2 } = o;
    const after = o.after ?? ((land: Tile) => (spot && !beside(land, spot) ? cheb(land, spot) : 0));
    let best: (FireTile & { cost: number }) | undefined;
    for (let dx = -radius; dx <= radius; dx++) {
        for (let dz = -radius; dz <= radius; dz++) {
            const t = { x: me.x + dx, z: me.z + dz };
            if ((keepFree && ((spot && beside(t, spot)) || keepFree.has(`${t.x},${t.z}`))) || blocked(t.x, t.z)) continue;
            const land = [[-1, 0], [1, 0], [0, -1], [0, 1]].map(([x, z]) => ({ x: t.x + x!, z: t.z + z! })).find(l => !blocked(l.x, l.z));
            if (!land) continue;
            // On equal cost the step after the fire wins: it is part of the walk to the tree or the spot.
            const cost = 1.01 * Math.max(Math.abs(dx), Math.abs(dz)) + after(land);
            if (!best || cost < best.cost) best = { ...t, land, cost };
        }
    }
    return best && { x: best.x, z: best.z, land: best.land };
}

/** The lit fires in view. A cooking pot of a house is no such fire: the river can be between it and the account. */
export function litFires(locs: readonly NearbyLoc[]): NearbyLoc[] {
    return locs.filter(l => /^fire$/i.test(l.name));
}

/** The trees that give a normal log at each Woodcutting level, and still stand. */
export function normalTrees(locs: readonly NearbyLoc[]): NearbyLoc[] {
    return locs.filter(l => /^(dead )?tree$/i.test(l.name) && l.reachable !== false && l.optionsWithIndex.some(o => /^chop/i.test(o.text)));
}

/**
 * Lights one log on the tile that `tile` names, and gives that tile. A tile that refuses goes to `refused`, and the next
 * try asks for another one. Undefined when nothing burns.
 */
export async function lightRiverFire(s: Session, o: {
    log: number;
    over: () => boolean;
    tile: (me: Tile, level: number) => Tile | undefined;
    fireAt: (x: number, z: number) => NearbyLoc | undefined;
    refused: Set<string>;
    lightTicks?: number;
}): Promise<Tile | undefined> {
    const pos = () => s.sdk.getState()?.player;
    const inv = () => s.sdk.getInventory();
    const make1 = componentId('skill_multi3:make1_a');
    for (let tries = 0; tries < 5 && !o.over(); tries++) {
        const p = pos();
        const tile = p && o.tile({ x: p.worldX, z: p.worldZ }, p.level);
        if (!p || !tile) return undefined;
        // The cut sets %action_delay to 2 ticks ahead, so the light rolls on that tick and not 3 ticks after its click.
        const cut = (knifeCut(inv(), make1) ?? []).map(a => s.direct({ ...a, reason: 'SDK' }));
        if (p.worldX !== tile.x || p.worldZ !== tile.z) {
            const there = () => pos()?.worldX === tile.x && pos()?.worldZ === tile.z;
            await Promise.all([...cut, s.direct({ type: 'walkTo', x: tile.x, z: tile.z, running: true, reason: 'SDK' })]);
            const steps = cheb({ x: p.worldX, z: p.worldZ }, tile);
            if (!(await waitUntil(s, () => o.over() || there(), { timeoutTicks: steps + 3 })) || !there()) {
                o.refused.add(`${tile.x},${tile.z}`);
                continue;
            }
        } else await Promise.all(cut);
        const tinder = inv().find(i => i.id === RIVER_TINDERBOX);
        const log = inv().find(i => i.id === o.log);
        if (!tinder || !log) return undefined;
        const sent = s.tick();
        await s.direct({ type: 'useItemOnItem', sourceSlot: tinder.slot, targetSlot: log.slot, reason: 'SDK' });
        const refused = () => (s.sdk.getState()?.gameMessages ?? []).some(m => m.tick >= sent && /can't light a fire here/i.test(m.text));
        // A light that starts drops the log in its first tick. The server ignores a click in the delay of another action.
        const ignored = () => s.tick() - sent >= 3 && inv().some(i => i.slot === log.slot && i.id === o.log);
        const ended = () => o.over() || refused() || ignored() || !!o.fireAt(tile.x, tile.z);
        // The box of a Woodcutting level comes one tick after the log, and the server holds the light until it is closed.
        const until = sent + (o.lightTicks ?? 14);
        while (!ended() && s.tick() < until) {
            const box = () => s.tick() > sent && !!s.sdk.getState()?.dialog?.isOpen;
            await waitUntil(s, () => ended() || box(), { timeoutTicks: until - s.tick() });
            if (ended() || !box()) break;
            await s.direct({ type: 'closeModal', reason: 'SDK' });
            await waitTicks(s, 1);
        }
        if (o.fireAt(tile.x, tile.z)) return tile;
        if (!refused() && ignored()) continue;
        o.refused.add(`${tile.x},${tile.z}`);
    }
    return undefined;
}

/** Ticks for one log: the way to the tree and about six rolls. A tree that another player felled ends the wait before. */
const CHOP_TICKS = 40;

/**
 * Chops one normal log from the tree that `pick` names. `first` holds the actions that go out before the first click, such
 * as drops: a drop after the click would clear it. False when no log came.
 */
export async function chopRiverLog(s: Session, o: {
    log: number;
    over: () => boolean;
    pick: (trees: NearbyLoc[]) => NearbyLoc | undefined;
    first?: () => Promise<unknown>[];
}): Promise<boolean> {
    const held = () => s.sdk.getInventory().filter(i => i.id === o.log).length;
    const had = held(), locs = () => s.sdk.getState()?.nearbyLocs ?? [];
    let first = o.first;
    for (let tries = 0; tries < 8 && !o.over() && held() <= had; tries++) {
        const tree = o.pick(normalTrees(locs()));
        const op = tree?.optionsWithIndex.find(x => /^chop/i.test(x.text))?.opIndex;
        if (!tree || op === undefined) {
            await waitTicks(s, 5);
            continue;
        }
        await Promise.all([...(first?.() ?? []), s.sdk.sendInteractLoc(tree.x, tree.z, tree.id, op)]);
        first = undefined;
        const sent = s.tick();
        const landed = () => o.over() || held() > had || !locs().some(l => l.x === tree.x && l.z === tree.z && l.id === tree.id);
        // The box of a level from the last cook holds the click until it is closed.
        while (!landed() && s.tick() - sent < CHOP_TICKS) {
            const box = () => s.tick() > sent && !!s.sdk.getState()?.dialog?.isOpen;
            await waitUntil(s, () => landed() || box(), { timeoutTicks: CHOP_TICKS });
            if (landed() || !box()) break;
            await s.direct({ type: 'closeModal', reason: 'SDK' });
            await waitTicks(s, 1);
        }
        // The log and the stump come in one tick, and the pack can show it one tick later.
        if (held() <= had && !o.over()) await waitUntil(s, () => held() > had, { timeoutTicks: 1 });
    }
    return held() > had;
}

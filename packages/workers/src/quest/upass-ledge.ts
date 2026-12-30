// The Underground Pass ledge (upass_ledge, 2374,9639-9644). The bot operates it from the east (LEDGE_STAND): from
// x < 2374 the server refuses with "You can't do that from here." A failed Agility roll moves the bot one tile west
// into the rat pit (upass_obstacles.rs2:246-280). The pit tiles are x 2369-2373, z 9640-9644, and the pit joins the
// corridor outside the cell (sdk/collision-data.json), not the ledge side.
export const LEDGE_STAND = { x: 2375, z: 9644 };
export const LEDGE_ATTEMPTS = 5;
export const inRatPit = (x: number, z: number): boolean => x >= 2369 && x <= 2373 && z >= 9640 && z <= 9644;

// The broken bridges of the main cavern (level 1). They join its parts as a tree: the hub holds the skull door landing and
// the top of both tunnels, and `after` names the bridge before on the way out from it. `out` is the approach tile on the
// hub's side and `back` the one on the far side. A failed Agility roll drops the bot into the dwarves' cave on level 0
// (2335,9821 or 2333,9866, upass_obstacles.rs2 upass_cross_bridge) and takes a quarter of its Hitpoints and 4.
// Benches: extra:regicide-bridge-fall, extra:upass-low-rolls.
type Tile = { x: number; z: number };
type Bridge = Tile & { after?: string; out: Tile; back: Tile; tunnel: 'north' | 'south' };
const bridge = (x: number, z: number, out: Tile, back: Tile, tunnel: Bridge['tunnel'], after?: string): Bridge => ({ x, z, out, back, tunnel, after });
export const PASS_BRIDGES = {
    witch: bridge(2156, 4582, { x: 2159, z: 4582 }, { x: 2155, z: 4582 }, 'south'),
    cat: bridge(2147, 4583, { x: 2150, z: 4583 }, { x: 2146, z: 4583 }, 'south', 'witch'),
    'west 1': bridge(2127, 4592, { x: 2130, z: 4592 }, { x: 2127, z: 4591 }, 'south', 'cat'),
    'west 2': bridge(2123, 4582, { x: 2123, z: 4585 }, { x: 2123, z: 4581 }, 'south', 'west 1'),
    demons: bridge(2142, 4562, { x: 2142, z: 4565 }, { x: 2142, z: 4561 }, 'south', 'cat'),
    north: bridge(2121, 4686, { x: 2120, z: 4686 }, { x: 2124, z: 4686 }, 'north'),
    'temple 1': bridge(2162, 4663, { x: 2162, z: 4666 }, { x: 2162, z: 4662 }, 'north', 'north'),
    'temple 2': bridge(2161, 4654, { x: 2161, z: 4657 }, { x: 2161, z: 4653 }, 'north', 'temple 1'),
};
export type PassBridge = keyof typeof PASS_BRIDGES;
// The tunnels up from the dwarves' cave: to 2113,4729 by the bridge north, and to 2150,4546 by the bridge to the witch
// (quest_upass.rs2 cavewalltunnel_upass_up).
export const PASS_TUNNELS = {
    north: { id: 3223, x: 2304, z: 9915, from: { x: 2305, z: 9915 } },
    south: { id: 3223, x: 2336, z: 9793, from: { x: 2336, z: 9794 } },
};
export const BRIDGE_FALLS = 6;

/** The bridges from the hub to the side where a crossing of `name` ends; none when it ends in the hub. */
export function wayBack(name: PassBridge, back = false): PassBridge[] {
    const out: PassBridge[] = [];
    let at = back ? PASS_BRIDGES[name].after as PassBridge | undefined : name;
    for (; at; at = PASS_BRIDGES[at].after as PassBridge | undefined) out.unshift(at);
    return out;
}

/** The crossings from one part of the main cavern to another. Undefined is the hub. */
export function bridgesBetween(from: PassBridge | undefined, to: PassBridge | undefined): { name: PassBridge; back: boolean }[] {
    const a = from ? wayBack(from) : [], b = to ? wayBack(to) : [];
    let same = 0;
    while (same < a.length && a[same] === b[same]) same++;
    return [...a.slice(same).reverse().map(name => ({ name, back: true })), ...b.slice(same).map(name => ({ name, back: false }))];
}

export interface PassBridgeOps {
    /** Walks to `from` and crosses; ends on the other side or after a fall. */
    cross(label: string, at: Tile, from: Tile): Promise<void>;
    below(): boolean;
    climb(label: string, tunnel: (typeof PASS_TUNNELS)['north']): Promise<void>;
}

/**
 * Crosses one bridge. After a fall the bot climbs the tunnel and crosses the bridges from the hub to the side where the
 * crossing ends. With `stayDown` a fall ends the crossing, for a caller that goes to the dwarves' cave next.
 */
export async function crossPassBridge(name: PassBridge, ops: PassBridgeOps, { back = false, stayDown = false, tag = '' } = {}): Promise<number> {
    let falls = 0, todo = [{ name, back }];
    while (todo.length) {
        const step = todo[0]!, b = PASS_BRIDGES[step.name];
        await ops.cross(`bridge ${step.name}${step.back ? ' back' : ''}${tag}`, b, step.back ? b.back : b.out);
        if (!ops.below()) { todo.shift(); continue; }
        console.log(`BRIDGE fell ${step.name}${step.back ? ' back' : ''} fall ${++falls}`);
        if (stayDown) break;
        if (falls >= BRIDGE_FALLS) throw Error(`Underground Pass: ${falls} falls on the way over the bridge ${name}`);
        await ops.climb(`tunnel up${tag}.${falls}`, PASS_TUNNELS[PASS_BRIDGES[name].tunnel]);
        todo = wayBack(name, back).map(n => ({ name: n, back: false }));
    }
    return falls;
}

interface PassQuest {
    s: { tick(): number };
    lvl(): number;
    dialogOpen(): boolean;
    waitTicks(n: number): Promise<unknown>;
    converse(choices: RegExp[], done: () => boolean, ticks: number): Promise<unknown>;
    walk(label: string, to: { x: number; z: number; tol: number }[]): Promise<unknown>;
}

/** The game side of crossPassBridge, from the quest script's own `cross` step and message test. */
export function passBridgeOps(
    q: PassQuest,
    cross: (label: string, x: number, z: number, id: number, op: RegExp, done: () => boolean, ticks?: number, settle?: number) => Promise<void>,
    msgSince: (re: RegExp, tick: number) => boolean,
): PassBridgeOps {
    const below = () => q.lvl() === 0;
    return {
        below,
        async cross(label, at, from) {
            await q.walk(`${label} approach`, [{ ...from, tol: 0 }]);
            const t0 = q.s.tick();
            await cross(label, at.x, at.z, 3255, /cross/i, () => msgSince(/manage to cross safely/i, t0) || below(), 25, 0);
        },
        async climb(label, tunnel) {
            await q.waitTicks(2);
            // The first arrival in the cave ever starts a talk with Koftik (koftik.rs2 koftik_isthatyou).
            if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 40);
            await q.walk(`to ${label}`, [{ ...tunnel.from, tol: 1 }]);
            await cross(label, tunnel.x, tunnel.z, tunnel.id, /ascend/i, () => !below(), 15);
        },
    };
}

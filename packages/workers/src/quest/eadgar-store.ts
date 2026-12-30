// quest_eadgar.npc patrol1..7, local to m44_157. The NPC timer runs before
// movement. A player running two squares is checked on the landing square.
type Tile = { x: number; z: number };
type Guard = Tile & { id: number; dx: number; dz: number };
const patrols = [
    [[34,44],[43,44],[43,41],[34,41]],
    [[34,41],[34,38],[39,38],[39,41]],
    [[39,41],[39,38],[43,38],[43,41]],
    [[34,38],[38,38],[38,34],[36,34],[36,30],[34,30]],
    [[45,32],[47,32],[44,29],[45,29],[48,32],[48,37],[45,37]],
    [[39,34],[36,34],[36,30],[34,30],[34,27],[37,27],[37,29],[39,29]],
    [[42,28],[42,34],[39,34],[39,28]],
    [[48,37],[48,32],[45,29],[44,29],[47,32],[45,32],[45,37]],
].map(points => {
    const route: Tile[] = [];
    for (let i = 0; i < points.length; i++) {
        let [x, z] = points[i]!;
        const [tx, tz] = points[(i + 1) % points.length]!;
        while (x !== tx || z !== tz) {
            route.push({ x: 2816 + x!, z: 10048 + z! });
            x = x! + Math.sign(tx! - x!);
            z = z! + Math.sign(tz! - z!);
        }
    }
    return route;
});

const same = (a: Tile, b: Tile) => a.x === b.x && a.z === b.z;
const key = (t: Tile) => t.z * 16384 + t.x;
function danger(guards: Iterable<Guard>, ticks: number) {
    const unsafe = Array.from({ length: ticks }, () => new Set<number>());
    for (const g of guards) {
        const route = patrols[g.id - 1142];
        if (!route) continue;
        const at = route.findIndex(p => same(g, p));
        for (let i = 1; i <= ticks; i++) {
            if (at < 0 && i > 2) break;
            const tile = at < 0 ? { x: g.x + i * g.dx, z: g.z + i * g.dz } : route[(at + i) % route.length]!;
            const prev = at < 0 ? g : route[(at + i - 1) % route.length]!;
            const next = at < 0 ? tile : route[(at + i + 1) % route.length]!;
            // coord_direction prefers east/west on diagonals. At a waypoint
            // npc_destination is the NPC's own tile, so only one square ahead counts.
            const dx = Math.sign(tile.x - prev.x), dz = Math.sign(tile.z - prev.z);
            const turn = next.x - tile.x !== dx || next.z - tile.z !== dz;
            for (let n = 0; n <= (turn ? 1 : 2); n++) {
                unsafe[i - 1]!.add(key(tile) + n * (dx || dz * 16384));
            }
        }
    }
    return unsafe;
}

// A single world path with a choice of a run, one step or holding a safe
// square. Recompute the first input from observed positions every tick.
export function storeroomLanding(from: Tile, path: Tile[], guards: Iterable<Guard>): Tile | undefined {
    if (!path.length) return;
    const tiles = [from, ...path];
    const unsafe = danger(guards, path.length + 8);
    let front = new Map([[0, from]]);
    for (const blocked of unsafe) {
        const next = new Map<number, Tile>();
        for (const [i, first] of front) {
            for (let j = Math.min(path.length, i + 2); j >= i; j--) {
                if (next.has(j) || blocked.has(key(tiles[j]!))) continue;
                const click = blocked === unsafe[0] ? tiles[j]! : first;
                if (j === path.length) return click;
                next.set(j, click);
            }
        }
        if (!next.size) return;
        front = next;
    }
}

/**
 * The item that Mad Eadgar gives again after a death: the parrot from the time that he saw it until it is under the rack
 * (%eadgar_quest 50, quest_eadgar.rs2 eadgar_lost_parrot), and the fake man until Burntmeat takes it (87,
 * eadgar_given_fake_man_yet). Undefined when nothing is lost or another person gives it.
 */
export function eadgarGivesAgain(stage: number, held: (id: number) => number): number | undefined {
    const item = stage === 50 ? 3266 : stage === 87 ? 3268 : undefined;
    return item !== undefined && held(item) === 0 ? item : undefined;
}

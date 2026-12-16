// Which ground piles an Iron Man account can take without losing Iron Man status.
//
// The server (rs-sdk `Obj.ironmanReasonFor`) ends Iron Man status for good when the player takes a dropped item whose
// owner is another player. A pile keeps its owner after it turns public, and a pickup takes the first pile of that item
// on the tile, public or private. The client does not see owners. So the account takes only a pile that appeared on a
// tile where its own kill or its own drop was expected, on that tick window, and never an item on a tile that has also
// held a pile it cannot name as its own.

export interface GroundPile {
    id: number;
    x: number;
    z: number;
    count?: number;
}

/**
 * True when this process plays an Iron Man route stage, which must keep the account's Iron Man status. A route stage of
 * an account that the server reports as legacy (made before the rules, IRONMAN_LEGACY=1) has no status to keep.
 */
export function ironmanGroundRules(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
    return env.IRONMAN_ELIGIBLE === '1' || (env.IRONMAN_LIVE_STAGE === '1' && env.IRONMAN_LEGACY !== '1');
}

/**
 * Ticks after a kill, a drop or a shot in which a new pile there counts as the account's own. Another player's drop
 * stays hidden from the account for the server's reveal delay (`objRevealTicks`, 100 ticks by default), so a pile that
 * appears this soon is the account's own unless another player's pile turned public on that spot in the same window.
 */
export const OWN_DROP_WINDOW_TICKS = 12;

export interface GroundArea {
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
}

interface Expect extends GroundArea {
    from: number;
    until: number;
    ids?: ReadonlySet<number>;
    taken: Set<string>;
}

const keyOf = (x: number, z: number, id: number) => `${x},${z},${id}`;

export class OwnGroundPiles {
    private seen = new Map<string, number>();
    private own = new Map<string, number>();
    private foreign = new Set<string>();
    private expects: Expect[] = [];

    /** The account's kill died on (x, z) at `tick`, or it dropped an item there: one new pile of each item id is its own. */
    expectDrop(x: number, z: number, tick: number, ids?: Iterable<number>, windowTicks = OWN_DROP_WINDOW_TICKS): void {
        this.expectArea({ minX: x, maxX: x, minZ: z, maxZ: z }, tick, ids, windowTicks);
    }

    /** The account's kill covered this area (a large NPC), or its shots land there: one new pile of each item id is its own. */
    expectArea(area: GroundArea, tick: number, ids?: Iterable<number>, windowTicks = OWN_DROP_WINDOW_TICKS): void {
        this.expects.push({ ...area, from: tick, until: tick + windowTicks, ids: ids ? new Set(ids) : undefined, taken: new Set() });
    }

    /** Read the visible piles once per tick. A pile that was already there on the first read is not the account's own. */
    observe(piles: readonly GroundPile[], tick: number): void {
        this.expects = this.expects.filter(e => tick <= e.until);
        const now = new Map<string, number>();
        for (const p of piles) {
            const key = keyOf(p.x, p.z, p.id);
            now.set(key, (now.get(key) ?? 0) + 1);
        }
        for (const [key, n] of now) {
            const before = this.seen.get(key) ?? 0;
            if (n <= before) continue;
            const [x, z, id] = key.split(',').map(Number) as [number, number, number];
            for (let i = before; i < n; i++) {
                // Only the first pile of an item on a tile can be named: with two, a pickup may take the other one.
                const e = i > 0 ? undefined : this.expects.find(c => x >= c.minX && x <= c.maxX && z >= c.minZ && z <= c.maxZ && tick >= c.from
                    && (!c.ids || c.ids.has(id)) && !c.taken.has(key));
                if (e) {
                    e.taken.add(key);
                    this.own.set(key, (this.own.get(key) ?? 0) + 1);
                } else {
                    this.foreign.add(key);
                }
            }
        }
        for (const [key, before] of this.seen) {
            const n = now.get(key) ?? 0;
            if (n >= before) continue;
            if (n === 0) {
                this.own.delete(key);
                this.foreign.delete(key);
            } else if (this.own.has(key) && !this.foreign.has(key)) {
                this.own.set(key, Math.min(this.own.get(key)!, n));
            }
        }
        this.seen = now;
    }

    clear(): void {
        this.seen.clear();
        this.own.clear();
        this.foreign.clear();
        this.expects = [];
    }

    /** Number of visible piles of this item on this tile. */
    pilesAt(p: GroundPile): number {
        return this.seen.get(keyOf(p.x, p.z, p.id)) ?? 0;
    }

    /** True when every visible pile of this item on this tile is the account's own. */
    isOwn(p: GroundPile): boolean {
        const key = keyOf(p.x, p.z, p.id);
        return !this.foreign.has(key) && (this.own.get(key) ?? 0) > 0 && (this.own.get(key) ?? 0) >= (this.seen.get(key) ?? 0);
    }
}

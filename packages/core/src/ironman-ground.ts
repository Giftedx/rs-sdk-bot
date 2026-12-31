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
 * True when this process plays an Iron Man route stage. Every route stage plays by the official Iron Man rules, also on
 * an unofficial account (legacy, or one that lost its status): its stages rehearse the official run, so they must make
 * the same choices.
 */
export function ironmanGroundRules(env: Readonly<Record<string, string | undefined>> = process.env): boolean {
    return env.IRONMAN_ELIGIBLE === '1' || env.IRONMAN_LIVE_STAGE === '1';
}

/**
 * A worker that plays alone (a bench case) turns on the client gate that refuses each packet that ends Iron Man status. Inside a
 * route stage the runner decides: a value of the worker's own fails the profile check of its login (assertStageProfile).
 */
export function gateSoloWorker(env: Record<string, string | undefined> = process.env): void {
    if (env.IRONMAN_LIVE_STAGE !== '1') env.IRONMAN_ELIGIBLE ??= '1';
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
    /** How many new piles of one item on one tile this expectation names (a script can add several at once). */
    piles: number;
    taken: Map<string, number>;
    /** Own piles already observed on matching tiles when this expectation opened, so a later own kill/drop can land atop them. */
    baseOwn?: Map<string, number>;
    /** Own fired ammo: permits at most one new pile per tick onto a tile whose visible piles of the item are already all own. */
    additive?: boolean;
}

const keyOf = (x: number, z: number, id: number) => `${x},${z},${id}`;

/**
 * An own pile that leaves the list while the player is farther than this from it left the view, not the world: it stays
 * the account's own until its drop window ends (the Holy Grail sword on the Port Sarim dock during the Entrana trip).
 * The game state lists a ground item at 15 tiles and not at 16.
 */
export const OUT_OF_VIEW_TILES = 15;

/**
 * Ticks a reveal mark stays when the account never sees the pile. A dropped item lies for at most a few hundred ticks,
 * so a pile seen later than this on the tile is not that revealed pile.
 */
export const REVEAL_MARK_TICKS = 1000;

export class OwnGroundPiles {
    private seen = new Map<string, number>();
    private nextSeen = new Map<string, number>();
    private own = new Map<string, number>();
    private foreign = new Set<string>();
    private expects: Expect[] = [];
    private ownUntil = new Map<string, number>();
    private parked = new Map<string, { count: number; until: number }>();
    private revealed = new Map<string, number>();
    private initialized = false;
    private lastPilesLen = 0;
    private lastPilesX: number[] = [];
    private lastPilesZ: number[] = [];
    private lastPilesId: number[] = [];

    /**
     * The server sent ObjReveal for this item on this tile: another player's drop turned public there. The server keeps
     * that player as the owner, so the tile and item stay foreign until no pile of the item lies there.
     */
    markRevealed(x: number, z: number, id: number, tick: number): void {
        const key = keyOf(x, z, id);
        this.revealed.set(key, tick);
        this.foreign.add(key);
        this.parked.delete(key);
    }

    /** The account's kill died on (x, z) at `tick`, or it dropped an item there: one new pile of each item id is its own. */
    expectDrop(x: number, z: number, tick: number, ids?: Iterable<number>, windowTicks = OWN_DROP_WINDOW_TICKS): void {
        this.expectArea({ minX: x, maxX: x, minZ: z, maxZ: z }, tick, ids, windowTicks);
    }

    /** The account's kill covered this area (a large NPC), or its shots land there: one new pile of each item id is its own. */
    expectArea(area: GroundArea, tick: number, ids?: Iterable<number>, windowTicks = OWN_DROP_WINDOW_TICKS, piles = 1): void {
        const idSet = ids ? new Set(ids) : undefined;
        let baseOwn: Map<string, number> | undefined;
        if (this.own.size > 0) {
            for (const [key, count] of this.own) {
                if (count <= 0 || this.foreign.has(key) || count !== (this.seen.get(key) ?? 0)) continue;
                const c1 = key.indexOf(',');
                const c2 = key.indexOf(',', c1 + 1);
                const x = Number(key.slice(0, c1));
                const z = Number(key.slice(c1 + 1, c2));
                const id = Number(key.slice(c2 + 1));
                if (x >= area.minX && x <= area.maxX && z >= area.minZ && z <= area.maxZ && (!idSet || idSet.has(id))) {
                    (baseOwn ??= new Map()).set(key, count);
                }
            }
        }
        this.expects.push({ ...area, from: tick, until: tick + windowTicks, ids: idSet, piles, taken: new Map(), baseOwn });
    }

    /**
     * Own fired ammo lands inside `area`: a single new pile of `id` arriving on a tile whose visible piles of `id` are
     * already all ours (e.g. a second private stack created by `World.addObj` after an earlier own stack turned public
     * at `objRevealTicks`) is also ours. Pre-existing foreign piles, `ObjReveal`-marked tiles, and multi-pile same-tick
     * arrivals remain blocked.
     */
    expectFiredAmmo(area: GroundArea, tick: number, id: number, windowTicks = OWN_DROP_WINDOW_TICKS): void {
        const until = tick + windowTicks;
        const existing = this.expects.find(e =>
            e.additive
            && e.minX === area.minX && e.maxX === area.maxX && e.minZ === area.minZ && e.maxZ === area.maxZ
            && e.ids?.size === 1 && e.ids.has(id));
        if (existing) {
            existing.from = Math.min(existing.from, tick);
            existing.until = Math.max(existing.until, until);
            return;
        }
        this.expects.push({ ...area, from: tick, until, ids: new Set([id]), piles: 1, taken: new Map(), additive: true });
    }

    /** Read the visible piles once per tick. A pile that was already there on the first read is not the account's own. */
    observe(piles: readonly GroundPile[], tick: number, at?: { x: number; z: number }): void {
        if (this.expects.length > 0) {
            let w = 0;
            for (let i = 0; i < this.expects.length; i++) {
                const e = this.expects[i]!;
                if (tick <= e.until) this.expects[w++] = e;
            }
            this.expects.length = w;
        }
        if (this.parked.size > 0) {
            for (const [key, p] of this.parked) if (tick > p.until) this.parked.delete(key);
        }
        if (this.revealed.size > 0) {
            for (const [key, seenAt] of this.revealed) {
                if (tick - seenAt > REVEAL_MARK_TICKS && !this.seen.has(key)) {
                    this.revealed.delete(key);
                    this.foreign.delete(key);
                }
            }
        }
        const len = piles.length;
        if (this.initialized && len === this.lastPilesLen) {
            let same = true;
            for (let i = 0; i < len; i++) {
                const p = piles[i]!;
                if (p.x !== this.lastPilesX[i] || p.z !== this.lastPilesZ[i] || p.id !== this.lastPilesId[i]) {
                    same = false;
                    break;
                }
            }
            if (same) return;
        }
        this.initialized = true;
        this.lastPilesLen = len;
        this.lastPilesX.length = len;
        this.lastPilesZ.length = len;
        this.lastPilesId.length = len;
        const now = this.nextSeen;
        now.clear();
        for (let i = 0; i < len; i++) {
            const p = piles[i]!;
            this.lastPilesX[i] = p.x;
            this.lastPilesZ[i] = p.z;
            this.lastPilesId[i] = p.id;
            const key = keyOf(p.x, p.z, p.id);
            now.set(key, (now.get(key) ?? 0) + 1);
        }
        for (const [key, n] of now) {
            const before = this.seen.get(key) ?? 0;
            if (n <= before) continue;
            const [x, z, id] = key.split(',').map(Number) as [number, number, number];
            if (this.revealed.has(key)) {
                this.parked.delete(key);
                this.foreign.add(key);
                continue;
            }
            const back = this.parked.get(key);
            if (back && before === 0 && n <= back.count) {
                this.parked.delete(key);
                this.own.set(key, n);
                this.ownUntil.set(key, back.until);
                continue;
            }
            this.parked.delete(key);
            const allExistingOwn = !this.foreign.has(key) && (this.own.get(key) ?? 0) === before;
            const singleNew = n - before === 1;
            let additiveUsed = false;
            for (let i = before; i < n; i++) {
                // Only the first pile of an item on a tile can be named (a pickup may take the other one), unless every
                // existing pile there was already proven ours when this expectation opened, the expectation names
                // several (a script that adds them all for this account), or own fired ammo adds one new private stack
                // atop already-own stacks after an earlier own stack turned public at objRevealTicks.
                const e = this.expects.find(c => x >= c.minX && x <= c.maxX && z >= c.minZ && z <= c.maxZ && tick >= c.from
                    && (!c.ids || c.ids.has(id))
                    && (c.additive
                        ? (allExistingOwn && singleNew && !additiveUsed)
                        : (i < (allExistingOwn ? (c.baseOwn?.get(key) ?? 0) + c.piles : c.piles) && (c.taken.get(key) ?? 0) < c.piles)));
                if (e) {
                    if (e.additive) {
                        additiveUsed = true;
                    } else {
                        e.taken.set(key, (e.taken.get(key) ?? 0) + 1);
                    }
                    this.own.set(key, (this.own.get(key) ?? 0) + 1);
                    this.ownUntil.set(key, Math.max(this.ownUntil.get(key) ?? 0, e.until));
                } else {
                    this.foreign.add(key);
                }
            }
        }
        for (const [key, before] of this.seen) {
            const n = now.get(key) ?? 0;
            if (n >= before) continue;
            if (n === 0) {
                const [x, z] = key.split(',').map(Number) as [number, number];
                const away = !!at && Math.max(Math.abs(at.x - x), Math.abs(at.z - z)) > OUT_OF_VIEW_TILES;
                const own = this.own.get(key) ?? 0;
                if (away && own > 0 && own >= before && !this.foreign.has(key)) {
                    this.parked.set(key, { count: own, until: this.ownUntil.get(key) ?? tick });
                }
                this.own.delete(key);
                this.ownUntil.delete(key);
                this.foreign.delete(key);
                this.revealed.delete(key);
            } else if (this.own.has(key) && !this.foreign.has(key)) {
                this.own.set(key, Math.min(this.own.get(key)!, n));
            }
        }
        this.nextSeen = this.seen;
        this.seen = now;
    }

    clear(): void {
        this.seen.clear();
        this.nextSeen.clear();
        this.own.clear();
        this.foreign.clear();
        this.expects = [];
        this.ownUntil.clear();
        this.parked.clear();
        this.revealed.clear();
        this.initialized = false;
        this.lastPilesLen = 0;
        this.lastPilesX.length = 0;
        this.lastPilesZ.length = 0;
        this.lastPilesId.length = 0;
    }

    /** True when a pile of this item on this tile turned public (ObjReveal) and has not left the tile since. */
    isRevealed(p: GroundPile): boolean {
        return this.revealed.has(keyOf(p.x, p.z, p.id));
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

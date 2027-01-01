// Pickpockets on knocked-out Menaphite Thugs and bandits: helpers with a blackjack keep two thugs asleep in a closed house of
// Pollnivneach, and the thief empties their pockets (skill_thieving/scripts/pickpocketing/blackjack.rs2).
// - The sleep is a variable of the npc, so the blow of a helper serves the thief. A pocket of a sleeper never fails and takes 2 ticks.
// - A blow in tick k ends in the npc turn of tick k+5, which comes before the player turn (World.cycle). A blow in the player turn
//   of k+5 starts the next sleep, so the thug does not get up. The pockets of ticks k+1 to k+4 are safe.
// - Another awake thug within five tiles with a line of sight stops the blow. One that sleeps does not. The curtains and the
//   walls of the house stop the sight, and they keep the two thugs beside each other.
import type { Session } from '../packages/core/src/inprocess';
import { plannedWait } from '../packages/core/src/session-stand';
import { waitTicks, waitUntil } from '../packages/core/src/ticks';
import { initPathfinding } from '../vendor/rs-sdk/sdk/pathfinding';
import { clickTile, leadStep, stepMap, stepsFrom, type CanStep } from './npc-lead';

export const SLEEP_TICKS = 5;
/** Two ends so close together count as one. */
const END_PAUSE = 2;
/** A failed blow costs two delays of one tick, and then ~npc_retaliate(8) wakes a sleeper. */
export const ANGER_TICKS = 10;
const ANIM_ASLEEP = 838, ANIM_UP = 808;
const CURTAIN_SHUT = 1528, CURTAIN_OPEN = 1529;
/** Sharks for the helpers and the thief, and the hitpoints under which a helper eats one. */
export const SHARK = 385, EAT_UNDER = 60;
export const BLACKJACK_OAK = 4599, BLACKJACK_WILLOW = 4600;

/** So long a helper login waits for an account that another fleet process still claims. */
export const CLAIM_WAIT_MS = 90_000;
/**
 * Opens a helper, and tries again while the fleet claim of the account is held. A claim refusal comes before the login, so a new try
 * sends nothing to the server. Each other error, the end of the wait and `stopped` give the error of the last try.
 */
export async function openWhenFree<T>(open: () => Promise<T>, o: {
    stopped: () => boolean; log?: (line: string) => void; waitMs?: number; now?: () => number; sleep?: (ms: number) => Promise<unknown>;
}): Promise<T> {
    const now = o.now ?? Date.now, sleep = o.sleep ?? Bun.sleep, end = now() + (o.waitMs ?? CLAIM_WAIT_MS);
    for (let tries = 1; ; tries++) {
        try { return await open(); } catch (error) {
            if (!/fleet account claim held by swarm/i.test(String(error)) || o.stopped() || now() >= end) throw error;
            if (tries === 1) o.log?.(`WARN helper login waits for a claim: ${String(error).slice(0, 200)}`);
            await sleep(1000);
        }
    }
}

export type Tile = { x: number; z: number };
export interface Den {
    npc: RegExp;
    min: Tile; max: Tile;
    /** The curtain to the street, and maybe one to a back room. */
    curtain: Tile; inner?: Tile;
    /** The back room behind the inner curtain. The curtain hangs on the room side of its tile, so that tile belongs to the back room. */
    back?: { min: Tile; max: Tile };
    /** The tile behind the curtain. */
    within: Tile;
    /**
     * A thug steps straight at his leader and stops at a table or a plant, so the leader waits for him on each of these tiles:
     * the first has a free way from both ends of the street, the last lies in front of the curtain.
     */
    approach: readonly Tile[];
    /** A free tile down the street, for a thug that has to go. */
    away: Tile;
    /** Where the helpers go when their work here is done. */
    gone: Tile;
    /** A thug who follows catches on the walls of this door, so npc-lead.ts finds each tile of his leader. */
    narrow?: boolean;
    /** This helper has no work here and waits for the next house. */
    rest?: number;
    /** The shut curtain opens by itself after 200 ticks. */
    reopens?: boolean;
    /** The leader takes the thug from the curtain to this place. */
    deep: Tile;
    /** Where the leader waits for the thug, straight behind the curtain. From there he leads him aside. */
    straight: Tile;
    /** Tiles that nobody sees through the open curtain. */
    hidden: readonly Tile[];
    furniture: readonly Tile[];
    reach: number;
    /** The Thieving level that the pocket of an npc of this combat level needs. With more than one kind, the house gets one of each. */
    pocketLevel: Readonly<Record<number, number>>;
    /** The experience of a pocket by combat level, when the kinds differ. */
    worth: Readonly<Record<number, number>>;
    /**
     * Extra steps for a thug who sleeps badly in this house, by his place in the npc list of the town (TOWN). An npc walks towards a
     * tile near his spawn while he is awake, so those of the north and the west stay in the corner by the curtain, and the thief needs no walk.
     * Infinity stands for one who cannot come in: an npc leaves a leader who is more than 11 tiles from its spawn (Npc.targetWithinMaxRange).
     */
    far?: Readonly<Record<number, number>>;
}
/** The place of the people with their own name in the npc list of the town (m52_46.jm2). The server gives the indexes in the order of this list. */
const TOWN: readonly [RegExp, number][] = [[/^ali the camel man$/i, 19], [/^ali the kebab seller$/i, 24], [/^drunken ali$/i, 39], [/^ali the barman$/i, 42], [/^ali the mayor$/i, 40], [/^ali the hag$/i, 16], [/^menaphite leader$/i, 6], [/^bandit leader$/i, 25]];
/** The index of the first npc of the town, or undefined when the known ones do not agree. */
export function townBase(npcs: readonly { name: string; index: number }[]): number | undefined {
    const bases = new Set(npcs.flatMap(n => TOWN.filter(([name]) => name.test(n.name)).map(([, place]) => n.index - place)));
    return bases.size === 1 ? [...bases][0] : undefined;
}
const at = (x: number, z: number): Tile => ({ x, z });
export const MENAPHITE_DEN: Den = {
    npc: /^menaphite thug$/i,
    min: at(3348, 2953), max: at(3351, 2956),
    curtain: at(3350, 2957), inner: at(3350, 2952), back: { min: at(3349, 2947), max: at(3351, 2952) }, within: at(3350, 2956),
    approach: [at(3351, 2958), at(3350, 2958), at(3350, 2957)],
    away: at(3351, 2961), gone: at(3351, 2975),
    deep: at(3348, 2956), straight: at(3350, 2955),
    hidden: [at(3348, 2955), at(3348, 2956), at(3349, 2956)],
    furniture: [at(3348, 2953), at(3348, 2954), at(3349, 2953), at(3351, 2954), at(3351, 2955)],
    reach: 16,
    pocketLevel: { 55: 65 },
    worth: {},
    far: { 13: 5, 15: 5, 14: 9, 4: Infinity, 7: Infinity, 8: Infinity, 22: 14 },
};
/** The house of the bandits. Its curtain hangs open, and it opens again 200 ticks after somebody shuts it. */
export const BANDIT_DEN: Den = {
    npc: /^bandit$/i,
    min: at(3356, 3000), max: at(3359, 3004),
    curtain: at(3358, 2999), within: at(3358, 3000),
    approach: [at(3357, 2997), at(3358, 2998), at(3358, 2999)],
    away: at(3361, 2997), gone: at(3357, 2987), narrow: true, reopens: true, rest: 1,
    deep: at(3356, 3004), straight: at(3357, 3001),
    hidden: [at(3356, 3003), at(3356, 3004), at(3357, 3004), at(3358, 3004)],
    furniture: [at(3356, 3000), at(3358, 3001), at(3357, 3002), at(3358, 3002), at(3357, 3003), at(3358, 3003)],
    reach: 16,
    pocketLevel: { 41: 45, 56: 55 },
    worth: { 41: 0.77, 56: 1 },
    // These four have the smaller pocket.
    far: { 33: 8, 34: 8, 41: 8, 52: 8, 32: Infinity, 47: Infinity, 53: Infinity },
};

type Npc = { index: number; name: string; x: number; z: number; tileX?: number; tileZ?: number; distance: number; animId: number; combatLevel: number; reachable?: boolean; optionsWithIndex: { text: string; opIndex: number }[] };
export const npcTile = (n: Pick<Npc, 'x' | 'z' | 'tileX' | 'tileZ'>): Tile => ({ x: n.tileX ?? n.x, z: n.tileZ ?? n.z });
export const inBox = (t: Tile, min: Tile, max: Tile): boolean => t.x >= min.x && t.x <= max.x && t.z >= min.z && t.z <= max.z;
export const inDen = (den: Den, t: Tile): boolean => inBox(t, den.min, den.max);
const far = (a: Tile, b: Tile) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
/** A click reaches an npc from the four tiles around it, and not from its own tile. */
const beside = (a: Tile, b: Tile) => Math.abs(a.x - b.x) + Math.abs(a.z - b.z) === 1;
/** The free tile beside `npc` that is nearest to `me`. */
function spotBeside(den: Den, npc: Tile, me: Tile, thugs: readonly Tile[]): Tile | undefined {
    return [at(npc.x, npc.z + 1), at(npc.x, npc.z - 1), at(npc.x + 1, npc.z), at(npc.x - 1, npc.z)]
        .filter(q => inDen(den, q) && ![...den.furniture, ...thugs].some(f => far(f, q) === 0)).sort((x, y) => far(x, me) - far(y, me))[0];
}

/**
 * Who sleeps in which tick. Each blow queues its own end (npc_queue 9), and a blow before that end does not take it back: a thug
 * that woke early gets up at the end of the old sleep too. So each thug has a list of ends, and a blow counts only until the next one.
 */
export class Sleepers {
    private readonly from = new Map<number, number>();
    private readonly ends = new Map<number, Set<number>>();
    private end(npc: number, tick: number): void { (this.ends.get(npc) ?? this.ends.set(npc, new Set()).get(npc)!).add(tick); }
    /** Two sessions can report one blow a tick apart. The next blow comes five ticks later, so the first report counts, and `sure` corrects it. */
    blow(npc: number, tick: number, sure = false): void {
        const known = this.from.get(npc);
        if (known !== undefined && Math.abs(known - tick) <= 1) {
            if (!sure || known === tick) return;
            this.ends.get(npc)!.delete(known + SLEEP_TICKS);
        }
        this.from.set(npc, tick);
        const ends = this.ends.get(npc);
        if (ends) for (const e of ends) if (e < tick) ends.delete(e);
        this.end(npc, tick + SLEEP_TICKS);
    }
    glance(npc: number, tick: number): void { this.end(npc, tick + ANGER_TICKS); }
    /** The npc stands up in `tick`. */
    up(npc: number, tick: number): void { if ((this.from.get(npc) ?? tick) < tick) this.end(npc, tick); }
    lastBlow(npc: number): number | undefined { return this.from.get(npc); }
    endsIn(npc: number, tick: number): boolean { return !!this.ends.get(npc)?.has(tick); }
    /** The first end after the last blow, or undefined for one that never got a blow. */
    until(npc: number): number | undefined {
        const k = this.from.get(npc);
        return k === undefined ? undefined : Math.min(...[...this.ends.get(npc)!].filter(e => e > k));
    }
    /**
     * The tick of the next blow: the first end after which no other end follows within two ticks. A blow before such an end lasts only until
     * then and leaves an end of its own, and the thug would get up several times in each five ticks from there on. With an end three or four
     * ticks away the blow comes at once, because the wait of one or two ticks after it costs less.
     */
    nextBlow(npc: number): number | undefined {
        let e = this.until(npc);
        for (let x: number | undefined = e; x !== undefined; x = [...this.ends.get(npc)!].find(y => y > e! && y <= e! + END_PAUSE)) e = x;
        return e;
    }
    /** True when a blow in `tick` finds him awake. */
    awake(npc: number, tick: number): boolean { const e = this.until(npc); return e === undefined || tick >= e; }
    /** True when a pocket in `tick` finds him asleep. */
    safe(npc: number, tick: number): boolean { return tick > (this.from.get(npc) ?? Infinity) && !this.awake(npc, tick); }
    /**
     * Like `safe`. After `known` it takes a new blow at each end for granted. With `race` the tick of that blow counts too: the
     * server runs the players of a tick one after the other, and he sleeps again when one of the helpers comes before the thief.
     */
    sleeps(npc: number, tick: number, known: number, race = false): boolean {
        const e = this.until(npc), b = this.nextBlow(npc);
        if (race && b !== undefined && (tick === b || tick > b && tick > known)) return true;
        return tick <= known || e === undefined || b === undefined || tick < e ? this.safe(npc, tick) : tick > b && (tick - b) % SLEEP_TICKS !== 0;
    }
    /**
     * True when a blow on `npc` should come in `tick`. Two thugs that get up in one tick see each other, and no blow is possible
     * then, so a blow that would end together with a sleep of the other one waits a tick, if the other one still sleeps that long.
     * A blow in the tick after the other one waits a tick too: the ends then lie two and three ticks apart, and a blow that comes
     * one tick late still finds the other one asleep.
     */
    due(npc: number, other: number | undefined, tick: number): boolean {
        if (!this.awake(npc, tick) || [...this.ends.get(npc) ?? []].some(e => e > tick && e <= tick + END_PAUSE)) return false;
        if (other === undefined || this.awake(other, tick) || this.awake(other, tick + 1)) return true;
        return !this.endsIn(other, tick + SLEEP_TICKS) && this.until(other) !== tick + SLEEP_TICKS - 1;
    }
}

/** A failed pocket costs 5 hitpoints. */
const RACE_HITPOINTS = 8;
/**
 * The order in which the server runs the players of a tick, as far as the crew sees it. The server makes a new random one each 100 to
 * 150 ticks (PlayerLoop.ts). All helpers strike in the tick in which a sleep ends, and the first of them wins. When one who lost against
 * another one wins against him, the order is new. The thief learns his own place from a Lure or a talk in the tick of a blow (`probed`).
 */
export class PlayerOrder {
    private readonly before = new Set<string>();
    private tick = -1;
    private first: number | undefined;
    private readonly late: number[] = [];
    /** The helpers who come before the thief. */
    private readonly ahead = new Set<number>();
    /** The tick in which the thief found the thug asleep. */
    private asleep = -1;
    /** Helper `i` struck in `tick`, or found that another one had struck before him. */
    struck(i: number, tick: number, won: boolean): void {
        if (tick !== this.tick) { this.tick = tick; this.first = undefined; this.late.length = 0; }
        if (won) this.first = i; else this.late.push(i);
        if (this.first === undefined) return;
        for (const l of this.late.splice(0)) {
            if (this.before.has(`${l},${this.first}`)) { this.before.clear(); this.ahead.clear(); }
            this.before.add(`${this.first},${l}`);
        }
        if (this.asleep === tick) this.ahead.add(this.first);
    }
    /** The thief found the thug asleep in the tick of a blow, so the one who struck in it comes before him. */
    probed(tick: number): void {
        this.asleep = tick;
        if (this.tick === tick && this.first !== undefined) this.ahead.add(this.first);
    }
    /** The pocket in the tick of a blow failed. When another one struck in place of a helper who missed, what the thief knows stays true. */
    lost(tick: number): void {
        if (this.tick !== tick || this.first === undefined || this.ahead.has(this.first)) this.ahead.clear();
    }
    /** True when one of these helpers comes before the thief: a pocket in the tick of his blow is safe. */
    safe(ready: readonly number[]): boolean {
        return ready.some(i => this.ahead.has(i) || [...this.ahead].some(a => this.before.has(`${i},${a}`)));
    }
}

/** KNOCKOUT_TRACE=1 prints the steps of the helpers and, for each tick, what the thief sees. */
const TRACE = process.env.KNOCKOUT_TRACE === '1' || process.argv.includes('KNOCKOUT_TRACE=1');
const TRACE_LINES = 6000;
/** A curtain goes back to its first state after so many ticks (misc_locs.rs2). */
const CURTAIN_TICKS = 200;
/** A thug beside his leader is in the house after about 5 ticks. */
const LEAD_TICKS = 10;
/** In a narrow house the thug comes in only behind a leader who stands straight behind the curtain, and the leader needs up to 16 ticks to get there. */
const NARROW_LEAD_TICKS = 20;
/** The leader of a thug who is caught on a fence brings him on within this many ticks, or takes another one. */
const GUIDE_TICKS = 30;
/** The page count of a talk that ends with a thug who follows. A refusal has two pages. */
const LURE_PAGES = 3;

/** The talk that makes an npc follow. A quarter of the bandits and the Menaphites refuse (blackjack.rs2), and the talk begins again. */
class Lure {
    /** The npc who follows. */
    following: number | undefined;
    private followed = -99;
    private clicked = -99;
    private pages = 0;
    private lostAt = -1;
    constructor(private readonly s: Session, private readonly now: () => number, private readonly say: (text: string) => void, private readonly onClick: () => void = () => {}) {}
    /** True while this npc follows. Else the talk goes on. */
    lead(n: Npc, lastBlow = -99): boolean {
        const { s } = this, dialog = s.sdk.getDialog() as any, p = s.sdk.getState()!.player!;
        if (dialog?.isOpen) {
            if (!dialog.isWaiting) { this.pages++; void s.direct({ type: 'clickDialogOption', optionIndex: 0, reason: 'SDK' }); }
            return false;
        }
        if (this.pages > 0) {
            this.following = this.pages >= LURE_PAGES ? n.index : undefined;
            this.followed = this.now();
            this.pages = 0; this.clicked = -99; this.lostAt = -1;
            this.say(`lure ${n.index} ${this.following === undefined ? 'refused' : 'follows'}`);
        }
        // A blow ends the walk behind the leader.
        if (this.following === n.index && lastBlow > this.followed) this.following = undefined;
        if (this.following === n.index) {
            if (far(npcTile(n), at(p.worldX, p.worldZ)) <= 6) this.lostAt = -1;
            else if (this.lostAt < 0) this.lostAt = s.tick();
            else if (s.tick() - this.lostAt > 14) { this.following = undefined; this.say(`lost ${n.index}`); }
            if (this.following !== undefined) return true;
        }
        if (s.tick() - this.clicked >= 8) {
            this.clicked = s.tick(); this.onClick();
            const op = n.optionsWithIndex.find(o => /^lure$/i.test(o.text));
            if (op) void s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: op.opIndex, reason: 'SDK' });
        }
        return false;
    }
}

/** Where a leader looks for a bandit: in the street, in sight of the two who can come the whole way south. */
const BANDIT_LOOKOUT = at(3356, 2988);
/** The bandits who can come far south: the place in the npc list and the z of the spawn. A bandit goes no more than 10 tiles from there (pollnivneach.npc maxrange). */
const SOUTH_BANDITS: readonly (readonly [number, number])[] = [[32, 2987], [47, 2988], [33, 2994], [34, 3001], [28, 3000]];
/** So many of them, the first ones, come to the end of the way. */
const WHOLE_WAY = 2;
const BANDIT_RANGE = 9;
/** The bandits walk into this house in the south of their street, and its curtain can hang shut behind them. */
const SOUTH_HOUSE = { min: at(3355, 2980), max: at(3362, 2985), curtain: at(3359, 2981) };
/**
 * The bandit to lead. `tileOf` gives the tile of one in sight by his place in the npc list. One of the first two comes before all others. The street is
 * one tile wide in the middle, so of the rest the one who stands furthest south comes first: nobody can stand in his way.
 */
export function southBandit(tileOf: (place: number) => Tile | undefined, late?: number): readonly [number, number] | undefined {
    const there = SOUTH_BANDITS.filter(([place]) => place !== late && tileOf(place));
    return there.find(b => SOUTH_BANDITS.indexOf(b) < WHOLE_WAY) ?? there.sort((a, b) => tileOf(a[0])!.z - tileOf(b[0])!.z)[0];
}
/** The end of the way south of a bandit with this spawn. */
export const southEnd = (spawnZ: number): Tile => { const z = Math.max(2979, spawnZ - BANDIT_RANGE); return at(z <= 2979 ? 3355 : z <= 2985 ? 3354 : 3356, z); };
/** The next tile of the leader who brings a bandit to `end`, round the others in the street. `left` counts the steps from there. */
export function southStep(npc: Tile, me: Tile, left: (t: Tile) => number, others: readonly Tile[]): Tile {
    const steps = left(npc);
    return leadStep(npc, me, n => left(n) <= Math.max(1, steps - 2), stepMap(others), stepMap(), 5)?.to ?? npc;
}
/** Leads a bandit south, so that the thief has a shorter way to his two talks with one. `at` gives the tile of that bandit. */
export function leadBanditSouth(s: Session): { at: () => Tile | undefined; stop: () => void } {
    let base: number | undefined, mine: readonly [number, number] | undefined, tile: Tile | undefined, moved = -99, pulled = -99, since = 0;
    let left: (t: Tile) => number = () => Infinity, best = Infinity;
    const lure = new Lure(s, () => s.tick(), text => { if (TRACE) console.log(`GUIDE t=${s.tick()} ${text}`); });
    const off = s.onTick(() => {
        const state = s.sdk.getState() as any;
        if (!state?.player) return;
        const me = at(state.player.worldX, state.player.worldZ), seen = (state.nearbyNpcs as Npc[]).filter(n => BANDIT_DEN.npc.test(n.name));
        const walk = (t: Tile, every = 2) => { if (far(me, t) > 0 && s.tick() - moved >= every) { moved = s.tick(); void s.direct({ type: 'walkTo', x: t.x, z: t.z, running: true, reason: 'SDK' }); } };
        const shutIn = (n: Npc) => n.reachable === false && inBox(npcTile(n), SOUTH_HOUSE.min, SOUTH_HOUSE.max);
        base ??= townBase(state.nearbyNpcs);
        const tileOf = (place: number) => { const x = seen.find(x => x.index === base! + place && (x.reachable !== false || shutIn(x))); return x && npcTile(x); };
        // One who comes no nearer for 40 ticks stands behind a door, in a fight or behind another one.
        if (!mine || (best > 1 && s.tick() - since > 40)) {
            const next = base === undefined ? undefined : southBandit(tileOf, mine?.[0]);
            // From the house he does not see the first two, so he goes to the lookout before he takes another one.
            mine = next && (me.z <= BANDIT_LOOKOUT.z + 1 || SOUTH_BANDITS.indexOf(next) < WHOLE_WAY) ? next : undefined;
            since = s.tick(); best = Infinity;
            if (mine) left = stepsFrom(southEnd(mine[1]), stepMap(), 30);
            if (TRACE && mine) console.log(`GUIDE t=${s.tick()} takes ${base! + mine[0]}`);
        }
        const n = mine && seen.find(x => x.index === base! + mine![0]);
        tile = n && lure.following === n.index ? npcTile(n) : undefined;
        if (!n) { walk(BANDIT_LOOKOUT); return; }
        if (shutIn(n)) {
            const c = state.nearbyLocs?.find((l: any) => l.x === SOUTH_HOUSE.curtain.x && l.z === SOUTH_HOUSE.curtain.z && l.id === CURTAIN_SHUT);
            const op = c?.optionsWithIndex.find((o: any) => /^open$/i.test(o.text));
            if (op && s.tick() - pulled >= 6) { pulled = s.tick(); void s.direct({ type: 'interactLoc', x: c.x, z: c.z, locId: c.id, optionIndex: op.opIndex, reason: 'SDK' }); }
            return;
        }
        if (!lure.lead(n)) return;
        const at1 = npcTile(n);
        if (left(at1) < best) { best = left(at1); since = s.tick(); }
        if (best > 1 || left(at1) > 1) walk(southStep(at1, me, left, seen.filter(x => x.index !== n.index).map(npcTile)), 1);
    });
    return { at: () => tile, stop: off };
}

export interface KnockoutStats { blows: number; glances: number; seen: number; lures: number; evicted: number; picks: number; stuns: number; meals: number }

/** A helper leaves with this much food, so that he has some for the way out. */
const LAST_FOOD = 3;
const sharks = (s: Session): number => (s.sdk.getInventory() ?? []).filter((x: { id: number }) => x.id === SHARK).length;
/**
 * True when the supplier may ask for the trade, `waited` ticks after the thief is ready. Both ask again after 4 ticks. Two requests in one tick opened
 * no trade in practice: the server took only one of them, each time the same one. So the supplier asks each 5 ticks.
 */
export const supplierAsks = (waited: number): boolean => waited >= 0 && waited % 5 === 0;

/** What a session of a helper does at its end. Without an `onStop` the stop of one helper ends the program, and all the others lose their connection with him. */
export function helperEnds(o: { lost: (s: Session) => void; home: (s: Session) => Promise<unknown>; over: () => boolean; log: (line: string) => void }) {
    return {
        onStop: async (s: Session, detail: string): Promise<void> => {
            o.log(`WARN helper ${s.name} stops: ${detail}`);
            o.lost(s);
            await o.home(s);
        },
        onSessionEnd: async (s: Session, detail: string): Promise<void> => {
            if (!o.over()) o.log(`HELPER_END ${detail}`);
            o.lost(s);
        },
    };
}

/** Who does the job of helper `i` in a crew of `count`: himself, or the last one who is there. */
export function deputy(i: number, count: number, absent: ReadonlySet<number>): number {
    if (i < count && !absent.has(i)) return i;
    for (let k = count - 1; k >= 0; k--) if (!absent.has(k)) return k;
    return i;
}

/**
 * What to do with the curtain. With the thug of the house `inside` it stays shut, also when the leader was on his way out for another one: an open curtain shows
 * each blow to the thugs of the street.
 */
export const curtainWant = (o: { guest: boolean; evict: boolean; evicting: boolean; inside: boolean; fetching: boolean }): 'open' | 'shut' =>
    o.guest || (o.evict ? o.evicting : !o.inside && o.fetching) ? 'open' : 'shut';

/**
 * What to do with the inner curtain. It hangs shut, and nobody moves it while a thug stands in it. But it can go shut in the tick in which the thug
 * of the house steps into it. Then no helper reaches him before the curtain opens by itself, up to 200 ticks later, so it has to open again at once.
 * It also opens for a thief `behind` it: a click on a thug in his own tile can push him there.
 */
export function innerWant(shut: boolean, mineInIt: boolean, anyInIt: boolean, behind = false): 'open' | 'shut' | undefined {
    if (mineInIt || behind) return shut ? 'open' : undefined;
    return shut || anyInIt ? undefined : 'shut';
}

/** The helpers: 0 lures a thug, 2 moves the curtain, 3 the inner one, the last one leads a thug too many out, and all of them strike. */
export class KnockoutCrew {
    readonly stats: KnockoutStats = { blows: 0, glances: 0, seen: 0, lures: 0, evicted: 0, picks: 0, stuns: 0, meals: 0 };
    /** The thug of the house and one who came in after him, by npc index. The second one has to go when he is awake together with the first. */
    readonly thugs: [number | undefined, number | undefined] = [undefined, undefined];
    readonly sleep = new Sleepers();
    readonly order = new PlayerOrder();
    /** The last tick in which a helper stood ready for a blow. */
    private readonly ready = new Map<number, number>();
    /** Helper 0 has his thug beside him and in front of the curtain. */
    private leading = false;
    private evict: number | undefined;
    /** The thief stands at the curtain and wants to pass. */
    guest = false;
    /** The thief stands on the tile of the inner curtain, or behind it. */
    behind = false;
    /** The thief hears of each blow at once: his own look at the tick can come before that of the striker. */
    onBlow: () => void = () => {};
    private evicting = false;
    private leaving = false;
    private base: number | undefined;
    /** Helpers who stand in the street while their place is in the house. The curtain stays open for them. */
    private readonly outsiders = new Set<number>();
    /** The steps of a thug to the curtain. */
    private toCurtain: (t: Tile) => number = () => Infinity;
    /** Thugs who cannot be led here, and the tick until then. */
    private readonly caught = new Map<number, number>();
    /** The tick in which the curtain was last seen going shut. */
    private shutAt: number | undefined;
    /** The same for the inner curtain. */
    private innerShutAt: number | undefined;
    /** The last tick in which helper 3 opened it for a thug who was caught in it. */
    private innerFreed = -99;
    private closed = false;
    /** Helpers who are not in the crew yet or left it, because their food ran low. */
    private readonly absent = new Set<number>();
    private readonly ended = new Set<number>();
    private bothAwake = 0;
    private lines = 0;
    private readonly offs: (() => void)[] = [];
    private readonly offset = new Map<Session, number>();
    private readonly votes = new Map<Session, Map<number, number>>();
    private readonly starts = new Map<number, { tick: number; seen: Map<Session, number> }>();
    private readonly shown = new Map<Session, Set<number>>();

    /** `late` names the helpers who come after the start (`join`). `quit` takes a helper whose food ran low out of the game. */
    constructor(readonly den: Den, readonly helpers: readonly Session[], late: readonly number[] = [], private readonly quit: (s: Session) => Promise<unknown> = async () => {}) {
        for (const i of late) this.absent.add(i);
    }
    /** A late helper starts his work. */
    join(i: number): void { if (!this.ended.has(i)) this.absent.delete(i); }
    /** The session of a helper is over. The others do his work. */
    lose(s: Session): void {
        const i = this.helpers.indexOf(s);
        if (i < 0) return;
        this.ended.add(i); this.absent.add(i); this.outsiders.delete(i);
    }
    get left(): number { return this.helpers.length - this.ended.size; }
    /** The helper who does the job of helper `i`: himself, or else the last one of the crew. */
    worker(i: number): number { return deputy(i, this.helpers.length, this.absent); }

    start(): void {
        initPathfinding();
        this.toCurtain = stepsFrom(this.den.approach[0]!, this.street(), 30);
        this.helpers.forEach((s, i) => {
            const step = this.helper(s, i);
            let failed = false;
            this.offs.push(s.onTick(() => {
                if (this.closed || this.absent.has(i)) return;
                if (sharks(s) <= LAST_FOOD) { this.sendAway(s, i); return; }
                try { step(); } catch (e) { if (!failed) console.log(`WARN knock-out helper ${i}: ${String((e as Error)?.stack ?? e)}`); failed = true; }
            }));
        });
    }
    /** The walls outside the house. The map knows no curtain, so the tiles of the house count as walls. */
    private street(occupied: readonly Tile[] = []): CanStep {
        const { den } = this, can = stepMap(occupied);
        const within = (t: Tile) => inDen(den, t) || (!!den.back && inBox(t, den.back.min, den.back.max));
        return (from, dx, dz) => within(from) === within({ x: from.x + dx, z: from.z + dz }) && can(from, dx, dz);
    }
    /** Nobody stays with a thug when his food runs low. The others do his work. */
    private sendAway(s: Session, i: number): void {
        this.absent.add(i);
        // The curtain stays open for him.
        this.outsiders.add(i);
        console.log(`HELPER_LOW_FOOD helper=${i} left=${sharks(s)}`);
        void this.leave([s], async one => { this.outsiders.delete(i); await this.quit(one); }, 10).catch(err => { console.log(`WARN helper ${i} leaves: ${String(err)}`); }).finally(() => this.outsiders.delete(i));
    }
    stop(): void { this.closed = true; for (const off of this.offs) off(); }

    /** True for a second one of another kind, or of the only kind. */
    private pairs(n: Npc, other: Npc | undefined): boolean {
        return !other || Object.keys(this.den.pocketLevel).length < 2 || n.combatLevel !== other.combatLevel;
    }
    note(text: string): void { if (TRACE && this.lines++ < TRACE_LINES) console.log(`KO ${text}`); }
    /** True when the thief can take a pocket in the tick of the next blow: one thug, and beside him a helper who comes before the thief. */
    race(tick: number, inside: number): boolean {
        return inside === 1 && this.order.safe([...this.ready].filter(([, t]) => tick - t <= 1).map(([i]) => i));
    }

    /**
     * The tick of a session in the time of helper 0. Each session counts from its own login, and all of them see a sleep start in
     * the same server tick, so those starts give the difference. Before the first one it can be one tick wrong.
     */
    now(s: Session): number {
        const ref = this.helpers[0]!;
        if (s === ref) return s.tick();
        if (!this.offset.has(s)) this.offset.set(s, s.tick() - ref.tick());
        return s.tick() - this.offset.get(s)!;
    }
    timed(s: Session): boolean { return s === this.helpers[0] || this.votes.has(s); }
    /** Reads the starts of sleeps, and thugs that stand up, from what one session sees. */
    look(s: Session, npcs: readonly { index: number; animId: number }[]): void {
        const before = this.shown.get(s), down = new Set<number>();
        const tick = this.now(s);
        for (const { index, animId } of npcs) {
            if (animId === ANIM_ASLEEP) down.add(index);
            else if (animId === ANIM_UP && this.thugs.includes(index)) this.sleep.up(index, tick);
            if (animId !== ANIM_ASLEEP || !before || before.has(index)) continue;
            const last = this.starts.get(index);
            const start = last && !last.seen.has(s) && Math.abs(last.tick - tick) <= 2 ? last : { tick, seen: new Map<Session, number>() };
            this.starts.set(index, start);
            start.seen.set(s, s.tick());
            const ref = this.helpers[0]!, at0 = start.seen.get(ref);
            if (at0 !== undefined) for (const [one, seenAt] of s === ref ? start.seen : [[s, s.tick()] as const]) {
                const v = this.votes.get(one) ?? this.votes.set(one, new Map()).get(one)!;
                v.set(seenAt - at0, (v.get(seenAt - at0) ?? 0) + 1);
                this.offset.set(one, [...v].sort((x, y) => y[1] - x[1])[0]![0]);
            }
            this.sleep.blow(index, this.now(s), s === ref);
        }
        this.shown.set(s, down);
    }

    private helper(s: Session, i: number): () => void {
        const { den, sleep } = this;
        // The lines of the house before are old news.
        let lastMessage = Math.max(-1, ...((s.sdk.getState() as any)?.gameMessages ?? []).map((m: any) => m.observationId ?? -1)), struck: number | undefined, moved = -99;
        let stuck = 0, stop = 0, waited = 0, stays = 0, ledAt = -99, ate = -99, stunned = -99, outAt = -99, shown = '';
        const st = () => s.sdk.getState() as any;
        const thugsSeen = (): Npc[] => (st()?.nearbyNpcs ?? []).filter((n: Npc) => den.npc.test(n.name));
        const me = (): Tile => ({ x: st().player.worldX, z: st().player.worldZ });
        const click = (n: Npc, op: RegExp): boolean => {
            const o = n.optionsWithIndex.find(p => op.test(p.text));
            if (o) void s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: o.opIndex, reason: 'SDK' });
            return !!o;
        };
        const walk = (t: Tile): void => {
            if (far(me(), t) === 0 || s.tick() - moved < 2) return;
            moved = s.tick();
            void s.direct({ type: 'walkTo', x: t.x, z: t.z, running: true, reason: 'SDK' });
        };
        const curtain = (t: Tile = den.curtain) => (st()?.nearbyLocs ?? []).find((l: any) => l.x === t.x && l.z === t.z && (l.id === CURTAIN_SHUT || l.id === CURTAIN_OPEN));
        const isShut = () => curtain()?.id === CURTAIN_SHUT;
        const pull = (t: Tile, want: 'open' | 'shut'): boolean => {
            const c = curtain(t), op = c?.optionsWithIndex.find((o: any) => /open|close/i.test(o.text));
            if (!op || (c.id === CURTAIN_SHUT) === (want === 'shut')) return false;
            void s.direct({ type: 'interactLoc', x: c.x, z: c.z, locId: c.id, optionIndex: op.opIndex, reason: 'SDK' });
            return true;
        };
        /** The room, with the tile of the inner curtain while that one is open: a thug who gets up there can be struck from the room. */
        const inRoom = (t: Tile): boolean => inDen(den, t) || (!!den.inner && far(t, den.inner) === 0 && curtain(den.inner)?.id === CURTAIN_OPEN);
        const inBack = (t: Tile): boolean => !!den.back && inBox(t, den.back.min, den.back.max) && !inRoom(t);
        const say = (text: string) => this.note(`t=${this.now(s)} h${i} ${text}`);
        const lure = new Lure(s, () => this.now(s), say, () => { this.stats.lures++; });
        const lured = (n: Npc): boolean => lure.lead(n, sleep.lastBlow(n.index));

        /** The leader finds a thug in the street and leads him into the house. */
        const fetch = (): void => {
            const seen = thugsSeen(), other = this.thugs[1];
            let mine = seen.find(n => n.index === this.thugs[0] && !inBack(npcTile(n)));
            if (!mine) {
                this.base ??= townBase(st().nearbyNpcs);
                const cost = (n: Npc) => far(npcTile(n), me()) + (this.base === undefined ? 0 : den.far?.[n.index - this.base] ?? 0);
                mine = seen.filter(n => cost(n) < Infinity && n.index !== other && n.index !== this.evict && this.now(s) >= (this.caught.get(n.index) ?? 0) && n.reachable !== false && !inBack(npcTile(n)) && this.pairs(n, seen.find(x => x.index === other)) && far(npcTile(n), den.curtain) <= den.reach)
                    .sort((a, b) => cost(a) - cost(b))[0];
                this.leading = false;
                if (!mine) { walk(den.approach[0]!); return; }
                this.thugs[0] = mine.index;
            }
            const outside = !inRoom(npcTile(mine));
            if (this.leading && s.tick() - ledAt > (den.narrow ? NARROW_LEAD_TICKS : LEAD_TICKS) && outside) {
                this.leading = false; stop = 0;
                say(`${mine.index} does not come`);
            }
            // His thug is still in the street: the leader goes back to him.
            this.leaving = !this.leading && inDen(den, me()) && outside;
            if (this.leaving) { if (!isShut()) walk(den.away); return; }
            if (!lured(mine)) { this.leading = false; stop = 0; return; }
            if (!this.leading) {
                const spot = den.approach[stop]!, from = npcTile(mine);
                // He catches on a fence of the street: the leader comes back and finds the tiles that bring him nearer step by step.
                if (stuck > 0 && this.toCurtain(from) > 2) {
                    const others = (st().nearbyNpcs as Npc[]).filter(n => n.index !== mine!.index).map(npcTile), left = this.toCurtain(from);
                    const to = leadStep(from, me(), n => this.toCurtain(n) <= Math.max(1, left - 2), this.street(others), this.street(), 5)?.to ?? from;
                    if (--stuck === 0) { this.caught.set(mine.index, this.now(s) + 100); this.thugs[0] = undefined; lure.following = undefined; say(`${mine.index} stays caught`); }
                    if (far(me(), to) > 0) { moved = s.tick(); void s.direct({ type: 'walkTo', x: to.x, z: to.z, running: true, reason: 'SDK' }); }
                    return;
                }
                stuck = 0;
                if (far(me(), spot) > 0) { walk(spot); return; }
                if (far(npcTile(mine), me()) > 1) {
                    if (++waited > 5) {
                        waited = 0; stuck = GUIDE_TICKS;
                        say(`${mine.index} is caught at ${npcTile(mine).x},${npcTile(mine).z}`);
                        // One who stands near the curtain and does not come needs a new talk, and after that another one takes his place.
                        if (this.toCurtain(npcTile(mine)) <= 2) {
                            lure.following = undefined;
                            if (++stays > 1) { stays = 0; this.caught.set(mine.index, this.now(s) + 100); this.thugs[0] = undefined; say(`${mine.index} stays`); }
                        }
                    }
                    return;
                }
                waited = 0; stays = 0;
                if (++stop < den.approach.length) { walk(den.approach[stop]!); return; }
                stop = 0;
                this.leading = true; ledAt = s.tick();
                say(`leads ${mine.index}`);
            }
            if (isShut() && !inDen(den, me())) return;
            if (!den.narrow) { walk(den.straight); return; }
            if (s.tick() === moved) return;
            const others = (st().nearbyNpcs as Npc[]).filter(n => n.index !== mine!.index).map(npcTile);
            const to = outside ? leadStep(npcTile(mine), me(), (p, l) => inDen(den, p) && inDen(den, l), stepMap(others), stepMap())?.to ?? den.within : den.straight;
            moved = s.tick();
            if (far(me(), to) > 0) void s.direct({ type: 'walkTo', x: to.x, z: to.z, running: true, reason: 'SDK' });
        };

        return () => {
            const state = st();
            if (!state?.player) return;
            this.look(s, thugsSeen());
            const t = this.now(s), next = t + 1;
            for (const m of (state.gameMessages ?? []).filter((x: any) => (x.observationId ?? 0) > lastMessage).sort((a: any, b: any) => a.observationId - b.observationId)) {
                lastMessage = m.observationId;
                if (/render them unconscious/i.test(m.text)) { this.stats.blows++; if (struck !== undefined) sleep.blow(struck, t); say(`blow on ${struck}`); this.order.struck(i, t, true); this.onBlow(); }
                else if (/i can't do that\. they're unconscious/i.test(m.text)) this.order.struck(i, t, false);
                else if (/only glances off/i.test(m.text)) { this.stats.glances++; stunned = t + ANGER_TICKS; if (struck !== undefined) sleep.glance(struck, t); say(`glance on ${struck}`); }
                else if (/will see me/i.test(m.text)) { this.stats.seen++; say(`seen at ${struck}`); }
            }
            // A failed blow costs 4 hitpoints, and the thug then hits up to 7.
            if ((state.player.hp ?? 99) < EAT_UNDER && s.tick() - ate >= 3) {
                const meal = (state.inventory ?? []).find((x: any) => x?.id === SHARK);
                if (meal) { ate = s.tick(); this.stats.meals++; void s.direct({ type: 'useInventoryItem', slot: meal.slot, optionIndex: 1, reason: 'SDK' }); }
            }
            const seen = thugsSeen();
            const tileOf = (index: number | undefined) => { const n = index === undefined ? undefined : seen.find(x => x.index === index); return n && npcTile(n); };
            const inside = (index: number | undefined) => { const p = tileOf(index); return !!p && inRoom(p); };
            const [a, b] = this.thugs;
            const evictor = this.worker(this.helpers.length - 1), porter = this.worker(2);
            if (inDen(den, me())) this.outsiders.delete(i);
            if (TRACE) {
                const line = `at ${me().x},${me().z} thug ${this.thugs[i as 0 | 1]} lead=${this.leading} evict=${this.evict} door=${curtain()?.id}${i === porter ? ` ${seen.filter(n => far(npcTile(n), den.curtain) <= 5).map(n => `${n.index}@${npcTile(n).x},${npcTile(n).z}`).join(' ')}` : ''}`;
                if (line !== shown) say(line);
                shown = line;
            }
            /** Nobody gets up in the next three ticks. */
            const quiet = () => ![a, b].some(x => x !== undefined && inside(x) && [t, t + 1, t + 2, t + 3].some(e => sleep.endsIn(x, e)));
            if (i === porter) this.direct(t, a, b, seen, inside, tileOf);
            if (i === porter) {
                if (!isShut()) this.shutAt = undefined; else this.shutAt ??= t;
                const want = this.wanted(a, inside);
                if (inDen(den, me()) && pull(den.curtain, want)) return;
                // It would open by itself in the tick of a blow. So he opens and shuts it before that, in two ticks without a blow.
                if (den.reopens && want === 'shut' && this.shutAt !== undefined && t - this.shutAt >= CURTAIN_TICKS - 40) {
                    if (far(me(), den.within) > 0) { walk(den.within); return; }
                    if (quiet()) pull(den.curtain, 'open');
                    return;
                }
            }
            const inInner = (n: Npc) => far(npcTile(n), den.inner!) === 0;
            const want = den.inner && innerWant(curtain(den.inner)?.id === CURTAIN_SHUT, seen.some(n => n.index === a && inInner(n)), seen.some(inInner), this.behind);
            if (i === this.worker(3) && den.inner && inDen(den, me()) && want === 'open') {
                if (t - this.innerFreed >= 3 && pull(den.inner, 'open')) { this.innerFreed = t; this.innerShutAt = undefined; say(`frees ${a}`); }
                return;
            }
            // A curtain goes back to its first state after 200 ticks (misc_locs.rs2), and the inner one starts open.
            if (i === this.worker(3) && den.inner && inDen(den, me()) && !seen.some(inInner) && !this.behind) {
                if (want && pull(den.inner, want)) { this.innerShutAt = undefined; return; }
                this.innerShutAt ??= t;
                // A thug who gets up while it hangs open can step into the back room. So helper 3 opens and shuts it before that, while the thug sleeps.
                if (t - this.innerShutAt >= CURTAIN_TICKS - 40 && inside(a)) {
                    const front = at(den.inner.x, den.inner.z + 1);
                    if (far(me(), front) > 0) { if (quiet()) { walk(front); return; } }
                    else if (quiet()) { pull(den.inner, 'open'); return; }
                }
            }

            if (i === den.rest) return;
            // From far away he sees no thug, so he first comes near.
            if (far(me(), den.curtain) > den.reach + 4) { walk(den.approach[0]!); return; }

            // The last helper takes him out. One who still follows from the way in needs no new talk.
            if (this.evict === undefined) outAt = s.tick();
            if (this.evict !== undefined && i === evictor) {
                const n = seen.find(x => x.index === this.evict);
                if (!n || !inDen(den, npcTile(n)) && far(npcTile(n), den.curtain) >= 2) {
                    this.evict = undefined; this.evicting = false; this.stats.evicted++;
                    if (i === evictor) lure.following = undefined;
                    return;
                }
                // He was outside when the thug came in, or the thug does not come after him.
                if (lure.following !== n.index) outAt = s.tick();
                else if (inDen(den, npcTile(n)) && s.tick() - outAt > LEAD_TICKS) lure.following = undefined;
                if (inDen(den, npcTile(n)) && !inDen(den, me()) && lure.following !== n.index) {
                    if (far(me(), den.curtain) > 8) { walk(den.approach[0]!); return; }
                     this.evicting = true;
                    if (!isShut()) walk(den.within); else pull(den.curtain, 'open');
                    return;
                }
                this.evicting = lured(n);
                // He steps straight at his leader, so the leader waits in front of the curtain until the thug stands in the way out.
                if (this.evicting) walk(npcTile(n).x === den.curtain.x || !inDen(den, npcTile(n)) ? den.away : den.approach[1]!);
                return;
            }
            if (this.evict === undefined && i === this.worker(0)) {
                if (!inside(a)) { fetch(); return; }
                this.leaving = false;
            }
            // He has to lie where nobody in the street sees him: his leader takes him back there.
            if (i === this.worker(0) && inside(a) && !inside(b) && inDen(den, me())) {
                if (lure.following === a && this.leading) {
                    if (far(me(), den.deep) > 0) walk(den.deep);
                    else if (this.hides(tileOf(a)!) || s.tick() - ledAt > LEAD_TICKS) { this.leading = false; lure.following = undefined; }
                    if (this.leading) return;
                }
            }
            if (!inDen(den, me())) {
                if (far(me(), den.curtain) > 8) { walk(den.approach[0]!); return; }
                this.outsiders.add(i);
                if (!isShut()) walk(den.within);
                // Helper 2 opens it from within. When he is outside too, only the first of the others does, because two clicks shut it again.
                else if (this.outsiders.has(porter) && i === Math.min(...[...this.outsiders].filter(x => x !== porter))) pull(den.curtain, 'open');
                return;
            }

            // Each thug has strikers who stay beside him, because a late blow lets him see the next blow on the other one.
            // Helper 2 takes the one who gets up first, and everybody helps with one who is awake.
            const order = [a, b].filter((x): x is number => inside(x));
            if (!order.length) { plannedWait(s); return; }
            const own = i === porter ? [...order].sort((x, y) => (sleep.until(x) ?? -1) - (sleep.until(y) ?? -1))[0]! : order.find(x => x === (i % 3 === 0 ? a : b)) ?? order[0]!;
            // While both are awake nobody can strike, and a thug at whom somebody strikes each tick does not follow his leader (measured).
            const goes = this.evict !== undefined && order.some(x => x !== this.evict && sleep.awake(x, next)) ? this.evict : undefined;
            const target = t < stunned || (this.leading && !inside(b)) ? undefined : [own, ...order.filter(x => x !== own)].find(x => x !== goes &&
                sleep.due(x, order.find(o => o !== x), next) && (x === own || beside(tileOf(x)!, me()) || sleep.awake(x, t)));
            const n = target === undefined ? undefined : seen.find(x => x.index === target);
            if (n && click(n, /^knock-out$/i)) { struck = target; if (beside(npcTile(n), me())) this.ready.set(i, t); return; }
            const p = tileOf(own)!;
            if (beside(p, me()) && t >= stunned) this.ready.set(i, t);
            if (beside(p, me())) return;
            const spot = spotBeside(den, p, me(), order.map(x => tileOf(x)!));
            if (spot) walk(spot);
        };
    }

    /** Takes the helpers away from thugs who are awake, and logs them out. */
    async retire(leave: (s: Session, i: number) => Promise<unknown>): Promise<void> {
        this.stop();
        await this.leave(this.helpers.filter((_, i) => !this.absent.has(i)), leave);
    }
    private async leave(crew: readonly Session[], then: (s: Session, i: number) => Promise<unknown>, openAfter = 0): Promise<void> {
        let opened = -99;
        await Promise.all(crew.map(async s => {
            const stopEating = s.onTick(() => {
                const state = s.sdk.getState() as any, meal = (state?.inventory ?? []).find((x: any) => x?.id === SHARK);
                if ((state?.player?.hp ?? 99) < EAT_UNDER && meal) void s.direct({ type: 'useInventoryItem', slot: meal.slot, optionIndex: 1, reason: 'SDK' });
            });
            const { den } = this, { gone } = den;
            const tile = (x: Session) => { const p = x.sdk.getState()?.player; return p && at(p.worldX, p.worldZ); };
            // A bandit or a Menaphite strikes whoever stays, and nobody logs out in a fight.
            for (let i = 0; i < 200; i++) {
                const me = tile(s);
                if (!me || far(me, gone) <= 2) break;
                const shut = s.sdk.getState()!.nearbyLocs.find(l => l.x === den.curtain.x && l.z === den.curtain.z && l.id === CURTAIN_SHUT);
                if (shut && inDen(den, me)) {
                    // One of those within opens the curtain, because a second click shuts it again.
                    const first = crew.find(x => { const p = tile(x); return !!p && inDen(den, p); });
                    const open = shut.optionsWithIndex.find(o => /open/i.test(o.text));
                    if (s === first && open && i >= openAfter && this.now(s) - opened >= 3) { opened = this.now(s); void s.direct({ type: 'interactLoc', x: shut.x, z: shut.z, locId: shut.id, optionIndex: open.opIndex, reason: 'SDK' }); }
                } else if (i % 2 === 0) void s.direct({ type: 'walkTo', x: gone.x, z: gone.z, running: true, reason: 'SDK' });
                await waitUntil(s, () => false, { timeoutTicks: 1 });
            }
            try { await then(s, this.helpers.indexOf(s)); } finally { stopEating(); }
        }));
    }

    private hides(t: Tile): boolean { return this.den.hidden.some(h => far(h, t) === 0); }

    /** The plan of the room, once a tick: which thug has to go out. */
    private direct(t: number, a: number | undefined, b: number | undefined, seen: readonly Npc[], inside: (x: number | undefined) => boolean, tileOf: (x: number | undefined) => Tile | undefined): void {
        // A blow has put him to sleep before he left, so he stays.
        if (this.evict !== undefined && this.evict === b && inside(b) && !this.sleep.awake(b, t)) { this.note(`t=${t} ${b} stays`); this.evict = undefined; this.evicting = false; }
        if (this.evict !== undefined) return;
        const extra = seen.find(n => n.index !== a && n.index !== b && inDen(this.den, npcTile(n)));
        if (extra && !inside(a)) { this.thugs[0] = extra.index; this.leading = false; this.note(`t=${t} ${extra.index} is the first`); return; }
        if (extra && !inside(b) && this.pairs(extra, seen.find(n => n.index === a))) { this.thugs[1] = extra.index; this.note(`t=${t} ${extra.index} is the second`); return; }
        if (extra) { this.evict = extra.index; this.note(`t=${t} ${extra.index} has to go`); return; }
        this.bothAwake = inside(a) && inside(b) && this.sleep.awake(a!, t) && this.sleep.awake(b!, t) ? this.bothAwake + 1 : 0;
        if (this.bothAwake > 1) {
            this.bothAwake = 0;
            // The one in the door goes, because the other one cannot pass him.
            const first = tileOf(a)!, inDoor = far(first, this.den.within) === 0 || far(first, this.den.curtain) === 0;
            if (inDoor) { this.thugs[0] = b; this.thugs[1] = a; this.leading = false; }
            this.evict = this.thugs[1];
            this.note(`t=${t} both awake, ${this.evict} has to go`);
            return;
        }
    }

    private wanted(a: number | undefined, inside: (x: number | undefined) => boolean): 'open' | 'shut' {
        return curtainWant({ guest: this.guest || this.outsiders.size > 0, evict: this.evict !== undefined, evicting: this.evicting, inside: inside(a), fetching: this.leading || this.leaving });
    }
}

export interface Sleeper { index: number; tile: Tile; worth: number; safe: (tick: number) => boolean }
export type PocketMove = { pick: number } | { step: Tile } | undefined;
/** The thief looks so many ticks ahead: three sleeps. */
const PLAN_TICKS = 15;
/** The longest way to a pocket: from the curtain round the furniture of the bandits. */
const FAR_STEPS = 8;
/**
 * What the thief does in `tick`. A click takes him to the first tile beside the npc that the client finds, so the order of the pockets
 * decides how far he runs. This tries each order of pockets and steps. A pocket takes two ticks, a run of two tiles fits in the tick of
 * the pocket, and each two further tiles take one tick more. From the tile of the npc the server moves him one tile in a random direction
 * first (PathingEntity.randomWalk), and a wall there costs the tick.
 */
export function planPocket(me: Tile, tick: number, sleepers: readonly Sleeper[], can: CanStep): PocketMove {
    const spots = sleepers.flatMap(s => [at(s.tile.x - 1, s.tile.z), at(s.tile.x + 1, s.tile.z), at(s.tile.x, s.tile.z - 1), at(s.tile.x, s.tile.z + 1)]).filter(q => !sleepers.some(s => far(s.tile, q) === 0));
    const known = new Map<number, { value: number; move: PocketMove }>();
    const best = (from: Tile, t: number): { value: number; move: PocketMove } => {
        const left = tick + PLAN_TICKS - t;
        if (left <= 0) return { value: 0, move: undefined };
        const id = (from.x * 16384 + from.z) * 32 + left, old = known.get(id);
        if (old) return old;
        let top: { value: number; move: PocketMove } = { value: best(from, t + 1).value, move: undefined };
        // An early pocket counts a little more than a late one, because the plan changes when a blow fails.
        const early = 1 + left / 1000;
        for (const q of spots) {
            const steps = Math.max(Math.abs(q.x - from.x), Math.abs(q.z - from.z));
            if (steps < 1 || steps > 2 || !can(q, 0, 0)) continue;
            const value = best(q, t + 1).value;
            if (value > top.value) top = { value, move: { step: q } };
        }
        for (const s of sleepers) {
            if (far(from, s.tile) === 0) {
                if (!s.safe(t)) continue;
                let value = 0;
                for (const [dx, dz] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const)
                    value += (can(from, dx, dz) ? s.worth * early + best(at(from.x + dx, from.z + dz), t + 2).value : best(from, t + 1).value) / 4;
                if (value > top.value) top = { value, move: { pick: s.index } };
                continue;
            }
            const way = clickTile(from, s.tile, can, FAR_STEPS);
            const then = way && t + Math.max(0, Math.ceil(way.steps / 2) - 1);
            if (then === undefined || !s.safe(then)) continue;
            const value = s.worth * early - way!.steps / 1e6 + best(way!.to, then + 2).value;
            if (value > top.value) top = { value, move: { pick: s.index } };
        }
        known.set(id, top);
        return top;
    };
    return best(me, tick).move;
}

/** True when the thief stands in the street and the curtain can shut him out. A click on a thug in his own tile makes him step aside, also out of the door. */
export const shutOut = (den: Den, me: Tile): boolean => !inDen(den, me) && !(den.back && inBox(me, den.back.min, den.back.max));

/** True when the thief can rob a thug who stands here without leaving the room. One who sleeps under the inner curtain is beside the tile 3350,2953 of the room. */
export const inPocketReach = (den: Den, thug: Tile): boolean => inDen(den, thug) || (!!den.inner && far(den.inner, thug) === 0);

/** The thief: one pocket each two ticks, always from a thug that still sleeps when the server runs the click. */
export function pickSleepers(s: Session, crew: KnockoutCrew, onPick: (tick: number) => void = () => {}): { stop: () => void } {
    let lastMessage = -1, last = -99, sent = -99, ate = -99, raced = -99, asked = -99, target: number | undefined;
    const map = stepMap(), { furniture } = crew.den;
    const room: CanStep = (from, dx, dz) => {
        const to = at(from.x + dx, from.z + dz);
        return inDen(crew.den, to) && !furniture.some(f => far(f, to) === 0) && ((!dx && !dz) || map(from, dx, dz));
    };
    /** The tick in which the thief found no pocket. A blow that a helper reports in the same tick can give him one. */
    let idleAt = -99;
    const plan = (again: boolean) => {
        const state = s.sdk.getState() as any;
        if (!state?.player) return;
        const near = (state.nearbyNpcs as Npc[]).filter(n => crew.thugs.includes(n.index));
        if (!again) crew.look(s, near);
        const t = crew.now(s), next = t + 1;
        for (const m of (state.gameMessages ?? []).filter((x: any) => (x.observationId ?? 0) > lastMessage).sort((a: any, b: any) => a.observationId - b.observationId)) {
            lastMessage = m.observationId;
            if (/^you attempt to pick/i.test(m.text)) { last = t; crew.stats.picks++; onPick(t); }
            else if (/i can't (do that|talk to them)\. they're unconscious/i.test(m.text)) { if (asked === t) crew.order.probed(t); }
            else if (/i can't reach that/i.test(m.text)) { sent = -99; crew.note(`t=${t} thief: ${m.text}`); }
            else if (/been stunned|you fail to pick/i.test(m.text)) {
                crew.stats.stuns++; crew.note(`t=${t} thief: ${m.text}`);
                if (raced === last) { crew.order.lost(raced); raced = -99; }
            }
        }
        if (TRACE && asked === t) crew.note(`t=${t} asked: ${(state.gameMessages ?? []).slice(-3).map((m: any) => m.text).join(' / ')} dialog=${s.sdk.getDialog()?.isOpen}`);
        const me = { x: state.player.worldX, z: state.player.worldZ };
        if (near.some(n => inPocketReach(crew.den, npcTile(n)))) crew.note(`t=${t} thief ${me.x},${me.z} last=${last} sent=${sent}:${target} ${near.map(n => `${n.index}@${npcTile(n).x},${npcTile(n).z}/${n.animId}/${crew.sleep.until(n.index) ?? '-'}`).join(' ')}`);
        const out = shutOut(crew.den, me);
        if (out !== crew.guest) { crew.guest = out; if (out) crew.note(`t=${t} thief is out at ${me.x},${me.z}`); }
        const behind = !out && !inDen(crew.den, me);
        if (behind !== crew.behind) { crew.behind = behind; if (behind) crew.note(`t=${t} thief is behind the inner curtain at ${me.x},${me.z}`); }
        // A pocket from a thug who is awake can cost 5 hitpoints.
        if (state.player.hp <= Math.max(6, state.player.maxHp * 0.6) && t - ate >= 3) {
            const meal = (state.inventory ?? []).find((x: any) => x?.id === SHARK);
            if (meal) { ate = t; void s.direct({ type: 'useInventoryItem', slot: meal.slot, optionIndex: 1, reason: 'SDK' }); }
        }
        if (out) {
            const { curtain, within } = crew.den, isOpen = state.nearbyLocs?.some((l: any) => l.x === curtain.x && l.z === curtain.z && l.id === CURTAIN_OPEN), goal = isOpen ? within : curtain;
            if (!again && far(me, goal) > 0) void s.direct({ type: 'walkTo', x: goal.x, z: goal.z, running: true, reason: 'SDK' });
            return;
        }
        if (behind) {
            const inner = crew.den.inner!, isOpen = state.nearbyLocs?.some((l: any) => l.x === inner.x && l.z === inner.z && l.id === CURTAIN_OPEN);
            if (!again && isOpen) void s.direct({ type: 'walkTo', x: inner.x, z: inner.z + 1, running: true, reason: 'SDK' });
            return;
        }
        if (t < last + 1 || (sent > last && t < sent + 2)) return;
        const level = s.sdk.getSkill('Thieving')?.level ?? 1;
        // The clock of the thief can be one tick wrong until he has seen a blow together with a helper. A second click can come one tick late.
        const slack = crew.timed(s) && !again ? 0 : 1;
        const race = !slack && state.player.hp >= RACE_HITPOINTS && crew.race(t, near.filter(n => inPocketReach(crew.den, npcTile(n))).length);
        const sleepers = near.filter(n => inPocketReach(crew.den, npcTile(n)) && level >= (crew.den.pocketLevel[n.combatLevel] ?? 1)).map(n => ({
            index: n.index, tile: npcTile(n), worth: crew.den.worth[n.combatLevel] ?? 1,
            safe: (tick: number) => crew.sleep.sleeps(n.index, tick, next + 1, race) && (!slack || crew.sleep.sleeps(n.index, tick + 1, next + 1) && crew.sleep.sleeps(n.index, tick - 1, next + 1)),
        }));
        const move = planPocket(me, next, sleepers, room);
        if (!move) {
            idleAt = t;
            // The bandits have no Lure for a thief who works for neither side. Nothing else to do in the tick of the next blow, so he asks for his place in the order. When he comes first, a talk opens, and the next click ends it.
            const one = near.filter(n => inPocketReach(crew.den, npcTile(n))), options = one[0]?.optionsWithIndex ?? [], op = options.find(o => /^lure$/i.test(o.text)) ?? options.find(o => /^talk-to$/i.test(o.text));
            if (one.length === 1 && op && !slack && !race && crew.sleep.nextBlow(one[0]!.index) === next && beside(npcTile(one[0]!), me)) {
                asked = next;
                void s.direct({ type: 'interactNpc', npcIndex: one[0]!.index, optionIndex: op.opIndex, reason: 'SDK' });
            }
            return;
        }
        if (again && !('pick' in move)) return;
        if ('step' in move) { void s.direct({ type: 'walkTo', x: move.step.x, z: move.step.z, running: true, reason: 'SDK' }); return; }
        const open = near.find(n => n.index === move.pick)!, op = open.optionsWithIndex.find(o => /^pickpocket$/i.test(o.text));
        if (!op) return;
        sent = t; target = open.index;
        if (race && crew.sleep.nextBlow(open.index) === next) { raced = next; crew.note(`t=${t} race`); }
        void s.direct({ type: 'interactNpc', npcIndex: open.index, optionIndex: op.opIndex, reason: 'SDK' });
    };
    const off = s.onTick(() => plan(false));
    crew.onBlow = () => { if (idleAt === crew.now(s)) { idleAt = -99; plan(true); } };
    return { stop: () => { crew.onBlow = () => {}; crew.guest = false; crew.behind = false; off(); } };
}

/** Until the thief works in this house, its curtain stays open while he is in it. In the quest he can follow a villager through the door. */
export function keepWayOut(s: Session, crew: Pick<KnockoutCrew, 'den' | 'guest'>): () => void {
    const off = s.onTick(() => {
        const p = s.sdk.getState()?.player;
        if (p) crew.guest = inDen(crew.den, at(p.worldX, p.worldZ));
    });
    return () => { off(); crew.guest = false; };
}

/** Brings the thief through the curtain, in or out. Helper 2 opens it as soon as the thief stands near, and shuts it behind him. */
export async function passCurtain(s: Session, crew: KnockoutCrew, way: 'in' | 'out', limit = 60): Promise<boolean> {
    const { den } = crew;
    const me = () => { const p = s.sdk.getState()!.player!; return at(p.worldX, p.worldZ); };
    const done = () => inDen(den, me()) === (way === 'in');
    const open = () => s.sdk.getState()!.nearbyLocs.some(l => l.x === den.curtain.x && l.z === den.curtain.z && l.id === CURTAIN_OPEN);
    try {
        for (let i = 0; i < limit && !done(); i++) {
            crew.guest = far(me(), den.curtain) <= 4;
            const goal = way === 'in' ? (open() ? den.within : den.curtain) : (open() ? den.approach[0]! : den.within);
            if (far(me(), goal) > 0) await s.direct({ type: 'walkTo', x: goal.x, z: goal.z, running: true, reason: 'SDK' });
            await waitTicks(s, 1);
        }
    } finally { crew.guest = false; }
    return done();
}

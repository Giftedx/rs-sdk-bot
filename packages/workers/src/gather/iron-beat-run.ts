// Iron at the hobgoblin mine (Wilderness level 31) with a helper player that casts on the miner. The rule is in iron-beat.ts.
// The miner gives a signal for each cast, because both must act on one server tick. One process plays both accounts: a signal between two
// processes takes a part of the 160 ms that a click has after the tick packet (LIVE_LATE_CURVE of packages/practice/src/late-clicks.ts).
import { endLoginHold, holdForLogin } from '../../../core/src/login-hold';
import type { Session } from '../../../core/src/inprocess';
import { componentId } from '../../../core/src/logout';
import { RETALIATE_OFF, RETALIATE_ON } from '../../../core/src/retaliate';
import { waitTicks, waitUntil } from '../../../core/src/ticks';
import { sendClock } from './send-clock';
import { CAST_TICKS, IronBeatPlan, GUARD_TICKS, LOCK_TICKS, type CastClock, type Spot } from './iron-beat';

/** The tiles beside the rocks are at most 3 tiles north or south of the row of the helper, and it sees each of them. */
const CAST_Z = 3;
export const IRON_BEAT_ROCKS: readonly Spot[] = [[3099, 3765], [3099, 3766], [3099, 3767], [3099, 3768], [3100, 3765], [3100, 3766], [3101, 3765], [3101, 3768]]
    .map(([x, z]) => ({ x: x!, z: z! }));
/** The miner takes its first cast at MEET, where no monster comes. Row 3767 is clear from there to START, so the helper sees the miner all the way. */
export const MEET: Spot = { x: 3126, z: 3767 }, START: Spot = { x: 3100, z: 3767 };
/** CAST_FROM is at most 7 tiles from each tile beside the rocks, the reach of a shortbow: the miner turns to the helper after a hit and does not walk. */
export const MEET_FROM: Spot = { x: 3117, z: 3767 }, CAST_FROM: Spot = { x: 3105, z: 3767 };
const KNIFE = 946, LOG = 1511, IRON_ORE = 440, IRON_ROCKS = [2092, 2093], AIR_RUNE = 556, MIND_RUNE = 558, SHARK = 385;
const AFK_COUNT = 1_000;

const pos = (s: Session): Spot | undefined => {
    const p = s.sdk.getState()?.player;
    return p ? { x: p.worldX, z: p.worldZ } : undefined;
};
const cheb = (a: Spot, b: Spot) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
const slotOf = (s: Session, id: number) => s.sdk.getInventory().find(i => i.id === id)?.slot;
const go = (s: Session, to: Spot, running = true) => s.direct({ type: 'walkTo', x: to.x, z: to.z, running, reason: 'SDK' });
async function retaliate(s: Session, on: boolean): Promise<void> {
    if (s.sdk.getState()?.autoRetaliateEnabled !== on) await s.direct({ type: 'clickComponent', componentId: on ? RETALIATE_ON : RETALIATE_OFF, reason: 'SDK' });
}

/**
 * Player.ts updateAfkZones: the server keeps the last two squares of 21 tiles. A player inside them for 1,000 ticks is not hunted by monsters.
 * A tile outside both makes a new square around itself and starts the count again. The save keeps the squares and the count over a logout.
 */
export class AfkSquares {
    squares: Spot[] = [];
    count = 0;
    private was?: Spot;
    step(at: Spot): void {
        // A teleport sets both squares. Only after one are the squares of a save with an unknown past known.
        const jumped = !!this.was && cheb(this.was, at) > 2;
        this.was = { x: at.x, z: at.z };
        this.count = Math.min(AFK_COUNT, this.count + 1);
        if (this.holds(at)) return;
        this.squares = [{ x: at.x, z: at.z }, ...(jumped ? [{ x: at.x, z: at.z }] : this.squares.slice(0, 1))];
        this.count = 0;
    }
    holds(at: Spot): boolean { return this.squares.some(c => cheb(c, at) <= 10); }
    get last(): Spot | undefined { return this.squares[0]; }
}

/** Counts the squares of a session from now on. */
export function watchSquares(s: Session): AfkSquares & { stop: () => void } {
    const afk = Object.assign(new AfkSquares(), { stop: () => {} });
    let seen = -1;
    const off = s.onTick(() => { const p = pos(s); if (p && s.tick() !== seen) { seen = s.tick(); afk.step(p); } });
    if (typeof off === 'function') afk.stop = off;
    return afk;
}

/** The middle of the helper's tiles CAST_FROM and MEET_FROM. A square with its centre within 4 tiles of it holds both. */
const HOME: Spot = { x: 3111, z: 3767 };
/** Tiles 11 steps apart in x: each one starts a new square. `last` is the centre of the newest square, east of the mine. */
export function squareSteps(last: Spot): { mid: Spot; home: Spot; wait: Spot } | undefined {
    const mid = { x: last.x - 11, z: Math.max(last.z - 11, Math.min(last.z + 11, 3771)) }, home = { x: mid.x - 11, z: HOME.z };
    if (Math.abs(home.x - HOME.x) > 3 || Math.abs(mid.z - HOME.z) > 6) return undefined;
    return { mid, home, wait: { x: mid.x + 7, z: mid.z } };
}

/** Waits near the mine until no monster hunts the helper, and leaves it at the quiet tile east of the mine. The helper comes from the east side. */
export async function settleCaster(s: Session, afk: AfkSquares, stop: () => boolean, log: (line: string) => void = console.log): Promise<Spot> {
    const reach = async (to: Spot, running: boolean) => {
        for (let i = 0; i < 6 && !stop(); i++) {
            await go(s, to, running);
            if (await waitUntil(s, () => cheb(pos(s) ?? MEET, to) === 0 || stop(), { timeoutTicks: 12 })) break;
        }
        return cheb(pos(s) ?? MEET, to) === 0;
    };
    const pace = (run: boolean) => s.direct({ type: 'clickComponent', componentId: run ? 153 : 152, reason: 'SDK' });
    await retaliate(s, false);
    for (let tries = 0; tries < 12 && !stop(); tries++) {
        // Far enough east to leave both old squares.
        await reach({ x: 3172 - tries, z: 3748 }, true);
        await reach({ x: 3136, z: 3760 }, true);
        // Walk on until the newest square starts at a tile from which the next two fall right.
        let steps = afk.last && squareSteps(afk.last);
        for (let x = 3135; !steps && x >= 3130 && !stop(); x--) { await reach({ x, z: 3760 }, false); steps = afk.last && squareSteps(afk.last); }
        if (!steps) { log(`CASTER squares again: last=${JSON.stringify(afk.last)}`); continue; }
        const from = afk.last!;
        await pace(false);
        const placed = await reach(from, false) && await reach(steps.mid, false) && await reach(steps.home, false)
            && cheb(afk.squares[0]!, steps.home) <= 1 && cheb(afk.squares[1]!, steps.mid) <= 1;
        await pace(true);
        if (!placed) { log(`CASTER squares again: ${JSON.stringify(afk.squares)}`); continue; }
        await reach(steps.wait, true);
        log(`CASTER waits at ${steps.wait.x},${steps.wait.z} squares=${JSON.stringify(afk.squares)}`);
        for (let i = 0; i < AFK_COUNT + 20 && !stop(); i++) { await eat(s); await waitTicks(s, 1); }
        // The proof: monsters walk beside the helper for 60 ticks and leave it alone.
        const hit = () => (s.sdk.getState()?.combatEvents ?? []).some(e => e.type === 'damage_taken' && e.tick > proof);
        const proof = s.tick();
        await reach(CAST_FROM, true);
        const hurt = await waitUntil(s, () => hit() || stop(), { timeoutTicks: 60 });
        await reach(steps.wait, true);
        if (stop()) break;
        if (!hurt) return steps.wait;
        log('CASTER a monster hit the helper: squares again');
    }
    throw Error('the helper found no quiet square');
}

async function eat(s: Session): Promise<void> {
    const hp = s.sdk.getSkill('Hitpoints');
    const food = s.sdk.getInventory().find(i => i.id === SHARK);
    if (hp && food && hp.level <= Math.min(6, hp.baseLevel - 1)) await s.direct({ type: 'useInventoryItem', slot: food.slot, optionIndex: 1, reason: 'SDK' });
}

/** How long the helper waits for the signal of a tick. A cast that leaves after that still reaches the server in time. */
const SIGNAL_MS = 60;

/** The helper: it protects the miner on the way in. In the mine the miner sends a signal on each tick, with or without a cast. When no
 * signal comes, the helper casts before a monster can start a fight. */
export class IronBeatCaster {
    casts = 0;
    private castTick = -99;
    private xp = 0;
    private landed = false;
    private inside = false;
    private was?: Spot;
    private readonly spell = componentId('magic:wind_strike');

    /** Answers a signal: the tick of the miner in that signal and the ticks since the last cast, 0 for a cast on the next tick. */
    tell: (tick: number, ago: number) => void = () => {};
    private inbox?: { tick: number; cast: boolean };
    private wake?: () => void;
    /** The tick of the last step without a signal. */
    private unheard = -1;
    /** The tick count of the helper minus the tick count of the miner. */
    private ahead?: number;
    /** Ticks without a signal since the last one. Infinity: the miner sent none. */
    private quiet = Infinity;

    constructor(readonly s: Session, readonly miner: string) { this.xp = s.sdk.getSkillXp('Magic') ?? 0; }

    target() { return this.s.sdk.getState()?.nearbyPlayers.find(p => p.name.toLowerCase() === this.miner.toLowerCase()); }

    /** One cast. A cast from more than 9 tiles moves the helper out of its squares, and then the monsters hunt it again. */
    cast(): boolean {
        const t = this.target(), at = pos(this.s), n = this.s.tick();
        if (!t || !at || n + 1 < this.castTick + CAST_TICKS || cheb(t, at) > 9 || Math.abs(t.z - MEET.z) > CAST_Z) return false;
        this.castTick = n + 1;
        this.casts++;
        void this.s.direct({ type: 'spellOnPlayer', playerIndex: t.index, spellComponent: this.spell, reason: 'SDK' });
        return true;
    }

    signal(tick: number, cast: boolean): void {
        // A signal that waits keeps its cast: a late cast is better than none.
        this.inbox = { tick, cast: cast || !!this.inbox?.cast };
        // The step of this tick ended without a signal, so this one belongs to it. Kept for the next tick, it would make each later one a tick late.
        if (this.unheard === this.s.tick() && !this.wake) { this.unheard = -1; this.answer(); this.quiet = 0; }
        this.wake?.();
    }

    private answer(): boolean {
        const got = this.inbox;
        if (!got) return false;
        this.inbox = undefined;
        this.ahead ??= this.s.tick() - got.tick;
        if (got.cast) this.cast();
        this.tell(got.tick, this.s.tick() + 1 - this.castTick);
        return true;
    }

    /** True when the miner sent the signal of this tick. */
    private async heard(): Promise<boolean> {
        const n = this.s.tick(), due = () => !!this.inbox && (this.ahead === undefined || this.inbox.tick + this.ahead >= n);
        this.unheard = -1;
        if (!due() && this.quiet < 3) {
            // Practice only: the world waits for this program too. Without the hold the cast reaches the engine one tick late.
            const hold = `signal:${this.miner}`;
            holdForLogin(hold);
            await new Promise<void>(ok => {
                const timer = setTimeout(ok, SIGNAL_MS);
                this.wake = () => { if (due()) { clearTimeout(timer); ok(); } };
            });
            this.wake = undefined;
            endLoginHold(hold);
        }
        const fresh = due(), got = this.answer();
        // Only old signals: the two tick counts moved apart, so learn the distance again.
        if (!fresh) this.ahead = undefined;
        this.quiet = got ? 0 : this.quiet + 1;
        if (!got) this.unheard = n;
        return got;
    }

    /** One tick of the helper. */
    async step(): Promise<void> {
        const t = this.target(), at = pos(this.s), n = this.s.tick(), xp = this.s.sdk.getSkillXp('Magic') ?? 0;
        if (!at) return;
        if (xp > this.xp) { this.xp = xp; this.landed = true; }
        await eat(this.s);
        // An open level message blocks a cast. The server then walks the helper to the miner and out of its squares. Two levels open two messages.
        const st = this.s.sdk.getState();
        if (st?.modalOpen || st?.dialog?.isOpen) await this.s.direct({ type: 'closeModal', reason: 'SDK' });
        // A miner that still walks does not turn to the helper, so the first cast waits until it stands.
        const stands = !!t && !!this.was && cheb(t, this.was) === 0;
        this.was = t && { x: t.x, z: t.z };
        if (!this.landed && !stands) { if (cheb(at, MEET_FROM) > 0) await go(this.s, MEET_FROM); return; }
        const settled = !!t && t.x <= START.x + 1 && at.x === CAST_FROM.x;
        if (!await this.heard() && n + 1 >= this.castTick + (settled ? LOCK_TICKS : CAST_TICKS)) this.cast();
        // The helper stays until the miner comes in. A miner that missed the hit waits for the next one.
        this.inside ||= this.landed && !!t && t.x < MEET.x - 1;
        const post = this.inside ? CAST_FROM : MEET_FROM;
        if (n > this.castTick && cheb(at, post) > 0) await go(this.s, post);
    }
}

export interface CasterLink { signal(tick: number, cast: boolean): void; listen(heard: (tick: number, ago: number) => void): void }
export function localCaster(caster: IronBeatCaster): CasterLink {
    return { signal: (tick, cast) => caster.signal(tick, cast), listen: heard => { caster.tell = heard; } };
}
/** After the run the helper goes back to a tile where it can wait for the next one, inside its quiet squares. */
export async function leaveCaster(s: Session): Promise<void> {
    const to: Spot = { x: MEET.x + 1, z: MEET.z };
    for (let i = 0; i < 4 && cheb(pos(s) ?? to, to) > 0; i++) {
        await go(s, to);
        await waitUntil(s, () => cheb(pos(s) ?? MEET_FROM, to) === 0, { timeoutTicks: 16 });
    }
}

/** After level 99 the miner runs away from the monsters and the helper, because a player in a fight cannot log out. */
export async function leaveMine(s: Session): Promise<void> {
    for (let i = 0; i < 4 && (pos(s)?.x ?? MEET.x) < MEET.x; i++) {
        await go(s, { x: MEET.x + 8, z: MEET.z });
        await waitUntil(s, () => (pos(s)?.x ?? 0) >= MEET.x, { timeoutTicks: 20 });
    }
}

/** The first searches of a process take 5 times longer than the later ones, so they run before the first rock. */
export function warmPlan(): void {
    const plan = new IronBeatPlan(IRON_BEAT_ROCKS, 13), back = IRON_BEAT_ROCKS.map(() => 0);
    let at: Spot = START, last = 0;
    for (let i = 0; i < 30; i++) {
        const next = plan.next(last, at, back, { last: last - 5, lead: 1 });
        if (!next) return;
        last = next.roll;
        at = next.stand;
        back[next.rock] = last + 13;
    }
}

/** The miner's bow sets the length of the retaliation: a shortbow on rapid gives 1 tick. */
export async function readyMiner(s: Session): Promise<void> {
    const bow = s.sdk.getInventory().find(i => /^shortbow$/i.test(i.name));
    const wield = bow?.optionsWithIndex?.find(o => /^wield$/i.test(o.text))?.opIndex;
    if (bow && wield !== undefined) {
        await s.direct({ type: 'useInventoryItem', slot: bow.slot, optionIndex: wield, reason: 'SDK' });
        await waitUntil(s, st => /shortbow/i.test(st?.combatStyle?.weaponName ?? ''), { timeoutTicks: 5 });
    }
    const rapid = () => s.sdk.getState()?.combatStyle?.currentStyle === 1;
    for (let i = 0; i < 5; i++) {
        await s.direct({ type: 'setCombatStyle', style: 1, reason: 'SDK' });
        if (await waitUntil(s, rapid, { timeoutTicks: 3 })) break;
    }
    await retaliate(s, true);
    console.log(`IRON_BEAT_READY ${JSON.stringify({ weapon: s.sdk.getState()?.combatStyle?.weaponName, style: s.sdk.getState()?.combatStyle?.currentStyle })}`);
}

/** The tick of the last hit of the helper. Start it before the walk to MEET: the first hit can come before the walk returns. */
export function watchTurn(s: Session): { tick: number; stop: () => void } {
    const turned = { tick: -Infinity, stop: () => {} };
    const off = s.onTick(() => { if (s.sdk.getState()?.player?.combat?.targetType === 'player') turned.tick = s.tick(); });
    if (typeof off === 'function') turned.stop = off;
    return turned;
}

/** From MEET to the first tile, after a hit of the helper in the last 5 ticks. No monster starts a fight for 8 ticks after a hit. */
export async function enterMine(s: Session, stop: () => boolean, turned: { tick: number }): Promise<boolean> {
    const met = await waitUntil(s, () => s.tick() - turned.tick <= 5 || stop(), { timeoutTicks: 100 });
    if (!met || stop()) return false;
    for (let i = 0; i < 5 && !stop(); i++) {
        await go(s, START);
        if (await waitUntil(s, () => cheb(pos(s) ?? MEET, START) === 0 || stop(), { timeoutTicks: 16 })) break;
    }
    return cheb(pos(s) ?? MEET, START) === 0;
}

export interface IronBeatOptions {
    readonly stop: () => boolean;
    readonly done: (made: number) => boolean;
    /** Undefined: the knife sets each roll. */
    readonly link?: CasterLink;
    readonly trace?: number;
    readonly respawn?: number;
    /** The rocks of another mine, and the tiles beside them where nobody can stand. */
    readonly rocks?: readonly Spot[];
    readonly blocked?: ReadonlySet<string>;
    /** The ids of the full rocks, for another ore than iron. */
    readonly rockIds?: readonly number[];
    /** The ticks of a swing with a pickaxe that is slower than the rune pickaxe (pickaxes.obj mining_rate): 7 for bronze. */
    readonly swing?: number;
}
/** From this level on, each roll at iron gives ore (mine.dbrow, stat_random). */
const SURE_LEVEL = 63;
export interface IronBeatResult { made: number; ticks: number; rate: number; misses: number; pairs: number; flips: number; damage: number; minHp: number; gaps: Record<number, number>; backs: Record<number, number>; earlies: number; sendMs: string }

export async function runIronBeat(s: Session, o: IronBeatOptions): Promise<IronBeatResult> {
    const ROCKS = o.rocks ?? IRON_BEAT_ROCKS, rockIds = o.rockIds ?? IRON_ROCKS, begin = s.tick(), makeOne = componentId('skill_multi3:make1_a');
    let respawn = o.respawn ?? 13, plan = new IronBeatPlan(ROCKS, respawn, o.blocked);
    const back = ROCKS.map(() => -Infinity), wasUp = ROCKS.map(() => true), downAt = ROCKS.map(() => -Infinity);
    const dropAt = new Map<number, number>(), gaps: Record<number, number> = {}, backs: Record<number, number> = {};
    // `delay` is the tick on which %action_delay lets a click roll. A click goes out one tick before.
    let delay = -Infinity, last = begin, clickAt = Infinity, walkEnd = -Infinity, first = -1;
    let made = 0, damage = 0, misses = 0, pairs = 0, minHp = 99, flips = 0;
    let silent = 0, silentAt = -Infinity, early = -1, cutAt = -1, cutFor = -1, earlies = 0, dry = 0, blank = false;
    /** The tick of the last roll without ore, and the tick on which a swing that goes on rolls. */
    let rolled = -1, waitSwing = -1, aimed = -1;
    let left: { tick: number; at: Spot } | undefined;
    /** The tick of the next cast in the plan. */
    let castAt: number | undefined;
    let lead: 1 | 2 = 1, facing = s.sdk.getState()?.player?.combat?.targetType === 'player', waitTo = -99, castTick = begin - 1;
    let lastXp = s.sdk.getSkillXp('Mining') ?? 0;

    let wanted = -1;
    const clock = sendClock(s);
    o.link?.listen((tick, ago) => {
        castTick = tick + 1 - ago;
        // The helper refused the cast, so no hit comes.
        if (ago > 0 && tick === wanted && waitTo > tick) { waitTo = -99; silent = Math.max(0, silent - 1); }
    });
    while (!o.stop() && !o.done(made)) {
        const n = s.tick(), st = s.sdk.getState(), at = pos(s);
        if (!st || !at) { await waitTicks(s, 1); continue; }
        const locs = ROCKS.map(r => st.nearbyLocs.find(l => l.x === r.x && l.z === r.z && rockIds.includes(l.id)));
        ROCKS.forEach((_, i) => {
            const up = !!locs[i];
            if (wasUp[i] && !up) { downAt[i] = n; back[i] = n + respawn; }
            if (!wasUp[i] && up) {
                const took = n - downAt[i]!;
                if (took > 0 && took < 40) {
                    backs[took] = (backs[took] ?? 0) + 1;
                    // The number of players online sets the time of each rock (player_count.rs2).
                    if (took !== respawn && took >= 8 && took <= 20) { respawn = took; plan = new IronBeatPlan(ROCKS, respawn, o.blocked); }
                }
                back[i] = -Infinity;
            }
            if (!up && back[i]! <= n) back[i] = n + 1;
            wasUp[i] = up;
        });
        const xp = s.sdk.getSkillXp('Mining') ?? 0;
        let ore = false, failed = false;
        // The walk and the knife go out together. No step on the next tick: both reach the server one tick late.
        if (left && n === left.tick + 1 && cheb(at, left.at) === 0) {
            delay++;
            walkEnd++;
            // The window of a new level can take both inputs away, so they go out again.
            if (o.swing !== undefined && st.gameMessages?.some(m => m.tick >= n - 1 && /advanced a mining level/i.test(m.text))) { delay = n; rolled = n; }
        }
        left = undefined;
        if (xp > lastXp) {
            ore = true;
            dry = 0;
            blank = false;
            waitSwing = -1;
            made++;
            if (first < 0) first = n;
            else { gaps[n - last] = (gaps[n - last] ?? 0) + 1; if (n - last === 2) pairs++; }
            last = n;
            delay = n;
        } else if (n >= clickAt) {
            misses++;
            dry++;
            const swung = st.gameMessages?.some(m => (m.tick === n || (early === n && m.tick === n - 1)) && /swing your pick/i.test(m.text));
            const gem = st.gameMessages?.some(m => m.tick === n && /you just found/i.test(m.text)), waited = waitSwing === n;
            // A swing without ore was a roll without luck, or one of the gem rolls (1 of 256), of which 70 of 128 give nothing and no message. The
            // knife goes out at once, before the next swing starts its long timer. A click without a swing was late, and then the server plays this
            // knife after it, or it has started the long timer, in which the knife changes nothing. The next swing tells: without ore it waits for
            // its own roll. So does a row of swings that is longer than bad luck.
            const late: boolean = o.swing !== undefined && !gem && aimed >= 0 && !!locs[aimed] && (waited || (swung && blank) || dry >= ((s.sdk.getSkill('Mining')?.baseLevel ?? 1) >= SURE_LEVEL ? 3 : 7));
            blank = !swung && !late;
            failed = o.swing === undefined || late;
            if (late) { delay = waitSwing = n + o.swing! + 2; }
            else if (o.swing !== undefined) { delay = n; rolled = n; waitSwing = -1; }
            else
            // The swing goes on after a miss, and the knife changes nothing while its delay runs (cut_logs.rs2). A swing without ore was a roll
            // without luck, or the knife was late and the ore comes on the next tick. Without a swing the delay was over, or the click is late.
            delay = st.gameMessages?.some(m => (m.tick === n || (early === n && m.tick === n - 1)) && /swing your pick/i.test(m.text)) ? n + 3 : n + 2;
        }
        if (n >= clickAt) clickAt = Infinity;
        if (waitSwing > n) clickAt = waitSwing;
        lastXp = xp;
        // The miner turns to the helper on the tick of the hit. With the delay over, the hit sets the delay to the next tick.
        const face = st.player?.combat?.targetType === 'player', hit = face && !facing;
        facing = face;
        if (hit) {
            silent = 0;
            const now: 1 | 2 = n === castTick ? 1 : n === castTick + 1 ? 2 : lead;
            if (now !== lead) flips++;
            lead = now;
            castTick = n + 1 - lead;
        } else if (lead === 2 && n === castTick + 1 && n === waitTo) { lead = 1; flips++; }
        if (hit && delay < n && !ore) delay = n + 1;
        for (const e of st.combatEvents ?? []) if (e.type === 'damage_taken' && e.tick === n) damage += e.damage;
        minHp = Math.min(minHp, s.sdk.getSkill('Hitpoints')?.level ?? 99);

        const acts: Promise<unknown>[] = [];
        const send = (a: Record<string, unknown>) => acts.push(s.direct({ ...a, reason: 'SDK' } as never));
        const pack = s.sdk.getInventory();
        const drop = (most: number) => {
            for (const i of pack.filter(i => (i.id === IRON_ORE || /^uncut /i.test(i.name)) && n - (dropAt.get(i.slot) ?? -9) >= 3).slice(0, most)) {
                dropAt.set(i.slot, n);
                send({ type: 'dropItem', slot: i.slot });
            }
        };
        // Three casts for a roll without a hit: the helper is gone or behind. The knife sets the rolls, and each 60 ticks one cast tries again.
        if (silent >= 3 && n - silentAt >= 60) silent = 2;
        const casts = (now: boolean): CastClock | undefined => (o.link && silent < 3 ? { last: castTick, lead, now } : undefined);
        const cast = () => { castTick = n + 1; wanted = n; };
        const aim = () => { waitTo = n + 2; silent++; silentAt = n; cast(); };
        const beside = (r: Spot) => Math.abs(r.x - at.x) + Math.abs(r.z - at.z) === 1;
        let note = '';
        const oldest = () => ROCKS.map((_, i) => i).filter(i => locs[i] && beside(ROCKS[i]!)).sort((a, b) => downAt[a]! - downAt[b]!)[0];
        const mine = (loc: NonNullable<typeof locs[number]>) => send({ type: 'interactLoc', x: loc.x, z: loc.z, locId: loc.id, optionIndex: loc.optionsWithIndex.find(o => /^mine$/i.test(o.text))?.opIndex ?? 1 });
        // The timer of the knife runs, so this swing waits for its roll. Any other input in between would end it.
        const ahead = o.swing !== undefined && delay === n + 2 && cutAt === n - 1 && n >= walkEnd && pack.length < 26 && locs[cutFor] && beside(ROCKS[cutFor]!) ? cutFor : undefined;
        if (waitSwing > n) note = ' swing';
        else if (ahead !== undefined) {
            mine(locs[ahead]!);
            aimed = ahead;
            early = clickAt = n + 2;
            earlies++;
            note = ` early ${ROCKS[ahead]!.x},${ROCKS[ahead]!.z}`;
        } else if (delay === n + 1 && n >= walkEnd) {
            const i = oldest();
            if (i !== undefined) {
                aimed = i;
                const loc = locs[i]!, open = st.modalOpen || st.dialog?.isOpen;
                if (early !== n + 1 || open) {
                    if (pack.length >= 26) drop(1);
                    if (open && early === n + 1) send({ type: 'closeModal' });
                    mine(loc);
                }
                clickAt = n + 1;
                facing = false;
                note = ` click ${loc.x},${loc.z}`;
                if (o.link && lead === 2) {
                    // The helper plays after the miner: its cast goes out with the click, and its hit comes on the tick after the roll.
                    const then = [...back];
                    then[i] = n + 1 + respawn;
                    const next = plan.next(n + 1, at, then, casts(true));
                    castAt = next?.cast;
                    if (next?.hit) { aim(); note += ' cast2'; }
                }
            }
        } else if (delay <= n) {
            const from = ore || (n === rolled && o.swing !== undefined) ? n : Math.max(last, n - 1);
            const next = plan.next(from, at, back, casts(lead === 1 && ore));
            castAt = next?.cast;
            if (next?.hit) { aim(); drop(3); note = ' cast1'; }
            else if (waitTo > n) { drop(2); note = ' wait'; }
            else if (next) {
                const steps = plan.stepsFrom(at).get(`${next.stand.x},${next.stand.z}`) ?? 0, cut = next.roll - n <= 3;
                if (steps > 0) {
                    send({ type: 'walkTo', x: next.stand.x, z: next.stand.z, running: true });
                    walkEnd = n + Math.ceil(steps / 2);
                    left = { tick: n, at };
                }
                const knife = slotOf(s, KNIFE), log = slotOf(s, LOG);
                if (cut && knife !== undefined && log !== undefined) {
                    send({ type: 'useItemOnItem', sourceSlot: knife, targetSlot: log });
                    send({ type: 'clickComponent', componentId: makeOne });
                    delay = n + 3;
                    cutAt = n;
                    cutFor = next.rock;
                }
                if (cut) send({ type: 'closeModal' });
                if (!cut) drop(2);
                note = ` go ${next.stand.x},${next.stand.z} r=${next.roll}`;
            }
        } else if (!failed) drop(2);
        // The guard casts of the plan hold the monsters off the miner. Without a plan one goes out in time.
        const gap = n + 1 - castTick;
        if (o.link && wanted !== n && gap >= CAST_TICKS && (gap >= LOCK_TICKS || castAt === n + 1 || (gap >= GUARD_TICKS && (castAt ?? 0) <= n))) { cast(); note += ' guard'; }
        o.link?.signal(n, wanted === n);
        clock.sent();
        if (n - begin < (o.trace ?? 0)) console.log(`BEAT ${n - begin} p=${at.x},${at.z} ${ore ? 'ORE' : failed ? 'FAIL' : '-'}${hit ? ' HIT' : ''} L${lead} d=${delay - n} up=${locs.map(u => (u ? 1 : 0)).join('')} made=${made}${note} ${(st.gameMessages ?? []).filter(m => m.tick === n).map(m => m.text).join('|')}`);
        // An answer can take some ticks, and the next tick cannot wait for it.
        void Promise.allSettled(acts);
        await waitTicks(s, 1);
    }
    clock.stop();
    return { made, ticks: s.tick() - begin, rate: (last - first) / Math.max(1, made - 1), misses, pairs, flips, damage, minHp, gaps, backs, earlies, sendMs: clock.text() };
}

/** The pack of the helper: runes for one run, bronze armour (magic attack -65) and food for the wait. */
export const CASTER_KIT: Readonly<Record<number, number>> = { [AIR_RUNE]: 700, [MIND_RUNE]: 700, 1117: 1, 1075: 1, 1155: 1, 1189: 1, [SHARK]: 10 };

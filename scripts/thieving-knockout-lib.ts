// Pickpockets on knocked-out Menaphite Thugs: helpers with a blackjack keep two thugs asleep in a closed house of
// Pollnivneach, and the thief empties their pockets (skill_thieving/scripts/pickpocketing/blackjack.rs2).
// - The sleep is a variable of the npc, so the blow of a helper serves the thief. A pocket of a sleeper never fails and takes 2 ticks.
// - A sleep that starts in tick k ends in the npc turn of tick k+5. A blow in the player turn of k+5 starts the next one, so the
//   thug does not get up. The pockets of ticks k+1 to k+4 are safe.
// - Another awake thug within five tiles with a line of sight stops the blow. One that sleeps does not. The curtains and the
//   walls of the house stop the sight, and they keep the two thugs beside each other.
import type { Session } from '../packages/core/src/bot';
import { plannedWait } from '../packages/core/src/session-stand';

export const SLEEP_TICKS = 5;
const ANIM_ASLEEP = 838, ANIM_UP = 808;
const CURTAIN_SHUT = 1528, CURTAIN_OPEN = 1529;
/** Sharks for the helpers, and the hitpoints under which they eat one. */
export const HELPER_FOOD = 385, EAT_UNDER = 40;
export const BLACKJACK_OAK = 4599, BLACKJACK_WILLOW = 4600;

export type Tile = { x: number; z: number };
/**
 * A room with one curtain to the street and maybe one to a back room (`inner`). `within` is the tile behind the curtain.
 * A thug steps straight at his leader and stops at a table or a plant, so the leader waits for him on each tile of `approach`:
 * the first has a free way from both ends of the street, the last lies in front of the curtain. `away` is a free tile down the street.
 */
export interface Den { npc: RegExp; min: Tile; max: Tile; curtain: Tile; inner?: Tile; within: Tile; approach: readonly Tile[]; away: Tile; deep: Tile; furniture: readonly Tile[]; reach: number }
export const MENAPHITE_DEN: Den = {
    npc: /^menaphite thug$/i,
    min: { x: 3348, z: 2953 }, max: { x: 3351, z: 2956 },
    curtain: { x: 3350, z: 2957 }, inner: { x: 3350, z: 2952 }, within: { x: 3350, z: 2956 }, approach: [{ x: 3351, z: 2958 }, { x: 3350, z: 2958 }, { x: 3350, z: 2957 }],
    away: { x: 3351, z: 2961 }, deep: { x: 3350, z: 2953 }, reach: 16,
    furniture: [{ x: 3348, z: 2953 }, { x: 3348, z: 2954 }, { x: 3349, z: 2953 }, { x: 3351, z: 2954 }],
};

type Npc = { index: number; name: string; x: number; z: number; tileX?: number; tileZ?: number; distance: number; animId: number; reachable?: boolean; optionsWithIndex: { text: string; opIndex: number }[] };
export const npcTile = (n: Pick<Npc, 'x' | 'z' | 'tileX' | 'tileZ'>): Tile => ({ x: n.tileX ?? n.x, z: n.tileZ ?? n.z });
export const inDen = (den: Den, t: Tile): boolean => t.x >= den.min.x && t.x <= den.max.x && t.z >= den.min.z && t.z <= den.max.z;
const far = (a: Tile, b: Tile) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));

/**
 * The start tick of each sleep. The animation shows for about two ticks, and a step or the swing after a failed blow ends it sooner,
 * so a sleep stays known for its five ticks or until the npc stands up. An animation that starts anew is a new blow, also
 * before the five ticks are over: the anger after a failed blow can wake a sleeper early.
 */
export class SleepWatch {
    readonly since = new Map<number, number>();
    private shown = new Set<number>();
    see(tick: number, npcs: readonly { index: number; animId: number }[]): void {
        const anim = new Map(npcs.map(n => [n.index, n.animId]));
        for (const [index, id] of anim) {
            const k = this.since.get(index);
            if (id === ANIM_ASLEEP && (k === undefined || tick >= k + SLEEP_TICKS || tick > k + 1 && !this.shown.has(index))) this.since.set(index, tick);
            else if (id !== ANIM_ASLEEP && k !== undefined && (tick >= k + SLEEP_TICKS || id === ANIM_UP)) this.since.delete(index);
        }
        for (const [index, k] of this.since) if (!anim.has(index) && tick >= k + SLEEP_TICKS) this.since.delete(index);
        this.shown = new Set([...anim].filter(([, id]) => id === ANIM_ASLEEP).map(([index]) => index));
    }
    /** True when a pocket that the server runs in `tick` finds the npc asleep. */
    safe(index: number, tick: number): boolean {
        const k = this.since.get(index);
        return k !== undefined && tick > k && tick < k + SLEEP_TICKS;
    }
    /** True when a blow that the server runs in `tick` finds the npc awake. */
    due(index: number, tick: number): boolean {
        const k = this.since.get(index);
        return k === undefined || tick >= k + SLEEP_TICKS;
    }
}

/** KNOCKOUT_TRACE=1 prints the steps of the helpers and, for each tick, what the thief sees. */
const TRACE = process.env.KNOCKOUT_TRACE === '1' || process.argv.includes('KNOCKOUT_TRACE=1');
const TRACE_LINES = 4000;
/** Ticks after a failed blow in which ~npc_retaliate(8) can wake the thug. */
/** A thug beside his leader is in the house after about 5 ticks. */
const LEAD_TICKS = 10;
/** The chances of the second thug before his leader starts again in the street. */
const MISSED = 3;
const RETALIATE_FROM = 8, RETALIATE_TO = 12;

export interface KnockoutStats { blows: number; glances: number; seen: number; lures: number; evicted: number; picks: number; stuns: number; meals: number }

/** The helpers: 0 and 1 lure a thug each, 2 moves the curtain, 3 the inner one, the last one leads a thug too many out, and all of them strike. */
export class KnockoutCrew {
    readonly stats: KnockoutStats = { blows: 0, glances: 0, seen: 0, lures: 0, evicted: 0, picks: 0, stuns: 0, meals: 0 };
    /** The two thugs, by npc index. The second comes in while the first sleeps. */
    readonly thugs: [number | undefined, number | undefined] = [undefined, undefined];
    /** Main ticks of the failed blows on each thug. */
    private readonly angry = new Map<number, number>();
    private evict: number | undefined;
    private leading: [boolean, boolean] = [false, false];
    private evicting = false;
    /** The second leader passes the curtain (`cross`), then his thug does (`go`). Both start with a blow on the first thug. */
    private cross = false;
    private go = false;
    private leaving = false;
    private goAt = -99;
    private missed = 0;
    private closed = false;
    private bothAwake = 0;
    private lines = 0;
    private readonly offs: (() => void)[] = [];

    constructor(readonly den: Den, readonly helpers: readonly Session[], private readonly mainTick: () => number) {}

    start(): void {
        this.helpers.forEach((s, i) => {
            const step = this.helper(s, i);
            let failed = false;
            this.offs.push(s.onTick(() => {
                if (this.closed) return;
                try { step(); } catch (e) { if (!failed) console.log(`WARN knock-out helper ${i}: ${String((e as Error)?.stack ?? e)}`); failed = true; }
            }));
        });
    }
    stop(): void { this.closed = true; for (const off of this.offs) off(); }

    note(text: string): void { if (TRACE && this.lines++ < TRACE_LINES) console.log(`KO t=${this.mainTick()} ${text}`); }
    ready(watch: SleepWatch): boolean { const [a, b] = this.thugs; return a !== undefined && b !== undefined && watch.since.has(a) && watch.since.has(b); }
    mayWakeEarly(index: number, mainTick: number): boolean {
        const f = this.angry.get(index);
        return f !== undefined && mainTick >= f + RETALIATE_FROM && mainTick <= f + RETALIATE_TO;
    }

    private helper(s: Session, i: number): () => void {
        const { den } = this, evictor = this.helpers.length - 1;
        const watch = new SleepWatch();
        let lastMessage = -1, struck: number | undefined, following: number | undefined, lureAt = -99, pages = 0, lostAt = -1, moved = -99, stop = 0, waited = 0, ledAt = -99, barred = -99, ate = -99, shown = '';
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
        const curtain = (at: Tile = den.curtain) => (st()?.nearbyLocs ?? []).find((l: any) => l.x === at.x && l.z === at.z && (l.id === CURTAIN_SHUT || l.id === CURTAIN_OPEN));
        const isShut = () => curtain()?.id === CURTAIN_SHUT;
        const pull = (at: Tile, want: 'open' | 'shut'): boolean => {
            const c = curtain(at), op = c?.optionsWithIndex.find((o: any) => /open|close/i.test(o.text));
            if (!op || (c.id === CURTAIN_SHUT) === (want === 'shut')) return false;
            const sent = s.direct({ type: 'interactLoc', x: c.x, z: c.z, locId: c.id, optionIndex: op.opIndex, reason: 'SDK' });
            if (TRACE) void sent.then(r => this.note(`h${i} T${s.tick()} ${me().x},${me().z} ${want} ${at.z} ${JSON.stringify(c)} ${JSON.stringify(r)}`));
            return true;
        };

        /** True while this thug follows. Else the talk goes on: two pages are a refusal, after the third one he follows. */
        const lured = (n: Npc): boolean => {
            const dialog = s.sdk.getDialog() as any;
            if (dialog?.isOpen) {
                if (!dialog.isWaiting) { pages++; void s.direct({ type: 'clickDialogOption', optionIndex: 0, reason: 'SDK' }); }
                return false;
            }
            if (pages > 0) {
                following = pages >= 3 ? n.index : undefined;
                pages = 0; lureAt = -99; lostAt = -1;
                this.note(`h${i} lure ${n.index} ${following === undefined ? 'refused' : 'follows'}`);
            }
            if (following === n.index) {
                if (far(npcTile(n), me()) <= 6) lostAt = -1;
                else if (lostAt < 0) lostAt = s.tick();
                else if (s.tick() - lostAt > 14) { following = undefined; this.note(`h${i} lost ${n.index}`); }
                if (following !== undefined) return true;
            }
            if (s.tick() - lureAt >= 8) { lureAt = s.tick(); this.stats.lures++; click(n, /^lure$/i); }
            return false;
        };

        /** Leader `slot` finds a thug in the street and leads him to the house. */
        const fetch = (slot: 0 | 1): void => {
            const seen = thugsSeen(), other = this.thugs[slot === 0 ? 1 : 0];
            let mine = seen.find(n => n.index === this.thugs[slot]);
            if (!mine) {
                mine = seen.filter(n => n.index !== other && n.index !== this.evict && n.reachable !== false && far(npcTile(n), den.curtain) <= den.reach)
                    .sort((a, b) => far(npcTile(a), me()) - far(npcTile(b), me()))[0];
                this.leading[slot] = false;
                if (!mine) { walk(den.approach[0]!); return; }
                this.thugs[slot] = mine.index;
            }
            // A thug that got lost in the street: the leader opens the curtain and goes after him.
            if (this.leading[slot] && slot === 0 && s.tick() - ledAt > LEAD_TICKS && !inDen(den, npcTile(mine))) { this.leading[0] = false; this.note(`${mine.index} does not come`); }
            if (!this.leading[slot] && inDen(den, me()) && !inDen(den, npcTile(mine))) { this.leaving = true; if (!isShut()) walk(den.away); return; }
            this.leaving = false;
            if (!lured(mine)) { this.leading[slot] = false; stop = 0; return; }
            const at = npcTile(mine);
            if (!this.leading[slot]) {
                const spot = den.approach[stop]!;
                if (far(me(), spot) > 0) { walk(spot); return; }
                if (far(at, me()) > 1) {
                    if (++waited > 5) { waited = 0; stop = stop === 0 ? 1 : 0; }
                    return;
                }
                waited = 0;
                if (++stop < den.approach.length) { walk(den.approach[stop]!); return; }
                stop = 0;
                this.leading[slot] = true; ledAt = s.tick(); this.missed = 0;
                this.note(`h${i} leads ${mine.index}`);
            }
            // The first one walks straight in. The second one waits in front of the shut curtain until the first one sleeps anew.
            if (slot === 0 || this.go) { if (!isShut() || inDen(den, me())) walk(den.deep); return; }
            if (inDen(den, me()) || !isShut()) walk(den.within);
        };
        /** True in the tick of a blow on the first thug, when the second one stands in front of the curtain. */
        const turn = (a: number | undefined, b: Npc | undefined): boolean => a !== undefined && !!b && this.leading[1] && watch.since.get(a) === s.tick() && far(npcTile(b), den.curtain) <= 1;
        const secondLeader = (): Tile => { const p = this.helpers[1]!.sdk.getState()!.player!; return { x: p.worldX, z: p.worldZ }; };

        return () => {
            const state = st();
            if (!state?.player) return;
            const t = s.tick();
            watch.see(t, state.nearbyNpcs ?? []);
            for (const m of (state.gameMessages ?? []).filter((x: any) => (x.observationId ?? 0) > lastMessage).sort((a: any, b: any) => a.observationId - b.observationId)) {
                lastMessage = m.observationId;
                if (/render them unconscious/i.test(m.text)) { this.stats.blows++; if (struck !== undefined) watch.since.set(struck, t); this.note(`h${i} blow on ${struck}`); }
                else if (/only glances off/i.test(m.text)) { this.stats.glances++; if (struck !== undefined) this.angry.set(struck, this.mainTick()); this.note(`h${i} glance on ${struck}`); }
                else if (/will see me/i.test(m.text)) {
                    this.stats.seen++;
                    this.note(`h${i} seen at ${struck}: ${thugsSeen().filter(n => far(npcTile(n), me()) <= 7).map(n => `${n.index}@${npcTile(n).x},${npcTile(n).z}/k${watch.since.get(n.index) ?? '-'}`).join(' ')}`);
                }
                else this.note(`h${i} ${me().x},${me().z}: ${m.text}`);
            }
            // A failed blow costs 4 hitpoints, and the thug then hits up to 7. A bite takes no tick from the next blow.
            if ((state.player.hp ?? 99) < EAT_UNDER) {
                const meal = (state.inventory ?? []).find((x: any) => x?.id === HELPER_FOOD);
                if (meal && s.tick() - ate >= 3) { ate = s.tick(); this.stats.meals++; void s.direct({ type: 'useInventoryItem', slot: meal.slot, optionIndex: 1, reason: 'SDK' }); }
            }
            const seen = thugsSeen();
            if (TRACE && i < 2) {
                const line = `h${i} T${t} at ${me().x},${me().z} thug ${this.thugs[i]} follow=${following} lead=${this.leading[i]} go=${this.go} evict=${this.evict} door=${curtain()?.id}`;
                if (line.replace(/T\d+/, '') !== shown) this.note(line);
                shown = line.replace(/T\d+/, '');
            }
            const inside = (index: number | undefined) => { const n = index === undefined ? undefined : seen.find(x => x.index === index); return !!n && inDen(den, npcTile(n)); };
            const down = (index: number | undefined) => index !== undefined && watch.since.has(index);
            const [a, b] = this.thugs;
            if (i === 2) this.direct(a, b, seen, inside, down);
            // The session that sees the blow first sets the step: the clicks of the curtain and of the leader then run in the next tick.
            if ((i === 1 || i === 2) && this.evict === undefined && !this.go && !inside(b) && turn(a, seen.find(x => x.index === b))) {
                if (inDen(den, secondLeader())) { this.go = true; this.goAt = this.mainTick(); this.note(`open for ${b}`); }
                else if (!this.cross) { this.cross = true; this.note('second leader comes in'); }
            }
            if (i === 2 && pull(den.curtain, this.wanted(a, b, inside))) return;
            // A curtain goes back to its first state after 200 ticks (misc_locs.rs2), and the inner one starts open.
            if (i === 3 && den.inner && inDen(den, me()) && pull(den.inner, 'shut')) return;

            // The second leader takes his own thug out again, the last helper any other one.
            if (this.evict !== undefined && i === (this.evict === b ? 1 : evictor)) {
                const n = seen.find(x => x.index === this.evict);
                if (!n || !inDen(den, npcTile(n)) && far(npcTile(n), den.curtain) >= 2) {
                    this.evict = undefined; this.evicting = false; this.stats.evicted++; this.leading[1] = false;
                    if (i === evictor) following = undefined;
                    return;
                }
                this.evicting = lured(n);
                if (this.evicting) walk(den.away);
                return;
            }
            const next = t + 1;
            // The first one lies behind the curtain and bars the way of the second one: he gets no blow, and his leader takes him deeper.
            const atDoor = seen.find(x => x.index === a && !inside(b) && this.leading[1] && far(npcTile(x), den.within) === 0);
            if (atDoor && this.evict === undefined) {
                this.go = this.cross = false;
                if (i === 0 && watch.due(atDoor.index, next)) { if (barred !== t - 1) following = undefined; barred = t; if (lured(atDoor)) walk(den.deep); }
                if (i !== 1) return;
            }
            const order = [a, b].filter((x): x is number => inside(x) && (x === a || this.go));
            // Each thug has two strikers who stay beside him, because a blow that comes one tick late lets him see the next blow on the other one.
            // Helper 2 takes the one who is due first, and everybody helps with one who is awake.
            const own = i === 2 ? [...order].sort((x, y) => (watch.since.get(x) ?? -99) - (watch.since.get(y) ?? -99))[0] : order.find(x => x === (i % 3 === 0 ? a : b)) ?? order[0];
            const beside = (x: number) => { const n = seen.find(k => k.index === x)!, p = npcTile(n), m = me(); return Math.abs(p.x - m.x) + Math.abs(p.z - m.z) <= 1; };
            const target = [own, ...order.filter(x => x !== own)].find(x => x !== undefined && (x === own || beside(x) || watch.due(x, t)) &&
                (watch.due(x, next) && !this.tooClose(x, order, watch, next) || this.mayWakeEarly(x, this.mainTick() + 1)));
            if (this.evict === undefined) {
                if (i === 0 && !inside(a)) { fetch(0); return; }
                if (i === 1 && !inside(b) && inside(a)) { fetch(1); return; }
            }
            if (i !== 1 || inside(b)) if (!inDen(den, me())) { if (!isShut()) walk(den.deep); else if (i !== 2) pull(den.curtain, 'open'); return; }
            // Nobody in the room to strike: a wait on purpose for the session stand watch.
            if (!order.length) plannedWait(s);
            const n = target === undefined ? undefined : seen.find(x => x.index === target);
            if (!n && own !== undefined && !beside(own)) {
                const p = npcTile(seen.find(x => x.index === own)!);
                const spot = [[0, 1], [0, -1], [1, 0], [-1, 0]].map(([x, z]) => ({ x: p.x + x!, z: p.z + z! })).filter(q => inDen(den, q) && !den.furniture.some(f => far(f, q) === 0))
                    .sort((x, y) => far(x, me()) - far(y, me()))[0];
                if (spot) walk(spot);
            }
            if (n && click(n, /^knock-out$/i)) { struck = target; this.note(`h${i} ${me().x},${me().z} strikes ${target}`); }
        };
    }

    /**
     * True when a blow on `x` in `tick` would come one tick after the one on the other thug. A miss on the first would then leave both
     * awake at once, and each stops the blow on the other. One tick later there is room for a second try on both sides.
     */
    private tooClose(x: number, order: readonly number[], watch: SleepWatch, tick: number): boolean {
        const other = order.find(o => o !== x), k = other === undefined ? undefined : watch.since.get(other);
        return k !== undefined && tick === k + 1;
    }

    /** Which thug has to go out: a third one in the room, or the second one when both are awake and see each other. */
    private direct(a: number | undefined, b: number | undefined, seen: readonly Npc[], inside: (x: number | undefined) => boolean, down: (x: number | undefined) => boolean): void {
        if (this.evict !== undefined) return;
        const extra = seen.find(n => n.index !== a && n.index !== b && inDen(this.den, npcTile(n)));
        if (extra && !inside(a)) { this.thugs[0] = extra.index; this.leading[0] = false; this.note(`${extra.index} is the first`); return; }
        if (extra && !inside(b)) { this.thugs[1] = extra.index; this.leading[1] = false; this.note(`${extra.index} is the second`); return; }
        if (extra) { this.evict = extra.index; this.note(`${extra.index} has to go`); return; }
        this.bothAwake = inside(a) && inside(b) && !down(a) && !down(b) ? this.bothAwake + 1 : 0;
        if (this.bothAwake > 2) { this.bothAwake = 0; this.evict = b; this.go = false; this.cross = false; this.note(`both awake, ${b} has to go`); return; }
        if (inside(b)) { this.go = true; this.cross = false; return; }
        // He did not come in while the first one slept: the curtain shuts again, and the next blow gives the next chance.
        if (this.go && this.mainTick() - this.goAt > 3) {
            this.go = false; this.note(`${b} stayed out`);
            if (++this.missed >= MISSED) { this.missed = 0; this.leading[1] = false; }
        }
    }

    private wanted(a: number | undefined, b: number | undefined, inside: (x: number | undefined) => boolean): 'open' | 'shut' {
        if (this.evict !== undefined) return this.evicting ? 'open' : 'shut';
        if (!inside(a)) return this.leading[0] || this.leaving ? 'open' : 'shut';
        if (inside(b)) return 'shut';
        if (this.leaving) return 'open';
        if (!this.leading[1]) return 'shut';
        if (this.go) return 'open';
        const p = this.helpers[1]?.sdk.getState()?.player;
        if (this.cross && p && inDen(this.den, { x: p.worldX, z: p.worldZ })) this.cross = false;
        return this.cross ? 'open' : 'shut';
    }
}

/** The thief: one pocket each two ticks, always from a thug that still sleeps when the server runs the click. */
export function pickSleepers(s: Session, crew: KnockoutCrew, onPick: (tick: number) => void = () => {}): { watch: SleepWatch; stop: () => void } {
    const watch = new SleepWatch();
    let lastMessage = -1, last = -99, sent = -99, target: number | undefined;
    const off = s.onTick(() => {
        const state = s.sdk.getState() as any;
        if (!state?.player) return;
        const t = s.tick();
        watch.see(t, state.nearbyNpcs ?? []);
        for (const m of (state.gameMessages ?? []).filter((x: any) => (x.observationId ?? 0) > lastMessage).sort((a: any, b: any) => a.observationId - b.observationId)) {
            lastMessage = m.observationId;
            if (/^you attempt to pick/i.test(m.text)) { last = t; crew.stats.picks++; onPick(t); }
            else if (/been stunned|you fail to pick/i.test(m.text)) { crew.stats.stuns++; crew.note(`thief: ${m.text}`); }
        }
        const me = { x: state.player.worldX, z: state.player.worldZ };
        const near = (state.nearbyNpcs as Npc[]).filter(n => crew.thugs.includes(n.index));
        if (near.some(n => inDen(crew.den, npcTile(n)))) crew.note(`thief ${me.x},${me.z} last=${last} sent=${sent}:${target} ${near.map(n => `${n.index}@${npcTile(n).x},${npcTile(n).z}/${n.animId}/k${watch.since.get(n.index) ?? '-'}`).join(' ')}`);
        if (t < last + 1 || (sent > last && t < sent + 2)) return;
        const open = near.filter(n => watch.safe(n.index, t + 1) && !crew.mayWakeEarly(n.index, t + 1))
            .sort((x, y) => far(npcTile(x), me) - far(npcTile(y), me) || watch.since.get(y.index)! - watch.since.get(x.index)!)[0];
        const op = open?.optionsWithIndex.find(o => /^pickpocket$/i.test(o.text));
        if (!open || !op) return;
        sent = t; target = open.index;
        void s.direct({ type: 'interactNpc', npcIndex: open.index, optionIndex: op.opIndex, reason: 'SDK' });
    });
    return { watch, stop: off };
}

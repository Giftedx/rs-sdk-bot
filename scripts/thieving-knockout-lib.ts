// Pickpockets on knocked-out Menaphite Thugs: helpers with a blackjack keep two thugs asleep in a closed house of
// Pollnivneach, and the thief empties their pockets (skill_thieving/scripts/pickpocketing/blackjack.rs2).
// - The sleep is a variable of the npc, so the blow of a helper serves the thief. A pocket of a sleeper never fails and takes 2 ticks.
// - A sleep that starts in tick k ends in the npc turn of tick k+5. A blow in the player turn of k+5 starts the next one, so the
//   thug does not get up. The pockets of ticks k+1 to k+4 are safe.
// - Another awake thug within five tiles with a line of sight stops the blow. One that sleeps does not. The curtains and the
//   walls of the house stop the sight, and they keep the two thugs beside each other.
import type { Session } from '../packages/core/src/bot';

export const SLEEP_TICKS = 5;
const ANIM_ASLEEP = 838;
const CURTAIN_SHUT = 1528, CURTAIN_OPEN = 1529;
export const BLACKJACK_OAK = 4599, BLACKJACK_WILLOW = 4600;

export type Tile = { x: number; z: number };
/** A room with one curtain to the street and maybe one to a back room (`inner`). `within` is the tile behind the curtain, `outside` the tile in front of it. */
export interface Den { npc: RegExp; min: Tile; max: Tile; curtain: Tile; inner?: Tile; within: Tile; outside: Tile; stage: Tile; deep: Tile; reach: number }
export const MENAPHITE_DEN: Den = {
    npc: /^menaphite thug$/i,
    min: { x: 3348, z: 2953 }, max: { x: 3351, z: 2956 },
    curtain: { x: 3350, z: 2957 }, inner: { x: 3350, z: 2952 }, within: { x: 3350, z: 2956 }, outside: { x: 3350, z: 2957 },
    stage: { x: 3350, z: 2961 }, deep: { x: 3350, z: 2953 }, reach: 16,
};

type Npc = { index: number; name: string; x: number; z: number; tileX?: number; tileZ?: number; distance: number; animId: number; reachable?: boolean; optionsWithIndex: { text: string; opIndex: number }[] };
export const npcTile = (n: Pick<Npc, 'x' | 'z' | 'tileX' | 'tileZ'>): Tile => ({ x: n.tileX ?? n.x, z: n.tileZ ?? n.z });
export const inDen = (den: Den, t: Tile): boolean => t.x >= den.min.x && t.x <= den.max.x && t.z >= den.min.z && t.z <= den.max.z;
const far = (a: Tile, b: Tile) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));

/**
 * The start tick of each sleep, from what one session sees. A sleeper that is still down five ticks after its start got a new
 * blow in that tick: without one it stands up (npc_come_to plays another animation).
 */
export class SleepWatch {
    readonly since = new Map<number, number>();
    see(tick: number, npcs: readonly { index: number; animId: number }[]): void {
        const down = new Set<number>();
        for (const n of npcs) {
            if (n.animId !== ANIM_ASLEEP) continue;
            down.add(n.index);
            const k = this.since.get(n.index);
            if (k === undefined || tick >= k + SLEEP_TICKS) this.since.set(n.index, tick);
        }
        for (const index of [...this.since.keys()]) if (!down.has(index)) this.since.delete(index);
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

/** KNOCKOUT_TRACE=1 prints each change of what a helper sees. */
const TRACE = process.env.KNOCKOUT_TRACE === '1' || process.argv.includes('KNOCKOUT_TRACE=1');
const RETALIATE_FROM = 8, RETALIATE_TO = 12;

export interface KnockoutStats { blows: number; glances: number; seen: number; lures: number; resets: number; picks: number; stuns: number; log: string[] }

/** The helpers: the first two lure a thug each, the third moves the curtain, and all of them strike. */
export class KnockoutCrew {
    readonly stats: KnockoutStats = { blows: 0, glances: 0, seen: 0, lures: 0, resets: 0, picks: 0, stuns: 0, log: [] };
    /** The two thugs, by npc index. The second comes in while the first sleeps. */
    readonly thugs: [number | undefined, number | undefined] = [undefined, undefined];
    /** Main ticks in which a thug can wake early: ~npc_retaliate(8) of a failed blow. */
    private readonly angry = new Map<number, number>();
    private curtainWanted: 'open' | 'shut' = 'open';
    private entering = false;
    private go = false;
    private closed = false;
    private readonly offs: (() => void)[] = [];
    private bothAwake = 0;

    constructor(readonly den: Den, readonly helpers: readonly Session[], private readonly mainTick: () => number) {}

    start(): void {
        this.helpers.forEach((s, i) => {
            const step = this.helper(s, i);
            let failed = false;
            this.offs.push(s.onTick(() => {
                if (this.closed) return;
                try { step(); } catch (e) { if (!failed) this.note(`h${i} error ${String((e as Error)?.stack ?? e)}`); failed = true; }
            }));
        });
    }
    stop(): void { this.closed = true; for (const off of this.offs) off(); }

    note(text: string): void { const line = `KO t=${this.mainTick()} ${text}`; this.stats.log.push(line); console.log(line); }
    ready(watch: SleepWatch): boolean { const [a, b] = this.thugs; return a !== undefined && b !== undefined && watch.since.has(a) && watch.since.has(b); }
    mayWakeEarly(index: number, mainTick: number): boolean {
        const f = this.angry.get(index);
        return f !== undefined && mainTick >= f + RETALIATE_FROM && mainTick <= f + RETALIATE_TO;
    }

    private readonly last: string[] = [];
    private trace(i: number, state: any, pair: (number | undefined)[], watch: SleepWatch, following: number | undefined): void {
        const p = state.player, near = (state.nearbyNpcs as Npc[]).filter(n => this.den.npc.test(n.name));
        const thug = (x: number | undefined) => { const n = near.find(q => q.index === x); return n ? `${x}@${npcTile(n).x},${npcTile(n).z}${watch.since.has(n.index) ? 'z' : ''}` : String(x); };
        const closest = near.sort((a, b) => a.distance - b.distance)[0];
        const door = (state.nearbyLocs ?? []).find((l: any) => l.x === this.den.curtain.x && l.z === this.den.curtain.z && /curtain/i.test(l.name))?.id;
        const line = `h${i} at=${p.worldX},${p.worldZ} a=${thug(pair[0])} b=${thug(pair[1])} follow=${following} go=${this.go} want=${this.curtainWanted} door=${door} talk=${JSON.stringify(state.dialog ? { o: state.dialog.isOpen, w: state.dialog.isWaiting, t: String(state.dialog.text ?? '').slice(0, 80), n: state.dialog.options?.length } : null)} lures=${this.stats.lures} near=${near.length}:${closest ? `${closest.index}@${npcTile(closest).x},${npcTile(closest).z} r=${closest.reachable} ${closest.optionsWithIndex.map(o => o.text).join('/')}` : ''}`;
        const key = line.replace(/ near=.*/, '');
        if (this.last[i] === key) return;
        this.last[i] = key;
        if (this.stats.log.length < 400) this.note(line);
    }

    private helper(s: Session, i: number): () => void {
        const { den } = this;
        const watch = new SleepWatch();
        let lastMessage = -1, struck: number | undefined, following: number | undefined, lureAt = -99, pages = 0, leading = false, stagedAt = -1, moved = -99;
        const st = () => s.sdk.getState() as any;
        const thugsSeen = (): Npc[] => (st()?.nearbyNpcs ?? []).filter((n: Npc) => den.npc.test(n.name));
        const me = (): Tile => ({ x: st().player.worldX, z: st().player.worldZ });
        const click = (n: Npc, op: RegExp): boolean => {
            const o = n.optionsWithIndex.find(p => op.test(p.text));
            if (!o) return false;
            const sent = s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: o.opIndex, reason: 'SDK' });
            if (TRACE && this.stats.log.length < 400) void sent.then(r => { if (!(r as any)?.success || this.stats.lures < 3 && /lure/i.test(o.text)) this.note(`h${i} ${o.text} ${n.index} ${JSON.stringify(r)}`); });
            return true;
        };
        const walk = (t: Tile): void => {
            if (far(me(), t) === 0 || s.tick() - moved < 2) return;
            moved = s.tick();
            void s.direct({ type: 'walkTo', x: t.x, z: t.z, running: true, reason: 'SDK' });
        };
        const curtain = (at: Tile = den.curtain) => (st()?.nearbyLocs ?? []).find((l: any) => l.x === at.x && l.z === at.z && (l.id === CURTAIN_SHUT || l.id === CURTAIN_OPEN));
        const pull = (at: Tile, want: 'open' | 'shut'): boolean => {
            const c = curtain(at), op = c?.optionsWithIndex.find((o: any) => /open|close/i.test(o.text));
            if (!op || (c.id === CURTAIN_SHUT) === (want === 'shut')) return false;
            void s.direct({ type: 'interactLoc', x: c.x, z: c.z, locId: c.id, optionIndex: op.opIndex, reason: 'SDK' });
            return true;
        };
        const isShut = () => curtain()?.id === CURTAIN_SHUT;

        const strike = (index: number): boolean => {
            const n = thugsSeen().find(t => t.index === index);
            if (!n || !click(n, /^knock-out$/i)) return false;
            struck = index;
            return true;
        };

        const lure = (slot: 0 | 1): void => {
            const seen = thugsSeen();
            const dialog = s.sdk.getDialog() as any;
            if (dialog?.isOpen) {
                if (!dialog.isWaiting) { pages++; void s.direct({ type: 'clickDialogOption', optionIndex: 0, reason: 'SDK' }); }
                return;
            }
            // Two pages are a refusal ("Go away! I'm busy."). After the third one he follows.
            if (pages > 0) {
                if (pages >= 3) { following = this.thugs[slot]; stagedAt = -1; } else following = undefined;
                pages = 0; lureAt = -99;
            }
            const mine = this.thugs[slot] === undefined ? undefined : seen.find(n => n.index === this.thugs[slot]);
            if (following === undefined || !mine) {
                const other = this.thugs[slot === 0 ? 1 : 0];
                const pick = mine ?? seen.filter(n => n.index !== other && n.reachable !== false && far(npcTile(n), den.curtain) <= den.reach)
                    .sort((a, b) => Number(inDen(den, npcTile(b))) - Number(inDen(den, npcTile(a))) || far(npcTile(a), den.curtain) - far(npcTile(b), den.curtain))[0];
                if (!pick) { walk(den.stage); return; }
                if (slot === 0 && inDen(den, npcTile(pick))) { this.thugs[0] = pick.index; following = pick.index; return; }
                if (s.tick() - lureAt < 6) return;
                lureAt = s.tick();
                this.thugs[slot] = pick.index;
                this.stats.lures++;
                following = undefined;
                click(pick, /^lure$/i);
                return;
            }
            // He follows. To the tile in front of the house first, so that he comes to the curtain in a straight line.
            const at = npcTile(mine);
            if (far(at, me()) > 5) { if (stagedAt < 0) stagedAt = s.tick(); if (s.tick() - stagedAt > 14) { this.note(`h${i} lost thug ${mine.index} at ${at.x},${at.z}`); following = undefined; leading = false; this.entering = false; stagedAt = -1; return; } }
            else stagedAt = -1;
            if (slot === 0) {
                this.curtainWanted = inDen(den, at) ? 'shut' : 'open';
                if (inDen(den, at)) return;
                if (leading || inDen(den, me())) { walk(den.deep); return; }
                if (far(me(), den.stage) > 0) { walk(den.stage); return; }
                if (far(at, me()) <= 1) { leading = true; walk(den.deep); }
                return;
            }
            if (this.go) { walk(den.deep); return; }
            if (inDen(den, me()) && !inDen(den, at)) { this.curtainWanted = 'shut'; this.entering = false; if (far(me(), den.within) > 0) walk(den.within); return; }
            if (this.entering) { if (!isShut()) walk(den.within); return; }
            if (far(me(), den.stage) > 0) { walk(den.stage); return; }
            if (far(at, me()) <= 1) { this.entering = true; this.curtainWanted = 'open'; }
        };

        return () => {
            const state = st();
            if (!state?.player) return;
            const t = s.tick();
            watch.see(t, state.nearbyNpcs ?? []);
            for (const m of (state.gameMessages ?? []).filter((x: any) => (x.observationId ?? 0) > lastMessage).sort((a: any, b: any) => a.observationId - b.observationId)) {
                lastMessage = m.observationId;
                if (/render them unconscious/i.test(m.text)) { this.stats.blows++; if (this.stats.blows <= 6) this.note(`h${i} blow on ${struck}`); }
                else if (/only glances off/i.test(m.text)) { this.stats.glances++; if (struck !== undefined) this.angry.set(struck, this.mainTick()); this.note(`h${i} glance on ${struck}`); }
                else if (/will see me/i.test(m.text)) this.stats.seen++;
            }
            const [a, b] = this.thugs;
            const seen = thugsSeen();
            const inside = (index: number | undefined) => { const n = index === undefined ? undefined : seen.find(x => x.index === index); return !!n && inDen(den, npcTile(n)); };
            const aDown = a !== undefined && watch.since.has(a), bDown = b !== undefined && watch.since.has(b);

            if (i === 1 && !this.go && inside(b)) { this.go = true; this.note(`${b} came in early`); }
            // The second thug comes in right after a blow on the first one.
            if (i === 1 && !this.go && !bDown && a !== undefined && b !== undefined && following === b && watch.since.get(a) === t && isShut()) {
                const n = seen.find(x => x.index === b);
                if (n && far(npcTile(n), den.outside) <= 1) { this.go = true; this.curtainWanted = 'open'; this.note(`open for ${b}`); }
            }
            if (i === 2) {
                if (this.go && inside(b)) this.curtainWanted = 'shut';
                if (bDown && aDown) this.curtainWanted = 'shut';
                if (pull(den.curtain, this.curtainWanted)) return;
                // Both awake in sight of each other: no blow can land. The second one goes out again.
                this.bothAwake = this.go && !aDown && !bDown ? this.bothAwake + 1 : 0;
                if (this.bothAwake > 6) { this.bothAwake = 0; this.go = false; this.entering = false; this.curtainWanted = 'open'; this.stats.resets++; this.note('both awake, start again'); }
            }
            const order = [a, b].filter((x): x is number => x !== undefined && inside(x) && (x === a || this.go));
            // A curtain goes back to its first state after 200 ticks (misc_locs.rs2), and the inner one starts open.
            if (i === 3 && den.inner && inDen(den, me()) && pull(den.inner, 'shut')) return;
            if (TRACE) this.trace(i, state, [a, b], watch, following);
            const next = t + 1;
            const target = order.find(x => watch.due(x, next)) ?? order.find(x => this.mayWakeEarly(x, this.mainTick() + 1));
            if (i === 0 && (a === undefined || !inside(a))) { lure(0); return; }
            if (i === 1 && !this.go && aDown) { lure(1); return; }
            if (i === 1 && this.go && !bDown && !inside(b)) { lure(1); return; }
            if (target !== undefined && inDen(den, me())) { strike(target); return; }
            if (i !== 1 && !inDen(den, me())) walk(den.deep);
        };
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
            else if (/been stunned|you fail to pick/i.test(m.text)) { crew.stats.stuns++; crew.note(`thief: ${m.text} (${target} since ${target === undefined ? '-' : watch.since.get(target)})`); }
        }
        if (t < last + 1 || (sent > last && t < sent + 2)) return;
        const me = { x: state.player.worldX, z: state.player.worldZ };
        const open = (state.nearbyNpcs as Npc[]).filter(n => crew.thugs.includes(n.index) && watch.safe(n.index, t + 1) && !crew.mayWakeEarly(n.index, t + 1))
            .sort((x, y) => far(npcTile(x), me) - far(npcTile(y), me) || watch.since.get(y.index)! - watch.since.get(x.index)!)[0];
        const op = open?.optionsWithIndex.find(o => /^pickpocket$/i.test(o.text));
        if (!open || !op) return;
        sent = t; target = open.index;
        void s.direct({ type: 'interactNpc', npcIndex: open.index, optionIndex: op.opIndex, reason: 'SDK' });
    });
    return { watch, stop: off };
}

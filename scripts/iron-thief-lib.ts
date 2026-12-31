// A thief who works alone: he picks the pockets of people who are awake, and later he leads one thug or bandit into a closed house of
// Pollnivneach, knocks him out himself and empties his pockets (skill_thieving/scripts/pickpocketing/blackjack.rs2).
// - A blow in tick k ends in the npc turn of tick k+5, before the player turn. Pockets run in k+1 and k+3, and the next blow in k+5.
// - After a failed pick or a failed blow the account logs out and in again: the board adds 6 ticks, and the stun would take 8.
// - An awake one of the same gang within five tiles with a line of sight stops the blow, so the house holds one and its curtain is shut.
import type { Session } from '../packages/core/src/bot';
import { waitTicks } from '../packages/core/src/ticks';
import { SLEEP_TICKS, inDen, npcTile, type Den, type Tile } from './thieving-knockout-lib';

const CURTAIN_SHUT = 1528, CURTAIN_OPEN = 1529;
const LURE_PAGES = 3;
const TRACE = process.argv.includes('THIEF_TRACE=1');

type Npc = { index: number; name: string; x: number; z: number; tileX?: number; tileZ?: number; distance: number; animId: number; combatLevel: number; reachable?: boolean; optionsWithIndex: { text: string; opIndex: number }[] };
const far = (a: Tile, b: Tile) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));

export interface ThiefOwner {
    session(): Session;
    /** Logs out and in again, and gives the new session. */
    relog(): Promise<Session>;
    /** Throws when the run has to stop. */
    check(): void;
    level(): number;
}
export interface ThiefStats { picks: number; fails: number; blows: number; glances: number; seen: number; lures: number; combat: number; busy: number }
export const thiefStats = (): ThiefStats => ({ picks: 0, fails: 0, blows: 0, glances: 0, seen: 0, lures: 0, combat: 0, busy: 0 });

/** The new game messages of a session, once each and in order. */
export class Messages {
    private last: number;
    constructor(private readonly s: Session) {
        this.last = Math.max(-1, ...(s.sdk.getState()?.gameMessages ?? []).map((m: any) => m.observationId ?? 0));
    }
    take(): string[] {
        const fresh = ((this.s.sdk.getState()?.gameMessages ?? []) as any[]).filter(m => (m.observationId ?? 0) > this.last).sort((a, b) => a.observationId - b.observationId);
        if (fresh.length) this.last = fresh.at(-1).observationId;
        return fresh.map(m => String(m.text));
    }
}

const people = (s: Session, name: RegExp): Npc[] => ((s.sdk.getState()?.nearbyNpcs ?? []) as unknown as Npc[]).filter(n => name.test(n.name)).sort((a, b) => a.distance - b.distance);
const click = (s: Session, n: Npc, op: RegExp): boolean => {
    const o = n.optionsWithIndex.find(x => op.test(x.text));
    if (o) void s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: o.opIndex, reason: 'SDK' });
    return !!o;
};

/** Picks the pockets of people who are awake until `done`. A failed pick costs a relog, and no hitpoints. */
export async function pickAwake(owner: ThiefOwner, name: RegExp, done: () => boolean, stats: ThiefStats): Promise<void> {
    let s = owner.session(), log = new Messages(s), sent = -99, target = -1, wait = 0;
    while (!done()) {
        owner.check();
        const t = s.tick(), msgs = log.take();
        if (msgs.some(m => /you fail to pick|been stunned/i.test(m))) {
            stats.fails++;
            s = await owner.relog(); log = new Messages(s); sent = -99;
            continue;
        }
        const picked = msgs.some(m => /^you pick the/i.test(m));
        if (picked) stats.picks++;
        const near = people(s, name).filter(n => n.reachable !== false);
        const npc = near.find(n => n.index === target && n.distance <= 1) ?? near[0];
        if (!npc) stats.busy++;
        else if (picked || t - sent >= wait || npc.index !== target) {
            if (click(s, npc, /^pickpocket$/i)) { sent = t; target = npc.index; wait = npc.distance <= 1 ? 2 : Math.max(3, Math.ceil(npc.distance / 2) + 1); }
        }
        await waitTicks(s, 1);
    }
}

/** Knocks out one of the gang alone in a closed house and picks his pockets until `done`. */
export async function knockOutAlone(owner: ThiefOwner, den: Den, done: () => boolean, stats: ThiefStats): Promise<void> {
    let s = owner.session(), log = new Messages(s);
    let blowAt = -99, struckAt = -99, moved = -99, pulled = -99, following: number | undefined, lureAt = -99, pages = 0, stop = 0, stopSince = 0, lines = 0;
    const note = (text: string) => { if (TRACE && lines++ < 3000) console.log(`THIEF t=${s.tick()} ${text}`); };
    const reset = () => { log = new Messages(s); blowAt = struckAt = moved = pulled = lureAt = -99; following = undefined; pages = 0; stop = 0; };
    const st = () => s.sdk.getState() as any;
    const me = (): Tile => ({ x: st().player.worldX, z: st().player.worldZ });
    const curtain = (t: Tile) => (st()?.nearbyLocs ?? []).find((l: any) => l.x === t.x && l.z === t.z && (l.id === CURTAIN_SHUT || l.id === CURTAIN_OPEN));
    const isOpen = (t: Tile = den.curtain) => curtain(t)?.id === CURTAIN_OPEN;
    /** True when a click went out, or one is on its way. */
    const pull = (t: Tile, want: 'open' | 'shut'): boolean => {
        const c = curtain(t), op = c?.optionsWithIndex.find((o: any) => /open|close/i.test(o.text));
        if (!op || (c.id === CURTAIN_SHUT) === (want === 'shut')) return false;
        if (s.tick() - pulled >= 3) { pulled = s.tick(); void s.direct({ type: 'interactLoc', x: c.x, z: c.z, locId: c.id, optionIndex: op.opIndex, reason: 'SDK' }); }
        return true;
    };
    const walk = (t: Tile): void => {
        if (far(me(), t) === 0 || s.tick() - moved < 2) return;
        moved = s.tick();
        void s.direct({ type: 'walkTo', x: t.x, z: t.z, running: true, reason: 'SDK' });
    };
    const useful = (n: Npc) => owner.level() >= (den.pocketLevel[n.combatLevel] ?? 1);

    /** True while this one follows. Else the talk goes on. */
    const lured = (n: Npc): boolean => {
        const dialog = s.sdk.getDialog() as any;
        if (dialog?.isOpen) {
            if (!dialog.isWaiting) { pages++; void s.direct({ type: 'clickDialogOption', optionIndex: 0, reason: 'SDK' }); }
            return false;
        }
        if (pages > 0) {
            following = pages >= LURE_PAGES ? n.index : undefined;
            note(`lure ${n.index} pages=${pages} ${following === undefined ? 'refused' : 'follows'}`);
            pages = 0; lureAt = -99; stop = 0; stopSince = s.tick();
        }
        if (following === n.index) {
            if (far(npcTile(n), me()) <= 7) return true;
            following = undefined; note(`lost ${n.index}`);
        }
        if (s.tick() - lureAt >= 8) { lureAt = s.tick(); stats.lures++; click(s, n, /^lure$/i); }
        return false;
    };

    while (!done()) {
        owner.check();
        const t = s.tick(), here = me(), gang = people(s, den.npc);
        let relog = false;
        for (const m of log.take()) {
            if (/render them unconscious/i.test(m)) { stats.blows++; blowAt = t; following = undefined; }
            else if (/only glances off/i.test(m)) { stats.glances++; relog = true; }
            else if (/will see me/i.test(m)) { stats.seen++; struckAt = -99; note('seen'); }
            else if (/during combat/i.test(m)) { stats.combat++; relog = true; }
            else if (/^you pick the/i.test(m)) stats.picks++;
        }
        if (relog) { note('relog'); s = await owner.relog(); reset(); continue; }
        const inside = gang.filter(n => inDen(den, npcTile(n)));
        const phase = t - blowAt;
        if (TRACE && phase > SLEEP_TICKS) note(`at ${here.x},${here.z} inside=${inside.map(n => `${n.index}@${npcTile(n).x},${npcTile(n).z}`)} follows=${following} open=${isOpen()} stop=${stop} gang=${gang.length}`);
        step: {
            const mine = inside.length === 1 ? inside[0]! : undefined;
            if (mine && inDen(den, here)) {
                if (phase >= 0 && phase < SLEEP_TICKS - 1) {
                    // Asleep: pockets in the ticks after the blow, and the curtain in the place of one of them.
                    if (phase % 2 !== 0) break step;
                    if (isOpen() && pull(den.curtain, 'shut')) break step;
                    click(s, mine, /^pickpocket$/i);
                    break step;
                }
                if (isOpen() && pull(den.curtain, 'shut')) break step;
                if (den.inner && isOpen(den.inner) && phase > SLEEP_TICKS + 2 && pull(den.inner, 'shut')) break step;
                if (phase === SLEEP_TICKS - 1 || t - struckAt >= 2) { struckAt = t; click(s, mine, /^knock-out$/i); }
                break step;
            }
            stats.busy++;
            if (inside.length === 1) {
                // One waits in the house already: in, and the curtain shut behind.
                if (following !== undefined && following !== inside[0]!.index) { note('leaves a follower'); s = await owner.relog(); reset(); continue; }
                if (!isOpen()) { if (far(here, den.curtain) > 2) walk(den.approach[1]!); else pull(den.curtain, 'open'); }
                else walk(den.within);
                break step;
            }
            if (inside.length > 1) {
                // Two of them see each other. One follows out, and the relog in the street leaves him there.
                const guest = inside.find(n => n.index === following) ?? inside[0]!;
                if (!isOpen()) { if (far(here, den.curtain) > 2 && !inDen(den, here)) walk(den.approach[1]!); else pull(den.curtain, 'open'); break step; }
                if (lured(guest)) walk(den.away);
                break step;
            }
            // Nobody inside: lead one in from the street, corner by corner.
            const n = gang.find(x => x.index === following) ?? gang.find(x => useful(x) && x.reachable !== false && far(npcTile(x), den.curtain) <= den.reach);
            if (!n) { if (inDen(den, here) && !isOpen()) pull(den.curtain, 'open'); else walk(den.approach[0]!); break step; }
            if (n.reachable === false && inDen(den, here) && !isOpen()) { pull(den.curtain, 'open'); break step; }
            if (!lured(n)) break step;
            if (inDen(den, here)) { if (far(here, den.deep[0]) > 0) walk(den.deep[0]); if (t - stopSince > 12) { following = undefined; walk(den.approach[0]!); } break step; }
            const spot = den.approach[stop]!;
            if (far(here, spot) > 0) { walk(spot); break step; }
            if (!isOpen()) { pull(den.curtain, 'open'); break step; }
            if (far(npcTile(n), here) > 1) { if (t - stopSince > 8) { stopSince = t; stop = stop === 0 ? 1 : 0; } break step; }
            stopSince = t;
            if (++stop < den.approach.length) walk(den.approach[stop]!);
            else { stop = 0; walk(den.deep[0]); }
        }
        await waitTicks(s, 1);
    }
}

// Practice-only: the attacks of other players on a live account, played again on the practice account (live-crowd.ts,
// SIM_LIVE_CROWD=1). tools/live-stages.ts cuts them from the live tick records: the steps of the attackers beside our
// account, each hit and each spell that held it. cut-row.ts arms the attacks of a stage before its first entry
// (POST /attack/<account> of save-endpoint.ts). The attackers walk into view first, so an account that sees them in time
// can leave, and one that eats well can live.

/** The combat level, then for each step: the tick, and the tile from our account. A tile of GONE ends the view of the player. */
export type Attacker = readonly number[];
export const GONE = 99;
export interface Attack {
    /** The logged-in tick of the stage at which it starts, and the live tile of our account there. */
    readonly at: number; readonly x: number; readonly z: number; readonly l: number;
    /** Ticks. */
    readonly n: number;
    readonly p: readonly Attacker[];
    /** Tick and damage. */
    readonly hits: readonly (readonly [number, number])[];
    /** Tick and length of each hold. */
    readonly holds: readonly (readonly [number, number])[];
}

/** Players attack only here. */
export const inWilderness = (z: number): boolean => z >= 3520 && z < 3968;
/** An attack waits until our account is this near to the live place, and ends when the account is farther away. */
export const ATTACK_REACH = 48;
/** A death shows this many ticks after the last hit. */
const LAST_HIT = 8;
/** More tiles than this in one tick are a teleport: the attackers lose the account. */
const TELEPORT = 8;

export interface Target { readonly username: string; readonly playtime: number; readonly x: number; readonly z: number; readonly level: number; readonly hp: number }
export interface AttackWorld {
    show(player: number, combat: number, x: number, z: number, level: number): void;
    move(player: number, x: number, z: number): void;
    hide(player: number): void;
    hit(account: string, damage: number, player: number): void;
    hold(account: string, ticks: number): void;
}
export type AttackEnd = 'killed' | 'escaped' | 'survived';
export interface AttackRun { at: number; hits: number; ticks: number; end: AttackEnd | null }
interface Armed { attack: Attack; clock: number }

const armed = new Map<string, Armed[]>(), told = new Map<string, AttackRun[]>();
/** `clock` is the played time of the account at the start of the stage. A new list replaces the old one. */
export function armAttacks(account: string, clock: number, attacks: readonly Attack[]): void {
    if (!Number.isSafeInteger(clock) || clock < 0 || !Array.isArray(attacks)) throw Error('invalid attacks');
    armed.set(account.toLowerCase(), attacks.map(attack => ({ attack, clock: clock + attack.at })));
    told.set(account.toLowerCase(), []);
}
/** The attacks that began, for the entry loop of cut-row.ts. */
export const attackRuns = (account: string): AttackRun[] => told.get(account.toLowerCase()) ?? [];

/** The first number of the attackers. The recorded crowd counts from 1. */
const FIRST = 99_000;
/** One call for each world tick, with every account in the world. */
export function attackTicks(world: AttackWorld) {
    interface Play extends Armed { account: string; t: number; run: AttackRun; shown: Set<number>; from: { x: number; z: number } }
    let plays: Play[] = [], people = FIRST;
    const at = new WeakMap<Attack, number>();
    const off = (a: Attack, p: Target) => p.level !== a.l || !inWilderness(p.z) || Math.max(Math.abs(p.x - a.x), Math.abs(p.z - a.z)) > ATTACK_REACH;
    const close = (play: Play, end: AttackEnd) => { for (const id of play.shown) world.hide(id); play.run.end = end; };
    return (accounts: readonly Target[]): void => {
        for (const p of accounts) {
            const next = armed.get(p.username.toLowerCase())?.[0];
            if (!next || p.playtime < next.clock || p.hp <= 0 || off(next.attack, p) || plays.some(play => play.account === p.username)) continue;
            armed.get(p.username.toLowerCase())!.shift();
            const run: AttackRun = { at: p.playtime - next.clock + next.attack.at, hits: 0, ticks: 0, end: null };
            told.get(p.username.toLowerCase())!.push(run);
            at.set(next.attack, people);
            people += next.attack.p.length;
            plays.push({ ...next, account: p.username, t: 0, run, shown: new Set(), from: { x: p.x, z: p.z } });
        }
        plays = plays.filter(play => {
            const { attack, t } = play, p = accounts.find(a => a.username === play.account);
            if (p && p.hp <= 0) { close(play, 'killed'); return false; }
            if (!p || off(attack, p) || Math.max(Math.abs(p.x - play.from.x), Math.abs(p.z - play.from.z)) > TELEPORT) { close(play, 'escaped'); return false; }
            if (t > attack.n + LAST_HIT) { close(play, 'survived'); return false; }
            play.from = { x: p.x, z: p.z };
            attack.p.forEach(([combat, ...steps], i) => {
                let now = -1;
                for (let s = 0; s < steps.length && steps[s]! <= t; s += 3) now = s;
                if (now < 0) return;
                const id = at.get(attack)! + i, dx = steps[now + 1]!, dz = steps[now + 2]!;
                if (dx === GONE) { if (play.shown.delete(id)) world.hide(id); }
                else if (play.shown.has(id)) world.move(id, p.x + dx, p.z + dz);
                else { play.shown.add(id); world.show(id, combat!, p.x + dx, p.z + dz, p.level); }
            });
            for (const [tick, ticks] of attack.holds) if (tick === t) world.hold(play.account, ticks);
            for (const [tick, damage] of attack.hits) if (tick === t) {
                play.run.hits++;
                world.hit(play.account, damage, [...play.shown][0] ?? at.get(attack)!);
            }
            play.run.ticks = ++play.t;
            return true;
        });
    };
}

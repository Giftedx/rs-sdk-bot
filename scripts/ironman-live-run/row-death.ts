// What a row does after a death in one of its steps. The first death of a row entry logs the account out, and the row goes on:
// a quest step with a try left plays again (plan-stages.ts questsAgain), and for each other step the row starts again from its
// first step, as a new entry does. So the account, its bank, the coins and the kit are read again, and each step decides on them.
// The second death of the entry ends the row, and a repair mark starts it again (core/src/ironman-accounts.ts FAILED_STAGE_KINDS).
import { atRespawn, namesDeath, type DeathRecord } from '../../packages/core/src/bot';
import { inWilderness } from '../../packages/core/src/danger';
import { RESOURCE_SITES, type ResourceSite, type SiteBox } from '../../packages/core/src/site-census';
import { yardHunterError } from '../../packages/workers/src/gather/bone-yard';
import { wildHunterError } from '../../packages/workers/src/quest/legends-prep';

/** True for a result that names a death, and false for the readings `died=false` and `"died":false`. */
export const isDeath = namesDeath;
/** True when a failed step died. The mining and Slayer workers name no death ("mining health or life changed", "Slayer hunt
 *  stopped"), so the record of the login counts too: `before` is the one that it held at the start of the step.
 *  A step can also end well (`ok`) after a death: the shop had sold the goods already. The death still ends the login
 *  (`ending`, core bot deathRecoveryOf), and its stop limit cuts the next step off 1,000 ticks later. */
export const stepDied = (result: string, login: { record?: DeathRecord; before?: DeathRecord; dead?: boolean; ok?: boolean; ending?: boolean }): boolean =>
    login.ok ? !!login.ending : isDeath(result) || !!login.dead || (!!login.record && login.record !== login.before);

/** What follows the death of a step: the row from its first step, the next step on a new login, or the rule of the step for its failure.
 *  A step that ended well has no failure and no second try, but its goods can be lost, so the row looks at each step again. */
export const afterStepDeath = (o: { cut: boolean; ok: boolean; meal: boolean; failure: 'again' | 'on' | 'stop' }): 'row' | 'login' | 'step' =>
    o.cut ? !o.meal && (o.ok || o.failure === 'stop') ? 'row' : 'step' : o.ok ? 'login' : 'step';

/** What a row knows of a death. The death of a step in a child process has no goods, and combat level 0. */
export type RowDeathRecord = Omit<DeathRecord, 'held'> & { readonly held?: DeathRecord['held']; readonly seen?: 'at login' };
/** The record of a step in a child process, from the line that retry-safe-stop.ts hands on. */
export function recordOfLine(line: string): RowDeathRecord | undefined {
    const m = /^RETRY_SAFE_STOP_DEATH at=(\d+),(\d+),(\d) .*?\bby=(.*?) taken=/.exec(line);
    return m ? { tick: 0, at: { x: +m[1]!, z: +m[2]!, level: +m[3]! }, by: m[4]!, combat: 0 } : undefined;
}

/** An account at the end of a login, or at the start of the next one. `carried` is the pack and the worn items, by item id. */
export interface LastSeen {
    readonly at: { readonly x: number; readonly z: number; readonly level: number };
    readonly hp: { readonly now: number; readonly max: number };
    /** 0 when the source does not have it. */
    readonly combat: number;
    readonly carried: ReadonlyMap<number, number>;
}
/** A death leaves at most three goods, and one more with Protect Item, each a single one of its stack (server death.rs2). */
const KEPT = 4;
/** The runes of one Lumbridge teleport: air, earth and law. */
const TELEPORT_RUNES: ReadonlyMap<number, number> = new Map([[556, 3], [557, 1], [563, 1]]);
/**
 * The most Hitpoints that an account has at the login after a kill by a player. It respawns with 1. The server keeps a
 * character without a connection for 500 ticks and heals 1 in 100 ticks (World.ts TIMEOUT_NO_CONNECTION, stat.rs2
 * health_regen), so 5 come back. One more is for a logout that a fight delays.
 */
export const PLAYER_KILL_HP = 7;
/**
 * The death of an account while no script watched it: in its logout, or alone in the world after a lost connection. All three
 * signs must be there: the respawn tile, the Hitpoints of a respawn (all of them, or few after a kill by a player) and a pack of
 * which only the goods that a death keeps remain. A teleport to Lumbridge has the first two, and takes its runes.
 */
export function deathAtLogin(before: LastSeen | undefined, now: LastSeen): RowDeathRecord | undefined {
    if (!before || !atRespawn(before.at, now.at)) return undefined;
    // From 3 Hitpoints on, a small account that was not hurt has as many: there the death must have taken some.
    if (now.hp.now < now.hp.max && now.hp.now > 2 && (now.hp.now > PLAYER_KILL_HP || now.hp.now >= before.hp.now)) return undefined;
    if ([...now.carried.values()].reduce((n, c) => n + c, 0) > KEPT) return undefined;
    if (![...goodsLost(before.carried, now.carried)].some(([id, n]) => n > (TELEPORT_RUNES.get(id) ?? 0))) return undefined;
    return { tick: 0, at: { ...before.at }, by: 'unknown', combat: before.combat || now.combat, held: before.carried, respawnHp: now.hp.now, seen: 'at login' };
}

/** The first death of a row entry, from its step to the report of the next try. */
export interface RowDeath {
    readonly step: string;
    readonly record: RowDeathRecord | undefined;
    /** What the death took (null when nobody saw it), and what the account owned after it, by item id. */
    readonly lost: ReadonlyMap<number, number> | null;
    readonly owned: ReadonlyMap<number, number>;
    /** The login that died, and each later login of the row. */
    readonly logins: { tick(): number }[];
    reported: boolean;
}
export type DeathEnd = 'passed' | 'failed' | 'died';
/** The deaths of one row entry. `report` prints the line of the first one, once. */
export interface RowDeaths {
    first: RowDeath | null;
    /** The steps that played once more after an escape at low Hitpoints (plan-row-live.ts escapeAgain). */
    escaped?: Set<string>;
    report?: (end: DeathEnd, why?: string) => void;
}
/** The logged-in ticks since the death, or null when the row had no login of its own. */
const ticksSince = (d: RowDeath): number | null => !d.logins.length ? null : d.logins.reduce((n, s) => n + s.tick(), 0) - (d.record?.tick ?? 0);

/** Sends the row back to its first step. The message starts with no PLAN_ROW_STEP_FAILED, so no optional step takes it for its own failure. */
export class RowDeathAgain extends Error {
    constructor(stage: string, step: string) { super(`PLAN_ROW_DEATH_AGAIN ${stage}: ${step}`); }
}

/** The noted death of an older entry (repeat-failure.ts ROW_DEATH_ENV) as the first death of this one. The older entry reported it. */
export const deathBefore = (step: string | undefined): RowDeath | null =>
    step ? { step, record: undefined, lost: null, owned: new Map(), logins: [], reported: true } : null;

/** Plays a row, and after a death that sends it back plays it once more from its first step, on a new login. */
export async function playRowEntry<T>(play: (deaths: RowDeaths, again: boolean) => Promise<T>, before: RowDeath | null = null): Promise<T> {
    const deaths: RowDeaths = { first: before };
    try {
        return await play(deaths, false).catch(error => {
            if (!(error instanceof RowDeathAgain)) throw error;
            return play(deaths, true);
        });
    } catch (error) {
        deaths.report?.('failed', error instanceof Error ? error.message : String(error));
        throw error;
    }
}

const WILD_SITES = (Object.keys(RESOURCE_SITES) as ResourceSite[]).filter(site => (RESOURCE_SITES[site] as SiteBox).wildLevel !== undefined);
/** The census that holds a login after a death at this tile, or null where no census counts players. */
export function hunterWait(record: RowDeathRecord): string | null {
    // The census needs the combat level.
    if (!record.combat) return null;
    const { x, z } = record.at, killer = record.by.replace(/^player:/, '');
    // The bone yard first: its box is the nearer one where the two overlap.
    const site = [...WILD_SITES].sort((a, b) => Number(b === 'bone-yard') - Number(a === 'bone-yard')).find(key => {
        const b = RESOURCE_SITES[key];
        return x >= b.minX && x <= b.maxX && z >= b.minZ && z <= b.maxZ;
    });
    return site === 'bone-yard' ? yardHunterError([killer], record.combat) : site === 'wild-course' ? wildHunterError([killer], record.combat) : null;
}

/** A player killed the account. In the Wilderness the Hitpoints of the respawn decide, whoever faced the account: few after a kill by a
 *  player (PLAYER_KILL_HP), and all of them after a monster. Without them, a killer with no name counts as a player. */
export function killedByPlayer(record: RowDeathRecord | undefined): boolean {
    if (!record || record.by.startsWith('player:')) return !!record;
    if (!inWilderness(record.at.x, record.at.z)) return false;
    return record.respawnHp === undefined ? record.by === 'unknown' : record.respawnHp <= PLAYER_KILL_HP;
}

/** `again` with the logged-out wait that comes first (null for none), or why the row ends. */
export type DeathVerdict = { again: true; wait: string | null } | { again: false; why: string };
export function afterDeath(o: { first: RowDeath | null; record: RowDeathRecord | undefined; partner: boolean }): DeathVerdict {
    if (o.first) return { again: false, why: `the second death of this entry, after ${o.first.step.slice(0, 60)}` };
    if (o.partner) return { again: false, why: 'the partner is staged for one meeting' };
    // `by` can name a monster, or a banker that faced the account, when a player did the kill. The wait costs no logged-in tick.
    const wait = o.record ? hunterWait(o.record) : null;
    if (wait || !killedByPlayer(o.record)) return { again: true, wait };
    return { again: false, why: `killed by ${o.record!.by}, and no census watches that place` };
}

/** Item counts of `had` that `now` does not hold any more. */
export function goodsLost(had: ReadonlyMap<number, number>, now: ReadonlyMap<number, number>): Map<number, number> {
    return new Map([...had].map(([id, n]) => [id, n - (now.get(id) ?? 0)] as const).filter(([, n]) => n > 0));
}

/** The one line of a death, when its next try ends: the step, the tile, the attacker, the goods lost and got again, the ticks.
 *  It starts as the line of the login does (core/src/death-recovery.ts deathLine), so one pattern finds both. */
export function deathReport(stage: string, death: RowDeath, end: DeathEnd, owned: ReadonlyMap<number, number>, why?: string): string {
    const again = [...death.lost ?? []].map(([id, n]) => [id, Math.min(n, (owned.get(id) ?? 0) - (death.owned.get(id) ?? 0))] as const).filter(([, n]) => n > 0);
    const at = death.record?.at;
    return `DEATH row ${JSON.stringify({
        stage, step: death.step.slice(0, 120), at: at ? `${at.x},${at.z},${at.level}` : null, by: death.record?.by ?? null, ...(death.record?.seen ? { seen: death.record.seen } : {}),
        lost: death.lost && Object.fromEntries(death.lost), again: Object.fromEntries(again), ticks: ticksSince(death), end, ...(why ? { why: why.slice(0, 200) } : {}),
    })}`;
}

/** What the runner gives for a death in a step. */
export interface StepDeath {
    readonly deaths: RowDeaths;
    readonly stage: string;
    readonly step: string;
    readonly result: string;
    readonly partner: boolean;
    /** The login that died. */
    readonly login: { tick(): number } | null;
    /** Waits for the item recovery of the login and logs it out. */
    logOut(): Promise<void>;
    /** The record of the login. The watch of the login writes it, so it is read after the logout. */
    record(): RowDeathRecord | undefined;
    /** What the account owns after the logout, and what it carries. */
    goods(): { owned: ReadonlyMap<number, number>; carried: ReadonlyMap<number, number> };
    /** Waits logged out for the census of a Wilderness site. False when it did not find the place free. */
    waitFree(wait: string): Promise<boolean>;
    emit(line: string): void;
}
/** Logs the account out after a death in a step. Returns when the row goes on, and throws when it ends as `died`. */
export async function endStepDeath(o: StepDeath): Promise<void> {
    await o.logOut();
    const record = o.record(), first = o.deaths.first, { owned, carried } = o.goods();
    const death: RowDeath = { step: o.step, record, lost: record?.held ? goodsLost(record.held, carried) : null, owned, logins: o.login ? [o.login] : [], reported: false };
    const end = (why: string): Error => {
        if (o.deaths.first === death) o.deaths.report?.('died', why);
        else {
            o.deaths.report?.('died');
            o.emit(deathReport(o.stage, death, 'died', owned, why));
        }
        return new Error(`died in ${o.stage}, ${why}: PLAN_ROW_STEP_FAILED ${o.stage}: ${o.step}: ${o.result.slice(0, 200)}`);
    };
    const verdict = afterDeath({ first, record, partner: o.partner });
    if (!verdict.again) throw end(verdict.why);
    o.deaths.first = death;
    // A monster hunts nobody: after its kill the row goes on when the census gives no clear answer.
    if (verdict.wait && !await o.waitFree(verdict.wait) && killedByPlayer(record)) throw end(`killed by ${record!.by}, and the census did not find the place free`);
}

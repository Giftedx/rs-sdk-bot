// Server effects that only a login starts. The [login,_] script
// (vendor/rs-sdk/server/content/scripts/login_logout/login.rs2) runs at a real login, not at a takeover
// (Player.onTakeover runs only login_client_sync) and not when a quest stage changes later in the session. So a session
// that logged in before a quest reached a stage does not get the timer or the NPC that the login gives at that stage:
// the account must log in again. login-triggers.test.ts parses login.rs2 and fails when a login-called proc that sets a
// timer or adds an NPC is missing from LOGIN_TRIGGERS (quest procs) or LOGIN_EFFECTS_NO_ROUTE (the other procs).
//
// trackLoginTriggers (called by openBot) records, for each session, whether the login script ran ("Welcome to
// RuneScape." is its first message, login.rs2:2) and which trigger conditions held at that login. loginTriggerArmed
// reads it back. A script that needs a trigger relogs when the trigger is not armed (scripts/route/regicide-prep.ts).

import type { Session } from './inprocess';
import { questFlags, type QuestFlag } from './quest-status';

export type QuestState = QuestFlag['state'];

export interface LoginTrigger {
    readonly id: string;
    /** The proc or queue that [login,_] calls. */
    readonly proc: string;
    /** The file of the proc, under server/content/scripts. */
    readonly source: string;
    readonly effect: string;
    /** The server condition, in varps. */
    readonly condition: string;
    /** The same condition as the client sees it: the quest list colour of each quest. Empty when the client cannot see it. */
    readonly quests: readonly { readonly name: string; readonly state: QuestState }[];
    /** The repository code that waits for the effect, or why no code does. */
    readonly consumer: string;
}

export const LOGIN_TRIGGERS: readonly LoginTrigger[] = [
    {
        id: 'regicide-messenger',
        proc: 'start_king_messenger_timer',
        source: 'quests/quest_regicide/scripts/regicide_kings_messenger.rs2',
        effect: 'settimer(spawn_kings_messenger, 400-1200): the timer repeats at that interval and adds the Kings messenger '
            + '(npc 1210, aggressive, 300 ticks) 1-3 tiles from the player; the messenger gives the summons and starts Regicide',
        condition: '%upass (varp 161) = ^upass_complete (10) & %regicide_quest (varp 328) = 0',
        quests: [{ name: 'Underground Pass', state: 'complete' }, { name: 'Regicide', state: 'not started' }],
        consumer: 'scripts/route/regicide-prep.ts (relog, then take the messenger); packages/core/src/randomevents/model.ts FRIENDLY 1210',
    },
    {
        id: 'mm-monkey-backpack',
        proc: 'mm_login',
        source: 'quests/quest_mm/scripts/quest_mm.rs2',
        effect: 'settimer(monkey_backpack_timer, 5-50): the zoo monkey in the backpack chatters (mm_zoo_monkey.rs2)',
        condition: 'inv holds mm_monkey_in_backpack',
        quests: [{ name: 'Monkey Madness', state: 'started' }],
        consumer: 'none: flavour text only; no quest step waits for it',
    },
    {
        id: 'grandtree-charlie',
        proc: 'grandtree_spawn_charlie',
        source: 'quests/quest_grandtree/scripts/quest_grandtree.rs2',
        effect: 'npc_add(grandtree_charlie) in the Grand Tree jail when the player logs in inside the jail',
        condition: '%grandtree (varp 150) in ^grandtree_found_prisoner (50) .. ^grandtree_found_invasion_plans (110), login in the jail zone',
        quests: [{ name: 'The Grand Tree', state: 'started' }],
        consumer: 'none: Charlie also spawns from the jail visit itself; the route never logs in inside the jail',
    },
    {
        id: 'fluffs-follower',
        proc: 'follower_login',
        source: 'quests/quest_fluffs/scripts/pet.rs2',
        effect: 'npc_add(follower) and settimer(petcat_growth, 150) for a pet cat follower',
        condition: '%follower_obj (the cat from Gertrude\'s Cat) is set',
        quests: [],
        consumer: 'none: no route uses a pet cat',
    },
];

/** Login-called procs that set a timer or add an NPC with no quest condition, and why no route waits for them. */
export const LOGIN_EFFECTS_NO_ROUTE: Readonly<Record<string, string>> = {
    check_chest_macro_gas: 'random event poison gas: packages/core/src/randomevents',
    macro_cube_login: 'random event strange box: packages/core/src/randomevents',
    macro_event_login: 'random event NPC that the logout left: packages/core/src/randomevents',
    set_pk_skull_login: 'PvP skull timer',
    charge_login: 'Charge spell timer',
    set_poison_login: 'poison timer',
    ferment_wines_login: 'wine fermentation timer',
    sa_login: 'special attack energy regeneration timer',
    gnomeball_login: 'Gnome Ball minigame reset',
    duel_arena_login: 'Duel Arena reset',
    castlewars_login: 'Castle Wars rejoin',
    update_all: 'worn-item refresh; its greegree timer (quest_mm.rs2 mm_greegree_transmogrify) needs a greegree wielded at login, and every equip starts it again',
};

const LOGIN_STATE = Symbol.for('rsbot.loginTriggers');
// The tracker's observation, for a read that comes before the tracker's next tick (loginTriggerState).
const LOGIN_OBSERVE = Symbol.for('rsbot.loginTriggersObserve');

export interface LoginTriggerState {
    /** True when the login script ran for this session: a real login, not a takeover. */
    readonly realLogin: boolean;
    /** For each trigger with a client-visible condition: did the condition hold at the login? */
    readonly armed: Readonly<Record<string, boolean>>;
    /** The session tick of the observation. */
    readonly tick: number;
}

const WELCOME = /^Welcome to RuneScape\.?$/;

/** The quest states of a trigger, or undefined while one of its quests is not yet known. */
export function triggerHolds(trigger: LoginTrigger, flags: readonly Pick<QuestFlag, 'name' | 'state'>[] | null): boolean | undefined {
    if (!flags || trigger.quests.length === 0) return undefined;
    for (const want of trigger.quests) {
        const seen = flags.find(f => f.name === want.name)?.state;
        if (!seen || seen === 'unknown') return undefined;
        if (seen !== want.state) return false;
    }
    return true;
}

/**
 * Records this session's login trigger state on the first tick where every trigger quest is known, at most `maxTicks`
 * ticks after the call. Returns a stop function.
 */
export function trackLoginTriggers(s: Session, maxTicks = 50): () => void {
    let welcome = false;
    let stopped = false;
    const start = s.tick();
    // The SDK's own getState, taken now: a host that lends the session (plan-row-live.ts borrowSession) puts a
    // getState on the SDK that hides every message from before the loan, the welcome message too. Live IronKilt
    // plan-59 read realLogin=false on a real login through it and relogged for nothing.
    const sdk = s.sdk as { getState: (...a: unknown[]) => unknown };
    const getState = sdk.getState;
    const seeWelcome = () => {
        if (welcome) return;
        const st = getState.call(sdk) as { gameMessages?: { text?: string }[] } | null;
        welcome = (st?.gameMessages ?? []).some(m => WELCOME.test(String(m?.text ?? '').trim()));
    };
    seeWelcome();
    const observe = (): boolean => {
        seeWelcome();
        const flags = questFlags((s as { client?: unknown }).client);
        const armed: Record<string, boolean> = {};
        for (const t of LOGIN_TRIGGERS) {
            if (t.quests.length === 0) continue;
            const holds = triggerHolds(t, flags);
            if (holds === undefined) return false;
            armed[t.id] = holds && welcome;
        }
        setState(s, { realLogin: welcome, armed, tick: s.tick() });
        return true;
    };
    let off: () => void = () => {};
    const done = () => {
        if (stopped) return;
        stopped = true;
        off();
        setHook(s, LOGIN_OBSERVE, undefined);
    };
    setHook(s, LOGIN_OBSERVE, () => { if (!stopped && observe()) done(); });
    off = s.onTick(() => {
        if (stopped) return;
        if (observe() || s.tick() - start >= maxTicks) done();
    });
    return done;
}

function setHook(s: Session, key: symbol, value: unknown): void {
    try {
        (s as unknown as Record<symbol, unknown>)[key] = value;
    } catch { /* a frozen test double keeps no state */ }
}
const setState = (s: Session, state: LoginTriggerState) => setHook(s, LOGIN_STATE, state);

/** The session's login trigger state; a read before the tracker's first tick observes now. */
export function loginTriggerState(s: Session): LoginTriggerState | undefined {
    const rec = s as unknown as Record<symbol, unknown>;
    if (rec[LOGIN_STATE] === undefined) (rec[LOGIN_OBSERVE] as (() => void) | undefined)?.();
    return rec[LOGIN_STATE] as LoginTriggerState | undefined;
}

/** True: the login gave this session the trigger. False: it did not. Undefined: no observation. */
export function loginTriggerArmed(s: Session, id: string): boolean | undefined {
    return loginTriggerState(s)?.armed[id];
}

/**
 * Whether a script must log in again to get trigger `id`: the trigger condition holds now and the session's login is
 * not proved to have started it. A takeover or a login before the quest stage gives no timer.
 */
export function needsLoginFor(
    trigger: LoginTrigger,
    nowFlags: readonly Pick<QuestFlag, 'name' | 'state'>[] | null,
    state: LoginTriggerState | undefined,
): boolean {
    if (triggerHolds(trigger, nowFlags) !== true) return false;
    return state?.armed[trigger.id] !== true;
}

export interface RearmDeps {
    readonly canRelog: (s: Session) => boolean;
    readonly relog: (s: Session) => Promise<Session>;
    readonly log: (line: string) => void;
    /** Waits until the quest list of `s` is known (at most a few ticks). */
    readonly settle?: (s: Session) => Promise<void>;
}

/**
 * Logs `s` in again when trigger `id` is due now and its login did not start it (needsLoginFor), and returns the
 * session to go on with. Logs `LOGIN_TRIGGER {...}` with the action: armed, not-due, relog or cannot-relog.
 */
export async function rearmLoginTrigger(s: Session, id: string, deps: RearmDeps): Promise<Session> {
    const trigger = loginTrigger(id);
    await deps.settle?.(s);
    const flags = questFlags((s as { client?: unknown }).client);
    const state = loginTriggerState(s);
    const line = (action: string, extra: Record<string, unknown> = {}) =>
        deps.log(`LOGIN_TRIGGER ${JSON.stringify({ id, action, due: triggerHolds(trigger, flags) ?? null, realLogin: state?.realLogin ?? null, armed: state?.armed[id] ?? null, tick: s.tick(), ...extra })}`);
    if (!needsLoginFor(trigger, flags, state)) {
        line(triggerHolds(trigger, flags) === true ? 'armed' : 'not-due');
        return s;
    }
    if (!deps.canRelog(s)) {
        line('cannot-relog');
        return s;
    }
    line('relog');
    const next = await deps.relog(s);
    deps.log(`LOGIN_TRIGGER ${JSON.stringify({ id, action: 'relogged', tick: next.tick() })}`);
    return next;
}

export function loginTrigger(id: string): LoginTrigger {
    const t = LOGIN_TRIGGERS.find(x => x.id === id);
    if (!t) throw new Error(`login trigger ${id}: not in LOGIN_TRIGGERS`);
    return t;
}

// ---- login.rs2 audit (login-triggers.test.ts) ----

export interface ScriptBlock { readonly file: string; readonly body: string }

/** Every `[proc,x]`, `[queue,x]` and `[label,x]` block of the server scripts, by name. */
export function indexBlocks(files: ReadonlyArray<{ file: string; text: string }>): Map<string, ScriptBlock> {
    const out = new Map<string, ScriptBlock>();
    for (const { file, text } of files) {
        const re = /^\[(proc|queue|label),(\w+)\][^\n]*\n/gm;
        const heads = [...text.matchAll(re)];
        for (let i = 0; i < heads.length; i++) {
            const h = heads[i]!;
            const start = h.index! + h[0].length;
            const next = text.slice(start).search(/^\[/m);
            const body = next < 0 ? text.slice(start) : text.slice(start, start + next);
            out.set(`${h[1]}:${h[2]}`, { file, body });
        }
    }
    return out;
}

/** The procs (`~x`) and queues (`queue(x, ...)`) that the [login,_] trigger calls directly. */
export function loginCalls(loginText: string): string[] {
    const m = /^\[login,_\][^\n]*\n([\s\S]*?)(?=^\[)/m.exec(loginText);
    if (!m) throw new Error('login.rs2: no [login,_] block');
    const body = m[1]!.replace(/\/\/[^\n]*/g, '');
    const out = new Set<string>();
    for (const c of body.matchAll(/~(\w+)/g)) out.add(`proc:${c[1]}`);
    for (const c of body.matchAll(/\bqueue\((\w+)/g)) out.add(`queue:${c[1]}`);
    return [...out];
}

const EFFECT = /\b(settimer|npc_add)\(/;

/** True when the block, or a proc it calls (to `depth` levels), sets a timer or adds an NPC. */
export function startsEffect(blocks: ReadonlyMap<string, ScriptBlock>, key: string, depth = 2, seen = new Set<string>()): boolean {
    if (seen.has(key)) return false;
    seen.add(key);
    const b = blocks.get(key);
    if (!b) return false;
    const body = b.body.replace(/\/\/[^\n]*/g, '');
    if (EFFECT.test(body)) return true;
    if (depth <= 0) return false;
    for (const c of body.matchAll(/~(\w+)/g)) if (startsEffect(blocks, `proc:${c[1]}`, depth - 1, seen)) return true;
    return false;
}

/**
 * The faults of the tables against login.rs2: a login-called block that starts an effect and is in neither table, a
 * quest block (under quests/) that is not in LOGIN_TRIGGERS, and a table row whose proc login.rs2 no longer calls.
 */
export function loginTriggerFaults(
    loginText: string,
    blocks: ReadonlyMap<string, ScriptBlock>,
    triggers: readonly LoginTrigger[] = LOGIN_TRIGGERS,
    other: Readonly<Record<string, string>> = LOGIN_EFFECTS_NO_ROUTE,
): string[] {
    const faults: string[] = [];
    const calls = loginCalls(loginText);
    const names = new Set(calls.map(k => k.slice(k.indexOf(':') + 1)));
    const listed = new Set(triggers.map(t => t.proc));
    for (const key of calls) {
        const name = key.slice(key.indexOf(':') + 1);
        const b = blocks.get(key);
        if (!b || !startsEffect(blocks, key)) continue;
        const quest = b.file.replace(/\\/g, '/').startsWith('quests/');
        if (quest && !listed.has(name)) faults.push(`${name} (${b.file}) starts a timer or an NPC under a quest condition: add it to LOGIN_TRIGGERS`);
        else if (!quest && !listed.has(name) && !Object.hasOwn(other, name)) faults.push(`${name} (${b.file}) starts a timer or an NPC at login: add it to LOGIN_EFFECTS_NO_ROUTE or LOGIN_TRIGGERS`);
    }
    for (const t of triggers) {
        if (!names.has(t.proc)) faults.push(`LOGIN_TRIGGERS ${t.id}: login.rs2 does not call ${t.proc}`);
        else {
            const b = blocks.get(`proc:${t.proc}`) ?? blocks.get(`queue:${t.proc}`);
            if (b && b.file.replace(/\\/g, '/') !== t.source) faults.push(`LOGIN_TRIGGERS ${t.id}: ${t.proc} is in ${b.file}, not ${t.source}`);
        }
    }
    for (const name of Object.keys(other)) if (!names.has(name)) faults.push(`LOGIN_EFFECTS_NO_ROUTE ${name}: login.rs2 does not call it`);
    return faults;
}

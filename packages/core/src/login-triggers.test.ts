import { expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';
import {
    LOGIN_EFFECTS_NO_ROUTE, LOGIN_TRIGGERS, indexBlocks, loginCalls, loginTrigger, loginTriggerArmed, loginTriggerFaults,
    needsLoginFor, trackLoginTriggers, triggerHolds,
} from './login-triggers';

const scriptsDir = fileURLToPath(new URL('../../../vendor/rs-sdk/server/content/scripts/', import.meta.url));
const files = (readdirSync(scriptsDir, { recursive: true }) as string[])
    .filter(f => f.endsWith('.rs2'))
    .map(f => ({ file: relative(scriptsDir, join(scriptsDir, f)).replace(/\\/g, '/'), text: readFileSync(join(scriptsDir, f), 'utf8') }));
const loginText = files.find(f => f.file === 'login_logout/login.rs2')!.text;
const blocks = indexBlocks(files);

test('every login.rs2 proc that starts a timer or adds an NPC is in a table, and every row is still called', () => {
    expect(loginCalls(loginText)).toContain('proc:start_king_messenger_timer');
    expect(loginTriggerFaults(loginText, blocks)).toEqual([]);
});

test('mutation: a missing quest row, a stale row and a new unlisted proc each fail', () => {
    const noMessenger = LOGIN_TRIGGERS.filter(t => t.id !== 'regicide-messenger');
    expect(loginTriggerFaults(loginText, blocks, noMessenger)).toEqual([
        expect.stringMatching(/^start_king_messenger_timer \(quests\/quest_regicide\/.*add it to LOGIN_TRIGGERS$/),
    ]);
    // A quest proc may not hide in the no-route table.
    expect(loginTriggerFaults(loginText, blocks, noMessenger, { ...LOGIN_EFFECTS_NO_ROUTE, start_king_messenger_timer: 'x' }))
        .toHaveLength(1);
    const { sa_login: _, ...noSa } = LOGIN_EFFECTS_NO_ROUTE;
    expect(loginTriggerFaults(loginText, blocks, LOGIN_TRIGGERS, noSa)).toEqual([expect.stringMatching(/^sa_login .*LOGIN_EFFECTS_NO_ROUTE/)]);
    const moved = loginText.replace('~start_king_messenger_timer;', '');
    expect(loginTriggerFaults(moved, blocks)).toEqual(['LOGIN_TRIGGERS regicide-messenger: login.rs2 does not call start_king_messenger_timer']);
    // A new quest timer added to the login script fails until it has a row.
    const added = loginText.replace('~mm_login;', '~mm_login;\n~new_quest_login;');
    const more = new Map(blocks);
    more.set('proc:new_quest_login', { file: 'quests/quest_x/scripts/x.rs2', body: 'if(%x = 1) {\n    settimer(x_timer, 10);\n}\n' });
    expect(loginTriggerFaults(added, more)).toEqual([expect.stringMatching(/^new_quest_login .*add it to LOGIN_TRIGGERS$/)]);
    // A nested timer (login -> proc -> proc) counts too.
    more.set('proc:new_quest_login', { file: 'quests/quest_x/scripts/x.rs2', body: '~new_inner;\n' });
    more.set('proc:new_inner', { file: 'quests/quest_x/scripts/x.rs2', body: 'npc_add(coord, x, 100);\n' });
    expect(loginTriggerFaults(added, more)).toHaveLength(1);
});

test('the messenger row matches the server script: condition varps and the timer', () => {
    const t = loginTrigger('regicide-messenger');
    const body = blocks.get('proc:start_king_messenger_timer')!.body;
    expect(body).toContain('%upass = ^upass_complete & %regicide_quest = 0');
    expect(body).toContain('settimer(spawn_kings_messenger, ~random_range(400, 1200))');
    expect(t.quests.map(q => `${q.name}:${q.state}`)).toEqual(['Underground Pass:complete', 'Regicide:not started']);
});

const flags = (up: string, rg: string) => [{ name: 'Underground Pass', state: up }, { name: 'Regicide', state: rg }] as any;

test('needsLoginFor: relog only when the condition holds now and the login is not proved to have armed it', () => {
    const t = loginTrigger('regicide-messenger');
    expect(triggerHolds(t, flags('complete', 'unknown'))).toBeUndefined();
    expect(needsLoginFor(t, flags('complete', 'not started'), { realLogin: true, armed: { 'regicide-messenger': true }, tick: 1 })).toBe(false);
    // The session logged in before Underground Pass was complete: no timer.
    expect(needsLoginFor(t, flags('complete', 'not started'), { realLogin: true, armed: { 'regicide-messenger': false }, tick: 1 })).toBe(true);
    // A takeover or an untracked session proves nothing.
    expect(needsLoginFor(t, flags('complete', 'not started'), undefined)).toBe(true);
    // Regicide started or Underground Pass open: the messenger is not due.
    expect(needsLoginFor(t, flags('complete', 'started'), undefined)).toBe(false);
    expect(needsLoginFor(t, flags('started', 'not started'), undefined)).toBe(false);
});

function fakeSession(questColours: Record<string, number>, messages: string[]) {
    let t = 0;
    const listeners = new Set<() => void>();
    const defs = new Map<number, string>();
    const client = {
        ingame: true,
        ifType: (id: number) => ({ colour: questColours[defs.get(id) ?? ''] ?? 0 }),
    };
    const s: any = {
        name: 'fake', client, tick: () => t,
        sdk: { getState: () => ({ gameMessages: messages.map(text => ({ text })) }) },
        onTick(cb: () => void) { listeners.add(cb); return () => listeners.delete(cb); },
    };
    return { s, defs, listeners, step() { t++; for (const l of [...listeners]) l(); } };
}

test('trackLoginTriggers records the quest states at login and whether the login script ran', async () => {
    const { questDefinitions } = await import('./quest-status');
    const GREEN = 0x00f800, RED = 0xf80000, YELLOW = 0xf8f800;
    const colours = { 'Underground Pass': GREEN, Regicide: RED, 'Monkey Madness': GREEN, 'The Grand Tree': GREEN };
    const make = (c: Record<string, number>, msgs: string[]) => {
        const f = fakeSession(c, msgs);
        for (const q of questDefinitions()) f.defs.set(q.id, q.name);
        return f;
    };
    const fresh = make(colours, ['Welcome to RuneScape.']);
    trackLoginTriggers(fresh.s);
    fresh.step();
    expect(loginTriggerArmed(fresh.s, 'regicide-messenger')).toBe(true);
    expect(fresh.listeners.size).toBe(0);
    // Hosted bench: the prep read the state at tick 1, before the tracker's first tick, and relogged for nothing.
    const early = make(colours, ['Welcome to RuneScape.']);
    trackLoginTriggers(early.s);
    expect(loginTriggerArmed(early.s, 'regicide-messenger')).toBe(true);
    expect(early.listeners.size).toBe(0);
    // Underground Pass finished after this login: the login gave no timer.
    const kept = make({ ...colours, 'Underground Pass': YELLOW }, ['Welcome to RuneScape.']);
    trackLoginTriggers(kept.s);
    kept.step();
    expect(loginTriggerArmed(kept.s, 'regicide-messenger')).toBe(false);
    // A takeover: no welcome message, so the login script did not run.
    const takeover = make(colours, []);
    trackLoginTriggers(takeover.s);
    takeover.step();
    expect(loginTriggerArmed(takeover.s, 'regicide-messenger')).toBe(false);
    // Quest list not sent yet: no observation, and the tracker gives up after its window.
    const blank = make({}, ['Welcome to RuneScape.']);
    trackLoginTriggers(blank.s, 3);
    for (let i = 0; i < 4; i++) blank.step();
    expect(loginTriggerArmed(blank.s, 'regicide-messenger')).toBeUndefined();
    expect(blank.listeners.size).toBe(0);
});

test('rearmLoginTrigger relogs once when the login missed the trigger, and not when it is armed or not due', async () => {
    const { rearmLoginTrigger } = await import('./login-triggers');
    const { questDefinitions } = await import('./quest-status');
    const ids = new Map(questDefinitions().map(q => [q.id, q.name]));
    const make = (up: number, rg: number, armed?: boolean, tick = 300) => {
        const colours: Record<string, number> = { 'Underground Pass': up, Regicide: rg };
        const s: any = {
            name: 'x', tick: () => tick,
            client: { ingame: true, ifType: (id: number) => ({ colour: colours[ids.get(id) ?? ''] ?? 0 }) },
        };
        if (armed !== undefined) s[Symbol.for('rsbot.loginTriggers')] = { realLogin: true, armed: { 'regicide-messenger': armed }, tick: 1 };
        return s;
    };
    const GREEN = 0x00f800, RED = 0xf80000, YELLOW = 0xf8f800;
    const run = async (s: any, can = true) => {
        const lines: string[] = [];
        let relogs = 0;
        const next = make(GREEN, RED, true, 0);
        const out = await rearmLoginTrigger(s, 'regicide-messenger', { canRelog: () => can, relog: async () => { relogs++; return next; }, log: l => lines.push(l) });
        return { out, relogs, next, actions: lines.map(l => JSON.parse(l.replace(/^LOGIN_TRIGGER /, '')).action) };
    };
    // A session kept from Underground Pass: the login came before the quest was complete.
    const kept = make(GREEN, RED, false);
    const r1 = await run(kept);
    expect(r1.relogs).toBe(1);
    expect(r1.out).toBe(r1.next);
    expect(r1.actions).toEqual(['relog', 'relogged']);
    // A fresh login after Underground Pass: no relog.
    const r2 = await run(make(GREEN, RED, true));
    expect([r2.relogs, r2.actions]).toEqual([0, ['armed']]);
    // Regicide started, or Underground Pass not done: not due.
    expect((await run(make(GREEN, YELLOW, false))).actions).toEqual(['not-due']);
    expect((await run(make(YELLOW, RED, false))).actions).toEqual(['not-due']);
    // No relog hook: go on and say so.
    const r3 = await run(make(GREEN, RED, false), false);
    expect([r3.relogs, r3.actions]).toEqual([0, ['cannot-relog']]);
});

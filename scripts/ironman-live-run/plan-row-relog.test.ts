import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RELOG_GATE, RELOG_LOGOUT, RELOG_REOPEN, canRelog, relogAllowed, relogSession, setRelogHook } from '../../packages/core/src/bot';
import { borrowedFrom, loginWaitOf } from '../../packages/core/src/relog-chain';
import type { Session } from '../../packages/core/src/inprocess';
import { borrowSession, CLAIM_LEAD_MS, endDeadLogin, endFledLogin, fightOnInArena, lendRelog, releaseSpentBait, restBeforeClaim, rowLogin } from './plan-row-live';

test('a contested wait ends early for the fleet claim, and the login holds the rest', async () => {
    let near = false, up = false;
    const due = (earlyMs: number) => up || (near && earlyMs > 0);
    const at = Date.now();
    // Due within the claim lead: the wait ends at once and the claim can start.
    near = true;
    const done = await restBeforeClaim({ account: 'Sniper', ms: CLAIM_LEAD_MS + 60_000, due, aborted: () => false });
    expect(Date.now() - at).toBeLessThan(900);
    // The login stays off the server until the rock is due.
    let dialled = false;
    const login = loginWaitOf('sniper')!().then(() => { dialled = true; });
    await Bun.sleep(30);
    expect(dialled).toBe(false);
    up = true;
    await login;
    done();
    expect(loginWaitOf('sniper')).toBeUndefined();
    // A wait that is over holds nothing.
    const late = await restBeforeClaim({ account: 'Sniper', ms: 0, due: () => false, aborted: () => false });
    await loginWaitOf('sniper')!();
    late();
    // The rock came due within the claim lead after the timer's end: the login still waits for it.
    up = false;
    const past = await restBeforeClaim({ account: 'Sniper', ms: 0, due, aborted: () => false });
    let early = false;
    const held = loginWaitOf('sniper')!().then(() => { early = true; });
    await Bun.sleep(30);
    expect(early).toBe(false);
    up = true;
    await held;
    past();
});

describe('endDeadLogin', () => {
    const login = (isDead = false) => {
        const ticks = new Set<() => void>();
        const s = {
            sdk: { getState: () => ({ player: { isDead } }) },
            onTick: (fn: () => void) => { ticks.add(fn); return () => ticks.delete(fn); },
        } as unknown as Session;
        return { s, tick: () => { for (const fn of [...ticks]) fn(); } };
    };

    test('a second try gets a new login after the watch of the old one started its recovery', async () => {
        const { s, tick } = login();
        const order: string[] = [];
        let run: Promise<string> | undefined;
        const end = endDeadLogin(s, 'RESULT fail died during walk 2542,9810 at=2544,9826,0 ticks=629', async () => { order.push('logout'); }, () => run);
        await Bun.sleep(1);
        tick();
        await Bun.sleep(1);
        expect(order).toEqual([]);
        run = Promise.resolve('skip-too-far');
        order.push('recovery');
        tick();
        expect(await end).toBe(true);
        expect(order).toEqual(['recovery', 'logout']);
    });

    test('a failure without a death keeps the login', async () => {
        const logout = async () => { throw new Error('no logout'); };
        expect(await endDeadLogin(login().s, 'RESULT fail stop=hp-floor hpMin=9 died=false', logout, () => undefined)).toBe(false);
    });
});

test('release all three unbankable toads once, only after the quest is complete', async () => {
    let inventory = [18, 21, 22].map(slot => ({ slot, id: 2875 }));
    const sent: unknown[] = [];
    let colour = 0;
    let accepted = false;
    const s = {
        client: { ingame: true, ifType: () => ({ colour }) },
        sdk: { getState: () => ({ inventory }) },
        direct: async (action: unknown) => {
            sent.push(action);
            if (accepted) inventory = [];
            return { success: accepted };
        },
    } as unknown as Session;
    await releaseSpentBait(s);
    colour = 0xf8f800;
    await releaseSpentBait(s);
    expect(sent).toHaveLength(0);
    colour = 0x00f800;
    await expect(releaseSpentBait(s)).rejects.toThrow('release unobserved');
    sent.length = 0;
    accepted = true;
    await releaseSpentBait(s);
    await releaseSpentBait(s);
    expect(sent).toEqual([{ type: 'useInventoryItem', slot: 18, optionIndex: 4, reason: 'SDK' }]);
});

function fakeReal(name = 'IronHaggis') {
    let resolveEnd!: (e: { reason: string }) => void;
    const ended = new Promise<{ reason: string }>(r => { resolveEnd = r; });
    const real = {
        name,
        ended,
        sdk: { getState: () => ({ gameMessages: [], recentDialogs: [] }) },
        client: {},
        onTick: () => () => {},
        tick: () => 1,
        direct: async () => ({ success: true, message: 'ok' }),
        close: async () => {},
    } as unknown as Session;
    // openBot (core/src/bot/open.ts) gives every real session a reopen hook.
    setRelogHook(real, RELOG_REOPEN, async () => fakeReal(name).real);
    return { real, resolveEnd };
}

test('a login on the arena floor fights on at low Hitpoints until the account leaves the floor', () => {
    const player = { worldX: 2602, worldZ: 3167, level: 0 };
    const s = { sdk: { getState: () => ({ player }) } } as unknown as Session;
    let planned: (() => boolean) | undefined;
    const floor = (() => ({ configure: (c: { plannedLowHp?: () => boolean }) => { planned = c.plannedLowHp; } })) as never;
    expect(fightOnInArena(s, floor)).toBe(true);
    expect(planned!()).toBe(true);
    player.worldX = 2566;
    player.worldZ = 3197;
    expect(planned!()).toBe(false);
    planned = undefined;
    expect(fightOnInArena(s, floor)).toBe(false);
    expect(planned).toBeUndefined();
});

describe('stun relog through a borrowed live session', () => {
    test('a borrowed session cannot relog by default: its logout is deferred', () => {
        const { real } = fakeReal();
        expect(canRelog(real)).toBe(true);
        const handle = borrowSession(real, { logoutComponentId: 2458 });
        expect(canRelog(handle.session)).toBe(false);
        handle.cleanup();
    });

    test('a lent relog logs the real session out, marks it ended, and the host reopen gives the next session', async () => {
        const { real, resolveEnd } = fakeReal();
        const handle = borrowSession(real, { logoutComponentId: 2458 });
        const events: string[] = [];
        let active = true;
        lendRelog(handle, real, {
            isActive: () => active,
            release: () => events.push('release'),
            onLoggedOut: () => { events.push('ended'); active = false; },
            log: line => events.push(line),
            // relogLogout prints the LEDGER line of the session that ends.
            logout: async (s, o) => { events.push(`logout ${s === real ? 'real' : 'proxy'}`); o?.log?.('LEDGER ticks=98'); resolveEnd({ reason: 'logged-out' }); },
        });
        const next = fakeReal().real;
        // plan-row-live.ts runStepInProcess sets the reopen hook to the step host's openBot.
        setRelogHook(handle.session, RELOG_REOPEN, async () => { events.push('reopen'); return next; });
        expect(canRelog(handle.session)).toBe(true);
        expect(await relogSession(handle.session)).toBe(next);
        // The line stands in the output of the stage: its log would miss the ticks of every session that a relog ended.
        expect(events).toEqual(['release', 'logout real', 'LEDGER ticks=98', 'ended', 'reopen']);
        expect(readFileSync(join(import.meta.dir, 'plan-row-live.ts'), 'utf8')).toMatch(/lendRelog\(handle, real, \{[^}]*\}[^}]*log: emit,/);
        expect(handle.realEnded()).toBe(true);
    });

    test('a refused login of a relog is tried again and never gives the ended session back', async () => {
        const { real } = fakeReal();
        const next = fakeReal().real;
        let active = real, ended = false, dials = 0;
        const lend = (s: Session) => {
            const handle = borrowSession(s, { logoutComponentId: 2458 });
            lendRelog(handle, s, { isActive: () => active === s && !ended, release: () => {}, onLoggedOut: () => { ended = true; }, logout: async () => {} });
            setRelogHook(handle.session, RELOG_REOPEN, async () => lend(await rowLogin(ended ? null : active, async () => {
                if (++dials === 1) throw new Error('login refused: your account is already logged in');
                return next;
            }, s => { active = s; ended = false; })));
            return handle.session;
        };
        const got = await relogSession(lend(real), { sleep: async () => {} });
        expect(dials).toBe(2);
        expect(borrowedFrom(got)).toBe(next);
    });

    test('a borrow of a session that is no longer the active one refuses to relog', async () => {
        const { real } = fakeReal();
        const handle = borrowSession(real, { logoutComponentId: 2458 });
        let loggedOut = false;
        lendRelog(handle, real, { isActive: () => false, release: () => {}, onLoggedOut: () => {}, logout: async () => { loggedOut = true; } });
        setRelogHook(handle.session, RELOG_REOPEN, async () => fakeReal().real);
        await expect(relogSession(handle.session)).rejects.toThrow(/not the active session/);
        expect(loggedOut).toBe(false);
        handle.cleanup();
    });
});

test('the logged-out wait is set for the login only, runs again on a retry and is dropped after it', async () => {
    const { real } = fakeReal('Waiter');
    let waits = 0, tries = 0;
    setRelogHook(real, RELOG_LOGOUT, async () => { expect(loginWaitOf('waiter')).toBeUndefined(); });
    setRelogHook(real, RELOG_REOPEN, async () => {
        await loginWaitOf('Waiter')?.();
        if (++tries < 7) throw Error('login: try again');
        return fakeReal('Waiter').real;
    });
    const quick = { sleep: async () => {} };
    await expect(relogSession(real, { ...quick, beforeLogin: async () => { waits++; } })).rejects.toThrow('try again');
    expect([tries, waits]).toEqual([5, 5]);
    expect(loginWaitOf('waiter')).toBeUndefined();
    await relogSession(real, { ...quick, attempts: 40, beforeLogin: async () => { waits++; } });
    expect([tries, waits]).toEqual([7, 7]);
    expect(loginWaitOf('waiter')).toBeUndefined();
});

test('relogAllowed asks the live release gate before the logout', async () => {
    const { real } = fakeReal();
    expect(await relogAllowed(real)).toBe(true);
    setRelogHook(real, RELOG_GATE, async () => { throw Error('no worker progress: release build in progress; live starts paused'); });
    expect(await relogAllowed(real)).toBe(true);
    setRelogHook(real, RELOG_GATE, async () => { throw Error('worker release changed'); });
    expect(await relogAllowed(real)).toBe(false);
    expect(await relogAllowed({ name: 'x' } as unknown as Session)).toBe(false);
});

test('a login whose hitpoint floor escaped is logged out before the next step', async () => {
    const s = { name: 'Fled' } as unknown as Session;
    let outs = 0;
    const logout = async () => { outs++; };
    expect(await endFledLogin(s, logout, () => undefined)).toBe(false);
    expect(await endFledLogin(s, logout, () => ({ escaping: () => false }) as never)).toBe(false);
    expect(outs).toBe(0);
    expect(await endFledLogin(s, logout, () => ({ escaping: () => true }) as never)).toBe(true);
    expect(outs).toBe(1);
});

test('a login that the flee guard stopped is logged out before the next try, also when it still stands', async () => {
    // The flee latches the stop of its login (bot/open.ts): no second flee, floor or death watch works on it.
    const s = { name: 'Fled' } as unknown as Session, calm = () => ({ escaping: () => false }) as never;
    let outs = 0;
    const logout = async () => { outs++; };
    expect(await endFledLogin(s, logout, calm, 'RESULT fail no route')).toBe(false);
    expect(await endFledLogin(s, logout, calm, 'RESULT fail fled at low hitpoints: flee_guard id=95 at=2659,3580 ticks=5')).toBe(true);
    expect(outs).toBe(1);
    // Both new tries of a step drop the login that this ended, so the next step opens a new one.
    const src = readFileSync(join(import.meta.dir, 'plan-row-live.ts'), 'utf8').replace(/\s+/g, ' ');
    expect(src).toContain('if (await endFledLogin(login, () => settleForOfflineWait(ctx, login, stage.id), hpFloorOf, result)) activeSession = null;');
    expect(src).toContain('else if (await endDeadLogin(dead, result, logout) || await endFledLogin(dead, logout, hpFloorOf, result)) { activeSession = null; activeEnded = false; }');
});

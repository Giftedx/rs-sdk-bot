import { expect, test } from 'bun:test';
import { eatGuards, prayerGuards } from './monitors';
import { settle } from './settle';

function makeGuardSession(state: Record<string, unknown>) {
    const events: string[] = [];
    const session: any = {
        name: 'GuardBot',
        tick: () => (state.tick as number | undefined) ?? 10,
        sdk: { getState: () => state },
        ended: Promise.resolve({ reason: 'logged-out' }),
        close: async () => {},
    };
    prayerGuards.set(session, { release: async () => { events.push('prayer-release'); } } as any);
    eatGuards.set(session, { stop: () => { events.push('eat-stop'); } } as any);
    return { session, events };
}

test('settle keeps prayerGuards and eatGuards alive during logout while in combat, under attack, or recently hit, and releases them in finally', async () => {
    const combatCases = [
        { tick: 20, player: { combat: { inCombat: true, lastDamageTick: -1 } }, nearbyNpcs: [], nearbyPlayers: [] },
        { tick: 20, player: { combat: { inCombat: false, lastDamageTick: 10 } }, nearbyNpcs: [], nearbyPlayers: [] },
        { tick: 20, player: { index: 5, combat: { inCombat: false, lastDamageTick: -1 } }, nearbyNpcs: [{ id: 10, hp: 10, targetIndex: 32768 + 5 }], nearbyPlayers: [] },
    ];

    for (const st of combatCases) {
        const { session, events } = makeGuardSession(st);
        let aliveDuringLogout = false;
        await settle([session], true, 'done', {
            log: () => {},
            logout: async s => {
                aliveDuringLogout = prayerGuards.has(s) && eatGuards.has(s) && events.length === 0;
                return 'logged-out';
            },
        });
        expect(aliveDuringLogout).toBe(true);
        expect(events).toEqual(['prayer-release', 'eat-stop']);
        expect(prayerGuards.has(session)).toBe(false);
        expect(eatGuards.has(session)).toBe(false);
    }

    const calm = makeGuardSession({ tick: 50, player: { index: 5, combat: { inCombat: false, lastDamageTick: 10 } }, nearbyNpcs: [], nearbyPlayers: [] });
    let clearedBeforeLogout = false;
    await settle([calm.session], true, 'done', {
        log: () => {},
        logout: async s => {
            clearedBeforeLogout = !prayerGuards.has(s) && !eatGuards.has(s) && calm.events.length === 2;
            return 'logged-out';
        },
    });
    expect(clearedBeforeLogout).toBe(true);
});

test('settle pauses prayer-guard flicks before logoutSession while in combat', async () => {
    const events: string[] = [];
    let resolveEnd!: (v: { reason: string }) => void;
    const ended = new Promise<{ reason: string }>(r => { resolveEnd = r; });
    const session: any = {
        name: 'CombatLogoutBot',
        tick: () => 20,
        sdk: { getState: () => ({ inGame: true, tick: 20, player: { combat: { inCombat: true, lastDamageTick: 19 } }, nearbyNpcs: [], nearbyPlayers: [] }) },
        direct: async (a: { type: string }) => {
            events.push(`direct:${a.type}`);
            if (a.type === 'clickComponent') resolveEnd({ reason: 'logged-out' });
            return { success: true };
        },
        ended,
        close: async () => {},
    };
    prayerGuards.set(session, {
        pauseFlicks: (on: boolean) => { events.push(`pauseFlicks:${on}`); },
        release: async () => { events.push('prayer-release'); },
    } as any);
    eatGuards.set(session, { stop: () => { events.push('eat-stop'); } } as any);

    const ok = await settle([session], true, 'done', { log: () => {} });
    expect(ok).toBe(true);
    expect(events).toEqual(['pauseFlicks:true', 'direct:clickComponent', 'prayer-release', 'eat-stop']);
});

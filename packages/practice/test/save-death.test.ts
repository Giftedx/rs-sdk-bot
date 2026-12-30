import { expect, test } from 'bun:test';
import { armDeath, deathTick, practiceDeath, serveSaveRequest, type SaveWorld } from '../src/save-endpoint';

const player = (username: string, playtime: number, hp = 40) => ({ username, playtime, x: 3200, z: 3201, level: 1, levels: [1, 1, 1, hp], save: () => new Uint8Array([7]) });

test('an armed account gets one lethal hit at its tick, and nobody else does', () => {
    const struck: string[] = [], tick = (...players: ReturnType<typeof player>[]) => deathTick(players, p => struck.push(`${p.username} ${p.playtime}`));
    armDeath('Aiob_7', 100);
    tick(player('aiob_7', 99), player('other', 500));
    expect(practiceDeath('aiob_7')).toBeUndefined();
    tick(player('aiob_7', 100));
    tick(player('aiob_7', 101));
    expect(struck).toEqual(['aiob_7 100']);
    expect(practiceDeath('aiob_7')).toEqual({ clock: 100, at: 100, tile: [3200, 3201, 1], save: new Uint8Array([7]) });
});

test('an account that is dead at that tick dies at the next one with Hitpoints', () => {
    const struck: number[] = [];
    armDeath('aiob_8', 10);
    for (const [at, hp] of [[10, 0], [11, 0], [12, 30]] as const) deathTick([player('aiob_8', at, hp)], p => struck.push(p.playtime));
    expect(struck).toEqual([12]);
});

test('a world that is no parked lockstep takes no death', async () => {
    const before = process.env.SIM_LOCKSTEP;
    delete process.env.SIM_LOCKSTEP;
    try {
        const out = await serveSaveRequest({} as SaveWorld, new Request('http://127.0.0.1/die/aiob_9', { method: 'POST', body: '{"clock":5}' }));
        expect(out.status).toBe(409);
        expect(practiceDeath('aiob_9')).toBeUndefined();
    } finally { if (before !== undefined) process.env.SIM_LOCKSTEP = before; }
});

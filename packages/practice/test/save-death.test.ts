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

test('a second death comes its ticks after the first one, once', () => {
    const struck: number[] = [];
    armDeath('aiob_4', 10, { again: 5 });
    for (const [at, hp] of [[10, 40], [11, 0], [14, 40], [15, 0], [16, 40], [17, 40], [40, 40]] as const) deathTick([player('aiob_4', at, hp)], p => struck.push(p.playtime));
    expect(struck).toEqual([10, 16]);
    expect(practiceDeath('aiob_4')?.second).toEqual({ at: 16, tile: [3200, 3201, 1] });
    expect(() => armDeath('aiob_4', 10, { again: 0 })).toThrow('invalid death');
});

test('the dropped goods of a death are taken for a while, and only when asked', () => {
    const cleared: number[] = [];
    armDeath('aiob_3', 10, { gone: true });
    armDeath('aiob_2', 10);
    for (const at of [9, 10, 11, 50, 51]) deathTick([player('aiob_3', at), player('aiob_2', at)], () => {}, undefined, (p, tile) => { expect([p.username, ...tile]).toEqual(['aiob_3', 3200, 3201, 1]); cleared.push(p.playtime); });
    expect(cleared).toEqual([11, 50]);
});

test('another player kills the account at its first tick in the Wilderness', () => {
    const struck: number[] = [], killed: number[] = [];
    armDeath('aiob_5', 10, { player: true });
    for (const [at, z, level] of [[10, 3519, 0], [11, 3520, 1], [12, 3521, 0], [13, 3522, 0]] as const) {
        deathTick([{ ...player('aiob_5', at), z, level }], p => struck.push(p.playtime), p => killed.push(p.playtime));
    }
    expect([struck, killed]).toEqual([[], [12]]);
    expect(practiceDeath('aiob_5')).toMatchObject({ at: 12, tile: [3200, 3521, 0] });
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

import { expect, test } from 'bun:test';
import { armDeath, deathTick, KILLER_BACK_TICKS, KILLER_TRIES, killerEscapes, practiceDeath, serveSaveRequest, type SaveWorld } from '../src/save-endpoint';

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

test('a hit that leaves Hitpoints comes once, at the first tick with more', () => {
    const struck: number[][] = [];
    armDeath('aiob_10', 10, { leave: 1 });
    for (const [at, hp] of [[10, 1], [11, 48], [12, 1], [13, 90]] as const) deathTick([player('aiob_10', at, hp)], (p, damage) => struck.push([p.playtime, damage]));
    expect(struck).toEqual([[11, 47]]);
    expect(() => armDeath('aiob_10', 10, { leave: 0 })).toThrow('invalid death');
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
    for (const at of [9, 10, 11, 50, 51]) deathTick([player('aiob_3', at), player('aiob_2', at)], () => {}, undefined, undefined, (p, tile) => { expect([p.username, ...tile]).toEqual(['aiob_3', 3200, 3201, 1]); cleared.push(p.playtime); });
    expect(cleared).toEqual([11, 50]);
});

test('another player kills the account at its first tick in the Wilderness', () => {
    const struck: number[] = [], killed: number[] = [];
    armDeath('aiob_5', 10, { player: true });
    for (const [at, z, level, hp] of [[10, 3519, 0, 40], [11, 3520, 1, 40], [12, 3521, 0, 40], [13, 3522, 0, 40], [14, 3522, 0, 0]] as const) {
        expect(practiceDeath('aiob_5')).toBeUndefined();
        deathTick([{ ...player('aiob_5', at, hp), z, level }], p => struck.push(p.playtime), p => killed.push(p.playtime));
    }
    expect([struck, killed]).toEqual([[], [12]]);
    expect(practiceDeath('aiob_5')).toMatchObject({ at: 13, tile: [3200, 3522, 0] });
});

test('an account that escapes the killer has no death, and meets him again later', () => {
    const killed: number[] = [];
    let end: 'escaped' | 'killed' | null = null;
    const tick = (at: number, hp = 40) => deathTick([{ ...player('aiob_6', at, hp), z: 3600, level: 0 }], () => {}, p => { killed.push(p.playtime); end = null; }, () => end);
    armDeath('aiob_6', 10, { player: true });
    tick(10);
    end = 'escaped';
    tick(11);
    expect([practiceDeath('aiob_6'), killerEscapes('aiob_6')]).toEqual([undefined, 1]);
    // Another cause of death between two attacks is not the killer's.
    tick(12, 0);
    expect(practiceDeath('aiob_6')).toBeUndefined();
    tick(11 + KILLER_BACK_TICKS);
    end = 'killed';
    tick(12 + KILLER_BACK_TICKS);
    expect(killed).toEqual([10, 11 + KILLER_BACK_TICKS]);
    expect(practiceDeath('aiob_6')).toMatchObject({ at: 11 + KILLER_BACK_TICKS });
    expect(KILLER_TRIES).toBeGreaterThan(1);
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

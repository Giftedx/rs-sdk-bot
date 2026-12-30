import { expect, test } from 'bun:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseHostedProbe } from '../../../scripts/measure/route-probe';
import { DOOR_SCRIPT, doorClicks, doorOdds, isOpenForm, NEW_AFTER, type DoorAt } from '../src/live-doors';
import { engineCommand } from '../src/stack';

const door = (n: number, open = false): DoorAt => ({ key: `${n} 1 0`, x: n, z: 1, open });
const many = Array.from({ length: 1000 }, (_, i) => door(i));

test('a closed door in view is open or not at the first look, and the seed decides which one', () => {
    const at = (seed: string) => doorClicks({ first: () => 0.4, shut: 0 }, seed)(many, 10).map(d => d.key);
    expect(at('7')).toEqual(at('7'));
    expect(at('7')).not.toEqual(at('8'));
    expect(at('7').length).toBeGreaterThan(330);
    expect(at('7').length).toBeLessThan(470);
});

test('no player opens a door that the account already looks at, and a later visit draws again', () => {
    const clicks = doorClicks({ first: () => 1, shut: 0 }, '7');
    expect(clicks([door(1)], 10)).toHaveLength(1);
    expect(clicks([door(1)], 11)).toHaveLength(0);
    expect(clicks([door(1)], 11 + NEW_AFTER)).toHaveLength(0);
    expect(clicks([door(1)], 12 + 2 * NEW_AFTER)).toHaveLength(1);
});

test('an open door closes in view at the odds of a tick, never at the first look', () => {
    const clicks = doorClicks({ first: () => 0, shut: 0.02 }, '7'), open = many.map(d => ({ ...d, open: true }));
    expect(clicks(open, 1)).toHaveLength(0);
    let shut = 0;
    for (let t = 2; t < 102; t++) shut += clicks(open, t).length;
    expect(shut / 100_000).toBeCloseTo(0.02, 2);
});

test('the other players click only the scripts that swap a door', () => {
    const root = resolve(import.meta.dir, '../../../vendor/rs-sdk/server/content/scripts'), names: string[] = [];
    const walk = (dir: string) => readdirSync(dir).forEach(f => {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (f.endsWith('.rs2')) names.push(...[...readFileSync(p, 'utf8').matchAll(/^\[oploc1,[^\]]+\]/gm)].map(m => m[0]));
    });
    walk(root);
    const swaps = [...new Set(names.filter(n => DOOR_SCRIPT.test(n)))];
    expect(swaps).toHaveLength(18);
    expect(swaps.filter(isOpenForm)).toHaveLength(9);
    // The locked doors and the doors with a rule of a quest stay as the account left them.
    expect(swaps.some(n => /lock|quest|_door_open_and_close/.test(n))).toBe(false);
});

test('the switch reaches the engine process only on request', () => {
    const start = (doors: string | undefined, lockstep = true) =>
        engineCommand(lockstep ? { lockstep: { seed: 7 } } : {}, 8888, 'linux', undefined, false, undefined, undefined, undefined, undefined, doors);
    expect(start('1').cmd.join(' ')).toMatch(/--preload \S*live-doors\.ts/);
    expect(start('hard').env).toMatchObject({ SIM_ENGINE_LIVE_DOORS: 'hard' });
    for (const off of [start(undefined), start('0'), start('1', false)]) expect(off.cmd.join(' ')).not.toContain('live-doors');
    expect(() => doorOdds('2')).toThrow('SIM_LIVE_DOORS');
    expect(parseHostedProbe('--probe druidic-ritual --hydrate-run 12 --set SIM_LIVE_DOORS=1').sets).toEqual(['SIM_LIVE_DOORS=1']);
});

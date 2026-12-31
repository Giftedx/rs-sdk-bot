import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { liveStatusDir } from '../packages/core/src/practice-paths';
import { LIVE_SERVER } from '../packages/core/src/websocket-proxy';
import { OAK_BEAT_ENV } from '../packages/planner/src/specialists';
import { assertThrower, companionJobs } from './specialist-companions';
import { companionName } from './gathering-specialist-lib';

test('a launch at the oaks names one helper that waits ready beside them, and starts no job for it', () => {
    const root = mkdtempSync(join(tmpdir(), 'thrower-'));
    try {
        const write = (o: Record<string, unknown>) => {
            mkdirSync(liveStatusDir(root), { recursive: true });
            writeFileSync(join(liveStatusDir(root), 'ThrowOne.json'), JSON.stringify({
                server: LIVE_SERVER, pos: { x: 3010, z: 3533, level: 0 }, inventory: [{ id: 864, name: 'Bronze knife', count: 1_400 }],
                skills: [{ name: 'Prayer', level: 40 }, { name: 'Ranged', level: 1 }], ...o,
            }));
        };
        const check = (tanks?: string) => () => assertThrower(root, 'Woodcutting', tanks, OAK_BEAT_ENV);
        expect(check()).toThrow('need one helper');
        expect(check('ThrowOne')).toThrow('no status file');
        write({});
        expect(check('ThrowOne')).not.toThrow();
        expect(check('ThrowOne,ThrowTwo')).toThrow('need one helper');
        write({ skills: [{ name: 'Prayer', level: 40 }, { name: 'Ranged', level: 2 }] });
        expect(check('ThrowOne')).toThrow('Ranged is 2');
        write({ pos: { x: 3222, z: 3222, level: 0 } });
        expect(check('ThrowOne')).toThrow('--prepare');
        // Another Woodcutting route needs no helper.
        expect(() => assertThrower(root, 'Woodcutting', undefined, {})).not.toThrow();
        const jobs = companionJobs({ account: 'HaggisWood', board: 'Woodcutting', tanks: 'ThrowOne', requirements: [], runId: 'run', cap: '3200', swingEnv: OAK_BEAT_ENV });
        expect(jobs).toEqual([]);
    } finally { rmSync(root, { recursive: true, force: true }); }
});

test('the run takes its helper from THROWER or from the last companion', () => {
    expect(companionName('THROWER', { THROWER: 'One', TANKS: 'Two' })).toBe('One');
    expect(companionName('THROWER', { TANKS: 'Two' })).toBe('Two');
    expect(companionName('THROWER', { PRACTICE_TANKS: 'Holder, Two' })).toBe('Two');
    expect(companionName('THROWER', {})).toBeUndefined();
});

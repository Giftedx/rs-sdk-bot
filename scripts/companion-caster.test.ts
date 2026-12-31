import { expect, test } from 'bun:test';
import { MINING_BEAT_ENV } from '../packages/planner/src/specialists';
import { MINING_BEAT_KIT } from '../packages/workers/src/logistics/specialist-supply';
import { companionName } from './gathering-specialist-lib';
import { MINING_BEAT_SUPPLIES } from './mining-specialist';
import { companionJobs } from './specialist-companions';

test('the Mining run plays its caster itself, so the caster gets no job', () => {
    const o = { account: 'HaggisMining', board: 'Mining', tanks: 'CastOne', requirements: [], runId: 'run', cap: '4200' };
    expect(companionJobs({ ...o, swingEnv: MINING_BEAT_ENV })).toEqual([]);
    expect(companionName('CASTER', { TANKS: 'CastOne' })).toBe('CastOne');
    expect(companionName('CASTER', { CASTER: 'CastTwo', TANKS: 'CastOne' })).toBe('CastTwo');
});

test('the miner takes the kit that its holder has', () => {
    expect(MINING_BEAT_SUPPLIES).toEqual(Object.fromEntries(MINING_BEAT_KIT.map(i => [i.id, i.count])));
});

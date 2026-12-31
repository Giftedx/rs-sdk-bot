import { expect, test } from 'bun:test';
import { MINING_BEAT_ENV } from '../packages/planner/src/specialists';
import { MINING_BEAT_KIT } from '../packages/workers/src/logistics/specialist-supply';
import type { Session } from '../packages/core/src/inprocess';
import { casterFault } from './companion-caster';
import { companionName, openCompanion } from './gathering-specialist-lib';
import { MINING_BEAT_SUPPLIES } from './mining-specialist';
import { companionJobs } from './specialist-companions';

test('the Mining run plays its caster itself, so the caster gets no job', () => {
    const o = { account: 'HaggisMiner', board: 'Mining', tanks: 'CastOne', requirements: [], runId: 'run', cap: '4200' };
    expect(companionJobs({ ...o, swingEnv: MINING_BEAT_ENV })).toEqual([]);
    expect(companionName('CASTER', { TANKS: 'CastOne' })).toBe('CastOne');
    expect(companionName('CASTER', { CASTER: 'CastTwo', TANKS: 'CastOne' })).toBe('CastTwo');
});

test('the miner takes the kit that its holder has', () => {
    expect(MINING_BEAT_SUPPLIES).toEqual(Object.fromEntries(MINING_BEAT_KIT.map(i => [i.id, i.count])));
});

/** A session of the game with this state, for a check that reads it. */
const inGame = (o: { x: number; z: number; pack: { id: number; name: string; count: number }[]; levels?: Record<string, number> }) => ({
    name: 'Helper', tick: () => 0, onTick: () => () => {},
    sdk: {
        getState: () => ({ player: { worldX: o.x, worldZ: o.z }, equipment: [], inventory: o.pack }),
        getInventory: () => o.pack, getSkill: (k: string) => ({ baseLevel: o.levels?.[k] ?? 1 }),
    },
}) as unknown as Session;

test('a caster without its place or its runes ends the run before the miner logs in', async () => {
    const runes = [{ id: 556, name: 'Air rune', count: 700 }, { id: 558, name: 'Mind rune', count: 700 }], ends: unknown[] = [];
    const open = (s: Session) => openCompanion('CastOne', () => {}, casterFault, {
        open: async () => s, end: async (_all, ok, detail) => { ends.push([ok, detail]); throw Error('ended'); },
    });
    const ready = inGame({ x: 3130, z: 3771, pack: runes });
    expect(await open(ready)).toBe(ready);
    await expect(open(inGame({ x: 3185, z: 3436, pack: runes }))).rejects.toThrow('ended');
    await expect(open(inGame({ x: 3130, z: 3771, pack: runes.slice(0, 1) }))).rejects.toThrow('ended');
    expect(ends).toEqual([[false, expect.stringContaining('not beside the mine')], [false, expect.stringContaining('carries 0 of 700 runes (558)')]]);
});

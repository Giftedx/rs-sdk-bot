import { describe, expect, test } from 'bun:test';
import { legendsFightLog, legendsFightTarget, type LegendsFightHit } from '../src/quest/legends-helpers';

test('an attacking Irvig takes priority over a closer or locked idle copy in single combat', () => {
    const idle = { id: 937, index: 3913, distance: 1, targetIndex: -1, optionsWithIndex: [{ opIndex: 2, text: 'Attack' }] };
    const attacker = { ...idle, index: 3914, targetIndex: 32769 };
    expect(legendsFightTarget([idle, attacker], 3913, 1, 7300)).toBe(attacker);
    expect(legendsFightTarget([idle, { ...attacker, distance: 4 }], -1, 1, 7124)?.index).toBe(3914);
    expect(legendsFightTarget([idle, attacker], 3913, 2, 7300)).toBe(idle);
    expect(legendsFightTarget([idle, attacker], 3913, undefined, 7300)).toBe(idle);
    expect(legendsFightTarget([idle, { ...attacker, targetIndex: -1 }], 3914, 1, 7300)?.index).toBe(3914);
    expect(legendsFightTarget([idle, { ...attacker, reachable: false }], 3913, 1, 7300)).toBe(idle);
    expect(legendsFightTarget([idle, { ...attacker, hp: 0, lastCombatTick: 7299 }], 3913, 1, 7300)).toBe(idle);
    expect(legendsFightTarget([], 3913, 1, 7300)).toBeUndefined();
});

const hit = (tick: number, targetIndex: number, damage = 5): LegendsFightHit =>
    ({ tick, type: 'damage_dealt', damage, sourceType: 'player', targetType: 'npc', targetIndex });

describe('legendsFightLog', () => {
    test('a phase per NPC instance: sighting, first hit, end, hits and the late ticks over the weapon cycle', () => {
        const log = legendsFightLog('final', { 934: 'nez', 936: 'san' }, 100, 4);
        const events: LegendsFightHit[] = [];
        // Nezikchened in view for 12 ticks with no hit (the chant), then no NPC for 2 ticks.
        for (let t = 100; t < 112; t++) expect(log.observe(t, [{ index: 5, id: 934, hp: 150 }], events)).toEqual([]);
        const nez = log.observe(112, [], events);
        expect(nez).toHaveLength(1);
        expect(JSON.parse(nez[0]!.replace('LEGENDS_FIGHT_PHASE ', ''))).toMatchObject({ npc: 'nez', seen: 0, firstHit: null, gone: 12, hits: 0, late: 8 });
        log.observe(113, [], events);
        // San from 114: hits at 116, 120 and 130 (6 ticks late); the hit of 130 leaves him at 0 hitpoints, so he ends there.
        let san: string[] = [];
        for (let t = 114; t <= 130; t++) {
            if ([116, 120, 130].includes(t)) events.push(hit(t, 9, 10));
            san = log.observe(t, [{ index: 9, id: 936, hp: t < 130 ? 50 : 0 }], events);
        }
        expect(JSON.parse(san[0]!.replace('LEGENDS_FIGHT_PHASE ', ''))).toMatchObject({ npc: 'san', seen: 14, firstHit: 16, gone: 30, hits: 3, dmg: 30, late: 6 });
        expect(log.observe(131, [], events)).toEqual([]);
        const end = log.end();
        expect(JSON.parse(end.at(-1)!.replace('LEGENDS_FIGHT_END ', ''))).toMatchObject({ fight: 'final', ticks: 31, phases: 2, noTarget: 4, hits: 3, dmg: 30, late: 14 });
    });

    test('an event is counted once although the state keeps it for several ticks', () => {
        const log = legendsFightLog('nez', { 934: 'nez' }, 0, 4);
        const events = [hit(2, 1), hit(6, 1)];
        for (let t = 0; t <= 8; t++) log.observe(t, [{ index: 1, id: 934, hp: 100 }], events);
        const out = log.end();
        expect(JSON.parse(out[0]!.replace('LEGENDS_FIGHT_PHASE ', ''))).toMatchObject({ hits: 2, dmg: 10, firstHit: 2, late: 0 });
    });
});

describe('legendsFightLog struck', () => {
    test('an instance counts as struck from its first hit of the player, also after it left the view', () => {
        const log = legendsFightLog('final', { 936: 'san' }, 0, 4);
        const events: LegendsFightHit[] = [];
        log.observe(0, [{ index: 3, id: 936, hp: 120 }], events);
        expect(log.struck(3)).toBe(false);
        events.push(hit(1, 3));
        log.observe(1, [{ index: 3, id: 936, hp: 115 }], events);
        expect(log.struck(3)).toBe(true);
        log.observe(2, [], events);
        expect(log.struck(3)).toBe(true);
        expect(log.struck(4)).toBe(false);
    });
});

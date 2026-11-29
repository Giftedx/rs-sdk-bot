import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildFloorReport, meter, parseFloorJson } from '../../packages/practice/src/floor-lib';
import { checkFloorDrift, type HaggisBoardsDoc } from './floor-drift-check';

describe('floor-lib FLOOR_JSON and floor-drift-check', () => {
    test('buildFloorReport and parseFloorJson round-trip structured FLOOR_JSON payloads', () => {
        const fakeSession = { tick: () => 200 } as never;
        const m = meter(fakeSession, 'Smithing');
        m.t0 = 100;
        m.actions = 20;
        m.sent = 25;
        m.refused = 1;
        m.perTickSent.set(101, 2);
        m.bands.set('gold', { xp: 43770, ticks: 100, actions: 20 });

        const rep = buildFloorReport(m, { level: 99, xp: 43770, ticks: 100 });
        expect(rep.skill).toBe('Smithing');
        expect(rep.xpPerTick).toBe(437.7);
        expect(rep.maxSentInTick).toBe(2);
        expect(rep.bands).toEqual([{ name: 'gold', xp: 43770, ticks: 100, actions: 20, xpPerTick: 437.7, actionsPerTick: 0.2 }]);

        const parsed = parseFloorJson(`run1 START 1 2 0\nrun1 FLOOR_JSON ${JSON.stringify(rep)}\nRESULT ok`);
        expect(parsed).toEqual([rep]);
    });

    test('checkFloorDrift detects rate drift against board targets and reports zero missing scripts on haggis-boards.json', () => {
        const repoRoot = resolve(import.meta.dir, '..', '..');
        const boards = JSON.parse(readFileSync(resolve(repoRoot, 'packages/planner/src/haggis-boards.json'), 'utf8')) as HaggisBoardsDoc;

        const clean = checkFloorDrift(
            [{
                skill: 'Smithing', level: 99, xp: 983500, ticks: 2247, xpPerTick: 437.7,
                actions: 700, actionsPerTick: 0.31, sent: 700, refused: 0, sentPerActiveTick: 1, maxSentInTick: 1,
                levelTicks: 0, levelClears: 0, bankTicks: 0, bankCycles: 27, bands: [],
                boardId: 'superheat',
            }],
            boards,
            { rootDir: repoRoot },
        );
        expect(clean.missingScripts).toEqual([]);
        expect(clean.rateDrifts).toEqual([]);
        expect(clean.ok).toBe(true);

        const drifted = checkFloorDrift(
            [{
                skill: 'Smithing', level: 99, xp: 983500, ticks: 3000, xpPerTick: 327.8,
                actions: 700, actionsPerTick: 0.23, sent: 700, refused: 0, sentPerActiveTick: 1, maxSentInTick: 1,
                levelTicks: 0, levelClears: 0, bankTicks: 0, bankCycles: 27, bands: [],
                boardId: 'superheat',
            }],
            boards,
            { rootDir: repoRoot },
        );
        expect(drifted.ok).toBe(false);
        expect(drifted.rateDrifts).toHaveLength(1);
        expect(drifted.rateDrifts[0]!.activityId).toBe('superheat');
    });
});

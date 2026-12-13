import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { ARRAV_SPOTS, onceStart, runQuestArrav, seesPartner } from './quest-arrav';
import { wildernessLevel } from '../../packages/core/src/prayer-guard';

describe('Shield of Arrav quest script', () => {
    test('the helper sees the exact login in its displayed form', () => {
        expect(seesPartner([{ name: 'Iron Test' }], 'Iron_Test')).toBe(true);
        expect(seesPartner([{ name: 'IronTest' }, { name: 'Iron Test2' }], 'Iron_Test')).toBe(false);
    });
    test('importing quest-arrav is side-effect free outside main or QUEST_SESSION', () => {
        expect(typeof runQuestArrav).toBe('function');
        const source = readFileSync('scripts/generated/quest-arrav.ts', 'utf8');
        expect(source).toContain('if (import.meta.main || !!(globalThis as { QUEST_SESSION?: unknown }).QUEST_SESSION)');
    });

    test('native Shield of Arrav content contract matches script IDs, doors, and non-teleport exit path', () => {
        const pack = readFileSync('vendor/rs-sdk/server/content/pack/obj.pack', 'utf8');
        for (const [id, name] of [
            [757, 'the_shield_of_arrav'],
            [759, 'phoenixkey2'],
            [761, 'intelligence_report'],
            [763, 'arravshield1'],
            [765, 'arravshield2'],
            [767, 'phoenix_crossbow'],
            [769, 'arravcertificate'],
        ] as const) {
            expect(pack).toMatch(new RegExp(`^${id}=${name}$`, 'm'));
        }
        const source = readFileSync('scripts/generated/quest-arrav.ts', 'utf8');
        expect(source).toContain("if (!q.canCast('magic:varrock_teleport'))");
        expect(source).toContain('worldZ ?? 9999) < LOC.baDoor.z');
    });

    test('every Shield of Arrav location including the Varrock cellar stays strictly outside the Wilderness', () => {
        expect(ARRAV_SPOTS.length).toBeGreaterThan(10);
        for (const spot of ARRAV_SPOTS) {
            expect(wildernessLevel(spot.x, spot.z)).toBe(0);
        }
    });

    test('helper withdraws banked coins for Baraek and filters ground loot through canSessionLootGroundItem', () => {
        const source = readFileSync('scripts/generated/quest-arrav.ts', 'utf8');
        expect(source).toContain('q.cnt(995) < 20');
        expect(source).toContain('withdrawItem');
        expect(source).toContain('canSessionLootGroundItem(q.s, g)');
    });

    test('onceStart runs its start once and gives every caller the same promise', async () => {
        let starts = 0;
        const start = onceStart(async () => ++starts);
        const a = start(), b = start();
        expect(a).toBe(b);
        expect(await a).toBe(1);
        expect(await start()).toBe(1);
        expect(starts).toBe(1);
    });

    test('the main logs in at the helper\'s last stretch, not beside the helper\'s whole Phoenix part', () => {
        const source = readFileSync('scripts/generated/quest-arrav.ts', 'utf8');
        const crossbows = source.indexOf("q.milestone('h-crossbows');");
        expect(source.indexOf('lastStretch();', crossbows)).toBeGreaterThan(crossbows);
        expect(source.indexOf('lastStretch();', crossbows)).toBeLessThan(source.indexOf("q.milestone('h-ready');"));
        // One openQuest for the main, inside the once-started mainReady; the helper's part starts it.
        expect(source.match(/openQuest\(\{ name: MAIN/g)?.length).toBe(1);
        expect(source.indexOf('const mainReady = onceStart(')).toBeLessThan(source.indexOf('openQuest({ name: MAIN'));
        expect(source).toContain('helperPart(h, () => { mainReady().catch(() => {}); })');
        expect(source).not.toContain('mainPrep(),');
    });
});

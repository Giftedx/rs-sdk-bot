import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { ARRAV_SPOTS, arravPartnerRefusals, onceStart, runQuestArrav, seesPartner } from './quest-arrav';
import { wildernessLevel } from '../../packages/core/src/prayer-guard';
import { GANG_PRESETS } from '../../packages/practice/src/presets-gang';

describe('Shield of Arrav quest script', () => {
    test('the helper sees the exact login in its displayed form', () => {
        expect(seesPartner([{ name: 'Iron Test' }], 'Iron_Test')).toBe(true);
        expect(seesPartner([{ name: 'IronTest' }, { name: 'Iron Test2' }], 'Iron_Test')).toBe(false);
    });
    test('a helper whose Phoenix side is done or started elsewhere refuses before its first walk', () => {
        expect(arravPartnerRefusals('not started', 0, 0)).toEqual([]);
        expect(arravPartnerRefusals(undefined, 0, 0)).toEqual([]);
        expect(arravPartnerRefusals('unknown', 0, 0)).toEqual([]);
        // Mightyrod: the HaggisIron Hero's Quest Phoenix partner, so its Phoenix side is complete.
        expect(arravPartnerRefusals('complete', 0, 0)).toEqual(['Shield of Arrav complete: the Phoenix chest gives no second half']);
        expect(arravPartnerRefusals('started', 1, 0)).toEqual(['Shield of Arrav started without the key and the Phoenix half: the helper part starts at Reldo']);
        // A staged helper (a --prepare-helper pre-stage passed) holds both items: it serves.
        expect(arravPartnerRefusals('started', 1, 1)).toEqual([]);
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

    test('the main logs in only when the helper is back at the store door with the weaponsmaster dead', () => {
        const source = readFileSync('scripts/generated/quest-arrav.ts', 'utf8');
        // Route chain 50261125121 seed 7: the main was started first and stood 18 ticks at the store for the helper.
        const store = source.slice(source.indexOf('async function helperStore'), source.indexOf('async function helperPart'));
        expect(store).not.toMatch(/waitUntil/);
        expect(store.indexOf("q.milestone('h-kill')")).toBeLessThan(store.indexOf("q.milestone('h-ready')"));
        const body = source.slice(source.indexOf('if (!staged) await helperPart(h);'));
        expect(body.indexOf('await helperStore(h);')).toBeGreaterThan(0);
        expect(body.indexOf('startMain();')).toBeGreaterThan(body.indexOf('await helperStore(h);'));
        expect(body.indexOf('await mainReady();')).toBeGreaterThan(body.indexOf('startMain();'));
        // A main already online starts at once; that is the only start before the helper is ready.
        const early = source.slice(0, source.indexOf('if (!staged) await helperPart(h);'));
        expect(early.match(/startMain\(\);/g)?.length).toBe(1);
        expect(early).toContain('if (mainOnline && !PREPARE) startMain();');
        // A plan row's pooled main is online too (route chain 50271303922 seed 7: no main command from t=19995 to t=20052).
        expect(early).toContain('const mainOnline = mainSession !== undefined || accountOnline(MAIN);');
        // It starts before the helper's login: route chain 50268999170 started it after, and the main stood 42-44
        // ticks idle while the helper logged in.
        expect(early.indexOf('if (mainOnline && !PREPARE) startMain();')).toBeLessThan(early.indexOf('openQuest({ name: HELPER'));
        // The handed-over main session is taken before the helper's login (the handoff ends after 60 s; route chain
        // 50267156882 seed 7 booted the helper in 133 s and logged the main in again after the helper's store part).
        const run = source.slice(source.indexOf('export async function runQuestArrav'));
        expect(run.indexOf('.QUEST_SESSION;')).toBeGreaterThan(0);
        expect(run.indexOf('.QUEST_SESSION;')).toBeLessThan(run.indexOf('openQuest({ name: HELPER'));
        expect(source).toContain('openQuest({ name: MAIN, session: mainSession,');
        // A pre-staged helper (it holds the key and the Phoenix half) skips its Phoenix part.
        expect(source).toContain('const staged = READY || (h.has(ITEM.key) && h.has(ITEM.half1));');
        // One openQuest for the main, inside the once-started mainReady.
        expect(source.match(/openQuest\(\{ name: MAIN/g)?.length).toBe(1);
        expect(source.indexOf('const mainReady = onceStart(')).toBeLessThan(source.indexOf('openQuest({ name: MAIN'));
        expect(source).not.toContain('mainPrep(),');
    });

    test('the practice staged partner stands where --prepare-helper ends: the weapon store door', () => {
        const source = readFileSync('scripts/generated/quest-arrav.ts', 'utf8');
        expect(source).toContain('store: { x: 3251, z: 3386 },');
        expect(source).toContain("await q.walk('store door', [{ x: AT.store.x, z: AT.store.z, tol: 0 }]);\n    q.milestone('h-store');");
        expect(GANG_PRESETS.quest_arrav_staged!.position).toEqual({ x: 3251, z: 3386, level: 0 });
        expect(GANG_PRESETS.quest_arrav_staged!.inventory!.map(i => i.id).sort()).toEqual([757, 759, 763]);
    });

    test('the Iron Man main trades only partner-quest items and takes the crossbows itself', () => {
        const source = readFileSync('scripts/generated/quest-arrav.ts', 'utf8');
        const trades = [...source.matchAll(/bot\.trade\([^;]+;/g)].map(m => m[0]);
        expect(trades.length).toBe(2);
        for (const t of trades) expect(t).not.toMatch(/crossbow/i);
        expect(trades[0]).toContain('/^key$/i');
        expect(trades[0]).toContain('/^broken shield$/i');
        expect(trades[1]).toContain('/^certificate$/i');
        // The main's own pickups after the key trade; the helper only kills the weaponsmaster.
        const trade = source.indexOf("q.milestone('trade');");
        expect(source.indexOf('await takeCrossbows(q);', trade)).toBeGreaterThan(trade);
        expect(source.match(/takeCrossbows\(/g)?.length).toBe(2);
    });
});

import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { ARRAV_CURATOR_PLAN, ARRAV_KATRINE1_PLAN, ARRAV_KATRINE2_PLAN, ARRAV_KING_PLAN, ARRAV_SPOTS, ARRAV_TRAMP_PLAN, arravJournalStage, helperMeets, arravPartnerRefusals, arravTraded, helperClaimsReward, helperRestTarget, leaveHelperTutorial, onceStart, runQuestArrav, seesPartner, shouldHelperClearWeaponsmaster } from './quest-arrav';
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
        // With its journal read, a started Phoenix helper resumes (or traded its items before); a Black Arm one refuses.
        expect(arravPartnerRefusals('started', 0, 0, { black: 0, phoenix: 4, complete: false })).toEqual([]);
        expect(arravPartnerRefusals('started', 0, 0, { black: 0, phoenix: 9, complete: false })).toEqual([]);
        expect(arravPartnerRefusals('started', 0, 0, { black: 1, phoenix: 0, complete: false })).toHaveLength(1);
    });

    test('a weak helper rests to full before Jonny the Beard, and a strong one does not wait for its last hitpoints', () => {
        expect(helperRestTarget(10)).toBe(10);
        expect(helperRestTarget(9)).toBe(9);
        expect(helperRestTarget(99)).toBe(10);
    });

    // Journal lines of quest_blackarmgang/scripts/blackarmgang_journal.rs2, as the client shows them.
    const page = (...lines: string[]) => lines.map(l => `@dbl@${l}`).join(' ');
    test('the journal gives each Black Arm and Phoenix stage', () => {
        expect(arravJournalStage(page("I can start this quest by speaking to @dre@Reldo@dbl@ in @dre@Varrock's|Palace Library"))).toEqual({ black: 0, phoenix: 0, complete: false });
        expect(arravJournalStage(page('@str@To start this quest, I spoke to the Tramp in Varrock.|', 'He directed me to speak to @dre@Katrine@dbl@ in the @dre@gang HQ@dbl@.|'))!.black).toBe(1);
        expect(arravJournalStage(page('@str@He directed me to speak to Katrine in the Gang|@str@Headquarters.|',
            'I spoke to @dre@Katrine@dbl@ in the @dre@Black Arm Gang Headquarters.|@dbl@She offered to let me join the gang in return for|',
            'stealing two @dre@Phoenix Crossbows@dbl@ from the @dre@Phoenix Gang.@dbl@|'))!.black).toBe(2);
        expect(arravJournalStage(page('@str@I spoke to Katrine in the Black Arm Gang Headquarters.|@str@She offered to let me join the gang in return for|',
            'With the help of a @dre@Fellow Adventurer@dbl@, I was able to obtain|two @dre@Phoenix Crossbows@dbl@. @dbl@I gave them to @dre@Katrine@dbl@ and she|',
            'allowed me to join the @dre@Black Arm Gang@dbl@. I can now search|the @dre@Gang Headquarters@dbl@ for the @dre@Shield of Arrav@dbl@.|'))!.black).toBe(3);
        expect(arravJournalStage(page('@dre@Reldo@dbl@ says there is a @dre@quest@dbl@ hidden in one of the books in|'))!.phoenix).toBe(1);
        expect(arravJournalStage(page('I should ask @dre@Reldo@dbl@ in the @dre@Varrock palace library@dbl@ if he knows anything more about this.|'))!.phoenix).toBe(2);
        expect(arravJournalStage(page('@dre@Baraek@dbl@, knows about the @dre@Phoenix Gang@dbl@. I should speak to|him next.|'))!.phoenix).toBe(3);
        expect(arravJournalStage(page('as the @dre@VTAM Corporation@dbl@. I should find them and join.|'))!.phoenix).toBe(4);
        expect(arravJournalStage(page('join the @dre@Gang@dbl@ in return for killing @dre@Jonny the Beard@dbl@ and|'))!.phoenix).toBe(8);
        expect(arravJournalStage(page('gave this @dre@Report@dbl@ to @dre@Straven@dbl@ and he allowed me to join the|@dre@Phoenix Gang@dbl@. I can now search'))!.phoenix).toBe(9);
        expect(arravJournalStage(page('@red@QUEST COMPLETE!'))!.complete).toBe(true);
        expect(arravJournalStage('')).toBeUndefined();
    });
    test('a joined Phoenix helper with no key and no half traded them to the main', () => {
        const joined = { black: 0, phoenix: 9, complete: false };
        expect(arravTraded(joined, 0, 0)).toBe(true);
        expect(arravTraded(joined, 1, 1)).toBe(false);
        expect(arravTraded({ ...joined, phoenix: 8 }, 0, 0)).toBe(false);
        expect(arravTraded(undefined, 0, 0)).toBe(false);
    });
    test('an Iron Man main finishes alone: the helper logs out after the trade and claims nothing', () => {
        expect(helperClaimsReward('NotHaggis', {})).toBe(false);
        expect(helperClaimsReward('Practice1', { IRONMAN_LIVE_STAGE: '1' })).toBe(false);
        expect(helperClaimsReward('Practice1', { IRONMAN_ELIGIBLE: '1' })).toBe(false);
        expect(helperClaimsReward('Haggis', {})).toBe(true);
        // No walk, wait or result of the helper can end or hold the quest of an Iron Man main.
        const source = readFileSync('scripts/generated/quest-arrav.ts', 'utf8');
        const tail = source.slice(source.indexOf('const helperTail ='));
        expect(tail.indexOf('if (!helperClaims)')).toBeLessThan(tail.indexOf("h.walk('helper to king'"));
        expect(tail).toContain('const certFirst = helperClaims &&');
        expect(tail).toContain('if (helperClaims && !certFirst)');
        expect(tail).toContain('mainDone() && (!helperClaims ||');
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

    test('an account that was stopped on the upper floor of the weapon store goes on there', () => {
        const source = readFileSync('scripts/generated/quest-arrav.ts', 'utf8');
        const up = source.slice(source.indexOf('const storeUp = async'), source.indexOf('async function helperStore'));
        expect(up.indexOf('if (q.lvl() === 1) return;')).toBeGreaterThan(0);
        expect(up.indexOf('if (q.lvl() === 1) return;')).toBeLessThan(up.indexOf("q.walk('store door'"));
        expect(source.match(/await storeUp\(q, [01]\);/g)).toEqual(['await storeUp(q, 0);', 'await storeUp(q, 1);']);
    });

    test('the main logs in only when the helper is back at the store door with the weaponsmaster dead', () => {
        const source = readFileSync('scripts/generated/quest-arrav.ts', 'utf8');
        // Route chain 50261125121 seed 7: the main was started first and stood 18 ticks at the store for the helper.
        const store = source.slice(source.indexOf('async function helperStore'), source.indexOf('async function helperPart'));
        expect(store).not.toMatch(/waitUntil/);
        expect(store.indexOf("q.milestone('h-kill')")).toBeLessThan(store.indexOf("q.milestone('h-ready')"));
        const body = source.slice(source.indexOf('if (!staged) await helperPart(h, hStage?.phoenix ?? 0);'));
        expect(body.indexOf('await helperStore(h);')).toBeGreaterThan(0);
        expect(body.indexOf('startMain();')).toBeGreaterThan(body.indexOf('await helperStore(h);'));
        expect(body.indexOf('await mainReady();')).toBeGreaterThan(body.indexOf('startMain();'));
        // A main already online starts at once; that is the only start before the helper is ready.
        const early = source.slice(0, source.indexOf('if (!staged) await helperPart(h, hStage?.phoenix ?? 0);'));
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
        expect(source).toContain('const staged = READY || traded || (h.has(ITEM.key) && h.has(ITEM.half1));');
        // One openQuest for the main, inside the once-started mainReady.
        expect(source.match(/openQuest\(\{ name: MAIN/g)?.length).toBe(1);
        expect(source.indexOf('const mainReady = onceStart(')).toBeLessThan(source.indexOf('openQuest({ name: MAIN'));
        expect(source).not.toContain('mainPrep(),');
    });

    test('the practice staged partner stands where --prepare-helper ends: the weapon store door', () => {
        const source = readFileSync('scripts/generated/quest-arrav.ts', 'utf8');
        expect(source).toContain('store: { x: 3251, z: 3386 },');
        expect(source).toContain("await helperToMeeting(q);\n    q.milestone('h-store');");
        expect(GANG_PRESETS.quest_arrav_staged!.position).toEqual({ x: 3251, z: 3386, level: 0 });
        expect(helperMeets({ attack: 99, strength: 99, defence: 99, hitpoints: 99 })).toEqual({ x: 3251, z: 3386 });
        expect(GANG_PRESETS.quest_arrav_staged!.inventory!.map(i => i.id).sort()).toEqual([757, 759, 763]);
    });

    test('a weak helper trades beside the tramp, where no attacker comes', () => {
        const at = helperMeets({ attack: 1, strength: 1, defence: 1, hitpoints: 13 });
        expect(at).toEqual({ x: 3209, z: 3391 });
        // [name, hunt range, level, x, z, plane, ...] of each attacker. A wander range is 5, and 12 for the Mugger
        // (varrock.npc). Its hunt range is 5.
        const hunt = JSON.parse(readFileSync('packages/dashboard/client-assets/npc-hunt.json', 'utf8')) as [string, number, number, number[]][];
        const reach = (x: number, z: number) => hunt.filter(([name, range, , spots]) => spots.some((_, i) => i % 3 === 0 && spots[i + 2] === 0
            && Math.max(Math.abs(spots[i]! - x), Math.abs(spots[i + 1]! - z)) <= (name === 'Mugger' ? 17 : range + 7))).map(h => h[0]);
        expect(reach(at.x, at.z)).toEqual([]);
        expect(reach(3251, 3386)).toContain('Mugger');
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

    test('Shield of Arrav talk-plans match RS2 tramp, Katrine, Curator, and King Roald dialogs', () => {
        expect(ARRAV_TRAMP_PLAN).toEqual(['R', 2485, 'R', 'R', 2462, 'R', 'R', 'R']);
        expect(ARRAV_KATRINE1_PLAN).toHaveLength(23);
        expect([ARRAV_KATRINE1_PLAN[2], ARRAV_KATRINE1_PLAN[5], ARRAV_KATRINE1_PLAN[8], ARRAV_KATRINE1_PLAN[13], ARRAV_KATRINE1_PLAN[20]])
            .toEqual([2471, 2471, 2471, 2461, 2461]);
        expect(ARRAV_KATRINE2_PLAN).toHaveLength(4);
        expect(ARRAV_CURATOR_PLAN).toHaveLength(12);
        expect(ARRAV_KING_PLAN).toHaveLength(7);
    });

    test('only a combat-ready helper clears Weaponsmaster, and resume/prepare recover safely', () => {
        expect(shouldHelperClearWeaponsmaster({ attack: 99, strength: 99, defence: 99, hitpoints: 99 })).toBe(true);
        expect(shouldHelperClearWeaponsmaster({ attack: 30, strength: 30, defence: 1, hitpoints: 35 })).toBe(true);
        // RearGuard (dead at Weaponsmaster on DeadHaggis plan-19) and boundary misses.
        expect(shouldHelperClearWeaponsmaster({ attack: 3, strength: 24, defence: 1, hitpoints: 17 })).toBe(false);
        expect(shouldHelperClearWeaponsmaster({ attack: 29, strength: 30, defence: 30, hitpoints: 35 })).toBe(false);
        expect(shouldHelperClearWeaponsmaster({ attack: 30, strength: 29, defence: 30, hitpoints: 35 })).toBe(false);
        expect(shouldHelperClearWeaponsmaster({ attack: 30, strength: 30, defence: 30, hitpoints: 34 })).toBe(false);
        const source = readFileSync('scripts/generated/quest-arrav.ts', 'utf8');
        expect(source).toContain('if (shouldHelperClearWeaponsmaster(helperLevels(h))) await helperStore(h);');
        expect(source).toContain("await q.talk('straven spare', NPC.straven, [], () => q.has(ITEM.key), AT.straven);");
        expect(source).toContain('if (mainStage < 3 && !q.has(ITEM.half1) && q.cnt(ITEM.cert) < 2)');
        expect(source).not.toContain("if (traded) return await h.end(true, 'phoenix-traded');");
    });

    test('leaveHelperTutorial skips Tutorial Island when spawned there and is a no-op on mainland', async () => {
        const skipped: number[] = [];
        const milestones: string[] = [];
        const fakeSession = { tick: () => 5 } as any;
        const skip = async (_s: any, deadlineTick: number) => { skipped.push(deadlineTick); };
        expect(await leaveHelperTutorial({ s: fakeSession, pos: () => ({ worldX: 3222, worldZ: 3218, level: 0 }), milestone: m => milestones.push(m) }, skip)).toBe(false);
        expect(skipped).toEqual([]);
        expect(milestones).toEqual([]);
        expect(await leaveHelperTutorial({ s: fakeSession, pos: () => ({ worldX: 3093, worldZ: 3112, level: 0 }), milestone: m => milestones.push(m) }, skip)).toBe(true);
        expect(skipped).toEqual([125]);
        expect(milestones).toEqual(['h-tutorial']);
        const source = readFileSync('scripts/generated/quest-arrav.ts', 'utf8');
        expect(source).toContain('await leaveHelperTutorial(q);');
    });
});

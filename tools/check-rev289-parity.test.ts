import { expect, test } from 'bun:test';
import { mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import {
    checkCoreAndKnowledgeCodeParity,
    checkDashboardAssetsParity,
    checkKnowledgeParity,
    checkPlannerRouterPracticeParity,
    checkQuestReqs,
    checkScriptsParity,
    checkSkillsList,
    checkSpellsList,
    findScriptParityIssues,
    isPublicSkillIcon,
    loadRev289Baseline,
    runRev289Parity,
    validateItemIds,
} from './check-rev289-parity';

const repoRoot = resolve(import.meta.dir, '..');
const baseline = loadRev289Baseline(repoRoot);

test('loadRev289Baseline parses authoritative SDK content counts', () => {
    expect(baseline.maxObjId).toBe(4999);
    expect(baseline.objById.size).toBe(4887);
    expect(baseline.maxNpcId).toBe(2047);
    expect(baseline.npcById.size).toBe(1993);
    expect(baseline.maxLocId).toBe(7999);
    expect(baseline.locById.size).toBe(6765);
    expect(baseline.skills.size).toBe(20);
    expect(baseline.prayers.size).toBe(15);
    expect(baseline.spells.size).toBe(81);
    expect(baseline.skills.has('slayer')).toBe(true);
    expect(baseline.prayers.has('smite')).toBe(false);
    expect(baseline.spells.has('teleblock')).toBe(false);
    expect(baseline.spells.has('ice barrage')).toBe(true);
});

test('public hiscore display data cannot enable Slayer gameplay or a substitute icon in the practice pack', () => {
    expect(isPublicSkillIcon('skill-slayer.png', new Uint8Array([1]))).toBe(false);
    const path = 'packages/planner/src/scout.ts';
    const oldPack = { ...baseline, skills: new Set([...baseline.skills].filter(s => s !== 'slayer')) };
    expect(findScriptParityIssues(path, "train('Slayer');", baseline, 'planner')).toEqual([]);
    const invalid = "export const HISCORE_SKILLS: readonly (string | null)[] = ['Slayer', 'Runecraft'];";
    expect(findScriptParityIssues(path, invalid, oldPack, 'planner')).toHaveLength(1);
    expect(findScriptParityIssues(path, "train('Slayer');", oldPack, 'planner')).toHaveLength(1);
    expect(checkSkillsList(['Slayer'], oldPack, path, 'practice')).toHaveLength(1);
});

test('a newly imported weapon must match the SDK id and name', () => {
    const weapons = 'const gear = [4151, 4153];';
    const labels = 'const gear = ["Abyssal whip", /^granite maul$/i];';
    expect(findScriptParityIssues('scripts/gear.ts', labels, baseline)).toEqual([]);
    expect(findScriptParityIssues('scripts/gear.ts', labels, { ...baseline, objNameById: new Map([[4153, 'Other']]) })).toHaveLength(2);
    expect(findScriptParityIssues('scripts/gear.ts', weapons, baseline)).toEqual([]);
    expect(findScriptParityIssues('scripts/gear.ts', weapons, { ...baseline, objNameById: new Map([[4151, 'Other']]) })).toHaveLength(2);
});

test('planner supply names must agree with the pinned item id, including Slayer weapons', () => {
    const root = mkdtempSync(join(tmpdir(), 'planner-items-'));
    try {
        const dir = join(root, 'packages/planner');
        mkdirSync(dir, { recursive: true });
        const file = join(dir, 'supplies.json');
        const check = (itemId: number) => {
            writeFileSync(file, JSON.stringify({ supplies: [{ itemId, item: 'abyssal whip' }] }));
            return checkPlannerRouterPracticeParity(root, baseline);
        };
        expect(check(4151)).toEqual([]);
        expect(check(4153)).toHaveLength(1);
        expect(checkPlannerRouterPracticeParity(root, { ...baseline, objNameById: new Map() })).toHaveLength(1);
    } finally { rmSync(root, { recursive: true, force: true }); }
});

test('knowledge/ passes strict Rev 289 parity', () => {
    expect(checkKnowledgeParity(repoRoot, baseline)).toEqual([]);
}, 20_000);

test('packages/dashboard/client-assets/ passes strict Rev 289 parity', () => {
    expect(checkDashboardAssetsParity(repoRoot, baseline)).toEqual([]);
}, 20_000);

test('--strict mode passes with zero errors and zero warnings on the repo and fails when cross-worker holes exist', () => {
    const strictLive = runRev289Parity({ repoRoot, strict: true });
    expect(strictLive.ownedIssues).toEqual([]);
    expect(strictLive.crossIssues).toEqual([]);
    expect(strictLive.passed).toBe(true);

    // Simulate both open cross-worker warnings failing --strict and cleared strict parity passing on a temp fixture.
    const tmp = mkdtempSync(join(tmpdir(), 'rev289-strict-'));
    try {
        mkdirSync(join(tmp, 'scripts'), { recursive: true });
        writeFileSync(join(tmp, 'scripts', 'clean.ts'), `const SHARK = { id: 385, count: 1 };\nexport const XP = Math.pow(2, 10 / 10);\n`);
        const ownedOnly = checkScriptsParity(tmp, baseline, { includeCrossWorker: true, crossWorkerFiles: new Set() });
        expect(ownedOnly).toEqual([]);

        writeFileSync(join(tmp, 'scripts', 'gather-essence.ts'), `const PURE_ESSENCE = 7936;\n`);
        const crossOnly = checkScriptsParity(tmp, baseline, { includeCrossWorker: false, crossWorkerFiles: new Set(['scripts/gather-essence.ts']) });
        expect(crossOnly).toEqual([]);
        const strictCrossIssues = checkScriptsParity(tmp, baseline, { includeCrossWorker: true, crossWorkerFiles: new Set(['scripts/gather-essence.ts']) })
            .filter(i => i.scope === 'cross-worker');
        expect(strictCrossIssues.length).toBeGreaterThan(0);

        const flaggedWhenCleared = checkScriptsParity(tmp, baseline, { includeCrossWorker: true, crossWorkerFiles: new Set() });
        expect(flaggedWhenCleared.map(i => i.scope)).toEqual(['scripts']);

        writeFileSync(join(tmp, 'scripts', 'gather-essence.ts'), `const RUNE_ESSENCE = { id: 1436, count: 28 };\n`);
        const cleanAfterFix = checkScriptsParity(tmp, baseline, { includeCrossWorker: true, crossWorkerFiles: new Set() });
        expect(cleanAfterFix).toEqual([]);

        // Verify runRev289Parity partitions cross-worker warnings separately from owned issues in a single pass.
        writeFileSync(join(tmp, 'scripts', 'cross-only.ts'), `const PURE_ESSENCE = 7936;\n`);
        const linkKind = process.platform === 'win32' ? 'junction' : 'dir';
        mkdirSync(join(tmp, 'packages', 'dashboard'), { recursive: true });
        symlinkSync(join(repoRoot, 'vendor'), join(tmp, 'vendor'), linkKind);
        symlinkSync(join(repoRoot, 'knowledge'), join(tmp, 'knowledge'), linkKind);
        symlinkSync(join(repoRoot, 'packages', 'dashboard', 'client-assets'), join(tmp, 'packages', 'dashboard', 'client-assets'), linkKind);
        const partitioned = runRev289Parity({ repoRoot: tmp, strict: false, crossWorkerFiles: new Set(['scripts/cross-only.ts']) });
        expect(partitioned.ownedIssues).toEqual([]);
        expect(partitioned.crossIssues.length).toBeGreaterThan(0);
        expect(partitioned.passed).toBe(true);
        const strictPartitioned = runRev289Parity({ repoRoot: tmp, strict: true, crossWorkerFiles: new Set(['scripts/cross-only.ts']) });
        expect(strictPartitioned.passed).toBe(false);
    } finally {
        rmSync(tmp, { recursive: true, force: true });
    }
}, 20_000);

test('detectors catch post-rev-289 items, skills, prayers, spells, and OSRS quest leaks while preserving native Market/GE', () => {
    expect(checkSkillsList(['Attack', 'Runecraft', 'Slayer', 'Farming', 'Sailing'], baseline, 'x.ts', 'scripts').map(i => i.detail)).toEqual([
        'non-rev-289 skill "Farming"',
        'non-rev-289 skill "Sailing"',
    ]);
    expect(checkSpellsList(['High Level Alchemy', 'Teleblock', 'Home Teleport', 'Vengeance', 'Ice Barrage'], baseline, 'x.ts', 'scripts').map(i => i.detail)).toEqual([
        'non-rev-289 spell "Teleblock"',
        'non-rev-289 spell "Home Teleport"',
        'non-rev-289 spell "Vengeance"',
    ]);
    expect(validateItemIds([
        { id: 385, name: 'Shark' },
        { id: 7936, name: 'Pure essence' },
        { id: 13204, name: 'Platinum token' },
    ], baseline, 'x.ts', 'scripts').map(i => i.detail)).toEqual([
        'non-rev-289 item ID 7936 ("Pure essence")',
        'non-rev-289 item ID 13204 ("Platinum token")',
    ]);
    expect(checkQuestReqs({
        'Priest in Peril': { q: [['Rune Mysteries Quest', 0]] },
        'Horror from the Deep': { s: [['Prayer', 50, 2]] },
        'Recipe for Disaster': { q: [['Swan Song', 0], ['Desert Treasure', 0]] },
    }, baseline, 'quest-reqs.json', 'client-assets').length).toBe(4);

    // Market/GE references are valid in rs-sdk and must not trigger parity issues.
    const geText = `// Grand Exchange seller via MarketClient\nconst COINS = 995;\nconst SHARK = 385;\n`;
    expect(findScriptParityIssues('scripts/ge-ok.ts', geText, baseline)).toEqual([]);

    const badScript = `const PURE_ESSENCE = 7936;\nconst skill = 'Farming';\nconst spell = 'Teleblock';\nconst prayer = 'Smite';\nconst mine = 'Mine pure essence';\nconst protectSet = new Set([995, 13204]);\nconst hasPe = sum(before, 7936);\n`;
    expect(findScriptParityIssues('scripts/bad.ts', badScript, baseline).length).toBe(7);

    // Negative comments explaining rev-289 absences must remain allowed.
    expect(findScriptParityIssues('scripts/ok.ts', `// No Pure essence (7936) or Teleblock in rev 289\n`, baseline)).toEqual([]);

    // Explicitly detects post-289 bank-sort keywords in packages/workers/src/logistics/stage.ts.
    expect(findScriptParityIssues('packages/workers/src/logistics/stage.ts', `const p = ['chestplate'];`, baseline).length).toBe(1);

    // Catches structured item/npc/loc IDs, OSRS 2^(L/7) XP curves, and Wave 3B banned phrases (e.g. 75-Def dragonfire shield, salve (e)).
    expect(findScriptParityIssues('scripts/bad-dfs.ts', `const shield = [/^dragonfire shield$/i, 75];\nconst ammy = 'salve amulet (e)';\nconst x = { id: 11283, count: 1 };\nconst npc = { npcId: 9999 };\nconst loc = { locId: 9999 };\nconst xp = Math.pow(2, level / 7);\n`, baseline).length).toBe(6);
    expect(findScriptParityIssues('packages/core/src/ok.ts', `const anti = { id: 1540, count: 1, name: 'dragonfire shield' };\nconst salve = { id: 4081, count: 1, name: 'salve amulet' };\nconst fl = 2 ** (level / 10);\nconst absent = ['Lunar Isle', 'Port Phasmatys'];\n`, baseline, 'core')).toEqual([]);
});

test('checkCoreAndKnowledgeCodeParity audits all unified worker families under packages/workers/src/', () => {
    const tmp = mkdtempSync(join(tmpdir(), 'rev289-workers-'));
    try {
        mkdirSync(join(tmp, 'packages', 'workers', 'src', 'combat'), { recursive: true });
        writeFileSync(join(tmp, 'packages', 'workers', 'src', 'combat', 'sample.ts'), `const PURE_ESSENCE = 7936;\n`);
        const issues = checkCoreAndKnowledgeCodeParity(tmp, baseline);
        expect(issues.some(i => i.file.includes('packages/workers/src/combat/sample.ts'))).toBe(true);
    } finally {
        rmSync(tmp, { recursive: true, force: true });
    }
});

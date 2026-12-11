import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

// The script logs in at import, so these checks read its source.
const source = readFileSync('scripts/generated/woodcutting.ts', 'utf8');

test('a far start moves with the danger-aware walker, and the combat floor is checked before any Lumbridge step', () => {
    // Live: "START 2618 3332 0" (Ardougne), a plain walk toward Lumbridge over White Wolf Mountain, then
    // "DEATH at=2847,3498,0" to Wolves and White wolves on a level-3 account.
    const step0 = source.indexOf('// ---- Step 0:');
    const step1 = source.indexOf('// ---- Step 1:');
    const floor = source.indexOf('if (combat0 < site.minCombat)');
    const far = source.indexOf('cheb(LUMBRIDGE, start) > FAR_START && cheb(site.anchor, start) > FAR_START');
    const walker = source.indexOf('await approach(s, { ...to, level: 0 }');
    expect(floor).toBeGreaterThan(0);
    expect(far).toBeGreaterThan(0);
    expect(walker).toBeGreaterThan(far);
    expect(floor).toBeLessThan(step0);
    expect(walker).toBeLessThan(step0);
    expect(step0).toBeLessThan(step1);
});

test('the Lumbridge pickpocket step takes only reachable men', () => {
    expect(source).toContain("/^(man|woman)$/i.test(n.name) && n.reachable !== false");
});

test('startup waits reactively for player and skills without a blind 5-tick sleep', () => {
    expect(source).not.toContain('await waitTicks(s, 5);');
    expect(source).toContain('waitUntil');
});

test('tree scoring, quick switches, and approach use footprint edge distance and cardinal adjacency', () => {
    expect(source).toContain('treeEdgeDistance(');
    expect(source).toContain('isBesideTreeLoc(');
});

test('Step 0 and restock use direct bank booth open, fast batch transfers, 1 kept normal log, noteMode reset, and walk-closed bank', () => {
    expect(source).toContain('openBankBoothDirect(');
    expect(source).toContain('withdrawBatchFast(');
    expect(source).toContain('const KEEP_LOGS = 1;');
    expect(source).toContain('decomposeInstantBankAmounts(');
    expect(source).toContain('componentId: 5387');
});

test('pickpocket detects fail message immediately, stays above hp-floor, and Step 3 skips optional axe equip', () => {
    expect(source).toContain('You fail to pick');
    expect(source).toContain('hp() >= 4');
    expect(source).not.toContain('s.bot.equipItem(want.re)');
});

test('choose skips unreachable trees, returns to anchor when drifted, and bury T+2 checks standing(cur)', () => {
    expect(source).toContain('if (l.reachable === false) continue;');
    expect(source).toContain('cheb(site.anchor, pAt) > 14');
    const buryBlock = source.slice(source.indexOf('} else if (b) {'));
    expect(buryBlock).toContain('standing(cur)');
});

test('choose takes a normal tree first while the knife is held with no normal log, so the knife cycle can start', () => {
    const choose = source.slice(source.indexOf('const choose = ('), source.indexOf('const dropLogs = async'));
    expect(choose).toContain("const noKnifeLog = fewLogs && process.env.WC_KNIFE !== '0' && countItems(s, NORMAL_LOGS) === 0;");
    expect(choose).toContain("if (fewLogs && t.kind === 'tree') score *= noKnifeLog ? 1000 : 3;");
    // WC_TREE keeps a normal tree in the choice while logs are few.
    expect(choose).toContain("!(fewLogs && t.kind === 'tree')");
});

test('Step 0 withdraws missing 200 coins from bank when below steel axe to skip Lumbridge thieving', () => {
    const step0 = source.slice(source.indexOf('// ---- Step 0:'), source.indexOf('// ---- Step 1:'));
    expect(step0).toContain("queuedAxeTier < tier('steel')");
    expect(step0).toContain('amount: 200 - coins()');
    expect(step0).toContain('s.bot.withdrawItem(r.item, r.amount');
});

test('restock pre-approaches the next willow tree for WC_FLETCH_BANK=1 only while more logs are needed', () => {
    const restock = source.slice(source.indexOf('const restock = async'), source.indexOf('const buryOn ='));
    expect(restock).toContain('needsMoreBowsAfterDeposit');
    expect(restock).toContain('BANK_LOGS > 0 || (FLETCH_BANK && needsMoreBowsAfterDeposit)');
});

test('readFletchBankCounts subtracts FLETCH_STRING_RESERVE (default 1) from banked bow strings', () => {
    expect(source).toContain("const FLETCH_STRING_RESERVE = Math.max(0, Number(process.env.FLETCH_STRING_RESERVE ?? 1));");
    const reader = source.slice(source.indexOf('const readFletchBankCounts ='), source.indexOf('const bankSlotOf ='));
    expect(reader).toContain('countById(itemsList, 1777)');
    expect(reader).toContain('- FLETCH_STRING_RESERVE');
});

test('each Lumbridge spot has normal trees of the map inside the site box, so a cut-out spot walks to the next', () => {
    const line = source.split('\n').find(l => l.trim().startsWith('lumbridge: {'))!;
    const nums = (re: RegExp) => [...line.matchAll(re)].map(m => ({ x: Number(m[1]), z: Number(m[2]) }));
    const spots = nums(/\{ x: (\d+), z: (\d+) \}/g);
    const box = line.match(/x0: (\d+), x1: (\d+), z0: (\d+), z1: (\d+)/)!.slice(1).map(Number) as [number, number, number, number];
    expect(spots.length).toBeGreaterThanOrEqual(2);
    // Locs tree (1276) and tree2 (1278) on level 0 of the map squares around Lumbridge (jm2 LOC rows "level x z: id ...").
    const trees: { x: number; z: number }[] = [];
    for (const [mx, mz] of [[49, 50], [50, 50]] as const) {
        const jm2 = readFileSync(`vendor/rs-sdk/server/content/maps/m${mx}_${mz}.jm2`, 'utf8');
        const locs = jm2.slice(jm2.indexOf('==== LOC ===='));
        for (const m of locs.matchAll(/^0 (\d+) (\d+): (1276|1278)\b/gm)) trees.push({ x: mx * 64 + Number(m[1]), z: mz * 64 + Number(m[2]) });
    }
    const inBox = trees.filter(t => t.x >= box[0] && t.x <= box[1] && t.z >= box[2] && t.z <= box[3]);
    for (const p of spots) expect(inBox.filter(t => Math.max(Math.abs(t.x - p.x), Math.abs(t.z - p.z)) <= 10).length).toBeGreaterThanOrEqual(5);
});

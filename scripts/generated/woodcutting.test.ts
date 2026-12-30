import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { fletchLongbowPlan, longbowLogsNeeded } from '../../packages/workers/src/bank-artisan/fletching';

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

test('wc-3t-draynor uses 28-slot packs, defers quest ashes, closes burn level-up dialogs immediately, and guards ground relights', () => {
    expect(source).toContain('wcPackFullAt(knifeAndLog)');
    expect(source).toContain('shouldCollectQuestAsh(');
    expect(source).toContain('shouldDeferStartBank(');
    expect(source).toContain('shouldWieldBestAxe(');
    const burnBlock = source.slice(source.indexOf('const burnPass = async'), source.indexOf('const heldId ='));
    const dlgClose = burnBlock.indexOf('s.sdk.getDialog()?.isOpen || st()?.modalOpen');
    const modSix = burnBlock.indexOf('if (k % 6 === 0)');
    expect(dlgClose).toBeGreaterThan(0);
    expect(modSix).toBeGreaterThan(dlgClose);
    expect(burnBlock).toContain('if (canSessionLootGroundItem(s, g))');
});

test('fletch-willow drops surplus unstrung bows after strings are covered, closes bank before wielding axe, takes a normal log, and teleports from distant banks', () => {
    const step0 = source.slice(source.indexOf('// ---- Step 0:'), source.indexOf('// ---- Step 1:'));
    expect(step0).toContain('l.reachable !== false');
    expect(step0).toContain('if (!opened && nearLocalBank');
    expect(step0).toContain('draynorLumbridgeTeleportRunes(');
    expect(step0).toContain('!teleRuneIds.has(r.id)');
    expect(step0).toContain("castable('magic:lumbridge_teleport'");
    expect(step0).toContain('else if (telePlan?.length && !died)');
    expect(step0).toContain("componentId('magic:lumbridge_teleport')");
    expect(step0).toContain('NORMAL_LOGS.test(i.name)');
    const step3 = source.slice(source.indexOf('// ---- Step 3:'), source.indexOf('// ---- Step 3b:'));
    const closeIdx = step3.indexOf("type: 'closeModal'");
    const equipIdx = step3.indexOf('s.bot.equipItem(item)');
    expect(closeIdx).toBeGreaterThan(0);
    expect(equipIdx).toBeGreaterThan(closeIdx);
    const fletchBlock = source.slice(source.indexOf('const fletchPack = async'), source.indexOf('let cur: any = null'));
    expect(fletchBlock).toContain('shouldBankFletchedLongbows(');
    expect(fletchBlock).toContain('const moreWork =');
    expect(source).toContain('(!carryFullPacks && /pickaxe$/i.test(i.name))');
});

test('seers oak longbow plan scales across Fletching 1..39 and stops at exact remaining oak logs', () => {
    expect(fletchLongbowPlan('oak', 34)).toEqual({
        treeKind: 'oak',
        logRe: /^oak logs$/i,
        menu: 'skill_multi2',
        slot: 'b',
        xpPerLog: 625,
        keepLogs: 0,
    });
    expect(fletchLongbowPlan('oak', 22)).toMatchObject({ treeKind: 'oak', menu: 'skill_multi2', slot: 'a', xpPerLog: 412.5 });
    expect(fletchLongbowPlan('oak', 12)).toMatchObject({ treeKind: 'tree', menu: 'skill_multi3', slot: 'c', xpPerLog: 250, keepLogs: 1 });
    expect(fletchLongbowPlan('oak', 5)).toMatchObject({ treeKind: 'tree', menu: 'skill_multi3', slot: 'a', xpPerLog: 187.5, keepLogs: 1 });
    // Fletching 34 (10,552 XP) -> 40 (15,802 XP) needs exactly 9 oak longbows (5,250 / 625 = 8.4 -> 9).
    expect(longbowLogsNeeded(10552, 15802, 625)).toBe(9);
    expect(longbowLogsNeeded(15802, 15802, 625)).toBe(0);
    expect(source).toContain("seers: { anchor: { x: 2730, z: 3489 }");
    expect(source).toContain('onEntrana({ x: start.worldX, z: start.worldZ, level: start.level })');
    expect(source).toContain('fletchLogMenuOption(menu, slot, want, count() - keep)');
});

test('the knife cycle closes its cut in the same tick, because the server refuses the click on a tree that fell', () => {
    const cycle = source.slice(source.indexOf('// The knife-on-log also closes a level-up dialog.'));
    const sent = [...cycle.slice(0, cycle.indexOf('cycles++;')).matchAll(/type: '(\w+)'/g)].map(m => m[1]);
    expect(sent).toEqual(['useItemOnItem', 'clickComponent', 'interactLoc', 'closeModal']);
});

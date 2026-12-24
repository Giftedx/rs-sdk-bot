// Each plan stage's needs against its planner row. A stage step skips or fails when the account lacks what it needs
// (plan-row-live.ts stepDecision): a level (needsLevel), an owned item (needsOwnedId) or the coins of a shop buy. The
// planner places a row only where its row gates hold (ironman-schedule.ts canExecuteStep: requires, minLevel,
// minCombat, coins.cost), so every stage need must be a row gate: otherwise the optimizer can place the row where the
// live step does nothing (practice chain 50227560520: lundail-runes skipped at Magic 0 because the row had no Magic 45
// gate). Quest gates are the quest worker's, checked in packages/planner/test/ironman-quest-gates.test.ts.
import { expect, test } from 'bun:test';
import ITEMS from '../../knowledge/items.json';
import { loadIronmanActivities, type IronmanActivity } from '../../packages/planner/src/ironman-model';
import { coinShelves, shelfCostSpan } from '../../packages/planner/src/ironman-schedule';
import { LAW_RUNE, LUNDAIL_SHELF, NATURE_RUNE, lundailShelfCost } from '../../packages/workers/src/market/lundail-shelf';
import { ALCH_TRIP_RUNES, AMULET_OF_POWER_COSMICS, GOUTWEED_RUNES_STEP, PLAN_CANDIDATE_ROWS, PLAN_ROWS, RC_DUELING_COSMICS, REGICIDE_FLOAT_COSMICS, START_ROW, type RowStep } from './plan-stages';

const rows = new Map(loadIronmanActivities().map(a => [a.id, a]));
const itemCost = new Map<string, number>();
const itemCostById = new Map<number, number>();
const itemIdsByName = new Map<string, number[]>();
for (const it of ITEMS as Array<{ id: number; name?: string; cost?: number }>) {
    if (it.name && !itemCost.has(it.name.toLowerCase())) itemCost.set(it.name.toLowerCase(), it.cost ?? 0);
    if (it.name) itemIdsByName.set(it.name.toLowerCase(), [...(itemIdsByName.get(it.name.toLowerCase()) ?? []), it.id]);
    itemCostById.set(it.id, it.cost ?? 0);
}

/** The runes the tutorial gives (tutorial.rs2 inv_add): a RUNES_HELD buy is short of these at most. */
const TUTORIAL_RUNES: Readonly<Record<number, number>> = { 556: 25, 558: 15, 555: 6, 557: 4, 559: 2 };
/** Rows that make an item a later row's step needs (needsOwnedId). */
const ITEM_SUPPLIERS: Readonly<Record<number, readonly string[]>> = {
    536: ['ranged-dragons'], // dragon bones: ranged-dragons.ts banks them
    1115: ['smith-iron-furnace', 'smith-superheat-shop-99'], // iron platebodies: the strict smith routes
};

function upstream(a: IronmanActivity, seen = new Set<string>()): Set<string> {
    for (const r of a.requires ?? []) {
        if (seen.has(r)) continue;
        seen.add(r);
        const up = rows.get(r);
        if (up) upstream(up, seen);
    }
    return seen;
}

const arg = (text: string, key: string) => text.match(new RegExp(`(?:^| )${key}=(\\S+)`))?.[1];

/** The least coins a shop step spends from a full shelf at the base price, or null for a step that buys by XP
 *  (NATURES_TOTAL, NATURES_TO_LEVEL: the row's coins.shelf prices those). `shelfIds` names the row's shelves. */
function stepSpend(step: RowStep, shelfIds: readonly string[], held = TUTORIAL_RUNES): { coins: number; what: string[]; ids?: number[] } | null {
    const t = step.text;
    const lundail = t.match(/scripts\/route\/lundail-laws\.ts (\d+)/);
    if (lundail) {
        const what: string[] = [];
        let coins = 0;
        const laws = Number(lundail[1]);
        if (laws > 0) { coins += lundailShelfCost(LAW_RUNE, laws); what.push(`${laws} law`); }
        for (const part of (arg(t, 'RUNES_HELD') ?? '').split(',').filter(Boolean)) {
            const [id, n] = part.split(':').map(Number) as [number, number];
            const units = n - (held[id] ?? 0);
            if (units <= 0) continue;
            coins += lundailShelfCost(id, units);
            what.push(`${units} of ${id}`);
        }
        const natures = arg(t, 'NATURES_TOTAL') ?? arg(t, 'NATURES_TO_LEVEL');
        if (natures !== undefined && !shelfIds.some(s => s.includes('nature'))) return { coins: Infinity, what: [`natures (${natures}) with no nature shelf`] };
        return { coins, what };
    }
    if (!/scripts\/aio-market\.ts/.test(t)) return null;
    const pattern = arg(t, 'ITEMS');
    const count = Number(arg(t, 'STOCK_TARGET'));
    if (!pattern || !Number.isFinite(count)) throw new Error(`shop step with no ITEMS or STOCK_TARGET: ${t}`);
    // ITEMS is a name pattern (aio-market.ts): every item it names is bought to STOCK_TARGET.
    const re = new RegExp(pattern, 'i');
    const names = [...itemCost.keys()].filter(n => re.test(n));
    if (names.length === 0) throw new Error(`no item matches ${pattern} (${t})`);
    let coins = 0;
    const what: string[] = [];
    const ids = names.flatMap(n => itemIdsByName.get(n) ?? []);
    for (const name of names) {
        // A shelf of the row's coins.shelf prices this item: no fixed cost.
        if (shelfIds.some(s => s.endsWith(name.replace(/ /g, '-')))) continue;
        coins += shelfCostSpan(itemCost.get(name)!, 0, count, 10);
        what.push(`${count} ${name}`);
    }
    return { coins, what, ids };
}

/** Every stage need of `rowId` that its planner row does not gate. */
function unmodelledNeeds(rowId: string): string[] {
    const spec = PLAN_ROWS[rowId]!;
    if (!('steps' in spec)) return [];
    const a = rows.get(rowId);
    if (!a) return [`${rowId}: stage has no planner row`];
    const gaps: string[] = [];
    const before = upstream(a);
    // Levels.
    for (const s of spec.steps) {
        if (!s.needsLevel || s.extra) continue;
        const have = (a.minLevel as Record<string, number> | undefined)?.[s.needsLevel.skill.toLowerCase()] ?? 1;
        if (have < s.needsLevel.level) gaps.push(`${rowId}: step needs ${s.needsLevel.skill} ${s.needsLevel.level}, row gate ${have}`);
    }
    // Owned items: an earlier step of the row buys it, a supplier row is upstream, or another step of the row trains
    // the same target without the item (the item step is a faster extra, not the row's need).
    spec.steps.forEach((s, i) => {
        if (s.needsOwnedId === undefined) return;
        if (s.needsOwnedId === NATURE_RUNE && spec.steps.slice(0, i).some(e => /NATURES_(TOTAL|TO_LEVEL)=/.test(e.text))) return;
        if ((ITEM_SUPPLIERS[s.needsOwnedId] ?? []).some(r => before.has(r))) return;
        const fallback = s.trains && spec.steps.some(o => o !== s && o.needsOwnedId === undefined && !o.needsLevel
            && o.trains?.skill === s.trains!.skill && o.trains.level >= s.trains!.level);
        if (fallback) return;
        // One of several alternative item steps for one target is enough.
        const alternatives = spec.steps.filter(o => o.needsOwnedId !== undefined && o.trains?.skill === s.trains?.skill);
        if (alternatives.some(o => (ITEM_SUPPLIERS[o.needsOwnedId!] ?? []).some(r => before.has(r)))) return;
        gaps.push(`${rowId}: step needs item ${s.needsOwnedId}, which no upstream row makes`);
    });
    // Coins: the row's fixed coins.cost covers its fixed shop buys at the base price.
    const shelfIds = coinShelves(a).map(s => s.id);
    let need = 0;
    const what: string[] = [];
    const bought = new Set<number>();
    for (const s of spec.steps) {
        // A buy step skipped once an earlier step of the row has bought its items is that step's fallback.
        if (s.skipIfOwnedIds?.length && s.skipIfOwnedIds.every(id => bought.has(id))) continue;
        // A step with needsCoins runs only on coins that the account owns, so the row needs none for it.
        if (s.needsCoins !== undefined) continue;
        const spend = stepSpend(s, shelfIds);
        if (!spend) continue;
        for (const id of spend.ids ?? []) bought.add(id);
        need += spend.coins;
        what.push(...spend.what);
    }
    const cost = a.coins?.cost ?? 0;
    if (need > cost) gaps.push(`${rowId}: shop steps spend at least ${need} coins (${what.join(', ')}), row coins.cost ${cost}`);
    return gaps;
}

test('the Herblore budget covers the entire Lundail purchase even with the tutorial runes spent', () => {
    const cost = stepSpend(GOUTWEED_RUNES_STEP, [], {})!.coins;
    expect(cost).toBe(21952);
    expect(rows.get('herb-druids')?.coins?.cost).toBe(Math.ceil(cost / 100) * 100);
});

test('every plan stage need is a gate of its planner row', () => {
    const gaps = Object.keys(PLAN_ROWS).filter(r => r !== START_ROW && !PLAN_CANDIDATE_ROWS.has(r)).flatMap(unmodelledNeeds);
    expect(gaps).toEqual([]);
});

test('the check finds a need the row does not gate', () => {
    const a = rows.get('lundail-runes')!;
    const minLevel = a.minLevel;
    try {
        (a as { minLevel?: unknown }).minLevel = undefined;
        expect(unmodelledNeeds('lundail-runes')).toContain('lundail-runes: step needs Magic 25, row gate 1');
    } finally {
        (a as { minLevel?: unknown }).minLevel = minLevel;
    }
});

test('Lundail cosmic reserve covers multi-ring RC Dueling, Legends, and Amulet of power within shelf stock', () => {
    expect(RC_DUELING_COSMICS).toBe(10);
    expect(REGICIDE_FLOAT_COSMICS).toBe(3 + RC_DUELING_COSMICS + AMULET_OF_POWER_COSMICS);
    expect(REGICIDE_FLOAT_COSMICS).toBeLessThanOrEqual(LUNDAIL_SHELF[564]!.base);
    expect(ALCH_TRIP_RUNES[564]).toBe(REGICIDE_FLOAT_COSMICS);
});

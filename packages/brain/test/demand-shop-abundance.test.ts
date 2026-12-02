import { describe, expect, test } from 'bun:test';
import { loadShopCatalogByItem, SHOP_BUY_CAP_TICKS, shopRestockWaitTicks } from '../src/acquire';
import type { ActivityCatalog } from '../src/catalog';
import {
    createDemandEngine,
    type AccountState,
    type ActivityDefinition,
    type Campaign,
    type MarketQuotesMap,
    type WorldSnapshot,
} from '../src/index';

// Swamp paste: one ungated shop (Khazard, 500 on the shelf, one unit per 20 ticks, 30 gp). The supply-chain
// expansion treats a seed item as shop-covered only when one shop-buy run (SHOP_BUY_CAP_TICKS) restocks the order.
const SHOP_ITEM = 1941;
// A synthetic intermediate that only the stub producer of SHOP_ITEM consumes; no shop or GE row names it.
const INPUT_ITEM = 990_001;
const NOW = 1_800_000_000_000;

const rate = { xpPerTick: 0, unitsPerTick: 0.1, gpPerTick: 0, setupTicks: 0, confidence: 0.5, source: 'estimate' };

const activities: ActivityDefinition[] = [
    {
        id: 'test:make-swamp-paste',
        workerId: 'test',
        family: 'skill',
        kind: 'skill',
        label: 'Make swamp paste',
        config: {},
        baselineRate: rate,
        inputs: [{ itemId: INPUT_ITEM, countPerUnit: 1 }],
        outputs: [{ itemId: SHOP_ITEM, countPerUnit: 1 }],
        trust: 'live_proven',
    },
    {
        id: 'test:gather-input',
        workerId: 'test',
        family: 'skill',
        kind: 'skill',
        label: 'Gather input',
        config: {},
        baselineRate: rate,
        outputs: [{ itemId: INPUT_ITEM, countPerUnit: 1 }],
        trust: 'live_proven',
    },
] as unknown as ActivityDefinition[];

function stubCatalog(acts: readonly ActivityDefinition[]): ActivityCatalog {
    const byOutput = (itemId: number) => acts.filter((a) => (a.outputs ?? []).some((o) => o.itemId === itemId));
    return {
        get: (id) => acts.find((a) => a.id === id),
        require: (id) => {
            const a = acts.find((x) => x.id === id);
            if (!a) throw new Error(`no activity ${id}`);
            return a;
        },
        has: (id) => acts.some((a) => a.id === id),
        list: () => acts,
        byFamily: (family) => acts.filter((a) => a.family === family),
        byWorkerKind: (kind) => acts.filter((a) => a.kind === kind),
        findByOutputItem: byOutput,
        findBySkill: () => [],
        findByQuest: () => [],
        size: () => acts.length,
    };
}

function account(): AccountState {
    return {
        name: 'Helper',
        side: 'local',
        role: 'helper',
        protectedClock: false,
        lifecycle: 'idle',
        skills: {},
        quests: {},
        pos: { x: 3185, z: 3436, level: 0 },
        inventory: {},
        equipment: {},
        bank: { items: {}, observedAt: NOW - 1000, trusted: true },
    } as AccountState;
}

function snapshot(): WorldSnapshot {
    return { schemaVersion: 1, at: NOW, side: 'local', server: 'test', accounts: { Helper: account() } } as WorldSnapshot;
}

function campaignFor(count: number): Campaign {
    return {
        id: 'campaign:paste',
        account: 'pasteacct',
        protectedClock: true,
        board: 'Cooking',
        state: 'staging',
        weight: 1.0,
        stagingHolder: null,
        rehearsalProof: null,
        hiscoreMargin: null,
        requiredSupplies: [{ itemId: SHOP_ITEM, itemName: 'Swamp paste', count, stage: 'Cooking' }],
    };
}

function inputDemand(count: number) {
    const engine = createDemandEngine({ catalog: stubCatalog(activities), campaigns: [campaignFor(count)], missions: [] });
    const quotes: MarketQuotesMap = { [SHOP_ITEM]: { ask: null, sell: 0, trades: 0 } };
    return engine.activeDemands(snapshot(), { marketQuotes: quotes }).find((d) => d.id === `goal:supply_chain:${INPUT_ITEM}`);
}

describe('supply-chain shop abundance follows one-unit-per-restock shelves', () => {
    const shop = (loadShopCatalogByItem().get(SHOP_ITEM) ?? []).find((s) => s.shop === 'khazardshop');
    const restock = Math.max(5, shop?.restockTicks ?? 30);
    const coveredMax = (shop?.stock ?? 0) + Math.floor(SHOP_BUY_CAP_TICKS / restock);

    test('fixture shop is a big, quick, ungated shelf', () => {
        expect(shop).toBeDefined();
        expect(shop!.stock).toBeGreaterThanOrEqual(50);
        expect(restock).toBeLessThanOrEqual(100);
        expect(shop!.cost).toBeLessThanOrEqual(50);
        expect(shop!.requiresQuest ?? shop!.requiresSkill ?? shop!.requiresQuestPoints).toBeFalsy();
        expect(shopRestockWaitTicks(shop!.stock, restock, coveredMax)).toBeLessThanOrEqual(SHOP_BUY_CAP_TICKS);
        expect(shopRestockWaitTicks(shop!.stock, restock, coveredMax + 1)).toBeGreaterThan(SHOP_BUY_CAP_TICKS);
    });

    test('an order one shop-buy run restocks counts as shop-covered and expands no inputs', () => {
        expect(inputDemand(coveredMax)).toBeUndefined();
    });

    test('an order past one run of restocks is crafted and expands its inputs', () => {
        const count = coveredMax * 10;
        const demand = inputDemand(count);
        expect(demand).toBeDefined();
        expect(demand!.remaining).toBe(count);
    });
});

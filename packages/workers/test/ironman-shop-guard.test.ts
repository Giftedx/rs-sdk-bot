import { describe, expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ClientProt } from '../../../vendor/rs-sdk/server/webclient/src/io/ClientProt';
import { installIronmanLossGate, SHOP_SHELF_INV } from '../../core/src/ironman-loss-gate';
import { loadItems, loadNpcs } from '../../knowledge/src/runtime-catalog';
import { keeperUnitPrice, shopRules, shopUnitPrice } from '../src/market/shop-price';
import {
    attachIronmanShopGuard,
    ironmanShopLedgerPath,
    judgeIronmanShopBuy,
    openShopRules,
    overstockAdvantage,
    savingFromCoins,
    SPREAD_SHOPS,
    worstShopSaving,
    readIronmanShopSaving,
    writeIronmanShopSaving,
    type ItemCost,
} from '../src/market/ironman-shop-guard';
import type { ShopRule } from '../src/market/types';

const FEATHER = 314;
const items = new Map<number, ItemCost>([
    [FEATHER, { debugname: 'feather', cost: 2 }],
    [3424, { debugname: 'oliveoil3', cost: 20 }],
    [3422, { debugname: 'oliveoil4', cost: 22 }],
    [554, { debugname: 'fireroune', cost: 4 }],
]);
const rule = (inv: string, stock: Record<string, number>, sell = 100, delta = 10): ShopRule =>
    ({ inv, npc: 'keeper', sell, delta, stock: new Map(Object.entries(stock)), src: 'test' }) as ShopRule;

describe('Iron Man shop buys', () => {
    test('the saving matches the server rule: only units at 90% of the normal price or less count', () => {
        const r = rule('fishingshop', { feather: 1000 }, 1000, 3);
        const normal = shopUnitPrice(2000, r.sell, r.delta, 1000, 1000);
        expect(overstockAdvantage(2000, r, 1000, 1000, 5)).toBe(0);
        const cheap = shopUnitPrice(2000, r.sell, r.delta, 1100, 1000);
        expect(cheap).toBeLessThanOrEqual(normal * 0.9);
        expect(overstockAdvantage(2000, r, 1000, 1100, 1)).toBe(normal - cheap);
    });

    test('an item the shop does not stock by default is refused', () => {
        const v = judgeIronmanShopBuy([rule('generalstore', { oliveoil3: 5 })], [{ id: 3424, count: 5 }, { id: 3422, count: 3 }], { id: 3422, count: 3 }, 1, 0, items);
        expect(v).toMatchObject({ ok: false, why: 'unstocked' });
    });

    test('a default-stock item at normal price is allowed with no saving', () => {
        const v = judgeIronmanShopBuy([rule('generalstore', { oliveoil3: 5 })], [{ id: 3424, count: 5 }], { id: 3424, count: 5 }, 1, 0, items);
        expect(v).toEqual({ ok: true, inv: 'generalstore', saving: 0 });
    });

    test('a buy whose saving passes the budget is refused', () => {
        const r = rule('fishingshop', { feather: 100 }, 1000, 30);
        const big = new Map(items).set(FEATHER, { debugname: 'feather', cost: 500 });
        const v = judgeIronmanShopBuy([r], [{ id: FEATHER, count: 400 }], { id: FEATHER, count: 400 }, 10, 0, big, 600);
        expect(v).toMatchObject({ ok: false, why: 'saving-budget' });
    });

    test('the open shop is the nearby shop that stocks the shown shelf', () => {
        const runes = rule('runeshop', { fireroune: 1000 });
        const fish = rule('fishingshop', { feather: 1000 });
        expect(judgeIronmanShopBuy([runes, fish], [{ id: FEATHER, count: 900 }], { id: FEATHER, count: 900 }, 1, 0, items)).toMatchObject({ ok: true, inv: 'fishingshop' });
        expect(judgeIronmanShopBuy([runes], [{ id: FEATHER, count: 900 }], { id: FEATHER, count: 900 }, 1, 0, items)).toMatchObject({ ok: false, why: 'unknown-shop' });
    });

    // Hosted run 52661987857: the guard read Daga's shelf before the quest and refused the scimitar that his other shelf stocks.
    test('Daga sells the dragon scimitar from the shelf that Monkey Madness opens, and only after the quest', () => {
        const rules = shopRules(/^daga$/i, { x: 2759, z: 2775 }), after = openShopRules(rules, quest => quest === 'Monkey Madness');
        expect(openShopRules(rules, () => false).map(r => r.inv)).toEqual(['mm_scimitar_shop']);
        expect(after.map(r => r.inv)).toEqual(['mm_scimitar_shop2']);
        const all = new Map((loadItems() as readonly { id: number; debugname: string; cost?: number }[]).map(i => [i.id, { debugname: i.debugname, cost: i.cost ?? 0 }]));
        const shelf = [[1321, 10], [1323, 10], [1325, 8], [1329, 6], [4587, 4]].map(([id, count]) => ({ id: id!, count: count! }));
        const judge = (open: typeof rules) => judgeIronmanShopBuy(open, shelf, shelf[4]!, 1, 0, all);
        expect(judge(after)).toEqual({ ok: true, inv: 'mm_scimitar_shop2', saving: 0 });
        // Another player can sell a scimitar to the shelf before the quest, which does not stock it.
        expect(judge(openShopRules(rules, () => false))).toMatchObject({ ok: false, why: 'unstocked' });
        expect(keeperUnitPrice('Daga', { x: 2759, z: 2775 }, 'dragon_scimitar', 100_000)).toBe(100_000);
    });

    test('the ledger keeps the larger saving, so a server count can only raise it', () => {
        const root = mkdtempSync(join(tmpdir(), 'iron-shop-'));
        try {
            expect(readIronmanShopSaving('Kilt', root)).toBe(0);
            expect(writeIronmanShopSaving('Kilt', 120, root)).toBe(120);
            expect(writeIronmanShopSaving('Kilt', 40, root)).toBe(120);
            expect(readIronmanShopSaving('kilt', root)).toBe(120);
        } finally {
            rmSync(root, { recursive: true, force: true });
        }
    });
});

test('the shop guard approves its buy at the loss gate, and the gate refuses a buy the guard never saw', () => {
    const at = { worldX: 3212, worldZ: 3247, level: 0 };
    const [stocked] = [...shopRules(/./, { x: at.worldX, z: at.worldZ })[0]!.stock];
    const id = (loadItems() as readonly { id: number; debugname: string }[]).find(i => i.debugname === stocked![0])!.id;
    const written: number[] = [];
    const payload: number[] = [];
    const client: any = {
        writeOpcode(op: number) { written.push(op); },
        out: { p2(v: number) { payload.push(v); } },
        executeBotAction(a: any) {
            this.writeOpcode(ClientProt.INV_BUTTON2); this.out.p2(id); this.out.p2(a.slot); this.out.p2(SHOP_SHELF_INV);
            return { success: true };
        },
    };
    installIronmanLossGate(client, { account: 'LossGateShopTest', log: () => {} });
    const shelf = [{ slot: 0, id, count: stocked![1] }];
    attachIronmanShopGuard({ sdk: { getState: () => ({ player: at, shop: { shopItems: shelf } }) } as any, client }, { account: 'LossGateShopTest', log: () => {} });
    const attached = client.executeBotAction;
    const release = attachIronmanShopGuard({ sdk: {} as any, client }, { account: 'LossGateShopTest' });
    expect(client.executeBotAction).toBe(attached);
    release();
    expect(client.executeBotAction({ type: 'shopBuy', slot: 0, amount: 1 })).toEqual({ success: true });
    expect(() => client.writeOpcode(ClientProt.INV_BUTTON2) ?? client.out.p2(id) ?? client.out.p2(0) ?? client.out.p2(SHOP_SHELF_INV)).toThrow('IRONMAN_LOSS_GATE');
    expect(written).toEqual([ClientProt.INV_BUTTON2]);
    expect(payload).toEqual([id, 0, SHOP_SHELF_INV]);
});

describe('a player sells to the shelf between the state and the purchase', () => {
    const LUNDAIL = { worldX: 2538, worldZ: 4716, level: 0 };
    const LAW = 563;
    const law = () => shopRules(/^lundail$/i, { x: LUNDAIL.worldX, z: LUNDAIL.worldZ })[0]!;

    let stores = 0;
    /** A server with one shelf line. `sales` puts units of another player on the shelf before our packets of that tick. */
    function store(o: { id?: number; at?: typeof LUNDAIL; players?: unknown[]; shelf?: number; sales?: Record<number, number>; coins?: number; saving?: number } = {}) {
        // The guard reads the shop data from the root of its ledger, so the ledger of this account is in the checkout.
        const account = `ShopFill${process.pid}-${++stores}`;
        const id = o.id ?? LAW, at = o.at ?? LUNDAIL;
        const row = (loadItems() as readonly { id: number; debugname: string; cost: number }[]).find(i => i.id === id)!;
        const rule = shopRules(/./, { x: at.worldX, z: at.worldZ }).find(r => r.stock.has(row.debugname))!;
        const base = rule.stock.get(row.debugname)!;
        let tick = 0, stock = o.shelf ?? base, coins = o.coins ?? 1_000_000, held = 0, server = o.saving ?? 0;
        const queue: number[] = [], sent: { tick: number; amount: number }[] = [], logs: string[] = [];
        const listeners = new Set<() => void>();
        const view = () => ({
            tick, player: at, nearbyPlayers: o.players ?? [{ name: 'Seller' }],
            shop: { isOpen: true, shopItems: [{ slot: 0, id, count: stock }] },
            inventory: [{ id: 995, count: coins }, ...(held ? [{ id, count: held }] : [])],
        });
        let state = view();
        const step = async () => {
            tick++;
            stock += o.sales?.[tick] ?? 0;
            for (const amount of queue.splice(0, 5)) for (let k = 0; k < amount && stock > 0; k++) {
                const normal = shopUnitPrice(row.cost, rule.sell, rule.delta, base, base);
                const paid = shopUnitPrice(row.cost, rule.sell, rule.delta, stock, base);
                if (paid > coins) break;
                coins -= paid; stock--; held++;
                if (paid <= normal * 0.9) server += normal - paid;
            }
            state = view();
            for (const cb of [...listeners]) cb();
            await new Promise(r => setTimeout(r, 0));
        };
        const client = { executeBotAction(a: any) { if (a.type === 'shopBuy') { queue.push(a.amount); sent.push({ tick, amount: a.amount }); } return { success: true, message: '' }; } };
        if (o.saving) writeIronmanShopSaving(account, o.saving);
        const s = { sdk: { getState: () => state }, client, tick: () => tick, onTick: (cb: () => void) => { listeners.add(cb); return () => { listeners.delete(cb); }; } };
        attachIronmanShopGuard(s as never, { account, log: l => logs.push(l) });
        const buy = (amount: number) => client.executeBotAction({ type: 'shopBuy', slot: 0, amount }) as any;
        return {
            buy, step, sent, logs,
            async all(clicks: number[]) {
                let open = clicks.length;
                const replies = clicks.map(n => Promise.resolve(buy(n)).finally(() => { open--; }));
                for (let i = 0; i < 60 && (open > 0 || queue.length); i++) await step();
                return Promise.all(replies);
            },
            held: () => held, server: () => server, ticks: () => tick, ledger: () => readIronmanShopSaving(account),
            end: () => rmSync(ironmanShopLedgerPath(account), { force: true }),
        };
    }

    test('fifty laws at a shelf that fills in that tick stay under the server limit', async () => {
        const run = store({ sales: { 1: 200 } });
        try {
            const replies = await run.all([10, 10, 10, 10, 10]);
            expect(run.server()).toBeLessThanOrEqual(1_000);
            expect(run.server()).toBeGreaterThan(600);
            // The coins of the first part show the full shelf, and the guard sends no more.
            expect(run.ledger()).toBe(run.server());
            expect(replies.some(r => r.success === false)).toBe(true);
            expect(run.logs.some(l => l.startsWith('IRONMAN_SHOP_HIDDEN_SAVING'))).toBe(true);
        } finally { run.end(); }
    });

    test('a ledger over the budget still lets the account buy at the normal price', async () => {
        const alone = store({ players: [], saving: 949 }), seen = store({ saving: 949, sales: { 1: 200 } });
        try {
            expect((await alone.all([10, 10])).every(r => r.success)).toBe(true);
            expect(alone.held()).toBe(20);
            expect(alone.server()).toBe(949);
            // 36 gp is the worst saving of one law, and 51 gp are left: one unit goes, and the race cannot end the status.
            const replies = await seen.all([10]);
            expect(seen.server()).toBeLessThanOrEqual(1_000);
            expect(seen.held()).toBe(1);
            expect(replies).toHaveLength(1);
        } finally { alone.end(); seen.end(); }
        const full = store({ saving: 990 });
        try {
            expect(full.buy(1).success).toBe(false);
            expect(full.sent).toEqual([]);
        } finally { full.end(); }
    });

    test('a player in view who sells nothing costs a few ticks, and the whole amount comes', async () => {
        const run = store();
        try {
            expect((await run.all([10, 10, 10, 10, 10])).every(r => r.success)).toBe(true);
            expect(run.held()).toBe(50);
            expect(run.server()).toBe(0);
            expect(run.ledger()).toBe(0);
            expect(run.ticks()).toBeLessThanOrEqual(3);
        } finally { run.end(); }
    });

    test('with no player in view, and for cheap goods, every click leaves in the same tick as asked', async () => {
        for (const o of [{ players: [] }, { id: 556 }]) {
            const run = store(o);
            try {
                for (const n of [10, 10, 10, 10, 10]) expect(run.buy(n)).toMatchObject({ success: true });
                expect(run.sent).toEqual(Array(5).fill({ tick: 0, amount: 10 }));
            } finally { run.end(); }
        }
    });

    test('one unit of a dear item leaves at once, the second waits for the coins of the first', async () => {
        const run = store({ id: 1391, at: { worldX: 3203, worldZ: 3434, level: 0 } });
        try {
            await run.all([1, 1]);
            expect(run.held()).toBe(2);
            expect(run.sent[0]!.tick).toBe(0);
            expect(run.sent[1]!.tick).toBe(1);
        } finally { run.end(); }
    });

    test('a click each tick at an empty shelf never waits', async () => {
        const run = store({ id: 1391, at: { worldX: 3203, worldZ: 3434, level: 0 }, shelf: 0, sales: { 9: 1 } });
        try {
            for (let i = 0; i < 9; i++) { expect(run.buy(1)).toMatchObject({ success: true }); await run.step(); }
            expect(run.sent.map(c => c.tick)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
            expect(run.held()).toBe(1);
        } finally { run.end(); }
    });

    test('the margin left counts, and the worst price is the floor of shop.rs2', () => {
        const r = law(), base = r.stock.get('lawrune')!;
        expect(worstShopSaving(40, r, base, 1)).toBe(36);
        expect(worstShopSaving(40, r, base, 10)).toBe(360);
        const paid = (stock: number) => Array.from({ length: 5 }, (_, k) => shopUnitPrice(40, r.sell, r.delta, stock - k, base)).reduce((a, b) => a + b, 0);
        expect(savingFromCoins(40, r, base, 200, 5, paid(200))).toBe(0);
        expect(savingFromCoins(40, r, base, 200, 5, paid(262))).toBe(overstockAdvantage(40, r, base, 262, 5));
        expect(savingFromCoins(40, r, base, 200, 5, 3)).toBeUndefined();
    });

    test('each shop with keepers out of view of each other is named', () => {
        const at = new Map<string, { x: number; z: number; level: number }[]>();
        for (const n of loadNpcs() as readonly { name: string; debugname: string; spawns: { x: number; z: number; level?: number }[] }[]) {
            const name = new RegExp(`^${n.name.replace(/[^\w ]/g, '.')}$`);
            for (const spawn of n.spawns) for (const r of shopRules(name, spawn)) {
                if (r.npc === n.debugname) at.set(r.inv, [...(at.get(r.inv) ?? []), { x: spawn.x, z: spawn.z, level: spawn.level ?? 0 }]);
            }
        }
        const far = [...at].filter(([, p]) => p.some(a => a.level !== p[0]!.level || Math.max(Math.abs(a.x - p[0]!.x), Math.abs(a.z - p[0]!.z)) > 12));
        expect(far.map(([inv]) => inv).filter(inv => !SPREAD_SHOPS.has(inv))).toEqual([]);
        expect(at.size).toBeGreaterThan(100);
    });
});

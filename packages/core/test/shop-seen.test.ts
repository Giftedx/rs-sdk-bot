import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { appendShopSeen, opportunisticShopDecision, readShopSeen, readShopSeenFor, recentStockChance, SHOP_RETRY_TICKS, SHOP_SEEN_RECENT_OPENS, SHOP_SEEN_WINDOW_MS, shopReach, shopVisitCost, shopSeenDir, shopSeenWatcher, shopSlug, shouldLookInShop, stockChance, type ShopSeen, emptyShelfOf, noteShelf, noteShort, shelfNow, shelfStop, SHOP_SEEN_MAX_BYTES } from '../src/shop-seen';
import { advancePracticeShops, practiceShopSnapshot, resetDrainedShopsForTest, shelfClock, startPracticeShops, type PracticeShops } from '../src/shop-memory';

const shelf = (title: string, items: { id: number; name: string; count: number }[]) => ({ isOpen: true, title, shopItems: items });
const air = (count: number) => ({ id: 556, name: 'Air rune', count });

test('a shop title gives a file key', () => {
    expect(shopSlug("Aubury's Rune Shop.")).toBe('auburys-rune-shop');
    expect(shopSlug('  ')).toBe('shop');
});

test('the watcher records a shop once per open, with the whole shelf, stocked or not', () => {
    const w = shopSeenWatcher('Abc', () => 5);
    expect(w(null, 1)).toBeNull();
    // The interface can open a tick before its items.
    expect(w(shelf("Aubury's Rune Shop.", []), 2)).toBeNull();
    const first = w(shelf("Aubury's Rune Shop.", [air(0), { id: 558, name: 'Mind rune', count: 3 }]), 3);
    expect(first).toEqual({ at: 5, tick: 3, bot: 'Abc', shop: 'auburys-rune-shop', items: [air(0), { id: 558, name: 'Mind rune', count: 3 }] });
    expect(w(shelf("Aubury's Rune Shop.", [air(1)]), 4)).toBeNull();
    expect(w({ isOpen: false, title: '', shopItems: [] }, 5)).toBeNull();
    expect(w(shelf("Aubury's Rune Shop.", [air(2)]), 6)?.items).toEqual([air(2)]);
    expect(w(shelf("Betty's Magic Emporium.", [air(0)]), 7)?.shop).toBe('bettys-magic-emporium');
});

test('opens append to a per-shop record on the server side the bot plays', () => {
    const base = mkdtempSync(join(tmpdir(), 'shop-seen-'));
    try {
        const rec: ShopSeen = { at: 1, tick: 2, bot: 'Abc', shop: 'auburys-rune-shop', items: [air(0)] };
        appendShopSeen('localhost:43594', rec, base);
        appendShopSeen('localhost:43594', { ...rec, at: 3, items: [air(4)] }, base);
        expect(shopSeenDir('localhost:43594', base)).toContain(join('sim', 'shop-seen'));
        expect(shopSeenDir('203.0.113.7:43594', base)).toContain(join('live', 'shop-seen'));
        const back = readShopSeen('localhost:43594', "Aubury's Rune Shop.", base);
        expect(back.map(r => r.at)).toEqual([1, 3]);
        expect(readFileSync(join(shopSeenDir('localhost:43594', base), 'auburys-rune-shop.jsonl'), 'utf8').split('\n').filter(Boolean)).toHaveLength(2);
        expect(readShopSeen('203.0.113.7:43594', 'auburys-rune-shop', base)).toEqual([]);
    } finally {
        rmSync(base, { recursive: true, force: true });
    }
});

test('opportunisticShopDecision requires minOpens before suppressing unrecorded shops and blocks known-empty live shops', () => {
    const base = mkdtempSync(join(tmpdir(), 'shop-seen-opp-'));
    try {
        const now = 10_000_000;
        const shop = "Gerrant's Fishy Business.";
        // Fewer than 3 opens defaults to visit=true, observed=false.
        expect(opportunisticShopDecision({ account: 'liveacct', shop, itemId: 314, ticksSaved: 150, detourTicks: 90, now, base }))
            .toEqual({ visit: true, observed: false, chance: 0, opens: 0 });
        for (let i = 0; i < 2; i++) {
            appendShopSeen('live', { at: now - 1000 * (i + 1), tick: i + 1, bot: 'b', shop: shopSlug(shop), items: [{ id: 314, name: 'Feather', count: 0 }] }, base);
        }
        expect(opportunisticShopDecision({ account: 'liveacct', shop, itemId: 314, ticksSaved: 150, detourTicks: 90, now, base }).visit).toBe(true);
        // 3rd empty open flips observed=true and suppresses the wasteful walk.
        appendShopSeen('live', { at: now - 500, tick: 3, bot: 'b', shop: shopSlug(shop), items: [{ id: 314, name: 'Feather', count: 0 }] }, base);
        expect(opportunisticShopDecision({ account: 'liveacct', shop, itemId: 314, ticksSaved: 150, detourTicks: 90, now, base }))
            .toEqual({ visit: false, observed: true, chance: 0, opens: 3 });
        // Restocked records flip decision back to visit=true.
        for (let i = 0; i < 6; i++) {
            appendShopSeen('live', { at: now - 100 + i, tick: 10 + i, bot: 'b', shop: shopSlug(shop), items: [{ id: 314, name: 'Feather', count: 500 }] }, base);
        }
        const stocked = opportunisticShopDecision({ account: 'liveacct', shop, itemId: 314, ticksSaved: 150, detourTicks: 90, now, base });
        expect(stocked.observed).toBe(true);
        expect(stocked.visit).toBe(true);
    } finally {
        rmSync(base, { recursive: true, force: true });
    }
});

test('the stock chance is the share of opens with the item above 0; no record is an empty shelf', () => {
    const rec = (at: number, count: number): ShopSeen => ({ at, tick: at, bot: 'A', shop: 's', items: [air(count)] });
    expect(stockChance([], 556)).toEqual({ chance: 0, opens: 0 });
    const seen = [rec(1, 0), rec(2, 0), rec(3, 5), rec(4, 0)];
    expect(stockChance(seen, 556)).toEqual({ chance: 0.25, opens: 4 });
    expect(stockChance(seen, 556, 3)).toEqual({ chance: 0.5, opens: 2 });
    expect(stockChance(seen, 558)).toEqual({ chance: 0, opens: 4 });
});

test('a shop visit pays only when chance times ticks saved beats the detour and the open', () => {
    // An empty-every-time shelf is worth a look only on the path.
    expect(shouldLookInShop({ chance: 0, ticksSaved: 5000, detourTicks: 0, openTicks: 3 })).toBe(false);
    expect(shouldLookInShop({ chance: 0.5, ticksSaved: 100, detourTicks: 40, openTicks: 3 })).toBe(true);
    expect(shouldLookInShop({ chance: 0.5, ticksSaved: 100, detourTicks: 48, openTicks: 3 })).toBe(false);
});

test('the shop reach is where shouldLookInShop turns: a gather past it loses to the shop', () => {
    for (const [chance, detourTicks] of [[0.5, 40], [0.9, 30], [0.1, 250]] as const) {
        const reach = shopReach({ chance, detourTicks });
        expect(shouldLookInShop({ chance, ticksSaved: reach + 1, detourTicks, openTicks: 3 })).toBe(true);
        expect(shouldLookInShop({ chance, ticksSaved: reach - 1, detourTicks, openTicks: 3 })).toBe(false);
    }
    expect(shopReach({ chance: 0, detourTicks: 10 })).toBe(Infinity);
    expect(shopReach({ chance: 1, detourTicks: Infinity })).toBe(Infinity);
});

test("an account's opens come from its own world: practice for a practice bot, live otherwise", () => {
    const base = mkdtempSync(join(tmpdir(), 'shop-seen-for-'));
    try {
        mkdirSync(join(base, '.practice', 'sim', 'bots', 'pbot'), { recursive: true });
        writeFileSync(join(base, '.practice', 'sim', 'bots', 'pbot', 'bot.env'), 'SERVER=localhost:8888\n');
        const rec = (bot: string, count: number): ShopSeen => ({ at: 1, tick: 1, bot, shop: 'auburys-rune-shop', items: [air(count)] });
        appendShopSeen('localhost:8888', rec('pbot', 0), base);
        appendShopSeen('live', rec('lbot', 5), base);
        expect(readShopSeenFor('pbot', "Aubury's Rune Shop.", base).map(r => r.bot)).toEqual(['pbot']);
        expect(readShopSeenFor('lbot', "Aubury's Rune Shop.", base).map(r => r.bot)).toEqual(['lbot']);
    } finally {
        rmSync(base, { recursive: true, force: true });
    }
});

test('opportunisticShopDecision requires minOpens before suppressing unrecorded shops and blocks known-empty live shops', () => {
    const base = mkdtempSync(join(tmpdir(), 'shop-seen-opp-'));
    try {
        const now = 10_000_000;
        const shop = "Gerrant's Fishy Business.";
        // Fewer than 3 opens defaults to visit=true, observed=false.
        expect(opportunisticShopDecision({ account: 'liveacct', shop, itemId: 314, ticksSaved: 150, detourTicks: 90, now, base }))
            .toEqual({ visit: true, observed: false, chance: 0, opens: 0 });
        for (let i = 0; i < 2; i++) {
            appendShopSeen('live', { at: now - 1000 * (i + 1), tick: i + 1, bot: 'b', shop: shopSlug(shop), items: [{ id: 314, name: 'Feather', count: 0 }] }, base);
        }
        expect(opportunisticShopDecision({ account: 'liveacct', shop, itemId: 314, ticksSaved: 150, detourTicks: 90, now, base }).visit).toBe(true);
        // 3rd empty open flips observed=true and suppresses the wasteful walk.
        appendShopSeen('live', { at: now - 500, tick: 3, bot: 'b', shop: shopSlug(shop), items: [{ id: 314, name: 'Feather', count: 0 }] }, base);
        expect(opportunisticShopDecision({ account: 'liveacct', shop, itemId: 314, ticksSaved: 150, detourTicks: 90, now, base }))
            .toEqual({ visit: false, observed: true, chance: 0, opens: 3 });
        // Restocked records flip decision back to visit=true.
        for (let i = 0; i < 6; i++) {
            appendShopSeen('live', { at: now - 100 + i, tick: 10 + i, bot: 'b', shop: shopSlug(shop), items: [{ id: 314, name: 'Feather', count: 500 }] }, base);
        }
        const stocked = opportunisticShopDecision({ account: 'liveacct', shop, itemId: 314, ticksSaved: 150, detourTicks: 90, now, base });
        expect(stocked.observed).toBe(true);
        expect(stocked.visit).toBe(true);
    } finally {
        rmSync(base, { recursive: true, force: true });
    }
});

test('the stock chance reads the last opens of any age when the window holds too few', () => {
    // Jatix's vial on the live record: 5 of 30 opens stocked, the last one 13 hours before the plan.
    const vial = (count: number) => ({ id: 229, name: 'Vial', count });
    const last = 1_000_000_000;
    const opens: ShopSeen[] = Array.from({ length: 30 }, (_, i) => ({ at: last - (29 - i) * 60_000, tick: i, bot: 'Abc', shop: 'jatixs-herblore-shop', items: [vial(i % 6 === 0 ? 1 : 0)] }));
    const now = last + 13 * 3_600_000;
    expect(stockChance(opens, 229, now - SHOP_SEEN_WINDOW_MS)).toEqual({ chance: 0, opens: 0 });
    expect(recentStockChance(opens, 229, now)).toEqual({ chance: 5 / 30, opens: 30 });
    // Only the last SHOP_SEEN_RECENT_OPENS count: 40 older stocked opens do not hide the 30 camped ones.
    const older: ShopSeen[] = Array.from({ length: 40 }, (_, i) => ({ ...opens[0]!, at: last - 10_000_000 - i, items: [vial(5)] }));
    expect(recentStockChance([...older, ...opens], 229, now).opens).toBe(SHOP_SEEN_RECENT_OPENS);
    expect(recentStockChance([...older, ...opens], 229, now).chance).toBe(5 / 30);
    // Three or more opens in the window: the window alone.
    const fresh: ShopSeen[] = [1, 2, 3].map(i => ({ ...opens[0]!, at: now - i * 60_000, items: [vial(2)] }));
    expect(recentStockChance([...opens, ...fresh], 229, now)).toEqual({ chance: 1, opens: 3 });
});

test('a shop visit costs its travel and a logged-out retry for each expected miss', () => {
    // A retry: the relog penalty (6), the login ticks (3) and an open (3).
    expect(SHOP_RETRY_TICKS).toBe(12);
    expect(shopVisitCost({ chance: 1, travel: 40 })).toBe(40);
    expect(shopVisitCost({ chance: 2, travel: 40 })).toBe(40);
    expect(shopVisitCost({ chance: 0.5, travel: 40 })).toBe(52);
    expect(shopVisitCost({ chance: 5 / 30, travel: 13 })).toBeCloseTo(73);
    expect(shopVisitCost({ chance: 0, travel: 13 })).toBe(Infinity);
    expect(shopVisitCost({ chance: 0.5, travel: Infinity })).toBe(Infinity);
});

test('the empty shelf that a failure names is found by its item name or its short count', () => {
    const shop = (counts: [number, string, number][]) => ({ isOpen: true, title: "Jiminua's Jungle Store.", shopItems: counts.map(([id, name, count]) => ({ id, name, count })) });
    noteShelf('Shelfy', shop([[175, 'Antipoison(3)', 0], [954, 'Rope', 0], [590, 'Tinderbox', 2]]), 1_000);
    expect(emptyShelfOf('shelfy', 'crest-prep failed to buy antipoison from Jiminua', 900)).toEqual({ shop: 'jiminuas-jungle-store', id: 175, name: 'Antipoison(3)', missing: 1 });
    noteShort('Shelfy', 175, 2);
    expect(emptyShelfOf('shelfy', 'sweep missing 995:20, 175:2', 900)?.missing).toBe(2);
    // A shelf of an earlier step, an item in stock and a failure with another cause give no wait.
    expect(emptyShelfOf('shelfy', 'failed to buy antipoison', 1_001)).toBeNull();
    expect(emptyShelfOf('shelfy', 'no tinderbox for the fire', 900)).toBeNull();
    expect(emptyShelfOf('shelfy', 'route timeout to the europe gate', 900)).toBeNull();
    expect(emptyShelfOf('other', 'failed to buy antipoison', 900)).toBeNull();
});

test('a shelf with fewer units than the step wanted counts as short, with the units left', () => {
    // Betty at 129 mind runes, and another buyer took them before the click: 3 were back when the step ended.
    noteShelf('Thin', { isOpen: true, title: "Betty's Magic Emporium.", shopItems: [{ id: 558, name: 'Mind rune', count: 3 }] }, 1_000);
    const text = 'quest-sweep horror bought 0 of 80 Mind rune in place of Chaos rune: short 558:80';
    expect(emptyShelfOf('thin', text, 900)).toBeNull();
    noteShort('Thin', 558, 80);
    expect(emptyShelfOf('thin', text, 900)).toEqual({ shop: 'bettys-magic-emporium', id: 558, name: 'Mind rune', missing: 80, left: 3 });
});

test('a marked failure gives its shelf without the name of the item in the text', () => {
    const baker = (count: number) => noteShelf('Marked', { isOpen: true, title: "Ardougne Baker's Stall.", shopItems: [{ id: 1891, name: 'Cake', count }] }, 1_000);
    baker(0);
    const text = shelfStop('Marked', 1891, 1, 'baker sold nothing');
    expect(text).toBe('baker sold nothing');
    expect(emptyShelfOf('marked', 'RESULT fail Error: Desert Treasure: baker sold nothing', 900)).toMatchObject({ id: 1891, missing: 1 });
    expect(emptyShelfOf('marked', 'RESULT fail no ashes', 900)).toBeNull();
    expect(emptyShelfOf('marked', text, 1_001)).toBeNull();
    // A shelf with enough units and an item that no opened shop lists leave no mark.
    baker(1);
    shelfStop('Marked', 1891, 1, text);
    expect(emptyShelfOf('marked', text, 900)).toBeNull();
    shelfStop('Marked', 1539, 12, text);
    expect(emptyShelfOf('marked', text, 900)).toBeNull();
});

test('a failure that names the item by its id finds the empty shelf', () => {
    noteShelf('ById', { isOpen: true, title: "Jiminua's Jungle Store.", shopItems: [{ id: 175, name: 'Antipoison(3)', count: 0 }] }, 1_000);
    for (const text of ['Slayer stock, cash or pack space short for 175: want 1 stock 0', 'Slayer purchase unobserved 175', 'shop Jiminua out of stock 175 (closed)', 'not bought 175'])
        expect(emptyShelfOf('byid', text, 900)?.id).toBe(175);
    for (const text of ['no route in 175 ticks', 'price 175 coins 10', 'short for 1755']) expect(emptyShelfOf('byid', text, 900)).toBeNull();
});

describe('the looks of a practice chain', () => {
    const SHOP = "Aubury's Rune Shop.", START: PracticeShops = { remaining: {}, clock: 1_000_000 }, HOUR = 3_600_000;
    let base = '', lockstep: string | undefined;
    beforeEach(() => { lockstep = process.env.SIM_LOCKSTEP; process.env.SIM_LOCKSTEP = '1'; base = mkdtempSync(join(tmpdir(), 'shop-worlds-')); });
    afterEach(() => {
        resetDrainedShopsForTest();
        if (lockstep === undefined) delete process.env.SIM_LOCKSTEP;
        else process.env.SIM_LOCKSTEP = lockstep;
        rmSync(base, { recursive: true, force: true });
    });
    const look = (count: number, bot = 'b') => appendShopSeen('localhost:8888', { at: shelfClock(), tick: 1, bot, shop: 'auburys-rune-shop', items: [air(count)] }, base);
    const seen = () => readShopSeen('localhost:8888', SHOP, base);
    const onShelf = () => shelfNow(seen(), 556, { stock: 100, refillTicks: 1_000_000 });

    test('an older chain with an empty shelf at a later time never wins over a look of this chain', () => {
        startPracticeShops({ ...START, clock: START.clock! + HOUR });
        look(0);
        startPracticeShops(START);
        look(100);
        expect(onShelf()).toBe(100);
        advancePracticeShops(2 * HOUR);
        expect(onShelf()).toBe(100);
        expect(seen()).toHaveLength(1);
    });

    test('the next login reads the looks of the logins before it, and two plays from one save do not read each other', () => {
        startPracticeShops(START);
        look(100);
        advancePracticeShops(400);
        const save = JSON.parse(JSON.stringify(practiceShopSnapshot())) as PracticeShops;
        // The login that wrote the save plays on, and then one play from the save.
        advancePracticeShops(400);
        look(1);
        startPracticeShops(save);
        advancePracticeShops(800);
        look(2);
        expect(seen().map(r => r.items[0]!.count)).toEqual([100, 2]);
        startPracticeShops(save);
        advancePracticeShops(HOUR);
        expect(seen().map(r => r.items[0]!.count)).toEqual([100]);
        startPracticeShops(practiceShopSnapshot());
        expect(seen().map(r => r.items[0]!.count)).toEqual([100]);
    });

    test('a look without an identity is of another world in a chain, and a bench case with no chain still reads it', () => {
        look(0);
        expect(seen()).toHaveLength(1);
        startPracticeShops({ ...START, clock: Date.now() + HOUR });
        expect(seen()).toEqual([]);
        // The live record has no worlds.
        appendShopSeen('live', { at: 1, tick: 1, bot: 'b', shop: 'auburys-rune-shop', items: [air(7)] }, base);
        expect(readShopSeen('live', SHOP, base).map(r => r.items[0]!.count)).toEqual([7]);
        expect(readFileSync(join(shopSeenDir('live', base), 'auburys-rune-shop.jsonl'), 'utf8')).toContain('"count":7');
    });

    test('the looks of a parallel seed do not push out the looks of this chain', () => {
        startPracticeShops(START);
        look(100);
        const mine = practiceShopSnapshot();
        startPracticeShops(START);
        const many = 'x'.repeat(100_000);
        for (let i = 0; i <= SHOP_SEEN_MAX_BYTES / 100_000; i++) look(0, many);
        startPracticeShops(mine);
        expect(seen().map(r => r.items[0]!.count)).toEqual([100]);
    });

    test('the first look of a login drops the folders of logins that nobody plays on', () => {
        const worlds = join(shopSeenDir('localhost:8888', base), 'worlds'), old = join(worlds, 'old'), fresh = join(worlds, 'fresh'), week = Date.now() / 1_000 - 8 * 86_400;
        for (const dir of [old, fresh]) mkdirSync(dir, { recursive: true });
        utimesSync(old, week, week);
        startPracticeShops(START);
        look(1);
        expect([existsSync(old), existsSync(fresh)]).toEqual([false, true]);
        expect(seen()).toHaveLength(1);
    });

    test('the looks of a save older than a week stay for the login that plays it on, and count as used again', () => {
        const worlds = join(shopSeenDir('localhost:8888', base), 'worlds'), week = Date.now() / 1_000 - 8 * 86_400;
        startPracticeShops(START);
        look(100);
        const save = practiceShopSnapshot(), named = join(worlds, save.worlds![0]!.id), other = join(worlds, 'other');
        mkdirSync(other);
        for (const dir of [named, other]) utimesSync(dir, week, week);
        startPracticeShops(save);
        look(99);
        expect([existsSync(named), existsSync(other)]).toEqual([true, false]);
        expect(seen().map(r => r.items[0]!.count)).toEqual([100, 99]);
        // The first look of another chain takes no folder that this login has used.
        startPracticeShops(START);
        look(1);
        startPracticeShops(save);
        expect(seen().map(r => r.items[0]!.count)).toEqual([100]);
    });

    test('a save with a wrong identity stops the replay', () => {
        expect(() => startPracticeShops({ ...START, worlds: [{ id: '../../live/shop-seen', until: 1 }] })).toThrow('world');
    });
});

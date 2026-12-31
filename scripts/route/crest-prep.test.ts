import { shopRoomDrops } from '../../packages/workers/src/quest/prep-utils';
import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
    acquireShiloRuby,
    ardougneRubySeen,
    CREST_PREP_ITEMS,
    CREST_PREP_KEEP_LAWS,
    CREST_RUBIES,
    crestPrepBankNeeds,
    crestPrepEntryBank,
    crestPrepMagicGuildRuneTargets,
    crestPrepStageNeeds,
    crestFireFloor,
    crestShopJunk,
    goldRoomDrops,
    leaveGoldRooms,
    openGoldRoom,
    crestPrepTeleRunes,
    shouldCrestPrepWatchtowerTele,
    SHILO_GEM_RESPAWN_TICKS,
    SHILO_IDLE_TICKS,
    SHILO_RUBY_CHANCE,
    shiloRubyGemBound,
    ensureCrestPrep,
    planCrestCoinBudget,
    shiloGemDrops,
    shiloGemMiner,
    shiloGemSpot,
    shiloGemStep,
    shiloGemsEmptyText,
    shiloPlayersFor,
    SHILO_RELOG_TICKS,
    shiloGemUp,
    type CrestPrepHandle,
    buyAntipoison,
} from './crest-prep';
import { ARDOUGNE_RUBY_RESTOCK_TICKS, ardougneRubyGone, lastArdougneRubyOpen } from '../../packages/workers/src/bank-artisan/amulet-trip';

// The merchant skip reads the live shop record: the tests read an empty temp root, not this checkout's .practice.
ardougneRubySeen.base = mkdtempSync(join(tmpdir(), 'crest-root-'));
import { SNIPE_LEAD_TICKS, SNIPE_ONLINE_MAX_TICKS, rockSpotter, type RuniteSpot } from '../../packages/workers/src/gather/runite-spot';
import { parseSiteToken } from '../../packages/core/src/site-census';
import { isContestedWait, parseWaitOffline, shouldWaitOffline } from '../../packages/core/src/wait-offline';
import { clearShopItemDrained } from '../../packages/core/src/shop-memory';
import { questDefinitions } from '../../packages/core/src/quest-status';

// The gem rock record of each test goes to its own temporary file.
const freshSpot = () => { shiloGemSpot.path = join(mkdtempSync(join(tmpdir(), 'shilo-spot-')), 'spot.json'); };
freshSpot();

test('ensureCrestPrep buys Dommik moulds, defers tuna/swordfish to Alfonse, buys Law runes upstairs, and teleports to Varrock East Bank', async () => {
    let pos = { worldX: 3092, worldZ: 3242, level: 0 };
    const inv = new Map<number, number>();
    const bank = new Map<number, number>([
        [CREST_PREP_ITEMS.coins, 9950],
        [CREST_PREP_ITEMS.uncutRuby, 2],
        [CREST_PREP_ITEMS.chisel, 1],
        [CREST_PREP_ITEMS.smallNet, 1],
        [CREST_PREP_ITEMS.bigNet, 1],
        [CREST_PREP_ITEMS.harpoon, 1],
        [1265, 1],
        [CREST_PREP_ITEMS.antipoison3, 1],
        [329, 10],
    ]);
    let bankOpen = false;
    let shopOpen = false;
    let currentShop = '';
    const travels: string[] = [];
    const shopItemsByKeeper: Record<string, Array<{ id: number; name: string; count: number; slot: number }>> = {
        Dommik: [
            { id: CREST_PREP_ITEMS.ringMould, name: 'Ring mould', count: 4, slot: 0 },
            { id: CREST_PREP_ITEMS.neckMould, name: 'Necklace mould', count: 2, slot: 1 },
        ],
        'Alfonse the waiter': [
            { id: CREST_PREP_ITEMS.tuna, name: 'Tuna', count: 5, slot: 0 },
            { id: CREST_PREP_ITEMS.swordfish, name: 'Swordfish', count: 2, slot: 1 },
        ],
        Jiminua: [{ id: CREST_PREP_ITEMS.antipoison3, name: 'Antipoison(3)', count: 10, slot: 0 }],
        Harry: [
            { id: CREST_PREP_ITEMS.smallNet, name: 'Small fishing net', count: 5, slot: 0 },
            { id: CREST_PREP_ITEMS.bigNet, name: 'Big fishing net', count: 5, slot: 1 },
        ],
        'Magic Store owner': [
            { id: CREST_PREP_ITEMS.law, name: 'Law rune', count: 1000, slot: 0 },
            { id: CREST_PREP_ITEMS.air, name: 'Air rune', count: 3000, slot: 1 },
            { id: CREST_PREP_ITEMS.water, name: 'Water rune', count: 3000, slot: 2 },
            { id: CREST_PREP_ITEMS.earth, name: 'Earth rune', count: 3000, slot: 3 },
            { id: CREST_PREP_ITEMS.fire, name: 'Fire rune', count: 3000, slot: 4 },
            { id: CREST_PREP_ITEMS.death, name: 'Death rune', count: 1000, slot: 5 },
        ],
    };

    let ticks = 0;
    const invList = () => [...inv].filter(([, c]) => c > 0).map(([id, count], slot) => ({ id, name: id === CREST_PREP_ITEMS.perfectOre ? "'perfect' gold ore" : String(id), count, slot }));
    const bankList = () => [...bank].filter(([, c]) => c > 0).map(([id, count], slot) => ({ id, name: String(id), count, slot }));
    let inDungeon = false;
    let barCount = 0;
    let bankGen = 1;
    const gameMessages: Array<{ type: number; text: string }> = [];

    const fakeQ: CrestPrepHandle = {
        s: {
            tick: () => ticks++,
            onTick: (fn: () => void) => {
                const id = setInterval(fn, 1);
                return () => clearInterval(id);
            },
            bankObservation: () => ({ generation: bankGen, isOpen: bankOpen, items: bankList() }),
            direct: async (act: any) => {
                if (act?.type === 'bankWithdraw') {
                    const row = bankList().find(r => r.slot === act.slot);
                    if (row) {
                        const take = Math.min(row.count, act.amount < 0 ? row.count : act.amount);
                        bank.set(row.id, (bank.get(row.id) ?? 0) - take);
                        inv.set(row.id, (inv.get(row.id) ?? 0) + take);
                        bankGen++;
                    }
                }
                if (act?.type === 'depositBankItem') {
                    const row = invList().find(r => r.slot === act.slot);
                    if (row) {
                        const put = Math.min(row.count, act.amount ?? row.count);
                        inv.set(row.id, (inv.get(row.id) ?? 0) - put);
                        bank.set(row.id, (bank.get(row.id) ?? 0) + put);
                    }
                }
                if (act?.type === 'closeModal') { bankOpen = false; shopOpen = false; }
                if (act?.type === 'interactNpc') {
                    if (act.npcIndex === 2) inv.set(CREST_PREP_ITEMS.rawShrimp, 1);
                    else if (act.npcIndex === 3) inv.set(CREST_PREP_ITEMS.rawBass, 1);
                    else if (currentShop) shopOpen = true;
                }
                return { success: true };
            },
            bot: {
                openBank: async () => { bankOpen = true; return { success: true }; },
                withdrawItem: async (row: any, amt: number) => {
                    const avail = bank.get(row.id) ?? 0;
                    const take = amt < 0 ? avail : Math.min(avail, amt);
                    if (take > 0) {
                        bank.set(row.id, avail - take);
                        inv.set(row.id, (inv.get(row.id) ?? 0) + take);
                        bankGen++;
                    }
                    return { success: true };
                },
                depositItem: async (it: any, amt: number) => {
                    const have = inv.get(it.id) ?? 0;
                    const put = amt < 0 ? have : Math.min(have, amt);
                    if (put > 0) {
                        inv.set(it.id, have - put);
                        bank.set(it.id, (bank.get(it.id) ?? 0) + put);
                        bankGen++;
                    }
                    return { success: true };
                },
                buyFromShop: async (item: any, amt: number) => {
                    const list = shopItemsByKeeper[currentShop] ?? [];
                    const found = item instanceof RegExp ? list.find(i => item.test(i.name)) : item;
                    if (found) inv.set(found.id, (inv.get(found.id) ?? 0) + amt);
                    return { success: true };
                },
                closeShop: async () => { shopOpen = false; return { success: true }; },
                dropItem: async () => ({ success: true }),
                equipItem: async () => ({ success: true }),
            },
            sdk: {
                getState: () => ({
                    player: { ...pos, anim: -1 },
                    skills: [{ name: 'Magic', level: 80, baseLevel: 80, xp: 0 }, { name: 'Fishing', level: 99, baseLevel: 99, xp: 13_000_000 }],
                    equipment: [],
                    inventory: invList(),
                    bank: { isOpen: bankOpen, items: bankList() },
                    shop: { isOpen: shopOpen, shopItems: shopItemsByKeeper[currentShop] ?? [] },
                    nearbyLocs: [
                        { id: 1754, name: 'Ladder', x: 2696, z: 3282, distance: 1, optionsWithIndex: [{ text: 'Climb-down', opIndex: 1 }] },
                        { id: 1755, name: 'Ladder', x: 2696, z: 9682, distance: 1, optionsWithIndex: [{ text: 'Climb-up', opIndex: 1 }] },
                        { id: 2099, name: 'Rocks', x: 2737, z: 9686, distance: 1, optionsWithIndex: [{ text: 'Mine', opIndex: 1 }] },
                        { id: 11666, name: 'Furnace', x: 2600, z: 3310, distance: 1 },
                        { id: 2728, name: 'Range', x: 2817, z: 3444, distance: 1 },
                        { id: 1600, name: 'Magic guild door', x: 2584, z: 3087, distance: 1, optionsWithIndex: [{ text: 'Open', opIndex: 1 }] },
                        { id: 1722, name: 'Staircase', x: 2590, z: 3089, distance: 1, optionsWithIndex: [{ text: 'Climb-up', opIndex: 1 }] },
                    ],
                    nearbyNpcs: [
                        ...(currentShop ? [{ index: 1, name: currentShop, distance: 1, optionsWithIndex: [{ text: 'Trade', opIndex: 3 }] }] : []),
                        { index: 2, name: 'Fishing spot', distance: 1, optionsWithIndex: [{ text: 'Net', opIndex: 1 }, { text: 'Bait', opIndex: 2 }] },
                        { index: 3, name: 'Fishing spot', distance: 1, optionsWithIndex: [{ text: 'Net', opIndex: 1 }, { text: 'Harpoon', opIndex: 2 }] },
                    ],
                    gameMessages,
                }),
                getSkillXp: () => inv.get(CREST_PREP_ITEMS.perfectOre) ?? 0,
                sendInteractLoc: async (_x: number, _z: number, id: number) => {
                    if (id === 2099) inv.set(CREST_PREP_ITEMS.perfectOre, (inv.get(CREST_PREP_ITEMS.perfectOre) ?? 0) + 1);
                    return { success: true };
                },
                getSkill: () => ({ level: 80, baseLevel: 80, xp: 0 }),
                getEquipment: () => [],
                getInventory: invList,
                sendUseInventoryItem: async () => ({ success: true }),
                sendUseEquipmentItem: async () => ({ success: true }),
                sendBankWithdraw: async (slot: number, amt: number) => {
                    const row = bankList()[slot];
                    if (row) {
                        const take = Math.min(row.count, amt);
                        bank.set(row.id, (bank.get(row.id) ?? 0) - take);
                        inv.set(row.id, (inv.get(row.id) ?? 0) + take);
                    }
                    return { success: true };
                },
                sendBankDeposit: async (slot: number, amt: number) => {
                    const row = invList().find(r => r.slot === slot) ?? invList()[slot];
                    if (row) {
                        const put = Math.min(row.count, amt);
                        inv.set(row.id, (inv.get(row.id) ?? 0) - put);
                        bank.set(row.id, (bank.get(row.id) ?? 0) + put);
                    }
                    return { success: true };
                },
            },
        } as any,
        st: () => fakeQ.s.sdk.getState(),
        pos: () => pos,
        inv: invList,
        hp: () => 99,
        xp: () => 13_000_000,
        cnt: (id: number) => inv.get(id) ?? 0,
        has: (id: number) => (inv.get(id) ?? 0) > 0,
        slot: (id: number) => invList().find(r => r.id === id)?.slot,
        cheb: (x: number, z: number) => Math.max(Math.abs(pos.worldX - x), Math.abs(pos.worldZ - z)),
        near: (x: number, z: number, tol = 2) => Math.max(Math.abs(pos.worldX - x), Math.abs(pos.worldZ - z)) <= tol,
        lvl: () => pos.level,
        dialogOpen: () => false,
        milestone: () => {},
        guard: async () => {},
        walk: async (label: string, pts: Array<{ x: number; z: number }>) => {
            const to = pts[pts.length - 1]!;
            pos = { ...pos, worldX: to.x, worldZ: to.z };
            if (label === 'to leverg UP' || label.includes('lever')) void 0;
            if (pos.worldX === 2722 && pos.worldZ === 9672) pos = { ...pos, worldZ: 9671 };
            if (pos.worldX === 2719 && pos.worldZ === 9671) pos = { ...pos, worldZ: 9672 };
            if (pos.worldX === 2723 && pos.worldZ === 9710) pos = { ...pos, worldZ: 9711 };
            if (pos.worldX === 2723 && pos.worldZ === 9711) pos = { ...pos, worldZ: 9710 };
            if (pos.worldX === 2727 && pos.worldZ === 9690) pos = { ...pos, worldX: 2728 };
            if (pos.worldX === 2728 && pos.worldZ === 9690) pos = { ...pos, worldX: 2727 };
        },
        travel: async (label: string, to: { x: number; z: number; level?: number }) => {
            travels.push(label);
            pos = { worldX: to.x, worldZ: to.z, level: to.level ?? 0 };
            if (label.includes('dommik')) currentShop = 'Dommik';
            else if (label.includes('harry')) currentShop = 'Harry';
            else if (label.includes('alfonse')) currentShop = 'Alfonse the waiter';
            else if (label.includes('jiminua')) currentShop = 'Jiminua';
            else currentShop = '';
        },
        opLoc: async (loc: any) => {
            if (loc?.id === 1754) { inDungeon = true; pos = { worldX: 2696, worldZ: 9683, level: 0 }; }
            if (loc?.id === 1755) { inDungeon = false; pos = { worldX: 2696, worldZ: 3283, level: 0 }; }
            if (loc?.id === 1600) { pos = { ...pos, worldX: 2585, worldZ: 3087 }; currentShop = 'Magic Store owner'; }
            if (loc?.id === 1722) { pos = { ...pos, level: 1 }; currentShop = 'Magic Store owner'; }
            if (loc?.x === 2722 && loc?.z === 9710) gameMessages.push({ type: 0, text: gameMessages.filter(m => m.text.includes('now up')).length % 2 === 0 ? 'The lever is now up.' : 'The lever is now down.' });
            if (loc?.x === 2724 && loc?.z === 9669) gameMessages.push({ type: 0, text: 'The lever is now up.' }, { type: 0, text: 'The lever is now down.' });
            if (loc?.x === 2722 && loc?.z === 9718) gameMessages.push({ type: 0, text: 'The lever is now up.' });
            if (loc?.x === 2722 && loc?.z === 9671) pos = { ...pos, worldZ: pos.worldZ <= 9671 ? 9672 : 9671 };
            if (loc?.x === 2719 && loc?.z === 9671) pos = { ...pos, worldZ: pos.worldZ <= 9671 ? 9672 : 9671 };
            if (loc?.x === 2723 && loc?.z === 9711) pos = { ...pos, worldZ: pos.worldZ >= 9711 ? 9710 : 9711 };
            if (loc?.x === 2727 && loc?.z === 9690) pos = { ...pos, worldX: pos.worldX >= 2728 ? 2727 : 2728 };
        },
        findLoc: (pred: (l: any) => boolean) => fakeQ.st().nearbyLocs.find(pred),
        talkTo: async () => ({ success: true }),
        opIndex: () => 1,
        useOnLoc: async (itemId: number, loc: any) => {
            if (loc?.id === 11666) {
                inv.set(CREST_PREP_ITEMS.perfectOre, Math.max(0, (inv.get(CREST_PREP_ITEMS.perfectOre) ?? 0) - 1));
                barCount++;
                inv.set(CREST_PREP_ITEMS.perfectBar, (inv.get(CREST_PREP_ITEMS.perfectBar) ?? 0) + 1);
            }
            if (itemId === CREST_PREP_ITEMS.rawShrimp) { inv.delete(itemId); inv.set(CREST_PREP_ITEMS.shrimp, 1); }
            if (itemId === CREST_PREP_ITEMS.rawBass) { inv.delete(itemId); inv.set(CREST_PREP_ITEMS.bass, 1); }
        },
        useOnItem: async (_a: number, b: number) => {
            if (b === CREST_PREP_ITEMS.uncutRuby) {
                inv.set(b, (inv.get(b) ?? 0) - 1);
                inv.set(CREST_PREP_ITEMS.ruby, (inv.get(CREST_PREP_ITEMS.ruby) ?? 0) + 1);
            }
        },
        attackNpc: async () => {},
        waitTicks: async () => {},
        waitUntil: async (pred: () => boolean) => {
            if (pos.worldX === 2837 && pos.worldZ === 3431) inv.set(CREST_PREP_ITEMS.rawShrimp, 1);
            if (pos.worldX === 2845 && pos.worldZ === 3431) inv.set(CREST_PREP_ITEMS.rawBass, 1);
            return pred();
        },
        fail: async (msg: string) => { throw Error(msg); },
        canCast: () => (inv.get(CREST_PREP_ITEMS.law) ?? 0) >= 1 && (inv.get(CREST_PREP_ITEMS.air) ?? 0) >= 3 && (inv.get(CREST_PREP_ITEMS.earth) ?? 0) >= 1,
        teleport: async (_label: string, _comp: string, x: number, z: number) => {
            pos = { worldX: x, worldZ: z, level: 0 };
        },
    };

    await ensureCrestPrep(fakeQ);
    expect(travels).toContain('to al kharid dommik');
    expect(travels).toContain('to brimhaven alfonse');
    expect(travels).not.toContain('to harpoon spot');
    expect(travels).toContain('travel crest-prep final bank');
    expect(pos).toMatchObject({ worldX: 3253, worldZ: 3420, level: 0 });
    expect(bank.get(CREST_PREP_ITEMS.law)).toBeGreaterThanOrEqual(9);
    expect(bank.get(CREST_PREP_ITEMS.air)).toBeGreaterThanOrEqual(105);
    expect(bank.get(CREST_PREP_ITEMS.water)).toBeGreaterThanOrEqual(12);
    expect(bank.get(CREST_PREP_ITEMS.earth)).toBeGreaterThanOrEqual(15);
    expect(bank.get(CREST_PREP_ITEMS.fire)).toBeGreaterThanOrEqual(70);
    expect(bank.get(CREST_PREP_ITEMS.death)).toBeGreaterThanOrEqual(24);
    expect(bank.get(CREST_PREP_ITEMS.ringMould)).toBe(1);
    expect(bank.get(CREST_PREP_ITEMS.neckMould)).toBe(1);
    expect(bank.get(CREST_PREP_ITEMS.swordfish)).toBe(1);
});

test('ensureCrestPrep tops up missing Fire runes at Magic Guild even when Law runes >= 10', async () => {
    let pos = { worldX: 3092, worldZ: 3242, level: 0 };
    const inv = new Map<number, number>();
    const bank = new Map<number, number>([
        [CREST_PREP_ITEMS.coins, 5000],
        [CREST_PREP_ITEMS.shrimp, 1],
        [CREST_PREP_ITEMS.bass, 1],
        [CREST_PREP_ITEMS.tuna, 1],
        [CREST_PREP_ITEMS.swordfish, 1],
        [CREST_PREP_ITEMS.perfectBar, 2],
        [CREST_PREP_ITEMS.antipoison3, 2],
        [CREST_PREP_ITEMS.ruby, 2],
        [CREST_PREP_ITEMS.ringMould, 1],
        [CREST_PREP_ITEMS.neckMould, 1],
        [CREST_PREP_ITEMS.law, 15],
        [CREST_PREP_ITEMS.air, 200],
        [CREST_PREP_ITEMS.water, 30],
        [CREST_PREP_ITEMS.earth, 40],
        [CREST_PREP_ITEMS.fire, 56],
        [CREST_PREP_ITEMS.death, 30],
    ]);
    let bankOpen = false;
    let shopOpen = false;
    let currentShop = '';
    let bankGen = 1;
    const invList = () => [...inv].filter(([, c]) => c > 0).map(([id, count], slot) => ({ id, name: String(id), count, slot }));
    const bankList = () => [...bank].filter(([, c]) => c > 0).map(([id, count], slot) => ({ id, name: String(id), count, slot }));
    const storeStock = [
        { id: CREST_PREP_ITEMS.law, name: 'Law rune', count: 1000, slot: 0 },
        { id: CREST_PREP_ITEMS.air, name: 'Air rune', count: 3000, slot: 1 },
        { id: CREST_PREP_ITEMS.water, name: 'Water rune', count: 3000, slot: 2 },
        { id: CREST_PREP_ITEMS.earth, name: 'Earth rune', count: 3000, slot: 3 },
        { id: CREST_PREP_ITEMS.fire, name: 'Fire rune', count: 3000, slot: 4 },
        { id: CREST_PREP_ITEMS.death, name: 'Death rune', count: 1000, slot: 5 },
    ];
    const fakeQ: CrestPrepHandle = {
        s: {
            tick: () => 0,
            onTick: () => () => {},
            bankObservation: () => ({ generation: bankGen, isOpen: bankOpen, items: bankList() }),
            direct: async (act: any) => {
                if (act?.type === 'bankWithdraw') {
                    const row = bankList().find(r => r.slot === act.slot);
                    if (row) {
                        const take = Math.min(row.count, act.amount < 0 ? row.count : act.amount);
                        bank.set(row.id, (bank.get(row.id) ?? 0) - take);
                        inv.set(row.id, (inv.get(row.id) ?? 0) + take);
                        bankGen++;
                    }
                }
                if (act?.type === 'depositBankItem') {
                    const row = invList().find(r => r.slot === act.slot);
                    if (row) {
                        const put = Math.min(row.count, act.amount ?? row.count);
                        inv.set(row.id, (inv.get(row.id) ?? 0) - put);
                        bank.set(row.id, (bank.get(row.id) ?? 0) + put);
                        bankGen++;
                    }
                }
                if (act?.type === 'closeModal') { bankOpen = false; shopOpen = false; }
                if (act?.type === 'interactNpc' && currentShop) shopOpen = true;
                return { success: true };
            },
            bot: {
                openBank: async () => { bankOpen = true; return { success: true }; },
                withdrawItem: async (row: any, amt: number) => {
                    const avail = bank.get(row.id) ?? 0;
                    const take = amt < 0 ? avail : Math.min(avail, amt);
                    if (take > 0) {
                        bank.set(row.id, avail - take);
                        inv.set(row.id, (inv.get(row.id) ?? 0) + take);
                        bankGen++;
                    }
                    return { success: true };
                },
                depositItem: async (it: any, amt: number) => {
                    const have = inv.get(it.id) ?? 0;
                    const put = amt < 0 ? have : Math.min(have, amt);
                    if (put > 0) {
                        inv.set(it.id, have - put);
                        bank.set(it.id, (bank.get(it.id) ?? 0) + put);
                        bankGen++;
                    }
                    return { success: true };
                },
                buyFromShop: async (item: any, amt: number) => {
                    const found = item instanceof RegExp ? storeStock.find(i => item.test(i.name)) : item;
                    if (found) inv.set(found.id, (inv.get(found.id) ?? 0) + amt);
                    return { success: true };
                },
                closeShop: async () => { shopOpen = false; return { success: true }; },
            },
            sdk: {
                getState: () => ({
                    player: { ...pos, anim: -1 },
                    skills: [{ name: 'Magic', level: 80, baseLevel: 80, xp: 0 }],
                    equipment: [],
                    inventory: invList(),
                    bank: { isOpen: bankOpen, items: bankList() },
                    shop: { isOpen: shopOpen, shopItems: storeStock },
                    nearbyLocs: [
                        { id: 1600, name: 'Magic guild door', x: 2584, z: 3087, distance: 1, optionsWithIndex: [{ text: 'Open', opIndex: 1 }] },
                        { id: 1722, name: 'Staircase', x: 2590, z: 3089, distance: 1, optionsWithIndex: [{ text: 'Climb-up', opIndex: 1 }] },
                    ],
                    nearbyNpcs: currentShop ? [{ index: 1, name: currentShop, distance: 1, optionsWithIndex: [{ text: 'Trade', opIndex: 3 }] }] : [],
                    gameMessages: [],
                }),
                getSkill: () => ({ level: 80, baseLevel: 80, xp: 0 }),
                getEquipment: () => [],
                getInventory: invList,
            },
        } as any,
        st: () => fakeQ.s.sdk.getState(),
        pos: () => pos,
        inv: invList,
        hp: () => 99,
        xp: () => 13_000_000,
        cnt: (id: number) => inv.get(id) ?? 0,
        has: (id: number) => (inv.get(id) ?? 0) > 0,
        slot: (id: number) => invList().find(r => r.id === id)?.slot,
        cheb: (x: number, z: number) => Math.max(Math.abs(pos.worldX - x), Math.abs(pos.worldZ - z)),
        near: (x: number, z: number, tol = 2) => Math.max(Math.abs(pos.worldX - x), Math.abs(pos.worldZ - z)) <= tol,
        lvl: () => pos.level,
        dialogOpen: () => false,
        milestone: () => {},
        guard: async () => {},
        walk: async (_l: string, pts: Array<{ x: number; z: number }>) => { const to = pts[pts.length - 1]!; pos = { ...pos, worldX: to.x, worldZ: to.z }; },
        travel: async (_l: string, to: { x: number; z: number; level?: number }) => { pos = { worldX: to.x, worldZ: to.z, level: to.level ?? 0 }; currentShop = ''; },
        opLoc: async (loc: any) => {
            if (loc?.id === 1600) { pos = { ...pos, worldX: 2585, worldZ: 3087 }; currentShop = 'Magic Store owner'; }
            if (loc?.id === 1722) { pos = { ...pos, level: 1 }; currentShop = 'Magic Store owner'; }
        },
        findLoc: (pred: (l: any) => boolean) => fakeQ.st().nearbyLocs.find(pred),
        talkTo: async () => ({ success: true }),
        opIndex: () => 1,
        useOnLoc: async () => {},
        useOnItem: async () => {},
        attackNpc: async () => {},
        waitTicks: async () => {},
        waitUntil: async (pred: () => boolean) => pred(),
        fail: async (msg: string) => { throw Error(msg); },
        canCast: (comp: string) => comp === 'magic:varrock_teleport'
            ? (inv.get(CREST_PREP_ITEMS.law) ?? 0) >= 1 && (inv.get(CREST_PREP_ITEMS.air) ?? 0) >= 3 && (inv.get(CREST_PREP_ITEMS.fire) ?? 0) >= 1
            : (inv.get(CREST_PREP_ITEMS.law) ?? 0) >= 1 && (inv.get(CREST_PREP_ITEMS.air) ?? 0) >= 3 && (inv.get(CREST_PREP_ITEMS.earth) ?? 0) >= 1,
        teleport: async (_l: string, comp: string, x: number, z: number) => {
            inv.set(CREST_PREP_ITEMS.law, (inv.get(CREST_PREP_ITEMS.law) ?? 0) - 1);
            inv.set(CREST_PREP_ITEMS.air, (inv.get(CREST_PREP_ITEMS.air) ?? 0) - 3);
            if (comp === 'magic:varrock_teleport') inv.set(CREST_PREP_ITEMS.fire, (inv.get(CREST_PREP_ITEMS.fire) ?? 0) - 1);
            else inv.set(CREST_PREP_ITEMS.earth, (inv.get(CREST_PREP_ITEMS.earth) ?? 0) - 1);
            pos = { worldX: x, worldZ: z, level: 0 };
        },
    };
    await ensureCrestPrep(fakeQ);
    expect(pos).toMatchObject({ worldX: 3253, worldZ: 3420, level: 0 });
    expect(bank.get(CREST_PREP_ITEMS.fire)).toBe(80);
});

test('crestPrepMagicGuildRuneTargets covers Camelot + Varrock exit teleports so lundail-laws sees >= 100 Air and >= 80 Fire', () => {
    const withCatherby = crestPrepMagicGuildRuneTargets({ needCatherby: true, wantVarrockExit: true });
    expect(withCatherby.air - 5 - 3).toBeGreaterThanOrEqual(100);
    expect(withCatherby.fire - 1).toBe(80);
    const noCatherby = crestPrepMagicGuildRuneTargets({ needCatherby: false, wantVarrockExit: true });
    expect(noCatherby.air - 3).toBeGreaterThanOrEqual(100);
    expect(noCatherby.fire - 1).toBe(80);
    const lowMagic = crestPrepMagicGuildRuneTargets({ needCatherby: false, wantVarrockExit: false });
    expect(lowMagic.fire).toBe(80);
});

test('ensureCrestPrep drops big-net junk at Magic Store owner when pack is full so Fire runes still buy', async () => {
    let pos = { worldX: 3092, worldZ: 3242, level: 0 };
    // Fixed 28-slot inventory (mirrors real RS2 slot stability during batch deposits); travel to Magic Guild fills 28/28 with Raw mackerel (353).
    const packSlots: Array<{ id: number; name: string; count: number } | null> = Array.from({ length: 28 }, () => null);
    const bank = new Map<number, number>([
        [CREST_PREP_ITEMS.coins, 5000],
        [CREST_PREP_ITEMS.shrimp, 1],
        [CREST_PREP_ITEMS.bass, 1],
        [CREST_PREP_ITEMS.tuna, 1],
        [CREST_PREP_ITEMS.swordfish, 1],
        [CREST_PREP_ITEMS.perfectBar, 2],
        [CREST_PREP_ITEMS.antipoison3, 2],
        [CREST_PREP_ITEMS.ruby, 2],
        [CREST_PREP_ITEMS.ringMould, 1],
        [CREST_PREP_ITEMS.neckMould, 1],
        [CREST_PREP_ITEMS.law, 15],
        [CREST_PREP_ITEMS.air, 200],
        [CREST_PREP_ITEMS.water, 30],
        [CREST_PREP_ITEMS.earth, 40],
        [CREST_PREP_ITEMS.fire, 0],
        [CREST_PREP_ITEMS.death, 30],
    ]);
    const stackable = new Set<number>([
        CREST_PREP_ITEMS.coins, CREST_PREP_ITEMS.law, CREST_PREP_ITEMS.air,
        CREST_PREP_ITEMS.water, CREST_PREP_ITEMS.earth, CREST_PREP_ITEMS.fire, CREST_PREP_ITEMS.death,
    ]);
    let bankOpen = false;
    let shopOpen = false;
    let currentShop = '';
    let bankGen = 1;
    let ticks = 0;
    let droppedJunk = 0;
    const invList = () => packSlots.flatMap((r, slot) => (r ? [{ ...r, slot }] : []));
    const invCnt = (id: number) => packSlots.reduce((n, r) => n + (r?.id === id ? r.count : 0), 0);
    const addInv = (id: number, amt: number) => {
        if (stackable.has(id)) {
            const ex = packSlots.find(r => r?.id === id);
            if (ex) { ex.count += amt; return true; }
        }
        const free = packSlots.findIndex(r => r === null);
        if (free < 0) return false;
        packSlots[free] = { id, name: String(id), count: amt };
        return true;
    };
    const subInv = (id: number, amt: number) => {
        let rem = amt;
        for (let i = 0; i < packSlots.length && rem > 0; i++) {
            const r = packSlots[i];
            if (!r || r.id !== id) continue;
            const take = Math.min(rem, r.count);
            r.count -= take;
            rem -= take;
            if (r.count <= 0) packSlots[i] = null;
        }
    };
    const bankList = () => [...bank].filter(([, c]) => c > 0).map(([id, count], slot) => ({ id, name: String(id), count, slot }));
    const storeStock = [
        { id: CREST_PREP_ITEMS.fire, name: 'Fire rune', count: 3000, slot: 0 },
    ];
    const fakeQ: CrestPrepHandle = {
        s: {
            tick: () => ticks++,
            onTick: (fn: () => void) => {
                const id = setInterval(fn, 1);
                return () => clearInterval(id);
            },
            bankObservation: () => ({ generation: bankGen, isOpen: bankOpen, items: bankList() }),
            direct: async (act: any) => {
                if (act?.type === 'bankWithdraw') {
                    const row = bankList().find(r => r.slot === act.slot);
                    if (row) {
                        const take = Math.min(row.count, act.amount < 0 ? row.count : act.amount);
                        bank.set(row.id, (bank.get(row.id) ?? 0) - take);
                        addInv(row.id, take);
                        bankGen++;
                    }
                }
                if (act?.type === 'depositBankItem') {
                    const row = invList().find(r => r.slot === act.slot);
                    if (row) {
                        const have = invCnt(row.id);
                        const put = (act.amount === undefined || act.amount < 0) ? have : Math.min(have, act.amount);
                        subInv(row.id, put);
                        bank.set(row.id, (bank.get(row.id) ?? 0) + put);
                        bankGen++;
                    }
                }
                if (act?.type === 'dropItem') {
                    const row = packSlots[act.slot];
                    if (row) {
                        if (row.id === 353) droppedJunk++;
                        packSlots[act.slot] = null;
                    }
                }
                if (act?.type === 'closeModal') { bankOpen = false; shopOpen = false; }
                if (act?.type === 'interactNpc' && currentShop) shopOpen = true;
                return { success: true };
            },
            bot: {
                openBank: async () => { bankOpen = true; return { success: true }; },
                withdrawItem: async (row: any, amt: number) => {
                    const avail = bank.get(row.id) ?? 0;
                    const take = amt < 0 ? avail : Math.min(avail, amt);
                    if (take > 0 && addInv(row.id, take)) { bank.set(row.id, avail - take); bankGen++; }
                    return { success: true };
                },
                depositItem: async (it: any, amt: number) => {
                    const have = invCnt(it.id);
                    const put = amt < 0 ? have : Math.min(have, amt);
                    if (put > 0) { subInv(it.id, put); bank.set(it.id, (bank.get(it.id) ?? 0) + put); bankGen++; }
                    return { success: true };
                },
                dropItem: async (it: any) => {
                    const idx = packSlots.findIndex(r => r?.id === it.id);
                    if (idx >= 0) { if (it.id === 353) droppedJunk++; packSlots[idx] = null; }
                    return { success: true };
                },
                buyFromShop: async (item: any, amt: number) => {
                    const found = item instanceof RegExp ? storeStock.find(i => item.test(i.name)) : item;
                    if (found && !addInv(found.id, amt)) return { success: false, message: 'pack full' };
                    return { success: true };
                },
                closeShop: async () => { shopOpen = false; return { success: true }; },
            },
            sdk: {
                getState: () => ({
                    player: { ...pos, anim: -1 },
                    skills: [{ name: 'Magic', level: 80, baseLevel: 80, xp: 0 }],
                    equipment: [],
                    inventory: invList(),
                    bank: { isOpen: bankOpen, items: bankList() },
                    shop: { isOpen: shopOpen, shopItems: storeStock },
                    nearbyLocs: [
                        { id: 1600, name: 'Magic guild door', x: 2584, z: 3087, distance: 1, optionsWithIndex: [{ text: 'Open', opIndex: 1 }] },
                        { id: 1722, name: 'Staircase', x: 2590, z: 3089, distance: 1, optionsWithIndex: [{ text: 'Climb-up', opIndex: 1 }] },
                    ],
                    nearbyNpcs: currentShop ? [{ index: 1, name: currentShop, distance: 1, optionsWithIndex: [{ text: 'Trade', opIndex: 3 }] }] : [],
                    gameMessages: [],
                }),
                getSkill: () => ({ level: 80, baseLevel: 80, xp: 0 }),
                getEquipment: () => [],
                getInventory: invList,
            },
        } as any,
        st: () => fakeQ.s.sdk.getState(),
        pos: () => pos,
        inv: invList,
        hp: () => 99,
        xp: () => 13_000_000,
        cnt: invCnt,
        has: (id: number) => invCnt(id) > 0,
        slot: (id: number) => invList().find(r => r.id === id)?.slot,
        cheb: (x: number, z: number) => Math.max(Math.abs(pos.worldX - x), Math.abs(pos.worldZ - z)),
        near: (x: number, z: number, tol = 2) => Math.max(Math.abs(pos.worldX - x), Math.abs(pos.worldZ - z)) <= tol,
        lvl: () => pos.level,
        dialogOpen: () => false,
        milestone: () => {},
        guard: async () => {},
        walk: async (_l: string, pts: Array<{ x: number; z: number }>) => { const to = pts[pts.length - 1]!; pos = { ...pos, worldX: to.x, worldZ: to.z }; },
        travel: async (_l: string, to: { x: number; z: number; level?: number }) => {
            pos = { worldX: to.x, worldZ: to.z, level: to.level ?? 0 };
            currentShop = '';
            // Simulate big-net fishing filling the pack to 28/28 right before entering Magic Guild.
            if (to.x === 2584 && to.z === 3087) {
                for (let i = 0; i < packSlots.length; i++) {
                    if (packSlots[i] === null) packSlots[i] = { id: 353, name: '353', count: 1 };
                }
            }
        },
        opLoc: async (loc: any) => {
            if (loc?.id === 1600) { pos = { ...pos, worldX: 2585, worldZ: 3087 }; currentShop = 'Magic Store owner'; }
            if (loc?.id === 1722) { pos = { ...pos, level: 1 }; currentShop = 'Magic Store owner'; }
        },
        findLoc: (pred: (l: any) => boolean) => fakeQ.st().nearbyLocs.find(pred),
        talkTo: async () => ({ success: true }),
        opIndex: () => 1,
        useOnLoc: async () => {},
        useOnItem: async () => {},
        attackNpc: async () => {},
        waitTicks: async () => {},
        waitUntil: async (pred: () => boolean) => pred(),
        fail: async (msg: string) => { throw Error(msg); },
        canCast: (comp: string) => comp === 'magic:varrock_teleport'
            ? invCnt(CREST_PREP_ITEMS.law) >= 1 && invCnt(CREST_PREP_ITEMS.air) >= 3 && invCnt(CREST_PREP_ITEMS.fire) >= 1
            : false,
        teleport: async (_l: string, _c: string, x: number, z: number) => {
            subInv(CREST_PREP_ITEMS.law, 1);
            subInv(CREST_PREP_ITEMS.air, 3);
            subInv(CREST_PREP_ITEMS.fire, 1);
            pos = { worldX: x, worldZ: z, level: 0 };
        },
    };
    await ensureCrestPrep(fakeQ);
    expect(droppedJunk).toBeGreaterThanOrEqual(1);
    expect(pos).toMatchObject({ worldX: 3253, worldZ: 3420, level: 0 });
    expect(bank.get(CREST_PREP_ITEMS.fire)).toBe(80);
});

test('planCrestCoinBudget covers Harry tools, Brimhaven/Jiminua, and Magic Guild runes', () => {
    // 47-family-crest s7/s9 (run 48225599548) needed Harry nets + Barnaby/Alfonse/Jiminua + 7 Law, 2 Death, 105 Air/Fire.
    const s7 = planCrestCoinBudget({
        haveShrimp: false, haveBass: false, haveTuna: false, haveSwordfish: true,
        haveAnti: 1, buyFishAtAlfonse: true, needGuildRunes: true,
        needLaw: 7, needDeath: 2, needElemental: 105,
    });
    expect(s7).toBe(35 + (30 + 440 + 130) + (7 * 300 + 2 * 220 + 105 * 8) + 350);
    // Route chain 50059665101 seeds 8 and 9: no antipoison and no fish. Jiminua charges 432 + 437, Alfonse 130 + 260.
    const karamja = planCrestCoinBudget({
        haveShrimp: true, haveBass: true, haveTuna: false, haveSwordfish: false,
        haveAnti: 0, buyFishAtAlfonse: true, needGuildRunes: false,
        needLaw: 0, needDeath: 0, needElemental: 0,
    });
    expect(karamja).toBeGreaterThanOrEqual(30 + 432 + 437 + 130 + 260);
    expect(karamja).toBe(30 + 2 * 440 + 130 + 260 + 350);

    const noop = planCrestCoinBudget({
        haveShrimp: true, haveBass: true, haveTuna: true, haveSwordfish: true,
        haveAnti: 2, buyFishAtAlfonse: false, needGuildRunes: false,
        needLaw: 0, needDeath: 0, needElemental: 0,
    });
    expect(noop).toBe(500);
    const shilo = planCrestCoinBudget({
        haveShrimp: true, haveBass: true, haveTuna: true, haveSwordfish: true,
        haveAnti: 2, buyFishAtAlfonse: false, needGuildRunes: false,
        needLaw: 0, needDeath: 0, needElemental: 0, needMineRuby: true,
    });
    expect(shilo).toBe(750);
});

test('ensureCrestPrep tries the gem merchant, then mines Shilo gem rocks and cuts 2 rubies when bank has zero rubies', async () => {
    let pos = { worldX: 2946, worldZ: 3368, level: 0 };
    const inv = new Map<number, number>([[CREST_PREP_ITEMS.coins, 4000]]);
    const bank = new Map<number, number>([
        [1275, 1],
        [CREST_PREP_ITEMS.chisel, 1],
        [946, 1],
        [1511, 1],
        [CREST_PREP_ITEMS.shrimp, 1],
        [CREST_PREP_ITEMS.bass, 1],
        [CREST_PREP_ITEMS.tuna, 1],
        [CREST_PREP_ITEMS.swordfish, 1],
        [CREST_PREP_ITEMS.perfectBar, 2],
        [CREST_PREP_ITEMS.antipoison3, 2],
        [CREST_PREP_ITEMS.ringMould, 1],
        [CREST_PREP_ITEMS.neckMould, 1],
        [CREST_PREP_ITEMS.law, 10],
        [CREST_PREP_ITEMS.air, 105],
        [CREST_PREP_ITEMS.water, 12],
        [CREST_PREP_ITEMS.earth, 16],
        [CREST_PREP_ITEMS.fire, 80],
        [CREST_PREP_ITEMS.death, 24],
    ]);
    let bankOpen = false;
    let shopOpen = false;
    let bankGen = 1;
    let ticks = 0;
    let miningXp = 50000;
    let mineSwing = 0;
    let merchantOpens = 0;
    let dialogState: { isWaiting: boolean; options: Array<{ index: number; text: string }> } | null = null;
    const itemName = (id: number) => id === 995 ? 'Coins' : String(id);
    const invList = () => [...inv].filter(([, c]) => c > 0).map(([id, count], slot) => ({ id, name: itemName(id), count, slot }));
    // Slots stay put within a tick, as in a real bank: a batch withdraw sends every packet from one snapshot.
    const bankList = () => [...bank].map(([id, count], slot) => ({ id, name: itemName(id), count, slot })).filter(r => r.count > 0);
    const fakeQ: CrestPrepHandle = {
        s: {
            tick: () => ticks++,
            onTick: (fn: () => void) => {
                const id = setInterval(fn, 1);
                return () => clearInterval(id);
            },
            bankObservation: () => ({ generation: bankGen, isOpen: bankOpen, items: bankList() }),
            direct: async (act: any) => {
                if (act?.type === 'bankWithdraw') {
                    const row = bankList().find(r => r.slot === act.slot);
                    if (row) {
                        const take = Math.min(row.count, act.amount < 0 ? row.count : act.amount);
                        bank.set(row.id, (bank.get(row.id) ?? 0) - take);
                        inv.set(row.id, (inv.get(row.id) ?? 0) + take);
                        bankGen++;
                    }
                }
                if (act?.type === 'depositBankItem') {
                    const row = invList().find(r => r.slot === act.slot);
                    if (row) {
                        const put = Math.min(row.count, act.amount ?? row.count);
                        inv.set(row.id, (inv.get(row.id) ?? 0) - put);
                        bank.set(row.id, (bank.get(row.id) ?? 0) + put);
                        bankGen++;
                    }
                }
                if (act?.type === 'closeModal') { bankOpen = false; shopOpen = false; dialogState = null; }
                if (act?.type === 'interactNpc' && pos.worldX === 2669 && pos.worldZ === 3303) { shopOpen = true; merchantOpens++; }
                return { success: true };
            },
            bot: {
                openBank: async () => { bankOpen = true; return { success: true }; },
                withdrawItem: async (row: any, amt: number) => {
                    const avail = bank.get(row.id) ?? 0;
                    const take = amt < 0 ? avail : Math.min(avail, amt);
                    if (take > 0) {
                        bank.set(row.id, avail - take);
                        inv.set(row.id, (inv.get(row.id) ?? 0) + take);
                        bankGen++;
                    }
                    return { success: true };
                },
                depositItem: async (it: any, amt: number) => {
                    const have = inv.get(it.id) ?? 0;
                    const put = amt < 0 ? have : Math.min(have, amt);
                    if (put > 0) {
                        inv.set(it.id, have - put);
                        bank.set(it.id, (bank.get(it.id) ?? 0) + put);
                        bankGen++;
                    }
                    return { success: true };
                },
                closeShop: async () => { shopOpen = false; return { success: true }; },
                dropItem: async (it: any) => {
                    inv.delete(it.id);
                    return { success: true };
                },
            },
            sdk: {
                getState: () => ({
                    player: { ...pos, anim: -1 },
                    skills: [{ name: 'Magic', level: 80, baseLevel: 80, xp: 0 }, { name: 'Mining', level: 60, baseLevel: 60, xp: miningXp }],
                    equipment: [],
                    inventory: invList(),
                    bank: { isOpen: bankOpen, items: bankList() },
                    shop: { isOpen: shopOpen, shopItems: shopOpen ? [{ id: CREST_PREP_ITEMS.ruby, name: 'Ruby', count: 0 }] : [] },
                    nearbyLocs: pos.worldZ <= 3015 ? [{ id: 2111, name: 'Rocks', x: 2823, z: 3002, distance: 1, optionsWithIndex: [{ text: 'Mine', opIndex: 1 }] }] : [],
                    nearbyNpcs: [
                        ...(pos.worldZ >= 3200 ? [{ id: 510, index: 1, name: 'Hajedy', distance: 1 }] : []),
                        ...(pos.worldZ <= 2960 ? [{ id: 511, index: 2, name: 'Vigroy', distance: 1 }] : []),
                        ...(pos.worldX === 2669 && pos.worldZ === 3303 ? [{ id: 570, index: 3, name: 'Gem merchant', distance: 1 }] : []),
                    ],
                    dialog: dialogState,
                    gameMessages: [],
                }),
                getSkill: (name: string) => name === 'Mining' ? { level: 60, baseLevel: 60, xp: miningXp } : { level: 80, baseLevel: 80, xp: 0 },
                getEquipment: () => [],
                getInventory: invList,
                sendClickDialog: async (idx: number) => {
                    const txt = dialogState?.options?.[idx]?.text ?? '';
                    if (/Shilo Village/i.test(txt)) pos = { worldX: 2834, worldZ: 2951, level: 0 };
                    if (/Brimhaven/i.test(txt)) pos = { worldX: 2776, worldZ: 3214, level: 0 };
                    dialogState = null;
                    return { success: true };
                },
            },
        } as any,
        st: () => fakeQ.s.sdk.getState(),
        pos: () => pos,
        inv: invList,
        hp: () => 99,
        xp: (skill?: string) => skill === 'Mining' ? miningXp : 13_000_000,
        cnt: (id: number) => inv.get(id) ?? 0,
        has: (id: number) => (inv.get(id) ?? 0) > 0,
        slot: (id: number) => invList().find(r => r.id === id)?.slot,
        cheb: (x: number, z: number) => Math.max(Math.abs(pos.worldX - x), Math.abs(pos.worldZ - z)),
        near: (x: number, z: number, tol = 2) => Math.max(Math.abs(pos.worldX - x), Math.abs(pos.worldZ - z)) <= tol,
        lvl: () => pos.level,
        dialogOpen: () => Boolean(dialogState),
        milestone: () => {},
        guard: async () => {},
        walk: async (_l: string, pts: Array<{ x: number; z: number }>) => { const to = pts[pts.length - 1]!; pos = { ...pos, worldX: to.x, worldZ: to.z }; },
        travel: async (_l: string, to: { x: number; z: number; level?: number }) => { pos = { worldX: to.x, worldZ: to.z, level: to.level ?? 0 }; },
        opLoc: async (loc: any) => {
            if (loc?.id === 2111) {
                mineSwing++;
                miningXp += 1625;
                if (mineSwing === 1) inv.set(1625, 1); // uncut opal (kept once for Legends Quest)
                else inv.set(CREST_PREP_ITEMS.uncutRuby, (inv.get(CREST_PREP_ITEMS.uncutRuby) ?? 0) + 1);
            }
        },
        findLoc: (pred: (l: any) => boolean) => fakeQ.st().nearbyLocs.find(pred),
        talkTo: async (npc: any) => {
            if (npc?.id === 510) dialogState = { isWaiting: false, options: [{ index: 0, text: "Yes please, I'd like to go to Shilo Village." }] };
            if (npc?.id === 511) dialogState = { isWaiting: false, options: [{ index: 0, text: "Yes please, I'd like to go to Brimhaven." }] };
            return { success: true };
        },
        opIndex: () => 1,
        useOnLoc: async () => {},
        useOnItem: async (_a: number, b: number) => {
            if (b === CREST_PREP_ITEMS.uncutRuby) {
                inv.set(b, (inv.get(b) ?? 0) - 1);
                inv.set(CREST_PREP_ITEMS.ruby, (inv.get(CREST_PREP_ITEMS.ruby) ?? 0) + 1);
            }
        },
        attackNpc: async () => {},
        waitTicks: async () => {},
        waitUntil: async (pred: () => boolean) => pred(),
        fail: async (msg: string) => { throw Error(msg); },
    };
    // The shared rock rotation mines; this fake gives an opal, then uncut rubies, until its stop check is true.
    const realMine = shiloGemMiner.mine;
    const mineCalls: Array<{ knife: boolean; keep: readonly number[] }> = [];
    shiloGemMiner.mine = async (_q, o) => {
        mineCalls.push({ knife: o.knife, keep: o.keep });
        let gems = 0;
        while (!o.stop() && gems < 10) {
            mineSwing++;
            gems++;
            if (mineSwing === 1) inv.set(1625, 1); // uncut opal (kept once for Legends Quest)
            else inv.set(CREST_PREP_ITEMS.uncutRuby, (inv.get(CREST_PREP_ITEMS.uncutRuby) ?? 0) + 1);
        }
        return { gems, end: 'mining stopped' };
    };
    freshSpot();
    try {
        await ensureCrestPrep(fakeQ);
    } finally {
        shiloGemMiner.mine = realMine;
    }
    expect(mineCalls.length).toBe(2);
    expect(mineCalls.every(c => c.knife)).toBe(true);
    expect(mineCalls[0]!.keep).toContain(1625);
    expect(mineCalls[1]!.keep).not.toContain(1625);
    clearShopItemDrained(/^gem merchant$/i, CREST_PREP_ITEMS.ruby);
    expect(merchantOpens).toBe(1);
    expect(bank.get(CREST_PREP_ITEMS.ruby)).toBe(CREST_RUBIES);
    expect(bank.get(1625)).toBe(1);
});

test('ensureCrestPrep sells surplus iron platebodies and willow longbows at Falador General Store when coins are low', async () => {
    let pos = { worldX: 2946, worldZ: 3368, level: 0 };
    const inv = new Map<number, number>([[CREST_PREP_ITEMS.coins, 20]]);
    const bank = new Map<number, number>([
        [1115, 10], // keeps 2, sells 8
        [847, 60],  // keeps 1, sells surplus
        [CREST_PREP_ITEMS.shrimp, 1],
        [CREST_PREP_ITEMS.bass, 1],
        [CREST_PREP_ITEMS.tuna, 1],
        [CREST_PREP_ITEMS.swordfish, 1],
        [CREST_PREP_ITEMS.perfectBar, 2],
        [CREST_PREP_ITEMS.antipoison3, 2],
        [CREST_PREP_ITEMS.ruby, 2],
        [CREST_PREP_ITEMS.ringMould, 1],
        [CREST_PREP_ITEMS.neckMould, 1],
        [CREST_PREP_ITEMS.air, 105],
        [CREST_PREP_ITEMS.water, 12],
        [CREST_PREP_ITEMS.earth, 16],
        [CREST_PREP_ITEMS.fire, 80],
        [CREST_PREP_ITEMS.death, 24],
    ]);
    let bankOpen = false;
    let shopOpen = false;
    let currentShop = '';
    let bankGen = 1;
    let ticks = 0;
    const itemName = (id: number) => id === 995 ? 'Coins' : id === 1115 ? 'Iron platebody' : id === 847 ? 'Willow longbow' : String(id);
    const invList = () => [...inv].filter(([, c]) => c > 0).map(([id, count], slot) => ({ id, name: itemName(id), count, slot }));
    const bankList = () => [...bank].filter(([, c]) => c > 0).map(([id, count], slot) => ({ id, name: itemName(id), count, slot }));
    const storeStock = [{ id: CREST_PREP_ITEMS.law, name: 'Law rune', count: 1000, slot: 0 }];
    const fakeQ: CrestPrepHandle = {
        s: {
            tick: () => ticks++,
            onTick: (fn: () => void) => {
                const id = setInterval(fn, 1);
                return () => clearInterval(id);
            },
            bankObservation: () => ({ generation: bankGen, isOpen: bankOpen, items: bankList() }),
            direct: async (act: any) => {
                if (act?.type === 'bankWithdraw') {
                    const row = bankList().find(r => r.slot === act.slot);
                    if (row) {
                        const take = Math.min(row.count, act.amount < 0 ? row.count : act.amount);
                        bank.set(row.id, (bank.get(row.id) ?? 0) - take);
                        inv.set(row.id, (inv.get(row.id) ?? 0) + take);
                        bankGen++;
                    }
                }
                if (act?.type === 'depositBankItem') {
                    const row = invList().find(r => r.slot === act.slot);
                    if (row) {
                        const put = Math.min(row.count, act.amount ?? row.count);
                        inv.set(row.id, (inv.get(row.id) ?? 0) - put);
                        bank.set(row.id, (bank.get(row.id) ?? 0) + put);
                        bankGen++;
                    }
                }
                if (act?.type === 'closeModal') { bankOpen = false; shopOpen = false; }
                if (act?.type === 'interactNpc' && currentShop) shopOpen = true;
                return { success: true };
            },
            bot: {
                openBank: async () => { bankOpen = true; return { success: true }; },
                withdrawItem: async (row: any, amt: number) => {
                    const avail = bank.get(row.id) ?? 0;
                    const take = amt < 0 ? avail : Math.min(avail, amt);
                    if (take > 0) {
                        bank.set(row.id, avail - take);
                        inv.set(row.id, (inv.get(row.id) ?? 0) + take);
                        bankGen++;
                    }
                    return { success: true };
                },
                depositItem: async (it: any, amt: number) => {
                    const have = inv.get(it.id) ?? 0;
                    const put = amt < 0 ? have : Math.min(have, amt);
                    if (put > 0) {
                        inv.set(it.id, have - put);
                        bank.set(it.id, (bank.get(it.id) ?? 0) + put);
                        bankGen++;
                    }
                    return { success: true };
                },
                openShop: async () => { shopOpen = true; return { success: true }; },
                buyFromShop: async (item: any, amt: number) => {
                    const found = item instanceof RegExp ? storeStock.find(i => item.test(i.name)) : item;
                    if (found) {
                        inv.set(found.id, (inv.get(found.id) ?? 0) + amt);
                        inv.set(CREST_PREP_ITEMS.coins, Math.max(0, (inv.get(CREST_PREP_ITEMS.coins) ?? 0) - amt * 250));
                    }
                    return { success: true };
                },
                sellToShop: async (pat: RegExp, amt: number) => {
                    const id = pat.test('Iron platebody') ? 1115 : 847;
                    const have = inv.get(id) ?? 0;
                    const sold = Math.min(have, amt);
                    inv.set(id, have - sold);
                    inv.set(CREST_PREP_ITEMS.coins, (inv.get(CREST_PREP_ITEMS.coins) ?? 0) + sold * (id === 1115 ? 160 : 50));
                    return { success: true, amountSold: sold };
                },
                closeShop: async () => { shopOpen = false; return { success: true }; },
                dropItem: async () => ({ success: true }),
                equipItem: async () => ({ success: true }),
            },
            sdk: {
                getState: () => ({
                    player: { ...pos, anim: -1 },
                    skills: [{ name: 'Magic', level: 80, baseLevel: 80, xp: 0 }],
                    equipment: [],
                    inventory: invList(),
                    bank: { isOpen: bankOpen, items: bankList() },
                    shop: { isOpen: shopOpen, shopItems: storeStock },
                    nearbyLocs: [
                        { id: 1600, name: 'Magic guild door', x: 2584, z: 3087, distance: 1, optionsWithIndex: [{ text: 'Open', opIndex: 1 }] },
                        { id: 1722, name: 'Staircase', x: 2590, z: 3089, distance: 1, optionsWithIndex: [{ text: 'Climb-up', opIndex: 1 }] },
                    ],
                    nearbyNpcs: currentShop ? [{ index: 1, name: currentShop, distance: 1, optionsWithIndex: [{ text: 'Trade', opIndex: 3 }] }] : [],
                    gameMessages: [],
                }),
                getSkill: () => ({ level: 80, baseLevel: 80, xp: 0 }),
                getEquipment: () => [],
                getInventory: invList,
            },
        } as any,
        st: () => fakeQ.s.sdk.getState(),
        pos: () => pos,
        inv: invList,
        hp: () => 99,
        xp: () => 13_000_000,
        cnt: (id: number) => inv.get(id) ?? 0,
        has: (id: number) => (inv.get(id) ?? 0) > 0,
        slot: (id: number) => invList().find(r => r.id === id)?.slot,
        cheb: (x: number, z: number) => Math.max(Math.abs(pos.worldX - x), Math.abs(pos.worldZ - z)),
        near: (x: number, z: number, tol = 2) => Math.max(Math.abs(pos.worldX - x), Math.abs(pos.worldZ - z)) <= tol,
        lvl: () => pos.level,
        dialogOpen: () => false,
        milestone: () => {},
        guard: async () => {},
        walk: async (_l: string, pts: Array<{ x: number; z: number }>) => { const to = pts[pts.length - 1]!; pos = { ...pos, worldX: to.x, worldZ: to.z }; },
        travel: async (label: string, to: { x: number; z: number; level?: number }) => {
            pos = { worldX: to.x, worldZ: to.z, level: to.level ?? 0 };
            currentShop = label.includes('falador general') ? 'Shop keeper' : '';
        },
        opLoc: async (loc: any) => {
            if (loc?.id === 1600) { pos = { ...pos, worldX: 2585, worldZ: 3087 }; currentShop = 'Magic Store owner'; }
            if (loc?.id === 1722) { pos = { ...pos, level: 1 }; currentShop = 'Magic Store owner'; }
        },
        findLoc: (pred: (l: any) => boolean) => fakeQ.st().nearbyLocs.find(pred),
        talkTo: async () => ({ success: true }),
        opIndex: () => 1,
        useOnLoc: async () => {},
        useOnItem: async () => {},
        attackNpc: async () => {},
        waitTicks: async () => {},
        waitUntil: async (pred: () => boolean) => pred(),
        fail: async (msg: string) => { throw Error(msg); },
    };
    await ensureCrestPrep(fakeQ);
    expect(bank.get(1115)).toBe(2);
    expect(bank.get(CREST_PREP_ITEMS.coins)).toBeGreaterThanOrEqual(500);
    expect(bank.get(CREST_PREP_ITEMS.law)).toBeGreaterThanOrEqual(10);
});

test('the Shilo ruby search keeps one of each gem Legends Quest still needs and drops the rest', () => {
    // Uncut opal 1625, jade 1627, red topaz 1629, sapphire 1623, emerald 1621, diamond 1617.
    const pack = [1625, 1625, 1627, 1629, 1623, 1621, 1617, 1617, 1265].map((id, slot) => ({ id, slot }));
    const drops = (banked: Record<number, number>, done: boolean) => shiloGemDrops(pack, id => banked[id] ?? 0, done).map(i => i.slot);
    // Legends open, nothing banked: one of each gem stays, the second opal and diamond go, the pickaxe stays.
    expect(drops({}, false)).toEqual([1, 7]);
    // A banked cut jade covers the jade.
    expect(drops({ 1611: 1 }, false)).toEqual([1, 2, 7]);
    // Legends complete: every gem goes.
    expect(drops({}, true)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
});

test('the last mining slot is for the Family Crest ruby even when Legends needs the opal', () => {
    const pack = Array.from({ length: 27 }, () => ({ id: 329 }));
    const opal = { id: 1625 };
    expect(shiloGemDrops([...pack, opal], () => 0, false)).toEqual([opal]);
    expect(shiloGemDrops([...pack.slice(1), opal], () => 0, false)).toEqual([]);
    const bycatch = { id: 341 };
    expect(shiloGemDrops([...pack.slice(1), opal, bycatch], () => 0, false)).toEqual([bycatch]);
    expect(shiloGemDrops([...pack.slice(1), opal, { id: 1619 }], () => 0, false)).toEqual([]);
});

test('the Shilo gem rocks empty text asks for a contested logged-out wait', () => {
    const text = `RESULT fail script threw: Error: ${shiloGemsEmptyText(7, 175)}`;
    expect(parseWaitOffline(text)).toBe(175);
    expect(isContestedWait(text)).toBe(true);
    expect(parseSiteToken(text)).toBe('shilo-gems');
    // The same text after a rerun (7 more gems, no ruby) still waits: the rocks come back by themselves.
    expect(shouldWaitOffline(text, 3, text)).toBe(175);
});

const TICK = 400;
const spotOf = (rocks: RuniteSpot['rocks'], respawnTicks?: number): RuniteSpot => ({ at: 0, tickMs: TICK, rocks, ...(respawnTicks ? { respawnTicks } : {}) });
const NOW = 1_000_000;
const ago = (ticks: number) => NOW - ticks * TICK;

test('a gem rock up means mine; a rock due back within the online limit means wait beside the rocks', () => {
    expect(shiloGemStep(spotOf([{ x: 1, z: 1, up: true }, { x: 2, z: 2, up: false, depletedAtMs: ago(10) }]), NOW, 0)).toEqual({ action: 'mine' });
    const soon = spotOf([{ x: 1, z: 1, up: false, depletedAtMs: ago(SHILO_GEM_RESPAWN_TICKS - SNIPE_ONLINE_MAX_TICKS) }]);
    expect(shiloGemStep(soon, NOW, 0)).toEqual({ action: 'wait' });
});

test('all gem rocks down at seen times means log out until the lead before the first one is due', () => {
    const spot = spotOf([
        { x: 1, z: 1, up: false, depletedAtMs: ago(50) },
        { x: 2, z: 2, up: false, depletedAtMs: ago(100) },
    ]);
    expect(shiloGemStep(spot, NOW, 0)).toEqual({
        action: 'leave',
        waitTicks: SHILO_GEM_RESPAWN_TICKS - 100 - SNIPE_LEAD_TICKS,
        next: { x: 2, z: 2, dueTicks: SHILO_GEM_RESPAWN_TICKS - 100, known: true },
    });
    // A measured respawn (fewer ticks with more players online) moves the login earlier.
    const measured = shiloGemStep({ ...spot, respawnTicks: 147 }, NOW, 0);
    expect(measured.action === 'leave' && measured.waitTicks).toBe(147 - 100 - SNIPE_LEAD_TICKS);
});

test('gem rocks first seen down are watched online up to the idle limit, then the wait runs to their latest return', () => {
    const spot = spotOf([1, 2, 3].map(x => ({ x, z: 1, up: false, downSinceMs: ago(30) })));
    expect(shiloGemStep(spot, NOW, SHILO_IDLE_TICKS - 1)).toEqual({ action: 'wait' });
    expect(shiloGemStep(spot, NOW, SHILO_IDLE_TICKS)).toEqual({
        action: 'leave',
        waitTicks: SHILO_GEM_RESPAWN_TICKS - 30 - SNIPE_LEAD_TICKS,
        next: { x: 1, z: 1, dueTicks: SHILO_GEM_RESPAWN_TICKS - 30, known: false },
    });
    // A rock up past the limit is still mined: live IronKilt logged out with 4 rocks up and no rival in view.
    expect(shiloGemStep(spotOf([{ x: 1, z: 1, up: true }, ...[2, 3].map(x => ({ x, z: 1, up: false, downSinceMs: ago(30) }))]), NOW, SHILO_IDLE_TICKS)).toEqual({ action: 'mine' });
});

test('the gem rock watcher times only depletions it saw, and a rock left up before the logout counts as unknown', () => {
    const loc = (id: number) => [{ id, x: 2823, z: 3002, level: 0, optionsWithIndex: id === 2111 ? [{ text: 'Mine' }] : [] }];
    const rocks = [{ x: 2823, z: 3002, level: 0 }];
    const opts = { rocks, isUp: shiloGemUp, tickMs: TICK, maxRespawnTicks: SHILO_GEM_RESPAWN_TICKS, continuityTicks: 3, trackUnknown: true };
    const a = rockSpotter(opts);
    a.observe(loc(2111), ago(20));
    a.observe(loc(452), ago(19));
    expect(a.snapshot(NOW).rocks[0]).toMatchObject({ up: false, depletedAtMs: ago(19) });
    a.observe(loc(452), ago(19) + 146 * TICK);
    a.observe(loc(2111), ago(19) + 147 * TICK);
    expect(a.snapshot(NOW).respawnTicks).toBe(147);
    // Out of view for 10 ticks: the rock went down at an unknown tick of that gap.
    a.observe(loc(452), ago(19) + 157 * TICK);
    expect(a.snapshot(NOW).rocks[0]).toEqual({ x: 2823, z: 3002, up: false, downSinceMs: ago(19) + 157 * TICK });
    // After a logout gap the watcher saw the change at an unknown time: no depletion time, no measurement.
    const b = rockSpotter({ ...opts, seed: spotOf([{ x: 2823, z: 3002, up: true }], 147) });
    expect(b.snapshot(NOW).rocks[0]!.up).toBeNull();
    b.observe(loc(452), NOW);
    expect(b.snapshot(NOW).rocks[0]).toEqual({ x: 2823, z: 3002, up: false, downSinceMs: NOW });
    expect(b.snapshot(NOW).respawnTicks).toBe(147);
    // A depletion time a respawn old is stale: the rock came back and went down again unseen.
    const c = rockSpotter({ ...opts, seed: spotOf([{ x: 2823, z: 3002, up: false, depletedAtMs: ago(400) }]) });
    c.observe(loc(452), NOW);
    expect(c.snapshot(NOW).rocks[0]).toEqual({ x: 2823, z: 3002, up: false, downSinceMs: NOW });
});

const MINED_ROCKS = [[2820, 2998], [2821, 2998], [2821, 3000], [2823, 2999], [2823, 3002], [2825, 3001], [2825, 3003]]
    .map(([x, z]) => ({ id: 452, x, z, level: 0, name: 'Rocks', optionsWithIndex: [] }));

// A rerun that logs in at the Shilo rocks with all 7 mined: the Ardougne gem merchant's ruby comes first, then a
// logged-out wait for the rocks when the merchant's shelf is empty.
async function shiloRerun(rubyStock: number, rubiesHeld: number, name?: string, checkedStall = false) {
    freshSpot();
    const pos = { worldX: 2823, worldZ: 3001, level: 0 };
    const inv = new Map<number, number>([[CREST_PREP_ITEMS.chisel, 1], [CREST_PREP_ITEMS.ruby, rubiesHeld]]);
    const invList = () => [...inv].filter(([, n]) => n > 0).map(([id, count], slot) => ({ id, count, slot }));
    const trips: string[] = [];
    let tick = 0;
    let banks = 0;
    let shopOpen = false;
    let stock = rubyStock;
    const atMerchant = () => pos.worldX === 2669 && pos.worldZ === 3303;
    const merchant = { index: 7, name: 'Gem merchant', distance: 1, optionsWithIndex: [{ text: 'Trade', opIndex: 3 }] };
    const fake = {
        s: {
            name,
            tick: () => tick,
            client: undefined,
            bot: {
                dropItem: async () => ({ success: true }),
                openShop: async () => { shopOpen = atMerchant(); return { success: shopOpen }; },
                buyFromShop: async () => {
                    if (stock < 1) return { success: false, reason: 'out_of_stock' };
                    stock--;
                    inv.set(CREST_PREP_ITEMS.ruby, (inv.get(CREST_PREP_ITEMS.ruby) ?? 0) + 1);
                    return { success: true };
                },
                closeShop: async () => { shopOpen = false; return { success: true }; },
            },
            direct: async (a: { type: string }) => { if (a.type === 'interactNpc' && atMerchant()) shopOpen = true; },
            onTick: () => () => {},
            sdk: { getSkill: () => ({ level: 1, baseLevel: 1 }) },
        },
        st: () => ({
            nearbyLocs: atMerchant() ? [] : MINED_ROCKS,
            nearbyPlayers: [],
            nearbyNpcs: atMerchant() ? [merchant] : [],
            shop: { isOpen: shopOpen, shopItems: shopOpen ? [{ id: CREST_PREP_ITEMS.ruby, name: 'Ruby', count: stock }] : [] },
        }),
        pos: () => pos,
        inv: invList,
        cnt: (id: number) => inv.get(id) ?? 0,
        has: (id: number) => (inv.get(id) ?? 0) > 0,
        cheb: (x: number, z: number) => Math.max(Math.abs(pos.worldX - x), Math.abs(pos.worldZ - z)),
        near: () => true,
        dialogOpen: () => false,
        opIndex: (n: typeof merchant, re: RegExp) => n.optionsWithIndex.find(o => re.test(o.text))?.opIndex ?? -1,
        guard: async (label: string) => { if (/bank/i.test(label)) { banks++; throw Error('entry bank'); } },
        walk: async () => {},
        travel: async (label: string, t: { x: number; z: number }) => { trips.push(label); pos.worldX = t.x; pos.worldZ = t.z; },
        waitTicks: async (n = 1) => { tick += n; },
        waitUntil: async (f: () => boolean, n = 1) => { for (let i = 0; i < n; i++) { if (f()) return true; tick++; } return f(); },
        fail: async (msg: string) => { throw Error(msg); },
    } as unknown as CrestPrepHandle;
    const prep = checkedStall ? acquireShiloRuby(fake, {}, 2, true) : ensureCrestPrep(fake);
    const err = await prep.then(() => null, (e: Error) => e.message);
    clearShopItemDrained(/^gem merchant$/i, CREST_PREP_ITEMS.ruby);
    return { err, trips, banks, rubies: inv.get(CREST_PREP_ITEMS.ruby) ?? 0 };
}

test('a rerun at mined-out Shilo rocks holding 1 ruby buys the merchant ruby as the 2nd and goes on to the entry bank', async () => {
    const r = await shiloRerun(1, 1);
    expect(r.trips).toEqual(['to ardougne gem merchant']);
    expect(r.rubies).toBe(CREST_RUBIES);
    expect(r.err).toBe('entry bank');
    expect(r.banks).toBe(1);
});

test('the trip that took the single ruby waits at Shilo instead of walking back to the empty stall', async () => {
    const r = await shiloRerun(0, 1, undefined, true);
    expect(r.trips).toEqual([]);
    expect(parseWaitOffline(r.err!)).toBe(SHILO_GEM_RESPAWN_TICKS - SNIPE_LEAD_TICKS);
});

test('a rerun at mined-out Shilo rocks holding 1 ruby waits logged out when the merchant has none, before any bank', async () => {
    const r = await shiloRerun(0, 1);
    expect(r.trips).toEqual(['to ardougne gem merchant']);
    expect(r.err).toContain('crest-prep shilo gem rocks contested');
    // The 7 rocks were first seen down at login: the wait runs to their latest return, less the login lead.
    expect(parseWaitOffline(r.err!)).toBe(SHILO_GEM_RESPAWN_TICKS - SNIPE_LEAD_TICKS);
    expect(r.banks).toBe(0);
});

test('a live rerun skips the stall walk when the account\'s last open of it showed no ruby', async () => {
    const saved = ardougneRubySeen.base;
    const base = mkdtempSync(join(tmpdir(), 'crest-live-'));
    const dir = join(base, '.practice', 'live', 'shop-seen');
    mkdirSync(dir, { recursive: true });
    const row = { at: Date.now() - 2_451_011, tick: 65, bot: 'IronKilt', shop: 'ardougne-gem-stall', items: [{ id: CREST_PREP_ITEMS.ruby, name: 'Ruby', count: 0 }] };
    writeFileSync(join(dir, 'ardougne-gem-stall.jsonl'), `${JSON.stringify(row)}\n`);
    ardougneRubySeen.base = base;
    try {
        const r = await shiloRerun(1, 1, 'IronKilt');
        expect(r.trips).toEqual([]);
        expect(r.err).toContain('crest-prep shilo gem rocks contested');
        expect(parseWaitOffline(r.err!)).toBe(SHILO_GEM_RESPAWN_TICKS - SNIPE_LEAD_TICKS);
    } finally {
        ardougneRubySeen.base = saved;
    }
});

test('a rerun at mined-out Shilo rocks with no ruby stays for the rocks: the merchant\'s 1 ruby cannot make 2', async () => {
    const r = await shiloRerun(1, 0);
    expect(r.trips).toEqual([]);
    expect(r.err).toContain('crest-prep shilo gem rocks contested');
    expect(r.banks).toBe(0);
});

test('the gem merchant ruby counts as gone for one 60000-tick restock after an open showed none', () => {
    const now = 10_000_000_000;
    const open = (count: number, at: number) => ({ at, tick: 0, bot: 'IronKilt', shop: 'ardougne-gem-stall', items: [{ id: CREST_PREP_ITEMS.ruby, name: 'Ruby', count }] });
    expect(ardougneRubyGone(undefined, now)).toBe(false);
    expect(ardougneRubyGone(open(1, now - 1000), now)).toBe(false);
    expect(ardougneRubyGone(open(0, now - 1000), now)).toBe(true);
    expect(ardougneRubyGone(open(0, now - ARDOUGNE_RUBY_RESTOCK_TICKS * 400), now)).toBe(false);
});

test('the merchant skip reads the live record by account, with no session server', () => {
    const base = mkdtempSync(join(tmpdir(), 'crest-seen-'));
    const dir = join(base, '.practice', 'live', 'shop-seen');
    mkdirSync(dir, { recursive: true });
    const at = 10_000_000_000;
    const row = { at, tick: 65, bot: 'IronKilt', shop: 'ardougne-gem-stall', items: [{ id: CREST_PREP_ITEMS.ruby, name: 'Ruby', count: 0 }] };
    writeFileSync(join(dir, 'ardougne-gem-stall.jsonl'), `${JSON.stringify(row)}\n`);
    const last = lastArdougneRubyOpen('IronKilt', base);
    expect(last?.at).toBe(at);
    expect(ardougneRubyGone(last, at + 2_451_011)).toBe(true);
});


test('the measured gem rock respawn gives the player count that scales the rotation to it', async () => {
    const { respawnTicks } = await import('../../packages/workers/src/gather/mining-rotation');
    // Live IronKilt measured 143 ticks at the Shilo rocks.
    expect(shiloPlayersFor(143)).toBe(1140);
    for (const r of [120, 143, 150, 199]) expect(respawnTicks(SHILO_GEM_RESPAWN_TICKS, shiloPlayersFor(r))).toBe(r);
});

// Live IronKilt with the rival Qu3st at the rocks: two logins left with "dueTicks":0 and a 1-tick wait, each paying a
// 6-tick relog on every open board to save 1 tick.
test('past the idle limit, a rock due within a relog waits online and a rock past its due tick waits a full respawn', () => {
    const due = (ticks: number) => spotOf([{ x: 1, z: 1, up: false, depletedAtMs: ago(143 - ticks) }], 143);
    expect(shiloGemStep(due(20), NOW, SHILO_IDLE_TICKS)).toEqual({ action: 'wait' });
    expect(shiloGemStep(due(SNIPE_LEAD_TICKS + SHILO_RELOG_TICKS + 1), NOW, SHILO_IDLE_TICKS))
        .toMatchObject({ action: 'leave', waitTicks: SHILO_RELOG_TICKS + 1 });
    // Still down at its due tick: the rival mined it as it came back.
    expect(shiloGemStep(due(0), NOW, SHILO_IDLE_TICKS)).toMatchObject({ action: 'leave', waitTicks: 143 - SNIPE_LEAD_TICKS });
});

// Master route chain 50251109692 seed 9: the Shilo call mined 93 gems in 3609 ticks with no ruby and stopped at its
// 3600-tick bound; plan-50-family-crest failed. The bound is in gems now, sized so a call misses 1% or less.
test('the Shilo ruby bound mines enough gems that a call misses its rubies 1% of the time or less', () => {
    const below = (n: number, need: number) => {
        let sum = 0;
        for (let k = 0; k < need; k++) {
            let c = 1;
            for (let j = 0; j < k; j++) c = (c * (n - j)) / (j + 1);
            sum += c * SHILO_RUBY_CHANCE ** k * (1 - SHILO_RUBY_CHANCE) ** (n - k);
        }
        return sum;
    };
    expect(shiloRubyGemBound(0)).toBe(0);
    expect(shiloRubyGemBound(1)).toBe(116);
    expect(below(93, 1)).toBeGreaterThan(0.02);
    for (const need of [1, 2]) {
        const n = shiloRubyGemBound(need);
        expect(n).toBeGreaterThan(93);
        expect(below(n, need)).toBeLessThanOrEqual(0.01);
        expect(below(n - 1, need)).toBeGreaterThan(0.01);
    }
});

test('a full pack drops net junk and the spent logs for the two fish of Alfonse', () => {
    // 27 slots: 407 oyster and 341 raw cod from the big net, 1511 logs of the cooking fire, the rest is kit.
    const pack = [407, 341, 1511, ...Array.from({ length: 24 }, () => 329)].map((id, slot) => ({ id, slot }));
    expect(shopRoomDrops(pack, 2, crestShopJunk(false))).toEqual([0]);
    const logsOnly = pack.map((i) => (i.slot < 2 ? { ...i, id: 329 } : i));
    expect(shopRoomDrops(logsOnly, 2, crestShopJunk(false))).toEqual([2]);
    expect(shopRoomDrops(logsOnly, 2, crestShopJunk(true))).toEqual([]);
});

test('an owned Staff of fire lowers the fire runes that start a Magic Guild trip', () => {
    const STAFF_OF_FIRE = 1387;
    expect(crestFireFloor(() => 0)).toBe(80);
    expect(crestFireFloor((id) => (id === STAFF_OF_FIRE ? 1 : 0))).toBe(1);
    expect(crestFireFloor((id) => (id === STAFF_OF_FIRE ? 1 : 0), () => false)).toBe(80);
});

test('crestPrepTeleRunes plans Camelot + Ardougne (in/out Witchaven) + Lumbridge runes while respecting law reserve', () => {
    const richBank = {
        [CREST_PREP_ITEMS.law]: 20,
        [CREST_PREP_ITEMS.air]: 100,
        [CREST_PREP_ITEMS.water]: 16,
        [CREST_PREP_ITEMS.earth]: 15,
    };
    const full = crestPrepTeleRunes({
        bank: richBank,
        inv: {},
        magicLevel: 70,
        ardougneUnlocked: true,
        needCatherby: true,
        needBars: true,
        farFromCatherby: true,
    });
    expect(full.planned).toEqual({ varrock: false, lumbridge: true, camelot: true, ardyToWitchaven: true, ardyOutWitchaven: true, watchtowerToGuild: false });
    expect(full.withdraw).toEqual([
        { id: CREST_PREP_ITEMS.law, amount: 6 },
        { id: CREST_PREP_ITEMS.air, amount: 8 },
        { id: CREST_PREP_ITEMS.water, amount: 4 },
        { id: CREST_PREP_ITEMS.earth, amount: 1 },
    ]);

    // With Fire runes in bank: prefers Varrock Teleport (to Varrock East Bank beside Dimintheis) over Lumbridge.
    const withFire = crestPrepTeleRunes({
        bank: { ...richBank, [CREST_PREP_ITEMS.fire]: 80 },
        inv: {},
        magicLevel: 70,
        ardougneUnlocked: true,
        needCatherby: true,
        needBars: false,
        farFromCatherby: true,
    });
    expect(withFire.planned).toEqual({ varrock: true, lumbridge: false, camelot: true, ardyToWitchaven: false, ardyOutWitchaven: false, watchtowerToGuild: false });
    expect(withFire.withdraw).toEqual([
        { id: CREST_PREP_ITEMS.law, amount: 2 },
        { id: CREST_PREP_ITEMS.air, amount: 8 },
        { id: CREST_PREP_ITEMS.fire, amount: 1 },
    ]);

    // When Magic Guild will buy Fire runes into pack: skips withdrawing Fire or Earth at entry bank.
    const buyingFire = crestPrepTeleRunes({
        bank: richBank,
        inv: {},
        magicLevel: 70,
        ardougneUnlocked: false,
        needCatherby: false,
        needBars: false,
        farFromCatherby: false,
        willBuyFire: true,
    });
    expect(buyingFire.planned).toEqual({ varrock: true, lumbridge: false, camelot: false, ardyToWitchaven: false, ardyOutWitchaven: false, watchtowerToGuild: false });
    expect(buyingFire.withdraw).toEqual([
        { id: CREST_PREP_ITEMS.law, amount: 1 },
        { id: CREST_PREP_ITEMS.air, amount: 3 },
    ]);

    // Fire runes in the bank come along although the store sells more: a full pack buys no new stack.
    const topUp = crestPrepTeleRunes({
        bank: { ...richBank, [CREST_PREP_ITEMS.fire]: 33 },
        inv: {},
        magicLevel: 70,
        ardougneUnlocked: false,
        needCatherby: false,
        needBars: false,
        farFromCatherby: false,
        willBuyFire: true,
    });
    expect(topUp.planned.varrock).toBe(true);
    expect(topUp.withdraw).toContainEqual({ id: CREST_PREP_ITEMS.fire, amount: 1 });

    // With 12 laws (only 2 above CREST_PREP_KEEP_LAWS=10): budgets Lumbridge (1) + Camelot (1), skips Ardougne so bank keeps 10 laws.
    const tight = crestPrepTeleRunes({
        bank: { ...richBank, [CREST_PREP_ITEMS.law]: CREST_PREP_KEEP_LAWS + 2 },
        inv: {},
        magicLevel: 70,
        ardougneUnlocked: true,
        needCatherby: true,
        needBars: true,
        farFromCatherby: true,
    });
    expect(tight.planned).toEqual({ varrock: false, lumbridge: true, camelot: true, ardyToWitchaven: false, ardyOutWitchaven: false, watchtowerToGuild: false });
    expect(tight.withdraw).toContainEqual({ id: CREST_PREP_ITEMS.law, amount: 2 });

    // Without Plague City (ardougneUnlocked=false): skips Ardougne teleports cleanly.
    const noArdy = crestPrepTeleRunes({
        bank: richBank,
        inv: {},
        magicLevel: 70,
        ardougneUnlocked: false,
        needCatherby: true,
        needBars: true,
        farFromCatherby: true,
    });
    expect(noArdy.planned).toEqual({ varrock: false, lumbridge: true, camelot: true, ardyToWitchaven: false, ardyOutWitchaven: false, watchtowerToGuild: false });

    // With Watch Tower complete + Magic >= 58 + needGuildRunes + spare laws/earths: plans Watchtower Teleport (+2 Law, +2 Earth).
    const withWatchtower = crestPrepTeleRunes({
        bank: { ...richBank, [CREST_PREP_ITEMS.fire]: 80 },
        inv: {},
        magicLevel: 70,
        ardougneUnlocked: true,
        watchtowerUnlocked: true,
        needCatherby: true,
        needBars: true,
        needGuildRunes: true,
        farFromCatherby: true,
    });
    expect(withWatchtower.planned).toEqual({
        varrock: true,
        lumbridge: false,
        camelot: true,
        ardyToWitchaven: true,
        ardyOutWitchaven: true,
        watchtowerToGuild: true,
    });
    expect(withWatchtower.withdraw).toEqual([
        { id: CREST_PREP_ITEMS.law, amount: 8 },
        { id: CREST_PREP_ITEMS.air, amount: 8 },
        { id: CREST_PREP_ITEMS.water, amount: 4 },
        { id: CREST_PREP_ITEMS.earth, amount: 2 },
        { id: CREST_PREP_ITEMS.fire, amount: 1 },
    ]);

    // Low Magic (< 58) or missing Watch Tower skips watchtowerToGuild cleanly.
    expect(crestPrepTeleRunes({
        bank: { ...richBank, [CREST_PREP_ITEMS.fire]: 80 },
        inv: {},
        magicLevel: 57,
        ardougneUnlocked: true,
        watchtowerUnlocked: true,
        needCatherby: false,
        needBars: false,
        needGuildRunes: true,
        farFromCatherby: false,
    }).planned.watchtowerToGuild).toBe(false);
});

test('shouldCrestPrepWatchtowerTele gates on plan, floor 0, Magic >= 58, runes, and distance > 120 from Yanille Magic Guild', () => {
    const jiminua = { worldX: 2767, worldZ: 3122, level: 0 };
    expect(shouldCrestPrepWatchtowerTele({ planned: true, pos: jiminua, magicLevel: 58, invLaws: 2, invEarths: 2 })).toBe(true);
    expect(shouldCrestPrepWatchtowerTele({ planned: false, pos: jiminua, magicLevel: 99, invLaws: 10, invEarths: 10 })).toBe(false);
    expect(shouldCrestPrepWatchtowerTele({ planned: true, pos: { worldX: 2767, worldZ: 3122, level: 1 }, magicLevel: 99, invLaws: 2, invEarths: 2 })).toBe(false);
    expect(shouldCrestPrepWatchtowerTele({ planned: true, pos: jiminua, magicLevel: 57, invLaws: 2, invEarths: 2 })).toBe(false);
    expect(shouldCrestPrepWatchtowerTele({ planned: true, pos: jiminua, magicLevel: 99, invLaws: 1, invEarths: 2 })).toBe(false);
    expect(shouldCrestPrepWatchtowerTele({ planned: true, pos: jiminua, magicLevel: 99, invLaws: 2, invEarths: 1 })).toBe(false);
    // Already near Yanille (<= 120 tiles): walk directly.
    expect(shouldCrestPrepWatchtowerTele({ planned: true, pos: { worldX: 2650, worldZ: 3120, level: 0 }, magicLevel: 99, invLaws: 2, invEarths: 2 })).toBe(false);
});

test('crestPrepEntryBank picks Catherby Bank directly from Camelot teleport landing (2757,3477) and Catherby', () => {
    expect(crestPrepEntryBank({ worldX: 2757, worldZ: 3477, level: 0 })).toEqual({ x: 2809, z: 3441, level: 0 });
    expect(crestPrepEntryBank({ worldX: 2809, worldZ: 3441, level: 0 })).toEqual({ x: 2809, z: 3441, level: 0 });
    expect(crestPrepEntryBank({ worldX: 2822, worldZ: 2999, level: 0 })).toEqual({ x: 2852, z: 2955, level: 0 });
    expect(crestPrepEntryBank({ worldX: 2945, worldZ: 3368, level: 0 })).toBeUndefined();
    expect(crestPrepEntryBank({ worldX: 2757, worldZ: 3477, level: 1 })).toBeUndefined();
});

test('crestPrepStageNeeds skips already-spent items on resumed Family Crest stages', () => {
    expect(crestPrepStageNeeds(0)).toEqual({ complete: false, needFish: true, needBars: true, needRubies: true, needMoulds: true, needAntiCount: 2 });
    expect(crestPrepStageNeeds(3)).toEqual({ complete: false, needFish: false, needBars: true, needRubies: true, needMoulds: true, needAntiCount: 2 });
    expect(crestPrepStageNeeds(5, true)).toEqual({ complete: false, needFish: false, needBars: false, needRubies: false, needMoulds: false, needAntiCount: 2 });
    // A death at 6 or 7 takes the ring and the necklace: the bars and the rubies are needed again.
    for (const stage of [6, 7]) expect(crestPrepStageNeeds(stage)).toEqual({ complete: false, needFish: false, needBars: true, needRubies: true, needMoulds: true, needAntiCount: 2 });
    expect(crestPrepStageNeeds(8)).toMatchObject({ needBars: false, needRubies: false, needMoulds: false });
    expect(crestPrepStageNeeds(6, true)).toEqual({ complete: false, needFish: false, needBars: false, needRubies: false, needMoulds: false, needAntiCount: 2 });
    expect(crestPrepStageNeeds(10)).toEqual({ complete: false, needFish: false, needBars: false, needRubies: false, needMoulds: false, needAntiCount: 1 });
    expect(crestPrepStageNeeds(11)).toEqual({ complete: true, needFish: false, needBars: false, needRubies: false, needMoulds: false, needAntiCount: 0 });
});

const CREST_RUNES = [
    { id: CREST_PREP_ITEMS.law, name: 'Law rune', count: 20 },
    { id: CREST_PREP_ITEMS.air, name: 'Air rune', count: 120 },
    { id: CREST_PREP_ITEMS.water, name: 'Water rune', count: 20 },
    { id: CREST_PREP_ITEMS.earth, name: 'Earth rune', count: 20 },
    { id: CREST_PREP_ITEMS.fire, name: 'Fire rune', count: 90 },
    { id: CREST_PREP_ITEMS.death, name: 'Death rune', count: 30 },
];
type FakeItem = { id: number; name: string; count: number };

// Runs the prep for a started quest beside a bank. `journal` is the active line of the quest journal.
async function resumedPrep(o: { journal: string; at: { worldX: number; worldZ: number; level: number }; pack: FakeItem[]; bank: FakeItem[] }) {
    const crestDef = questDefinitions().find(d => d.name === 'Family Crest')!;
    let bankOpen = false;
    let bankGen = 1;
    const travels: string[] = [];
    const inv = o.pack.map((item, slot) => ({ ...item, slot }));
    const bankItems = o.bank.map((item, slot) => ({ ...item, slot }));
    const booth = { id: 2213, name: 'Bank booth', x: o.at.worldX, z: o.at.worldZ - 1, distance: 1 };
    let ticks = 0;
    const client = {
        ingame: true,
        mainModalId: -1,
        ifType: (id: number) => {
            if (id === crestDef.id) return { colour: 0xf8f800 };
            if (id === 8144) return { text: 'Family Crest' };
            if (id === 8145) return { text: o.journal };
            return undefined;
        },
    };
    const fakeQ: CrestPrepHandle = {
        s: {
            tick: () => ticks++,
            onTick: (fn: () => void) => {
                const id = setInterval(fn, 1);
                return () => clearInterval(id);
            },
            client,
            bankObservation: () => ({ generation: bankGen, isOpen: bankOpen, items: bankItems }),
            direct: async (act: any) => {
                if (act?.type === 'clickComponent' && act.componentId === crestDef.id) client.mainModalId = 8134;
                if (act?.type === 'closeModal') { client.mainModalId = -1; bankOpen = false; }
                if (act?.type === 'depositBankItem') {
                    const row = inv.find(i => i.slot === act.slot);
                    if (row) { bankItems.push({ ...row, slot: bankItems.length }); inv.splice(inv.indexOf(row), 1); bankGen++; }
                }
                if (act?.type === 'bankWithdraw') {
                    const row = bankItems.find(i => i.slot === act.slot);
                    if (row) {
                        const slot = Array.from({ length: 28 }, (_, i) => i).find(i => !inv.some(held => held.slot === i))!;
                        inv.push({ ...row, count: 1, slot });
                        row.count--;
                        bankGen++;
                    }
                }
                return { success: true };
            },
            bot: {
                openBank: async () => { bankOpen = true; bankGen++; return { success: true }; },
                closeBank: async () => { bankOpen = false; return { success: true }; },
                depositItem: async (it: any) => {
                    const row = inv.find(i => i.id === it.id);
                    if (row) { bankItems.push({ ...row, slot: bankItems.length }); inv.splice(inv.indexOf(row), 1); bankGen++; }
                    return { success: true };
                },
                withdrawItem: async () => ({ success: true }),
                dropItem: async () => ({ success: true }),
            },
            sdk: {
                getState: () => ({
                    player: o.at,
                    inventory: inv,
                    bank: { isOpen: bankOpen, items: bankItems.filter(i => i.count > 0) },
                    nearbyLocs: [booth],
                    nearbyNpcs: [],
                    skills: [{ name: 'Magic', level: 99, baseLevel: 99 }],
                }),
                getSkill: () => ({ level: 99, baseLevel: 99 }),
                getInventory: () => inv,
                getDialog: () => ({ isOpen: false, options: [] }),
                sendClickDialog: async () => ({ success: true }),
            },
        } as any,
        st: () => ({ player: o.at, inventory: inv, bank: { isOpen: bankOpen, items: bankItems.filter(i => i.count > 0) }, nearbyLocs: [booth], nearbyNpcs: [], dialog: { isOpen: false, options: [] } }),
        pos: () => o.at,
        inv: () => inv,
        hp: () => 99,
        xp: () => 0,
        cnt: (id: number) => inv.filter(i => i.id === id).reduce((a, b) => a + b.count, 0),
        has: (id: number) => inv.some(i => i.id === id),
        slot: (id: number) => inv.find(i => i.id === id)?.slot,
        cheb: (x: number, z: number) => Math.max(Math.abs(o.at.worldX - x), Math.abs(o.at.worldZ - z)),
        near: (x: number, z: number, tol = 2) => Math.max(Math.abs(o.at.worldX - x), Math.abs(o.at.worldZ - z)) <= tol,
        lvl: () => 0,
        dialogOpen: () => false,
        milestone: () => {},
        guard: async () => {},
        walk: async (label) => { travels.push(label); },
        travel: async (label) => { travels.push(label); },
        opLoc: async () => ({}),
        findLoc: () => undefined,
        talkTo: async () => ({}),
        opIndex: () => 1,
        useOnLoc: async () => ({}),
        useOnItem: async () => ({}),
        attackNpc: async () => ({}),
        waitTicks: async () => {},
        waitUntil: async (pred) => pred(),
        fail: async (msg) => { throw new Error(msg); },
    };
    const origMine = shiloGemMiner.mine;
    let mined = false;
    shiloGemMiner.mine = async () => { mined = true; return { gems: 0, end: 'done' }; };
    try {
        await ensureCrestPrep(fakeQ);
    } finally {
        shiloGemMiner.mine = origMine;
    }
    return { mined, travels, bankOpen, pack: inv.map(i => i.id).sort((a, b) => a - b) };
}
const GATHER_TRIP = /shilo gem|hajedy|catherby|witchaven|jiminua|ardougne|dommik/i;

test('ensureCrestPrep at stage 10 in Shilo Village exits cleanly at Shilo Bank without mining rubies or fishing', async () => {
    const run = await resumedPrep({
        journal: 'Johnathon lost his piece of the family crest to a demon',
        at: { worldX: 2852, worldZ: 2955, level: 0 },
        pack: [{ id: CREST_PREP_ITEMS.chisel, name: 'Chisel', count: 1 }],
        bank: [{ id: CREST_PREP_ITEMS.antipoison3, name: 'Antipoison(3)', count: 1 }, ...CREST_RUNES],
    });
    expect(run.mined).toBe(false);
    expect(run.travels.some(t => GATHER_TRIP.test(t))).toBe(false);
    expect(run.bankOpen).toBe(false);
    expect(run.pack).toEqual([]);
});

test('ensureCrestPrep at stage 5 with the ring and the necklace made gathers no ruby or bar and carries both to the sweep', async () => {
    const jewellery = [{ id: 773, name: "'perfect' ring", count: 1 }, { id: 774, name: "'perfect' necklace", count: 1 }];
    const piece = { id: 779, name: 'Crest part', count: 1 };
    const bank = [{ id: CREST_PREP_ITEMS.antipoison3, name: 'Antipoison(3)', count: 2 }, ...CREST_RUNES];
    for (const [pack, banked] of [[[piece, ...jewellery], bank], [[piece], [...bank, ...jewellery]]] as const) {
        const run = await resumedPrep({
            journal: 'The Al-Kharid Gem Trader told me that Avan is wearing a',
            at: { worldX: 3269, worldZ: 3167, level: 0 },
            pack: [...pack],
            bank: [...banked],
        });
        expect(run.mined).toBe(false);
        expect(run.travels.some(t => GATHER_TRIP.test(t))).toBe(false);
        expect(run.pack).toEqual([773, 774]);
    }
});

test('crestPrepBankNeeds asks the last bank pass only for what the stage still needs', () => {
    const { shrimp, bass, tuna, swordfish, perfectBar } = CREST_PREP_ITEMS;
    expect(crestPrepBankNeeds(crestPrepStageNeeds(0))).toEqual([[shrimp, 1], [bass, 1], [tuna, 1], [swordfish, 1], [perfectBar, 2]]);
    expect(crestPrepBankNeeds(crestPrepStageNeeds(3))).toEqual([[perfectBar, 2]]);
    expect(crestPrepBankNeeds(crestPrepStageNeeds(5, true))).toEqual([]);
    expect(crestPrepBankNeeds(crestPrepStageNeeds(10))).toEqual([]);
});

// The lever rooms below Witchaven (quest_crest.rs2): the server keeps the levers over a logout, and a pull shows only the
// new state. A run that goes on after a lost connection finds them as it left them.
function leverRooms(start: { x: number; z: number; north: boolean; south: boolean; room: boolean }) {
    const up = { north: start.north, south: start.south, room: start.room };
    let pos = { worldX: start.x, worldZ: start.z, level: 0 };
    const gameMessages: Array<{ type: number; text: string }> = [];
    const doors = [
        { x: 2722, z: 9671, open: () => up.north && !up.south, a: { x: 2722, z: 9671 }, b: { x: 2722, z: 9672 } },
        { x: 2719, z: 9671, open: () => up.north && up.south, a: { x: 2719, z: 9671 }, b: { x: 2719, z: 9672 } },
        { x: 2723, z: 9711, open: () => !up.north && up.south, a: { x: 2723, z: 9710 }, b: { x: 2723, z: 9711 } },
        { x: 2727, z: 9690, open: () => up.north && !up.south && up.room, a: { x: 2727, z: 9690 }, b: { x: 2728, z: 9690 } },
    ];
    const levers = [{ x: 2722, z: 9710, key: 'north' }, { x: 2724, z: 9669, key: 'south' }, { x: 2722, z: 9718, key: 'room' }] as const;
    const area = (x: number, z: number) => (z <= 9671 ? 'south' : z >= 9711 ? 'north' : x >= 2728 ? 'gold' : 'main');
    let ticks = 0;
    const q = {
        s: { tick: () => ticks, sdk: {} },
        st: () => ({ gameMessages }),
        pos: () => pos,
        guard: async () => {},
        findLoc: () => undefined,
        fail: async (m: string) => { throw Error(m); },
        walk: async (label: string, pts: Array<{ x: number; z: number }>) => {
            const to = pts.at(-1)!;
            if (area(to.x, to.z) !== area(pos.worldX, pos.worldZ)) throw Error(`${label}: no way from ${pos.worldX},${pos.worldZ} to ${to.x},${to.z}`);
            pos = { ...pos, worldX: to.x, worldZ: to.z };
        },
        waitUntil: async (f: () => boolean, n: number) => { if (f()) return true; ticks += n; return f(); },
        opLoc: async (l: { x: number; z: number }) => {
            const lever = levers.find(v => v.x === l.x && v.z === l.z), door = doors.find(d => d.x === l.x && d.z === l.z);
            if (lever) { up[lever.key] = !up[lever.key]; gameMessages.push({ type: 0, text: `The lever is now ${up[lever.key] ? 'up' : 'down'}.` }); }
            if (door && !door.open()) gameMessages.push({ type: 0, text: 'This door is locked.' });
            if (door?.open()) { const to = area(pos.worldX, pos.worldZ) === area(door.a.x, door.a.z) ? door.b : door.a; pos = { ...pos, worldX: to.x, worldZ: to.z }; }
        },
    };
    return { q: q as never, area: () => area(pos.worldX, pos.worldZ), ticks: () => ticks };
}
const leverStates = [false, true].flatMap(north => [false, true].flatMap(south => [false, true].map(room => ({ north, south, room }))));

test('openGoldRoom reaches the gold rocks from each state of the levers', async () => {
    for (const state of leverStates) {
        const rooms = leverRooms({ x: 2696, z: 9683, ...state });
        await openGoldRoom(rooms.q);
        expect({ ...state, at: rooms.area() }).toEqual({ ...state, at: 'gold' });
    }
});

test('leaveGoldRooms takes the door that the levers open and leaves the main cave alone', async () => {
    const inside = [
        { x: 2722, z: 9670, north: true, south: false, room: false }, { x: 2724, z: 9669, north: true, south: true, room: true },
        { x: 2722, z: 9718, north: false, south: true, room: true }, { x: 2737, z: 9687, north: true, south: false, room: true },
    ];
    for (const at of inside) {
        const rooms = leverRooms(at);
        await leaveGoldRooms(rooms.q);
        expect({ ...at, now: rooms.area() }).toEqual({ ...at, now: 'main' });
    }
    const outside = leverRooms({ x: 2722, z: 9700, north: false, south: false, room: false });
    await leaveGoldRooms(outside.q);
    expect(outside.ticks()).toBe(0);
});

test('a thin shelf of Jiminua names the antipoison, and too few coins name the coins', async () => {
    // Whole route 52685315548 seed 11: the shelf held 1 antipoison, the quest needs 2, and the row ended.
    const buy = async (shelf: number, coins: number) => {
        const id = CREST_PREP_ITEMS.antipoison3;
        let held = 0, left = shelf, open = true;
        const st = () => ({ shop: { isOpen: open, shopItems: [{ id, name: 'Antipoison(3)', count: left, slot: 0 }] } });
        const q = {
            st, inv: () => [], cnt: (i: number) => (i === id ? held : i === CREST_PREP_ITEMS.coins ? coins : 0), guard: async () => undefined,
            waitTicks: async () => undefined, waitUntil: async (done: () => boolean) => done(), fail: async (why: string) => { throw Error(why); },
            s: { client: {}, name: 'thinshelf', bot: {
                openShop: async () => { open = true; return { success: true }; }, closeShop: async () => { open = false; return { success: true }; },
                buyFromShop: async (_: RegExp, n: number) => { const got = coins < 432 ? 0 : Math.min(n, left); held += got; left -= got; return { success: got > 0 }; },
            } },
        } as unknown as CrestPrepHandle;
        return buyAntipoison(q, 2).then(() => 'bought', (e: Error) => e.message);
    };
    expect(await buy(10, 2000)).toBe('bought');
    expect(await buy(1, 2000)).toBe('crest-prep Jiminua sold 1 antipoison too few');
    expect(await buy(10, 200)).toContain('missing 995:966');
});

test('a full pack makes room for the perfect gold ore and keeps the fish of the quest', () => {
    const I = CREST_PREP_ITEMS, SALMON = 329, KNIFE = 946, LOGS = 1511, PICK = 1265;
    // The pack of the hosted play that mined nothing: 28 of 28 slots at the rocks.
    const ids = [I.smallNet, I.chisel, I.law, I.fire, KNIFE, LOGS, I.tuna, I.tuna, I.tuna, PICK, SALMON, SALMON, SALMON, SALMON, SALMON, SALMON,
        I.water, I.ruby, I.ruby, I.bigNet, I.harpoon, I.shrimp, I.rawTuna, I.bass, I.coins, I.rawTuna, I.swordfish, I.air];
    const pack = ids.map((id, slot) => ({ id, slot }));
    expect(pack.length).toBe(28);
    expect(goldRoomDrops(pack, 2)).toEqual([22, 25]);
    expect(goldRoomDrops(pack.slice(0, 27), 2)).toEqual([22]);
    expect(goldRoomDrops(pack.slice(0, 26), 2)).toEqual([]);
    // No raw fish: a second tuna goes and one of each fish stays. The gear goes last.
    const eaten = pack.map(i => i.id === I.rawTuna ? { ...i, id: 1 } : i);
    expect(goldRoomDrops(eaten, 2)).toEqual([7, 8]);
    const last = goldRoomDrops(eaten, 28);
    expect(last.slice(-3).sort((a, b) => a - b)).toEqual([0, 19, 20]);
    expect(new Set(eaten.filter(i => !last.includes(i.slot)).map(i => i.id)).has(I.swordfish)).toBe(true);
    for (const id of [I.shrimp, I.bass, I.tuna, I.swordfish, I.ruby, PICK]) expect(eaten.some(i => i.id === id && !last.includes(i.slot))).toBe(true);
    // A raw tuna with no cooked one stays.
    expect(goldRoomDrops(ids.map((id, slot) => ({ id: id === I.tuna ? 1 : id, slot })), 2)).toEqual([11, 12]);
});

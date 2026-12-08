// Strict prep for the qp-frem-ikov-misc row: raw shark (The Fremennik Trials), gold ring fallback (Throne of
// Miscellania), and 20 limpwurt roots + Fletching 65 Yew shortbow (Temple of Ikov).
// Usage: bun scripts/route/frem-ikov-misc-prep.ts <account> <sharks|misc|ikov> [CAP=<ticks>]
import { accountOf, finish, getWorld, openBot, sessionDied, settle } from '../../packages/core/src/bot';
import { ensureBankOpen } from '../../packages/core/src/bank-trip';
import { depositPack } from '../../packages/core/src/deposit';
import type { Session } from '../../packages/core/src/inprocess';
import { ownKillLootGuardOf } from '../../packages/core/src/loot';
import { componentId } from '../../packages/core/src/logout';
import { defaultEatAt } from '../../packages/core/src/sustain';
import { waitTicks, waitUntil } from '../../packages/core/src/ticks';
import { goTo } from '../../packages/core/src/walk';
import { dismissDialogs } from '../../packages/workers/src/bank-artisan/burst';
import { fletchLogMenuOption } from '../../packages/workers/src/bank-artisan/fletching';
import { reconcileCombatLoadout } from '../../packages/workers/src/combat/gear';
import { combatTargetFinished, runGenericCombatSession } from '../../packages/workers/src/combat/melee-gather';
import { attackNpcNonBlocking, isNpcTargetingMe, isNpcTargetingOtherPlayer, pickupFastOrBot, resolveSelfSlot } from '../../packages/workers/src/combat/tick-combat';
import { sharkSpot } from '../../packages/workers/src/gather/fishing';
import { nearestBanks } from '../../packages/workers/src/quest/sweep-plan';
import { leaveLighthouse } from '../../packages/workers/src/quest/sweep-travel';

const CATHERBY_BANK = { x: 2809, z: 3441, level: 0 };
const ARHEIN_SHOP = { x: 2804, z: 3430, level: 0 };
const HARRY_SHOP = { x: 2834, z: 3445, level: 0 };
const CATHERBY_SHARKS = { x: 2837, z: 3431, level: 0 };
const EDGEVILLE_BANK = { x: 3094, z: 3491, level: 0 };
const FALADOR_WEST_BANK = { x: 2946, z: 3368, level: 0 };
const CRAFTING_PENINSULA_HOBGOBLINS = { x: 2910, z: 3285, level: 0 };
const SEERS_BANK = { x: 2727, z: 3492, level: 0 };
const SEERS_MAPLES = { x: 2724, z: 3500, level: 0 };
const SEERS_WILLOWS = { x: 2708, z: 3509, level: 0 };
const SEERS_YEWS = { x: 2712, z: 3462, level: 0 };
const SEERS_FLAX = { x: 2744, z: 3445, level: 0 };
const SEERS_WHEEL_HOUSE = { x: 2711, z: 3471, level: 1 };
const CANDLE_MAKER = { x: 2800, z: 3439, level: 0 };
const AL_KHARID_BANK = { x: 3269, z: 3167, level: 0 };
const DOMMIK_SHOP = { x: 3320, z: 3321, level: 0 };
const AL_KHARID_GOLD = { x: 3294, z: 3287, level: 0 };
const AL_KHARID_FURNACE = { x: 3274, z: 3186, level: 0 };

const LIT_CANDLE = 33;
const LAW_RUNE = 563;
const UNLIT_CANDLE = 36;
const TINDERBOX = 590;
const COINS = 995;
const HARPOON = 311;
const RAW_SHARK = 383;
const GOLD_RING = 1635;
const GOLD_ORE = 444;
const GOLD_BAR = 2357;
const RING_MOULD = 1592;
const LIMPWURT = 225;
const BIG_BONES = 532;
const MIN_BIG_BONES = 35;
const KNIFE = 946;
const FLAX = 1779;
const BOW_STRING = 1777;
const WILLOW_LOGS = 1519;
const MAPLE_LOGS = 1517;
const YEW_LOGS = 1515;
const UNSTRUNG_YEW_SHORTBOW = 68;
const YEW_SHORTBOW = 857;
const IKOV_BOWS = [861, 859, 857, 855] as const;
const IRON_PLATEBODY = 1115;
const VIKING_MIN_COINS = 10000;
const HOBGOBLIN_UNARMED = 122;
const HOBGOBLIN_ARMED = 123;
const HOBGOBLIN_FOOD_IDS = [379, 329, 333] as const;
const AXES = [1359, 1357, 1355, 1361, 1353, 1349, 1351] as const;
const PICKAXES = [1275, 1271, 1273, 1269, 1267, 1265] as const;
const UNSTRUNG_DROPS = new Set([58, 60, 62, 64]);

const inv = (s: Session) => s.sdk.getInventory();
const held = (s: Session, id: number) => inv(s).filter(i => i.id === id).reduce((n, i) => n + i.count, 0);
const banked = (s: Session, id: number) =>
    (s.sdk.getState()?.bank?.items ?? []).filter((i: any) => i.id === id).reduce((n: number, i: any) => n + i.count, 0);
const equipped = (s: Session, id: number) => s.sdk.getEquipment().some(e => e.id === id && e.count > 0);
const fletchingLevel = (s: Session) => s.sdk.getSkill('Fletching')?.baseLevel ?? s.sdk.getSkill('Fletching')?.level ?? 1;

async function walk(s: Session, to: { x: number; z: number; level: number }, label: string) {
    const r = await goTo(s, await getWorld(), to, accountOf(s), { legTimeoutTicks: 180 });
    if (!r.ok) throw Error(`${label} walk: ${r.detail ?? r.reason}`);
}

async function openBankAt(s: Session, tile: { x: number; z: number; level: number }, label: string) {
    await walk(s, tile, label);
    const r = await ensureBankOpen(s as any, { targetBank: tile, boundsRadius: 5 });
    if (!r.ok) throw Error(`${label} bank open failed: ${r.message ?? 'unknown'}`);
}

async function clearDialog(s: Session, deadlineTick?: number) {
    await dismissDialogs(s, deadlineTick ? () => s.tick() >= deadlineTick : undefined, 64, { waitForClose: true });
}

async function withdrawOneOf(s: Session, ids: readonly number[], what: string): Promise<number> {
    const wornOrHeld = ids.find(id => equipped(s, id) || held(s, id) > 0);
    if (wornOrHeld !== undefined) return wornOrHeld;
    const bankItems = s.sdk.getState()?.bank?.items ?? [];
    for (const id of ids) {
        const row = bankItems.find((i: any) => i.id === id && i.count > 0);
        if (!row) continue;
        if (!(await s.bot.withdrawItem(row, 1)).success) throw Error(`${what} withdraw refused`);
        await waitUntil(s, () => held(s, id) > 0, { timeoutTicks: 4 });
        return id;
    }
    throw Error(`no ${what} in bank or pack`);
}

async function openShopNpc(s: Session, npcRe: RegExp, what: string) {
    for (let i = 0; i < 6 && !s.sdk.getState()?.shop?.isOpen; i++) {
        const npc = s.sdk.findNearbyNpc(npcRe);
        if (!npc) {
            await waitTicks(s, 1);
            continue;
        }
        const op = npc.optionsWithIndex?.find(o => /trade/i.test(o.text))?.opIndex ?? 2;
        await s.sdk.sendInteractNpc(npc.index, op);
        await waitUntil(s, () => !!s.sdk.getState()?.shop?.isOpen, { timeoutTicks: 8 });
    }
    if (!s.sdk.getState()?.shop?.isOpen) throw Error(`${what} shop did not open`);
}

async function buyFromShopNpc(s: Session, npcRe: RegExp, itemId: number, count: number, what: string) {
    await openShopNpc(s, npcRe, what);
    const item = s.sdk.getState()?.shop?.shopItems?.find((i: any) => i.id === itemId && i.count > 0);
    if (!item) throw Error(`${what} out of stock`);
    const before = held(s, itemId);
    const r = await s.bot.buyFromShop(item, count);
    if (!r.success) throw Error(`${what} buy refused: ${r.message}`);
    await waitUntil(s, () => held(s, itemId) >= before + count, { timeoutTicks: 6 });
    await s.bot.closeInterface();
}

async function prepSharks(s: Session, deadlineTick: number) {
    await openBankAt(s, CATHERBY_BANK, 'Catherby bank');
    const hasShark = held(s, RAW_SHARK) + banked(s, RAW_SHARK) >= 1;
    let bankedCoins = banked(s, COINS);
    const needCoins = held(s, COINS) + bankedCoins < VIKING_MIN_COINS;
    const bankPlates = banked(s, IRON_PLATEBODY);
    if (hasShark && (!needCoins || bankPlates <= 10)) {
        await s.bot.closeBank();
        return;
    }
    await depositPack(s, i => i.id === COINS || i.id === HARPOON);
    bankedCoins = banked(s, COINS);
    for (let trip = 0; trip < 3 && held(s, COINS) + bankedCoins < VIKING_MIN_COINS && banked(s, IRON_PLATEBODY) > 10 && s.tick() < deadlineTick; trip++) {
        const sellCount = Math.min(26, banked(s, IRON_PLATEBODY) - 10);
        const plateRow = s.sdk.getState()!.bank!.items.find((i: any) => i.id === IRON_PLATEBODY);
        if (!plateRow || sellCount <= 0) break;
        const w = await s.bot.withdrawItem(plateRow, sellCount);
        if (!w.success) break;
        await waitUntil(s, () => held(s, IRON_PLATEBODY) > 0, { timeoutTicks: 4 });
        await s.bot.closeBank();

        await walk(s, ARHEIN_SHOP, 'Arhein store');
        await openShopNpc(s, /^arhein$/i, 'Arhein');
        while (held(s, IRON_PLATEBODY) > 0 && held(s, COINS) + bankedCoins < VIKING_MIN_COINS) {
            const plate = inv(s).find(i => i.id === IRON_PLATEBODY);
            if (!plate) break;
            const r = await s.bot.sellToShop(plate, 1);
            if (!r.success) break;
        }
        await s.bot.closeInterface();
        console.log(`NOTE sharks-topup-coins trip=${trip + 1} coinsNow=${held(s, COINS) + bankedCoins} platesLeft=${held(s, IRON_PLATEBODY)}`);
        if (hasShark && held(s, COINS) + bankedCoins >= VIKING_MIN_COINS && held(s, IRON_PLATEBODY) === 0) break;
        await openBankAt(s, CATHERBY_BANK, 'Catherby bank restock');
        await depositPack(s, i => i.id === COINS || i.id === HARPOON);
        bankedCoins = banked(s, COINS);
    }
    if (!hasShark) {
        if (!s.sdk.getState()?.bank?.isOpen) await openBankAt(s, CATHERBY_BANK, 'Catherby bank harpoon');
        const hasHarpoon = held(s, HARPOON) > 0 || banked(s, HARPOON) > 0;
        if (hasHarpoon && held(s, HARPOON) === 0) {
            const row = s.sdk.getState()!.bank!.items.find((i: any) => i.id === HARPOON)!;
            if (!(await s.bot.withdrawItem(row, 1)).success) throw Error('harpoon withdraw refused');
            await waitUntil(s, () => held(s, HARPOON) > 0, { timeoutTicks: 4 });
        } else if (!hasHarpoon && held(s, COINS) < 50) {
            const coinRow = s.sdk.getState()!.bank!.items.find((i: any) => i.id === COINS);
            if (!coinRow || coinRow.count < 50) throw Error('missing coins for harpoon');
            if (!(await s.bot.withdrawItem(coinRow, 50 - held(s, COINS))).success) throw Error('coins withdraw refused');
            await waitUntil(s, () => held(s, COINS) >= 50, { timeoutTicks: 4 });
        }
    }
    if (s.sdk.getState()?.bank?.isOpen) await s.bot.closeBank();

    if (!hasShark) {
        if (held(s, HARPOON) === 0) {
            await walk(s, HARRY_SHOP, 'Harry fishing shop');
            await buyFromShopNpc(s, /^harry$/i, HARPOON, 1, 'harpoon');
        }
        await walk(s, CATHERBY_SHARKS, 'Catherby sharks');
        let activeSpot: { index: number; x: number; z: number } | null = null;
        while (held(s, RAW_SHARK) < 1 && s.tick() < deadlineTick) {
            await clearDialog(s);
            const npcs = s.sdk.getState()?.nearbyNpcs ?? [];
            const stillSame = activeSpot && npcs.some(n => n.index === activeSpot!.index && n.x === activeSpot!.x && n.z === activeSpot!.z && sharkSpot(n));
            if (!stillSame) {
                const spots = npcs.filter(n => sharkSpot(n) && n.reachable !== false).sort((a, b) => a.distance - b.distance);
                const spot = spots[0] ?? npcs.filter(sharkSpot).sort((a, b) => a.distance - b.distance)[0];
                if (!spot) {
                    await waitTicks(s, 2);
                    continue;
                }
                activeSpot = { index: spot.index, x: spot.x, z: spot.z };
                await s.sdk.sendInteractNpc(spot.index, 3);
                await waitTicks(s, 3);
            } else {
                await waitTicks(s, 2);
            }
        }
        if (held(s, RAW_SHARK) < 1) throw Error('failed to catch raw shark');
    }
    await openBankAt(s, CATHERBY_BANK, 'Catherby bank return');
    await depositPack(s, () => false);
    await s.bot.closeBank();
}

async function prepMisc(s: Session, deadlineTick: number) {
    const p = s.sdk.getState()?.player;
    const nearBank = p ? nearestBanks({ x: p.worldX, z: p.worldZ, level: p.level }, accountOf(s))[0] ?? CATHERBY_BANK : CATHERBY_BANK;
    await openBankAt(s, nearBank, 'nearest bank');
    if (held(s, GOLD_RING) + banked(s, GOLD_RING) >= 1) {
        await s.bot.closeBank();
        return;
    }
    await depositPack(s, i => i.id === COINS || PICKAXES.includes(i.id as any) || i.id === RING_MOULD || i.id === GOLD_ORE || i.id === GOLD_BAR);
    await withdrawOneOf(s, PICKAXES, 'pickaxe');
    if (held(s, COINS) < 50) {
        const coinRow = s.sdk.getState()!.bank!.items.find((i: any) => i.id === COINS);
        if (coinRow && coinRow.count > 0) await s.bot.withdrawItem(coinRow, Math.min(coinRow.count, 50 - held(s, COINS)));
    }
    const mouldRow = s.sdk.getState()!.bank!.items.find((i: any) => i.id === RING_MOULD);
    if (mouldRow && held(s, RING_MOULD) === 0) await s.bot.withdrawItem(mouldRow, 1);
    const barRow = s.sdk.getState()!.bank!.items.find((i: any) => i.id === GOLD_BAR);
    if (barRow && held(s, GOLD_BAR) === 0) await s.bot.withdrawItem(barRow, 1);
    await s.bot.closeBank();

    if (held(s, RING_MOULD) === 0) {
        await walk(s, DOMMIK_SHOP, 'Dommik crafting shop');
        await buyFromShopNpc(s, /^dommik$/i, RING_MOULD, 1, 'ring mould');
    }
    if (held(s, GOLD_BAR) === 0 && held(s, GOLD_ORE) === 0) {
        await walk(s, AL_KHARID_GOLD, 'Al Kharid gold rock');
        for (let i = 0; i < 12 && held(s, GOLD_ORE) === 0 && s.tick() < deadlineTick; i++) {
            const rock = (s.sdk.getState()?.nearbyLocs ?? [])
                .filter(l => l.name === 'Rocks' && (l.optionsWithIndex ?? []).some(o => /^mine$/i.test(o.text)))
                .sort((a, b) => Math.max(Math.abs(a.x - AL_KHARID_GOLD.x), Math.abs(a.z - AL_KHARID_GOLD.z)) - Math.max(Math.abs(b.x - AL_KHARID_GOLD.x), Math.abs(b.z - AL_KHARID_GOLD.z)))[0];
            if (rock) await s.bot.interactLoc(rock, 1);
            await waitUntil(s, () => held(s, GOLD_ORE) > 0, { timeoutTicks: 10 });
        }
    }
    if (held(s, GOLD_BAR) === 0 && held(s, GOLD_ORE) > 0) {
        await walk(s, AL_KHARID_FURNACE, 'Al Kharid furnace');
        const ore = inv(s).find(i => i.id === GOLD_ORE)!;
        const furnace = s.sdk.findNearbyLoc(/furnace/i);
        if (!furnace) throw Error('Al Kharid furnace not found');
        await s.sdk.sendUseItemOnLoc(ore.slot, furnace.x, furnace.z, furnace.id);
        await waitUntil(s, () => held(s, GOLD_BAR) > 0, { timeoutTicks: 10 });
    }
    if (held(s, GOLD_RING) === 0 && held(s, GOLD_BAR) > 0) {
        await walk(s, AL_KHARID_FURNACE, 'Al Kharid furnace ring');
        const bar = inv(s).find(i => i.id === GOLD_BAR)!;
        const furnace = s.sdk.findNearbyLoc(/furnace/i);
        if (!furnace) throw Error('Al Kharid furnace not found');
        await s.sdk.sendUseItemOnLoc(bar.slot, furnace.x, furnace.z, furnace.id);
        await waitUntil(s, () => !!s.sdk.getState()?.interface?.isOpen, { timeoutTicks: 8 });
        await s.direct({ type: 'clickComponent', componentId: componentId('crafting_gold:ring_make1'), reason: 'SDK' });
        await waitUntil(s, () => held(s, GOLD_RING) > 0, { timeoutTicks: 8 });
    }
    if (held(s, GOLD_RING) < 1) throw Error('failed to obtain gold ring');
    await openBankAt(s, AL_KHARID_BANK, 'Al Kharid bank return');
    await depositPack(s, () => false);
    await s.bot.closeBank();
}

async function chopUntilLogs(s: Session, spot: { x: number; z: number; level: number }, treeName: RegExp, logId: number, wantLogs: number, deadlineTick: number) {
    await walk(s, spot, `chop ${treeName.source}`);
    let activeLoc: { id: number; x: number; z: number } | null = null;
    while (held(s, logId) < wantLogs && inv(s).length < 28 && s.tick() < deadlineTick) {
        await clearDialog(s, deadlineTick);
        const locs = s.sdk.getState()?.nearbyLocs ?? [];
        const stillThere = activeLoc && locs.some(l => l.id === activeLoc!.id && l.x === activeLoc!.x && l.z === activeLoc!.z && treeName.test(l.name ?? ''));
        if (!stillThere) {
            const tree = locs
                .filter(l => treeName.test(l.name ?? '') && (l.optionsWithIndex ?? []).some(o => /^chop down$/i.test(o.text)))
                .sort((a, b) => a.distance - b.distance)[0];
            if (!tree) {
                await waitTicks(s, 2);
                continue;
            }
            activeLoc = { id: tree.id, x: tree.x, z: tree.z };
            await s.bot.interactLoc(tree, 1);
            await waitTicks(s, 2);
        } else {
            const logs0 = held(s, logId);
            await waitUntil(s, () => held(s, logId) > logs0 || !locs.some(l => l.id === activeLoc!.id && l.x === activeLoc!.x && l.z === activeLoc!.z), { timeoutTicks: 8 });
            if (held(s, logId) === logs0 && (s.sdk.getState()?.player?.animId ?? -1) === -1) activeLoc = null;
        }
    }
}

async function fletchAllLogs(s: Session, logId: number, slot: 'a' | 'b', deadlineTick: number) {
    let misses = 0;
    while (held(s, logId) > 0 && s.tick() < deadlineTick) {
        await clearDialog(s, deadlineTick);
        const knife = inv(s).find(i => i.id === KNIFE);
        const log = inv(s).find(i => i.id === logId);
        if (!knife || !log) break;
        const n = held(s, logId);
        const st0 = s.sdk.getState();
        const hadDialogBefore = Boolean(st0?.dialog?.isOpen);
        const openTick = s.tick();
        await s.direct({ type: 'useItemOnItem', sourceSlot: knife.slot, targetSlot: log.slot, reason: 'SDK' });
        const opened = await waitUntil(
            s,
            () =>
                s.tick() >= deadlineTick
                || Boolean(
                    (s.sdk.getState()?.dialog?.isOpen && (!hadDialogBefore || s.tick() > openTick))
                    || (!s.sdk.getState()?.bank?.isOpen && s.sdk.getState()?.interface?.isOpen),
                ),
            { timeoutTicks: 6 },
        );
        if (!opened) {
            if (++misses >= 5) throw Error(`fletch menu did not open for log ${logId}`);
            continue;
        }
        const opt = fletchLogMenuOption('skill_multi2', slot, n, n);
        await s.direct({ type: 'clickComponent', componentId: componentId(opt.component), reason: 'SDK' });
        if (opt.makeX) {
            const c = s.client as { isChatBackInputOpen?: () => boolean } | undefined;
            if (typeof c?.isChatBackInputOpen === 'function') {
                await waitUntil(s, () => Boolean(c.isChatBackInputOpen?.()) || s.tick() >= deadlineTick, { timeoutTicks: 4 });
            }
            await s.sdk.sendCountDialog(opt.count);
        }
        let prevLogs = n;
        let made = 0;
        let idle = 0;
        for (let t = 0; t < n * 3 + 8 && held(s, logId) > 0 && s.tick() < deadlineTick; t++) {
            await waitTicks(s, 1);
            const nowLogs = held(s, logId);
            if (nowLogs < prevLogs) {
                made += prevLogs - nowLogs;
                prevLogs = nowLogs;
                idle = 0;
                continue;
            }
            idle++;
            const st = s.sdk.getState();
            if (st?.modalOpen || (idle >= 2 && st?.dialog?.isOpen)) {
                await clearDialog(s, deadlineTick);
                break;
            }
            if (idle >= 6) break;
        }
        if (made === 0) {
            if (++misses >= 5) throw Error(`fletching made no progress on log ${logId} at level ${fletchingLevel(s)}`);
        } else {
            misses = 0;
        }
    }
    const drops = inv(s).filter(item => UNSTRUNG_DROPS.has(item.id));
    for (let i = 0; i < drops.length; i++) {
        await s.direct({ type: 'dropItem', slot: drops[i]!.slot, reason: 'SDK' });
        if ((i + 1) % 5 === 0 && i + 1 < drops.length) await waitTicks(s, 1);
    }
    if (drops.length > 0) await waitTicks(s, 1);
}

async function ensureLitCandle(s: Session): Promise<number> {
    await openBankAt(s, CATHERBY_BANK, 'Catherby bank candle check');
    if (held(s, LIT_CANDLE) + banked(s, LIT_CANDLE) > 0 || (banked(s, UNLIT_CANDLE) > 0 && banked(s, TINDERBOX) > 0)) {
        const laws = held(s, LAW_RUNE) + banked(s, LAW_RUNE);
        await s.bot.closeBank();
        return laws;
    }
    await depositPack(s, i => i.id === COINS || i.id === TINDERBOX);
    if (held(s, COINS) < 20) {
        const coinRow = s.sdk.getState()!.bank!.items.find((i: any) => i.id === COINS);
        if (!coinRow || coinRow.count < 20 - held(s, COINS)) throw Error('missing coins for ikov candle');
        if (!(await s.bot.withdrawItem(coinRow, 20 - held(s, COINS))).success) throw Error('coins withdraw refused');
        await waitUntil(s, () => held(s, COINS) >= 20, { timeoutTicks: 4 });
    }
    if (held(s, TINDERBOX) === 0 && banked(s, TINDERBOX) > 0) {
        await withdrawOneOf(s, [TINDERBOX], 'tinderbox');
    }
    await s.bot.closeBank();

    await walk(s, CANDLE_MAKER, 'Catherby candle maker');
    await buyFromShopNpc(s, /^candle maker$/i, UNLIT_CANDLE, 1, 'unlit candle');
    if (held(s, TINDERBOX) > 0) {
        const tbox = inv(s).find(i => i.id === TINDERBOX)!;
        const candle = inv(s).find(i => i.id === UNLIT_CANDLE)!;
        await s.direct({ type: 'useItemOnItem', sourceSlot: tbox.slot, targetSlot: candle.slot, reason: 'SDK' });
        await waitUntil(s, () => held(s, LIT_CANDLE) > 0, { timeoutTicks: 6 });
    }
    await openBankAt(s, CATHERBY_BANK, 'Catherby bank candle deposit');
    await depositPack(s, () => false);
    const laws = held(s, LAW_RUNE) + banked(s, LAW_RUNE);
    await s.bot.closeBank();
    return laws;
}

function totalCombatXp(s: Session): number {
    let total = 0;
    for (const name of ['Hitpoints', 'Attack', 'Strength', 'Defence']) {
        total += s.sdk.getSkill(name)?.experience ?? 0;
    }
    return total;
}

async function gatherIkovHobgoblins(s: Session, deadlineTick: number): Promise<{ limps: number; laws: number; bowReady: boolean }> {
    await openBankAt(s, FALADOR_WEST_BANK, 'Falador west bank');
    let bankedLimps = banked(s, LIMPWURT);
    let bankedLaws = banked(s, LAW_RUNE);
    const hasBow = () => IKOV_BOWS.some(id => held(s, id) + banked(s, id) > 0 || equipped(s, id));
    let bowReady = hasBow();

    while ((bankedLimps < 20 || bankedLaws < 2) && s.tick() < deadlineTick) {
        await depositPack(s, () => false);
        bankedLimps = banked(s, LIMPWURT);
        bankedLaws = banked(s, LAW_RUNE);
        bowReady = hasBow();
        if (bankedLimps >= 20 && bankedLaws >= 2) {
            await s.bot.closeBank();
            break;
        }
        await reconcileCombatLoadout(s, {
            style: 'melee',
            trainSkill: 'all-melee',
            bankOpen: true,
            leaveBankOpen: true,
            strict: false,
            label: 'ikov hobgoblins loadout',
        });
        const needLimps = Math.max(0, 20 - bankedLimps);
        const foodBudget = Math.min(3, Math.max(0, 26 - needLimps));
        let foodPicked = 0;
        for (const fid of HOBGOBLIN_FOOD_IDS) {
            if (foodPicked >= foodBudget) break;
            const row = s.sdk.getState()?.bank?.items?.find((i: any) => i.id === fid && i.count > 0);
            if (!row) continue;
            const take = Math.min(foodBudget - foodPicked, row.count);
            if ((await s.bot.withdrawItem(row, take)).success) {
                foodPicked += take;
            }
        }
        await s.bot.closeBank();

        const p0 = s.sdk.getState()?.player;
        const born = p0 ? { lifeId: p0.lifeId, respawnCount: p0.respawnCount } : undefined;
        const died = () => (born ? sessionDied(born, s.sdk.getState()?.player) : s.sdk.getState()?.player?.isDead === true);
        const totalLimps = () => bankedLimps + held(s, LIMPWURT);
        const totalLaws = () => bankedLaws + held(s, LAW_RUNE);
        const goalMet = () => totalLimps() >= 20 && totalLaws() >= 2;
        const freeFoodSlot = async (): Promise<boolean> => {
            const food = inv(s).find(i => HOBGOBLIN_FOOD_IDS.includes(i.id as any));
            if (!food) return false;
            await s.direct({ type: 'dropItem', slot: food.slot, reason: 'SDK' });
            await waitTicks(s, 1);
            return inv(s).length < 28;
        };

        await walk(s, CRAFTING_PENINSULA_HOBGOBLINS, 'Crafting peninsula hobgoblins');
        const guard = ownKillLootGuardOf(s);
        const failedLootUntil = new Map<string, number>();
        const startTick = s.tick();
        let kills = 0;

        while (!goalMet() && !died() && s.tick() < deadlineTick) {
            const hp = s.sdk.getSkill('Hitpoints')?.level ?? 0;
            const maxHp = s.sdk.getSkill('Hitpoints')?.baseLevel ?? 99;
            if (hp <= defaultEatAt(maxHp)) {
                const food = inv(s).find(i => HOBGOBLIN_FOOD_IDS.includes(i.id as any));
                if (!food) break;
                await s.direct({ type: 'useInventoryItem', slot: food.slot, optionIndex: 1, reason: 'SDK' });
                await waitTicks(s, 2);
                continue;
            }
            const st = s.sdk.getState();
            const now = s.tick();
            if (st?.groundItems?.length) {
                const lootCand = st.groundItems
                    .filter(g => {
                        if (g.id !== LIMPWURT && g.id !== LAW_RUNE) return false;
                        if (g.id === LIMPWURT && totalLimps() >= 20) return false;
                        if (g.id === LAW_RUNE && totalLaws() >= 8) return false;
                        if (g.reachable === false || g.distance > 18) return false;
                        const key = `${g.x},${g.z},${g.id}`;
                        if ((failedLootUntil.get(key) ?? 0) > now) return false;
                        if (guard && !guard.canLoot(st, g, now)) return false;
                        return true;
                    })
                    .sort((a, b) => (a.id === LIMPWURT ? 0 : 1) - (b.id === LIMPWURT ? 0 : 1) || a.distance - b.distance)[0];
                if (lootCand) {
                    if (inv(s).length >= 28 && (lootCand.id === LIMPWURT || held(s, LAW_RUNE) === 0)) {
                        if (!(await freeFoodSlot())) break;
                    }
                    const r = await pickupFastOrBot(s as any, lootCand, {
                        timeoutTicks: Math.min(12, Math.max(4, lootCand.distance + 4)),
                        stop: () => s.tick() >= deadlineTick || died() || goalMet(),
                    });
                    if (!r.success) {
                        failedLootUntil.set(`${lootCand.x},${lootCand.z},${lootCand.id}`, s.tick() + 60);
                    }
                    continue;
                }
            }
            if (inv(s).length >= 28 && !(await freeFoodSlot())) break;

            const p = st?.player;
            if (p && Math.max(Math.abs(p.worldX - CRAFTING_PENINSULA_HOBGOBLINS.x), Math.abs(p.worldZ - CRAFTING_PENINSULA_HOBGOBLINS.z)) > 18) {
                await walk(s, CRAFTING_PENINSULA_HOBGOBLINS, 'Crafting peninsula return');
                continue;
            }

            const selfSlot = resolveSelfSlot(st, s.client);
            const monster = (st?.nearbyNpcs ?? [])
                .filter(
                    n =>
                        (n.id === HOBGOBLIN_UNARMED || n.id === HOBGOBLIN_ARMED)
                        && n.reachable !== false
                        && n.hp !== 0
                        && !isNpcTargetingOtherPlayer(st, n, selfSlot)
                        && n.distance <= 15
                        && Math.max(Math.abs(n.x - CRAFTING_PENINSULA_HOBGOBLINS.x), Math.abs(n.z - CRAFTING_PENINSULA_HOBGOBLINS.z)) <= 22,
                )
                .sort(
                    (a, b) =>
                        Number(isNpcTargetingMe(st, b, selfSlot)) - Number(isNpcTargetingMe(st, a, selfSlot))
                        || Number(a.id !== HOBGOBLIN_UNARMED) - Number(b.id !== HOBGOBLIN_UNARMED)
                        || a.distance - b.distance,
                )[0];
            if (!monster) {
                await waitTicks(s, 1);
                continue;
            }

            const atk = await attackNpcNonBlocking(s as any, monster, {
                xp: () => totalCombatXp(s),
                stop: () => s.tick() >= deadlineTick || died() || goalMet(),
            });
            if (!atk.success) {
                await waitTicks(s, 1);
                continue;
            }
            const began = s.tick();
            let engaged = atk.engaged;
            let idleTicks = 0;
            while (!goalMet() && !died() && s.tick() < deadlineTick && s.tick() - began < 60) {
                const cst = s.sdk.getState();
                const npc = cst?.nearbyNpcs?.find(n => n.index === monster.index);
                if (npc && ((cst?.player?.combat?.targetType === 'npc' && cst.player.combat.targetIndex === monster.index) || npc.inCombat)) {
                    engaged = true;
                }
                if (!npc || npc.hp === 0) {
                    if (npc?.hp === 0) kills++;
                    if (totalLimps() >= 19) await waitTicks(s, 3);
                    break;
                }
                const outcome = combatTargetFinished(cst, monster.index, selfSlot, idleTicks, 3);
                if (outcome.done) {
                    if (outcome.dead) kills++;
                    break;
                }
                const active = !!cst?.player?.combat?.inCombat || !!npc?.inCombat;
                if (active) idleTicks = 0;
                else if (engaged || ((npc?.distance ?? 99) <= 2 && s.tick() - began >= 2) || s.tick() - began >= 12) idleTicks++;
                const curHp = s.sdk.getSkill('Hitpoints')?.level ?? 0;
                if (curHp <= defaultEatAt(maxHp)) {
                    const food = inv(s).find(i => HOBGOBLIN_FOOD_IDS.includes(i.id as any));
                    if (!food) break;
                    await s.direct({ type: 'useInventoryItem', slot: food.slot, optionIndex: 1, reason: 'SDK' });
                }
                await waitTicks(s, 1);
            }
        }

        console.log(`NOTE ikov-hobgoblins kills=${kills} limps=${totalLimps()} laws=${totalLaws()} ticks=${s.tick() - startTick}`);
        await openBankAt(s, FALADOR_WEST_BANK, 'Falador west bank deposit');
        await depositPack(s, () => false);
        bankedLimps = banked(s, LIMPWURT);
        bankedLaws = banked(s, LAW_RUNE);
        bowReady = hasBow();
        if (bankedLimps >= 20 && bankedLaws >= 2) {
            await s.bot.closeBank();
            break;
        }
        if (kills === 0 && totalLimps() < 20) break;
    }
    if (s.sdk.getState()?.bank?.isOpen) await s.bot.closeBank();
    return { limps: bankedLimps, laws: bankedLaws, bowReady };
}

async function prepIkov(s: Session, deadlineTick: number) {
    // 1. Bank >= 35 Big bones (532) from Edgeville Dungeon Hill Giants for downstream 56-pray-finish while keeping any Limpwurts/Iron arrows.
    await openBankAt(s, EDGEVILLE_BANK, 'Edgeville bank for giants');
    if (banked(s, BIG_BONES) + held(s, BIG_BONES) < MIN_BIG_BONES) {
        await depositPack(s, i => i.id === BIG_BONES || i.id === LIMPWURT || i.id === LAW_RUNE);
        await s.bot.closeBank();
        const remBig = Math.max(250, deadlineTick - s.tick());
        const bigRes = await runGenericCombatSession(s as any, {
            target: 'giant',
            cap: remBig,
            maximum: 38,
            includeGlobalLoot: false,
            ignoreLootIds: [561, 1442],
            stop: () => banked(s, BIG_BONES) >= MIN_BIG_BONES,
            env: { RECONCILE_LOADOUT: '1', BANK_PACK: '1' },
        });
        await openBankAt(s, EDGEVILLE_BANK, 'Edgeville bank deposit giants');
        await depositPack(s, () => false);
        await s.bot.closeBank();
        console.log(`NOTE ikov-giants kills=${bigRes.kills} bigBonesBank=${banked(s, BIG_BONES)} limpsBank=${banked(s, LIMPWURT)} detail="${bigRes.detail}"`);
    } else {
        await s.bot.closeBank();
    }

    // 2. Finish 20 limpwurt roots (+ >= 2 law runes) from Crafting Guild peninsula hobgoblins (2x giant drop rate, 29 HP, 1 bank trip).
    let { limps, laws, bowReady } = await gatherIkovHobgoblins(s, deadlineTick);
    while (limps < 20 && s.tick() < deadlineTick) {
        const rem = Math.max(250, deadlineTick - s.tick());
        const res = await runGenericCombatSession(s as any, {
            target: 'giant',
            cap: rem,
            maximum: Math.max(100, (20 - limps) * 20),
            env: { RECONCILE_LOADOUT: '1', BANK_PACK: '1' },
            stop: () => held(s, LIMPWURT) + banked(s, LIMPWURT) >= 20,
        });
        await openBankAt(s, EDGEVILLE_BANK, 'Edgeville bank check');
        limps = held(s, LIMPWURT) + banked(s, LIMPWURT);
        laws = held(s, LAW_RUNE) + banked(s, LAW_RUNE);
        await s.bot.closeBank();
        if (!res.ok && res.kills === 0 && limps < 20) throw Error(`giant limpwurt gather failed: ${res.detail}`);
    }
    if (limps < 20) throw Error(`only ${limps}/20 limpwurt roots gathered`);

    // 2. Ensure a Yew or Magic bow (Fletching 65 for Yew shortbow), then bank a lit candle so sweep ikov fits in 28 slots.
    if (!bowReady) {
        await openBankAt(s, SEERS_BANK, 'Seers bank');
        bowReady = IKOV_BOWS.some(id => held(s, id) + banked(s, id) > 0 || equipped(s, id));
        if (bowReady) {
            await s.bot.closeBank();
        } else {
            await depositPack(s, i => i.id === KNIFE || AXES.includes(i.id as any) || i.id === YEW_LOGS || i.id === UNSTRUNG_YEW_SHORTBOW || i.id === FLAX || i.id === BOW_STRING);
            await withdrawOneOf(s, AXES, 'axe');
            await withdrawOneOf(s, [KNIFE], 'knife');
            const bankBowStr = s.sdk.getState()?.bank?.items?.find((i: any) => i.id === BOW_STRING && i.count > 0);
            if (bankBowStr && held(s, BOW_STRING) === 0) {
                await s.bot.withdrawItem(bankBowStr, 1);
                await waitUntil(s, () => held(s, BOW_STRING) > 0, { timeoutTicks: 4 });
            }
            await s.bot.closeBank();

            while (fletchingLevel(s) < 65 && s.tick() < deadlineTick) {
                const flv = fletchingLevel(s);
                const spot = flv < 50 ? SEERS_WILLOWS : SEERS_MAPLES;
                const treeRe = flv < 50 ? /^willow$/i : /^maple tree$/i;
                const logId = flv < 50 ? WILLOW_LOGS : MAPLE_LOGS;
                const slot: 'a' | 'b' = flv < 40 || (flv >= 50 && flv < 55) ? 'a' : 'b';
                const batch = flv >= 63 ? 10 : 20;
                await chopUntilLogs(s, spot, treeRe, logId, batch, deadlineTick);
                await fletchAllLogs(s, logId, slot, deadlineTick);
            }
            if (fletchingLevel(s) < 65) throw Error(`fletching reached ${fletchingLevel(s)}, expected >= 65`);

            if (held(s, UNSTRUNG_YEW_SHORTBOW) === 0 && held(s, YEW_SHORTBOW) === 0) {
                await chopUntilLogs(s, SEERS_YEWS, /^yew$/i, YEW_LOGS, 1, deadlineTick);
                await clearDialog(s, deadlineTick);
                const knife = inv(s).find(i => i.id === KNIFE)!;
                const yew = inv(s).find(i => i.id === YEW_LOGS)!;
                const yewOpenTick = s.tick();
                const yewHadDlg = Boolean(s.sdk.getState()?.dialog?.isOpen);
                await s.direct({ type: 'useItemOnItem', sourceSlot: knife.slot, targetSlot: yew.slot, reason: 'SDK' });
                await waitUntil(
                    s,
                    () =>
                        Boolean(
                            (s.sdk.getState()?.dialog?.isOpen && (!yewHadDlg || s.tick() > yewOpenTick))
                            || (!s.sdk.getState()?.bank?.isOpen && s.sdk.getState()?.interface?.isOpen),
                        ),
                    { timeoutTicks: 6 },
                );
                await s.direct({ type: 'clickComponent', componentId: componentId('skill_multi2:make1_a'), reason: 'SDK' });
                await waitUntil(s, () => held(s, UNSTRUNG_YEW_SHORTBOW) > 0, { timeoutTicks: 8 });
            }

            if (held(s, BOW_STRING) === 0 && held(s, YEW_SHORTBOW) === 0) {
                if (held(s, FLAX) === 0) {
                    await walk(s, SEERS_FLAX, 'Seers flax');
                    for (let i = 0; i < 6 && held(s, FLAX) === 0; i++) {
                        const flaxLoc = (s.sdk.getState()?.nearbyLocs ?? [])
                            .filter((l: any) => /^flax$/i.test(l.name) && l.reachable !== false)
                            .sort((a: any, b: any) => a.distance - b.distance)[0];
                        if (flaxLoc) await s.bot.interactLoc(flaxLoc, 'Pick');
                        await waitUntil(s, () => held(s, FLAX) > 0, { timeoutTicks: 8 });
                    }
                    if (held(s, FLAX) === 0) throw Error('failed to pick flax at Seers');
                }
                await walk(s, SEERS_WHEEL_HOUSE, 'Seers spinning wheel');
                const wheel = s.sdk.findNearbyLoc(/^spinning wheel$/i);
                if (!wheel) throw Error('Seers spinning wheel not found');
                await s.bot.interactLoc(wheel, 'Spin');
                await waitUntil(s, () => !!s.sdk.getDialog()?.options?.some(o => o.componentId === 8875), { timeoutTicks: 8 });
                const makeX = s.sdk.getDialog()?.options?.find(o => o.componentId === 8875);
                if (!makeX) throw Error('Seers spinning wheel Make-X option not found');
                await s.sdk.sendClickDialog(makeX.index);
                const c = s.client as { isChatBackInputOpen?: () => boolean } | undefined;
                if (typeof c?.isChatBackInputOpen === 'function') {
                    await waitUntil(s, () => Boolean(c.isChatBackInputOpen?.()) || s.tick() >= deadlineTick, { timeoutTicks: 4 });
                }
                await s.sdk.sendCountDialog(1);
                await waitUntil(s, () => held(s, BOW_STRING) > 0, { timeoutTicks: 10 });
                if (held(s, BOW_STRING) === 0) throw Error('failed to spin bow string');
            }

            if (held(s, YEW_SHORTBOW) === 0) {
                await clearDialog(s);
                const u = inv(s).find(i => i.id === UNSTRUNG_YEW_SHORTBOW)!;
                const str = inv(s).find(i => i.id === BOW_STRING)!;
                await s.direct({ type: 'useItemOnItem', sourceSlot: u.slot, targetSlot: str.slot, reason: 'SDK' });
                await waitUntil(s, () => held(s, YEW_SHORTBOW) > 0, { timeoutTicks: 8 });
            }

            await openBankAt(s, SEERS_BANK, 'Seers bank deposit bow');
            await depositPack(s, () => false);
            await s.bot.closeBank();
        }
    }
    laws = await ensureLitCandle(s);
    while (laws < 2 && s.tick() < deadlineTick) {
        const rem = Math.max(250, deadlineTick - s.tick());
        const res = await runGenericCombatSession(s as any, {
            target: 'druid',
            cap: rem,
            maximum: 60,
            env: { RECONCILE_LOADOUT: '1', BANK_PACK: '1' },
            stop: () => held(s, LAW_RUNE) + banked(s, LAW_RUNE) >= 2,
        });
        await openBankAt(s, FALADOR_WEST_BANK, 'Falador west bank law rune check');
        await depositPack(s, () => false);
        laws = held(s, LAW_RUNE) + banked(s, LAW_RUNE);
        await s.bot.closeBank();
        if (!res.ok && res.kills === 0 && laws < 2) throw Error(`druid law rune gather failed: ${res.detail}`);
    }
    if (laws < 2) throw Error(`failed to gather 2 law runes for ikov (got ${laws})`);
}

if (import.meta.main) {
    const account = process.argv[2];
    const mode = process.argv[3];
    const capArg = process.argv.find(a => /^CAP=\d+$/.test(a));
    const cap = capArg ? Number(capArg.split('=')[1]) : mode === 'ikov' ? 30000 : 12000;
    if (!account || (mode !== 'sharks' && mode !== 'misc' && mode !== 'ikov')) {
        throw Error('Usage: bun scripts/route/frem-ikov-misc-prep.ts <account> <sharks|misc|ikov> [CAP=<ticks>]');
    }
    let s: Session | undefined;
    try {
        s = await openBot(account);
        const deadlineTick = s.tick() + cap;
        const lh = await leaveLighthouse(s);
        if (!lh.ok) throw Error(lh.detail ?? 'Lighthouse exit failed');
        if (mode === 'sharks') await prepSharks(s, deadlineTick);
        else if (mode === 'misc') await prepMisc(s, deadlineTick);
        else await prepIkov(s, deadlineTick);
        await finish([s], true, `frem-ikov-misc-prep ${mode} ok`);
    } catch (e) {
        if (s) await settle([s], false, String(e));
        else console.error(String(e));
        process.exitCode = 1;
    }
}

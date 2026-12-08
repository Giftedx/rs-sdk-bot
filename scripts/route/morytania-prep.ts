// Prepare Morytania chain quest inputs not stocked by shops: 1x Silver sickle (2961, Nature Spirit) crafted
// at Al Kharid (Dommik's sickle mould + mined silver ore -> bar -> silver sickle) and 30x Steel nails (1539,
// In Search of the Myreque) smithed in bounded <=16-nail trips via scripts/route/steel-nails.ts.
// Usage: bun scripts/route/morytania-prep.ts <account>
import { ensureBankOpen } from '../../packages/core/src/bank-trip';
import { openBot, settle } from '../../packages/core/src/bot';
import { depositPack } from '../../packages/core/src/deposit';
import type { Session } from '../../packages/core/src/inprocess';
import { componentId } from '../../packages/core/src/logout';
import { waitTicks, waitUntil } from '../../packages/core/src/ticks';
import { sharkSpot } from '../../packages/workers/src/gather/fishing';
import { runGenericCombatSession } from '../../packages/workers/src/combat/melee-gather';
import { leaveMorytania } from '../../packages/workers/src/quest/sweep-travel';
import { FALADOR_WEST_BANK, PICKAXES, smelt, walk } from './smith-unlock';
import { STEEL_NAILS, steelNails } from './steel-nails';

const COINS = 995;
const SILVER_ORE = 442;
const SILVER_BAR = 2355;
const SILVER_SICKLE = 2961;
const SICKLE_MOULD = 2976;
const TARGET_NAILS = 30;
const NAILS_PER_TRIP = 16;

const AL_KHARID_BANK = { x: 3269, z: 3167, level: 0 };
const VARROCK_EAST_BANK = { x: 3253, z: 3420, level: 0 };
const AUBURY_SHOP = { x: 3253, z: 3402, level: 0 };
const CATHERBY_BANK = { x: 2809, z: 3441, level: 0 };
const CATHERBY_SHARKS = { x: 2837, z: 3431, level: 0 };
const CATHERBY_RANGE = { x: 2816, z: 3443, level: 0 };
const HARPOON = 311;
const RAW_SHARK = 383;
const COOKED_SHARK = 385;
const HIGH_MEAL_IDS = [385, 373, 379, 365];
const TARGET_SHARKS = 16;
const DEATH_RUNE = 560;
const TARGET_DEATH_RUNES = 70;
const EDGEVILLE_BANK = { x: 3094, z: 3491, level: 0 };
const GRIMY_TARROMIN = 203;
const CLEAN_TARROMIN = 253;
const TARGET_TARROMIN = 2;
const AL_KHARID_FURNACE_STAND = { x: 3274, z: 3186, level: 0 };
const AL_KHARID_MINE = { x: 3294, z: 3300, level: 0 };
const DOMMIK_STAND = { x: 3322, z: 3194, level: 0 };
const SILVER_ROCK_IDS = new Set([2100, 2101]);

const held = (s: Session, id: number) => s.sdk.getInventory().filter(i => i.id === id).reduce((n, i) => n + i.count, 0);
const bankCount = (s: Session, id: number) => (s.sdk.getState()?.bank?.items ?? []).filter(i => i.id === id).reduce((n, i) => n + i.count, 0);

async function mineOneSilver(s: Session): Promise<void> {
    await walk(s, AL_KHARID_MINE, 'Al Kharid silver mine');
    for (let tries = 0; tries < 24 && held(s, SILVER_ORE) === 0; tries++) {
        const dlg = s.sdk.getDialog();
        if (dlg?.isOpen && !dlg.isWaiting) await s.sdk.sendClickDialog(0).catch(() => undefined);
        const rock = s.sdk.getState()?.nearbyLocs
            ?.filter(l => SILVER_ROCK_IDS.has(l.id) && Math.abs(l.x - AL_KHARID_MINE.x) <= 8 && Math.abs(l.z - AL_KHARID_MINE.z) <= 8)
            .sort((a, b) => a.distance - b.distance)[0];
        if (!rock) { await waitTicks(s, 3); continue; }
        const r = await s.sdk.sendInteractLoc(rock.x, rock.z, rock.id, 1);
        if (r.success) await waitUntil(s, () => held(s, SILVER_ORE) > 0, { timeoutTicks: 10 });
        else await waitTicks(s, 2);
    }
    if (held(s, SILVER_ORE) === 0) throw Error('failed to mine silver ore');
}

async function ensureSilverSickle(s: Session): Promise<boolean> {
    await walk(s, AL_KHARID_BANK, 'Al Kharid bank');
    if (!(await ensureBankOpen(s as any, { targetBank: AL_KHARID_BANK, boundsRadius: 4 })).ok) {
        throw Error('Al Kharid bank did not open');
    }
    if (bankCount(s, SILVER_SICKLE) > 0 || held(s, SILVER_SICKLE) > 0) {
        await depositPack(s);
        await s.bot.closeBank();
        return false;
    }
    await depositPack(s);
    const needMould = bankCount(s, SICKLE_MOULD) === 0 && held(s, SICKLE_MOULD) === 0;
    const haveBar = bankCount(s, SILVER_BAR) > 0;
    const haveOre = bankCount(s, SILVER_ORE) > 0;
    if (needMould) {
        const coinRow = s.sdk.getState()?.bank?.items.find(i => i.id === COINS);
        if (!coinRow || coinRow.count < 50) throw Error('insufficient coins for sickle mould');
        if (!(await s.bot.withdrawItem(coinRow, 50)).success) throw Error('coins withdraw refused');
        await waitUntil(s, () => held(s, COINS) > 0, { timeoutTicks: 4 });
    } else {
        const mouldRow = s.sdk.getState()?.bank?.items.find(i => i.id === SICKLE_MOULD);
        if (mouldRow && !(await s.bot.withdrawItem(mouldRow, 1)).success) throw Error('mould withdraw refused');
    }
    if (haveBar) {
        const row = s.sdk.getState()?.bank?.items.find(i => i.id === SILVER_BAR)!;
        await s.bot.withdrawItem(row, 1);
    } else if (haveOre) {
        const row = s.sdk.getState()?.bank?.items.find(i => i.id === SILVER_ORE)!;
        await s.bot.withdrawItem(row, 1);
    } else if (!s.sdk.getEquipment().some(e => PICKAXES.includes(e.id))) {
        const row = s.sdk.getState()?.bank?.items.find(i => PICKAXES.includes(i.id));
        if (!row) throw Error('no pickaxe in the bank');
        if (!(await s.bot.withdrawItem(row, 1)).success) throw Error('pickaxe withdraw refused');
        await waitUntil(s, () => PICKAXES.some(id => held(s, id) > 0), { timeoutTicks: 4 });
    }
    await s.bot.closeBank();

    if (held(s, SICKLE_MOULD) === 0) {
        await walk(s, DOMMIK_STAND, 'Dommik crafting store');
        for (let t = 0; t < 4 && !s.sdk.getState()?.shop?.isOpen; t++) {
            await s.bot.openShop(/^dommik$/i);
            await waitUntil(s, () => !!s.sdk.getState()?.shop?.isOpen, { timeoutTicks: 6 });
        }
        if (!s.sdk.getState()?.shop?.isOpen) throw Error('Dommik shop did not open');
        const b = await s.bot.buyFromShop(/^sickle mould$/i, 1);
        if (!b.success) throw Error(`sickle mould buy refused: ${b.message}`);
        await waitUntil(s, () => held(s, SICKLE_MOULD) > 0, { timeoutTicks: 6 });
        await s.bot.closeInterface();
    }
    if (held(s, SILVER_BAR) === 0 && held(s, SILVER_ORE) === 0) await mineOneSilver(s);

    await walk(s, AL_KHARID_FURNACE_STAND, 'Al Kharid furnace');
    if (held(s, SILVER_BAR) === 0) await smelt(s, 'silver', SILVER_ORE, 1, SILVER_BAR);
    if (held(s, SILVER_BAR) === 0) throw Error('failed to smelt silver bar');

    const makeSickleBtn = componentId('skill_multi3:make1_c');
    for (let t = 0; t < 5 && held(s, SILVER_SICKLE) === 0; t++) {
        const furnace = s.sdk.findNearbyLoc(/^furnace$/i, { withOption: /smelt/i });
        const bar = s.sdk.getInventory().find(i => i.id === SILVER_BAR);
        if (!furnace || !bar) throw Error('missing furnace or silver bar');
        await s.sdk.sendUseItemOnLoc(bar.slot, furnace.x, furnace.z, furnace.id);
        await waitUntil(s, () => !!s.sdk.getDialog()?.isOpen, { timeoutTicks: 6 });
        if (s.sdk.getDialog()?.isOpen) {
            await s.sdk.sendClickComponent(makeSickleBtn);
            await waitUntil(s, () => held(s, SILVER_SICKLE) > 0, { timeoutTicks: 8 });
        }
    }
    if (held(s, SILVER_SICKLE) === 0) throw Error('failed to craft silver sickle');

    await walk(s, AL_KHARID_BANK, 'Al Kharid bank deposit');
    if (!(await ensureBankOpen(s as any, { targetBank: AL_KHARID_BANK, boundsRadius: 4 })).ok) {
        throw Error('Al Kharid bank did not open for deposit');
    }
    await depositPack(s);
    await s.bot.closeBank();
    return true;
}

async function ensureSteelNails(s: Session): Promise<{ nails: number; tarrominReady: boolean }> {
    await walk(s, FALADOR_WEST_BANK, 'Falador bank nails check');
    if (!(await ensureBankOpen(s as any, { targetBank: FALADOR_WEST_BANK, boundsRadius: 4 })).ok) {
        throw Error('Falador bank did not open');
    }
    await depositPack(s, i => i.id === STEEL_NAILS);
    let tarrominReady = await ensureCleanTarrominAtOpenBank(s, FALADOR_WEST_BANK);
    const bankedNails = bankCount(s, STEEL_NAILS);
    if (bankedNails > 0 && held(s, STEEL_NAILS) < TARGET_NAILS) {
        const row = s.sdk.getState()?.bank?.items.find(i => i.id === STEEL_NAILS);
        if (row) {
            const take = Math.min(bankedNails, TARGET_NAILS - held(s, STEEL_NAILS));
            await s.bot.withdrawItem(row, take);
            await waitUntil(s, () => held(s, STEEL_NAILS) >= take, { timeoutTicks: 4 });
        }
    }
    await s.bot.closeBank();
    for (let round = 0; round < 3 && held(s, STEEL_NAILS) < TARGET_NAILS; round++) {
        const batch = held(s, STEEL_NAILS) > 0 ? 14 : NAILS_PER_TRIP;
        const goal = Math.min(TARGET_NAILS, held(s, STEEL_NAILS) + batch);
        await steelNails(s, goal);
    }
    if (held(s, STEEL_NAILS) < TARGET_NAILS) throw Error(`steel nails short: ${held(s, STEEL_NAILS)} < ${TARGET_NAILS}`);
    const needBankDepositHere = (s.sdk.getSkill('Magic')?.baseLevel ?? 1) < 59
        && ((s.sdk.getSkill('Fishing')?.baseLevel ?? 1) < 76 || (s.sdk.getSkill('Cooking')?.baseLevel ?? 1) < 80);
    if (needBankDepositHere) {
        await walk(s, FALADOR_WEST_BANK, 'Falador bank deposit nails');
        if (!(await ensureBankOpen(s as any, { targetBank: FALADOR_WEST_BANK, boundsRadius: 4 })).ok) {
            throw Error('Falador bank did not open after nails');
        }
        await depositPack(s);
        if (!tarrominReady) tarrominReady = await ensureCleanTarrominAtOpenBank(s, FALADOR_WEST_BANK);
        await s.bot.closeBank();
    }
    return { nails: held(s, STEEL_NAILS), tarrominReady };
}

async function ensureDeathRunes(s: Session): Promise<void> {
    if ((s.sdk.getSkill('Magic')?.baseLevel ?? 1) < 59) return;
    await walk(s, VARROCK_EAST_BANK, 'Varrock east bank death rune check');
    if (!(await ensureBankOpen(s as any, { targetBank: VARROCK_EAST_BANK, boundsRadius: 4 })).ok) {
        throw Error('Varrock east bank did not open for death runes');
    }
    await depositPack(s);
    const have = bankCount(s, DEATH_RUNE);
    const coins = bankCount(s, COINS);
    const need = Math.max(0, TARGET_DEATH_RUNES - have);
    const spareCoins = Math.max(0, coins - 8500);
    const buyQty = Math.min(need, Math.floor(spareCoins / 200));
    if (need === 0 || have + buyQty < 60 || buyQty <= 0) {
        await s.bot.closeBank();
        return;
    }
    const coinRow = s.sdk.getState()?.bank?.items.find(i => i.id === COINS);
    if (!coinRow || !(await s.bot.withdrawItem(coinRow, buyQty * 200)).success) {
        await s.bot.closeBank();
        return;
    }
    await waitUntil(s, () => held(s, COINS) > 0, { timeoutTicks: 4 });
    await s.bot.closeBank();
    await walk(s, AUBURY_SHOP, 'Aubury rune shop');
    for (let t = 0; t < 4 && !s.sdk.getState()?.shop?.isOpen; t++) {
        await s.bot.openShop(/^aubury$/i);
        await waitUntil(s, () => !!s.sdk.getState()?.shop?.isOpen, { timeoutTicks: 6 });
    }
    if (s.sdk.getState()?.shop?.isOpen) {
        await s.bot.buyFromShop(/^death rune$/i, buyQty);
        await waitUntil(s, () => held(s, DEATH_RUNE) > 0, { timeoutTicks: 6 });
        await s.bot.closeInterface();
    }
    await walk(s, VARROCK_EAST_BANK, 'Varrock east bank deposit death runes');
    if ((await ensureBankOpen(s as any, { targetBank: VARROCK_EAST_BANK, boundsRadius: 4 })).ok) {
        await depositPack(s);
        await s.bot.closeBank();
    }
}

async function ensureCleanTarrominAtOpenBank(
    s: Session,
    bankTile: { x: number; z: number; level: number },
): Promise<boolean> {
    const clean = bankCount(s, CLEAN_TARROMIN);
    if (clean >= TARGET_TARROMIN) return true;
    const dirty = bankCount(s, GRIMY_TARROMIN);
    if (dirty <= 0 || (s.sdk.getSkill('Herblore')?.baseLevel ?? 1) < 11) return false;
    const take = Math.min(TARGET_TARROMIN - clean, dirty);
    const row = s.sdk.getState()?.bank?.items.find(i => i.id === GRIMY_TARROMIN && i.count > 0);
    if (!row) return false;
    if (!(await s.bot.withdrawItem(row, take)).success) throw Error('tarromin withdraw refused');
    if (!(await waitUntil(s, () => held(s, GRIMY_TARROMIN) >= take, { timeoutTicks: 6 }))) {
        throw Error('tarromin withdraw unobserved');
    }
    await s.bot.closeBank();
    await waitUntil(s, () => !s.sdk.getState()?.bank?.isOpen, { timeoutTicks: 5 });
    for (let i = 0; i < take; i++) {
        const item = s.sdk.getInventory().find(it => it.id === GRIMY_TARROMIN);
        if (!item) break;
        const before = held(s, CLEAN_TARROMIN);
        await s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: 1, reason: 'SDK' });
        await waitUntil(s, () => held(s, CLEAN_TARROMIN) > before, { timeoutTicks: 5 });
    }
    if (!(await ensureBankOpen(s as any, { targetBank: bankTile, boundsRadius: 4 })).ok) {
        throw Error('bank did not reopen after cleaning tarromin');
    }
    await depositPack(s);
    return bankCount(s, CLEAN_TARROMIN) >= TARGET_TARROMIN;
}

async function ensureTarromin(s: Session, alreadyReady: boolean): Promise<void> {
    if (alreadyReady) return;
    await walk(s, EDGEVILLE_BANK, 'Edgeville bank tarromin check');
    if (!(await ensureBankOpen(s as any, { targetBank: EDGEVILLE_BANK, boundsRadius: 4 })).ok) {
        throw Error('Edgeville bank did not open for tarromin check');
    }
    await depositPack(s);
    let ready = await ensureCleanTarrominAtOpenBank(s, EDGEVILLE_BANK);
    let bankedTarromin = bankCount(s, CLEAN_TARROMIN) + bankCount(s, GRIMY_TARROMIN);
    await s.bot.closeBank();
    if (ready) return;

    const deadlineTick = s.tick() + 1800;
    while (!ready && s.tick() < deadlineTick) {
        const rem = Math.max(250, deadlineTick - s.tick());
        const baseTarromin = bankedTarromin;
        const res = await runGenericCombatSession(s as any, {
            target: 'edgeville_druid',
            cap: rem,
            maximum: 80,
            env: { ALLOW_WILDERNESS: '1', RECONCILE_LOADOUT: '1', BANK_PACK: '1' },
            stop: () => baseTarromin + held(s, CLEAN_TARROMIN) + held(s, GRIMY_TARROMIN) >= TARGET_TARROMIN,
        });
        await walk(s, EDGEVILLE_BANK, 'Edgeville bank deposit tarromin');
        if (!(await ensureBankOpen(s as any, { targetBank: EDGEVILLE_BANK, boundsRadius: 4 })).ok) {
            throw Error('Edgeville bank did not open after tarromin druids');
        }
        await depositPack(s);
        ready = await ensureCleanTarrominAtOpenBank(s, EDGEVILLE_BANK);
        bankedTarromin = bankCount(s, CLEAN_TARROMIN) + bankCount(s, GRIMY_TARROMIN);
        await s.bot.closeBank();
        if (!res.ok && res.kills === 0 && !ready) {
            throw Error(`tarromin druid gather failed: ${res.detail}`);
        }
    }
    if (!ready) throw Error(`tarromin short after fallback (${bankedTarromin} < ${TARGET_TARROMIN})`);
}

async function ensureSharks(s: Session): Promise<boolean> {
    if ((s.sdk.getSkill('Fishing')?.baseLevel ?? 1) < 76 || (s.sdk.getSkill('Cooking')?.baseLevel ?? 1) < 80) return false;
    await walk(s, CATHERBY_BANK, 'Catherby bank sharks check');
    if (!(await ensureBankOpen(s as any, { targetBank: CATHERBY_BANK, boundsRadius: 4 })).ok) {
        throw Error('Catherby bank did not open for sharks');
    }
    await depositPack(s);
    let tarrominReady = await ensureCleanTarrominAtOpenBank(s, CATHERBY_BANK);
    const highMeals = HIGH_MEAL_IDS.reduce((n, id) => n + bankCount(s, id), 0);
    if (highMeals >= TARGET_SHARKS) {
        await s.bot.closeBank();
        return tarrominReady;
    }
    const need = Math.min(26, TARGET_SHARKS - highMeals + 2);
    const rawRow = s.sdk.getState()?.bank?.items.find(i => i.id === RAW_SHARK && i.count > 0);
    if (rawRow) {
        await s.bot.withdrawItem(rawRow, Math.min(rawRow.count, need));
        await waitUntil(s, () => held(s, RAW_SHARK) > 0, { timeoutTicks: 4 });
    }
    if (held(s, RAW_SHARK) < need && held(s, HARPOON) === 0) {
        const harpoonRow = s.sdk.getState()?.bank?.items.find(i => i.id === HARPOON && i.count > 0);
        if (!harpoonRow) {
            await s.bot.closeBank();
            return tarrominReady;
        }
        if (!(await s.bot.withdrawItem(harpoonRow, 1)).success) throw Error('harpoon withdraw refused');
        await waitUntil(s, () => held(s, HARPOON) > 0, { timeoutTicks: 4 });
    }
    await s.bot.closeBank();

    if (held(s, RAW_SHARK) < need) {
        await walk(s, CATHERBY_SHARKS, 'Catherby shark spots');
        const fishDeadline = s.tick() + 1200;
        let activeSpot: { index: number; x: number; z: number } | null = null;
        while (held(s, RAW_SHARK) < need && s.tick() < fishDeadline) {
            const dlg = s.sdk.getDialog();
            if (dlg?.isOpen && !dlg.isWaiting) await s.sdk.sendClickDialog(0).catch(() => undefined);
            const npcs = s.sdk.getState()?.nearbyNpcs ?? [];
            const stillSame = activeSpot && npcs.some(n => n.index === activeSpot!.index && n.x === activeSpot!.x && n.z === activeSpot!.z && sharkSpot(n));
            if (!stillSame) {
                const spot = npcs.filter(n => sharkSpot(n) && n.reachable !== false).sort((a, b) => a.distance - b.distance)[0]
                    ?? npcs.filter(sharkSpot).sort((a, b) => a.distance - b.distance)[0];
                if (!spot) { await waitTicks(s, 2); continue; }
                activeSpot = { index: spot.index, x: spot.x, z: spot.z };
                await s.sdk.sendInteractNpc(spot.index, 3);
                await waitTicks(s, 3);
            } else {
                await waitTicks(s, 2);
            }
        }
    }

    if (held(s, RAW_SHARK) > 0) {
        await walk(s, CATHERBY_RANGE, 'Catherby cooking range');
        let progress = s.tick();
        let last = held(s, RAW_SHARK);
        while (held(s, RAW_SHARK) > 0 && s.tick() - progress < 40) {
            const st = s.sdk.getState();
            const range = st?.nearbyLocs.find(l => /^(range|cooking range)$/i.test(l.name) && l.x === 2817 && (l.z === 3443 || l.z === 3444))
                ?? st?.nearbyLocs.find(l => /^(range|cooking range)$/i.test(l.name) && Math.max(Math.abs(l.x - 2816), Math.abs(l.z - 3443)) <= 2);
            if (!range) break;
            const raw = s.sdk.getInventory().find(i => i.id === RAW_SHARK);
            if (!raw) break;
            await s.sdk.sendUseItemOnLoc(raw.slot, range.x, range.z, range.id);
            await waitUntil(s, () => held(s, RAW_SHARK) < last, { timeoutTicks: 10 });
            if (held(s, RAW_SHARK) < last) {
                last = held(s, RAW_SHARK);
                progress = s.tick();
            }
        }
    }

    await walk(s, CATHERBY_BANK, 'Catherby bank deposit sharks');
    let bankedMeals = 0;
    let tarrominAfter = false;
    if ((await ensureBankOpen(s as any, { targetBank: CATHERBY_BANK, boundsRadius: 4 })).ok) {
        await depositPack(s);
        bankedMeals = HIGH_MEAL_IDS.reduce((n, id) => n + bankCount(s, id), 0);
        tarrominAfter = await ensureCleanTarrominAtOpenBank(s, CATHERBY_BANK);
        await s.bot.closeBank();
    }
    if (bankedMeals === 0) throw Error('failed to cook sharks for hauntedmine');
    return tarrominAfter;
}

export async function morytaniaPrep(s: Session) {
    const start = s.tick();
    const craftedSickle = await ensureSilverSickle(s);
    const { nails, tarrominReady: nailsTarromin } = await ensureSteelNails(s);
    await ensureDeathRunes(s);
    const sharkTarromin = await ensureSharks(s);
    await ensureTarromin(s, nailsTarromin || sharkTarromin);
    return { craftedSickle, nails, ticks: s.tick() - start };
}

export async function morytaniaExit(s: Session) {
    const start = s.tick();
    const left = await leaveMorytania(s);
    if (!left.ok) throw Error(left.detail ?? 'leaveMorytania failed');
    await walk(s, VARROCK_EAST_BANK, 'Varrock east bank');
    if (!(await ensureBankOpen(s as any, { targetBank: VARROCK_EAST_BANK, boundsRadius: 4 })).ok) {
        throw Error('Varrock east bank did not open');
    }
    await depositPack(s);
    await s.bot.closeBank();
    return { exited: true, ticks: s.tick() - start };
}

if (import.meta.main) {
    const [name, mode] = process.argv.slice(2);
    if (!name) {
        console.error('RESULT fail morytania-prep usage: morytania-prep <account> [exit]');
        process.exit(1);
    }
    const s = await openBot(name);
    try {
        const receipt = mode === 'exit' ? await morytaniaExit(s) : await morytaniaPrep(s);
        const label = mode === 'exit' ? 'morytania-exit' : 'morytania-prep';
        const ok = await settle([s], true, `${label} ${JSON.stringify(receipt)}`);
        console.log(`RESULT ${ok ? 'ok' : 'fail'} ${label} ${JSON.stringify(receipt)}`);
        if (!ok) process.exitCode = 1;
    } catch (err) {
        await settle([s], false, String(err));
        console.error(`RESULT fail ${mode === 'exit' ? 'morytania-exit' : 'morytania-prep'} ${String(err)}`);
        process.exitCode = 1;
    }
}

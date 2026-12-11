// Steel nails for Dragon Slayer (planner row dragon-slayer setup). No shop sells them to a strict account and no spawn
// holds them: hosted run 47510446815 stopped "quest-sweep dragon missing 1539:12 (unsold; others in shops)". Lady
// Lumbridge's ship takes 4 nails a plank and 3 planks (lady_lumbridge.rs2:67), and an anvil makes 2 nails from a steel
// bar (smithing.dbrow [nails] product_amount 2, Smithing 34). The account mines iron ore and coal in the dwarven mine
// under Falador, smelts steel bars at the Falador furnace (coal used on a furnace makes a steel bar,
// smelting.rs2:103, Smithing 30) and smiths the nails on Doric's anvil (2950,3451; Doric's Quest is complete). The nails
// stay in the pack for the quest sweep. Run after knights-sword: Smithing 82.
// Usage: bun scripts/route/steel-nails.ts <account> [nails=12]
import { OVERWORLD_BANKS, ensureBankOpen, findNearestBank } from '../../packages/core/src/bank-trip';
import { accountOf, openBot, settle } from '../../packages/core/src/bot';
import { depositPack } from '../../packages/core/src/deposit';
import type { Session } from '../../packages/core/src/inprocess';
import { waitTicks, waitUntil } from '../../packages/core/src/ticks';
import { smithRecipe } from '../../packages/workers/src/bank-artisan/recipes';
import { SMITHING_INTERFACE, HAMMER, smithBatchClickOption } from '../../packages/workers/src/bank-artisan/smithing';
import { nearestBanks } from '../../packages/workers/src/quest/sweep-plan';
import { leaveLighthouse, leaveTrollStronghold } from '../../packages/workers/src/quest/sweep-travel';
import { FALADOR_FURNACE_STAND, FALADOR_WEST_BANK, IRON_ORE, KNIFE, NORMAL_LOG, PICKAXES, mine, smelt, walk } from './smith-unlock';

export const COAL = 453, STEEL_BAR = 2353, STEEL_NAILS = 1539;
const COINS = 995, IRON_PLATEBODY = 1115;
export const DORIC_ANVIL = { id: 2782, x: 2950, z: 3451 };
export const DORIC_ANVIL_STAND = { x: 2951, z: 3451, level: 0 };
const FALADOR_GENERAL_STORE = { x: 2956, z: 3387, level: 0 };
const COIN_TOPUP_THRESHOLD = 6_500;
const MIN_BANK_PLATES_KEEP = 10;
// The dwarven mine under Falador: five iron rocks (3036-3045, 9769-9777) beside eleven coal rocks outside the Mining
// Guild (Mining 60; the account has 56). The gather takes the six rocks nearest the place it starts, so it starts at an
// iron rock there. The two coal rocks west of Falador gave 4 coal and the gather then walked off to a rock with no route
// (hosted run 47512202808). Coal rocks grow back, so a short gather tries again from the same place.
export const DWARVEN_MINE_IRON = { x: 3044, z: 9769, level: 0 };
const MINE_ROUNDS = 4;
const NAILS = smithRecipe(STEEL_NAILS);
// Steel bars for a nail count: the anvil makes NAILS.amount (2) a bar.
export const steelBarsFor = (nails: number, held = 0) => Math.max(0, Math.ceil((nails - held) / NAILS.amount));

/** Chooses the nearest bank first when starting far from Falador so banked nails avoid a cross-map walk. */
export function pickInitialBank(
    pos: { x: number; z: number; level: number } | undefined,
    banks?: readonly { x: number; z: number; level: number }[],
): { x: number; z: number; level: number } {
    if (!pos) return FALADOR_WEST_BANK;
    if (pos.level === 0 && Math.max(Math.abs(pos.x - FALADOR_WEST_BANK.x), Math.abs(pos.z - FALADOR_WEST_BANK.z)) <= 80) {
        return FALADOR_WEST_BANK;
    }
    const candidates = banks ?? OVERWORLD_BANKS.map(b => b.coord);
    const first = candidates.length > 0 ? candidates[0] : (banks === undefined ? findNearestBank(pos).coord : FALADOR_WEST_BANK);
    if (!first) return FALADOR_WEST_BANK;
    if (first.level === 0 && Math.max(Math.abs(first.x - FALADOR_WEST_BANK.x), Math.abs(first.z - FALADOR_WEST_BANK.z)) <= 20) {
        return FALADOR_WEST_BANK;
    }
    return { x: first.x, z: first.z, level: first.level };
}

const held = (s: Session, id: number) => s.sdk.getInventory().filter(i => i.id === id).reduce((n, i) => n + i.count, 0);
const bankCount = (s: Session, id: number) =>
    (s.sdk.getState()?.bank?.items ?? []).filter(i => i.id === id).reduce((n, i) => n + i.count, 0);

async function openFaladorGeneralStore(s: Session) {
    for (let i = 0; i < 6 && !s.sdk.getState()?.shop?.isOpen; i++) {
        const npc = s.sdk.findNearbyNpc(/^shop (keeper|assistant)$/i);
        if (npc) {
            const op = npc.optionsWithIndex?.find(o => /trade/i.test(o.text))?.opIndex ?? 3;
            await s.sdk.sendInteractNpc(npc.index, op);
            if (await waitUntil(s, () => !!s.sdk.getState()?.shop?.isOpen, { timeoutTicks: 8 })) break;
        }
        const sh = await s.bot.openShop(/^shop (keeper|assistant)$/i);
        if (sh.success || s.sdk.getState()?.shop?.isOpen) break;
        await waitTicks(s, 1);
    }
    if (!s.sdk.getState()?.shop?.isOpen) throw Error('Falador General Store did not open');
}

async function topUpCoinsFromBankPlates(s: Session) {
    for (let trip = 0; trip < 4; trip++) {
        const totalCoins = held(s, COINS) + bankCount(s, COINS);
        const bankPlates = bankCount(s, IRON_PLATEBODY);
        if (totalCoins >= COIN_TOPUP_THRESHOLD || bankPlates < MIN_BANK_PLATES_KEEP * 2) return;
        const freeSlots = 28 - s.sdk.getInventory().length;
        const sellCount = Math.min(freeSlots, bankPlates - MIN_BANK_PLATES_KEEP);
        if (sellCount <= 0) return;
        const plateRow = s.sdk.getState()?.bank?.items.find(i => i.id === IRON_PLATEBODY && i.count > 0);
        if (!plateRow) return;
        if (!(await s.bot.withdrawItem(plateRow, sellCount)).success) throw Error('iron platebody withdraw refused');
        await waitUntil(s, () => held(s, IRON_PLATEBODY) > 0, { timeoutTicks: 4 });
        await s.bot.closeBank();

        await walk(s, FALADOR_GENERAL_STORE, 'Falador general store');
        await openFaladorGeneralStore(s);
        const plate = s.sdk.getInventory().find(i => i.id === IRON_PLATEBODY);
        if (plate) await s.bot.sellToShop(plate, held(s, IRON_PLATEBODY));
        await s.bot.closeInterface();

        await walk(s, FALADOR_WEST_BANK, 'Falador bank');
        if (!(await ensureBankOpen(s as any, { targetBank: FALADOR_WEST_BANK, boundsRadius: 4 })).ok) {
            throw Error('Falador bank did not reopen after platebody sale');
        }
        await depositPack(s, i => i.id === STEEL_NAILS || i.id === STEEL_BAR || i.id === KNIFE || i.id === NORMAL_LOG);
    }
}

async function withdraw(s: Session, id: number, what: string) {
    if (held(s, id) > 0 || s.sdk.getEquipment().some(e => e.id === id)) return;
    const row = s.sdk.getState()?.bank?.items.find(i => i.id === id);
    if (!row) throw Error(`no ${what} in the bank`);
    if (!(await s.bot.withdrawItem(row, 1)).success) throw Error(`${what} withdraw refused`);
    await waitUntil(s, () => held(s, id) > 0, { timeoutTicks: 4 });
}

// The anvil smiths an item every 3 ticks inside one Make 5 or Make 10 click (smithing.rs2 smithing_anvil: p_delay(1),
// the bar goes, p_delay(2)), and the player stays delayed for those 3 ticks after the last bar. A use-on-anvil sent
// inside that delay is dropped: one bar a click lost a 12-tick window wait on every second bar (route run
// 47649465693, 13-dragon-slayer-nails idle 13 ticks in every 16). So the worker sends one batch click
// (smithBatchClickOption) and waits out the delay before it opens the anvil again.
const SMITH_ITEM_TICKS = 3;
async function smithNails(s: Session, bars: number): Promise<number> {
    const start = held(s, STEEL_NAILS);
    const open = () => !!s.sdk.getState()?.interface?.isOpen && s.sdk.getState()!.interface.interfaceId === SMITHING_INTERFACE;
    let idle = 0;
    for (let tries = 0; tries < bars * 3 + 6 && held(s, STEEL_BAR) > 0 && held(s, STEEL_NAILS) - start < bars * NAILS.amount; tries++) {
        if (!open()) {
            const bar = s.sdk.getInventory().find(i => i.id === STEEL_BAR)!;
            const anvil = s.sdk.findNearbyLoc(/^anvil$/i) ?? DORIC_ANVIL;
            const r = await s.sdk.sendUseItemOnLoc(bar.slot, anvil.x, anvil.z, anvil.id);
            if (!r.success) throw Error(`anvil use refused: ${r.message}`);
            if (!(await waitUntil(s, open, { timeoutTicks: 12 }))) {
                if (++idle >= 3) throw Error('the smithing window did not open in 3 tries');
                continue;
            }
        }
        const before = held(s, STEEL_BAR);
        const left = bars - Math.floor((held(s, STEEL_NAILS) - start) / NAILS.amount);
        const click = smithBatchClickOption(left, before);
        await s.sdk.sendClickComponentWithOption(NAILS.component, click.option, NAILS.slot);
        const goal = before - click.count;
        const used = await waitUntil(s, () => held(s, STEEL_BAR) < before, { timeoutTicks: 8 });
        if (used) {
            await waitUntil(s, () => held(s, STEEL_BAR) <= goal, { timeoutTicks: SMITH_ITEM_TICKS * click.count + 4 });
            await waitTicks(s, SMITH_ITEM_TICKS);
        }
        idle = used ? 0 : idle + 1;
        console.log(`STEEL_NAILS_SMITH ${JSON.stringify({ tries, option: click.option, used, bars: held(s, STEEL_BAR), nails: held(s, STEEL_NAILS) })}`);
        if (idle >= 3) throw Error('3 nail clicks used no bar');
    }
    return held(s, STEEL_NAILS) - start;
}

export async function steelNails(s: Session, nails = 12) {
    const start = s.tick();
    let bars = steelBarsFor(nails, held(s, STEEL_NAILS));
    if (bars === 0) return { nails: held(s, STEEL_NAILS), bars: 0, ticks: 0 };
    const exit = await leaveTrollStronghold(s);
    if (!exit.ok) throw Error(exit.detail ?? 'Troll Stronghold exit failed');
    const lh = await leaveLighthouse(s);
    if (!lh.ok) throw Error(lh.detail ?? 'Lighthouse exit failed');
    const prepBank = async () => {
        await depositPack(s, i => i.id === STEEL_NAILS || i.id === STEEL_BAR || i.id === KNIFE || i.id === NORMAL_LOG);
        if (held(s, NORMAL_LOG) > 1) {
            const extra = s.sdk.getInventory().find(i => i.id === NORMAL_LOG);
            if (extra) await s.bot.depositItem(extra, held(s, NORMAL_LOG) - 1);
        }
    };
    const withdrawBankedNails = async () => {
        const bankNailsRow = s.sdk.getState()?.bank?.items.find(i => i.id === STEEL_NAILS && i.count > 0);
        if (bankNailsRow && held(s, STEEL_NAILS) < nails) {
            const want = Math.min(nails - held(s, STEEL_NAILS), bankNailsRow.count);
            const goalNails = held(s, STEEL_NAILS) + want;
            if (want > 0) {
                await s.bot.withdrawItem(bankNailsRow, want);
                await waitUntil(s, () => held(s, STEEL_NAILS) >= goalNails, { timeoutTicks: 4 });
            }
        }
    };
    const p = s.sdk.getState()?.player;
    const firstBank = pickInitialBank(
        p ? { x: p.worldX, z: p.worldZ, level: p.level } : undefined,
        p ? nearestBanks({ x: p.worldX, z: p.worldZ, level: p.level }, accountOf(s)) : [],
    );
    const isFalador = firstBank.level === FALADOR_WEST_BANK.level
        && firstBank.x === FALADOR_WEST_BANK.x
        && firstBank.z === FALADOR_WEST_BANK.z;
    if (!isFalador) {
        await walk(s, firstBank, 'nearest bank');
        if ((await ensureBankOpen(s as any, { targetBank: firstBank, boundsRadius: 6 })).ok) {
            await prepBank();
            await withdrawBankedNails();
            bars = steelBarsFor(nails, held(s, STEEL_NAILS));
            await s.bot.closeBank();
            if (bars === 0) {
                return { nails: held(s, STEEL_NAILS), bars: 0, smithing: s.sdk.getSkill('Smithing')?.baseLevel ?? 0, ticks: s.tick() - start };
            }
        }
    }
    await walk(s, FALADOR_WEST_BANK, 'Falador bank');
    if (!(await ensureBankOpen(s as any, { targetBank: FALADOR_WEST_BANK, boundsRadius: 4 })).ok) throw Error('Falador bank did not open');
    await prepBank();
    await topUpCoinsFromBankPlates(s);
    await withdrawBankedNails();
    bars = steelBarsFor(nails, held(s, STEEL_NAILS));
    if (bars === 0) {
        await s.bot.closeBank();
        return { nails: held(s, STEEL_NAILS), bars: 0, smithing: s.sdk.getSkill('Smithing')?.baseLevel ?? 0, ticks: s.tick() - start };
    }
    await withdraw(s, HAMMER, 'hammer');
    if (!s.sdk.getEquipment().some(e => PICKAXES.includes(e.id)) && !PICKAXES.some(id => held(s, id) > 0)) {
        const row = s.sdk.getState()?.bank?.items.find(i => PICKAXES.includes(i.id));
        if (!row) throw Error('no pickaxe in the bank');
        if (!(await s.bot.withdrawItem(row, 1)).success) throw Error('pickaxe withdraw refused');
    }
    if (held(s, KNIFE) === 0) {
        const knifeRow = s.sdk.getState()?.bank?.items.find(i => i.id === KNIFE);
        if (knifeRow) await s.bot.withdrawItem(knifeRow, 1);
    }
    if (held(s, KNIFE) > 0 && held(s, NORMAL_LOG) === 0) {
        const logRow = s.sdk.getState()?.bank?.items.find(i => i.id === NORMAL_LOG);
        if (logRow) await s.bot.withdrawItem(logRow, 1);
    }
    const barNeed = Math.max(0, bars - held(s, STEEL_BAR));
    const barRow = barNeed > 0 ? s.sdk.getState()?.bank?.items.find(i => i.id === STEEL_BAR) : undefined;
    if (barRow && barRow.count > 0) {
        const take = Math.min(barNeed, barRow.count, 28 - s.sdk.getInventory().length);
        if (take > 0) {
            await s.bot.withdrawItem(barRow, take);
            await waitUntil(s, () => held(s, STEEL_BAR) > 0, { timeoutTicks: 4 });
        }
    }
    const need = Math.max(0, bars - held(s, STEEL_BAR));
    if (need > 0) {
        const ironWant = Math.max(0, need - held(s, IRON_ORE));
        const ironRow = ironWant > 0 ? s.sdk.getState()?.bank?.items.find(i => i.id === IRON_ORE) : undefined;
        if (ironRow && ironRow.count > 0) {
            const take = Math.min(ironWant, ironRow.count, 28 - s.sdk.getInventory().length);
            if (take > 0) {
                await s.bot.withdrawItem(ironRow, take);
                await waitUntil(s, () => held(s, IRON_ORE) >= take, { timeoutTicks: 4 });
            }
        }
        const coalWant = Math.max(0, need * 2 - held(s, COAL));
        const coalRow = coalWant > 0 ? s.sdk.getState()?.bank?.items.find(i => i.id === COAL) : undefined;
        if (coalRow && coalRow.count > 0) {
            const take = Math.min(coalWant, coalRow.count, 28 - s.sdk.getInventory().length);
            if (take > 0) {
                await s.bot.withdrawItem(coalRow, take);
                await waitUntil(s, () => held(s, COAL) >= take, { timeoutTicks: 4 });
            }
        }
    }
    await s.bot.closeBank();

    if (need > 0) {
        if (held(s, IRON_ORE) < need || held(s, COAL) < need * 2) {
            await walk(s, DWARVEN_MINE_IRON, 'dwarven mine');
            for (const [id, goal] of [[IRON_ORE, need], [COAL, need * 2]] as const) {
                if (held(s, id) >= goal) continue;
                let last = '';
                for (let round = 0; round < MINE_ROUNDS && held(s, id) < goal; round++) {
                    try {
                        await mine(s, [{ id, count: goal - held(s, id), how: 'mine' }]);
                    } catch (err) {
                        last = String(err);
                        console.log(`STEEL_NAILS_MINE ${JSON.stringify({ id, round, held: held(s, id), goal, err: last })}`);
                        await walk(s, DWARVEN_MINE_IRON, 'dwarven mine');
                    }
                }
                if (held(s, id) < goal) throw Error(`mined ${held(s, id)} of ${goal} item ${id}: ${last}`);
            }
        }
        await walk(s, FALADOR_FURNACE_STAND, 'Falador furnace');
        await smelt(s, 'steel', COAL, need, STEEL_BAR);
    }
    if (held(s, STEEL_BAR) < bars) throw Error(`${held(s, STEEL_BAR)} steel bars of ${bars}`);
    await walk(s, DORIC_ANVIL_STAND, "Doric's anvil");
    const made = await smithNails(s, bars);
    if (held(s, STEEL_NAILS) < nails) throw Error(`${held(s, STEEL_NAILS)} steel nails of ${nails} (made ${made})`);
    return { nails: held(s, STEEL_NAILS), bars, smithing: s.sdk.getSkill('Smithing')?.baseLevel ?? 0, ticks: s.tick() - start };
}

if (import.meta.main) {
    const [name, count = '12'] = process.argv.slice(2);
    if (!name) {
        console.error('RESULT fail steel-nails usage: steel-nails <account> [nails]');
        process.exit(1);
    }
    const s = await openBot(name);
    try {
        const receipt = await steelNails(s, Number(count));
        const ok = await settle([s], true, `steel-nails ${JSON.stringify(receipt)}`);
        console.log(`RESULT ${ok ? 'ok' : 'fail'} steel-nails ${JSON.stringify(receipt)}`);
        if (!ok) process.exitCode = 1;
    } catch (err) {
        await settle([s], false, String(err));
        console.error(`RESULT fail steel-nails ${String(err)}`);
        process.exitCode = 1;
    }
}

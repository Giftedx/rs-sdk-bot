// Bronze wire (1794) for Shilo Village (planner row shilo-village): no shop sells bronze wire to a strict ironman.
// Checks bank + pack for 1794; if absent, uses a banked bronze bar (2349) or mines 1 copper + 1 tin at Rimmington,
// smelts at Falador furnace, smiths 1 bronze wire on Doric's anvil (Smithing 4), and banks at Falador west bank.
// Usage: bun scripts/route/bronze-wire.ts <account> [count=1]
import { ensureBankOpen } from '../../packages/core/src/bank-trip';
import { openBot, settle } from '../../packages/core/src/bot';
import { depositPack } from '../../packages/core/src/deposit';
import type { Session } from '../../packages/core/src/inprocess';
import { waitTicks, waitUntil } from '../../packages/core/src/ticks';
import { smithRecipe } from '../../packages/workers/src/bank-artisan/recipes';
import {
    HAMMER,
    SMITHING_INTERFACE,
    SMITH_POST_DELAY_TICKS,
    smithBatchClickOption,
    smithBatchTimeoutTicks,
} from '../../packages/workers/src/bank-artisan/smithing';
import { BRONZE_BAR, COPPER_ORE, FALADOR_FURNACE_STAND, FALADOR_WEST_BANK, KNIFE, NORMAL_LOG, PICKAXES, TIN_ORE, mine, smelt, walk } from './smith-unlock';
import { DORIC_ANVIL, DORIC_ANVIL_STAND } from './steel-nails';
import { countById } from '../../packages/core/src/inventory-count';

const VARROCK_WEST_BANK = { x: 3185, z: 3436, level: 0 } as const;
const VARROCK_ANVIL_STAND = { x: 3187, z: 3426, level: 0 } as const;
// m40_48 has an anvil at 2613,3081. The Khazard leg continues east to the boat.
export function wireSite(p?: {worldX:number; worldZ:number; level:number} | null) {
    if (p?.level === 0 && p.worldX >= 2500 && p.worldX <= 2750 && p.worldZ >= 3050 && p.worldZ <= 3340) {
        return { town: 'Yanille', bank: { x: 2612, z: 3093, level: 0 }, stand: { x: 2613, z: 3082, level: 0 } };
    }
    return { town: 'Varrock', bank: VARROCK_WEST_BANK, stand: VARROCK_ANVIL_STAND };
}

export const BRONZE_WIRE = 1794;
const WIRE = smithRecipe(BRONZE_WIRE);

const held = (s: Session, id: number) => countById(s.sdk.getInventory(), id);
const banked = (s: Session, id: number) => countById((s.sdk.getState()?.bank?.items ?? []), id);

async function withdrawOne(s: Session, id: number, what: string) {
    if (held(s, id) > 0 || s.sdk.getEquipment().some(e => e.id === id)) return;
    const row = s.sdk.getState()?.bank?.items.find(i => i.id === id);
    if (!row) throw Error(`no ${what} in the bank`);
    if (!(await s.bot.withdrawItem(row, 1)).success) throw Error(`${what} withdraw refused`);
    await waitUntil(s, () => held(s, id) > 0, { timeoutTicks: 4 });
}

async function smithWire(s: Session, want: number): Promise<number> {
    const start = held(s, BRONZE_WIRE);
    const open = () => !!s.sdk.getState()?.interface?.isOpen && s.sdk.getState()!.interface.interfaceId === SMITHING_INTERFACE;
    let idle = 0;
    for (let tries = 0; tries < want * 3 + 6 && held(s, BRONZE_BAR) > 0 && held(s, BRONZE_WIRE) - start < want; tries++) {
        if (!open()) {
            const bar = s.sdk.getInventory().find(i => i.id === BRONZE_BAR)!;
            const anvil = s.sdk.findNearbyLoc(/^anvil$/i) ?? DORIC_ANVIL;
            const r = await s.sdk.sendUseItemOnLoc(bar.slot, anvil.x, anvil.z, anvil.id);
            if (!r.success) throw Error(`anvil use refused: ${r.message}`);
            if (!(await waitUntil(s, open, { timeoutTicks: 12 }))) {
                if (++idle >= 3) throw Error('smithing window did not open in 3 tries');
                continue;
            }
        }
        const before = held(s, BRONZE_BAR);
        const left = want - (held(s, BRONZE_WIRE) - start);
        const click = smithBatchClickOption(left, before);
        await s.sdk.sendClickComponentWithOption(WIRE.component, click.option, WIRE.slot);
        const goal = before - click.count;
        const used = await waitUntil(s, () => held(s, BRONZE_BAR) < before, { timeoutTicks: 8 });
        if (used) {
            await waitUntil(s, () => held(s, BRONZE_BAR) <= goal || !!s.sdk.getDialog()?.isOpen, { timeoutTicks: smithBatchTimeoutTicks(click.count) });
            if (!s.sdk.getDialog()?.isOpen) await waitTicks(s, SMITH_POST_DELAY_TICKS);
        }
        idle = used ? 0 : idle + 1;
        if (idle >= 3) throw Error('3 wire clicks used no bar');
    }
    return held(s, BRONZE_WIRE) - start;
}

export async function ensureBronzeWire(s: Session, want = 1) {
    const start = s.tick();
    if (held(s, BRONZE_WIRE) >= want) return { wire: held(s, BRONZE_WIRE), made: 0, alreadyOwned: true, ticks: 0 };

    const site = wireSite(s.sdk.getState()?.player);
    const startBank = site.bank;
    const startBankName = site.town + ' bank';
    await walk(s, startBank, startBankName);
    if (!(await ensureBankOpen(s as any, { targetBank: startBank, boundsRadius: 4 })).ok) throw Error(`${startBankName} did not open`);
    const totalWire = held(s, BRONZE_WIRE) + banked(s, BRONZE_WIRE);
    if (totalWire >= want) {
        await s.bot.closeBank();
        return { wire: totalWire, made: 0, alreadyOwned: true, ticks: s.tick() - start };
    }

    await depositPack(s, i => i.id === BRONZE_WIRE || i.id === BRONZE_BAR || i.id === KNIFE || i.id === NORMAL_LOG);
    if (held(s, NORMAL_LOG) > 1) {
        const extra = s.sdk.getInventory().find(i => i.id === NORMAL_LOG);
        if (extra) await s.bot.depositItem(extra, held(s, NORMAL_LOG) - 1);
    }
    await withdrawOne(s, HAMMER, 'hammer');
    const barsLeft = Math.max(0, want - held(s, BRONZE_WIRE) - held(s, BRONZE_BAR));
    const takeBars = Math.min(barsLeft, banked(s, BRONZE_BAR));
    for (let i = 0; i < takeBars; i++) await withdrawOne(s, BRONZE_BAR, 'bronze bar');

    const needBars = Math.max(0, want - held(s, BRONZE_WIRE) - held(s, BRONZE_BAR));
    if (needBars > 0) {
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
    }
    await s.bot.closeBank();

    let usedFaladorFurnace = false;
    if (needBars > 0) {
        usedFaladorFurnace = true;
        const needCopper = Math.max(0, needBars - held(s, COPPER_ORE));
        const needTin = Math.max(0, needBars - held(s, TIN_ORE));
        const gathers = [
            ...(needCopper > 0 ? [{ id: COPPER_ORE, count: needCopper, how: 'mine' as const }] : []),
            ...(needTin > 0 ? [{ id: TIN_ORE, count: needTin, how: 'mine' as const }] : []),
        ];
        if (gathers.length) await mine(s, gathers);
        await walk(s, FALADOR_FURNACE_STAND, 'Falador furnace');
        await smelt(s, 'bronze', COPPER_ORE, needBars, BRONZE_BAR);
    }

    const toSmith = Math.max(0, want - held(s, BRONZE_WIRE));
    if (held(s, BRONZE_BAR) < toSmith) throw Error(`only ${held(s, BRONZE_BAR)} bronze bars for ${toSmith} wire`);
    const anvilStand = usedFaladorFurnace ? DORIC_ANVIL_STAND : site.stand;
    const anvilName = usedFaladorFurnace ? "Doric's anvil" : site.town + ' anvil';
    await walk(s, anvilStand, anvilName);
    const made = await smithWire(s, toSmith);
    if (held(s, BRONZE_WIRE) < want) throw Error(`made ${held(s, BRONZE_WIRE)} of ${want} bronze wire`);

    const endBank = usedFaladorFurnace ? FALADOR_WEST_BANK : startBank;
    const endBankName = usedFaladorFurnace ? 'Falador bank' : startBankName;
    await walk(s, endBank, `${endBankName} deposit`);
    if (!(await ensureBankOpen(s as any, { targetBank: endBank, boundsRadius: 4 })).ok) throw Error(`${endBankName} did not open`);
    await depositPack(s);
    await s.bot.closeBank();
    return { wire: want, made, alreadyOwned: false, ticks: s.tick() - start };
}

if (import.meta.main) {
    const [name, count = '1'] = process.argv.slice(2);
    if (!name) {
        console.error('RESULT fail bronze-wire usage: bronze-wire <account> [count]');
        process.exit(1);
    }
    const s = await openBot(name);
    try {
        const receipt = await ensureBronzeWire(s, Number(count));
        const ok = await settle([s], true, `bronze-wire ${JSON.stringify(receipt)}`);
        console.log(`RESULT ${ok ? 'ok' : 'fail'} bronze-wire ${JSON.stringify(receipt)}`);
        if (!ok) process.exitCode = 1;
    } catch (err) {
        await settle([s], false, String(err));
        console.error(`RESULT fail bronze-wire ${String(err)}`);
        process.exitCode = 1;
    }
}

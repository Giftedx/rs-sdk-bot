// Steel nails for Dragon Slayer (planner row dragon-slayer setup). No shop sells them to a strict account and no spawn
// holds them: hosted run 47510446815 stopped "quest-sweep dragon missing 1539:12 (unsold; others in shops)". Lady
// Lumbridge's ship takes 4 nails a plank and 3 planks (lady_lumbridge.rs2:67), and an anvil makes 2 nails from a steel
// bar (smithing.dbrow [nails] product_amount 2, Smithing 34). The account mines iron ore and coal west of Falador
// (2904,3354 and 2910,3366), smelts steel bars at the Falador furnace (coal used on a furnace makes a steel bar,
// smelting.rs2:103, Smithing 30) and smiths the nails on Doric's anvil (2950,3451; Doric's Quest is complete). The nails
// stay in the pack for the quest sweep. Run after knights-sword: Smithing 82.
// Usage: bun scripts/route/steel-nails.ts <account> [nails=12]
import { openBot, settle } from '../../packages/core/src/bot';
import { depositPack } from '../../packages/core/src/deposit';
import type { Session } from '../../packages/core/src/inprocess';
import { waitTicks, waitUntil } from '../../packages/core/src/ticks';
import { smithRecipe } from '../../packages/workers/src/bank-artisan/recipes';
import { SMITHING_INTERFACE, HAMMER } from '../../packages/workers/src/bank-artisan/smithing';
import { FALADOR_FURNACE_STAND, FALADOR_WEST_BANK, IRON_ORE, PICKAXES, mine, smelt, walk } from './smith-unlock';

export const COAL = 453, STEEL_BAR = 2353, STEEL_NAILS = 1539;
export const DORIC_ANVIL = { id: 2782, x: 2950, z: 3451 };
export const DORIC_ANVIL_STAND = { x: 2951, z: 3451, level: 0 };
const NAILS = smithRecipe(STEEL_NAILS);
// Steel bars for a nail count: the anvil makes NAILS.amount (2) a bar.
export const steelBarsFor = (nails: number, held = 0) => Math.max(0, Math.ceil((nails - held) / NAILS.amount));

const held = (s: Session, id: number) => s.sdk.getInventory().filter(i => i.id === id).reduce((n, i) => n + i.count, 0);

async function withdraw(s: Session, id: number, what: string) {
    if (held(s, id) > 0 || s.sdk.getEquipment().some(e => e.id === id)) return;
    const row = s.sdk.getState()?.bank?.items.find(i => i.id === id);
    if (!row) throw Error(`no ${what} in the bank`);
    if (!(await s.bot.withdrawItem(row, 1)).success) throw Error(`${what} withdraw refused`);
    await waitUntil(s, () => held(s, id) > 0, { timeoutTicks: 4 });
}

// One bar a click: the bar is used on the anvil, the smithing window opens, and Make 1 on the nails slot smiths it
// (the click of runSmithBatch, smithing.ts sendClickComponentWithOption).
async function smithNails(s: Session, bars: number): Promise<number> {
    const start = held(s, STEEL_NAILS);
    const open = () => !!s.sdk.getState()?.interface?.isOpen && s.sdk.getState()!.interface.interfaceId === SMITHING_INTERFACE;
    let idle = 0;
    for (let tries = 0; tries < bars * 3 + 6 && held(s, STEEL_BAR) > 0 && held(s, STEEL_NAILS) - start < bars * NAILS.amount; tries++) {
        const dlg = s.sdk.getDialog();
        if (dlg?.isOpen && !dlg.isWaiting) {
            await s.direct({ type: 'closeModal', reason: 'SDK' });
            await waitTicks(s, 1);
        }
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
        await s.sdk.sendClickComponentWithOption(NAILS.component, 1, NAILS.slot);
        const used = await waitUntil(s, () => held(s, STEEL_BAR) < before, { timeoutTicks: 8 });
        idle = used ? 0 : idle + 1;
        console.log(`STEEL_NAILS_SMITH ${JSON.stringify({ tries, used, bars: held(s, STEEL_BAR), nails: held(s, STEEL_NAILS) })}`);
        if (idle >= 3) throw Error('3 nail clicks used no bar');
    }
    return held(s, STEEL_NAILS) - start;
}

export async function steelNails(s: Session, nails = 12) {
    const start = s.tick();
    const bars = steelBarsFor(nails, held(s, STEEL_NAILS));
    if (bars === 0) return { nails: held(s, STEEL_NAILS), bars: 0, ticks: 0 };
    await walk(s, FALADOR_WEST_BANK, 'Falador bank');
    if (!(await s.bot.openBank()).success) throw Error('Falador bank did not open');
    await depositPack(s, i => i.id === STEEL_NAILS || i.id === STEEL_BAR);
    await withdraw(s, HAMMER, 'hammer');
    if (!s.sdk.getEquipment().some(e => PICKAXES.includes(e.id)) && !PICKAXES.some(id => held(s, id) > 0)) {
        const row = s.sdk.getState()?.bank?.items.find(i => PICKAXES.includes(i.id));
        if (!row) throw Error('no pickaxe in the bank');
        if (!(await s.bot.withdrawItem(row, 1)).success) throw Error('pickaxe withdraw refused');
    }
    await s.bot.closeBank();

    const need = bars - held(s, STEEL_BAR);
    if (need > 0) {
        await mine(s, [{ id: IRON_ORE, count: need, how: 'mine' }, { id: COAL, count: need * 2, how: 'mine' }]);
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

// Smithing 15 and two iron bars for The Knight's Sword (planner row smith-15-unlock). No shop sells an iron bar
// (quest_squire.rs2 asks two), and an iron bar needs Smithing 15 (smelting.struct smelting_iron_bar). The account mines
// copper and tin at Rimmington, smelts bronze bars at the Falador furnace to Smithing 15 (155 XP a bar: productexp 62
// at 25x), then mines iron ore and smelts it until two iron bars hold (an iron smelt fails half the time, smelting.rs2
// randominc(1)). Everything goes into the Falador west bank at the end for the quest sweep.
// Usage: bun scripts/route/smith-unlock.ts <account>
import { accountOf, getWorld, openBot, settle } from '../../packages/core/src/bot';
import { depositPack } from '../../packages/core/src/deposit';
import { gatherItems, type Gather } from '../../packages/core/src/gather';
import type { Session } from '../../packages/core/src/inprocess';
import { componentId } from '../../packages/core/src/logout';
import { waitTicks, waitUntil } from '../../packages/core/src/ticks';
import { goTo } from '../../packages/core/src/walk';
import { xpForLevel } from '../../packages/core/src/xp-curve';

export const FALADOR_WEST_BANK = { x: 2946, z: 3368, level: 0 };
// nativeSmeltStands({ id: 2781, x: 2975, z: 3368, level: 0 }): the west side of the Falador furnace.
export const FALADOR_FURNACE_STAND = { x: 2974, z: 3369, level: 0 };
export const COPPER_ORE = 436, TIN_ORE = 438, IRON_ORE = 440, BRONZE_BAR = 2349, IRON_BAR = 2351;
export const PICKAXES = [1275, 1271, 1273, 1269, 1267, 1265];
export const BRONZE_BAR_XP = 155;
export const IRON_BARS = 2;
// smelting.if: Make 1 / Make 10 / Make X for each bar.
const MENU = {
    bronze: { make1: 'smelting:com_15', makex: 'smelting:com_12' },
    iron: { make1: 'smelting:com_19', makex: 'smelting:com_16' },
} as const;

// Bronze bars from the Smithing XP held to the level: 12 from none to Smithing 15 (1,860 XP).
export const bronzeBarsFor = (xp: number, level = 15) => Math.max(0, Math.ceil((xpForLevel(level) - xp) / BRONZE_BAR_XP));
// Iron ores for the bars still needed: two a bar (half the smelts fail) and two more, within the free pack slots.
export const ironOresFor = (barsNeeded: number, freeSlots: number) => Math.max(0, Math.min(freeSlots, barsNeeded * 2 + 2));

const held = (s: Session, id: number) => s.sdk.getInventory().filter(i => i.id === id).reduce((n, i) => n + i.count, 0);
const freeSlots = (s: Session) => 28 - s.sdk.getInventory().length;

async function walk(s: Session, to: { x: number; z: number; level: number }, what: string) {
    const r = await goTo(s, await getWorld(), to, accountOf(s), { legTimeoutTicks: 120 });
    if (!r.ok) throw Error(`${what} walk: ${r.detail ?? r.reason}`);
}

// One smelt menu round at a time: a level-up message ends a Make-X batch, so the loop opens the menu again.
async function smelt(s: Session, bar: keyof typeof MENU, ore: number, wantBars: number, barId: number): Promise<number> {
    const startBars = held(s, barId);
    let dialogs = 0;
    for (let round = 0; round < 40 && held(s, barId) - startBars < wantBars && held(s, ore) > 0; round++) {
        const dlg = s.sdk.getDialog();
        // A level-up banner has no "continue" option: a smelt run that only waited on it made 0 bars in 40 rounds
        // (hosted run 47486151008, LEDGER dialog=61). The banner is closed, and the rounds count only smelt tries.
        if (dlg?.isOpen) {
            if (++dialogs > 20) throw Error(`smelt: a dialog stayed open: ${JSON.stringify(dlg.text ?? dlg.options)}`);
            const next = dlg.options.find(o => /continue/i.test(o.text));
            if (next) await s.sdk.sendClickDialog(next.index);
            else if (typeof s.sdk.sendCloseModal === 'function') await s.sdk.sendCloseModal();
            else await s.sdk.sendClickDialog(0);
            await waitTicks(s, 1);
            round--;
            continue;
        }
        console.log(`SMITH_SMELT_ROUND ${JSON.stringify({ bar, round, ore: held(s, ore), bars: held(s, barId) - startBars, want: wantBars })}`);
        const furnace = s.sdk.findNearbyLoc(/^furnace$/i, { withOption: /smelt/i });
        if (!furnace) throw Error('no furnace in sight');
        const r = await s.sdk.sendInteractLoc(furnace.x, furnace.z, furnace.id, 2);
        if (!r.success) throw Error(`furnace smelt refused: ${r.message}`);
        if (!await waitUntil(s, () => Boolean(s.sdk.getState()?.interface?.isOpen || s.sdk.getDialog()?.isOpen), { timeoutTicks: 8 })) continue;
        const left = Math.min(wantBars - (held(s, barId) - startBars), held(s, ore));
        if (left > 1) {
            await s.sdk.sendClickComponent(componentId(MENU[bar].makex));
            await waitTicks(s, 2);
            await s.sdk.sendCountDialog(left);
        } else await s.sdk.sendClickComponent(componentId(MENU[bar].make1));
        // Each smelt takes 5 ticks; the round ends when the ore stops going down.
        let last = held(s, ore), idle = 0;
        while (idle < 8 && held(s, ore) > 0 && held(s, barId) - startBars < wantBars && !s.sdk.getDialog()?.isOpen) {
            await waitTicks(s, 1);
            const now = held(s, ore);
            idle = now < last ? 0 : idle + 1;
            last = now;
        }
    }
    return held(s, barId) - startBars;
}

async function mine(s: Session, gathers: Gather[]) {
    const err = await gatherItems(s, await getWorld(), gathers);
    if (err) throw Error(`mining: ${err}`);
}

export async function smithUnlock(s: Session) {
    const start = s.tick();
    await walk(s, FALADOR_WEST_BANK, 'Falador bank');
    if (!(await s.bot.openBank()).success) throw Error('Falador bank did not open');
    await depositPack(s);
    const worn = s.sdk.getEquipment().some(e => PICKAXES.includes(e.id));
    if (!worn) {
        const row = s.sdk.getState()?.bank?.items.find(i => PICKAXES.includes(i.id));
        if (!row) throw Error('no pickaxe in the bank');
        if (!(await s.bot.withdrawItem(row, 1)).success) throw Error('pickaxe withdraw refused');
    }
    await s.bot.closeBank();

    const bronze = bronzeBarsFor(s.sdk.getSkillXp('Smithing') ?? 0);
    let bronzeMade = 0;
    if (bronze > 0) {
        await mine(s, [{ id: COPPER_ORE, count: bronze, how: 'mine' }, { id: TIN_ORE, count: bronze, how: 'mine' }]);
        await walk(s, FALADOR_FURNACE_STAND, 'Falador furnace');
        bronzeMade = await smelt(s, 'bronze', COPPER_ORE, bronze, BRONZE_BAR);
    }
    const smithing = s.sdk.getSkill('Smithing')?.baseLevel ?? 0;
    if (smithing < 15) throw Error(`Smithing ${smithing} after ${bronzeMade} bronze bars`);

    let ores = 0, iron = held(s, IRON_BAR);
    for (let round = 0; round < 4 && iron < IRON_BARS; round++) {
        const want = ironOresFor(IRON_BARS - iron, freeSlots(s)) - held(s, IRON_ORE);
        if (want > 0) await mine(s, [{ id: IRON_ORE, count: want, how: 'mine' }]);
        ores += Math.max(0, want);
        await walk(s, FALADOR_FURNACE_STAND, 'Falador furnace');
        await smelt(s, 'iron', IRON_ORE, IRON_BARS - iron, IRON_BAR);
        iron = held(s, IRON_BAR);
    }
    if (iron < IRON_BARS) throw Error(`${iron} iron bars after ${ores} ores`);

    await walk(s, FALADOR_WEST_BANK, 'Falador bank');
    if (!(await s.bot.openBank()).success) throw Error('Falador bank did not open');
    await depositPack(s);
    await s.bot.closeBank();
    return { smithing: s.sdk.getSkill('Smithing')?.baseLevel ?? 0, bronzeBars: bronzeMade, ironOres: ores, ironBars: iron, ticks: s.tick() - start };
}

if (import.meta.main) {
    const name = process.argv[2];
    if (!name) {
        console.error('RESULT fail smith-unlock usage: smith-unlock <account>');
        process.exit(1);
    }
    const s = await openBot(name);
    try {
        const receipt = await smithUnlock(s);
        const ok = await settle([s], true, `smith-unlock ${JSON.stringify(receipt)}`);
        console.log(`RESULT ${ok ? 'ok' : 'fail'} smith-unlock ${JSON.stringify(receipt)}`);
        if (!ok) process.exitCode = 1;
    } catch (err) {
        await settle([s], false, String(err));
        console.error(`RESULT fail smith-unlock ${String(err)}`);
        process.exitCode = 1;
    }
}

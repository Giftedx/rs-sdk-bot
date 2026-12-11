// Law runes from Lundail (Mage Arena cellar, mage_arena.inv stock9=lawrune,250,300) banked for the teleports of later
// quest sweeps. The trip is legends-prep.ts acquireCosmicRunes through the Ardougne lever; regicide-prep.ts
// lundailLawTrip sizes the buy (the laws short, with a slash item and coins in the bank). A sweep with no law rune walks
// each teleport: Family Crest walked its 6 (IronHaggis plan-47 log:170-210, about 1,300 ticks) and Biohazard took a
// spirit tree for its Ardougne Teleport leg (plan-49 log:115-122).
// Usage: bun scripts/route/lundail-laws.ts <account> <laws to hold in the bank>
import {
    bankCounts,
    depositAllExcept,
    openBankChecked,
    unequipAll,
    type QuestPrepHandle,
} from '../../packages/workers/src/quest/prep-utils';
import { acquireCosmicRunes } from '../../packages/workers/src/quest/legends-prep';
import { openQuest } from '../generated/quest-lib';
import { lundailLawTrip } from './regicide-prep';

const LAW = 563;
const ARDOUGNE_NORTH_BANK = { x: 2618, z: 3332, level: 0 };

export function parseLundailLawArgs(args: readonly string[]): { account: string; want: number } {
    const [account, want] = args;
    const n = Number(want);
    if (!account || !Number.isSafeInteger(n) || n < 1 || n > 250) throw Error('usage: lundail-laws.ts <account> <laws 1..250>');
    return { account, want: n };
}

if (import.meta.main) {
    let parsed: ReturnType<typeof parseLundailLawArgs>;
    try { parsed = parseLundailLawArgs(process.argv.slice(2)); } catch (e) { console.error(`RESULT fail ${String(e)}`); process.exit(2); }
    const q = await openQuest({ cap: Number(process.env.CAP ?? 3000), eatAt: 50, food: [], name: parsed.account });
    try {
        const handle: QuestPrepHandle = {
            ...q,
            near: (x, z, tol = 2) => q.near(x, z, tol),
            opLoc: (loc, op = 1) => q.opLoc(loc, op),
            waitTicks: (ticks = 1) => q.waitTicks(ticks),
            waitUntil: (pred, ticks = 10) => q.waitUntil(pred, ticks),
        };
        let bank = await openBankChecked(handle, 'lundail laws start');
        const short = lundailLawTrip(bank, parsed.want);
        if (short > 0) {
            await acquireCosmicRunes(handle, bank, 0, short);
            bank = await openBankChecked(handle, 'lundail laws return', ARDOUGNE_NORTH_BANK);
            await unequipAll(handle);
            await depositAllExcept(handle, new Set());
            bank = bankCounts(q.s);
        }
        console.log(`LUNDAIL_LAWS ${JSON.stringify({ want: parsed.want, bought: short, laws: bank[LAW] ?? 0 })}`);
        await q.end(true, `lundail-laws laws=${bank[LAW] ?? 0}`);
    } catch (e) { await q.fail(String(e)); }
}

// End-to-end strict Smithing loop (planner row smith-iron-furnace):
// 3-tick knife-reset iron mining at the Ardougne zoo rocks banked at Ardougne south -> Al Kharid furnace -> Varrock
// west anvil iron platebodies to Smithing 99, leaving 119 iron bars banked (106 for arrows-own + 13 for magic-curse-99).
// SUPERHEAT=1 (candidate row smith-superheat-shop-99): Superheat Item each trip's ore on the walk to the Ardougne south
// bank in place of the furnace; needs Magic 43, a staff of fire and one nature rune a bar.
// Usage: bun scripts/route/smith-iron-furnace.ts <account> [targetLevel=99] [reserveBars=119] [barType=iron|steel] [SUPERHEAT=1]
import { openBot, settle } from '../../packages/core/src/bot';
import type { Session } from '../../packages/core/src/inprocess';
import { runSmithFurnaceLoop } from '../../packages/workers/src/bank-artisan/smithing';

export async function smithIronFurnace(
    s: Session,
    opts: { targetLevel?: number; reserveIronBars?: number; barType?: 'iron' | 'steel'; cap?: number; superheat?: boolean } = {},
) {
    return runSmithFurnaceLoop(s, {
        targetLevel: opts.targetLevel ?? 99,
        reserveIronBars: opts.reserveIronBars ?? 119,
        barType: opts.barType ?? 'iron',
        cap: opts.cap ?? Number(process.env.CAP ?? 40000),
        superheat: opts.superheat ?? process.env.SUPERHEAT === '1',
    });
}

if (import.meta.main) {
    const [account, levelArg, reserveArg, barArg] = process.argv.slice(2);
    if (!account) {
        console.log('RESULT fail usage: bun scripts/route/smith-iron-furnace.ts <account> [targetLevel=99] [reserveBars=119] [barType=iron|steel] [SUPERHEAT=1]');
        process.exit(2);
    }
    const targetLevel = Number(levelArg ?? process.env.TARGET_LEVEL ?? 99);
    const reserveIronBars = Number(reserveArg ?? process.env.RESERVE_BARS ?? 119);
    const barType = ((barArg ?? process.env.BAR_TYPE ?? 'iron').toLowerCase() === 'steel' ? 'steel' : 'iron') as 'iron' | 'steel';
    let stopped = false;
    const s = await openBot(account, { onStop: async () => { stopped = true; } });
    try {
        const r = await runSmithFurnaceLoop(s, {
            targetLevel,
            reserveIronBars,
            barType,
            cap: Number(process.env.CAP ?? 40000),
            superheat: process.env.SUPERHEAT === '1',
            stop: () => stopped,
        });
        const ok = await settle([s], r.ok, `smith-iron-furnace ${JSON.stringify(r)}`);
        console.log(`RESULT ${ok ? 'ok' : 'fail'} smith-iron-furnace ${JSON.stringify(r)}`);
        if (!ok) process.exitCode = 1;
    } catch (err) {
        await settle([s], false, String(err));
        console.error(`RESULT fail smith-iron-furnace ${String(err)}`);
        process.exitCode = 1;
    }
}

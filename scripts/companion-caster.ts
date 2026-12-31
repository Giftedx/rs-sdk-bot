// Usage: bun scripts/companion-caster.ts <helper> <miner> [post] [cap] [stopFile]   or   bun scripts/companion-caster.ts <helper> --prepare
// The helper of an iron run at the hobgoblin mine (packages/workers/src/gather/iron-beat-run.ts). A new account does it: its combat level must
// stay at 34 or lower to reach a level 3 miner, so it trains no combat skill but Magic.
// --prepare: a new account takes the kit iron-caster from SUPPLIER=<holder> in Lumbridge (scripts/aio-logistics.ts specialist-supplier), goes to
// the mine, waits until no monster hunts it, and logs out there. The save keeps that state.
// Without --prepare the helper logs in at that place and casts for the miner until the miner leaves, the cap or the stop file.
import { existsSync } from 'node:fs';
import { finish, openBot } from '../packages/core/src/bot';
import type { Session } from '../packages/core/src/inprocess';
import { waitTicks } from '../packages/core/src/ticks';
import { answerCaster, CASTER_KIT, IronBeatCaster, MEET, settleCaster, watchSquares } from '../packages/workers/src/gather/iron-beat-run';
import { dropTutorialJunk, itemQty, receiveTradeFast, rubTeleport, skipTutorialFast, walkWaypointsSafe } from './gathering-specialist-lib';

const GLORY_IDS = [1712, 1710, 1708, 1706];

export async function wearCasterArmour(s: Session): Promise<void> {
    for (const item of s.sdk.getInventory().filter(i => /^bronze (platebody|platelegs|full helm|kiteshield)$/i.test(i.name))) {
        const op = item.optionsWithIndex?.find(o => /^(wield|wear)$/i.test(o.text))?.opIndex;
        if (op !== undefined) await s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: op, reason: 'SDK' });
    }
    await waitTicks(s, 2);
}

export async function prepareCaster(s: Session, stop: () => boolean): Promise<void> {
    const afk = watchSquares(s);
    if (itemQty(s, 556) === 0) {
        await skipTutorialFast(s, stop);
        await dropTutorialJunk(s, stop, 13);
        await receiveTradeFast(s, undefined, { ...CASTER_KIT, [GLORY_IDS[0]!]: 1 }, stop, undefined, { [GLORY_IDS[0]!]: GLORY_IDS });
    }
    await wearCasterArmour(s);
    if ((s.sdk.getState()?.player?.worldZ ?? 0) < 3520) {
        await rubTeleport(s, GLORY_IDS, 1, p => p.worldX >= 3070 && p.worldX <= 3110 && p.worldZ >= 3480 && p.worldZ <= 3515, stop);
        await walkWaypointsSafe(s, [[3112, 3560, 4], [3126, 3650, 4], [3133, 3745, 1]], stop);
    }
    await settleCaster(s, afk, stop);
    afk.stop();
}

async function run([helper, miner, , cap = '6000', stopFile]: string[]): Promise<void> {
    if (!helper || !miner) throw Error('usage: bun scripts/companion-caster.ts <helper> <miner>|--prepare [post] [cap] [stopFile]');
    let stopped = false;
    // The helper stands still for about 1,000 ticks. The default stall limit is 900.
    process.env.STALL_TICKS ??= '3000';
    const s = await openBot(helper, { onStop: async () => { stopped = true; } });
    const t0 = s.tick();
    const stop = () => stopped || s.tick() - t0 >= Number(cap) || existsSync(`.practice/stop-${helper}`) || (!!stopFile && existsSync(stopFile));
    if (miner === '--prepare') {
        await prepareCaster(s, stop);
        const p = s.sdk.getState()?.player;
        return finish([s], !stop(), `helper ready at ${p?.worldX},${p?.worldZ}`);
    }
    // A rehearsal starts from a new save, so the helper does the wait itself when it does not stand at the mine.
    if (process.env.CASTER_SETTLE === '1') await prepareCaster(s, stop);
    // Without the armour the spell hits, and the miner has 10 hitpoints and no food.
    else await wearCasterArmour(s);
    const bare = s.sdk.getInventory().filter(i => /^bronze (platebody|platelegs|full helm|kiteshield)$/i.test(i.name));
    if (bare.length) throw Error(`the helper does not wear ${bare.map(i => i.name).join(', ')}`);
    const caster = new IronBeatCaster(s, miner);
    const close = await answerCaster(caster);
    const p = s.sdk.getState()?.player;
    console.log(`COMPANION_READY ${JSON.stringify({ role: 'caster', name: s.name, at: { x: p?.worldX, z: p?.worldZ, level: p?.level } })}`);
    let seen = -1, inMine = false;
    try {
        while (!stop() && !(inMine && s.tick() - seen > 60)) {
            const t = caster.target();
            if (t) { seen = s.tick(); inMine ||= t.x < MEET.x - 10; }
            await caster.step();
            await waitTicks(s, 1);
        }
    } finally { close(); }
    await finish([s], inMine, `casts=${caster.casts} magic=${s.sdk.getSkill('Magic')?.baseLevel} combat=${s.sdk.getState()?.player?.combatLevel}`);
}

if (import.meta.main) await run(process.argv.slice(2));

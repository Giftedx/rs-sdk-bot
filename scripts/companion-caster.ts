// Usage: bun scripts/companion-caster.ts <helper> --prepare|--check
// The helper of an iron run at the hobgoblin mine (packages/workers/src/gather/iron-beat-run.ts). The Mining run plays it in its own process
// (scripts/mining-specialist.ts). A new account does it: its combat level must stay at 34 or lower to reach a level 3 miner, so it trains no
// combat skill but Magic.
// --prepare: a new account takes the kit iron-caster from SUPPLIER=<holder> in Lumbridge (scripts/aio-logistics.ts specialist-supplier), goes to
// the mine, waits until no monster hunts it, and logs out there. The save keeps that state.
// --check: the account logs in, shows that it is ready, and logs out.
import { existsSync } from 'node:fs';
import { finish, openBot } from '../packages/core/src/bot';
import type { Session } from '../packages/core/src/inprocess';
import { waitTicks } from '../packages/core/src/ticks';
import { CASTER_KIT, settleCaster, watchSquares } from '../packages/workers/src/gather/iron-beat-run';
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

/** Why the helper cannot cast on the miner, or undefined. Without the armour the spell hits, and the miner has 10 Hitpoints. */
export function casterFault(s: Session): string | undefined {
    const bare = s.sdk.getInventory().filter(i => /^bronze (platebody|platelegs|full helm|kiteshield)$/i.test(i.name)), at = s.sdk.getState()?.player;
    for (const id of [556, 558]) if (itemQty(s, id) < CASTER_KIT[id]! * 0.8) return `the helper carries ${itemQty(s, id)} of ${CASTER_KIT[id]} runes (${id})`;
    if (bare.length) return `the helper does not wear ${bare.map(i => i.name).join(', ')}`;
    if (!at || at.worldX < 3126 || at.worldX > 3136 || at.worldZ < 3760 || at.worldZ > 3776) return `the helper stands at ${at?.worldX},${at?.worldZ}, not beside the mine`;
    return undefined;
}

if (import.meta.main) {
    const [helper, ...rest] = process.argv.slice(2), mode = rest.find(a => a.startsWith('--'));
    if (!helper || (mode !== '--prepare' && mode !== '--check')) throw Error('usage: bun scripts/companion-caster.ts <helper> --prepare|--check');
    let stopped = false, detail = '';
    // The helper stands still for about 1,000 ticks. The default stall limit is 900.
    process.env.STALL_TICKS ??= '3000';
    const s = await openBot(helper, { onStop: async () => { stopped = true; } });
    const t0 = s.tick(), stop = () => stopped || s.tick() - t0 >= 6_000 || existsSync(`.practice/stop-${helper}`);
    try { await (mode === '--prepare' ? prepareCaster(s, stop) : wearCasterArmour(s)); } catch (e) { detail = String(e); }
    const p = s.sdk.getState()?.player, fault = detail || casterFault(s);
    if (mode === '--check') console.log(`COMPANION_READY ${JSON.stringify({ role: 'caster', name: s.name, fault })}`);
    await finish([s], !fault && !stop(), fault ?? `helper ready at ${p?.worldX},${p?.worldZ}`);
    // A rehearsal takes the exit of a companion before the start of the run as a failure.
    if (mode === '--check' && process.env.HOLD_MS) await Bun.sleep(Number(process.env.HOLD_MS));
}

// Bench worker: the row `waterfall` of the Iron Man route (plan-row-live.ts) with a forced loss of Hitpoints in the
// coffin corridor of Glarial's tomb. The bot eats an item from its pack there, and the server deals the damage:
//   hit    cave nightshade, 15 damage (nightshade.rs2): the case has 20 Hitpoints, so 5 are left. The visit goes on.
//   stop   the same, with no allowance of low Hitpoints: the escape of the HP floor ends the try.
//   death  the same with 10 Hitpoints. The row goes on from the journal stage.
// This file is also the preload of the stage runner: it hooks the login of the account (monitors.ts openHooks).
// Usage: bun scripts/measure/tomb-hit.ts <bot> hit|stop|death
import { join } from 'node:path';
import { openBot, openHooks } from '../../packages/core/src/bot';
import { hpFloorOf } from '../../packages/core/src/hp-floor';
import { inGlarialsTomb } from '../../packages/workers/src/quest/resume';
import type { Session } from '../../packages/core/src/inprocess';

const AMULET = 295;
const NIGHTSHADE = 2398;
type Mode = 'hit' | 'stop' | 'death';

function forceLoss(s: Session, mode: Mode): void {
    let before = 0;
    const off = s.onTick(() => {
        const p = s.sdk.getState()?.player, hp = s.sdk.getSkill('Hitpoints')?.level ?? 0;
        if (mode === 'stop') hpFloorOf(s)?.configure({ plannedLowHp: undefined });
        if (before) {
            if (hp >= before) return;
            console.log(`TOMB_HIT mode=${mode} hp=${before}->${hp} at=${p?.worldX},${p?.worldZ} points=${s.sdk.getState()?.prayers?.prayerPoints}`);
            before = 0;
            if (mode !== 'stop') off();
            return;
        }
        const pack = s.sdk.getInventory(), item = pack.find(i => i.id === NIGHTSHADE);
        if (!item || !p || !inGlarialsTomb({ x: p.worldX, z: p.worldZ }) || p.worldZ > 9830 || !pack.some(i => i.id === AMULET)) return;
        before = hp;
        void s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: 2, reason: 'SDK' });
    });
}

if (import.meta.main) {
    const [bot, mode] = process.argv.slice(2);
    if (!bot || !mode || !['hit', 'stop', 'death'].includes(mode)) throw new Error('usage: bun scripts/measure/tomb-hit.ts <bot> hit|stop|death');
    const child = Bun.spawn([process.execPath, '--preload', import.meta.path, join(import.meta.dir, '../ironman-live-run/run-module.ts'), bot,
        '--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', 'waterfall'],
    { env: { ...process.env, TOMB_HIT: `${bot}:${mode}`, IRONMAN_PUBLIC_PLAN: 'trial', QUEST_SWEEP_CARRY: `${NIGHTSHADE}:1` }, stdio: ['inherit', 'inherit', 'inherit'], windowsHide: true });
    process.exit(await child.exited);
} else if (process.env.TOMB_HIT) {
    const [bot, mode] = process.env.TOMB_HIT.split(':') as [string, Mode];
    openHooks.set(bot.toLowerCase(), async (name, o) => {
        const s = await openBot(name, o);
        forceLoss(s, mode);
        return s;
    });
}

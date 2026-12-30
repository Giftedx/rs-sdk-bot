// Bench worker: the row `waterfall` of the Iron Man route (plan-row-live.ts) with a forced loss of Hitpoints in the
// coffin corridor of Glarial's tomb. The bot eats an item from its pack there, and the server deals the damage:
//   hit    a poorly cooked karambwan, 5 damage above 5 Hitpoints (poison_karambwan.rs2). 1 to 5 of 10 are left, and the
//          visit goes on.
//   death  cave nightshade, 15 damage (nightshade.rs2). The row goes on from the journal stage.
// This file is also the preload of the stage runner: it hooks the login of the account (monitors.ts openHooks).
// Usage: bun scripts/measure/tomb-hit.ts <bot> hit|death
import { join } from 'node:path';
import { openBot, openHooks } from '../../packages/core/src/bot';
import { inGlarialsTomb } from '../../packages/workers/src/quest/resume';
import type { Session } from '../../packages/core/src/inprocess';

const AMULET = 295;
const ITEMS = { hit: { id: 3146, option: 1 }, death: { id: 2398, option: 2 } } as const;
type Mode = keyof typeof ITEMS;

function forceLoss(s: Session, mode: Mode): void {
    let before = 0;
    const off = s.onTick(() => {
        const p = s.sdk.getState()?.player, hp = s.sdk.getSkill('Hitpoints')?.level ?? 0;
        if (before) {
            if (hp >= before) return;
            console.log(`TOMB_HIT mode=${mode} hp=${before}->${hp} at=${p?.worldX},${p?.worldZ} points=${s.sdk.getState()?.prayers?.prayerPoints}`);
            off();
            return;
        }
        const pack = s.sdk.getInventory(), item = pack.find(i => i.id === ITEMS[mode].id);
        if (!item || !p || !inGlarialsTomb({ x: p.worldX, z: p.worldZ }) || p.worldZ > 9830 || !pack.some(i => i.id === AMULET)) return;
        // The karambwan takes nothing at 5 Hitpoints or less. A monster has made the loss then.
        if (mode === 'hit' && hp <= 5) {
            console.log(`TOMB_HIT mode=${mode} hp=${hp} at=${p.worldX},${p.worldZ} points=${s.sdk.getState()?.prayers?.prayerPoints}`);
            off();
            return;
        }
        before = hp;
        void s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: ITEMS[mode].option, reason: 'SDK' });
    });
}

if (import.meta.main) {
    const [bot, mode] = process.argv.slice(2);
    if (!bot || !mode || !(mode in ITEMS)) throw new Error('usage: bun scripts/measure/tomb-hit.ts <bot> hit|death');
    const child = Bun.spawn([process.execPath, '--preload', import.meta.path, join(import.meta.dir, '../ironman-live-run/run-module.ts'), bot,
        '--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', 'waterfall'],
    { env: { ...process.env, TOMB_HIT: `${bot}:${mode}`, IRONMAN_PUBLIC_PLAN: 'trial', QUEST_SWEEP_CARRY: `${ITEMS[mode as Mode].id}:1` }, stdio: ['inherit', 'inherit', 'inherit'], windowsHide: true });
    process.exit(await child.exited);
} else if (process.env.TOMB_HIT) {
    const [bot, mode] = process.env.TOMB_HIT.split(':') as [string, Mode];
    openHooks.set(bot.toLowerCase(), async (name, o) => {
        const s = await openBot(name, o);
        forceLoss(s, mode);
        return s;
    });
}

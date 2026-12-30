// Bench worker: Waterfall Quest from the tombstone after a hit that Protect from Melee let through. The case starts at 4 of
// 10 Hitpoints with no food, and the bot drinks one dose of Zamorak potion in the coffin corridor of Glarial's tomb: a
// real loss of Hitpoints, which starts the escape of the HP floor. `stop` runs it with no allowance of low Hitpoints.
// Usage: bun scripts/measure/tomb-hit.ts <bot> [on|stop]
import { openBot } from '../../packages/core/src/bot';
import { hpFloorOf } from '../../packages/core/src/hp-floor';
import { inGlarialsTomb } from '../../packages/workers/src/quest/resume';
import { runWaterfall } from '../generated/waterfall';

const POTIONS = [193, 191, 189];
const AMULET = 295;
const [bot, mode = 'on'] = process.argv.slice(2);
process.env.IRONMAN_LIVE_STAGE = '1';
const s = await openBot(bot!);
let sips = 0, before = 0;
s.onTick(() => {
    if (mode === 'stop') hpFloorOf(s)?.configure({ plannedLowHp: undefined });
    const p = s.sdk.getState()?.player, pack = s.sdk.getInventory();
    const hp = s.sdk.getSkill('Hitpoints')?.level ?? 0;
    if (sips === 1 && hp < before) { sips = 2; console.log(`TOMB_HIT hp=${hp}/${s.sdk.getSkill('Hitpoints')?.baseLevel} at=${p?.worldX},${p?.worldZ}`); }
    if (sips || !p || !inGlarialsTomb({ x: p.worldX, z: p.worldZ }) || p.worldZ > 9830 || !pack.some(i => i.id === AMULET)) return;
    const dose = pack.find(i => POTIONS.includes(i.id));
    if (!dose) return;
    sips = 1;
    before = hp;
    void s.direct({ type: 'useInventoryItem', slot: dose.slot, optionIndex: 1, reason: 'SDK' });
});
(s as { questFrom?: number }).questFrom = 4;
(globalThis as { QUEST_SESSION?: unknown }).QUEST_SESSION = s;
await runWaterfall();

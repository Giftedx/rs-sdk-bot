// Oaks in the low Wilderness with a helper that throws knives: one roll each 2 ticks. The rule is in packages/workers/src/gather/oak-beat.ts.
// Usage: bun scripts/measure/wood-knife-beat.ts <woodcutter> <helper> [ROLLS=n] [LEVEL=n] [CAP=ticks] [BEAT_TRACE=ticks]
import { waitTicks } from '../../packages/core/src/ticks';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import { KnifeThrower, missilesOn, readyChopper, readyThrower, runOakBeat } from '../../packages/workers/src/gather/oak-beat';
import { finish, openHelperAndMain } from '../gathering-specialist-lib';

const [name, helperName] = process.argv.slice(2);
if (!name || !helperName) throw Error('usage: bun scripts/measure/wood-knife-beat.ts <woodcutter> <helper>');
const args = Object.fromEntries(process.argv.slice(4).filter(a => a.includes('=')).map(a => a.split('=') as [string, string]));
const ROLLS = Number(args.ROLLS ?? Infinity), GOAL = xpForLevel(Number(args.LEVEL ?? 99)), CAP = Number(args.CAP ?? 3200);
// The prayer guard flicks prayers and sends the attack again, which takes the 5 inputs of a tick. This route holds one prayer
// itself, and the helper throws only while that prayer is on. The eat guard and the floor of Hitpoints stay on.
process.env.PRAYER_GUARD ??= '0';
const { main, helper, stopped } = await openHelperAndMain(name, helperName);
if (!helper) throw Error('wood-knife-beat needs the helper in this process');
let ok = false, detail = '';
try {
    await Promise.all([readyChopper(main), readyThrower(helper)]);
    const thrower = new KnifeThrower(helper, main.name, () => missilesOn(main)), end = main.tick() + CAP;
    const begin = main.tick();
    const off = helper.onTick(() => void thrower.step());
    const res = await runOakBeat(main, { stop: () => stopped() || main.tick() >= end, done: (rolls, xp) => rolls >= ROLLS || xp >= GOAL, trace: Number(args.BEAT_TRACE ?? 0) });
    off();
    console.log(`THROWS ${thrower.at.map(t => t - begin).join(' ')}\nCLICKS ${thrower.clicks.map(t => t - begin).join(' ')}`);
    const ranged = helper.sdk.getSkill('Ranged'), xp = main.sdk.getSkillXp('Woodcutting') ?? 0;
    ok = (res.rolls >= ROLLS || xp >= GOAL) && res.damage === 0 && ranged?.baseLevel === 1;
    detail = `beatTicks=${res.ticks} perRoll=${(res.ticks / Math.max(1, res.rolls)).toFixed(3)} xp=${xp} throws=${thrower.throws} holds=${thrower.holds} helperRangedXp=${ranged?.experience} hp=${main.sdk.getState()?.player?.hp} pray=${main.sdk.getSkill('Prayer')?.level} ${JSON.stringify(res)}`;
    await Promise.all([main, helper].map(s => s.direct({ type: 'walkTo', x: 3006, z: 3531, running: true, reason: 'SDK' })));
    await waitTicks(main, 18);
} catch (e) {
    detail = `error=${e instanceof Error ? e.message : String(e)}`;
}
await finish([main, helper], ok, detail);

// Iron ore at the hobgoblin mine in the Wilderness (level 31) with a helper player that sets the roll of each second rock beside a tile.
// Usage: bun scripts/measure/iron-player-beat.ts <miner> <helper>   [ORES=n] [CAP=ticks] [HITS=0] [BEAT_TRACE=ticks]. HITS=0: knife only.
// The miner's and the helper's loops are in packages/workers/src/gather/iron-beat-run.ts.
import { finish } from '../../packages/core/src/bot';
import { waitTicks } from '../../packages/core/src/ticks';
import { enterMine, IronBeatCaster, MEET, readyMiner, runIronBeat, settleCaster } from '../../packages/workers/src/gather/iron-beat-run';
import { openHelperAndMain, walkWaypointsSafe } from '../gathering-specialist-lib';
import { wearCasterArmour } from '../companion-caster';

const [minerName, helperName] = process.argv.slice(2);
if (!minerName || !helperName) throw Error('usage: bun scripts/measure/iron-player-beat.ts <miner> <helper>');
const args = Object.fromEntries(process.argv.slice(4).filter(a => a.includes('=')).map(a => a.split('=') as [string, string]));
const ORES = Number(args.ORES ?? 200), CAP = Number(args.CAP ?? 1200);
// Both players wait for about 1,100 ticks before the work.
process.env.STALL_TICKS = '3000';
const { main, helper, stopped } = await openHelperAndMain(minerName, helperName);
if (!helper) throw Error('iron-player-beat needs the helper in this process');
let ok = false, detail = '', end = Infinity;
const stop = () => stopped() || main.tick() >= end;
try {
    await wearCasterArmour(helper);
    await settleCaster(helper, stop);
    await readyMiner(main);
    const caster = new IronBeatCaster(helper, main.name), link = { cast: () => void caster.cast(), close: () => {} };
    const off = helper.onTick(() => void caster.step());
    const left = main.tick();
    end = left + CAP;
    await walkWaypointsSafe(main, [[3112, 3560, 4], [3126, 3650, 4], [MEET.x, 3745, 1], [MEET.x, MEET.z, 0]], stop);
    const entered = await enterMine(main, stop), arrive = main.tick() - left;
    if (!entered) throw Error(`the miner did not enter, casts=${caster.casts}`);
    const res = await runIronBeat(main, { stop, done: made => made >= ORES, trace: Number(args.BEAT_TRACE ?? 0), ...(args.HITS === '0' ? {} : { link }) });
    if (typeof off === 'function') off();
    ok = res.made >= ORES;
    detail = `made=${res.made} rate=${res.rate.toFixed(3)} arrive=${arrive} casts=${caster.casts} ${JSON.stringify(res)}`;
    await waitTicks(main, 1);
} catch (e) {
    detail = `error=${e instanceof Error ? e.message : String(e)}`;
}
await finish([main, helper], ok, detail);

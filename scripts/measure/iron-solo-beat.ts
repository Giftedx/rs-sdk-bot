// Iron ore with the knife alone, played by one account with the bronze pickaxe of the tutorial.
// Usage: bun scripts/measure/iron-solo-beat.ts <account> [SITE=zoo|sewer|varrock|rimmington] [ORES=n] [CAP=ticks] [BEAT_TRACE=ticks]
import { initPathfinding, isTileWalkable } from '../../vendor/rs-sdk/sdk/pathfinding';
import { finish, openBot } from '../../packages/core/src/bot';
import { runIronBeat } from '../../packages/workers/src/gather/iron-beat-run';

const SITES: Readonly<Record<string, readonly (readonly [number, number])[]>> = {
    zoo: [[2602, 3233], [2602, 3234], [2602, 3236], [2605, 3233], [2605, 3235], [2605, 3237]],
    sewer: [[2667, 9680], [2667, 9681], [2669, 9684], [2672, 9685], [2673, 9680]],
    varrock: [[3285, 3368], [3285, 3369], [3286, 3369], [3288, 3370]],
    rimmington: [[2968, 3239], [2969, 3240], [2969, 3242], [2971, 3237]],
};
/** pickaxes.obj: mining_rate 7. */
const BRONZE_SWING = 7;
const name = process.argv[2];
if (!name) throw Error('usage: bun scripts/measure/iron-solo-beat.ts <account>');
const args = Object.fromEntries(process.argv.slice(3).filter(a => a.includes('=')).map(a => a.split('=') as [string, string]));
const ORES = Number(args.ORES ?? 200), CAP = Number(args.CAP ?? 1200), rocks = SITES[args.SITE ?? 'zoo']?.map(([x, z]) => ({ x, z }));
if (!rocks) throw Error(`no site ${args.SITE}`);
const s = await openBot(name);
let ok = false, detail = '';
try {
    initPathfinding();
    const blocked = new Set<string>();
    for (const r of rocks) for (let dx = -6; dx <= 6; dx++) for (let dz = -6; dz <= 6; dz++) if (!isTileWalkable(0, r.x + dx, r.z + dz)) blocked.add(`${r.x + dx},${r.z + dz}`);
    const end = s.tick() + CAP, hurt = () => (s.sdk.getSkill('Hitpoints')?.level ?? 10) <= 3;
    const res = await runIronBeat(s, { stop: () => s.tick() >= end || hurt(), done: made => made >= ORES || (s.sdk.getSkill('Mining')?.baseLevel ?? 0) >= 99, rocks, blocked, swing: BRONZE_SWING, trace: Number(args.BEAT_TRACE ?? 0) });
    ok = res.made >= ORES || (s.sdk.getSkill('Mining')?.baseLevel ?? 0) >= 99;
    detail = `rate=${res.rate.toFixed(3)} made=${res.made} ${JSON.stringify(res)}`;
} catch (e) {
    detail = `error=${e instanceof Error ? e.stack ?? e.message : String(e)}`;
}
await finish([s], ok, detail);

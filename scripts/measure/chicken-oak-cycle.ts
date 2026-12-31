// The chop and burn cycle at the Hemenster oak (packages/workers/src/gather/chicken-oak.ts): ticks for each burned log.
// Usage: bun scripts/measure/chicken-oak-cycle.ts <account> [FIRES=n] [CAP=ticks]
// Bench: extra:iron-fm-cycle, and extra:iron-fm-cycle-late with late clicks.
import { finish, openBot } from '../../packages/core/src/bot';
import { waitTicks } from '../../packages/core/src/ticks';
import { initPathfinding, isFlagged } from '../../vendor/rs-sdk/sdk/pathfinding';
import { chopAndBurn, gather, hitLog, tagChickens, theGrid } from '../../packages/workers/src/gather/chicken-oak';

const name = process.argv[2];
if (!name) throw Error('usage: bun scripts/measure/chicken-oak-cycle.ts <account>');
const args = Object.fromEntries(process.argv.slice(3).filter(a => a.includes('=')).map(a => a.split('=') as [string, string]));
const FIRES = Number(args.FIRES ?? 100), CAP = Number(args.CAP ?? 1500);
const s = await openBot(name);
let ok = false, detail = '';
try {
    await waitTicks(s, 3);
    initPathfinding();
    const start = s.tick(), grid = theGrid(isFlagged), hits = hitLog(s), log = (l: string) => console.log(`${s.tick() - start} ${l}`);
    const pair = await tagChickens(s, log);
    await gather(s, grid, hits, pair, log);
    const setup = s.tick() - start, fm0 = s.sdk.getSkillXp('Firemaking') ?? 0;
    const lit = () => Math.round(((s.sdk.getSkillXp('Firemaking') ?? 0) - fm0) / 1500);
    const r = await chopAndBurn(s, grid, hits, pair, () => lit() >= FIRES || s.tick() - start >= CAP, log);
    const fires = lit(), perLog = r.ticks / Math.max(1, fires);
    ok = fires >= FIRES && hits.damage() === 0;
    detail = `ticks=${r.ticks} fires=${fires} ticksPerFire=${perLog.toFixed(2)} setup=${setup} ${JSON.stringify(r)} damage=${hits.damage()} wc=${s.sdk.getSkill('Woodcutting')?.baseLevel} fm=${s.sdk.getSkill('Firemaking')?.baseLevel}`;
} catch (e) {
    detail = `error=${e instanceof Error ? e.stack ?? e.message : String(e)}`;
}
await finish([s], ok, detail);

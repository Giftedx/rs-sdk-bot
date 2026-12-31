// The chop beat of two chickens at the Hemenster oak (packages/workers/src/gather/chicken-oak.ts): ticks of a standing tree only.
// Usage: bun scripts/measure/chicken-oak.ts <account> [TICKS=n] [TRACE=ticks]
// Bench: extra:iron-fm-chickens, and extra:iron-fm-chickens-late with late clicks.
import { finish, openBot } from '../../packages/core/src/bot';
import { waitTicks } from '../../packages/core/src/ticks';
import { initPathfinding, isFlagged } from '../../vendor/rs-sdk/sdk/pathfinding';
import { chopBeat, gather, hitLog, oakTree, tagChickens, theGrid } from '../../packages/workers/src/gather/chicken-oak';

const name = process.argv[2];
if (!name) throw Error('usage: bun scripts/measure/chicken-oak.ts <account>');
const args = Object.fromEntries(process.argv.slice(3).filter(a => a.includes('=')).map(a => a.split('=') as [string, string]));
const TICKS = Number(args.TICKS ?? 200), TRACE = Number(args.TRACE ?? 0);
const s = await openBot(name);
let ok = false, detail = '';
try {
    await waitTicks(s, 3);
    const start = s.tick(), hits = hitLog(s), log = (l: string) => console.log(`${s.tick() - start} ${l}`);
    initPathfinding();
    const grid = theGrid(isFlagged);
    const pair = await tagChickens(s, hits, log);
    const led = await gather(s, grid, hits, pair, log);
    const setup = s.tick() - start, xp0 = s.sdk.getSkillXp('Woodcutting') ?? 0, from = s.tick(), seenHits = hits.ticks.length;
    let chop = 0, down = 0, swings = 0, logs = 0, xp = xp0;
    while (chop < TICKS && s.tick() - from < 3 * TICKS) {
        const now = s.tick(), up = !!oakTree(s), sent = chopBeat(s, hits);
        const said = (s.sdk.getState()?.gameMessages ?? []).filter(m => m.tick === now).map(m => m.text);
        swings += said.filter(m => /^You swing your axe/i.test(m)).length;
        if ((s.sdk.getSkillXp('Woodcutting') ?? 0) > xp) { xp = s.sdk.getSkillXp('Woodcutting')!; logs++; }
        if (up) chop++; else down++;
        if (now - from < TRACE) {
            const npcs = (s.sdk.getState()?.nearbyNpcs ?? []).filter(n => pair.includes(n.index)).map(n => `${n.index}@${n.tileX},${n.tileZ}/${n.targetIndex}`);
            const me = s.sdk.getState()!.player!;
            log(`me=${me.worldX},${me.worldZ} up=${up ? 1 : 0} hit=${hits.ticks.filter(h => h.tick === now).map(h => h.from).join('+') || '-'} sent=${sent} ${npcs.join(' ')} ${said.join('|')}`);
        }
        await waitTicks(s, 1);
    }
    const ran = hits.ticks.slice(seenHits), share = pair.map(i => ran.filter(h => h.from === i).length);
    const stay = pair.filter(i => ran.some(h => h.from === i && h.tick > s.tick() - 45)).length;
    const perTick = swings / Math.max(1, chop);
    ok = chop >= TICKS && pair.length === 2 && perTick >= 0.44 && hits.damage() === 0;
    detail = `chopTicks=${chop} downTicks=${down} rolls=${swings} rollsPerTick=${perTick.toFixed(3)} logs=${logs} xp=${xp - xp0} damage=${hits.damage()} hits=${share.join('/')} stay=${stay} setup=${setup} gather=${led} level=${s.sdk.getSkill('Woodcutting')?.baseLevel}`;
} catch (e) {
    detail = `error=${e instanceof Error ? e.stack ?? e.message : String(e)}`;
}
await finish([s], ok, detail);

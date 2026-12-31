// The oaks south of Falador with one rat that sets the rolls, played by one account. The rule is in packages/workers/src/gather/rat-oaks.ts.
// Usage: bun scripts/measure/rat-oaks.ts <account> [ROLLS=n] [CAP=ticks] [BEAT_TRACE=ticks] [LURE_LIMITS=ticks,ticks]
// Bench: extra:rat-oaks-short, extra:rat-oaks-short-late with late clicks, extra:rat-oaks-short-retry with a first lure that fails, and
// extra:rat-oaks-short-alone without the rat.
import { finish, openBot } from '../../packages/core/src/bot';
import { readyBow, runRatOaks, takeRat } from '../../packages/workers/src/gather/rat-oaks-run';

const name = process.argv[2];
if (!name) throw Error('usage: bun scripts/measure/rat-oaks.ts <account>');
const args = Object.fromEntries(process.argv.slice(3).filter(a => a.includes('=')).map(a => a.split('=') as [string, string]));
const ROLLS = Number(args.ROLLS ?? 120), CAP = Number(args.CAP ?? 900), TRACE = Number(args.BEAT_TRACE ?? 0);
const s = await openBot(name);
let ok = false, detail = '';
try {
    const start = s.tick(), end = start + CAP, stop = () => s.tick() >= end;
    await readyBow(s);
    const taken = await takeRat(s, stop, TRACE ? l => console.log(l) : undefined, args.LURE_LIMITS?.split(',').map(Number)), ready = s.tick() - start, xp0 = s.sdk.getSkillXp('Woodcutting') ?? 0;
    const res = await runRatOaks(s, taken.index, { stop, done: rolls => rolls >= ROLLS, trace: TRACE });
    ok = res.rolls >= ROLLS && res.damage === 0 && (taken.index < 0 || !res.lost);
    detail = `beatTicks=${res.ticks} perRoll=${(res.ticks / Math.max(1, res.rolls)).toFixed(3)} ready=${ready} lure=${taken.lure} xp=${(s.sdk.getSkillXp('Woodcutting') ?? 0) - xp0} ${JSON.stringify(res)}`;
} catch (e) {
    detail = `error=${e instanceof Error ? e.stack ?? e.message : String(e)}`;
}
await finish([s], ok, detail);

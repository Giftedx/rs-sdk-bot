// Willows north of Lumbridge with a duck that sets the rolls, played by one account. The rule is in packages/workers/src/gather/duck-beat.ts.
// Usage: bun scripts/measure/duck-beat.ts <account> [ROLLS=n] [CAP=ticks] [BEAT_TRACE=ticks]
import { finish, openBot } from '../../packages/core/src/bot';
import { readyBow, runDuckBeat } from '../../packages/workers/src/gather/duck-beat';

const name = process.argv[2];
if (!name) throw Error('usage: bun scripts/measure/duck-beat.ts <account>');
const args = Object.fromEntries(process.argv.slice(3).filter(a => a.includes('=')).map(a => a.split('=') as [string, string]));
const ROLLS = Number(args.ROLLS ?? 120), CAP = Number(args.CAP ?? 500);
const s = await openBot(name);
let ok = false, detail = '';
try {
    await readyBow(s);
    const end = s.tick() + CAP, xp0 = s.sdk.getSkillXp('Woodcutting') ?? 0;
    const res = await runDuckBeat(s, { stop: () => s.tick() >= end, done: rolls => rolls >= ROLLS, trace: Number(args.BEAT_TRACE ?? 0) });
    ok = res.rolls >= ROLLS && res.damage === 0;
    detail = `beatTicks=${res.ticks} perRoll=${(res.ticks / Math.max(1, res.rolls)).toFixed(3)} xp=${(s.sdk.getSkillXp('Woodcutting') ?? 0) - xp0} ${JSON.stringify(res)}`;
} catch (e) {
    detail = `error=${e instanceof Error ? e.stack ?? e.message : String(e)}`;
}
await finish([s], ok, detail);

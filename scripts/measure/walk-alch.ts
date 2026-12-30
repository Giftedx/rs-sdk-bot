// Bench worker: what High Alchemy on a walk costs the walk. It walks from Ardougne south bank to Seers bank and back
// (goTo, no teleport runes held). `alch` casts on the bows of the pack on the way (startWalkAlch); `plain` only walks.
// Usage: bun scripts/measure/walk-alch.ts <bot> <plain|alch>
import { accountOf, finish, getWorld, openBot } from '../../packages/core/src/bot';
import { goTo } from '../../packages/core/src/walk';
import { startWalkAlch } from '../../packages/workers/src/bank-artisan/magic';

const [bot, mode] = process.argv.slice(2);
if (!bot || (mode !== 'plain' && mode !== 'alch')) {
    console.log('RESULT fail usage: bun scripts/measure/walk-alch.ts <bot> <plain|alch>');
    process.exit(2);
}
const LEGS = [{ x: 2725, z: 3491, level: 0 }, { x: 2655, z: 3283, level: 0 }];

const s = await openBot(bot).catch(e => finish([], false, `login: ${String(e)}`));
const alch = mode === 'alch' ? startWalkAlch(s, { items: ['willow_longbow'], max: 200 }) : undefined;
const xp0 = s.sdk.getSkillXp('Magic') ?? 0;
// The ticks that moved the player fewer than 2 tiles: [tick, tiles moved, x, z].
const slow: number[][] = [];
let at = s.sdk.getState()?.player;
s.onTick(() => {
    const p = s.sdk.getState()?.player;
    if (p && at) {
        const moved = Math.max(Math.abs(p.worldX - at.worldX), Math.abs(p.worldZ - at.worldZ));
        if (moved < 2) slow.push([s.tick(), moved, p.worldX, p.worldZ]);
    }
    at = p;
});
// Every action with its tick and place, for the tick that stopped the player.
const sent: string[] = [];
const direct = s.direct.bind(s);
s.direct = (async (a: { type: string; x?: number; z?: number }) => {
    const p = s.sdk.getState()?.player;
    sent.push(`${s.tick()} ${p?.worldX},${p?.worldZ} ${a.type}${a.x ? ` ${a.x},${a.z}` : ''}`);
    return direct(a as never);
}) as typeof s.direct;
const legs: { ticks: number; casts: number; energy: number }[] = [];
let failure = '';
try {
    const world = await getWorld();
    for (const to of LEGS) {
        const t0 = s.tick(), c0 = alch?.casts() ?? 0;
        const r = await goTo(s, world, to, accountOf(s));
        legs.push({ ticks: s.tick() - t0, casts: (alch?.casts() ?? 0) - c0, energy: s.sdk.getState()?.player?.runEnergy ?? -1 });
        if (!r.ok) { failure = `leg to ${to.x},${to.z}: ${JSON.stringify(r)}`; break; }
    }
} catch (e) { failure = String(e); }
const casts = alch?.stop() ?? 0;
const ticks = legs.reduce((n, l) => n + l.ticks, 0);
console.log(`WALK_ALCH ${JSON.stringify({ mode, ticks, casts, magicXp: (s.sdk.getSkillXp('Magic') ?? 0) - xp0, legs })}`);
console.log(`WALK_ALCH_SLOW ${JSON.stringify(slow)}`);
console.log(`WALK_ALCH_SENT ${sent.join(' | ')}`);
await finish([s], !failure, failure || `walk-alch ${mode} ticks=${ticks} casts=${casts}`);

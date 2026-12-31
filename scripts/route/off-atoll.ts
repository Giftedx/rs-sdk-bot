// Brings an account that stands on Ape Atoll with the greegree on home to Camelot: the shop trip of Monkey Madness with nothing to buy.
// Usage: bun scripts/route/off-atoll.ts <account> . Throw-away play branch, never merge.
import { countById } from '../../packages/core/src/inventory-count';
import { mmPlace } from '../../packages/workers/src/quest/mm-helpers';
import { openQuest } from '../generated/quest-lib';
import { runQuestMM } from '../generated/quest-mm';

const name = process.argv[2];
if (!name) { console.error('RESULT fail usage: off-atoll.ts <account>'); process.exit(2); }
let q = await openQuest({ cap: 400, eatAt: 50, name });
try {
    const at = q.pos(), held = (id: number) => countById(q.st()?.inventory ?? [], id), start = q.s.tick();
    if (!at || !['village', 'landing', 'cell', 'temple'].includes(mmPlace({ x: at.worldX, z: at.worldZ, level: at.level }) as string)) await q.end(false, 'off-atoll: the account is not on Ape Atoll');
    else if (held(563) < 1 || held(556) < 5) await q.end(false, 'off-atoll: no runes for Camelot Teleport');
    else {
        await runQuestMM({ session: q.s, keepAlive: true, shop: [] });
        const p = q.pos(), home = !!p && p.level === 0 && Math.abs(p.worldX - 2757) <= 25 && Math.abs(p.worldZ - 3478) <= 25;
        console.log(`OFF_ATOLL ${JSON.stringify({ home, at: p, hp: q.st()?.player?.hp, coins: held(995), laws: held(563), ticks: q.s.tick() - start })}`);
        await q.end(home, `off-atoll home=${home}`);
    }
} catch (e) { await q.fail(`off-atoll ${String(e).slice(0, 200)}`); }

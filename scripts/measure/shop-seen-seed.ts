// Writes practice shop-seen opens of one shop shelf before a bench step, as a live record would hold them: `opens` opens
// a minute apart, the last one `ageHours` before now, with the item stocked (count 1) on every `stockedEvery`-th open
// and 0 on the others. A practice world keeps its shelves stocked, so only the record makes the shelf camped. The step
// replaces the shop's practice record, so an earlier case on the same runner leaves nothing in it.
// Usage: bun scripts/measure/shop-seen-seed.ts <bot> <shop slug> <itemId> <opens> <stockedEvery> <ageHours>
import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { appendShopSeen, shopSeenDir } from '../../packages/core/src/shop-seen';

const [bot, shop, itemArg, opensArg, everyArg, ageArg] = process.argv.slice(2);
if (!bot || !shop || !itemArg || !opensArg || !everyArg || !ageArg) {
    console.log('RESULT fail usage: shop-seen-seed.ts <bot> <shop slug> <itemId> <opens> <stockedEvery> <ageHours>');
    process.exit(2);
}
const itemId = Number(itemArg), opens = Number(opensArg), every = Number(everyArg), last = Date.now() - Number(ageArg) * 3_600_000;
rmSync(join(shopSeenDir('localhost:8888'), `${shop}.jsonl`), { force: true });
let stocked = 0;
for (let i = 0; i < opens; i++) {
    const count = every > 0 && i % every === 0 ? 1 : 0;
    stocked += count;
    appendShopSeen('localhost:8888', { at: last - (opens - 1 - i) * 60_000, tick: 0, bot, shop, items: [{ id: itemId, name: String(itemId), count }] });
}
console.log(`RESULT ok shop-seen-seed shop=${shop} item=${itemId} opens=${opens} stocked=${stocked}`);

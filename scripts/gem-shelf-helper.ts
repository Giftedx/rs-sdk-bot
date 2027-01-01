// The helper of scripts/iron-crafting-gems.ts: a normal account that stands at the gem trader of Al Kharid with noted uncut gems and keeps at
// most 3 of each on the shelf while the buyer is in view (packages/workers/src/gather/gem-shelf.ts). It never trades and never drops an item.
// Usage: bun scripts/gem-shelf-helper.ts <helper> BUYER=<account> [GEMS=590] [CAP=ticks] [TRACE=ticks]
import { existsSync } from 'node:fs';
import { initPathfinding } from '../vendor/rs-sdk/sdk/pathfinding';
import { finish, openBot } from '../packages/core/src/bot';
import { countById } from '../packages/core/src/inventory-count';
import { isProtectedIronmanName } from '../packages/core/src/ironman-accounts';
import { GEM_TRADER_AT, runGemHelper, UNCUT_EMERALD, UNCUT_EMERALD_NOTE } from '../packages/workers/src/gather/gem-shelf';
import { walkWaypointsSafe } from './gathering-specialist-lib';

const account = process.argv[2], args = Object.fromEntries(process.argv.slice(3).filter(a => a.includes('=')).map(a => a.split('=') as [string, string]));
const buyer = args.BUYER;
if (!account || !buyer) throw Error('usage: bun scripts/gem-shelf-helper.ts <helper> BUYER=<account>');
if (isProtectedIronmanName(account)) throw Error(`${account} is an Iron Man account and never serves another account`);
const CAP = Number(args.CAP ?? 12_000), TRACE = Number(args.TRACE ?? 0), GEMS = Number(args.GEMS ?? 590);
// The wait for the buyer is no stall: packages/core/src/bot/rules.ts ends a session after 900 ticks without progress. CAP ends this one.
process.env.STALL_TICKS ??= '0';
const s = await openBot(account);
const t0 = s.tick(), stop = () => existsSync(`.practice/stop-${account}`) || existsSync('.practice/stop-all') || s.tick() - t0 >= CAP;
let ok = false, detail = '';
try {
    initPathfinding();
    const emeralds = countById(s.sdk.getInventory(), UNCUT_EMERALD) + countById(s.sdk.getInventory(), UNCUT_EMERALD_NOTE);
    if (emeralds < GEMS) throw Error(`${emeralds} uncut emeralds in the pack, and one run needs ${GEMS}`);
    await walkWaypointsSafe(s, [[GEM_TRADER_AT.x, GEM_TRADER_AT.z, 2]], stop);
    console.log(`READY helper at the gem trader with ${emeralds} uncut emeralds for ${buyer}`);
    const res = await runGemHelper(s, buyer, { stop, trace: l => { if (s.tick() - t0 < TRACE) console.log(l); } });
    ok = true;
    detail = `sold=${res.sold}`;
} catch (e) {
    detail = `error=${e instanceof Error ? e.message : String(e)}`;
}
await finish([s], ok, `${detail} ticks=${s.tick() - t0}`);

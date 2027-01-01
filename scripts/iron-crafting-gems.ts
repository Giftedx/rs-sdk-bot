// Crafting 99 of one new Iron Man account at the gem trader of Al Kharid, with a normal account that sells uncut gems into the shop
// (packages/workers/src/gather/gem-shelf.ts). This is the only Iron Man run that may buy gems of a helper: it serves the Crafting board alone.
// Usage: bun scripts/iron-crafting-gems.ts <account> [HELPER=name] [CAP=ticks] [TRACE=ticks]
// HELPER plays the helper in this process, for practice. Live, scripts/gem-shelf-helper.ts plays it in its own process.
import { existsSync } from 'node:fs';
import { initPathfinding } from '../vendor/rs-sdk/sdk/pathfinding';
import { finish, openBot } from '../packages/core/src/bot';
import type { Session } from '../packages/core/src/inprocess';
import { countById } from '../packages/core/src/inventory-count';
import { attachOwnKillLootGuard } from '../packages/core/src/loot';
import { xpForLevel } from '../packages/core/src/xp-curve';
import { CHISEL, GEM_TRADER_AT, runGemBuyer, runGemHelper } from '../packages/workers/src/gather/gem-shelf';
import { attachIronmanShopGuard, readIronmanShopSaving } from '../packages/workers/src/market/ironman-shop-guard';
import { walkWaypointsSafe } from './gathering-specialist-lib';

const account = process.argv[2];
if (!account) throw Error('usage: bun scripts/iron-crafting-gems.ts <account> [HELPER=name]');
const args = Object.fromEntries(process.argv.slice(3).filter(a => a.includes('=')).map(a => a.split('=') as [string, string]));
const CAP = Number(args.CAP ?? 1_600), TRACE = Number(args.TRACE ?? 0);
const halted = () => existsSync(`.practice/stop-${account}`) || existsSync('.practice/stop-all');
let over = false;
const helper: Session | undefined = args.HELPER ? await openBot(args.HELPER) : undefined;
const s = await openBot(account);
attachOwnKillLootGuard(s, { log: l => console.log(l) });
const guard = attachIronmanShopGuard(s, { account });
const t0 = s.tick(), stop = () => halted() || s.tick() - t0 >= CAP;
const trace = (l: string) => { if (s.tick() - t0 < TRACE) console.log(l); };
const marks: string[] = [];
const mark = (name: string) => { marks.push(`${name}=${s.tick() - t0}`); console.log(`MARK ${name} t=${s.tick() - t0} xp=${s.sdk.getSkillXp('Crafting')} coins=${countById(s.sdk.getInventory(), 995)}`); };
let ok = false, detail = '';
const served = helper ? runGemHelper(helper, account, { stop: () => over || halted(), trace }).catch(e => { console.log(`WARN helper: ${String(e)}`); return { sold: 0 }; }) : undefined;
try {
    initPathfinding();
    await walkWaypointsSafe(s, [[GEM_TRADER_AT.x, GEM_TRADER_AT.z, 2]], stop);
    if (!countById(s.sdk.getInventory(), CHISEL)) throw Error('no chisel at the gem trader');
    mark('trader');
    const res = await runGemBuyer(s, account, { stop, trace });
    mark('done');
    ok = (s.sdk.getSkillXp('Crafting') ?? 0) >= xpForLevel(99);
    detail = `gemTicks=${res.ticks} cuts=${res.cut}`;
} catch (e) {
    detail = `error=${e instanceof Error ? e.stack ?? e.message : String(e)}`;
}
const total = s.tick() - t0;
over = true;
const sold = await served;
guard();
await finish(helper ? [s, helper] : [s], ok, `level=${s.sdk.getSkill('Crafting')?.baseLevel} xp=${s.sdk.getSkillXp('Crafting')} ticks=${total} shopSaving=${readIronmanShopSaving(account)} helperSold=${sold?.sold ?? '-'} ${marks.join(' ')} ${detail}`);

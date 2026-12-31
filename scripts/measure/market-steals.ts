// The ticks of the stall round of East Ardougne (scripts/thieving-market-lib.ts).
// Usage: bun scripts/measure/market-steals.ts <thief> [helper ...] [GOAL=45] [CAP=600] [TRACE=1]
import { finish, openBot, type Session } from '../../packages/core/src/bot';
import { waitUntil } from '../../packages/core/src/ticks';
import { MarketWatch, robChest, stealMarket } from '../thieving-market-lib';

const args = process.argv.slice(2), names = args.filter(a => !a.includes('='));
const opt = (key: string, fallback: number) => Number(args.find(a => a.startsWith(`${key}=`))?.slice(key.length + 1) ?? fallback);
const helpers: Session[] = [];
for (const name of names.slice(1)) helpers.push(await openBot(name));
let over = false;
const watch = new MarketWatch(helpers);
watch.start();
for (const h of helpers) void waitUntil(h, () => over, { timeoutTicks: 2000 }).catch(() => {});
// The thief of a route comes later than the helpers.
if (helpers[0]) await waitUntil(helpers[0], () => false, { timeoutTicks: opt('LEAD', 40) }).catch(() => {});
const main = await openBot(names[0]!);
const t0 = main.tick(), x0 = main.sdk.getSkillXp('Thieving') ?? 0;
const res = await stealMarket(main, opt('GOAL', 45), () => main.tick() - t0 >= opt('CAP', 600), opt('TRACE', 0) === 1);
const chest = await robChest(main, opt('GOAL', 45), () => main.tick() - t0 >= opt('CAP', 600));
const ticks = main.tick() - t0, ok = (main.sdk.getSkill('Thieving')?.baseLevel ?? 1) >= opt('GOAL', 45);
over = true;
watch.stop();
const gained = (main.sdk.getSkillXp('Thieving') ?? 0) - x0;
await finish([main, ...helpers], ok, `ticks=${ticks} chest=${JSON.stringify(chest)} gained=${gained} perTick=${(gained / Math.max(1, ticks)).toFixed(1)} kills=${watch.kills} ${JSON.stringify(res)}`);

// The rate of pockets on thugs that helpers knock out (scripts/thieving-knockout-lib.ts).
// Usage: bun scripts/measure/knockout-picks.ts <thief> <helper> <helper> <helper> [more helpers] [TICKS=200] [SETUP=600]
import { finish, openBot, type Session } from '../../packages/core/src/bot';
import { waitUntil } from '../../packages/core/src/ticks';
import { KnockoutCrew, MENAPHITE_DEN, pickSleepers } from '../thieving-knockout-lib';

const args = process.argv.slice(2);
const names = args.filter(a => !a.includes('='));
const opt = (key: string, fallback: number) => Number(args.find(a => a.startsWith(`${key}=`))?.slice(key.length + 1) ?? fallback);
const TICKS = opt('TICKS', 200), SETUP = opt('SETUP', 600);
const helpers: Session[] = [];
for (const name of names.slice(1)) helpers.push(await openBot(name));
const main = await openBot(names[0]!);
const all = [main, ...helpers];
const xp = () => main.sdk.getSkillXp('Thieving') ?? 0;
try {
    const crew = new KnockoutCrew(MENAPHITE_DEN, helpers, () => main.tick());
    let over = false;
    for (const h of helpers) void waitUntil(h, () => over, { timeoutTicks: SETUP + TICKS + 100 }).catch(() => {});
    let first = -1;
    const thief = pickSleepers(main, crew, t => { if (first < 0) first = t; });
    crew.start();
    const t0 = main.tick();
    await waitUntil(main, () => crew.ready(thief.watch), { timeoutTicks: SETUP });
    const setup = main.tick() - t0, both = crew.ready(thief.watch);
    const x0 = xp(), t1 = main.tick(), p0 = crew.stats.picks;
    let asleepTicks = 0;
    const count = main.onTick(() => { if (crew.ready(thief.watch)) asleepTicks++; });
    if (both) await waitUntil(main, () => main.tick() - t1 >= TICKS, { timeoutTicks: TICKS + 5 });
    count();
    const gained = xp() - x0, ticks = main.tick() - t1;
    over = true;
    crew.stop(); thief.stop();
    const { log: _log, ...stats } = crew.stats;
    console.log(`RATE thieving ${gained} ${ticks}`);
    const seen = (main.sdk.getState() as any)?.nearbyNpcs?.filter((n: any) => /menaphite/i.test(n.name)).map((n: any) => `${n.index}@${n.tileX ?? n.x},${n.tileZ ?? n.z}/${n.animId}`).join(' ');
    await finish(all, both && gained / ticks >= 1400, `setup=${setup} both=${both} gained=${gained} ticks=${ticks} perTick=${(gained / Math.max(1, ticks)).toFixed(1)} picksInWindow=${crew.stats.picks - p0} bothAsleep=${asleepTicks} ${JSON.stringify(stats)} thugs=${seen}`);
} catch (e) { await finish(all, false, String((e as Error)?.stack ?? e)); }

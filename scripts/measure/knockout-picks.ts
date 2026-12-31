// The rate of pockets on thugs that helpers knock out (scripts/thieving-knockout-lib.ts).
// Usage: bun scripts/measure/knockout-picks.ts <thief> <helper> <helper> <helper> [more helpers] [TICKS=200] [SETUP=600] [DEN=bandits GOAL=65]
import { finish, openBot } from '../../packages/core/src/bot';
import type { Session } from '../../packages/core/src/inprocess';
import { waitUntil } from '../../packages/core/src/ticks';
import { BANDIT_DEN, KnockoutCrew, MENAPHITE_DEN, pickSleepers } from '../thieving-knockout-lib';

const args = process.argv.slice(2);
const names = args.filter(a => !a.includes('='));
const opt = (key: string, fallback: number) => Number(args.find(a => a.startsWith(`${key}=`))?.slice(key.length + 1) ?? fallback);
const TICKS = opt('TICKS', 200), SETUP = opt('SETUP', 600);
/** With a goal level the thief waits for two sleepers, and the result counts the ticks from there to the level. */
const GOAL = opt('GOAL', 0);
const helpers: Session[] = [];
for (const name of names.slice(1)) helpers.push(await openBot(name));
const main = await openBot(names[0]!);
const all = [main, ...helpers];
const xp = () => main.sdk.getSkillXp('Thieving') ?? 0;
try {
    const crew = new KnockoutCrew(args.includes('DEN=bandits') ? BANDIT_DEN : MENAPHITE_DEN, helpers);
    let over = false;
    for (const h of helpers) void waitUntil(h, () => over, { timeoutTicks: SETUP + TICKS + 100 }).catch(() => {});
    let first = -1;
    let thief = GOAL ? undefined : pickSleepers(main, crew, t => { if (first < 0) first = t; });
    crew.start();
    const t0 = main.tick();
    const asleep = () => { const thug = crew.thugs[0]; return thug !== undefined && !crew.sleep.awake(thug, crew.now(main)); };
    await waitUntil(main, asleep, { timeoutTicks: SETUP });
    const setup = main.tick() - t0, down = asleep();
    thief ??= pickSleepers(main, crew);
    const x0 = xp(), t1 = main.tick(), p0 = crew.stats.picks;
    let asleepTicks = 0;
    const count = main.onTick(() => { if (asleep()) asleepTicks++; });
    if (down) await waitUntil(main, () => main.tick() - t1 >= TICKS || (GOAL > 0 && (main.sdk.getSkill('Thieving')?.baseLevel ?? 1) >= GOAL), { timeoutTicks: TICKS + 5 });
    count();
    const gained = xp() - x0, ticks = main.tick() - t1;
    over = true;
    crew.stop(); thief.stop();
    const stats = crew.stats;
    console.log(`RATE thieving ${gained} ${ticks}`);
    const seen = (main.sdk.getState() as any)?.nearbyNpcs?.filter((n: any) => /menaphite/i.test(n.name)).map((n: any) => `${n.index}@${n.tileX ?? n.x},${n.tileZ ?? n.z}/${n.animId}`).join(' ');
    await finish(all, down && (GOAL ? (main.sdk.getSkill('Thieving')?.baseLevel ?? 1) >= GOAL : gained / ticks >= 1400), `setup=${setup} down=${down} gained=${gained} ticks=${ticks} perTick=${(gained / Math.max(1, ticks)).toFixed(1)} picksInWindow=${crew.stats.picks - p0} asleep=${asleepTicks} ${JSON.stringify(stats)} thugs=${seen}`);
} catch (e) { await finish(all, false, String((e as Error)?.stack ?? e)); }

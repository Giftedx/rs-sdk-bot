// Practice only: a stop of the live run that needs a person, and the way out of it, as the controller plays it. The supervisor gets the
// command of the swarm job, and `startable` with the real end record says whether the job starts again. The seed of the route-chain
// job names the part. It is never merged.
// Usage: gh workflow run CI --ref <branch> -f bench_ref=<branch> -f route_chain=ironman-plan-stages -f bench_seeds=1,2,3,4 -f route_args='--no-cache --trace'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { liveStopFile, simStopFile } from '../../packages/core/src/practice-paths';
import { writeFence } from '../../packages/core/src/fleet-lease';
import { leanBunEnv } from '../../packages/core/src/lean-bun-env';
import { cachedReleaseFor, workerEntries } from '../../packages/core/src/worker-release';
import { parseJob, supervisorCommand, workerRouteServiceEnv, botCountEnv, type Job } from '../../packages/fleet/src/swarm';
import { createBot } from '../../packages/practice/src/bots';
import { liveRepairRecord } from '../../packages/fleet/src/live-repair';
import { missionSignature } from '../../packages/core/src/session-mission';
import { startable } from '../../packages/fleet/src/swarm-stop';
import { stateFileFor } from '../ironman-live-run/stage-receipt';
import { goodsOfSave, goodsWithout, withGoods } from './live-goods';
import { startStack } from '../../packages/practice/src/stack';
import { ISOLATED, ISOLATED_ENGINE_ENV } from '../../packages/practice/src/rehearse/types';
import { pointBotAt } from '../../packages/practice/src/rehearse/env';

if (process.env.GITHUB_ACTIONS !== 'true') throw Error('launch-rehearsal.ts edits its checkout: run it on a clean hosted runner');
const root = resolve(import.meta.dir, '..', '..'), arg = (flag: string, other: string) => { const i = process.argv.indexOf(flag); return i < 0 ? other : process.argv[i + 1]!; };
/** One start of the job: its args after the names, its settings, and what the harness does before it (`shelf`: the empty shelf, `die`: seconds from the start of the row to the death, `stop`: seconds from the death to the stop file). */
interface Start { args: readonly string[]; env?: Record<string, string>; shelf?: number | string; refill?: boolean; poison?: boolean; die?: number; stop?: number; kick?: number; stopAfter?: readonly [line: string, seconds: number] }
interface Part { minutes: number; row: string; save: string; without?: readonly number[]; /** The coins that are left. */ coins?: number; /** The item that fills the pack. */ fill?: number; starts: readonly Start[] }
const MM = 'plan-18-monkey-madness', GRAIL = 'plan-32-holy-grail', RESUME = ['--resume'], mark = (stage: string, n: number) => ['--retry-repeat', `${stage}:${n}`];
const SWORDS = [1329, 1331, 1333, 35];
const ORE = '444:1 scripts/aio-skiller.ts mining ore 3000 1 MAX_TRIPS=1 NO_ORE_TICKS=400 HURT_START=1 ORE_PROFILE=gold ORE_SITE=rimmington', BAR = '2357:1 scripts/aio-skiller.ts smithing smelt 2000 gold MAX_MAKE=1 ORE_RESERVE=0 ORDER_MODE=exact';
/** The other settings of stops.md, copied by a script. */
const F = '1891:12 scripts/route/stall-cakes.ts 12 BANK_PACK=1', A = '884:200 scripts/aio-market.ts shop-buy catherby_arrows 1500 ITEMS=^Iron.arrow$ STOCK_TARGET=200 STOP_AT_TARGET=1 BANK_PACK=1 BANK_AT=0 NO_BUY_TICKS=25 FLOAT=2000 COIN_RESERVE=0 MAX_SPEND=2000', P = 'free:8 scripts/aio-logistics.ts bank-all 3092 3243 0', C = '995:3000 scripts/aio-skiller.ts thieving knights TARGET_COINS=3000 TICKS=2000';
const first = (row: string, setting: string) => ({ PLAN_ROW_FIRST: `${row}:1|${setting}` });
const ARROWS = 'plan-45-arrows-own', CANNON = 'plan-66-dwarf-cannon', SHILO = 'plan-25-shilo-village';
const FIRST = { PLAN_ROW_FIRST: `${MM}:1|${ORE}|${BAR}` };
const PARTS: Record<string, Part> = {
    1: { minutes: 170, row: MM, save: 'row-18', without: [2357, 444], starts: [{ args: RESUME }, { args: [...RESUME, ...mark(MM, 1)], env: { PLAN_ROW_FIRST: `${MM}:1|${ORE} EAT_GUARD=0|${BAR}` } },
        { args: [...RESUME, ...mark(MM, 2)], env: FIRST, stopAfter: ['PLAN_ROW_FIRST .*mining ore.*"run":true', 60] }, { args: [...RESUME, ...mark(MM, 3)], env: FIRST, stopAfter: ['PLAN_ROW_FIRST_DONE', 420] }, { args: [...RESUME, ...mark(MM, 4)], env: FIRST }] },
    6: { minutes: 120, row: MM, save: 'row-18', without: [2357, 444], starts: [{ args: RESUME }, { args: [...RESUME, ...mark(MM, 1)], env: FIRST }] },
    7: { minutes: 120, row: MM, save: 'row-18', without: [2357, 444], starts: [{ args: RESUME }, { args: [...RESUME, ...mark(MM, 1)], env: FIRST, poison: true }] },
    2: { minutes: 170, row: GRAIL, save: 'row-32', without: SWORDS, starts: [{ args: RESUME, shelf: 1329 }, { args: [...RESUME, ...mark(GRAIL, 1)], refill: true }] },
    // Food: no fish, and other players keep the shelves of the Gnome Waiter empty.
    8: { minutes: 100, row: MM, save: 'row-18', without: [329, 333], starts: [{ args: RESUME, shelf: '2219@giannerestaurant,2221@giannerestaurant,2223@giannerestaurant,2225@giannerestaurant,2227@giannerestaurant,2229@giannerestaurant,2231@giannerestaurant,2233@giannerestaurant,2235@giannerestaurant,2237@giannerestaurant,2239@giannerestaurant,2241@giannerestaurant,2243@giannerestaurant' }, { args: [...RESUME, ...mark(MM, 1)], env: first(MM, F) }] },
    // Arrows: no arrowtips and no bars, and another player keeps Lowe's shelf empty.
    9: { minutes: 160, row: ARROWS, save: 'row-45', without: [40, 2351, 884], starts: [{ args: RESUME, shelf: '884@archeryshop' }, { args: [...RESUME, ...mark(ARROWS, 1)], env: first(ARROWS, A) }] },
    10: { minutes: 100, row: CANNON, save: 'row-66', fill: 1511, starts: [{ args: RESUME }, { args: [...RESUME, ...mark(CANNON, 1)], env: first(CANNON, P) }] },
    11: { minutes: 120, row: SHILO, save: 'row-25', coins: 25, starts: [{ args: RESUME }, { args: [...RESUME, ...mark(SHILO, 1)], env: first(SHILO, C) }] },
    3: { minutes: 100, row: GRAIL, save: 'row-32', starts: [{ args: RESUME, die: 150, stop: 60 }, { args: [...RESUME, ...mark(GRAIL, 1)] }] },
    5: { minutes: 100, row: GRAIL, save: 'row-32', starts: [{ args: RESUME, die: 150, kick: 120 }, { args: [...RESUME, ...mark(GRAIL, 1)] }] },
    4: { minutes: 170, row: GRAIL, save: 'row-32', without: SWORDS, starts: [{ args: RESUME, shelf: 1329 }, { args: ['--stage', 'plan-28-tourist-trap', ...mark(GRAIL, 1)], refill: true }, { args: [...RESUME, ...mark(GRAIL, 2)] }] },
};
const freeSlots = (pack: readonly (readonly number[])[]) => Array.from({ length: 28 }, (_, i) => i).filter(i => !pack.some(p => p[0] === i));
const ORDER = 'NextSafe', tickMs = 400, part = PARTS[arg('--seed', '')]!, seed = arg('--seed', '');
if (!part) throw Error('no such part');
/** Why the job ends red: a part that did not reach its last row, or a planned fault that was not played. */
let red = 'the part did not end';
const name = 'Reh' + Math.random().toString(36).slice(2, 8), low = name.toLowerCase(), t0 = Date.now();
const say = (what: string, more: unknown = '') => console.log(`LAUNCH ${((Date.now() - t0) / 1000).toFixed(1)}s ${what} ${typeof more === 'string' ? more : JSON.stringify(more)}`);
const edit = (file: string, change: (t: string) => string) => {
    const p = join(root, file), old = readFileSync(p, 'utf8'), next = change(old);
    if (next === old) throw Error(`no change in ${file}`);
    writeFileSync(p, next);
};
// The launch commit, only in this checkout.
edit('packages/core/src/ironman-accounts.ts', t => t.replace(/^(export const PROTECTED_IRONMAN_ACCOUNTS.*)\]\);$/m, `$1, '${low}']);`));
edit('packages/planner/src/ironman-schedule.ts', t => t.replace(/^(export const IRONMAN_ORDER_OF.*) \};$/m, `$1, ${name}: '${ORDER}' };`));
edit('scripts/ironman-live-run/ready-rows.json', t => {
    const j = JSON.parse(t) as { orders: Record<string, unknown> };
    j.orders[ORDER] = { practice: 'rehearsal', cuts: (JSON.parse(readFileSync(join(root, 'packages/planner/src/ironman-seeds.json'), 'utf8')) as { cuts: Record<string, string[]> }).cuts[ORDER] };
    return JSON.stringify(j, null, 1) + '\n';
});
// Five waits of 20 minutes do not fit in the job: the row waits once.
if (seed === '9') edit('packages/workers/src/market/iron-arrow-supply.ts', t => t.replace('LOWE_WAITS = 5;', 'LOWE_WAITS = 1;'));
say('registered', name);
const out = join(root, '.practice', 'route-chain', 'ironman-plan-stages', `seed-${seed}`, 'launch');
mkdirSync(out, { recursive: true });
// The PC has the status folder of its fleet. Without the folder the release check refuses each login.
mkdirSync(join(root, '.practice', 'live', 'status'), { recursive: true });
// The job on the PC has no plan account and no setting of a practice world.
for (const k of ['IRONMAN_PLAN_ACCOUNT', 'IRONMAN_PUBLIC_PLAN', 'ROUTE_CHAIN_HYDRATE_FROM', 'ROUTE_CHAIN_GUESS_JOBS', 'BENCH_SKIP_PLANNERS']) delete process.env[k];
process.env.RANDOM_EVENTS = '0';
const stack = await startStack({ tickMs, xpRate: 25, gateway: false, ports: { engine: ISOLATED.engine, gateway: ISOLATED.gateway }, readyTimeoutMs: 300_000, engineEnv: ISOLATED_ENGINE_ENV, instance: 'launch',
    enginePreload: { module: join(root, 'scripts/measure/launch-world.ts'), env: { SIM_ENGINE_LIVE_SHELVES: '1', SIM_ENGINE_LIVE_CROWD: '1', SIM_EVENT_FILE: join(out, 'world-events.json'), WAY_OUT_DIR: out } } });
for (const k of ['RANDOM_EVENTS', 'GITHUB_ACTIONS', 'CI']) delete process.env[k];
const world = readFileSync(stack.logs.engine, 'utf8').split(/\r?\n/).filter(l => /^(SIM_LIVE_|LAUNCH_WORLD)/.test(l));
say('world', world);
const PORT = ISOLATED.engine;
try {
    if (world.length < 3) throw Error('the world runs without live shelves or without the crowd');
    for (const n of [name, 'Mightyrod', 'ThirdLeg']) pointBotAt((await createBot(n)).envPath, PORT, ISOLATED.gateway, '127.0.0.1');
    const players = join(root, 'vendor/rs-sdk/server/engine/data/players/main'), raw = readFileSync(join(root, `scripts/measure/launch-saves/${part.save}.sav`));
    let less = part.without && goodsWithout(goodsOfSave(raw), new Set(part.without));
    if (part.without && !less) say('the save holds none of', part.without);
    if (part.coins !== undefined) { const g = goodsWithout(goodsOfSave(raw), new Set([995]))!; less = { ...g, pack: [...g.pack, [freeSlots(g.pack)[0]!, 995, part.coins]] }; }
    if (part.fill) { const g = goodsOfSave(raw); less = { ...g, pack: [...g.pack, ...freeSlots(g.pack).map((slot): [number, number, number] => [slot, part.fill!, 1])] }; }
    if (less) say('goods', { pack: less.pack.length, coins: less.pack.concat(less.bank).filter(i => i[1] === 995).reduce((n, i) => n + i[2], 0) });
    mkdirSync(players, { recursive: true });
    writeFileSync(join(players, `${low}.sav`), less ? withGoods(raw, less) : raw);
    // The rows before this one have passed.
    const planned = Bun.spawnSync(['bun', '-e', `const p = await import('./scripts/ironman-live-run/plan-stages.ts'); console.log('IDS ' + JSON.stringify(p.planStages().map(x => x.id)));`], { cwd: root, env: { ...process.env, IRONMAN_PLAN_ACCOUNT: name } });
    const ids = JSON.parse(/^IDS (.*)$/m.exec(planned.stdout.toString())?.[1] ?? '[]') as string[], at = ids.indexOf(part.row), last = ids[at + 1];
    if (at < 0 || !last) throw Error(`no row ${part.row} in ${ids.length} rows: ${planned.stderr.toString().slice(-300)}`);
    const live = join(root, '.practice', 'ironman-live-run'), passed = (stage: string) => ({ status: 'passed', receipt: { pass: true, account: name, alt: 'Mightyrod', stage } });
    mkdirSync(live, { recursive: true });
    writeFileSync(stateFileFor(live, name, 'Mightyrod'), JSON.stringify({ account: name, alt: 'Mightyrod', stages: Object.fromEntries(ids.slice(0, at).map(id => [id, passed(id)])) }));
    say('state', { passed: at, row: part.row, last });
    const stops = [liveStopFile(name), simStopFile(name)], end = t0 + part.minutes * 60_000, shelf = join(out, 'empty-shelf'), dieFile = join(out, 'die');
    const jobOf = (s: Start): Job => ({ account: name, script: 'scripts/ironman-live-run/live-runner.ts', role: 'rehearsal', goal: 'way out', maxRestarts: 0, enabled: true, repeat: false,
        args: ['--account', name, '--alt', 'Mightyrod', '--arrav-alt', 'ThirdLeg', '--plan', 'optimized', ...s.args, '--ready-only'], ...(s.env ? { env: s.env } : {}) });
    let over = '', record: Parameters<typeof startable>[2] = new Map();
    const verdict = (what: string, job: Job, stopped = false) => { const v = startable([name], false, record, () => 1e9, undefined, missionSignature(job), () => stopped, undefined, 'same', undefined, undefined, () => true); say(`controller ${what}`, v.start.length ? 'STARTS' : `waits: ${v.blocked[name]}`); return v.start.length > 0; };
    for (const [n, s] of part.starts.entries()) {
        const start = n + 1, job = jobOf(s), parsed = parseJob(job);
        if ('error' in parsed) throw Error(parsed.error);
        if (s.shelf) writeFileSync(shelf, String(s.shelf));
        if (s.refill) rmSync(shelf, { force: true });
        if (s.poison) { writeFileSync(join(out, 'poison'), low); say('act', 'poison at the login'); }
        if (n) { const had = stops.some(f => existsSync(f)); if (had) verdict('with the stop file', job, true); for (const f of stops) rmSync(f, { force: true }); verdict('with the args of the ended run', jobOf(part.starts[n - 1]!)); }
        if (!verdict(`with ${job.args!.slice(7).join(' ')}${s.env ? ' and its setting' : ''}`, job)) red = 'the controller does not start the job';
        const holder = `swarm:${crypto.randomUUID()}`, entries = workerEntries(job.script, job.args ?? [], root), cmd = supervisorCommand(parsed, parsed.accounts);
        const log = join(out, `start-${start}.log`), fd = openSync(log, 'a');
        const env = leanBunEnv({ ...process.env, ...workerRouteServiceEnv(process.env, {}), ...(s.env ?? {}), SWARM_LEASE_HOLDER: holder,
            WORKER_RELEASE: cachedReleaseFor(entries, root), WORKER_ENTRY: entries.join(','), DEMO_OK: '1', BOT_ROLE: job.role, BOT_GOAL: job.goal, STANDING: '', ...botCountEnv(parsed.accounts) });
        const lease = () => writeFence(root, holder, Date.now() + 3_600_000);
        lease();
        say(`start ${start}`, cmd.join(' ').replaceAll(name, 'NAME'));
        const child = Bun.spawn(cmd, { cwd: root, env: env as Record<string, string>, stdout: fd, stderr: fd });
        const stop = (why: string) => { asked = Date.now(); for (const f of stops) { mkdirSync(dirname(f), { recursive: true }); writeFileSync(f, `way out: ${why}\n`); } say('stop file', why); };
        let asked = 0, row = '', since = 0, beat = Date.now(), armed = false, died = 0, lineAt = 0, kicked = false;
        const timer = setInterval(() => {
            const text = readFileSync(log, 'utf8'), now = [...text.matchAll(/>>> Starting (plan-[\w-]+)/g)].at(-1)?.[1] ?? '';
            if (now !== row) { row = now; since = Date.now(); say('row', row); }
            if (Date.now() - beat > 600_000) { beat = Date.now(); lease(); }
            if (asked) { if (Date.now() - asked > 500_000) { say('KILLED: no end 500 s after the stop file'); child.kill(); } return; }
            if (row === last || Date.now() > end) { over = row === last ? 'the row passed' : 'the time is over'; stop(over); return; }
            if (s.die && !armed && row === part.row && Date.now() - since > s.die * 1000) { armed = true; writeFileSync(dieFile, low); say('act', 'die'); }
            if (armed && !died && !existsSync(dieFile)) died = Date.now();
            const seen = s.stopAfter && [...text.split('\n')].some(l => new RegExp(s.stopAfter![0]).test(l));
            if (seen && !lineAt) lineAt = Date.now();
            if (s.stopAfter && lineAt && Date.now() - lineAt > s.stopAfter[1] * 1000) stop(`a stop ${s.stopAfter[1]} s after ${s.stopAfter[0]}`);
            if (died && s.kick && !kicked && Date.now() - died > s.kick * 1000) { kicked = true; writeFileSync(join(out, 'kick'), low); say('act', 'the server logs the account out'); }
            if (died && s.stop && Date.now() - died > s.stop * 1000) stop('a planned hold after the death');
        }, 1_000);
        const code = await child.exited;
        clearInterval(timer);
        closeSync(fd);
        const text = readFileSync(log, 'utf8').split(/\r?\n/), lastOf = (re: RegExp) => text.findLast(l => re.test(l));
        const reason = /^SUPERVISE end (.*?)\s*$/.exec(lastOf(/^SUPERVISE end /) ?? '')?.[1] ?? `exit ${code}`;
        const repair = liveRepairRecord({ endReason: reason, script: job.script, result: lastOf(/^RESULT /), runnerLine: lastOf(/^\[live-runner\]/), attempts: 0 });
        record = new Map([[name, { reason, at: Date.now(), revision: missionSignature(job), release: 'same', ...(repair ? { repair } : {}) }]]);
        say(`end ${start}`, { code, row, reason, repair, afterStopSec: asked ? (Date.now() - asked) / 1000 : null });
        for (const l of text.filter(l => /^\[live-runner\] (?!Receipt)|^RESULT|^SUPERVISE|REFUSED|_FAILED|^STAGE_LEDGER|STALL_RERUN|session ended|^DEATH|^PLAN_ROW_(?!STEP_START|PROVISIONED|SKIP)/.test(l))) console.log(`  ${l.slice(0, 330).replaceAll(name, 'NAME')}`);
        if (over) break;
        await Bun.sleep(5_000);
    }
    say('over', over ||= 'the last start ended before the row passed');
    red = over === 'the row passed' ? '' : over;
    if (red) say('RED', red);
} catch (e) { say('FAILED', String(e)); } finally {
    if (existsSync(stack.logs.engine)) writeFileSync(join(out, 'engine.log'), readFileSync(stack.logs.engine));
    await Bun.$`cp -r ${join(root, '.practice', 'ironman-live-run')} ${join(out, 'live')}`.nothrow().quiet();
    await Bun.$`cp ${join(root, 'vendor/rs-sdk/server/engine/data/players/main', `${low}.sav`)} ${join(out, 'end.sav')}`.nothrow().quiet();
    await Bun.$`cp -r ${join(root, '.practice', 'live')} ${join(root, '.practice', 'sim')} ${join(out, 'state')}`.nothrow().quiet();
    await stack.stop();
}
process.exit(red ? 1 : 0);

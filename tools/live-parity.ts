// How near is a practice world to the live one? Reads the tick records of both and lists what the account met in each
// stage: the server messages, the players in view, and the rocks, trees and stalls that changed. What only one side has is a gap.
// It also lists the stages whose live ticks fall outside the ticks of the practice games (seeds) in the folder.
// Usage: bun tools/live-parity.ts --practice <folder with *.ticks.ndjson.gz or route logs> [--accounts WeeHaggis,HaggisNew] [--base <checkout with the live records>] [--top 20]
//   A hosted run's records (route with --trace): bun tools/run-files.ts <run id> ticks.ndjson --get. Its logs: the word seed- and .log.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { mainCheckout } from '../packages/core/src/heavy-admission';
import { segmentRowPieces } from './ironman-stage-review';
import { linesOf } from './live-crowd';

const MESSAGE = /"text":"((?:[^"\\]|\\.)*)","sender":"","tick":(\d+)/g, LOC = /\{"id":(\d+),"name":"([^"]*)","x":(\d+),"z":(\d+),"level":\d+,"distance":(\d+)/g;
const STOCK = /^(?:Rocks|Tree|Willow|Oak|Maple|Yew|Baker's stall|Tree stump|Market stall)/;
export interface World { ticks: number; stages: Set<string>; seen: Map<string, number>; stageTicks: Map<string, number> }
export const emptyWorld = (): World => ({ ticks: 0, stages: new Set(), seen: new Map(), stageTicks: new Map() });
/** A row keeps its name when the route moves it to another number. */
export const stageName = (row: string) => row.replace(/^plan-\d+-/, '');

/** Adds one record. `only` leaves out the stages that the other world did not play. */
export function addWorld(lines: Iterable<string>, world: World, only?: ReadonlySet<string>): void {
    let stage = '', last = -1, players = 0;
    const told = new Set<string>(), locs = new Map<string, string>();
    const add = (key: string, n = 1) => { world.seen.set(key, (world.seen.get(key) ?? 0) + n); };
    for (const line of lines) {
        if (/^\{"k":"m(eta)?"/.test(line)) { stage = stageName(/"row":"([^"]+)"/.exec(line)?.[1] ?? stage); continue; }
        if (line[6] !== 's' && line[6] !== 'p') continue;
        const tick = Number(/"t":(\d+)/.exec(line)?.[1] ?? -1), passed = last >= 0 && tick > last ? Math.min(tick - last, 5) : 0;
        last = tick;
        if (only && !only.has(stage)) continue;
        world.stages.add(stage);
        world.ticks += passed;
        world.stageTicks.set(stage, (world.stageTicks.get(stage) ?? 0) + passed);
        add('players in view', players * passed);
        const at = line.indexOf('"nearbyPlayers":[');
        if (at >= 0) players = line.slice(at).split('"kind":"player"').length - 1;
        if (line.includes('"gameMessages":[')) for (const [, text, when] of line.matchAll(MESSAGE)) {
            const key = `${when} ${text}`;
            if (told.has(key)) continue;
            told.add(key);
            add(`message: ${text!.replace(/\d[\d,]*/g, '#').slice(0, 70)}`);
        }
        if (line.includes('"nearbyLocs":[')) for (const [, id, name, x, z, far] of line.matchAll(LOC)) {
            if (Number(far) > 10 || !STOCK.test(name!)) continue;
            const key = `${x} ${z}`, old = locs.get(key);
            if (old && old !== id) add('change of a rock, tree or stall');
            locs.set(key, id!);
        }
    }
}

export interface Gap { what: string; live: number; practice: number; ratio: number }
/** Both counts for each 100,000 ticks. A gap is 3 times or more and 5 or more: a rare message has no rate. */
export function gapsOf(live: World, practice: World): Gap[] {
    const rate = (w: World, key: string) => 100_000 * (w.seen.get(key) ?? 0) / Math.max(1, w.ticks);
    return [...new Set([...live.seen.keys(), ...practice.seen.keys()])]
        .map(what => ({ what, live: rate(live, what), practice: rate(practice, what) }))
        .map(g => ({ ...g, ratio: (Math.max(g.live, g.practice) + 1) / (Math.min(g.live, g.practice) + 1) }))
        .filter(g => g.ratio >= 3 && Math.max(g.live, g.practice) >= 5)
        .sort((a, b) => Math.abs(b.live - b.practice) - Math.abs(a.live - a.practice));
}

/** The ticks of each stage in one practice game, from the logs of its route segments. */
export function stageTicksOf(logs: readonly string[]): Map<string, number> {
    const out = new Map<string, number>();
    for (const log of logs) for (const [row, pieces] of segmentRowPieces(log).rows) {
        const ticks = pieces.reduce((sum, p) => sum + p.to - p.from, 0);
        if (Number.isFinite(ticks)) out.set(stageName(row), (out.get(stageName(row)) ?? 0) + ticks);
    }
    return out;
}

/** The segment logs of each seed, each log once: a run keeps them in two artifacts. */
export function logsOfSeeds(files: readonly string[]): Map<string, string[]> {
    const logs = new Map<string, string>();
    for (const f of files) {
        const name = /seed-\d+[\\/][^\\/]+(?<!\.bench)\.log$/.exec(f)?.[0].replaceAll('\\', '/');
        if (name && !logs.has(name)) logs.set(name, f);
    }
    return new Map([...Map.groupBy([...logs.keys()].sort(), k => k.split('/')[0]!)].map(([seed, keys]) => [seed, keys.map(k => logs.get(k)!)]));
}

/** The ticks of each finished step of the plan rows in a log. The first step after a restart is only a part, so it is left out. */
export function stepTicksOf(log: string): Map<string, number> {
    const out = new Map<string, number>(), started = new Set<string>();
    let part = false;
    for (const line of log.split('\n')) {
        const row = /PLAN_ROW_(START|STEP) (\{.*\})/.exec(line);
        if (!row) continue;
        let j: { stage: string; step: string; result: string };
        try { j = JSON.parse(row[2]!); } catch { continue; }
        if (row[1] === 'START') { part = started.has(j.stage); started.add(j.stage); continue; }
        const ticks = /^RESULT ok\b.*?\bticks"?[=:](\d+)/.exec(j.result ?? '')?.[1];
        if (ticks && !part) out.set(`${stageName(j.stage)}: ${j.step.replace(/^scripts\//, '')}`, Number(ticks));
        if (ticks) part = false;
    }
    return out;
}

/** The steps of 50 live ticks or more that both games finished, with the largest difference first. */
export function stepScores(live: ReadonlyMap<string, number>, practice: ReadonlyMap<string, number>) {
    const steps = [...live].filter(([step, ticks]) => ticks >= 50 && practice.has(step)).map(([step, ticks]) => ({ step, live: ticks, practice: practice.get(step)! }))
        .sort((a, b) => Math.abs(b.live - b.practice) - Math.abs(a.live - a.practice));
    const ratios = steps.map(s => s.practice / s.live).sort((a, b) => a - b);
    return { steps, median: ratios[ratios.length >> 1] ?? NaN, near: ratios.filter(r => Math.abs(r - 1) <= 0.1).length };
}

export interface StageScore { stage: string; live: number[]; practice: number[]; off: number }
/** `off`: the ticks from the nearest live game to the practice range widened by `margin` on each side, 0 inside it. */
export function stageScores(live: readonly Map<string, number>[], practice: readonly Map<string, number>[], margin = 0.1): StageScore[] {
    const of = (games: readonly Map<string, number>[], stage: string) => games.flatMap(g => g.get(stage) ?? []);
    return [...new Set(practice.flatMap(g => [...g.keys()]))].flatMap(stage => {
        const l = of(live, stage), p = of(practice, stage);
        if (!l.length || !p.length) return [];
        const low = Math.min(...p) * (1 - margin), high = Math.max(...p) * (1 + margin);
        const off = l.map(t => (t > high ? t - high : t < low ? t - low : 0)).sort((a, b) => Math.abs(a) - Math.abs(b))[0]!;
        return [{ stage, live: l, practice: p, off: Math.round(off) }];
    }).sort((a, b) => Math.abs(b.off) - Math.abs(a.off));
}

const records = (dir: string) => (readdirSync(dir, { recursive: true }) as string[]).filter(f => f.endsWith('.ticks.ndjson.gz')).map(f => join(dir, f)).filter(f => statSync(f).size > 5_000);

if (import.meta.main) {
    const { values } = parseArgs({ options: { practice: { type: 'string' }, accounts: { type: 'string', default: 'WeeHaggis,HaggisNew' }, base: { type: 'string', default: mainCheckout(resolve(import.meta.dir, '..')) }, top: { type: 'string', default: '20' } } });
    if (!values.practice) throw Error('--practice needs the folder of the practice records');
    const read = (files: string[], world: World, only?: ReadonlySet<string>) => {
        for (const f of files) try { addWorld(linesOf(f), world, only); } catch (e) { console.error(`${f}: ${String(e).slice(0, 100)}`); }
        return world;
    };
    const practice = read(records(values.practice), emptyWorld()), accounts = values.accounts.split(',');
    const games = [...logsOfSeeds(readdirSync(values.practice, { recursive: true }) as string[]).values()]
        .map(files => stageTicksOf(files.map(f => readFileSync(join(values.practice!, f), 'utf8'))));
    const played = practice.ticks ? practice.stages : new Set(games.flatMap(g => [...g.keys()]));
    const live = emptyWorld(), liveGames: Map<string, number>[] = [];
    for (const account of accounts) {
        const before = new Map(live.stageTicks);
        read(records(join(values.base, '.practice', 'ticks')).filter(f => new RegExp(`[\\\\/]${account}-`, 'i').test(f)), live, played);
        liveGames.push(new Map([...live.stageTicks].map(([k, v]) => [k, v - (before.get(k) ?? 0)] as const).filter(([, v]) => v > 0)));
    }
    if (games.length) {
        const scores = stageScores(liveGames, games), out = scores.filter(g => g.off);
        console.log(`${scores.length - out.length} of ${scores.length} stages: a live game (${values.accounts}) is inside the range of ${games.length} practice games, with 10% on each side. Outside:`);
        for (const g of out.slice(0, Number(values.top))) console.log(`  ${String(g.off).padStart(6)}  ${g.stage.padEnd(28)} live ${g.live.join(' ')}  practice ${g.practice.join(' ')}`);
    }
    const text = (f: string) => { try { return readFileSync(f, 'utf8'); } catch { return ''; } };
    const liveSteps = stepTicksOf(text(join(values.base, '.practice', 'swarm-logs', `${accounts[0]}.log`)));
    for (const [seed, files] of logsOfSeeds(readdirSync(values.practice, { recursive: true }) as string[])) {
        const { steps, median, near } = stepScores(liveSteps, stepTicksOf(files.map(f => text(join(values.practice!, f))).join('\n')));
        console.log(`${seed}: ${near} of ${steps.length} steps are within 10% of ${accounts[0]}. The middle step takes ${median.toFixed(2)} times the live ticks. Largest differences:`);
        for (const s of steps.slice(0, Math.min(8, Number(values.top)))) console.log(`  live ${String(s.live).padStart(6)}  practice ${String(s.practice).padStart(6)}  ${s.step.slice(0, 100)}`);
    }
    if (!practice.ticks) process.exit(0);
    const players = (w: World) => ((w.seen.get('players in view') ?? 0) / Math.max(1, w.ticks)).toFixed(2);
    const stocks = (w: World) => (100_000 * (w.seen.get('change of a rock, tree or stall') ?? 0) / Math.max(1, w.ticks)).toFixed(0);
    console.log(`${practice.stages.size} stages. Live ${live.ticks} ticks, practice ${practice.ticks} ticks.`);
    console.log(`Players in view: live ${players(live)}, practice ${players(practice)}. Changes of rocks, trees and stalls per 100,000 ticks: live ${stocks(live)}, practice ${stocks(practice)}.`);
    const gaps = gapsOf(live, practice);
    console.log(`${gaps.length} gaps of 3 times or more, counts per 100,000 ticks:`);
    for (const g of gaps.slice(0, Number(values.top))) console.log(`  live ${g.live.toFixed(0).padStart(6)}  practice ${g.practice.toFixed(0).padStart(6)}  ${g.what}`);
}

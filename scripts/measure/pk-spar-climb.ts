// Hill climb of the fight options (scripts/pk.ts FightOptions) on batch spars. The champion is the set of options in
// scripts/pk-champion.json. For each knob the climber tries each candidate value against the champion in mirror spars:
// in one batch half of the pairs have the candidate as side A and half as side B (SPAR_SWAP=1), so one run of about a
// minute gives 8 paired samples with no side bias. The measure of a fight is the net damage for each 100 ticks (damage
// the opponent took less damage we took): it moves with every hit, so it separates two settings in far fewer fights
// than a count of kills. A candidate that beats the champion becomes the champion, and the next knob starts from it.
// With --against <profile> the two sides of the case have different jobs or kits (the kit matrix, an escape case): the
// candidate plays side A in every pair against that profile, and so does the champion on the same seed; a sample is
// the candidate's value less the champion's value in the same pair, so a matchup is compared with itself.
// --measure scores takes the spar score (a kill is above 100) where kills matter more than damage.
// Usage: bun scripts/measure/pk-spar-climb.ts [--case extra:spar-x8] [--knobs eatAt,rotation] [--cap 500]
//   [--max-runs 6] [--against <profile>] [--measure nets|scores] [--jobs 1] [--patch <json>] [--dry]. --dry prints the plan and runs nothing.
// The bench accounts are practice accounts that no fleet side lists, so each run takes FLEET_SIDE=local (as
// scripts/measure/pvp-sweep.ts does) and runs on a cloud side too. A run takes only the memory that the live fleet does not need (scripts/measure/pk-spar-wait.ts). Every evaluation is one line in .practice/pk-spar/climb.jsonl. The engines use
// ports from 21600 (BENCH_PORT_BASE), apart from the bench's own 21000, so a bench of another session can run beside.
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Profile } from '../../packages/workers/src/pvp/pk-spar';
import { waitForMemory } from './pk-spar-wait';

export type Knob = { name: string; candidates: Profile[] };
// Every option that can change during a fight, with the values worth a try. A candidate is a patch on the champion.
export const KNOBS: readonly Knob[] = [
    { name: 'eatAt', candidates: [{ eatAt: 35 }, { eatAt: 42 }, { eatAt: 58 }, { eatAt: 66 }] },
    { name: 'restorePrayerAt', candidates: [{ restorePrayerAt: 8 }, { restorePrayerAt: 35 }] },
    { name: 'rotation', candidates: [
        { rotation: ['magic', 'melee', 'ranged'] }, { rotation: ['ranged', 'magic', 'melee'] }, { rotation: ['magic', 'ranged'] },
        { rotation: ['magic', 'melee'] }, { rotation: ['magic', 'magic', 'ranged', 'melee'] }, { rotation: ['magic', 'ranged', 'magic', 'melee'] },
    ] },
    { name: 'readOverheads', candidates: [{ readOverheads: false }] },
    { name: 'specBelow', candidates: [{ specBelow: 0.3 }, { specBelow: 0.5 }, { specBelow: 0.8 }, { specBelow: 1 }] },
    { name: 'freeze', candidates: [{ freeze: 'flee' }, { freeze: 'low' }, { freeze: true }] },
    { name: 'castArmour', candidates: [{ castArmour: 'keep' }, { castArmour: 'strip' }] },
    { name: 'defencePrayer', candidates: [{ defencePrayer: false }] },
    { name: 'standOff', candidates: [{ standOff: 2 }, { standOff: 5 }] },
    { name: 'escapeAt', candidates: [{ escapeAt: 45 }, { escapeAt: 75 }, { escapeAt: 90 }] },
    { name: 'predictPrayer', candidates: [{ predictPrayer: true }] },
    { name: 'styleByArmour', candidates: [{ styleByArmour: true }] },
    { name: 'mixStyles', candidates: [{ mixStyles: true }] },
    { name: 'adapt', candidates: [{ adapt: true }] },
    { name: 'kite', candidates: [{ freeze: true, kiteFrozen: 3 }, { freeze: 'low', kiteFrozen: 3 }, { freeze: true, kiteFrozen: 6 }] },
    { name: 'prayerFlick', candidates: [{ prayerFlick: false }] },
    { name: 'freeFood', candidates: [{ freeFood: true }] },
    { name: 'bowBurst', candidates: [{ bowBurst: 0.6 }, { bowBurst: 0.45 }, { bowBurst: 0.8 }] },
    { name: 'cureNow', candidates: [{ cureNow: true }] },
    // A freeze from half health, once before the target runs, with the armour off for it: it catches a runner and
    // costs nothing against a fighter (docs on the escape and rival cases in research/pvp-fight-loop.md).
    { name: 'freezeLow', candidates: [{ freeze: 'low', freezeBelow: 0.5, freezeEarlyMax: 1, freezeArmour: 'strip' }] },
    { name: 'diagonalFrozen', candidates: [{ freeze: true, diagonalFrozen: true }, { freeze: 'low', diagonalFrozen: true }] },
    { name: 'cutOff', candidates: [{ chase: true, cutOff: 3 }, { chaseBelow: 0.4, cutOff: 3 }] },
    { name: 'zeroDrainFlick', candidates: [{ zeroDrainFlick: true }] },
    { name: 'offensiveFlick', candidates: [{ offensiveFlick: true }] },
    { name: 'fakieSwitch', candidates: [{ fakieSwitch: true }] },
    { name: 'stepUnderFrozen', candidates: [{ freeze: true, stepUnderFrozen: true }, { freeze: 'low', stepUnderFrozen: true }] },
    { name: 'comboFood', candidates: [{ comboFood: true }] },
    // Combat styles (combat.dbrow): dagger 0 accurate, 3 defensive (default 1 aggressive stab); bow 0 accurate, 2 longrange (default 1 rapid).
    { name: 'attackStyle', candidates: [{ meleeStyle: 0 }, { meleeStyle: 3 }, { rangedStyle: 0 }, { rangedStyle: 2 }] },
    // Against a melee build: a freeze with the armour kept on (the champion strips it for a freeze), with and without a
    // kite of 3 tiles, and `adapt`, which turns the freeze and the kite on once 6 hits read as melee only.
    { name: 'meleeFreeze', candidates: [{ freeze: true, freezeArmour: 'keep', kiteFrozen: 3 }, { freeze: true, freezeArmour: 'keep' }, { adapt: true }, { adapt: true, freezeArmour: 'keep' }] },
];

// Mean, standard deviation and t statistic of the paired samples: positive means that the candidate is better.
export function stats(nets: readonly number[]) {
    const n = nets.length, mean = n ? nets.reduce((a, b) => a + b, 0) / n : 0;
    const sd = n > 1 ? Math.sqrt(nets.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : 0;
    return { n, mean: Number(mean.toFixed(2)), sd: Number(sd.toFixed(2)), t: Number((sd > 0 ? mean / (sd / Math.sqrt(n)) : 0).toFixed(2)) };
}
// Accept at t of 2.5 or more with 32 or more samples (4 runs). Reject at once when the first batch is clearly worse
// (t of -1 or less), and once the mean is not above 0 or t is under 1 with 16 or more; else one more run. The pairs of a
// batch are independent (8 runs of a candidate that changes nothing: batch means sd 5.3 against 7.2 for independent
// pairs), but a net has heavy tails (a kill moves it by about 45), so the sd of 16 samples reads low (15.8 against
// 20.5) and t of 2 at 16 samples passed a candidate that changes nothing at t 4.1. A run is the scarce thing: each
// needs about 1.7 GB of free memory for a minute.
export function verdict(nets: readonly number[], runs: number, maxRuns: number): 'accept' | 'reject' | 'more' {
    const s = stats(nets);
    if (s.n >= 8 && s.t <= -1) return 'reject';
    if (s.n >= 32 && s.t >= 2.5) return 'accept';
    if (s.n >= 16 && (s.mean <= 0 || s.t < 1)) return 'reject';
    return runs >= maxRuns ? 'reject' : 'more';
}
// A number list of a batch RESULT line, one value for each pair from side A: `nets` (net damage rate) or `scores`.
// A batch marked fail whose fights are all valid, that did not halt and that holds every pair it set out to fight
// (`expected`) counts too: the fail then comes from the end of the run (a logout that the server refused within 10
// seconds of combat, after a fight that reached the cap), not from a fight. A batch whose child process died holds fewer
// fights than pairs, and its results no longer sit at their pairs' places, so it does not count.
export function readNets(result: string | null, key = 'nets'): number[] | null {
    const r = result ?? '', m = new RegExp(`^RESULT (ok|fail) spar-batch .* ${key}=([-\\d.,]+)`).exec(r);
    if (!m) return null;
    const fights = Number(/ fights=(\d+)/.exec(r)?.[1]), valid = Number(/ valid=(\d+)/.exec(r)?.[1]), expected = Number(/ expected=(\d+)/.exec(r)?.[1]);
    if (m[1] === 'fail' && (/ halted=/.test(r) || !(fights > 0) || valid !== fights || expected !== fights)) return null;
    return m[2]!.split(',').map(Number).filter(Number.isFinite);
}
// The candidate's value less the champion's in each pair of one seed.
export const pairedGain = (candidate: readonly number[], champion: readonly number[]) => candidate.slice(0, champion.length).map((v, i) => Number((v - champion[i]!).toFixed(1)));

if (import.meta.main) {
    const argv = process.argv.slice(2);
    const value = (flag: string) => { const i = argv.indexOf(flag); return i >= 0 ? argv.splice(i, 2)[1] : undefined; };
    const key = value('--case') ?? 'extra:spar-x8', maxRuns = Number(value('--max-runs') ?? 6), against = value('--against'), measure = value('--measure') ?? 'nets';
    // A mirror is cut at 500 ticks: the net rate needs no kill. A case with jobs runs to its end.
    const cap = value('--cap') ?? (against ? '900' : '500');
    // --fixed runs every candidate for --max-runs runs with no early verdict: a measurement of the measure itself.
    const only = value('--knobs')?.split(','), dry = argv.includes('--dry'), fixed = argv.includes('--fixed');
    const root = resolve(import.meta.dir, '..', '..'), dir = resolve(root, '.practice/pk-spar'), championFile = resolve(root, 'scripts/pk-champion.json');
    mkdirSync(dir, { recursive: true });
    // --patch <json> [--patch <json> ...] measures each given patch against the champion and changes no champion: the
    // check of a climb's winners on fresh seeds (CLIMB_SEED), for instance the old values of an adopted set.
    const patches: Profile[] = [];
    for (let p = value('--patch'); p !== undefined; p = value('--patch')) patches.push(JSON.parse(p) as Profile);
    const knobs = patches.length ? patches.map((patch, i) => ({ name: `patch${i + 1}`, candidates: [patch] })) : KNOBS.filter(k => !only || only.includes(k.name));
    if (dry) { for (const k of knobs) console.log(`${k.name}: ${k.candidates.map(c => JSON.stringify(c)).join(' ')}`); process.exit(0); }
    const wait = () => waitForMemory(root);
    const firstSeed = Number(process.env.CLIMB_SEED ?? 1);
    // --jobs n evaluates n candidates of a knob at once, each on its own bench slots (BENCH_SLOT_BASE), engine ports,
    // output folder and row file; it needs a bench that reads BENCH_SLOT_BASE and BENCH_OUTPUT_DIR (PR #798). Default
    // 1: one heavy job at a time (AGENTS.md).
    const jobs = Math.max(1, Number(value('--jobs') ?? 1));
    // Pair 0 is left out: its side A is the batch's own account, which logs in before the others, and in the mirror it
    // wins 5 of 5 decided spars at net +27.6 (pairs 1 to 7: -2.2); in the climb that side is always the candidate's.
    // It fights on the profiles alone (SPAR_OPTS_FROM=1): a candidate that changed only pair 0 moved pairs 1 to 7 by
    // +16.48 (t 1.58), through the engine's shared draws.
    const sample = async (patch: Profile, seed: number, slot = 0): Promise<number[] | null> => {
        await wait();
        const out = `.practice/pk-spar/climb-run-${slot}.json`;
        const set = { SPAR_A: 'champion', SPAR_A_OPTS: JSON.stringify(patch), SPAR_OPTS_FROM: '1', SPAR_B: against ?? 'champion', ...(against ? {} : { SPAR_SWAP: '1' }), SPAR_CAP: cap };
        // A run that the bench refused (exit 2) or that crashed leaves no row of its own: the last run's row is
        // removed first, and only exit 0 or 1 (a result) is read.
        rmSync(resolve(root, out), { force: true });
        const code = await Bun.spawn(['bun', 'scripts/measure/aio-practice-bench.ts', `^${key}$`, '--parallel', '1', '--no-keep', '--seed', String(seed), ...Object.entries(set).flatMap(([k, v]) => ['--set', `${k}=${v}`])],
            { cwd: root, env: { BENCH_PORT_BASE: '21600', ...process.env, FLEET_SIDE: 'local', BENCH_OUT: out, BENCH_SLOT_BASE: String(slot * 8), BENCH_OUTPUT_DIR: `.practice/pk-spar/output-${slot}` }, stdout: 'ignore', stderr: 'inherit', windowsHide: true }).exited;
        if (code !== 0 && code !== 1) return null;
        try { const row = JSON.parse(readFileSync(resolve(root, out), 'utf8')).rows[0]; return row ? readNets(row.result, measure)?.slice(1) ?? null : null; } catch { return null; }
    };
    // The champion's own values for each seed, kept until the champion changes.
    let baseline = new Map<number, number[]>();
    const batch = async (patch: Profile, run: number, slot: number): Promise<number[] | null> => {
        const seed = firstSeed + run;
        if (!against) return sample(patch, seed, slot);
        // A seed whose champion run failed gets the champion run again before the candidate spends a bench run.
        if (!baseline.has(seed)) { const own = await sample({}, seed, slot); if (!own) return null; baseline.set(seed, own); }
        const got = await sample(patch, seed, slot);
        return got ? pairedGain(got, baseline.get(seed)!) : null;
    };
    // One candidate to its verdict on slot `slot`.
    const evaluate = async (knob: Knob, patch: Profile, slot: number) => {
        const nets: number[] = [];
        let runs = 0, failed = 0, outcome: 'accept' | 'reject' | 'more' | 'invalid' = 'more';
        while (outcome === 'more') {
            const got = await batch(patch, runs, slot);
            // A run that gave no fights (the engine did not start, a fight was not valid) is tried again after a
            // pause; five in a row end the candidate as invalid.
            if (!got) { if (++failed >= 5) outcome = 'invalid'; else await Bun.sleep(5_000); continue; }
            runs++; failed = 0;
            nets.push(...got);
            outcome = fixed && runs < maxRuns ? 'more' : verdict(nets, runs, maxRuns);
        }
        const line = { case: key, against, measure, knob: knob.name, patch, ...stats(nets), runs, outcome };
        appendFileSync(resolve(dir, 'climb.jsonl'), JSON.stringify({ at: new Date().toISOString(), ...line, firstSeed, samples: nets }) + '\n');
        console.log(`CLIMB ${JSON.stringify(line)}`);
        return line;
    };
    for (const knob of knobs) {
        const champion = JSON.parse(readFileSync(championFile, 'utf8')) as Profile;
        // A candidate equal to the champion's own value measures nothing.
        const todo = knob.candidates.filter(patch => !Object.entries(patch).every(([k, v]) => JSON.stringify((champion as Record<string, unknown>)[k]) === JSON.stringify(v)));
        if (!todo.length) continue;
        // Against a fixed opponent, the champion's own values on each seed come first: one worker a slot, each taking the
        // next seed when its run ends, so no two runs share a slot's engine ports, row file or output directory.
        if (against) {
            const seeds = Array.from({ length: maxRuns }, (_, run) => firstSeed + run).filter(seed => !baseline.has(seed));
            let nextSeed = 0;
            await Promise.all(Array.from({ length: Math.min(jobs, seeds.length) }, async (_, slot) => {
                while (nextSeed < seeds.length) { const seed = seeds[nextSeed++]!; const own = await sample({}, seed, slot); if (own) baseline.set(seed, own); }
            }));
        }
        const lines: Awaited<ReturnType<typeof evaluate>>[] = [];
        let next = 0;
        await Promise.all(Array.from({ length: Math.min(jobs, todo.length) }, async (_, slot) => { while (next < todo.length) lines.push(await evaluate(knob, todo[next++]!, slot)); }));
        // Of the candidates of this knob that beat the champion, the one with the best mean becomes the champion.
        const best = lines.filter(l => l.outcome === 'accept').sort((a, b) => b.mean - a.mean)[0];
        if (best && !patches.length) { writeFileSync(championFile, JSON.stringify({ ...champion, ...best.patch }, null, 2) + '\n'); baseline = new Map(); }
    }
    console.log(`CLIMB_DONE ${readFileSync(championFile, 'utf8').replace(/\s+/g, ' ')}`);
}

// Stops plan rows part-way on hosted lockstep practice, enters them again, and prints one line for each cut. The
// rehearsal plays each row from its start to its end, so only this sweep plays the entry that follows a live stop.
//
// Usage: bun tools/cut-sweep.ts [rows...] --hydrate-run <id> [--at 25,50,75] [--crash] [--account HaggisNew] [--from <row>]
//          [--seeds 7] [--ref <branch>] [--shards 1|2|4|8|16] [--no-wait] [--set SIM_LIVE_DOORS=1|hard] [--set SIM_LATE_CLICKS=1]
//        bun tools/cut-sweep.ts [rows...] [--at ...] --list       the cuts from practice-ticks.json, without a run
//        bun tools/cut-sweep.ts [rows...] --hydrate-run <id> --live <account>   no cut: each row starts with what the live
//                  account held there (live-stages.json.gz), among the recorded players and shops, and its ticks stand
//                  beside the live ticks. The rehearsal gives the quests and the place. A row that live entered more than
//                  once is stopped, cut off and attacked at the same ticks (cut-row.ts --cut-live)
//                  --alone 25 plays each row again with a lost connection of 25 ticks at each of its three most dangerous
//                  ticks and at three more beside the strongest monsters, and prints the Hitpoints there and the lowest while the character stood alone
//                  A row that fails after it is entered up to two more times, as live does it. <row>@<tick> with
//                  --alone cuts at that tick only. Without --live the row starts with the goods of its save. --next 3 plays
//                  the three rows after it too, one after another from the end of the play with the lost connection
//        bun tools/cut-sweep.ts <rows...> --hydrate-run <id> --random 100-119 [--at 0]    each cut once for each of these random
//                  seeds, from the start save of --seeds. Cut 0 is the whole row with no stop, and it is what --at holds
//                  then. One play in 20 that stops shows here, not in the one play of a rehearsal
//        bun tools/cut-sweep.ts <rows...> --hydrate-run <id> --die [--at 30,70]    the account dies at each cut, by the death
//                  script of the server, and the row goes on as live: the item recovery, the retries of the row, and up to
//                  two more entries. The goods that it lost stand beside the end of the uncut row
//                  --how again:<ticks> kills it a second time, --how player lets another player kill it at its first tick in
//                  the Wilderness from the cut on (--set SIM_LIVE_CROWD=1), --how stuck lets the item recovery never end,
//                  --how hit:<n> is a hit that leaves n Hitpoints, and no death. --how gone takes the dropped goods off the ground at once. --next 3 plays the three rows after the row
//                  too, one after another from the end of the play with the death, and a row that fails there makes the play red
//        bun tools/cut-sweep.ts [rows...] --hydrate-run <id> --without 2963,1458    each whole row that starts with one of
//                  these items, without them: what a later row does after such a loss. A row that has none is not played
//        bun tools/cut-sweep.ts --run <id>                        the results of a sweep that was started before
//   rows           plan rows of the account's order; none is every row, or every row from --from on. <row>@<percent> is
//                  one cut of that row, whatever --at holds. <row>@30,53 is two cuts. A number from 100 on is a tick
//   --hydrate-run  a traced rehearsal of the same order (route-chain.ts --no-cache --trace): it holds the start save and
//                  the uncut ticks of each row
//   --at           the cuts as a percentage of the uncut ticks of the row
//   --crash        the first entry dies at the cut with no logout, as in a power cut, and its character stands alone until
//                  the server takes it out. A cut that fails is played again with a planned stop at the same tick, so its
//                  line says if the crash is the cause
// A cut row plays through scripts/measure/cut-row.ts: a logout at the cut tick, a gap with nobody logged in, and a new
// process that enters the row again. The hosted job is route-cuts of .github/workflows/ci.yml.
// Exit code 0 when every cut passed, 1 when a cut failed, 2 for a sweep that gave no result.
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import type { CutCrash, Danger, RowDeath } from '../scripts/measure/cut-row';
import { encodeGoods, goodsId, goodsOfSave, goodsWithout, liveStagesOf, ownedOfSave } from '../scripts/measure/live-goods';
import { unsavedSeeds, wrongOrder } from '../scripts/measure/route-probe';
import { accountRunTitle, ghRunWaits, pickDispatchedRun, planLogins, repoSlug, savedRun, waitForRuns } from './hosted-route';

const root = resolve(import.meta.dir, '..');
const ROUTE = 'ironman-plan-stages';
export const SHARDS = [1, 2, 4, 8, 16] as const;

/** slayer-99 is over 100,000 ticks: its cuts are early, and each second entry ends after two more Slayer tasks. */
const LONG_ROWS: Readonly<Record<string, { at: readonly number[]; tasks: number }>> = { 'slayer-99': { at: [10, 30, 60], tasks: 2 } };
/** The engine start, the world load and the relog of one cut, in ticks of a lockstep run. */
const CUT_START_TICKS = 5_000;

/** `live`: the failed tries of this live account, as `<account>` or `<account>@<percent>`. */
export interface Cut { row: string; at: number; tick: number | null; tasks: number; uncut: number | null; live?: string; /** --random: the random seed of this play */ rng?: number }

/** --alone with no --live: the row plays with the goods of its save and no live tries. */
const NO_LIVE = 'none';

/** A shorter row only logs in and skips its steps, so a cut finds no work to stop. */
const MIN_ROW_TICKS = 40;

/** The row of a `<row>` or `<row>@<percent>` word. */
export const rowOf = (word: string): string => word.split('@')[0]!;

/** One word for each place: `<row>@30,53` is `<row>@30` and `<row>@53`. */
export function cutWords(words: readonly string[]): string[] {
    return words.flatMap(word => {
        let row: string | undefined;
        return word.split(',').map(part => {
            const place = /^\d+$/.test(part);
            if (place ? row === undefined : !/^[a-z0-9-]+(?:@\d+)?$/.test(part)) throw Error(`expected <row> or <row>@<percent>, not ${word}`);
            if (!place) row = part.includes('@') ? rowOf(part) : undefined;
            return place ? `${row}@${part}` : part;
        });
    });
}

/** The cuts of `rows` (`<row>`, `<row>@<percent>` or `<row>@<tick>`), none for a row under MIN_ROW_TICKS. */
export function cutPlan(rows: readonly string[], uncutOf: (row: string) => number | undefined, at: readonly number[]): Cut[] {
    return rows.flatMap((word): Cut[] => {
        const row = rowOf(word), own = word.split('@')[1], uncut = uncutOf(row), long = LONG_ROWS[row];
        if (uncut === undefined) return [{ row, at: 0, tick: null, tasks: 0, uncut: null }];
        // 0 percent is the whole row, also for a long one.
        const cuts = (own ? [Number(own)] : at.includes(0) ? at : long?.at ?? at).map(place => {
            // A number from 100 on is a tick. Its share is what recut() scales when the row ends early.
            const at = place < 100 ? place : Math.round(10_000 * place / uncut) / 100;
            return { row, at, tick: place < 100 ? Math.round(uncut * place / 100) : place, tasks: place ? long?.tasks ?? 0 : 0, uncut };
        });
        return uncut < MIN_ROW_TICKS ? [] : cuts;
    });
}

/** One line for each asked row that got no cut: cutPlan drops a short one, and liveCuts one with no live stage. */
export const leftOutLines = (words: readonly string[], cuts: readonly Cut[], uncutOf: (row: string) => number | undefined, seed: number | null, live?: string): string[] =>
    [...new Set(words.map(rowOf))].filter(row => !cuts.some(c => c.row === row))
        .map(row => `CUT_LEFT_OUT ${row}${seed === null ? '' : ` s${seed}`}: ${live ? `no live stage of ${live}` : `${uncutOf(row)} ticks uncut, below ${MIN_ROW_TICKS}`}`);
export const leftOutOf = (log: string): string[] => [...log.matchAll(/(?:^|\s)(CUT_LEFT_OUT \S.*?)\s*$/gm)].map(m => m[1]!);

const cutWork = (c: Cut) => (c.tasks ? (c.tick ?? 0) + 3_000 * c.tasks : c.uncut ?? 0) + CUT_START_TICKS;

/** Shard `index` of `count`: the longest cut goes to the shard with the least work, the same way on each runner. */
export function shardCuts(cuts: readonly Cut[], index: number, count: number): Cut[] {
    const load = Array.from({ length: count }, () => 0), mine = new Set<Cut>();
    for (const cut of [...cuts].sort((a, b) => cutWork(b) - cutWork(a))) {
        const to = load.indexOf(Math.min(...load));
        load[to]! += cutWork(cut);
        if (to === index) mine.add(cut);
    }
    return cuts.filter(c => mine.has(c));
}

export interface SweepArgs { rows: string[]; at: number[]; run: string; shards: number; crash: boolean; sets: string[]; live?: string; /** --alone */ alone?: number; /** --next */ next?: number; /** --random: the first and the last random seed */ random?: [number, number]; /** --die */ die?: boolean; /** --how: cut-row.ts --die-how */ how?: string; /** --without: item ids */ without?: number[] }
/** The settings of a live row: other players and moving shops, as on the live server. */
export const LIVE_SETS = ['IRONMAN_ELIGIBLE=1', 'SIM_LIVE_SHELVES=1', 'SIM_LIVE_CROWD=1'];

/** The route_args input of the hosted sweep, and its parser: both ends of a dispatch use this pair. */
export const sweepRouteArgs = (a: SweepArgs): string =>
    `--probe-cuts ${a.rows.join(',')} --at ${a.at.join(',')} --hydrate-run ${a.run} --shards ${a.shards}${a.crash ? ' --crash' : ''}${a.live ? ` --live ${a.live}` : ''}${a.alone ? ` --alone ${a.alone}` : ''}${a.next ? ` --next ${a.next}` : ''}${a.random ? ` --random ${a.random.join('-')}` : ''}${a.die ? ' --die' : ''}${a.how ? ` --how ${a.how}` : ''}${a.without?.length ? ` --without ${a.without.join(',')}` : ''}${a.sets.map(s => ` --set ${s}`).join('')}`;
export function parseSweepArgs(text: string): SweepArgs {
    const m = /^--probe-cuts ([a-z0-9-]+(?:@\d{1,6})?(?:,[a-z0-9-]+(?:@\d{1,6})?)*) --at (\d{1,2}(?:,\d{1,2})*) --hydrate-run ([1-9]\d{0,11}) --shards (1|2|4|8|16)(?: --crash| --live [A-Za-z0-9_]{1,12}(?: --alone [1-9]\d{0,2}(?: --next [1-9]\d?)?)?| --alone [1-9]\d{0,2}(?: --next [1-9]\d?)?| --random \d{1,4}-\d{1,4}|(?: --next [1-9]\d?)? --die(?: --how (?:player|gone|stuck|again:[1-9]\d{0,5}|hit:[1-9]\d?))?| --without \d{1,5}(?:,\d{1,5})*)?((?: --set (?:(?:IRONMAN_ELIGIBLE|SIM_LIVE_SHELVES|SIM_LIVE_CROWD)=1|SIM_LIVE_DOORS=(?:1|hard)|SIM_LATE_CLICKS=(?:1|0\.\d{1,4})))*)$/.exec(text.trim());
    if (!m || m[1]!.split(',').some(word => /^\d+$/.test(word))) throw Error('expected --probe-cuts <row,row@percent> --at <percent,percent> --hydrate-run <run id> --shards 1|2|4|8|16 [--crash | [--live <account>] [--alone <ticks> [--next <rows>]] | --random <first>-<last> | [--next <rows>] --die [--how again:<ticks>|hit:<hitpoints>|player|stuck|gone] | --without <ids>]');
    const alone = Number(/ --alone (\d+)/.exec(text)?.[1] ?? 0);
    const next = Number(/ --next (\d+)/.exec(text)?.[1] ?? 0);
    const live = / --live (\w+)/.exec(text)?.[1];
    const how = / --how (\S+)/.exec(text)?.[1];
    const random = / --random (\d+)-(\d+)/.exec(text)?.slice(1).map(Number) as [number, number] | undefined;
    const without = / --without ([\d,]+)/.exec(text)?.[1]!.split(',').map(Number);
    if (random && !(random[1] >= random[0] && random[1] - random[0] < 100)) throw Error('--random <first>-<last> holds 1 to 100 seeds');
    return { rows: m[1]!.split(','), at: m[2]!.split(',').map(Number), run: m[3]!, shards: Number(m[4]), crash: / --crash\b/.test(text), sets: m[5]!.split(' --set ').filter(Boolean), ...(live ? { live } : {}), ...(alone ? { alone } : {}), ...(next ? { next } : {}), ...(random ? { random } : {}), ...(/ --die\b/.test(text) ? { die: true } : {}), ...(how ? { how } : {}), ...(without ? { without } : {}) };
}

/** Each cut once for each random seed. */
export const randomCuts = (cuts: readonly Cut[], random?: readonly [number, number]): Cut[] =>
    random ? cuts.flatMap(c => Array.from({ length: random[1] - random[0] + 1 }, (_, i) => ({ ...c, rng: random[0] + i }))) : [...cuts];

export interface CutResult extends Cut {
    seed: number; ok: boolean; ticks: number | null; first: number | null; position: number[] | null; step: string | null; line: string | null; wallMs: number;
    /** The time the character stood alone after a crash. */
    crash?: CutCrash;
    /** A failed crash played again with a planned stop at the same tick. */
    planned?: { ok: boolean; ticks: number | null; step: string | null; line: string | null };
    /** The live stops that were played, and how each attack ended. */
    tries?: RowTries;
    /** The most dangerous ticks of the row, and the row again with a lost connection at each. */
    dangers?: Danger[];
    drops?: DropResult[];
    /** --die with --next: the rows after the row of the death. */
    next?: NextRow[];
    /** The deaths in the row, its second tries and its lowest Hitpoints: a row can pass after them. */
    trouble?: string;
    /** --die: the death, and the goods that the end of the uncut row has and this end has not. Null: the row ended before the death. */
    death?: { at: number; tile: number[]; second?: RowDeath['second']; leave?: number; entries: number; lost: Loss[] } | null;
    /** --how player: how often the account escaped its killer when no attack killed it. */
    escapes?: number;
}
/** An item with its count at the end of the uncut row and at this end. `held`: it was in the pack or worn at the death. */
export type Loss = [id: number, uncut: number, now: number, held: boolean];
/** What the death took: the items of the uncut end that are gone or under half their count here. With no uncut end, the goods at the death stand in for it. */
export function deathLosses(uncut: ReadonlyMap<number, number> | null, death: RowDeath): Loss[] {
    const had = new Map(death.had), now = new Map(death.now);
    return [...uncut ?? had].flatMap(([id, n]): Loss[] => (now.get(id) ?? 0) * 2 < n ? [[id, n, now.get(id) ?? 0, had.has(id)]] : []);
}

/** `hp` and `position`: at the lost connection. `low`: the lowest while the character stood alone, 0 for a death. */
export interface DropResult extends Danger { /** The entries that failed after the lost connection, before the last one. */ again: RowAgain[]; stood: number; low: number | null; position: number[] | null; ok: boolean; ticks: number | null; line: string | null; trouble?: string; death?: CutResult['death']; /** --next: the rows after it, from the end of this play */ next?: NextRow[] }
export interface NextRow { row: string; ok: boolean; ticks: number | null; uncut: number | null; line: string | null }
interface RowAgain { at: number; ticks: number; position: number[]; hp: number | null; line: string | null }
/** A failed row is entered so often after the lost connection, as live does it. */
const AGAIN = 2;
interface RowTries { stops: { at: number; how: string; stood?: number; hp?: number | null; low?: number | null; from?: number[] | null }[]; of: number; attacks: { at: number; hits: number; end: string | null }[]; armed: number }

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n - 3) + '...' : s);

/** The step that failed after the cut and the log line that names it. The lines of the first entry have a prefix. */
export function cutFailure(log: string): { step: string | null; line: string | null } {
    const lines = log.split(/\r?\n/).filter(l => l && !l.startsWith('CUT1| '));
    const NAMED = /PLAN_ROW_STEP_FAILED \S+: (.+?): /;
    const failed = lines.findLast(l => NAMED.test(l)) ?? lines.findLast(l => l.startsWith('[run-module] Stage failed:'))
        ?? lines.findLast(l => /^RESULT fail/.test(l)) ?? lines.findLast(l => /(?:^|\W)Error:|timed out/.test(l)) ?? lines.at(-1) ?? null;
    const named = failed && NAMED.exec(failed)?.[1];
    const last = lines.findLast(l => /^PLAN_ROW_(?:STEP|INPLACE_RESUME|RESUME_FIRST|START) /.test(l));
    return { step: named ?? (last ? clip(last, 160) : null), line: failed && clip(failed, 320) };
}

/** A row with no work left logs in nothing, so the bench finds no end save and calls it failed. Live takes 0 to 3 ticks there. */
const endedOffline = (log: string | null): boolean => !!log && /^PLAN_ROW_IDLE \{/m.test(log) && /^RESULT ok live \S+ complete offline\r?$/m.test(log) && !/^(?:START|LOGOUT|LEDGER) /m.test(log);

/** Deaths, failed steps, second tries of a step and the lowest Hitpoints of a row log, in few words. A row can pass after a failed step. */
export function troubleOf(log: string): string {
    const deaths = [...log.matchAll(/^(?:CUT1\| )?DEATH at=(\S+).*? by=(\S+)/gm)].map(m => `death ${m[1]} ${m[2]}`);
    const again = [...log.matchAll(/^(?:CUT1\| )?PLAN_ROW_STEP_AGAIN /gm)].length, low = [...log.matchAll(/^(?:CUT1\| )?RESULT .*?\bhpMin=(\d+)/gm)].map(m => Number(m[1]));
    const failed = [...log.matchAll(/^(?:CUT1\| )?PLAN_ROW_STEP \{.*"result":"RESULT fail/gm)].length;
    return [...deaths, ...(failed ? [`failed steps ${failed}`] : []), ...(again ? [`again ${again}`] : []), ...(low.length ? [`hpMin ${Math.min(...low)}`] : [])].join(', ');
}

function completeFailure(out: string, log: string, result?: string | null): { step: string; line: string } {
    const save = /^ROUTE_CHAIN_SAVE_CHECK_FAIL .*$/m.exec(out)?.[0], death = /^(?:CUT1\| )?DEATH at=.*$/m.exec(log)?.[0];
    if (save || result && !result.startsWith('RESULT ok')) return { step: 'the check of the saves', line: clip(save ?? result!, 320) };
    return { step: death ? 'a death, after which the row finished' : 'a check of the bench', line: clip(death ?? result ?? 'no result', 320) };
}

/** Reads one `route-chain.ts --probe <row> --cut-tick <n>` run: its AUDIT_STAGE line and the worker log. */
export function readCut(cut: Cut, seed: number, out: string, log: string | null, wallMs: number): CutResult {
    const stage = /^AUDIT_STAGE (\{.*\})$/m.exec(out), played = stage ? JSON.parse(stage[1]!) as { ok: boolean; ticks: number | null; result?: string | null } : null;
    const row = played && !played.ok && endedOffline(log) ? { ok: true, ticks: 0 } : played;
    const mark = log && /^ROW_CUT (\{.*\})\r?$/m.exec(log), first = mark ? JSON.parse(mark[1]!) as { ticks: number; position: number[]; crash?: CutCrash } : null;
    const tries = log && /^ROW_TRIES (\{.*\})\r?$/m.exec(log), dangers = log && /^ROW_DANGER (\[.*\])\r?$/m.exec(log);
    // The live records do not count the ticks that a character stood with no client.
    const tried = tries ? JSON.parse(tries[1]!) as RowTries : null, stood = tried?.stops.reduce((n, s) => n + (s.stood ?? 0), 0) ?? 0;
    // The row ended ok and the bench still counts it as failed: no step of the row has the cause. The bench fails each row with
    // a death (ironman-plan-route.ts), and a row whose start or end save is not the expected one.
    const complete = !!log && /^RESULT ok live \S+ complete\r?$/m.test(log);
    const fail = row?.ok ? { step: null, line: null } : complete ? completeFailure(out, log, played?.result) : cutFailure(log ?? out);
    return { ...cut, seed, ok: row?.ok === true, ticks: row?.ok && row.ticks !== null ? row.ticks - stood : null, first: first?.ticks ?? null, position: first?.position ?? null, ...(first?.crash ? { crash: first.crash } : {}), ...(tried ? { tries: tried } : {}), ...(dangers ? { dangers: JSON.parse(dangers[1]!) as Danger[] } : {}), ...fail, ...(log ? { trouble: troubleOf(log) } : {}), wallMs };
}

/** The row again when practice ended it before its first live stop: each stop at the same share of the row. */
export function rescaled(cut: Cut, result: CutResult): Cut | null {
    const t = result.tries;
    if (!cut.live || cut.live === NO_LIVE || !t || t.stops.length || t.attacks.length || !result.ok || !result.ticks || !cut.uncut || result.ticks >= cut.uncut || result.ticks < MIN_ROW_TICKS) return null;
    return { ...cut, live: `${cut.live}@${Math.max(1, Math.floor(100 * result.ticks / cut.uncut))}` };
}

/** The cut to play again when the row ended before its cut (a lucky drop): the same share of the ticks it took. */
export function recut(cut: Cut, log: string): Cut | null {
    const ended = Number(/^RESULT fail row cut: the first entry ended with code 0 at tick (\d+), before its cut/m.exec(log)?.[1] ?? 0);
    return ended >= MIN_ROW_TICKS ? { ...cut, tick: Math.max(1, Math.round(ended * cut.at / 100)), uncut: ended } : null;
}

/** The time alone of a crash as `ticks, Hitpoints before>after (lowest)`, and the tile it began on when the character moved. */
const crashText = (c: CutCrash | undefined, end: number[] | null): string =>
    c ? `${c.stood} hp ${c.hp.join('>')} (${c.low ?? '?'})${end && c.from.join() !== end.join() ? ` from ${c.from.join(',')}` : ''}` : '-';
/** The live tries of a row: the ticks of its stops, and the end of each attack. */
const triesText = (t: RowTries): string => {
    const stops = t.stops.filter(s => s.how !== 'attack');
    return [...stops.map(s => `${s.how} ${s.at}${s.stood ? `+${s.stood}` : ''}`), ...t.attacks.map(a => `${a.end ?? 'attacked'} ${a.at}`), `${stops.length + t.attacks.length}/${t.of + t.armed}`].join(' ');
};
/** The first word of a --die cut. A row that passed with no death proves nothing about a death. */
export const deathMark = (r: Pick<CutResult, 'ok' | 'death'>): string => !r.ok ? 'FAILED' : r.death ? 'ok    ' : 'NO DEATH';
/** The death of a row in few words: its tick and tile, the entries that the row took, and the goods that it lost. */
export const deathText = (d: NonNullable<CutResult['death']>, name: (id: number) => string = String): string =>
    `${d.leave ? `hit to ${d.leave} Hitpoints` : 'died'} ${d.at} at ${d.tile.join(',')}${d.second ? ` and ${d.second.at} at ${d.second.tile.join(',')}` : ''}, entries ${d.entries}, lost ${d.lost.map(([id, n, now, held]) => `${name(id)}${n > 1 ? ` ${now}/${n}` : ''}${held ? '' : ' (not held)'}`).join('; ') || 'nothing'}`;
const FAILED = (r: CutResult) => (!r.planned ? 'FAILED' : r.planned.ok ? 'CRASH FAILED' : 'BOTH FAILED');

export function sweepTable(results: readonly CutResult[]): string {
    const head = ['row', 'cut', 'tick', 'result', 'ticks', 'uncut', 'extra', 'at', 'stood alone', 'failing step'];
    const body = results.map(r => [
        r.row, r.tick === null ? '-' : `${r.at}%${r.rng === undefined ? '' : ` r${r.rng}`}`, String(r.tick ?? '-'), r.tick === null ? 'no start save' : r.ok ? r.tasks ? `passed (${r.tasks} tasks)` : 'passed' : FAILED(r),
        String(r.ticks ?? '-'), String(r.uncut ?? '-'), r.ticks !== null && r.uncut !== null && !r.tasks ? `${r.ticks >= r.uncut ? '+' : ''}${r.ticks - r.uncut}` : '-',
        r.position ? r.position.join(',') : '-', r.tries ? triesText(r.tries) : crashText(r.crash, r.position), r.ok ? r.rng === undefined && !r.trouble?.includes('death') ? '' : r.trouble ?? '' : `${r.step ?? '?'} | ${r.line ?? '?'}`,
    ]);
    const w = head.map((h, i) => Math.max(h.length, ...body.map(b => b[i]!.length)));
    const line = (c: string[]) => c.map((x, i) => (i >= 4 && i <= 6 || i === 2 ? x.padStart(w[i]!) : i === c.length - 1 ? x : x.padEnd(w[i]!))).join('  ');
    return [line(head), line(w.map((n, i) => '-'.repeat(i === w.length - 1 ? head[i]!.length : n))), ...body.map(line)].join('\n');
}

/** The replay of a lost connection at `d`, read from the row that was played with it: its last drop. */
export function dropResult(d: Danger, r: CutResult, log: string): DropResult {
    const last = r.tries?.stops.findLast(s => s.how === 'drop');
    const again = [...log.matchAll(/^ROW_AGAIN (\{.*\})\r?$/gm)].map(m => JSON.parse(m[1]!) as RowAgain);
    return { ...d, again, hp: last?.hp ?? d.hp, stood: last?.stood ?? 0, low: last?.low ?? null, position: last?.from ?? null, ok: r.ok, ticks: r.ticks, line: r.line, ...(r.trouble ? { trouble: r.trouble } : {}), ...(r.death ? { death: r.death } : {}) };
}

/** A cut that failed, or a row of --next that failed after its death or its lost connection. */
export const sweepFailed = (r: { ok: boolean; next?: { ok: boolean }[]; drops?: { next?: { ok: boolean }[] }[] }): boolean => !r.ok || [r, ...(r.drops ?? [])].some(p => p.next?.some(n => !n.ok));
/** One line for each row of --next, under the line of its play. */
export const nextText = (next: readonly NextRow[] | undefined): string =>
    (next ?? []).map(n => `\n         then ${n.row} ${n.ok ? 'fine' : 'STUCK'} ${n.ticks ?? '-'} (${n.uncut ?? '-'})${n.ok ? '' : ` ${clip(n.line ?? '?', 220)}`}`).join('');

/** The `count` rows of the order that follow `row`. */
export const rowsAfter = (order: readonly string[], row: string, count: number): string[] => order.slice(order.indexOf(row) + 1).slice(0, count);

/** One line for each lost connection, the deadly ones first. */
export function dropTable(results: readonly CutResult[]): string {
    const rows = results.flatMap(r => (r.drops ?? []).map(d => ({ row: r.row, seed: r.seed, uncut: r.ticks, ...d }))).sort((a, b) => (a.low ?? 999) - (b.low ?? 999));
    return rows.map(d => `${d.low === 0 ? 'DEATH' : d.low === null ? '?    ' : 'lives'}  ${d.row.padEnd(26)} s${d.seed}  tick ${d.at}  hp ${d.hp} low ${d.low ?? '-'}  ${d.near ? `beside levels ${d.near}` : `lost ${d.loss} uncut`}  alone ${d.stood}  at ${d.position?.join(',') ?? '-'}  ${!d.ok ? 'STUCK' : d.again.length ? `slow, entry ${d.again.length + 2}` : 'fine'} ${d.ticks ?? '-'} (${d.uncut ?? '-'})${d.again.map(a => `\n         failed after ${a.ticks} at ${a.position.join(',')} hp ${a.hp ?? '-'}: ${clip(a.line ?? '?', 220)}`).join('')}${d.ok ? '' : `\n         ${clip(d.line ?? '?', 220)}`}${d.trouble ? `\n         ${d.trouble}` : ''}${d.death ? `\n         ${deathText(d.death)}` : ''}${nextText(d.next)}`).join('\n');
}

export const cutResults = (log: string): CutResult[] =>
    [...log.matchAll(/(?:^|\s)CUT_RESULT (\{.*\})\s*$/gm)].map(m => JSON.parse(m[1]!) as CutResult);

/** The rows that the live account played, whole. `uncut` holds the live ticks, so `extra` is practice minus live. */
export const liveCuts = (rows: readonly string[], stages: Readonly<Record<string, { ticks: number; open?: boolean; tries?: unknown }>>, account = '', all = false): Cut[] =>
    rows.flatMap(row => stages[row] ? [{ row, at: 0, tick: 0, tasks: 0, uncut: stages[row]!.open ? null : stages[row]!.ticks, ...((stages[row]!.tries || all) && account ? { live: account } : {}) }] : []);

/** One line that says how near the rows come to live. */
export function liveScore(results: readonly CutResult[]): string {
    const done = results.filter(r => r.ok && r.ticks !== null && r.uncut), sum = (of: (r: CutResult) => number) => done.reduce((n, r) => n + of(r), 0);
    const near = done.filter(r => Math.abs(r.ticks! - r.uncut!) <= Math.max(10, 0.1 * r.uncut!)).length;
    return `LIVE_SCORE ${JSON.stringify({ rows: done.length, near, live: sum(r => r.uncut!), practice: sum(r => r.ticks!), failed: results.length - done.length })}`;
}

interface RehearsalTicks { account?: string; rows: { ok: boolean; rows?: { row: string; ticks: number }[] }[] }
type PracticeRowTicks = Readonly<Record<string, { ticks?: Readonly<Record<string, number>> } | undefined>>;
/** The whole ticks of each row, from the rehearsal. A row in which the rehearsal stopped takes the practice ticks of its account. */
export const uncutTicks = (report: RehearsalTicks, practice: PracticeRowTicks): Map<string, number> => new Map([
    ...Object.entries(practice[report.account ?? '']?.ticks ?? {}),
    ...report.rows.filter(r => r.ok).flatMap(r => r.rows ?? []).map((r): [string, number] => [r.row, r.ticks]),
]);


const goodsLost = (save: string, ids: readonly number[]) => { const owned = ownedOfSave(readFileSync(save)); return ids.some(id => owned.has(id)); };
/** The goods at the end of the uncut row. A rehearsal that stopped in the row has its start save and no end save: null. */
export const uncutGoods = (row: string, endOf: () => string): Map<number, number> | null => {
    try { return ownedOfSave(readFileSync(endOf())); } catch (e) { console.log(`CUT_NO_END ${row}: ${e instanceof Error ? e.message : e}`); return null; }
};
const lossOf = (death: RowDeath, uncut: ReadonlyMap<number, number> | null) => ({ at: death.at, tile: death.tile, ...(death.second ? { second: death.second } : {}), ...(death.leave ? { leave: death.leave } : {}), lost: deathLosses(uncut, death) });

/** The hosted half: plays the cuts of one shard, one engine at a time, from the start saves of the rehearsal in `dir`. */
async function runShard(args: SweepArgs, shard: number, seed: number, dir: string): Promise<number> {
    const report = JSON.parse(readFileSync(join(dir, 'report.json'), 'utf8')) as RehearsalTicks;
    const { probeStart } = args.without ? await import('../scripts/measure/route-chain') : { probeStart: null };
    const uncut = uncutTicks(report, JSON.parse(readFileSync(join(root, 'scripts/ironman-live-run/practice-ticks.json'), 'utf8')) as PracticeRowTicks);
    const stages = args.live ? liveStagesOf(args.live) : null;
    const rows = [...new Set(args.rows.map(rowOf))];
    const planned = stages ? liveCuts(rows, stages, args.live, !!args.alone) : args.alone ? liveCuts(rows, Object.fromEntries(rows.map(row => [row, { ticks: uncut.get(row) ?? 0 }])), NO_LIVE, true) : cutPlan(args.rows, row => uncut.get(row), args.at);
    // Each shard plans the same cuts, so one of them names the rows that the ticks of the rehearsal leave out.
    if (shard === 0) for (const line of leftOutLines(args.rows, planned, row => uncut.get(row), seed, args.live)) console.log(line);
    const cuts = shardCuts(randomCuts(planned, args.random).filter(c => !probeStart || c.tick !== null && goodsLost(probeStart(dir, seed, c.row), args.without!)).map(c => (args.die ? { ...c, tasks: 0 } : c)), shard, args.shards);
    const logs = join(root, '.practice', 'cut-sweep', `seed-${seed}`);
    mkdirSync(logs, { recursive: true });
    // With --alone, <row>@<tick> names the tick of the lost connection itself.
    const asked = new Map<string, Danger[]>();
    if (args.alone) for (const word of args.rows) if (word.includes('@')) asked.set(rowOf(word), [...(asked.get(rowOf(word)) ?? []), { at: Number(word.split('@')[1]), hp: 0, loss: 0 }]);
    let failed = 0;
    // The rows after `row`, each from the end save of the one before. A save check can call the first play red, but its
    // end save is there. The first row that fails ends the list.
    const playNext = async (row: string, end: string, name: string): Promise<NextRow[]> => {
        const { chainRoute, ROUTES } = await import('../scripts/measure/route-cases');
        const order = chainRoute(ROUTES[ROUTE]!, {}, { IRONMAN_AUDIT_SAVES: '1' }).segments.map(s => s.id), played: NextRow[] = [], passed: string[] = [];
        for (const id of rowsAfter(order, row, args.next!)) {
            if (!existsSync(end)) { played.push({ row: id, ok: false, ticks: null, uncut: uncut.get(id) ?? null, line: 'the play before it left no end save' }); break; }
            const proc = Bun.spawn(['bun', 'scripts/measure/route-chain.ts', ROUTE, '--probe', id, '--start-save', end, '--hydrate-from', dir, '--seed', String(seed), ...args.sets.flatMap(s => ['--set', s])],
                { cwd: root, stdout: 'pipe', stderr: 'pipe', windowsHide: true, env: { ...process.env, BENCH_SKIP_PLANNERS: '1' } });
            const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
            await proc.exited;
            const stage = /^AUDIT_STAGE \{.*?"i":(\d+)/m.exec(out), probe = /^AUDIT_RESULT .*"dir":"([^"]+)"/m.exec(out);
            const file = stage && probe ? join(resolve(root, probe[1]!), `${stage[1]!.padStart(2, '0')}-${id}`) : null;
            await Bun.write(join(logs, `${name}-then-${id}.probe.log`), out + err);
            if (file && existsSync(file + '.log')) copyFileSync(file + '.log', join(logs, `${name}-then-${id}.log`));
            const { ok, ticks, line } = readCut({ row: id, at: 0, tick: 0, tasks: 0, uncut: uncut.get(id) ?? null }, seed, out + err, file && existsSync(file + '.log') ? readFileSync(file + '.log', 'utf8') : null, 0);
            played.push({ row: id, ok, ticks, uncut: uncut.get(id) ?? null, line });
            if (!ok || !file) break;
            end = file + '.sav';
            passed.push(dirname(file));
        }
        // The traces of the passed rows are large and have no reader.
        for (const dir of passed) rmSync(dir, { recursive: true, force: true });
        return played;
    };
    const play = async (cut: Cut, crash = args.crash, drop?: Danger): Promise<{ result: CutResult; log: string; next?: NextRow[] }> => {
        const t0 = Date.now(), name = `${cut.row}-${cut.at}${cut.rng === undefined ? '' : `-r${cut.rng}`}${args.crash && !crash ? '-planned' : ''}${drop ? `-drop${drop.at}` : ''}`;
        if (cut.tick === null) return { result: readCut(cut, seed, 'the rehearsal has no ticks of this row', null, 0), log: '' };
        const start = args.without || args.die ? await import('../scripts/measure/route-chain') : null;
        const own = args.without ? goodsOfSave(readFileSync(start!.probeStart(dir, seed, cut.row))) : null, less = own && goodsWithout(own, new Set(args.without));
        // A play with nothing removed would pass and prove nothing.
        if (own && !less) return { result: readCut(cut, seed, `the start save holds none of --without ${args.without!.join(',')}`, null, 0), log: '' };
        const goods = less ? encodeGoods(less) : stages && encodeGoods(stages[cut.row]!.goods), ends = drop ? await import('../scripts/measure/route-chain') : null;
        const proc = Bun.spawn(['bun', 'scripts/measure/route-chain.ts', ROUTE, '--probe', cut.row, ...(goods || cut.live ? [...(goods ? ['--goods', goodsId(goods)] : []), ...(cut.live ? ['--cut-live', cut.live] : [])] : cut.tick ? ['--cut-tick', String(cut.tick)] : []), ...(crash ? ['--cut-crash'] : []), ...(args.die ? ['--cut-die'] : []), ...(args.how ? ['--die-how', args.how] : []), ...(cut.tasks ? ['--cut-tasks', String(cut.tasks)] : []),
            '--hydrate-from', dir, '--seed', String(seed), ...args.sets.flatMap(s => ['--set', s])], { cwd: root, stdout: 'pipe', stderr: 'pipe', windowsHide: true, env: { ...process.env, BENCH_SKIP_PLANNERS: '1', ...(cut.rng === undefined ? {} : { ROUTE_RNG_SEED: String(cut.rng) }), ...(goods ? { ROUTE_GOODS: goods } : {}), ...(drop ? { CUT_DROP: `${drop.at}+${args.alone}`, CUT_AGAIN: String(AGAIN) } : args.alone ? { CUT_ALONE: String(args.alone) } : {}) } });
        const [out, err] = await Promise.all([new Response(proc.stdout).text(), new Response(proc.stderr).text()]);
        await proc.exited;
        const stage = /^AUDIT_STAGE \{.*?"i":(\d+)/m.exec(out), probe = /^AUDIT_RESULT .*"dir":"([^"]+)"/m.exec(out);
        const log = stage && probe ? join(resolve(root, probe[1]!), `${stage[1]!.padStart(2, '0')}-${cut.row}.log`) : null;
        if (log && existsSync(log)) copyFileSync(log, join(logs, name + '.log'));
        await Bun.write(join(logs, name + '.probe.log'), out + err);
        const text = log && existsSync(log) ? readFileSync(log, 'utf8') : null, result = readCut(cut, seed, out + err, text, Date.now() - t0);
        const died = text && /^ROW_DIED (\{.*\})\r?$/m.exec(text);
        if (args.die) result.death = died ? { ...lossOf(JSON.parse(died[1]!) as RowDeath, uncutGoods(cut.row, () => start!.rowEnd(dir, seed, cut.row))), entries: 1 + [...text!.matchAll(/^ROW_AGAIN /gm)].length } : null;
        if (ends && died) result.death = { ...lossOf(JSON.parse(died[1]!) as RowDeath, uncutGoods(cut.row, () => ends.rowEnd(dir, seed, cut.row))), entries: 1 + [...text!.matchAll(/^ROW_AGAIN /gm)].length };
        const escaped = args.die && !died && text ? /^ROW_ESCAPED \{"escapes":([1-9]\d*)\}/m.exec(text) : null;
        if (escaped) result.escapes = Number(escaped[1]);
        let next: NextRow[] | undefined;
        // A play with no death would only repeat the uncut rows.
        if ((drop || args.die && died) && args.next && stage && probe) next = await playNext(cut.row, join(resolve(root, probe[1]!), `${stage[1]!.padStart(2, '0')}-${cut.row}.sav`), name);
        // The trace of a passed cut is large and has no reader.
        if (result.ok && probe) rmSync(resolve(root, probe[1]!), { recursive: true, force: true });
        return { result, log: text ?? '', next };
    };
    for (const cut of cuts) {
        let { result, log, next } = await play(cut);
        const again = recut(cut, log) ?? rescaled(cut, result);
        if (again) ({ result, next } = await play(again));
        if (next) result.next = next;
        if (args.crash && !result.ok && cut.tick !== null) {
            const { ok, ticks, step, line } = (await play(again ?? cut, false)).result;
            result.planned = { ok, ticks, step, line };
        }
        if (args.alone && result.dangers) {
            result.drops = [];
            for (const d of asked.get(cut.row) ?? result.dangers) {
                const played = await play(again ?? cut, false, d);
                result.drops.push({ ...dropResult(d, played.result, played.log), ...(played.next ? { next: played.next } : {}) });
            }
        }
        if (sweepFailed(result)) failed++;
        console.log('CUT_RESULT ' + JSON.stringify(result));
    }
    console.log(`CUT_SHARD ${JSON.stringify({ seed, shard, of: args.shards, cuts: cuts.length, failed })}`);
    return failed ? 1 : 0;
}

function gh(args: string[], timeout?: number): string {
    const r = spawnSync('gh', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, windowsHide: true, timeout });
    if (r.status !== 0) throw Error(`gh ${args.slice(0, 3).join(' ')}: ${(r.stderr || r.stdout || `no end in ${timeout} ms`).trim().slice(0, 400)}`);
    return r.stdout;
}

/** The download of a rehearsal takes seconds, but it can hang until the job ends. */
const DOWNLOAD_LIMIT_MS = 180_000;
/** One more try after a failure. The second failure goes to the caller. */
export function twice<T>(run: () => T): T {
    try { return run(); } catch (e) { console.warn(`second try after: ${e instanceof Error ? e.message : e}`); }
    return run();
}

/** Downloads the rehearsal of `run` for one seed: the small probe input set when the run has one, else its full evidence. */
function fetchRehearsal(repo: string, run: string, seed: number, out: string): void {
    const info = JSON.parse(gh(['api', `repos/${repo}/actions/runs/${run}`])) as { path: string; event: string; head_sha: string };
    if (info.path !== '.github/workflows/ci.yml' || info.event !== 'workflow_dispatch') throw Error(`run ${run} is no dispatched CI run`);
    const { artifacts } = JSON.parse(gh(['api', `repos/${repo}/actions/runs/${run}/artifacts?per_page=100`])) as { artifacts: { name: string; expired: boolean }[] };
    const name = [`probe-inputs-${ROUTE}-s${seed}-${info.head_sha}`, `route-chain-${ROUTE}-s${seed}-${info.head_sha}`].find(n => artifacts.some(a => a.name === n && !a.expired));
    if (!name) throw Error(`run ${run} has no rehearsal of seed ${seed}`);
    twice(() => gh(['run', 'download', run, '--repo', repo, '--name', name, '--dir', out], DOWNLOAD_LIMIT_MS));
    if (!existsSync(join(out, `seed-${seed}`, 'report.json'))) throw Error(`run ${run} has no seed-${seed}/report.json`);
}

async function accountOrder(account: string): Promise<{ order: string[]; ticks: Record<string, number> }> {
    process.env.IRONMAN_PLAN_ACCOUNT = account;
    const { planStages } = await import('../scripts/ironman-live-run/plan-stages');
    const file = JSON.parse(readFileSync(join(root, 'scripts/ironman-live-run/practice-ticks.json'), 'utf8')) as Record<string, { ticks?: Record<string, number> }>;
    return { order: planStages().map(s => s.args![1]!), ticks: file[account]?.ticks ?? {} };
}

async function main(): Promise<number> {
    let argv = process.argv.slice(2);
    const value = (flag: string) => { const i = argv.indexOf(flag); return i >= 0 ? argv.splice(i, 2)[1] : undefined; };
    const has = (flag: string) => { const i = argv.indexOf(flag); if (i < 0) return false; argv.splice(i, 1); return true; };
    const routeArgs = value('--route-args'), shard = value('--shard'), fetchTo = value('--fetch'), dir = value('--dir');
    const seeds = value('--seeds') ?? '7';
    const repo = () => process.env.GITHUB_REPOSITORY || repoSlug(spawnSync('git', ['remote', 'get-url', 'origin'], { cwd: root, encoding: 'utf8', windowsHide: true }).stdout);
    if (routeArgs !== undefined) {
        const args = parseSweepArgs(routeArgs);
        if (fetchTo) { fetchRehearsal(repo(), args.run, Number(seeds), fetchTo); return 0; }
        if (!dir || shard === undefined) throw Error('a hosted shard needs --shard and --dir');
        return runShard(args, Number(shard), Number(seeds), dir);
    }
    const live = value('--live');
    const account = value('--account') ?? live ?? 'HaggisNew', random = value('--random')?.split('-').map(Number) as [number, number] | undefined, at = (value('--at') ?? (random || argv.includes('--without') ? '0' : '25,50,75')).split(',').map(Number), from = value('--from'), hydrate = value('--hydrate-run');
    const shards = Number(value('--shards') ?? 8), list = has('--list'), noWait = has('--no-wait'), crash = has('--crash'), alone = Number(value('--alone') ?? 0), next = Number(value('--next') ?? 0), die = has('--die'), how = value('--how'), without = value('--without')?.split(',').map(Number);
    const more: string[] = [];
    for (let set = value('--set'); set; set = value('--set')) more.push(set);
    let run = value('--run');
    const ref = value('--ref') ?? spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: root, encoding: 'utf8', windowsHide: true }).stdout.trim();
    if (!run) {
        argv = cutWords(argv);
        const { order, ticks } = await accountOrder(account);
        const unknown = [...argv.map(rowOf), ...(from ? [from] : [])].filter(r => !order.includes(r));
        if (unknown.length) throw Error(`not in the order of ${account}: ${unknown.join(', ')}`);
        const rows = argv.length ? argv : order.slice(from ? order.indexOf(from) : 0);
        const { planRowTicks } = await import('../scripts/ironman-live-run/plan-stages');
        const uncutOf = (row: string) => ticks[row] ?? planRowTicks(row);
        const cuts = live ? liveCuts([...new Set(rows.map(rowOf))], liveStagesOf(live)) : cutPlan(rows, uncutOf, at);
        for (const line of leftOutLines(rows, cuts, uncutOf, null, live)) console.log(line);
        if (list) {
            for (const c of cuts) console.log(`${c.row.padEnd(26)} ${String(c.at).padStart(3)}%  tick ${String(c.tick).padStart(6)} of ${c.uncut}${c.tasks ? `, then ${c.tasks} Slayer tasks` : ''}`);
            return 0;
        }
        if (!hydrate) throw Error(`--hydrate-run <id> is missing: start a traced rehearsal with
  gh workflow run CI -f route_chain=${ROUTE} -f bench_seeds=${seeds} -f route_args='--no-cache --trace' -f plan_account=${account}`);
        const playable = rows.filter(word => cuts.some(c => c.row === rowOf(word)));
        const route_args = sweepRouteArgs({ rows: playable, at, run: hydrate, shards, crash, sets: [...(live ? LIVE_SETS : ['IRONMAN_ELIGIBLE=1']), ...more], ...(live ? { live } : {}), ...(alone ? { alone } : {}), ...(next ? { next } : {}), ...(random ? { random } : {}), ...(die ? { die } : {}), ...(how ? { how } : {}), ...(without ? { without } : {}) });
        parseSweepArgs(route_args);
        const { artifacts } = JSON.parse(gh(['api', `repos/${repo()}/actions/runs/${hydrate}/artifacts?per_page=100`]));
        const unsaved = unsavedSeeds(hydrate, seeds, artifacts);
        if (unsaved) throw Error(unsaved);
        const saved = savedRun(repo(), hydrate, seeds.split(',')[0]!, artifacts);
        const wrong = saved && wrongOrder(hydrate, saved, planLogins(await import('../scripts/measure/route-cases')), playable.map(rowOf), account);
        if (wrong) throw Error(wrong);
        const since = Date.now() - 5_000, title = accountRunTitle(ROUTE, seeds, route_args).trim();
        gh(['api', '-X', 'POST', `repos/${repo()}/actions/workflows/ci.yml/dispatches`, '-f', `ref=${ref}`, '-f', `inputs[route_chain]=${ROUTE}`, '-f', `inputs[bench_seeds]=${seeds}`,
            '-f', `inputs[route_args]=${route_args}`, '-f', `inputs[plan_account]=${account}`]);
        for (let i = 0; !run && i < 20; i++) {
            await Bun.sleep(2_000);
            const runs = JSON.parse(gh(['api', `repos/${repo()}/actions/workflows/ci.yml/runs?event=workflow_dispatch&branch=${encodeURIComponent(ref)}&per_page=10`])) as { workflow_runs: { id: number; created_at: string; display_title: string }[] };
            run = pickDispatchedRun(runs.workflow_runs, since, title);
        }
        if (!run) throw Error('the dispatched run did not appear');
        console.log(`cut-sweep: run ${run} (${playable.length} rows, ${cuts.length} cuts, seeds ${seeds}, ref ${ref})`);
        if (noWait) return 0;
    }
    await waitForRuns([run], ghRunWaits(repo()));
    const { jobs } = JSON.parse(gh(['api', `repos/${repo()}/actions/runs/${run}/jobs?per_page=100`])) as { jobs: { id: number; name: string; conclusion: string | null; started_at: string; completed_at: string }[] };
    const mine = jobs.filter(j => j.name.startsWith('route-cuts '));
    const logs = mine.flatMap(j => { try { return [gh(['run', 'view', run!, '--repo', repo(), '--job', String(j.id), '--log'])]; } catch (e) { console.error(`cut-sweep: could not read ${j.name}: ${String(e)}`); return []; } });
    for (const line of logs.flatMap(leftOutOf)) console.log(line);
    const results = logs.flatMap(cutResults);
    if (!results.length) { console.error(`cut-sweep: run ${run} has no cut result`); return 2; }
    const order = [...new Set(results.map(r => r.row))], known = (await accountOrder(account)).order;
    order.sort((a, b) => known.indexOf(a) - known.indexOf(b));
    results.sort((a, b) => order.indexOf(a.row) - order.indexOf(b.row) || a.at - b.at || a.seed - b.seed || (a.rng ?? 0) - (b.rng ?? 0));
    console.log(sweepTable(results));
    if (results.some(r => r.drops)) console.log(dropTable(results));
    if (results.some(r => r.death !== undefined)) {
        const { itemName } = await import('../packages/core/src/trip');
        for (const r of results) if (r.death !== undefined) console.log(`${deathMark(r)} ${r.row}@${r.at} s${r.seed}: ${r.death ? deathText(r.death, id => `${itemName(id) ?? 'item'} ${id}`) : r.escapes ? `the account escaped its killer ${r.escapes} times` : 'no death: the row ended first'}${nextText(r.next)}`);
    }
    if (results.every(r => r.live || r.tick === 0 && r.rng === undefined)) console.log(liveScore(results));
    const minutes = mine.reduce((n, j) => n + (Date.parse(j.completed_at) - Date.parse(j.started_at)) / 60_000, 0);
    const failed = results.filter(sweepFailed).length;
    console.log(`CUT_SWEEP ${JSON.stringify({ run, cuts: results.length, failed, jobs: mine.length, hostedMinutes: Math.round(minutes * 10) / 10 })}`);
    return failed ? 1 : 0;
}

if (import.meta.main) {
    try { process.exit(await main()); } catch (err) { console.error(`cut-sweep: ${err instanceof Error ? err.message : String(err)}`); process.exit(2); }
}

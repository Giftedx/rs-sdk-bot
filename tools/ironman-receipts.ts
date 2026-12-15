// Offline audit of downloaded, uncached ironman-plan-stages runs. No client or campaign starts.
// bun tools/ironman-receipts.ts <artifact parent directory> <tested commit> [7,8,9]
import { deepStrictEqual, ok, strictEqual as eq } from 'node:assert';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parsePracticeSave, saveClock, saveFingerprint, saveMetaOf } from '../packages/core/src/player-save';
import { LIVE_TICK_MS } from '../packages/core/src/websocket-proxy';
import type { TickKind } from '../packages/core/src/ledger';
import { xpForLevel } from '../packages/core/src/xp-curve';
import { MAX_QP } from '../packages/planner/src/haggis/model';
import type { QuestClock } from '../packages/practice/src/save-endpoint';
import { planStages, stageGameplay } from '../scripts/ironman-live-run/plan-stages';
import { sessionGroups } from '../scripts/ironman-live-run/session-plan';
import { planRouteSegments, planReceiptPassed } from '../scripts/measure/ironman-plan-route';
import type { SegmentRow } from '../scripts/measure/route-chain';
import { SKILLS } from './route-runs';

const route = 'ironman-plan-stages';
const tick = String(LIVE_TICK_MS);
const groups = sessionGroups(planStages());
const segments = planRouteSegments(true);
const kinds = new Set(Object.keys({
  xp: true, inventory: true, move: true, anim: true, dialog: true, stun: true, idle: true,
} satisfies Record<TickKind, boolean>));

export function traceLength(text: string): number {
  let count = 0;
  for (let start = 0; start < text.length;) {
    const end = text.indexOf('\n', start);
    ok(end > start, 'missing or truncated tick');
    const row = JSON.parse(text.slice(start, end));
    ok(Array.isArray(row) && row.length === 7 && kinds.has(row[1]) &&
      typeof row[2] === 'string' && typeof row[4] === 'boolean', 'invalid tick record');
    eq(row[0], ++count, 'missing, duplicate or unordered tick');
    start = end + 1;
  }
  ok(count > 0, 'empty login');
  return count;
}

export function boardClocks(levels: number[], millis: bigint[], clock: number) {
  const skills: Record<string, number> = {};
  for (const [i, name] of SKILLS.entries()) {
    if (i === 18 || i === 19) continue;
    const at = levels[i]!;
    ok(Number.isSafeInteger(at) && at > 0 && at <= clock, name + ' finish outside account time');
    eq(millis[i], BigInt(at) * BigInt(LIVE_TICK_MS), name + ' clock mismatch');
    skills[name] = at;
  }
  const overall = Math.max(...Object.values(skills));
  return { skills, overall, afterOverall: clock - overall };
}

interface StageEnd {
  stage: string;
  end: number;
  checkpoint: number;
  skills: Record<string, number>;
  qp: number;
  completedQuests: number;
  questClock?: QuestClock | null;
}

// A QP transition is gameplay completion. LoginServer publishes a hiscore separately on save.
// An old trace without the observer only brackets the transition between stage checkpoints.
export function scoreBoards(boards: ReturnType<typeof boardClocks>, ends: StageEnd[]) {
  const closes = { ...boards.skills, Overall: boards.overall };
  const base = Object.values(closes).reduce((a, b) => a + b, 0);
  let start = 0, qp = 0;
  let questPoints: number | null = null;
  let range: [number, number] | undefined;
  const stages = [];
  for (const row of ends) {
    const { stage, end, checkpoint, questClock } = row;
    ok(Number.isSafeInteger(checkpoint) && Number.isSafeInteger(end) &&
      start <= checkpoint && checkpoint <= end, stage + ' clock outside session');
    for (const [skill, at] of Object.entries(boards.skills)) {
      ok(Number.isFinite(row.skills[skill]), stage + ' missing ' + skill);
      eq(row.skills[skill]! >= xpForLevel(99), at <= checkpoint, stage + ' finish mismatch for ' + skill);
    }
    ok(Number.isInteger(row.qp) && qp <= row.qp && row.qp <= MAX_QP, stage + ' invalid QP');
    eq(row.qp === MAX_QP, row.completedQuests === 68, stage + ' quest count mismatch');
    const finishes = Object.entries(closes).filter(([, at]) => start < at && at <= end).map(([name]) => name);
    const skillTicks = Object.values(closes).reduce((sum, at) => sum + Math.max(0, Math.min(at, end) - start), 0);
    let questTicks: number | null = row.qp < MAX_QP ? end - start : 0;
    if (qp < MAX_QP && row.qp === MAX_QP) {
      ok(start < checkpoint, stage + ' missing quest interval');
      if (questClock !== undefined) {
        ok(questClock && questClock.qp === MAX_QP && Number.isInteger(questClock.before) &&
          qp <= questClock.before && questClock.before < MAX_QP, stage + ' missing QP transition');
        const at = questClock.playtime;
        ok(Number.isSafeInteger(at) && at > start && at <= checkpoint &&
          questClock.playtimeMs === at * LIVE_TICK_MS, stage + ' invalid QP clock');
        questPoints = at;
      }
      range = questPoints === null ? [start + 1, checkpoint] : [questPoints, questPoints];
      finishes.push('Quest Points');
      questTicks = questPoints === null ? null : questPoints - start;
    }
    stages.push({ stage, ticks: end - start, finishes, boardTicks: questTicks === null ? null : skillTicks + questTicks });
    start = end;
    qp = row.qp;
  }
  ok(range && start === boards.overall + boards.afterOverall, 'incomplete route clock');
  const score = questPoints === null ? null : base + questPoints;
  if (score !== null) eq(stages.reduce((sum, s) => sum + s.boardTicks!, 0), score, 'board ticks mismatch');
  return { ...boards, questPoints, questRange: range, score, scoreRange: [base + range[0], base + range[1]], stages };
}

export function verifyPractice(folder: string, sha: string, seed: number) {
  return verifyPracticeSeed(join(folder, `route-chain-${route}-s${seed}-${sha}`, 'seed-' + seed), sha, seed);
}

export function verifyPracticeSeed(root: string, sha: string, seed: number) {
  ok(/^[a-f0-9]{40}$/.test(sha) && Number.isSafeInteger(seed) && seed >= 0, 'invalid commit or seed');
  const report = JSON.parse(readFileSync(join(root, 'report.json'), 'utf8'));
  eq(report.route, route);
  eq(report.seed, seed);
  eq(report.ok, true, 'incomplete practice');
  eq(report.rows.length, groups.length);
  eq(segments.length, groups.length);
  let clock = 0, fingerprint = 'new-account', logins = 0, receipts = 0;
  const timings = [];
  const ends: StageEnd[] = [];
  let boards;
  for (const [i, group] of groups.entries()) {
    const segment = segments[i]!;
    const name = String(i).padStart(2, '0') + '-' + segment.id;
    const row: SegmentRow = report.rows[i];
    eq(row.i, i);
    eq(row.id, segment.id);
    eq(row.ok, true, name);
    eq(row.cached, false, name + ' cached');
    eq(row.startFingerprint, fingerprint, name + ' start save');
    eq(row.startPlaytime, clock, name + ' start clock');
    const log = readFileSync(join(root, name + '.log'), 'utf8');
    const records = (tag: string) => Array.from(log.matchAll(new RegExp('^' + tag + ' (.+)$', 'gm')), m => JSON.parse(m[1]!));
    const ids = group.map(stage => stage.id);
    ok(planReceiptPassed(log, ids[0]!, ids), name + ' guards, logout or receipts');
    deepStrictEqual(records('IRONMAN_CLOCK'), [{ BENCH_TICK_MS: tick, SIM_TICK_MS: tick, SIM_WAIT_TICK_MS: tick }]);
    const partner = segment.companions?.[0]?.preset;
    const env = { ...stageGameplay(!!group[0]!.needsAlt, {}), ...(partner ? {
      ARRAV_HELPER_READY: partner === 'quest_arrav_staged' ? '1' : '0',
      HERO_HELPER_ASSIST: partner === 'quest_hero_assist' ? '1' : '0',
    } : {}) };
    deepStrictEqual(records('IRONMAN_GAMEPLAY'), [JSON.parse(JSON.stringify(env))]);
    const states = records('STAGE_STATE');
    deepStrictEqual(states.map(s => s.stage), ids);
    deepStrictEqual(records('PLAN_ROW_START').map(s => s.stage), ids);
    const account = states[0].account.toLowerCase();
    ok(account.length > 0);
    for (const [j, receipt] of records('STAGE_RECEIPT').entries()) {
      eq(receipt.source.sha, sha, name + ' source');
      eq(receipt.exitCode, 0);
      eq(receipt.account.toLowerCase(), account);
      eq(states[j].account.toLowerCase(), account);
      receipts++;
    }
    const dir = join(root, 'trace', name);
    const files = readdirSync(dir).filter(f => f.toLowerCase().startsWith(account + '-') && f.endsWith('.ticks'));
    ok(files.length, name + ' missing trace');
    for (const f of files) clock += traceLength(readFileSync(join(dir, f), 'utf8'));
    logins += files.length;
    eq(row.ticks, clock - row.startPlaytime, name + ' trace length');
    eq(row.endPlaytime, clock);
    const raw = readFileSync(join(root, name + '.sav'));
    const save = parsePracticeSave(raw);
    const saved = saveClock(raw);
    const meta = saveMetaOf(save)!;
    const checkpoints = records('SESSION_CHECKPOINT');
    if (ids.length > 1 || checkpoints.length) deepStrictEqual(checkpoints.map(c => c.stage), ids);
    for (const [j, stage] of ids.entries()) {
      const state = states[j], point = checkpoints[j];
      const last = j === ids.length - 1;
      const snapshot = last ? raw : readFileSync(join(dir, stage + '.sav'));
      if (!last) {
        eq(createHash('sha256').update(snapshot).digest('hex'), point.sha256, stage + ' checkpoint digest');
        eq(saveClock(snapshot).playtime, point.playtime, stage + ' checkpoint clock');
      }
      const audit = last ? save : parsePracticeSave(snapshot);
      eq(audit.vars[101] ?? 0, state.qp, stage + ' saved QP');
      for (const [index, skill] of SKILLS.entries()) {
        if (index === 18 || index === 19) continue;
        eq(audit.skills[index]!.xp >= xpForLevel(99), state.skills[skill] >= xpForLevel(99), stage + ' saved ' + skill);
      }
      ends.push({ stage, end: last ? clock : point.playtime, checkpoint: point?.playtime ?? clock,
        skills: state.skills, qp: state.qp, completedQuests: state.completedQuests, questClock: point?.questClock });
    }
    eq(saved.playtime, clock, name + ' saved clock');
    eq(meta.playtimeMs, BigInt(clock) * BigInt(LIVE_TICK_MS), name + ' saved milliseconds');
    fingerprint = saveFingerprint(save, saved.energy);
    eq(row.endFingerprint, fingerprint, name + ' end save');
    timings.push({ name, stages: ids, ticks: row.ticks, wallMs: row.wallMs });
    if (i === groups.length - 1) {
      const final = states.at(-1);
      eq(final.qp, MAX_QP);
      eq(final.completedQuests, 68);
      boards = boardClocks(meta.levelPlaytime!, meta.levelPlaytimeMs!, clock);
    }
  }
  ok(boards);
  eq(clock, report.ticks);
  return { seed, clock, logins, receipts, boards: scoreBoards(boards, ends), timings };
}

if (import.meta.main) {
  const start = performance.now();
  const [folder, sha, list = '7,8,9'] = process.argv.slice(2);
  ok(folder && sha && /^\d+(,\d+)*$/.test(list), 'expected artifact parent, commit and optional seeds');
  const seeds = list.split(',').map(Number);
  eq(seeds.length, new Set(seeds).size, 'duplicate seed');
  const runs = seeds.map(seed => verifyPractice(folder, sha, seed));
  console.log(JSON.stringify({ proof: 'saved practice only', sha, runs, elapsedMs: Math.round(performance.now() - start) }));
}

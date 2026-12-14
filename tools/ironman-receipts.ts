// Offline audit of downloaded, uncached ironman-plan-stages runs. No client or campaign starts.
// bun tools/ironman-receipts.ts <artifact parent directory> <tested commit> [7,8,9]
import { deepStrictEqual, ok, strictEqual as eq } from 'node:assert';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { parsePracticeSave, saveClock, saveFingerprint, saveMetaOf } from '../packages/core/src/player-save';
import { LIVE_TICK_MS } from '../packages/core/src/websocket-proxy';
import type { TickKind } from '../packages/core/src/ledger';
import { xpForLevel } from '../packages/core/src/xp-curve';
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
  // Quest Points is stamped separately on save. There is no levelPlaytime entry for it.
  return { skills, overall, afterOverall: clock - overall };
}

export function verifyPractice(folder: string, sha: string, seed: number) {
  ok(/^[a-f0-9]{40}$/.test(sha) && Number.isSafeInteger(seed) && seed >= 0, 'invalid commit or seed');
  const root = join(folder, `route-chain-${route}-s${seed}-${sha}`, 'seed-' + seed);
  const report = JSON.parse(readFileSync(join(root, 'report.json'), 'utf8'));
  eq(report.route, route);
  eq(report.seed, seed);
  eq(report.ok, true, 'incomplete practice');
  eq(report.rows.length, groups.length);
  eq(segments.length, groups.length);
  let clock = 0, fingerprint = 'new-account', logins = 0, receipts = 0;
  const timings = [];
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
    eq(saved.playtime, clock, name + ' saved clock');
    eq(meta.playtimeMs, BigInt(clock) * BigInt(LIVE_TICK_MS), name + ' saved milliseconds');
    fingerprint = saveFingerprint(save, saved.energy);
    eq(row.endFingerprint, fingerprint, name + ' end save');
    timings.push({ name, stages: ids, ticks: row.ticks, wallMs: row.wallMs });
    if (i === groups.length - 1) {
      const final = states.at(-1);
      eq(final.qp, 145);
      eq(final.completedQuests, 68);
      boards = boardClocks(meta.levelPlaytime!, meta.levelPlaytimeMs!, clock);
      for (const skill of Object.keys(boards.skills)) {
        const xp = save.skills[SKILLS.indexOf(skill as typeof SKILLS[number])]!.xp;
        ok(xp >= xpForLevel(99) && final.skills[skill] >= xpForLevel(99), skill + ' incomplete');
      }
    }
  }
  ok(boards);
  eq(clock, report.ticks);
  return { seed, clock, logins, receipts, boards, timings };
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

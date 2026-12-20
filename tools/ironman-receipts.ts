// Offline audit of downloaded, uncached ironman-plan-stages runs. No client or campaign starts.
// bun tools/ironman-receipts.ts <artifact parent directory> <tested commit> [7,8,9]
// Append --qualify to check the full three-seed rehearsal against this clean, patched checkout.
// Add --account <name> to audit a run of that live account's order (ironman-seeds.json accounts; IRONMAN_PLAN_ACCOUNT).
import { deepStrictEqual, ok, strictEqual as eq } from 'node:assert';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { ironmanOfSave, parsePracticeSave, saveClock, saveFingerprint, saveMetaOf } from '../packages/core/src/player-save';
import { LIVE_TICK_MS } from '../packages/core/src/websocket-proxy';
import type { TickKind } from '../packages/core/src/ledger';
import { xpForLevel } from '../packages/core/src/xp-curve';
import publicBoards from '../packages/planner/src/public-hiscores.json';
import type { QuestClock } from '../packages/practice/src/save-endpoint';
import { PLAN_ACCOUNT_ENV, planOrder, planStages, stageGameplay, stagedHelperEnv, stageIdFor, START_ROW, STAGE_GUARDS, usePlanAccount } from '../scripts/ironman-live-run/plan-stages';
import { sourceRevision } from '../scripts/ironman-live-run/stage-receipt';
import { sessionGroups } from '../scripts/ironman-live-run/session-plan';
import { planRouteSegments, planReceiptPassed } from '../scripts/measure/ironman-plan-route';
import type { SegmentRow } from '../scripts/measure/route-chain';
import { buildRouteManifest, manifestMatches, ROUTE_MANIFEST_FILE, segmentSignature,
  type ManifestCheckTarget, type RouteManifest } from '../scripts/measure/route-manifest';
import { fileDigest, segmentDeps } from '../scripts/measure/dep-cache';
import { checkPin } from './check-pin';
import { ROOT, SKILLS } from './route-runs';

const route = 'ironman-plan-stages';
const tick = String(LIVE_TICK_MS);
// The account order is chosen before the stage groups: their ids (plan-NN-row) come from it.
export function takeAccountArg(argv: string[]): string | undefined {
  const i = argv.indexOf('--account');
  if (i < 0) return undefined;
  const name = argv[i + 1];
  ok(name && name.trim() && !name.startsWith('--') && /^[A-Za-z0-9_ -]{1,12}$/.test(name), 'expected an account name after --account');
  argv.splice(i, 2);
  return name;
}
if (import.meta.main) {
  const account = takeAccountArg(process.argv);
  if (account) usePlanAccount(account);
}
const stages = planStages();
const groups = sessionGroups(stages);
const segments = planRouteSegments({ staged: true });

export function checkPublicRoute(order: readonly string[], sessions: readonly string[], receipts: readonly string[]) {
  ok(order.length === 79 && new Set(order).size === order.length && !order.includes(START_ROW)
    && order.includes('slayer-99') && order.includes('qp-fenkenstrain'), 'incomplete public order');
  const expected = [START_ROW, ...order].map((row, i) => stageIdFor(i, row));
  deepStrictEqual(sessions, expected, 'public sessions differ from planner');
  deepStrictEqual(receipts, expected, 'public receipts differ from planner');
  return expected;
}

/** Only session spans pass --alt to runStageModule. A single-row bench lets the quest infer <account>p. */
export function checkReceiptPartners(
  group: readonly { id: string; needsAlt?: boolean }[],
  companions: readonly { suffix: string }[],
  receipts: readonly { alt: string | null }[],
  account: string,
) {
  eq(receipts.length, group.length, 'partner receipt count');
  let next = 0;
  for (const [i, stage] of group.entries()) {
    const partner = stage.needsAlt ? companions[next++] : undefined;
    if (stage.needsAlt) ok(partner, stage.id + ' missing partner');
    const expected = group.length > 1 && partner ? account.toLowerCase() + partner.suffix : null;
    eq(receipts[i]!.alt === null ? null : receipts[i]!.alt?.toLowerCase(), expected, stage.id + ' partner identity');
  }
  eq(next, companions.length, 'extra partners');
}
export function proofSettings(publicPlan: string) {
  const profile = {
    BENCH_PACKET_COUNTS: '1', IRONMAN_SESSION_CHAIN: '1', ROUTE_SERVICE: '1', IRONMAN_ELIGIBLE: '1',
    RANDOM_EVENTS: '0', BENCH_TICK_MS: tick, SIM_TICK_MS: tick, SIM_WAIT_TICK_MS: tick,
  };
  // The workflow passes the plan in the job environment, outside the explicit --set arguments.
  return { sets: Object.entries(profile).map(([k, v]) => k + '=' + v),
    caseEnvironment: { ...profile, IRONMAN_PUBLIC_PLAN: publicPlan } };
}
const patched = ['vendor/rs-sdk'];

// Reconstruct hosted Linux checkout bytes only for SDK files Git reports as LF in
// the index and CRLF in this worktree. Mixed endings and binary files stay exact.
export function hostedSdkBytes(eol: string, read: (file: string) => Buffer) {
  const crlf = new Set(eol.split('\0').filter(s => /^i\/lf\s+w\/crlf\s/.test(s))
    .map(s => 'vendor/rs-sdk/' + s.split('\t')[1]));
  return (file: string) => {
    const bytes = read(file);
    return crlf.has(file) ? Buffer.from(bytes.toString('latin1').replaceAll('\r\n', '\n'), 'latin1') : bytes;
  };
}

// Resolve expected inputs independently of the downloaded files. Load the bench only
// for qualification so historical replay needs neither a matching checkout nor an engine.
async function qualification(sha: string): Promise<(seed: number) => Target> {
  const plan = process.env.IRONMAN_PUBLIC_PLAN;
  ok(plan && plan !== 'trial', 'qualification needs a measured public plan');
  const { sets, caseEnvironment } = proofSettings(plan);
  checkPublicRoute(planOrder(), groups.flat().map(s => s.id), stages.map(s => s.id));
  deepStrictEqual(sourceRevision(ROOT), { sha, dirty: patched }, 'expected tested checkout with only the SDK patch');
  const sdk = join(ROOT, patched[0]!);
  // Worker revisions cover gameplay only. A local workflow or verifier edit also invalidates the audit.
  for (const [dir, expected] of [[ROOT, ' M vendor/rs-sdk'], [sdk, ' M server/webclient/src/lite/session.ts']] as const) {
    const status = Bun.spawnSync(['git', '-C', dir, 'status', '--porcelain=v1', '--untracked-files=normal', '--ignore-submodules=none'],
      { windowsHide: true });
    eq(status.exitCode, 0, 'cannot establish audit checkout');
    eq(status.stdout.toString().trimEnd(), expected, 'audit checkout must contain only the SDK observer patch');
  }
  const pin = checkPin(sdk, join(ROOT, 'rs-sdk.pin'), ROOT);
  ok(pin.ok && /^[a-f0-9]{40}$/.test(pin.actual), 'SDK HEAD, gitlink, pin or observer patch mismatch');
  eq(Bun.spawnSync(['git', '-C', sdk, 'apply', '--reverse', '--check', join(ROOT, 'patches/rs-sdk-working.patch')],
    { windowsHide: true }).exitCode, 0, 'SDK patch not applied');
  const { benchHarnessFiles, caseClosureFiles, caseHashPrefix, entryClosureFiles, harnessDigest, resolveCaseEntries,
    sdkAndPatchesDigest, sdkAndPatchesFiles, vendorWorkingTreeDigest } = await import('../scripts/measure/bench-exec');
  const { BENCH_JOB_FILES } = await import('../scripts/measure/skiller-bench-cases');
  const { PRESETS } = await import('../packages/practice/src/presets');
  const { IRONMAN_PLAN_STAGES, segmentKey } = await import('../scripts/measure/route-cases');
  const routePlan = { ...IRONMAN_PLAN_STAGES, segments };
  const segmentSignatures = segments.map((s, i) => ({ key: segmentKey(routePlan, i), signature: segmentSignature(s) }));
  const vendorTreeDigest = vendorWorkingTreeDigest();
  ok(/^[a-f0-9]{64}$/.test(vendorTreeDigest), 'unreadable SDK tree');
  const harnessFiles = benchHarnessFiles(), sdkPatchFiles = sdkAndPatchesFiles().map(p => relative(ROOT, p).replaceAll('\\', '/'));
  const eol = Bun.spawnSync(['git', '-C', sdk, 'ls-files', '--eol', '-z', '--', 'sdk', 'server/engine/src',
    'server/webclient/src', 'server/vendor', 'server/content/pack', 'server/content/scripts', 'server/content/maps'],
    { windowsHide: true });
  eq(eol.exitCode, 0, 'SDK file identity unavailable');
  const bytes = hostedSdkBytes(eol.stdout.toString(), file => readFileSync(join(ROOT, file)));
  const harness = harnessDigest(harnessFiles, bytes), sdkDigest = sdkAndPatchesDigest();
  const vendorHashes = new Map<string, string>();
  const digestOf = (path: string) => {
    ok(!path.includes('\\') && !path.includes(':') && !path.startsWith('/') && !path.split('/').includes('..'), 'bad dependency path');
    if (!path.startsWith('vendor/rs-sdk/') || fileDigest(ROOT, path) === '-') return fileDigest(ROOT, path);
    if (!vendorHashes.has(path)) vendorHashes.set(path, createHash('sha256').update(bytes(path)).digest('hex'));
    return vendorHashes.get(path)!;
  };
  const modules = (i: number, recorded: string[]) => {
    const s = segments[i]!;
    const c = { script: s.script, scriptArgs: s.args };
    ok(recorded.includes(s.script), s.id + ' missing loaded script');
    return segmentDeps(recorded, resolveCaseEntries(c), () => caseClosureFiles(c),
      () => entryClosureFiles(['packages/core/src/route-service.ts', 'packages/core/src/route-worker.ts']), entryClosureFiles);
  };
  return (seed: number) => ({
    sdk: pin.actual, route, seed, sets, env: Object.entries(caseEnvironment), segmentSignatures, harnessFiles,
    sdkPatchFiles, vendorTreeDigest, digestOf, modules,
    caseHashes: segments.map((s, i) => caseHashPrefix({
      key: segmentSignatures[i]!.key, script: s.script, scriptArgs: s.args, preset: 'fresh_lumbridge',
      pass: s.pass, timeoutMs: s.timeoutMs, companions: s.companions,
    }, { seed, runs: 1, timeout: 600000, env: caseEnvironment, setKeys: [], presets: PRESETS, sharedJobFiles: BENCH_JOB_FILES },
    harness, sdkDigest).digest('hex').slice(0, 32)),
  });
}

type Target = ManifestCheckTarget & {
  sdk: string;
  caseHashes: string[];
  modules: (i: number, recorded: string[]) => ReturnType<typeof segmentDeps>;
};

export function checkPracticeManifest(manifest: RouteManifest, expected: ManifestCheckTarget & { caseHashes: string[] }, rows: SegmentRow[]) {
  const match = manifestMatches(manifest, expected);
  if (!match.ok) throw Error(match.reason);
  deepStrictEqual(manifest, buildRouteManifest(manifest), 'inconsistent manifest inputs');
  eq(manifest.segments.length, rows.length);
  for (const [i, s] of manifest.segments.entries()) {
    const row = rows[i]!;
    eq(s.caseHash, expected.caseHashes[i], s.key + ' case hash');
    ok(/^[a-f0-9]{64}$/.test(s.deps['scripts/ironman-live-run/run-module.ts'] ?? ''), s.key + ' missing bot source');
    deepStrictEqual([s.i, s.id, s.key, s.caseHash, s.startFingerprint, s.endFingerprint, s.ticks, s.ok, false],
      [row.i, row.id, row.key, row.caseHash, row.startFingerprint, row.endFingerprint, row.ticks, row.ok, row.cached], s.key + ' manifest row');
    for (const [file, digest] of Object.entries(s.deps)) eq(manifest.allDeps[file], digest, file);
  }
  for (const [file, digest] of Object.entries({ ...manifest.harness, ...manifest.sdkAndPatches })) {
    ok(/^[a-f0-9]{64}$/.test(digest), file + ' missing digest');
    eq(manifest.allDeps[file], digest, file);
  }
}

export function checkBenchIdentity(text: string, row: SegmentRow, seed: number) {
  deepStrictEqual(text.match(/^AIO_BENCH start .+$/gm), [
    `AIO_BENCH start cases=1 runs=1 concurrency=1 timeoutMs=600000 lockstep seed=${seed} xpRate=25`,
  ], row.key + ' lockstep profile');
  const results = Array.from(text.matchAll(/^AIO_BENCH_RESULT (.+)$/gm), m => JSON.parse(m[1]!));
  eq(results.length, 1, row.key + ' result count');
  const r = results[0];
  deepStrictEqual([r.case, r.ok, r.passes, r.runs, r.savedTicks, r.endPlaytime, r.endFingerprint, r.endSettled],
    [row.key, true, 1, 1, row.ticks, row.endPlaytime, row.endFingerprint, true], row.key + ' settled result');
}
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

// Saved pre-Slayer runs remain readable. Only the public schema can qualify a current run.
const current = publicBoards.categoriesAfterOverall;
const legacy = current.map((name, index) => index === 18 ? null : name);
export function checkQualificationSkills(names: readonly string[]) {
  deepStrictEqual(names.map(name => /^stat\d+$/i.test(name) ? null : name), current,
    'practice SDK skills do not match the public boards');
}

export function boardClocks(levels: number[], millis: bigint[], clock: number, names: readonly (string | null)[] = legacy) {
  const skills: Record<string, number> = {};
  for (const [i, name] of names.entries()) {
    if (!name) continue;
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
  const modern = Object.hasOwn(boards.skills, 'Slayer');
  const maxQp = modern ? publicBoards.maxQuestPoints : 145;
  const questCount = modern ? publicBoards.questCount : 68;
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
    ok(Number.isInteger(row.qp) && qp <= row.qp && row.qp <= maxQp, stage + ' invalid QP');
    ok(Number.isInteger(row.completedQuests) && row.completedQuests >= 0 && row.completedQuests <= questCount, stage + ' invalid quest count');
    eq(row.qp === maxQp, row.completedQuests === questCount, stage + ' quest count mismatch');
    const finishes = Object.entries(closes).filter(([, at]) => start < at && at <= end).map(([name]) => name);
    const skillTicks = Object.values(closes).reduce((sum, at) => sum + Math.max(0, Math.min(at, end) - start), 0);
    let questTicks: number | null = row.qp < maxQp ? end - start : 0;
    if (qp < maxQp && row.qp === maxQp) {
      ok(start < checkpoint, stage + ' missing quest interval');
      if (questClock !== undefined) {
        ok(questClock && questClock.qp === maxQp && Number.isInteger(questClock.before) &&
          qp <= questClock.before && questClock.before < maxQp, stage + ' missing QP transition');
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

export function verifyPractice(folder: string, sha: string, seed: number, target?: Target) {
  return verifyPracticeSeed(join(folder, `route-chain-${route}-s${seed}-${sha}`, 'seed-' + seed), sha, seed, target);
}

export function verifyPracticeSeed(root: string, sha: string, seed: number, target?: Target) {
  ok(/^[a-f0-9]{40}$/.test(sha) && Number.isSafeInteger(seed) && seed >= 0, 'invalid commit or seed');
  const report = JSON.parse(readFileSync(join(root, 'report.json'), 'utf8'));
  eq(report.route, route);
  eq(report.seed, seed);
  eq(report.ok, true, 'incomplete practice');
  eq(report.rows.length, groups.length);
  eq(segments.length, groups.length);
  if (target) {
    checkQualificationSkills(SKILLS);
    eq(target.seed, seed);
    deepStrictEqual([report.cached, report.segments, report.of, report.failed, report.partialTicks],
      [0, groups.length, groups.length, null, report.ticks], 'incomplete or cached report');
    const manifest: RouteManifest = JSON.parse(readFileSync(join(root, ROUTE_MANIFEST_FILE), 'utf8'));
    checkPracticeManifest(manifest, target, report.rows);
    for (const [i, s] of manifest.segments.entries()) {
      const file = String(i).padStart(2, '0') + '-' + segments[i]!.id + '.modules.json';
      const closure: ReturnType<typeof segmentDeps> = target.modules(i, JSON.parse(readFileSync(join(root, file), 'utf8')));
      eq(s.depSource, closure.source, s.key + ' dependency source');
      deepStrictEqual(Object.keys(s.deps).sort(), closure.files, s.key + ' dependency set');
    }
  }
  let clock = 0, fingerprint = 'new-account', logins = 0;
  const receiptIds: string[] = [];
  const timings = [];
  const ends: StageEnd[] = [];
  let names: readonly (string | null)[] | undefined = target ? current : undefined;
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
    ok(planReceiptPassed(log, ids[0]!, ids, { staged: true, eligible: !!process.env.IRONMAN_PUBLIC_PLAN }), name + ' guards, worker profiles, logout or receipts');
    deepStrictEqual(records('IRONMAN_CLOCK'), [{ BENCH_TICK_MS: tick, SIM_TICK_MS: tick, SIM_WAIT_TICK_MS: tick }]);
    const partners = segment.companions?.map(c => c.preset);
    const env = { ...stageGameplay(!!group[0]!.needsAlt, {}, group[0]!.args?.[1]), ...(partners?.length ? stagedHelperEnv(partners) : {}) };
    deepStrictEqual(records('IRONMAN_GAMEPLAY'), [JSON.parse(JSON.stringify(env))]);
    if (target) {
      checkBenchIdentity(readFileSync(join(root, name + '.bench.log'), 'utf8'), row, seed);
      deepStrictEqual(records('IRONMAN_STAGE_GUARDS'), [STAGE_GUARDS]);
      deepStrictEqual(records('PLAN_ROW_START').map(s => s.row), group.map(s => s.args![1]));
    }
    const states = records('STAGE_STATE');
    deepStrictEqual(states.map(s => s.stage), ids);
    deepStrictEqual(records('PLAN_ROW_START').map(s => s.stage), ids);
    const account = states[0].account.toLowerCase();
    ok(account.length > 0);
    const stageReceipts = records('STAGE_RECEIPT');
    if (target) checkReceiptPartners(group, segment.companions ?? [], stageReceipts, account);
    for (const [j, receipt] of stageReceipts.entries()) {
      eq(receipt.source.sha, sha, name + ' source');
      if (target) {
        deepStrictEqual(receipt.source.dirty, patched, name + ' source changes');
        deepStrictEqual(receipt.state.skills, states[j].skills, name + ' receipt XP');
        eq(receipt.state.qp, states[j].qp, name + ' receipt QP');
        eq(receipt.state.completedQuests, states[j].completedQuests, name + ' receipt quest count');
      }
      eq(receipt.exitCode, 0);
      eq(receipt.account.toLowerCase(), account);
      eq(states[j].account.toLowerCase(), account);
      receiptIds.push(receipt.stage);
    }
    const dir = join(root, 'trace', name);
    const entries = readdirSync(dir);
    const files = entries.filter(f => f.toLowerCase().startsWith(account + '-') && f.endsWith('.ticks'));
    if (target) {
      const traces = entries.filter(f => f.endsWith('.ticks'));
      const actors = new Set(traces.map(f => f.split('-')[0]!.toLowerCase()));
      deepStrictEqual(actors, new Set([account, ...(segment.companions ?? []).map(c => account + c.suffix)]), name + ' trace identities');
      for (const f of traces) if (!files.includes(f)) traceLength(readFileSync(join(dir, f), 'utf8'));
      eq(entries.filter(f => /^packets-.+\.jsonl$/.test(f)).length, files.length, name + ' packet captures');
    }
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
      if (target) eq(ironmanOfSave(snapshot)?.eligible, true, stage + ' missing or lost server Iron Man status');
      if (!last) {
        eq(createHash('sha256').update(snapshot).digest('hex'), point.sha256, stage + ' checkpoint digest');
        eq(saveClock(snapshot).playtime, point.playtime, stage + ' checkpoint clock');
      }
      const audit = last ? save : parsePracticeSave(snapshot);
      eq(audit.vars[101] ?? 0, state.qp, stage + ' saved QP');
      names ??= Object.hasOwn(state.skills, 'Slayer') ? current : legacy;
      eq(Object.hasOwn(state.skills, 'Slayer'), names === current, stage + ' skill schema changed');
      for (const [index, skill] of names.entries()) {
        if (!skill) continue;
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
      ok(names);
      eq(final.qp, names === current ? publicBoards.maxQuestPoints : 145);
      eq(final.completedQuests, names === current ? publicBoards.questCount : 68);
      boards = boardClocks(meta.levelPlaytime!, meta.levelPlaytimeMs!, clock, names);
    }
  }
  ok(boards);
  eq(clock, report.ticks);
  const scored = scoreBoards(boards, ends);
  if (target) {
    checkPublicRoute(planOrder(), groups.flat().map(s => s.id), receiptIds);
    ok(scored.score !== null, 'missing exact quest finish');
  }
  return { seed, clock, logins, receipts: receiptIds.length, boards: scored, timings };
}

if (import.meta.main) {
  const start = performance.now();
  const args = process.argv.slice(2);
  const strict = args.at(-1) === '--qualify';
  if (strict && process.env.IRONMAN_PUBLIC_PLAN === 'trial') throw Error('Unpriced trial orders cannot qualify');
  if (strict) args.pop();
  ok(args.length <= 3, 'unexpected arguments');
  const [folder, sha, list = '7,8,9'] = args;
  ok(folder && sha && /^\d+(,\d+)*$/.test(list), 'expected artifact parent, commit and optional seeds');
  const seeds = list.split(',').map(Number);
  eq(seeds.length, new Set(seeds).size, 'duplicate seed');
  if (strict) deepStrictEqual(seeds, [7, 8, 9], 'qualification needs seeds 7,8,9');
  const target = strict ? await qualification(sha) : undefined;
  const targets = seeds.map(seed => target?.(seed));
  const runs = seeds.map((seed, i) => verifyPractice(folder, sha, seed, targets[i]));
  console.log(JSON.stringify({ proof: strict ? 'uncached practice identity and clocks' : 'saved practice only',
    sha, account: process.env[PLAN_ACCOUNT_ENV] || null, orderSource: process.env.IRONMAN_PUBLIC_PLAN ? 'public practice' : 'stored',
    accountReadiness: 'not evaluated', stages: stages.map(st => st.id), sdk: targets[0]?.sdk, vendorTreeDigest: targets[0]?.vendorTreeDigest, profile: targets[0]?.sets,
    packetAudit: 'not evaluated', liveAuthorized: false,
    runs, elapsedMs: Math.round(performance.now() - start) }));
}

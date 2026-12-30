// Offline audit of downloaded, uncached ironman-plan-stages runs. No client or campaign starts.
// bun tools/ironman-receipts.ts <artifact parent directory> <tested commit> [7,8,9]
// Append --qualify to check the full three-seed rehearsal against this clean checkout (using either a measured IRONMAN_PUBLIC_PLAN or --account <name>).
// Add --account <name> to audit or qualify a run of that live account's 79-stage order (ironman-seeds.json accounts; IRONMAN_PLAN_ACCOUNT).
// Add --workflow-sha <40-hex> when workflow artifact names use github.sha distinct from the checked-out bench_ref SHA.
import { deepStrictEqual, ok, strictEqual as eq } from 'node:assert';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { ironmanOfSave, parsePracticeSave, relogsOfSave, saveClock, saveFingerprint, saveMetaOf } from '../packages/core/src/player-save';
import { LIVE_TICK_MS } from '../packages/core/src/websocket-proxy';
import { xpForLevel } from '../packages/core/src/xp-curve';
import { npcThreat } from '../packages/knowledge/src/npc-threat';
import { lateQuestCount, lateQuestPoints, loadIronmanAccountOrder } from '../packages/planner/src/ironman-schedule';
import publicBoards from '../packages/planner/src/public-hiscores.json';
import type { QuestClock, QuestPointChange } from '../packages/practice/src/save-endpoint';
import { PLAN_ACCOUNT_ENV, planCuts, planGaps, planOrder, planStages, stageGameplay, stagedHelperEnv, stageIdFor, START_ROW, STAGE_GUARDS, usePlanAccount } from '../scripts/ironman-live-run/plan-stages';
import { sourceRevision } from '../scripts/ironman-live-run/stage-receipt';
import { sessionGroups } from '../scripts/ironman-live-run/session-plan';
import { planRouteSegments, planReceiptPassed } from '../scripts/measure/ironman-plan-route';
import type { SegmentRow } from '../scripts/measure/route-chain';
import { buildRouteManifest, manifestMatches, ROUTE_MANIFEST_FILE, segmentSignature,
  type ManifestCheckTarget, type RouteManifest } from '../scripts/measure/route-manifest';
import { fileDigest, segmentDeps } from '../scripts/measure/dep-cache';
import { chargedPlaytime, RELOG_PENALTY_TICKS } from '../vendor/rs-sdk/server/engine/src/util/Playtime';
import { checkPin } from './check-pin';
import { auditSegmentFrames, takeAccountArg, traceLength } from './ironman-frames';
import { ROOT, SKILLS } from './route-runs';

export { traceLength };

const route = 'ironman-plan-stages';
const tick = String(LIVE_TICK_MS);
const SHA40 = /^[a-f0-9]{40}$/;

// The account order is chosen before the stage groups: their ids (plan-NN-row) come from it.
export { takeAccountArg };

export function takeWorkflowShaArg(argv: string[]): string | undefined {
  const i = argv.indexOf('--workflow-sha');
  if (i < 0) return undefined;
  const sha = argv[i + 1];
  ok(sha && SHA40.test(sha), 'expected a 40-char commit SHA after --workflow-sha');
  argv.splice(i, 2);
  return sha;
}

export function resolvePlanRoute() {
  const stages = planStages();
  const order = planOrder();
  const gaps = planGaps();
  const groups = sessionGroups(stages);
  const segments = planRouteSegments({ staged: true });
  return { stages, order, gaps, groups, segments };
}

export function checkPublicRoute(order: readonly string[], sessions: readonly string[], receipts: readonly string[]) {
  ok(order.length === 78 && new Set(order).size === order.length && !order.includes(START_ROW)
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

export type QualificationMode =
  | { kind: 'public-plan'; publicPlan: string }
  | { kind: 'account'; account: string; order: string[] };

export function resolveQualificationMode(
  env: Readonly<Record<string, string | undefined>> = process.env,
  accountArg?: string,
): QualificationMode {
  const publicPlan = env.IRONMAN_PUBLIC_PLAN || undefined;
  const envAccount = env[PLAN_ACCOUNT_ENV] || undefined;
  if (accountArg !== undefined && !accountArg.trim()) {
    throw Error('qualification account name must be non-empty');
  }
  if (accountArg && envAccount && accountArg !== envAccount) {
    throw Error(`conflicting qualification accounts: --account ${accountArg} vs ${PLAN_ACCOUNT_ENV}=${envAccount}`);
  }
  const account = accountArg ?? envAccount;
  if (publicPlan === 'trial') throw Error('Unpriced trial orders cannot qualify');
  if (account && publicPlan) {
    throw Error(`cannot combine ${PLAN_ACCOUNT_ENV} (${account}) with IRONMAN_PUBLIC_PLAN for qualification`);
  }
  if (account) {
    const order = loadIronmanAccountOrder(account);
    if (!order) throw Error(`unknown qualification account: ${account} (no stored order in ironman-seeds.json)`);
    return { kind: 'account', account, order };
  }
  ok(publicPlan, 'qualification needs a measured public plan or --account <name>');
  return { kind: 'public-plan', publicPlan };
}

export type ProofTargetInput = string | { publicPlan: string } | { account: string };

export function proofSettings(input: ProofTargetInput): { sets: string[]; caseEnvironment: Record<string, string> } {
  const profile: Record<string, string> = {
    BENCH_PACKET_COUNTS: '1', IRONMAN_SESSION_CHAIN: '1', ROUTE_SERVICE: '1', IRONMAN_ELIGIBLE: '1',
    RANDOM_EVENTS: '0', BENCH_TICK_MS: tick, SIM_TICK_MS: tick, SIM_WAIT_TICK_MS: tick,
  };
  const selector: Record<string, string> = typeof input === 'string'
    ? { IRONMAN_PUBLIC_PLAN: input }
    : 'publicPlan' in input
      ? { IRONMAN_PUBLIC_PLAN: input.publicPlan }
      : { [PLAN_ACCOUNT_ENV]: input.account };
  // The workflow passes the plan or account in the job environment, outside the explicit --set arguments.
  return {
    sets: Object.entries(profile).map(([k, v]) => k + '=' + v),
    caseEnvironment: { ...profile, ...selector },
  };
}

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

// Git reads both the index and worktree bytes for --eol. Batch the harness roots
// together and query engine and content only if the closure actually reads them.
export function sdkCheckoutReader(list: (paths: readonly string[]) => string, read: (file: string) => Buffer) {
  const groups = [
    ['sdk', 'server/webclient/src', 'server/vendor'],
    ['server/engine/src', 'server/content/pack', 'server/content/scripts', 'server/content/maps'],
  ].map(paths => {
    let reader: ReturnType<typeof hostedSdkBytes> | undefined;
    return {
      prefixes: paths.map(path => 'vendor/rs-sdk/' + path + '/'),
      bytes: (file: string) => (reader ??= hostedSdkBytes(list(paths), read))(file),
    };
  });
  return (file: string) => {
    if (file.startsWith('vendor/rs-sdk/')) {
      for (const group of groups) if (group.prefixes.some(prefix => file.startsWith(prefix))) return group.bytes(file);
    }
    return read(file);
  };
}

// Resolve expected inputs independently of the downloaded files. Load the bench only
// for qualification so historical replay needs neither a matching checkout nor an engine.
async function qualification(sha: string, workflowSha: string = sha, accountArg?: string): Promise<(seed: number) => Target> {
  ok(SHA40.test(sha) && SHA40.test(workflowSha), 'invalid tested or workflow commit SHA');
  const mode = resolveQualificationMode(process.env, accountArg);
  if (mode.kind === 'account') {
    delete process.env.IRONMAN_PUBLIC_PLAN;
    usePlanAccount(mode.account);
  } else {
    delete process.env[PLAN_ACCOUNT_ENV];
  }
  const { stages, order, gaps, groups, segments } = resolvePlanRoute();
  if (mode.kind === 'account') {
    deepStrictEqual(order, mode.order, `resolved order differs from stored ${mode.account} order`);
  }
  eq(gaps.length, 0, 'public route has unimplemented gaps');
  const { sets, caseEnvironment } = proofSettings(mode.kind === 'account' ? { account: mode.account } : { publicPlan: mode.publicPlan });
  checkPublicRoute(order, groups.flat().map(s => s.id), stages.map(s => s.id));
  eq(segments.length, groups.length, 'partial chain: segment count differs from sessionGroups');
  deepStrictEqual(segments.flatMap(s => s.rows ?? [s.id]), stages.map(s => s.args![1]!), 'route segments differ from planStages');
  deepStrictEqual(sourceRevision(ROOT), { sha, dirty: [] }, 'expected tested checkout without a local change');
  const sdk = join(ROOT, 'vendor', 'rs-sdk');
  // Worker revisions cover gameplay only. A local workflow or verifier edit also invalidates the audit.
  for (const dir of [ROOT, sdk]) {
    const status = Bun.spawnSync(['git', '-C', dir, 'status', '--porcelain=v1', '--untracked-files=normal', '--ignore-submodules=none'],
      { windowsHide: true });
    eq(status.exitCode, 0, 'cannot establish audit checkout');
    eq(status.stdout.toString().trimEnd(), '', 'audit checkout must have no local change');
  }
  const pin = checkPin(sdk, join(ROOT, 'rs-sdk.pin'), ROOT);
  ok(pin.ok && SHA40.test(pin.actual), 'SDK HEAD, gitlink or pin mismatch');
  const { benchHarnessFiles, caseClosureFiles, caseHashPrefix, entryClosureFiles, harnessDigest, resolveCaseEntries,
    vendorWorkingTreeDigest } = await import('../scripts/measure/bench-exec');
  const { BENCH_JOB_FILES } = await import('../scripts/measure/skiller-bench-cases');
  const { PRESETS } = await import('../packages/practice/src/presets');
  const { IRONMAN_PLAN_STAGES, segmentKey } = await import('../scripts/measure/route-cases');
  const routePlan = { ...IRONMAN_PLAN_STAGES, segments };
  const segmentSignatures = segments.map((s, i) => ({ key: segmentKey(routePlan, i), signature: segmentSignature(s) }));
  const vendorTreeDigest = vendorWorkingTreeDigest();
  ok(/^[a-f0-9]{64}$/.test(vendorTreeDigest), 'unreadable SDK tree');
  const harnessFiles = benchHarnessFiles();
  const bytes = sdkCheckoutReader(paths => {
    const eol = Bun.spawnSync(['git', '-C', sdk, 'ls-files', '--eol', '-z', '--', ...paths], { windowsHide: true });
    eq(eol.exitCode, 0, 'SDK file identity unavailable');
    return eol.stdout.toString();
  }, file => readFileSync(join(ROOT, file)));
  const harness = harnessDigest(harnessFiles, bytes);
  const vendorHashes = new Map<string, string>();
  const digestOf = (path: string) => {
    ok(!path.includes('\\') && !path.includes(':') && !path.startsWith('/') && !path.split('/').includes('..'), 'bad dependency path');
    if (!path.startsWith('vendor/rs-sdk/') || fileDigest(ROOT, path) === '-') return fileDigest(ROOT, path);
    if (!vendorHashes.has(path)) vendorHashes.set(path, createHash('sha256').update(bytes(path)).digest('hex'));
    return vendorHashes.get(path)!;
  };
  const modules = (i: number, recorded: string[]) => {
    ok(Array.isArray(recorded) && recorded.every(x => typeof x === 'string'), 'invalid recorded modules list');
    const s = segments[i]!;
    const c = { script: s.script, scriptArgs: s.args };
    ok(recorded.includes(s.script), s.id + ' missing loaded script');
    return segmentDeps(recorded, resolveCaseEntries(c), () => caseClosureFiles(c),
      () => entryClosureFiles(['packages/core/src/route-service.ts', 'packages/core/src/route-worker.ts']), entryClosureFiles);
  };
  return (seed: number) => ({
    sdk: pin.actual, workflowSha, route, seed, sets, env: Object.entries(caseEnvironment), segmentSignatures, harnessFiles,
    vendorTreeDigest, digestOf, modules,
    caseHashes: segments.map((s, i) => caseHashPrefix({
      key: segmentSignatures[i]!.key, script: s.script, scriptArgs: s.args, preset: 'fresh_lumbridge',
      pass: s.pass, timeoutMs: s.timeoutMs, companions: s.companions,
    }, { seed, runs: 1, timeout: 600000, env: caseEnvironment, setKeys: [], presets: PRESETS, sharedJobFiles: BENCH_JOB_FILES },
    harness, vendorTreeDigest).digest('hex').slice(0, 32)),
  });
}

interface PointsCheckpoint { stage: string; playtime: number; questClock?: QuestClock | null }
/**
 * The saved quest points of a stage may lag behind its state in one case: a quest ended by the journal
 * (QUEST_END_BY_JOURNAL), because the server then counts its points only at the next login or quest scroll. The next
 * checkpoint must show that count, from exactly the saved points to exactly the points of the state.
 */
export function checkLatePoints(log: string, checkpoints: readonly PointsCheckpoint[], at: number, saved: number, logged: number) {
  const { stage, playtime } = checkpoints[at] ?? { stage: 'last stage', playtime: 0 }, next = checkpoints[at + 1];
  const why = `${stage} saved QP ${saved}, state QP ${logged}`;
  const from = log.indexOf(`PLAN_ROW_START {"stage":"${stage}"`), to = log.indexOf(`STAGE_STATE {"stage":"${stage}"`, from);
  ok(from >= 0 && to > from && /^QUEST_END_BY_JOURNAL /m.test(log.slice(from, to)), why + ': no quest ended by the journal');
  ok(next?.questClock, why + ': no later checkpoint counts the points');
  const { earlier = [], ...latest } = next.questClock;
  const counts = [...earlier, latest].filter(c => c.playtime > playtime && c.playtime <= next.playtime);
  ok(counts[0]?.before === saved && counts[0].qp === logged, why + ': the next count is not from the saved points to the points of the state');
}

export type Target = ManifestCheckTarget & {
  sdk: string;
  workflowSha?: string;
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
  for (const [file, digest] of Object.entries(manifest.harness)) {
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

/** Adds the damage of each reason in the PRAYER_DAMAGE lines to `sum`. Only `protectable` fails the check, so a wrong reason must show here. */
export function addDamage(sum: Record<string, number>, log: string): void {
  for (const [, json] of log.matchAll(/^PRAYER_DAMAGE (\{.*\})/gm)) {
    const { reason, damage } = JSON.parse(json!);
    sum[reason] = (sum[reason] ?? 0) + damage;
  }
}

/**
 * Checks one `PRAYER_DAMAGE` record that the guard calls `spared` from its facts, not from its label. The prayer was off on
 * the tick before because the highest hit of the attackers was under a tenth of the Hitpoints (`worthPoints` in
 * packages/core/src/prayer-guard/choice.ts), and the hit was no higher than that.
 */
export function checkSparedHit(hit: any, where: string, maxHitOf = (id: number) => npcThreat(id)?.maxHit): void {
  const b = hit.before, saw = b?.saw, at = `${where} spared hit at tick ${hit.tick}`;
  ok(b && saw && hit.candidate, at + ' has no record of the tick before');
  eq(b.at, hit.tick - 1, at + ' was not decided on the tick before');
  ok(Number.isSafeInteger(b.hp) && b.hp > 0, at + ' has no Hitpoints');
  eq(saw.index, hit.candidate.index, at + ' is of another NPC');
  eq(b.manual, false, at + ' came while the guard was off');
  deepStrictEqual([b.worn, b.needed], [-1, null], at + ' did not have the prayer off by the rule');
  const top = maxHitOf(hit.candidate.id);
  ok(top !== undefined && Number.isFinite(saw.incoming) && saw.incoming >= top, `${at} records a highest hit under ${top}`);
  ok(saw.incoming * 10 < b.hp, `${at} could take ${saw.incoming} of ${b.hp} Hitpoints`);
  ok(hit.damage <= saw.incoming, `${at} took ${hit.damage}, more than ${saw.incoming}`);
}

/** The owner accepts a hit that prayer could have stopped when it leaves the account at this many Hitpoints or more. */
export const HIT_HP_FLOOR = 20;
/** Printed at each death of an account (packages/core/src/death-recovery.ts), also inside a step of a chain. */
const DEATH = /^(?:\s*\|\s*)?DEATH at=/m;
/** The reasons of a hit that prayer could have stopped (packages/core/src/prayer-guard/guard.ts). */
const PRAYABLE = new Set(['spared', 'first-hit', 'few-points', 'protectable']);
export interface HitSum { hits: number; damage: number; lowest: number }
/** For each row and reason, the hits that prayer could have stopped. */
export type HitReport = Record<string, Record<string, HitSum>>;

/**
 * The Hitpoints after a hit, from the state of its tick. `states` holds the falls that a script printed for its row
 * (`HIT 46->42 t=277`, one tick behind the event), for a hit that the guard read later and whose record has no Hitpoints.
 * A meal in the same tick does not raise the number: the Hitpoints before the hit, less its damage, count too.
 */
function hitpointsAfter(hit: any, states: ReadonlyMap<string, number>, row: string): number | null {
  // A record without `hpAfter` has the Hitpoints of the tick that read the hit.
  const recorded = hit.hpAfter ?? (hit.observedAt === hit.tick ? hit.hp : undefined);
  const hp = recorded ?? states.get(`${row} ${hit.tick - 1}`);
  if (!Number.isSafeInteger(hp) || hp! < 0 || !Number.isSafeInteger(hit.damage)) return null;
  const b = hit.before;
  return b?.at === hit.tick - 1 && Number.isSafeInteger(b.hp) ? Math.min(hp!, b.hp - hit.damage) : hp!;
}

/** Checks each hit of a segment that prayer could have stopped, and returns their sums by row and by actor. */
export function prayableHits(log: string, group: string, maxHitOf?: (id: number) => number | undefined) {
  const byRow: HitReport = {}, byActor: Record<string, { spared: number; missed: number }> = {};
  const rowOf = (line: string) => /^PLAN_ROW_START .*?"row":"([^"]+)"/.exec(line)?.[1];
  const lines = [...log.matchAll(/^(?:PLAN_ROW_START|PRAYER_DAMAGE|HIT) .*$/gm)].map(m => m[0]);
  const states = new Map<string, number>();
  let row = group;
  for (const line of lines) {
    row = rowOf(line) ?? row;
    const fall = /^HIT \d+->(\d+) t=(\d+) /.exec(line);
    // The ticks start again in each session of a row, so the lowest value of a tick counts.
    const key = `${row} ${fall?.[2]}`;
    if (fall) states.set(key, Math.min(states.get(key) ?? Infinity, Number(fall[1])));
  }
  row = group;
  for (const line of lines) {
    row = rowOf(line) ?? row;
    if (!line.startsWith('PRAYER_DAMAGE ')) continue;
    const match = /^PRAYER_DAMAGE (\{.*\}) bot=(\S+)$/.exec(line);
    ok(match, group + ' invalid prayer damage');
    const hit = JSON.parse(match[1]!), actor = match[2]!.toLowerCase();
    if (!PRAYABLE.has(hit.reason)) continue;
    const where = `${group} ${row}`;
    if (hit.reason === 'spared') checkSparedHit(hit, where, maxHitOf);
    const hp = hitpointsAfter(hit, states, row);
    ok(hp !== null, `${where} hit at tick ${hit.tick} has no Hitpoints`);
    ok(hp >= HIT_HP_FLOOR, `${where} hit at tick ${hit.tick} left ${actor} at ${hp} Hitpoints, below ${HIT_HP_FLOOR}`);
    addHits(byRow, { [row]: { [hit.reason]: { hits: 1, damage: hit.damage, lowest: hp } } });
    (byActor[actor] ??= { spared: 0, missed: 0 })[hit.reason === 'spared' ? 'spared' : 'missed'] += hit.damage;
  }
  return { byRow, byActor };
}

function addHits(into: HitReport, from: HitReport): void {
  for (const [row, reasons] of Object.entries(from)) for (const [reason, sum] of Object.entries(reasons)) {
    const old = (into[row] ??= {})[reason];
    into[row]![reason] = old
      ? { hits: old.hits + sum.hits, damage: old.damage + sum.damage, lowest: Math.min(old.lowest, sum.lowest) } : { ...sum };
  }
}

/** The sums of a run by reason. */
export function hitTotals(report: HitReport): Record<string, HitSum> {
  const all: HitReport = {};
  for (const reasons of Object.values(report)) addHits(all, { total: reasons });
  return all.total ?? {};
}

function checkPrayerGuards(log: string, traces: string[], group: string): HitReport {
  // Each login stops its own guard. Match the suffix from the worker to the actor
  // in the trace so a second main report cannot stand in for a missing helper.
  const expected = traces.map(f => f.split('-')[0]!.toLowerCase()).sort();
  const reported: string[] = [];
  ok(!DEATH.test(log), group + ' has a death');
  const { byRow, byActor } = prayableHits(log, group), claimed: typeof byActor = {};
  for (const [line] of log.matchAll(/^PRAYER_GUARD\b.*$/gm)) {
    const match = /^PRAYER_GUARD (\{.*\}) bot=(\S+)$/.exec(line);
    ok(match, group + ' invalid prayer guard');
    const actor = match[2]!.toLowerCase();
    const guard = JSON.parse(match[1]!), { taken, protectableTaken: missed, sparedTaken: spared = 0 } = guard ?? {};
    ok(Number.isSafeInteger(taken) && taken >= 0, group + ' invalid damage for ' + actor);
    ok([missed, spared].every(n => Number.isSafeInteger(n) && n >= 0), group + ' invalid protectableTaken for ' + actor);
    if (missed || spared) {
      const sum = claimed[actor] ??= { spared: 0, missed: 0 };
      sum.spared += spared;
      sum.missed += missed;
    }
    reported.push(actor);
  }
  deepStrictEqual(reported.sort(), expected, group + ' prayer guard count by actor');
  // The totals of the guards: a hit without a record cannot pass.
  deepStrictEqual(claimed, byActor, group + ' protectableTaken or sparedTaken differs from the recorded hits');
  return byRow;
}

// Saved pre-Slayer runs remain readable. Only the public schema can qualify a current run.
const current = publicBoards.categoriesAfterOverall;
const legacy = current.map((name, index) => index === 18 ? null : name);
/** The points and the number of the quests that a run ends with. A quest that no planner row has counts only where the order names its cut. */
export const questTarget = (modern: boolean, cuts: readonly string[]) => modern
  ? { qp: publicBoards.maxQuestPoints + lateQuestPoints(cuts), count: publicBoards.questCount + lateQuestCount(cuts) }
  : { qp: 145, count: 68 };
export function checkQualificationSkills(names: readonly string[]) {
  deepStrictEqual(names.map(name => /^stat\d+$/i.test(name) ? null : name), current,
    'practice SDK skills do not match the public boards');
}

export interface RelogStampInput {
  /** Authoritative save relog counter (relogsOfSave.relogs; excludes first login, reconnects and takeovers). */
  relogs: number;
  /** Per-skill relog count stamped on base-level increase (Player.levelRelogs, 21 slots). */
  levelRelogs: readonly number[];
  /** Legacy pre-counting DB offset (LoginServer account_relogs; 0 for fresh/practice accounts). */
  legacyOffset?: number;
}

export interface BoardRelogClocks {
  total: number;
  legacyOffset: number;
  chargeableTotal: number;
  skills: Record<string, number>;
  overall: number;
  afterOverall: number;
}

export interface BoardClocksResult {
  skills: Record<string, number>;
  overall: number;
  afterOverall: number;
  relogs?: BoardRelogClocks;
  chargedSkills?: Record<string, number>;
  chargedOverall?: number;
}

export function boardClocks(
  levels: number[],
  millis: bigint[],
  clock: number,
  names: readonly (string | null)[] = legacy,
  relogData?: RelogStampInput,
): BoardClocksResult {
  const skills: Record<string, number> = {};
  const skillRelogs: Record<string, number> = {};
  const chargedSkills: Record<string, number> = {};
  const legacyOffset = relogData?.legacyOffset ?? 0;
  if (relogData !== undefined) {
    ok(Number.isSafeInteger(relogData.relogs) && relogData.relogs >= 0, 'invalid account relogs');
    ok(Number.isSafeInteger(legacyOffset) && legacyOffset >= 0, 'invalid legacy relog offset');
    ok(relogData.levelRelogs.length >= names.length, 'missing levelRelogs slots');
  }
  for (const [i, name] of names.entries()) {
    if (!name) continue;
    const at = levels[i]!;
    ok(Number.isSafeInteger(at) && at > 0 && at <= clock, name + ' finish outside account time');
    eq(millis[i], BigInt(at) * BigInt(LIVE_TICK_MS), name + ' clock mismatch');
    skills[name] = at;
    if (relogData !== undefined) {
      const r = relogData.levelRelogs[i]!;
      ok(Number.isSafeInteger(r) && r >= 0 && r <= relogData.relogs, name + ' relog stamp outside account relogs');
      skillRelogs[name] = r;
      chargedSkills[name] = chargedPlaytime({ playtime: at, relogs: r + legacyOffset });
    }
  }
  const skillNames = Object.keys(skills);
  const overall = Math.max(...Object.values(skills));
  const base: BoardClocksResult = { skills, overall, afterOverall: clock - overall };
  if (relogData === undefined) return base;
  // Both playtime and relogs are monotonic in time, so an earlier level-up cannot have a higher relog stamp,
  // and two skills reaching 99 on the same tick cannot have different relog counts (World.ts:495-534, 797).
  for (const a of skillNames) {
    for (const b of skillNames) {
      if (skills[a]! < skills[b]!) {
        ok(skillRelogs[a]! <= skillRelogs[b]!, `non-monotonic levelRelogs between ${a} and ${b}`);
      } else if (skills[a]! === skills[b]!) {
        eq(skillRelogs[a]!, skillRelogs[b]!, `same-tick levelRelogs mismatch between ${a} and ${b}`);
      }
    }
  }
  // Matches LoginServer.ts:128-141: Overall takes max(levelPlaytime[i]) and max(levelRelogs[i]) across enabled skills.
  const overallRelogs = Math.max(...Object.values(skillRelogs));
  const atOverall = skillNames.filter(name => skills[name] === overall);
  ok(atOverall.some(name => skillRelogs[name] === overallRelogs), 'Overall relog stamp inconsistent with last skill finish');
  return {
    ...base,
    relogs: {
      total: relogData.relogs,
      legacyOffset,
      chargeableTotal: relogData.relogs + legacyOffset,
      skills: skillRelogs,
      overall: overallRelogs,
      afterOverall: relogData.relogs - overallRelogs,
    },
    chargedSkills,
    chargedOverall: chargedPlaytime({ playtime: overall, relogs: overallRelogs + legacyOffset }),
  };
}

export interface StageEnd {
  stage: string;
  end: number;
  checkpoint: number;
  skills: Record<string, number>;
  qp: number;
  completedQuests: number;
  questClock?: QuestClock | null;
  /** Minimum cumulative server relogs at the start of this stage (prevSegRelogs + 1 on stage 0 of segments > 0). */
  startRelogs?: number;
  /** Cumulative server relogs from relogsOfSave at the end of this stage's span. */
  relogs?: number;
  /** Cumulative server relogs at this stage's checkpoint snapshot (<= relogs). */
  checkpointRelogs?: number;
  /** First save publishing maxQp, only when the publication itself is observed. */
  publishPlaytime?: number;
  /** Bounds on the first autosave or logout publishing maxQp. */
  publishPlaytimeRange?: [number, number];
  /** Publication relogs match the transition because LoginServer ignores later equal scores. */
  publishRelogs?: number;
}

export interface RelogEventCost {
  relog: number;
  openBoards: number;
  routeTicks: number;
  boardTicks: number;
}

export interface QuestClockRecord {
  playtime: number;
  relogs: number;
  chargeableRelogs: number;
  charged: number;
}

export interface QuestPublicationRecord {
  playtime: number | null;
  playtimeRange: [number, number];
  relogs: number;
  chargeableRelogs: number;
  charged: number | null;
  chargedRange: [number, number];
}

export interface RelogAccounting {
  penaltyPerRelog: typeof RELOG_PENALTY_TICKS;
  totalRelogs: number;
  legacyOffset: number;
  boardRelogs: Record<string, number> | null;
  chargedBoards: Record<string, number> | null;
  runPenaltyBoardTicks: number | null;
  legacyPenaltyBoardTicks: number;
  totalPenaltyBoardTicks: number | null;
  rawScore: number | null;
  chargedScore: number | null;
  questTransition: QuestClockRecord | null;
  questRelogRange: [number, number] | null;
  questPublication: QuestPublicationRecord;
  events: RelogEventCost[] | null;
  stages: { stage: string; relogs: number; boardTicks: number | null }[];
}

// A QP transition is gameplay completion. LoginServer publishes a hiscore separately on save.
// An old trace without the observer only brackets the transition between stage checkpoints.
// Raw board clocks and relog penalties are reconciled separately and never double-added.
export function scoreBoards(boards: BoardClocksResult, ends: StageEnd[], cuts: readonly string[] = planCuts()) {
  const modern = Object.hasOwn(boards.skills, 'Slayer');
  // The Quest Points board closes at the points of the routed quests, as in the planner. The late quests only end the route.
  const { qp: boardQp } = questTarget(modern, []);
  const { qp: maxQp, count: questCount } = questTarget(modern, cuts);
  const closes = { ...boards.skills, Overall: boards.overall };
  const base = Object.values(closes).reduce((a, b) => a + b, 0);
  const hasRelogs = boards.relogs !== undefined;
  const legacyOffset = boards.relogs?.legacyOffset ?? 0;
  let start = 0, qp = 0, prevRelogs = 0;
  let questPoints: number | null = null;
  let questRelogs: number | null = null;
  let questRelogRange: [number, number] | null = null;
  let lastQuestPoint: { playtime: number | null; relogs: number | null } | undefined;
  let questPublication: QuestPublicationRecord | undefined;
  let range: [number, number] | undefined;
  const stages = [];
  const stageRelogSpans: { stage: string; prev: number; end: number }[] = [];
  const doneSkills = new Set<string>();
  for (const row of ends) {
    const { stage, end, checkpoint, questClock } = row;
    ok(Number.isSafeInteger(checkpoint) && Number.isSafeInteger(end) &&
      start <= checkpoint && checkpoint <= end, stage + ' clock outside session');
    let minR = prevRelogs;
    let endR = prevRelogs;
    let cpR = prevRelogs;
    if (hasRelogs) {
      minR = row.startRelogs ?? prevRelogs;
      endR = row.relogs ?? prevRelogs;
      cpR = row.checkpointRelogs ?? endR;
      ok(Number.isSafeInteger(minR) && Number.isSafeInteger(cpR) && Number.isSafeInteger(endR) &&
        prevRelogs <= minR && minR <= cpR && cpR <= endR && endR <= boards.relogs!.total, stage + ' relogs outside session');
    }
    for (const [skill, at] of Object.entries(boards.skills)) {
      ok(Number.isFinite(row.skills[skill]), stage + ' missing ' + skill);
      const done = row.skills[skill]! >= xpForLevel(99);
      eq(done, at <= checkpoint, stage + ' finish mismatch for ' + skill);
      if (hasRelogs && done) {
        const stamped = boards.relogs!.skills[skill]!;
        if (!doneSkills.has(skill)) {
          ok(minR <= stamped && stamped <= cpR, stage + ' relog stamp mismatch for ' + skill);
          doneSkills.add(skill);
        } else {
          ok(stamped <= cpR, stage + ' relog stamp mismatch for ' + skill);
        }
      }
    }
    ok(Number.isInteger(row.qp) && qp <= row.qp && row.qp <= maxQp, stage + ' invalid QP');
    ok(Number.isInteger(row.completedQuests) && row.completedQuests >= 0 && row.completedQuests <= questCount, stage + ' invalid quest count');
    eq(row.qp === maxQp, row.completedQuests === questCount, stage + ' quest count mismatch');
    const finishes = Object.entries(closes).filter(([, at]) => start < at && at <= end).map(([name]) => name);
    const skillTicks = Object.values(closes).reduce((sum, at) => sum + Math.max(0, Math.min(at, end) - start), 0);
    let questTicks: number | null = row.qp < boardQp ? end - start : 0;
    const closesBoard = qp < boardQp && row.qp >= boardQp;
    const closesRoute = qp < maxQp && row.qp === maxQp;
    const checkedStamp = (change: QuestPointChange) => {
      const at = change.playtime;
      ok(Number.isSafeInteger(at) && at > start && at <= checkpoint &&
        change.playtimeMs === at * LIVE_TICK_MS, stage + ' invalid QP clock');
      if (hasRelogs && change.relogs !== undefined) {
        ok(Number.isSafeInteger(change.relogs) && minR <= change.relogs && change.relogs <= cpR, stage + ' invalid QP relog stamp');
      }
      // observeQuestPoints WeakMap retains an entry only on the same Player instance (no relog before checkpoint).
      return { playtime: at, relogs: change.relogs ?? cpR };
    };
    // The last change of the points in this stage.
    let stamp: ReturnType<typeof checkedStamp> | undefined;
    if (closesBoard || closesRoute) {
      ok(start < checkpoint, stage + ' missing quest interval');
      if (questClock !== undefined) {
        ok(questClock && questClock.qp === row.qp && Number.isInteger(questClock.before) &&
          qp <= questClock.before && questClock.before < row.qp, stage + ' missing QP transition');
        stamp = checkedStamp(questClock);
      }
    }
    if (closesBoard) {
      // A late quest in the same stage changes the points again. An old trace keeps only that last change, so the board has a range.
      const closing = questClock && [...questClock.earlier ?? [], questClock].find(change => change.before < boardQp && change.qp >= boardQp);
      if (closing) {
        const at = checkedStamp(closing);
        ok(at.playtime <= stamp!.playtime && at.relogs <= stamp!.relogs, stage + ' QP changes out of order');
        questPoints = at.playtime;
        if (hasRelogs) questRelogs = at.relogs;
      }
      if (hasRelogs) questRelogRange = questRelogs !== null ? [questRelogs, questRelogs] : [minR, stamp?.relogs ?? cpR];
      range = questPoints === null ? [start + 1, stamp ? stamp.playtime - 1 : checkpoint] : [questPoints, questPoints];
      finishes.push('Quest Points');
      questTicks = questPoints === null ? null : questPoints - start;
    }
    if (closesRoute) {
      const lastPlaytime = stamp?.playtime ?? null;
      const lastRelogs = hasRelogs ? stamp?.relogs ?? null : null;
      lastQuestPoint = { playtime: lastPlaytime, relogs: lastRelogs };
      if (hasRelogs) {
        // Under World.ts:528,1324 + LoginServer.ts:308-325, the first logout/autosave after reaching max QP publishes
        // the hiscore BEFORE any subsequent login increments player.relogs, and later saves return early on existing.level === qp.
        const pubRelogs: number = row.publishRelogs ?? (lastRelogs !== null ? lastRelogs : cpR);
        if (lastRelogs !== null) {
          eq(pubRelogs, lastRelogs, stage + ' QP publication relogs must match transition relogs');
        } else {
          ok(Number.isSafeInteger(pubRelogs) && minR <= pubRelogs && pubRelogs <= cpR,
            stage + ' invalid QP publication relogs');
        }
        const totalClock = boards.overall + boards.afterOverall;
        let pubPlaytime: number | null;
        let pubRange: [number, number];
        if (row.publishPlaytimeRange !== undefined) {
          const [lo, hi] = row.publishPlaytimeRange;
          ok(Number.isSafeInteger(lo) && Number.isSafeInteger(hi) && lo <= hi && hi <= totalClock &&
            (lastPlaytime === null || lastPlaytime <= lo), stage + ' invalid QP publication range');
          pubRange = [lo, hi];
          if (row.publishPlaytime !== undefined) {
            ok(Number.isSafeInteger(row.publishPlaytime) && lo <= row.publishPlaytime && row.publishPlaytime <= hi,
              stage + ' invalid QP publication clock');
            pubPlaytime = row.publishPlaytime;
          } else {
            pubPlaytime = null;
          }
        } else if (row.publishPlaytime !== undefined) {
          ok(Number.isSafeInteger(row.publishPlaytime) &&
            (lastPlaytime === null || lastPlaytime <= row.publishPlaytime) && row.publishPlaytime <= totalClock,
            stage + ' invalid QP publication clock');
          pubPlaytime = row.publishPlaytime;
          pubRange = [row.publishPlaytime, row.publishPlaytime];
        } else {
          pubPlaytime = null;
          pubRange = [lastPlaytime ?? start + 1, endR > pubRelogs ? end : totalClock];
        }
        const chargeableRelogs = pubRelogs + legacyOffset;
        questPublication = {
          playtime: pubPlaytime,
          playtimeRange: pubRange,
          relogs: pubRelogs,
          chargeableRelogs,
          charged: pubPlaytime !== null ? chargedPlaytime({ playtime: pubPlaytime, relogs: chargeableRelogs }) : null,
          chargedRange: [
            chargedPlaytime({ playtime: pubRange[0], relogs: chargeableRelogs }),
            chargedPlaytime({ playtime: pubRange[1], relogs: chargeableRelogs }),
          ],
        };
      }
    }
    stages.push({ stage, ticks: end - start, finishes, boardTicks: questTicks === null ? null : skillTicks + questTicks });
    if (hasRelogs) stageRelogSpans.push({ stage, prev: prevRelogs, end: endR });
    start = end;
    qp = row.qp;
    prevRelogs = endR;
  }
  ok(range && qp === maxQp && start === boards.overall + boards.afterOverall, 'incomplete route clock');
  const score = questPoints === null ? null : base + questPoints;
  if (score !== null) eq(stages.reduce((sum, s) => sum + s.boardTicks!, 0), score, 'board ticks mismatch');

  let relogAccounting: RelogAccounting | undefined;
  if (hasRelogs) {
    eq(prevRelogs, boards.relogs!.total, 'incomplete route relogs');
    ok(questPublication, 'missing QP save publication');
    const boardCount = Object.keys(closes).length + 1;
    const legacyPenaltyBoardTicks = boardCount * legacyOffset * RELOG_PENALTY_TICKS;
    if (questPoints !== null && questRelogs !== null) {
      const boardRelogs: Record<string, number> = {
        ...boards.relogs!.skills,
        Overall: boards.relogs!.overall,
        'Quest Points': questRelogs,
      };
      const runPenaltyBoardTicks = Object.values(boardRelogs).reduce((sum, r) => sum + r * RELOG_PENALTY_TICKS, 0);
      const totalPenaltyBoardTicks = runPenaltyBoardTicks + legacyPenaltyBoardTicks;
      const events: RelogEventCost[] = [];
      for (let r = 1; r <= boards.relogs!.total; r++) {
        const openBoards = Object.values(boardRelogs).filter(c => c >= r).length;
        events.push({
          relog: r,
          openBoards,
          routeTicks: openBoards > 0 ? RELOG_PENALTY_TICKS : 0,
          boardTicks: openBoards * RELOG_PENALTY_TICKS,
        });
      }
      eq(events.reduce((sum, e) => sum + e.boardTicks, 0), runPenaltyBoardTicks, 'open-board relog penalty mismatch');
      const stagePenalties = stageRelogSpans.map(span => ({
        stage: span.stage,
        relogs: span.end - span.prev,
        boardTicks: Object.values(boardRelogs).reduce(
          (sum, c) => sum + Math.max(0, Math.min(c, span.end) - span.prev) * RELOG_PENALTY_TICKS,
          0,
        ),
      }));
      eq(stagePenalties.reduce((sum, s) => sum + s.boardTicks, 0), runPenaltyBoardTicks, 'stage relog penalty mismatch');
      const questTransition: QuestClockRecord = {
        playtime: questPoints,
        relogs: questRelogs,
        chargeableRelogs: questRelogs + legacyOffset,
        charged: chargedPlaytime({ playtime: questPoints, relogs: questRelogs + legacyOffset }),
      };
      const chargedBoards: Record<string, number> = {
        ...boards.chargedSkills!,
        Overall: boards.chargedOverall!,
        'Quest Points': questTransition.charged,
      };
      const chargedScore = score! + totalPenaltyBoardTicks;
      eq(Object.values(chargedBoards).reduce((a, b) => a + b, 0), chargedScore, 'charged board score mismatch');
      relogAccounting = {
        penaltyPerRelog: RELOG_PENALTY_TICKS,
        totalRelogs: boards.relogs!.total,
        legacyOffset,
        boardRelogs,
        chargedBoards,
        runPenaltyBoardTicks,
        legacyPenaltyBoardTicks,
        totalPenaltyBoardTicks,
        rawScore: score,
        chargedScore,
        questTransition,
        questRelogRange,
        questPublication,
        events,
        stages: stagePenalties,
      };
    } else {
      relogAccounting = {
        penaltyPerRelog: RELOG_PENALTY_TICKS,
        totalRelogs: boards.relogs!.total,
        legacyOffset,
        boardRelogs: null,
        chargedBoards: null,
        runPenaltyBoardTicks: null,
        legacyPenaltyBoardTicks,
        totalPenaltyBoardTicks: null,
        rawScore: score,
        chargedScore: null,
        questTransition: null,
        questRelogRange,
        questPublication,
        events: null,
        stages: stageRelogSpans.map(span => ({ stage: span.stage, relogs: span.end - span.prev, boardTicks: null })),
      };
    }
  }
  return {
    ...boards,
    questPoints,
    questRange: range,
    /** The last quest point of the route. The public list dates the Quest Points row by it. */
    lastQuestPoint: lastQuestPoint!,
    score,
    scoreRange: [base + range[0], base + range[1]],
    stages,
    ...(relogAccounting ? { relogAccounting } : {}),
  };
}

export function verifyPractice(folder: string, sha: string, seed: number, target?: Target, workflowSha: string = sha) {
  ok(SHA40.test(sha) && SHA40.test(workflowSha) && Number.isSafeInteger(seed) && seed >= 0, 'invalid commit or seed');
  if (target?.workflowSha !== undefined) eq(workflowSha, target.workflowSha, 'workflow SHA mismatch');
  return verifyPracticeSeed(join(folder, `route-chain-${route}-s${seed}-${workflowSha}`, 'seed-' + seed), sha, seed, target);
}

export function verifyPracticeSeed(root: string, sha: string, seed: number, target?: Target) {
  const cuts = planCuts();
  ok(SHA40.test(sha) && Number.isSafeInteger(seed) && seed >= 0, 'invalid commit or seed');
  const { stages, order, gaps, groups, segments } = resolvePlanRoute();
  const stageIds = stages.map(s => s.id);
  const groupedIds = groups.flat().map(s => s.id);
  ok(stageIds[0] === 'plan-00-start', 'route missing plan-00-start');
  deepStrictEqual(groupedIds, stageIds, 'sessionGroups differ from planStages');
  eq(segments.length, groups.length, 'partial chain: segment count differs from sessionGroups');
  deepStrictEqual(segments.flatMap(s => s.rows ?? [s.id]), stages.map(s => s.args![1]!), 'route segments differ from planStages');
  if (target) {
    eq(gaps.length, 0, 'public route has unimplemented gaps');
    checkPublicRoute(order, groupedIds, stageIds);
  }

  const prayable: HitReport = {};
  const report = JSON.parse(readFileSync(join(root, 'report.json'), 'utf8'));
  eq(report.route, route);
  eq(report.seed, seed);
  eq(report.ok, true, 'incomplete practice');
  eq(report.rows.length, groups.length, 'partial chain: report rows length mismatch');
  if (report.segments !== undefined) eq(report.segments, groups.length, 'partial chain: report.segments mismatch');
  if (report.of !== undefined) eq(report.of, groups.length, 'partial chain: report.of mismatch');
  deepStrictEqual(report.rows.map((r: SegmentRow) => r.id), segments.map(s => s.id), 'report segment order mismatch');
  if (target) {
    checkQualificationSkills(SKILLS);
    eq(target.seed, seed);
    deepStrictEqual([report.cached, report.segments, report.of, report.failed, report.partialTicks],
      [0, groups.length, groups.length, null, report.ticks], 'incomplete or cached report');
    const expectedTraceDirs = segments.map((s, i) => String(i).padStart(2, '0') + '-' + s.id).sort();
    deepStrictEqual(readdirSync(join(root, 'trace')).sort(), expectedTraceDirs, 'trace directory segments mismatch');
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
  let prevSegRelogs = 0;
  let prevQp = 0;
  let sawRelogs: boolean | null = null;
  let finalRelogs: ReturnType<typeof relogsOfSave> = null;
  const frozen99 = new Map<number, { playtime: number; relogs: number | null }>();
  const receiptIds: string[] = [];
  const damage: Record<string, number> = {};
  const timings = [];
  const ends: StageEnd[] = [];
  let names: readonly (string | null)[] | undefined = target ? current : undefined;
  let boards: BoardClocksResult | undefined;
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
    ok(planReceiptPassed(log, ids[0]!, ids, { staged: true, eligible: Boolean(target || process.env.IRONMAN_PUBLIC_PLAN) }),
      name + ' guards, worker profiles, logout or receipts');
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
    deepStrictEqual(records('PLAN_ROW_DONE').map(s => s.stage), ids);
    const account = states[0].account.toLowerCase();
    ok(account.length > 0);
    addDamage(damage, log);
    const stageReceipts = records('STAGE_RECEIPT');
    deepStrictEqual(stageReceipts.map(r => r.stage), ids, name + ' STAGE_RECEIPT stages');
    if (target) checkReceiptPartners(group, segment.companions ?? [], stageReceipts, account);
    for (const [j, receipt] of stageReceipts.entries()) {
      eq(receipt.source.sha, sha, name + ' source');
      if (target) {
        deepStrictEqual(receipt.source.dirty, [], name + ' source changes');
        deepStrictEqual(receipt.state.skills, states[j].skills, name + ' receipt XP');
        eq(receipt.state.qp, states[j].qp, name + ' receipt QP');
        eq(receipt.state.completedQuests, states[j].completedQuests, name + ' receipt quest count');
      }
      eq(receipt.exitCode, 0);
      eq(receipt.pass, true, name + ' receipt pass');
      eq(receipt.evaluation?.pass, true, name + ' receipt evaluation pass');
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
      deepStrictEqual(actors, new Set([account, ...(segment.companions ?? []).map(c => account + c.suffix.toLowerCase())]), name + ' trace identities');
      const frameAudit = auditSegmentFrames(dir, log, segment, name);
      addHits(prayable, checkPrayerGuards(log, traces, name));
      for (const s of frameAudit.sessions) {
        ok(s.complete, `${name} incomplete packet evidence for ${s.actor}/${s.session}`);
      }
      clock += frameAudit.mainTicks;
    } else {
      for (const f of files) clock += traceLength(readFileSync(join(dir, f), 'utf8'));
    }
    ok(files.length, name + ' missing trace');
    logins += files.length;
    eq(row.ticks, clock - row.startPlaytime, name + ' trace length');
    eq(row.endPlaytime, clock);
    if (row.rows) {
      deepStrictEqual(row.rows.map(r => r.row), segment.rows, name + ' report row list');
      eq(row.rows.reduce((sum, r) => sum + r.ticks, 0), row.ticks, name + ' report row ticks');
    }
    const raw = readFileSync(join(root, name + '.sav'));
    const save = parsePracticeSave(raw);
    const saved = saveClock(raw);
    const meta = saveMetaOf(save)!;
    const segRelogs = relogsOfSave(raw);
    if (target) ok(segRelogs !== null, name + ' missing server relog block');
    if (sawRelogs === null) sawRelogs = segRelogs !== null;
    else eq(segRelogs !== null, sawRelogs, name + ' inconsistent relog block presence');
    if (segRelogs !== null) {
      const delta = segRelogs.relogs - prevSegRelogs;
      const minDelta = i === 0 ? 0 : 1;
      const maxDelta = i === 0 ? files.length - 1 : files.length;
      ok(Number.isSafeInteger(segRelogs.relogs) && delta >= minDelta && delta <= maxDelta,
        `${name} relog delta ${delta} outside [${minDelta}, ${maxDelta}] for ${files.length} logins`);
    }
    const checkpoints = records('SESSION_CHECKPOINT');
    if (ids.length > 1 || checkpoints.length) deepStrictEqual(checkpoints.map(c => c.stage), ids);
    // For segments after segment 0, entering the segment logs into a save with playtime > 0, so relogs >= prevSegRelogs + 1 before stage 0 runs.
    let prevCpRelogs = i === 0 ? 0 : prevSegRelogs + 1;
    const segEnds: StageEnd[] = [];
    for (const [j, stage] of ids.entries()) {
      const state = states[j], point = checkpoints[j];
      const last = j === ids.length - 1;
      const snapshot = last ? raw : readFileSync(join(dir, stage + '.sav'));
      if (target) {
        const im = ironmanOfSave(snapshot);
        eq(im?.eligible, true, stage + ' missing or lost server Iron Man status');
        eq(im?.reason, 'none', stage + ' unexpected Iron Man disqualification reason');
      }
      if (!last) {
        ok(typeof point.sha256 === 'string' && /^[a-f0-9]{64}$/.test(point.sha256), stage + ' missing checkpoint sha256');
        eq(createHash('sha256').update(snapshot).digest('hex'), point.sha256, stage + ' checkpoint digest');
        eq(saveClock(snapshot).playtime, point.playtime, stage + ' checkpoint clock');
      }
      const audit = last ? save : parsePracticeSave(snapshot);
      const auditMeta = last ? meta : saveMetaOf(audit)!;
      const cpRelogs = last ? segRelogs : relogsOfSave(snapshot);
      if (target) ok(cpRelogs !== null, stage + ' missing checkpoint relog block');
      const stageStartRelogs = prevCpRelogs;
      if (segRelogs !== null) {
        ok(cpRelogs !== null, stage + ' missing checkpoint relog block');
        ok(stageStartRelogs <= cpRelogs.relogs && cpRelogs.relogs <= segRelogs.relogs, stage + ' checkpoint relogs out of order');
        prevCpRelogs = cpRelogs.relogs;
      }
      const savedQp = audit.vars[101] ?? 0;
      if (savedQp !== state.qp) checkLatePoints(log, checkpoints, j, savedQp, state.qp);
      names ??= Object.hasOwn(state.skills, 'Slayer') ? current : legacy;
      eq(Object.hasOwn(state.skills, 'Slayer'), names === current, stage + ' skill schema changed');
      const closing = [questTarget(names === current, []).qp, questTarget(names === current, cuts).qp];
      if (target && closing.some(points => prevQp < points && state.qp >= points)) {
        ok(typeof point?.questClock?.relogs === 'number', stage + ' missing questClock.relogs on QP transition');
      }
      prevQp = state.qp;
      for (const [index, skill] of names.entries()) {
        if (!skill) continue;
        const done99 = state.skills[skill] >= xpForLevel(99);
        eq(audit.skills[index]!.xp >= xpForLevel(99), done99, stage + ' saved ' + skill);
        // Once a skill reaches 99, its levelPlaytime and levelRelogs stamps must never change (Player.ts:2056).
        if (done99 && auditMeta.levelPlaytime) {
          const curPt = auditMeta.levelPlaytime[index]!;
          const curRl = cpRelogs ? cpRelogs.levelRelogs[index]! : null;
          const prev = frozen99.get(index);
          if (prev) {
            eq(curPt, prev.playtime, stage + ' levelPlaytime restamped after 99 for ' + skill);
            if (curRl !== null && prev.relogs !== null) {
              eq(curRl, prev.relogs, stage + ' levelRelogs restamped after 99 for ' + skill);
            }
          } else {
            frozen99.set(index, { playtime: curPt, relogs: curRl });
          }
        }
      }
      segEnds.push({
        stage,
        end: last ? clock : point.playtime,
        checkpoint: point?.playtime ?? clock,
        skills: state.skills,
        qp: state.qp,
        completedQuests: state.completedQuests,
        questClock: point?.questClock,
        ...(segRelogs !== null ? {
          startRelogs: stageStartRelogs,
          relogs: last ? segRelogs.relogs : cpRelogs!.relogs,
          checkpointRelogs: cpRelogs!.relogs,
        } : {}),
      });
    }
    if (segRelogs !== null) {
      // World can autosave from the transition onward. A checkpoint with unchanged
      // relogs cannot rule out publication, even when the session ends without a relog.
      for (const [j, entry] of segEnds.entries()) {
        if (entry.qp !== questTarget(names === current, cuts).qp) continue;
        const transR = entry.questClock?.relogs ?? entry.checkpointRelogs!;
        const nextLogin = segEnds.find((e, idx) => idx >= j && e.checkpointRelogs! > transR);
        const previous = segEnds[j - 1] ?? ends.at(-1);
        entry.publishRelogs = transR;
        entry.publishPlaytimeRange = [
          entry.questClock?.playtime ?? (previous?.end ?? 0) + 1,
          nextLogin?.checkpoint ?? clock,
        ];
      }
    }
    ends.push(...segEnds);
    if (segRelogs !== null) prevSegRelogs = segRelogs.relogs;
    eq(saved.playtime, clock, name + ' saved clock');
    eq(meta.playtimeMs, BigInt(clock) * BigInt(LIVE_TICK_MS), name + ' saved milliseconds');
    fingerprint = saveFingerprint(save, saved.energy);
    eq(row.endFingerprint, fingerprint, name + ' end save');
    timings.push({ name, stages: ids, ticks: row.ticks, wallMs: row.wallMs });
    if (i === groups.length - 1) {
      const final = states.at(-1);
      ok(names);
      const end = questTarget(names === current, cuts);
      eq(final.qp, end.qp);
      eq(final.completedQuests, end.count);
      finalRelogs = segRelogs;
      boards = boardClocks(
        meta.levelPlaytime!,
        meta.levelPlaytimeMs!,
        clock,
        names,
        finalRelogs ? { relogs: finalRelogs.relogs, levelRelogs: finalRelogs.levelRelogs } : undefined,
      );
    }
  }
  ok(boards);
  deepStrictEqual(receiptIds, stageIds, 'emitted STAGE_RECEIPT stages differ from planStages');
  eq(clock, report.ticks);
  const scored = scoreBoards(boards, ends, cuts);
  if (target) {
    checkPublicRoute(order, groupedIds, receiptIds);
    ok(scored.score !== null, 'missing exact quest finish');
    ok(scored.relogAccounting !== undefined && scored.relogAccounting.questTransition !== null,
      'missing exact server relog accounting');
  }
  const relogs = finalRelogs ? finalRelogs.relogs : null;
  const reconnectOrTakeoverLogins = relogs === null ? null : (logins - 1) - relogs;
  if (reconnectOrTakeoverLogins !== null) {
    ok(reconnectOrTakeoverLogins >= 0, 'server relogs exceed logins - 1');
  }
  return {
    seed,
    sha,
    stages: stageIds,
    clock,
    logins,
    relogs,
    reconnectOrTakeoverLogins,
    receipts: receiptIds.length,
    packetAudit: target ? 'verified' as const : 'not evaluated' as const,
    // The hits that prayer could have stopped, with their damage and the lowest Hitpoints after one, by reason and by row.
    ...(target ? { prayableHits: { floor: HIT_HP_FLOOR, deaths: 0, total: hitTotals(prayable), byRow: prayable } } : {}),
    damageByReason: Object.fromEntries(Object.entries(damage).sort((a, b) => b[1] - a[1])),
    boards: scored,
    timings,
  };
}

if (import.meta.main) {
  const start = performance.now();
  const args = process.argv.slice(2);
  const account = takeAccountArg(args);
  const workflowSha = takeWorkflowShaArg(args);
  const qualifyIdx = args.indexOf('--qualify');
  const strict = qualifyIdx >= 0;
  if (strict) {
    args.splice(qualifyIdx, 1);
    ok(!args.includes('--qualify'), 'duplicate --qualify');
    const mode = resolveQualificationMode(process.env, account);
    if (mode.kind === 'account') {
      delete process.env.IRONMAN_PUBLIC_PLAN;
      usePlanAccount(mode.account);
    } else {
      delete process.env[PLAN_ACCOUNT_ENV];
    }
  } else if (account) {
    usePlanAccount(account);
  }
  ok(args.length <= 3, 'unexpected arguments');
  const [folder, sha, list = '7,8,9'] = args;
  ok(folder && sha && /^\d+(,\d+)*$/.test(list), 'expected artifact parent, commit and optional seeds');
  const seeds = list.split(',').map(Number);
  eq(seeds.length, new Set(seeds).size, 'duplicate seed');
  if (strict) deepStrictEqual(seeds, [7, 8, 9], 'qualification needs seeds 7,8,9');
  const effectiveWorkflowSha = workflowSha ?? sha;
  const target = strict ? await qualification(sha, effectiveWorkflowSha, account) : undefined;
  const targets = seeds.map(seed => target?.(seed));
  const runs = seeds.map((seed, i) => verifyPractice(folder, sha, seed, targets[i], effectiveWorkflowSha));
  const activeAccount = process.env[PLAN_ACCOUNT_ENV] || null;
  console.log(JSON.stringify({
    proof: strict ? 'uncached practice identity, clocks, relogs and packet frames' : 'saved practice only',
    sha,
    workflowSha: effectiveWorkflowSha,
    account: activeAccount,
    orderSource: process.env.IRONMAN_PUBLIC_PLAN ? 'public practice' : activeAccount ? `account:${activeAccount}` : 'stored',
    accountReadiness: 'not evaluated',
    stages: planStages().map(st => st.id),
    sdk: targets[0]?.sdk,
    vendorTreeDigest: targets[0]?.vendorTreeDigest,
    profile: targets[0]?.sets,
    packetAudit: strict ? 'verified' : 'not evaluated',
    liveAuthorized: false,
    runs,
    elapsedMs: Math.round(performance.now() - start),
  }));
}

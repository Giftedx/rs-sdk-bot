import { expect, test } from 'bun:test';
import { LIVE_TICK_MS } from '../packages/core/src/websocket-proxy';
import { xpForLevel } from '../packages/core/src/xp-curve';
import { buildRouteManifest } from '../scripts/measure/route-manifest';
import type { SegmentRow } from '../scripts/measure/route-chain';
import { harnessDigest } from '../scripts/measure/bench-exec';
import { boardClocks, checkBenchIdentity, checkPracticeManifest, checkQualificationSkills, checkReceiptPartners, hostedSdkBytes, scoreBoards, takeAccountArg, traceLength, verifyPractice } from './ironman-receipts';
import publicBoards from '../packages/planner/src/public-hiscores.json';
import { planOrder, planStages, stageIdFor } from '../scripts/ironman-live-run/plan-stages';
import { sessionGroups } from '../scripts/ironman-live-run/session-plan';
import { checkPublicRoute, proofSettings } from './ironman-receipts';

test('the public proof includes start and every scheduled activity in order', () => {
  const prior = process.env.IRONMAN_PUBLIC_PLAN;
  try {
    delete process.env.IRONMAN_PUBLIC_PLAN;
    const baseline = planStages().map(s => s.id);
    process.env.IRONMAN_PUBLIC_PLAN = 'trial';
    const order = planOrder();
    const ids = planStages().map(s => s.id);
    const grouped = sessionGroups(planStages()).flat().map(s => s.id);
    expect(ids).toHaveLength(80);
    expect(ids[0]).toBe('plan-00-start');
    expect(checkPublicRoute(order, grouped, ids)).toEqual(ids);
    for (const wrong of [baseline, ids.slice(1), ids.slice(0, -1), [...ids, ids[0]!],
      [ids[1]!, ids[0]!, ...ids.slice(2)], [ids[0]!, ids[0]!, ...ids.slice(2)]]) {
      expect(() => checkPublicRoute(order, grouped, wrong)).toThrow(/receipts/);
      expect(() => checkPublicRoute(order, wrong, ids)).toThrow(/sessions/);
    }
    expect(() => checkPublicRoute(order.slice(2), baseline, baseline)).toThrow(/public order/);
    expect(() => checkPublicRoute([...order.slice(0, -1), order[0]!], grouped, ids)).toThrow(/public order/);
    expect(ids).toEqual(['start', ...order].map((row, i) => stageIdFor(i, row)));
  } finally {
    if (prior === undefined) delete process.env.IRONMAN_PUBLIC_PLAN;
    else process.env.IRONMAN_PUBLIC_PLAN = prior;
  }
});

test('qualification derives explicit hosted settings independently of the manifest', () => {
  const { sets, caseEnvironment } = proofSettings('serialized plan');
  const expected = ['BENCH_PACKET_COUNTS=1', 'IRONMAN_SESSION_CHAIN=1', 'ROUTE_SERVICE=1', 'IRONMAN_ELIGIBLE=1',
    'RANDOM_EVENTS=0', 'BENCH_TICK_MS=400', 'SIM_TICK_MS=400', 'SIM_WAIT_TICK_MS=400'];
  expect(sets.toSorted()).toEqual(expected.toSorted());
  expect(caseEnvironment).toEqual({ ...Object.fromEntries(expected.map(s => s.split('='))), IRONMAN_PUBLIC_PLAN: 'serialized plan' });
});

test('only carried partner rows name the matching staged helper', () => {
  const arrav = { id: 'qp-free-early', needsAlt: true };
  const group = [arrav, { id: 'sweep' }, { id: 'heroes-quest', needsAlt: true }];
  const companions = [{ suffix: 'p' }, { suffix: 'q' }];
  const check = (...alts: (string | null)[]) => checkReceiptPartners(group, companions, alts.map(alt => ({ alt })), 'aiob');
  check('aiobp', null, 'aiobq');
  checkReceiptPartners([arrav], companions.slice(0, 1), [{ alt: null }], 'aiob');
  expect(() => check('aiobq', null, 'aiobp')).toThrow('partner identity');
  expect(() => check(null, null, null)).toThrow('partner identity');
  expect(() => check('aiobp', 'aiobp', 'aiobq')).toThrow('partner identity');
  expect(() => checkReceiptPartners([arrav], [], [{ alt: null }], 'aiob')).toThrow('missing partner');
});

test('trace numbering starts at one for each login, with a terminal newline', () => {
  const first = '[1,"idle","3094,3106","login",false,null,null]\n';
  const second = '[2,"move","3094,3107",null,false,null,"walkTo"]\r\n';
  expect(traceLength(first + second)).toBe(2);
  expect(traceLength(first)).toBe(1);
  for (const bad of ['', first.trim(), second, first + first, first.replace('idle', 'typo'), '[1,]\n', '[1,"xp"]\n']) {
    expect(() => traceLength(bad)).toThrow();
  }
});

test('Overall closes at the last enabled skill finish even if logout is later', () => {
  const levels = Array<number>(21).fill(12);
  levels[18] = levels[19] = 0;
  levels[20] = 30;
  const ms = levels.map(t => BigInt(t * LIVE_TICK_MS));
  const result = boardClocks(levels, ms, 37);
  expect(Object.keys(result.skills)).toHaveLength(19);
  expect(result.skills.Runecraft).toBe(30);
  expect(result.overall).toBe(30);
  expect(result.afterOverall).toBe(7);
  expect(() => boardClocks(levels, ms, 29)).toThrow();
  expect(() => boardClocks(levels, ms.slice(0, 20), 37)).toThrow();
  levels[0] = 0;
  expect(() => boardClocks(levels, ms, 37)).toThrow();
});

test('current qualification needs Slayer in slot 18 and the last two Fenkenstrain points', () => {
  const names = publicBoards.categoriesAfterOverall.map((name, i) => name ?? 'stat' + i);
  checkQualificationSkills(names);
  expect(() => checkQualificationSkills(names.map((s, i) => i === 18 ? 'Stat18' : s))).toThrow(/public boards/);
  const levels = Array<number>(21).fill(7);
  levels[18] = 25;
  levels[19] = 0;
  const ms = levels.map(t => BigInt(t * LIVE_TICK_MS));
  const clocks = boardClocks(levels, ms, 30, publicBoards.categoriesAfterOverall);
  expect(Object.keys(clocks.skills)).toHaveLength(20);
  expect(clocks.overall).toBe(25);
  expect(clocks.skills.Slayer).toBe(25);
  const skills = Object.fromEntries(Object.keys(clocks.skills).map(name => [name, xpForLevel(99)]));
  const first = { stage: 'original', end: 15, checkpoint: 14, qp: 145, completedQuests: 68, skills: { ...skills, Slayer: 0 } };
  const final = { stage: 'extended', end: 30, checkpoint: 29, qp: 147, completedQuests: 69, skills,
    questClock: { before: 145, qp: 147, playtime: 20, playtimeMs: 20 * LIVE_TICK_MS } };
  const result = scoreBoards(clocks, [first, final]);
  expect(result.score).toBe(19 * 7 + 25 + 25 + 20);
  expect(result.stages[1]!.finishes).toEqual(['Slayer', 'Overall', 'Quest Points']);
  expect(() => scoreBoards(clocks, [first, { ...final, completedQuests: 68 }])).toThrow(/quest count/);
  expect(() => scoreBoards(clocks, [first, { ...final, qp: 145, completedQuests: 68 }])).toThrow(/incomplete/);
  expect(() => scoreBoards(clocks, [first, { ...final, skills: { ...skills, Slayer: 0 } }])).toThrow(/Slayer/);
  levels[18] = 0;
  expect(() => boardClocks(levels, ms, 30, publicBoards.categoriesAfterOverall)).toThrow(/Slayer/);
});

test('partial revisions and invalid seeds cannot select an artifact', () => {
  expect(() => verifyPractice('.', 'ab12', 7)).toThrow('invalid commit or seed');
  expect(() => verifyPractice('.', '1'.repeat(40), NaN)).toThrow('invalid commit or seed');
});

const row: SegmentRow = {
  i: 0, id: 'start', key: 'extra:route:ironman-plan-stages:00-start', caseHash: 'c'.repeat(32),
  startFingerprint: 'new-account', endFingerprint: 'd'.repeat(32), ticks: 5, startPlaytime: 0, endPlaytime: 5,
  cached: false, ok: true, ledger: null, result: null, wallMs: 5,
};

test('hosted hash matches only Git-confirmed CRLF conversion and preserves byte changes', () => {
  const files = ['vendor/rs-sdk/sdk/code.ts', 'vendor/rs-sdk/sdk/data.wasm', 'vendor/rs-sdk/sdk/mixed.ts', 'local.ts'];
  const eol = 'i/lf    w/crlf  attr/\tsdk/code.ts\0i/-text w/-text attr/\tsdk/data.wasm\0i/lf w/mixed attr/\tsdk/mixed.ts\0';
  const bytes = Buffer.from([0xff, 13, 10]);
  const hosted = hostedSdkBytes(eol, () => bytes);
  const expected = harnessDigest(files, p => p === files[0] ? Buffer.from([0xff, 10]) : bytes);
  expect(harnessDigest(files, hosted)).toBe(expected);
  expect(harnessDigest(files, hostedSdkBytes(eol, () => Buffer.from([0xfe, 13, 10])))).not.toBe(expected);
  expect(harnessDigest(files, hostedSdkBytes('', () => bytes))).not.toBe(expected);
});

test('qualification binds profile, staged helper, seed, checkout, case, patch and saved row identities', () => {
  const deps = { 'scripts/ironman-live-run/run-module.ts': 'a'.repeat(64) };
  const signature = 'quest_arrav_staged';
  const sdkAndPatches = { 'rs-sdk.pin': 'b'.repeat(64), 'patches/rs-sdk-working.patch': 'f'.repeat(64) };
  const harness = { 'bun.lock': 'e'.repeat(64) };
  const digests: Record<string, string> = { ...deps, ...harness, ...sdkAndPatches };
  const inputs = { route: 'ironman-plan-stages', seed: 7, vendorTreeDigest: '9'.repeat(64),
    sets: ['IRONMAN_SESSION_CHAIN=1'], env: [['IRONMAN_SESSION_CHAIN', '1']] as [string, string][] };
  const m = buildRouteManifest({ ...inputs, harness, sdkAndPatches, segments: [{ ...row, signature, deps, depSource: 'loaded' }] });
  const target = { ...inputs, sdk: '1'.repeat(40), caseHashes: [row.caseHash], harnessFiles: Object.keys(harness),
    sdkPatchFiles: Object.keys(sdkAndPatches), digestOf: (rel: string) => digests[rel] ?? '-',
    segmentSignatures: [{ key: row.key, signature }] };
  checkPracticeManifest(m, target, [row]);
  const seg = m.segments[0]!;
  for (const change of [{ seed: 8 }, { sets: [] }, { env: [] }, { sdkAndPatches: {} }, { vendorTreeDigest: 'unreadable' },
    { allDeps: {} }, { inputHash: 'f'.repeat(32) }, { segments: [{ ...seg, signature: 'quest_hero_assist' }] },
    { segments: [{ ...seg, deps: {} }] }, { segments: [{ ...seg, caseHash: 'a'.repeat(32) }] },
    { sdkAndPatches: { ...sdkAndPatches, 'patches/rs-sdk-working.patch': 'b'.repeat(64) } }]) {
    expect(() => checkPracticeManifest({ ...m, ...change }, target, [row])).toThrow();
  }
  for (const change of [{ cached: true }, { startFingerprint: 'other' }, { endFingerprint: null }, { ticks: 7 }]) {
    expect(() => checkPracticeManifest(m, target, [{ ...row, ...change }])).toThrow();
  }
});

test('one-stage sessions need the matching lockstep header and exactly one settled result', () => {
  const header = 'AIO_BENCH start cases=1 runs=1 concurrency=1 timeoutMs=600000 lockstep seed=7 xpRate=25\n';
  const result = 'AIO_BENCH_RESULT ' + JSON.stringify({ case: row.key, ok: true, passes: 1, runs: 1,
    savedTicks: 5, endPlaytime: 5, endFingerprint: row.endFingerprint, endSettled: true }) + '\n';
  checkBenchIdentity(header + result, row, 7);
  for (const text of [result, header, header + result + result, header.replace('seed=7', 'seed=8') + result,
    header.replace('xpRate=25', 'xpRate=50') + result, header + result.replace('endSettled":true', 'endSettled":false')]) {
    expect(() => checkBenchIdentity(text, row, 7)).toThrow();
  }
});

test('charge every open board through its finish tick, including a late quest across logins', () => {
  const levels = Array<number>(21).fill(7);
  levels[20] = 13;
  const boards = boardClocks(levels, levels.map(t => BigInt(t * LIVE_TICK_MS)), 31);
  const skills = Object.fromEntries(Object.keys(boards.skills).map(name => [name, xpForLevel(99)]));
  const first = { stage: 'skills', end: 15, checkpoint: 14, qp: 144, completedQuests: 67, skills };
  const last = { stage: 'handoff', end: 31, checkpoint: 28, qp: 145, completedQuests: 68, skills };
  const stamp = { before: 144, qp: 145, playtime: 21, playtimeMs: 21 * LIVE_TICK_MS };
  const score = 18 * 7 + 2 * 13 + 21;
  const exact = scoreBoards(boards, [first, { ...last, questClock: stamp }]);
  expect(exact.score).toBe(score);
  expect(exact.questPoints).toBe(21);
  expect(exact.scoreRange).toEqual([score, score]);
  expect(exact.stages[1]).toEqual({ stage: 'handoff', finishes: ['Quest Points'], ticks: 16, boardTicks: 6 });
  const old = scoreBoards(boards, [first, last]);
  expect(old.score).toBeNull();
  expect(old.questRange).toEqual([16, 28]);
  expect(old.scoreRange).toEqual([score - 5, score + 7]);
  expect(old.stages[1]!.boardTicks).toBeNull();
  for (const questClock of [null, { ...stamp, before: 145 }, { ...stamp, qp: 144 }, { ...stamp, playtimeMs: 0 },
    { ...stamp, playtime: 15, playtimeMs: 15 * LIVE_TICK_MS }, { ...stamp, playtime: 29, playtimeMs: 29 * LIVE_TICK_MS }]) {
    expect(() => scoreBoards(boards, [first, { ...last, questClock }])).toThrow(/QP/);
  }
  expect(() => scoreBoards(boards, [{ ...first, checkpoint: 12 }, last])).toThrow(/finish mismatch/);
  expect(() => scoreBoards(boards, [first, { ...last, completedQuests: 67 }])).toThrow(/quest count/);
});

test('a fresh login after max QP preserves the earlier finish and counts only remaining boards', () => {
  const levels = Array<number>(21).fill(7);
  levels[20] = 33;
  const boards = boardClocks(levels, levels.map(t => BigInt(t * LIVE_TICK_MS)), 40);
  const skills = Object.fromEntries(Object.keys(boards.skills).map(name => [name, xpForLevel(99)]));
  const quests = { qp: 145, completedQuests: 68 };
  const result = scoreBoards(boards, [
    { ...quests, stage: 'cannon', skills: { ...skills, Runecraft: 0 }, end: 27, checkpoint: 23,
      questClock: { before: 144, qp: 145, playtime: 21, playtimeMs: 21 * LIVE_TICK_MS } },
    { ...quests, stage: 'rc', skills, end: 40, checkpoint: 35, questClock: null },
  ]);
  expect(result.questPoints).toBe(21);
  expect(result.stages[1]).toEqual({ stage: 'rc', ticks: 13, finishes: ['Runecraft', 'Overall'], boardTicks: 12 });
  expect(result.score).toBe(18 * 7 + 2 * 33 + 21);
});

test('--account takes the account name out of the arguments; a missing or bad name is refused', () => {
  const argv = ['bun', 'tools/ironman-receipts.ts', 'dir', 'abc', '--account', 'HaggisIron', '7,8,9'];
  expect(takeAccountArg(argv)).toBe('HaggisIron');
  expect(argv).toEqual(['bun', 'tools/ironman-receipts.ts', 'dir', 'abc', '7,8,9']);
  expect(takeAccountArg(['dir', 'abc'])).toBeUndefined();
  expect(() => takeAccountArg(['dir', '--account'])).toThrow();
  expect(() => takeAccountArg(['dir', '--account', 'x/../y'])).toThrow();
  expect(() => takeAccountArg(['dir', '--account', '--qualify'])).toThrow(/account name/);
  expect(() => takeAccountArg(['dir', '--account', '   '])).toThrow(/account name/);
});

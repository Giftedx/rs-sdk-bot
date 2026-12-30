import { describe, expect, test } from 'bun:test';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { IRONMAN_SAVE_TAG, RELOG_SAVE_TAG, parsePracticeSave, saveClock, saveFingerprint } from '../packages/core/src/player-save';
import { LIVE_TICK_MS } from '../packages/core/src/websocket-proxy';
import { xpForLevel } from '../packages/core/src/xp-curve';
import { LATE_QUESTS, lateQuestPoints, loadIronmanAccountOrder, loadIronmanNextOrder } from '../packages/planner/src/ironman-schedule';
import publicBoards from '../packages/planner/src/public-hiscores.json';
import { STAGE_GUARDS, planCuts, planOrder, planStages, stageGameplay, stageIdFor, stageProfile, stagedHelperEnv } from '../scripts/ironman-live-run/plan-stages';
import { sessionGroups } from '../scripts/ironman-live-run/session-plan';
import { caseHashPrefix, harnessDigest, isHashableEnvKey } from '../scripts/measure/bench-exec';
import { IRONMAN_PLAN_STAGES, segmentKey } from '../scripts/measure/route-cases';
import type { SegmentRow } from '../scripts/measure/route-chain';
import { ROUTE_MANIFEST_FILE, buildRouteManifest, segmentSignature } from '../scripts/measure/route-manifest';
import { RELOG_PENALTY_TICKS } from '../vendor/rs-sdk/server/engine/src/util/Playtime';
import { auditFrames } from './ironman-frames';
import {
  boardClocks, checkBenchIdentity, checkPracticeManifest, checkPublicRoute, checkQualificationSkills,
  checkReceiptPartners, hostedSdkBytes, proofSettings, questTarget, resolvePlanRoute, resolveQualificationMode, scoreBoards,
  sdkCheckoutReader, takeAccountArg, takeWorkflowShaArg, traceLength, verifyPractice, type Target, checkLatePoints, prayableHits
} from './ironman-receipts';

describe('hits that prayer could have stopped', () => {
  const spared = {
    tick: 100, observedAt: 100, damage: 7, reason: 'spared', candidate: { id: 95, index: 5 }, hpAfter: 73,
    before: { at: 99, hp: 80, worn: -1, needed: null, manual: false, saw: { index: 5, id: 95, attacks: true, incoming: 7 } },
  };
  const { before: b } = spared;
  const rowStart = 'PLAN_ROW_START {"stage":"plan-08-slayer","row":"slayer"}\n';
  const line = (hit: object) => `PRAYER_DAMAGE ${JSON.stringify(hit)} bot=Main\n`;
  const audit = (...hits: object[]) => prayableHits(rowStart + hits.map(line).join(''), 'segment', () => 7);

  test('a spared label counts only with a record that proves it', () => {
    expect(audit(spared)).toEqual({ byRow: { slayer: { spared: { hits: 1, damage: 7, lowest: 73 } } }, byActor: { main: { spared: 7, missed: 0 } } });
    for (const [fake, why] of [
      [{ ...spared, before: null }, /no record/],
      [{ ...spared, before: { ...b, at: 98 } }, /tick before/],
      [{ ...spared, before: { ...b, hp: undefined } }, /no Hitpoints/],
      [{ ...spared, before: { ...b, hp: 70 } }, /could take 7 of 70/],
      [{ ...spared, before: { ...b, saw: { ...b.saw, incoming: 6 } } }, /highest hit under 7/],
      [{ ...spared, before: { ...b, saw: { ...b.saw, index: 6 } } }, /another NPC/],
      [{ ...spared, before: { ...b, needed: 14 } }, /prayer off by the rule/],
      [{ ...spared, before: { ...b, worn: 13 } }, /prayer off by the rule/],
      [{ ...spared, before: { ...b, manual: true } }, /guard was off/],
      [{ ...spared, damage: 8 }, /more than 7/],
    ] as const) expect(() => audit(fake)).toThrow(why);
  });

  test('each reason passes at 20 Hitpoints after the hit and fails at 19', () => {
    for (const reason of ['first-hit', 'few-points', 'protectable']) {
      const hit = (hpAfter: number, before: object | null = null) => ({ ...spared, reason, hpAfter, before });
      expect(audit(hit(20)).byRow).toEqual({ slayer: { [reason]: { hits: 1, damage: 7, lowest: 20 } } });
      expect(() => audit(hit(19))).toThrow(/left main at 19 Hitpoints, below 20/);
      // A meal in the tick of the hit hides nothing.
      expect(() => audit(hit(39, { ...b, hp: 26 }))).toThrow(/at 19 Hitpoints/);
    }
    expect(audit({ ...spared, reason: 'worn', hpAfter: 5 }).byRow).toEqual({});
    expect(audit()).toEqual({ byRow: {}, byActor: {} });
  });

  test('a hit without Hitpoints for its tick fails, and the state of its tick can name them', () => {
    const late = { ...spared, reason: 'protectable', observedAt: 140, hpAfter: undefined, hp: 60, before: null };
    expect(() => audit(late)).toThrow(/at tick 100 has no Hitpoints/);
    expect(() => audit({ ...late, observedAt: 100, hp: undefined })).toThrow(/no Hitpoints/);
    const states = (fall: string) => prayableHits(rowStart + fall + line(late), 'segment').byRow;
    expect(states('HIT 37->30 t=99 at=2804,9129,0 near=Monkey Zombie\n')).toEqual({ slayer: { protectable: { hits: 1, damage: 7, lowest: 30 } } });
    expect(() => states('HIT 26->19 t=99 at=2804,9129,0 near=Monkey Zombie\n')).toThrow(/at 19 Hitpoints/);
    // Two sessions of one row have the same tick.
    const two = ['HIT 22->15 t=99 at=1,1,0 near=\n', 'HIT 67->60 t=99 at=1,1,0 near=\n'];
    for (const falls of [two, two.toReversed()]) expect(() => states(falls.join(''))).toThrow(/at 15 Hitpoints/);
    expect(() => states('HIT 37->30 t=98 at=2804,9129,0 near=Monkey Zombie\n')).toThrow(/no Hitpoints/);
  });
});

test('the public proof includes start and every scheduled activity in order', () => {
  const prior = process.env.IRONMAN_PUBLIC_PLAN;
  try {
    delete process.env.IRONMAN_PUBLIC_PLAN;
    const baseline = planStages().map(s => s.id);
    process.env.IRONMAN_PUBLIC_PLAN = 'trial';
    const order = planOrder();
    const ids = planStages().map(s => s.id);
    const grouped = sessionGroups(planStages()).flat().map(s => s.id);
    expect(ids).toHaveLength(79);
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
  expect(proofSettings({ publicPlan: 'serialized plan' })).toEqual({ sets, caseEnvironment });

  const acct = proofSettings({ account: 'MoreHaggis' });
  expect(acct.sets.toSorted()).toEqual(expected.toSorted());
  expect(acct.caseEnvironment).toEqual({ ...Object.fromEntries(expected.map(s => s.split('='))), IRONMAN_PLAN_ACCOUNT: 'MoreHaggis' });
  expect(Object.hasOwn(acct.caseEnvironment, 'IRONMAN_PUBLIC_PLAN')).toBe(false);
});

test('resolveQualificationMode strictly separates named account and measured public-plan modes', () => {
  const mh = resolveQualificationMode({ IRONMAN_PUBLIC_PLAN: '' }, 'MoreHaggis');
  expect(mh.kind).toBe('account');
  if (mh.kind === 'account') {
    expect(mh.account).toBe('MoreHaggis');
    expect(mh.order).toEqual(loadIronmanAccountOrder('MoreHaggis')!);
    expect(mh.order).toHaveLength(78);
    expect(mh.order).toContain('slayer-99');
    expect(mh.order).toContain('qp-fenkenstrain');
  }
  expect(resolveQualificationMode({ IRONMAN_PLAN_ACCOUNT: 'MoreHaggis' })).toEqual(mh);
  expect(resolveQualificationMode({ IRONMAN_PLAN_ACCOUNT: 'MoreHaggis', IRONMAN_PUBLIC_PLAN: '' }, 'MoreHaggis')).toEqual(mh);
  expect(resolveQualificationMode({ IRONMAN_PUBLIC_PLAN: '{"order":[]}', IRONMAN_PLAN_ACCOUNT: '' }))
    .toEqual({ kind: 'public-plan', publicPlan: '{"order":[]}' });

  // Negative checks: trial, conflicting account + public plan, conflicting CLI vs env account, unknown account, empty.
  expect(() => resolveQualificationMode({ IRONMAN_PUBLIC_PLAN: 'trial' })).toThrow(/trial/);
  expect(() => resolveQualificationMode({ IRONMAN_PUBLIC_PLAN: 'trial' }, 'MoreHaggis')).toThrow(/trial/);
  expect(() => resolveQualificationMode({ IRONMAN_PUBLIC_PLAN: '{"order":[]}' }, 'MoreHaggis')).toThrow(/cannot combine/);
  expect(() => resolveQualificationMode({ IRONMAN_PUBLIC_PLAN: '{"order":[]}', IRONMAN_PLAN_ACCOUNT: 'MoreHaggis' })).toThrow(/cannot combine/);
  expect(() => resolveQualificationMode({ IRONMAN_PLAN_ACCOUNT: 'HaggisIron' }, 'MoreHaggis')).toThrow(/conflicting qualification accounts/);
  expect(() => resolveQualificationMode({}, 'DoesNotExist')).toThrow(/unknown qualification account/);
  expect(() => resolveQualificationMode({ IRONMAN_PLAN_ACCOUNT: 'DoesNotExist' })).toThrow(/unknown qualification account/);
  expect(() => resolveQualificationMode({}, '   ')).toThrow(/non-empty/);
  expect(() => resolveQualificationMode({})).toThrow(/measured public plan or --account/);
  expect(() => resolveQualificationMode({ IRONMAN_PUBLIC_PLAN: '', IRONMAN_PLAN_ACCOUNT: '' })).toThrow(/measured public plan or --account/);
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

test('a late quest adds its points and itself to the end of the run only where the order names its cut', () => {
  const plain = { qp: publicBoards.maxQuestPoints, count: publicBoards.questCount };
  expect(questTarget(true, [])).toEqual(plain);
  expect(questTarget(true, ['camp-99'])).toEqual(plain);
  expect(questTarget(false, ['the-golem'])).toEqual({ qp: 145, count: 68 });
  const cuts = ['camp-99', ...Object.keys(LATE_QUESTS)];
  const late = questTarget(true, cuts);
  expect(late).toEqual({ qp: plain.qp + lateQuestPoints(cuts), count: plain.count + Object.keys(LATE_QUESTS).length });
  // One Small Favour in the Runecraft row gives 2 points.
  expect(questTarget(true, ['favour-runecraft'])).toEqual({ qp: plain.qp + 2, count: plain.count + 1 });

  const levels = Array<number>(21).fill(7);
  levels[19] = 0;
  const clocks = boardClocks(levels, levels.map(t => BigInt(t * LIVE_TICK_MS)), 30, publicBoards.categoriesAfterOverall);
  const skills = Object.fromEntries(Object.keys(clocks.skills).map(name => [name, xpForLevel(99)]));
  const run = ({ qp, count }: { qp: number; count: number }) => [
    { stage: 'before', end: 15, checkpoint: 14, qp: 145, completedQuests: 68, skills },
    { stage: 'last', end: 30, checkpoint: 29, qp, completedQuests: count, skills, questClock: { before: 145, qp, playtime: 20, playtimeMs: 20 * LIVE_TICK_MS } },
  ];
  expect(scoreBoards(clocks, run(plain), []).score).toBe(scoreBoards(clocks, run(late), cuts).score);
  // The routed quests alone do not end a run that owes a late quest, and a late quest without its cut is no known end.
  expect(() => scoreBoards(clocks, run(plain), cuts)).toThrow(/incomplete route clock/);
  expect(() => scoreBoards(clocks, run(late), [])).toThrow(/invalid QP/);
});

test('the Quest Points board closes at the routed points, and the late points stay a second value', () => {
  const cuts = Object.keys(LATE_QUESTS);
  const board = questTarget(true, []), late = questTarget(true, cuts);
  const levels = Array<number>(21).fill(7);
  levels[19] = 0;
  const clocks = boardClocks(levels, levels.map(t => BigInt(t * LIVE_TICK_MS)), 50, publicBoards.categoriesAfterOverall,
    { relogs: 1, levelRelogs: Array<number>(21).fill(0) });
  const skills = Object.fromEntries(Object.keys(clocks.skills).map(name => [name, xpForLevel(99)]));
  const stamp = (before: number, qp: number, playtime: number, relogs: number) => ({ before, qp, playtime, playtimeMs: playtime * LIVE_TICK_MS, relogs });
  const first = { stage: 'before', end: 15, checkpoint: 14, qp: 145, completedQuests: board.count - 1, skills, relogs: 0 };
  const last = { stage: 'late', end: 50, checkpoint: 49, qp: late.qp, completedQuests: late.count, skills, startRelogs: 1, relogs: 1,
    questClock: stamp(late.qp - 1, late.qp, 45, 1) };
  const base = 20 * 7 + 7;

  const split = scoreBoards(clocks, [first,
    { ...first, stage: 'routed', end: 30, checkpoint: 29, qp: board.qp, completedQuests: board.count, questClock: stamp(145, board.qp, 20, 0) }, last], cuts);
  expect(split.score).toBe(base + 20);
  expect(split.stages.map(s => s.finishes.includes('Quest Points'))).toEqual([false, true, false]);
  expect(split.stages[2]!.boardTicks).toBe(0);
  expect(split.lastQuestPoint).toEqual({ playtime: 45, relogs: 1 });
  // The relog after the board closed costs that board nothing.
  expect(split.relogAccounting!.chargedScore).toBe(base + 20);
  expect(split.relogAccounting!.questTransition!.playtime).toBe(20);
  expect(split.relogAccounting!.questPublication.relogs).toBe(1);

  // With the late quests in the same stage, the change that reached the routed points closes the board.
  const exact = scoreBoards(clocks, [first, { ...last, questClock: { ...last.questClock, earlier: [
    stamp(144, 145, 10, 0), stamp(145, board.qp, 25, 1), stamp(board.qp, late.qp - 1, 35, 1)] } }], cuts);
  expect(exact.score).toBe(base + 25);
  expect(exact.lastQuestPoint).toEqual({ playtime: 45, relogs: 1 });
  for (const wrong of [stamp(145, board.qp, 15, 1), stamp(145, board.qp, 46, 1), stamp(145, board.qp, 25, 2)]) {
    expect(() => scoreBoards(clocks, [first, { ...last, questClock: { ...last.questClock, earlier: [wrong] } }], cuts)).toThrow(/QP/);
  }
  // An old trace keeps the last change only, so the board has a range and no exact tick.
  const joined = scoreBoards(clocks, [first, last], cuts);
  expect(joined.score).toBeNull();
  expect(joined.questRange).toEqual([16, 44]);
  expect(joined.scoreRange).toEqual([base + 16, base + 44]);
  expect(joined.lastQuestPoint).toEqual({ playtime: 45, relogs: 1 });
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

test('receipt hashes defer unused SDK roots and still check later engine and content dependencies', () => {
  const calls: string[][] = [];
  const read = sdkCheckoutReader(paths => {
    calls.push([...paths]);
    return paths.map(p => 'i/lf w/crlf attr/\t' + p + '/file').join('\0');
  }, () => Buffer.from('a\r\n'));
  expect(read('local.ts').toString()).toBe('a\r\n');
  expect(calls).toHaveLength(0);
  for (const root of ['sdk', 'server/webclient/src', 'server/vendor']) {
    expect(read('vendor/rs-sdk/' + root + '/file').toString()).toBe('a\n');
  }
  expect(calls).toEqual([['sdk', 'server/webclient/src', 'server/vendor']]);
  for (const root of ['server/engine/src', 'server/content/pack', 'server/content/scripts', 'server/content/maps']) {
    expect(read('vendor/rs-sdk/' + root + '/file').toString()).toBe('a\n');
  }
  expect(calls).toHaveLength(2);
  expect(read('vendor/rs-sdk/sdk-other/file').toString()).toBe('a\r\n');
  const fail = sdkCheckoutReader(() => { throw Error('missing Git identity'); }, () => Buffer.from('a\r\n'));
  expect(() => fail('vendor/rs-sdk/server/content/maps/file')).toThrow('missing Git identity');
});

test('qualification binds profile, staged helper, seed, checkout, case, SDK and saved row identities', () => {
  const deps = { 'scripts/ironman-live-run/run-module.ts': 'a'.repeat(64) };
  const signature = 'quest_arrav_staged';
  const harness = { 'bun.lock': 'e'.repeat(64), 'rs-sdk.pin': 'b'.repeat(64) };
  const digests: Record<string, string> = { ...deps, ...harness };
  const inputs = { route: 'ironman-plan-stages', seed: 7, vendorTreeDigest: '9'.repeat(64),
    sets: ['IRONMAN_SESSION_CHAIN=1'], env: [['IRONMAN_SESSION_CHAIN', '1']] as [string, string][] };
  const m = buildRouteManifest({ ...inputs, harness, segments: [{ ...row, signature, deps, depSource: 'loaded' }] });
  const target = { ...inputs, sdk: '1'.repeat(40), caseHashes: [row.caseHash], harnessFiles: Object.keys(harness),
    digestOf: (rel: string) => digests[rel] ?? '-',
    segmentSignatures: [{ key: row.key, signature }] };
  checkPracticeManifest(m, target, [row]);
  const seg = m.segments[0]!;
  for (const change of [{ seed: 8 }, { sets: [] }, { env: [] }, { harness: {} }, { vendorTreeDigest: 'unreadable' },
    { allDeps: {} }, { inputHash: 'f'.repeat(32) }, { segments: [{ ...seg, signature: 'quest_hero_assist' }] },
    { segments: [{ ...seg, deps: {} }] }, { segments: [{ ...seg, caseHash: 'a'.repeat(32) }] },
    { harness: { ...harness, 'rs-sdk.pin': 'f'.repeat(64) } }]) {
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

test('--account and --workflow-sha take their arguments out cleanly and refuse malformed inputs', () => {
  const argv = ['bun', 'tools/ironman-receipts.ts', 'dir', 'abc', '--account', 'HaggisIron', '--workflow-sha', 'a'.repeat(40), '7,8,9'];
  expect(takeAccountArg(argv)).toBe('HaggisIron');
  expect(takeWorkflowShaArg(argv)).toBe('a'.repeat(40));
  expect(argv).toEqual(['bun', 'tools/ironman-receipts.ts', 'dir', 'abc', '7,8,9']);
  expect(takeAccountArg(['dir', 'abc'])).toBeUndefined();
  expect(takeWorkflowShaArg(['dir', 'abc'])).toBeUndefined();
  expect(() => takeAccountArg(['dir', '--account'])).toThrow();
  expect(() => takeAccountArg(['dir', '--account', 'x/../y'])).toThrow();
  expect(() => takeAccountArg(['dir', '--account', '--qualify'])).toThrow(/account name/);
  expect(() => takeAccountArg(['dir', '--account', '   '])).toThrow(/account name/);
  expect(() => takeWorkflowShaArg(['dir', '--workflow-sha', 'deadbeef'])).toThrow(/40-char commit SHA/);
  expect(() => verifyPractice('.', '1'.repeat(40), 7, undefined, 'bad')).toThrow('invalid commit or seed');
});

test('Section 3 relog accounting: 11 open boards cost 66 board ticks and 6 route ticks, post-close adds 0, QP transition stays separate from save publication', () => {
  expect(RELOG_PENALTY_TICKS).toBe(6);
  const levels = Array<number>(21).fill(0);
  const levelRelogs = Array<number>(21).fill(0);
  let closedCount = 0;
  for (let i = 0; i < 21; i++) {
    if (i === 19) continue; // Farming disabled (PlayerStatEnabled[19] === false)
    if (closedCount < 11) {
      levels[i] = 10;
      levelRelogs[i] = 0;
      closedCount++;
    } else {
      levels[i] = 20;
      levelRelogs[i] = 1;
    }
  }
  const ms = levels.map(t => BigInt(t * LIVE_TICK_MS));
  const boards = boardClocks(levels, ms, 25, publicBoards.categoriesAfterOverall, { relogs: 2, levelRelogs });
  expect(boards.overall).toBe(20);
  expect(boards.relogs!.overall).toBe(1);
  expect(boards.relogs!.afterOverall).toBe(1);
  expect(boards.chargedOverall).toBe(20 + 6);

  const stage1Skills: Record<string, number> = {};
  const stage2Skills: Record<string, number> = {};
  for (const [i, name] of publicBoards.categoriesAfterOverall.entries()) {
    if (!name) continue;
    stage1Skills[name] = levels[i] === 10 ? xpForLevel(99) : 0;
    stage2Skills[name] = xpForLevel(99);
  }
  const scored = scoreBoards(boards, [
    { stage: 's1', end: 10, checkpoint: 10, qp: 100, completedQuests: 50, skills: stage1Skills, startRelogs: 0, relogs: 0, checkpointRelogs: 0 },
    {
      stage: 's2', end: 20, checkpoint: 20, qp: 147, completedQuests: 69, skills: stage2Skills,
      startRelogs: 1, relogs: 1, checkpointRelogs: 1,
      questClock: { before: 145, qp: 147, playtime: 18, playtimeMs: 18 * LIVE_TICK_MS, relogs: 1 },
      publishPlaytime: 20, publishRelogs: 1,
    },
    { stage: 's3-after-close', end: 25, checkpoint: 25, qp: 147, completedQuests: 69, skills: stage2Skills, startRelogs: 2, relogs: 2, checkpointRelogs: 2 },
  ]);

  const rawExpected = 11 * 10 + 9 * 20 + 20 + 18; // 328
  expect(scored.score).toBe(rawExpected);
  const acc = scored.relogAccounting!;
  expect(acc.rawScore).toBe(rawExpected);
  expect(acc.events).toEqual([
    { relog: 1, openBoards: 11, routeTicks: 6, boardTicks: 66 },
    { relog: 2, openBoards: 0, routeTicks: 0, boardTicks: 0 },
  ]);
  expect(acc.runPenaltyBoardTicks).toBe(66);
  expect(acc.legacyPenaltyBoardTicks).toBe(0);
  expect(acc.totalPenaltyBoardTicks).toBe(66);
  expect(acc.chargedScore).toBe(rawExpected + 66);
  expect(acc.stages).toEqual([
    { stage: 's1', relogs: 0, boardTicks: 0 },
    { stage: 's2', relogs: 1, boardTicks: 66 },
    { stage: 's3-after-close', relogs: 1, boardTicks: 0 },
  ]);
  expect(acc.questTransition).toEqual({ playtime: 18, relogs: 1, chargeableRelogs: 1, charged: 24 });
  expect(acc.questPublication).toEqual({
    playtime: 20,
    playtimeRange: [20, 20],
    relogs: 1,
    chargeableRelogs: 1,
    charged: 26,
    chargedRange: [26, 26],
  });

  // Impossible questPublication with publishRelogs > questClock.relogs is rejected (LoginServer publishes on first logout before next relog increments).
  expect(() => scoreBoards(boards, [
    { stage: 's1', end: 10, checkpoint: 10, qp: 100, completedQuests: 50, skills: stage1Skills, startRelogs: 0, relogs: 0, checkpointRelogs: 0 },
    {
      stage: 's2', end: 20, checkpoint: 20, qp: 147, completedQuests: 69, skills: stage2Skills,
      startRelogs: 1, relogs: 1, checkpointRelogs: 1,
      questClock: { before: 145, qp: 147, playtime: 18, playtimeMs: 18 * LIVE_TICK_MS, relogs: 1 },
      publishPlaytime: 25, publishRelogs: 2,
    },
    { stage: 's3-after-close', end: 25, checkpoint: 25, qp: 147, completedQuests: 69, skills: stage2Skills, startRelogs: 2, relogs: 2, checkpointRelogs: 2 },
  ])).toThrow('QP publication relogs must match transition relogs');

  // When later relogs happen in the same segment, questPublication keeps relogs === transition relogs and brackets playtime.
  const bracketed = scoreBoards(boards, [
    { stage: 's1', end: 10, checkpoint: 10, qp: 100, completedQuests: 50, skills: stage1Skills, startRelogs: 0, relogs: 0, checkpointRelogs: 0 },
    {
      stage: 's2', end: 20, checkpoint: 20, qp: 147, completedQuests: 69, skills: stage2Skills,
      startRelogs: 1, relogs: 1, checkpointRelogs: 1,
      questClock: { before: 145, qp: 147, playtime: 18, playtimeMs: 18 * LIVE_TICK_MS, relogs: 1 },
      publishPlaytimeRange: [20, 23], publishRelogs: 1,
    },
    { stage: 's3-after-close', end: 25, checkpoint: 25, qp: 147, completedQuests: 69, skills: stage2Skills, startRelogs: 2, relogs: 2, checkpointRelogs: 2 },
  ]);
  expect(bracketed.relogAccounting!.questPublication).toEqual({
    playtime: null,
    playtimeRange: [20, 23],
    relogs: 1,
    chargeableRelogs: 1,
    charged: null,
    chargedRange: [26, 29],
  });

  // Even a one-tick bracket does not identify an observed save.
  for (const evidence of [{}, { publishPlaytimeRange: [25, 25] as [number, number] }]) {
    const lastTick = scoreBoards(boards, [
      { stage: 's1', end: 10, checkpoint: 10, qp: 100, completedQuests: 50, skills: stage1Skills, relogs: 0 },
      {
        stage: 's2', end: 25, checkpoint: 25, qp: 147, completedQuests: 69, skills: stage2Skills,
        startRelogs: 1, relogs: 2,
        questClock: { before: 145, qp: 147, playtime: 25, playtimeMs: 25 * LIVE_TICK_MS, relogs: 2 },
        ...evidence,
      },
    ]);
    expect(lastTick.relogAccounting!.questPublication).toMatchObject({
      playtime: null, charged: null, playtimeRange: [25, 25], chargedRange: [37, 37],
    });
  }

  // Legacy account_relogs offset adds legacyOffset * 6 per board, kept separate from run relogs.
  const withLegacy = boardClocks(levels, ms, 25, publicBoards.categoriesAfterOverall, { relogs: 2, levelRelogs, legacyOffset: 3 });
  const legacyScored = scoreBoards(withLegacy, [
    { stage: 's1', end: 10, checkpoint: 10, qp: 100, completedQuests: 50, skills: stage1Skills, startRelogs: 0, relogs: 0, checkpointRelogs: 0 },
    {
      stage: 's2', end: 20, checkpoint: 20, qp: 147, completedQuests: 69, skills: stage2Skills,
      startRelogs: 1, relogs: 1, checkpointRelogs: 1,
      questClock: { before: 145, qp: 147, playtime: 18, playtimeMs: 18 * LIVE_TICK_MS, relogs: 1 },
      publishPlaytime: 20, publishRelogs: 1,
    },
    { stage: 's3', end: 25, checkpoint: 25, qp: 147, completedQuests: 69, skills: stage2Skills, startRelogs: 2, relogs: 2, checkpointRelogs: 2 },
  ]);
  expect(legacyScored.relogAccounting!.runPenaltyBoardTicks).toBe(66);
  expect(legacyScored.relogAccounting!.legacyPenaltyBoardTicks).toBe(22 * 3 * 6);
  expect(legacyScored.relogAccounting!.chargedScore).toBe(rawExpected + 66 + 22 * 3 * 6);

  // Segment-start under-stamping: a skill reaching 99 in a stage with startRelogs=1 cannot carry levelRelogs=0.
  const underLevels = [...levels];
  const underRelogs = [...levelRelogs];
  underLevels[11] = 15;
  underRelogs[11] = 0; // monotonic with earlier skills (10 -> 0) and later skills (20 -> 1), but below stage s2 startRelogs=1!
  const underBoards = boardClocks(underLevels, underLevels.map(t => BigInt(t * LIVE_TICK_MS)), 25, publicBoards.categoriesAfterOverall, { relogs: 2, levelRelogs: underRelogs });
  expect(() => scoreBoards(underBoards, [
    { stage: 's1', end: 10, checkpoint: 10, qp: 100, completedQuests: 50, skills: stage1Skills, startRelogs: 0, relogs: 0, checkpointRelogs: 0 },
    {
      stage: 's2', end: 20, checkpoint: 20, qp: 147, completedQuests: 69, skills: stage2Skills,
      startRelogs: 1, relogs: 1, checkpointRelogs: 1,
      questClock: { before: 145, qp: 147, playtime: 18, playtimeMs: 18 * LIVE_TICK_MS, relogs: 1 },
      publishPlaytime: 20, publishRelogs: 1,
    },
    { stage: 's3', end: 25, checkpoint: 25, qp: 147, completedQuests: 69, skills: stage2Skills, startRelogs: 2, relogs: 2, checkpointRelogs: 2 },
  ])).toThrow('relog stamp mismatch');

  const badLevels = [...levels];
  badLevels[0] = 9; // strictly earlier tick than other skills at 10..20, with higher relogs (2)
  const badRelogs = [...levelRelogs];
  badRelogs[0] = 2;
  expect(() => boardClocks(badLevels, badLevels.map(t => BigInt(t * LIVE_TICK_MS)), 25, publicBoards.categoriesAfterOverall, { relogs: 2, levelRelogs: badRelogs }))
    .toThrow('non-monotonic levelRelogs');
  // Same-tick tie with different levelRelogs is impossible (World.ts:495-534, 797) and must be rejected.
  const tieRelogs = [...levelRelogs];
  tieRelogs[0] = 1; // index 0 and index 1 both have levelPlaytime === 10, but levelRelogs differ (1 vs 0)
  expect(() => boardClocks(levels, ms, 25, publicBoards.categoriesAfterOverall, { relogs: 2, levelRelogs: tieRelogs }))
    .toThrow('same-tick levelRelogs mismatch');
  const overRelogs = [...levelRelogs];
  overRelogs[20] = 3;
  expect(() => boardClocks(levels, ms, 25, publicBoards.categoriesAfterOverall, { relogs: 2, levelRelogs: overRelogs }))
    .toThrow('relog stamp outside account relogs');
});

function encodeV10Save(opts: {
  playtime: number;
  qp: number;
  skillsXp: number[];
  levelPlaytime: number[];
  ironman?: { eligible: boolean; reasonCode?: number } | null;
  relog?: { relogs: number; levelRelogs: number[] } | null;
}): Buffer {
  const parts: Buffer[] = [];
  const head = Buffer.alloc(133);
  head.writeUInt16BE(0x2004, 0);
  head.writeUInt16BE(10, 2);
  head.writeUInt16BE(3222, 4);
  head.writeUInt16BE(3222, 6);
  head.writeUInt8(0, 8);
  head.writeUInt8(0, 21);
  head.writeUInt16BE(10000, 22);
  head.writeUInt32BE(opts.playtime >>> 0, 24);
  for (let i = 0; i < 21; i++) {
    const xp = opts.skillsXp[i] ?? 0;
    head.writeInt32BE(xp * 10, 28 + i * 5);
    head.writeUInt8(xp >= xpForLevel(99) ? 99 : 1, 32 + i * 5);
  }
  parts.push(head);

  const qpBytes = opts.qp < 128 ? [opts.qp] : [((opts.qp >> 7) | 0x80), opts.qp & 0x7f];
  const vars = Buffer.alloc(2 + 2 + qpBytes.length);
  vars.writeUInt16BE(1, 0);
  vars.writeUInt16BE(101, 2);
  for (let i = 0; i < qpBytes.length; i++) vars.writeUInt8(qpBytes[i]!, 4 + i);
  parts.push(vars);

  parts.push(Buffer.alloc(1 + 1 + 2 + 1 + 8 + 2));

  const clocks = Buffer.alloc(21 * 4 + 8 + 21 * 8);
  let off = 0;
  for (let i = 0; i < 21; i++) {
    clocks.writeInt32BE(opts.levelPlaytime[i] ?? 0, off);
    off += 4;
  }
  clocks.writeBigInt64BE(BigInt(opts.playtime) * BigInt(LIVE_TICK_MS), off);
  off += 8;
  for (let i = 0; i < 21; i++) {
    clocks.writeBigInt64BE(BigInt(opts.levelPlaytime[i] ?? 0) * BigInt(LIVE_TICK_MS), off);
    off += 8;
  }
  parts.push(clocks);

  if (opts.ironman !== null) {
    const im = Buffer.alloc(14);
    im.writeUInt32BE(IRONMAN_SAVE_TAG, 0);
    im.writeUInt8(opts.ironman?.eligible === false ? 0 : 1, 4);
    im.writeUInt8(opts.ironman?.reasonCode ?? 0, 5);
    im.writeInt32BE(0, 6);
    im.writeInt32BE(0, 10);
    parts.push(im);
    if (opts.relog !== null && opts.relog !== undefined) {
      const rl = Buffer.alloc(4 + 4 + 21 * 4);
      rl.writeUInt32BE(RELOG_SAVE_TAG, 0);
      rl.writeInt32BE(opts.relog.relogs, 4);
      for (let i = 0; i < 21; i++) rl.writeInt32BE(opts.relog.levelRelogs[i] ?? 0, 8 + i * 4);
      parts.push(rl);
    }
  }
  const body = Buffer.concat(parts);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(Bun.hash.crc32(body) >>> 0, 0);
  return Buffer.concat([body, crc]);
}

function makeMeasuredPublicPlanJson(): string {
  const fresh = loadIronmanNextOrder()!;
  const order = fresh.includes('slayer-99') && fresh.includes('qp-fenkenstrain')
    ? fresh
    : (() => {
      const after = Math.max(fresh.indexOf('monkey-madness'), fresh.indexOf('cook-catherby'));
      return fresh.flatMap((id, i) => i === after ? [id, 'slayer-99']
        : id === 'qp-morytania-chain' ? [id, 'qp-fenkenstrain'] : [id]);
    })();
  return JSON.stringify({
    order,
    measurements: {
      fenkenstrain: { source: 'fixture', coins: 50, relogs: { floor: 0, realistic: 0 }, ticks: { floor: 400, realistic: 500 } },
      slayer: { source: 'fixture', coins: 0, relogs: { floor: 0, realistic: 0 }, xpPerTick: { floor: 8, realistic: 6 }, endPlace: 'falador' },
    },
  });
}

function buildKnownGood80StageFixture(opts: { seg2LateRelog?: boolean; seg1Skill99?: boolean; planAccount?: string } = {}) {
  const prevPublic = process.env.IRONMAN_PUBLIC_PLAN;
  const prevAccount = process.env.IRONMAN_PLAN_ACCOUNT;
  const measuredPlan = opts.planAccount ? undefined : makeMeasuredPublicPlanJson();
  if (opts.planAccount) {
    delete process.env.IRONMAN_PUBLIC_PLAN;
    process.env.IRONMAN_PLAN_ACCOUNT = opts.planAccount;
  } else {
    process.env.IRONMAN_PUBLIC_PLAN = measuredPlan!;
    delete process.env.IRONMAN_PLAN_ACCOUNT;
  }

  const parent = mkdtempSync(join(tmpdir(), 'ironman-receipts-80-'));
  const testedSha = '1'.repeat(40);
  const workflowSha = '2'.repeat(40);
  const sdkSha = '3'.repeat(40);
  const seed = 7;
  const account = 'aiobf';
  const seedDir = join(parent, `route-chain-ironman-plan-stages-s${seed}-${workflowSha}`, `seed-${seed}`);
  mkdirSync(seedDir, { recursive: true });

  const { stages, groups, segments } = resolvePlanRoute();
  const { sets, caseEnvironment } = proofSettings(opts.planAccount ? { account: opts.planAccount } : measuredPlan!);
  const envEntries = Object.entries(caseEnvironment).sort(([a], [b]) => a.localeCompare(b)) as [string, string][];
  const plan = { ...IRONMAN_PLAN_STAGES, segments };
  const harness = { 'bun.lock': 'e'.repeat(64), 'rs-sdk.pin': 'b'.repeat(64) };
  const vendorTreeDigest = '9'.repeat(64);
  const baseDeps = { 'scripts/ironman-live-run/run-module.ts': 'a'.repeat(64) };
  const digests: Record<string, string> = { ...harness, ...baseDeps };

  const enabledIndices = publicBoards.categoriesAfterOverall
    .map((name, idx) => (name ? { idx, name } : null))
    .filter((x): x is { idx: number; name: string } => x !== null);

  const skillsXp = Array<number>(21).fill(0);
  const levelPlaytime = Array<number>(21).fill(0);
  const levelRelogs = Array<number>(21).fill(0);
  const rows: SegmentRow[] = [];
  const segManifests = [];
  const segmentSignatures = segments.map((s, i) => ({ key: segmentKey(plan, i), signature: segmentSignature(s) }));
  const caseHashes = segments.map((_, i) => createHash('sha256').update(`case-${i}-${seed}`).digest('hex').slice(0, 32));

  let clock = 0;
  let fingerprint = 'new-account';
  let currentQp = 0;
  let completedQuests = 0;
  let segRelogsCount = 0;
  const seg0EndGlobalIdx = groups[0]!.length - 1;
  const qpFinishGlobalIdx = stages.length - 2;
  const finalGlobalIdx = stages.length - 1;

  let globalStageIdx = 0;
  for (const [i, group] of groups.entries()) {
    const seg = segments[i]!;
    const name = String(i).padStart(2, '0') + '-' + seg.id;
    const key = segmentSignatures[i]!.key;
    const traceDir = join(seedDir, 'trace', name);
    mkdirSync(traceDir, { recursive: true });
    const segStartClock = clock;
    const segStartFp = fingerprint;
    if (i > 0) segRelogsCount += 1;

    const partners = seg.companions?.map(c => c.preset);
    const gameplayEnv = { ...stageGameplay(!!group[0]!.needsAlt, {}, group[0]!.args?.[1]), ...(partners?.length ? stagedHelperEnv(partners) : {}) };
    const logLines: string[] = [
      'IRONMAN_GAMEPLAY ' + JSON.stringify(gameplayEnv),
      'IRONMAN_CLOCK ' + JSON.stringify({ BENCH_TICK_MS: String(LIVE_TICK_MS), SIM_TICK_MS: String(LIVE_TICK_MS), SIM_WAIT_TICK_MS: String(LIVE_TICK_MS) }),
      'IRONMAN_STAGE_GUARDS ' + JSON.stringify(STAGE_GUARDS),
    ];

    const stageTicksEach = 2;
    const segTotalTicks = group.length * stageTicksEach;
    const segEndClock = segStartClock + segTotalTicks;
    const rowTicks = [];
    let partnerCursor = 0;

    // Segment 2 models a reconnect/takeover: 2 main logins (.ticks + packet streams) but only +1 chargeable relog!
    const extraNonRelogLogin = i === 2;
    const mainTicksSplit = extraNonRelogLogin ? [segTotalTicks - 1, 1] : [segTotalTicks];
    for (const [lIdx, len] of mainTicksSplit.entries()) {
      const tickLines = Array.from({ length: len }, (_, t) =>
        JSON.stringify([t + 1, 'move', '3222,3222', null, false, null, 'walkTo']),
      ).join('\n') + '\n';
      writeFileSync(join(traceDir, `${account}-${1000 + lIdx}-1.ticks`), tickLines);
    }

    const actors = [
      { name: account, actor: 'main', prefix: '', sessions: mainTicksSplit.length },
      ...(seg.companions ?? []).map((c, idx) => ({
        name: account + c.suffix.toLowerCase(),
        actor: `partner-${idx + 1}`,
        prefix: `partner-${idx + 1}-`,
        sessions: 1,
      })),
    ];
    const actionLines: string[] = [];
    for (const [aIdx, actorInfo] of actors.entries()) {
      if (aIdx > 0) {
        writeFileSync(join(traceDir, `${actorInfo.name}-1000-2.ticks`), '[1,"idle","3222,3222","login",false,null,null]\n');
      }
      for (let sNum = 1; sNum <= actorInfo.sessions; sNum++) {
        logLines.push(`PRAYER_DAMAGE {"damage":2,"reason":"worn"} bot=${actorInfo.name}`, `PRAYER_DAMAGE {"damage":1,"reason":"fall"} bot=${actorInfo.name}`);
        logLines.push(`PRAYER_GUARD {"taken":3,"protectableTaken":0} bot=${actorInfo.name}`);
        const pktText = [
          JSON.stringify({ kind: 'start', version: 1, actor: actorInfo.actor, at: 1000 + i * 100 + aIdx * 10 + sNum }),
          JSON.stringify({ kind: 'end', encoded: 2, first: 1, opcodes: [3, 181], outputTick: aIdx === 0 ? mainTicksSplit[sNum - 1]! : 1, socketErrors: 0, socketReturns: 1, writes: [[2, true]] }),
        ].join('\n') + '\n';
        writeFileSync(join(traceDir, `${actorInfo.prefix}packets-s${sNum}.jsonl`), pktText);
        actionLines.push(
          `t=${sNum * 2 - 1} ${actorInfo.name} frame session=${sNum} ordinal=1 opcode=3 kind=IfButton ok=true delayed=false`,
          `t=${sNum * 2} ${actorInfo.name} frame session=${sNum} ordinal=2 opcode=181 kind=NoTimeout ok=true delayed=false`,
        );
      }
    }
    writeFileSync(join(traceDir, 'seg.actions'), actionLines.join('\n') + '\n');

    let lastSaveBytes!: Buffer;
    for (const [j, stage] of group.entries()) {
      const last = j === group.length - 1;
      const stageStartClock = segStartClock + j * stageTicksEach;
      const stageEndClock = stageStartClock + stageTicksEach;

      if (globalStageIdx === seg0EndGlobalIdx) {
        for (const s of enabledIndices.slice(0, 11)) {
          skillsXp[s.idx] = xpForLevel(99);
          levelPlaytime[s.idx] = stageEndClock;
          levelRelogs[s.idx] = segRelogsCount;
        }
      }
      let questClock: { before: number; qp: number; playtime: number; playtimeMs: number; relogs: number } | null = null;
      if (globalStageIdx === qpFinishGlobalIdx) {
        const beforeQp = currentQp;
        ({ qp: currentQp, count: completedQuests } = questTarget(true, planCuts()));
        const transitionTick = stageStartClock + 1;
        questClock = {
          before: beforeQp, qp: currentQp, playtime: transitionTick,
          playtimeMs: transitionTick * LIVE_TICK_MS, relogs: segRelogsCount,
        };
      }
      if (opts.seg1Skill99 && i === 1 && j === 0) {
        const s11 = enabledIndices[11]!;
        skillsXp[s11.idx] = xpForLevel(99);
        levelPlaytime[s11.idx] = stageEndClock;
        levelRelogs[s11.idx] = segRelogsCount;
      }
      if (opts.seg2LateRelog && globalStageIdx === finalGlobalIdx) {
        // Simulate a fresh relog happening between qpFinishGlobalIdx and finalGlobalIdx inside segment 2.
        segRelogsCount += 1;
      }
      if (globalStageIdx === finalGlobalIdx) {
        for (const s of enabledIndices.slice(opts.seg1Skill99 ? 12 : 11)) {
          skillsXp[s.idx] = xpForLevel(99);
          levelPlaytime[s.idx] = stageEndClock;
          levelRelogs[s.idx] = segRelogsCount;
        }
      }

      const skillsRecord: Record<string, number> = {};
      for (const s of enabledIndices) skillsRecord[s.name] = skillsXp[s.idx]!;

      const partner = stage.needsAlt ? seg.companions?.[partnerCursor++] : undefined;
      const alt = group.length > 1 && partner ? account + partner.suffix : null;
      const prof = stageProfile(stage, {
        IRONMAN_ELIGIBLE: '1',
        ARRAV_HELPER_READY: '1',
        HERO_HELPER_ASSIST: '1',
      });
      logLines.push('PLAN_ROW_START ' + JSON.stringify({ stage: stage.id, row: stage.args![1] }));
      logLines.push('PLAN_ROW_DONE ' + JSON.stringify({ stage: stage.id, ran: 1, workers: 1, profile: prof }));
      logLines.push('STAGE_STATE ' + JSON.stringify({ stage: stage.id, account, qp: currentQp, completedQuests, skills: skillsRecord }));
      logLines.push('STAGE_RECEIPT ' + JSON.stringify({
        stage: stage.id, account, alt,
        source: { sha: testedSha, dirty: [] },
        exitCode: 0, pass: true, evaluation: { pass: true, missing: [] },
        state: { qp: currentQp, completedQuests, skills: skillsRecord },
      }));

      const snapBytes = encodeV10Save({
        playtime: stageEndClock,
        qp: currentQp,
        skillsXp,
        levelPlaytime,
        ironman: { eligible: true, reasonCode: 0 },
        relog: { relogs: segRelogsCount, levelRelogs },
      });
      let sha256: string | undefined;
      if (!last) {
        writeFileSync(join(traceDir, stage.id + '.sav'), snapBytes);
        sha256 = createHash('sha256').update(snapBytes).digest('hex');
      } else {
        lastSaveBytes = snapBytes;
      }
      if (group.length > 1) {
        logLines.push('SESSION_CHECKPOINT ' + JSON.stringify({
          stage: stage.id, tick: stageEndClock, playtime: stageEndClock,
          ...(sha256 ? { sha256 } : {}), questClock, carried: j > 0, logins: 1,
        }));
      }
      rowTicks.push({ row: stage.args![1]!, ticks: stageTicksEach, carried: j > 0, logins: 1 });
      globalStageIdx++;
    }
    logLines.push('LOGOUT logged-out');
    writeFileSync(join(seedDir, name + '.log'), logLines.join('\n') + '\n');
    writeFileSync(join(seedDir, name + '.sav'), lastSaveBytes);
    writeFileSync(join(seedDir, name + '.modules.json'), JSON.stringify([seg.script]));

    const endSaveParsed = parsePracticeSave(lastSaveBytes);
    const endSavedClock = saveClock(lastSaveBytes);
    const endFp = saveFingerprint(endSaveParsed, endSavedClock.energy);
    const segRow: SegmentRow = {
      i, id: seg.id, key, ok: true, cached: false, ticks: segTotalTicks,
      startPlaytime: segStartClock, endPlaytime: segEndClock,
      startFingerprint: segStartFp, endFingerprint: endFp,
      ledger: null, wallMs: 10, result: 'RESULT ok', caseHash: caseHashes[i]!,
      rows: rowTicks,
    };
    rows.push(segRow);
    const benchLog = [
      `AIO_BENCH start cases=1 runs=1 concurrency=1 timeoutMs=600000 lockstep seed=${seed} xpRate=25`,
      'AIO_BENCH_RESULT ' + JSON.stringify({
        case: key, ok: true, passes: 1, runs: 1, savedTicks: segTotalTicks,
        endPlaytime: segEndClock, endFingerprint: endFp, endSettled: true,
      }),
    ].join('\n') + '\n';
    writeFileSync(join(seedDir, name + '.bench.log'), benchLog);
    segManifests.push({
      i, id: seg.id, key, signature: segmentSignatures[i]!.signature, caseHash: caseHashes[i]!,
      startFingerprint: segStartFp, endFingerprint: endFp, ticks: segTotalTicks, ok: true,
      depSource: 'loaded' as const, deps: { ...baseDeps },
    });

    clock = segEndClock;
    fingerprint = endFp;
  }

  const report = {
    route: 'ironman-plan-stages', seed, ok: true, segments: rows.length, of: rows.length,
    ticks: clock, partialTicks: clock, cached: 0, wallMs: 30, failed: null, rows,
  };
  writeFileSync(join(seedDir, 'report.json'), JSON.stringify(report, null, 2));

  const manifest = buildRouteManifest({
    route: 'ironman-plan-stages', seed, args: '', sets, env: envEntries,
    harness, vendorTreeDigest, segments: segManifests,
  });
  writeFileSync(join(seedDir, ROUTE_MANIFEST_FILE), JSON.stringify(manifest, null, 2));

  const target: Target = {
    sdk: sdkSha,
    workflowSha,
    route: 'ironman-plan-stages',
    seed,
    sets,
    env: envEntries,
    segmentSignatures,
    harnessFiles: Object.keys(harness),
    vendorTreeDigest,
    digestOf: (rel: string) => digests[rel] ?? '-',
    caseHashes,
    modules: (idx: number, recorded: string[]) => {
      if (!recorded.includes(segments[idx]!.script)) throw Error(segments[idx]!.id + ' missing loaded script');
      return { source: 'loaded' as const, files: Object.keys(baseDeps).sort() };
    },
  };

  return {
    parent, seedDir, testedSha, workflowSha, seed, target, measuredPlan, segments, groups, manifest, report,
    skillsXp, levelPlaytime, levelRelogs,
    cleanup() {
      rmSync(parent, { recursive: true, force: true });
      if (prevPublic === undefined) delete process.env.IRONMAN_PUBLIC_PLAN;
      else process.env.IRONMAN_PUBLIC_PLAN = prevPublic;
      if (prevAccount === undefined) delete process.env.IRONMAN_PLAN_ACCOUNT;
      else process.env.IRONMAN_PLAN_ACCOUNT = prevAccount;
    },
  };
}

test('known-good 79-stage qualification fixture passes verifyPractice + auditFrames and rejects every single-property mutation', () => {
  const fx = buildKnownGood80StageFixture();
  const mutateFile = (file: string, edit: (orig: string) => string, pattern: RegExp | string) => {
    const orig = readFileSync(file, 'utf8');
    try {
      writeFileSync(file, edit(orig));
      expect(() => verifyPractice(fx.parent, fx.testedSha, fx.seed, fx.target, fx.workflowSha)).toThrow(pattern);
    } finally {
      writeFileSync(file, orig);
    }
  };
  const mutateBytes = (file: string, next: Buffer, pattern: RegExp | string) => {
    const orig = readFileSync(file);
    try {
      writeFileSync(file, next);
      expect(() => verifyPractice(fx.parent, fx.testedSha, fx.seed, fx.target, fx.workflowSha)).toThrow(pattern);
    } finally {
      writeFileSync(file, orig);
    }
  };
  try {
    // Positive control: distinct workflowSha (artifact folder) vs testedSha (checkout + receipts), explicit RANDOM_EVENTS=0, all 79 stages, plus 1 reconnect/takeover login.
    const verified = verifyPractice(fx.parent, fx.testedSha, fx.seed, fx.target, fx.workflowSha);
    expect(verified.receipts).toBe(79);
    expect(verified.stages).toHaveLength(79);
    expect(verified.stages[0]).toBe('plan-00-start');
    expect(verified.packetAudit).toBe('verified');
    // Six sessions (four of the account, two of partners), each with 2 damage under the right prayer and 1 from a fall.
    expect(Object.entries(verified.damageByReason)).toEqual([['worn', 12], ['fall', 6]]);
    expect(verified.logins).toBe(4); // 1 + 1 + 2 (1 extra non-relog reconnect/takeover in seg 2)
    expect(verified.relogs).toBe(2); // 2 chargeable segment-boundary relogs (reconnect/takeover adds 0)
    expect(verified.reconnectOrTakeoverLogins).toBe(1);
    const acc = verified.boards.relogAccounting!;
    expect(acc.events).toEqual([
      { relog: 1, openBoards: 11, routeTicks: 6, boardTicks: 66 },
      { relog: 2, openBoards: 11, routeTicks: 6, boardTicks: 66 },
    ]);
    expect(acc.runPenaltyBoardTicks).toBe(132);
    expect(acc.chargedScore).toBe(verified.boards.score! + 132);
    // The segment save follows the transition. An autosave could publish the score before logout.
    expect(acc.questTransition!.playtime).toBeLessThan(verified.clock);
    expect(acc.questPublication.playtime).toBeNull();
    expect(acc.questPublication.charged).toBeNull();
    expect(acc.questPublication.relogs).toBe(acc.questTransition!.relogs);
    expect(acc.questPublication.playtimeRange).toEqual([acc.questTransition!.playtime, verified.clock]);
    expect(acc.questPublication.chargedRange).toEqual([acc.questTransition!.charged, verified.clock + 2 * RELOG_PENALTY_TICKS]);
    expect(auditFrames(fx.seedDir, { strict: true }).every(g => g.sessions.every(s => s.complete))).toBe(true);

    const reportPath = join(fx.seedDir, 'report.json');
    const manifestPath = join(fx.seedDir, ROUTE_MANIFEST_FILE);
    const seg0Name = '00-' + fx.segments[0]!.id;
    const seg1Name = '01-' + fx.segments[1]!.id;
    const seg2Name = '02-' + fx.segments[2]!.id;
    const seg0Log = join(fx.seedDir, seg0Name + '.log');
    const seg2Log = join(fx.seedDir, seg2Name + '.log');
    const seg0Bench = join(fx.seedDir, seg0Name + '.bench.log');
    const seg0Mods = join(fx.seedDir, seg0Name + '.modules.json');

    // Require a clean report for every actor login. Other damage stays visible.
    mutateFile(seg0Log, t => t.replace('"protectableTaken":0', '"protectableTaken":1'), /protectableTaken/);
    mutateFile(seg0Log, t => t.replace(',"protectableTaken":0', ''), /protectableTaken/);
    mutateFile(seg0Log, t => t.replace('"protectableTaken":0', '"protectableTaken":0,"sparedTaken":2'), /differs from the recorded hits/);
    mutateFile(seg0Log, t => t + 'DEATH at=3200,3200,0 wild=0 hp=0/10\n', /has a death/);
    mutateFile(seg0Log, t => t.replace(/^PRAYER_GUARD .+\n/m, ''), /prayer guard count/);
    mutateFile(seg2Log, t => t.replace(/^(PRAYER_GUARD .+ bot=aiobf)p$/m, '$1q'), /prayer guard count/);
    mutateFile(seg2Log, t => t + t.match(/^PRAYER_GUARD .+\n/m)![0], /prayer guard count/);
    mutateFile(seg0Log, t => t.replace(/^PRAYER_GUARD .+$/m, 'PRAYER_GUARD broken'), /invalid prayer guard/);

    // 1. Route identity: switching off IRONMAN_PUBLIC_PLAN dynamically re-resolves the stored route (no module-load freeze)
    delete process.env.IRONMAN_PUBLIC_PLAN;
    expect(() => verifyPractice(fx.parent, fx.testedSha, fx.seed, fx.target, fx.workflowSha)).toThrow(/differ from planner|incomplete public order|report rows length mismatch/);
    expect(() => checkPublicRoute(loadIronmanNextOrder()!.filter(r => r !== 'slayer-99' && r !== 'qp-fenkenstrain'), [], [])).toThrow(/incomplete public order/);
    process.env.IRONMAN_PUBLIC_PLAN = fx.measuredPlan;

    // 2. Route identity: absent plan-00-start receipt rejected
    mutateFile(seg0Log, t => t.replace(/^STAGE_RECEIPT \{"stage":"plan-00-start".+\n/m, ''), /receipts|STAGE_RECEIPT|plan-00-start/);

    // 3. Route identity: duplicate STAGE_RECEIPT rejected
    mutateFile(seg0Log, t => {
      const line = t.match(/^STAGE_RECEIPT \{"stage":"plan-00-start".+\n/m)![0];
      return t + line;
    }, /receipts|STAGE_RECEIPT/);

    // 4. Route identity: reordered STAGE_RECEIPT stages rejected
    mutateFile(seg0Log, t => {
      const s1 = fx.groups[0]![1]!.id, s2 = fx.groups[0]![2]!.id;
      return t
        .replace(`STAGE_RECEIPT {"stage":"${s1}"`, 'STAGE_RECEIPT {"stage":"__SWAP__"')
        .replace(`STAGE_RECEIPT {"stage":"${s2}"`, `STAGE_RECEIPT {"stage":"${s1}"`)
        .replace('STAGE_RECEIPT {"stage":"__SWAP__"', `STAGE_RECEIPT {"stage":"${s2}"`);
    }, /receipts|STAGE_RECEIPT/);

    // 5. Route identity: wrong seed rejected
    mutateFile(reportPath, t => t.replace('"seed": 7', '"seed": 8'), /7|8/);
    mutateFile(seg0Bench, t => t.replace('seed=7', 'seed=8'), /lockstep profile/);

    // 6. Route identity: partial chain rejected
    mutateFile(reportPath, t => {
      const r = JSON.parse(t);
      r.rows = r.rows.slice(0, -1);
      r.segments = r.rows.length;
      return JSON.stringify(r);
    }, /partial chain/);

    // 7. Effective settings: omitting RANDOM_EVENTS=0 rejected
    mutateFile(manifestPath, t => {
      const m = JSON.parse(t);
      m.sets = m.sets.filter((s: string) => s !== 'RANDOM_EVENTS=0');
      m.env = m.env.filter(([k]: [string, string]) => k !== 'RANDOM_EVENTS');
      return JSON.stringify(buildRouteManifest(m));
    }, /sets mismatch/);

    // 8. Effective settings: conflicting RANDOM_EVENTS=1 rejected
    mutateFile(manifestPath, t => {
      const m = JSON.parse(t);
      m.sets = m.sets.map((s: string) => s === 'RANDOM_EVENTS=0' ? 'RANDOM_EVENTS=1' : s);
      m.env = m.env.map(([k, v]: [string, string]) => k === 'RANDOM_EVENTS' ? [k, '1'] : [k, v]);
      return JSON.stringify(buildRouteManifest(m));
    }, /sets mismatch/);

    // 9. Effective settings: unexpected override (SIM_NPC_NEAR=96) rejected
    mutateFile(manifestPath, t => {
      const m = JSON.parse(t);
      m.sets = [...m.sets, 'SIM_NPC_NEAR=96'];
      m.env = [...m.env, ['SIM_NPC_NEAR', '96']];
      return JSON.stringify(buildRouteManifest(m));
    }, /sets mismatch/);

    // 10. Effective settings: forged/copied caseHash rejected
    mutateFile(manifestPath, t => {
      const m = JSON.parse(t);
      m.segments[0].caseHash = '0'.repeat(32);
      return JSON.stringify(buildRouteManifest(m));
    }, /case hash/);

    // 11. Effective settings: worker STAGE_GUARDS with RANDOM_EVENTS=0 rejected
    mutateFile(seg0Log, t => t.replace('IRONMAN_STAGE_GUARDS {"RANDOM_EVENTS":"1"', 'IRONMAN_STAGE_GUARDS {"RANDOM_EVENTS":"0"'), /guards|RANDOM_EVENTS/);

    // 12. Build & state: wrong tested bot SHA rejected (even when workflowSha matches artifact folder)
    mutateFile(seg0Log, t => t.replace(fx.testedSha, '9'.repeat(40)), /source/);

    // 13. Build & state: unexpected dirty tracked file in STAGE_RECEIPT rejected
    mutateFile(seg0Log, t => t.replace('"dirty":[]', '"dirty":["scripts/rogue.ts"]'), /source changes/);

    // 14. Build & state: SDK working tree digest mismatch rejected
    mutateFile(manifestPath, t => {
      const m = JSON.parse(t);
      m.vendorTreeDigest = '0'.repeat(64);
      return JSON.stringify(buildRouteManifest(m));
    }, /vendorTreeDigest mismatch/);

    // 15. Build & state: SDK pin digest mismatch rejected
    mutateFile(manifestPath, t => {
      const m = JSON.parse(t);
      m.harness['rs-sdk.pin'] = '0'.repeat(64);
      return JSON.stringify(buildRouteManifest(m));
    }, /file digest mismatch/);

    // 16. Build & state: missing loaded script in modules.json rejected
    mutateFile(seg0Mods, () => JSON.stringify(['scripts/other.ts']), /missing loaded script/);

    // 17. Build & state: wrong staged partner identity in STAGE_RECEIPT.alt rejected
    mutateFile(seg2Log, t => t.replace('"alt":"aiobfp"', '"alt":"aiobfq"'), /partner identity/);

    // 18. Build & state: mismatched endFingerprint rejected
    mutateFile(reportPath, t => t.replace(fx.report.rows[0]!.endFingerprint!, '0'.repeat(32)), /manifest row|end save/);

    // 19. Build & state: lost Iron Man eligibility on an intermediate checkpoint .sav rejected
    const cpStage = fx.groups[0]![1]!.id;
    const cpSavePath = join(fx.seedDir, 'trace', seg0Name, cpStage + '.sav');
    const cpOrigSave = readFileSync(cpSavePath);
    const cpDisqualified = encodeV10Save({
      playtime: saveClock(cpOrigSave).playtime,
      qp: 0,
      skillsXp: Array<number>(21).fill(0),
      levelPlaytime: Array<number>(21).fill(0),
      ironman: { eligible: false, reasonCode: 5 },
      relog: { relogs: 0, levelRelogs: Array<number>(21).fill(0) },
    });
    const cpDisqSha = createHash('sha256').update(cpDisqualified).digest('hex');
    const origSeg0Log = readFileSync(seg0Log, 'utf8');
    try {
      const cpOrigSha = createHash('sha256').update(cpOrigSave).digest('hex');
      writeFileSync(cpSavePath, cpDisqualified);
      writeFileSync(seg0Log, origSeg0Log.replace(cpOrigSha, cpDisqSha));
      expect(() => verifyPractice(fx.parent, fx.testedSha, fx.seed, fx.target, fx.workflowSha))
        .toThrow(/missing or lost server Iron Man status/);
    } finally {
      writeFileSync(cpSavePath, cpOrigSave);
      writeFileSync(seg0Log, origSeg0Log);
    }

    // 20. Packet evidence: missing partner stream rejected
    const seg2PartnerPkt = join(fx.seedDir, 'trace', seg2Name, 'partner-1-packets-s1.jsonl');
    const origPartnerPkt = readFileSync(seg2PartnerPkt, 'utf8');
    try {
      unlinkSync(seg2PartnerPkt);
      expect(() => verifyPractice(fx.parent, fx.testedSha, fx.seed, fx.target, fx.workflowSha)).toThrow(/partner-1 missing/);
    } finally {
      writeFileSync(seg2PartnerPkt, origPartnerPkt);
    }

    // 21. Packet evidence: opcode mismatch in engine .actions rejected
    mutateFile(join(fx.seedDir, 'trace', seg0Name, 'seg.actions'), t => t.replace('opcode=181', 'opcode=77'), /incomplete packet evidence/);

    // 22. Packet evidence: socket error in client stream rejected
    mutateFile(
      join(fx.seedDir, 'trace', seg0Name, 'packets-s1.jsonl'),
      t => t.replace('"socketErrors":0,"socketReturns":1,"writes":[[2,true]]', '"socketErrors":1,"socketReturns":0,"writes":[[2,false]]'),
      /incomplete packet evidence/,
    );

    // 23. Packet evidence: engine ordinal gap rejected
    mutateFile(join(fx.seedDir, 'trace', seg0Name, 'seg.actions'), t => t.replace('ordinal=2', 'ordinal=3'), /engine sequence gap/);

    // 24. Relog accounting: missing RLOG block on segment end save rejected
    const seg1SavPath = join(fx.seedDir, seg1Name + '.sav');
    const seg1NoRelog = encodeV10Save({
      playtime: fx.report.rows[1]!.endPlaytime!,
      qp: 0,
      skillsXp: fx.skillsXp.map((x, idx) => (idx < 11 ? x : 0)),
      levelPlaytime: fx.levelPlaytime.map((t, idx) => (idx < 11 ? t : 0)),
      ironman: { eligible: true, reasonCode: 0 },
      relog: null,
    });
    mutateBytes(seg1SavPath, seg1NoRelog, /missing server relog block/);

    // 25. Relog accounting: segment boundary relog reset (delta = 0 on segment 1 with startPlaytime > 0) rejected
    const seg1ZeroRelog = encodeV10Save({
      playtime: fx.report.rows[1]!.endPlaytime!,
      qp: 0,
      skillsXp: fx.skillsXp.map((x, idx) => (idx < 11 ? x : 0)),
      levelPlaytime: fx.levelPlaytime.map((t, idx) => (idx < 11 ? t : 0)),
      ironman: { eligible: true, reasonCode: 0 },
      relog: { relogs: 0, levelRelogs: Array<number>(21).fill(0) },
    });
    mutateBytes(seg1SavPath, seg1ZeroRelog, /relog delta 0 outside \[1, 1\]/);

    // 26. Relog accounting: skill levelRelogs restamped after reaching 99 rejected
    const seg1RestampedLevelRelogs = Array<number>(21).fill(0);
    seg1RestampedLevelRelogs[0] = 1;
    const seg1Restamped = encodeV10Save({
      playtime: fx.report.rows[1]!.endPlaytime!,
      qp: 0,
      skillsXp: fx.skillsXp.map((x, idx) => (idx < 11 ? x : 0)),
      levelPlaytime: fx.levelPlaytime.map((t, idx) => (idx < 11 ? t : 0)),
      ironman: { eligible: true, reasonCode: 0 },
      relog: { relogs: 1, levelRelogs: seg1RestampedLevelRelogs },
    });
    mutateBytes(seg1SavPath, seg1Restamped, /levelRelogs restamped after 99/);

    // 27. Relog accounting: stripping questClock.relogs on QP transition checkpoint rejected under strict qualification
    const seg2LogPath = join(fx.seedDir, seg2Name + '.log');
    mutateFile(seg2LogPath, txt => txt.split('\n').map(line => {
      if (!line.startsWith('SESSION_CHECKPOINT ') || !line.includes('"questClock":{')) return line;
      const cp = JSON.parse(line.slice('SESSION_CHECKPOINT '.length));
      delete cp.questClock.relogs;
      return 'SESSION_CHECKPOINT ' + JSON.stringify(cp);
    }).join('\n'), /missing questClock\.relogs/);

    // 28. Relog accounting: monotonic-looking zeroed levelRelogs (< prevRelogs on 99-transition stage) rejected
    const seg2SavPath = join(fx.seedDir, seg2Name + '.sav');
    const seg2UnderStamped = encodeV10Save({
      playtime: fx.report.rows[2]!.endPlaytime!,
      qp: questTarget(true, planCuts()).qp,
      skillsXp: fx.skillsXp,
      levelPlaytime: fx.levelPlaytime,
      ironman: { eligible: true, reasonCode: 0 },
      relog: { relogs: 2, levelRelogs: Array<number>(21).fill(0) },
    });
    const origSeg2Sav = readFileSync(seg2SavPath);
    const origReportText = readFileSync(reportPath, 'utf8');
    try {
      writeFileSync(seg2SavPath, seg2UnderStamped);
      const mutatedReport = JSON.parse(origReportText);
      mutatedReport.rows[2].endFingerprint = saveFingerprint(parsePracticeSave(seg2UnderStamped), saveClock(seg2UnderStamped).energy);
      writeFileSync(reportPath, JSON.stringify(mutatedReport, null, 2));
      expect(() => verifyPractice(fx.parent, fx.testedSha, fx.seed, fx.target, fx.workflowSha))
        .toThrow(/relog stamp mismatch/);
    } finally {
      writeFileSync(seg2SavPath, origSeg2Sav);
      writeFileSync(reportPath, origReportText);
    }

    // 29. Mismatched workflowSha vs target.workflowSha rejected in verifyPractice
    expect(() => verifyPractice(fx.parent, fx.testedSha, fx.seed, fx.target, '4'.repeat(40)))
      .toThrow('workflow SHA mismatch');

    // Positive control passes again once every mutation is restored.
    expect(verifyPractice(fx.parent, fx.testedSha, fx.seed, fx.target, fx.workflowSha).receipts).toBe(79);
  } finally {
    fx.cleanup();
  }
});

test('saved points may lag only behind a quest that the journal ended, and the next checkpoint must count exactly them', () => {
  const row = (stage: string, ...lines: string[]) => [`PLAN_ROW_START {"stage":"${stage}"}`, ...lines, `STAGE_STATE {"stage":"${stage}"}`];
  const journal = 'QUEST_END_BY_JOURNAL {"quest":"Black Knight\'s Fortress","tick":14406}';
  const log = [...row('plan-53', journal), ...row('plan-54', journal), ...row('plan-55')].join('\n');
  const count = (before: number, qp: number, playtime: number) => ({ before, qp, playtime, playtimeMs: playtime * LIVE_TICK_MS });
  const paid = { ...count(96, 97, 95449), earlier: [count(89, 93, 93156), count(93, 96, 94177)] };
  const points = (questClock: typeof paid | null) => [{ stage: 'plan-54', playtime: 93714 }, { stage: 'plan-55', playtime: 95564, questClock }];
  expect(() => checkLatePoints(log, points(paid), 0, 93, 96)).not.toThrow();
  // Another row's journal line, no later checkpoint, no count, or a count of other points is no proof.
  expect(() => checkLatePoints(log.replace(`plan-54"}\n${journal}`, 'plan-54"}'), points(paid), 0, 93, 96)).toThrow('no quest ended by the journal');
  expect(() => checkLatePoints(log, points(paid).slice(0, 1), 0, 93, 96)).toThrow('no later checkpoint');
  expect(() => checkLatePoints(log, points(null), 0, 93, 96)).toThrow('no later checkpoint');
  for (const [saved, logged] of [[93, 97], [92, 96], [93, 95], [89, 93]] as const) {
    expect(() => checkLatePoints(log, points(paid), 0, saved, logged)).toThrow('the next count is not');
  }
  expect(() => checkLatePoints(log, points({ ...paid, earlier: [count(93, 95, 94177), count(95, 96, 94200)] }), 0, 93, 96)).toThrow('the next count is not');
});

test('multi-relog segment brackets questPublication at transition relogs and segment-start under-stamping is rejected', () => {
  const fxMulti = buildKnownGood80StageFixture({ seg2LateRelog: true });
  try {
    const verified = verifyPractice(fxMulti.parent, fxMulti.testedSha, fxMulti.seed, fxMulti.target, fxMulti.workflowSha);
    expect(verified.logins).toBe(4);
    expect(verified.relogs).toBe(3); // 1 (seg 1) + 1 (seg 2 start) + 1 (late seg 2 relog after max QP)
    expect(verified.reconnectOrTakeoverLogins).toBe(0);
    const acc = verified.boards.relogAccounting!;
    // QP closed at relog 2; relog 3 happened afterwards in the same segment so QP publication relogs MUST stay 2 and playtime is bracketed (never segment-end clock!).
    expect(acc.questTransition!.relogs).toBe(2);
    expect(acc.questPublication.relogs).toBe(2);
    expect(acc.questPublication.playtime).toBeNull();
    expect(acc.questPublication.playtimeRange[0]).toBeGreaterThanOrEqual(acc.questTransition!.playtime);
    expect(acc.questPublication.playtimeRange[0]).toBe(acc.questTransition!.playtime);
    expect(acc.questPublication.playtimeRange[1]).toBe(verified.clock);
    expect(acc.questPublication.playtimeRange[0]).toBeLessThan(verified.clock);
    expect(acc.questPublication.charged).toBeNull();
    expect(acc.questPublication.chargedRange).toEqual([
      acc.questPublication.playtimeRange[0] + 2 * RELOG_PENALTY_TICKS,
      acc.questPublication.playtimeRange[1] + 2 * RELOG_PENALTY_TICKS,
    ]);
  } finally {
    fxMulti.cleanup();
  }

  const fxSeg1 = buildKnownGood80StageFixture({ seg1Skill99: true });
  try {
    // Positive control: skill 11 reaches 99 in segment 1 stage 0 with levelRelogs=1 (>= startRelogs=1).
    expect(verifyPractice(fxSeg1.parent, fxSeg1.testedSha, fxSeg1.seed, fxSeg1.target, fxSeg1.workflowSha).receipts).toBe(79);
    // Corrupt skill 11's levelRelogs to 0 (prevSegRelogs) in BOTH seg1 and seg2 saves (and re-sign fingerprints) so only segment-start under-stamping catches it.
    const seg1Path = join(fxSeg1.seedDir, '01-' + fxSeg1.segments[1]!.id + '.sav');
    const seg2Path = join(fxSeg1.seedDir, '02-' + fxSeg1.segments[2]!.id + '.sav');
    const reportPath = join(fxSeg1.seedDir, 'report.json');
    const skill11Idx = publicBoards.categoriesAfterOverall.map((n, idx) => (n ? idx : -1)).filter(i => i >= 0)[11]!;
    const tagBuf = Buffer.alloc(4);
    tagBuf.writeUInt32BE(RELOG_SAVE_TAG, 0);
    const rewriteSkill11Relog = (file: string) => {
      const raw = readFileSync(file);
      const body = Buffer.from(raw.subarray(0, raw.length - 4));
      const tagOff = body.indexOf(tagBuf);
      expect(tagOff).toBeGreaterThan(0);
      body.writeInt32BE(0, tagOff + 8 + skill11Idx * 4);
      const crc = Buffer.alloc(4);
      crc.writeUInt32BE(Bun.hash.crc32(body) >>> 0, 0);
      const out = Buffer.concat([body, crc]);
      writeFileSync(file, out);
      return saveFingerprint(parsePracticeSave(out), saveClock(out).energy);
    };
    const fp1 = rewriteSkill11Relog(seg1Path);
    const fp2 = rewriteSkill11Relog(seg2Path);
    // Update seg2 checkpoint saves' skill11 levelRelogs too so frozen99 does not trip first!
    const seg2TraceDir = join(fxSeg1.seedDir, 'trace', '02-' + fxSeg1.segments[2]!.id);
    const seg2LogPath = join(fxSeg1.seedDir, '02-' + fxSeg1.segments[2]!.id + '.log');
    const newLogLines = readFileSync(seg2LogPath, 'utf8').split('\n').map(line => {
      if (!line.startsWith('SESSION_CHECKPOINT ')) return line;
      const cp = JSON.parse(line.slice('SESSION_CHECKPOINT '.length));
      if (!cp.sha256) return line;
      const cpSav = join(seg2TraceDir, cp.stage + '.sav');
      rewriteSkill11Relog(cpSav);
      cp.sha256 = createHash('sha256').update(readFileSync(cpSav)).digest('hex');
      return 'SESSION_CHECKPOINT ' + JSON.stringify(cp);
    });
    writeFileSync(seg2LogPath, newLogLines.join('\n'));
    const report = JSON.parse(readFileSync(reportPath, 'utf8'));
    report.rows[1].endFingerprint = fp1;
    report.rows[2].startFingerprint = fp1;
    report.rows[2].endFingerprint = fp2;
    writeFileSync(reportPath, JSON.stringify(report, null, 2));
    expect(() => verifyPractice(fxSeg1.parent, fxSeg1.testedSha, fxSeg1.seed, fxSeg1.target, fxSeg1.workflowSha))
      .toThrow(/relog stamp mismatch/);
  } finally {
    fxSeg1.cleanup();
  }
});

test('named-account 79-stage MoreHaggis qualification fixture passes verifyPractice + auditFrames and rejects account/env/hash/stage mutations', () => {
  const fx = buildKnownGood80StageFixture({ planAccount: 'MoreHaggis' });
  const mutateFile = (file: string, edit: (orig: string) => string, pattern: RegExp | string) => {
    const orig = readFileSync(file, 'utf8');
    try {
      writeFileSync(file, edit(orig));
      expect(() => verifyPractice(fx.parent, fx.testedSha, fx.seed, fx.target, fx.workflowSha)).toThrow(pattern);
    } finally {
      writeFileSync(file, orig);
    }
  };
  try {
    const expectedStages = ['start', ...loadIronmanAccountOrder('MoreHaggis')!].map((row, i) => stageIdFor(i, row));
    expect(expectedStages).toHaveLength(79);
    const verified = verifyPractice(fx.parent, fx.testedSha, fx.seed, fx.target, fx.workflowSha);
    expect(verified.receipts).toBe(79);
    expect(verified.stages).toEqual(expectedStages);
    expect(verified.packetAudit).toBe('verified');
    expect(auditFrames(fx.seedDir, { strict: true }).every(g => g.sessions.every(s => s.complete))).toBe(true);

    // Manifest & caseHash env parity: route-chain.ts isHashableEnvKey includes IRONMAN_PLAN_ACCOUNT and produces distinct caseHash values across accounts.
    expect(isHashableEnvKey('IRONMAN_PLAN_ACCOUNT')).toBe(true);
    const mhProfile = proofSettings({ account: 'MoreHaggis' });
    const hiProfile = proofSettings({ account: 'HaggisIron' });
    const setKeys = mhProfile.sets.map(kv => kv.split('=')[0]!);
    const filteredEnv = Object.entries({ ...mhProfile.caseEnvironment, GITHUB_RUN_ID: '12345' })
      .filter((e): e is [string, string] => e[1] !== undefined && isHashableEnvKey(e[0], setKeys))
      .sort(([a], [b]) => a.localeCompare(b));
    expect(filteredEnv).toEqual(fx.manifest.env);
    const dummyCase = {
      key: 'extra:route:ironman-plan-stages:00-start',
      script: 'scripts/ironman-live-run/run-module.ts',
      scriptArgs: ['--row', 'start'],
      preset: 'fresh_lumbridge',
      pass: () => true,
      timeoutMs: 600_000,
    };
    const hashCtx = (env: Record<string, string | undefined>) => ({
      seed: 7, runs: 1, timeout: 600_000, env, setKeys: [], presets: { fresh_lumbridge: {} }, sharedJobFiles: {},
    });
    const hMh = caseHashPrefix(dummyCase, hashCtx(mhProfile.caseEnvironment), 'h', 's').digest('hex');
    const hHi = caseHashPrefix(dummyCase, hashCtx(hiProfile.caseEnvironment), 'h', 's').digest('hex');
    const { IRONMAN_PLAN_ACCOUNT: _, ...noAcctEnv } = mhProfile.caseEnvironment;
    const hNone = caseHashPrefix(dummyCase, hashCtx(noAcctEnv), 'h', 's').digest('hex');
    expect(hMh).not.toBe(hHi);
    expect(hMh).not.toBe(hNone);

    const manifestPath = join(fx.seedDir, ROUTE_MANIFEST_FILE);
    const seg0Name = '00-' + fx.segments[0]!.id;

    // 1. Wrong account in manifest.env rejected
    mutateFile(manifestPath, t => {
      const m = JSON.parse(t);
      m.env = m.env.map(([k, v]: [string, string]) => k === 'IRONMAN_PLAN_ACCOUNT' ? [k, 'HaggisIron'] : [k, v]);
      return JSON.stringify(buildRouteManifest(m));
    }, /env mismatch/);

    // 2. Dropping IRONMAN_PLAN_ACCOUNT from manifest.env rejected
    mutateFile(manifestPath, t => {
      const m = JSON.parse(t);
      m.env = m.env.filter(([k]: [string, string]) => k !== 'IRONMAN_PLAN_ACCOUNT');
      return JSON.stringify(buildRouteManifest(m));
    }, /env mismatch/);

    // 3. Injecting IRONMAN_PUBLIC_PLAN alongside IRONMAN_PLAN_ACCOUNT rejected
    mutateFile(manifestPath, t => {
      const m = JSON.parse(t);
      m.env = [...m.env, ['IRONMAN_PUBLIC_PLAN', '{"order":[]}']];
      return JSON.stringify(buildRouteManifest(m));
    }, /env mismatch/);

    // 4. Omitting RANDOM_EVENTS=0 rejected
    mutateFile(manifestPath, t => {
      const m = JSON.parse(t);
      m.sets = m.sets.filter((s: string) => s !== 'RANDOM_EVENTS=0');
      m.env = m.env.filter(([k]: [string, string]) => k !== 'RANDOM_EVENTS');
      return JSON.stringify(buildRouteManifest(m));
    }, /sets mismatch/);

    // 5. Flipping IRONMAN_ELIGIBLE=0 rejected
    mutateFile(manifestPath, t => {
      const m = JSON.parse(t);
      m.sets = m.sets.map((s: string) => s === 'IRONMAN_ELIGIBLE=1' ? 'IRONMAN_ELIGIBLE=0' : s);
      m.env = m.env.map(([k, v]: [string, string]) => k === 'IRONMAN_ELIGIBLE' ? [k, '0'] : [k, v]);
      return JSON.stringify(buildRouteManifest(m));
    }, /sets mismatch/);

    // 6. Forged caseHash rejected
    mutateFile(manifestPath, t => {
      const m = JSON.parse(t);
      m.segments[0].caseHash = '0'.repeat(32);
      return JSON.stringify(buildRouteManifest(m));
    }, /case hash/);

    // 7. Incomplete packet evidence rejected
    mutateFile(join(fx.seedDir, 'trace', seg0Name, 'seg.actions'), t => t.replace('opcode=181', 'opcode=77'), /incomplete packet evidence/);

    // 8. 77-stage order (dropping slayer-99 and qp-fenkenstrain) rejected
    const truncated = loadIronmanAccountOrder('MoreHaggis')!.filter(r => r !== 'slayer-99' && r !== 'qp-fenkenstrain');
    expect(truncated).toHaveLength(76);
    expect(() => checkPublicRoute(truncated, [], [])).toThrow(/incomplete public order/);

    // 9. Switching ambient IRONMAN_PLAN_ACCOUNT to HaggisIron while auditing MoreHaggis artifacts rejected
    process.env.IRONMAN_PLAN_ACCOUNT = 'HaggisIron';
    expect(() => verifyPractice(fx.parent, fx.testedSha, fx.seed, fx.target, fx.workflowSha))
      .toThrow(/differ from planner|segment order mismatch|rows length mismatch|signature|STAGE_RECEIPT/);
    process.env.IRONMAN_PLAN_ACCOUNT = 'MoreHaggis';

    // Positive control passes again after restoring all mutations.
    expect(verifyPractice(fx.parent, fx.testedSha, fx.seed, fx.target, fx.workflowSha).receipts).toBe(79);
  } finally {
    fx.cleanup();
  }
});

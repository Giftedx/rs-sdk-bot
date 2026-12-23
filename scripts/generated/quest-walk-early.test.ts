import { expect, test } from 'bun:test';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

// The quest walk (quest-lib.ts walk) walks its corridor while a slow plan searches (core/src/walk/early-walk.ts). The
// modules are mocked in a child process, so the mocks do not reach other test files.
test('a quest walk walks its corridor while a slow plan searches; a travel plan near the start takes over; underground waits', () => {
 // Live IronKilt plan-57 stood 2,000 ms twice for plans it then skipped (QUEST_WALK_MULTIMODAL_SKIP after
 // WALK_PLAN_SLOW "live wait limit"); IronKilt and HaggisIron logs hold 37 such waits, 79.2 s, all then skipped.
 const root = resolve(import.meta.dir, '../..');
 const bot = pathToFileURL(resolve(root, 'packages/core/src/bot.ts')).href;
 const walk = pathToFileURL(resolve(root, 'packages/core/src/walk.ts')).href;
 const travel = pathToFileURL(resolve(root, 'packages/workers/src/quest/sweep-travel.ts')).href;
 const library = pathToFileURL(resolve(root, 'scripts/generated/quest-lib.ts')).href;
 const code = `import { mock } from 'bun:test';
 import assert from 'node:assert/strict';
 const botUrl = ${JSON.stringify(bot)}, walkUrl = ${JSON.stringify(walk)}, travelUrl = ${JSON.stringify(travel)}, libraryUrl = ${JSON.stringify(library)};
 const [actualBot, actualWalk, actualTravel] = await Promise.all([import(botUrl), import(walkUrl), import(travelUrl)]);
 let tick = 0;
 const callbacks = new Set();
 const step = () => { tick++; for (const cb of callbacks) cb(); };
 let player = { lifeId: 1, respawnCount: 0, worldX: 3109, worldZ: 3167, level: 0 };
 let planMs = 0, planUntil = null, planTravel = false, planCost = 40, stepMs = 2, stride = 1, planDone = 0, blocked = false, routeBlocked = false;
 const walkFarTargets = [], walkFarFromX = [], walkStarts = [];
 const logs = [];
 const log = console.log;
 console.log = (...a) => { logs.push(a.join(' ')); };
 mock.module(botUrl, () => ({ ...actualBot, getWorld: async () => ({}) }));
 mock.module(travelUrl, () => ({
  ...actualTravel,
  sweepPlan: async (_w, from, to) => {
   if (planUntil) {
    while (!planUntil()) await new Promise(r => setTimeout(r, 5));
   } else {
    await new Promise(r => setTimeout(r, planMs));
   }
   planDone = performance.now();
   return { cost: planCost, legs: planTravel ? [{ kind: 'travel', at: null, to, travel: { kind: 'teleport', name: 'Test Teleport' } }] : [{ kind: 'walk', to }] };
  },
  walkFar: async (_s, _w, to) => { if (routeBlocked) { walkFarTargets.push(to); return { ok: false, reason: 'no route' }; } walkFarTargets.push(to); walkFarFromX.push(player.worldX); player = { ...player, worldX: to.x, worldZ: to.z, level: 0 }; return { ok: true }; },
 }));
 mock.module(walkUrl, () => ({
  ...actualWalk,
  EARLY_WALK_GRACE_MS: 80,
  sessionWalker: async () => ({}),
  walkPath: async (_w, points, opts = {}) => {
   walkStarts.push(performance.now());
   if (blocked) return { ok: false, detail: 'blocked', next: 0, ticks: 1 };
   const goal = points[points.length - 1];
   let ticks = 0;
   while (Math.max(Math.abs(player.worldX - goal.x), Math.abs(player.worldZ - goal.z)) > (goal.tol ?? 0)) {
    if (opts.signal?.aborted) return { ok: false, detail: 'stopped', next: 0, ticks };
    const dx = goal.x - player.worldX, dz = goal.z - player.worldZ;
    player = { ...player, worldX: player.worldX + Math.sign(dx) * Math.min(stride, Math.abs(dx)), worldZ: player.worldZ + Math.sign(dz) * Math.min(stride, Math.abs(dz)) };
    ticks++;
    await new Promise(r => setTimeout(r, stepMs));
   }
   return { ok: true, next: points.length, ticks };
  },
 }));
 const { openQuest } = await import(libraryUrl);
 const session = {
  name: 'EarlyWalkTestBot',
  tick: () => tick,
  ended: new Promise(() => {}),
  onTick: cb => { callbacks.add(cb); return () => callbacks.delete(cb); },
  sdk: {
   getState: () => ({ player, inventory: [], skills: [{ name: 'Hitpoints', level: 10, baseLevel: 10, experience: 1154 }], nearbyNpcs: [], nearbyLocs: [], recentDialogs: [], gameMessages: [] }),
   getInventory: () => [],
   getEquipment: () => [],
   getDialog: () => ({ isOpen: false }),
   getSkill: () => ({ level: 10, baseLevel: 10 }),
   getSkillXp: () => 0,
  },
  direct: async () => ({ success: true }),
 };
 const timer = setInterval(step, 1);
 const reset = (x, z) => { player = { ...player, worldX: x, worldZ: z, level: 0 }; walkFarTargets.length = 0; walkFarFromX.length = 0; walkStarts.length = 0; logs.length = 0; planDone = 0; planUntil = null; blocked = false; planCost = 40; stride = 1; };
 try {
  const q = await openQuest({ session, burst: false, lumbridgeOk: true, cap: 1_000_000 });
  // A: a slow plan with no travel leg. The corridor starts after the grace, before the plan comes, and arrives.
  reset(3109, 3167); planMs = 800; planTravel = false; stepMs = 2; stride = 5;
  await q.walk('to goal', [{ x: 3179, z: 3167, tol: 2 }]);
  assert.ok(walkStarts.length > 0 && walkStarts[0] < (planDone || Infinity), 'walked before the plan came');
  assert.ok(logs.some(l => l.startsWith('QUEST_WALK_EARLY ')), logs.join(' | '));
  assert.ok(logs.some(l => l.startsWith('QUEST_WALK_EARLY_END ') && l.includes('"ok":true')), logs.join(' | '));
  assert.ok(!logs.some(l => l.startsWith('QUEST_WALK_MULTIMODAL_SKIP ')), logs.join(' | '));
  assert.deepEqual(walkFarTargets, []);
  // B: a slow plan with a travel leg, while a slow corridor walk is still near the start: the plan takes over.
  reset(3109, 3167); planUntil = () => walkStarts.length > 0 && player.worldX > 3109; planTravel = true; stepMs = 40;
  await q.walk('to far goal', [{ x: 3179, z: 3167, tol: 2 }]);
  assert.deepEqual(walkFarTargets, [{ x: 3179, z: 3167, level: 0 }], logs.join(' | '));
  assert.ok(logs.some(l => l.startsWith('QUEST_WALK_MULTIMODAL ') && l.includes('"spliced":true')), logs.join(' | '));
  assert.ok(walkFarFromX[0] <= 3109 + 10, 'the corridor stopped near the start: ' + walkFarFromX[0]);
  // E: a travel plan that comes when the corridor walk is past SPLICE_NEAR_TILES still takes over while it costs less
  // than the straight line left. Live-like: a 2.5 s plan to a goal 816 tiles away walked all of it on foot.
  reset(3109, 3167); planUntil = () => player.worldX > 3109 + 80; planTravel = true; stepMs = 2; stride = 25;
  await q.walk('to very far goal', [{ x: 7109, z: 3167, tol: 2 }]);
  assert.deepEqual(walkFarTargets, [{ x: 7109, z: 3167, level: 0 }], logs.join(' | '));
  assert.ok(walkFarFromX[0] > 3109 + 64 && walkFarFromX[0] < 7109 - 1000, 'spliced far from the start: ' + walkFarFromX[0]);
  // F: far from the start, a travel plan that costs more than the straight line left does not stop the walk.
  reset(3109, 3167); planUntil = () => player.worldX > 3109 + 80; planTravel = true; planCost = 1500; stepMs = 2; stride = 25;
  await q.walk('to far goal on foot', [{ x: 3909, z: 3167, tol: 2 }]);
  assert.deepEqual(walkFarTargets, [], logs.join(' | '));
  assert.equal(player.worldX, 3909);
  // C: an underground start waits for the plan: the corridor walk cannot climb out.
  reset(3109, 9567); planMs = 150; planTravel = false; stepMs = 2;
  await q.walk('out of the dungeon', [{ x: 3179, z: 3167, tol: 2 }]);
  assert.ok(!logs.some(l => l.startsWith('QUEST_WALK_EARLY')), logs.join(' | '));
  assert.deepEqual(walkFarTargets, [{ x: 3179, z: 3167, level: 0 }], logs.join(' | '));
  await q.dispose();
  // D: a corridor walk that fails while the plan searches, with no route either, fails the walk once: it is not walked again.
  const q2 = await openQuest({ session, burst: false, lumbridgeOk: true, cap: 1_000_000, keepAlive: true });
  reset(3109, 3167); planMs = 800; planTravel = false; stepMs = 2;
  // A short walk first: the first walk of a quest may route to its corridor start once (restartStart).
  await q2.walk('first', [{ x: 3112, z: 3167, tol: 1 }]);
  reset(3109, 3167); planMs = 800; blocked = true; routeBlocked = true;
  await assert.rejects(q2.walk('to blocked goal', [{ x: 3179, z: 3167, tol: 2 }]), /walk to blocked goal/);
  // walkQuestCorridor's 3 tries, once: a second corridor walk would make 6.
  assert.equal(walkStarts.length, 3, logs.join(' | '));
  assert.ok(logs.some(l => l.startsWith('QUEST_WALK_EARLY_END ') && l.includes('"ok":false')), logs.join(' | '));
  assert.equal(walkFarTargets.length, 1, logs.join(' | '));
  // G: the same stuck walk in the middle of a run, with a route: the router brings it to the goal.
  reset(3109, 3167); planMs = 800; blocked = true; routeBlocked = false;
  await q2.walk('to blocked goal by route', [{ x: 3179, z: 3167, tol: 2 }]);
  assert.deepEqual(walkFarTargets, [{ x: 3179, z: 3167, level: 0 }], logs.join(' | '));
  assert.equal(player.worldX, 3179);
  log('QUEST_EARLY_WALK_VERIFIED');
 } finally {
  console.log = log;
  clearInterval(timer);
 }
 process.exit(0);`;
 const result = Bun.spawnSync(['bun', '-e', code], { cwd: root, env: { ...process.env, Q_BURST: '0' }, stdout: 'pipe', stderr: 'pipe', timeout: 30000, windowsHide: true });
 if (result.exitCode !== 0) throw Error(result.stderr.toString() || result.stdout.toString());
 expect(result.stdout.toString()).toContain('QUEST_EARLY_WALK_VERIFIED');
}, 40_000);

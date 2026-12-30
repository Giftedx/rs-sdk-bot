// Fresh-account 1-to-99 Prayer specialist using Draynor Bank dragon-bone runners and 2t-per-bone Lumbridge burying.
import type { Session } from '../packages/core/src/inprocess';
import {
 assertCatalogItems,
 burstTradeHost,
 countItem,
 createClaimGate,
 dropItemsFast,
 type ClaimGate,
 fastTradeExternalReceive,
 goalXp,
 ITEM_IDS,
 logPhase,
 LUMBRIDGE_COURTYARD,
 navigateWorld,
 nearTile,
 parseExternalSuppliers,
 parseSpecialistArgs,
 playerPos,
 restockAtBank,
 skipTutorialFast,
 skillLevel,
 skillXp,
 waitTicks,
 waitUntil,
 withSingleSpecialist,
 withSpecialistFleet,
 type SupplyEntry,
} from './fast-skills-lib';

export const DRAYNOR_BANK = { x: 3092, z: 3243, level: 0 } as const;
export const LUMBRIDGE_STAND = { x: 3222, z: 3223, level: 0 } as const;
export const PRAYER_BONES_NEEDED = 555;
export const PRAYER_RUNNER_COUNT = 8;

export const PRAYER_SUPPLY_BILL: readonly SupplyEntry[] = [
 { itemId: ITEM_IDS.dragon_bones, item: 'Dragon bones', count: PRAYER_BONES_NEEDED },
];

type RunnerState = {
 session: Session;
 claimed: boolean;
 ready: boolean;
 gate: ClaimGate;
};

async function restockBonesAtDraynor(
 runner: RunnerState,
 done: () => boolean,
 deadline: number,
 signal: AbortSignal,
): Promise<void> {
 const s = runner.session;
 const keep = new Set<number>();
 while (!done() && !signal.aborted && s.tick() < deadline) {
  if (runner.claimed) {
   await runner.gate.wait();
   continue;
  }
  const held = countItem(s.sdk.getInventory(), ITEM_IDS.dragon_bones);
  if (held >= 28 && nearTile(s, LUMBRIDGE_STAND.x, LUMBRIDGE_STAND.z, 0)) {
   runner.ready = true;
   await runner.gate.wait();
   continue;
  }
  runner.ready = false;
  if (held < 28) {
   const got = await restockAtBank(s, DRAYNOR_BANK, ITEM_IDS.dragon_bones, 28, keep, done, deadline, signal);
   if (!got) {
    if (done() || signal.aborted) break;
    await waitTicks(s, 1);
    continue;
   }
  }
  if (!done() && !signal.aborted && countItem(s.sdk.getInventory(), ITEM_IDS.dragon_bones) > 0) {
   await navigateWorld(s, LUMBRIDGE_STAND.x, LUMBRIDGE_STAND.z, 0, Math.max(10, deadline - s.tick()), signal);
   if (!nearTile(s, LUMBRIDGE_STAND.x, LUMBRIDGE_STAND.z, 0) && !done() && !signal.aborted) {
    await s.direct({ type: 'walkTo', x: LUMBRIDGE_STAND.x, z: LUMBRIDGE_STAND.z, running: true, reason: 'SDK' });
   }
   runner.ready = nearTile(s, LUMBRIDGE_STAND.x, LUMBRIDGE_STAND.z, 0);
  }
  if (done() || signal.aborted) break;
  if (runner.ready || runner.claimed) await runner.gate.wait();
  else await waitTicks(s, 1);
 }
}

/** The ticks from one bury click to the next that the server accepts. */
const BURY_TICKS = 2;

export async function buryAllBones(spec: Session, target: number, deadline: number): Promise<void> {
 while (spec.tick() < deadline) {
  if (skillLevel(spec, 'Prayer') >= target) return;
  const bones = spec.sdk.getInventory().filter(i => i.id === ITEM_IDS.dragon_bones);
  if (!bones.length) return;
  const beforeCount = bones.length;
  // OPHELD1 synchronously clears level-up dialogs via clearPendingAction(). bury_bone.rs2 runs p_delay(0), so the server
  // takes the next bone BURY_TICKS after this click. The pack can show this bury 1 or 2 ticks after the click, so the pace
  // counts from the click and not from the sight of the bury.
  const sentAt = spec.tick();
  await spec.direct({ type: 'useInventoryItem', slot: bones[0]!.slot, optionIndex: 1, reason: 'SDK' });
  await waitUntil(
   spec,
   () => spec.sdk.getInventory().filter(i => i.id === ITEM_IDS.dragon_bones).length < beforeCount || spec.tick() >= deadline,
   { timeoutTicks: 3 },
  );
  const early = sentAt + BURY_TICKS - spec.tick();
  if (early > 0 && spec.sdk.getInventory().some(i => i.id === ITEM_IDS.dragon_bones) && skillLevel(spec, 'Prayer') < target) {
   await waitTicks(spec, early);
  }
 }
 throw Error('prayer burying exceeded cap');
}

export async function runPrayerSpecialist(
 spec: Session,
 helpers: readonly Session[],
 opts: { cap: number; target?: number },
): Promise<{ ok: boolean; detail: string; ticks: number; level: number; xp: number }> {
 assertCatalogItems(PRAYER_SUPPLY_BILL);
 if (helpers.length < 1) throw Error('prayer specialist requires at least 1 helper');
 const target = opts.target ?? 99;
 const start = spec.tick();
 const deadline = start + opts.cap;
 let done = false;
 const ac = new AbortController();

 const runners: RunnerState[] = helpers.map(session => ({
  session,
  claimed: false,
  ready: countItem(session.sdk.getInventory(), ITEM_IDS.dragon_bones) >= 28 && nearTile(session, LUMBRIDGE_COURTYARD.x, LUMBRIDGE_COURTYARD.z, 3),
  gate: createClaimGate(),
 }));
 const tasks = runners.map(r => restockBonesAtDraynor(r, () => done, deadline, ac.signal));

 try {
  await skipTutorialFast(spec, deadline);
  await dropItemsFast(spec, new Set(), deadline);
  logPhase(spec, start, 'prayer_ready');

  while (skillLevel(spec, 'Prayer') < target && spec.tick() < deadline) {
   if (countItem(spec.sdk.getInventory(), ITEM_IDS.dragon_bones) === 0) {
    let next = runners.find(r => r.ready && !r.claimed && countItem(r.session.sdk.getInventory(), ITEM_IDS.dragon_bones) > 0);
    while (!next && spec.tick() < deadline) {
     await waitTicks(spec, 1);
     next = runners.find(r => r.ready && !r.claimed && countItem(r.session.sdk.getInventory(), ITEM_IDS.dragon_bones) > 0);
    }
    if (!next) throw Error('prayer runners exhausted before target');
    next.claimed = true;
    next.ready = false;
    try {
     await burstTradeHost(spec, next.session, {
      giveIds: [ITEM_IDS.dragon_bones],
      deadlineTick: deadline,
     });
    } finally {
     next.claimed = false;
     next.gate.release();
    }
   }
   await buryAllBones(spec, target, deadline);
  }

  const level = skillLevel(spec, 'Prayer');
  const xp = skillXp(spec, 'Prayer');
  const pos = playerPos(spec);
  const ok = level >= target && xp >= (target === 99 ? goalXp() : 0);
  const ticks = spec.tick() - start;
  return {
   ok,
   detail: `skill=prayer level=${level} xp=${xp} ticks=${ticks} at=${pos?.worldX},${pos?.worldZ}`,
   ticks,
   level,
   xp,
  };
 } finally {
  done = true;
  ac.abort();
  for (const r of runners) r.gate.release();
  await Promise.allSettled(tasks);
 }
}

export async function runPrayerExternal(
 spec: Session,
 supplierNames: readonly string[],
 opts: { cap: number; target?: number },
): Promise<{ ok: boolean; detail: string; ticks: number; level: number; xp: number }> {
 assertCatalogItems(PRAYER_SUPPLY_BILL);
 if (!supplierNames.length) throw Error('prayer external mode requires at least 1 supplier');
 const target = opts.target ?? 99;
 const start = spec.tick();
 const deadline = start + opts.cap;
 await skipTutorialFast(spec, deadline);
 await dropItemsFast(spec, new Set(), deadline);
 if (!nearTile(spec, LUMBRIDGE_COURTYARD.x, LUMBRIDGE_COURTYARD.z, 2)) {
  await navigateWorld(spec, LUMBRIDGE_COURTYARD.x, LUMBRIDGE_COURTYARD.z, 0, Math.max(10, deadline - spec.tick()));
 }
 logPhase(spec, start, 'prayer_ready');

 const cooldowns = new Map<string, number>();
 const lastTradedTick = new Map<string, number>();
 while (skillLevel(spec, 'Prayer') < target && spec.tick() < deadline) {
  if (countItem(spec.sdk.getInventory(), ITEM_IDS.dragon_bones) === 0) {
   await fastTradeExternalReceive(spec, supplierNames, {
    acceptOffer: offer =>
     offer.some(o => o.id === ITEM_IDS.dragon_bones) &&
     offer.every(o => o.id === ITEM_IDS.dragon_bones),
    deadlineTick: deadline,
    maxDistance: 4,
    cooldownTicks: 40,
    cooldowns,
    lastTradedTick,
    canStand: p =>
     Math.max(Math.abs((p.worldX ?? p.x) - LUMBRIDGE_COURTYARD.x), Math.abs((p.worldZ ?? p.z) - LUMBRIDGE_COURTYARD.z)) <= 3,
   });
  }
  await buryAllBones(spec, target, deadline);
 }

 const level = skillLevel(spec, 'Prayer');
 const xp = skillXp(spec, 'Prayer');
 const pos = playerPos(spec);
 const ok = level >= target && xp >= (target === 99 ? goalXp() : 0);
 const ticks = spec.tick() - start;
 return {
  ok,
  detail: `skill=prayer level=${level} xp=${xp} ticks=${ticks} at=${pos?.worldX},${pos?.worldZ}`,
  ticks,
  level,
  xp,
 };
}

if (import.meta.main) {
 const cfg = parseSpecialistArgs(process.argv.slice(2), process.env, {
  cap: 1350,
  target: 99,
  defaultHelpers: PRAYER_RUNNER_COUNT,
 });
 const externalSuppliers = parseExternalSuppliers(cfg.env);
 if (externalSuppliers.length > 0) {
  await withSingleSpecialist(cfg.account, spec =>
   runPrayerExternal(spec, externalSuppliers, { cap: cfg.cap, target: cfg.target }),
  );
 } else {
  await withSpecialistFleet(cfg.account, cfg.helpers, (spec, helpers) =>
   runPrayerSpecialist(spec, helpers, { cap: cfg.cap, target: cfg.target }),
  );
 }
}

// Fresh-account 1-to-99 Runecraft specialist: Body altar runners (default) and --nature (Tele-other Falador -> Air -> Karamja Nature altar).
import { depositBatchFast, ensureBankOpen, withdrawBatchFast } from '../packages/core/src/bank-trip';
import type { Session } from '../packages/core/src/inprocess';
import { componentId } from '../packages/core/src/logout';
import { sessionWalker, walkPath } from '../packages/core/src/walk';
import {
 CRAFT_ORDER_PROBE_TICKS,
 craftOrderFromMessages,
 type CraftOrder,
 AIR_PACK_SIZE,
 AIR_STARTER_ESSENCE,
 EMPTY_CRAFT_CYCLE_MEMORY,
 ess,
 NATURE_AIR_HELPER_COUNT,
 NATURE_DEFAULT_HELPERS,
 NATURE_FEEDER_COUNT,
 NATURE_FEEDER_PACK_SIZE,
 NATURE_FIXED_HELPERS,
 NATURE_PACK_SIZE,
 NATURE_STANDING_HELPER_COUNT,
 parseNatureRunecraftFlags,
 planNatureRunecraft,
 craftHelperPackets,
 stepCraftCycle,
 type CraftAccountState,
 type CraftCycleMemory,
 type CraftCycleOutput,
 type CraftHelperState,
 type CraftPacket,
 type CraftTradeState,
 type NaturePlan,
} from '../packages/workers/src/runecraft/carrier-trade';
import {
 assertCatalogItems,
 burstTradeHost,
 countItem,
 createClaimGate,
 dropItemsFast,
 type ClaimGate,
 fastTradeExternalReceive,
 findLocBy,
 findNpcBy,
 goalXp,
 GLORY_IDS,
 ITEM_IDS,
 logPhase,
 navigateWorld,
 nearTile,
 parseExternalSuppliers,
 parseSpecialistArgs,
 playerPos,
 rubJewelryTeleport,
 runTo,
 skipTutorialFast,
 skillLevel,
 skillXp,
 waitCraftDelay,
 waitTicks,
 waitUntil,
 withSingleSpecialist,
 withSpecialistFleet,
 type SupplyEntry,
} from './fast-skills-lib';
import { skipTutorialFast as skipTutorialGatheringFast } from './gathering-specialist-lib';
import { relogWait } from '../packages/workers/src/quest/prep-utils';

// Walkable exit_coord tiles adjacent to Air (2452), Body (2457), and Nature (2460) Mysterious Ruins.
export const AIR_RUINS = { x: 2983, z: 3288, level: 0 } as const;
/** North side of the Air ruins: 106 tiles from the Falador Tele-other landing, 148 by way of the road east of the city. */
export const AIR_RUINS_NORTH = { x: 2985, z: 3294, level: 0 } as const;
export const BODY_RUINS = { x: 3050, z: 3442, level: 0 } as const;
export const NATURE_RUINS = { x: 2865, z: 3022, level: 0 } as const;
export const EDGEVILLE_BANK = { x: 3094, z: 3491, level: 0 } as const;
export const FALADOR_EAST_BANK = { x: 3013, z: 3355, level: 0 } as const;
export const FALADOR_TELEOTHER_LANDING = { x: 2965, z: 3378, level: 0 } as const;
export const KARAMJA_GLORY_LANDING = { x: 2918, z: 3176, level: 0 } as const;
export const KARAMJA_MEMBERS_GATE = { leftId: 1596, rightId: 1597, x: 2816, z: 3182, standX: 2817, standZ: 3182, level: 0 } as const;
export const JIMINUA_SHOP = { x: 2767, z: 3122, level: 0 } as const;
export const AIR_ALTAR_CRAFTER = { x: 2843, z: 4832, level: 0 } as const;
export const AIR_ALTAR_STAND = { x: 2843, z: 4831, level: 0 } as const;
export const BODY_ALTAR_CRAFTER = { x: 2523, z: 4832, level: 0 } as const;
export const BODY_ALTAR_STAND = { x: 2523, z: 4833, level: 0 } as const;
// Nature altar (loc 2486, 3x3 at 2399..2401, 4840..4842): crafter touches south face; helpers stand 1 tile south.
export const NATURE_ALTAR_CRAFTER = { x: 2400, z: 4839, level: 0 } as const;
export const NATURE_ALTAR_STAND = { x: 2400, z: 4838, level: 0 } as const;
// Four walkable tiles in distinct 8x8 zones around Nature altar so unrevealed drops stay below Zone.OBJS (129).
export const NATURE_DROP_TILES = [
 { x: 2400, z: 4838, level: 0 },
 { x: 2399, z: 4838, level: 0 },
 { x: 2402, z: 4840, level: 0 },
 { x: 2398, z: 4841, level: 0 },
] as const;
export const LAW_ALTAR_CRAFTER = { x: 2464, z: 4830, level: 0 } as const;
export const LAW_ALTAR_STAND = { x: 2464, z: 4831, level: 0 } as const;
export const MEMBERS_RC_ALTARS = {
    body: { altarId: 2483, ruinsId: 2457, talismanId: ITEM_IDS.body_talisman, crafter: BODY_ALTAR_CRAFTER, stand: BODY_ALTAR_STAND },
    nature: { altarId: 2486, ruinsId: 2460, talismanId: 1462, crafter: NATURE_ALTAR_CRAFTER, stand: NATURE_ALTAR_STAND },
    law: { altarId: 2485, ruinsId: 2459, talismanId: 1458, crafter: LAW_ALTAR_CRAFTER, stand: LAW_ALTAR_STAND },
} as const;
export const BODY_RUNNER_COUNT = 22;
export const NATURE_RUNE_ID = 561;
export const SOUL_RUNE_ID = 566;
export const COINS_ID = 995;
export const CERT_BLANKRUNE_ID = 1437;
export const NATURE_TALISMAN_ID = MEMBERS_RC_ALTARS.nature.talismanId;
export {
 EMPTY_CRAFT_CYCLE_MEMORY,
 NATURE_AIR_HELPER_COUNT,
 NATURE_DEFAULT_HELPERS,
 NATURE_FEEDER_COUNT,
 NATURE_FIXED_HELPERS,
 NATURE_STANDING_HELPER_COUNT,
 planNatureRunecraft,
 stepCraftCycle,
 type CraftAccountState,
 type CraftCycleMemory,
 type CraftCycleOutput,
 type CraftHelperState,
 type CraftPacket,
 type CraftTradeState,
 type NaturePlan,
};
const BOT_DELAYED_VARP = 1003;
/** One trip of a runner from its trade to the bank of Edgeville and back to the altar. */
const RUNNER_TRIP_TICKS = 135;

export const RUNECRAFT_SUPPLY_BILL: readonly SupplyEntry[] = [
 { itemId: ITEM_IDS.amulet_of_glory_4, item: 'Amulet of glory(4)', count: 1 },
 { itemId: ITEM_IDS.air_talisman, item: 'Air talisman', count: 1 },
 { itemId: ITEM_IDS.body_talisman, item: 'Body talisman', count: 1 },
 { itemId: ITEM_IDS.blankrune, item: 'Rune essence', count: 25 + 22 * 26 + 177 * 27 },
];

export const NATURE_RUNECRAFT_SUPPLY_BILL: readonly SupplyEntry[] = [
 { itemId: ITEM_IDS.amulet_of_glory_4, item: 'Amulet of glory(4)', count: 1 },
 { itemId: ITEM_IDS.air_talisman, item: 'Air talisman', count: 1 },
 { itemId: NATURE_TALISMAN_ID, item: 'Nature talisman', count: 1 },
 { itemId: ITEM_IDS.blankrune, item: 'Rune essence', count: AIR_STARTER_ESSENCE + 6 * AIR_PACK_SIZE + 155 * NATURE_PACK_SIZE },
];

export interface RunecraftCliArgs {
 nature: boolean;
 helperCount: number;
 account: string;
 cap: number;
 target: number;
 helpers: string[];
 env: Record<string, string | undefined>;
}

export function parseRunecraftArgs(
 argv: readonly string[] = process.argv.slice(2),
 env: Record<string, string | undefined> = process.env,
): RunecraftCliArgs {
 const { nature, helperCountOpt, rest } = parseNatureRunecraftFlags(argv, env);
 const defaultHelpers = nature ? (helperCountOpt ?? NATURE_DEFAULT_HELPERS) : (helperCountOpt ?? 1 + BODY_RUNNER_COUNT);
 const suffixes = 'bcdefghijklmnopqrstuvwxyz0123456789';
 const hasExplicitHelpers = Boolean(env.HELPERS || env.COMPANIONS || rest.some(t => /^(?:HELPERS|COMPANIONS)=/.test(t)));
 const parsed = parseSpecialistArgs(rest, env, {
  cap: nature ? 1600 : 2300,
  target: 99,
  defaultHelpers: Math.min(defaultHelpers, suffixes.length),
 });
 let helpers = parsed.helpers;
 if (!hasExplicitHelpers && defaultHelpers > suffixes.length) {
  helpers = Array.from({ length: defaultHelpers }, (_, i) =>
   i < suffixes.length ? `${parsed.account}${suffixes[i]!}` : `${parsed.account}h${i - suffixes.length}`,
  );
 } else if (helperCountOpt !== undefined && helpers.length > helperCountOpt) {
  helpers = helpers.slice(0, helperCountOpt);
 }
 return {
  nature,
  helperCount: helperCountOpt ?? helpers.length,
  account: parsed.account,
  cap: parsed.cap,
  target: parsed.target,
  helpers,
  env: parsed.env,
 };
}

type RcRunnerState = {
 session: Session;
 claimed: boolean;
 ready: boolean;
 lastUsedTick: number;
 gate: ClaimGate;
};

async function enterAltarWithTalisman(
 s: Session,
 talismanId: number,
 ruinsLocId: number,
 insideCheck: () => boolean,
 deadline: number,
 signal?: AbortSignal,
): Promise<void> {
 while (!signal?.aborted && s.tick() < deadline) {
  if (insideCheck()) return;
  const ruins = findLocBy(s, l => l.id === ruinsLocId || /mysterious ruins/i.test(l.name));
  const talisman = s.sdk.getInventory().find(i => i.id === talismanId);
  if (ruins && talisman) {
   await s.direct({
    type: 'useItemOnLoc',
    itemSlot: talisman.slot,
    x: ruins.x,
    z: ruins.z,
    locId: ruins.id,
    reason: 'SDK',
   });
  }
  await waitTicks(s, 1);
 }
 throw Error(`enterAltarWithTalisman(${talismanId}) exceeded cap`);
}

async function restockRunnerAtBankFast(
 s: Session,
 bankTile: { x: number; z: number; level?: number },
 itemId: number,
 targetCount: number,
 keepIds: ReadonlySet<number>,
 done: () => boolean,
 deadline: number,
 signal?: AbortSignal,
): Promise<boolean> {
 if (countItem(s.sdk.getInventory(), itemId) >= targetCount) return true;
 await navigateWorld(s, bankTile.x, bankTile.z, bankTile.level ?? 0, Math.max(10, deadline - s.tick()), signal);
 while (!done() && !signal?.aborted && s.tick() < deadline && !s.sdk.getState()?.bank?.isOpen) {
  const opened = await ensureBankOpen(s);
  if (opened.ok || s.sdk.getState()?.bank?.isOpen) break;
  await waitTicks(s, 1);
 }
 if (done() || signal?.aborted || s.tick() >= deadline || !s.sdk.getState()?.bank?.isOpen) return false;
 const waitBank = (pred: () => boolean, timeout: number) => waitUntil(s, () => done() || !!signal?.aborted || s.tick() >= deadline || pred(), { timeoutTicks: timeout });
 const unwanted = [...new Set(s.sdk.getInventory().filter(i => i.id !== itemId && !keepIds.has(i.id)).map(i => i.id))];
 if (unwanted.length > 0) {
  await depositBatchFast(s, unwanted.map(id => ({ id })), waitBank, { timeoutTicks: 6 });
 }
 const bankItem = s.sdk.getState()?.bank?.items?.find((i: any) => i.id === itemId);
 if (bankItem && bankItem.count > 0) {
  const need = Math.min(targetCount - countItem(s.sdk.getInventory(), itemId), bankItem.count);
  if (need > 0) {
   await withdrawBatchFast(s, [{ id: itemId, amount: need }], waitBank, { timeoutTicks: 6 });
  }
 }
 if (s.sdk.getState()?.bank?.isOpen) {
  await s.bot.closeBank();
  const closeTick = s.tick();
  await waitUntil(s, () => s.tick() > closeTick && !s.sdk.getState()?.bank?.isOpen, { timeoutTicks: 4 });
 }
 return countItem(s.sdk.getInventory(), itemId) > 0;
}

async function runBodyEssenceRunner(
 runner: RcRunnerState,
 done: () => boolean,
 deadline: number,
 signal: AbortSignal,
): Promise<void> {
 const s = runner.session;
 const keep = new Set<number>([ITEM_IDS.body_talisman]);
 const insideBody = () => {
  const p = playerPos(s);
  return !!p && p.worldZ > 4500 && p.worldX < 2600;
 };

 while (!done() && !signal.aborted && s.tick() < deadline) {
  if (runner.claimed) {
   await runner.gate.wait();
   continue;
  }
  const heldEss = countItem(s.sdk.getInventory(), ITEM_IDS.blankrune);
  if (insideBody()) {
   if (heldEss >= 26) {
    if (!nearTile(s, BODY_ALTAR_STAND.x, BODY_ALTAR_STAND.z, 0)) {
     await s.direct({ type: 'walkTo', x: BODY_ALTAR_STAND.x, z: BODY_ALTAR_STAND.z, running: true, reason: 'SDK' });
     await waitTicks(s, 1);
     continue;
    }
    runner.ready = true;
    await runner.gate.wait();
    continue;
   }
   runner.ready = false;
   const portal = findLocBy(s, l => l.id === 2470 || /portal/i.test(l.name));
   if (portal) {
    await s.direct({ type: 'interactLoc', x: portal.x, z: portal.z, locId: portal.id, optionIndex: 1, reason: 'SDK' });
   }
   await waitTicks(s, 1);
   continue;
  }

  runner.ready = false;
  if (heldEss < 26) {
   await restockRunnerAtBankFast(s, EDGEVILLE_BANK, ITEM_IDS.blankrune, 27, keep, done, deadline, signal);
  }
  if (done() || signal.aborted || s.tick() >= deadline) break;

  if (countItem(s.sdk.getInventory(), ITEM_IDS.blankrune) >= 26) {
   await navigateWorld(s, BODY_RUINS.x, BODY_RUINS.z, 0, Math.max(10, deadline - s.tick()), signal);
   if (done() || signal.aborted) break;
   await enterAltarWithTalisman(s, ITEM_IDS.body_talisman, 2457, insideBody, deadline, signal);
  } else {
   await waitTicks(s, 1);
  }
 }
}

async function craftAtAltar(spec: Session, altarId: number, deadline: number): Promise<void> {
 const drainDelayAndDialogs = async (minTicks: number) => {
  for (let i = 0; i < minTicks && spec.tick() < deadline; i++) {
   if (spec.sdk.getState()?.dialog?.isOpen) {
    await spec.direct({ type: 'closeModal', reason: 'SDK' });
   }
   await waitTicks(spec, 1);
  }
  while (spec.tick() < deadline && spec.sdk.getState()?.dialog?.isOpen) {
   await spec.direct({ type: 'closeModal', reason: 'SDK' });
   await waitTicks(spec, 1);
  }
 };

 while (spec.tick() < deadline) {
  if (countItem(spec.sdk.getInventory(), ITEM_IDS.blankrune) === 0) {
   await drainDelayAndDialogs(0);
   return;
  }
  const st = spec.sdk.getState();
  if (st?.dialog?.isOpen && !st?.trade?.isOpen) {
   await spec.direct({ type: 'closeModal', reason: 'SDK' });
   await waitTicks(spec, 1);
   continue;
  }
  const altar = findLocBy(spec, l => l.id === altarId || /altar/i.test(l.name));
  if (altar) {
   const sentTick = spec.tick();
   await spec.direct({ type: 'interactLoc', x: altar.x, z: altar.z, locId: altar.id, optionIndex: 1, reason: 'SDK' });
   const crafted = await waitUntil(
    spec,
    () => spec.tick() > sentTick && (countItem(spec.sdk.getInventory(), ITEM_IDS.blankrune) === 0 || !!spec.sdk.getState()?.dialog?.isOpen),
    { timeoutTicks: 6 },
   );
   if (crafted && countItem(spec.sdk.getInventory(), ITEM_IDS.blankrune) === 0) {
    // runecraft.rs2 finishes with p_delay(3) after inv_del; finish the remaining delay ticks and all queued level-up modals.
    await drainDelayAndDialogs(4);
    return;
   }
  } else {
   await waitTicks(spec, 1);
  }
 }
 throw Error(`craftAtAltar(${altarId}) exceeded cap`);
}

export async function runRunecraftSpecialist(
 spec: Session,
 helpers: readonly Session[],
 opts: { cap: number; target?: number },
): Promise<{ ok: boolean; detail: string; ticks: number; level: number; xp: number }> {
 assertCatalogItems(RUNECRAFT_SUPPLY_BILL);
 if (helpers.length < 2) throw Error('runecraft specialist requires 1 Lumbridge starter and >=1 Body runner');
 const target = opts.target ?? 99;
 const start = spec.tick();
 const deadline = start + opts.cap;
 let done = false;
 const ac = new AbortController();

 const [starterHelper, ...bodyHelpers] = helpers;
 const starterWaiter = (async () => {
  while (!done && !ac.signal.aborted && starterHelper!.tick() < deadline) await waitTicks(starterHelper!, 1);
 })();
 const runners: RcRunnerState[] = bodyHelpers.map(session => ({
  session,
  claimed: false,
  ready: false,
  lastUsedTick: -1,
  gate: createClaimGate(),
 }));
 const runnerTasks = runners.map(r => runBodyEssenceRunner(r, () => done, deadline, ac.signal));

 try {
  await skipTutorialFast(spec, deadline);
  await dropItemsFast(spec, new Set(), deadline);
  if (((spec.client as { var?: number[] } | undefined)?.var?.[173] ?? 0) !== 1) {
   await spec.direct({ type: 'clickComponent', componentId: 153, reason: 'SDK' });
  }

  await burstTradeHost(spec, starterHelper!, {
   giveIds: [ITEM_IDS.amulet_of_glory_4, ITEM_IDS.air_talisman, ITEM_IDS.body_talisman, ITEM_IDS.blankrune],
   deadlineTick: deadline,
  });

  await rubJewelryTeleport(
   spec,
   GLORY_IDS,
   /draynor/i,
   () => {
    const p = playerPos(spec);
    return !!p && p.worldX < 3140 && p.worldZ < 3280;
   },
   deadline,
  );
  logPhase(spec, start, 'rc_glory_draynor');

  const draynorWalker = await sessionWalker(spec);
  const airWalk = await walkPath(
   draynorWalker,
   [
    { x: 3074, z: 3265, tol: 4 },
    { x: 3034, z: 3276, tol: 4 },
    { x: 3003, z: 3287, tol: 4 },
    { x: AIR_RUINS.x, z: AIR_RUINS.z, tol: 1 },
   ],
   { maxTicks: Math.max(10, Math.min(80, deadline - spec.tick())) },
  );
  if (!airWalk.ok && !nearTile(spec, AIR_RUINS.x, AIR_RUINS.z, 2)) {
   await navigateWorld(spec, AIR_RUINS.x, AIR_RUINS.z, 0, Math.max(10, deadline - spec.tick()));
  }
  await enterAltarWithTalisman(
   spec,
   ITEM_IDS.air_talisman,
   2452,
   () => {
    const p = playerPos(spec);
    return !!p && p.worldZ > 4500 && p.worldX > 2700;
   },
   deadline,
  );
  await craftAtAltar(spec, 2478, deadline);
  logPhase(spec, start, `rc_air_crafted lvl=${skillLevel(spec, 'Runecraft')}`);

  await rubJewelryTeleport(
   spec,
   GLORY_IDS,
   /edgeville/i,
   () => {
    const p = playerPos(spec);
    return !!p && p.worldX > 3060 && p.worldZ > 3460 && p.worldZ < 4000;
   },
   deadline,
  );

  const edgeWalker = await sessionWalker(spec);
  const bodyWalk = await walkPath(
   edgeWalker,
   [
    { x: 3080, z: 3467, tol: 4 },
    { x: 3071, z: 3420, tol: 4 },
    { x: 3061, z: 3423, tol: 3 },
    { x: BODY_RUINS.x, z: BODY_RUINS.z, tol: 1 },
   ],
   { maxTicks: Math.max(10, Math.min(60, deadline - spec.tick())) },
  );
  if (!bodyWalk.ok && !nearTile(spec, BODY_RUINS.x, BODY_RUINS.z, 2)) {
   await navigateWorld(spec, BODY_RUINS.x, BODY_RUINS.z, 0, Math.max(10, deadline - spec.tick()));
  }
  await enterAltarWithTalisman(
   spec,
   ITEM_IDS.body_talisman,
   2457,
   () => {
    const p = playerPos(spec);
    return !!p && p.worldZ > 4500 && p.worldX < 2600;
   },
   deadline,
  );

   // Drop Glory, talismans, and Air runes in parallel while running to the Body altar stand so 27 slots stay free.
   const preJunk = spec.sdk.getInventory().filter(i => i.id !== ITEM_IDS.bodyrune).slice(0, 4);
   await Promise.all([
    spec.direct({ type: 'walkTo', x: BODY_ALTAR_CRAFTER.x, z: BODY_ALTAR_CRAFTER.z, running: true, reason: 'SDK' }),
    ...preJunk.map(i => spec.direct({ type: 'dropItem', slot: i.slot, reason: 'SDK' })),
   ]);
   if (!nearTile(spec, BODY_ALTAR_CRAFTER.x, BODY_ALTAR_CRAFTER.z, 0)) {
    await runTo(spec, BODY_ALTAR_CRAFTER.x, BODY_ALTAR_CRAFTER.z, 0, 20);
   }
   await dropItemsFast(spec, new Set([ITEM_IDS.bodyrune]), deadline);
   logPhase(spec, start, 'rc_at_body_altar');

   const bodyAltar = findLocBy(spec, l => l.id === 2483) ?? { x: 2524, z: 4832, id: 2483 };
   const pickReady = () =>
    runners
     .filter(
      r =>
       r.ready &&
       !r.claimed &&
       nearTile(r.session, BODY_ALTAR_STAND.x, BODY_ALTAR_STAND.z, 0) &&
       countItem(r.session.sdk.getInventory(), ITEM_IDS.blankrune) >= 26,
     )
     .sort((a, b) => a.lastUsedTick - b.lastUsedTick)[0];

   while (skillLevel(spec, 'Runecraft') < target && spec.tick() < deadline) {
    let next = pickReady();
    while (!next && spec.tick() < deadline) {
     await waitTicks(spec, 1);
     next = pickReady();
    }
    if (!next) throw Error('runecraft Body altar runners exhausted');
    next.claimed = true;
    next.ready = false;
    let clickTick = spec.tick();
    const clickAltar = () => {
     clickTick = spec.tick();
     return spec.direct({ type: 'interactLoc', x: bodyAltar.x, z: bodyAltar.z, locId: bodyAltar.id, optionIndex: 1, reason: 'SDK' });
    };
    try {
     await burstTradeHost(spec, next.session, {
      giveIds: [ITEM_IDS.blankrune],
      deadlineTick: deadline,
      allowHelperOnSingleModal: true,
      onConfirmSend: clickAltar,
     });
    } finally {
     next.lastUsedTick = spec.tick();
     next.claimed = false;
     next.gate.release();
    }
    if (countItem(spec.sdk.getInventory(), ITEM_IDS.blankrune) > 0) {
     await clickAltar();
     await waitUntil(spec, () => countItem(spec.sdk.getInventory(), ITEM_IDS.blankrune) === 0, { timeoutTicks: 3 });
     if (countItem(spec.sdk.getInventory(), ITEM_IDS.blankrune) > 0) await craftAtAltar(spec, 2483, deadline);
    }
    if (skillLevel(spec, 'Runecraft') < target) await waitCraftDelay(spec, clickTick);
   }

  const level = skillLevel(spec, 'Runecraft');
  const xp = skillXp(spec, 'Runecraft');
  const ok = level >= target && xp >= (target === 99 ? goalXp() : 0);
  const ticks = spec.tick() - start;
  return {
   ok,
   detail: `skill=runecraft level=${level} xp=${xp} ticks=${ticks}`,
   ticks,
   level,
   xp,
  };
 } finally {
  done = true;
  ac.abort();
  for (const r of runners) r.gate.release();
  await Promise.allSettled([starterWaiter, ...runnerTasks]);
 }
}

 export async function runRunecraftExternal(
 spec: Session,
 supplierNames: readonly string[],
 opts: { cap: number; target?: number; altar?: keyof typeof MEMBERS_RC_ALTARS; bursts?: boolean },
): Promise<{ ok: boolean; detail: string; ticks: number; level: number; xp: number }> {
 assertCatalogItems(RUNECRAFT_SUPPLY_BILL);
 if (!supplierNames.length) throw Error('runecraft external mode requires at least 1 supplier');
 const target = opts.target ?? 99;
 const envAltar = (process.env.RC_ALTAR ?? '').toLowerCase();
 const altarKey: keyof typeof MEMBERS_RC_ALTARS =
  opts.altar ?? (envAltar === 'law' || envAltar === 'nature' ? envAltar : 'body');
 const activeAltar = MEMBERS_RC_ALTARS[altarKey];
 const start = spec.tick();
 let deadline = start + opts.cap, spent = 0;

 await skipTutorialFast(spec, deadline);
 const glorySet = new Set<number>(GLORY_IDS);
 // A longer run brings its own glory, and it can start this leg again behind an altar trade.
 await dropItemsFast(spec, new Set([...GLORY_IDS, ITEM_IDS.air_talisman, ITEM_IDS.body_talisman, ITEM_IDS.blankrune]), deadline);
 const holds = (id: number) => countItem(spec.sdk.getInventory(), id) > 0;
 const glory = spec.sdk.getInventory().some(i => glorySet.has(i.id));
 if (!glory || !holds(ITEM_IDS.body_talisman)) await fastTradeExternalReceive(spec, supplierNames, {
  acceptOffer: offer =>
   (glory || offer.some(o => glorySet.has(o.id))) && offer.some(o => o.id === activeAltar.talismanId || o.id === ITEM_IDS.body_talisman),
  deadlineTick: deadline,
 });

 if (altarKey === 'body') {
  await rubJewelryTeleport(
   spec,
   GLORY_IDS,
   /draynor/i,
   () => {
    const p = playerPos(spec);
    return !!p && p.worldX < 3140 && p.worldZ < 3280;
   },
   deadline,
  );
  logPhase(spec, start, 'rc_glory_draynor');

  await navigateWorld(spec, AIR_RUINS.x, AIR_RUINS.z, 0, Math.max(10, deadline - spec.tick()));
  await enterAltarWithTalisman(
   spec,
   ITEM_IDS.air_talisman,
   2452,
   () => {
    const p = playerPos(spec);
    return !!p && p.worldZ > 4500 && p.worldX > 2700;
   },
   deadline,
  );
  await craftAtAltar(spec, 2478, deadline);
  logPhase(spec, start, `rc_air_crafted lvl=${skillLevel(spec, 'Runecraft')}`);

  await rubJewelryTeleport(
   spec,
   GLORY_IDS,
   /edgeville/i,
   () => {
    const p = playerPos(spec);
    return !!p && p.worldX > 3060 && p.worldZ > 3460 && p.worldZ < 4000;
   },
   deadline,
  );
  await navigateWorld(spec, BODY_RUINS.x, BODY_RUINS.z, 0, Math.max(10, deadline - spec.tick()));
 } else if (altarKey === 'nature') {
  await navigateWorld(spec, 2865, 3022, 0, Math.max(10, deadline - spec.tick()));
 } else if (altarKey === 'law') {
  await navigateWorld(spec, 2858, 3378, 0, Math.max(10, deadline - spec.tick()));
 }

 await enterAltarWithTalisman(
  spec,
  activeAltar.talismanId,
  activeAltar.ruinsId,
  () => {
   const p = playerPos(spec);
   return !!p && p.worldZ > 4500;
  },
  deadline,
 );

 await dropItemsFast(spec, new Set([ITEM_IDS.bodyrune, 561, 563, ...GLORY_IDS]), deadline);
 await navigateWorld(spec, activeAltar.crafter.x, activeAltar.crafter.z, 0, Math.max(10, deadline - spec.tick()));
 if (!nearTile(spec, activeAltar.crafter.x, activeAltar.crafter.z, 0)) {
  await runTo(spec, activeAltar.crafter.x, activeAltar.crafter.z, 0, 20);
 }
 logPhase(spec, start, `rc_at_${altarKey}_altar`);

 const runnerCooldowns = new Map<string, number>();
 const runnerLastTraded = new Map<string, number>();
 const atStand = (p: { x: number; z: number; worldX?: number; worldZ?: number }) =>
  Math.max(Math.abs((p.worldX ?? p.x) - activeAltar.stand.x), Math.abs((p.worldZ ?? p.z) - activeAltar.stand.z)) <= 3;
 const names = new Set(supplierNames.map(n => n.toLowerCase()));
 const ready = () => spec.sdk.getNearbyPlayers().filter(p => names.has(p.name.toLowerCase()) && atStand(p)
  && (runnerCooldowns.get(p.name.toLowerCase()) ?? -Infinity) <= spec.tick()).length;
 // A few runners cannot feed the altar without a break. The account logs out while they bank, and a login costs less than the wait.
 let away = RUNNER_TRIP_TICKS, crew = 0, trades = 0, breaks = 0, lastTrade = spec.tick();
 const pause = async () => {
  crew = Math.max(crew, trades);
  const old: Session = spec, at = old.tick(), next = await relogWait(old, 'body runners', Math.max(20, away - (at - lastTrade)));
  if (!next) return false;
  spec = next;
  breaks++;
  // The clock of the old session can go on after its logout.
  spent += at;
  deadline -= at;
  runnerCooldowns.clear();
  runnerLastTraded.clear();
  trades = 0;
  await waitUntil(spec, () => ready() > 0, { timeoutTicks: 8 });
  const back = ready();
  away = Math.min(400, Math.max(60, away + (back < crew ? 12 : -2)));
  console.log(`RC_BREAK n=${breaks} back=${back}/${crew} next=${away} rc=${skillLevel(spec, 'Runecraft')}`);
  return true;
 };
 while (skillLevel(spec, 'Runecraft') < target && spec.tick() < deadline) {
  if (opts.bursts && trades > 0 && !await waitUntil(spec, () => ready() > 0, { timeoutTicks: 2 })) await pause();
  await fastTradeExternalReceive(spec, supplierNames, {
   acceptOffer: offer => offer.some(o => o.id === ITEM_IDS.blankrune) && offer.every(o => o.id === ITEM_IDS.blankrune),
   deadlineTick: deadline,
   maxDistance: 4,
   cooldownTicks: 45,
   cooldowns: runnerCooldowns,
   lastTradedTick: runnerLastTraded,
   canStand: atStand,
  });
  trades++;
  lastTrade = spec.tick();
  await craftAtAltar(spec, activeAltar.altarId, deadline);
 }

 const level = skillLevel(spec, 'Runecraft');
 const xp = skillXp(spec, 'Runecraft');
 const ok = level >= target && xp >= (target === 99 ? goalXp() : 0);
 const ticks = spent + spec.tick() - start;
 return {
  ok,
  detail: `skill=runecraft level=${level} xp=${xp} ticks=${ticks}${breaks ? ` breaks=${breaks}` : ''}`,
  ticks,
  level,
  xp,
 };
}

function toCraftTradeState(t: ReturnType<Session['sdk']['getTradeState']>): CraftTradeState {
 const countOffer = (items: readonly { id: number; count: number }[]) =>
  items.reduce((sum, i) => sum + (i.id === ITEM_IDS.blankrune ? i.count : 0), 0);
 return {
  isOpen: t.isOpen,
  screen: t.screen,
  partner: t.partner,
  myAccepted: t.myAccepted,
  partnerAccepted: t.partnerAccepted,
  myOfferEssence: countOffer(t.myOffer),
  theirOfferEssence: countOffer(t.theirOffer),
 };
}

async function dispatchCraftPackets(byActor: ReadonlyMap<string, Session>, packets: readonly CraftPacket[]): Promise<void> {
 const grouped = new Map<string, CraftPacket[]>();
 for (const pkt of packets) {
  const list = grouped.get(pkt.actor);
  if (list) list.push(pkt);
  else grouped.set(pkt.actor, [pkt]);
 }
 await Promise.all(
  [...grouped].map(async ([actor, list]) => {
   const s = byActor.get(actor);
   if (!s) return;
   for (const pkt of list) {
    if (pkt.type === 'dropItem') await s.direct({ type: 'dropItem', slot: pkt.slot, reason: 'SDK' });
    else if (pkt.type === 'interactPlayer') await s.direct({ type: 'interactPlayer', playerIndex: pkt.playerIndex, optionIndex: 4, reason: 'SDK' });
    else if (pkt.type === 'clickComponentWithOption') await s.direct({ type: 'clickComponentWithOption', componentId: pkt.componentId, optionIndex: 4, slot: pkt.slot, reason: 'SDK' });
    else if (pkt.type === 'clickComponent') await s.direct({ type: 'clickComponent', componentId: pkt.componentId, reason: 'SDK' });
    else if (pkt.type === 'interactLoc') await s.direct({ type: 'interactLoc', x: pkt.x, z: pkt.z, locId: pkt.locId, optionIndex: 1, reason: 'SDK' });
    else if (pkt.type === 'closeModal') await s.direct({ type: 'closeModal', reason: 'SDK' });
   }
  }),
 );
}

/** Crafts of each altar that print one CYCLE line a tick. */
const CYCLE_TRACE_CRAFTS = 8;

async function driveCraftAltar(
 spec: Session,
 runners: readonly RcRunnerState[],
 altar: { id: number; x: number; z: number },
 runeId: number,
 minEssence: number,
 goalReached: () => boolean,
 deadline: number,
): Promise<void> {
 const byActor = new Map<string, Session>([[spec.name, spec], ...runners.map(r => [r.session.name, r.session] as const)]);
 let memory: CraftCycleMemory = EMPTY_CRAFT_CYCLE_MEMORY;
 const startTick = spec.tick();
 // Which helpers the server handles before the account: such a helper gives a 7-tick craft, any other an 8-tick craft.
 const order = new Map<string, CraftOrder>();
 let probed = new Map<RcRunnerState, number>();
 let delayedSince: number | null = null;
 let seenXp = skillXp(spec, 'Runecraft'), seenLevel = skillLevel(spec, 'Runecraft');
 let crafts = 0, craftTick = spec.tick(), leveled = false;
 let lastHelper = 'bag';

 // Each helper answers its own trade window in its own tick. A loop that waits for both clients sends the clicks of one
 // of them a tick late.
 let calling: string | null = null, refused = 0;
 const stops = runners.map(({ session: h }) => h.onTick(() => {
  const trade = toCraftTradeState(h.sdk.getTradeState());
  if (!trade.isOpen && calling === h.name && ess(h) >= minEssence) {
   const near = h.sdk.getNearbyPlayers().find(p => p.name.toLowerCase() === spec.name.toLowerCase());
   if (near) void h.direct({ type: 'interactPlayer', playerIndex: near.index, optionIndex: 4, reason: 'SDK' }).then(
    (r: unknown) => { if (!(r as { success?: boolean }).success && refused++ < 20) console.log(`REFUSED helper=${h.name} t=${h.tick()} index=${near.index} ${JSON.stringify(r)}`); },
    e => { if (refused++ < 20) console.log(`REFUSED helper=${h.name} ${e}`); });
   else if (refused++ < 20) console.log(`REFUSED helper=${h.name} does not see the account`);
  }
  if (!trade.isOpen || (trade.partner && trade.partner.toLowerCase() !== spec.name.toLowerCase())) return;
  const state: CraftHelperState = {
   name: h.name, playerIndex: -1, accountPlayerIndex: -1, ready: true, essenceCount: ess(h),
   essenceSlot: h.sdk.getInventory().find(i => i.id === ITEM_IDS.blankrune)?.slot ?? null, trade,
  };
  void dispatchCraftPackets(byActor, craftHelperPackets(state, minEssence)).catch(e => console.log(`helper ${h.name} click failed: ${e}`));
 }));

 try {
 while (!goalReached() && spec.tick() < deadline) {
  const st = spec.sdk.getState();
  const tr = spec.sdk.getTradeState();
  const inv = spec.sdk.getInventory();
  const delayed = ((spec.client as { var?: number[] } | undefined)?.var?.[BOT_DELAYED_VARP] ?? 1) === 2;
  const accountState: CraftAccountState = {
   name: spec.name,
   delayed,
   dialogOpen: !!st?.dialog?.isOpen && !tr.isOpen,
   essenceCount: ess(spec),
   dropRuneSlot: inv.find(i => i.id === runeId)?.slot ?? null,
   trade: toCraftTradeState(tr),
   altar,
  };

  const xpNow = skillXp(spec, 'Runecraft');
  if (xpNow > seenXp) {
   const level = skillLevel(spec, 'Runecraft');
   leveled = level > seenLevel;
   crafts++;
   console.log(`CRAFT n=${crafts} at=${spec.tick() - startTick} gap=${spec.tick() - craftTick} lvl=${level} helper=${lastHelper} order=${order.get(lastHelper) ?? 'unknown'} leveled=${leveled}`);
   craftTick = spec.tick();
   seenXp = xpNow;
   seenLevel = level;
  }
  if (delayed) delayedSince ??= spec.tick();
  else delayedSince = null;
  // The probe costs the account nothing: its delay ends in its own turn, so a helper with an earlier turn reads "busy".
  if (delayed && spec.tick() - delayedSince! === CRAFT_ORDER_PROBE_TICKS && !leveled) {
   const near = spec.name.toLowerCase();
   probed = new Map(runners.filter(r => r.ready && !r.claimed && !r.session.sdk.getTradeState().isOpen).map(r => [r, r.session.tick()]));
   await Promise.all([...probed.keys()].map(r => {
    const me = r.session.sdk.getNearbyPlayers().find(p => p.name.toLowerCase() === near);
    return me ? r.session.direct({ type: 'interactPlayer', playerIndex: me.index, optionIndex: 4, reason: 'SDK' }) : undefined;
   }));
  } else if (probed.size > 0) {
   order.clear();
   for (const [r, sent] of probed) {
    const seen = craftOrderFromMessages((r.session.sdk.getState()?.gameMessages ?? []).filter(m => m.tick >= sent));
    if (seen) order.set(r.session.name, seen);
   }
   const names = (want: CraftOrder) => [...order].filter(([, o]) => o === want).length;
   console.log(`ORDER at=${spec.tick() - startTick} before=${names('before')} after=${names('after')} silent=${probed.size - order.size}`);
   probed = new Map();
  }

  const rank = (r: RcRunnerState) => ({ before: 0, unknown: 1, after: 2 })[order.get(r.session.name) ?? 'unknown'];
  const ordered = [...runners].sort((a, b) => rank(a) - rank(b) || a.lastUsedTick - b.lastUsedTick);
  const specNearby = spec.sdk.getNearbyPlayers();
  const helperStates: CraftHelperState[] = ordered.map(r => {
   const hEss = ess(r.session);
   const hSlot = r.session.sdk.getInventory().find(i => i.id === ITEM_IDS.blankrune)?.slot ?? null;
   const pOnSpec = specNearby.find(p => p.name.toLowerCase() === r.session.name.toLowerCase());
   const sOnHelper = r.session.sdk.getNearbyPlayers().find(p => p.name.toLowerCase() === spec.name.toLowerCase());
   const hTr = r.session.sdk.getTradeState();
   if (r.claimed && !hTr.isOpen && hEss < minEssence) {
    r.claimed = false;
    r.ready = false;
    r.lastUsedTick = spec.tick();
    r.gate.release();
   }
   return {
    name: r.session.name,
    playerIndex: pOnSpec?.index ?? -1,
    accountPlayerIndex: sOnHelper?.index ?? -1,
    ready: (r.ready || r.claimed || hTr.isOpen) && pOnSpec !== undefined && sOnHelper !== undefined,
    essenceCount: hEss,
    essenceSlot: hSlot,
    trade: toCraftTradeState(hTr),
   };
  });

  const { packets, next } = stepCraftCycle(spec.tick(), accountState, helperStates, memory, { minEssence });
  const prevActive = memory.activeHelper;
  memory = next;

  if (next.activeHelper) lastHelper = next.activeHelper;
  const activeRunner = next.activeHelper ? runners.find(r => r.session.name === next.activeHelper) : undefined;
  if (prevActive && prevActive !== next.activeHelper) {
   const prev = runners.find(r => r.session.name === prevActive);
   if (prev && prev.claimed && !prev.session.sdk.getTradeState().isOpen) {
    prev.claimed = false;
    if (ess(prev.session) < minEssence) prev.ready = false;
    prev.lastUsedTick = spec.tick();
    prev.gate.release();
   }
  }
  if (activeRunner && (activeRunner.ready || activeRunner.session.sdk.getTradeState().isOpen)) {
   activeRunner.claimed = true;
  }

  if (crafts < CYCLE_TRACE_CRAFTS) {
   const h = helperStates.find(x => x.name === next.activeHelper);
   const sent = packets.map(p => `${p.actor === spec.name ? 'C' : 'H'}:${p.type}${'componentId' in p ? p.componentId : ''}`).join(' ');
   console.log(`CYCLE at=${spec.tick() - startTick} ht=${activeRunner?.session.tick() ?? '-'} delayed=${delayed} dialog=${accountState.dialogOpen} ess=${accountState.essenceCount} `
    + `c=${tr.isOpen ? `${accountState.trade.screen}/${accountState.trade.myAccepted}/${accountState.trade.partnerAccepted}/${accountState.trade.theirOfferEssence}` : '-'} `
    + `h=${h?.trade.isOpen ? `${h.trade.screen}/${h.trade.myAccepted}/${h.trade.myOfferEssence}` : '-'} ready=${helperStates.filter(x => x.ready).length} ms=${Math.round(performance.now()) % 100000} send=${sent}`);
  }
  // The next helper asks for the trade on each tick of the delay, so its request is in when the delay ends.
  calling = next.activeHelper ?? (delayed ? helperStates.find(h => h.ready && !h.trade.isOpen && h.essenceCount >= minEssence && (next.skippedUntil[h.name] ?? -1) <= spec.tick())?.name ?? null : null);
  const own = packets.filter(p => p.actor === spec.name);
  if (own.length > 0) await dispatchCraftPackets(byActor, own);

  await waitTicks(spec, 1);
 }
 } finally {
  for (const stop of stops) stop();
 }

 for (const r of runners) {
  if (r.claimed) {
   r.claimed = false;
   r.gate.release();
  }
 }
}

async function acceptTeleotherFalador(spec: Session, deadline: number): Promise<void> {
 const offer = componentId('teleport_other');
 const accept = componentId('teleport_other:teleport_accept');
 const aid = [componentId('options:accept_aid_on'), componentId('options_ld:com_33')];
 let aidAt = -10;
 while (!nearTile(spec, FALADOR_TELEOTHER_LANDING.x, FALADOR_TELEOTHER_LANDING.z, 12)) {
  if (spec.tick() >= deadline) throw Error('Teleother Falador did not arrive');
  const st = spec.sdk.getState();
  if (st?.modalOpen && st.modalInterface === offer) {
   await spec.direct({ type: 'clickComponent', componentId: accept, reason: 'SDK' });
  } else if (spec.tick() - aidAt >= 6) {
   aidAt = spec.tick();
   await Promise.all(aid.map(c => spec.direct({ type: 'clickComponent', componentId: c, reason: 'SDK' })));
  }
  await waitTicks(spec, 1);
 }
}

async function runFaladorCaster(
 caster: Session,
 targetName: string,
 ready: () => boolean,
 done: () => boolean,
 deadline: number,
 signal: AbortSignal,
): Promise<void> {
 const spell = componentId('magic:teleother_falador');
 const lower = targetName.toLowerCase();
 let castAt = -20;
 let souls = countItem(caster.sdk.getInventory(), SOUL_RUNE_ID);
 while (!done() && !signal.aborted && caster.tick() < deadline) {
  if (!ready()) {
   await waitTicks(caster, 1);
   continue;
  }
  const curSouls = countItem(caster.sdk.getInventory(), SOUL_RUNE_ID);
  if (curSouls < souls) {
   souls = curSouls;
   castAt = caster.tick();
  }
  const target = caster.sdk.getNearbyPlayers().find(p => p.name.toLowerCase() === lower);
  if (!target && castAt >= 0) return;
  if (target && caster.tick() - castAt >= 11) {
   await caster.direct({ type: 'spellOnPlayer', playerIndex: target.index, spellComponent: spell, reason: 'SDK' });
  }
  await waitTicks(caster, 1);
 }
}

async function runKaramjaGateHolder(
 holder: Session,
 done: () => boolean,
 deadline: number,
 signal: AbortSignal,
): Promise<void> {
 while (!done() && !signal.aborted && holder.tick() < deadline) {
  if (!nearTile(holder, KARAMJA_MEMBERS_GATE.standX, KARAMJA_MEMBERS_GATE.standZ, 1)) {
   await holder.direct({ type: 'walkTo', x: KARAMJA_MEMBERS_GATE.standX, z: KARAMJA_MEMBERS_GATE.standZ, running: true, reason: 'SDK' });
   await waitTicks(holder, 1);
   continue;
  }
  const gate = findLocBy(
   holder,
   l =>
    (l.id === KARAMJA_MEMBERS_GATE.leftId || l.id === KARAMJA_MEMBERS_GATE.rightId) &&
    l.optionsWithIndex.some(o => /^open$/i.test(o.text)),
  );
  if (gate) {
   await holder.direct({ type: 'interactLoc', x: gate.x, z: gate.z, locId: gate.id, optionIndex: 1, reason: 'SDK' });
  }
  await waitTicks(holder, 1);
 }
}

async function runAirEssenceHelper(
 runner: RcRunnerState,
 done: () => boolean,
 deadline: number,
 signal: AbortSignal,
): Promise<void> {
 const s = runner.session;
 const keep = new Set<number>([ITEM_IDS.air_talisman]);
 const insideAir = () => {
  const p = playerPos(s);
  return !!p && p.worldZ > 4500 && p.worldX > 2700;
 };
 while (!done() && !signal.aborted && s.tick() < deadline) {
  if (runner.claimed) {
   await runner.gate.wait();
   continue;
  }
  const heldEss = ess(s);
  if (insideAir()) {
   if (heldEss >= AIR_PACK_SIZE) {
    if (!nearTile(s, AIR_ALTAR_STAND.x, AIR_ALTAR_STAND.z, 0)) {
     await s.direct({ type: 'walkTo', x: AIR_ALTAR_STAND.x, z: AIR_ALTAR_STAND.z, running: true, reason: 'SDK' });
     await waitTicks(s, 1);
     continue;
    }
    runner.ready = true;
    await runner.gate.wait();
    continue;
   }
   runner.ready = false;
   const portal = findLocBy(s, l => l.id === 2465 || /portal/i.test(l.name));
   if (portal) await s.direct({ type: 'interactLoc', x: portal.x, z: portal.z, locId: portal.id, optionIndex: 1, reason: 'SDK' });
   await waitTicks(s, 1);
   continue;
  }
  runner.ready = false;
  if (heldEss < AIR_PACK_SIZE) {
   await restockRunnerAtBankFast(s, FALADOR_EAST_BANK, ITEM_IDS.blankrune, AIR_PACK_SIZE, keep, done, deadline, signal);
  }
  if (done() || signal.aborted || s.tick() >= deadline) break;
  if (ess(s) >= AIR_PACK_SIZE) {
   await navigateWorld(s, AIR_RUINS.x, AIR_RUINS.z, 0, Math.max(10, deadline - s.tick()), signal);
   if (done() || signal.aborted) break;
   await enterAltarWithTalisman(s, ITEM_IDS.air_talisman, 2452, insideAir, deadline, signal);
  } else {
   await waitTicks(s, 1);
  }
 }
}

async function runNatureStandingHelper(
 runner: RcRunnerState,
 done: () => boolean,
 deadline: number,
 signal: AbortSignal,
): Promise<void> {
 const s = runner.session;
 const stand = MEMBERS_RC_ALTARS.nature.stand;
 while (!done() && !signal.aborted && s.tick() < deadline) {
  if (runner.claimed) {
   await runner.gate.wait();
   continue;
  }
  if (ess(s) >= NATURE_PACK_SIZE) {
   if (!nearTile(s, stand.x, stand.z, 0)) {
    await s.direct({ type: 'walkTo', x: stand.x, z: stand.z, running: true, reason: 'SDK' });
    await waitTicks(s, 1);
    continue;
   }
   runner.ready = true;
   await runner.gate.wait();
   continue;
  }
  runner.ready = false;
  const groundEss = s.sdk
   .getGroundItems()
   .filter(g => g.id === ITEM_IDS.blankrune)
   .sort((a, b) => a.distance - b.distance)[0];
  if (groundEss) {
   await s.direct({ type: 'pickupItem', x: groundEss.x, z: groundEss.z, itemId: ITEM_IDS.blankrune, reason: 'SDK' });
  } else {
   await s.sdk.scanGroundItems(6).catch(() => []);
   const scanned = s.sdk
    .getGroundItems()
    .filter(g => g.id === ITEM_IDS.blankrune)
    .sort((a, b) => a.distance - b.distance)[0];
   if (scanned) {
    await s.direct({ type: 'pickupItem', x: scanned.x, z: scanned.z, itemId: ITEM_IDS.blankrune, reason: 'SDK' });
   } else {
    const nearest = NATURE_DROP_TILES[0]!;
    if (!nearTile(s, nearest.x, nearest.z, 1)) {
     await s.direct({ type: 'walkTo', x: nearest.x, z: nearest.z, running: true, reason: 'SDK' });
    }
   }
  }
  await waitTicks(s, 1);
 }
}

async function unnoteEssenceAtJiminua(
 s: Session,
 done: () => boolean,
 deadline: number,
 signal: AbortSignal,
): Promise<void> {
 await navigateWorld(s, JIMINUA_SHOP.x, JIMINUA_SHOP.z, 0, Math.max(10, deadline - s.tick()), signal);
 while (!done() && !signal.aborted && s.tick() < deadline && !s.sdk.getState()?.shop?.isOpen) {
  const jiminua = findNpcBy(s, n => /^jiminua$/i.test(n.name));
  if (jiminua) await s.direct({ type: 'interactNpc', npcIndex: jiminua.index, optionIndex: 3, reason: 'SDK' });
  await waitTicks(s, 1);
 }
 while (!done() && !signal.aborted && s.tick() < deadline && ess(s) < NATURE_FEEDER_PACK_SIZE) {
  const shop = s.sdk.getState()?.shop;
  if (!shop?.isOpen) break;
  const need = NATURE_FEEDER_PACK_SIZE - ess(s);
  const shelf = shop.shopItems.find(i => i.id === ITEM_IDS.blankrune);
  const note = s.sdk.getInventory().find(i => i.id === CERT_BLANKRUNE_ID);
  const acts: Promise<unknown>[] = [];
  if ((shelf?.count ?? 0) < need && note) {
   const sell = Math.min(need - (shelf?.count ?? 0), note.count);
   for (let rem = sell; rem > 0 && acts.length < 3; ) {
    const chunk = rem >= 10 ? 10 : rem >= 5 ? 5 : 1;
    acts.push(s.direct({ type: 'shopSell', slot: note.slot, amount: chunk, reason: 'SDK' }));
    rem -= chunk;
   }
  }
  if (shelf && shelf.count > 0) {
   const buy = Math.min(need, shelf.count);
   for (let rem = buy; rem > 0 && acts.length < 5; ) {
    const chunk = rem >= 10 ? 10 : rem >= 5 ? 5 : 1;
    acts.push(s.direct({ type: 'shopBuy', slot: shelf.slot, amount: chunk, reason: 'SDK' }));
    rem -= chunk;
   }
  }
  if (acts.length > 0) await Promise.all(acts);
  else break;
  await waitTicks(s, 1);
 }
 if (s.sdk.getState()?.shop?.isOpen) await s.direct({ type: 'closeShop', reason: 'SDK' });
}

async function runNatureGroundFeeder(
 s: Session,
 feederIndex: number,
 startDropping: () => boolean,
 done: () => boolean,
 deadline: number,
 signal: AbortSignal,
): Promise<void> {
 const dropTile = NATURE_DROP_TILES[feederIndex % NATURE_DROP_TILES.length]!;
 const keep = new Set<number>([NATURE_TALISMAN_ID, COINS_ID, CERT_BLANKRUNE_ID]);
 const insideNature = () => {
  const p = playerPos(s);
  return !!p && Math.floor(p.worldX / 64) === 37 && Math.floor(p.worldZ / 64) === 75;
 };
 let firstDropDone = false;
 let readyTick: number | null = null;
 while (!done() && !signal.aborted && s.tick() < deadline) {
  if (insideNature()) {
   if (ess(s) > 0) {
    if (!firstDropDone) {
     if (!startDropping()) {
      await waitTicks(s, 1);
      continue;
     }
     readyTick ??= s.tick() + (feederIndex % 5) * 20;
     if (s.tick() < readyTick) {
      await waitTicks(s, 1);
      continue;
     }
    }
    if (!nearTile(s, dropTile.x, dropTile.z, 0)) {
     await s.direct({ type: 'walkTo', x: dropTile.x, z: dropTile.z, running: true, reason: 'SDK' });
     await waitTicks(s, 1);
     continue;
    }
    await dropItemsFast(s, keep, deadline);
    firstDropDone = true;
    continue;
   }
   const portal = findLocBy(s, l => l.id === 2473 || /portal/i.test(l.name));
   if (portal) await s.direct({ type: 'interactLoc', x: portal.x, z: portal.z, locId: portal.id, optionIndex: 1, reason: 'SDK' });
   await waitTicks(s, 1);
   continue;
  }
  if (ess(s) < NATURE_FEEDER_PACK_SIZE && countItem(s.sdk.getInventory(), CERT_BLANKRUNE_ID) > 0) {
   await unnoteEssenceAtJiminua(s, done, deadline, signal);
  }
  if (done() || signal.aborted || s.tick() >= deadline) break;
  if (ess(s) > 0) {
   await navigateWorld(s, NATURE_RUINS.x, NATURE_RUINS.z, 0, Math.max(10, deadline - s.tick()), signal);
   if (done() || signal.aborted) break;
   await enterAltarWithTalisman(s, NATURE_TALISMAN_ID, MEMBERS_RC_ALTARS.nature.ruinsId, insideNature, deadline, signal);
  } else {
   await waitTicks(s, 1);
  }
 }
}

const insideNatureAltar = (p: { worldX: number; worldZ: number }) => Math.floor(p.worldX / 64) === 37 && Math.floor(p.worldZ / 64) === 75;

/** The crafts alone: the account starts inside the altar, and each helper there holds a full pack. */
async function runFromNatureAltar(spec: Session, helpers: readonly Session[], start: number, deadline: number, target: number) {
 const runners: RcRunnerState[] = helpers.map(session => ({ session, claimed: false, ready: true, lastUsedTick: -1, gate: createClaimGate() }));
 const row = MEMBERS_RC_ALTARS.nature;
 await dropItemsFast(spec, new Set([ITEM_IDS.blankrune]), deadline);
 if (!nearTile(spec, row.crafter.x, row.crafter.z, 0)) await runTo(spec, row.crafter.x, row.crafter.z, 0, 20);
 const altar = findLocBy(spec, l => l.id === row.altarId) ?? { x: 2399, z: 4840, id: row.altarId };
 const level = () => skillLevel(spec, 'Runecraft');
 const empty = () => runners.every(r => ess(r.session) === 0) && ess(spec) === 0 && !spec.sdk.getTradeState().isOpen;
 await driveCraftAltar(spec, runners, { id: altar.id, x: altar.x, z: altar.z }, NATURE_RUNE_ID, NATURE_PACK_SIZE, () => level() >= target || empty(), deadline);
 const ticks = spec.tick() - start, xp = skillXp(spec, 'Runecraft');
 return { ok: empty() || level() >= target, detail: `skill=runecraft mode=nature-altar level=${level()} xp=${xp} ticks=${ticks} relogs=0`, ticks, level: level(), xp, relogs: 0 };
}

export async function runRunecraftNature(
 spec: Session,
 helpers: readonly Session[],
 opts: { cap: number; target?: number; helperCount?: number },
): Promise<{ ok: boolean; detail: string; ticks: number; level: number; xp: number; relogs: number }> {
 assertCatalogItems(NATURE_RUNECRAFT_SUPPLY_BILL);
 const target = opts.target ?? 99;
 const plan = planNatureRunecraft({ helperCount: opts.helperCount ?? helpers.length, target });
 console.log(
  `NATURE_PLAN helpers=${plan.helperCount} (need>=${plan.minTotalHelpersZeroWait} zeroWait=${plan.zeroWait}: `
  + `fixed=${plan.fixedSupportHelpers} air=${plan.airHelpers}/${plan.airHelpersZeroWait} `
  + `standing=${plan.natureStandingHelpers}/${plan.natureStandingZeroWait} feeders=${plan.natureFeeders}/${plan.natureFeedersZeroWait}) `
  + `packs=${plan.totalPacks} (air=${plan.airPacks}x${plan.airPackSize}+${plan.airStarterEssence} `
  + `nature=${plan.naturePacks}x${plan.naturePackSize} ess=${plan.totalEssence}) `
  + `refill=${plan.refillMethod} standingRefill=${plan.standingRefillTicks}t feederTrip=${plan.feederRefillTicks}t `
  + `planTicks=${plan.phaseTicks.totalGood}..${plan.phaseTicks.totalOther} (exp=${plan.phaseTicks.totalExpected})`,
 );
 console.log(`NATURE_REFILL ${plan.refillSummary}`);
 if (helpers.length < NATURE_FIXED_HELPERS + 2) {
  throw Error(`--nature requires at least ${NATURE_FIXED_HELPERS + 2} helpers (starter, caster, gate, >=1 air, >=1 nature), got ${helpers.length}`);
 }

 const start = spec.tick();
 const deadline = start + opts.cap;
 const relogs = 0;
 const spot = playerPos(spec);
 if (spot && insideNatureAltar(spot)) return runFromNatureAltar(spec, helpers, start, deadline, target);
 let done = false;
 let airDone = false;
 let readyForTeleother = false;
 let passedGate = false;
 const ac = new AbortController();

 const [starterHelper, casterHelper, gateHelper, ...restHelpers] = helpers;
 const airSessions = restHelpers.slice(0, plan.airHelpers);
 const standingSessions = restHelpers.slice(plan.airHelpers, plan.airHelpers + plan.natureStandingHelpers);
 const feederSessions = restHelpers.slice(plan.airHelpers + plan.natureStandingHelpers);

 const mkRunner = (session: Session): RcRunnerState => ({
  session,
  claimed: false,
  ready: false,
  lastUsedTick: -1,
  gate: createClaimGate(),
 });
 const airRunners = airSessions.map(mkRunner);
 const standingRunners = standingSessions.map(mkRunner);

 const keepIdle = async (s: Session) => {
  while (!done && !ac.signal.aborted && s.tick() < deadline) await waitTicks(s, 1);
 };
 const starterWaiter = keepIdle(starterHelper!);
 const casterTask = runFaladorCaster(casterHelper!, spec.name, () => readyForTeleother, () => done, deadline, ac.signal).then(() => keepIdle(casterHelper!));
 const gateTask = runKaramjaGateHolder(gateHelper!, () => done || passedGate, deadline, ac.signal).then(() => keepIdle(gateHelper!));
 const airTasks = airRunners.map(r => runAirEssenceHelper(r, () => done || airDone, deadline, ac.signal).then(() => keepIdle(r.session)));
 const standingTasks = standingRunners.map(r => runNatureStandingHelper(r, () => done, deadline, ac.signal));
 const feederTasks = feederSessions.map((s, idx) =>
  runNatureGroundFeeder(s, idx, () => passedGate || spec.tick() - start >= 165, () => done, deadline, ac.signal),
 );

 try {
  await skipTutorialGatheringFast(spec, () => spec.tick() >= deadline);
  logPhase(spec, start, 'tutorial_skip');

  const aid = [componentId('options:accept_aid_on'), componentId('options_ld:com_33')];
  await dropItemsFast(spec, new Set(), deadline);
  const setupActs: Promise<unknown>[] = aid.map(c => spec.direct({ type: 'clickComponent', componentId: c, reason: 'SDK' }));
  if (((spec.client as { var?: number[] } | undefined)?.var?.[173] ?? 0) !== 1) {
   setupActs.push(spec.direct({ type: 'clickComponent', componentId: 153, reason: 'SDK' }));
  }
  await Promise.all(setupActs);

  await burstTradeHost(spec, starterHelper!, {
   giveIds: [ITEM_IDS.amulet_of_glory_4, ITEM_IDS.air_talisman, NATURE_TALISMAN_ID, ITEM_IDS.blankrune],
   deadlineTick: deadline,
  });
  logPhase(spec, start, 'lumbridge_trade');

  readyForTeleother = true;
  await acceptTeleotherFalador(spec, Math.min(deadline, spec.tick() + 60));
  logPhase(spec, start, 'teleother_falador');

  const faladorWalker = await sessionWalker(spec);
  const airWalk = await walkPath(
   faladorWalker,
   [{ x: AIR_RUINS_NORTH.x, z: AIR_RUINS_NORTH.z, tol: 1 }],
   { maxTicks: Math.max(10, Math.min(80, deadline - spec.tick())) },
  );
  if (!airWalk.ok) console.log(`AIR_WALK ${airWalk.detail}`);
  if (!airWalk.ok && !nearTile(spec, AIR_RUINS_NORTH.x, AIR_RUINS_NORTH.z, 2)) {
   await navigateWorld(spec, AIR_RUINS_NORTH.x, AIR_RUINS_NORTH.z, 0, Math.max(10, deadline - spec.tick()));
  }
  logPhase(spec, start, 'air_ruins');
  await enterAltarWithTalisman(
   spec,
   ITEM_IDS.air_talisman,
   2452,
   () => {
    const p = playerPos(spec);
    return !!p && p.worldZ > 4500 && p.worldX > 2700;
   },
   deadline,
  );
  const airTalismanSlot = spec.sdk.getInventory().find(i => i.id === ITEM_IDS.air_talisman)?.slot;
  await Promise.all([
   spec.direct({ type: 'walkTo', x: AIR_ALTAR_CRAFTER.x, z: AIR_ALTAR_CRAFTER.z, running: true, reason: 'SDK' }),
   ...(airTalismanSlot !== undefined ? [spec.direct({ type: 'dropItem', slot: airTalismanSlot, reason: 'SDK' })] : []),
  ]);
  if (!nearTile(spec, AIR_ALTAR_CRAFTER.x, AIR_ALTAR_CRAFTER.z, 0)) {
   await runTo(spec, AIR_ALTAR_CRAFTER.x, AIR_ALTAR_CRAFTER.z, 0, 20);
  }
  logPhase(spec, start, 'air_altar_arrive');

  const airAltar = findLocBy(spec, l => l.id === 2478) ?? { x: 2843, z: 4833, id: 2478 };
  await driveCraftAltar(
   spec,
   airRunners,
   { id: airAltar.id, x: airAltar.x, z: airAltar.z },
   ITEM_IDS.airrune,
   AIR_PACK_SIZE,
   () => skillXp(spec, 'Runecraft') >= plan.airTargetXp || skillLevel(spec, 'Runecraft') >= target,
   deadline,
  );
  airDone = true;
  for (const r of airRunners) r.gate.release();
  await waitUntil(spec, () => ((spec.client as { var?: number[] } | undefined)?.var?.[BOT_DELAYED_VARP] ?? 1) !== 2, { timeoutTicks: 5 });
  logPhase(spec, start, `air_altar_done lvl=${skillLevel(spec, 'Runecraft')} xp=${skillXp(spec, 'Runecraft')}`);

  if (skillLevel(spec, 'Runecraft') < target) {
   await rubJewelryTeleport(
    spec,
    GLORY_IDS,
    /karamja/i,
    () => {
     const p = playerPos(spec);
     return !!p && p.level === 0 && p.worldX >= 2905 && p.worldX <= 2930 && p.worldZ >= 3165 && p.worldZ <= 3185;
    },
    deadline,
   );
   logPhase(spec, start, 'glory_karamja');

   const karamjaWalker = await sessionWalker(spec);
   const gateWalk = await walkPath(
    karamjaWalker,
    [
     { x: 2896, z: 3176, tol: 3 },
     { x: 2862, z: 3183, tol: 3 },
     { x: 2832, z: 3182, tol: 3 },
     { x: 2817, z: 3182, tol: 1 },
     { x: 2814, z: 3182, tol: 1 },
    ],
    { maxTicks: Math.max(10, Math.min(90, deadline - spec.tick())), immediateHunterDetours: true },
   );
   if (!gateWalk.ok && (playerPos(spec)?.worldX ?? 3000) >= KARAMJA_MEMBERS_GATE.x) {
    await navigateWorld(spec, 2814, 3182, 0, Math.max(10, deadline - spec.tick()));
   }
   passedGate = true;
   logPhase(spec, start, 'karamja_gate');

   const natureWalk = await walkPath(
    karamjaWalker,
    [
     { x: 2806, z: 3150, tol: 4 },
     { x: 2804, z: 3110, tol: 4 },
     { x: 2808, z: 3065, tol: 4 },
     { x: 2822, z: 3034, tol: 4 },
     { x: 2855, z: 3025, tol: 3 },
     { x: NATURE_RUINS.x, z: NATURE_RUINS.z, tol: 2 },
    ],
    { maxTicks: Math.max(10, Math.min(140, deadline - spec.tick())), immediateHunterDetours: true },
   );
   if (!natureWalk.ok && !nearTile(spec, NATURE_RUINS.x, NATURE_RUINS.z, 2)) {
    await navigateWorld(spec, NATURE_RUINS.x, NATURE_RUINS.z, 0, Math.max(10, deadline - spec.tick()));
   }

   const natureRow = MEMBERS_RC_ALTARS.nature;
   await enterAltarWithTalisman(
    spec,
    natureRow.talismanId,
    natureRow.ruinsId,
    () => {
     const p = playerPos(spec);
     return !!p && Math.floor(p.worldX / 64) === 37 && Math.floor(p.worldZ / 64) === 75;
    },
    deadline,
   );
   const preJunk = spec.sdk.getInventory().slice(0, 4);
   await Promise.all([
    spec.direct({ type: 'walkTo', x: natureRow.crafter.x, z: natureRow.crafter.z, running: true, reason: 'SDK' }),
    ...preJunk.map(i => spec.direct({ type: 'dropItem', slot: i.slot, reason: 'SDK' })),
   ]);
   if (!nearTile(spec, natureRow.crafter.x, natureRow.crafter.z, 0)) {
    await runTo(spec, natureRow.crafter.x, natureRow.crafter.z, 0, 20);
   }
   await dropItemsFast(spec, new Set(), deadline);
   logPhase(spec, start, 'nature_altar_arrive');

   const natureAltar = findLocBy(spec, l => l.id === natureRow.altarId) ?? { x: 2399, z: 4840, id: natureRow.altarId };
   await driveCraftAltar(
    spec,
    standingRunners,
    { id: natureAltar.id, x: natureAltar.x, z: natureAltar.z },
    NATURE_RUNE_ID,
    NATURE_PACK_SIZE,
    () => skillLevel(spec, 'Runecraft') >= target && (target < 99 || skillXp(spec, 'Runecraft') >= goalXp()),
    deadline,
   );
   logPhase(spec, start, `nature_altar_done lvl=${skillLevel(spec, 'Runecraft')} xp=${skillXp(spec, 'Runecraft')}`);
  }

  const level = skillLevel(spec, 'Runecraft');
  const xp = skillXp(spec, 'Runecraft');
  const ok = level >= target && xp >= (target === 99 ? goalXp() : 0);
  const ticks = spec.tick() - start;
  return {
   ok,
   detail: `skill=runecraft mode=nature level=${level} xp=${xp} ticks=${ticks} relogs=${relogs}`,
   ticks,
   level,
   xp,
   relogs,
  };
 } finally {
  done = true;
  airDone = true;
  ac.abort();
  for (const r of [...airRunners, ...standingRunners]) r.gate.release();
  await Promise.allSettled([starterWaiter, casterTask, gateTask, ...airTasks, ...standingTasks, ...feederTasks]);
 }
}

if (import.meta.main) {
 const cfg = parseRunecraftArgs(process.argv.slice(2), process.env);
 const externalSuppliers = parseExternalSuppliers(cfg.env);
 if (cfg.nature) {
  await withSpecialistFleet(cfg.account, cfg.helpers, (spec, helpers) =>
   runRunecraftNature(spec, helpers, { cap: cfg.cap, target: cfg.target, helperCount: cfg.helperCount }),
  );
 } else if (externalSuppliers.length > 0) {
  await withSingleSpecialist(cfg.account, spec =>
   runRunecraftExternal(spec, externalSuppliers, { cap: cfg.cap, target: cfg.target, bursts: cfg.env.RC_BURSTS === '1' }),
  );
 } else {
  await withSpecialistFleet(cfg.account, cfg.helpers, (spec, helpers) =>
   runRunecraftSpecialist(spec, helpers, { cap: cfg.cap, target: cfg.target }),
  );
 }
}

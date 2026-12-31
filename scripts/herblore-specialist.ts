// Fresh-account 1-to-99 Herblore specialist: one trade at Lumbridge, Druidic Ritual (+6,250 XP), then energy, super defence and ranging potions at the Edgeville bank.
import { ownTileWalk } from '../packages/core/src/bank-trip';
import type { Session } from '../packages/core/src/inprocess';
import { sessionWalker, walkPath, type PathDeps } from '../packages/core/src/walk';
import { TUTORIAL_PACK_IDS } from '../packages/workers/src/logistics/specialist-supply';
import { ClientProt } from '../vendor/rs-sdk/server/webclient/src/io/ClientProt';
import {
 assertCatalogItems,
 countItem,
 fastTradeExternalReceive,
 findLocBy,
 findNpcBy,
 GAMES_NECKLACE_IDS,
 GLORY_IDS,
 goalXp,
 ITEM_IDS,
 loadItemCatalog,
 logPhase,
 navigateWorld,
 nearTile,
 parseExternalSuppliers,
 parseSpecialistArgs,
 playerPos,
 skillLevel,
 skillXp,
 TRADE_CONFIRM_ACCEPT,
 TRADE_MAIN_ACCEPT,
 TRADE_OFFER_INV,
 waitTicks,
 waitUntil,
 withSingleSpecialist,
 withSpecialistFleet,
 type SupplyEntry,
} from './fast-skills-lib';

export const KAQEMEEX_SPOT = { x: 2925, z: 3486, level: 0 } as const;
export const HERBLORE_BANK_SPOT = { x: 3094, z: 3491, level: 0 } as const;

const GLORY_SET = new Set<number>(GLORY_IDS);
const CAKE_IDS = [1891, 1893, 1895] as const;
const FOOD_IDS: ReadonlySet<number> = new Set<number>([...CAKE_IDS, 2309, 315]);

export interface HerbloreNotedSupply {
 readonly id: number;
 readonly certId: number;
 readonly count: number;
}

export interface HerblorePotionKind {
 readonly unf: number;
 readonly sec: number;
 readonly xp: number;
 readonly level: number;
 /** Pairs of this potion in the kit, notes and carried pairs together. */
 readonly count: number;
}

// Potions in the order of the run. The kit has no torstol and no kwuarm, which the market does not sell.
export const HERBLORE_POTIONS: readonly HerblorePotionKind[] = [
 { unf: ITEM_IDS.harralandervial, sec: ITEM_IDS.chocolate_dust, xp: 1687.5, level: 26, count: 62 },
 { unf: ITEM_IDS.cadantinevial, sec: ITEM_IDS.white_berries, xp: 3750, level: 66, count: 12 },
 // 208 pairs reach level 99. The other 2 are spare.
 { unf: ITEM_IDS.dwarfweedvial, sec: ITEM_IDS.wine_of_zamorak, xp: 4062.5, level: 72, count: 210 },
];

/** Energy potion pairs that the player carries through the quest and mixes on the way to the bank. */
export const HERBLORE_CARRIED_PAIRS = 7;

export interface HerbloreTrip {
 /** Pairs to withdraw. */
 readonly load: number;
 /** Potions to mix before the next bank click. */
 readonly brew: number;
}

// Each potion that raises a level puts a message in the engine queue. The queue closes one message per tick, and the
// booth stays shut while a message waits. The XP is fixed, so the ticks of the level-ups are known. This table is the
// fastest split of the 275 pairs into trips: no trip ends on a potion that raises a level, if that costs less.
export const HERBLORE_TRIPS: readonly HerbloreTrip[] = (
 [
  [12, 10], [10, 11], [10, 10], [10, 10], [13, 12], [12, 14], [13, 11], [10, 11], [10, 11], [14, 14], [14, 14], [14, 14],
  [14, 13], [10, 10], [10, 10], [10, 10], [10, 10], [13, 14], [14, 14], [14, 14], [14, 14], [14, 13], [10, 11],
 ] as const
).map(([load, brew]) => ({ load, brew }));

export const HERBLORE_NOTED_SUPPLIES: readonly HerbloreNotedSupply[] = HERBLORE_POTIONS.flatMap((p, i) => {
 const count = p.count - (i === 0 ? HERBLORE_CARRIED_PAIRS : 0);
 return [p.unf, p.sec].map(id => ({ id, certId: id + 1, count }));
});

export interface HerbloreBatchPlan {
 give: readonly { id: number; count: number }[];
 returnIds: readonly number[];
}

export const HERBLORE_KIT_BATCH: HerbloreBatchPlan = {
 give: [
  { id: ITEM_IDS.necklace_of_minigames_8, count: 1 },
  { id: ITEM_IDS.raw_beef, count: 1 },
  { id: ITEM_IDS.raw_rat_meat, count: 1 },
  { id: ITEM_IDS.raw_bear_meat, count: 1 },
  { id: ITEM_IDS.raw_chicken, count: 1 },
  { id: ITEM_IDS.amulet_of_glory_4, count: 1 },
  { id: HERBLORE_POTIONS[0]!.unf, count: HERBLORE_CARRIED_PAIRS },
  { id: HERBLORE_POTIONS[0]!.sec, count: HERBLORE_CARRIED_PAIRS },
  // Three bites each: the skeletons and the suit of armour at the cauldron hit a player with 10 Hitpoints.
  { id: CAKE_IDS[0], count: 2 },
  ...HERBLORE_NOTED_SUPPLIES.map(s => ({ id: s.certId, count: s.count })),
 ],
 // The supplier takes the tutorial pack, so the kit fits.
 returnIds: TUTORIAL_PACK_IDS,
};

export const HERBLORE_SUPPLY_BILL: readonly SupplyEntry[] = (() => {
 const counts = new Map<number, number>();
 const baseOf = new Map(HERBLORE_NOTED_SUPPLIES.map(s => [s.certId, s.id]));
 for (const item of HERBLORE_KIT_BATCH.give) {
  const id = baseOf.get(item.id) ?? item.id;
  counts.set(id, (counts.get(id) ?? 0) + item.count);
 }
 const catalog = loadItemCatalog();
 return [...counts.entries()].map(([itemId, count]) => ({
  itemId,
  item: catalog.get(itemId)?.name ?? `Item ${itemId}`,
  count,
 }));
})();

/** What the player keeps after the quest. */
const AFTER_QUEST_IDS: ReadonlySet<number> = new Set<number>([
 ...GLORY_IDS,
 ...HERBLORE_POTIONS.flatMap(p => [p.unf, p.sec]),
 ...HERBLORE_NOTED_SUPPLIES.map(s => s.certId),
]);

async function eatIfHurt(spec: Session, guard?: { lastTick: number }): Promise<void> {
 if ((spec.sdk.getSkill('Hitpoints')?.level ?? 10) > 6) return;
 if (guard) {
  const now = spec.tick();
  if (guard.lastTick === now) return;
  guard.lastTick = now;
 }
 const food = spec.sdk.getInventory().find(i => FOOD_IDS.has(i.id));
 if (food) await spec.direct({ type: 'useInventoryItem', slot: food.slot, optionIndex: 1, reason: 'SDK' });
}

function dialogSawText(spec: Session, re: RegExp): boolean {
 const st = spec.sdk.getState();
 const d = spec.sdk.getDialog();
 if (d?.isOpen) {
  const txt = [d.text ?? '', ...(d.allComponents ?? []).map((c: any) => c.text ?? '')].filter(Boolean).join(' ');
  if (re.test(txt)) return true;
 }
 return (st?.recentDialogs ?? []).some((e: any) => re.test((e.text ?? []).join(' ')));
}

function druidQuestVarp(spec: Session): number {
 return (spec.client as { var?: number[] } | undefined)?.var?.[80] ?? 0;
}

function isRunEnabled(spec: Session): boolean {
 return ((spec.client as { var?: number[] } | undefined)?.var?.[173] ?? 0) === 1;
}

async function createRunSafeWalker(spec: Session): Promise<PathDeps> {
 const base = await sessionWalker(spec);
 // Block Witch's House locked front door so pathing stays on the open street.
 base.blockDoor?.(0, { x: 2901, z: 3473 });
 // sessionWalker.runOn blindly toggles interface 153; guard with varp 173 so repeated walks never toggle run off.
 // Clear live hunter detours/holds in low-risk Burthorpe/Taverley roads (eatIfHurt covers incidental hits).
 return {
  ...base,
  hunters: () => [],
  runOn: async () => {
   if (!isRunEnabled(spec)) {
    await spec.direct({ type: 'clickComponent', componentId: 153, reason: 'SDK' });
   }
  },
 };
}

async function walkLocal(
 spec: Session,
 x: number,
 z: number,
 tol: number,
 deadline: number,
 stop?: () => boolean,
 walkerArg?: PathDeps,
): Promise<void> {
 if (stop?.() || nearTile(spec, x, z, tol, playerPos(spec)?.level ?? 0)) return;
 const walker = walkerArg ?? (await createRunSafeWalker(spec));
 const res = await walkPath(walker, [{ x, z, tol }], { maxTicks: Math.max(10, Math.min(100, deadline - spec.tick())), reclickAt: 10, stop });
 if (!stop?.() && !res.ok && !nearTile(spec, x, z, tol, playerPos(spec)?.level ?? 0)) {
  if ((playerPos(spec)?.worldZ ?? 0) > 9000) {
   while (spec.tick() < deadline && !nearTile(spec, x, z, Math.max(1, tol), playerPos(spec)?.level ?? 0)) {
    await spec.direct({ type: 'walkTo', x, z, running: true, reason: 'SDK' });
    await waitTicks(spec, 1);
   }
  } else {
   await navigateWorld(spec, x, z, playerPos(spec)?.level ?? 0, Math.max(10, deadline - spec.tick()));
  }
 }
}

async function climbLoc(spec: Session, locId: number, x: number, z: number, opRe: RegExp, done: () => boolean, deadline: number): Promise<void> {
 while (spec.tick() < deadline) {
  if (done()) return;
  await eatIfHurt(spec);
  const loc = findLocBy(spec, l => l.id === locId || (l.x === x && l.z === z));
  if (loc && (loc.reachable !== false || [1738, 1740, 1755, 1759].includes(loc.id))) {
   const op = loc.optionsWithIndex?.find(o => opRe.test(o.text))?.opIndex ?? 1;
   await spec.direct({ type: 'interactLoc', x: loc.x, z: loc.z, locId: loc.id, optionIndex: op, reason: 'SDK' });
  } else {
   const door = findLocBy(
    spec,
    l => /door/i.test(l.name) && l.distance <= 6 && !!l.optionsWithIndex?.some(o => /^open$/i.test(o.text)),
   );
   if (door) {
    const op = door.optionsWithIndex?.find(o => /^open$/i.test(o.text))?.opIndex ?? 1;
    await spec.direct({ type: 'interactLoc', x: door.x, z: door.z, locId: door.id, optionIndex: op, reason: 'SDK' });
   } else {
    await spec.direct({ type: 'walkTo', x, z, running: true, reason: 'SDK' });
   }
  }
  await waitTicks(spec, 1);
 }
 throw Error(`climbLoc(${locId} at ${x},${z}) exceeded cap`);
}

const ON_STARTER_ISLAND = (p: { worldX: number; worldZ: number } | null | undefined): boolean =>
 !!p && p.worldX >= 3050 && p.worldX <= 3160 && p.worldZ >= 3050 && p.worldZ <= 3140;

async function skipTutorial2Ticks(spec: Session, deadlineTick: number): Promise<void> {
 const ready = await waitUntil(spec, () => !!playerPos(spec), { timeoutTicks: 20 });
 if (!ready) throw Error('tutorial start player state unobserved');
 let designSent = false;
 let guideClicked = false;
 while (spec.tick() < deadlineTick) {
  const st = spec.sdk.getState();
  const p = st?.player;
  if (p && !ON_STARTER_ISLAND(p) && !st?.dialog?.isOpen && !st?.modalOpen) return;
  if (st?.modalOpen && st.modalInterface === 3559 && !designSent) {
   designSent = true;
   await spec.direct({ type: 'acceptCharacterDesign', reason: 'SDK' });
   const guide = st.nearbyNpcs.find(n => /^runescape guide$/i.test(n.name));
   const op = guide?.optionsWithIndex.find(o => /^talk-to$/i.test(o.text));
   if (guide && op) {
    guideClicked = true;
    await spec.direct({ type: 'interactNpc', npcIndex: guide.index, optionIndex: op.opIndex, reason: 'SDK' });
   }
  } else if (p && ON_STARTER_ISLAND(p)) {
   const dlg = spec.sdk.getDialog();
   if (dlg?.isOpen && !dlg.isWaiting) {
    const yes = dlg.options.find((o: any) => /^yes please[.]?$/i.test(o.text));
    if (yes && dlg.options.every((o: any) => /^(yes please|no, thank you)[.]?$/i.test(o.text))) {
     await spec.direct({ type: 'clickDialogOption', optionIndex: yes.index, reason: 'SDK' });
    } else if (dlg.options.length === 0 || (dlg.options.length === 1 && dlg.options[0]!.buttonType === 6)) {
     await spec.direct({ type: 'clickDialogOption', optionIndex: 0, reason: 'SDK' });
     await spec.direct({ type: 'clickComponent', componentId: 2461, reason: 'SDK' });
    }
   } else if (!guideClicked && designSent) {
    const guide = st?.nearbyNpcs.find(n => /^runescape guide$/i.test(n.name));
    const op = guide?.optionsWithIndex.find(o => /^talk-to$/i.test(o.text));
    if (guide && op) {
     guideClicked = true;
     await spec.direct({ type: 'interactNpc', npcIndex: guide.index, optionIndex: op.opIndex, reason: 'SDK' });
    }
   }
  }
  await waitTicks(spec, 1);
 }
 throw Error('tutorial skip exceeded cap');
}

type BurstToken = 'R' | number;

function sendDialogBurst(spec: Session, tokens: readonly BurstToken[]): boolean {
 const c = spec.client as {
  chatModalId?: number;
  resumedPauseButton?: boolean;
  dialogInputOpen?: boolean;
  writeOpcode?: (op: number) => void;
  out?: { p2(v: number): void };
  flush?: () => void;
 } | undefined;
 if (!c?.writeOpcode || !c.out || typeof c.chatModalId !== 'number' || c.chatModalId === -1 || c.dialogInputOpen) {
  return false;
 }
 const modalId = c.chatModalId;
 for (const tok of tokens.slice(0, 5)) {
  if (tok === 'R') {
   c.writeOpcode(ClientProt.RESUME_PAUSEBUTTON);
   c.out.p2(modalId);
  } else {
   c.writeOpcode(ClientProt.IF_BUTTON);
   c.out.p2(tok);
  }
 }
 c.flush?.();
 c.resumedPauseButton = tokens[tokens.length - 1] === 'R';
 return true;
}

async function talkQuestNpc(
 spec: Session,
 nameRe: RegExp,
 optRes: RegExp[],
 done: () => boolean,
 anchor: { x: number; z: number },
 deadline: number,
 burstBatches?: readonly (readonly BurstToken[])[],
 afterBurst?: () => Promise<void>,
): Promise<void> {
 let batchIdx = 0;
 while (spec.tick() < deadline) {
  if (done()) return;
  await eatIfHurt(spec);
  const d = spec.sdk.getDialog();
  if (d?.isOpen) {
   if (!d.isWaiting) {
    if (burstBatches && batchIdx < burstBatches.length && sendDialogBurst(spec, burstBatches[batchIdx]!)) {
     batchIdx++;
     if (batchIdx >= burstBatches.length && afterBurst) {
      await afterBurst();
     }
    } else {
     const pick = d.options.find((o: any) => optRes.some(r => r.test(o.text)));
     await spec.direct({ type: 'clickDialogOption', optionIndex: pick?.index ?? d.options[0]?.index ?? 0, reason: 'SDK' });
    }
   }
  } else {
   const npc = findNpcBy(spec, n => nameRe.test(n.name));
   if (npc) {
    await spec.direct({ type: 'interactNpc', npcIndex: npc.index, optionIndex: 1, reason: 'SDK' });
   } else {
    await spec.direct({ type: 'walkTo', x: anchor.x, z: anchor.z, running: true, reason: 'SDK' });
   }
  }
  await waitTicks(spec, 1);
 }
 throw Error(`talkQuestNpc(${nameRe.source}) exceeded cap`);
}

async function walkDirect(
 spec: Session,
 x: number,
 z: number,
 tol: number,
 deadline: number,
 stop?: () => boolean,
): Promise<void> {
 while (spec.tick() < deadline && !stop?.() && !nearTile(spec, x, z, tol, playerPos(spec)?.level ?? 0)) {
  const p = playerPos(spec);
  if (p) {
   const dx = x - p.worldX;
   const dz = z - p.worldZ;
   const stepX = p.worldX + Math.max(-12, Math.min(12, dx));
   const stepZ = p.worldZ + Math.max(-12, Math.min(12, dz));
   await spec.direct({ type: 'walkTo', x: stepX, z: stepZ, running: true, reason: 'SDK' });
  }
  await waitTicks(spec, 1);
 }
}

async function rubChainedTeleport(
 spec: Session,
 itemIds: readonly number[],
 choiceRe: RegExp,
 componentId: number,
 arrived: () => boolean,
 deadline: number,
 immediateChoice = false,
 beforeRub?: () => Promise<void>,
): Promise<void> {
 let lastRubTick = -10;
 while (spec.tick() < deadline) {
  if (arrived()) return;
  const st = spec.sdk.getState();
  const d = spec.sdk.getDialog();
  const opt = d?.isOpen && !d.isWaiting ? d.options.find((o: any) => choiceRe.test(o.text)) : undefined;
  if (opt) {
   await spec.direct({ type: 'clickDialogOption', optionIndex: opt.index, reason: 'SDK' });
  } else {
   const item = spec.sdk.getInventory().find(i => itemIds.includes(i.id));
   const age = spec.tick() - lastRubTick;
   if (item && age >= 4) {
    lastRubTick = spec.tick();
    await beforeRub?.();
    await spec.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: 4, reason: 'SDK' });
    if (immediateChoice) {
     await spec.direct({ type: 'clickComponent', componentId, reason: 'SDK' });
    }
   } else if (!immediateChoice && age === 2) {
    // Games necklace has p_delay(1) before opening p_choice2_header; avoid re-rubbing while delay resolves.
    await spec.direct({ type: 'clickComponent', componentId, reason: 'SDK' });
   } else if (d?.isOpen || st?.interface?.isOpen) {
    await spec.direct({ type: 'closeModal', reason: 'SDK' });
   }
  }
  await waitTicks(spec, 1);
 }
 throw Error(`rubChainedTeleport(${componentId}) exceeded cap`);
}

async function completeDruidicRitual(spec: Session, start: number, deadline: number): Promise<string> {
 const eatGuard = { lastTick: -1 };
 const offEat = spec.onTick(() => {
  void eatIfHurt(spec, eatGuard);
 });
 try {
 // Games necklace -> Burthorpe Games Room (2207,4940,0) -> west stairs 4622 -> stairs 4627 -> Burthorpe (2899,3564,0)
 await rubChainedTeleport(
  spec,
  GAMES_NECKLACE_IDS,
  /burthorpe/i,
  2461,
  () => {
   const p = playerPos(spec);
   return !!p && p.worldZ > 4500;
  },
  deadline,
 );

 while (spec.tick() < deadline) {
  const p = playerPos(spec);
  if (p && p.worldZ < 4000) break;
  if (p?.level === 0) {
   const st0 = findLocBy(spec, l => l.id === 4622 && l.x <= 2208);
   if (st0) await spec.direct({ type: 'interactLoc', x: st0.x, z: st0.z, locId: st0.id, optionIndex: 1, reason: 'SDK' });
   else await spec.direct({ type: 'walkTo', x: 2207, z: 4936, running: true, reason: 'SDK' });
  } else {
   const st1 = findLocBy(spec, l => l.id === 4627);
   if (st1) await spec.direct({ type: 'interactLoc', x: st1.x, z: st1.z, locId: st1.id, optionIndex: 1, reason: 'SDK' });
   else await spec.direct({ type: 'walkTo', x: 2206, z: 4934, running: true, reason: 'SDK' });
  }
  await waitTicks(spec, 1);
 }

 const walker = await createRunSafeWalker(spec);

 await walkLocal(spec, KAQEMEEX_SPOT.x, KAQEMEEX_SPOT.z, 2, deadline, () => !!findNpcBy(spec, n => /^kaqemeex$/i.test(n.name) && n.distance <= 15), walker);
 logPhase(spec, start, 'herb_at_kaqemeex');

 await talkQuestNpc(
  spec,
  /^kaqemeex$/i,
  [/search of a quest/i, /will try and help/i],
  () => druidQuestVarp(spec) >= 1 || dialogSawText(spec, /excellent\. go to the village south|fellow.*sanfew|village south|will do\./i),
  { x: 2924, z: 3486 },
  deadline,
  [
   ['R', 'R', 2472, 'R', 'R'],
   ['R', 'R', 2471, 'R'],
  ],
  async () => {
   await spec.direct({ type: 'walkTo', x: 2931, z: 3481, running: true, reason: 'SDK' });
  },
 );
 const tKaq1 = spec.tick() - start;

 await walkLocal(spec, 2898, 3427, 2, deadline, () => !!findLocBy(spec, l => l.id === 1738 && l.reachable !== false && l.distance <= 3), walker);
 logPhase(spec, start, 'herb_at_sanfew1_stairs');
 await climbLoc(spec, 1738, 2898, 3428, /climb-up/i, () => (playerPos(spec)?.level ?? 0) === 1, deadline);
 logPhase(spec, start, 'herb_up_sanfew1');

 await talkQuestNpc(
  spec,
  /^sanfew$/i,
  [/sent to help purify/i, /i'll do that then/i],
  () =>
   druidQuestVarp(spec) >= 2 ||
   (spec.sdk.getDialog()?.options?.some((o: any) => /where can i find/i.test(o.text)) ?? false) ||
   dialogSawText(spec, /well thank you very much|ok, i'll do that then|where can i find/i),
  { x: 2897, z: 3426 },
  deadline,
  [['R', 2461, 'R', 'R', 'R']],
  async () => {
   const st1 = findLocBy(spec, l => l.id === 1740 || (l.x === 2898 && l.z === 3428));
   if (st1) {
    const op = st1.optionsWithIndex?.find(o => /climb-down/i.test(o.text))?.opIndex ?? 1;
    await spec.direct({ type: 'interactLoc', x: st1.x, z: st1.z, locId: st1.id, optionIndex: op, reason: 'SDK' });
   }
  },
 );
 const tSan1 = spec.tick() - start;

 await climbLoc(spec, 1740, 2898, 3428, /climb-down/i, () => (playerPos(spec)?.level ?? 1) === 0, deadline);
 logPhase(spec, start, 'herb_down_sanfew1');
 await walkLocal(spec, 2884, 3398, 2, deadline, () => !!findLocBy(spec, l => l.id === 1759 && l.reachable !== false && l.distance <= 2), walker);
 await climbLoc(spec, 1759, 2884, 3397, /climb-down/i, () => (playerPos(spec)?.worldZ ?? 0) > 9000, deadline);
 const tDung = spec.tick() - start;
 logPhase(spec, start, 'herb_in_dungeon');

 const insideRoom = () => {
  const p = playerPos(spec);
  return !!p && p.worldZ > 9000 && p.worldX >= 2889;
 };
 const findOpenableCaulDoor = () =>
  findLocBy(spec, l => (l.id === 2143 || l.id === 2144) && l.x === 2889 && !!l.optionsWithIndex?.some(o => /open/i.test(o.text)));
 const caulInRes = await walkPath(
  walker,
  [{ x: 2885, z: 9828, tol: 1 }, { x: 2888, z: 9831, tol: 0 }],
  { maxTicks: Math.max(10, Math.min(40, deadline - spec.tick())), reclickAt: 10, stop: () => (playerPos(spec)?.worldZ ?? 0) >= 9830 && (playerPos(spec)?.worldX ?? 0) >= 2887 },
 );
 if (!caulInRes.ok && (playerPos(spec)?.worldZ ?? 0) < 9830) {
  await walkDirect(spec, 2888, 9831, 1, deadline, () => (playerPos(spec)?.worldZ ?? 0) >= 9830);
 }
 logPhase(spec, start, 'herb_at_caul_door');

 const meatPairs = [
  { raw: ITEM_IDS.raw_beef, ench: 522 },
  { raw: ITEM_IDS.raw_rat_meat, ench: 523 },
  { raw: ITEM_IDS.raw_bear_meat, ench: 524 },
  { raw: ITEM_IDS.raw_chicken, ench: 525 },
 ] as const;
 while (spec.tick() < deadline && !insideRoom()) {
  await eatIfHurt(spec, eatGuard);
  const door = findOpenableCaulDoor();
  if (door) {
   const op = door.optionsWithIndex?.find(o => /open/i.test(o.text))?.opIndex ?? 1;
   await spec.direct({ type: 'interactLoc', x: door.x, z: door.z, locId: door.id, optionIndex: op, reason: 'SDK' });
   await waitTicks(spec, 1);
  } else {
   await spec.direct({ type: 'walkTo', x: 2892, z: 9831, running: true, reason: 'SDK' });
   await waitTicks(spec, 1);
   break;
  }
 }
 logPhase(spec, start, 'herb_inside_caul');

 while (spec.tick() < deadline) {
  await eatIfHurt(spec, eatGuard);
  const inv = spec.sdk.getInventory();
  const pending = meatPairs.filter(m => countItem(inv, m.ench) === 0);
  if (!pending.length) break;
  const p = playerPos(spec);
  const adjacent = !!p && Math.max(Math.abs(p.worldX - 2893), Math.abs(p.worldZ - 9831)) <= 1;
  if (!adjacent) {
   await spec.direct({ type: 'walkTo', x: 2892, z: 9831, running: true, reason: 'SDK' });
  } else {
   const slotsToDip = pending
    .map(m => inv.find(i => i.id === m.raw))
    .filter((i): i is NonNullable<typeof i> => !!i)
    .slice(0, 4);
   await Promise.all(
    slotsToDip.map(slotItem => spec.direct({ type: 'useItemOnLoc', itemSlot: slotItem.slot, x: 2893, z: 9831, locId: 2142, reason: 'SDK' })),
   );
  }
  await waitTicks(spec, 1);
 }

 logPhase(spec, start, 'herb_meats_dipped');
 while (spec.tick() < deadline && insideRoom()) {
  await eatIfHurt(spec, eatGuard);
  const door = findOpenableCaulDoor();
  if (door) {
   const op = door.optionsWithIndex?.find(o => /open/i.test(o.text))?.opIndex ?? 1;
   await spec.direct({ type: 'interactLoc', x: door.x, z: door.z, locId: door.id, optionIndex: op, reason: 'SDK' });
   await waitTicks(spec, 1);
  } else {
   await spec.direct({ type: 'walkTo', x: 2886, z: 9810, running: true, reason: 'SDK' });
   await waitTicks(spec, 1);
   break;
  }
 }
 const tCaul = spec.tick() - start;

 logPhase(spec, start, 'herb_out_of_room');
 const caulOutRes = await walkPath(
  walker,
  [{ x: 2886, z: 9810, tol: 1 }, { x: 2884, z: 9798, tol: 1 }],
  { maxTicks: Math.max(10, Math.min(40, deadline - spec.tick())), reclickAt: 10, stop: () => (playerPos(spec)?.worldZ ?? 9999) <= 9802 },
 );
 if (!caulOutRes.ok && (playerPos(spec)?.worldZ ?? 9999) > 9808) {
  await walkDirect(spec, 2884, 9798, 1, deadline, () => (playerPos(spec)?.worldZ ?? 9999) <= 9808);
 }
 await climbLoc(spec, 1755, 2884, 9797, /climb-up/i, () => (playerPos(spec)?.worldZ ?? 9999) < 9000, deadline);
 logPhase(spec, start, 'herb_out_of_dungeon');
 await walkLocal(spec, 2898, 3427, 2, deadline, () => !!findLocBy(spec, l => l.id === 1738 && l.reachable !== false && l.distance <= 3), walker);
 await climbLoc(spec, 1738, 2898, 3428, /climb-up/i, () => (playerPos(spec)?.level ?? 0) === 1, deadline);

 await talkQuestNpc(
  spec,
  /^sanfew$/i,
  [],
  () => druidQuestVarp(spec) >= 3 || [522, 523, 524, 525].every(id => countItem(spec.sdk.getInventory(), id) === 0),
  { x: 2897, z: 3426 },
  deadline,
  [['R', 'R', 'R', 'R']],
  async () => {
   const st1 = findLocBy(spec, l => l.id === 1740 || (l.x === 2898 && l.z === 3428));
   if (st1) {
    const op = st1.optionsWithIndex?.find(o => /climb-down/i.test(o.text))?.opIndex ?? 1;
    await spec.direct({ type: 'interactLoc', x: st1.x, z: st1.z, locId: st1.id, optionIndex: op, reason: 'SDK' });
   }
  },
 );
 const tSan2 = spec.tick() - start;

 await climbLoc(spec, 1740, 2898, 3428, /climb-down/i, () => (playerPos(spec)?.level ?? 1) === 0, deadline);
 // Drop the spent necklace and the food while running back to Kaqemeex.
 const offDrop = spec.onTick(() => {
  if (spec.sdk.getState()?.dialog?.isOpen) return;
  const slots = spec.sdk.getInventory().filter(i => !AFTER_QUEST_IDS.has(i.id)).slice(0, 4).map(i => i.slot);
  for (const slot of slots) void spec.direct({ type: 'dropItem', slot, reason: 'SDK' });
 });
 try {
  await walkLocal(
   spec,
   KAQEMEEX_SPOT.x,
   KAQEMEEX_SPOT.z - 1,
   1,
   deadline,
   () =>
    spec.sdk.getInventory().every(i => AFTER_QUEST_IDS.has(i.id)) &&
    !!findNpcBy(spec, n => /^kaqemeex$/i.test(n.name) && n.distance <= 15),
   walker,
  );
 } finally {
  offDrop();
 }

 await talkQuestNpc(
  spec,
  /^kaqemeex$/i,
  [],
  () => skillXp(spec, 'Herblore') >= 6250,
  { x: 2924, z: 3486 },
  deadline,
  [['R']],
 );
 logPhase(spec, start, `herb_druid_done lvl=${skillLevel(spec, 'Herblore')}`);
 return `k1=${tKaq1},s1=${tSan1},dg=${tDung},cl=${tCaul},s2=${tSan2}`;
 } finally {
  offEat();
 }
}

interface PackItem {
 readonly id: number;
 readonly slot: number;
 readonly count: number;
}

/** The pairs in the pack, the lowest potion first. */
export function heldPairs(inv: readonly PackItem[]): { unf: number; sec: number }[] {
 return HERBLORE_POTIONS.flatMap(p => {
  const unfs = inv.filter(i => i.id === p.unf);
  const secs = inv.filter(i => i.id === p.sec);
  return unfs.slice(0, secs.length).map((u, k) => ({ unf: u.slot, sec: secs[k]!.slot }));
 });
}

async function mixPairs(spec: Session, pairs: readonly { unf: number; sec: number }[]): Promise<void> {
 await Promise.all(pairs.map(p => spec.direct({ type: 'useItemOnItem', sourceSlot: p.unf, targetSlot: p.sec, reason: 'SDK' })));
}

async function clickBankBooth(spec: Session): Promise<boolean> {
 const booth = findLocBy(spec, l => /bank booth/i.test(l.name) && !!l.optionsWithIndex?.some(o => /use-quickly/i.test(o.text)));
 if (!booth) return false;
 const op = booth.optionsWithIndex?.find(o => /use-quickly/i.test(o.text))?.opIndex ?? 2;
 await spec.direct({ type: 'interactLoc', x: booth.x, z: booth.z, locId: booth.id, optionIndex: op, reason: 'SDK' });
 return true;
}

/** Teleports to Edgeville and opens the bank. The carried pairs are mixed on the way, so their level-up messages close during the walk. */
async function teleportToBank(spec: Session, deadline: number): Promise<void> {
 // Amulet of glory has no p_delay before p_choice5_header: 3 potions, the rub and Edgeville (2494) go in one tick.
 await rubChainedTeleport(
  spec,
  GLORY_IDS,
  /edgeville/i,
  2494,
  () => {
   const p = playerPos(spec);
   return !!p && p.worldX > 3060 && p.worldZ > 3460 && p.worldZ < 4000;
  },
  deadline,
  true,
  () => mixPairs(spec, heldPairs(spec.sdk.getInventory()).slice(0, 3)),
 );
 while (spec.tick() < deadline) {
  const st = spec.sdk.getState();
  if (st?.bank?.isOpen) return;
  const inv = spec.sdk.getInventory();
  const pairs = heldPairs(inv).slice(0, 4);
  await mixPairs(spec, pairs);
  const glory = pairs.length < 4 ? inv.find(i => GLORY_SET.has(i.id)) : undefined;
  if (glory) await spec.direct({ type: 'dropItem', slot: glory.slot, reason: 'SDK' });
  // The booth click comes last: a use or a drop clears the interaction. A plain walk does not start while a message waits.
  if (!(await clickBankBooth(spec))) {
   await spec.direct({ type: 'walkTo', x: HERBLORE_BANK_SPOT.x, z: HERBLORE_BANK_SPOT.z, running: true, reason: 'SDK' });
  }
  await waitTicks(spec, 1);
 }
 throw Error('teleportToBank exceeded cap');
}

/** Pairs of each potion among the first n pairs of the kit. */
export function pairsUpTo(n: number): number[] {
 let rest = n;
 return HERBLORE_POTIONS.map(p => {
  const take = Math.min(rest, p.count);
  rest -= take;
  return take;
 });
}

export type BankAct =
 | { readonly kind: 'deposit'; readonly slot: number; readonly packets: 1 }
 | { readonly kind: 'withdraw'; readonly id: number; readonly slot: number; readonly amount: number; readonly packets: 1 | 2 };

/** The bank packets that take the pack to `want` pairs of each potion. The second item of the last potion fills the pack. */
export function planBankActs(inv: readonly PackItem[], bank: readonly PackItem[], want: readonly number[]): BankAct[] {
 const acts: BankAct[] = [];
 const keep = new Set<number>(HERBLORE_POTIONS.flatMap((p, k) => (want[k]! > 0 ? [p.unf, p.sec] : [])));
 const seen = new Set<number>();
 for (const item of inv) {
  if (keep.has(item.id) || seen.has(item.id)) continue;
  seen.add(item.id);
  acts.push({ kind: 'deposit', slot: item.slot, packets: 1 });
 }
 // The items of this trip go to the bank first.
 const urgent = new Set(HERBLORE_NOTED_SUPPLIES.filter(s => keep.has(s.id)).map(s => s.certId));
 const idAt = new Map(inv.map(i => [i.slot, i.id]));
 acts.sort((a, b) => Number(urgent.has(idAt.get(b.slot)!)) - Number(urgent.has(idAt.get(a.slot)!)));

 const last = want.reduce((best, n, k) => (n > 0 ? k : best), -1);
 const take = (id: number, need: number, fill: boolean) => {
  const row = bank.find(i => i.id === id);
  if (!row || need <= 0) return;
  if (fill || need >= row.count) acts.push({ kind: 'withdraw', id, slot: row.slot, amount: -1, packets: 1 });
  else acts.push({ kind: 'withdraw', id, slot: row.slot, amount: need, packets: need === 1 || need === 5 || need === 10 ? 1 : 2 });
 };
 HERBLORE_POTIONS.forEach((p, k) => {
  if (want[k]! <= 0) return;
  take(p.unf, want[k]! - countItem(inv, p.unf), false);
  take(p.sec, want[k]! - countItem(inv, p.sec), k === last);
 });
 return acts;
}

const BANK_MAIN_INV = 5382;

async function sendBankAct(spec: Session, act: BankAct): Promise<void> {
 if (act.kind === 'deposit') {
  await spec.direct({ type: 'bankDeposit', slot: act.slot, amount: -1, reason: 'SDK' });
 } else if (act.packets === 1) {
  await spec.direct({ type: 'bankWithdraw', slot: act.slot, amount: act.amount, reason: 'SDK' });
 } else {
  // Withdraw X and its count in one tick. The SDK action waits for the count box, which takes one more tick.
  const c = spec.client as { writeOpcode?: (op: number) => void; out?: { p2(v: number): void; p4(v: number): void }; flush?: () => void } | undefined;
  if (!c?.writeOpcode || !c.out) {
   await spec.direct({ type: 'bankWithdraw', slot: act.slot, amount: act.amount, reason: 'SDK' });
   return;
  }
  c.writeOpcode(ClientProt.INV_BUTTON5);
  c.out.p2(act.id);
  c.out.p2(act.slot);
  c.out.p2(BANK_MAIN_INV);
  c.writeOpcode(ClientProt.RESUME_P_COUNTDIALOG);
  c.out.p4(act.amount);
  c.flush?.();
 }
}

/** Loads the pack for one trip. Returns after the tick that sent the last bank packet. */
async function loadTrip(spec: Session, want: readonly number[], brew: number, deadline: number): Promise<void> {
 while (spec.tick() < deadline) {
  const st = spec.sdk.getState();
  if (!st?.bank?.isOpen) {
   await clickBankBooth(spec);
   await waitTicks(spec, 1);
   continue;
  }
  const inv = spec.sdk.getInventory();
  const acts = planBankActs(inv, st.bank.items ?? [], want);
  let packets = 0;
  let sent = 0;
  for (const act of acts) {
   if (packets + act.packets > 5) break;
   packets += act.packets;
   sent++;
   await sendBankAct(spec, act);
  }
  const loaded = HERBLORE_POTIONS.every((p, k) => {
   const has = (id: number) => countItem(inv, id) >= want[k]! || acts.some((a, i) => i < sent && a.kind === 'withdraw' && a.id === id);
   return want[k]! <= 0 || (has(p.unf) && has(p.sec));
  });
  const done = sent === acts.length && loaded;
  if (done && packets < 5) {
   // The own-tile walk closes the bank at once, so pairs from the last trip can be mixed in this tick too.
   await ownTileWalk(spec);
   await mixPairs(spec, heldPairs(inv).slice(0, Math.min(brew, 4 - packets)));
  }
  await waitTicks(spec, 1);
  if (done) return;
 }
 throw Error('herblore bank load exceeded cap');
}

/** Mixes until `keep` pairs are left, with the bank click in the tick of the last potions. */
async function brewTrip(spec: Session, keep: number, target: number, last: boolean, deadline: number): Promise<void> {
 while (spec.tick() < deadline) {
  if (skillLevel(spec, 'Herblore') >= target) return;
  const pairs = heldPairs(spec.sdk.getInventory());
  const left = pairs.length - keep;
  const bankOpen = !!spec.sdk.getState()?.bank?.isOpen;
  if (left <= 0) {
   if (last || bankOpen) return;
   await clickBankBooth(spec);
  } else if (bankOpen) {
   await ownTileWalk(spec);
   await mixPairs(spec, pairs.slice(0, Math.min(4, left)));
  } else {
   await mixPairs(spec, pairs.slice(0, Math.min(5, left)));
   if (left <= 4 && !last) await clickBankBooth(spec);
  }
  await waitTicks(spec, 1);
 }
 throw Error('herblore brewing exceeded cap');
}

async function fastInProcessHerbloreTrade(
 spec: Session,
 helper: Session,
 giveIds: readonly number[],
 deadlineTick: number,
): Promise<void> {
 const begin = spec.tick();
 const helperLower = helper.name.toLowerCase();
 const specLower = spec.name.toLowerCase();
 const giveSet = new Set(giveIds);
 // The tutorial items go to the helper in the same trade, so the kit fits.
 const spareSlots = (offered: readonly { id: number }[]) =>
  spec.sdk.getInventory().filter(i => TUTORIAL_PACK_IDS.includes(i.id) && !offered.some(o => o.id === i.id)).map(i => i.slot);
 let sawConfirm = false;
 let lastReqTick = -10;

 while (spec.tick() < deadlineTick) {
  const st = spec.sdk.getTradeState();
  const ht = helper.sdk.getTradeState();

  if (!st.isOpen && !ht.isOpen) {
   if (giveIds.every(id => countItem(helper.sdk.getInventory(), id) === 0)) {
    console.log(`TRADE_TICKS helper=${helper.name} at=${begin} ticks=${spec.tick() - begin}`);
    return;
   }
   if (sawConfirm) {
    // A closed confirm screen with the items still held: allow one tick for the inventory update, then trade again.
    sawConfirm = false;
    await Promise.all([waitTicks(spec, 1), waitTicks(helper, 1)]);
    continue;
   }
   const hTarget = spec.sdk.getNearbyPlayers().find(p => p.name.toLowerCase() === helperLower);
   const sTarget = helper.sdk.getNearbyPlayers().find(p => p.name.toLowerCase() === specLower);
   const acts: Promise<unknown>[] = [];
   if (sTarget && hTarget && spec.tick() - lastReqTick >= 2) {
    lastReqTick = spec.tick();
    // A drop clears the interaction, so the drops go before the request.
    await Promise.all(spareSlots([]).slice(0, 4).map(slot => spec.direct({ type: 'dropItem', slot, reason: 'SDK' })));
    acts.push(helper.direct({ type: 'interactPlayer', playerIndex: sTarget.index, optionIndex: 4, reason: 'SDK' }));
    acts.push(spec.direct({ type: 'interactPlayer', playerIndex: hTarget.index, optionIndex: 4, reason: 'SDK' }));
   } else if (!sTarget || !hTarget) {
    const tp = playerPos(spec);
    if (tp) acts.push(helper.direct({ type: 'walkTo', x: tp.worldX + 1, z: tp.worldZ, running: true, reason: 'SDK' }));
   }
   if (acts.length) await Promise.all(acts);
   await Promise.all([waitTicks(spec, 1), waitTicks(helper, 1)]);
   continue;
  }

  if (st.screen === 'confirm' || ht.screen === 'confirm') {
   sawConfirm = true;
   const acts: Promise<unknown>[] = [];
   if (ht.isOpen && ht.screen === 'confirm' && !ht.myAccepted) {
    acts.push(helper.direct({ type: 'clickComponent', componentId: TRADE_CONFIRM_ACCEPT, reason: 'SDK' }));
   }
   if (st.isOpen && st.screen === 'confirm' && !st.myAccepted) {
    acts.push(spec.direct({ type: 'clickComponent', componentId: TRADE_CONFIRM_ACCEPT, reason: 'SDK' }));
   }
   if (acts.length) await Promise.all(acts);
   await Promise.all([waitTicks(spec, 1), waitTicks(helper, 1)]);
   if (!spec.sdk.getTradeState().isOpen && !helper.sdk.getTradeState().isOpen && giveIds.every(id => countItem(helper.sdk.getInventory(), id) === 0)) {
    console.log(`TRADE_TICKS helper=${helper.name} at=${begin} ticks=${spec.tick() - begin}`);
    return;
   }
   continue;
  }

  const hActs: Promise<unknown>[] = [];
  const sActs: Promise<unknown>[] = [];
  const alreadyOffered = new Set(ht.myOffer.map(o => o.id));
  const remaining: number[] = [];
  const seenRem = new Set<number>();
  for (const item of helper.sdk.getInventory()) {
   if (giveSet.has(item.id) && !alreadyOffered.has(item.id) && !seenRem.has(item.id)) {
    seenRem.add(item.id);
    remaining.push(item.slot);
   }
  }
  const maxOffer = remaining.length > 4 ? 5 : 4;
  const batchOffer = remaining.slice(0, maxOffer);
  for (const slot of batchOffer) {
   hActs.push(helper.direct({ type: 'clickComponentWithOption', componentId: TRADE_OFFER_INV, optionIndex: 4, slot, reason: 'SDK' }));
  }
  const allOffered = remaining.length <= batchOffer.length;
  if (allOffered && batchOffer.length <= 4 && !ht.myAccepted) {
   hActs.push(helper.direct({ type: 'clickComponent', componentId: TRADE_MAIN_ACCEPT, reason: 'SDK' }));
  }
  if (allOffered && batchOffer.length === 0 && ht.myAccepted) {
   hActs.push(helper.direct({ type: 'clickComponent', componentId: TRADE_CONFIRM_ACCEPT, reason: 'SDK' }));
  }
  const seenUnique = new Set(st.theirOffer.map(x => x.id)).size;
  const spares = st.isOpen ? spareSlots(st.myOffer).slice(0, 5) : [];
  for (const slot of spares) {
   sActs.push(spec.direct({ type: 'clickComponentWithOption', componentId: TRADE_OFFER_INV, optionIndex: 4, slot, reason: 'SDK' }));
  }
  if (spares.length === 0 && allOffered && batchOffer.length === 0 && !st.myAccepted && seenUnique >= giveIds.length) {
   sActs.push(spec.direct({ type: 'clickComponent', componentId: TRADE_MAIN_ACCEPT, reason: 'SDK' }));
   if (ht.myAccepted) {
    sActs.push(spec.direct({ type: 'clickComponent', componentId: TRADE_CONFIRM_ACCEPT, reason: 'SDK' }));
   }
  }
  if (hActs.length) await Promise.all(hActs);
  if (sActs.length) await Promise.all(sActs);
  await Promise.all([waitTicks(spec, 1), waitTicks(helper, 1)]);
 }
 throw Error(`fastInProcessHerbloreTrade(${helper.name}) exceeded cap`);
}

async function executeHerbloreLoop(
 spec: Session,
 target: number,
 start: number,
 deadline: number,
 receiveKit: () => Promise<void>,
): Promise<{ ok: boolean; detail: string; ticks: number; level: number; xp: number }> {
 let trLast = skillXp(spec, 'Herblore');
 spec.onTick(() => {
  const st = spec.sdk.getState();
  const p = playerPos(spec);
  const xpNow = skillXp(spec, 'Herblore');
  const inv = spec.sdk.getInventory();
  console.log(`TR ${spec.tick() - start} ${p?.worldX},${p?.worldZ},${p?.level} ${st?.bank?.isOpen ? 'B' : '-'}${st?.dialog?.isOpen ? 'D' : '-'}${st?.modalOpen ? 'M' : '-'} L${skillLevel(spec, 'Herblore')} +${xpNow - trLast} inv=${inv.length} e=${st?.player?.runEnergy} hp=${spec.sdk.getSkill('Hitpoints')?.level} pairs=${heldPairs(inv).length} kinds=${[...new Set(inv.map(i => i.id))].slice(0, 9).join('/')}`);
  trLast = xpNow;
 });
 await skipTutorial2Ticks(spec, deadline);
 await receiveKit();
 const tradeEnd = spec.tick() - start;

 const druidTrace = await completeDruidicRitual(spec, start, deadline);
 const druidTicks = spec.tick() - start;

 await teleportToBank(spec, deadline);
 const bankAt = spec.tick() - start;
 logPhase(spec, start, `herb_at_bank lvl=${skillLevel(spec, 'Herblore')}`);

 const total = HERBLORE_POTIONS.reduce((n, p) => n + p.count, 0);
 let loaded = HERBLORE_CARRIED_PAIRS;
 let brewed = HERBLORE_CARRIED_PAIRS;
 let loadTicks = 0;
 let brewTicks = 0;
 for (let i = 0; skillLevel(spec, 'Herblore') < target; i++) {
  // After the table, the spare pairs make up for a potion that did not mix.
  const trip = HERBLORE_TRIPS[i] ?? { load: Math.min(14, total - loaded), brew: Math.min(14, total - brewed) };
  if (trip.load <= 0 && trip.brew <= 0) break;
  loaded += trip.load;
  const to = pairsUpTo(loaded);
  const from = pairsUpTo(brewed);
  const t0 = spec.tick();
  await loadTrip(spec, to.map((n, k) => n - from[k]!), trip.brew, deadline);
  const t1 = spec.tick();
  brewed += trip.brew;
  await brewTrip(spec, loaded - brewed, target, i === HERBLORE_TRIPS.length - 1, deadline);
  loadTicks += t1 - t0;
  brewTicks += spec.tick() - t1;
 }

 const level = skillLevel(spec, 'Herblore');
 const xp = skillXp(spec, 'Herblore');
 const ok = level >= target && xp >= (target === 99 ? goalXp() : 0);
 const ticks = spec.tick() - start;
 return {
  ok,
  detail: `skill=herblore level=${level} xp=${xp} ticks=${ticks} trade=${tradeEnd} druid=${druidTicks} bankAt=${bankAt} load=${loadTicks} brew=${brewTicks} (${druidTrace})`,
  ticks,
  level,
  xp,
 };
}

export async function runHerbloreSpecialist(
 spec: Session,
 helpers: readonly Session[],
 opts: { cap: number; target?: number },
): Promise<{ ok: boolean; detail: string; ticks: number; level: number; xp: number }> {
 assertCatalogItems(HERBLORE_SUPPLY_BILL);
 const helper = helpers[0];
 if (!helper) throw Error('herblore specialist requires 1 helper, got 0');
 const start = spec.tick();
 const deadline = start + opts.cap;
 return executeHerbloreLoop(spec, opts.target ?? 99, start, deadline, () =>
  fastInProcessHerbloreTrade(spec, helper, HERBLORE_KIT_BATCH.give.map(g => g.id), deadline),
 );
}

export async function runHerbloreExternal(
 spec: Session,
 supplierNames: readonly string[],
 opts: { cap: number; target?: number },
): Promise<{ ok: boolean; detail: string; ticks: number; level: number; xp: number }> {
 assertCatalogItems(HERBLORE_SUPPLY_BILL);
 if (!supplierNames.length) throw Error('herblore external mode requires at least 1 supplier');
 const start = spec.tick();
 const deadline = start + opts.cap;
 return executeHerbloreLoop(spec, opts.target ?? 99, start, deadline, () =>
  fastTradeExternalReceive(spec, supplierNames, {
   acceptOffer: offer => HERBLORE_KIT_BATCH.give.every(g => countItem(offer, g.id) >= g.count),
   returnIds: HERBLORE_KIT_BATCH.returnIds,
   // Four drops go with the trade request. The other tutorial items go into the offer.
   dropUnwanted: new Set(),
   minFreeSlots: 14,
   deadlineTick: deadline,
  }).then(() => {}),
 );
}

if (import.meta.main) {
 const cfg = parseSpecialistArgs(process.argv.slice(2), process.env, { cap: 600, target: 99, defaultHelpers: 1 });
 const externalSuppliers = parseExternalSuppliers(cfg.env);
 if (externalSuppliers.length > 0) {
  await withSingleSpecialist(cfg.account, spec => runHerbloreExternal(spec, externalSuppliers, { cap: cfg.cap, target: cfg.target }));
 } else {
  await withSpecialistFleet(cfg.account, cfg.helpers, (spec, helpers) =>
   runHerbloreSpecialist(spec, helpers, { cap: cfg.cap, target: cfg.target }),
  );
 }
}

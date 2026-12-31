// Fresh-account 1-to-99 Crafting specialist using unnoted companion gem exchanges and 5-per-tick cutting.
import { ownTileWalk } from '../packages/core/src/bank-trip';
import type { Session } from '../packages/core/src/inprocess';
import {
 assertCatalogItems,
 countItem,
 dropItemsFast,
 fastTradeExternalReceive,
 GLORY_IDS,
 goalXp,
 ITEM_IDS,
 levelForXp,
 logPhase,
 parseExternalSuppliers,
 parseSpecialistArgs,
 playerPos,
 rubChainedTeleport,
 skillLevel,
 skillXp,
 TRADE_CONFIRM_ACCEPT,
 TRADE_MAIN_ACCEPT,
 TRADE_OFFER_INV,
 waitTicks,
 waitUntil,
 withSingleSpecialist,
 withSpecialistFleet,
 xpForLevel,
 type SupplyEntry,
} from './fast-skills-lib';
import { TUTORIAL_PACK_IDS } from '../packages/workers/src/logistics/specialist-supply';
import { craftAtEdgevilleBank, cutOpals, EDGE_GEMS, EDGE_GIVE, EDGE_OPALS } from './crafting-edge-route';
import { sumCounts } from '../packages/core/src/inventory-count';

export interface CraftingGemTier {
 id: number;
 cutId: number;
 level: number;
 xp: number;
 name: string;
}

export const CRAFTING_GEMS: readonly CraftingGemTier[] = [
 { id: ITEM_IDS.uncut_opal, cutId: ITEM_IDS.opal, level: 1, xp: 375, name: 'opal' },
 { id: ITEM_IDS.uncut_jade, cutId: ITEM_IDS.jade, level: 13, xp: 500, name: 'jade' },
 { id: ITEM_IDS.uncut_red_topaz, cutId: ITEM_IDS.red_topaz, level: 16, xp: 625, name: 'red_topaz' },
 { id: ITEM_IDS.uncut_sapphire, cutId: ITEM_IDS.sapphire, level: 20, xp: 1250, name: 'sapphire' },
 { id: ITEM_IDS.uncut_emerald, cutId: ITEM_IDS.emerald, level: 27, xp: 1687.5, name: 'emerald' },
 { id: ITEM_IDS.uncut_ruby, cutId: ITEM_IDS.ruby, level: 34, xp: 2125, name: 'ruby' },
 { id: ITEM_IDS.uncut_diamond, cutId: ITEM_IDS.diamond, level: 43, xp: 2687.5, name: 'diamond' },
 { id: ITEM_IDS.uncut_dragonstone, cutId: ITEM_IDS.dragonstone, level: 55, xp: 3437.5, name: 'dragonstone' },
];

export interface CraftingBatchPlan {
 give: readonly { id: number; count: number }[];
 returnIds: readonly number[];
}

export const CRAFTING_BATCHES: readonly CraftingBatchPlan[] = [
 {
  give: [
   { id: ITEM_IDS.chisel, count: 1 },
   { id: ITEM_IDS.uncut_opal, count: 18 },
   { id: ITEM_IDS.uncut_sapphire, count: 3 },
   { id: ITEM_IDS.uncut_emerald, count: 6 },
  ],
  returnIds: [],
 },
 {
  give: [
   { id: ITEM_IDS.uncut_ruby, count: 3 },
   { id: ITEM_IDS.uncut_diamond, count: 9 },
   { id: ITEM_IDS.uncut_dragonstone, count: 15 },
  ],
  returnIds: [
   ITEM_IDS.opal,
   1633,
   ITEM_IDS.sapphire,
   ITEM_IDS.emerald,
  ],
 },
 ...Array.from({ length: 9 }, (_, idx): CraftingBatchPlan => ({
  give: [{ id: ITEM_IDS.uncut_dragonstone, count: 27 }],
  returnIds:
   idx === 0
    ? [ITEM_IDS.ruby, ITEM_IDS.diamond, ITEM_IDS.dragonstone]
    : [ITEM_IDS.dragonstone],
 })),
 {
  give: [{ id: ITEM_IDS.uncut_dragonstone, count: 19 }],
  returnIds: [ITEM_IDS.dragonstone],
 },
];

export const CRAFTING_SUPPLY_BILL: readonly SupplyEntry[] = [
 { itemId: ITEM_IDS.chisel, item: 'Chisel', count: 1 },
 { itemId: ITEM_IDS.uncut_opal, item: 'Uncut opal', count: 18 },
 { itemId: ITEM_IDS.uncut_sapphire, item: 'Uncut sapphire', count: 3 },
 { itemId: ITEM_IDS.uncut_emerald, item: 'Uncut emerald', count: 6 },
 { itemId: ITEM_IDS.uncut_ruby, item: 'Uncut ruby', count: 3 },
 { itemId: ITEM_IDS.uncut_diamond, item: 'Uncut diamond', count: 9 },
 { itemId: ITEM_IDS.uncut_dragonstone, item: 'Uncut dragonstone', count: 277 },
];

// Multi-helper unnoted Hybrid plan using all 165 GE Dragonstones + 152 Diamonds (347 total gems, 13 batches).
export const CRAFTING_HYBRID_BATCHES: readonly CraftingBatchPlan[] = [
 CRAFTING_BATCHES[0]!,
 {
  give: [
   { id: ITEM_IDS.uncut_ruby, count: 3 },
   { id: ITEM_IDS.uncut_diamond, count: 24 },
  ],
  returnIds: [
   ITEM_IDS.opal,
   1633,
   ITEM_IDS.sapphire,
   ITEM_IDS.emerald,
  ],
 },
 ...Array.from({ length: 4 }, (_, idx): CraftingBatchPlan => ({
  give: [{ id: ITEM_IDS.uncut_diamond, count: 27 }],
  returnIds: idx === 0 ? [ITEM_IDS.ruby, ITEM_IDS.diamond] : [ITEM_IDS.diamond],
 })),
 {
  give: [
   { id: ITEM_IDS.uncut_diamond, count: 20 },
   { id: ITEM_IDS.uncut_dragonstone, count: 7 },
  ],
  returnIds: [ITEM_IDS.diamond],
 },
 {
  give: [{ id: ITEM_IDS.uncut_dragonstone, count: 27 }],
  returnIds: [ITEM_IDS.diamond, ITEM_IDS.dragonstone],
 },
 ...Array.from({ length: 4 }, (): CraftingBatchPlan => ({
  give: [{ id: ITEM_IDS.uncut_dragonstone, count: 27 }],
  returnIds: [ITEM_IDS.dragonstone],
 })),
 {
  give: [{ id: ITEM_IDS.uncut_dragonstone, count: 23 }],
  returnIds: [ITEM_IDS.dragonstone],
 },
];

export const CRAFTING_HYBRID_SUPPLY_BILL: readonly SupplyEntry[] = [
 { itemId: ITEM_IDS.chisel, item: 'Chisel', count: 1 },
 { itemId: ITEM_IDS.uncut_opal, item: 'Uncut opal', count: 18 },
 { itemId: ITEM_IDS.uncut_sapphire, item: 'Uncut sapphire', count: 3 },
 { itemId: ITEM_IDS.uncut_emerald, item: 'Uncut emerald', count: 6 },
 { itemId: ITEM_IDS.uncut_ruby, item: 'Uncut ruby', count: 3 },
 { itemId: ITEM_IDS.uncut_diamond, item: 'Uncut diamond', count: 152 },
 { itemId: ITEM_IDS.uncut_dragonstone, item: 'Uncut dragonstone', count: 165 },
];

// Multi-helper unnoted All-Diamond plan (0 Dragonstones, 363 Diamonds for <=0.51% opal crush safety, 15 batches).
export const CRAFTING_DIAMOND_BATCHES: readonly CraftingBatchPlan[] = [
 CRAFTING_BATCHES[0]!,
 {
  give: [
   { id: ITEM_IDS.uncut_ruby, count: 3 },
   { id: ITEM_IDS.uncut_diamond, count: 24 },
  ],
  returnIds: [
   ITEM_IDS.opal,
   1633,
   ITEM_IDS.sapphire,
   ITEM_IDS.emerald,
  ],
 },
 ...Array.from({ length: 12 }, (_, idx): CraftingBatchPlan => ({
  give: [{ id: ITEM_IDS.uncut_diamond, count: 27 }],
  returnIds: idx === 0 ? [ITEM_IDS.ruby, ITEM_IDS.diamond] : [ITEM_IDS.diamond],
 })),
 {
  give: [{ id: ITEM_IDS.uncut_diamond, count: 15 }],
  returnIds: [ITEM_IDS.diamond],
 },
];

export const CRAFTING_DIAMOND_SUPPLY_BILL: readonly SupplyEntry[] = [
 { itemId: ITEM_IDS.chisel, item: 'Chisel', count: 1 },
 { itemId: ITEM_IDS.uncut_opal, item: 'Uncut opal', count: 18 },
 { itemId: ITEM_IDS.uncut_sapphire, item: 'Uncut sapphire', count: 3 },
 { itemId: ITEM_IDS.uncut_emerald, item: 'Uncut emerald', count: 6 },
 { itemId: ITEM_IDS.uncut_ruby, item: 'Uncut ruby', count: 3 },
 { itemId: ITEM_IDS.uncut_diamond, item: 'Uncut diamond', count: 363 },
];

export const CRAFTING_CW_BANK_CHEST = { id: 4483, x: 2444, z: 3083, optionIndex: 1 } as const;
const RING_OF_DUELING_SET = new Set<number>([ITEM_IDS.ring_of_dueling_8, 2554, 2556, 2558, 2560, 2562, 2564, 2566]);

export const CRAFTING_CW_NOTED_SUPPLIES: readonly { id: number; certId: number; count: number }[] = [
 { id: ITEM_IDS.uncut_opal, certId: 1626, count: 18 },
 { id: ITEM_IDS.uncut_sapphire, certId: 1624, count: 3 },
 { id: ITEM_IDS.uncut_emerald, certId: 1622, count: 6 },
 { id: ITEM_IDS.uncut_ruby, certId: 1620, count: 3 },
 { id: ITEM_IDS.uncut_diamond, certId: 1618, count: 9 },
 { id: ITEM_IDS.uncut_dragonstone, certId: 1632, count: 277 },
];

export const CRAFTING_CW_HYBRID_NOTED_SUPPLIES: readonly { id: number; certId: number; count: number }[] = [
 { id: ITEM_IDS.uncut_opal, certId: 1626, count: 18 },
 { id: ITEM_IDS.uncut_sapphire, certId: 1624, count: 3 },
 { id: ITEM_IDS.uncut_emerald, certId: 1622, count: 6 },
 { id: ITEM_IDS.uncut_ruby, certId: 1620, count: 3 },
 { id: ITEM_IDS.uncut_diamond, certId: 1618, count: 152 },
 { id: ITEM_IDS.uncut_dragonstone, certId: 1632, count: 165 },
];

export const CRAFTING_CW_DIAMOND_NOTED_SUPPLIES: readonly { id: number; certId: number; count: number }[] = [
 { id: ITEM_IDS.uncut_opal, certId: 1626, count: 18 },
 { id: ITEM_IDS.uncut_sapphire, certId: 1624, count: 3 },
 { id: ITEM_IDS.uncut_emerald, certId: 1622, count: 6 },
 { id: ITEM_IDS.uncut_ruby, certId: 1620, count: 3 },
 { id: ITEM_IDS.uncut_diamond, certId: 1618, count: 363 },
];

const CW_UNNOTED_EARLY_IDS = new Set<number>([ITEM_IDS.uncut_opal, ITEM_IDS.uncut_sapphire]);

function buildCwBatch(
 supplies: readonly { id: number; certId: number; count: number }[],
 unnotedIds: ReadonlySet<number> = CW_UNNOTED_EARLY_IDS,
): CraftingBatchPlan {
 return {
  give: [
   { id: ITEM_IDS.ring_of_dueling_8, count: 1 },
   { id: ITEM_IDS.chisel, count: 1 },
   ...supplies.map(s => ({ id: unnotedIds.has(s.id) ? s.id : s.certId, count: s.count })),
  ],
  returnIds: [],
 };
}

export const CRAFTING_CW_BATCH: CraftingBatchPlan = {
 give: [
  { id: ITEM_IDS.ring_of_dueling_8, count: 1 },
  { id: ITEM_IDS.chisel, count: 1 },
  { id: ITEM_IDS.uncut_opal, count: 15 },
  { id: 1626, count: 3 },
  { id: 1624, count: 3 },
  { id: 1622, count: 6 },
  { id: 1620, count: 3 },
  { id: 1618, count: 9 },
  { id: 1632, count: 277 },
 ],
 returnIds: [],
};

export const CRAFTING_CW_LEGACY_EARLY_BATCH: CraftingBatchPlan = buildCwBatch(CRAFTING_CW_NOTED_SUPPLIES);

export const CRAFTING_CW_NOTED_BATCH: CraftingBatchPlan = buildCwBatch(CRAFTING_CW_NOTED_SUPPLIES, new Set());

export const CRAFTING_CW_HYBRID_BATCH: CraftingBatchPlan = buildCwBatch(CRAFTING_CW_HYBRID_NOTED_SUPPLIES);

export const CRAFTING_CW_HYBRID_NOTED_BATCH: CraftingBatchPlan = buildCwBatch(CRAFTING_CW_HYBRID_NOTED_SUPPLIES, new Set());

export const CRAFTING_CW_DIAMOND_BATCH: CraftingBatchPlan = buildCwBatch(CRAFTING_CW_DIAMOND_NOTED_SUPPLIES);

export const CRAFTING_CW_DIAMOND_NOTED_BATCH: CraftingBatchPlan = buildCwBatch(CRAFTING_CW_DIAMOND_NOTED_SUPPLIES, new Set());

export const CRAFTING_CW_SUPPLY_BILL: readonly SupplyEntry[] = [
 { itemId: ITEM_IDS.ring_of_dueling_8, item: 'Ring of dueling(8)', count: 1 },
 { itemId: ITEM_IDS.chisel, item: 'Chisel', count: 1 },
 { itemId: ITEM_IDS.uncut_opal, item: 'Uncut opal', count: 18 },
 { itemId: ITEM_IDS.uncut_sapphire, item: 'Uncut sapphire', count: 3 },
 { itemId: ITEM_IDS.uncut_emerald, item: 'Uncut emerald', count: 6 },
 { itemId: ITEM_IDS.uncut_ruby, item: 'Uncut ruby', count: 3 },
 { itemId: ITEM_IDS.uncut_diamond, item: 'Uncut diamond', count: 9 },
 { itemId: ITEM_IDS.uncut_dragonstone, item: 'Uncut dragonstone', count: 277 },
];

export const CRAFTING_CW_HYBRID_SUPPLY_BILL: readonly SupplyEntry[] = [
 { itemId: ITEM_IDS.ring_of_dueling_8, item: 'Ring of dueling(8)', count: 1 },
 { itemId: ITEM_IDS.chisel, item: 'Chisel', count: 1 },
 { itemId: ITEM_IDS.uncut_opal, item: 'Uncut opal', count: 18 },
 { itemId: ITEM_IDS.uncut_sapphire, item: 'Uncut sapphire', count: 3 },
 { itemId: ITEM_IDS.uncut_emerald, item: 'Uncut emerald', count: 6 },
 { itemId: ITEM_IDS.uncut_ruby, item: 'Uncut ruby', count: 3 },
 { itemId: ITEM_IDS.uncut_diamond, item: 'Uncut diamond', count: 152 },
 { itemId: ITEM_IDS.uncut_dragonstone, item: 'Uncut dragonstone', count: 165 },
];

export const CRAFTING_CW_DIAMOND_SUPPLY_BILL: readonly SupplyEntry[] = [
 { itemId: ITEM_IDS.ring_of_dueling_8, item: 'Ring of dueling(8)', count: 1 },
 { itemId: ITEM_IDS.chisel, item: 'Chisel', count: 1 },
 { itemId: ITEM_IDS.uncut_opal, item: 'Uncut opal', count: 18 },
 { itemId: ITEM_IDS.uncut_sapphire, item: 'Uncut sapphire', count: 3 },
 { itemId: ITEM_IDS.uncut_emerald, item: 'Uncut emerald', count: 6 },
 { itemId: ITEM_IDS.uncut_ruby, item: 'Uncut ruby', count: 3 },
 { itemId: ITEM_IDS.uncut_diamond, item: 'Uncut diamond', count: 363 },
];

export const CRAFTING_EDGE_SUPPLY_BILL: readonly SupplyEntry[] = [
 { itemId: ITEM_IDS.amulet_of_glory_4, item: 'Amulet of glory(4)', count: 1 },
 { itemId: ITEM_IDS.chisel, item: 'Chisel', count: 1 },
 { itemId: ITEM_IDS.uncut_opal, item: 'Uncut opal', count: EDGE_OPALS },
 { itemId: EDGE_GEMS[0]!.id, item: 'Blamish myre shell', count: EDGE_GEMS[0]!.count },
 { itemId: ITEM_IDS.uncut_sapphire, item: 'Uncut sapphire', count: EDGE_GEMS[1]!.count },
 { itemId: ITEM_IDS.uncut_emerald, item: 'Uncut emerald', count: EDGE_GEMS[2]!.count },
 { itemId: ITEM_IDS.uncut_ruby, item: 'Uncut ruby', count: EDGE_GEMS[3]!.count },
 { itemId: ITEM_IDS.uncut_diamond, item: 'Uncut diamond', count: EDGE_GEMS[4]!.count },
 { itemId: ITEM_IDS.uncut_dragonstone, item: 'Uncut dragonstone', count: EDGE_GEMS[5]!.count },
];

// Pack ordered { id, count } queues into fixed-size (27-gem) CW chest cycles cleanly.
export function packCwCycles(
 queues: readonly { id: number; count: number }[],
 cap = 27,
): readonly (readonly { id: number; count: number }[])[] {
 const rem = queues.filter(q => q.count > 0).map(q => ({ ...q }));
 const cycles: { id: number; count: number }[][] = [];
 while (rem.some(q => q.count > 0)) {
  const cyc: { id: number; count: number }[] = [];
  let left = cap;
  for (const q of rem) {
   if (q.count <= 0 || left <= 0) continue;
   const take = Math.min(q.count, left);
   cyc.push({ id: q.id, count: take });
   q.count -= take;
   left -= take;
  }
  if (cyc.length) cycles.push(cyc);
 }
 return cycles;
}

const GEM_XP_BY_ID = new Map<number, number>(CRAFTING_GEMS.map(g => [g.id, g.xp]));
const GEM_LEVEL_BY_ID = new Map<number, number>(CRAFTING_GEMS.map(g => [g.id, g.level]));
const ON_STARTER_ISLAND = (p: { worldX: number; worldZ: number } | null | undefined): boolean =>
 !!p && p.worldX >= 3050 && p.worldX <= 3160 && p.worldZ >= 3050 && p.worldZ <= 3140;

/** Skip Tutorial Island in 2 ticks by chaining character design + guide talk and continue + "Yes please." */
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

function keepSetFor(preserveCutDragonstones: boolean): Set<number> {
 const keep = new Set<number>([ITEM_IDS.chisel]);
 for (const tier of CRAFTING_GEMS) keep.add(tier.id);
 if (preserveCutDragonstones) keep.add(ITEM_IDS.dragonstone);
 return keep;
}

const GEM_TIER_IDS = new Set(CRAFTING_GEMS.map(t => t.id));
const DETERMINISTIC_GEM_IDS = new Set(
 CRAFTING_GEMS.filter(t => t.id !== ITEM_IDS.uncut_opal && t.id !== ITEM_IDS.uncut_jade && t.id !== ITEM_IDS.uncut_red_topaz).map(t => t.id),
);

function selectCutGemBatch<T extends { id: number; slot: number }>(
 inv: readonly T[],
 curBase: number,
 realXp: number,
 maxCuts: number,
): { gems: T[]; batch: T[]; willLevel: boolean } {
 const unlockedNow = new Set(CRAFTING_GEMS.filter(t => curBase >= t.level).map(t => t.id));
 const gems = inv
  .filter(i => GEM_TIER_IDS.has(i.id))
  .sort((a, b) => (GEM_LEVEL_BY_ID.get(a.id) ?? 99) - (GEM_LEVEL_BY_ID.get(b.id) ?? 99));
 let simXp = realXp;
 const batch: T[] = [];
 for (const gem of gems) {
  if (batch.length >= maxCuts) break;
  const reqLvl = GEM_LEVEL_BY_ID.get(gem.id) ?? 99;
  const canPredict = unlockedNow.has(gem.id) || (DETERMINISTIC_GEM_IDS.has(gem.id) && levelForXp(simXp) >= reqLvl);
  if (!canPredict) continue;
  batch.push(gem);
  if (DETERMINISTIC_GEM_IDS.has(gem.id)) simXp += GEM_XP_BY_ID.get(gem.id) ?? 0;
 }
 const allDeterministic = batch.every(g => DETERMINISTIC_GEM_IDS.has(g.id));
 return { gems, batch, willLevel: allDeterministic ? levelForXp(simXp) > curBase : true };
}

/** Cut gems at 5/tick across deterministic tier boundaries; optionally pre-request next helper or open bank on final <5 tick. */
export async function cutUnlockedGems(
 spec: Session,
 target: number,
 deadlineTick: number,
 nextHelper?: Session,
 openBankOnFinal = false,
 leaveGems = 0,
): Promise<{ preRequested: boolean; pendingDialogs: number }> {
 let preRequested = false;
 let pendingDialogs = 0;
 let prevBaseLevel = skillLevel(spec, 'Crafting');
 const lastTicks: string[] = [];

 while (spec.tick() < deadlineTick) {
  const curBase = skillLevel(spec, 'Crafting');
  if (curBase > prevBaseLevel) {
   pendingDialogs += curBase - prevBaseLevel;
   prevBaseLevel = curBase;
  }
  if (curBase >= target) return { preRequested, pendingDialogs };

  const inv = spec.sdk.getInventory();
  const chisel = inv.find(i => i.id === ITEM_IDS.chisel);
  if (!chisel) throw Error('crafting chisel missing');

  const stNow = spec.sdk.getState();
  const { gems, batch, willLevel } = selectCutGemBatch(inv, curBase, skillXp(spec, 'Crafting'), 5);
  lastTicks.push(`${spec.tick()}:lvl${curBase}/xp${skillXp(spec, 'Crafting')}/gems${gems.length}/cut${batch.length}/bank${stNow?.bank?.isOpen ? 1 : 0}/dlg${stNow?.dialog?.isOpen ? 1 : 0}/leave${leaveGems}`);
  if (lastTicks.length > 6) lastTicks.shift();
  if (!batch.length) return { preRequested, pendingDialogs };
  if (leaveGems > 0 && gems.length <= leaveGems) {
   if (stNow?.bank?.isOpen || !openBankOnFinal) return { preRequested, pendingDialogs };
   await spec.direct({
    type: 'interactLoc',
    x: CRAFTING_CW_BANK_CHEST.x,
    z: CRAFTING_CW_BANK_CHEST.z,
    locId: CRAFTING_CW_BANK_CHEST.id,
    optionIndex: CRAFTING_CW_BANK_CHEST.optionIndex,
    reason: 'SDK',
   });
   await waitTicks(spec, 1);
   continue;
  }
  if (stNow?.bank?.isOpen) {
   // MoveClickHandler closes any open modal immediately in processClientsIn, so walk-here + 4 cuts avoids a separate closeModal tick.
   const pNow = playerPos(spec);
   const { gems: bGems, batch: bBatch } = selectCutGemBatch(inv, curBase, skillXp(spec, 'Crafting'), 4);
   if (pNow && bBatch.length > 0 && (!openBankOnFinal || bGems.length > bBatch.length)) {
    await ownTileWalk(spec);
    await Promise.all([
     ...bBatch.map(gem => spec.direct({ type: 'useItemOnItem', sourceSlot: chisel.slot, targetSlot: gem.slot, reason: 'SDK' })),
    ]);
    await waitTicks(spec, 1);
    continue;
   }
   await spec.direct({ type: 'closeModal', reason: 'SDK' });
   await waitTicks(spec, 1);
   continue;
  }

  const totalRemaining = gems.length;
  const dialogOpen = !!stNow?.dialog?.isOpen;
  // Note: 1 OpHeldU closes an open dialog, so engineQueue drains 1 per tick whenever dialogOpen or pendingDialogs > 0.
  const canPreRequest =
   !!nextHelper &&
   totalRemaining <= 4 &&
   batch.length === totalRemaining &&
   !willLevel &&
   pendingDialogs <= (dialogOpen ? 1 : 0);

  // interactLoc sends MoveClick + OpLoc (2 USER_EVENT packets), so keep <= 3 cuts on the bank-open tick to fit the 5/tick limit.
  const maxCutWithOpen = Math.max(0, totalRemaining - leaveGems);
  const canOpenThisTick = openBankOnFinal && maxCutWithOpen <= 3 && batch.length >= maxCutWithOpen && (totalRemaining > 0);
  const cutBatch = canOpenThisTick ? batch.slice(0, maxCutWithOpen) : batch;
  const actions: Promise<unknown>[] = [];
  for (const gem of cutBatch) {
   actions.push(spec.direct({ type: 'useItemOnItem', sourceSlot: chisel.slot, targetSlot: gem.slot, reason: 'SDK' }));
  }
  const helperActs: Promise<unknown>[] = [];
  if (canOpenThisTick) {
   actions.push(
    spec.direct({
     type: 'interactLoc',
     x: CRAFTING_CW_BANK_CHEST.x,
     z: CRAFTING_CW_BANK_CHEST.z,
     locId: CRAFTING_CW_BANK_CHEST.id,
     optionIndex: CRAFTING_CW_BANK_CHEST.optionIndex,
     reason: 'SDK',
    }),
   );
  } else if (canPreRequest) {
   const hTarget = spec.sdk.getNearbyPlayers().find(p => p.name.toLowerCase() === nextHelper.name.toLowerCase());
   const sTarget = nextHelper.sdk.getNearbyPlayers().find(p => p.name.toLowerCase() === spec.name.toLowerCase());
   if (hTarget && sTarget) {
    preRequested = true;
    helperActs.push(nextHelper.direct({ type: 'interactPlayer', playerIndex: sTarget.index, optionIndex: 4, reason: 'SDK' }));
    actions.push(spec.direct({ type: 'interactPlayer', playerIndex: hTarget.index, optionIndex: 4, reason: 'SDK' }));
   }
  }
  await Promise.all([...helperActs, ...actions]);
  // One dialog popped/cleared during this tick if one was open or queued.
  if (dialogOpen && pendingDialogs > 0) pendingDialogs--;
  await Promise.all(nextHelper ? [waitTicks(spec, 1), waitTicks(nextHelper, 1)] : [waitTicks(spec, 1)]);
 }
 const diagSt = spec.sdk.getState();
 console.log(
  `CUT_CAP_DIAG tick=${spec.tick()} lvl=${skillLevel(spec, 'Crafting')} xp=${skillXp(spec, 'Crafting')} bankOpen=${!!diagSt?.bank?.isOpen} modal=${diagSt?.modalOpen}/${diagSt?.modalInterface} dlg=${!!diagSt?.dialog?.isOpen} invGems=${JSON.stringify(spec.sdk.getInventory().filter(i => GEM_TIER_IDS.has(i.id)).map(i => i.id))}`,
 );
 const endInv = spec.sdk.getInventory();
 throw Error(
  `crafting gem cut exceeded cap: ${lastTicks.join(' ')} gems=${endInv.filter(i => i.id !== ITEM_IDS.chisel).slice(0, 6).map(i => `${i.id}@${i.slot}`).join(',')} chisel=${endInv.find(i => i.id === ITEM_IDS.chisel)?.slot}`,
 );
}

/**
 * Drop unwanted tutorial/cut items at 5/tick (or 4/tick + interactPlayer when draining level-ups)
 * and execute a zero-cooldown in-process trade with `helper`.
 */
async function fastInProcessBatchTrade(
 spec: Session,
 helper: Session,
 opts: {
  giveIds: readonly number[];
  returnIds: readonly number[];
  dropUnwanted?: ReadonlySet<number>;
  minFreeSlots?: number;
  deadlineTick: number;
  alreadyRequested?: boolean;
 },
): Promise<void> {
 const begin = spec.tick();
 const helperLower = helper.name.toLowerCase();
 const specLower = spec.name.toLowerCase();
 const giveSet = new Set(opts.giveIds);
 const returnSet = new Set(opts.returnIds);
 const keepSet = opts.dropUnwanted;
 let sawConfirm = false;
 let lastReqTick = -10;
 let lastHelperPreReqTick = -10;
 let helperPipelined = false;
 let lastHelperAcceptTick = -10;
 let lastSpecAcceptTick = -10;

 while (spec.tick() < opts.deadlineTick) {
  const st = spec.sdk.getTradeState();
  const ht = helper.sdk.getTradeState();

  if (!st.isOpen && !ht.isOpen) {
   helperPipelined = false;
   if (sawConfirm || opts.giveIds.every(id => countItem(helper.sdk.getInventory(), id) === 0)) {
    console.log(`TRADE_TICKS helper=${helper.name} at=${begin} ticks=${spec.tick() - begin}`);
    return;
   }
   const dropSlots = (() => {
    if (!keepSet) return [];
    const curInv = spec.sdk.getInventory();
    const limit = opts.minFreeSlots !== undefined ? Math.max(0, curInv.length - (28 - opts.minFreeSlots)) : curInv.length;
    return limit <= 0 ? [] : curInv.filter(i => !keepSet.has(i.id)).map(i => i.slot).slice(0, limit);
   })();
   const dlgOpen = !!spec.sdk.getState()?.dialog?.isOpen;
   const hTarget = spec.sdk.getNearbyPlayers().find(p => p.name.toLowerCase() === helperLower);
   const sTarget = helper.sdk.getNearbyPlayers().find(p => p.name.toLowerCase() === specLower);
   const sActs: Promise<unknown>[] = [];
   const hActs: Promise<unknown>[] = [];

   if (dropSlots.length > 4) {
    for (const slot of dropSlots.slice(0, 5)) {
     sActs.push(spec.direct({ type: 'dropItem', slot, reason: 'SDK' }));
    }
    // Pre-send helper's trade request on the tick before drops finish (dropSlots <= 8) to open on the next tick.
    if (dropSlots.length <= 8 && sTarget && spec.tick() - lastHelperPreReqTick >= 3) {
     lastHelperPreReqTick = spec.tick();
     hActs.push(helper.direct({ type: 'interactPlayer', playerIndex: sTarget.index, optionIndex: 4, reason: 'SDK' }));
    }
   } else {
    for (const slot of dropSlots) {
     sActs.push(spec.direct({ type: 'dropItem', slot, reason: 'SDK' }));
    }
    if (hTarget && sTarget && spec.tick() - lastReqTick >= 2) {
     lastReqTick = spec.tick();
     if (spec.tick() - lastHelperPreReqTick > 2) {
      hActs.push(helper.direct({ type: 'interactPlayer', playerIndex: sTarget.index, optionIndex: 4, reason: 'SDK' }));
     }
     sActs.push(spec.direct({ type: 'interactPlayer', playerIndex: hTarget.index, optionIndex: 4, reason: 'SDK' }));
    } else if (dlgOpen) {
     sActs.push(spec.direct({ type: 'closeModal', reason: 'SDK' }));
    }
   }
   await Promise.all([...hActs, ...sActs]);
   await Promise.all([waitTicks(spec, 1), waitTicks(helper, 1)]);
   continue;
  }

  if (st.screen === 'confirm' || ht.screen === 'confirm') {
   sawConfirm = true;
   const hActs: Promise<unknown>[] = [];
   const sActs: Promise<unknown>[] = [];
   if (ht.isOpen && ht.screen === 'confirm' && !ht.myAccepted) {
    hActs.push(helper.direct({ type: 'clickComponent', componentId: TRADE_CONFIRM_ACCEPT, reason: 'SDK' }));
   }
   if (st.isOpen && st.screen === 'confirm' && !st.myAccepted) {
    sActs.push(spec.direct({ type: 'clickComponent', componentId: TRADE_CONFIRM_ACCEPT, reason: 'SDK' }));
   }
   await Promise.all([...sActs, ...hActs]);
   await Promise.all([waitTicks(spec, 1), waitTicks(helper, 1)]);
   if (!spec.sdk.getTradeState().isOpen && !helper.sdk.getTradeState().isOpen && opts.giveIds.every(id => countItem(helper.sdk.getInventory(), id) === 0)) {
    console.log(`TRADE_TICKS helper=${helper.name} at=${begin} ticks=${spec.tick() - begin}`);
    return;
   }
   continue;
  }

  const hActs: Promise<unknown>[] = [];
  const sActs: Promise<unknown>[] = [];
  const hOffered = new Set(ht.myOffer.map(o => o.id));
  const sOffered = new Set(st.myOffer.map(o => o.id));
  const hSlots = new Map<number, number>();
  const sSlots = new Map<number, number>();
  if (ht.isOpen) {
   for (const item of helper.sdk.getInventory()) {
    if (giveSet.has(item.id) && !hOffered.has(item.id) && !hSlots.has(item.id)) hSlots.set(item.id, item.slot);
   }
  }
  if (st.isOpen && returnSet.size > 0) {
   for (const item of spec.sdk.getInventory()) {
    if (returnSet.has(item.id) && !sOffered.has(item.id) && !sSlots.has(item.id)) sSlots.set(item.id, item.slot);
   }
  }

  // When spec returns nothing, pipeline up to 5 helper offers/accept per tick cleanly within USER_EVENT.limit=5.
  if (returnSet.size === 0 && ht.isOpen && ht.screen === 'offer') {
   if (!helperPipelined && hSlots.size > 0 && hSlots.size <= 4) {
    helperPipelined = true;
    for (const slot of hSlots.values()) {
     hActs.push(helper.direct({ type: 'clickComponentWithOption', componentId: TRADE_OFFER_INV, optionIndex: 4, slot, reason: 'SDK' }));
    }
    if (!ht.myAccepted) {
     lastHelperAcceptTick = spec.tick();
     hActs.push(helper.direct({ type: 'clickComponent', componentId: TRADE_MAIN_ACCEPT, reason: 'SDK' }));
    }
   } else if (hSlots.size > 0) {
    for (const slot of [...hSlots.values()].slice(0, hSlots.size > 4 ? 5 : 4)) {
     hActs.push(helper.direct({ type: 'clickComponentWithOption', componentId: TRADE_OFFER_INV, optionIndex: 4, slot, reason: 'SDK' }));
    }
    if (hSlots.size <= 4 && !ht.myAccepted) {
     lastHelperAcceptTick = spec.tick();
     hActs.push(helper.direct({ type: 'clickComponent', componentId: TRADE_MAIN_ACCEPT, reason: 'SDK' }));
    }
   } else if (!ht.myAccepted && spec.tick() - lastHelperAcceptTick >= 2) {
    lastHelperAcceptTick = spec.tick();
    hActs.push(helper.direct({ type: 'clickComponent', componentId: TRADE_MAIN_ACCEPT, reason: 'SDK' }));
   }
   const theirIds = new Set(st.theirOffer.map(o => o.id));
   const allGiveOffered = opts.giveIds.every(id => theirIds.has(id));
   if (st.isOpen && st.screen === 'offer' && !st.myAccepted && (ht.myAccepted || allGiveOffered) && spec.tick() - lastSpecAcceptTick >= 2) {
    lastSpecAcceptTick = spec.tick();
    sActs.push(spec.direct({ type: 'clickComponent', componentId: TRADE_MAIN_ACCEPT, reason: 'SDK' }));
    sActs.push(spec.direct({ type: 'clickComponent', componentId: TRADE_CONFIRM_ACCEPT, reason: 'SDK' }));
   }
   await Promise.all([...sActs, ...hActs]);
   await Promise.all([waitTicks(spec, 1), waitTicks(helper, 1)]);
   continue;
  }

  const hAllOffered = hSlots.size === 0 || [...hSlots.keys()].length <= 4;
  const sAllOffered = sSlots.size === 0 || [...sSlots.keys()].length <= 4;
  const hToOffer = [...hSlots.values()].slice(0, hSlots.size > 4 ? 5 : 4);
  const sToOffer = [...sSlots.values()].slice(0, sSlots.size > 4 ? 5 : 4);

  for (const slot of hToOffer) {
   hActs.push(helper.direct({ type: 'clickComponentWithOption', componentId: TRADE_OFFER_INV, optionIndex: 4, slot, reason: 'SDK' }));
  }
  for (const slot of sToOffer) {
   sActs.push(spec.direct({ type: 'clickComponentWithOption', componentId: TRADE_OFFER_INV, optionIndex: 4, slot, reason: 'SDK' }));
  }

  // Since spec has lower PID than helper, let helper accept main on tick 1 and spec accept+confirm on tick 2.
  if (hAllOffered && !ht.myAccepted && ht.isOpen) {
   hActs.push(helper.direct({ type: 'clickComponent', componentId: TRADE_MAIN_ACCEPT, reason: 'SDK' }));
  }
  if (hAllOffered && sAllOffered && ht.myAccepted && st.myAccepted && hToOffer.length === 0 && sToOffer.length === 0) {
   hActs.push(helper.direct({ type: 'clickComponent', componentId: TRADE_CONFIRM_ACCEPT, reason: 'SDK' }));
  } else if (hAllOffered && sAllOffered && sToOffer.length === 0 && !st.myAccepted && ht.myAccepted) {
   // Spec transitions main->confirm and accepts confirm together, so helper confirms right after in the same tick.
   hActs.push(helper.direct({ type: 'clickComponent', componentId: TRADE_CONFIRM_ACCEPT, reason: 'SDK' }));
  }

  if (sAllOffered && sToOffer.length === 0 && !st.myAccepted && st.isOpen && hAllOffered && ht.myAccepted) {
   sActs.push(spec.direct({ type: 'clickComponent', componentId: TRADE_MAIN_ACCEPT, reason: 'SDK' }));
   sActs.push(spec.direct({ type: 'clickComponent', componentId: TRADE_CONFIRM_ACCEPT, reason: 'SDK' }));
  }

  await Promise.all([...hActs, ...sActs]);
  await Promise.all([waitTicks(spec, 1), waitTicks(helper, 1)]);
 }
 throw Error(`fastInProcessBatchTrade with ${helper.name} exceeded cap`);
}

type CwBankAction =
 | { type: 'bankDeposit'; slot: number; amount: number; reason: string }
 | { type: 'bankWithdraw'; slot: number; amount: number; reason: string }
 | { type: 'closeModal'; reason: string };

function pushCwWithdraw(acts: CwBankAction[], slot: number, need: number, bankCount: number): void {
 if (need <= 0) return;
 if (need >= bankCount) {
  acts.push({ type: 'bankWithdraw', slot, amount: -1, reason: 'SDK' });
  return;
 }
 let rem = need;
 while (rem >= 10) {
  acts.push({ type: 'bankWithdraw', slot, amount: 10, reason: 'SDK' });
  rem -= 10;
 }
 while (rem >= 5) {
  acts.push({ type: 'bankWithdraw', slot, amount: 5, reason: 'SDK' });
  rem -= 5;
 }
 while (rem >= 1) {
  acts.push({ type: 'bankWithdraw', slot, amount: 1, reason: 'SDK' });
  rem -= 1;
 }
}

const inCastleWars = (p: { level: number; worldX: number; worldZ: number } | null | undefined): boolean =>
 !!p && p.level === 0 && p.worldX >= 2420 && p.worldX <= 2465 && p.worldZ >= 3070 && p.worldZ <= 3110;

async function openCwChest(spec: Session, deadline: number): Promise<void> {
 while (spec.tick() < deadline) {
  const st = spec.sdk.getState();
  if (st?.bank?.isOpen) return;
  await spec.direct({
   type: 'interactLoc',
   x: CRAFTING_CW_BANK_CHEST.x,
   z: CRAFTING_CW_BANK_CHEST.z,
   locId: CRAFTING_CW_BANK_CHEST.id,
   optionIndex: CRAFTING_CW_BANK_CHEST.optionIndex,
   reason: 'SDK',
  });
  await waitTicks(spec, 1);
 }
 throw Error('openCwChest exceeded cap');
}

async function craftAtCastleWarsBank(
 spec: Session,
 target: number,
 start: number,
 deadline: number,
): Promise<{ ok: boolean; detail: string; ticks: number; level: number; xp: number }> {
 const initialInv = spec.sdk.getInventory();
 const hasUnnotedEarly = countItem(initialInv, ITEM_IDS.uncut_opal) > 0;
 const hasUnnotedSapphire = countItem(initialInv, ITEM_IDS.uncut_sapphire) > 0 && countItem(initialInv, 1624) === 0;
 const deferSurplusOpals = hasUnnotedEarly && countItem(initialInv, 1632) >= 200;
 const cycle0Notes = new Set<number>(
  hasUnnotedEarly ? (hasUnnotedSapphire ? [1622, 1620, 1618, 1632] : [1626, 1624, 1622, 1620, 1618, 1632]) : [1626, 1624, 1622],
 );
 let walkingSent = false;
 let lastRubTick = -10;
 let cwChosen = false;

 // Rub Ring of dueling(8) cleanly (without advancestats blocking the choice menu), teleport to Castle Wars,
 // then cut unnoted early gems and drop clutter while walking and draining level-up modals to the chest.
 while (spec.tick() < deadline) {
  const p = playerPos(spec);
  if (inCastleWars(p)) {
   if (!hasUnnotedEarly) break;
   const inv = spec.sdk.getInventory();
   const chisel = inv.find(i => i.id === ITEM_IDS.chisel);
   if (!chisel) break;
   const nearChest =
    !!p &&
    Math.max(Math.abs(p.worldX - CRAFTING_CW_BANK_CHEST.x), Math.abs(p.worldZ - CRAFTING_CW_BANK_CHEST.z)) <= 1;
   const needWalk = !nearChest && !walkingSent;
   const curLvl = skillLevel(spec, 'Crafting');
   const curXpVal = skillXp(spec, 'Crafting');
   let cutInv = inv;
   if (deferSurplusOpals) {
    const opalsInInv = inv.filter(i => i.id === ITEM_IDS.uncut_opal);
    const needOpalsTo20 = Math.ceil(Math.max(0, 3105 - curXpVal) / 375);
    const cutOpalsCount = Math.min(opalsInInv.length, curLvl >= 20 ? 0 : needOpalsTo20 >= 2 ? needOpalsTo20 + 2 : needOpalsTo20);
    if (cutOpalsCount < opalsInInv.length) {
     const skipSlots = new Set(opalsInInv.slice(cutOpalsCount).map(i => i.slot));
     cutInv = inv.filter(i => !skipSlots.has(i.slot));
    }
   }
   const { gems, batch } = selectCutGemBatch(cutInv, curLvl, curXpVal, needWalk ? 4 : 5);
   if (batch.length > 0) {
    const acts: Promise<unknown>[] = [];
    if (needWalk) {
     walkingSent = true;
     acts.push(
      spec.direct({
       type: 'walkTo',
       x: CRAFTING_CW_BANK_CHEST.x - 1,
       z: CRAFTING_CW_BANK_CHEST.z,
       running: true,
       reason: 'SDK',
      }),
     );
    }
    for (const gem of batch) {
     acts.push(spec.direct({ type: 'useItemOnItem', sourceSlot: chisel.slot, targetSlot: gem.slot, reason: 'SDK' }));
    }
    if (acts.length) await Promise.all(acts);
    await waitTicks(spec, 1);
    continue;
   }
   if (gems.length > 0) break;
   // Drop cut early gems / ring while level-up dialogs drain so CW chest opens with chisel + noted stacks only.
   const dropSurplusOpals = curLvl >= 20 && curXpVal >= 3105 && countItem(initialInv, 1632) >= 277 && countItem(initialInv, 1624) >= 3;
   const dropSlots = inv
    .filter(
     i =>
      i.id !== ITEM_IDS.chisel &&
      (!cycle0Notes.has(i.id) || (dropSurplusOpals && i.id === 1626)) &&
      (!GEM_TIER_IDS.has(i.id) || (dropSurplusOpals && i.id === ITEM_IDS.uncut_opal)),
    )
    .map(i => i.slot);
   if (!dropSlots.length) break;
   const acts: Promise<unknown>[] = dropSlots
    .slice(0, dropSlots.length <= 4 ? dropSlots.length : 5)
    .map(slot => spec.direct({ type: 'dropItem', slot, reason: 'SDK' }));
   if (dropSlots.length <= 4) {
    acts.push(
     spec.direct({
      type: 'interactLoc',
      x: CRAFTING_CW_BANK_CHEST.x,
      z: CRAFTING_CW_BANK_CHEST.z,
      locId: CRAFTING_CW_BANK_CHEST.id,
      optionIndex: CRAFTING_CW_BANK_CHEST.optionIndex,
      reason: 'SDK',
     }),
    );
   }
   await Promise.all(acts);
   await waitTicks(spec, 1);
   continue;
  }
  const dlg = spec.sdk.getDialog();
  const cwOpt = dlg?.isOpen && !dlg.isWaiting ? dlg.options.find((o: any) => /castle wars/i.test(o.text)) : undefined;
  if (cwOpt && !cwChosen) {
   cwChosen = true;
   await spec.direct({ type: 'clickDialogOption', optionIndex: cwOpt.index, reason: 'SDK' });
  } else if (!dlg?.isOpen && !cwChosen && spec.tick() - lastRubTick >= 3) {
   const inv = spec.sdk.getInventory();
   const ring = inv.find(i => RING_OF_DUELING_SET.has(i.id));
   if (!ring) throw Error('ring of dueling missing after CW trade');
   lastRubTick = spec.tick();
   // Avoid cutting on the rub tick so [advancestat] cannot interrupt the teleport before Castle Wars.
   await Promise.all([
    spec.direct({ type: 'useInventoryItem', slot: ring.slot, optionIndex: 4, reason: 'SDK' }),
    spec.direct({ type: 'clickComponent', componentId: 2462, reason: 'SDK' }),
   ]);
  }
  await waitTicks(spec, 1);
 }

 await openCwChest(spec, deadline);
 // Deposit any non-chisel items (including Cycle 0 notes) in 5/tick batches so bankItems holds all gems.
 while (spec.tick() < deadline) {
  const toDep = spec.sdk
   .getInventory()
   .filter(i => i.id !== ITEM_IDS.chisel)
   .sort((a, b) => Number(cycle0Notes.has(b.id)) - Number(cycle0Notes.has(a.id)));
  if (toDep.length === 0) break;
  const acts: Promise<unknown>[] = [];
  const seenDep = new Set<number>();
  for (const item of toDep) {
   if (seenDep.has(item.id)) continue;
   seenDep.add(item.id);
   acts.push(spec.direct({ type: 'bankDeposit', slot: item.slot, amount: -1, reason: 'SDK' }));
   if (acts.length >= 5) break;
  }
  if (acts.length) await Promise.all(acts);
  await waitTicks(spec, 1);
 }
 logPhase(spec, start, 'crafting_cw_banked');

 const bankAfterDep = spec.sdk.getState()?.bank?.items ?? [];
 const bankCount = (id: number) => bankAfterDep.find((b: any) => b.id === id)?.count ?? 0;
 const dstoneCount = bankCount(ITEM_IDS.uncut_dragonstone);
 const diaCount = bankCount(ITEM_IDS.uncut_diamond);
 const rubyCount = bankCount(ITEM_IDS.uncut_ruby);
 const emerCount = bankCount(ITEM_IDS.uncut_emerald);
 const sapphCount = bankCount(ITEM_IDS.uncut_sapphire);
 const opalCount = bankCount(ITEM_IDS.uncut_opal);
 const hasDragonstone = dstoneCount > 0;
 const cwModeLabel = hasDragonstone ? (diaCount > 20 ? 'cw-hybrid' : 'cw') : 'cw-diamond';
 const curCraftLevel = skillLevel(spec, 'Crafting');
 const curCraftXp = skillXp(spec, 'Crafting');
 const minOpalsSafe20 = Math.ceil(Math.max(0, 3105 - curCraftXp) / 95);
 const idx0Opals =
  hasUnnotedEarly && curCraftLevel < 20 && opalCount > 0
   ? Math.min(opalCount, 6, Math.max(2, minOpalsSafe20))
   : 0;
 const needFor43 = Math.ceil(Math.max(0, 19684 - curCraftXp - rubyCount * 2125) / 1687.5);
 const needFor55 = hasDragonstone
  ? Math.ceil(Math.max(0, 46534 - curCraftXp - rubyCount * 2125 - diaCount * 2687.5) / 1687.5)
  : 0;
 const emerInC0 =
  hasUnnotedEarly && emerCount > 0
   ? emerCount <= 12
     ? emerCount
     : Math.min(emerCount, Math.max(1, needFor43, needFor55))
   : emerCount;
 const emerRem = Math.max(0, emerCount - emerInC0);
 // Pack remaining high-tier gems with cap=25 when carryOver=2 leaves 2 uncut gems at each chest open.
 const lowQueues: { id: number; count: number }[] = [
  ...(hasUnnotedEarly
   ? [
      ...(idx0Opals > 0 ? [{ id: ITEM_IDS.uncut_opal, count: idx0Opals }] : []),
      ...(hasUnnotedSapphire ? [] : [{ id: ITEM_IDS.uncut_sapphire, count: sapphCount }]),
     ]
   : [
      { id: ITEM_IDS.uncut_opal, count: opalCount },
      { id: ITEM_IDS.uncut_sapphire, count: sapphCount },
     ]),
  { id: ITEM_IDS.uncut_emerald, count: emerInC0 },
  { id: ITEM_IDS.uncut_ruby, count: rubyCount },
  { id: ITEM_IDS.uncut_diamond, count: hasDragonstone ? diaCount : 0 },
 ];
 const highId = hasDragonstone ? ITEM_IDS.uncut_dragonstone : ITEM_IDS.uncut_diamond;
 const highTotal = hasDragonstone ? dstoneCount : diaCount;
 let highLeft = highTotal;
 const cycles: { id: number; count: number }[][] = [];
 for (const cyc of packCwCycles(lowQueues, 27)) {
  const used = sumCounts(cyc);
  if (used < 27 && highLeft > 0 && emerRem === 0 && cyc.length < 4) {
   const maxFill = 27 - used;
   const fill =
    hasDragonstone && hasUnnotedEarly && highLeft >= 5 && maxFill >= 9 && highLeft - 5 <= 11 * 25
     ? 5
     : Math.min(maxFill, highLeft);
   highLeft -= fill;
   cycles.push([...cyc, { id: highId, count: fill }]);
  } else {
   cycles.push([...cyc]);
  }
 }
 if (emerRem === 0 && highLeft > 0) {
  let carry = 0;
  if (cycles.length > 0 && highLeft > 27) {
   // Previous cycle can leave 2 high-tier gems in inv (if it had >= 2 of them) so every following cycle withdraws 25 in 6t.
   const lastHigh = cycles[cycles.length - 1]!.find(g => g.id === highId)?.count ?? 0;
   if (lastHigh >= 2) carry = 2;
  }
  if (carry === 0 && highLeft > 27) {
   const firstTake = Math.min(27, highLeft);
   highLeft -= firstTake;
   cycles.push([{ id: highId, count: firstTake }]);
   carry = highLeft > 0 ? 2 : 0;
  }
  while (highLeft > 0) {
   const cap = carry > 0 ? 27 - carry : 27;
   const take = Math.min(cap, highLeft);
   highLeft -= take;
   cycles.push([{ id: highId, count: take + carry }]);
  }
 } else {
  for (const cyc of packCwCycles([{ id: highId, count: highLeft }, { id: ITEM_IDS.uncut_emerald, count: emerRem }], 27)) {
   cycles.push([...cyc]);
  }
 }
 const remOpals = Math.max(0, opalCount - idx0Opals);
 if (hasUnnotedEarly && remOpals > 0) {
  const plannedGemXp =
   curCraftXp +
   idx0Opals * 95 +
   (!hasUnnotedSapphire ? sapphCount * 1250 : 0) +
   emerCount * 1687.5 +
   rubyCount * 2125 +
   diaCount * 2687.5 +
   dstoneCount * 3437.5;
  const extraOpalsNeeded = Math.min(remOpals, Math.ceil(Math.max(0, goalXp() - plannedGemXp) / 375));
  const withdrawOpals = extraOpalsNeeded > 0 ? Math.min(remOpals, extraOpalsNeeded + 1) : 0;
  if (withdrawOpals > 0) {
   const lastCyc = cycles[cycles.length - 1];
   const lastUsed = lastCyc ? sumCounts(lastCyc) : 27;
   if (lastCyc && lastUsed + withdrawOpals <= 27) {
    lastCyc.push({ id: ITEM_IDS.uncut_opal, count: withdrawOpals });
   } else {
    cycles.push([{ id: ITEM_IDS.uncut_opal, count: withdrawOpals }]);
   }
  }
 }

 for (let idx = 0; idx < cycles.length && skillLevel(spec, 'Crafting') < target; idx++) {
  const isFinal = idx === cycles.length - 1;
  const rawCycle = cycles[idx]!;
  while (spec.tick() < deadline) {
   const st = spec.sdk.getState();
   const inv = spec.sdk.getInventory();
   if (!st?.bank?.isOpen) {
    if (rawCycle.every(g => countItem(inv, g.id) >= g.count)) break;
    await openCwChest(spec, deadline);
    continue;
   }
   const bankItems = st.bank.items ?? [];
   const cycle = isFinal
    ? rawCycle.map(g => {
       const row = bankItems.find((b: any) => b.id === g.id);
       const avail = countItem(inv, g.id) + (row?.count ?? 0);
       return { id: g.id, count: Math.min(g.count, avail) };
      })
    : rawCycle;
   if (cycle.every(g => countItem(inv, g.id) >= g.count)) {
    break;
   }
   if (!cycle.every(g => {
    const have = countItem(inv, g.id);
    const row = bankItems.find((b: any) => b.id === g.id);
    return have >= g.count || (!!row && row.count >= g.count - have);
   })) {
    await waitTicks(spec, 1);
    continue;
   }
   const acts: CwBankAction[] = [];
   const seenDep = new Set<number>();
   const wantSet = new Set(cycle.map(g => g.id));
   for (const item of inv) {
    if (item.id === ITEM_IDS.chisel || wantSet.has(item.id) || seenDep.has(item.id)) continue;
    seenDep.add(item.id);
    acts.push({ type: 'bankDeposit', slot: item.slot, amount: -1, reason: 'SDK' });
   }
   const depCount = acts.length;
   if (depCount < 5) {
    // When all clutter fits in this tick's deposits and a single-tier cycle matches free slots (e.g. 27), Withdraw-All (-1) fetches exact count in 1 packet.
    const freeAfterDep = 28 - inv.filter(i => i.id === ITEM_IDS.chisel || wantSet.has(i.id)).length;
    for (const g of cycle) {
     const have = countItem(inv, g.id);
     const need = g.count - have;
     const row = bankItems.find((b: any) => b.id === g.id);
     if (need > 0 && row) {
      if (cycle.length === 1 && depCount <= 4 && (need === freeAfterDep || row.count <= freeAfterDep) && row.count >= need) {
       acts.push({ type: 'bankWithdraw', slot: row.slot, amount: -1, reason: 'SDK' });
      } else {
       pushCwWithdraw(acts, row.slot, need, row.count);
      }
     }
    }
   }
   const tickActs = acts.slice(0, 5);
   const pNow = playerPos(spec);
   // When deposit+withdraw fits in <=2 packets for a single-tier cycle, close via walkTo and cut 2 gems in the same tick.
   const canInstantCut =
    !!pNow &&
    cycle.length === 1 &&
    acts.length <= 2 &&
    acts.every(a => a.type !== 'bankWithdraw' || a.amount === -1) &&
    skillLevel(spec, 'Crafting') >= (GEM_LEVEL_BY_ID.get(cycle[0]!.id) ?? 99);
   if (canInstantCut) {
    const gemId = cycle[0]!.id;
    const chiselItem = inv.find(i => i.id === ITEM_IDS.chisel);
    const keepSlots = new Set<number>(inv.filter(i => i.id === ITEM_IDS.chisel || i.id === gemId).map(i => i.slot));
    const freeSlots: number[] = [];
    for (let s = 0; s < 28 && freeSlots.length < 2; s++) {
     if (!keepSlots.has(s)) freeSlots.push(s);
    }
    const targetSlots = [...inv.filter(i => i.id === gemId).map(i => i.slot), ...freeSlots].slice(0, 2);
    if (chiselItem && targetSlots.length === 2) {
     await Promise.all(tickActs.map(a => spec.direct(a)));
     await ownTileWalk(spec);
     await Promise.all([
      ...targetSlots.map(slot => spec.direct({ type: 'useItemOnItem', sourceSlot: chiselItem.slot, targetSlot: slot, reason: 'SDK' })),
     ]);
     await waitTicks(spec, 1);
     break;
    }
   }
   if (tickActs.length <= 3 && pNow && acts.length === tickActs.length && cycle.length > 1) {
    const chiselItem = inv.find(i => i.id === ITEM_IDS.chisel);
    const curLvl = skillLevel(spec, 'Crafting');
    const firstUnlocked = cycle.find(g => curLvl >= (GEM_LEVEL_BY_ID.get(g.id) ?? 99));
    const existingSlot = firstUnlocked ? inv.find(i => i.id === firstUnlocked.id)?.slot : undefined;
    const openSlot = inv.find(i => i.id !== ITEM_IDS.chisel && !wantSet.has(i.id))?.slot ?? [1, 2, 3].find(s => s !== chiselItem?.slot);
    const cutSlot = existingSlot ?? openSlot;
    if (chiselItem && cutSlot !== undefined) {
     await Promise.all(tickActs.map(a => spec.direct(a)));
     await ownTileWalk(spec);
     await Promise.all([
      spec.direct({ type: 'useItemOnItem', sourceSlot: chiselItem.slot, targetSlot: cutSlot, reason: 'SDK' }),
     ]);
     await waitTicks(spec, 1);
     break;
    }
   }
   if (tickActs.length <= 4) {
    tickActs.push({ type: 'closeModal', reason: 'SDK' });
   }
   if (tickActs.length) await Promise.all(tickActs.map(a => spec.direct(a)));
   await waitTicks(spec, 1);
  }
  const nextHighId = idx + 1 < cycles.length ? cycles[idx + 1]!.find(g => g.id === highId && g.count > 2)?.id : undefined;
  const leaveGems = nextHighId !== undefined && rawCycle.some(g => g.id === nextHighId) ? 2 : 0;
  await cutUnlockedGems(spec, target, deadline, undefined, idx < cycles.length - 1, leaveGems);
 }

 const level = skillLevel(spec, 'Crafting');
 const xp = skillXp(spec, 'Crafting');
 const ok = level >= target && xp >= (target === 99 ? goalXp() : 0);
 const ticks = spec.tick() - start;
 return {
  ok,
  detail: `skill=crafting mode=${cwModeLabel} level=${level} xp=${xp} ticks=${ticks}`,
  ticks,
  level,
  xp,
 };
}

async function executeCraftingCastleWars(
 spec: Session,
 target: number,
 start: number,
 deadline: number,
 receiveCwKit: () => Promise<void>,
 dropBeforeTrade = true,
): Promise<{ ok: boolean; detail: string; ticks: number; level: number; xp: number }> {
 await skipTutorial2Ticks(spec, deadline);
 if (dropBeforeTrade && spec.sdk.getInventory().length > 10) {
  await dropItemsFast(spec, new Set(), deadline);
 }
 await receiveCwKit();
 logPhase(spec, start, 'crafting_cw_traded');
 return craftAtCastleWarsBank(spec, target, start, deadline);
}

type CraftingMode = 'edge' | 'cw' | 'cw-hybrid' | 'cw-diamond' | 'multi' | 'hybrid' | 'diamond';

const CW_ACCEPTABLE_BATCHES: readonly CraftingBatchPlan[] = [
 CRAFTING_CW_BATCH,
 CRAFTING_CW_LEGACY_EARLY_BATCH,
 CRAFTING_CW_NOTED_BATCH,
 CRAFTING_CW_HYBRID_BATCH,
 CRAFTING_CW_HYBRID_NOTED_BATCH,
 CRAFTING_CW_DIAMOND_BATCH,
 CRAFTING_CW_DIAMOND_NOTED_BATCH,
];

function resolveCraftingMode(opts?: { mode?: CraftingMode; cw?: boolean; cwDiamond?: boolean }): CraftingMode | undefined {
 if (opts?.mode) return opts.mode;
 if (opts?.cwDiamond) return 'cw-diamond';
 const raw = process.env.CRAFTING_MODE;
 if (raw === 'edge' || raw === 'cw' || raw === 'cw-hybrid' || raw === 'cw-diamond' || raw === 'multi' || raw === 'hybrid' || raw === 'diamond') {
  return raw;
 }
 if (opts?.cw) return 'cw';
 return undefined;
}

function resolveCwPlan(mode: CraftingMode | undefined): { batch: CraftingBatchPlan; bill: readonly SupplyEntry[] } {
 if (mode === 'cw-diamond') return { batch: CRAFTING_CW_DIAMOND_BATCH, bill: CRAFTING_CW_DIAMOND_SUPPLY_BILL };
 if (mode === 'cw-hybrid') return { batch: CRAFTING_CW_HYBRID_BATCH, bill: CRAFTING_CW_HYBRID_SUPPLY_BILL };
 return { batch: CRAFTING_CW_BATCH, bill: CRAFTING_CW_SUPPLY_BILL };
}

/** Edgeville route: amulet of glory in place of the ring of dueling, and bank loads planned around the level messages. */
async function runCraftingEdge(
 spec: Session,
 supplierNames: readonly string[],
 target: number,
 cap: number,
): Promise<{ ok: boolean; detail: string; ticks: number; level: number; xp: number }> {
 assertCatalogItems(CRAFTING_EDGE_SUPPLY_BILL);
 const start = spec.tick();
 const deadline = start + cap;
 await skipTutorial2Ticks(spec, deadline);
 await fastTradeExternalReceive(spec, supplierNames, {
  acceptOffer: offer => EDGE_GIVE.every(g => countItem(offer, g.id) >= g.count),
  // Four tutorial items are dropped with the request and nine go into the offer. The accept goes with the last four, so the
  // trade takes the same ticks whichever player the server handles first. The runes left are dropped on the walk.
  returnIds: TUTORIAL_PACK_IDS.slice(4, 13),
  acceptWithLastOffer: true,
  dropUnwanted: new Set<number>(),
  minFreeSlots: 14,
  deadlineTick: deadline,
 });
 logPhase(spec, start, 'crafting_edge_traded');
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
  async () => {
   await cutOpals(spec, 3);
  },
 );
 logPhase(spec, start, 'crafting_edge_arrived');
 await craftAtEdgevilleBank(spec, target, target === 99 ? goalXp() : xpForLevel(target), deadline, label => logPhase(spec, start, label));
 const level = skillLevel(spec, 'Crafting');
 const xp = skillXp(spec, 'Crafting');
 const ticks = spec.tick() - start;
 return { ok: level >= target, detail: `skill=crafting mode=edge level=${level} xp=${xp} ticks=${ticks}`, ticks, level, xp };
}

function resolveMultiPlan(
 mode: CraftingMode | undefined,
): { batches: readonly CraftingBatchPlan[]; bill: readonly SupplyEntry[]; label: string } {
 if (mode === 'diamond') return { batches: CRAFTING_DIAMOND_BATCHES, bill: CRAFTING_DIAMOND_SUPPLY_BILL, label: 'diamond' };
 if (mode === 'hybrid') return { batches: CRAFTING_HYBRID_BATCHES, bill: CRAFTING_HYBRID_SUPPLY_BILL, label: 'hybrid' };
 return { batches: CRAFTING_BATCHES, bill: CRAFTING_SUPPLY_BILL, label: 'multi' };
}

export async function runCraftingSpecialist(
 spec: Session,
 helpers: readonly Session[],
 opts: { cap: number; target?: number; cwDiamond?: boolean; mode?: CraftingMode },
): Promise<{ ok: boolean; detail: string; ticks: number; level: number; xp: number }> {
 const cwMode = helpers.length === 1;
 const mode = resolveCraftingMode(opts);
 if (mode === 'edge') throw Error('the crafting edge route needs an external supplier (--kit=crafting-edge)');
 const cwPlan = resolveCwPlan(mode);
 const multiPlan = resolveMultiPlan(mode);
 assertCatalogItems(cwMode ? cwPlan.bill : multiPlan.bill);
 if (!cwMode && helpers.length < multiPlan.batches.length) {
  throw Error(`crafting specialist (${multiPlan.label}) requires ${multiPlan.batches.length} helpers (or 1 CW noted helper), got ${helpers.length}`);
 }
 const target = opts.target ?? 99;
 const start = spec.tick();
 const deadline = start + opts.cap;
 let done = false;
 const keepers: Promise<void>[] = [];
 const startKeepers = () => {
  if (keepers.length) return;
  for (const h of helpers) {
   keepers.push(
    (async () => {
     while (!done && h.tick() < deadline) {
      await waitTicks(h, 1);
     }
    })(),
   );
  }
 };

 try {
  if (cwMode) {
   const p0 = playerPos(spec);
   const onTut = !p0 || p0.worldX < 3160 || p0.worldZ < 3180;
   await Promise.all([
    skipTutorial2Ticks(spec, deadline),
    ...(onTut ? [waitTicks(helpers[0]!, 2)] : []),
   ]);
   await fastInProcessBatchTrade(spec, helpers[0]!, {
    giveIds: cwPlan.batch.give.map(g => g.id),
    returnIds: [],
    dropUnwanted: new Set<number>(),
    minFreeSlots: cwPlan.batch.give.reduce((sum, g) => sum + (g.id === ITEM_IDS.uncut_opal || g.id === ITEM_IDS.uncut_sapphire ? g.count : 1), 0),
    deadlineTick: deadline,
   });
   startKeepers();
   logPhase(spec, start, 'crafting_cw_traded');
   return await craftAtCastleWarsBank(spec, target, start, deadline);
  }
  startKeepers();
  await skipTutorial2Ticks(spec, deadline);
  let preReq = false;

  for (let i = 0; i < multiPlan.batches.length && skillLevel(spec, 'Crafting') < target; i++) {
   const batch = multiPlan.batches[i]!;
   // Batch 0 drops all 18 tutorial items; Batches 1 & 2 drop Batch 0/1 cut gems while draining level-up modals for free.
   const dropKeep = i === 0 ? new Set<number>() : i <= 2 ? keepSetFor(false) : undefined;
   await fastInProcessBatchTrade(spec, helpers[i]!, {
    giveIds: batch.give.map(g => g.id),
    returnIds: i <= 2 ? [] : batch.returnIds,
    dropUnwanted: dropKeep,
    deadlineTick: deadline,
    alreadyRequested: preReq,
   });
   if (i === 0) logPhase(spec, start, 'crafting_ready');
   const nextHelper = i + 1 < multiPlan.batches.length && i >= 2 ? helpers[i + 1]! : undefined;
   const cutRes = await cutUnlockedGems(spec, target, deadline, nextHelper);
   preReq = cutRes.preRequested;
   if (i === 1) logPhase(spec, start, `crafting_55_lvl=${skillLevel(spec, 'Crafting')}`);
  }

  const level = skillLevel(spec, 'Crafting');
  const xp = skillXp(spec, 'Crafting');
  const ok = level >= target && xp >= (target === 99 ? goalXp() : 0);
  const ticks = spec.tick() - start;
  const finInv = spec.sdk.getInventory();
  return {
   ok,
   detail: `skill=crafting mode=${multiPlan.label} level=${level} xp=${xp} ticks=${ticks} gemCount=${countItem(finInv, ITEM_IDS.dragonstone) || countItem(finInv, ITEM_IDS.diamond)}`,
   ticks,
   level,
   xp,
  };
 } finally {
  done = true;
  await Promise.allSettled(keepers);
 }
}

export async function runCraftingExternal(
 spec: Session,
 supplierNames: readonly string[],
 opts: { cap: number; target?: number; cw?: boolean; cwDiamond?: boolean; mode?: CraftingMode },
): Promise<{ ok: boolean; detail: string; ticks: number; level: number; xp: number }> {
 const mode = resolveCraftingMode(opts);
 const cwForced = mode === 'cw' || mode === 'cw-hybrid' || mode === 'cw-diamond';
 const cwPlan = resolveCwPlan(mode);
 const multiPlan = resolveMultiPlan(mode);
 assertCatalogItems(cwForced ? cwPlan.bill : multiPlan.bill);
 if (!supplierNames.length) throw Error('crafting external mode requires at least 1 supplier');
 const target = opts.target ?? 99;
 if (mode === 'edge') return runCraftingEdge(spec, supplierNames, target, opts.cap);
 const start = spec.tick();
 const deadline = start + opts.cap;
 if (cwForced) {
  return executeCraftingCastleWars(
   spec,
   target,
   start,
   deadline,
   async () => {
    await fastTradeExternalReceive(spec, supplierNames, {
     dropUnwanted: new Set<number>(),
     minFreeSlots: cwPlan.batch.give.reduce((sum, g) => sum + (g.id === ITEM_IDS.uncut_opal || g.id === ITEM_IDS.uncut_sapphire ? g.count : 1), 0),
     acceptOffer: offer => CW_ACCEPTABLE_BATCHES.some(b => b.give.every(g => countItem(offer, g.id) >= g.count)),
     deadlineTick: deadline,
    });
   },
   false,
  );
 }
 await skipTutorial2Ticks(spec, deadline);
 await dropItemsFast(spec, new Set(), deadline);
 logPhase(spec, start, 'crafting_ready');

 for (let i = 0; i < multiPlan.batches.length && skillLevel(spec, 'Crafting') < target; i++) {
  const batch = multiPlan.batches[i]!;
  if (i > 0 && i <= 2) {
   await dropItemsFast(spec, keepSetFor(false), deadline);
  }
  const targets = supplierNames.length >= multiPlan.batches.length ? [supplierNames[i]!] : supplierNames;
  await fastTradeExternalReceive(spec, targets, {
   returnIds: i <= 2 ? [] : batch.returnIds,
   allowSingleModal: true,
   acceptOffer: offer =>
    (i === 0 && CW_ACCEPTABLE_BATCHES.some(b => b.give.every(g => countItem(offer, g.id) >= g.count))) ||
    batch.give.every(g => countItem(offer, g.id) >= g.count),
   deadlineTick: deadline,
  });
  if (i === 0 && countItem(spec.sdk.getInventory(), ITEM_IDS.ring_of_dueling_8) > 0) {
   const notedDst = countItem(spec.sdk.getInventory(), 1632);
   assertCatalogItems(
    notedDst >= 200
     ? CRAFTING_CW_SUPPLY_BILL
     : notedDst > 0
      ? CRAFTING_CW_HYBRID_SUPPLY_BILL
      : CRAFTING_CW_DIAMOND_SUPPLY_BILL,
   );
   return craftAtCastleWarsBank(spec, target, start, deadline);
  }
  await cutUnlockedGems(spec, target, deadline);
  if (i === 1) logPhase(spec, start, `crafting_55_lvl=${skillLevel(spec, 'Crafting')}`);
 }

 const level = skillLevel(spec, 'Crafting');
 const xp = skillXp(spec, 'Crafting');
 const ok = level >= target && xp >= (target === 99 ? goalXp() : 0);
 const ticks = spec.tick() - start;
 const finInv = spec.sdk.getInventory();
 return {
  ok,
  detail: `skill=crafting mode=${multiPlan.label} level=${level} xp=${xp} ticks=${ticks} gemCount=${countItem(finInv, ITEM_IDS.dragonstone) || countItem(finInv, ITEM_IDS.diamond)}`,
  ticks,
  level,
  xp,
 };
}

if (import.meta.main) {
 const envMode = resolveCraftingMode();
 const defaultHelpers =
  envMode === 'cw' || envMode === 'cw-hybrid' || envMode === 'cw-diamond'
   ? 1
   : resolveMultiPlan(envMode).batches.length;
 const cfg = parseSpecialistArgs(process.argv.slice(2), process.env, {
  cap: 230,
  target: 99,
  defaultHelpers,
 });
 const externalSuppliers = parseExternalSuppliers(cfg.env);
 if (externalSuppliers.length > 0) {
  await withSingleSpecialist(cfg.account, spec =>
   runCraftingExternal(spec, externalSuppliers, { cap: cfg.cap, target: cfg.target }),
  );
 } else {
  await withSpecialistFleet(cfg.account, cfg.helpers, (spec, helpers) =>
   runCraftingSpecialist(spec, helpers, { cap: cfg.cap, target: cfg.target }),
  );
 }
}

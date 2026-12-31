// Fresh-account 1-to-99 Magic specialist via Enchant ladder, East Ardougne lever, Kolodion, and 5-per-tick Charge.
import type { Session } from '../packages/core/src/inprocess';
import { releasePrayerGuard } from '../packages/core/src/bot';
import { componentId } from '../packages/core/src/logout';
import { questFlags } from '../packages/core/src/quest-status';
import { CASTLE_WARS_CHEST_ID, ownTileWalk } from '../packages/core/src/bank-trip';
import { sessionWalker, walkPath } from '../packages/core/src/walk';
import { MAGIC_BANK_GIVE, MAGIC_BANK_NOTED, MAGIC_BANK_RINGS } from '../packages/workers/src/logistics/specialist-supply';
import { rubRingOfDueling } from './combat-quest-specialists';
import {
 assertCatalogItems,
 burstTradeHost,
 countItem,
 dropItemsFast,
 fastTradeExternalReceive,
 findLocBy,
 findNpcBy,
 goalXp,
 ITEM_IDS,
 logPhase,
 navigateWorld,
 nearTile,
 parseExternalSuppliers,
 parseSpecialistArgs,
 playerPos,
 skipTutorialFast,
 skillLevel,
 skillXp,
 waitTicks,
 waitUntil,
 withSingleSpecialist,
 withSpecialistFleet,
 type SupplyEntry,
} from './fast-skills-lib';

export const LUMBRIDGE_SAFE_SPOT = { x: 3222, z: 3222, level: 0 } as const;
export const ARDOUGNE_LEVER = { x: 2561, z: 3311, level: 0 } as const;
export const MAGE_ARENA_DOOR_AREA = { x: 3096, z: 3957, level: 0 } as const;
export const PROTECT_FROM_MAGIC_INDEX = 12;

export interface EnchantTier {
 spell: string;
 component: number;
 level: number;
 ringId: number;
 xp: number;
}

export const ENCHANT_TIERS: readonly EnchantTier[] = [
 { spell: 'magic:enchant_lvl1', component: componentId('magic:enchant_lvl1'), level: 7, ringId: ITEM_IDS.sapphire_ring, xp: 437.5 },
 { spell: 'magic:enchant_lvl2', component: componentId('magic:enchant_lvl2'), level: 27, ringId: ITEM_IDS.emerald_ring, xp: 925 },
 { spell: 'magic:enchant_lvl3', component: componentId('magic:enchant_lvl3'), level: 49, ringId: ITEM_IDS.ruby_ring, xp: 1475 },
 { spell: 'magic:enchant_lvl4', component: componentId('magic:enchant_lvl4'), level: 57, ringId: ITEM_IDS.diamond_ring, xp: 1675 },
 { spell: 'magic:enchant_lvl5', component: componentId('magic:enchant_lvl5'), level: 68, ringId: ITEM_IDS.dragonstone_ring, xp: 1950 },
];

/** The held ring that gives the most XP at this level. */
export function bestRing(inv: readonly { id: number; slot: number }[], level: number): { slot: number; component: number } | undefined {
 for (const tier of [...ENCHANT_TIERS].reverse()) {
  const ring = level >= tier.level ? inv.find(i => i.id === tier.ringId) : undefined;
  if (ring) return { slot: ring.slot, component: tier.component };
 }
 return undefined;
}

export interface MagicBatchPlan {
 give: readonly { id: number; count: number }[];
 returnIds: readonly number[];
}

export const MAGIC_BATCHES: readonly MagicBatchPlan[] = [
 // Batch 0 (28 slots): staff(1) + 5 runes + 8 dragon bones (buried during Wind Strike) + 12 sapphire + 1 emerald + 1 shark
 {
  give: [
   { id: ITEM_IDS.staff_of_fire, count: 1 },
   { id: ITEM_IDS.mindrune, count: 25 },
   { id: ITEM_IDS.cosmicrune, count: 150 },
   { id: ITEM_IDS.waterrune, count: 650 },
   { id: ITEM_IDS.airrune, count: 1500 },
   { id: ITEM_IDS.earthrune, count: 1050 },
   { id: ITEM_IDS.dragon_bones, count: 8 },
   { id: ITEM_IDS.sapphire_ring, count: 12 },
   { id: ITEM_IDS.emerald_ring, count: 1 },
   { id: ITEM_IDS.shark, count: 1 },
  ],
  returnIds: [],
 },
 // Batch 1 (24 emerald -> 25 emerald total)
 {
  give: [
   { id: ITEM_IDS.emerald_ring, count: 24 },
  ],
  returnIds: [],
 },
 // Batch 2 (2 emerald -> 27 total Lv 49 + 16 ruby -> Lv 57 + 6 diamond)
 {
  give: [
   { id: ITEM_IDS.emerald_ring, count: 2 },
   { id: ITEM_IDS.ruby_ring, count: 16 },
   { id: ITEM_IDS.diamond_ring, count: 6 },
  ],
  returnIds: [],
 },
 // Batch 3 (24 diamond -> 30 total)
 {
  give: [
   { id: ITEM_IDS.diamond_ring, count: 24 },
  ],
  returnIds: [],
 },
 // Batch 4 (7 diamond -> 37 total + 10 dragonstone)
 {
  give: [
   { id: ITEM_IDS.diamond_ring, count: 7 },
   { id: ITEM_IDS.dragonstone_ring, count: 10 },
  ],
  returnIds: [],
 },
 // Batch 5 (7 dragonstone -> 17 enchanted before Mage Arena)
 {
  give: [
   { id: ITEM_IDS.dragonstone_ring, count: 7 },
  ],
  returnIds: [],
 },
 // Batch 6 (24 slots -> 28 on spec with 4 runes: 18 dragonstone enchanted during Kolodion cooldown + Mage Arena gear)
 {
  give: [
   { id: ITEM_IDS.dragonstone_ring, count: 18 },
   { id: ITEM_IDS.lawrune, count: 10 },
   { id: ITEM_IDS.bloodrune, count: 1200 },
   { id: ITEM_IDS.knife, count: 1 },
   { id: ITEM_IDS.prayer_potion_4, count: 1 },
   { id: ITEM_IDS.magic_potion_4, count: 1 },
   { id: ITEM_IDS.amulet_of_magic, count: 1 },
  ],
  returnIds: [],
 },
];

export const MAGIC_SUPPLY_BILL: readonly SupplyEntry[] = aggregateMagicSupply();

function aggregateMagicSupply(): SupplyEntry[] {
 const counts = new Map<number, number>();
 for (const batch of MAGIC_BATCHES) {
  for (const item of batch.give) counts.set(item.id, (counts.get(item.id) ?? 0) + item.count);
 }
 const names = new Map<number, string>([
  [ITEM_IDS.staff_of_fire, 'Staff of fire'],
  [ITEM_IDS.mindrune, 'Mind rune'],
  [ITEM_IDS.cosmicrune, 'Cosmic rune'],
  [ITEM_IDS.waterrune, 'Water rune'],
  [ITEM_IDS.airrune, 'Air rune'],
  [ITEM_IDS.earthrune, 'Earth rune'],
  [ITEM_IDS.firerune, 'Fire rune'],
  [ITEM_IDS.lawrune, 'Law rune'],
  [ITEM_IDS.bloodrune, 'Blood rune'],
  [ITEM_IDS.sapphire_ring, 'Sapphire ring'],
  [ITEM_IDS.emerald_ring, 'Emerald ring'],
  [ITEM_IDS.ruby_ring, 'Ruby ring'],
  [ITEM_IDS.diamond_ring, 'Diamond ring'],
  [ITEM_IDS.dragonstone_ring, 'Dragonstone ring'],
  [ITEM_IDS.knife, 'Knife'],
  [ITEM_IDS.dragon_bones, 'Dragon bones'],
  [ITEM_IDS.prayer_potion_4, 'Prayer potion(4)'],
  [ITEM_IDS.magic_potion_4, 'Magic potion(4)'],
  [ITEM_IDS.amulet_of_magic, 'Amulet of magic'],
  [ITEM_IDS.shark, 'Shark'],
 ]);
 return [...counts.entries()].map(([itemId, count]) => ({
  itemId,
  item: names.get(itemId) ?? `Item ${itemId}`,
  count,
 }));
}

async function eatSharkIfLow(spec: Session): Promise<boolean> {
 const hp = spec.sdk.getSkill('Hitpoints')?.level ?? 10;
 if (hp > 7) return false;
 const shark = spec.sdk.getInventory().find(i => i.id === ITEM_IDS.shark);
 if (!shark) return false;
 await spec.direct({ type: 'useInventoryItem', slot: shark.slot, optionIndex: 1, reason: 'SDK' });
 return true;
}

async function castWindStrikeToLevel7(spec: Session, deadline: number): Promise<void> {
 const windStrike = componentId('magic:wind_strike');
 const isPassiveTarget = (name: string) => /^(chicken|rat|giant rat)$/i.test(name);
 let prevCastXp = skillXp(spec, 'Magic');
 let lastCastTick = -99;
 while (spec.tick() < deadline) {
  if (skillLevel(spec, 'Magic') >= 7) break;
  const nowXp = skillXp(spec, 'Magic');
  if (nowXp > prevCastXp) {
   prevCastXp = nowXp;
   lastCastTick = spec.tick() - 1;
  }
  const npcs = spec.sdk.getNearbyNpcs();
  await eatSharkIfLow(spec);
  const st = spec.sdk.getState();
  if (st?.dialog?.isOpen) {
   await spec.direct({ type: 'closeModal', reason: 'SDK' });
  }
  const bone = spec.sdk.getInventory().find(i => i.id === ITEM_IDS.dragon_bones);
  const sinceCast = spec.tick() - lastCastTick;
  // Bury up to 2 dragon bones inside each 5-tick Wind Strike combat cooldown for zero extra Prayer 37 ticks.
  if (bone && sinceCast >= 1 && sinceCast <= 3) {
   await spec.direct({ type: 'useInventoryItem', slot: bone.slot, optionIndex: 1, reason: 'SDK' });
   await waitTicks(spec, 1);
   continue;
  }
  const candidates = npcs.filter(
   n =>
    /^(chicken|rat|giant rat|spider|giant spider|goblin|imp)$/i.test(n.name) &&
    n.optionsWithIndex.some(o => /^attack$/i.test(o.text)),
  );
  const reachable = candidates.filter(n => n.reachable !== false);
  const npc = (reachable.length ? reachable : candidates).sort(
   (a, b) => a.distance - b.distance || (isPassiveTarget(a.name) ? 0 : 1) - (isPassiveTarget(b.name) ? 0 : 1),
  )[0];
  if (npc) {
   await spec.direct({ type: 'spellOnNpc', npcIndex: npc.index, spellComponent: windStrike, reason: 'SDK' });
  } else {
   await spec.direct({ type: 'walkTo', x: LUMBRIDGE_SAFE_SPOT.x, z: LUMBRIDGE_SAFE_SPOT.z, running: true, reason: 'SDK' });
  }
  await waitTicks(spec, 1);
 }
 // Finish any remaining Batch 0 dragon bones before Batch 1 drops junk so Prayer reaches 37 for Protect from Magic.
 while (spec.tick() < deadline) {
  const bone = spec.sdk.getInventory().find(i => i.id === ITEM_IDS.dragon_bones);
  if (!bone) break;
  const acts: Promise<unknown>[] = [];
  if (spec.sdk.getState()?.dialog?.isOpen) acts.push(spec.direct({ type: 'closeModal', reason: 'SDK' }));
  acts.push(spec.direct({ type: 'useInventoryItem', slot: bone.slot, optionIndex: 1, reason: 'SDK' }));
  await Promise.all(acts);
  await waitTicks(spec, 1);
 }
}

export async function enchantHeldRings(spec: Session, target: number, deadline: number, label = 'enchant'): Promise<void> {
 const begin = spec.tick();
 let casts = 0;
 let misses = 0;
 let lastMiss = '';
 try {
 while (spec.tick() < deadline && skillLevel(spec, 'Magic') < target) {
  await eatSharkIfLow(spec);
  const lvl = skillLevel(spec, 'Magic');
  const inv = spec.sdk.getInventory();
  const tier = ENCHANT_TIERS.find(t => lvl >= t.level && inv.some(i => i.id === t.ringId));
  if (!tier) return;
  const ring = inv.find(i => i.id === tier.ringId)!;
  const st = spec.sdk.getState();
  const beforeCount = countItem(inv, tier.ringId);
  if (st?.dialog?.isOpen && !st?.trade?.isOpen) {
   await spec.direct({ type: 'closeModal', reason: 'SDK' });
  }
  await spec.direct({ type: 'spellOnItem', slot: ring.slot, spellComponent: tier.component, reason: 'SDK' });
  // Packet executes on next engine tick (T+1), setting p_delay(1) -> delayedUntil = T+3.
  await waitTicks(spec, 1);
  if (countItem(spec.sdk.getInventory(), tier.ringId) < beforeCount) {
   casts++;
   // p_delay(1) keeps delayedUntil active across 2 ticks; sleep 2 ticks so next cast executes immediately on T+3.
   await waitTicks(spec, 2);
  } else {
   misses++;
   lastMiss = (spec.sdk.getState()?.gameMessages ?? []).slice(-2).map(m => m.text).join(' | ');
  }
 }
 } finally {
  console.log(`ENCHANT_STATS ${label} ticks=${spec.tick() - begin} casts=${casts} misses=${misses} lastMiss=${lastMiss}`);
 }
}

/** Buries every bone. A bone holds the player for 1 tick (bury_bone.rs2), so a click on each 2nd tick is the fastest rate. */
export async function buryBones(spec: Session, deadline: number, every = 1): Promise<void> {
 while (spec.tick() < deadline) {
  const bone = spec.sdk.getInventory().find(i => i.id === ITEM_IDS.dragon_bones);
  if (!bone) return;
  const acts: Promise<unknown>[] = [];
  if (spec.sdk.getState()?.dialog?.isOpen) acts.push(spec.direct({ type: 'closeModal', reason: 'SDK' }));
  acts.push(spec.direct({ type: 'useInventoryItem', slot: bone.slot, optionIndex: 1, reason: 'SDK' }));
  await Promise.all(acts);
  await waitTicks(spec, every);
 }
}

export async function slashWebAt(spec: Session, webX: number, webZ: number, walkX: number, walkZ: number, arrived: () => boolean, deadline: number): Promise<void> {
 while (spec.tick() < deadline) {
  if (arrived()) return;
  const web = findLocBy(spec, l => l.id === 733 && l.x === webX && l.z === webZ)
   ?? findLocBy(spec, l => l.id === 733 && Math.max(Math.abs(l.x - webX), Math.abs(l.z - webZ)) <= 1);
  const knife = spec.sdk.getInventory().find(i => i.id === ITEM_IDS.knife);
  const p = playerPos(spec);
  if (web && knife) {
   await spec.direct({ type: 'useItemOnLoc', itemSlot: knife.slot, x: web.x, z: web.z, locId: web.id, reason: 'SDK' });
  } else if (p && Math.max(Math.abs(p.worldX - webX), Math.abs(p.worldZ - webZ)) > 8) {
   const stepX = p.worldX + Math.max(-10, Math.min(10, webX - p.worldX));
   const stepZ = p.worldZ + Math.max(-10, Math.min(10, (webZ - 1) - p.worldZ));
   await spec.direct({ type: 'walkTo', x: stepX, z: stepZ, running: true, reason: 'SDK' });
  } else {
   await spec.direct({ type: 'walkTo', x: walkX, z: walkZ, running: true, reason: 'SDK' });
  }
  await waitTicks(spec, 1);
 }
 throw Error(`slashWebAt(${webX},${webZ}) exceeded cap`);
}

async function keepProtectedInArena(spec: Session): Promise<void> {
 const st = spec.sdk.getState();
 const prayerPts = st?.prayers?.prayerPoints ?? 0;
 const magicPrayOn = !!st?.prayers?.activePrayers?.[PROTECT_FROM_MAGIC_INDEX];
 const inv = spec.sdk.getInventory();
 if (prayerPts <= 14) {
  const pot = inv.find(i => [2434, 139, 141, 143].includes(i.id));
  if (pot) await spec.direct({ type: 'useInventoryItem', slot: pot.slot, optionIndex: 1, reason: 'SDK' });
 }
 if (!magicPrayOn && (spec.sdk.getState()?.prayers?.prayerPoints ?? 0) > 0) {
  await spec.direct({ type: 'togglePrayer', prayerIndex: PROTECT_FROM_MAGIC_INDEX, reason: 'SDK' });
 }
 const hp = spec.sdk.getSkill('Hitpoints')?.level ?? 10;
 if (hp <= 7) {
  const shark = inv.find(i => i.id === ITEM_IDS.shark);
  if (shark) await spec.direct({ type: 'useInventoryItem', slot: shark.slot, optionIndex: 1, reason: 'SDK' });
 }
 await drinkForMagic(spec, 75);
}

/** The Magic drink of the pack and the levels that it adds: 4 for a Magic potion, 2 + 2% for a Wizard's mind bomb (consume_effects.dbrow). */
export function magicDrink<T extends { id: number }>(inv: readonly T[], base: number): { item: T; adds: number } | undefined {
 const potion = inv.find(i => [ITEM_IDS.magic_potion_4, 3042, 3044, 3046].includes(i.id));
 if (potion) return { item: potion, adds: 4 };
 const bomb = inv.find(i => i.id === ITEM_IDS.wizards_mind_bomb);
 return bomb && { item: bomb, adds: 2 + Math.floor((base * 2) / 100) };
}

const lastDrinkTick = new WeakMap<Session, number>();

/** Drinks when the drink lifts the level to `needed`. The new level shows after 1 to 2 ticks, so a second drink waits. */
async function drinkForMagic(spec: Session, needed: number): Promise<boolean> {
 if (spec.tick() - (lastDrinkTick.get(spec) ?? -99) < 4) return false;
 const base = skillLevel(spec, 'Magic');
 const drink = magicDrink(spec.sdk.getInventory(), base);
 if (!drink || base + drink.adds < needed || (spec.sdk.getSkill('Magic')?.level ?? base) >= needed) return false;
 lastDrinkTick.set(spec, spec.tick());
 await spec.direct({ type: 'useInventoryItem', slot: (drink.item as unknown as { slot: number }).slot, optionIndex: 1, reason: 'SDK' });
 return true;
}

export async function reachMageArena(spec: Session, start: number, deadline: number): Promise<void> {
 // teleport.rs2 refuses Ardougne Teleport before Plague City is complete, so a new account goes through Camelot.
 const plagueCityDone = questFlags(spec.client)?.some(f => f.name === 'Plague City' && f.state === 'complete') === true;
 const useArdy =
  plagueCityDone &&
  skillLevel(spec, 'Magic') >= 51 &&
  countItem(spec.sdk.getInventory(), ITEM_IDS.waterrune) >= 2 &&
  countItem(spec.sdk.getInventory(), ITEM_IDS.lawrune) >= 2;
 const teleSpell = componentId(useArdy ? 'magic:ardougne_teleport' : 'magic:camelot_teleport');
 while (spec.tick() < deadline) {
  const p = playerPos(spec);
  if (useArdy ? (p && p.worldX >= 2645 && p.worldX <= 2685 && p.worldZ >= 3280 && p.worldZ <= 3325) : (p && p.worldX < 2820 && p.worldZ > 3420 && p.worldZ < 4000)) break;
  if (spec.sdk.getState()?.dialog?.isOpen) {
   await spec.direct({ type: 'closeModal', reason: 'SDK' });
   await waitTicks(spec, 1);
   continue;
  }
  await spec.direct({ type: 'clickComponent', componentId: teleSpell, reason: 'SDK' });
  await waitTicks(spec, 1);
 }

 // East Ardougne Wilderness lever -> Deserted Keep
 const teleWalker = await sessionWalker(spec);
 logPhase(spec, start, useArdy ? 'magic_ardy_tele' : 'magic_cam_tele');
 const ardyWalk = await walkPath(
  teleWalker,
  useArdy
   ? [
      { x: 2615, z: 3315, tol: 2 },
      { x: ARDOUGNE_LEVER.x, z: ARDOUGNE_LEVER.z, tol: 1 },
     ]
   : [
      { x: 2749, z: 3458, tol: 2 },
      { x: 2712, z: 3451, tol: 2 },
      { x: 2690, z: 3430, tol: 2 },
      { x: 2664, z: 3406, tol: 2 },
      { x: 2612, z: 3393, tol: 2 },
      { x: 2582, z: 3351, tol: 2 },
      { x: 2580, z: 3321, tol: 2 },
      { x: ARDOUGNE_LEVER.x, z: ARDOUGNE_LEVER.z, tol: 1 },
     ],
  { maxTicks: Math.max(10, Math.min(125, deadline - spec.tick())) },
 );
 if (!ardyWalk.ok && !nearTile(spec, ARDOUGNE_LEVER.x, ARDOUGNE_LEVER.z, 2)) {
  await navigateWorld(spec, ARDOUGNE_LEVER.x, ARDOUGNE_LEVER.z, 0, Math.max(10, deadline - spec.tick()));
 }
 await pullArdougneLever(spec, deadline);
 logPhase(spec, start, 'magic_wildy_keep');

 // Exit Deserted Keep inner walls before slashing north Keep web (3158,3951) -> run to Mage Arena cellar.
 await walkKeepToArena(spec, deadline);
}

/** Pulls the East Ardougne lever until the player stands in the Deserted Keep. */
export async function pullArdougneLever(spec: Session, deadline: number): Promise<void> {
 while (spec.tick() < deadline) {
  const p = playerPos(spec);
  if (p && p.worldX > 3120 && p.worldZ > 3900) break;
  const d = spec.sdk.getDialog();
  if (d?.isOpen && !d.isWaiting) {
   const yes = d.options.find((o: any) => /yes|brave|pull/i.test(o.text));
   await spec.direct({ type: 'clickDialogOption', optionIndex: yes?.index ?? d.options[0]?.index ?? 0, reason: 'SDK' });
  } else if (!d?.isOpen) {
   const lever = findLocBy(spec, l => l.id === 1814);
   if (lever) await spec.direct({ type: 'interactLoc', x: lever.x, z: lever.z, locId: lever.id, optionIndex: 1, reason: 'SDK' });
  }
  await waitTicks(spec, 1);
 }
}

/** From the lever in the Deserted Keep to Kolodion's cave: three webs, then the arena lever. */
async function walkKeepToArena(spec: Session, deadline: number): Promise<void> {
 const keepWalker = await sessionWalker(spec);
 await walkPath(keepWalker, [{ x: 3158, z: 3950, tol: 1 }], { maxTicks: Math.max(10, Math.min(40, deadline - spec.tick())) });
 await slashWebAt(spec, 3158, 3951, 3158, 3952, () => (playerPos(spec)?.worldZ ?? 0) >= 3952, deadline);
 const arenaWalk = await walkPath(
  keepWalker,
  [
   { x: 3129, z: 3957, tol: 2 },
   { x: 3111, z: 3955, tol: 2 },
   { x: MAGE_ARENA_DOOR_AREA.x, z: MAGE_ARENA_DOOR_AREA.z, tol: 1 },
  ],
  { maxTicks: Math.max(10, Math.min(40, deadline - spec.tick())) },
 );
 if (!arenaWalk.ok && !nearTile(spec, MAGE_ARENA_DOOR_AREA.x, MAGE_ARENA_DOOR_AREA.z, 2)) {
  await navigateWorld(spec, MAGE_ARENA_DOOR_AREA.x, MAGE_ARENA_DOOR_AREA.z, 0, Math.max(10, deadline - spec.tick()));
 }
 await passArenaDoorToCave(spec, deadline);
}

/** The two webs at the arena door and the lever behind them. */
export async function passArenaDoorToCave(spec: Session, deadline: number): Promise<void> {
 await slashWebAt(spec, 3095, 3957, 3094, 3957, () => (playerPos(spec)?.worldX ?? 9999) <= 3094, deadline);
 await slashWebAt(spec, 3093, 3957, 3092, 3957, () => (playerPos(spec)?.worldX ?? 9999) <= 3092, deadline);
 const knifeDropSlot = spec.sdk.getInventory().find(i => i.id === ITEM_IDS.knife)?.slot;
 if (knifeDropSlot !== undefined) {
  void spec.direct({ type: 'dropItem', slot: knifeDropSlot, reason: 'SDK' });
 }

 while (spec.tick() < deadline && (playerPos(spec)?.worldZ ?? 0) < 4500) {
  const lever = findLocBy(spec, l => l.id === 5959);
  if (lever) await spec.direct({ type: 'interactLoc', x: lever.x, z: lever.z, locId: lever.id, optionIndex: 1, reason: 'SDK' });
  await waitTicks(spec, 1);
 }

}

const ARENA_KEEP: ReadonlySet<number> = new Set([
 ITEM_IDS.bloodrune,
 ITEM_IDS.airrune,
 ITEM_IDS.earthrune,
 ITEM_IDS.cosmicrune,
 ITEM_IDS.lawrune,
 ITEM_IDS.magic_potion_4,
 3042,
 3044,
 3046,
 ITEM_IDS.wizards_mind_bomb,
 ITEM_IDS.shark,
 ...ENCHANT_TIERS.map(t => t.ringId),
]);

/** The slots of the pack that the rest of the run does not use. */
export function arenaJunk(inv: readonly { id: number; slot: number }[]): number[] {
 return inv.filter(i => !ARENA_KEEP.has(i.id)).map(i => i.slot);
}

async function completeMageArena(spec: Session, start: number, deadline: number): Promise<void> {
 await reachMageArena(spec, start, deadline);
 await askKolodionForFight(spec, deadline);
 logPhase(spec, start, 'magic_kolodion_arena');
 await fightKolodion(spec, deadline);
 logPhase(spec, start, 'magic_kolodion_done');
 await takeCapeAndStaff(spec, start, deadline);
}

/** Talks to Kolodion (905) until he teleports the player into the arena. "That's barbaric!" is one page shorter than "Can I fight here?". */
export async function askKolodionForFight(spec: Session, deadline: number): Promise<void> {
 while (spec.tick() < deadline && (playerPos(spec)?.worldZ ?? 0) > 4500) {
  const d = spec.sdk.getDialog();
  if (d?.isOpen) {
   if (!d.isWaiting) {
    const opt = d.options.find((o: any) => /barbaric|yes indeedy|let's fight/i.test(o.text));
    await spec.direct({ type: 'clickDialogOption', optionIndex: opt?.index ?? d.options[0]?.index ?? 0, reason: 'SDK' });
   }
  } else {
   const kolo = findNpcBy(spec, n => n.id === 905 || /^kolodion$/i.test(n.name));
   if (kolo) await spec.direct({ type: 'interactNpc', npcIndex: kolo.index, optionIndex: 1, reason: 'SDK' });
  }
  await waitTicks(spec, 1);
 }
}

async function fightKolodion(spec: Session, deadline: number): Promise<void> {
 // Fight all 5 Kolodion forms with Fire Blast/Wave + Protect from Magic, enchanting rings inside the 5-tick cooldown.
 const fireWave = componentId('magic:fire_wave');
 const fireBlast = componentId('magic:fire_blast');
 let prevCastXp = skillXp(spec, 'Magic');
 let lastCastXpTick = -99;
 let lastEnchantSentTick = -99;
 while (spec.tick() < deadline && (playerPos(spec)?.worldZ ?? 0) < 4500) {
  await keepProtectedInArena(spec);
  const nowXp = skillXp(spec, 'Magic');
  if (nowXp > prevCastXp) {
   prevCastXp = nowXp;
   lastCastXpTick = spec.tick() - 1;
  }
  const acts: Promise<unknown>[] = [];
  if (spec.sdk.getState()?.dialog?.isOpen) {
   acts.push(spec.direct({ type: 'closeModal', reason: 'SDK' }));
  }
  const boss = spec.sdk.getNearbyNpcs().find(n => [907, 908, 909, 910, 911].includes(n.id) || (/kolodion/i.test(n.name) && n.optionsWithIndex.some(o => /attack/i.test(o.text))));
  const sinceCast = spec.tick() - lastCastXpTick;
  if (boss && sinceCast >= 4) {
   const spell = (spec.sdk.getSkill('Magic')?.level ?? skillLevel(spec, 'Magic')) >= 75 ? fireWave : fireBlast;
   acts.push(spec.direct({ type: 'spellOnNpc', npcIndex: boss.index, spellComponent: spell, reason: 'SDK' }));
  } else if (sinceCast === 1 && spec.tick() - lastEnchantSentTick >= 4) {
   const ring = bestRing(spec.sdk.getInventory(), skillLevel(spec, 'Magic'));
   if (ring) {
    lastEnchantSentTick = spec.tick();
    acts.push(spec.direct({ type: 'spellOnItem', slot: ring.slot, spellComponent: ring.component, reason: 'SDK' }));
   }
  }
  if (acts.length) await Promise.all(acts);
  await waitTicks(spec, 1);
 }
}

/** Sparkling pool, god cape, then the staff of the guardian, which unlocks Charge. `idle` runs in each tick of the two walks. */
export async function takeCapeAndStaff(spec: Session, start: number, deadline: number, idle?: () => Promise<void>, keep?: ReadonlySet<number>): Promise<void> {
 // Disable Protect from Magic once returned to cellar
 if (spec.sdk.getState()?.prayers?.activePrayers?.[PROTECT_FROM_MAGIC_INDEX]) {
  await spec.direct({ type: 'togglePrayer', prayerIndex: PROTECT_FROM_MAGIC_INDEX, reason: 'SDK' });
 }

 // Finish Kolodion dialog -> jump Sparkling Pool (2878) -> Chamber (2509,4689)
 while (spec.tick() < deadline) {
  const pool = findLocBy(spec, l => l.id === 2878);
  const p = playerPos(spec);
  if (p && p.worldZ > 4600 && p.worldX < 2525 && !pool) break;
  const d = spec.sdk.getDialog();
  if (d?.isOpen) {
   if (!d.isWaiting) await spec.direct({ type: 'clickDialogOption', optionIndex: d.options[0]?.index ?? 0, reason: 'SDK' });
  } else if (pool) {
   await spec.direct({ type: 'interactLoc', x: pool.x, z: pool.z, locId: pool.id, optionIndex: 1, reason: 'SDK' });
  }
  await waitTicks(spec, 1);
 }
 logPhase(spec, start, 'magic_pool_done');

 // The cape and the staff each need a free slot. Finished rings and empty glasses give no more XP.
 const inv = spec.sdk.getInventory();
 const junk = arenaJunk(keep ? inv.filter(i => !keep.has(i.id)) : inv);
 await Promise.all(junk.slice(0, 4).map(slot => spec.direct({ type: 'dropItem', slot, reason: 'SDK' })));
 // Path inside Chamber from Sparkling Pool (2509,4689) to Zamorak statue (2516,4720), then pray & pick up cape (2414).
 await spec.direct({ type: 'walkTo', x: 2516, z: 4718, running: true, reason: 'SDK' });
 await walkInChamber(spec, 2516, 4718, idle);

 // Pray at Zamorak statue (2874 at 2516,4721) -> click mesbox continues -> pick up cape (2414) off ground
 // The script of the statue drops the cape before its last page, and a second click on the statue starts the prayer again.
 let prayedAt = -99;
 while (spec.tick() < deadline && countItem(spec.sdk.getInventory(), 2414) === 0) {
  const seen = spec.sdk.getState()?.groundItems?.find((g: any) => g.id === 2414);
  if (seen) {
   await spec.direct({ type: 'pickupItem', x: seen.x, z: seen.z, itemId: 2414, reason: 'SDK' });
   await waitTicks(spec, 1);
   continue;
  }
  const d = spec.sdk.getDialog();
  if (d?.isOpen) {
   if (!d.isWaiting) await spec.direct({ type: 'clickDialogOption', optionIndex: d.options[0]?.index ?? 0, reason: 'SDK' });
   await waitTicks(spec, 1);
   continue;
  }
  const held = (spec.sdk.getState()?.player as { delayed?: boolean } | undefined)?.delayed === true;
  if (!held && spec.tick() - prayedAt >= 12) {
   const statue = findLocBy(spec, l => l.id === 2874);
   if (statue) prayedAt = spec.tick();
   if (statue) await spec.direct({ type: 'interactLoc', x: statue.x, z: statue.z, locId: statue.id, optionIndex: 1, reason: 'SDK' });
   else await spec.direct({ type: 'walkTo', x: 2516, z: 4718, running: true, reason: 'SDK' });
  }
  await waitTicks(spec, 1);
 }

 // Path back to Chamber Guardian (904 at 2508,4696) -> receive staff (2417, sets %magearena = 8)
 await spec.direct({ type: 'walkTo', x: 2508, z: 4695, running: true, reason: 'SDK' });
 await walkInChamber(spec, 2508, 4695, idle);
 logPhase(spec, start, 'magic_guardian_start');
 while (spec.tick() < deadline && countItem(spec.sdk.getInventory(), 2417) === 0) {
  const st = spec.sdk.getState();
  const d = spec.sdk.getDialog();
  if (st?.interface?.isOpen) {
   await spec.direct({ type: 'closeModal', reason: 'SDK' });
   await waitTicks(spec, 1);
   continue;
  }
  if (d?.isOpen) {
   if (!d.isWaiting) {
    const safeOpt = d.options.find((o: any) => /no thanks|charge/i.test(o.text));
    if (d.options.some((o: any) => /what do you have to offer/i.test(o.text))) {
     if (safeOpt) await spec.direct({ type: 'clickDialogOption', optionIndex: safeOpt.index, reason: 'SDK' });
     else await spec.direct({ type: 'closeModal', reason: 'SDK' });
    } else {
     await spec.direct({ type: 'clickDialogOption', optionIndex: d.options[0]?.index ?? 0, reason: 'SDK' });
    }
   }
  } else {
   const groundStaff = spec.sdk.getState()?.groundItems?.find((g: any) => g.id === 2417);
   if (groundStaff) {
    await spec.direct({ type: 'pickupItem', x: groundStaff.x, z: groundStaff.z, itemId: 2417, reason: 'SDK' });
   } else {
    const guardian = findNpcBy(spec, n => n.id === 904 || /guardian/i.test(n.name));
    if (guardian) await spec.direct({ type: 'interactNpc', npcIndex: guardian.index, optionIndex: 1, reason: 'SDK' });
    else await spec.direct({ type: 'walkTo', x: 2508, z: 4695, running: true, reason: 'SDK' });
   }
  }
  await waitTicks(spec, 1);
 }
 if (spec.sdk.getState()?.dialog?.isOpen) {
  await spec.direct({ type: 'closeModal', reason: 'SDK' });
 }
 logPhase(spec, start, 'magic_charge_unlocked');
}

async function walkInChamber(spec: Session, x: number, z: number, idle?: () => Promise<void>): Promise<void> {
 const end = spec.tick() + 25;
 // The server drops the steps of a walk packet that comes in the tick of a spell, so no spell goes out in the first tick.
 let last = '';
 while (spec.tick() < end && !nearTile(spec, x, z, 2, 0)) {
  const p = playerPos(spec);
  const now = `${p?.worldX},${p?.worldZ}`;
  if (idle && now === last) await spec.direct({ type: 'walkTo', x, z, running: true, reason: 'SDK' });
  else if (idle && last) await idle();
  last = now;
  await waitTicks(spec, 1);
 }
}

export async function spamChargeTo99(spec: Session, target: number, deadline: number): Promise<void> {
 const charge = componentId('magic:charge');
 while (spec.tick() < deadline && skillLevel(spec, 'Magic') < target) {
  // charge.rs2 calls if_close on click and has zero p_delay: all 5 casts/tick resolve even over levelup modals.
  const acts: Promise<unknown>[] = [];
  acts.push(drinkForMagic(spec, 80));
  for (let i = 0; i < 5; i++) {
   acts.push(spec.direct({ type: 'clickComponent', componentId: charge, reason: 'SDK' }));
  }
  await Promise.all(acts);
  await waitTicks(spec, 1);
 }
}

export async function leaveTutorialForMagic(spec: Session, deadline: number): Promise<void> {
 // Mage Arena fight sends spellOnNpc/spellOnItem every tick under explicit Protect from Magic; stop auto-PrayerGuard holds.
 await releasePrayerGuard(spec);
 await skipTutorialFast(spec, deadline);
 await dropItemsFast(spec, new Set(), deadline);
 if (((spec.client as { var?: number[] } | undefined)?.var?.[173] ?? 0) !== 1) {
  await spec.direct({ type: 'clickComponent', componentId: 153, reason: 'SDK' });
 }
}

interface MagicPhaseTicks {
 wind: number;
 enchant: number;
 trade: number;
}

const CASTLE_WARS_CHEST = { x: 2444, z: 3083 } as const;
const ENCHANT_RUNES: ReadonlySet<number> = new Set([ITEM_IDS.cosmicrune, ITEM_IDS.airrune, ITEM_IDS.waterrune, ITEM_IDS.earthrune]);
const ARENA_RUNES: ReadonlySet<number> = new Set([ITEM_IDS.cosmicrune, ITEM_IDS.airrune, ITEM_IDS.earthrune]);
const ARENA_RINGS = 16;
const ARENA_KIT: readonly number[] = [
 ITEM_IDS.bloodrune,
 ITEM_IDS.lawrune,
 ITEM_IDS.knife,
 ITEM_IDS.prayer_potion_4,
 ITEM_IDS.wizards_mind_bomb,
 ITEM_IDS.shark,
];

export async function openCastleWarsChest(spec: Session, deadline: number): Promise<void> {
 while (spec.tick() < deadline && !spec.sdk.getState()?.bank?.isOpen) {
  const chest = findLocBy(spec, l => l.id === CASTLE_WARS_CHEST_ID);
  const { x, z } = chest ?? CASTLE_WARS_CHEST;
  await spec.direct({ type: 'interactLoc', x, z, locId: CASTLE_WARS_CHEST_ID, optionIndex: 1, reason: 'SDK' });
  await waitTicks(spec, 1);
 }
}

export type BankClick = { type: 'bankDeposit' | 'bankWithdraw'; slot: number; amount: number; reason: string };

// Sends the clicks in ticks of 5 (the packet limit of a tick) and closes the bank with a step on the own tile.
export async function sendBankClicks(spec: Session, clicks: readonly BankClick[], close: boolean): Promise<void> {
 for (let i = 0; i < clicks.length; i += 5) {
  await Promise.all(clicks.slice(i, i + 5).map(c => spec.direct(c)));
  await waitTicks(spec, 1);
 }
 if (!close) return;
 await ownTileWalk(spec);
 await waitTicks(spec, 1);
}

function depositClicks(spec: Session, keep: ReadonlySet<number>): BankClick[] {
 const seen = new Set<number>();
 const clicks: BankClick[] = [];
 for (const item of spec.sdk.getInventory()) {
  if (keep.has(item.id) || seen.has(item.id)) continue;
  seen.add(item.id);
  clicks.push({ type: 'bankDeposit', slot: item.slot, amount: -1, reason: 'SDK' });
 }
 return clicks;
}

/** Which rings the next round takes: the lowest tiers first, and never the diamond rings that the arena fight enchants. */
export function ringRound(bank: ReadonlyMap<number, number>, free: number): { id: number; count: number; all: boolean }[] {
 const out: { id: number; count: number; all: boolean }[] = [];
 for (const ring of MAGIC_BANK_RINGS) {
  const have = bank.get(ring.id) ?? 0;
  const spare = ring.id === ITEM_IDS.diamond_ring ? have - ARENA_RINGS : have;
  const count = Math.min(spare, free);
  if (count <= 0) continue;
  // Withdraw-All stops at the free slots, so it is exact when it empties the row or fills the pack.
  out.push({ id: ring.id, count, all: count === have || count === free });
  free -= count;
 }
 return out;
}

function withdrawClicks(slot: number, count: number, all: boolean): BankClick[] {
 if (all) return [{ type: 'bankWithdraw', slot, amount: -1, reason: 'SDK' }];
 const clicks: BankClick[] = [];
 for (const step of [10, 5, 1]) for (; count >= step; count -= step) clicks.push({ type: 'bankWithdraw', slot, amount: step, reason: 'SDK' });
 return clicks;
}

const bankSlots = (spec: Session): { id: number; slot: number; count: number }[] => spec.sdk.getState()?.bank?.items ?? [];

/** Enchants every ring from the Castle Wars chest, then takes the arena goods. */
async function enchantAtCastleWars(spec: Session, target: number, start: number, deadline: number): Promise<number> {
 const stop = () => spec.tick() >= deadline;
 await rubRingOfDueling(spec, /castle wars/i, { x: 2440, z: 3090 }, stop);
 await openCastleWarsChest(spec, deadline);
 logPhase(spec, start, 'magic_cw_chest');
 let enchantTicks = 0;
 for (let round = 0; !stop(); round++) {
  await openCastleWarsChest(spec, deadline);
  await sendBankClicks(spec, depositClicks(spec, ENCHANT_RUNES), false);
  const rows = bankSlots(spec);
  const free = 28 - spec.sdk.getInventory().length;
  const take = ringRound(new Map(rows.map(r => [r.id, r.count])), free);
  if (!take.length) break;
  await sendBankClicks(spec, take.flatMap(t => withdrawClicks(rows.find(r => r.id === t.id)!.slot, t.count, t.all)), true);
  const e0 = spec.tick();
  const xp0 = skillXp(spec, 'Magic');
  await enchantHeldRings(spec, target, deadline, `round${round}`);
  enchantTicks += spec.tick() - e0;
  if (skillXp(spec, 'Magic') === xp0) throw Error(`no ring was enchanted in round ${round} at Magic ${skillLevel(spec, 'Magic')}`);
 }
 const rows = bankSlots(spec);
 const kit = ARENA_KIT.flatMap(id => rows.filter(r => r.id === id)).map((r): BankClick => ({ type: 'bankWithdraw', slot: r.slot, amount: -1, reason: 'SDK' }));
 kit.unshift(...depositClicks(spec, ARENA_RUNES));
 const rings = rows.find(r => r.id === ITEM_IDS.diamond_ring);
 if (rings) kit.push({ type: 'bankWithdraw', slot: rings.slot, amount: -1, reason: 'SDK' });
 await sendBankClicks(spec, kit, true);
 return enchantTicks;
}

/** One trade at Lumbridge with notes, then the Castle Wars chest: one supplier in place of one for each batch. */
async function executeMagicBank(spec: Session, target: number, start: number, deadline: number, receiveKit: () => Promise<void>): Promise<MagicResult> {
 await leaveTutorialForMagic(spec, deadline);
 const t0 = spec.tick();
 await receiveKit();
 const trade = spec.tick() - t0;
 for (const id of [ITEM_IDS.amulet_of_magic, ITEM_IDS.staff_of_fire]) {
  const worn = spec.sdk.getInventory().find(x => x.id === id);
  if (worn) await spec.bot.equipItem(worn);
 }
 const w0 = spec.tick();
 await castWindStrikeToLevel7(spec, deadline);
 const wind = spec.tick() - w0;
 const enchant = await enchantAtCastleWars(spec, target, start, deadline);
 return finishAtMageArena(spec, target, start, deadline, { wind, enchant, trade });
}

interface MagicResult {
 ok: boolean;
 detail: string;
 ticks: number;
 level: number;
 xp: number;
}

async function executeMagicLoop(
 spec: Session,
 target: number,
 start: number,
 deadline: number,
 receiveBatch: (batch: MagicBatchPlan, index: number) => Promise<void>,
 useSafeFoyer = false,
): Promise<MagicResult> {
 await leaveTutorialForMagic(spec, deadline);

 let windTicks = 0;
 let tradeTicks = 0;
 let enchantTicks = 0;
 for (let i = 0; i < MAGIC_BATCHES.length; i++) {
  const batch = MAGIC_BATCHES[i]!;
  if (i >= 1) {
   // Drop finished jewellery and Batch 0 leftovers (mindrune/shark) at 5/tick so Batch 1..4 (24 rings + 4 runes) fit in 28 slots.
   await dropItemsFast(
    spec,
    new Set([ITEM_IDS.cosmicrune, ITEM_IDS.airrune, ITEM_IDS.waterrune, ITEM_IDS.earthrune]),
    deadline,
   );
  }
  const tr0 = spec.tick();
  await receiveBatch(batch, i);
  tradeTicks += spec.tick() - tr0;
  if (i === 0) {
   const staff = spec.sdk.getInventory().find(x => x.id === ITEM_IDS.staff_of_fire);
   if (staff) await spec.bot.equipItem(staff);
   const w0 = spec.tick();
   await castWindStrikeToLevel7(spec, deadline);
   windTicks = spec.tick() - w0;
   const courtyardWalker = await sessionWalker(spec);
   if (useSafeFoyer) {
    // Move inside Lumbridge Castle foyer (3210,3218) so wandering Giant spiders cannot interrupt Batch 1..5 trades.
    await walkPath(
     courtyardWalker,
     [
      { x: 3215, z: 3219, tol: 1 },
      { x: 3210, z: 3218, tol: 0 },
     ],
     { maxTicks: Math.max(10, Math.min(25, deadline - spec.tick())) },
    );
   } else if (!nearTile(spec, LUMBRIDGE_SAFE_SPOT.x, LUMBRIDGE_SAFE_SPOT.z, 2, LUMBRIDGE_SAFE_SPOT.level)) {
    await walkPath(courtyardWalker, [{ x: LUMBRIDGE_SAFE_SPOT.x, z: LUMBRIDGE_SAFE_SPOT.z, tol: 1 }], {
     maxTicks: Math.max(10, Math.min(25, deadline - spec.tick())),
    });
   }
  }
  if (i < MAGIC_BATCHES.length - 1) {
   const e0 = spec.tick();
   await enchantHeldRings(spec, target, deadline, `batch${i}`);
   enchantTicks += spec.tick() - e0;
  }
 }

 return finishAtMageArena(spec, target, start, deadline, { wind: windTicks, enchant: enchantTicks, trade: tradeTicks });
}

async function finishAtMageArena(spec: Session, target: number, start: number, deadline: number, phase: MagicPhaseTicks): Promise<MagicResult> {
 let enchantTicks = phase.enchant;
 const amulet = spec.sdk.getInventory().find(x => x.id === ITEM_IDS.amulet_of_magic);
 if (amulet) await spec.bot.equipItem(amulet);
 await buryBones(spec, deadline);
 const preArenaTicks = spec.tick() - start;
 logPhase(spec, start, `magic_pre_arena lvl=${skillLevel(spec, 'Magic')} pray=${skillLevel(spec, 'Prayer')}`);

 // No batch carries death runes for Fire Blast: the base level plus the drink must reach Fire Wave (75).
 const base = skillLevel(spec, 'Magic');
 const adds = magicDrink(spec.sdk.getInventory(), base)?.adds ?? 0;
 if (base + adds < 75) throw Error(`Magic ${base} + ${adds} before Mage Arena does not reach Fire Wave 75`);
 await completeMageArena(spec, start, deadline);
 const arenaDoneTicks = spec.tick() - start;
 // Finish the remaining rings when the fight ended too low, then drink for Charge at 80.
 const chargeBase = 80 - (magicDrink(spec.sdk.getInventory(), 76)?.adds ?? 0);
 if (skillLevel(spec, 'Magic') < chargeBase) {
  const ePost0 = spec.tick();
  await enchantHeldRings(spec, chargeBase, deadline, 'postArena');
  enchantTicks += spec.tick() - ePost0;
 }
 if (await drinkForMagic(spec, 80)) await waitTicks(spec, 1);
 // Fallback if still below boosted 80 Magic.
 const camelotFallback = componentId('magic:camelot_teleport');
 while (spec.tick() < deadline && (spec.sdk.getSkill('Magic')?.level ?? skillLevel(spec, 'Magic')) < 80) {
  await spec.direct({ type: 'clickComponent', componentId: camelotFallback, reason: 'SDK' });
  await waitTicks(spec, 4);
 }
 if ((spec.sdk.getSkill('Magic')?.level ?? skillLevel(spec, 'Magic')) < 80) {
  throw Error(`magic < 80 (${spec.sdk.getSkill('Magic')?.level ?? skillLevel(spec, 'Magic')}) before Charge`);
 }
 await spamChargeTo99(spec, target, deadline);

 const level = skillLevel(spec, 'Magic');
 const xp = skillXp(spec, 'Magic');
 const ok = level >= target && xp >= (target === 99 ? goalXp() : 0);
 const ticks = spec.tick() - start;
 return {
  ok,
  detail: `skill=magic level=${level} xp=${xp} ticks=${ticks} pre=${preArenaTicks} arena=${arenaDoneTicks} wind=${phase.wind} ench=${enchantTicks} tr=${phase.trade} at=${playerPos(spec)?.worldX},${playerPos(spec)?.worldZ}`,
  ticks,
  level,
  xp,
 };
}

export async function runMagicSpecialist(
 spec: Session,
 helpers: readonly Session[],
 opts: { cap: number; target?: number },
): Promise<{ ok: boolean; detail: string; ticks: number; level: number; xp: number }> {
 assertCatalogItems(MAGIC_SUPPLY_BILL);
 if (helpers.length < MAGIC_BATCHES.length) {
  throw Error(`magic specialist requires ${MAGIC_BATCHES.length} helpers, got ${helpers.length}`);
 }
 const target = opts.target ?? 99;
 const start = spec.tick();
 const deadline = start + opts.cap;
 let done = false;
 const keepers = helpers.map((h, idx) =>
  (async () => {
   if (idx >= 1) {
    const hw = await sessionWalker(h);
    await walkPath(hw, [{ x: 3215, z: 3219, tol: 1 }, { x: 3211, z: 3218, tol: 1 }], { maxTicks: 25 }).catch(() => {});
   }
   while (!done && h.tick() < deadline) await waitTicks(h, 1);
  })(),
 );

 try {
  return await executeMagicLoop(
   spec,
   target,
   start,
   deadline,
   (batch, i) =>
    burstTradeHost(spec, helpers[i]!, {
     giveIds: batch.give.map(g => g.id),
     returnIds: batch.returnIds,
     deadlineTick: deadline,
     allowHelperOnSingleModal: true,
    }),
   true,
  );
 } finally {
  done = true;
  await Promise.allSettled(keepers);
 }
}

export async function runMagicExternal(
 spec: Session,
 supplierNames: readonly string[],
 opts: { cap: number; target?: number },
): Promise<{ ok: boolean; detail: string; ticks: number; level: number; xp: number }> {
 assertCatalogItems(MAGIC_SUPPLY_BILL);
 if (!supplierNames.length) throw Error('magic external mode requires at least 1 supplier');
 const target = opts.target ?? 99;
 const start = spec.tick();
 const deadline = start + opts.cap;
 if (process.env.MAGIC_KIT === 'bank') {
  const give = [...MAGIC_BANK_GIVE, ...MAGIC_BANK_NOTED.map(r => ({ id: r.certId, count: r.count }))];
  return executeMagicBank(spec, target, start, deadline, async () => {
   await fastTradeExternalReceive(spec, supplierNames, {
    acceptOffer: offer => give.every(g => countItem(offer, g.id) >= g.count),
    deadlineTick: deadline,
   });
  });
 }
 return executeMagicLoop(spec, target, start, deadline, async (batch, index) => {
  const targets = supplierNames.length >= MAGIC_BATCHES.length ? [supplierNames[index]!] : supplierNames;
  await fastTradeExternalReceive(spec, targets, {
   returnIds: batch.returnIds,
   acceptOffer: offer => batch.give.every(g => countItem(offer, g.id) >= g.count),
   deadlineTick: deadline,
  });
 });
}

if (import.meta.main) {
 process.env.PRAYER_GUARD ??= '0';
 const cfg = parseSpecialistArgs(process.argv.slice(2), process.env, {
  cap: 1300,
  target: 99,
  defaultHelpers: MAGIC_BATCHES.length,
 });
 const externalSuppliers = parseExternalSuppliers(cfg.env);
 if (externalSuppliers.length > 0) {
  await withSingleSpecialist(cfg.account, spec =>
   runMagicExternal(spec, externalSuppliers, { cap: cfg.cap, target: cfg.target }),
  );
 } else {
  await withSpecialistFleet(cfg.account, cfg.helpers, (spec, helpers) =>
   runMagicSpecialist(spec, helpers, { cap: cfg.cap, target: cfg.target }),
  );
 }
}

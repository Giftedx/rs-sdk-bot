// Fresh-account 1-to-99 Magic specialist that casts while it walks: one trade at Lumbridge, the Castle Wars chest, a walk to
// the East Ardougne lever, Gundai's bank beside the Mage Arena, Kolodion from Magic 60, then Charge.
import type { Session } from '../packages/core/src/inprocess';
import { componentId } from '../packages/core/src/logout';
import { expandPath, type PathTile } from '../packages/core/src/walk/path';
import { sessionWalker, walkPath } from '../packages/core/src/walk';
import { MAGIC_ARENA_GIVE, MAGIC_ARENA_NOTED } from '../packages/workers/src/logistics/specialist-supply';
import { findLongPath, initPathfinding } from '../vendor/rs-sdk/sdk/pathfinding';
import { rubRingOfDueling } from './combat-quest-specialists';
import {
 countItem,
 fastTradeExternalReceive,
 findNpcBy,
 goalXp,
 ITEM_IDS,
 logPhase,
 parseExternalSuppliers,
 parseSpecialistArgs,
 playerPos,
 skillLevel,
 skillXp,
 waitTicks,
 withSingleSpecialist,
 xpForLevel,
} from './fast-skills-lib';
import {
 ARDOUGNE_LEVER,
 askKolodionForFight,
 ENCHANT_TIERS,
 leaveTutorialForMagic,
 openCastleWarsChest,
 passArenaDoorToCave,
 PROTECT_FROM_MAGIC_INDEX,
 pullArdougneLever,
 sendBankClicks,
 slashWebAt,
 spamChargeTo99,
 takeCapeAndStaff,
 type BankClick,
} from './magic-specialist';

const NATURE_RUNE = 561;
const SAPPHIRE_NOTE = 1638;
const POTION_IDS: readonly number[] = [3040, 3042, 3044, 3046];
const PRAYER_POTION_IDS: readonly number[] = [2434, 139, 141, 143];
const BOOST = 4;
const LOW_ALCH = { component: () => componentId('magic:lowlvl_alchemy'), level: 21 };
/** Kolodion refuses a base level under 60. */
export const ARENA_BASE = 60;
/** The base level that a dose of Magic potion lifts to the 80 of Charge. */
export const CHARGE_BASE = 76;

type Item = { id: number; slot: number; count: number };

/** The waves, best first. The staff of fire gives the fire runes. */
const WAVES = [
 { level: 75, spell: 'magic:fire_wave', runes: [] },
 { level: 70, spell: 'magic:earth_wave', runes: [ITEM_IDS.earthrune] },
 { level: 65, spell: 'magic:water_wave', runes: [ITEM_IDS.waterrune] },
 { level: 62, spell: 'magic:wind_wave', runes: [] },
] as const;

/** The best wave for the boosted level and the held runes. */
export function bestWave(level: number, inv: readonly { id: number; count: number }[]): string | undefined {
 return WAVES.find(w => level >= w.level && w.runes.every(r => (inv.find(i => i.id === r)?.count ?? 0) >= 7))?.spell;
}

/** The item spell with the most XP at this level: a held ring, else low alchemy on the sapphire ring notes. */
export function bestItemSpell(inv: readonly { id: number; slot: number }[], level: number): { slot: number; component: number } | undefined {
 for (const tier of [...ENCHANT_TIERS].reverse()) {
  const ring = level >= tier.level ? inv.find(i => i.id === tier.ringId) : undefined;
  if (ring) return { slot: ring.slot, component: tier.component };
 }
 const note = level >= LOW_ALCH.level && inv.some(i => i.id === NATURE_RUNE) ? inv.find(i => i.id === SAPPHIRE_NOTE) : undefined;
 return note && { slot: note.slot, component: LOW_ALCH.component() };
}

/** The first wave and the best wave. The two between them add less XP than the item spell that a dose costs. */
const ARENA_DOSE_LEVELS: readonly number[] = [62, 75];

/** The level after a dose: 4 more than now, and never more than 4 over the base level (stat_change in consume_effects.dbrow). */
export const afterDose = (base: number, current: number): number => Math.max(current, Math.min(current, base) + BOOST);

/** Whether a dose now opens a spell that the current level does not. */
export function doseOpensSpell(base: number, current: number, inv: readonly { id: number }[], arena: boolean): boolean {
 const needed = [
  ...ENCHANT_TIERS.filter(t => inv.some(i => i.id === t.ringId)).map(t => t.level),
  ...(inv.some(i => i.id === SAPPHIRE_NOTE) ? [LOW_ALCH.level] : []),
  ...(arena ? ARENA_DOSE_LEVELS : []),
 ];
 return needed.some(level => current < level && level <= afterDose(base, current));
}

/** The Magic doses in the pack. Ids 3040, 3042, 3044 and 3046 hold 4, 3, 2 and 1. */
export const dosesOf = (inv: readonly { id: number }[]): number =>
 inv.reduce((sum, i) => sum + (POTION_IDS.includes(i.id) ? (3048 - i.id) / 2 : 0), 0);

const pack = (spec: Session): Item[] => spec.sdk.getInventory() as Item[];
const boosted = (spec: Session): number => spec.sdk.getSkill('Magic')?.level ?? skillLevel(spec, 'Magic');

/** Sends item spells at the rate of the server: a spell on tick T holds the player on T and T+1, and the next one lands on T+3. */
class Caster {
 private lastCast = -99;
 private lastDrink = -99;
 constructor(private readonly spec: Session) {}

 free(): boolean {
  return this.spec.tick() - this.lastCast >= 3;
 }

 /** One dose. It holds the player as long as a spell does. */
 drink(slot: number): Promise<unknown> {
  this.lastDrink = this.spec.tick();
  this.lastCast = this.spec.tick();
  return this.spec.direct({ type: 'useInventoryItem', slot, optionIndex: 1, reason: 'SDK' });
 }

 /** One spell, or the dose that opens a better one, or nothing. */
 cast(opts: { arena?: boolean; until?: number } = {}): Promise<unknown>[] {
  const { spec } = this;
  if (!this.free()) return [];
  if (opts.until !== undefined && skillXp(spec, 'Magic') >= xpForLevel(opts.until)) return [];
  const inv = pack(spec);
  const potion = inv.find(i => POTION_IDS.includes(i.id));
  // Charge needs level 80 at a base level of 76, so the last dose stays.
  const spare = !opts.arena || dosesOf(inv) > 1;
  if (potion && spare && spec.tick() - this.lastDrink >= 3 && doseOpensSpell(skillLevel(spec, 'Magic'), boosted(spec), inv, opts.arena === true)) {
   return [this.drink(potion.slot)];
  }
  const spell = bestItemSpell(inv, boosted(spec));
  if (!spell) return [];
  this.lastCast = spec.tick();
  const acts: Promise<unknown>[] = [];
  if (spec.sdk.getState()?.dialog?.isOpen) acts.push(spec.direct({ type: 'closeModal', reason: 'SDK' }));
  acts.push(spec.direct({ type: 'spellOnItem', slot: spell.slot, spellComponent: spell.component, reason: 'SDK' }));
  return acts;
 }
}

const d8 = (a: PathTile, b: PathTile) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
const WEARABLE_RINGS: readonly number[] = [2554, 2552, 2550, 2568];

/**
 * Walks through `points` and casts on the way. The server moves a held player along the steps that it already has, so a spell
 * costs no step. Three rules follow from World.ts and Player.ts:
 * a walk packet in the tick of a spell loses its steps, so a walk packet has a tick of its own;
 * a queued level-up stops the steps after a walk packet, until an item click clears moveClickRequest (OpHeldHandler.ts);
 * a held player loses the steps of a new walk packet, so the packet goes out on a free tick.
 */
async function castWalk(spec: Session, caster: Caster, points: readonly PathTile[], deadline: number, until?: number): Promise<void> {
 const walker = await sessionWalker(spec, { noFareFloat: true });
 const here = () => { const p = playerPos(spec); return p ? { x: p.worldX, z: p.worldZ } : undefined; };
 const from = here();
 if (!from) throw Error('castWalk has no position');
 const tiles: PathTile[] = [from];
 initPathfinding();
 for (const to of points) {
  const start = tiles.at(-1)!;
  tiles.push(...expandPath(start, findLongPath(0, start.x, start.z, to.x, to.z, 5000)));
  if (d8(tiles.at(-1)!, to) > 1) throw Error(`no path to ${to.x},${to.z}`);
 }
 const end = tiles.length - 1;
 let at = 0;
 let sent = 0;
 let still = 0;
 let wear = false;
 let last = from;
 while (spec.tick() < deadline) {
  const p = here() ?? last;
  for (let i = Math.min(end, at + 12); i > at; i--) if (d8(tiles[i]!, p) <= d8(tiles[at]!, p)) { at = i; break; }
  still = d8(p, last) === 0 ? still + 1 : 0;
  last = p;
  if (d8(p, tiles[end]!) <= 1) return;
  if (still >= 10) break;
  if (caster.free()) {
   if (sent === 0 || (sent < end && sent - at <= 8) || still >= 3) {
    // The client routes inside its loaded scene, and it refuses a target that it cannot route to.
    wear = true;
    for (const look of [60, 45, 30, 20, 12]) {
     sent = Math.min(end, at + look);
     const r = await spec.direct({ type: 'walkTo', x: tiles[sent]!.x, z: tiles[sent]!.z, running: true, reason: 'SDK' }) as { success?: boolean; data?: { outOfRange?: boolean } } | undefined;
     if (r?.success !== false && !r?.data?.outOfRange) break;
     console.log(`CAST_WALK_SHORTER at=${p.x},${p.z} look=${look} ${JSON.stringify(r).slice(0, 120)}`);
    }
   } else {
    const acts: Promise<unknown>[] = [];
    const ring = wear ? pack(spec).find(i => WEARABLE_RINGS.includes(i.id)) : undefined;
    if (ring) acts.push(spec.direct({ type: 'useInventoryItem', slot: ring.slot, optionIndex: 2, reason: 'SDK' }));
    wear = false;
    acts.push(...caster.cast({ until }));
    await Promise.all(acts);
   }
  }
  await waitTicks(spec, 1);
 }
 const goal = tiles[end]!;
 console.log(`CAST_WALK_FALLBACK at=${last.x},${last.z} to=${goal.x},${goal.z}`);
 await walkPath(walker, [{ ...goal, tol: 1 }], { maxTicks: Math.max(10, deadline - spec.tick()) });
}

/**
 * One Water Strike with a dose of Magic potion gives Magic 3, also when it misses. The target stands some tiles off, because a hit
 * from it closes the menu of the ring of dueling.
 */
async function strikeToLevel3(spec: Session, deadline: number): Promise<void> {
 const strike = componentId('magic:water_strike');
 while (spec.tick() < deadline) {
  if (skillLevel(spec, 'Magic') >= 3) return;
  const potion = pack(spec).find(i => POTION_IDS.includes(i.id));
  if (boosted(spec) < 5 && potion) {
   await spec.direct({ type: 'useInventoryItem', slot: potion.slot, optionIndex: 1, reason: 'SDK' });
  } else {
   const npc = spec.sdk.getNearbyNpcs()
    .filter(n => n.distance <= 9 && n.reachable !== false && n.optionsWithIndex.some(o => /^attack$/i.test(o.text)) && /^(chicken|rat|giant rat|spider|giant spider|goblin|imp|man|woman)$/i.test(n.name))
    .sort((a, b) => b.distance - a.distance)[0];
   if (npc) await spec.direct({ type: 'spellOnNpc', npcIndex: npc.index, spellComponent: strike, reason: 'SDK' });
  }
  await waitTicks(spec, 1);
 }
 throw Error('strikeToLevel3 exceeded cap');
}

/** Buries every bone. A bone holds the player for 1 tick (bury_bone.rs2). */
async function buryBones(spec: Session, deadline: number): Promise<void> {
 while (spec.tick() < deadline) {
  const bone = pack(spec).find(i => i.id === ITEM_IDS.dragon_bones);
  if (!bone) return;
  const acts: Promise<unknown>[] = [];
  if (spec.sdk.getState()?.dialog?.isOpen) acts.push(spec.direct({ type: 'closeModal', reason: 'SDK' }));
  acts.push(spec.direct({ type: 'useInventoryItem', slot: bone.slot, optionIndex: 1, reason: 'SDK' }));
  await Promise.all(acts);
  await waitTicks(spec, 2);
 }
}

const bankRows = (spec: Session): Item[] => (spec.sdk.getState()?.bank?.items ?? []) as Item[];

const withdraw = (spec: Session, id: number, amount: number): BankClick[] => {
 const row = bankRows(spec).find(r => r.id === id);
 if (!row || amount <= 0) return [];
 if (amount >= row.count) return [{ type: 'bankWithdraw', slot: row.slot, amount: -1, reason: 'SDK' }];
 const clicks: BankClick[] = [];
 for (const step of [10, 5, 1]) for (; amount >= step; amount -= step) clicks.push({ type: 'bankWithdraw', slot: row.slot, amount: step, reason: 'SDK' });
 return clicks;
};

const depositAllBut = (spec: Session, keep: ReadonlySet<number>): BankClick[] => {
 const seen = new Set<number>(keep);
 return pack(spec).flatMap((i): BankClick[] => {
  if (seen.has(i.id)) return [];
  seen.add(i.id);
  return [{ type: 'bankDeposit', slot: i.slot, amount: -1, reason: 'SDK' }];
 });
};

const WALK_KEEP: ReadonlySet<number> = new Set([
 ITEM_IDS.cosmicrune, ITEM_IDS.waterrune, ITEM_IDS.airrune, ITEM_IDS.earthrune, NATURE_RUNE, ITEM_IDS.knife, SAPPHIRE_NOTE, ITEM_IDS.ring_of_dueling_8, 2554,
 ...POTION_IDS,
]);

/** Turns the notes into rings at the Castle Wars chest. Most of the sapphire rings stay notes, which low alchemy takes one by one. */
async function loadForWalk(spec: Session, deadline: number): Promise<void> {
 await openCastleWarsChest(spec, deadline);
 const notes = pack(spec).find(i => i.id === SAPPHIRE_NOTE);
 if (!notes) throw Error('no sapphire ring notes at Castle Wars');
 await sendBankClicks(spec, [{ type: 'bankDeposit', slot: notes.slot, amount: 5, reason: 'SDK' }, ...depositAllBut(spec, WALK_KEEP)], false);
 await sendBankClicks(spec, [
  ...withdraw(spec, ITEM_IDS.sapphire_ring, 5),
  ...withdraw(spec, ITEM_IDS.ruby_ring, 14),
 ], true);
}

/** Talks to Gundai until the bank is open. */
async function openGundaiBank(spec: Session, deadline: number): Promise<void> {
 while (spec.tick() < deadline && !spec.sdk.getState()?.bank?.isOpen) {
  const d = spec.sdk.getDialog();
  if (d?.isOpen) {
   if (!d.isWaiting) {
    const pick = d.options.find(o => /access my bank/i.test(o.text)) ?? d.options[0];
    await spec.direct({ type: 'clickDialogOption', optionIndex: pick?.index ?? 0, reason: 'SDK' });
   }
  } else {
   const npc = findNpcBy(spec, n => /^gundai$/i.test(n.name));
   if (npc) await spec.direct({ type: 'interactNpc', npcIndex: npc.index, optionIndex: 1, reason: 'SDK' });
  }
  await waitTicks(spec, 1);
 }
}

const FIGHT_KEEP: ReadonlySet<number> = new Set([
 ITEM_IDS.cosmicrune, ITEM_IDS.waterrune, ITEM_IDS.airrune, ITEM_IDS.earthrune, NATURE_RUNE, SAPPHIRE_NOTE, ...POTION_IDS,
]);

/** Reaches the base level that Kolodion wants with diamond rings from Gundai's bank, then loads the fight. */
async function loadForFight(spec: Session, caster: Caster, deadline: number): Promise<void> {
 const missing = () => Math.ceil((xpForLevel(ARENA_BASE) - skillXp(spec, 'Magic')) / 1675);
 while (spec.tick() < deadline) {
  await openGundaiBank(spec, deadline);
  await sendBankClicks(spec, depositAllBut(spec, FIGHT_KEEP), false);
  const free = 28 - pack(spec).length;
  if (missing() <= 0) {
   await sendBankClicks(spec, [
    ...withdraw(spec, ITEM_IDS.bloodrune, 1e9),
    ...withdraw(spec, ITEM_IDS.prayer_potion_4, 1),
    ...withdraw(spec, 3040, 1),
    // One slot stays free for the coins of low alchemy.
    ...withdraw(spec, ITEM_IDS.dragonstone_ring, free - 4),
   ], true);
   // Kolodion hits 10 on 10 Hitpoints, so the prayer and the dose come before the talk.
   await keepProtection(spec);
   const potion = pack(spec).find(i => POTION_IDS.includes(i.id));
   if (potion) await spec.direct({ type: 'useInventoryItem', slot: potion.slot, optionIndex: 1, reason: 'SDK' });
   await waitTicks(spec, 1);
   return;
  }
  await sendBankClicks(spec, [...withdraw(spec, 3040, 1), ...withdraw(spec, ITEM_IDS.diamond_ring, Math.min(free - 2, missing()))], true);
  while (spec.tick() < deadline && missing() > 0 && countItem(pack(spec), ITEM_IDS.diamond_ring) > 0) {
   await Promise.all(caster.cast({ until: ARENA_BASE }));
   await waitTicks(spec, 1);
  }
 }
}

/** The XP that sapphire ring notes give on the walks in the chamber. A larger gap is worth a visit to Gundai for dragonstone rings. */
const CHAMBER_ALCH_XP = 11_500;
const CHARGE_KEEP: ReadonlySet<number> = new Set([...FIGHT_KEEP, ITEM_IDS.bloodrune, ITEM_IDS.dragonstone_ring]);

async function loadForCharge(spec: Session, deadline: number): Promise<void> {
 const gap = xpForLevel(CHARGE_BASE) - skillXp(spec, 'Magic');
 const held = countItem(pack(spec), ITEM_IDS.dragonstone_ring) * 1950;
 if (gap - held <= CHAMBER_ALCH_XP && dosesOf(pack(spec)) > 0) return;
 await openGundaiBank(spec, deadline);
 await sendBankClicks(spec, depositAllBut(spec, CHARGE_KEEP), false);
 await sendBankClicks(spec, [
  ...(dosesOf(pack(spec)) > 0 ? [] : withdraw(spec, 3040, 1)),
  ...withdraw(spec, ITEM_IDS.dragonstone_ring, Math.min(28 - pack(spec).length - 4, Math.max(0, Math.ceil((gap - held) / 1950)))),
 ], true);
}

const lastToggle = new WeakMap<Session, number>();

/** The button switches the prayer on and off, and the state shows it some ticks later, so a second press waits 4 ticks. */
async function keepProtection(spec: Session): Promise<void> {
 if (spec.sdk.getState()?.prayers?.activePrayers?.[PROTECT_FROM_MAGIC_INDEX]) return;
 if (spec.tick() - (lastToggle.get(spec) ?? -99) < 4) return;
 lastToggle.set(spec, spec.tick());
 await spec.direct({ type: 'togglePrayer', prayerIndex: PROTECT_FROM_MAGIC_INDEX, reason: 'SDK' });
}

const FORM_IDS: readonly number[] = [907, 908, 909, 910, 911];

/** The five forms of Kolodion: a wave on each 5th tick, one item spell between two waves, and more while no form stands. */
async function fightForms(spec: Session, caster: Caster, deadline: number): Promise<void> {
 let blood = countItem(pack(spec), ITEM_IDS.bloodrune);
 let lastWave = -99;
 let waves = 0;
 let lastPray = -99;
 while (spec.tick() < deadline && (playerPos(spec)?.worldZ ?? 0) < 4500) {
  const inv = pack(spec);
  const left = countItem(inv, ITEM_IDS.bloodrune);
  if (left < blood) { blood = left; lastWave = spec.tick() - 1; waves++; }
  const prayers = spec.sdk.getState()?.prayers;
  const acts: Promise<unknown>[] = [];
  if ((prayers?.prayerPoints ?? 0) <= 8 && spec.tick() - lastPray >= 3) {
   const pot = inv.find(i => PRAYER_POTION_IDS.includes(i.id));
   if (pot) { lastPray = spec.tick(); acts.push(spec.direct({ type: 'useInventoryItem', slot: pot.slot, optionIndex: 1, reason: 'SDK' })); }
  }
  acts.push(keepProtection(spec));
  const boss = spec.sdk.getNearbyNpcs().find(n => FORM_IDS.includes(n.id));
  const since = spec.tick() - lastWave;
  if (boss && since >= 4) {
   const wave = bestWave(boosted(spec), inv);
   if (!wave) {
    acts.push(...caster.cast({ arena: true }));
    await Promise.all(acts);
    await waitTicks(spec, 1);
    continue;
   }
   if (spec.sdk.getState()?.dialog?.isOpen) acts.push(spec.direct({ type: 'closeModal', reason: 'SDK' }));
   acts.push(spec.direct({ type: 'spellOnNpc', npcIndex: boss.index, spellComponent: componentId(wave), reason: 'SDK' }));
  } else if (!boss || since === 1 || since === 2) {
   acts.push(...caster.cast({ arena: true }));
  }
  await Promise.all(acts);
  await waitTicks(spec, 1);
 }
 console.log(`MAGE_WAVES ${waves}`);
}

function traceTicks(spec: Session, start: number): () => void {
 let last = '';
 return spec.onTick(() => {
  const s = spec.sdk.getState();
  const p = s?.player;
  if (!p) return;
  const m = spec.sdk.getSkill('Magic');
  const boss = spec.sdk.getNearbyNpcs().find(n => FORM_IDS.includes(n.id));
  const line = `${p.worldX},${p.worldZ} m${m?.level}/${skillLevel(spec, 'Magic')} xp${skillXp(spec, 'Magic')} hp${spec.sdk.getSkill('Hitpoints')?.level} pr${s?.prayers?.prayerPoints} en${Math.round(p.runEnergy ?? -1)} d${(p as { delayed?: boolean }).delayed ? 1 : 0} dlg${s?.dialog?.isOpen ? 1 : 0} bank${s?.bank?.isOpen ? 1 : 0} pp${s?.prayers?.activePrayers?.[PROTECT_FROM_MAGIC_INDEX] ? 1 : 0} boss${boss ? `${boss.id}:${boss.healthPercent ?? '?'}` : 0} inv${pack(spec).length}`;
  console.log(`TT ${spec.tick() - start} ${line === last ? '=' : line}`);
  last = line;
 });
}

export async function runMageExternal(
 spec: Session,
 supplierNames: readonly string[],
 opts: { cap: number; target?: number },
): Promise<{ ok: boolean; detail: string; ticks: number; level: number; xp: number }> {
 if (!supplierNames.length) throw Error('mage specialist requires 1 supplier');
 const target = opts.target ?? 99;
 const start = spec.tick();
 const deadline = start + opts.cap;
 const stop = () => spec.tick() >= deadline;
 const untrace = process.env.MAGE_TRACE === '1' ? traceTicks(spec, start) : () => {};
 try {
  await leaveTutorialForMagic(spec, deadline);
  const give = [...MAGIC_ARENA_GIVE, ...MAGIC_ARENA_NOTED.map(r => ({ id: r.certId, count: r.count }))];
  await fastTradeExternalReceive(spec, supplierNames, {
   acceptOffer: offer => give.every(g => countItem(offer, g.id) >= g.count),
   deadlineTick: deadline,
  });
  logPhase(spec, start, 'mage_trade');
  const gear = [ITEM_IDS.staff_of_fire, ITEM_IDS.amulet_of_magic, ITEM_IDS.boots_wizard, 577];
  await Promise.all(pack(spec).filter(i => gear.includes(i.id)).map(i => spec.direct({ type: 'useInventoryItem', slot: i.slot, optionIndex: 2, reason: 'SDK' })));
  await waitTicks(spec, 1);
  await strikeToLevel3(spec, deadline);
  logPhase(spec, start, `mage_bones lvl=${skillLevel(spec, 'Magic')} pray=${skillLevel(spec, 'Prayer')} worn=${spec.sdk.getState()?.equipment?.length}`);
  await rubRingOfDueling(spec, /castle wars/i, { x: 2440, z: 3090 }, stop);
  await buryBones(spec, deadline);
  await loadForWalk(spec, deadline);
  logPhase(spec, start, 'mage_cw_loaded');

  const caster = new Caster(spec);
  const walker = await sessionWalker(spec, { noFareFloat: true });
  // The door of the chest room is shut, and walkPath opens it.
  await walkPath(walker, [{ x: 2447, z: 3089, tol: 1 }], { maxTicks: 30 });
  await castWalk(spec, caster, [{ x: 2564, z: 3308 }], deadline, ARENA_BASE);
  await walkPath(walker, [{ x: ARDOUGNE_LEVER.x, z: ARDOUGNE_LEVER.z, tol: 1 }], { maxTicks: Math.max(10, deadline - spec.tick()) });
  logPhase(spec, start, `mage_lever lvl=${skillLevel(spec, 'Magic')}`);
  await pullArdougneLever(spec, deadline);
  await castWalk(spec, caster, [{ x: 3158, z: 3950 }], deadline, ARENA_BASE);
  await slashWebAt(spec, 3158, 3951, 3158, 3952, () => (playerPos(spec)?.worldZ ?? 0) >= 3952, deadline);
  await castWalk(spec, caster, [{ x: 3096, z: 3957 }], deadline, ARENA_BASE);
  await passArenaDoorToCave(spec, deadline);
  logPhase(spec, start, `mage_cave lvl=${skillLevel(spec, 'Magic')}`);

  await loadForFight(spec, caster, deadline);
  logPhase(spec, start, `mage_fight_loaded lvl=${skillLevel(spec, 'Magic')}`);
  await askKolodionForFight(spec, deadline);
  logPhase(spec, start, 'mage_arena');
  await fightForms(spec, caster, deadline);
  logPhase(spec, start, `mage_kolodion_done lvl=${skillLevel(spec, 'Magic')}`);
  await loadForCharge(spec, deadline);
  const finishing = async () => {
   const base = skillLevel(spec, 'Magic');
   const dose = base >= CHARGE_BASE && boosted(spec) < 80 && caster.free() ? pack(spec).find(i => POTION_IDS.includes(i.id)) : undefined;
   if (dose) await caster.drink(dose.slot);
   else await Promise.all(caster.cast({ until: CHARGE_BASE }));
  };
  await takeCapeAndStaff(spec, start, deadline, finishing, CHARGE_KEEP);
  while (!stop() && skillLevel(spec, 'Magic') < CHARGE_BASE) {
   await finishing();
   await waitTicks(spec, 1);
  }
  logPhase(spec, start, `mage_charge lvl=${skillLevel(spec, 'Magic')}`);
  await spamChargeTo99(spec, target, deadline);
 } finally {
  untrace();
 }
 const level = skillLevel(spec, 'Magic');
 const xp = skillXp(spec, 'Magic');
 const ticks = spec.tick() - start;
 return {
  ok: level >= target && xp >= (target === 99 ? goalXp() : 0),
  detail: `skill=magic level=${level} xp=${xp} ticks=${ticks} at=${playerPos(spec)?.worldX},${playerPos(spec)?.worldZ}`,
  ticks,
  level,
  xp,
 };
}

if (import.meta.main) {
 process.env.PRAYER_GUARD ??= '0';
 const cfg = parseSpecialistArgs(process.argv.slice(2), process.env, { cap: 1100, target: 99, defaultHelpers: 0 });
 await withSingleSpecialist(cfg.account, spec =>
  runMageExternal(spec, parseExternalSuppliers(cfg.env), { cap: cfg.cap, target: cfg.target }),
 );
}

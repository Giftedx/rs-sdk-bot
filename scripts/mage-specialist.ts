// Fresh-account 1-to-99 Magic specialist that casts while it walks: one trade at Lumbridge, the Castle Wars chest, a walk to
// the East Ardougne lever, Gundai's bank beside the Mage Arena, Kolodion from Magic 60, then Charge.
import type { Session } from '../packages/core/src/inprocess';
import { componentId } from '../packages/core/src/logout';
import { hasSessionPrayerGuard } from '../packages/core/src/prayer-guard';
import { expandPath, sessionWalker, walkPath, type PathTile } from '../packages/core/src/walk';
import { MAGIC_ARENA_GIVE, MAGIC_ARENA_NOTED } from '../packages/workers/src/logistics/specialist-supply';
import { configureSpecialistGuardEnv } from './combat-quest-specialists';
import { findLongPath, initPathfinding } from '../vendor/rs-sdk/sdk/pathfinding';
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
 buryBones,
 ENCHANT_TIERS,
 leaveTutorialForMagic,
 magicDrink,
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
/**
 * Staff of fire, Amulet of glory(4) and Blue wizard hat. Kolodion refuses only the armour categories, and these have none
 * (can_enter_mage_arena).
 */
const ARENA_WEAR: readonly number[] = [ITEM_IDS.staff_of_fire, 1712, 579];
const DUELING_RING_IDS: readonly number[] = [2552, 2554];
const PRAYER_POTION_IDS: readonly number[] = [2434, 139, 141, 143];
/** The ticks from a spell to the next packet that the server takes: enchant.rs2 and low alchemy delay by 1, high alchemy by 3 (alchemy.rs2). */
const HOLD = 3;
const LOW_ALCH = { component: () => componentId('magic:lowlvl_alchemy'), level: 21, hold: HOLD };
const HIGH_ALCH = { component: () => componentId('magic:highlvl_alchemy'), level: 55, hold: 5 };
/** Kolodion refuses a base level under 60. */
export const ARENA_BASE = 60;
/** The base level that a Wizard's mind bomb lifts to the 80 of Charge: 2 levels and 2% of the base level. */
export const CHARGE_BASE = 77;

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

export interface ItemSpell { slot: number; component: number; hold: number }

/** The item spell with the most XP at this level: a held ring, else alchemy on the sapphire ring notes. */
export function bestItemSpell(inv: readonly { id: number; slot: number }[], level: number, maxHold = HIGH_ALCH.hold): ItemSpell | undefined {
 if (maxHold < HOLD) return undefined;
 for (const tier of [...ENCHANT_TIERS].reverse()) {
  const ring = level >= tier.level ? inv.find(i => i.id === tier.ringId) : undefined;
  if (ring) return { slot: ring.slot, component: tier.component, hold: HOLD };
 }
 const note = inv.some(i => i.id === NATURE_RUNE) ? inv.find(i => i.id === SAPPHIRE_NOTE) : undefined;
 const alch = [HIGH_ALCH, LOW_ALCH].find(a => level >= a.level && a.hold <= maxHold);
 return note && alch && { slot: note.slot, component: alch.component(), hold: alch.hold };
}

/**
 * The levels that are worth a drink on the walk: the sapphire enchant, low alchemy and the ruby enchant. A level-up lifts the current
 * level only from the base level or below it (addXp in Player.ts), so the drink of the first spell leaves the level 1 or 2 short.
 */
const WALK_DOSE_LEVELS: readonly number[] = [7, 21, 49];
/** The levels that are worth a drink in the fight: Water, Earth and Fire Wave. Each one adds 1 to the highest hit. */
const FIGHT_DOSE_LEVELS: readonly number[] = [65, 70, 75];
/** The drinks that stay for Charge. The level drops by 1 on each 100th tick, so one drink can be lost. */
const CHARGE_DRINKS = 2;

/** Whether a drink that adds `adds` levels lifts the current level over `needed`. stat_boost never goes past the base level + `adds`. */
export const doseOpens = (base: number, current: number, adds: number, needed: number): boolean =>
 current < needed && Math.min(current, base) + adds >= needed;

const pack = (spec: Session): Item[] => spec.sdk.getInventory() as Item[];
const boosted = (spec: Session): number => spec.sdk.getSkill('Magic')?.level ?? skillLevel(spec, 'Magic');

/** Sends item spells at the rate of the server. A held player loses each packet, so the next one waits for the end of the hold. */
class Caster {
 private freeAt = -99;
 constructor(private readonly spec: Session) {}

 free(): boolean {
  return this.spec.tick() >= this.freeAt;
 }

 /** One drink. It holds the player as long as an enchant does. */
 drink(slot: number): Promise<unknown> {
  this.freeAt = this.spec.tick() + HOLD;
  return this.spec.direct({ type: 'useInventoryItem', slot, optionIndex: 1, reason: 'SDK' });
 }

 /** One spell, or the drink that opens the level `dose`, or nothing. */
 cast(opts: { doses?: readonly number[]; until?: number; maxHold?: number } = {}): Promise<unknown>[] {
  const { spec } = this;
  if (!this.free()) return [];
  if (opts.until !== undefined && skillXp(spec, 'Magic') >= xpForLevel(opts.until)) return [];
  const inv = pack(spec);
  const base = skillLevel(spec, 'Magic');
  const drink = magicDrink(inv, base);
  if (drink && opts.doses?.some(level => doseOpens(base, boosted(spec), drink.adds, level))) return [this.drink(drink.item.slot)];
  const spell = bestItemSpell(inv, boosted(spec), opts.maxHold);
  if (!spell) return [];
  this.freeAt = spec.tick() + spell.hold;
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
   // The steps must last for the hold of the next spell, at 2 tiles a tick.
   const reach = 2 * (boosted(spec) >= HIGH_ALCH.level ? HIGH_ALCH.hold : HOLD) + 2;
   if (sent === 0 || (sent < end && sent - at <= reach) || still >= 3) {
    // The client routes inside its loaded scene, and it refuses a target that it cannot route to.
    wear = true;
    for (const look of [60, 45, 30, 20, 12]) {
     sent = Math.min(end, at + look);
     const r = await spec.direct({ type: 'walkTo', x: tiles[sent]!.x, z: tiles[sent]!.z, running: true, reason: 'SDK' }) as { success?: boolean; data?: { outOfRange?: boolean } } | undefined;
     if (r?.success !== false && !r?.data?.outOfRange) break;
    }
   } else {
    const acts: Promise<unknown>[] = [];
    const ring = wear ? pack(spec).find(i => WEARABLE_RINGS.includes(i.id)) : undefined;
    if (ring) acts.push(spec.direct({ type: 'useInventoryItem', slot: ring.slot, optionIndex: 2, reason: 'SDK' }));
    wear = false;
    acts.push(...caster.cast({ until, doses: WALK_DOSE_LEVELS }));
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
 * A Wizard's mind bomb opens Confuse at Magic 1. One cast of it and one or two Wind Strikes give the level that the next drink lifts to 7. When the creature hits back, the server
 * refuses a spell on another one, so both spells go to the same one. A spell holds the next spell for 5 ticks, but not a bone. The target
 * stands some tiles off, because a hit from it closes the menu of the ring of dueling.
 */
async function firstLevels(spec: Session, deadline: number): Promise<void> {
 const confuse = componentId('magic:confuse');
 const strike = componentId('magic:wind_strike');
 let target = -1;
 let xp = 0;
 let castAt = -99;
 let buryAt = -99;
 while (spec.tick() < deadline) {
  // The current level lags behind the base level here, and the next drink must lift it to the 7 of the sapphire enchant.
  if (Math.min(skillLevel(spec, 'Magic'), boosted(spec)) >= 5 && skillXp(spec, 'Magic') >= xpForLevel(5)) return;
  const now = skillXp(spec, 'Magic');
  if (now > xp) { xp = now; castAt = spec.tick() - 1; }
  const drink = xp === 0 && boosted(spec) < 3 ? magicDrink(pack(spec), skillLevel(spec, 'Magic')) : undefined;
  const bone = pack(spec).find(i => i.id === ITEM_IDS.dragon_bones);
  if (drink) {
   await spec.direct({ type: 'useInventoryItem', slot: drink.item.slot, optionIndex: 1, reason: 'SDK' });
  } else if (bone && spec.tick() - castAt < 3) {
   if (spec.tick() - buryAt >= 2) {
    buryAt = spec.tick();
    if (spec.sdk.getState()?.dialog?.isOpen) await spec.direct({ type: 'closeModal', reason: 'SDK' });
    await spec.direct({ type: 'useInventoryItem', slot: bone.slot, optionIndex: 1, reason: 'SDK' });
   }
  } else if (spec.tick() - buryAt >= 2) {
   const near = spec.sdk.getNearbyNpcs()
    .filter(n => n.distance <= 9 && n.reachable !== false && n.optionsWithIndex.some(o => /^attack$/i.test(o.text)) && /^(chicken|rat|giant rat|spider|giant spider|goblin|imp|man|woman)$/i.test(n.name))
    .sort((x, y) => y.distance - x.distance);
   const npc = near.find(n => n.index === target) ?? near[0];
   if (npc) {
    target = npc.index;
    await spec.direct({ type: 'spellOnNpc', npcIndex: npc.index, spellComponent: xp > 0 || boosted(spec) < 3 ? strike : confuse, reason: 'SDK' });
   }
  }
  await waitTicks(spec, 1);
 }
 throw Error('firstLevels exceeded cap');
}

/**
 * Ring of dueling to Castle Wars. A hit closes the menu, and the menu needs 2 ticks without a hit, so the next rub goes out at once.
 * The server refuses a rub while the last one or the teleport holds the player, so a rub on each tick does no harm.
 */
async function ringToCastleWars(spec: Session, deadline: number): Promise<void> {
 while (spec.tick() < deadline) {
  const p = playerPos(spec);
  if (p && p.level === 0 && d8({ x: p.worldX, z: p.worldZ }, { x: 2440, z: 3090 }) <= 8) return;
  const dialog = spec.sdk.getDialog();
  const pick = dialog?.isOpen && !dialog.isWaiting ? dialog.options.find(o => /castle wars/i.test(o.text)) : undefined;
  const ring = pack(spec).find(i => DUELING_RING_IDS.includes(i.id));
  if (pick) await spec.direct({ type: 'clickDialogOption', optionIndex: pick.index, reason: 'SDK' });
  else if (ring) await spec.direct({ type: 'useInventoryItem', slot: ring.slot, optionIndex: 4, reason: 'SDK' });
  await waitTicks(spec, 1);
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
 ITEM_IDS.cosmicrune, ITEM_IDS.waterrune, NATURE_RUNE, ITEM_IDS.knife, SAPPHIRE_NOTE,
 // castWalk puts it on after the first walk packet.
 ITEM_IDS.ring_of_dueling_8, 2554,
]);

/** Turns the notes into rings at the Castle Wars chest. Most of the sapphire rings stay notes, which low alchemy takes one by one. */
async function loadForWalk(spec: Session, deadline: number): Promise<void> {
 await openCastleWarsChest(spec, deadline);
 const notes = pack(spec).find(i => i.id === SAPPHIRE_NOTE);
 if (!notes) throw Error('no sapphire ring notes at Castle Wars');
 await sendBankClicks(spec, [...[5, 1, 1].map((amount): BankClick => ({ type: 'bankDeposit', slot: notes.slot, amount, reason: 'SDK' })), ...depositAllBut(spec, WALK_KEEP)], false);
 await sendBankClicks(spec, [
  ...withdraw(spec, ITEM_IDS.wizards_mind_bomb, WALK_DOSE_LEVELS.length),
  ...withdraw(spec, ITEM_IDS.sapphire_ring, 7),
  // One slot stays free for the coins of alchemy.
  ...withdraw(spec, ITEM_IDS.ruby_ring, 11),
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
 ITEM_IDS.cosmicrune, ITEM_IDS.waterrune, ITEM_IDS.airrune, ITEM_IDS.earthrune, NATURE_RUNE, SAPPHIRE_NOTE, ITEM_IDS.wizards_mind_bomb, ITEM_IDS.diamond_ring,
]);

const DIAMOND_LEVEL = 57;

/** Reaches the base level that Kolodion wants with ruby and diamond rings from Gundai's bank, then loads the fight. */
async function loadForFight(spec: Session, caster: Caster, deadline: number): Promise<void> {
 const missing = () => Math.ceil((xpForLevel(ARENA_BASE) - skillXp(spec, 'Magic')) / 1675);
 while (spec.tick() < deadline) {
  await openGundaiBank(spec, deadline);
  await sendBankClicks(spec, depositAllBut(spec, FIGHT_KEEP), false);
  const free = 28 - pack(spec).length;
  if (missing() <= 0) {
   // One for the first wave, then the drinks of the fight and of Charge.
   const bombs = 1 + FIGHT_DOSE_LEVELS.length + CHARGE_DRINKS - countItem(pack(spec), ITEM_IDS.wizards_mind_bomb);
   const stacks = [ITEM_IDS.airrune, ITEM_IDS.bloodrune, ITEM_IDS.prayer_potion_4].filter(id => countItem(pack(spec), id) === 0).length;
   await sendBankClicks(spec, [
    ...withdraw(spec, ITEM_IDS.airrune, 1e9),
    ...withdraw(spec, ITEM_IDS.bloodrune, 1e9),
    ...withdraw(spec, ITEM_IDS.prayer_potion_4, 1),
    ...withdraw(spec, ITEM_IDS.wizards_mind_bomb, bombs),
    // One slot stays free for the coins of alchemy.
    ...withdraw(spec, ITEM_IDS.diamond_ring, free - stacks - bombs - 1),
   ], true);
   // Kolodion hits 10 on 10 Hitpoints, so the prayer and the drink come before the talk.
   await keepProtection(spec);
   const drink = magicDrink(pack(spec), skillLevel(spec, 'Magic'));
   if (drink) await caster.drink(drink.item.slot);
   await waitTicks(spec, 1);
   return;
  }
  // Ruby rings up to the level of the diamond enchant, then diamond rings.
  const rubies = Math.min(free - 3, Math.max(0, Math.ceil((xpForLevel(DIAMOND_LEVEL) - skillXp(spec, 'Magic')) / 1475)));
  await sendBankClicks(spec, [
   ...withdraw(spec, ITEM_IDS.earthrune, 1e9),
   ...withdraw(spec, ITEM_IDS.ruby_ring, rubies),
   ...withdraw(spec, ITEM_IDS.diamond_ring, Math.min(free - 2 - rubies, missing() - Math.floor((rubies * 1475) / 1675))),
  ], true);
  const rings = () => countItem(pack(spec), ITEM_IDS.diamond_ring) + countItem(pack(spec), ITEM_IDS.ruby_ring);
  while (spec.tick() < deadline && missing() > 0 && rings() > 0) {
   await Promise.all(caster.cast({ until: ARENA_BASE }));
   await waitTicks(spec, 1);
  }
 }
}

/** The XP that alchemy gives on the walks in the chamber. A larger gap is worth a visit to Gundai for diamond rings. */
const CHAMBER_ALCH_XP = 9_000;
/** What stays for the enchants and for Charge. Alchemy gives less XP a tick than a diamond ring, so its runes and notes leave the slots. */
const CHARGE_KEEP: ReadonlySet<number> = new Set([
 ITEM_IDS.cosmicrune, ITEM_IDS.earthrune, ITEM_IDS.airrune, ITEM_IDS.bloodrune, ITEM_IDS.wizards_mind_bomb, ITEM_IDS.diamond_ring,
]);
const ALCH_KEEP: readonly number[] = [NATURE_RUNE, SAPPHIRE_NOTE];
const CHAMBER_KEEP: ReadonlySet<number> = new Set([...CHARGE_KEEP, ...ALCH_KEEP]);
/** Fewer rings than this are not worth one more talk with Gundai: alchemy gives them in less time. */
const RELOAD_RINGS = 5;

async function loadForCharge(spec: Session, caster: Caster, deadline: number): Promise<void> {
 const missing = () => Math.max(0, Math.ceil((xpForLevel(CHARGE_BASE) - skillXp(spec, 'Magic')) / 1675));
 const held = () => countItem(pack(spec), ITEM_IDS.diamond_ring);
 const bomb = () => countItem(pack(spec), ITEM_IDS.wizards_mind_bomb) > 0;
 if ((missing() - held()) * 1675 <= CHAMBER_ALCH_XP && bomb()) return;
 while (spec.tick() < deadline) {
  await openGundaiBank(spec, deadline);
  const stock = bankRows(spec).find(r => r.id === ITEM_IDS.diamond_ring)?.count ?? 0;
  // Four rune stacks, the drinks, and two free slots for the cape and the staff.
  const room = 28 - 4 - Math.max(1, countItem(pack(spec), ITEM_IDS.wizards_mind_bomb)) - 2;
  const alch = missing() > Math.min(room, stock + held());
  await sendBankClicks(spec, depositAllBut(spec, alch ? CHAMBER_KEEP : CHARGE_KEEP), false);
  const bombs = bomb() ? 0 : 1;
  const load = Math.max(0, Math.min(28 - pack(spec).length - bombs - (alch ? 3 : 2), missing() - held()));
  await sendBankClicks(spec, [
   ...withdraw(spec, ITEM_IDS.wizards_mind_bomb, bombs),
   ...withdraw(spec, ITEM_IDS.diamond_ring, load),
  ], true);
  if (Math.min(missing() - held(), stock - load) < RELOAD_RINGS) return;
  while (spec.tick() < deadline && held() > 0) {
   await Promise.all(caster.cast({ until: CHARGE_BASE }));
   await waitTicks(spec, 1);
  }
 }
}

const lastToggle = new WeakMap<Session, number>();

/** The button switches the prayer on and off, and the state shows it some ticks later, so a second press waits 4 ticks. */
async function keepProtection(spec: Session): Promise<void> {
 // leaveTutorialForMagic stopped the guard. With a guard, two senders toggle the prayer off again.
 if (hasSessionPrayerGuard(spec.sdk)) return;
 if (spec.sdk.getState()?.prayers?.activePrayers?.[PROTECT_FROM_MAGIC_INDEX]) return;
 if (spec.tick() - (lastToggle.get(spec) ?? -99) < 4) return;
 lastToggle.set(spec, spec.tick());
 await spec.direct({ type: 'togglePrayer', prayerIndex: PROTECT_FROM_MAGIC_INDEX, reason: 'SDK' });
}

const FORM_IDS: readonly number[] = [907, 908, 909, 910, 911];
/** The Hitpoints of the forms (mage_arena.npc). */
const FORM_HITPOINTS: readonly number[] = [3, 65, 78, 78, 107];
/** The mean damage of a wave, the XP of a wave with one low alchemy, and the XP of the rings between the fight and Charge. */
const WAVE_DAMAGE = 6;
const WAVE_XP = 2_200;
const AFTER_FIGHT_XP = 36_000;
/** The next form stands this many ticks after the last wave on the form before it, and the first form this many ticks after the arrival. */
const NEXT_FORM_TICKS = 9;
const FIRST_FORM_TICKS = 5;
/** A prayer potion between two forms at this many points or less. The points then last to the next gap. */
const GAP_PRAYER = 27;

/** Whether the XP at the end of the fight is too low for Charge, from the form that stands now. */
export function shortOfCharge(xp: number, form: number): boolean {
 const hitpoints = FORM_HITPOINTS.slice(form + 1).reduce((a, b) => a + b, (FORM_HITPOINTS[form] ?? 0) / 2);
 return xp + (hitpoints / WAVE_DAMAGE) * WAVE_XP + AFTER_FIGHT_XP < xpForLevel(CHARGE_BASE);
}

/**
 * The five forms of Kolodion: a wave on each 5th tick, one item spell between two waves, and more while no form stands.
 * High alchemy holds for 5 ticks and delays the next wave by 1 tick for 850 XP more than low alchemy, so only a short fight uses it.
 * Each drink adds 3 ticks to the attack delay (consume.rs2), so the drinks go into the gap between two forms. Nothing in the gap holds the
 * player past the arrival of the next form.
 */
async function fightForms(spec: Session, caster: Caster, deadline: number): Promise<void> {
 let blood = countItem(pack(spec), ITEM_IDS.bloodrune);
 let lastWave = -99;
 let waves = 0;
 let lastPray = -99;
 let form = 0;
 let nextForm = spec.tick() + FIRST_FORM_TICKS;
 while (spec.tick() < deadline && (playerPos(spec)?.worldZ ?? 0) < 4500) {
  const inv = pack(spec);
  const left = countItem(inv, ITEM_IDS.bloodrune);
  if (left < blood) { blood = left; lastWave = spec.tick() - 1; nextForm = lastWave + NEXT_FORM_TICKS; waves++; }
  const points = spec.sdk.getState()?.prayers?.prayerPoints ?? 0;
  const boss = spec.sdk.getNearbyNpcs().find(n => FORM_IDS.includes(n.id));
  if (boss) form = FORM_IDS.indexOf(boss.id);
  const gap = !boss || boss.hp === 0;
  const since = spec.tick() - lastWave;
  const acts: Promise<unknown>[] = [keepProtection(spec)];
  const pot = inv.find(i => PRAYER_POTION_IDS.includes(i.id));
  const needsPot = pot && spec.tick() - lastPray >= 3 && (points <= 8 || (gap && waves > 0 && form < 4 && points <= GAP_PRAYER && caster.free()));
  const maxHold = shortOfCharge(skillXp(spec, 'Magic'), form) ? HIGH_ALCH.hold : HOLD;
  if (needsPot) {
   lastPray = spec.tick();
   acts.push(caster.drink(pot.slot));
  } else if (gap) {
   const room = form === 4 && waves > 0 ? HIGH_ALCH.hold : nextForm - spec.tick();
   const doses = room >= HOLD - 1 && countItem(inv, ITEM_IDS.wizards_mind_bomb) > CHARGE_DRINKS ? FIGHT_DOSE_LEVELS : [];
   acts.push(...caster.cast({ doses, until: CHARGE_BASE, maxHold: Math.min(HIGH_ALCH.hold, room) }));
  } else if (since >= 4) {
   const wave = bestWave(boosted(spec), inv);
   if (wave) {
    if (spec.sdk.getState()?.dialog?.isOpen) acts.push(spec.direct({ type: 'closeModal', reason: 'SDK' }));
    acts.push(spec.direct({ type: 'spellOnNpc', npcIndex: boss.index, spellComponent: componentId(wave), reason: 'SDK' }));
   } else {
    acts.push(...caster.cast({ doses: FIGHT_DOSE_LEVELS, until: CHARGE_BASE, maxHold }));
   }
  } else if (since <= 2) {
   acts.push(...caster.cast({ until: CHARGE_BASE, maxHold }));
  }
  await Promise.all(acts);
  await waitTicks(spec, 1);
 }
 console.log(`MAGE_WAVES ${waves}`);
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
 await leaveTutorialForMagic(spec, deadline);
 const give = [...MAGIC_ARENA_GIVE, ...MAGIC_ARENA_NOTED.map(r => ({ id: r.certId, count: r.count }))];
 await fastTradeExternalReceive(spec, supplierNames, {
  acceptOffer: offer => give.every(g => countItem(offer, g.id) >= g.count),
  deadlineTick: deadline,
 });
 logPhase(spec, start, 'mage_trade');
 await Promise.all(pack(spec).filter(i => ARENA_WEAR.includes(i.id)).map(i => spec.direct({ type: 'useInventoryItem', slot: i.slot, optionIndex: 2, reason: 'SDK' })));
 await waitTicks(spec, 1);
 await firstLevels(spec, deadline);
 logPhase(spec, start, `mage_bones lvl=${skillLevel(spec, 'Magic')} pray=${skillLevel(spec, 'Prayer')} worn=${spec.sdk.getState()?.equipment?.length}`);
 await ringToCastleWars(spec, deadline);
 await buryBones(spec, deadline, 2);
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
 await loadForCharge(spec, caster, deadline);
 const finishing = async () => {
  const base = skillLevel(spec, 'Magic');
  const drink = base >= CHARGE_BASE && boosted(spec) < 80 && caster.free() ? magicDrink(pack(spec), base) : undefined;
  if (drink) await caster.drink(drink.item.slot);
  else await Promise.all(caster.cast({ until: CHARGE_BASE }));
 };
 await takeCapeAndStaff(spec, start, deadline, finishing, CHAMBER_KEEP);
 while (!stop() && skillLevel(spec, 'Magic') < CHARGE_BASE) {
  await finishing();
  await waitTicks(spec, 1);
 }
 logPhase(spec, start, `mage_charge lvl=${skillLevel(spec, 'Magic')}`);
 await spamChargeTo99(spec, target, deadline);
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
 // The fight runs on 10 Hitpoints behind Protect from Magic, so the flee guard must not pull the player out of the arena.
 configureSpecialistGuardEnv();
 const cfg = parseSpecialistArgs(process.argv.slice(2), process.env, { cap: 1100, target: 99, defaultHelpers: 0 });
 await withSingleSpecialist(cfg.account, spec =>
  runMageExternal(spec, parseExternalSuppliers(cfg.env), { cap: cfg.cap, target: cfg.target }),
 );
}

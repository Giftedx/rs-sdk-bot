// Crafting 1-99 at the Edgeville bank with one supplier.
// Every base level gained puts one message box in the queue, one box closes a tick, and a waiting box holds back the bank
// click. The bank loads are planned around that queue, so the click falls on a tick with no box left.
import { ownTileWalk } from '../packages/core/src/bank-trip';
import type { Session } from '../packages/core/src/inprocess';
import { CRAFTING_EDGE_KITS, craftingStones, type CraftingStones } from '../packages/core/src/specialist-boards';
import { countItem, GLORY_IDS, ITEM_IDS, levelForXp, playerPos, skillLevel, skillXp, waitTicks } from './fast-skills-lib';

export const EDGE_BANK_STAND = { x: 3094, z: 3491, level: 0 } as const;

/** A chisel on this shell never fails (skill_crafting/scripts/snelm/snelm.rs2). */
export const BLAMISH_MYRE_SHELL = 3345;

/**
 * What the chisel cuts from level 15 to 99, in level order. The shells and sapphires come unnoted, so their level messages
 * pass on the way to the bank. Two shells give level 20 from any level 15.
 */
export const edgeGems = (stones: CraftingStones): readonly { id: number; certId?: number; level: number; xp: number; count: number }[] => [
 { id: BLAMISH_MYRE_SHELL, level: 15, xp: 812.5, count: 2 },
 { id: ITEM_IDS.uncut_sapphire, level: 20, xp: 1250, count: 2 },
 { id: ITEM_IDS.uncut_emerald, certId: 1622, level: 27, xp: 1687.5, count: 3 },
 { id: ITEM_IDS.uncut_ruby, certId: 1620, level: 34, xp: 2125, count: 5 },
 { id: ITEM_IDS.uncut_diamond, certId: 1618, level: 43, xp: 2687.5, count: CRAFTING_EDGE_KITS[stones].diamond },
 { id: ITEM_IDS.uncut_dragonstone, certId: 1632, level: 55, xp: 3437.5, count: CRAFTING_EDGE_KITS[stones].dragonstone },
];
/** The gems of the kit that CRAFTING_STONES names. */
export const EDGE_GEMS = edgeGems(craftingStones(process.env.CRAFTING_STONES));
/** Opals start at level 1 and half of them break. Thirteen are too few for level 15 in about 1 run of 200. */
export const EDGE_OPALS = 13;

/** What the supplier hands over: 9 item types in 23 slots. */
export const edgeGive = (gems: typeof EDGE_GEMS): readonly { id: number; count: number }[] => [
 { id: ITEM_IDS.amulet_of_glory_4, count: 1 },
 { id: ITEM_IDS.chisel, count: 1 },
 { id: ITEM_IDS.uncut_opal, count: EDGE_OPALS },
 ...gems.filter(g => g.certId === undefined).map(g => ({ id: g.id, count: g.count })),
 ...gems.flatMap(g => (g.certId === undefined ? [] : [{ id: g.certId, count: g.count }])),
];
export const EDGE_GIVE = edgeGive(EDGE_GEMS);
const NOTES = new Set<number>(EDGE_GEMS.flatMap(g => g.certId ?? []));

const GLORIES = new Set<number>(GLORY_IDS);
const LEVEL_15_XP = 1860;
const PACK_GEMS = 27;
const USER_EVENTS = 5;
const DRAGONSTONE = EDGE_GEMS.find(g => g.id === ITEM_IDS.uncut_dragonstone)!;
/** The stones that later loads take from the bank, in level order. */
const BANK_STONES = EDGE_GEMS.filter(g => g.id === ITEM_IDS.uncut_diamond || g === DRAGONSTONE);
/** The gem types of the first bank load. The diamonds fill the pack. */
export const FIRST_LOAD = EDGE_GEMS.filter(g => g.certId !== undefined && g !== DRAGONSTONE).map(g => g.id);

export interface EdgePlan {
 /** Ticks until the last cut, this tick included. */
 readonly ticks: number;
 /** Gems to cut in this tick. */
 readonly cuts: number;
 /** Click the bank after the cuts. */
 readonly bank: boolean;
}

/**
 * The fastest plan from a normal tick (bank closed).
 * `gems`: xp of each gem still to cut, in order. `held`: how many of them are in the pack. `boxes`: level messages that wait
 * in the queue behind the one on screen. A bank tick has the deposit, the withdrawal, the closing walk and two cuts. The client
 * names only the items it shows, so those two cuts need gems that were in the pack before the withdrawal.
 */
export function planEdgeCuts(xp: number, target: number, gems: readonly number[], held: number, boxes: number): EdgePlan {
 const xpAt = [xp];
 const levelsAt = [0];
 for (const gain of gems) {
  const before = xpAt[xpAt.length - 1]!;
  xpAt.push(before + gain);
  levelsAt.push(levelsAt[levelsAt.length - 1]! + (levelForXp(before + gain) > levelForXp(before) ? 1 : 0));
 }
 const end = xpAt.findIndex(v => v >= target);
 if (end < 0) return { ticks: Infinity, cuts: Math.min(USER_EVENTS, held), bank: false };
 const memo = new Map<number, EdgePlan>();
 const solve = (i: number, g: number, q: number): EdgePlan => {
  const key = (i * 32 + g) * 128 + q;
  const known = memo.get(key);
  if (known) return known;
  let best: EdgePlan = { ticks: Infinity, cuts: 0, bank: false };
  const most = Math.min(USER_EVENTS, g);
  if (i + most >= end) best = { ticks: 1, cuts: most, bank: false };
  else {
   // Fewer cuts can keep gems for the bank tick.
   for (let cuts = most; cuts >= Math.max(0, most - 3); cuts--) {
    const waiting = q + levelsAt[i + cuts]! - levelsAt[i]!;
    if (cuts === 0 && waiting === 0) continue;
    const ticks = 1 + solve(i + cuts, g - cuts, Math.max(0, waiting - 1)).ticks;
    if (ticks < best.ticks) best = { ticks, cuts, bank: false };
   }
   for (let cuts = 0; q === 0 && cuts <= Math.min(USER_EVENTS - 1, g); cuts++) {
    if (levelsAt[i + cuts]! > levelsAt[i]!) break;
    const from = i + cuts;
    const load = Math.min(PACK_GEMS, gems.length - from);
    const kept = g - cuts;
    if (load <= kept) continue;
    const first = Math.min(2, kept);
    const ticks = from + first >= end
     ? 2
     : 2 + solve(from + first, load - first, Math.max(0, levelsAt[from + first]! - levelsAt[from]! - 1)).ticks;
    if (ticks < best.ticks) best = { ticks, cuts, bank: true };
   }
  }
  memo.set(key, best);
  return best;
 };
 return solve(0, held, boxes);
}

const cut = (spec: Session, chisel: number, slots: readonly number[]): Promise<unknown> =>
 Promise.all(slots.map(slot => spec.direct({ type: 'useItemOnItem', sourceSlot: chisel, targetSlot: slot, reason: 'SDK' })));

const drop = (spec: Session, slots: readonly number[]): Promise<unknown> =>
 Promise.all(slots.map(slot => spec.direct({ type: 'dropItem', slot, reason: 'SDK' })));

/** The box on screen closes with any item click, so only the bank click itself needs an empty queue. */
async function clickBooth(spec: Session): Promise<boolean> {
 const booth = spec.sdk
  .getState()
  ?.nearbyLocs?.filter(l => /bank booth/i.test(l.name) && l.optionsWithIndex?.some(o => /use-quickly/i.test(o.text)))
  .sort((a, b) => Math.hypot(a.x - EDGE_BANK_STAND.x, a.z - EDGE_BANK_STAND.z) - Math.hypot(b.x - EDGE_BANK_STAND.x, b.z - EDGE_BANK_STAND.z))[0];
 if (!booth) return false;
 const op = booth.optionsWithIndex!.find(o => /use-quickly/i.test(o.text))!.opIndex;
 await spec.direct({ type: 'interactLoc', x: booth.x, z: booth.z, locId: booth.id, optionIndex: op, reason: 'SDK' });
 return true;
}

function chiselSlot(spec: Session): number {
 const slot = spec.sdk.getInventory().find(i => i.id === ITEM_IDS.chisel)?.slot;
 if (slot === undefined) throw Error('crafting chisel missing');
 return slot;
}

/** How many opals to cut now: the fewest that can reach level 15, at most `max`. */
export function opalCuts(xp: number, held: number, max: number): number {
 if (xp >= LEVEL_15_XP) return 0;
 return Math.min(held, max, Math.max(1, Math.ceil((LEVEL_15_XP - xp) / 375)));
}

export const heldOpals = (spec: Session) => spec.sdk.getInventory().filter(i => i.id === ITEM_IDS.uncut_opal);

/** Cut the first opals in the tick of the teleport: their level messages close during the walk. */
export async function cutOpals(spec: Session, max: number): Promise<number> {
 const opals = heldOpals(spec);
 const n = opalCuts(skillXp(spec, 'Crafting'), opals.length, max);
 if (n > 0) await cut(spec, chiselSlot(spec), opals.slice(0, n).map(i => i.slot));
 return n;
}

/** The shells and the gems from sapphire up in the pack, in level order. */
const heldGems = (spec: Session): { id: number; slot: number; xp: number }[] => {
 const inv = spec.sdk.getInventory();
 return EDGE_GEMS.flatMap(g => inv.filter(i => i.id === g.id).map(i => ({ id: g.id, slot: i.slot, xp: g.xp })));
};

/** Counts the level messages that wait behind the one on screen. One leaves the queue in each tick. */
class LevelMessages {
 waiting = 0;
 private level: number;
 private cuts = 0;
 constructor(xp: number) {
  this.level = levelForXp(xp);
 }
 /** Call once a tick, with the xp that the client shows. A cut adds at most one message. */
 seen(xp: number): void {
  const gained = levelForXp(xp) - this.level;
  this.level += gained;
  this.waiting = Math.max(0, this.waiting + (gained > 0 ? Math.max(1, Math.min(this.cuts, gained)) : 0) - 1);
 }
 cut(n: number): void {
  this.cuts = n;
 }
}

/**
 * Walk to the bank from the teleport. On the way cut the opals to level 15, then the shells and sapphires, and drop the junk.
 * One sapphire stays for the tick of the withdrawal. The amulet has value, so it goes to the bank with the notes.
 */
async function walkCutAndOpenBank(spec: Session, messages: LevelMessages, deadline: number): Promise<void> {
 const keep = new Set<number>([ITEM_IDS.chisel, ITEM_IDS.uncut_opal, ...GLORIES, ...EDGE_GEMS.map(g => g.id), ...NOTES]);
 const from = playerPos(spec);
 let lastAt = from ? `${from.worldX},${from.worldZ}` : '';
 while (spec.tick() < deadline) {
  if (spec.sdk.getState()?.bank?.isOpen) return;
  const xp = skillXp(spec, 'Crafting');
  messages.seen(xp);
  const ready = xp >= LEVEL_15_XP;
  const p = playerPos(spec);
  const atStand = !!p && p.worldX === EDGE_BANK_STAND.x && p.worldZ === EDGE_BANK_STAND.z;
  const at = p ? `${p.worldX},${p.worldZ}` : '';
  const toCut = ready ? heldGems(spec).slice(0, -1) : heldOpals(spec);
  if (toCut.length === 0 && !ready) throw Error(`crafting: no opals left at ${xp} xp, below level 15`);
  // A walk click stops the walk while level messages wait, and a drop lets it go on. So click once, then drop in each tick.
  const walk = !atStand && at === lastAt;
  const click = atStand && toCut.length === 0 && messages.waiting < 2;
  const room = USER_EVENTS - (walk || click ? 1 : 0);
  const max = room - (walk || atStand ? 0 : 1);
  let cuts = Math.min(max, toCut.length);
  if (ready) await cut(spec, chiselSlot(spec), toCut.slice(0, cuts).map(g => g.slot));
  else cuts = await cutOpals(spec, max);
  messages.cut(cuts);
  const spare = spec.sdk.getInventory().filter(i => !keep.has(i.id) || (ready && i.id === ITEM_IDS.uncut_opal)).slice(0, room - cuts);
  await drop(spec, spare.map(i => i.slot));
  if (walk) await spec.direct({ type: 'walkTo', x: EDGE_BANK_STAND.x, z: EDGE_BANK_STAND.z, running: true, reason: 'SDK' });
  else if (click) await clickBooth(spec);
  // The next message shows only after this one closes, and each item click closes it.
  else if (cuts + spare.length === 0) await spec.direct({ type: 'closeModal', reason: 'SDK' });
  // The teleport tile counts as a stop, so the first tick walks.
  lastAt = walk ? '' : at;
  await waitTicks(spec, 1);
 }
 throw Error('crafting: the bank did not open before the cap');
}

/**
 * Bank the notes and take the first load out. The dragonstones wait for the next visit: three withdrawals and the walk leave
 * room for the sapphire, so a level message shows in this tick too.
 */
async function bankFirstLoad(spec: Session, messages: LevelMessages, deadline: number): Promise<void> {
 while (spec.tick() < deadline) {
  const st = spec.sdk.getState();
  if (!st?.bank?.isOpen) {
   await clickBooth(spec);
   await waitTicks(spec, 1);
   continue;
  }
  const inv = spec.sdk.getInventory();
  messages.seen(skillXp(spec, 'Crafting'));
  messages.cut(0);
  if (inv.some(i => NOTES.has(i.id))) {
   const deposits = [...inv.filter(i => NOTES.has(i.id)), ...inv.filter(i => GLORIES.has(i.id))].slice(0, USER_EVENTS);
   await Promise.all(deposits.map(i => spec.direct({ type: 'bankDeposit', slot: i.slot, amount: -1, reason: 'SDK' })));
   await waitTicks(spec, 1);
   continue;
  }
  const rows = FIRST_LOAD.flatMap(id => st.bank!.items?.filter(b => b.id === id) ?? []);
  const first = heldGems(spec).slice(0, Math.max(0, USER_EVENTS - 1 - rows.length));
  for (const row of rows) await spec.direct({ type: 'bankWithdraw', slot: row.slot, amount: -1, reason: 'SDK' });
  await ownTileWalk(spec);
  await cut(spec, chiselSlot(spec), first.map(g => g.slot));
  messages.cut(first.length);
  await waitTicks(spec, 1);
  return;
 }
 throw Error('crafting: the first bank load exceeded the cap');
}

/** From the teleport to level 99. The kit is in the pack. */
export async function craftAtEdgevilleBank(
 spec: Session,
 target: number,
 goal: number,
 deadline: number,
 onPhase: (label: string) => void,
): Promise<void> {
 const messages = new LevelMessages(skillXp(spec, 'Crafting'));
 await walkCutAndOpenBank(spec, messages, deadline);
 onPhase('crafting_edge_bank');
 await bankFirstLoad(spec, messages, deadline);
 messages.seen(skillXp(spec, 'Crafting'));
 onPhase('crafting_edge_loaded');

 let boxes = messages.waiting;
 // How many of each stone are still in the bank.
 let banked: number[] | null = null;
 while (spec.tick() < deadline && skillLevel(spec, 'Crafting') < target) {
  const st = spec.sdk.getState();
  const inv = spec.sdk.getInventory();
  const chisel = chiselSlot(spec);
  const xp = skillXp(spec, 'Crafting');
  const held = heldGems(spec);
  const levelsFrom = (gains: readonly number[]) => {
   let v = xp;
   let n = 0;
   for (const gain of gains) {
    if (levelForXp(v + gain) > levelForXp(v)) n++;
    v += gain;
   }
   return n;
  };

  if (st?.bank?.isOpen) {
   const rows = BANK_STONES.map(g => st.bank!.items?.find(b => b.id === g.id));
   if (!rows.some(Boolean)) throw Error('crafting: no uncut diamonds or dragonstones left in the bank');
   const seen = new Set<number>();
   const cutKinds = inv.filter(i => i.id !== ITEM_IDS.chisel && !EDGE_GEMS.some(g => g.id === i.id) && !seen.has(i.id) && !!seen.add(i.id));
   const slotsOf = (id: number) => inv.filter(i => i.id === id).length;
   const deposits = cutKinds.sort((a, b) => slotsOf(b.id) - slotsOf(a.id)).slice(0, USER_EVENTS - 3);
   const kept = new Set(inv.filter(i => !deposits.some(d => d.id === i.id)).map(i => i.slot));
   // The last diamonds do not fill the pack, so the dragonstones fill the rest of it in the same tick.
   let free = 28 - kept.size;
   const left = rows.map(r => r?.count ?? 0);
   const takes = rows.flatMap((r, i) => {
    const n = Math.min(free, left[i]!);
    if (!r || n === 0) return [];
    free -= n;
    left[i]! -= n;
    return [r.slot];
   });
   const first = held.slice(0, Math.max(0, USER_EVENTS - 1 - takes.length - deposits.length));
   for (const d of deposits) await spec.direct({ type: 'bankDeposit', slot: d.slot, amount: -1, reason: 'SDK' });
   for (const slot of takes) await spec.direct({ type: 'bankWithdraw', slot, amount: -1, reason: 'SDK' });
   await ownTileWalk(spec);
   await cut(spec, chisel, first.map(h => h.slot));
   banked = left;
   boxes = Math.max(0, levelsFrom(first.map(h => h.xp)) - 1);
   await waitTicks(spec, 1);
   continue;
  }
  banked ??= BANK_STONES.map(g => g.count - inv.filter(i => i.id === g.id).length);

  const gems = [...held.map(h => h.xp), ...BANK_STONES.flatMap((g, i) => Array.from({ length: banked![i]! }, () => g.xp))];
  const plan = planEdgeCuts(xp, goal, gems, held.length, boxes);
  if (!Number.isFinite(plan.ticks)) throw Error(`crafting: ${gems.length} gems left at ${xp} xp, too few for ${goal} xp`);
  const now = held.slice(0, plan.cuts);
  await cut(spec, chisel, now.map(h => h.slot));
  if (plan.bank) {
   await clickBooth(spec);
  } else if (now.length < USER_EVENTS) {
   // The queue drains one box a tick here. Drop the cheap cut gems, so that the bank tick has one deposit.
   const spare = inv.filter(i => i.id !== ITEM_IDS.chisel && i.id !== ITEM_IDS.dragonstone && !EDGE_GEMS.some(g => g.id === i.id));
   const slots = spare.slice(0, USER_EVENTS - now.length).map(i => i.slot);
   if (slots.length > 0) await drop(spec, slots);
   else if (now.length === 0) await spec.direct({ type: 'closeModal', reason: 'SDK' });
  }
  boxes = Math.max(0, boxes + levelsFrom(now.map(h => h.xp)) - 1);
  await waitTicks(spec, 1);
 }
}

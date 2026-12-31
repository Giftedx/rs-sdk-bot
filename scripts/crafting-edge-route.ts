// Crafting 1-99 at the Edgeville bank with one supplier.
// Every base level gained puts one message box in the queue, one box closes a tick, and a waiting box holds back the bank
// click. The bank loads are planned around that queue, so the click falls on a tick with no box left.
import { ownTileWalk } from '../packages/core/src/bank-trip';
import type { Session } from '../packages/core/src/inprocess';
import { countItem, ITEM_IDS, levelForXp, playerPos, skillLevel, skillXp, waitTicks } from './fast-skills-lib';

export const EDGE_BANK_STAND = { x: 3094, z: 3491, level: 0 } as const;

interface EdgeGem {
 readonly id: number;
 readonly certId: number;
 readonly level: number;
 readonly xp: number;
 readonly count: number;
}

/** The gems that always succeed, lowest level first. 3105 xp (level 20) from opals plus these counts passes 998,458 xp. */
export const EDGE_NOTED_GEMS: readonly EdgeGem[] = [
 { id: ITEM_IDS.uncut_sapphire, certId: 1624, level: 20, xp: 1250, count: 6 },
 { id: ITEM_IDS.uncut_ruby, certId: 1620, level: 34, xp: 2125, count: 5 },
 { id: ITEM_IDS.uncut_diamond, certId: 1618, level: 43, xp: 2687.5, count: 10 },
 { id: ITEM_IDS.uncut_dragonstone, certId: 1632, level: 55, xp: 3437.5, count: 277 },
];

/** 18 opals give level 20 in 99.4% of runs: a cut fails at a low level and then pays 95 xp in place of 375. */
export const EDGE_OPALS = 18;

export const EDGE_GIVE: readonly { id: number; count: number }[] = [
 { id: ITEM_IDS.amulet_of_glory_4, count: 1 },
 { id: ITEM_IDS.chisel, count: 1 },
 { id: ITEM_IDS.uncut_opal, count: EDGE_OPALS },
 ...EDGE_NOTED_GEMS.map(g => ({ id: g.certId, count: g.count })),
];

const LEVEL_20_XP = 3105;
const PACK_GEMS = 27;
const USER_EVENTS = 5;
const DRAGONSTONE = EDGE_NOTED_GEMS[3]!;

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
 * in the queue behind the one on screen. A bank tick has the deposit, the withdrawal, the closing walk and two cuts.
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
  const cuts = Math.min(USER_EVENTS, g);
  if (i + cuts >= end) best = { ticks: 1, cuts, bank: false };
  else {
   const waiting = q + levelsAt[i + cuts]! - levelsAt[i]!;
   if (cuts > 0 || waiting > 0) {
    best = { ticks: 1 + solve(i + cuts, g - cuts, Math.max(0, waiting - 1)).ticks, cuts, bank: false };
   }
   if (q === 0) {
    let c = Math.min(USER_EVENTS - 1, g);
    while (c > 0 && levelsAt[i + c]! > levelsAt[i]!) c--;
    const from = i + c;
    const load = Math.min(PACK_GEMS, gems.length - from);
    const first = Math.min(2, load);
    const ticks = from + first >= end
     ? 2
     : 2 + solve(from + first, load - first, Math.max(0, levelsAt[from + first]! - levelsAt[from]! - 1)).ticks;
    if (ticks < best.ticks) best = { ticks, cuts: c, bank: true };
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

/** How many opals to cut now: enough for level 20 at the average gain, at most `max`. */
export function opalCuts(xp: number, held: number, max: number): number {
 if (xp >= LEVEL_20_XP) return 0;
 return Math.min(held, max, Math.max(1, Math.ceil((LEVEL_20_XP - xp) / 375)));
}

export const heldOpals = (spec: Session) => spec.sdk.getInventory().filter(i => i.id === ITEM_IDS.uncut_opal);

/** Cut the first opals in the tick of the teleport: their level messages close during the walk. */
export async function cutOpals(spec: Session, max: number): Promise<number> {
 const opals = heldOpals(spec);
 const n = opalCuts(skillXp(spec, 'Crafting'), opals.length, max);
 if (n > 0) await cut(spec, chiselSlot(spec), opals.slice(0, n).map(i => i.slot));
 return n;
}

/** Walk to the bank from the teleport, cut opals to level 20 and drop what the bank does not need. */
async function walkCutAndOpenBank(spec: Session, deadline: number): Promise<void> {
 const keep = new Set<number>([ITEM_IDS.chisel, ITEM_IDS.uncut_opal, ...EDGE_NOTED_GEMS.map(g => g.certId)]);
 while (spec.tick() < deadline) {
  if (spec.sdk.getState()?.bank?.isOpen) return;
  const xp = skillXp(spec, 'Crafting');
  const ready = xp >= LEVEL_20_XP;
  const p = playerPos(spec);
  const near = !!p && Math.max(Math.abs(p.worldX - EDGE_BANK_STAND.x), Math.abs(p.worldZ - EDGE_BANK_STAND.z)) <= 2;
  if (!ready && heldOpals(spec).length === 0) throw Error(`crafting: no opals left at ${xp} xp, below level 20`);
  // The booth click opens the bank on arrival, so it waits for level 20 once the bank is near.
  const click = ready || !near;
  let room = USER_EVENTS - (click ? 1 : 0);
  room -= await cutOpals(spec, room);
  const spare = spec.sdk.getInventory().filter(i => !keep.has(i.id) || (ready && i.id === ITEM_IDS.uncut_opal));
  await drop(spec, spare.slice(0, room).map(i => i.slot));
  if (click && !(await clickBooth(spec))) {
   await spec.direct({ type: 'walkTo', x: EDGE_BANK_STAND.x, z: EDGE_BANK_STAND.z, running: true, reason: 'SDK' });
  }
  await waitTicks(spec, 1);
 }
 throw Error('crafting: the bank did not open before the cap');
}

/** Put the notes in the bank, then take all gems below dragonstone out and cut the first one in the same tick. */
async function bankFirstLoad(spec: Session, deadline: number): Promise<void> {
 const noteIds = new Set(EDGE_NOTED_GEMS.map(g => g.certId));
 while (spec.tick() < deadline) {
  const st = spec.sdk.getState();
  if (!st?.bank?.isOpen) {
   await clickBooth(spec);
   await waitTicks(spec, 1);
   continue;
  }
  const inv = spec.sdk.getInventory();
  const seen = new Set<number>();
  const deposits = inv
   .filter(i => i.id !== ITEM_IDS.chisel && !EDGE_NOTED_GEMS.some(g => g.id === i.id) && !seen.has(i.id) && !!seen.add(i.id))
   .sort((a, b) => Number(noteIds.has(b.id)) - Number(noteIds.has(a.id)));
  if (deposits.length > 0) {
   await Promise.all(
    deposits.slice(0, USER_EVENTS).map(i => spec.direct({ type: 'bankDeposit', slot: i.slot, amount: -1, reason: 'SDK' })),
   );
   await waitTicks(spec, 1);
   continue;
  }
  const rows = EDGE_NOTED_GEMS.slice(0, 3).flatMap(g => st.bank!.items?.filter(b => b.id === g.id) ?? []);
  const chisel = chiselSlot(spec);
  for (const row of rows) await spec.direct({ type: 'bankWithdraw', slot: row.slot, amount: -1, reason: 'SDK' });
  await ownTileWalk(spec);
  // The pack holds only the chisel, so the first gem lands in the first other slot.
  await cut(spec, chisel, [chisel === 0 ? 1 : 0]);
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
 await walkCutAndOpenBank(spec, deadline);
 onPhase('crafting_edge_bank');
 await bankFirstLoad(spec, deadline);
 onPhase('crafting_edge_loaded');

 let boxes = 0;
 // The dragonstones that are still in the bank.
 let banked: number | null = null;
 while (spec.tick() < deadline && skillLevel(spec, 'Crafting') < target) {
  const st = spec.sdk.getState();
  const inv = spec.sdk.getInventory();
  const chisel = chiselSlot(spec);
  const xp = skillXp(spec, 'Crafting');
  const held = EDGE_NOTED_GEMS.flatMap(g => inv.filter(i => i.id === g.id).map(i => ({ slot: i.slot, xp: g.xp })));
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
   const row = st.bank.items?.find(b => b.id === DRAGONSTONE.id);
   if (!row) throw Error('crafting: no uncut dragonstones left in the bank');
   const seen = new Set<number>();
   const cutKinds = inv.filter(i => i.id !== ITEM_IDS.chisel && !EDGE_NOTED_GEMS.some(g => g.id === i.id) && !seen.has(i.id) && !!seen.add(i.id));
   const deposits = cutKinds.slice(0, USER_EVENTS - 2);
   const kept = new Set(inv.filter(i => !deposits.some(d => d.id === i.id)).map(i => i.slot));
   const free = Array.from({ length: 28 }, (_, s) => s).filter(s => !kept.has(s)).slice(0, row.count);
   const slots = [...held.map(h => h.slot), ...free].slice(0, USER_EVENTS - 2 - deposits.length);
   console.log(`EDGE_BANK ${spec.tick()} lvl=${skillLevel(spec, 'Crafting')} xp=${xp} held=${held.length} row=${row.count} dep=${deposits.length} slots=${slots.join()} boxes=${boxes}`);
   for (const d of deposits) await spec.direct({ type: 'bankDeposit', slot: d.slot, amount: -1, reason: 'SDK' });
   await spec.direct({ type: 'bankWithdraw', slot: row.slot, amount: -1, reason: 'SDK' });
   await ownTileWalk(spec);
   await cut(spec, chisel, slots);
   banked = Math.max(0, row.count - free.length);
   boxes = Math.max(0, levelsFrom(slots.map(() => DRAGONSTONE.xp)) - 1);
   await waitTicks(spec, 1);
   continue;
  }
  banked ??= DRAGONSTONE.count - inv.filter(i => i.id === DRAGONSTONE.id).length;

  const gems = [...held.map(h => h.xp), ...Array.from({ length: banked }, () => DRAGONSTONE.xp)];
  const plan = planEdgeCuts(xp, goal, gems, held.length, boxes);
  const now = held.slice(0, plan.cuts);
  console.log(`EDGE_TICK ${spec.tick()} lvl=${skillLevel(spec, 'Crafting')} xp=${xp} held=${held.length} banked=${banked} boxes=${boxes} dlg=${st?.dialog?.isOpen ? 1 : 0} plan=${plan.cuts}${plan.bank ? '+bank' : ''} left=${plan.ticks} inv=${inv.length}`);
  await cut(spec, chisel, now.map(h => h.slot));
  if (plan.bank) {
   await clickBooth(spec);
  } else if (now.length < USER_EVENTS) {
   // The queue drains one box a tick here. Drop the cheap cut gems, so that the bank tick has one deposit.
   const spare = inv.filter(i => i.id !== ITEM_IDS.chisel && i.id !== ITEM_IDS.dragonstone && !EDGE_NOTED_GEMS.some(g => g.id === i.id));
   const slots = spare.slice(0, USER_EVENTS - now.length).map(i => i.slot);
   if (slots.length > 0) await drop(spec, slots);
   else if (now.length === 0) await spec.direct({ type: 'closeModal', reason: 'SDK' });
  }
  boxes = Math.max(0, boxes + levelsFrom(now.map(h => h.xp)) - 1);
  await waitTicks(spec, 1);
 }
}

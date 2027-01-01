import { baseId, certId } from './obj-pack';
import { USER_EVENT_CAP } from './tick-burst';
import { waitUntil, type TickSource } from './ticks';

export interface OverworldBankSite {
 name: string;
 coord: Tile;
}

export const OVERWORLD_BANKS: readonly OverworldBankSite[] = [
 { name: 'Varrock West', coord: { x: 3185, z: 3436, level: 0 } },
 { name: 'Varrock East', coord: { x: 3253, z: 3420, level: 0 } },
 { name: 'Falador West', coord: { x: 2946, z: 3368, level: 0 } },
 { name: 'Falador East', coord: { x: 3013, z: 3355, level: 0 } },
 { name: 'Draynor Village', coord: { x: 3092, z: 3245, level: 0 } },
 { name: 'Lumbridge Castle', coord: { x: 3208, z: 3220, level: 2 } },
 { name: 'Al Kharid', coord: { x: 3269, z: 3167, level: 0 } },
 { name: 'Edgeville', coord: { x: 3094, z: 3491, level: 0 } },
 { name: 'Seers Village', coord: { x: 2725, z: 3493, level: 0 } },
 { name: 'Catherby', coord: { x: 2808, z: 3441, level: 0 } },
 { name: 'Ardougne North', coord: { x: 2615, z: 3332, level: 0 } },
 { name: 'Ardougne South', coord: { x: 2655, z: 3283, level: 0 } },
 { name: 'Yanille', coord: { x: 2613, z: 3093, level: 0 } },
 { name: 'Gnome Stronghold', coord: { x: 2445, z: 3424, level: 1 } },
 { name: 'Shilo Village', coord: { x: 2852, z: 2955, level: 0 } },
 { name: 'Castle Wars', coord: { x: 2443, z: 3083, level: 0 } },
 { name: 'Duel Arena', coord: { x: 3381, z: 3268, level: 0 } },
 { name: 'Canifis', coord: { x: 3512, z: 3480, level: 0 } },
];

export function findNearestBank(
 pos: { x: number; z: number; level?: number } | undefined,
 opts: { exclude?: readonly string[] } = {},
): OverworldBankSite {
 if (!pos) return OVERWORLD_BANKS[2]!;
 const excluded = opts.exclude?.length ? new Set(opts.exclude.map(n => n.toLowerCase())) : null;
 let best: OverworldBankSite = OVERWORLD_BANKS[2]!;
 let bestDist = Infinity;
 for (const site of OVERWORLD_BANKS) {
  if (excluded?.has(site.name.toLowerCase())) continue;
  const dist = Math.max(Math.abs(pos.x - site.coord.x), Math.abs(pos.z - site.coord.z))
   + ((pos.level ?? 0) !== site.coord.level ? 200 : 0);
  if (dist < bestDist) {
   bestDist = dist;
   best = site;
  }
 }
 return best;
}

export type Tile={x:number;z:number;level:number};
export type FishingProtection={prayer:14;potionsPerUnit:1|2|3;maximumDoses:number;antifire?:true};
export type Heat='range'|'fire';

export interface BankRouteJob{
 family:string;
 recipe:string;
 target:number;
 batch:number;
 cap:number;
 returnTicks:number;
 members:boolean;
 reserve?:number;
 bank?:Tile;
 site?:Tile;
 heat?:Heat;
 alchemyTarget?:string;
 tool?:number;
 xpRate?:number;
 targetLevel?:number;
 fishingProtection?:FishingProtection;
}

export interface BankProfile{
 inputs:Record<number,number>;
 tools:number[];
 outputs:number[];
 capacityOutputs?:Record<number,number>;
 bank:Tile;
 site:Tile;
 prepare?:(stop:()=>boolean)=>Promise<void>;
 deferBankRecovery?:()=>boolean;
 run:(n:number,cap:number,stop:()=>boolean)=>Promise<void|number>;
}

export function bankTravelTolerance(family:string,productionSite:boolean):number{
 return productionSite&&['cooking','magic-npc'].includes(family)?0:2;
}

export function validateBankRouteJob(j:BankRouteJob):void{
 if(typeof j.family!=='string'||!j.family||typeof j.recipe!=='string'||!j.recipe||typeof j.members!=='boolean'||![j.target,j.batch,j.cap,j.returnTicks].every(v=>Number.isSafeInteger(v)&&v>0)||j.cap<=j.returnTicks||!Number.isSafeInteger(j.reserve??0)||(j.reserve??0)<0)throw Error('invalid finite bank job');
 if(j.family==='fishing'&&j.recipe==='lava'&&j.fishingProtection?.antifire!==true)throw Error('Lava requires declared melee and antifire protection');
 if(j.fishingProtection!==undefined){const p=j.fishingProtection;if(j.family!=='fishing'||!p||p.prayer!==14||(!Number.isSafeInteger(p.potionsPerUnit)||p.potionsPerUnit<1||p.potionsPerUnit>3)||!Number.isSafeInteger(p.maximumDoses)||p.maximumDoses<1||p.maximumDoses>40||p.antifire!==undefined&&(p.antifire!==true||j.recipe!=='lava'))throw Error('invalid finite fishing protection');}
 if(j.xpRate!==undefined&&(!Number.isSafeInteger(j.xpRate)||j.xpRate<1||j.xpRate>1000))throw Error('invalid declared XP rate');
 if(j.targetLevel!==undefined&&(!['cooking','wine'].includes(j.family)||!Number.isSafeInteger(j.targetLevel)||j.targetLevel<1||j.targetLevel>99))throw Error('invalid bank cooking level target');
 if(j.target>2147483647||j.batch>2147483647||j.cap>100000)throw Error('bank job exceeds native count or tick limits');
 for(const p of [j.bank,j.site])if(p&&(![p.x,p.z,p.level].every(Number.isSafeInteger)||p.level<0||p.level>3||p.x<0||p.x>16383||p.z<0||p.z>16383))throw Error('invalid bank/site tile');
}

export function fittingBankBatch(inputs:Record<number,number>,tools:number[],maximum:number,freeSlots:number,stackable:(id:number)=>boolean,outputs:Record<number,number>={}):number{
 const slots=(items:Record<number,number>,n:number)=>{const ids=new Set([...Object.keys(items).map(Number),...tools]);let count=0;for(const id of ids){const units=(items[id]??0)*n+(tools.includes(id)?1:0);if(units>0)count+=stackable(id)?1:units;}return count;};
 let lower=0,upper=maximum;
 while(lower<upper){
  const n=Math.ceil((lower+upper)/2);
  if(Math.max(slots(inputs,n),slots(outputs,n))<=freeSlots)lower=n;
  else upper=n-1;
 }
 return lower;
}

// Pre-flight bank-trip planner: calculates exact batch size, number of trips, required stock per input, and shortfalls.
export function planBankTripSchedule(options:{
 target:number;
 inputs:Record<number,number>;
 tools:number[];
 outputs?:Record<number,number>;
 bankStock:Readonly<Record<number,number>>;
 reserve?:number;
 freeSlots?:number;
 stackable?:(id:number)=>boolean;
}){
 const freeSlots=options.freeSlots??28,reserve=options.reserve??0,stackable=options.stackable??(()=>false);
 const perTrip=fittingBankBatch(options.inputs,options.tools,options.target,freeSlots,stackable,options.outputs);
 if(perTrip<1)throw Error('bank schedule cannot fit a single unit in available slots');
 const tools=new Set(options.tools),missingTools=[...tools].filter(id=>(options.bankStock[id]??0)<1);
 const requiredInputs:Record<number,number>={},shortfalls:Record<number,number>={};
 let feasibleUnits=missingTools.length?0:options.target;
 for(const [rawId,units] of Object.entries(options.inputs)){
  if(!Number.isFinite(units)||units<0)throw Error('invalid bank schedule input unit count');
  const id=Number(rawId),retained=tools.has(id)?1:0,need=units*options.target+reserve+retained,have=options.bankStock[id]??0;
  requiredInputs[id]=need;
  if(have<need)shortfalls[id]=need-have;
  const canMake=units===0?(have>=reserve+retained?options.target:0):Math.max(0,Math.floor((have-reserve-retained)/units));
  feasibleUnits=Math.min(feasibleUnits,canMake);
 }
 return {
  perTrip,
  tripsNeeded:Math.ceil(options.target/perTrip),
  feasibleUnits,
  feasibleTrips:Math.ceil(feasibleUnits/perTrip),
  missingTools,
  requiredInputs,
  shortfalls,
  ready:missingTools.length===0&&Object.keys(shortfalls).length===0,
 };
}

// Server reads up to 5 USER_EVENT inputs per tick (NetworkPlayer.ts:70). Bank slots never shift while open
// (bank.rs2:20 ~reorganize_inv runs only on openbank/closebank) and Inventory.remove deletes lowest slot upward
// (Inventory.ts:152-177), so up to BANK_BATCH_MAX preset-button (1, 5, 10, -1/All) withdrawals or deposits
// (and same-tick noteMode toggles via bank_main:com_93/94) execute in a single tick with zero sleeps.
export const BANK_BATCH_MAX = USER_EVENT_CAP;
export const isInstantBankAmount = (amount: number): boolean => amount === 1 || amount === 5 || amount === 10 || amount === -1;

// Greedily decomposes an exact amount into instant preset bank packets ([10, 5, 1], or [-1] for All).
// Returns null when the decomposition exceeds maxPackets (requiring Withdraw-X / Deposit-X p_countdialog).
export function decomposeBankPresets(amount: number, maxPackets = BANK_BATCH_MAX): number[] | null {
 if (maxPackets < 1) return null;
 if (amount === -1) return [-1];
 if (!Number.isSafeInteger(amount) || amount <= 0) return null;
 const packets: number[] = [];
 let rem = amount;
 for (const preset of [10, 5, 1] as const) {
  while (rem >= preset) {
   packets.push(preset);
   if (packets.length > maxPackets) return null;
   rem -= preset;
  }
 }
 return packets;
}

// The SDK openBank() finds only locs named "bank booth" or "bank chest" and NPCs named "banker".
// Rev 289 also has non-booth bank chests:
// - Shantay Pass chest (2693 thbankchest, name "Shantay chest", op1 Open -> mesbox -> @openbank, shantay_chest.rs2)
// - Duel Arena 2-state chest (3193 loc_3193 "Closed chest" op1 Open -> 3194 duel_chestopen "Open chest" op2 Bank -> @openbank, misc_locs.rs2)
// - Castle Wars chest (4483 castlewars_bankchest, name "Bank chest", op1 Use -> @openbank, castlewars_bank.rs2)
export const SHANTAY_CHEST_NAME = /^shantay chest$/i;
export const SHANTAY_CHEST_ID = 2693;
export const DUEL_CHEST_CLOSED_ID = 3193;
export const DUEL_CHEST_OPEN_ID = 3194;
export const CASTLE_WARS_CHEST_ID = 4483;

export type BankChestKind = 'direct' | 'two-state' | 'mesbox';

export function classifyBankChest(
 loc: { id: number; name: string; optionsWithIndex?: readonly { text: string; opIndex: number }[] },
): { kind: BankChestKind; opIndex: number } | undefined {
 const opts = loc.optionsWithIndex ?? [];
 const bankOp = opts.find((o) => /^bank$/i.test(o.text));
 if (loc.id === DUEL_CHEST_OPEN_ID || (bankOp && /\bchest\b/i.test(loc.name))) {
  const opIndex = bankOp?.opIndex ?? (loc.id === DUEL_CHEST_OPEN_ID ? 2 : 0);
  if (opIndex > 0) return { kind: 'direct', opIndex };
 }
 if (loc.id === CASTLE_WARS_CHEST_ID || /^bank chest$/i.test(loc.name)) {
  const opIndex = bankOp?.opIndex ?? opts.find((o) => /^use$/i.test(o.text))?.opIndex ?? (loc.id === CASTLE_WARS_CHEST_ID ? 1 : 0);
  if (opIndex > 0) return { kind: 'direct', opIndex };
 }
 if (loc.id === DUEL_CHEST_CLOSED_ID) {
  const opIndex = opts.find((o) => /^open$/i.test(o.text))?.opIndex ?? 1;
  return { kind: 'two-state', opIndex };
 }
 if (loc.id === SHANTAY_CHEST_ID || SHANTAY_CHEST_NAME.test(loc.name)) {
  const opIndex = opts.find((o) => /^open$/i.test(o.text))?.opIndex ?? 0;
  return { kind: 'mesbox', opIndex };
 }
 return undefined;
}

type ChestLoc = { name: string; x: number; z: number; id: number; distance: number; reachable?: boolean; optionsWithIndex?: readonly { text: string; opIndex: number }[] };
export interface ChestBankSession {
 tick(): number;
 onTick(cb: () => void): () => void;
 ended?: Promise<{ reason: string }>;
 direct?: (action: any) => Promise<unknown>;
 sdk: {
  getState(): any;
  getNearbyLocs(): readonly ChestLoc[];
  sendInteractLoc(x: number, z: number, id: number, opIndex: number): Promise<{ success: boolean; message?: string }>;
  sendInteractNpc?(npcIndex: number, optionIndex: number): Promise<{ success: boolean; message?: string }>;
  sendClickDialog(index: number): Promise<unknown>;
 };
 bot: { openBank(): Promise<{ success: boolean; message?: string }> };
 bankObservation?: () => { generation: number; at?: number; items: { id: number; name?: string; count: number }[] } | null;
}

const bankShown = (st: any): boolean => !!(st?.bank?.isOpen || st?.interface?.isOpen);

function nearbyChestLocs(s: { sdk: { getState(): any; getNearbyLocs?(): readonly ChestLoc[] } }): readonly ChestLoc[] {
 if (typeof s.sdk.getNearbyLocs === 'function') {
  const locs = s.sdk.getNearbyLocs();
  if (locs.length) return locs;
 }
 return (s.sdk.getState()?.nearbyLocs ?? []) as readonly ChestLoc[];
}

async function tryOpenBankChest(
 s: {
  tick(): number;
  onTick(cb: () => void): () => void;
  sdk: {
   getState(): any;
   getNearbyLocs?(): readonly ChestLoc[];
   sendInteractLoc?(x: number, z: number, id: number, opIndex: number): Promise<{ success: boolean; message?: string }>;
   sendClickDialog?(index: number): Promise<unknown>;
  };
 },
 opts: { timeoutTicks?: number; stop?: () => boolean; fallbackMessage?: string } = {},
): Promise<{ success: boolean; message?: string } | null> {
 if (typeof s.sdk.sendInteractLoc !== 'function') return null;
 const stop = opts.stop ?? (() => false);
 const timeoutTicks = opts.timeoutTicks ?? 20;
 const candidates = nearbyChestLocs(s)
  .filter((l) => l.reachable !== false)
  .map((loc) => ({ loc, spec: classifyBankChest(loc) }))
  .filter((c): c is { loc: ChestLoc; spec: { kind: BankChestKind; opIndex: number } } => !!c.spec)
  .sort((a, b) => a.loc.distance - b.loc.distance);
 const picked = candidates[0];
 if (!picked) return null;
 const deadline = s.tick() + timeoutTicks;

 if (picked.spec.kind === 'mesbox') {
  const { loc: chest, spec } = picked;
  if (!spec.opIndex) return { success: false, message: `Shantay chest has no Open option (${opts.fallbackMessage ?? 'openBank failed'})` };
  const sent = await s.sdk.sendInteractLoc(chest.x, chest.z, chest.id, spec.opIndex);
  if (!sent.success) return { success: false, message: `Shantay chest: ${sent.message ?? 'interact not sent'}` };
  while (s.tick() < deadline && !stop()) {
   const left = Math.max(1, deadline - s.tick());
   if (!(await waitUntil(s, (st) => stop() || bankShown(st) || !!st?.dialog?.isOpen, { timeoutTicks: left }))) break;
   const st = s.sdk.getState();
   if (bankShown(st)) return { success: true, message: 'Shantay chest opened' };
   if (stop() || typeof s.sdk.sendClickDialog !== 'function') break;
   await s.sdk.sendClickDialog(st?.dialog?.options?.[0]?.index ?? 0);
   await waitUntil(s, (now) => stop() || bankShown(now) || !now?.dialog?.isOpen, { timeoutTicks: 3 });
  }
  return bankShown(s.sdk.getState())
   ? { success: true, message: 'Shantay chest opened' }
   : { success: false, message: 'Shantay chest: bank interface not seen' };
 }

 let openLoc: ChestLoc | undefined = picked.spec.kind === 'direct' ? picked.loc : undefined;
 let openOp = picked.spec.kind === 'direct' ? picked.spec.opIndex : 0;

 if (picked.spec.kind === 'two-state') {
  const { loc: closed, spec } = picked;
  const findOpened = () => nearbyChestLocs(s).find((l) => {
   if (l.x !== closed.x || l.z !== closed.z) return false;
   const c = classifyBankChest(l);
   return c?.kind === 'direct';
  });
  const openDeadline = s.tick() + Math.min(timeoutTicks, 12);
  for (let attempt = 0; attempt < 2 && s.tick() < openDeadline && !stop(); attempt++) {
   const already = findOpened();
   if (already) { openLoc = already; break; }
   const sent = await s.sdk.sendInteractLoc(closed.x, closed.z, closed.id, spec.opIndex);
   if (!sent.success) return { success: false, message: `Bank chest open: ${sent.message ?? 'interact not sent'}` };
   await waitUntil(s, (st) => stop() || bankShown(st) || !!findOpened(), { timeoutTicks: Math.min(Math.max(1, openDeadline - s.tick()), 6) });
   if (bankShown(s.sdk.getState())) return { success: true, message: 'Bank chest opened' };
   openLoc = findOpened();
   if (openLoc) break;
  }
  if (!openLoc) return { success: false, message: 'Bank chest did not open' };
  openOp = classifyBankChest(openLoc)?.opIndex ?? 2;
 }

 if (!openLoc || !openOp) return { success: false, message: 'Bank chest has no Bank option' };
 for (let attempt = 0; attempt < 2 && s.tick() < deadline && !stop(); attempt++) {
  const sent = await s.sdk.sendInteractLoc(openLoc.x, openLoc.z, openLoc.id, openOp);
  if (!sent.success) return { success: false, message: `Bank chest: ${sent.message ?? 'interact not sent'}` };
  await waitUntil(s, (st) => stop() || bankShown(st), { timeoutTicks: Math.min(Math.max(1, deadline - s.tick()), 6) });
  if (bankShown(s.sdk.getState())) return { success: true, message: 'Bank chest opened' };
 }
 return bankShown(s.sdk.getState())
  ? { success: true, message: 'Bank chest opened' }
  : { success: false, message: 'Bank chest: bank interface not seen' };
}

/** Prefer a direct banker or booth before the SDK and bank chest fallbacks. */
export async function openBankOrChest(s: ChestBankSession, timeoutTicks = 20): Promise<{ success: boolean; message?: string }> {
 if (await tryOpenBankerNpc(s as unknown as FastBankSession, { timeoutTicks: Math.min(timeoutTicks, 4) })) {
  return { success: true, message: 'Banker opened' };
 }
 // A booth click can be interrupted on the last approach step. Retry from
 // adjacent ground on the tick clock instead of waiting for the SDK wall timer.
 const st = s.sdk.getState(), p = st?.player;
 if (p && !bankShown(st) && !st.dialog?.isOpen && typeof s.sdk.sendInteractLoc === 'function') {
  const locs: (DirectBankLocCandidate & { id: number })[] = st.nearbyLocs ?? [];
  const booth = pickNearestDirectBankLoc(locs, { x: p.worldX, z: p.worldZ, level: p.level ?? 0 }, p, { boundsRadius: 3, rangeRadius: 3 });
  if (booth) {
   const { loc, op } = booth;
   const deadline = s.tick() + Math.min(timeoutTicks, 7);
   for (let attempt = 0; attempt < 3 && s.tick() < deadline; attempt++) {
    const sent = await s.sdk.sendInteractLoc(loc.x, loc.z, loc.id, op.opIndex);
    if (!sent.success) break;
    await waitUntil(s, now => !!now?.bank?.isOpen || !!now?.dialog?.isOpen, { timeoutTicks: Math.min(deadline - s.tick(), attempt ? 2 : 3) });
    if (s.sdk.getState()?.bank?.isOpen) return { success: true, message: 'Bank booth opened' };
    if (s.sdk.getState()?.dialog?.isOpen) break;
   }
   return { success: false, message: 'Bank booth did not open within the tick budget' };
  }
 }
 const first = await s.bot.openBank();
 if (first.success || bankShown(s.sdk.getState())) return { success: true, ...(first.message ? { message: first.message } : {}) };
 const chest = await tryOpenBankChest(s, { timeoutTicks, fallbackMessage: first.message });
 return chest ?? first;
}

export interface FastBankSession {
 tick(): number;
 sdk: {
  getState(): any;
  getNearbyLocs?(): readonly ChestLoc[];
  sendInteractLoc?(x: number, z: number, id: number, opIndex: number): Promise<{ success: boolean; message?: string }>;
  sendInteractNpc?(npcIndex: number, optionIndex: number): Promise<{ success: boolean; message?: string }>;
  sendClickDialog?(index: number): Promise<unknown>;
 };
 onTick(cb: () => void): () => void;
 direct?(action: { type: string; [k: string]: unknown }): Promise<unknown>;
 bankObservation?: () => { generation: number; at?: number; items: { id: number; name?: string; count: number }[] } | null;
 bot?: { openBank?(): Promise<{ success: boolean; message?: string }>; closeBank?(): Promise<unknown> };
 ended?: Promise<{ reason: string }>;
}

type LeaveBankSession = { sdk: { getState(): any }; direct?(action: { type: string; [k: string]: unknown }): Promise<unknown>; bot?: { closeBank?(): Promise<unknown> } };

/**
 * Leave an open bank for a walk: send the close and do not wait for the closed state. bot.closeBank waits one tick for
 * that state, so the walk after it went out one tick later (route chain 50226565062: 152 close-then-walk pairs on seed
 * 7). Only a walk may come next. A walk closes the bank as the server reads it (MoveClickHandler: clearPendingAction
 * closes the modal). The close itself only asks for the close (CloseModalHandler: requestModalClose), which the server
 * does after it has read every command of the tick: an inventory command of the same tick still finds the bank open and
 * is dropped, and a bank opened in the same tick closes again. Use walkFromBank, which waits when the walk sends no step.
 */
export async function leaveBank(s: LeaveBankSession): Promise<void> {
 const st = s.sdk.getState();
 if (!st?.bank?.isOpen && !st?.interface?.isOpen) return;
 if (typeof st?.tick === 'number') leftBankAt.set(s.sdk, st.tick);
 if (s.direct) await s.direct({ type: 'closeModal', reason: 'leave bank' });
 else await s.bot?.closeBank?.();
}

// The state tick at which leaveBank asked the server to close the bank, for each SDK. The state of that tick still
// reads the bank open, and the server closes a bank opened in that tick again. A fare stop inside the walk after
// leaveBank sent its Withdraw-X into the closed bank on the stale state: the client waited 5 s for an amount prompt
// that never came (bench extra:legends-wall-resume-laws, tick 823 close and withdraw, "Timeout waiting for count
// dialog" at tick 1462 on the lockstep clock).
const leftBankAt = new WeakMap<object, number>();

/** leaveBank asked to close the bank in the tick of the current state. */
export function bankLeftThisTick(s: { sdk: { getState(): any } }): boolean {
 const at = leftBankAt.get(s.sdk);
 const now = s.sdk.getState()?.tick;
 return at !== undefined && typeof now === 'number' && now <= at;
}

/** The bank reads open and leaveBank did not close it in this tick. */
export function bankOpenNow(s: { sdk: { getState(): any } }): boolean {
 return !!s.sdk.getState()?.bank?.isOpen && !bankLeftThisTick(s);
}

/** Wait until the bank reads closed (at most 4 ticks). No wait when it already reads closed. */
export async function bankShut(s: TickSource): Promise<void> {
 if (s.sdk.getState()?.bank?.isOpen) await waitUntil(s, st => !st?.bank?.isOpen, { timeoutTicks: 4 });
}

/**
 * Leave an open bank and walk in the same tick (leaveBank). A walk that sends no step (the player already stands at its
 * end) leaves the bank reading open: then this waits for the closed state, as bot.closeBank did, so the next command
 * finds the bank closed. A walk of one tick or more ends with the bank reading closed and waits no tick.
 */
export async function walkFromBank<T>(s: LeaveBankSession & TickSource, walk: () => Promise<T>): Promise<T> {
 await leaveBank(s);
 try { return await walk(); } finally { await bankShut(s); }
}

type OwnTileWalkClient = { writeOpcode?(opcode: number): void; out?: { p1(v: number): void; p2(v: number): void }; flush?(): void };
type OwnTileWalkSession = { sdk: { getState(): any }; client?: unknown; direct?(action: { type: string; [k: string]: unknown }): Promise<unknown> };

/** The session's client takes a raw packet, which ownTileWalk needs to close a bank. */
export function canWriteOwnTileWalk(s: { client?: unknown }): boolean {
 const c = s.client as OwnTileWalkClient | undefined;
 return typeof c?.writeOpcode === 'function' && !!c.out && typeof c.flush === 'function';
}

/**
 * Send a walk click on the player's own tile. The server closes an open bank as it reads the click (MoveClickHandler
 * clearPendingAction -> closeModal), so an inventory click after it in the same tick finds the bank closed. The packet is
 * written here because LiteClient.walkTo sends none for a path of no steps and still answers success. Await the bank
 * clicks before this call, so that they are written first. Returns false when nothing was sent.
 */
export async function ownTileWalk(s: OwnTileWalkSession): Promise<boolean> {
 const p = s.sdk.getState()?.player;
 if (!p) return false;
 if (canWriteOwnTileWalk(s)) {
  const c = s.client as Required<OwnTileWalkClient>;
  // ClientProt.MOVE_GAMECLICK (234), length 5, ctrlHeld=1, 1 waypoint.
  c.writeOpcode(234);
  c.out.p1(5);
  c.out.p1(1);
  c.out.p2(p.worldX);
  c.out.p2(p.worldZ);
  c.flush();
  return true;
 }
 if (!s.direct) return false;
 await s.direct({ type: 'walkTo', x: p.worldX, z: p.worldZ, running: true, reason: 'SDK' });
 return true;
}

export function hasFastBankDirect(s: unknown): boolean {
 if (!s || typeof s !== 'object') return false;
 const f = s as Partial<FastBankSession>;
 return typeof f.direct === 'function' && typeof f.onTick === 'function' && typeof f.tick === 'function' && typeof f.sdk?.getState === 'function';
}

export function fastBankWaitUntil(s: FastBankSession): (pred: () => boolean, timeoutTicks: number) => Promise<boolean> {
 return (pred, timeoutTicks) => waitUntil(s, pred, { timeoutTicks });
}

export type BankTargetPoint = { x: number; z: number; level?: number };

export interface DirectBankerNpcCandidate {
 id?: number;
 reachable?: boolean;
 index: number;
 name: string;
 x: number;
 z: number;
 tileX?: number;
 tileZ?: number;
 distance: number;
 optionsWithIndex?: readonly { text: string; opIndex: number }[];
}

/** Pick the direct Bank option (apnpc3 / opnpc3) on a banker NPC. */
export function pickDirectBankerOption(
 npc: { optionsWithIndex?: readonly { text: string; opIndex: number }[] },
): { text: string; opIndex: number } | undefined {
 return (npc.optionsWithIndex ?? []).find(o => /^bank$/i.test(o.text));
}

/** Bank tellers accept apnpc3 at two tiles. Fadli and the fairy and Shilo bankers use adjacent opnpc3. */
export function pickNearestDirectBankerNpc<T extends DirectBankerNpcCandidate>(
 nearbyNpcs: readonly T[] | undefined,
 targetBank?: BankTargetPoint | null,
 from?: { worldX: number; worldZ: number; level?: number } | null,
 opts: {
  nameRe?: RegExp;
  boundsRadius?: number;
  maxDistance?: number;
 } = {},
): { npc: T; op: { text: string; opIndex: number }; distance: number } | undefined {
 const maxDistance = opts.maxDistance ?? 2;
 const boundsRadius = opts.boundsRadius ?? 3;
 const targetLevel = targetBank?.level ?? 0;
 if (targetBank && from && (from.level ?? targetLevel) !== targetLevel) {
  return undefined;
 }
 const fx = from?.worldX;
 const fz = from?.worldZ;
 const candidates: { npc: T; op: { text: string; opIndex: number }; distance: number; manh: number }[] = [];
 for (const npc of nearbyNpcs ?? []) {
  if (opts.nameRe && !opts.nameRe.test(npc.name)) continue;
  const op = pickDirectBankerOption(npc);
  if (!op) continue;
  const nx = npc.tileX ?? npc.x;
  const nz = npc.tileZ ?? npc.z;
  if (targetBank && Math.max(Math.abs(nx - targetBank.x), Math.abs(nz - targetBank.z)) > boundsRadius) continue;
  const dist = fx !== undefined && fz !== undefined
   ? Math.max(Math.abs(nx - fx), Math.abs(nz - fz))
   : npc.distance;
  // Both fairy_banker and shilobanker display "Banker" in banker.npc.
  const adjacent = npc.id === 498 || npc.id === 499 || /^(fairy|shilo)/i.test(npc.name) || !/banker/i.test(npc.name);
  if (adjacent && npc.reachable === false) continue;
  const effectiveCap = adjacent ? Math.min(maxDistance, 1) : maxDistance;
  if (!Number.isFinite(dist) || dist > effectiveCap) continue;
  const refX = fx ?? targetBank?.x ?? nx;
  const refZ = fz ?? targetBank?.z ?? nz;
  candidates.push({ npc, op, distance: dist, manh: Math.abs(nx - refX) + Math.abs(nz - refZ) });
 }
 if (!candidates.length) return undefined;
 candidates.sort((a, b) => a.distance - b.distance || a.manh - b.manh);
 const best = candidates[0]!;
 return { npc: best.npc, op: best.op, distance: best.distance };
}

/** Try opening the bank immediately via a nearby Banker NPC (`apnpc3`, range 2) to skip booth 0-step delay. */
export async function tryOpenBankerNpc(
 s: FastBankSession,
 options: {
  targetBank?: BankTargetPoint | null;
  boundsRadius?: number;
  maxDistance?: number;
  requireObservation?: boolean;
  waitUntilFn?: (pred: () => boolean, timeoutTicks: number) => Promise<boolean>;
  timeoutTicks?: number;
  stop?: () => boolean;
 } = {},
): Promise<boolean> {
 if (!s?.sdk?.getState || (typeof s.direct !== 'function' && typeof s.sdk.sendInteractNpc !== 'function')) return false;
 const state = () => s.sdk.getState();
 const requireObs = options.requireObservation === true && typeof s.bankObservation === 'function';
 const ready = (genBefore: number) =>
  bankOpenNow(s) && (!requireObs || (s.bankObservation?.()?.generation ?? -1) > genBefore);
 const st0 = state();
 if (bankOpenNow(s) && (!requireObs || s.bankObservation?.())) return true;
 const picked = pickNearestDirectBankerNpc(st0?.nearbyNpcs, options.targetBank, st0?.player, {
  boundsRadius: options.boundsRadius,
  maxDistance: options.maxDistance ?? 2,
 });
 if (!picked) return false;
 const genBefore = requireObs ? (s.bankObservation?.()?.generation ?? -1) : -1;
 const sentTick = typeof s.tick === 'function' ? s.tick() : undefined;
 let sent = false;
 if (typeof s.direct === 'function') {
  const reply = (await s.direct({
   type: 'interactNpc',
   npcIndex: picked.npc.index,
   optionIndex: picked.op.opIndex,
   reason: 'SDK',
  }).catch(() => undefined)) as { success?: boolean } | undefined;
  sent = reply?.success !== false;
 } else if (typeof s.sdk.sendInteractNpc === 'function') {
  const reply = await s.sdk.sendInteractNpc(picked.npc.index, picked.op.opIndex).catch(() => undefined);
  sent = reply?.success !== false;
 }
 if (!sent) return false;
 if (ready(genBefore)) return true;
 const waitFn = options.waitUntilFn ?? (typeof s.onTick === 'function' ? fastBankWaitUntil(s) : undefined);
 if (!waitFn) return bankOpenNow(s);
 const waitTicksCap = Math.max(1, Math.min(options.timeoutTicks ?? 3, 4));
 // Wait past sentTick before inspecting dialog.isOpen: an already-open single level-up modal on sentTick is
 // closed directly by the server's OpNpcHandler, so firing clickDialogOption on sentTick sends a refused
 // ResumePauseButton behind OpNpc in the same tick (Qual #15 s7 t=165424 at Falador West Bank).
 const pastSendTick = () => sentTick === undefined || (typeof s.tick === 'function' && s.tick() > sentTick);
 await waitFn(
  () => Boolean(options.stop?.()) || ready(genBefore) || (pastSendTick() && Boolean(state()?.dialog?.isOpen)),
  waitTicksCap,
 );
 // If stacked single-option continue dialogs (e.g. queued level-up notices) popped right after APNPC3 was queued,
 // clear them here so the server's already-pending banker interaction opens the bank without falling through to
 // bot.openBank()'s booth OPLOC2 (which would close the already-open bank in the same tick as a bank withdrawal).
 if (!options.stop?.() && !ready(genBefore) && state()?.dialog?.isOpen) {
  const canDirect = typeof s.direct === 'function';
  const canSend = typeof s.sdk.sendClickDialog === 'function';
  if (canDirect || canSend) {
   for (let i = 0; i < 12 && !options.stop?.() && !bankOpenNow(s); i++) {
    const dlg = state()?.dialog;
    if (!dlg?.isOpen || (dlg.options?.length ?? 0) > 1) break;
    const opt = dlg.options?.[0]?.index ?? 0;
    const prevPage = dlg.pageId;
    const prevTick = s.tick();
    if (canDirect) await s.direct!({ type: 'clickDialogOption', optionIndex: opt, reason: 'SDK' }).catch(() => undefined);
    else await s.sdk.sendClickDialog!(opt).catch(() => undefined);
    await waitFn(
     () => Boolean(options.stop?.()) || bankOpenNow(s) || !state()?.dialog?.isOpen
      || (prevPage !== undefined && state()?.dialog?.pageId !== prevPage)
      || s.tick() > prevTick,
     2,
    );
    const nextDlg = state()?.dialog;
    if (nextDlg?.isOpen && nextDlg.pageId === prevPage && (nextDlg.options?.length ?? 0) === 0) break;
   }
  }
  if (bankOpenNow(s) && requireObs && !ready(genBefore)) {
   await waitFn(() => Boolean(options.stop?.()) || ready(genBefore), waitTicksCap);
  }
 }
 return !options.stop?.() && ready(genBefore);
}

// Ensures the bank interface is open without redundant openBank() calls when already open.
// Prefers nearby Banker NPC (`apnpc3`, range 2) over Bank Booth (`oploc2`) to save 1+ tick and up to 2 tiles.
export async function ensureBankOpen(
 s: FastBankSession,
 options: {
  waitUntilFn?: (pred: () => boolean, timeoutTicks: number) => Promise<boolean>;
  timeoutTicks?: number;
  requireObservation?: boolean;
  targetBank?: BankTargetPoint | null;
  boundsRadius?: number;
  stop?: () => boolean;
 } = {},
): Promise<{ ok: boolean; opened: boolean; message?: string }> {
 const waitFn = options.waitUntilFn ?? fastBankWaitUntil(s);
 const timeoutTicks = options.timeoutTicks ?? 12;
 const requireObs = options.requireObservation === true && typeof s.bankObservation === 'function';
 if (bankOpenNow(s)) {
  if (!requireObs || s.bankObservation?.()) return { ok: true, opened: false };
  const okObs = await waitFn(() => Boolean(options.stop?.()) || (!!s.sdk.getState()?.bank?.isOpen && !!s.bankObservation?.()), timeoutTicks);
  if (okObs && !options.stop?.()) return { ok: true, opened: false };
 }
 const genBefore = requireObs ? (s.bankObservation?.()?.generation ?? -1) : -1;
 if (!options.stop?.() && await tryOpenBankerNpc(s, {
  targetBank: options.targetBank,
  boundsRadius: options.boundsRadius,
  requireObservation: requireObs,
  waitUntilFn: waitFn,
  timeoutTicks: Math.min(timeoutTicks, 4),
  stop: options.stop,
 })) {
  return { ok: true, opened: true };
 }
 if (options.stop?.()) return { ok: false, opened: false, message: 'stopped' };
 if (bankOpenNow(s)) {
  if (!requireObs || (s.bankObservation?.()?.generation ?? -1) > genBefore) return { ok: true, opened: true };
  const okObs = await waitFn(() => Boolean(options.stop?.()) || (bankOpenNow(s) && (s.bankObservation?.()?.generation ?? -1) > genBefore), timeoutTicks);
  if (okObs && !options.stop?.()) return { ok: true, opened: true };
  return { ok: false, opened: true, message: 'bank observation unavailable' };
 }
 if (typeof s.bot?.openBank !== 'function') return { ok: false, opened: false, message: 'openBank unavailable' };
 const r = await s.bot.openBank();
 if (r.success !== true && !bankOpenNow(s)) {
  const chest = !options.stop?.() ? await tryOpenBankChest(s, { timeoutTicks: Math.max(timeoutTicks, 20), stop: options.stop, fallbackMessage: r.message }) : null;
  if (!chest?.success) {
   const msg = chest?.message ?? r.message;
   return { ok: false, opened: false, ...(msg ? { message: msg } : {}) };
  }
 }
 if (requireObs) {
  const okObs = await waitFn(() => Boolean(options.stop?.()) || (!!s.sdk.getState()?.bank?.isOpen && (s.bankObservation?.()?.generation ?? -1) > genBefore), timeoutTicks);
  if (!okObs || options.stop?.()) return { ok: false, opened: true, message: 'bank observation unavailable' };
 }
 return { ok: true, opened: true };
}

function countById(rows: readonly { id: number; count: number }[] | undefined, id: number): number {
 if (!Array.isArray(rows)) return 0;
 let total = 0;
 for (let i = 0; i < rows.length; i++) {
  const row = rows[i]!;
  if (row.id === id) total += row.count;
 }
 return total;
}

function countWithdrawnInv(rows: readonly { id: number; count: number }[] | undefined, bankId: number, wantNote: boolean): number {
 if (!wantNote) return countById(rows, bankId);
 if (!Array.isArray(rows)) return 0;
 const notedId = certId(bankId);
 const expectsCert = notedId !== bankId;
 let total = 0;
 for (let i = 0; i < rows.length; i++) {
  const row = rows[i]!;
  if (expectsCert ? (row.id === notedId || (row.id !== bankId && baseId(row.id) === bankId)) : row.id === bankId) {
   total += row.count;
  }
 }
 return total;
}

// Batches up to BANK_BATCH_MAX instant bank withdrawals per tick (including multiple packets for the same item ID,
// greedy [10, 5, 1] decomposition for <=5-packet amounts, -1 when depleting bank stock, and batch-1 noteMode toggle).
// Non-preset amounts needing >5 packets fall back to Withdraw-X (p_countdialog).
export async function withdrawBatchFast(
 s: FastBankSession,
 requests: readonly { id: number; amount: number }[],
 waitUntilFn: (pred: () => boolean, timeoutTicks: number) => Promise<boolean> = fastBankWaitUntil(s),
 options: { timeoutTicks?: number; requireObservation?: boolean; asNote?: boolean } = {},
): Promise<{ ok: boolean; withdrawn: Record<number, number>; ticks: number; missing?: number }> {
 const start = s.tick(), timeoutTicks = options.timeoutTicks ?? 6;
 const requireObs = options.requireObservation === true && typeof s.bankObservation === 'function';
 const wantNote = options.asNote === true;
 const withdrawn: Record<number, number> = {};
 if (!requests.length) return { ok: true, withdrawn, ticks: 0 };
 const state0 = s.sdk.getState();
 if (!state0?.bank?.isOpen) return { ok: false, withdrawn, ticks: s.tick() - start };
 const indexBank = (items: readonly { slot: number; id: number; count: number }[]) => {
  const map = new Map<number, { slot: number; id: number; count: number }>();
  for (let k = 0; k < items.length; k++) {
   const row = items[k]!;
   if (row.count > 0 && !map.has(row.id)) map.set(row.id, row);
  }
  return map;
 };
 const initialById = indexBank(state0.bank.items ?? []);
 for (const req of requests) {
  if (!initialById.has(req.id)) return { ok: false, withdrawn, ticks: s.tick() - start, missing: req.id };
 }
 // IfButtonHandler.ts:39-42 mutates %bankcert synchronously in decodeIn(), so noteMode toggle merges into batch #1.
 let needNoteToggle = typeof state0.bank.noteMode === 'boolean' && state0.bank.noteMode !== wantNote;
 const queue = requests.map(r => ({ id: r.id, amount: r.amount }));
 let i = 0;
 while (i < queue.length) {
  const liveState = s.sdk.getState();
  if (!liveState?.bank?.isOpen) return { ok: false, withdrawn, ticks: s.tick() - start };
  const obsBefore = requireObs ? s.bankObservation?.() : null;
  if (requireObs && !obsBefore) return { ok: false, withdrawn, ticks: s.tick() - start };
  const genBefore = obsBefore?.generation ?? -1;
  const byId = indexBank(liveState.bank.items ?? []);
  const curInv = liveState.inventory;
  const toggleInThisBatch = needNoteToggle && typeof liveState.bank.noteMode === 'boolean' && liveState.bank.noteMode !== wantNote;
  const packetBudget = BANK_BATCH_MAX - (toggleInThisBatch ? 1 : 0);
  const packets: { id: number; slot: number; amount: number }[] = [];
  const plannedById = new Map<number, { before: number; bankBefore: number; remainingBank: number; expectedMin: number; emptied: boolean }>();
  const getPlan = (id: number, row: { slot: number; id: number; count: number }) => {
   let p = plannedById.get(id);
   if (!p) {
    p = {
     before: countWithdrawnInv(curInv, id, wantNote),
     bankBefore: obsBefore ? countById(obsBefore.items, id) : row.count,
     remainingBank: row.count,
     expectedMin: 0,
     emptied: false,
    };
    plannedById.set(id, p);
   }
   return p;
  };
  while (i < queue.length && packets.length < packetBudget) {
   const req = queue[i]!;
   if (req.amount === 0) { i++; continue; }
   const row = byId.get(req.id);
   if (!row || row.count <= 0) {
    if (packets.length === 0) return { ok: false, withdrawn, ticks: s.tick() - start, missing: req.id };
    break;
   }
   const existing = plannedById.get(req.id);
   if (existing && (existing.emptied || existing.remainingBank <= 0)) break;
   const availBank = existing ? existing.remainingBank : row.count;
   const remBudget = packetBudget - packets.length;
   if (req.amount === -1 || (!isInstantBankAmount(req.amount) && req.amount >= availBank)) {
    const plan = getPlan(req.id, row);
    packets.push({ id: req.id, slot: row.slot, amount: -1 });
    plan.expectedMin += 1;
    plan.remainingBank = 0;
    plan.emptied = true;
    i++;
   } else if (isInstantBankAmount(req.amount)) {
    const plan = getPlan(req.id, row);
    const delta = Math.min(req.amount, availBank);
    packets.push({ id: req.id, slot: row.slot, amount: req.amount });
    plan.expectedMin += delta;
    plan.remainingBank -= delta;
    if (plan.remainingBank <= 0) plan.emptied = true;
    i++;
   } else {
    const decomposed = decomposeBankPresets(req.amount, BANK_BATCH_MAX);
    if (decomposed !== null) {
     const plan = getPlan(req.id, row);
     if (decomposed.length <= remBudget) {
      for (let k = 0; k < decomposed.length; k++) packets.push({ id: req.id, slot: row.slot, amount: decomposed[k]! });
      plan.expectedMin += req.amount;
      plan.remainingBank -= req.amount;
      if (plan.remainingBank <= 0) plan.emptied = true;
      i++;
     } else {
      let takenSum = 0;
      for (let k = 0; k < remBudget; k++) {
       const amt = decomposed[k]!;
       packets.push({ id: req.id, slot: row.slot, amount: amt });
       takenSum += amt;
      }
      plan.expectedMin += takenSum;
      plan.remainingBank -= takenSum;
      if (plan.remainingBank <= 0) plan.emptied = true;
      queue[i] = { id: req.id, amount: req.amount - takenSum };
      break;
     }
    } else {
     if (packets.length > 0) break;
     const plan = getPlan(req.id, row);
     const delta = Math.min(req.amount, availBank);
     packets.push({ id: req.id, slot: row.slot, amount: req.amount });
     plan.expectedMin += delta;
     plan.remainingBank -= delta;
     if (plan.remainingBank <= 0) plan.emptied = true;
     i++;
     break;
    }
   }
  }
  if (!packets.length && !toggleInThisBatch) continue;
  const actions: { type: string; [k: string]: unknown }[] = [];
  if (toggleInThisBatch) actions.push({ type: 'clickComponent', componentId: wantNote ? 5386 : 5387, reason: 'SDK' });
  for (let k = 0; k < packets.length; k++) {
   const p = packets[k]!;
   actions.push({ type: 'bankWithdraw', slot: p.slot, amount: p.amount, reason: 'SDK' });
  }
  if (typeof s.direct !== 'function') return { ok: false, withdrawn, ticks: s.tick() - start };
  await Promise.all(actions.map(a => s.direct!(a).catch(() => undefined)));
  const settled = await waitUntilFn(() => {
   const st = s.sdk.getState();
   if (toggleInThisBatch && typeof st?.bank?.noteMode === 'boolean' && st.bank.noteMode !== wantNote) return false;
   const inv = st?.inventory;
   const obs = requireObs ? s.bankObservation?.() : null;
   // A bank that closed in the tick of the withdrawal gives no view: the pack is the proof (trip.ts settledTake).
   if (requireObs && (obs ? obs.generation <= genBefore : !!st?.bank?.isOpen)) return false;
   for (const [id, plan] of plannedById) {
    if (countWithdrawnInv(inv, id, wantNote) < plan.before + plan.expectedMin) return false;
    if (obs && countById(obs.items, id) > plan.bankBefore - plan.expectedMin) return false;
   }
   return true;
  }, timeoutTicks);
  const invAfter = s.sdk.getState()?.inventory;
  for (const [id, plan] of plannedById) {
   withdrawn[id] = (withdrawn[id] ?? 0) + Math.max(0, countWithdrawnInv(invAfter, id, wantNote) - plan.before);
  }
  if (!settled) return { ok: false, withdrawn, ticks: s.tick() - start };
  if (toggleInThisBatch) needNoteToggle = false;
 }
 return { ok: true, withdrawn, ticks: s.tick() - start };
}

// Batches up to BANK_BATCH_MAX instant bank deposits (-1/1/5/10) per tick without sleeping between items.
// Partial deposits decomposing into <=5 [10, 5, 1] packets target the highest occupied slot because Inventory.remove
// deletes lowest slot upward (Inventory.ts:152-177), keeping the targeted slot occupied for every packet in the tick.
export async function depositBatchFast(
 s: FastBankSession,
 requests: readonly { id: number; amount?: number }[],
 waitUntilFn: (pred: () => boolean, timeoutTicks: number) => Promise<boolean> = fastBankWaitUntil(s),
 options: { timeoutTicks?: number; requireObservation?: boolean } = {},
): Promise<{ ok: boolean; deposited: Record<number, number>; ticks: number }> {
 const start = s.tick(), timeoutTicks = options.timeoutTicks ?? 6;
 const requireObs = options.requireObservation === true && typeof s.bankObservation === 'function';
 const deposited: Record<number, number> = {};
 if (!requests.length) return { ok: true, deposited, ticks: 0 };
 if (!s.sdk.getState()?.bank?.isOpen) return { ok: false, deposited, ticks: s.tick() - start };
 const queue = requests.map(r => ({ id: r.id, amount: r.amount ?? -1 }));
 let i = 0;
 while (i < queue.length) {
  const obsBefore = requireObs ? s.bankObservation?.() : null;
  if (requireObs && !obsBefore) return { ok: false, deposited, ticks: s.tick() - start };
  const genBefore = obsBefore?.generation ?? -1;
  const curInv: { slot: number; id: number; count: number }[] = s.sdk.getState()?.inventory ?? [];
  const slotsById = new Map<number, number[]>();
  for (let k = 0; k < curInv.length; k++) {
   const row = curInv[k]!;
   if (row.count <= 0) continue;
   let arr = slotsById.get(row.id);
   if (!arr) { arr = []; slotsById.set(row.id, arr); }
   arr.push(row.slot);
  }
  for (const arr of slotsById.values()) if (arr.length > 1) arr.sort((a, b) => a - b);
  const packets: { id: number; slot: number; amount: number }[] = [];
  const plannedById = new Map<number, { before: number; remaining: number; plannedDeposit: number; emptied: boolean }>();
  const getPlan = (id: number, before: number) => {
   let p = plannedById.get(id);
   if (!p) {
    p = { before, remaining: before, plannedDeposit: 0, emptied: false };
    plannedById.set(id, p);
   }
   return p;
  };
  while (i < queue.length && packets.length < BANK_BATCH_MAX) {
   const req = queue[i]!;
   if (req.amount === 0) { i++; continue; }
   const slots = slotsById.get(req.id);
   if (!slots || !slots.length) { i++; continue; }
   const before = countById(curInv, req.id);
   if (before <= 0) { i++; continue; }
   const existing = plannedById.get(req.id);
   if (existing && (existing.emptied || existing.remaining <= 0)) break;
   const avail = existing ? existing.remaining : before;
   const targetSlot = slots[slots.length - 1]!;
   const remBudget = BANK_BATCH_MAX - packets.length;
   if (req.amount === -1 || req.amount >= avail) {
    const plan = getPlan(req.id, before);
    packets.push({ id: req.id, slot: targetSlot, amount: -1 });
    plan.plannedDeposit = before;
    plan.remaining = 0;
    plan.emptied = true;
    i++;
   } else if (isInstantBankAmount(req.amount)) {
    const plan = getPlan(req.id, before);
    packets.push({ id: req.id, slot: targetSlot, amount: req.amount });
    plan.plannedDeposit += req.amount;
    plan.remaining -= req.amount;
    if (plan.remaining <= 0) plan.emptied = true;
    i++;
   } else {
    const decomposed = decomposeBankPresets(req.amount, BANK_BATCH_MAX);
    if (decomposed !== null) {
     const plan = getPlan(req.id, before);
     if (decomposed.length <= remBudget) {
      for (let k = 0; k < decomposed.length; k++) packets.push({ id: req.id, slot: targetSlot, amount: decomposed[k]! });
      plan.plannedDeposit += req.amount;
      plan.remaining -= req.amount;
      if (plan.remaining <= 0) plan.emptied = true;
      i++;
     } else {
      let takenSum = 0;
      for (let k = 0; k < remBudget; k++) {
       const amt = decomposed[k]!;
       packets.push({ id: req.id, slot: targetSlot, amount: amt });
       takenSum += amt;
      }
      plan.plannedDeposit += takenSum;
      plan.remaining -= takenSum;
      if (plan.remaining <= 0) plan.emptied = true;
      queue[i] = { id: req.id, amount: req.amount - takenSum };
      break;
     }
    } else {
     if (packets.length > 0) break;
     const plan = getPlan(req.id, before);
     packets.push({ id: req.id, slot: targetSlot, amount: req.amount });
     plan.plannedDeposit += req.amount;
     plan.remaining -= req.amount;
     if (plan.remaining <= 0) plan.emptied = true;
     i++;
     break;
    }
   }
  }
  if (!packets.length) continue;
  if (typeof s.direct !== 'function') return { ok: false, deposited, ticks: s.tick() - start };
  await Promise.all(packets.map(p => s.direct!({ type: 'bankDeposit', slot: p.slot, amount: p.amount, reason: 'SDK' }).catch(() => undefined)));
  const settled = await waitUntilFn(() => {
   const inv = s.sdk.getState()?.inventory;
   const obs = requireObs ? s.bankObservation?.() : null;
   if (requireObs && (!obs || obs.generation <= genBefore)) return false;
   for (const [id, plan] of plannedById) {
    const expectedAfter = plan.emptied ? 0 : Math.max(0, plan.before - plan.plannedDeposit);
    if (countById(inv, id) > expectedAfter) return false;
   }
   return true;
  }, timeoutTicks);
  const invAfter = s.sdk.getState()?.inventory;
  for (const [id, plan] of plannedById) {
   deposited[id] = (deposited[id] ?? 0) + Math.max(0, plan.before - countById(invAfter, id));
  }
  if (!settled) return { ok: false, deposited, ticks: s.tick() - start };
 }
 return { ok: true, deposited, ticks: s.tick() - start };
}

export interface DirectBankLocCandidate {
 name: string;
 x: number;
 z: number;
 level: number;
 distance: number;
 reachable?: boolean;
 optionsWithIndex?: readonly { text: string; opIndex: number }[];
}

/** Whether a direct client interaction reply indicates client path routing succeeded (default true when omitted). */
export function directLocRouted(reply: unknown): boolean {
 return (reply as { data?: { routed?: boolean } } | null | undefined)?.data?.routed !== false;
}

/** Pick direct-open bank option, preferring Bank / Use-quickly over booth Use (Use starts Banker chat). */
export function pickDirectBankOption(
 loc: { name: string; optionsWithIndex?: readonly { text: string; opIndex: number }[] },
): { text: string; opIndex: number } | undefined {
 const opts = loc.optionsWithIndex ?? [];
 return opts.find(o => /^bank$/i.test(o.text))
  ?? opts.find(o => /use.quickly/i.test(o.text))
  ?? (/^bank chest$/i.test(loc.name) ? opts.find(o => /^use$/i.test(o.text)) : undefined);
}

/** Pick the closest reachable bank booth/chest near targetBank, breaking Chebyshev ties by Manhattan distance or custom sort. */
export function pickNearestDirectBankLoc<T extends DirectBankLocCandidate>(
 nearbyLocs: readonly T[] | undefined,
 targetBank: Tile,
 from?: { worldX: number; worldZ: number; level?: number } | null,
 opts: {
  nameRe?: RegExp;
  boundsRadius?: number;
  rangeRadius?: number;
  compare?: (a: { loc: T; op: { text: string; opIndex: number } }, b: { loc: T; op: { text: string; opIndex: number } }) => number;
 } = {},
): { loc: T; op: { text: string; opIndex: number } } | undefined {
 const rangeRadius = opts.rangeRadius ?? 14;
 const boundsRadius = opts.boundsRadius ?? 2;
 const nameRe = opts.nameRe ?? /^bank (chest|booth)$/i;
 if (
  from
  && ((from.level ?? targetBank.level) !== targetBank.level
   || Math.max(Math.abs(from.worldX - targetBank.x), Math.abs(from.worldZ - targetBank.z)) > rangeRadius)
 ) {
  return undefined;
 }
 const fx = from?.worldX ?? targetBank.x;
 const fz = from?.worldZ ?? targetBank.z;
 const candidates: { loc: T; op: { text: string; opIndex: number } }[] = [];
 for (const loc of nearbyLocs ?? []) {
  if (!nameRe.test(loc.name) || loc.level !== targetBank.level) continue;
  if (Math.max(Math.abs(loc.x - targetBank.x), Math.abs(loc.z - targetBank.z)) > boundsRadius) continue;
  if (loc.reachable === false || loc.distance > rangeRadius) continue;
  const op = pickDirectBankOption(loc);
  if (op) candidates.push({ loc, op });
 }
 if (!candidates.length) return undefined;
 candidates.sort(opts.compare ?? ((a, b) => {
  if (a.loc.distance !== b.loc.distance) return a.loc.distance - b.loc.distance;
  const manhA = Math.abs(a.loc.x - fx) + Math.abs(a.loc.z - fz);
  const manhB = Math.abs(b.loc.x - fx) + Math.abs(b.loc.z - fz);
  return manhA - manhB;
 }));
 return candidates[0];
}

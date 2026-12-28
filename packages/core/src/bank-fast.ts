// Fast bank calls with the SDK result shape. Each call uses the direct-packet primitives in bank-trip.ts
// (banker-first open, batched deposit and withdraw) and falls back to the SDK single-item action only when the
// session has no direct channel or bank observation, or the item is not in the live bank or inventory rows.
// This module is the one home of those fallbacks, so workers need no s.bot bank calls of their own.
import {
 type BankTargetPoint,
 depositBatchFast,
 ensureBankOpen,
 type FastBankSession,
 fastBankWaitUntil,
 hasFastBankDirect,
 withdrawBatchFast,
} from './bank-trip';

type Row = { id: number; name: string; count: number; slot: number };
type Reply = { success: boolean; message?: string };

export interface BankFastSession extends FastBankSession {
 sdk: FastBankSession['sdk'] & {
  getInventory?(): Row[];
  findInventoryItem?(pattern: string | RegExp): Row | null;
  findBankItem?(pattern: string | RegExp): Row | null;
 };
 bot: {
  openBank(): Promise<Reply>;
  depositItem(target: any, amount?: number): Promise<Reply & { amountDeposited?: number }>;
  withdrawItem(target: any, amount?: number, options?: { asNote?: boolean }): Promise<Reply & { amountWithdrawn?: number }>;
 };
}

export type InvTarget = Row | number | string | RegExp;
export type BankTarget = Row | number | string | RegExp;

export interface OpenBankFastOptions {
 targetBank?: BankTargetPoint | null;
 boundsRadius?: number;
 timeoutTicks?: number;
 requireObservation?: boolean;
 stop?: () => boolean;
}

// The in-process session (a LiteClient behind it, or a double marked directBurst) carries the direct channel and the
// bank observation, the same test as hasDirectChannel in packages/workers/src/bank-artisan/burst.ts. Others use the SDK.
const fastBank = (s: BankFastSession) => {
 if (!hasFastBankDirect(s) || typeof s.bankObservation !== 'function') return false;
 const x = s as { client?: { collectBotState?: unknown }; directBurst?: unknown; bot?: { withdrawItem?: unknown } };
 return typeof x.client?.collectBotState === 'function' || x.directBurst === true || typeof x.bot?.withdrawItem !== 'function';
};
const bankOpen = (s: BankFastSession) => !!s.sdk.getState()?.bank?.isOpen;
const invRows = (s: BankFastSession): Row[] => s.sdk.getInventory?.() ?? s.sdk.getState()?.inventory ?? [];
const bankRows = (s: BankFastSession): Row[] => s.sdk.getState()?.bank?.items ?? [];
const nameRe = (t: string | RegExp) => (typeof t === 'string' ? new RegExp(t, 'i') : t);
const count = (rows: readonly { id: number; count: number }[], id: number) => rows.reduce((n, r) => n + (r.id === id ? r.count : 0), 0);

/** Opens the bank banker-first (ensureBankOpen); the SDK openBank only when the session has no direct channel. */
export async function openBankFast(s: BankFastSession, o: OpenBankFastOptions = {}): Promise<Reply & { ok: boolean }> {
 if (bankOpen(s) && !o.requireObservation) return { ok: true, success: true };
 if (fastBank(s)) {
  const r = await ensureBankOpen(s, {
   timeoutTicks: o.timeoutTicks ?? 12,
   ...(o.targetBank !== undefined ? { targetBank: o.targetBank } : {}),
   ...(o.boundsRadius !== undefined ? { boundsRadius: o.boundsRadius } : {}),
   ...(o.requireObservation !== undefined ? { requireObservation: o.requireObservation } : {}),
   ...(o.stop ? { stop: o.stop } : {}),
  });
  return { ok: r.ok, success: r.ok, ...(r.message ? { message: r.message } : {}) };
 }
 const r = await s.bot.openBank();
 return { ok: r.success, success: r.success, ...(r.message ? { message: r.message } : {}) };
}

/** Inventory item ids a deposit target names: an item row or id gives one id; a name or pattern gives every match. */
export function depositTargetIds(rows: readonly Row[], target: InvTarget): number[] {
 if (typeof target === 'number') return rows.some(r => r.id === target) ? [target] : [];
 if (typeof target === 'object' && !(target instanceof RegExp)) return rows.some(r => r.id === target.id) ? [target.id] : [];
 const re = nameRe(target);
 return [...new Set(rows.filter(r => re.test(r.name)).map(r => r.id))];
}

/**
 * Deposits all (amount -1) or `amount` of one target. A name or pattern with amount -1 deposits every
 * matching id in one batch, as the SDK depositItem does; with an amount it deposits the first match only.
 */
export async function depositFast(s: BankFastSession, target: InvTarget, amount = -1): Promise<Reply & { amountDeposited: number }> {
 const rows = invRows(s);
 let ids = depositTargetIds(rows, target);
 if (amount !== -1 && ids.length > 1) {
  const pick = (typeof target === 'string' || target instanceof RegExp) ? s.sdk.findInventoryItem?.(target) : null;
  ids = [pick?.id ?? ids[0]!];
 }
 if (!ids.length) return { success: false, message: `Item not found in inventory: ${String(target)}`, amountDeposited: 0 };
 if (!fastBank(s) || !bankOpen(s)) {
  let total = 0, ok = true, message: string | undefined;
  for (const id of ids) {
   const row = invRows(s).find(r => r.id === id);
   if (!row) continue;
   const r = await s.bot.depositItem(row, amount);
   total += r.amountDeposited ?? 0;
   if (!r.success) { ok = false; message = r.message; }
  }
  return { success: ok, amountDeposited: total, ...(message ? { message } : {}) };
 }
 const r = await depositBatchFast(s, ids.map(id => ({ id, amount })), fastBankWaitUntil(s));
 const total = Object.values(r.deposited).reduce((a, b) => a + b, 0);
 const want = amount === -1 ? ids.reduce((n, id) => n + count(rows, id), 0) : amount;
 const success = r.ok && total >= want;
 return { success, amountDeposited: total, ...(success ? {} : { message: `Deposited ${total} of ${want}` }) };
}

/** Deposits all of every listed id (or matching name) in one batch of up to five packets a tick. */
export async function depositAllFast(s: BankFastSession, targets: readonly InvTarget[]): Promise<Reply & { amountDeposited: number }> {
 const rows = invRows(s);
 const ids = [...new Set(targets.flatMap(t => depositTargetIds(rows, t)))];
 if (!ids.length) return { success: true, amountDeposited: 0 };
 if (!fastBank(s) || !bankOpen(s)) {
  let total = 0, ok = true;
  for (const id of ids) {
   const r = await depositFast(s, id, -1);
   total += r.amountDeposited;
   ok &&= r.success;
  }
  return { success: ok, amountDeposited: total };
 }
 const r = await depositBatchFast(s, ids.map(id => ({ id, amount: -1 })), fastBankWaitUntil(s));
 const total = Object.values(r.deposited).reduce((a, b) => a + b, 0);
 return { success: r.ok, amountDeposited: total };
}

/** Resolves a withdraw target to its live bank row, as the SDK withdrawItem does. */
export function resolveBankRow(s: BankFastSession, target: BankTarget): Row | undefined {
 const rows = bankRows(s);
 if (typeof target === 'number') return rows.find(r => r.slot === target);
 if (typeof target === 'object' && !(target instanceof RegExp)) {
  return rows.find(r => r.slot === target.slot && r.id === target.id) ?? rows.find(r => r.id === target.id);
 }
 const found = s.sdk.findBankItem?.(target);
 if (found) return found;
 const re = nameRe(target);
 return rows.find(r => re.test(r.name));
}

/** Withdraws `amount` (-1 for all) of one bank item through withdrawBatchFast; success means the full amount arrived. */
export async function withdrawFast(
 s: BankFastSession,
 target: BankTarget,
 amount = 1,
 options: { asNote?: boolean; timeoutTicks?: number } = {},
): Promise<Reply & { amountWithdrawn: number }> {
 const row = bankOpen(s) ? resolveBankRow(s, target) : undefined;
 if (!row || !fastBank(s)) {
  const r = await s.bot.withdrawItem(row ?? target, amount, { asNote: options.asNote === true });
  return { ...r, amountWithdrawn: r.amountWithdrawn ?? 0 };
 }
 const r = await withdrawBatchFast(s, [{ id: row.id, amount }], fastBankWaitUntil(s), {
  asNote: options.asNote === true,
  ...(options.timeoutTicks !== undefined ? { timeoutTicks: options.timeoutTicks } : {}),
 });
 const got = r.withdrawn[row.id] ?? 0;
 const success = r.ok && (amount === -1 || got >= amount);
 return { success, amountWithdrawn: got, ...(success ? {} : { message: `Withdrew ${row.name} x${got} of ${amount}` }) };
}

/** Withdraws several bank items in one batch; ids missing from the bank are skipped and reported. */
export async function withdrawManyFast(
 s: BankFastSession,
 requests: readonly { id: number; amount: number }[],
 options: { asNote?: boolean; timeoutTicks?: number } = {},
): Promise<{ ok: boolean; withdrawn: Record<number, number>; missing: number[] }> {
 const todo = requests.filter(r => r.amount !== 0);
 if (!fastBank(s) || !bankOpen(s)) {
  const withdrawn: Record<number, number> = {};
  let ok = true;
  for (const req of todo) {
   const row = bankRows(s).find(b => b.id === req.id) ?? { id: req.id, name: '', count: 0, slot: -1 };
   const r = await s.bot.withdrawItem(row, req.amount, { asNote: options.asNote === true });
   withdrawn[req.id] = r.amountWithdrawn ?? 0;
   ok &&= r.success;
  }
  return { ok, withdrawn, missing: [] };
 }
 const rows = bankRows(s);
 const present = todo.filter(r => rows.some(b => b.id === r.id && b.count > 0));
 const missing = todo.filter(r => !present.includes(r)).map(r => r.id);
 if (!present.length) return { ok: missing.length === 0, withdrawn: {}, missing };
 const r = await withdrawBatchFast(s, present, fastBankWaitUntil(s), {
  asNote: options.asNote === true,
  ...(options.timeoutTicks !== undefined ? { timeoutTicks: options.timeoutTicks } : {}),
 });
 return { ok: r.ok && missing.length === 0, withdrawn: r.withdrawn, missing };
}

export type PackKeepItem = { id: number; alts?: readonly number[]; amount: number };

const packKeepIds = (k: PackKeepItem): readonly number[] => (k.alts?.length ? [k.id, ...k.alts] : [k.id]);

/**
 * PACK_KEEP=<item id>[|<fallback id>...]:<count>,...: a row ends with these items in the pack, for a later row that
 * casts or uses them before it sees a bank.
 */
export function parsePackKeep(v: string | undefined): PackKeepItem[] {
 return (v ?? '').split(',').filter(Boolean).map(part => {
  const pieces = part.split(':');
  if (pieces.length !== 2) throw Error(`PACK_KEEP=${v}: expected <item id>:<count>,...`);
  const ids = pieces[0]!.split('|').map(Number);
  const amount = Number(pieces[1]);
  if (!ids.length || ids.some(id => !Number.isSafeInteger(id) || id < 1) || !Number.isSafeInteger(amount) || amount < 1) {
   throw Error(`PACK_KEEP=${v}: expected <item id>:<count>,...`);
  }
  return ids.length > 1 ? { id: ids[0]!, alts: ids.slice(1), amount } : { id: ids[0]!, amount };
 });
}

export function packKeepNeedsBank(
 keep: readonly PackKeepItem[],
 inv: readonly { id: number; count: number }[],
 bank: readonly { id: number; count: number }[] | null | undefined,
): boolean {
 return keep.some(k => {
  const ids = packKeepIds(k);
  const have = ids.reduce((n, id) => n + count(inv, id), 0);
  return have < k.amount && (!bank || ids.some(id => count(bank, id) > 0));
 });
}

/** Takes what the pack lacks of the PACK_KEEP items from the open bank, as far as the bank holds it. */
export async function withdrawPackKeep(s: BankFastSession, keep: readonly PackKeepItem[]): Promise<void> {
 if (!keep.length || !bankOpen(s)) return;
 const left = new Map<number, number>();
 for (const row of bankRows(s)) left.set(row.id, (left.get(row.id) ?? 0) + row.count);
 const takeById = new Map<number, number>();
 for (const k of keep) {
  const ids = packKeepIds(k);
  let need = k.amount - ids.reduce((n, id) => n + count(invRows(s), id), 0);
  for (const id of ids) {
   if (need <= 0) break;
   const avail = left.get(id) ?? 0;
   const take = Math.min(need, avail);
   if (take > 0) {
    takeById.set(id, (takeById.get(id) ?? 0) + take);
    left.set(id, avail - take);
    need -= take;
   }
  }
 }
 const lacks = [...takeById.entries()].map(([id, amount]) => ({ id, amount }));
 if (lacks.length) await withdrawManyFast(s, lacks);
 console.log(`PACK_KEEP ${JSON.stringify(keep.map(k => ({
  id: k.id,
  ...(k.alts?.length ? { alts: k.alts } : {}),
  amount: k.amount,
  held: packKeepIds(k).reduce((n, id) => n + count(invRows(s), id), 0),
 })))}`);
}

// The RUNES_HELD rune lines of a Lundail visit, shared by lundail-laws.ts and the Regicide float of regicide-prep.ts.
// They live apart from both scripts so that neither imports the other's module for them.
import { LUNDAIL_RUNES, parseRunesHeld } from '../market/lundail-shelf';
import { canSlashLundail } from './legends-prep';

export { LUNDAIL_RUNES, parseRunesHeld };

/** The runes short of `held` in the bank, each a Lundail stock line; none without a slash item. */
export function lundailHeldShort(
    bank: Readonly<Record<number, number>>,
    held: Readonly<Record<number, number>>,
): { id: number; pattern: RegExp; short: number }[] {
    if (!canSlashLundail(bank)) return [];
    return Object.entries(held).map(([id, n]) => ({ id: Number(id), pattern: LUNDAIL_RUNES[Number(id)]!, short: n - (bank[Number(id)] ?? 0) })).filter((r) => r.short > 0);
}

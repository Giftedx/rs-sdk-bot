// The RUNES_HELD rune lines of a Lundail visit, shared by lundail-laws.ts and the Regicide float of regicide-prep.ts.
// They live apart from both scripts so that neither imports the other's module for them.
import { LUNDAIL_RUNES, NATURE_RUNE, parseRunesHeld } from '../market/lundail-shelf';
import { canSlashLundail } from './legends-prep';

export { LUNDAIL_RUNES, parseRunesHeld };

/** A stock line of one Lundail visit: `short` units to buy. `first` puts it before the laws (legends-prep.ts lundailBuyOrder). */
export interface LundailLine { id: number; pattern: RegExp; short: number; first?: true }

/**
 * The runes short of `held` in the bank, each a Lundail stock line; none without a slash item. The natures come before the
 * laws: the Superheat casts of the next rows need all of them, and a dear law shelf leaves no coins after the laws.
 */
export function lundailHeldShort(
    bank: Readonly<Record<number, number>>,
    held: Readonly<Record<number, number>>,
): LundailLine[] {
    if (!canSlashLundail(bank)) return [];
    return Object.entries(held).map(([id, n]) => ({ id: Number(id), pattern: LUNDAIL_RUNES[Number(id)]!, short: n - (bank[Number(id)] ?? 0), ...(Number(id) === NATURE_RUNE ? { first: true as const } : {}) })).filter((r) => r.short > 0);
}

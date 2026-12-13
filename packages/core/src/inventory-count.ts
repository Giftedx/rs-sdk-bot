// Item counts of inventory, bank, trade and kit rows: the sum of the `count` of each row that matches.
// One row is one slot. A stackable item (coins, runes, a noted item) is one row with its whole count; an unstackable
// item held N times is N rows of count 1. Use slotsWhere for the number of slots.
import { baseId } from './obj-pack';

// A row with no `id` (a payout line by name) matches no id.
export type CountRow = { readonly id?: number; readonly count?: number; readonly baseId?: number };
export type CountedRow = { readonly count?: number };

// equip.rs2 converts the members' worn Boots of lightness back to their
// inventory variant on removal. Compare pack, worn and bank totals by that id.
export const carriedItemId = (id: number): number => id === 89 ? 88 : id;

export type CountOptions = {
    /** The count of a row with no `count` field: 1 (one item in its slot, the default) or 0. */
    readonly missing?: 0 | 1;
    /**
     * Count the noted and the unnoted form of an item as one item (`baseId` of packages/core/src/obj-pack.ts, or the
     * row's own `baseId` field). Default false: an id matches only rows with that id.
     */
    readonly noted?: boolean;
    /**
     * The result when `rows` itself is null or undefined (an unobserved bank, no trade offer), for example NaN so that
     * it never equals an expected count. Default 0. Rows that are present but match nothing still count 0.
     */
    readonly absent?: number;
};

type Rows<T> = Iterable<T> | null | undefined;

/** The sum of the counts of all rows. */
export function sumCounts(rows: Rows<CountedRow>, options: CountOptions = {}): number {
    if (rows == null) return options.absent ?? 0;
    const missing = options.missing ?? 1;
    let total = 0;
    for (const row of rows ?? []) total += row.count ?? missing;
    return total;
}

/** The sum of the counts of the rows that `match` accepts. */
export function countWhere<T extends CountedRow>(rows: Rows<T>, match: (row: T) => unknown, options: CountOptions = {}): number {
    if (rows == null) return options.absent ?? 0;
    const missing = options.missing ?? 1;
    let total = 0;
    for (const row of rows ?? []) if (match(row)) total += row.count ?? missing;
    return total;
}

/** The sum of the counts of the rows with item `id` (or any id of a list). */
export function countById(rows: Rows<CountRow>, id: number | readonly number[], options: CountOptions = {}): number {
    const ids = typeof id === 'number' ? [id] : id;
    if (!options.noted) {
        if (ids.length === 1) {
            const one = ids[0]!;
            return countWhere(rows, row => row.id === one, options);
        }
        const want = new Set(ids);
        return countWhere(rows, row => row.id !== undefined && want.has(row.id), options);
    }
    const want = new Set(ids.map(baseId));
    return countWhere(rows, row => row.id !== undefined && want.has(row.baseId ?? baseId(row.id)), options);
}

/** The number of rows (inventory slots) that `match` accepts, whatever their counts. */
export function slotsWhere<T>(rows: Rows<T>, match: (row: T) => unknown): number {
    let slots = 0;
    for (const row of rows ?? []) if (match(row)) slots++;
    return slots;
}

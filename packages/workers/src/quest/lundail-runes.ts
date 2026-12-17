// The RUNES_HELD rune lines of a Lundail visit, shared by lundail-laws.ts and the Regicide float of regicide-prep.ts.
// They live apart from both scripts so that neither imports the other's module for them.
import { LUNDAIL_SLASH } from './legends-prep';

// Lundail's runes other than the law (mage_arena.inv magearena_runeshop), by name on the shop.
export const LUNDAIL_RUNES: Readonly<Record<number, RegExp>> = {
    554: /^fire rune$/i, 555: /^water rune$/i, 556: /^air rune$/i, 557: /^earth rune$/i, 558: /^mind rune$/i,
    559: /^body rune$/i, 561: /^nature rune$/i, 562: /^chaos rune$/i, 564: /^cosmic rune$/i, 560: /^death rune$/i,
};
/** RUNES_HELD=<id>:<count>,...: the bank count of each Lundail rune that a later row's teleports need. With it the
 *  trip buys these runes (and NATURES_TO_LEVEL natures) and not the preset runes. */
export function parseRunesHeld(v: string | undefined): Record<number, number> {
    const out: Record<number, number> = {};
    for (const part of (v ?? '').split(',').filter(Boolean)) {
        const [id, count] = part.split(':').map(Number);
        if (!Number.isSafeInteger(id) || !LUNDAIL_RUNES[id!] || !Number.isSafeInteger(count) || count! < 1) {
            throw Error(`RUNES_HELD=${v}: expected <Lundail rune id>:<count>,...`);
        }
        out[id!] = count!;
    }
    return out;
}

/** The runes short of `held` in the bank, each a Lundail stock line; none without a slash item. */
export function lundailHeldShort(
    bank: Readonly<Record<number, number>>,
    held: Readonly<Record<number, number>>,
): { id: number; pattern: RegExp; short: number }[] {
    if (!LUNDAIL_SLASH.some((id) => (bank[id] ?? 0) > 0)) return [];
    return Object.entries(held).map(([id, n]) => ({ id: Number(id), pattern: LUNDAIL_RUNES[Number(id)]!, short: n - (bank[Number(id)] ?? 0) })).filter((r) => r.short > 0);
}

// Law runes from Lundail (Mage Arena cellar, mage_arena.inv stock9=lawrune,250,300) banked for the teleports of later
// quest sweeps. The trip is legends-prep.ts acquireCosmicRunes through the Ardougne lever; regicide-prep.ts
// lundailLawTrip sizes the buy (the laws short, with a slash item and coins in the bank). A sweep with no law rune walks
// each teleport: Family Crest walked its 6 (IronHaggis plan-47 log:170-210, about 1,300 ticks) and Biohazard took a
// spirit tree for its Ardougne Teleport leg (plan-49 log:115-122).
// Usage: bun scripts/route/lundail-laws.ts <account> <laws to hold in the bank> [RUNES_HELD=<rune id>:<bank count>,...]
import {
    bankCounts,
    depositAllExcept,
    openBankChecked,
    unequipAll,
    type QuestPrepHandle,
} from '../../packages/workers/src/quest/prep-utils';
import { LUNDAIL_SLASH, acquireCosmicRunes } from '../../packages/workers/src/quest/legends-prep';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import PRESETS from '../../packages/workers/src/quest/presets-data.json';
import { openQuest } from '../generated/quest-lib';
import { lundailLawTrip } from './regicide-prep';

const LAW = 563;
const ARDOUGNE_NORTH_BANK = { x: 2618, z: 3332, level: 0 };

// Lundail's runes other than the law (mage_arena.inv magearena_runeshop), by name on the shop.
export const LUNDAIL_RUNES: Readonly<Record<number, RegExp>> = {
    554: /^fire rune$/i, 555: /^water rune$/i, 556: /^air rune$/i, 557: /^earth rune$/i, 558: /^mind rune$/i,
    559: /^body rune$/i, 561: /^nature rune$/i, 562: /^chaos rune$/i, 564: /^cosmic rune$/i, 560: /^death rune$/i,
};
// The sweeps that take these laws from the bank (plan-stages.ts CREST_BIOHAZARD_LAWS). Their other Lundail runes come on
// the same visit: live IronKilt bought 10 laws beside 250 death runes, then waited offline at Aubury, Betty and the Magic
// Guild (each 0 death runes) for the 24 of Family Crest.
export const LUNDAIL_FOR_PRESETS = ['quest_crest', 'quest_biohazard'] as const;

/** The runes other than laws that the presets need beyond the bank, each a Lundail stock line; none without a slash item. */
export function lundailRunesShort(
    bank: Readonly<Record<number, number>>,
    presets: Readonly<Record<string, { inventory: readonly { id: number; count: number }[] }>>,
    keys: readonly string[] = LUNDAIL_FOR_PRESETS,
): { id: number; pattern: RegExp; short: number }[] {
    if (!LUNDAIL_SLASH.some((id) => (bank[id] ?? 0) > 0)) return [];
    const need = new Map<number, number>();
    for (const k of keys) for (const i of presets[k]?.inventory ?? []) if (LUNDAIL_RUNES[i.id]) need.set(i.id, (need.get(i.id) ?? 0) + i.count);
    return [...need].map(([id, n]) => ({ id, pattern: LUNDAIL_RUNES[id]!, short: n - (bank[id] ?? 0) })).filter((r) => r.short > 0);
}

const NATURE = 561;
// High Alchemy XP a cast (magic_spells.dbrow magic_spell_high_alch experience 650 x 25), the nature runes that one
// Lundail shelf holds (mage_arena.inv stock7=naturerune,250,300).
const HIGH_ALCH_XP = 1625, LUNDAIL_NATURE_STOCK = 250;

/** The nature runes short of High Alchemy casts from `magicXp` to `toLevel`, as a Lundail stock line; none without a
 *  slash item or a level (env NATURES_TO_LEVEL of the magic-alch-lundail stage). */
export function lundailNaturesShort(
    bank: Readonly<Record<number, number>>,
    magicXp: number,
    toLevel: number | undefined,
): { id: number; pattern: RegExp; short: number }[] {
    if (toLevel === undefined || !LUNDAIL_SLASH.some((id) => (bank[id] ?? 0) > 0)) return [];
    const casts = Math.min(LUNDAIL_NATURE_STOCK, Math.max(0, Math.ceil((xpForLevel(toLevel) - magicXp) / HIGH_ALCH_XP)));
    const short = casts - (bank[NATURE] ?? 0);
    return short > 0 ? [{ id: NATURE, pattern: LUNDAIL_RUNES[NATURE]!, short }] : [];
}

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

/** One stock line for each rune: the largest shortfall that any list gives it. */
export function mergeRuneShort(...lists: { id: number; pattern: RegExp; short: number }[][]): { id: number; pattern: RegExp; short: number }[] {
    const byId = new Map<number, { id: number; pattern: RegExp; short: number }>();
    for (const r of lists.flat()) if ((byId.get(r.id)?.short ?? 0) < r.short) byId.set(r.id, r);
    return [...byId.values()];
}

/**
 * The rune lines one Lundail trip buys. RUNES_HELD names the whole rune list: the preset runes of a later row (Family
 * Crest's 24 deaths) stay that row's buy, so their coins are not spent before the alch row's natures. The hosted probe
 * run 50004404135 bought them with the float: 3,541 coins against the float's 2,047.
 */
export function lundailTripRunes(
    bank: Readonly<Record<number, number>>,
    presets: Parameters<typeof lundailRunesShort>[1],
    magicXp: number,
    naturesTo: number | undefined,
    held: Readonly<Record<number, number>>,
): { id: number; pattern: RegExp; short: number }[] {
    return mergeRuneShort(
        Object.keys(held).length ? [] : lundailRunesShort(bank, presets),
        lundailNaturesShort(bank, magicXp, naturesTo),
        lundailHeldShort(bank, held),
    );
}

export function parseNaturesToLevel(v: string | undefined): number | undefined {
    if (v === undefined || v === '') return undefined;
    const n = Number(v);
    if (!Number.isSafeInteger(n) || n < 56 || n > 99) throw Error(`NATURES_TO_LEVEL=${v}: expected 56..99 (High Alchemy needs Magic 55)`);
    return n;
}

export function parseLundailLawArgs(args: readonly string[]): { account: string; want: number } {
    const [account, want] = args;
    const n = Number(want);
    if (!account || !Number.isSafeInteger(n) || n < 1 || n > 250) throw Error('usage: lundail-laws.ts <account> <laws 1..250>');
    return { account, want: n };
}

if (import.meta.main) {
    let parsed: ReturnType<typeof parseLundailLawArgs>;
    let naturesTo: number | undefined;
    let held: Record<number, number>;
    try {
        parsed = parseLundailLawArgs(process.argv.slice(2));
        naturesTo = parseNaturesToLevel(process.env.NATURES_TO_LEVEL);
        held = parseRunesHeld(process.env.RUNES_HELD);
    } catch (e) { console.error(`RESULT fail ${String(e)}`); process.exit(2); }
    const q = await openQuest({ cap: Number(process.env.CAP ?? 3000), eatAt: 50, food: [], name: parsed.account });
    try {
        const handle: QuestPrepHandle = {
            ...q,
            near: (x, z, tol = 2) => q.near(x, z, tol),
            opLoc: (loc, op = 1) => q.opLoc(loc, op),
            waitTicks: (ticks = 1) => q.waitTicks(ticks),
            waitUntil: (pred, ticks = 10) => q.waitUntil(pred, ticks),
        };
        let bank = await openBankChecked(handle, 'lundail laws start');
        const short = lundailLawTrip(bank, parsed.want);
        const runes = lundailTripRunes(bank, PRESETS as any, q.s.sdk.getSkillXp('Magic') ?? 0, naturesTo, held);
        if (short > 0 || runes.length > 0) {
            await acquireCosmicRunes(handle, bank, 0, short, runes);
            bank = await openBankChecked(handle, 'lundail laws return', ARDOUGNE_NORTH_BANK);
            await unequipAll(handle);
            await depositAllExcept(handle, new Set());
            bank = bankCounts(q.s);
        }
        console.log(`LUNDAIL_LAWS ${JSON.stringify({ want: parsed.want, bought: short, laws: bank[LAW] ?? 0, runes: runes.map((r) => ({ id: r.id, short: r.short, banked: bank[r.id] ?? 0 })) })}`);
        await q.end(true, `lundail-laws laws=${bank[LAW] ?? 0}`);
    } catch (e) { await q.fail(String(e)); }
}

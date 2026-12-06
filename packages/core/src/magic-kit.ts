// Leaf strike-spell kit selector with zero runtime imports so quest scripts do not eagerly load gather execution.
export type MagicKitItem = { id: number; count: number };
export type MagicKit = { staff?: number; component: string; level: number; maxhit: number; runes: Record<number, number> };

export const SPELLS = [
    { component: 'magic:wind_strike', level: 1, runes: { 558: 1, 556: 1 }, maxhit: 2 },
    { component: 'magic:water_strike', level: 5, runes: { 558: 1, 555: 1, 556: 1 }, maxhit: 4 },
    { component: 'magic:earth_strike', level: 9, runes: { 558: 1, 557: 2, 556: 1 }, maxhit: 6 },
    { component: 'magic:fire_strike', level: 13, runes: { 558: 1, 554: 3, 556: 2 }, maxhit: 8 },
] as const;

export const STAFF_RUNE: Record<number, number> = {
    1381: 556,
    1397: 556,
    1383: 555,
    1395: 555,
    1385: 557,
    1399: 557,
    1387: 554,
    1393: 554,
};

export const CASTS_MIN = 6;

const STAFF_IDS = Object.keys(STAFF_RUNE).map(Number);
const REVERSED_SPELLS = [...SPELLS].reverse().map(sp => ({
    ...sp,
    runeEntries: Object.entries(sp.runes).map(([id, n]) => [Number(id), n] as const),
}));

function countOwned(owned: readonly MagicKitItem[]): Map<number, number> {
    const counts = new Map<number, number>();
    for (let i = 0; i < owned.length; i++) {
        const item = owned[i]!;
        counts.set(item.id, (counts.get(item.id) ?? 0) + item.count);
    }
    return counts;
}

// The strongest strike the Magic level allows whose runes, less the one a staff owned covers, are owned for `casts`
// casts (or sold by a shop when `sold` returns true).
export function magicKit(owned: readonly MagicKitItem[], magic: number, casts = CASTS_MIN, sold: (id: number) => boolean = () => false): MagicKit | null {
    const counts = countOwned(owned);
    const have = (id: number) => counts.get(id) ?? 0;
    const staffs: (number | undefined)[] = [];
    for (let i = 0; i < STAFF_IDS.length; i++) {
        const id = STAFF_IDS[i]!;
        if (have(id) >= 1) staffs.push(id);
    }
    staffs.push(undefined);
    for (let si = 0; si < REVERSED_SPELLS.length; si++) {
        const sp = REVERSED_SPELLS[si]!;
        if (sp.level > magic) continue;
        for (let st = 0; st < staffs.length; st++) {
            const staff = staffs[st];
            const covered = staff === undefined ? undefined : STAFF_RUNE[staff];
            let ok = true;
            for (let ri = 0; ri < sp.runeEntries.length; ri++) {
                const [id, n] = sp.runeEntries[ri]!;
                if (id === covered) continue;
                if (have(id) < n * casts && !sold(id)) { ok = false; break; }
            }
            if (!ok) continue;
            const runes: Record<number, number> = {};
            for (let ri = 0; ri < sp.runeEntries.length; ri++) {
                const [id, n] = sp.runeEntries[ri]!;
                if (id !== covered) runes[id] = n;
            }
            return { staff, component: sp.component, level: sp.level, maxhit: sp.maxhit, runes };
        }
    }
    return null;
}

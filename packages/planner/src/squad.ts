// Use per hour and item ids of the gang squad (the PK army's hunting party). The missions of Fleet Brain
// (packages/brain/src/missions.ts) own what each member needs, and scripts/squad-ready.ts checks what a member holds.
// The estimates of the pilots for each squad hour are in research/gang-hunt-ops.md.
import { itemsByDebugname, loadItems } from '../../knowledge/src/runtime-catalog';

// Benchmark use of one tribrid with the kit tribrid-bis-zerk-tele-karam2.
export const SQUAD_WAVE_BC = {
    hourlyPerTribrid: {
        shark: 30,
        'cooked karambwan': 5,
        'rune arrow(p)': 160,
        'earth rune': 78,
        'water rune': 78,
        'nature rune': 62,
        'law rune': 4,
        'air rune': 16,
        'prayer potion(4)': 0.5,
        'super attack(4)': 1.5,
        'super strength(4)': 1.5,
        'super defence(4)': 1.5,
        'ranging potion(4)': 1.5,
        'superantipoison(4)': 1,
    } as Readonly<Record<string, number>>,
} as const;

let itemIdsByName: ReadonlyMap<string, number> | undefined;
/** Canonical rev-289 item ID for a squad supply/gear key (matches debugname first, then exact lowercased item name). */
export function squadItemId(key: string): number | undefined {
    const byDebugname = itemsByDebugname().get(key)?.id;
    if (byDebugname !== undefined) return byDebugname;
    if (!itemIdsByName) {
        const byName = new Map<string, number>();
        for (const it of loadItems()) {
            const lower = it.name.toLowerCase();
            if (!byName.has(lower)) byName.set(lower, it.id);
        }
        itemIdsByName = byName;
    }
    return itemIdsByName.get(key.toLowerCase());
}

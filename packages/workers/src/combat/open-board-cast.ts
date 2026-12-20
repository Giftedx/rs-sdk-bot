// The spell of a fight that trains the open Magic board (packages/core/src/open-board-style.ts openBoardFocus): the
// strongest fire spell the pack casts now (Fire Bolt and up, quest/fire-spells.ts), else the strongest strike spell with
// runes for CASTS_MIN casts (core/src/magic-kit.ts). Zero heavy imports, so quest scripts can load it.
import { countById } from '../../../core/src/inventory-count';
import { CASTS_MIN, magicKit } from '../../../core/src/magic-kit';
import { FIRE_SPELLS, FIRE_STAVES } from '../quest/fire-spells';

export type OpenBoardCast = { component: string; staff?: number };

const AIR_RUNE = 556, FIRE_RUNE = 554;

// Require a whole fire cast (runesrequired). A quest can forbid a weapon swap or a strike fallback.
export function fireCastKit(magic: number, pack: readonly { id: number; count: number }[], worn: readonly number[], allowEquip: boolean): OpenBoardCast | undefined {
    const count = (id: number) => countById(pack, id);
    const wornFire = worn.some(id => FIRE_STAVES.includes(id));
    const packFire = allowEquip ? FIRE_STAVES.find(id => count(id) > 0) : undefined;
    for (const s of FIRE_SPELLS) {
        if (magic < s.level || count(s.rune) < 1 || count(AIR_RUNE) < s.air) continue;
        if (wornFire || count(FIRE_RUNE) >= s.fire) return { component: s.comp };
        if (packFire !== undefined) return { component: s.comp, staff: packFire };
    }
    return undefined;
}

export function openBoardCast(magic: number, pack: readonly { id: number; count: number }[], worn: readonly number[]): OpenBoardCast | undefined {
    const fire = fireCastKit(magic, pack, worn, true);
    if (fire) return fire;
    const kit = magicKit([...pack, ...worn.map(id => ({ id, count: 1 }))], magic, CASTS_MIN);
    if (!kit) return undefined;
    return kit.staff === undefined || worn.includes(kit.staff) ? { component: kit.component } : { component: kit.component, staff: kit.staff };
}

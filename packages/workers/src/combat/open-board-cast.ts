// The spell of a fight that trains the open Magic board (packages/core/src/open-board-style.ts openBoardFocus): the
// strongest fire spell the pack casts now (Fire Bolt and up, quest/fire-spells.ts), else the strongest strike spell with
// runes for CASTS_MIN casts (core/src/magic-kit.ts). Zero heavy imports, so quest scripts can load it.
import { countById } from '../../../core/src/inventory-count';
import { CASTS_MIN, magicKit } from '../../../core/src/magic-kit';
import { FIRE_SPELLS, FIRE_STAVES } from '../quest/fire-spells';

export type OpenBoardCast = { component: string; staff?: number };

const AIR_RUNE = 556, FIRE_RUNE = 554;

// The cast, and the staff to wield for it when the pack holds a fire staff and too few fire runes for one cast;
// undefined when the pack casts no combat spell. A fire spell is picked only when the pack holds the runes of one
// whole cast (runesrequired) after the fire staff, so a pack with too few runes falls to a strike or to the weapon.
export function openBoardCast(magic: number, pack: readonly { id: number; count: number }[], worn: readonly number[]): OpenBoardCast | undefined {
    const count = (id: number) => countById(pack, id);
    const wornFire = worn.some(id => FIRE_STAVES.includes(id));
    const packFire = FIRE_STAVES.find(id => count(id) > 0);
    for (const s of FIRE_SPELLS) {
        if (magic < s.level || count(s.rune) < 1 || count(AIR_RUNE) < s.air) continue;
        if (wornFire || count(FIRE_RUNE) >= s.fire) return { component: s.comp };
        if (packFire !== undefined) return { component: s.comp, staff: packFire };
    }
    const kit = magicKit([...pack, ...worn.map(id => ({ id, count: 1 }))], magic, CASTS_MIN);
    if (!kit) return undefined;
    return kit.staff === undefined || worn.includes(kit.staff) ? { component: kit.component } : { component: kit.component, staff: kit.staff };
}

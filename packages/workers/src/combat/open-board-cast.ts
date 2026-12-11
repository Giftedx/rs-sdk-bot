// The spell of a fight that trains the open Magic board (packages/core/src/open-board-style.ts openBoardFocus): the
// strongest fire spell the pack casts (Fire Bolt and up, quest/fire-spells.ts), else the strongest strike spell with
// runes for CASTS_MIN casts (core/src/magic-kit.ts). Zero heavy imports, so quest scripts can load it.
import { CASTS_MIN, magicKit } from '../../../core/src/magic-kit';
import { FIRE_STAVES, fireCast } from '../quest/fire-spells';

export type OpenBoardCast = { component: string; staff?: number };

// The cast, and the staff to wield for it when the pack holds the staff and not the rune it stands in for; undefined
// when the pack casts no combat spell.
export function openBoardCast(magic: number, pack: readonly { id: number; count: number }[], worn: readonly number[]): OpenBoardCast | undefined {
    const has = (id: number) => pack.some(i => i.id === id && i.count > 0);
    const wornFire = worn.some(id => FIRE_STAVES.includes(id));
    const packFire = FIRE_STAVES.find(has);
    const fire = fireCast(magic, has, packFire !== undefined ? [...worn, packFire] : worn);
    if (fire) return wornFire || has(554) || packFire === undefined ? { component: fire } : { component: fire, staff: packFire };
    const kit = magicKit([...pack, ...worn.map(id => ({ id, count: 1 }))], magic, CASTS_MIN);
    if (!kit) return undefined;
    return kit.staff === undefined || worn.includes(kit.staff) ? { component: kit.component } : { component: kit.component, staff: kit.staff };
}

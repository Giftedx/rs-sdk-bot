// An owned elemental staff in place of the runes it stands in for (magic_staff.dbrow, teleport-runes.ts
// elementalStaffRunes). The sweep packs the staff in place of spell runes, keeping any physical quest items. The
// quest script wields the staff before the cast (quest-lib.ts wieldCastStaff). The supply counts (stage-supply.ts,
// bank-needs.ts questSweepCoins, the brain preflight) apply the same reserve.
import type { Gear } from '../../../knowledge/src/gear';
import { canWear, loadGear } from '../../../knowledge/src/gear-query';
import { elementalStaffRunes } from './teleport-runes';

type Rune = readonly [id: number, count: number];

// The quests whose scripts wield an owned elemental staff from the pack for their casts: Horror from the Deep's junior
// and mother spells (quest-horror.ts), Family Crest's four blasts and Chronozon kill (quest-crest.ts).
export const STAFF_CAST_QUESTS: ReadonlySet<string> = new Set(['horror', 'crest']);

// quest_horror.rs2 consumes one rune of each element at the strange wall before the fight.
export const physicalStaffRuneCount = (quest: string, rune: number): number =>
    quest === 'horror' && [554, 555, 556, 557].includes(rune) ? 1 : 0;

let gearById: Map<number, Gear> | undefined;
// Whether the account can wield the staff at these base levels (`level` takes the skill name in title case).
export function staffWieldable(id: number, level: (skill: string) => number): boolean {
    gearById ??= new Map(loadGear().map((g) => [g.id, g]));
    const g = gearById.get(id);
    if (!g) return false;
    return canWear(g, { attack: level('Attack'), magic: level('Magic'), strength: level('Strength'), defence: level('Defence') }, null);
}

// The owned staff that stands in for the most runes of `need`, or undefined when no owned staff stands in for any. A
// tie goes to the staff `worn` holds, then to the lower id. One staff only: the weapon slot holds one.
export function castStaffFor(
    need: ReadonlyMap<number, number>,
    owned: (id: number) => number,
    canWield: (id: number) => boolean = () => true,
    worn: (id: number) => boolean = () => false,
): number | undefined {
    let best: { id: number; runes: number; worn: boolean } | undefined;
    for (const [id, runes] of elementalStaffRunes()) {
        if (owned(id) <= 0 || !canWield(id)) continue;
        const n = runes.reduce((sum, r) => sum + (need.get(r) ?? 0), 0);
        if (n <= 0) continue;
        const w = worn(id);
        if (!best || n > best.runes || (n === best.runes && w && !best.worn) || (n === best.runes && w === best.worn && id < best.id)) {
            best = { id, runes: n, worn: w };
        }
    }
    return best?.id;
}

// The rune ids of `need` that an owned staff stands in for, for a quest in STAFF_CAST_QUESTS; empty for another quest.
export function staffMetRunes(
    quest: string,
    need: ReadonlyMap<number, number>,
    owned: (id: number) => number,
    canWield: (id: number) => boolean = () => true,
): ReadonlySet<number> {
    if (!STAFF_CAST_QUESTS.has(quest)) return new Set();
    const staff = castStaffFor(need, owned, canWield);
    return new Set(staff === undefined ? [] : (elementalStaffRunes().get(staff) ?? []).filter((r) => need.has(r)));
}

// The sweep's pack need with an owned staff in place of its spell runes. Physical runes remain in the pack and the
// staff comes from the bank (count 1) when it is not worn. Unchanged for a quest outside STAFF_CAST_QUESTS or with no
// owned staff that stands in for a rune of the need.
export function withCastStaff(
    quest: string,
    base: ReadonlyMap<number, number>,
    owned: (id: number) => number,
    worn: (id: number) => boolean,
    canWield: (id: number) => boolean = () => true,
): { need: Map<number, number>; staff?: number; runes: number[] } {
    const out = new Map(base);
    if (!STAFF_CAST_QUESTS.has(quest)) return { need: out, runes: [] };
    const staff = castStaffFor(base, owned, canWield, worn);
    if (staff === undefined) return { need: out, runes: [] };
    const runes = (elementalStaffRunes().get(staff) ?? []).filter((r) => out.has(r));
    for (const r of runes) {
        const reserve = physicalStaffRuneCount(quest, r);
        if (reserve) out.set(r, reserve);
        else out.delete(r);
    }
    if (!worn(staff)) out.set(staff, Math.max(1, out.get(staff) ?? 0));
    return { need: out, staff, runes };
}

// The rune ids that the worn items stand in for.
export function wornStaffRunes(worn: readonly number[]): Set<number> {
    const out = new Set<number>();
    for (const id of worn) for (const r of elementalStaffRunes().get(id) ?? []) out.add(r);
    return out;
}

// Whether the pack and a staff cast a spell of `runes`: each rune is in the pack at its count, or the worn staff or a
// staff in the pack stands in for it. One staff only: the staff that stands in for the most lacking runes.
export function castsWithStaff(runes: readonly Rune[], count: (id: number) => number, worn: readonly number[], pack: readonly number[]): boolean {
    const lacking = runes.filter(([id, n]) => count(id) < n).map(([id]) => id);
    if (!lacking.length) return true;
    const covered = wornStaffRunes(worn);
    if (lacking.every((id) => covered.has(id))) return true;
    return staffToWield(runes, count, worn, pack) !== undefined;
}

// The staff in the pack to wield before a spell of `runes`, or undefined when the pack and the worn staff cast it
// already, or no staff in the pack stands in for every lacking rune.
export function staffToWield(runes: readonly Rune[], count: (id: number) => number, worn: readonly number[], pack: readonly number[]): number | undefined {
    const lacking = runes.filter(([id, n]) => count(id) < n).map(([id]) => id);
    const covered = wornStaffRunes(worn);
    if (lacking.every((id) => covered.has(id))) return undefined;
    for (const id of pack) {
        const supplies = elementalStaffRunes().get(id);
        if (supplies && lacking.every((r) => supplies.includes(r))) return id;
    }
    return undefined;
}

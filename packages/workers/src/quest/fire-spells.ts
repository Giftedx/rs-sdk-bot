// The fire spells a staff of fire casts (skill_combat/configs/magic/magic_combat_spells.dbrow): level, max hit, the
// one rune besides fire (the staff) and air, and the air and fire runes of one cast (runesrequired). The quest fights
// that cast them (Tree Gnome Village, The Grand Tree, Fight Arena) use the strongest the account can cast from its pack.
export const FIRE_SPELLS = [
    { comp: 'magic:fire_wave', level: 75, maxhit: 20, rune: 565, air: 5, fire: 7 },
    { comp: 'magic:fire_blast', level: 59, maxhit: 16, rune: 560, air: 4, fire: 5 },
    { comp: 'magic:fire_bolt', level: 35, maxhit: 12, rune: 562, air: 3, fire: 4 },
] as const;

export const fireSpell = (magic: number, has: (id: number) => boolean): string =>
    FIRE_SPELLS.find(s => magic >= s.level && has(s.rune))?.comp ?? 'magic:fire_bolt';

const AIR_RUNE = 556, FIRE_RUNE = 554;
// Staves that give fire runes (packages/workers/src/combat/gear.ts ELEMENTAL_STAFF_RUNES): staff of fire, fire
// battlestaff, mystic fire staff, lava battlestaff and mystic lava staff.
export const FIRE_STAVES: readonly number[] = [1387, 1393, 1401, 3053, 3054];
// The fire spell that the pack casts now, or undefined: the strongest one the Magic level allows whose cast rune and
// air runes the pack holds, with fire runes in the pack or a fire staff worn. The fight scripts hit in melee when there
// is none, so a melee account that kept stray cast runes but wears a sword still hits in melee.
export const fireCast = (magic: number, has: (id: number) => boolean, worn: readonly number[]): string | undefined =>
    has(AIR_RUNE) && (has(FIRE_RUNE) || worn.some(id => FIRE_STAVES.includes(id)))
        ? FIRE_SPELLS.find(s => magic >= s.level && has(s.rune))?.comp
        : undefined;

// A fire quest's fights in melee: an account that cannot cast Fire Bolt, or whose Strength is at least its Magic level.
// The pack then holds no cast runes, and the account wears its best melee weapon. Other bot farms empty the rune shops
// (.practice/live/shop-shelves/), so a strict account has no chaos, death or blood runes. At the strict Ironman state
// (Waterfall's Attack and Strength 83, Imp Catcher's Magic 44) the three fights are melee.
export const fireMelee = (strength: number, magic: number): boolean =>
    magic < FIRE_SPELLS[FIRE_SPELLS.length - 1]!.level || strength >= magic;

// A pack without the cast runes of every fire spell, for a melee fight.
export function withoutFireRunes(pack: ReadonlyMap<number, number>): Map<number, number> {
    const out = new Map(pack);
    for (const s of FIRE_SPELLS) out.delete(s.rune);
    return out;
}

// The rune of the strongest fire spell a Magic level allows.
export const fireRune = (magic: number): number => FIRE_SPELLS.find(s => magic >= s.level)?.rune ?? 562;

// A pack's cast runes for a fire spell above the account's Magic level, moved to the strongest spell it can cast
// (Fight Arena packs 60 blood runes for Fire Wave, Magic 75; at Magic 59-74 they become death runes, below that chaos).
export function fireRunesFor(pack: ReadonlyMap<number, number>, magic: number): Map<number, number> {
    const out = new Map(pack);
    const allowed = fireRune(magic);
    for (const s of FIRE_SPELLS) {
        const n = out.get(s.rune);
        if (n === undefined || magic >= s.level) continue;
        out.delete(s.rune);
        out.set(allowed, (out.get(allowed) ?? 0) + n);
    }
    return out;
}

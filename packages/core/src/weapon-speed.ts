// The attack interval of the worn weapon in ticks (rev 289). The tick ledger (ledger.ts) reads it to tell a fight's
// weapon cooldown from a tick where the weapon was ready and did not swing; the combat workers time their inputs by it.

/**
 * Infers attack interval in ticks for rev-289 weapons.
 */
export function inferWeaponSpeedTicks(weaponId?: number, weaponName?: string, styleIndex?: number): number {
    const name = weaponName ?? '';
    const rapid = styleIndex === 1;
    // Darts and throwing knives: 3 ticks base, 2 ticks on rapid.
    if (
        (weaponId !== undefined && ((weaponId >= 806 && weaponId <= 811) || (weaponId >= 863 && weaponId <= 869))) ||
        /\b(dart|knife|knives)\b/i.test(name)
    ) {
        return rapid ? 2 : 3;
    }
    // Shortbows & composite bows: 4 ticks base, 3 ticks on rapid.
    if (
        (weaponId !== undefined && [841, 843, 849, 853, 857, 861].includes(weaponId)) ||
        /shortbow|comp bow/i.test(name)
    ) {
        return rapid ? 3 : 4;
    }
    // Longbows, ogre bow, crossbows: 6 ticks base, 5 ticks on rapid.
    if (
        (weaponId !== undefined && [837, 839, 845, 847, 851, 855, 859, 2883].includes(weaponId)) ||
        /longbow|ogre bow|crossbow/i.test(name)
    ) {
        return rapid ? 5 : 6;
    }
    // 2h swords & halberds: 7 ticks.
    if (/2h|two-handed|halberd/i.test(name)) return 7;
    // Battleaxes, warhammers, spears: 6 ticks.
    if (/battleaxe|warhammer|spear/i.test(name)) return 6;
    // Longswords, maces, staves, axes: 5 ticks.
    if (/longsword|mace|staff|axe/i.test(name)) return 5;
    // Scimitars, swords, daggers, whip, claws, unarmed: 4 ticks.
    return 4;
}

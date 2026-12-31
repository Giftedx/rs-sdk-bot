// The builds of the duel mode, and which one answers the armour that the rival wears. Robes have no Ranged defence,
// dragonhide has little against crush, and plate has less than none against magic, so each armour has a build that beats it.
// Each build is a kit (packages/core/src/pk-kits/kits-tribrid.ts) with the fight options that go on top of scripts/pk-champion.json.
import { itemId } from '../../../core/src/pk-kits/model';
import { kitItems, kitOf, kitSwitches } from '../../../core/src/pk-kits/kits';
import { objPack, wearForms } from '../../../core/src/obj-pack';
import { SPELLS, type FightOptions } from '../../../core/src/pk-types';
import { gearBonus } from './fight';

export type DuelBuild = { name: string; kit: string; options: Partial<FightOptions> };
/** The overhead follows the rival's main weapon, so a weapon shown for one tick does not pull it away. */
export const DUEL_PRAY = { mainStyle: 10, mainShare: 0.6 } as const;
const longbow = { specReserve: 0, spec: { kit: [itemId('magic_longbow')], bar: 'combat_bow:specbar', cost: 350, below: 1, style: 'ranged' as const } };
const build = (name: string, kit: string, options: Partial<FightOptions> = {}): DuelBuild => ({ name, kit, options: { ...DUEL_PRAY, ...options } });
export const DUEL_BUILDS: readonly DuelBuild[] = [
    build('ice', 'duel-ice-recoil', { rotation: ['magic'], damageSpell: SPELLS.iceBarrage }),
    // The rune kiteshield and the rune helm do as well here as the dragon square shield and Torag's helm (research/pvp-fight-loop.md, 108).
    build('sara', 'duel-sara-kite', { rotation: ['magic'], damageSpell: SPELLS.saradominStrike, charge: true }),
    build('bow', 'duel-hide-bow-rune', { rotation: ['ranged'], ...longbow }),
    build('verac', 'duel-verac-longbow', { rotation: ['melee'], ...longbow, spec: { ...longbow.spec, below: 0.65 } }),
    build('whip', 'duel-plate-food'),
];

export type DuelArmour = 'robes' | 'hide' | 'set' | 'plate';
/** What the rival's body armour is weak to. Null when it wears no body and no legs that the gear data knows. */
export function armourOf(worn: readonly (number | undefined)[]): DuelArmour | null {
    const names = objPack(), known = worn.filter((id): id is number => id !== undefined && id >= 0 && names.has(id));
    const armour = known.filter(id => ['magicDefence', 'rangeDefence', 'slashDefence'].some(k => gearBonus(id, k) !== 0));
    if (!armour.length) return null;
    if (known.some(id => /^barrows_verac_weapon/.test(names.get(id)!))) return 'set';
    const sum = (key: string) => armour.reduce((n, id) => n + gearBonus(wearForms(id)[0]!, key), 0);
    if (sum('magicDefence') <= 20) return 'plate';
    return sum('rangeDefence') >= 70 ? 'hide' : 'robes';
}
/** The builds against each armour, the best first (practice fights, 48 for each pair of builds). */
export const DUEL_ANSWERS: Readonly<Record<DuelArmour, readonly string[]>> = {
    robes: ['bow', 'ice', 'sara', 'verac', 'whip'],
    hide: ['verac', 'whip', 'bow', 'ice', 'sara'],
    set: ['ice', 'sara', 'verac', 'whip', 'bow'],
    plate: ['verac', 'sara', 'ice', 'whip', 'bow'],
};
/** With no view of the rival: the build with the best result over all four armours. */
export const DUEL_OPENER: readonly string[] = ['ice', 'verac', 'sara', 'whip', 'bow'];

/** The share of a stack of runes or arrows that is enough for one duel. */
export const STACK_LOW = 0.5;
const CAPE_SLOT = 1;
/** True when the account has every piece of the build's gear, the runes and arrows for a duel, and the spellbook that it casts from. */
export function canBring(b: DuelBuild, held: ReadonlyMap<number, number>, ancient: boolean): boolean {
    if (b.options.damageSpell !== undefined && (kitOf(b.kit).varps?.[439] === 1) !== ancient) return false;
    const { equipment, inventory } = kitItems(b.kit);
    if ([...equipment, ...inventory].some(i => i.count > 10 && (held.get(i.id) ?? 0) < i.count * STACK_LOW)) return false;
    // The god cape helps a spell only, and a rotation without a style never holds that style's weapons.
    const worn = equipment.filter(e => e.slot !== CAPE_SLOT || b.options.damageSpell !== undefined);
    const switches = Object.entries(kitSwitches(b.kit)).filter(([style]) => (b.options.rotation as readonly string[] | undefined)?.includes(style) ?? true);
    const gear = [...worn.map(e => e.id), ...switches.flatMap(([, ids]) => ids), ...(b.options.spec?.kit ?? [])];
    return gear.every(id => wearForms(id).some(form => held.has(form)));
}
/** The best build against `armour` that the account can bring, or null. */
export function chooseBuild(armour: DuelArmour | null, held: ReadonlyMap<number, number>, ancient: boolean): DuelBuild | null {
    for (const name of armour ? DUEL_ANSWERS[armour] : DUEL_OPENER) {
        const b = DUEL_BUILDS.find(x => x.name === name);
        if (b && canBring(b, held, ancient)) return b;
    }
    return null;
}

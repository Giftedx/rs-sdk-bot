// Army tribrid, snare, dragon, and Wave B/C BiS matrix kit definitions.
import { SPELLS } from '../pk-types';
import { GOD_LOADOUTS } from './god-specs';
import { BOOSTS, FREEZE, ICE, itemId, PRAYER_POTS, RUNE, WAVE, type KitSpec } from './model';

const FULL_BOOSTS = [...BOOSTS, '4dose2defense', '4dose2antipoison'];
const KARAM5 = Array.from({ length: 5 }, () => 'tbwt_cooked_karambwan');
const KARAM4 = KARAM5.slice(0, 4);
const ACC = { hat: 'viking_helmet_crush', cape: 'cape_of_legends', amulet: 'amulet_of_glory_4', hands: 'black_dragon_vambraces', feet: 'death_climbingboots', ring: 'ring_of_recoil', weapon: 'dragon_dagger_p', ammo: ['rune_arrow_p', 300] as [string, number] } as const;
const TANK = { ...ACC, torso: 'dragon_chainbody', legs: 'dragon_platelegs', shield: 'dragon_sq_shield' } as const;
const COMBO_PACK = ['magic_shortbow', ...FREEZE, ...PRAYER_POTS, ...FULL_BOOSTS, ...KARAM5];
const SHARK_PACK = ['magic_shortbow', ...FREEZE, ...PRAYER_POTS, ...FULL_BOOSTS];
const SW_DRG = { ranged: ['magic_shortbow'], melee: ['dragon_dagger_p', 'dragon_sq_shield'] };
const BIS_VARPS = { 314: 80 };
const BIS_HYBRID: KitSpec = { worn: { ...TANK, legs: 'black_dragonhide_chaps' }, carried: COMBO_PACK, food: 11, switches: SW_DRG, options: { rotation: ['ranged', 'melee'], comboFood: true }, varps: BIS_VARPS };
const godKit = (god: 'saradomin' | 'guthix', spell: number, varp: number): KitSpec => ({
    worn: { ...ACC, torso: 'black_dragonhide_body', legs: 'black_dragonhide_chaps', cape: `${god}_cape`, shield: 'dragon_sq_shield' },
    carried: ['magic_shortbow', `${god}_staff`, ...FREEZE, ...WAVE, ['firerune', 500], ...PRAYER_POTS, ...FULL_BOOSTS, ...KARAM4],
    food: 8,
    switches: { magic: [`${god}_staff`], ranged: ['magic_shortbow'], melee: ['dragon_dagger_p', 'dragon_sq_shield'] },
    options: { rotation: ['magic', 'ranged', 'melee'], damageSpell: spell, charge: true, castArmour: 'strip', comboFood: true },
    varps: { ...BIS_VARPS, 267: 8, [varp]: 99 },
});

// The late gear on the armour of tribrid-dragon-sara-sharks, one weapon changed in each kit, so a spar against that kit
// prices the weapon alone.
const LATE = { ...RUNE, hat: 'dragon_med_helm', torso: 'dragon_chainbody', legs: 'dragon_platelegs', cape: 'saradomin_cape', weapon: 'dragon_dagger_p', shield: 'dragon_sq_shield', ammo: ['rune_arrow', 300] as [string, number] } as const;
const late = (melee: string, ranged: string, more: Partial<KitSpec> = {}): KitSpec => ({
    worn: { ...LATE, weapon: melee }, carried: [ranged, ...FREEZE, ...PRAYER_POTS], food: 21,
    switches: { ranged: [ranged], melee: [melee, 'dragon_sq_shield'] }, options: { rotation: ['ranged', 'melee'] }, ...more,
});
const { feet: _feet, ...LATE_NO_BOOTS } = LATE;
const WHIP_SPEC = { kit: [itemId('dragon_dagger_p'), itemId('dragon_sq_shield')], bar: 'combat_stabsword:specbar', cost: 250, below: 0.65, style: 'melee' } as const;
const lateIce = (iceFreeze: 'blitz' | 'barrage') => late('abyssal_whip', 'magic_shortbow', { carried: ['magic_shortbow', 'dragon_dagger_p', ...ICE, ...PRAYER_POTS], food: 20,
    options: { rotation: ['ranged', 'melee'], spec: { ...WHIP_SPEC, kit: [...WHIP_SPEC.kit] }, iceFreeze }, varps: { 439: 1 } });

const whipDagger = (more: Partial<KitSpec> = {}): KitSpec => late('abyssal_whip', 'magic_shortbow', { carried: ['magic_shortbow', 'dragon_dagger_p', ...FREEZE, ...PRAYER_POTS], food: 20,
    options: { rotation: ['ranged', 'melee'], spec: { ...WHIP_SPEC, kit: [...WHIP_SPEC.kit] } }, ...more });

// The Duel Arena kits: the best worn item of each slot (bun tools/gear.ts best), the whip with the dagger for the special,
// manta rays (heal 22), and a staff that is shown and not cast with. The boost potions are not in the pack: a duel keeps
// a boost, so the duel mode drinks them at the bank chest (packages/workers/src/pvp/duel.ts) and the slots hold food.
// A ring of recoil hits back in a duel as it does in the Wilderness.
const DUEL = { hat: 'barrows_torag_head', torso: 'barrows_torag_body', legs: 'barrows_torag_legs', cape: 'saradomin_cape', amulet: 'amulet_of_glory_4', feet: 'rune_armoured_boots', ring: 'ring_of_recoil', weapon: 'abyssal_whip', shield: 'dragon_sq_shield', ammo: ['rune_arrow', 300] as [string, number] } as const;
const duel = (worn: Partial<KitSpec['worn']> = {}, staff = true, pots: string[] = []): KitSpec => {
    const all = { ...DUEL, ...worn };
    return { worn: all, carried: [...(staff ? ['mystic_fire_staff'] : []), 'magic_shortbow', 'dragon_dagger_p', ...FREEZE, ...PRAYER_POTS, ...pots], food: (staff ? 19 : 20) - pots.length, foodItem: 'mantaray',
        switches: { ...(staff ? { magic: ['mystic_fire_staff'] } : {}), ranged: ['magic_shortbow'], melee: ['abyssal_whip', all.shield] },
        options: { rotation: ['ranged', 'melee'], spec: { ...WHIP_SPEC, kit: [itemId('dragon_dagger_p'), itemId(all.shield)] } } };
};

// A whole Barrows set with its own two-handed weapon, so no shield: the set effect needs all four pieces (barrows_gear_sets.rs2).
const duelSet = (brother: 'verac' | 'guthan' | 'dharok', carried: string[] = [], more: KitSpec['options'] = {}, { freeze = true, potions = 2, spec = true, worn: other = {} }: { freeze?: boolean; potions?: number; spec?: boolean; worn?: Partial<KitSpec['worn']> } = {}): KitSpec => {
    const { shield: _shield, ...worn } = DUEL, weapon = `barrows_${brother}_weapon`;
    const pack = ['magic_shortbow', ...(spec ? ['dragon_dagger_p'] : []), ...(freeze ? FREEZE : []), ...PRAYER_POTS.slice(0, potions), ...carried];
    return { worn: { ...worn, ...other, hat: `barrows_${brother}_head`, torso: `barrows_${brother}_body`, legs: `barrows_${brother}_legs`, weapon },
        carried: pack, food: 27 - pack.length, foodItem: 'mantaray',
        switches: { ranged: ['magic_shortbow'], melee: [weapon] }, options: { rotation: ['ranged', 'melee'], ...(spec ? { spec: { ...WHIP_SPEC, kit: [itemId('dragon_dagger_p')] } } : {}), ...more } };
};
const BLOOD: [string, number][] = [['deathrune', 800], ['bloodrune', 800], ['soulrune', 200]];
// Ahrim's whole set with a barrage each turn: plate has negative Magic defence, and the set takes 5 Strength off at 1 hit in 4.
const ICE_ALL: [string, number][] = [['deathrune', 800], ['bloodrune', 400], ['waterrune', 1200]];
const duelMage = (damageSpell: number, runes: [string, number][], other: Partial<KitSpec['worn']> = {}, more: string[] = []): KitSpec => {
    const { shield: _shield, ...worn } = DUEL, weapon = other.weapon ?? 'barrows_ahrim_weapon';
    return { worn: { ...worn, hat: 'barrows_ahrim_head', torso: 'barrows_ahrim_body', legs: 'barrows_ahrim_legs', weapon, ...other },
        carried: ['magic_shortbow', 'dragon_dagger_p', ...runes, ...PRAYER_POTS, ...more], food: 20 - more.length, foodItem: 'mantaray',
        switches: { magic: [weapon, ...(other.shield ? [other.shield] : [])], ranged: ['magic_shortbow'], melee: ['dragon_dagger_p'] },
        options: { rotation: ['magic'], damageSpell, castArmour: 'keep', spec: { ...WHIP_SPEC, kit: [itemId('dragon_dagger_p')] } }, varps: { 439: 1 } };
};
const duelStrike = (robes: Partial<KitSpec['worn']>): KitSpec => {
    const mage = duelMage(SPELLS.saradominStrike, [['bloodrune', 400], ['airrune', 800], ['firerune', 500]], { weapon: 'saradomin_staff', shield: 'dragon_sq_shield', ...robes });
    return { ...mage, options: { ...mage.options, charge: true }, varps: { 267: 8, [GOD_LOADOUTS.saradomin.castVarp]: 99 } };
};
const duelBow = (hide: Partial<KitSpec['worn']>): KitSpec => {
    const { shield: _shield, ...worn } = DUEL;
    return { worn: { ...worn, torso: 'black_dragonhide_body', legs: 'black_dragonhide_chaps', hands: 'black_dragon_vambraces', weapon: 'magic_shortbow', ammo: ['rune_arrow', 1000], ...hide },
        carried: ['magic_longbow', 'dragon_dagger_p', ...PRAYER_POTS], food: 23, foodItem: 'mantaray',
        switches: { ranged: ['magic_shortbow', 'magic_longbow'], melee: ['dragon_dagger_p'] }, options: { rotation: ['ranged'], spec: { ...WHIP_SPEC, kit: [itemId('dragon_dagger_p')] } } };
};
// The robe build of the late game: Ancient Magicks with the staff, the bow and the whip.
const duelRobes = (damageSpell: number, worn: Partial<KitSpec['worn']> = {}): KitSpec => ({
    worn: { ...DUEL, hat: 'barrows_ahrim_head', torso: 'barrows_ahrim_body', legs: 'barrows_ahrim_legs', ...worn },
    carried: ['staff_of_zaros', 'magic_shortbow', 'dragon_dagger_p', ...ICE, ...PRAYER_POTS], food: 19, foodItem: 'mantaray',
    switches: { magic: ['staff_of_zaros'], ranged: ['magic_shortbow'], melee: ['abyssal_whip', 'dragon_sq_shield'] },
    options: { rotation: ['magic', 'ranged', 'melee'], damageSpell, iceFreeze: 'barrage', castArmour: 'keep', spec: { ...WHIP_SPEC, kit: [...WHIP_SPEC.kit] } }, varps: { 439: 1 },
});

export const TRIBRID_KITS: Readonly<Record<string, KitSpec>> = {
    // The army's kit: rune armour, dragon dagger, magic shortbow, Fire Wave.
    tribrid: { worn: { ...RUNE, weapon: 'dragon_dagger_p', shield: 'rune_kiteshield', ammo: ['rune_arrow', 300] },
        carried: ['mystic_fire_staff', 'magic_shortbow', ...WAVE, ...FREEZE, ...PRAYER_POTS], food: 18,
        switches: { magic: ['mystic_fire_staff'], ranged: ['magic_shortbow'], melee: ['dragon_dagger_p', 'rune_kiteshield'] } },
    // The tribrid with a ring: recoil returns 10% of each hit plus 1 and breaks after 40 (pvp_combat.rs2, ring_of_recoil.rs2);
    // the ring of life takes the account out at 10% of its Hitpoints up to level 30 (ring_of_life.rs2).
    'tribrid-recoil': { worn: { ...RUNE, weapon: 'dragon_dagger_p', shield: 'rune_kiteshield', ring: 'ring_of_recoil', ammo: ['rune_arrow', 300] },
        carried: ['mystic_fire_staff', 'magic_shortbow', ...WAVE, ...FREEZE, ...PRAYER_POTS], food: 18,
        switches: { magic: ['mystic_fire_staff'], ranged: ['magic_shortbow'], melee: ['dragon_dagger_p', 'rune_kiteshield'] } },
    'tribrid-life': { worn: { ...RUNE, weapon: 'dragon_dagger_p', shield: 'rune_kiteshield', ring: 'ring_of_life', ammo: ['rune_arrow', 300] },
        carried: ['mystic_fire_staff', 'magic_shortbow', ...WAVE, ...FREEZE, ...PRAYER_POTS], food: 18,
        switches: { magic: ['mystic_fire_staff'], ranged: ['magic_shortbow'], melee: ['dragon_dagger_p', 'rune_kiteshield'] } },
    'tribrid-pots': { worn: { ...RUNE, weapon: 'dragon_dagger_p', shield: 'rune_kiteshield', ammo: ['rune_arrow', 300] },
        carried: ['mystic_fire_staff', 'magic_shortbow', ...WAVE, ...FREEZE, ...PRAYER_POTS, ...BOOSTS], food: 15,
        switches: { magic: ['mystic_fire_staff'], ranged: ['magic_shortbow'], melee: ['dragon_dagger_p', 'rune_kiteshield'] } },
    // More prayer restore for less food: the first side with no prayer points takes full hits.
    'tribrid-pray': { worn: { ...RUNE, weapon: 'dragon_dagger_p', shield: 'rune_kiteshield', ammo: ['rune_arrow', 300] },
        carried: ['mystic_fire_staff', 'magic_shortbow', ...WAVE, ...FREEZE, ...PRAYER_POTS, '4doseprayerrestore'], food: 17,
        switches: { magic: ['mystic_fire_staff'], ranged: ['magic_shortbow'], melee: ['dragon_dagger_p', 'rune_kiteshield'] } },
    'tribrid-pray4': { worn: { ...RUNE, weapon: 'dragon_dagger_p', shield: 'rune_kiteshield', ammo: ['rune_arrow', 300] },
        carried: ['mystic_fire_staff', 'magic_shortbow', ...WAVE, ...FREEZE, ...PRAYER_POTS, ...PRAYER_POTS], food: 16,
        switches: { magic: ['mystic_fire_staff'], ranged: ['magic_shortbow'], melee: ['dragon_dagger_p', 'rune_kiteshield'] } },
    // The tribrid with no helm, body or legs: the bow special rolls against its own ranged defence (scripts/pk.ts
    // bowBurst), and this build has almost none.
    'tribrid-bare': { worn: { cape: 'cape_of_legends', amulet: 'amulet_of_glory_4', feet: 'boots_ranger', weapon: 'dragon_dagger_p', ammo: ['rune_arrow', 300] },
        carried: ['mystic_fire_staff', 'magic_shortbow', ...WAVE, ...FREEZE, ...PRAYER_POTS], food: 18,
        switches: { magic: ['mystic_fire_staff'], ranged: ['magic_shortbow'], melee: ['dragon_dagger_p'] } },
    // The tribrid with cooked karambwans for food.
    'tribrid-kara': { worn: { ...RUNE, weapon: 'dragon_dagger_p', shield: 'rune_kiteshield', ammo: ['rune_arrow', 300] },
        carried: ['mystic_fire_staff', 'magic_shortbow', ...WAVE, ...FREEZE, ...PRAYER_POTS], food: 18, foodItem: 'tbwt_cooked_karambwan',
        switches: { magic: ['mystic_fire_staff'], ranged: ['magic_shortbow'], melee: ['dragon_dagger_p', 'rune_kiteshield'] } },
    // Shark + karambwan same-tick combo-eating kit for high-burst survivability.
    'tribrid-combo': { worn: { ...RUNE, weapon: 'dragon_dagger_p', shield: 'rune_kiteshield', ammo: ['rune_arrow', 300] },
        carried: ['mystic_fire_staff', 'magic_shortbow', ...WAVE, ...FREEZE, ...PRAYER_POTS, ...Array.from({ length: 6 }, () => 'tbwt_cooked_karambwan')], food: 12,
        switches: { magic: ['mystic_fire_staff'], ranged: ['magic_shortbow'], melee: ['dragon_dagger_p', 'rune_kiteshield'] },
        options: { comboFood: true } },
    // Zero-drain 5-tick prayer cycling + 1-tick offensive flicking + fakie switches + freeze step-under + KO combo-eating.
    'tribrid-combo-flick': { worn: { ...RUNE, weapon: 'dragon_dagger_p', shield: 'rune_kiteshield', ammo: ['rune_arrow', 300] },
        carried: ['mystic_fire_staff', 'magic_shortbow', ...WAVE, ...FREEZE, ...PRAYER_POTS, ...Array.from({ length: 6 }, () => 'tbwt_cooked_karambwan')], food: 12,
        switches: { magic: ['mystic_fire_staff'], ranged: ['magic_shortbow'], melee: ['dragon_dagger_p', 'rune_kiteshield'] },
        options: { comboFood: true, zeroDrainFlick: true, offensiveFlick: true, fakieSwitch: true, stepUnderFrozen: true } },
    // Multi-way tribrid carrying both Dragon spear (4-tick stun-lock) and Dragon dagger(p) (burst finisher).
    'tribrid-spear-dds': { worn: { ...RUNE, weapon: 'dragon_dagger_p', shield: 'rune_kiteshield', ammo: ['rune_arrow', 300] },
        carried: ['dragon_spear', 'mystic_fire_staff', 'magic_shortbow', ...WAVE, ...FREEZE, ...PRAYER_POTS], food: 17,
        switches: { magic: ['mystic_fire_staff'], ranged: ['magic_shortbow'], melee: ['dragon_dagger_p', 'rune_kiteshield', 'dragon_spear'] },
        options: { burstOnStun: true } },
    // The tribrid with another special weapon: the mace special is one hit of 150% damage at 125% accuracy against
    // crush defence, the longsword special one hit of 125% damage (pvp/specs/scripts).
    'tribrid-mace': { worn: { ...RUNE, weapon: 'dragon_mace', shield: 'rune_kiteshield', ammo: ['rune_arrow', 300] },
        carried: ['mystic_fire_staff', 'magic_shortbow', ...WAVE, ...FREEZE, ...PRAYER_POTS], food: 18,
        switches: { magic: ['mystic_fire_staff'], ranged: ['magic_shortbow'], melee: ['dragon_mace', 'rune_kiteshield'] } },
    'tribrid-dlong': { worn: { ...RUNE, weapon: 'dragon_longsword', shield: 'rune_kiteshield', ammo: ['rune_arrow', 300] },
        carried: ['mystic_fire_staff', 'magic_shortbow', ...WAVE, ...FREEZE, ...PRAYER_POTS], food: 18,
        switches: { magic: ['mystic_fire_staff'], ranged: ['magic_shortbow'], melee: ['dragon_longsword', 'rune_kiteshield'] } },
    'tribrid-mace-pots': { worn: { ...RUNE, weapon: 'dragon_mace', shield: 'rune_kiteshield', ammo: ['rune_arrow', 300] },
        carried: ['mystic_fire_staff', 'magic_shortbow', ...WAVE, ...FREEZE, ...PRAYER_POTS, ...BOOSTS], food: 15,
        switches: { magic: ['mystic_fire_staff'], ranged: ['magic_shortbow'], melee: ['dragon_mace', 'rune_kiteshield'] } },
    'tribrid-bare-pots': { worn: { cape: 'cape_of_legends', amulet: 'amulet_of_glory_4', feet: 'boots_ranger', weapon: 'dragon_dagger_p', ammo: ['rune_arrow', 300] },
        carried: ['mystic_fire_staff', 'magic_shortbow', ...WAVE, ...FREEZE, ...PRAYER_POTS, ...BOOSTS], food: 15,
        switches: { magic: ['mystic_fire_staff'], ranged: ['magic_shortbow'], melee: ['dragon_dagger_p'] } },
    // Food against tools. A stand-up fight is a food race, and the freeze runes take three pack slots that the base loop
    // does not use: `tribrid-food` carries sharks in their place, `tribrid-lean` the three boost potions, and `hybrid`
    // drops the staff and its runes too.
    // The champion fights with the bow and the dagger (rotation ranged, melee): the staff and the wave runes only switch
    // for a freeze, and a bind spell needs no staff. The bow and bind kit keeps the freeze runes and takes 3 sharks in their 3
    // slots; the staff kit keeps the staff for its magic attack bonus on the freeze roll.
    'tribrid-bowbind': { worn: { ...RUNE, weapon: 'dragon_dagger_p', shield: 'rune_kiteshield', ammo: ['rune_arrow', 300] },
        carried: ['magic_shortbow', ...FREEZE, ...PRAYER_POTS], food: 21,
        switches: { ranged: ['magic_shortbow'], melee: ['dragon_dagger_p', 'rune_kiteshield'] }, options: { rotation: ['ranged', 'melee'] } },
    'tribrid-bowbind-staff': { worn: { ...RUNE, weapon: 'dragon_dagger_p', shield: 'rune_kiteshield', ammo: ['rune_arrow', 300] },
        carried: ['mystic_fire_staff', 'magic_shortbow', ...FREEZE, ...PRAYER_POTS], food: 20,
        switches: { magic: ['mystic_fire_staff'], ranged: ['magic_shortbow'], melee: ['dragon_dagger_p', 'rune_kiteshield'] }, options: { rotation: ['ranged', 'melee'] } },
    'tribrid-food': { worn: { ...RUNE, weapon: 'dragon_dagger_p', shield: 'rune_kiteshield', ammo: ['rune_arrow', 300] },
        carried: ['mystic_fire_staff', 'magic_shortbow', ...WAVE, ...PRAYER_POTS], food: 21,
        switches: { magic: ['mystic_fire_staff'], ranged: ['magic_shortbow'], melee: ['dragon_dagger_p', 'rune_kiteshield'] } },
    // Bow and dagger for the fight and the freeze runes for a target that runs: no staff and no wave runes, so three
    // more sharks than the potion kit.
    'tribrid-snare': { worn: { ...RUNE, weapon: 'dragon_dagger_p', shield: 'rune_kiteshield', ammo: ['rune_arrow', 300] },
        carried: ['magic_shortbow', ...FREEZE, ...PRAYER_POTS, ...BOOSTS], food: 18,
        switches: { ranged: ['magic_shortbow'], melee: ['dragon_dagger_p', 'rune_kiteshield'] }, options: { rotation: ['ranged', 'melee'] } },
    // The snare kit with a Saradomin cape (Mage Arena) in place of the Legends cape: magic attack +10 for each freeze,
    // magic defence +10, the other defences 6 lower. The magic roll of a freeze is (Magic + 9) x (bonus + 64)
    // (player_combat_stat.rs2), and the snare kit casts with the glory's +10 alone once its plate is off.
    'tribrid-snare-sara': { worn: { ...RUNE, cape: 'saradomin_cape', weapon: 'dragon_dagger_p', shield: 'rune_kiteshield', ammo: ['rune_arrow', 300] },
        carried: ['magic_shortbow', ...FREEZE, ...PRAYER_POTS, ...BOOSTS], food: 18,
        switches: { ranged: ['magic_shortbow'], melee: ['dragon_dagger_p', 'rune_kiteshield'] }, options: { rotation: ['ranged', 'melee'] } },
    // The snare kit in black dragonhide (body, chaps, vambraces) in place of the rune platebody and platelegs: ranged
    // attack +47 against -17, magic attack -25 against -51 (the freeze roll), magic defence +78 against -10, stab
    // defence 86 against 133 and ranged defence 86 against 129 (all.obj params). Defence 40 and Ranged 70 to wear.
    'tribrid-snare-dhide': { worn: { ...RUNE, torso: 'black_dragonhide_body', legs: 'black_dragonhide_chaps', hands: 'black_dragon_vambraces', weapon: 'dragon_dagger_p', shield: 'rune_kiteshield', ammo: ['rune_arrow', 300] },
        carried: ['magic_shortbow', ...FREEZE, ...PRAYER_POTS, ...BOOSTS], food: 18,
        switches: { ranged: ['magic_shortbow'], melee: ['dragon_dagger_p', 'rune_kiteshield'] }, options: { rotation: ['ranged', 'melee'] } },
    // The snare kit that changes body and legs with the turn: rune for a melee turn, black dragonhide for a bow turn
    // (ranged attack +64, magic defence +88 against rune), the other pair in the pack, so 2 sharks fewer.
    'tribrid-snare-swap': { worn: { ...RUNE, hands: 'black_dragon_vambraces', weapon: 'dragon_dagger_p', shield: 'rune_kiteshield', ammo: ['rune_arrow', 300] },
        carried: ['magic_shortbow', 'black_dragonhide_body', 'black_dragonhide_chaps', ...FREEZE, ...PRAYER_POTS, ...BOOSTS], food: 16,
        switches: { ranged: ['magic_shortbow', 'black_dragonhide_body', 'black_dragonhide_chaps'], melee: ['dragon_dagger_p', 'rune_kiteshield', 'rune_platebody', 'rune_platelegs'] }, options: { rotation: ['ranged', 'melee'] } },
    // The snare kit in the best armour for each slot of a maxed tribrid (bun scripts/gear.ts best): dragon med helm,
    // dragon chainbody (magic attack -15 against the rune platebody's -30, slash and crush defence higher), dragon
    // platelegs (stab defence 68 against 51), dragon square shield (Legends' Quest) and black dragonhide vambraces
    // (ranged attack +11). Defence 60 and Ranged 70 to wear; no Dragon Slayer.
    'tribrid-dragon': { worn: { ...RUNE, hat: 'dragon_med_helm', torso: 'dragon_chainbody', legs: 'dragon_platelegs', hands: 'black_dragon_vambraces', weapon: 'dragon_dagger_p', shield: 'dragon_sq_shield', ammo: ['rune_arrow', 300] },
        carried: ['magic_shortbow', ...FREEZE, ...PRAYER_POTS, ...BOOSTS], food: 18,
        switches: { ranged: ['magic_shortbow'], melee: ['dragon_dagger_p', 'dragon_sq_shield'] }, options: { rotation: ['ranged', 'melee'] } },
    // The Saradomin-cape kit with a magic longbow for the bow special (pvp_magic_longbow.rs2: no hit roll, +10 Ranged
    // levels, 10 tiles against the shortbow's 7; both 35% energy); the shortbow still shoots each bow turn. One shark fewer.
    'tribrid-snare-sara-mlb': { worn: { ...RUNE, cape: 'saradomin_cape', weapon: 'dragon_dagger_p', shield: 'rune_kiteshield', ammo: ['rune_arrow', 300] },
        carried: ['magic_shortbow', 'magic_longbow', ...FREEZE, ...PRAYER_POTS, ...BOOSTS], food: 17,
        switches: { ranged: ['magic_shortbow', 'magic_longbow'], melee: ['dragon_dagger_p', 'rune_kiteshield'] }, options: { rotation: ['ranged', 'melee'] } },
    // The dragon kit with the Saradomin cape (magic attack +10) and no vambraces (-10): the strip takes off one piece
    // a cast with 18 sharks in the pack, so what stays on decides the freeze roll (finding 72).
    'tribrid-dragon-sara': { worn: { ...RUNE, hat: 'dragon_med_helm', torso: 'dragon_chainbody', legs: 'dragon_platelegs', cape: 'saradomin_cape', weapon: 'dragon_dagger_p', shield: 'dragon_sq_shield', ammo: ['rune_arrow', 300] },
        carried: ['magic_shortbow', ...FREEZE, ...PRAYER_POTS, ...BOOSTS], food: 18,
        switches: { ranged: ['magic_shortbow'], melee: ['dragon_dagger_p', 'dragon_sq_shield'] }, options: { rotation: ['ranged', 'melee'] } },
    // The Saradomin-cape kit with 3 sharks in place of the three boost potions.
    // Monkey Madness is done (varp 365).
    'late-scimitar': late('dragon_scimitar', 'magic_shortbow', { varps: { 365: 9 } }),
    'late-whip': late('abyssal_whip', 'magic_shortbow'),
    // The whip for the turns and the dagger for the special, for one shark less.
    'late-whip-dagger': whipDagger(),
    // The same kit with no boots, and with rune boots: the price of the ranger boots (Ranged +8, Magic -10) in a fight.
    'late-whip-dagger-no-boots': whipDagger({ worn: { ...LATE_NO_BOOTS, weapon: 'abyssal_whip' } }),
    'late-whip-dagger-rune-boots': whipDagger({ worn: { ...LATE, weapon: 'abyssal_whip', feet: 'rune_armoured_boots' } }),
    // The target kit with 20 Tele Blocks (a law, a chaos and a death rune each) for three sharks less.
    'late-whip-dagger-rune-boots-block': whipDagger({ worn: { ...LATE, weapon: 'abyssal_whip', feet: 'rune_armoured_boots' }, food: 17,
        carried: ['magic_shortbow', 'dragon_dagger_p', ...FREEZE, ['lawrune', 20], ['chaosrune', 20], ['deathrune', 20], ...PRAYER_POTS] }),
    // The same kit with an ice spell for the hold: the ancient book is bit 0 of varp 439 (alternate_spells).
    'late-whip-ice-blitz': lateIce('blitz'),
    'late-whip-ice-barrage': lateIce('barrage'),
    'late-karil': late('dragon_dagger_p', 'barrows_karil_weapon', { worn: { ...LATE, ammo: ['barrows_karil_ammo', 300] } }),
    'late-crystal': late('dragon_dagger_p', 'roving_crystal_bow_1000'),
    'tribrid-dragon-sara-sharks': { worn: { ...RUNE, hat: 'dragon_med_helm', torso: 'dragon_chainbody', legs: 'dragon_platelegs', cape: 'saradomin_cape', weapon: 'dragon_dagger_p', shield: 'dragon_sq_shield', ammo: ['rune_arrow', 300] },
        carried: ['magic_shortbow', ...FREEZE, ...PRAYER_POTS], food: 21,
        switches: { ranged: ['magic_shortbow'], melee: ['dragon_dagger_p', 'dragon_sq_shield'] }, options: { rotation: ['ranged', 'melee'] } },
    // The Saradomin-cape and dragon kits with 14 sharks: 5 free slots, so the strip before a freeze takes off up to
    // five penalising pieces in place of one (finding 72).
    'tribrid-snare-sara-f14': { worn: { ...RUNE, cape: 'saradomin_cape', weapon: 'dragon_dagger_p', shield: 'rune_kiteshield', ammo: ['rune_arrow', 300] },
        carried: ['magic_shortbow', ...FREEZE, ...PRAYER_POTS, ...BOOSTS], food: 14,
        switches: { ranged: ['magic_shortbow'], melee: ['dragon_dagger_p', 'rune_kiteshield'] }, options: { rotation: ['ranged', 'melee'] } },
    'tribrid-dragon-f14': { worn: { ...RUNE, hat: 'dragon_med_helm', torso: 'dragon_chainbody', legs: 'dragon_platelegs', hands: 'black_dragon_vambraces', weapon: 'dragon_dagger_p', shield: 'dragon_sq_shield', ammo: ['rune_arrow', 300] },
        carried: ['magic_shortbow', ...FREEZE, ...PRAYER_POTS, ...BOOSTS], food: 14,
        switches: { ranged: ['magic_shortbow'], melee: ['dragon_dagger_p', 'dragon_sq_shield'] }, options: { rotation: ['ranged', 'melee'] } },
    // The dragon kit that wears the Saradomin cape (magic attack +10) for each freeze and the Legends cape (+7 to every
    // defence) for the other turns; the god cape in the pack, so 17 sharks (finding 72).
    'tribrid-dragon-capeswap': { worn: { ...RUNE, hat: 'dragon_med_helm', torso: 'dragon_chainbody', legs: 'dragon_platelegs', hands: 'black_dragon_vambraces', weapon: 'dragon_dagger_p', shield: 'dragon_sq_shield', ammo: ['rune_arrow', 300] },
        carried: ['magic_shortbow', 'saradomin_cape', ...FREEZE, ...PRAYER_POTS, ...BOOSTS], food: 17,
        switches: { ranged: ['magic_shortbow', 'cape_of_legends'], melee: ['dragon_dagger_p', 'dragon_sq_shield', 'cape_of_legends'] }, options: { rotation: ['ranged', 'melee'], freezeWear: ['saradomin_cape'] } },
    // The Saradomin-cape kit with another special weapon in place of the dragon dagger (pvp_dragon_mace.rs2: one hit,
    // damage x1.5, accuracy x1.25, 5 ticks; pvp_dragon_longsword.rs2: one hit, damage x1.25, 5 ticks; both 25%).
    'tribrid-sara-mace': { worn: { ...RUNE, cape: 'saradomin_cape', weapon: 'dragon_mace', shield: 'rune_kiteshield', ammo: ['rune_arrow', 300] },
        carried: ['magic_shortbow', ...FREEZE, ...PRAYER_POTS, ...BOOSTS], food: 18,
        switches: { ranged: ['magic_shortbow'], melee: ['dragon_mace', 'rune_kiteshield'] }, options: { rotation: ['ranged', 'melee'] } },
    'tribrid-sara-dls': { worn: { ...RUNE, cape: 'saradomin_cape', weapon: 'dragon_longsword', shield: 'rune_kiteshield', ammo: ['rune_arrow', 300] },
        carried: ['magic_shortbow', ...FREEZE, ...PRAYER_POTS, ...BOOSTS], food: 18,
        switches: { ranged: ['magic_shortbow'], melee: ['dragon_longsword', 'rune_kiteshield'] }, options: { rotation: ['ranged', 'melee'] } },
    // Rev-289 Achievable BiS matrix kits for Wave B/C optimization sweeps.
    'tribrid-bis-rune': { worn: { ...ACC, torso: 'rune_platebody', legs: 'rune_platelegs', shield: 'rune_kiteshield' }, carried: SHARK_PACK, food: 16, switches: { ranged: ['magic_shortbow'], melee: ['dragon_dagger_p', 'rune_kiteshield'] }, options: { rotation: ['ranged', 'melee'] }, varps: BIS_VARPS },
    'tribrid-bis-dhide': { worn: { ...ACC, torso: 'black_dragonhide_body', legs: 'black_dragonhide_chaps', shield: 'dragon_sq_shield' }, carried: COMBO_PACK, food: 11, switches: SW_DRG, options: { rotation: ['ranged', 'melee'], comboFood: true }, varps: BIS_VARPS },
    'tribrid-bis-dragon': { worn: { ...TANK, hat: 'dragon_med_helm' }, carried: COMBO_PACK, food: 11, switches: SW_DRG, options: { rotation: ['ranged', 'melee'], comboFood: true }, varps: BIS_VARPS },
    'tribrid-bis-dragon-med-sharks': { worn: { ...TANK, hat: 'dragon_med_helm' }, carried: SHARK_PACK, food: 16, switches: SW_DRG, options: { rotation: ['ranged', 'melee'] }, varps: BIS_VARPS },
    'tribrid-bis-dragon-zerk': { worn: TANK, carried: COMBO_PACK, food: 11, switches: SW_DRG, options: { rotation: ['ranged', 'melee'], comboFood: true }, varps: BIS_VARPS },
    'tribrid-bis-dragon-zerk-sharks': { worn: TANK, carried: SHARK_PACK, food: 16, switches: SW_DRG, options: { rotation: ['ranged', 'melee'] }, varps: BIS_VARPS },
    'tribrid-bis-zerk-power-sharks': { worn: { ...TANK, amulet: 'amulet_of_power' }, carried: ['amulet_of_glory_4', ...SHARK_PACK], food: 15, switches: SW_DRG, options: { rotation: ['ranged', 'melee'] }, varps: BIS_VARPS },
    'tribrid-bis-zerk-karam2': { worn: { ...TANK, amulet: 'amulet_of_power' }, carried: ['amulet_of_glory_4', ...SHARK_PACK, ...KARAM5.slice(0, 2)], food: 13, switches: SW_DRG, options: { rotation: ['ranged', 'melee'], comboFood: true }, varps: BIS_VARPS },
    'tribrid-bis-zerk-tele': { worn: { ...TANK, amulet: 'amulet_of_power' }, carried: [...SHARK_PACK, ['lawrune', 3], ['airrune', 15]], food: 14, switches: SW_DRG, options: { rotation: ['ranged', 'melee'] }, varps: BIS_VARPS },
    'tribrid-bis-zerk-glory-tele': { worn: TANK, carried: [...SHARK_PACK, ['lawrune', 3], ['airrune', 15]], food: 14, switches: SW_DRG, options: { rotation: ['ranged', 'melee'] }, varps: BIS_VARPS },
    'tribrid-bis-zerk-tele-karam2': { worn: TANK, carried: [...SHARK_PACK, ...KARAM5.slice(0, 2), ['lawrune', 3], ['airrune', 15]], food: 12, switches: SW_DRG, options: { rotation: ['ranged', 'melee'], comboFood: true }, varps: BIS_VARPS },
    'tribrid-bis-hybrid': BIS_HYBRID,
    'tribrid-bis-hybrid-sharks': { ...BIS_HYBRID, carried: SHARK_PACK, food: 16, options: { rotation: ['ranged', 'melee'] } },
    'tribrid-bis-swap': { worn: TANK, carried: ['magic_shortbow', 'black_dragonhide_body', 'black_dragonhide_chaps', ...FREEZE, ...PRAYER_POTS, ...FULL_BOOSTS, ...KARAM4], food: 10, switches: { ranged: ['magic_shortbow', 'black_dragonhide_body', 'black_dragonhide_chaps'], melee: ['dragon_dagger_p', 'dragon_sq_shield', 'dragon_chainbody', 'dragon_platelegs'] }, options: { rotation: ['ranged', 'melee'], comboFood: true }, varps: BIS_VARPS },
    'tribrid-bis-entangle': { worn: { ...ACC, torso: 'black_dragonhide_body', legs: 'black_dragonhide_chaps', cape: 'saradomin_cape', shield: 'dragon_sq_shield' }, carried: ['magic_shortbow', 'mystic_fire_staff', ...FREEZE, ...PRAYER_POTS, ...FULL_BOOSTS, ...KARAM4], food: 11, switches: SW_DRG, options: { rotation: ['ranged', 'melee'], freezeWear: ['mystic_fire_staff'], comboFood: true }, varps: BIS_VARPS },
    'tribrid-bis-spear': { worn: { ...TANK, legs: 'black_dragonhide_chaps' }, carried: ['dragon_spear_p', 'magic_shortbow', ...FREEZE, ...PRAYER_POTS, ...FULL_BOOSTS, ...KARAM4], food: 11, switches: { ranged: ['magic_shortbow'], melee: ['dragon_dagger_p', 'dragon_sq_shield', 'dragon_spear_p'] }, options: { rotation: ['ranged', 'melee'], comboFood: true, burstOnStun: true }, varps: BIS_VARPS },
    'tribrid-bis-amulet-str': { ...BIS_HYBRID, worn: { ...BIS_HYBRID.worn, amulet: 'amulet_of_strength' } },
    'tribrid-bis-amulet-power': { ...BIS_HYBRID, worn: { ...BIS_HYBRID.worn, amulet: 'amulet_of_power' } },
    'tribrid-bis-power-glory': { ...BIS_HYBRID, worn: { ...BIS_HYBRID.worn, amulet: 'amulet_of_power' }, carried: ['amulet_of_glory_4', ...COMBO_PACK], food: 10 },
    'tribrid-bis-dragon-power': { worn: { ...TANK, amulet: 'amulet_of_power' }, carried: ['amulet_of_glory_4', ...COMBO_PACK], food: 10, switches: SW_DRG, options: { rotation: ['ranged', 'melee'], comboFood: true }, varps: BIS_VARPS },
    'tribrid-bis-hybrid-tele': { ...BIS_HYBRID, carried: [...COMBO_PACK, ['lawrune', 3], ['airrune', 15]], food: 9 },
    'tribrid-bis-sara-cape': { ...BIS_HYBRID, worn: { ...BIS_HYBRID.worn, cape: 'saradomin_cape' } },
    'tribrid-bis-god-sara': godKit('saradomin', SPELLS.saradominStrike, 268),
    'tribrid-bis-god-guthix': godKit('guthix', SPELLS.clawsOfGuthix, 269),
    // The army's stunner: the snare kit with a dragon spear (two-handed) in place of the dagger and shield. Its special
    // holds the target 5 ticks with no input, so in multi-way combat the others hit a target that cannot eat.
    'tribrid-snare-spear': { worn: { ...RUNE, weapon: 'dragon_spear', ammo: ['rune_arrow', 300] },
        carried: ['magic_shortbow', ...FREEZE, ...PRAYER_POTS, ...BOOSTS], food: 18,
        switches: { ranged: ['magic_shortbow'], melee: ['dragon_spear'] }, options: { rotation: ['ranged', 'melee'] } },
    // The snare kit with adamant arrows: 300 rune arrows are 120,000 of the kit's 392,715 coins, 300 adamant arrows 24,000.
    'tribrid-snare-addy': { worn: { ...RUNE, weapon: 'dragon_dagger_p', shield: 'rune_kiteshield', ammo: ['adamant_arrow', 300] },
        carried: ['magic_shortbow', ...FREEZE, ...PRAYER_POTS, ...BOOSTS], food: 18,
        switches: { ranged: ['magic_shortbow'], melee: ['dragon_dagger_p', 'rune_kiteshield'] }, options: { rotation: ['ranged', 'melee'] } },
    // A target that runs: the tribrid with three sharks and its glory to leave with.
    runner: { worn: { ...RUNE, weapon: 'dragon_dagger_p', shield: 'rune_kiteshield', ammo: ['rune_arrow', 300] },
        carried: ['mystic_fire_staff', 'magic_shortbow', ...WAVE, ...PRAYER_POTS, 'amulet_of_glory_4'], food: 3,
        switches: { magic: ['mystic_fire_staff'], ranged: ['magic_shortbow'], melee: ['dragon_dagger_p', 'rune_kiteshield'] } },
    'tribrid-lean': { worn: { ...RUNE, weapon: 'dragon_dagger_p', shield: 'rune_kiteshield', ammo: ['rune_arrow', 300] },
        carried: ['mystic_fire_staff', 'magic_shortbow', ...WAVE, ...PRAYER_POTS, ...BOOSTS], food: 18,
        switches: { magic: ['mystic_fire_staff'], ranged: ['magic_shortbow'], melee: ['dragon_dagger_p', 'rune_kiteshield'] } },
    hybrid: { worn: { ...RUNE, weapon: 'dragon_dagger_p', shield: 'rune_kiteshield', ammo: ['rune_arrow', 300] },
        carried: ['magic_shortbow', ...PRAYER_POTS, ...BOOSTS], food: 21,
        switches: { ranged: ['magic_shortbow'], melee: ['dragon_dagger_p', 'rune_kiteshield'] }, options: { rotation: ['ranged', 'melee'] } },
    'duel-plate': duel(),
    'duel-plate-nostaff': duel({}, false),
    // The boosts in the pack too, to drink again when the first dose has worn off.
    'duel-plate-pots': duel({}, false, ['4dose2strength', '4dose2attack', '4doserangerspotion']),
    'duel-plate-food': { ...duel({}, false), carried: ['magic_shortbow', 'dragon_dagger_p', ...PRAYER_POTS], food: 23 },
    'duel-plate-vamb': duel({ hands: 'black_dragon_vambraces' }, false),
    'duel-karil': duel({ torso: 'barrows_karil_body', hands: 'black_dragon_vambraces' }),
    'duel-dhide': duel({ torso: 'black_dragonhide_body', legs: 'black_dragonhide_chaps', hands: 'black_dragon_vambraces' }),
    'duel-verac': duelSet('verac'),
    // Nobody can run out of the pit, so the hold runes give way to food, and the prayer bonus of the set to one potion less.
    'duel-verac-food': duelSet('verac', [], {}, { freeze: false }),
    'duel-verac-food-1pot': duelSet('verac', [], {}, { freeze: false, potions: 1 }),
    'duel-verac-food-staff': duelSet('verac', ['mystic_fire_staff'], {}, { freeze: false }),
    'duel-verac-food-boosts': duelSet('verac', ['4dose2strength', '4dose2attack', '4doserangerspotion'], {}, { freeze: false }),
    'duel-verac-food-whip': duelSet('verac', ['abyssal_whip'], {}, { freeze: false }),
    'duel-verac-food-vamb': duelSet('verac', [], {}, { freeze: false, worn: { hands: 'black_dragon_vambraces' } }),
    'duel-verac-food-karam': duelSet('verac', ['tbwt_cooked_karambwan', 'tbwt_cooked_karambwan', 'tbwt_cooked_karambwan'], { comboFood: true }, { freeze: false }),
    'duel-verac-food-nospec': duelSet('verac', [], {}, { freeze: false, spec: false }),
    'duel-verac-recoil': duelSet('verac', ['ring_of_recoil', 'ring_of_recoil'], {}, { freeze: false }),
    'duel-verac-longbow': duelSet('verac', ['magic_longbow'], {}, { freeze: false, spec: false }),
    'duel-verac-maul': duelSet('verac', ['granite_maul'], {}, { freeze: false }),
    'duel-ahrim-blood': duelMage(SPELLS.bloodBarrage, BLOOD),
    // The one-handed staff and a shield in place of the set effect, and dragonhide for its Magic defence.
    'duel-staff-blood': duelMage(SPELLS.bloodBarrage, BLOOD, { weapon: 'staff_of_zaros', shield: 'dragon_sq_shield' }),
    'duel-hide-blood': duelMage(SPELLS.bloodBarrage, BLOOD, { weapon: 'staff_of_zaros', shield: 'dragon_sq_shield', torso: 'black_dragonhide_body', legs: 'black_dragonhide_chaps' }),
    // The normal spellbook, for an account without Desert Treasure: Saradomin Strike hits up to 30 under Charge, the same as
    // Ice Barrage, with the god staff and the god cape. The second is the same in robes that a shop sells.
    'duel-sara': duelStrike({}),
    // Without Legends' Quest, which the dragon square shield needs.
    'duel-sara-dfs': duelStrike({ shield: 'antidragonbreathshield' }),
    'duel-sara-kite': duelStrike({ shield: 'rune_kiteshield' }),
    'duel-sara-granite': duelStrike({ shield: 'granite_shield' }),
    'duel-sara-mystic': duelStrike({ hat: 'mystic_hat', torso: 'mystic_robe_top', legs: 'mystic_robe_bottom' }),
    'duel-ice-recoil': duelMage(SPELLS.iceBarrage, ICE_ALL, {}, ['ring_of_recoil', 'ring_of_recoil']),
    'duel-ice-longbow': duelMage(SPELLS.iceBarrage, ICE_ALL, {}, ['magic_longbow']),
    // The answer to robes, which have no Ranged defence: the bow each turn, in dragonhide for its Magic defence.
    'duel-hide-bow': duelBow({}),
    'duel-hide-bow-rune': duelBow({ hat: 'rune_full_helm' }),
    'duel-karil-bow': duelBow({ hat: 'barrows_karil_head', torso: 'barrows_karil_body', legs: 'barrows_karil_legs' }),
    'duel-ahrim-ice': duelMage(SPELLS.iceBarrage, ICE_ALL),
    'duel-guthan': duelSet('guthan'),
    'duel-dharok': duelSet('dharok'),
    'duel-robes-ice': duelRobes(SPELLS.iceBarrage),
    'duel-robes-blood': duelRobes(SPELLS.bloodBarrage),
    'duel-hide-ice': duelRobes(SPELLS.iceBarrage, { torso: 'black_dragonhide_body', legs: 'black_dragonhide_chaps', hands: 'black_dragon_vambraces', hat: 'barrows_torag_head' }),
    // The same for an account with neither Legends' Quest (shield) nor the Mage Arena (cape).
    'duel-plate-open': duel({ shield: 'rune_kiteshield', cape: 'black_cape' }, false),
    'duel-dhide-open': duel({ torso: 'black_dragonhide_body', legs: 'black_dragonhide_chaps', hands: 'black_dragon_vambraces', shield: 'rune_kiteshield', cape: 'black_cape' }),
};

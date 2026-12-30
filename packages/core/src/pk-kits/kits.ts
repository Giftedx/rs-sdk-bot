// Combined PK kit catalog plus skill, switch, option, item, and shop-cost accessors.
import type { Kit } from '../pk-types';
import { BUILD_KITS } from './kits-builds';
import { LIVE_KITS } from './kits-live';
import { TRIBRID_KITS } from './kits-tribrid';
import { MAXED, SLOT, costOf, itemId, type KitSpec } from './model';

export const KITS: Readonly<Record<string, KitSpec>> = {
    ...TRIBRID_KITS,
    ...LIVE_KITS,
    ...BUILD_KITS,
};

// The kit that the maxed members of the PK army work toward: the best late kit for its
// coins (research/pvp-fight-loop.md, findings 93 and 100).
export const ARMY_TARGET_KIT = 'late-whip-dagger-rune-boots';
// The kits of an army that keeps enemies which leave (ARMY_PLAN=auto of scripts/pk-army.ts, finding 102): three members carry
// Tele Block runes and the others wear the target kit. `bun tools/gear.ts kit` prints the price of a kit.
export const ARMY_PLAN_KITS = { casters: 3, caster: 'late-whip-dagger-rune-boots-block', member: ARMY_TARGET_KIT } as const;
/** The kit of each member, casters first. */
export const armyPlanKits = (members: number): string[] => Array.from({ length: members }, (_, i) => i < ARMY_PLAN_KITS.casters ? ARMY_PLAN_KITS.caster : ARMY_PLAN_KITS.member);

export function kitOf(name: string): KitSpec {
    const k = KITS[name];
    if (!k) throw Error(`pk-kits: unknown kit "${name}"; known: ${Object.keys(KITS).join(', ')}`);
    return k;
}

const carried = (k: KitSpec) =>
    k.carried.map(c => (typeof c === 'string' ? { id: itemId(c), count: 1 } : { id: itemId(c[0]), count: c[1] }));

export const kitSkills = (name: string): Record<string, number> => ({ ...(kitOf(name).skills ?? MAXED) });

// The fight loop's switch weapons for a kit.
export const kitSwitches = (name: string): Kit =>
    Object.fromEntries(Object.entries(kitOf(name).switches).map(([style, names]) => [style, names!.map(itemId)]));

export const kitOptions = (name: string) => kitOf(name).options ?? {};

// What an account of the kit wears and carries at the start, in the save generator's form.
export function kitItems(name: string) {
    const k = kitOf(name);
    const equipment = Object.entries(k.worn).flatMap(([slot, item]) => (slot === 'ammo'
        ? [{ id: itemId((item as [string, number])[0]), count: (item as [string, number])[1], slot: 13 }]
        // A thrown weapon is a stack in the weapon slot (weaponCount).
        : slot === 'weaponCount' ? [] : [{ id: itemId(item as string), count: slot === 'weapon' ? k.worn.weaponCount ?? 1 : 1, slot: SLOT[slot as keyof typeof SLOT] }]));
    const inventory = [...carried(k), ...Array.from({ length: k.food }, () => ({ id: itemId(k.foodItem ?? 'shark'), count: 1 }))];
    if (inventory.length > 27) throw Error(`pk-kits: kit ${name} carries ${inventory.length} items; 27 leave the free slot that a bow switch needs`);
    return { equipment, inventory };
}

// Shop value of everything the kit wears and carries.
export function kitCost(name: string): number {
    const { equipment, inventory } = kitItems(name);
    return [...equipment, ...inventory].reduce((n, i) => n + costOf(i.id) * i.count, 0);
}

// The coins for a kit at the market's asks, and the items that nobody sells.
export function kitAsk(name: string, asks: Readonly<Record<number, { ask: number | null } | undefined>>): { coins: number; noAsk: number[] } {
    const { equipment, inventory } = kitItems(name), noAsk: number[] = [];
    let coins = 0;
    for (const { id, count } of [...equipment, ...inventory]) {
        const ask = asks[id]?.ask;
        if (ask) coins += ask * count; else if (!noAsk.includes(id)) noAsk.push(id);
    }
    return { coins, noAsk };
}

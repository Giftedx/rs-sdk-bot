import { countById } from '../../core/src/inventory-count';
import type { PracticeSave } from '../../core/src/player-save';
import type { SaveConfig } from './preset-types';

const TROUT = 333, SWORD = 1277, SHIELD = 1171;
const DROPS = [1739, 526, 2132];
// Swordinhand status: Attack9/900, Defence20/3200, Strength20/3300, HP19/20 (3385XP) at Ardougne south bank.
export const SWORDINHAND={position:{x:2655,z:3283,level:0},
 skills:[{level:9,xp:900},{level:20,xp:3200},{level:20,xp:3300},{level:19,xp:3385},...Array.from({length:17},()=>({level:1,xp:0}))],
 inventory:[{id:995,count:140},{id:TROUT,count:1},{id:315,count:1},{id:TROUT,count:1},{id:TROUT,count:1},{id:2309,count:1},{id:TROUT,count:1},{id:TROUT,count:1},{id:TROUT,count:1},{id:SWORD,count:1},{id:SHIELD,count:1}],
 equipment:[{id:SWORD,count:1,slot:3},{id:SHIELD,count:1,slot:5}],
 bank:[{id:995,count:25},{id:1351,count:1},{id:590,count:1},{id:303,count:1},{id:1925,count:1},{id:1931,count:1},{id:1265,count:1},{id:1205,count:1},{id:841,count:1},{id:882,count:25},{id:556,count:25},{id:558,count:15},{id:555,count:6},{id:557,count:4},{id:559,count:2},{id:1739,count:8},{id:526,count:8},{id:2132,count:8}]};
export const cases=['nofood','nokit','entry','stopped','partial','restarted'] as const;
type Kind = typeof cases[number];

// The worker can also equip the dagger, pickaxe and axe from the bank.
const kit = new Set([SWORD, 1205, 1265, 1351]);

export function cowFixture(kind: Kind): SaveConfig {
    const keep = (item: { id: number }) => kind !== 'nokit' || !kit.has(item.id);
    return {
        position: SWORDINHAND.position,
        skills: { Attack: 9, Defence: 20, Strength: 20, Hitpoints: 20 },
        inventory: SWORDINHAND.inventory.filter((item, index) =>
            keep(item) && (kind !== 'nofood' || item.id !== TROUT || index === 1)),
        equipment: SWORDINHAND.equipment.filter(keep),
        bank: SWORDINHAND.bank.filter(keep),
    };
}

function matchesNoKit(save: PracticeSave): boolean {
    const expected = cowFixture('nokit');
    const matches = (container: number, items: SaveConfig['inventory']) => {
        const actual = save.inventories[container] ?? [];
        const ids = new Set([...actual, ...(items ?? [])].map(item => item.id));
        return [...ids].every(id => countById(actual, id) === countById(items, id));
    };
    return matches(93, expected.inventory) && matches(94, expected.equipment) && matches(95, expected.bank);
}

// Restarted cases use the unstopped partial save instead of this starting inventory.
export function cowEntry(before: PracticeSave, kind: Kind): boolean {
    const p = before.position;
    const expectedTrout = kind === 'nofood' ? 1 : 6;
    const all = Object.values(before.inventories).flat();
    const pack = before.inventories[93];
    const bank = before.inventories[95];
    return p.level === 0 && p.x === 2655 && p.z === 3283
        && SWORDINHAND.skills.every((v, i) => before.skills[i]?.level === v.level && before.skills[i]?.xp === v.xp)
        && countById(all, TROUT) === expectedTrout && countById(pack, TROUT) === expectedTrout && countById(bank, TROUT) === 0
        && countById(all, SWORD) === (kind === 'nokit' ? 0 : 2) && countById(all, SHIELD) === 2 && countById(all, 995) === 165
        && DROPS.every(id => countById(bank, id) === 8 && countById(pack, id) === 0)
        && (kind !== 'nokit' || matchesNoKit(before));
}

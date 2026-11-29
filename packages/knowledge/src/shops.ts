import type { ConfigBlock } from './config';

export interface Shop {
    inv: string;
    file: string;
    src: string;
    stock: { item: string; count: number; restockTicks: number | null; src: string }[]; // null: the line gives no restock value
}

export interface ShopGate {
    requiresQuest?: string;
    requiresSkill?: { skill: string; level: number };
    requiresQuestPoints?: number;
}

export const SHOP_GATES: Readonly<Record<string, ShopGate>> = {
    runeplateshop: { requiresQuest: 'Dragon Slayer' },
    dragonswordshop: { requiresQuest: 'Lost City' },
    dragonaxeshop: { requiresQuest: "Hero's Quest" },
    legendsguildshop: { requiresQuest: 'Legends Quest' },
    generallegends: { requiresQuest: 'Legends Quest' },
    viking_weapons_shop: { requiresQuest: 'The Fremennik Trials' },
    viking_clothes_shop: { requiresQuest: 'The Fremennik Trials' },
    regicide_general_shop: { requiresQuest: 'Regicide' },
    regicide_general_shop_2: { requiresQuest: 'Regicide' },
    ranging_guild_bowshop: { requiresSkill: { skill: 'ranged', level: 40 } },
    ranging_guild_armourshop: { requiresSkill: { skill: 'ranged', level: 40 } },
    ranging_guild_tribalshop: { requiresSkill: { skill: 'ranged', level: 40 } },
    magicguildshop: { requiresSkill: { skill: 'magic', level: 66 } },
    fishingguild: { requiresSkill: { skill: 'fishing', level: 68 } },
    magearena_staffshop: { requiresSkill: { skill: 'magic', level: 60 } },
    magearena_runeshop: { requiresSkill: { skill: 'magic', level: 60 } },
    championshop: { requiresQuestPoints: 32 },
    runiteshop: { requiresQuestPoints: 32 },
    lathastrainingstore: { requiresQuest: 'Biohazard' },
    mm_magic_shop: { requiresQuest: 'Monkey Madness' },
    mm_scimitar_shop: { requiresQuest: 'Monkey Madness' },
};

// An .inv block is a shop when it has stockN=item,count,restock lines.
export function buildShops(blocks: ConfigBlock[]): Shop[] {
    const out: Shop[] = [];
    for (const b of blocks) {
        const keys = Object.keys(b.props).filter(k => /^stock\d+$/.test(k)).sort((a, c) => Number(a.slice(5)) - Number(c.slice(5)));
        if (keys.length === 0) continue;
        const stock = keys.map(k => {
            const [item, count, restock] = b.props[k]![0]!.split(',');
            return { item: item!, count: Number(count), restockTicks: restock === undefined ? null : Number(restock), src: `${b.file}:${b.propLines[k]![0]}` };
        });
        out.push({ inv: b.name, file: b.file, src: `${b.file}:${b.line}`, stock });
    }
    return out;
}

// The job lists of scripts/maxed-specialist.ts. They use what the accounts have or can buy, so no dragonstone, no mithril and no
// adamantite. The counts of packages/workers/src/logistics/maxed-kit.ts must cover them (maxed-stock.test.ts).
import { CRAFTING, HERBLORE, RATE } from '../packages/practice/src/floor-bands';
import type { Job } from '../packages/practice/src/floor-lib';
import { xpForLevel } from '../packages/planner/src/curve';
import { ironSteelJobs } from './measure/haggis-stage6';

const CHISEL = 1755;
export const MAXED_RINGS = { ruby: 22, diamond: 41 } as const;
export const MAXED_STEEL_BARS = 785;
/** Smithing has this XP after the bronze and iron bars from Superheat (runSmith20), or more. */
const SMITHING_START = 3110;
/** The Druidic Ritual gives this Herblore XP. */
export const DRUID_XP = 6250;

const band = (bands: readonly { name: string; from: number; xp: number }[], name: string) => bands.find(b => b.name === name)!;

/** Opals to level 20 with a reserve for broken ones, a few sapphires, the emeralds and rubies in stock, then sapphires. */
export function maxedGems(): Job[] {
    const jobs: Job[] = [];
    let xp = 0;
    const cut = (name: string, use: number, count: number) => {
        const b = band(CRAFTING, name);
        for (let i = 0; i < count && xp < xpForLevel(99); i++) {
            jobs.push({ use, on: CHISEL, level: b.from, band: name, xp: b.xp });
            xp += b.xp * RATE;
        }
    };
    cut('opal', 1625, 20);
    cut('sapphire', 1623, 12);
    cut('emerald', 1621, 80);
    cut('ruby', 1619, 18);
    cut('sapphire', 1623, Infinity);
    return jobs;
}

export const maxedBars = () => ironSteelJobs(SMITHING_START, MAXED_STEEL_BARS);

const POTIONS = {
    strength: [95, 225], 'super attack': [101, 221], 'super strength': [105, 225], antifire: [2483, 241], ranging: [109, 245],
} as const;
/** From the reward of the Druidic Ritual to 99. Tarromin fills the gaps, because it is the only herb with plenty of stock. */
export function maxedHerbs(): Job[] {
    const jobs: Job[] = [];
    let xp = DRUID_XP;
    const mix = (name: keyof typeof POTIONS, count: number, until = 99) => {
        const b = band(HERBLORE, name), [use, on] = POTIONS[name];
        for (let i = 0; i < count && xp < xpForLevel(until); i++) {
            jobs.push({ use, on, level: b.from, band: name, xp: b.xp });
            xp += b.xp * RATE;
        }
    };
    const made = (name: string) => jobs.filter(j => j.band === name).length;
    mix('strength', 20, 45);
    mix('super attack', 20, 55);
    mix('super strength', 118);
    mix('antifire', 54);
    mix('ranging', 14);
    mix('super attack', 92 - made('super attack'));
    mix('strength', 110 - made('strength'));
    if (xp < xpForLevel(99)) throw Error('the herbs end at ' + xp);
    return jobs;
}

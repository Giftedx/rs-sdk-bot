// The strict Ironman's Smithing and Magic rows without shop runes. Other bot farms empty the rune shops, so the account
// smelts at a furnace (no Superheat) and casts Curse on its own body and water runes with a staff of earth worn.
// A nature talisman is a 1-in-1,024 surface drop (research/smith-magic-strict.md), so no row uses nature runes.
// Measured basis, all hosted lockstep, seeds 7, 8, 9 (the floor takes the best seed of each leg, realistic the worst):
// - ore: extra:zoo-iron-ore-long, run 47427058325: 249 zoo iron ores banked at Ardougne south in 1,588/1,589/1,585 ticks.
// - smelt: extra:smelt-iron-40, run 47447375187: 75/69/74 ores into 40 bars in 398/375/396 ticks at Al Kharid, each
//   load twice the bars left (smeltLoadUnits). An iron smelt refines half the time with no ring of forging
//   (smelting.rs2), so a bar takes 2 ores in expectation.
// - anvil: extra:smith-iron-platebody-banked, run 47416023462: 125 bars in 217 ticks at each seed.
// - walks: extra:walk-ardougne-draynor + extra:walk-draynor-alkharid and extra:walk-alkharid-varrock-west.
// - Curse: extra:magic-curse-staff-earth, run 47429402611: staff of earth worn, Magic 61 to 64-65, 25,025 XP in 469
//   ticks (37 casts), 22,375 in 312 (35) and 24,825 in 428 (37). The worker casts Curse (1 body, 2 water) and Weaken
//   (1 body, 3 water) on cows a Curse closed: 725 and 525 XP a cast (player_magic.rs2, 25x).
// - splash Curse (magic-curse-99): extra:magic-curse-splash-iron-staff-vambs, run 47488986635: iron set, staff of earth
//   and blue d'hide vambraces worn (magic attack -65, so no cast hits and no cow closes), Magic 61 to 66, 30,450 XP in
//   288/281/281 ticks (42 casts, 0 refused), the walk from the bank and back included. Curse only: 1 body and 2 water
//   runes each 725 XP.
// - essence: extra:essence-28-trip (Aubury) 313/306/310 ticks for 56 and extra:essence-28-distentor (Magic 66) 272/268/264
//   for 56, runs 47395325805 and 47399519795.
// - craft: extra:rc-water-draynor 280/282/284 ticks for 54 (run 47429402611) and extra:rc-body-edgeville 271/273/269 for 54
//   (run 47396546945); 150 and 187.5 Runecraft XP an essence; runes an essence floor(level / multiplier) + 1
//   (packages/workers/src/runecraft/altars.ts: water 19, body 46). Water needs Runecraft 5 (one air trip first) and
//   body Runecraft 20, which the first water runes give.
// Usage: bun tools/measure/ironman-own-runes.ts
import { levelForXp, xpForLevel } from '../../packages/planner/src/curve';

const r2 = (n: number) => Math.round(n * 100) / 100;
const r5 = (n: number) => Math.round(n * 100000) / 100000;

// Smithing: zoo ore banked, furnace, anvil. Per bar: 2 ores mined and smelted, 1 bar smithed.
const ORE = { floor: 1585 / 249, realistic: 1589 / 249 };
const SMELT = { floor: 398 / 75, realistic: 375 / 69 }; // ticks a smelt attempt, ore to the bank and back included
const ANVIL = 217 / 125;
const BAR_XP = 312.5 + 625; // smelting.struct iron 12.5 x 25 at the furnace, smithing.rs2 25 a bar x 25 at the anvil
const MINING_ORE_XP = 875; // 35 x 25
for (const mode of ['floor', 'realistic'] as const) {
    const bar = 2 * (ORE[mode] + SMELT[mode]) + ANVIL;
    console.log(`smith ${mode}: ${r2(bar)} ticks a bar, ${r2(BAR_XP / bar)} Smithing XP a tick, side mining ${r5((2 * MINING_ORE_XP) / BAR_XP)}`);
}

// Magic: Curse with the staff of earth on the account's own body and water runes.
const CAST = {
    floor: { xpPerTick: 22375 / 312, body: 37 / 25025, water: 83 / 25025 },
    realistic: { xpPerTick: 25025 / 469, body: 35 / 22375, water: 85 / 22375 },
};
const SPLASH: typeof CAST = {
    floor: { xpPerTick: 30450 / 281, body: 1 / 725, water: 2 / 725 },
    realistic: { xpPerTick: 30450 / 288, body: 1 / 725, water: 2 / 725 },
};
const ESSENCE = { aubury:{ floor: 306 / 56, realistic: 313 / 56 }, distentor: { floor: 264 / 56, realistic: 272 / 56 } };
const CRAFT = {
    water: { floor: 280 / 54, realistic: 284 / 54, xp: 150, multiplier: 19 },
    body: { floor: 269 / 54, realistic: 273 / 54, xp: 187.5, multiplier: 46 },
};

/** Magic XP from `fromXp` to `toXp`, crafting runes as the casts need them, with Runecraft rising from `rcXp`. */
function curseRow(fromXp: number, toXp: number, rcXp0: number, mode: 'floor' | 'realistic', site: 'aubury' | 'distentor', cast: typeof CAST = CAST) {
    const c = cast[mode];
    let rcXp = Math.max(rcXp0, xpForLevel(5)), ticks = 0, essence = 0;
    const held = { water: 0, body: 0 };
    const need = { water: 0, body: 0 };
    const step = 1000;
    for (let xp = fromXp; xp < toXp; xp += step) {
        const gain = Math.min(step, toXp - xp);
        need.water += gain * c.water;
        need.body += gain * c.body;
        ticks += gain / c.xpPerTick;
        for (const rune of ['water', 'body'] as const) {
            while (held[rune] < need[rune]) {
                // The first body runes wait for Runecraft 20 from water.
                const kind = rune === 'body' && levelForXp(rcXp) < 20 ? 'water' : rune;
                const a = CRAFT[kind];
                const per = Math.floor(levelForXp(rcXp) / a.multiplier) + 1;
                held[kind] += per;
                essence++;
                rcXp += a.xp;
                ticks += ESSENCE[site][mode] + a[mode];
            }
        }
    }
    const magicXp = toXp - fromXp, rc = rcXp - Math.max(rcXp0, xpForLevel(5));
    return { magicXp, ticks: Math.round(ticks), xpPerTick: r2(magicXp / ticks), essence, essencePerKXp: r2((essence / magicXp) * 1000), sideRunecraft: r5(rc / magicXp), rcEnd: levelForXp(rcXp), rcXpEnd: rcXp };
}

// magic-curse-99 starts from Runecraft 5: Watch Tower and the other Magic quests can reach Magic 66 before any Curse,
// so the lower rows' Runecraft is not counted on. The second line shows the rate after magic-66-curse's Runecraft.
for (const mode of ['floor', 'realistic'] as const) {
    const low = curseRow(xpForLevel(31), xpForLevel(66), 0, mode, 'aubury');
    const high = curseRow(xpForLevel(66), xpForLevel(99), 0, mode, 'distentor');
    const after = curseRow(xpForLevel(66), xpForLevel(99), low.rcXpEnd, mode, 'distentor');
    console.log(`curse 31-66 ${mode}: ${JSON.stringify(low)}`);
    console.log(`curse 66-99 ${mode} from Runecraft 5: ${JSON.stringify(high)}`);
    console.log(`curse 66-99 ${mode} after magic-66-curse: ${JSON.stringify(after)}`);
    const splash = curseRow(xpForLevel(66), xpForLevel(99), 0, mode, 'distentor', SPLASH);
    console.log(`splash 66-99 ${mode} from Runecraft 5 (magic-curse-99): ${JSON.stringify(splash)}`);
}

// The strict Ironman's own arrows for ranged-dragons (magic shortbow at blue dragons). Other bot farms empty the arrow,
// feather and rune shops, so the account makes iron arrows from its own supply: arrow shafts cut from normal logs,
// feathers from chickens, and arrowtips from its own iron bars (the bars smith-iron-furnace smelts). It walks
// home from each trip (no teleport runes before the law talisman).
// Measured basis, all hosted, seeds 7-9:
// - ranged-dragons: extra:blue-dragon-msb-iron-trip (scripts/measure/blue-dragon-bow.ts TRIP=1 HOME_BANK=falador
//   RETURN_BY=walk ARROW=iron_arrow; magic shortbow, anti-dragon shield carried, Ranged 93), run 47429854098: 28 kills,
//   355,500 Ranged XP, 1,035 iron arrows, 6,088 ticks bank to bank (60.2/56.2/58.9 XP a tick), 117,582 Hitpoints XP. The
//   engine formulas below give only the XP a shot of the other arrows against iron. Check: from the bronze trip (run
//   47422271007, 355,700 XP for 1,095 arrows) they put iron at 2.99 arrows per 1,000 XP against the 2.91 measured.
// - shafts, headless arrows and tips attached: extra:fletch-shafts-draynor, run 47391667000: 94,500 Fletching XP a seed
//   (945 iron arrows at 100 XP: shafts 0.5, headless 1, iron 2.5 base XP, cut_logs.rs2 and arrows.dbrow, 25x) in
//   2,717/2,717/2,723 ticks.
// - feathers: extra:feathers-strict-300, run 47422963182 (the Lumbridge chickens, Attack, Strength, Defence and
//   Hitpoints 70): 300/310/305 feathers in 529/460/567 ticks.
// - arrowtips: extra:smith-iron-arrowtips-27 (27 bars, 405 tips) against extra:smith-iron-platebody-25 (25 bars):
//   smithing.rs2 gives the same XP a bar, so a bar made into 15 tips costs only the extra anvil ticks.
// Engine: hit roll randominc(attack) > randominc(defence) (player_combat.rs2:65); attack (level + 8) * (bonus + 64),
// max hit ((level + 8) * (arrow rangebonus + 64) + 320) / 640 (player_combat_stat.rs2, combat.rs2); npc defence
// (defence + 9) * (rangedefence + 64) (npc_combat.rs2:330); damage randominc(max) capped at the npc's hitpoints
// (player_ranged.rs2:51).
// Usage: bun tools/measure/ironman-own-arrows.ts [rowXp=541890] [arrow=iron]
import { xpForLevel } from '../../packages/planner/src/curve';

const XP99 = xpForLevel(99);
const TRIP = { xp: 355_500, arrows: 1_035, ticks: 6_088, bestXpPerTick: 60.2 }; // iron, run 47429854098
const SHAFTS = { arrows: 3 * 945, ticks: 2_717 + 2_717 + 2_723, best: 2_717 / 945, xpPerArrow: 100 }; // run 47391667000
const FEATHERS = { feathers: 300 + 310 + 305, ticks: 529 + 460 + 567, best: 460 / 310 }; // run 47422963182
const TIPS = { tipBar: (163 + 163 + 163) / (3 * 27), plateBar: (45 + 45 + 45) / (3 * 25) }; // ticks a bar, run 47422963182
const [needArg, arrowArg] = process.argv.slice(2);
const NEED = Number(needArg ?? 541890); // ranged-dragons Ranged XP in the realistic CLI order
const BOW = 69; // the bench and the row wear the magic shortbow's bonus only

const hitChance = (a: number, d: number) => (a > d ? 1 - (d + 2) / (2 * (a + 1)) : a / (2 * (d + 1)));
const maxHit = (lvl: number, str: number) => Math.floor(((lvl + 8) * (str + 64) + 320) / 640);

// Mean capped damage of a landed hit over one kill from full hitpoints.
const cappedCache = new Map<string, number>();
function capped(max: number, hp: number): number {
    const key = `${max}:${hp}`;
    const hit = cappedCache.get(key);
    if (hit !== undefined) return hit;
    let dist = new Map<number, number>([[hp, 1]]);
    let hits = 0;
    let dmg = 0;
    while (dist.size) {
        const next = new Map<number, number>();
        let mass = 0;
        for (const [h, p] of dist) {
            hits += p;
            for (let d = 0; d <= max; d++) {
                const q = p / (max + 1);
                const c = Math.min(d, h);
                dmg += q * c;
                if (h > c) { next.set(h - c, (next.get(h - c) ?? 0) + q); mass += q; }
            }
        }
        dist = mass < 1e-9 ? new Map() : next;
    }
    cappedCache.set(key, dmg / hits);
    return dmg / hits;
}

// rangebonus (arrows.obj)
const ARROWS = { bronze: 7, iron: 10, steel: 16, mithril: 22, adamant: 31, rune: 49 } as const;
type Arrow = keyof typeof ARROWS;
const ARROW = (arrowArg ?? 'iron') as Arrow;
if (!(ARROW in ARROWS)) throw Error('arrow must be one of ' + Object.keys(ARROWS).join(', '));
// Blue dragon: defence 95, rangedefence 50, hitpoints 105. Model damage a shot, weighted over the row's levels.
const startXp = XP99 - NEED;
let startLevel = 1;
while (xpForLevel(startLevel + 1) <= startXp) startLevel++;
const model = {} as Record<Arrow, number>;
for (const [name, str] of Object.entries(ARROWS) as [Arrow, number][]) {
    let xp = 0;
    let shots = 0;
    for (let L = startLevel; L < 99; L++) {
        const lo = Math.max(startXp, xpForLevel(L));
        const hi = xpForLevel(L + 1);
        if (hi <= lo) continue;
        shots += (hi - lo) / (hitChance((L + 8) * (BOW + 64), (95 + 9) * (50 + 64)) * capped(maxHit(L, str), 105));
        xp += hi - lo;
    }
    model[name] = xp / shots;
}
const ironXp = TRIP.xp / TRIP.arrows;
const xpPerArrow = (a: Arrow) => (ironXp * model[a]) / model.iron;
// A trip shoots for the same ticks whatever the arrow; a stronger arrow gives more XP a shot.
const shotTicks = { realistic: TRIP.ticks / TRIP.arrows, floor: ironXp / TRIP.bestXpPerTick };

console.log(`row XP ${NEED} from Ranged ${startLevel}`);
for (const a of Object.keys(ARROWS) as Arrow[]) console.log(`${a}: ${xpPerArrow(a).toFixed(0)} XP a shot, ${(1000 / xpPerArrow(a)).toFixed(2)} arrows per 1,000 XP`);
const arrows = Math.ceil(NEED / xpPerArrow(ARROW));
const make = {
    shafts: { realistic: SHAFTS.ticks / SHAFTS.arrows, floor: SHAFTS.best },
    feathers: { realistic: FEATHERS.ticks / FEATHERS.feathers, floor: FEATHERS.best },
    tips: (TIPS.tipBar - TIPS.plateBar) / 15,
};
for (const mode of ['realistic', 'floor'] as const) {
    const work = arrows * shotTicks[mode];
    const supply = arrows * (make.shafts[mode] + make.feathers[mode] + make.tips);
    console.log(`[${mode}] ${arrows} ${ARROW} arrows: ranged-dragons ${work.toFixed(0)} ticks, ${(NEED / work).toFixed(1)} Ranged XP a tick; ` +
        `supply ${supply.toFixed(0)} ticks (shafts and fletching ${(arrows * make.shafts[mode]).toFixed(0)}, feathers ${(arrows * make.feathers[mode]).toFixed(0)}, ` +
        `tips ${(arrows * make.tips).toFixed(0)} over ${Math.ceil(arrows / 15)} bars), ${arrows * SHAFTS.xpPerArrow} Fletching XP`);
}

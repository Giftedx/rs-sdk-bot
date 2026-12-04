// Cheapest shop arrow mix, in ticks, for the strict Ironman ranged-dragons row (magic shortbow at blue dragons).
// Each arrow is one shot, so the shots take the same ticks whatever the arrow; a stronger arrow gives more XP a shot
// and costs coins, which the account farms at the knights. The mix takes shop units in order of
// (ticks a shot + price / farm rate) / XP a shot until the row's XP is covered.
// Engine: hit roll randominc(attack) > randominc(defence) (player_combat.rs2:65); attack (level + 8) * (bonus + 64),
// max hit ((level + 8) * (arrow rangebonus + 64) + 320) / 640 (player_combat_stat.rs2, combat.rs2); npc defence
// (defence + 9) * (rangedefence + 64) (npc_combat.rs2:330); damage randominc(max) capped at the npc's hitpoints
// (player_ranged.rs2:51). Shop price: tools/market-snapshot.ts shopUnit, cost * (1000 + 10 i) / 1000, 6x cap.
// Usage: bun tools/measure/ironman-arrow-mix.ts [rowXp=541890] [benchArrowsPer1k=1.49] [rowGearBonus=69] [shops=lowe,guild]
import { xpForLevel } from '../../packages/planner/src/curve';

const XP99 = xpForLevel(99);
const FARM = 11.95; // coins a tick, thieve-knights (research/goldfarm.md)
const RUNE_RATE = { floor: 165, realistic: 135 }; // the row's Master Guide rate, taken as the rune-arrow rate
const [needArg, benchArg, gearArg, shopsArg] = process.argv.slice(2);
const NEED = Number(needArg ?? 541890); // ranged-dragons work ticks 4,014 x 135 in the realistic CLI order
// research/combat-measure.md section 6, "Bow (rapid) only" band 90: 1.43-1.49 arrows per 1,000 Ranged XP on the
// Khazard troopers (defence 12, rangedefence 33, hitpoints 22), Ranged 90 rising to about 91, rune arrows.
const BENCH_PER_1K = Number(benchArg ?? 1.49);
const BENCH_GEAR = 69 + 30 + 17 + 11 + 2 + 6; // combat_rb_90: magic shortbow, black d'hide body, chaps, vambraces, coif, amulet of power
const ROW_GEAR = Number(gearArg ?? 69); // the row names the magic shortbow only
const SHOPS_ON = new Set((shopsArg ?? 'lowe,guild').split(','));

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

const benchLevel = 91;
const k = 1000 / BENCH_PER_1K / (hitChance((benchLevel + 8) * (BENCH_GEAR + 64), (12 + 9) * (33 + 64)) * capped(maxHit(benchLevel, 49), 22));

// [cost (arrows.obj), rangebonus (arrows.obj)]
const ARROWS = { bronze: [1, 7], iron: [3, 10], steel: [12, 16], mithril: [32, 22], adamant: [80, 31], rune: [400, 49] } as const;
type Arrow = keyof typeof ARROWS;
// Blue dragon: defence 95, rangedefence 50, hitpoints 105. XP a shot, weighted over the row's levels.
const startXp = XP99 - NEED;
let startLevel = 1;
while (xpForLevel(startLevel + 1) <= startXp) startLevel++;
const xpPerArrow = {} as Record<Arrow, number>;
for (const [name, [, str]] of Object.entries(ARROWS) as [Arrow, readonly [number, number]][]) {
    let xp = 0;
    let arrows = 0;
    for (let L = startLevel; L < 99; L++) {
        const lo = Math.max(startXp, xpForLevel(L));
        const hi = xpForLevel(L + 1);
        if (hi <= lo) continue;
        arrows += (hi - lo) / (k * hitChance((L + 8) * (ROW_GEAR + 64), (95 + 9) * (50 + 64)) * capped(maxHit(L, str), 105));
        xp += hi - lo;
    }
    xpPerArrow[name] = xp / arrows;
}

const shopUnit = (cost: number, i: number) => Math.max(1, Math.floor(((1000 + Math.min(5000, i * 10)) * cost) / 1000));
// Shops with stock at sell 1000, delta 10: Lowe's archeryshop (varrock.inv), ranging_guild_bowshop (ranging.inv, Ranged 40 gate).
const SHOPS: [string, Arrow, number][] = [
    ['lowe', 'bronze', 2000], ['lowe', 'iron', 1500], ['lowe', 'steel', 1000],
    ['guild', 'bronze', 1000], ['guild', 'iron', 500], ['guild', 'steel', 500], ['guild', 'mithril', 500], ['guild', 'adamant', 450], ['guild', 'rune', 400],
];

console.log(`row XP ${NEED} from Ranged ${startLevel}; ${k.toFixed(1)} Ranged XP a damage point`);
for (const a of Object.keys(ARROWS) as Arrow[]) console.log(`${a}: ${xpPerArrow[a].toFixed(0)} XP a shot, ${(1000 / xpPerArrow[a]).toFixed(2)} arrows per 1,000 XP`);
for (const mode of ['realistic', 'floor'] as const) {
    const shotTicks = xpPerArrow.rune / RUNE_RATE[mode];
    const units = SHOPS.filter(([shop]) => SHOPS_ON.has(shop)).flatMap(([shop, a, stock]) =>
        Array.from({ length: stock }, (_, i) => {
            const price = shopUnit(ARROWS[a][0], i);
            return { key: `${shop}:${a}`, price, xp: xpPerArrow[a], value: (shotTicks + price / FARM) / xpPerArrow[a] };
        }));
    units.sort((u, w) => u.value - w.value);
    let xp = 0;
    let coins = 0;
    let n = 0;
    const mix: Record<string, number> = {};
    for (const u of units) {
        if (xp >= NEED) break;
        xp += u.xp;
        coins += u.price;
        n++;
        mix[u.key] = (mix[u.key] ?? 0) + 1;
    }
    const work = n * shotTicks;
    console.log(`[${mode}] ${n} arrows ${JSON.stringify(mix)}, ${coins} coins (${(coins / FARM).toFixed(0)} farm ticks), ` +
        `${work.toFixed(0)} work ticks, ${(NEED / work).toFixed(1)} Ranged XP a tick${xp < NEED ? ', STOCK SHORT' : ''}`);
}

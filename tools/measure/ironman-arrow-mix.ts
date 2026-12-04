// Cheapest shop arrow mix, in ticks, for the strict Ironman ranged-dragons row (magic shortbow at blue dragons).
// Each arrow is one shot, so the shots take the same ticks whatever the arrow; a stronger arrow gives more XP a shot
// and costs coins, which the account farms at the knights. The mix takes shop units in order of
// (ticks a shot + price / farm rate) / XP a shot until the row's XP is covered.
// Measured basis: the extra:blue-dragon-msb-bronze-trip bench (scripts/measure/blue-dragon-bow.ts TRIP=1, magic
// shortbow, anti-dragon shield carried, Ranged 93): one combatTrip a seed from the Falador west bank, camp kills until
// the pack is full, the Falador teleport and the bank. Hosted run 47415722826 seeds 7-9: 24 kills, 291,400 Ranged XP,
// 930 bronze arrows, 4,976 ticks bank to bank (3.15/3.45/2.99 arrows per 1,000 XP; 65.1/54.7/56.0 XP a tick). The
// engine formulas below give only the XP a shot of each arrow against bronze. Check: they put rune at 485 XP a shot;
// the staged rune bench (extra:blue-dragon-msb-rune, hosted run 47413812104) measured 276,500 XP for 528 arrows = 524.
// Each trip also reads one Falador teleport: a law, 3 air and a water rune (runes.obj cost 40, 4, 4), bought in the Magic
// Guild shop (magic_guild.inv magicguildshop, sell 1000, delta 10; the door asks Magic 66, magic_guild.rs2:11).
// Engine: hit roll randominc(attack) > randominc(defence) (player_combat.rs2:65); attack (level + 8) * (bonus + 64),
// max hit ((level + 8) * (arrow rangebonus + 64) + 320) / 640 (player_combat_stat.rs2, combat.rs2); npc defence
// (defence + 9) * (rangedefence + 64) (npc_combat.rs2:330); damage randominc(max) capped at the npc's hitpoints
// (player_ranged.rs2:51). Shop price: tools/market-snapshot.ts shopUnit, cost * (1000 + 10 i) / 1000, 6x cap.
// Usage: bun tools/measure/ironman-arrow-mix.ts [rowXp=541890] [shops=lowe,guild]
import { xpForLevel } from '../../packages/planner/src/curve';

const XP99 = xpForLevel(99);
const FARM = 11.95; // coins a tick, thieve-knights (research/goldfarm.md)
const BRONZE = { xp: 291_400, arrows: 930, ticks: 4_976, bestXpPerTick: 65.1, trips: 3 }; // hosted run 47415722826
// [rune cost, runes a trip] for the Falador teleport (magic_spells.dbrow runesrequired).
const TELEPORT_RUNES: readonly [number, number][] = [[40, 1], [4, 3], [4, 1]];
const [needArg, shopsArg] = process.argv.slice(2);
const NEED = Number(needArg ?? 541890); // ranged-dragons Ranged XP in the realistic CLI order
const SHOPS_ON = new Set((shopsArg ?? 'lowe,guild').split(','));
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

// [cost (arrows.obj), rangebonus (arrows.obj)]
const ARROWS = { bronze: [1, 7], iron: [3, 10], steel: [12, 16], mithril: [32, 22], adamant: [80, 31], rune: [400, 49] } as const;
type Arrow = keyof typeof ARROWS;
// Blue dragon: defence 95, rangedefence 50, hitpoints 105. Model damage a shot, weighted over the row's levels.
const startXp = XP99 - NEED;
let startLevel = 1;
while (xpForLevel(startLevel + 1) <= startXp) startLevel++;
const model = {} as Record<Arrow, number>;
for (const [name, [, str]] of Object.entries(ARROWS) as [Arrow, readonly [number, number]][]) {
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
const bronzeXp = BRONZE.xp / BRONZE.arrows;
const xpPerArrow = Object.fromEntries((Object.keys(ARROWS) as Arrow[]).map(a => [a, (bronzeXp * model[a]) / model.bronze])) as Record<Arrow, number>;
const SHOT_TICKS = { realistic: BRONZE.ticks / BRONZE.arrows, floor: bronzeXp / BRONZE.bestXpPerTick };

const shopUnit = (cost: number, i: number) => Math.max(1, Math.floor(((1000 + Math.min(5000, i * 10)) * cost) / 1000));
const runeCoins = (trips: number) => TELEPORT_RUNES.reduce((sum, [cost, n]) => sum + Array.from({ length: n * trips }, (_, i) => shopUnit(cost, i)).reduce((a, b) => a + b, 0), 0);
// Shops with stock at sell 1000, delta 10: Lowe's archeryshop (varrock.inv), ranging_guild_bowshop (ranging.inv, Ranged 40 gate).
const SHOPS: [string, Arrow, number][] = [
    ['lowe', 'bronze', 2000], ['lowe', 'iron', 1500], ['lowe', 'steel', 1000],
    ['guild', 'bronze', 1000], ['guild', 'iron', 500], ['guild', 'steel', 500], ['guild', 'mithril', 500], ['guild', 'adamant', 450], ['guild', 'rune', 400],
];

console.log(`row XP ${NEED} from Ranged ${startLevel}; ticks a shot ${SHOT_TICKS.realistic.toFixed(2)} (floor ${SHOT_TICKS.floor.toFixed(2)})`);
for (const a of Object.keys(ARROWS) as Arrow[]) console.log(`${a}: ${xpPerArrow[a].toFixed(0)} XP a shot, ${(1000 / xpPerArrow[a]).toFixed(2)} arrows per 1,000 XP`);
for (const mode of ['realistic', 'floor'] as const) {
    const shotTicks = SHOT_TICKS[mode];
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
    const trips = Math.ceil(work / (BRONZE.ticks / BRONZE.trips));
    console.log(`[${mode}] ${n} arrows ${JSON.stringify(mix)}, ${coins} coins (${(coins / FARM).toFixed(0)} farm ticks), ` +
        `${work.toFixed(0)} work ticks, ${(NEED / work).toFixed(1)} Ranged XP a tick${xp < NEED ? ', STOCK SHORT' : ''}; ` +
        `${trips} trips, ${runeCoins(trips)} coins of teleport runes, ${coins + runeCoins(trips)} coins in all`);
}

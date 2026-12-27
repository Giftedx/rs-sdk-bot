// Combat kit selection, cast/arrow budgeting, and kill-style checks for gathered drops.
import { npcHitChance } from '../combat-admission';
import { gearById } from '../../../knowledge/src/catalog-gear';
import { magicKit, type MagicKit } from '../magic-kit';
import {
    ARROWS,
    ARROWS_PER_KILL,
    BOWS,
    EASY_KILL,
    KILL_SOURCES,
    type Gather,
    type Item,
} from './sources';

export { magicKit, type MagicKit };
export type KillStyle = 'melee' | 'ranged' | 'magic';

function countOwned(owned: readonly Item[]): Map<number, number> {
    const counts = new Map<number, number>();
    for (let i = 0; i < owned.length; i++) {
        const item = owned[i]!;
        counts.set(item.id, (counts.get(item.id) ?? 0) + item.count);
    }
    return counts;
}

// The chance that a strike hits the animal: randominc(attack roll) > randominc(defence roll) (player_combat.rs2:55).
// Attack roll (Magic + 8 + 1 style bonus) * (magic bonus + 64) (player_combat_stat.rs2:75,89); defence roll (npc magic
// + 9) * (magicdefence + 64) (npc_combat.rs2 npc_defence_roll_specific), the same shape as npcHitChance's.
export const strikeHitChance = (id: number, magic: number, magicBonus = 0): number => {
    const src = KILL_SOURCES[id];
    if (!src) return 0;
    return npcHitChance((Math.max(1, magic) + 9) * (magicBonus + 64), src.magic ?? 1, src.magicDefence ?? 0);
};

// Mean and variance of the casts one kill takes. A hit deals randominc(maxhit) (pvm_combat_damage.rs2:85), so a cast
// deals k in 1..maxhit with chance p/(maxhit+1) each and 0 otherwise; the animal dies at the cast whose damage reaches
// its hitpoints left, so damage past that is wasted (player_magic.rs2:224 caps it). Over the hitpoints left h:
// E[h] = (1 + sum_{k<h} q_k E[h-k]) / (1 - q_0) and E[T^2][h] = (2 E[h] - 1 + sum_{k<h} q_k E[T^2][h-k]) / (1 - q_0).
// Dividing hitpoints by the mean hit leaves this overkill out: it under-counts small animals.
export function killCastMoments(hp: number, maxhit: number, pHit: number): { mean: number; variance: number } {
    const m = Math.max(0, Math.floor(maxhit));
    if (hp <= 0) return { mean: 0, variance: 0 };
    if (pHit <= 0 || m === 0) return { mean: Infinity, variance: Infinity };
    const qk = pHit / (m + 1);
    const q0 = 1 - pHit + qk;
    const e = [0], s = [0];
    for (let h = 1; h <= hp; h++) {
        let se = 0, ss = 0;
        for (let k = 1; k <= Math.min(m, h - 1); k++) { se += qk * e[h - k]!; ss += qk * s[h - k]!; }
        e[h] = (1 + se) / (1 - q0);
        s[h] = (2 * e[h]! - 1 + ss) / (1 - q0);
    }
    return { mean: e[hp]!, variance: Math.max(0, s[hp]! - e[hp]! ** 2) };
}

// Two standard deviations over the mean: about 1 series in 40 runs short and takes a refill trip.
const CAST_BUDGET_SD = 2;

// Casts for `kills` kills: the mean plus two standard deviations of the sum. Default Magic 1 and no magic bonus price the
// worst hit chance. The strike goes out every five ticks whether or not the last one landed.
export function castsForKills(id: number, kills: number, maxhit: number, magic = 1, magicBonus = 0): number {
    const src = KILL_SOURCES[id];
    if (!src || kills <= 0) return 0;
    const { mean, variance } = killCastMoments(src.hp, maxhit, strikeHitChance(id, magic, magicBonus));
    return Math.max(kills, Math.ceil(kills * mean + CAST_BUDGET_SD * Math.sqrt(kills * variance)));
}

// Casts a kill takes on average: the runes a fight asks before it starts, so a series that has spent most of its budget
// still takes its next animal. The series budget (castsFor) holds the margin.
export const castsPerKill = (id: number, maxhit: number, magic = 1, magicBonus = 0) => {
    const src = KILL_SOURCES[id];
    if (!src) return 0;
    return Math.max(1, Math.ceil(killCastMoments(src.hp, maxhit, strikeHitChance(id, magic, magicBonus)).mean));
};

// Casts for the series: a chance drop's kills are the attempts the drop may take, so the plan buys runes for the series.
// The series sums its kills' casts, so its margin grows with the square root of the kills, not with the kills.
export const castsFor = (id: number, count: number, maxhit: number, magic = 1, magicBonus = 0) => {
    const src = KILL_SOURCES[id];
    if (!src) return 0;
    const kills = src.chance < 1 ? killAttempts(id, count) : count;
    return castsForKills(id, kills, maxhit, magic, magicBonus);
};

// The arrows are the kind owned in the greatest number (UnderMyKilt: 21 bronze, 19 iron): the shortfall for a long kill
// series is bought, and bronze arrows are the kind most shops sell.
export function rangedKit(owned: readonly Item[], ranged = 99, minimum = ARROWS_PER_KILL): { bow: number; arrows: number } | null {
    const counts = countOwned(owned);
    const have = (id: number) => counts.get(id) ?? 0;
    let kit: { bow: number; arrows: number } | null = null;
    let bestCount = 0;
    for (const arrows of ARROWS) {
        const c = have(arrows);
        if (c < minimum || c <= bestCount) continue;
        // player_ranged.rs2 compares the ammunition tier with the bow, even at Ranged 99.
        const gear = gearById(), tier = gear.get(arrows)?.tier;
        if (tier === undefined) continue;
        const bow = BOWS.find(id => {
            const level = gear.get(id)?.tier;
            return have(id) >= 1 && level !== undefined && tier <= level && level <= ranged;
        });
        if (bow !== undefined) { bestCount = c; kit = { bow, arrows }; }
    }
    return kit;
}

// The drops a kill series takes: its own item and every later kill item of the same animal still short (the four
// beads fall from the same imps, so a red bead lying by a black-bead kill is picked up, not killed for again).
export const sharedDrops = (gathers: readonly Gather[], g: Gather, held: (id: number) => number, targets: ReadonlyMap<number, number>): number[] => [
    g.id,
    ...gathers
        .filter(o => o !== g && o.how === 'kill' && KILL_SOURCES[o.id]?.npcs.some(n => KILL_SOURCES[g.id]?.npcs.includes(n)) && held(o.id) < (targets.get(o.id) ?? held(o.id) + o.count))
        .map(o => o.id),
];

// Kills allowed for `count` items: half again the expected number, plus three misses. A stack drop gives `each` items.
export const killAttempts = (id: number, count: number) =>
    Math.max(
        KILL_SOURCES[id]?.minAttempts ?? 0,
        Math.ceil(count / ((KILL_SOURCES[id]?.chance ?? 1) * (KILL_SOURCES[id]?.each ?? 1)) * 1.5) + 3,
    );

// The style that beats the animal. An easy animal that drops every kill (a chicken, a rat) dies to bare hands and costs
// no arrows or runes, but only for an account with no kit: a wielded bow fires an arrow and a wielded staff with
// autocast casts on every attack, so with a kit the kill is the kit's and its ammunition is budgeted (a staff account's
// bare-hand rat spent the mind runes its bear needed). Otherwise the highest level that beats the animal's combat level wins: melee by the Attack level,
// the bow by Ranged, the strike spell by Magic (Ranged and Magic are 1 without a kit). The sweep's melee is bare-handed,
// so it also needs a Strength level at or above the animal's combat level: an Attack level in the sixties with Strength
// near 1 does not beat a bear or a series of goblins. A drop by chance (goblin mail) is a series of kills and takes the
// stronger style even against an easy animal.
export function killStyle(id: number, attack: number, ranged = 1, magic = 1, strength = attack): KillStyle | null {
    const src = KILL_SOURCES[id];
    if (!src) return null;
    const c = src.combat;
    if (c <= EASY_KILL && src.chance === 1 && ranged <= 1 && magic <= 1) return 'melee';
    const styles: [KillStyle, number][] = [
        ['melee', c < attack && strength >= c ? attack : 0],
        ['ranged', c < ranged ? ranged : 0],
        ['magic', c < magic ? magic : 0],
    ];
    const best = styles.filter(([, level]) => level > 0).sort((a, b) => b[1] - a[1])[0];
    return best ? best[0] : null;
}

// Arrows for the kills: ARROWS_PER_KILL for each drop that comes every kill (a bear's 27 hitpoints), two for each attempt
// of a series of kills whose animal dies to one arrow (a goblin's 5).
export const arrowsFor = (id: number, count: number) =>
    (KILL_SOURCES[id]?.chance ?? 1) < 1 ? 2 * killAttempts(id, count) : (KILL_SOURCES[id]?.arrows ?? ARROWS_PER_KILL) * count;

export const canKill = (id: number, attack: number, ranged = 1, magic = 1, strength = attack) =>
    killStyle(id, attack, ranged, magic, strength) !== null;

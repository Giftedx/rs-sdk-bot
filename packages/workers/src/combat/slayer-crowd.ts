// The price of a Slayer camp that other players hold, in logged-in ticks: stay, wait logged out until players leave, another
// camp of the same task, or a new task from Turael. The players of a camp share its respawns, so the time for a kill grows
// with their number.
// Bench cases: extra:slayer-hellhounds (one player alone), extra:slayer-hellhounds-crowd (ten others in each count) and
// extra:slayer-hellhounds-crowd-leaves (ten others in the first count, then none).
import { cheapestSite } from '../../../core/src/site-census';

/**
 * Each camp by its tile: the mean hitpoints of its monsters and the ticks from one respawn to the next (respawnrate divided
 * by the spawns within 15 tiles; hellhounds: 12 spawns in both chambers). The test reads both from the server data.
 */
export const SLAYER_SITE_STOCK: Readonly<Record<string, readonly [hp: number, interval: number]>> = {
    '2920,3027': [6, 7.4], // monkeys
    '3167,3247': [4, 7.1], // spiders
    '3016,3448': [16, 5.0], // dwarves
    '2586,3475': [32, 10.0], // bats
    '2703,3337': [27, 11.1], // bears
    '2905,9849': [25, 13.3], // ghosts
    '3493,9510': [40, 8.3], // kalphite
    '2659,3478': [49, 12.5], // dogs
    '2954,3500': [12, 4.1], // goblins
    '2470,3274': [69, 30.0], // wolves
    '3096,9900': [24, 11.7], // skeletons
    '3417,3570': [17, 2.0], // crawling hands
    '3433,3552': [22, 3.8], // banshees
    '3485,3489': [60, 4.5], // werewolves
    '3206,3204': [2, 0.3], // rats
    '3029,3305': [8, 12.9], // cows
    '3018,3294': [3, 8.3], // birds
    '3292,3297': [17, 7.1], // scorpions
    '3124,9861': [30, 17.5], // zombies
    '2784,9998': [22, 3.8], // cave crawlers
    '2577,9893': [111, 6.0], // fire giants
    '3059,9568': [70, 20.0], // ice giants
    '3051,9574': [59, 6.0], // ice warriors
    '2838,9559': [79, 10.0], // lesser demons
    '2555,3405': [60, 15.0], // moss giant
    '3112,9837': [35, 5.0], // hill giants
    '2507,3097': [60, 6.0], // ogres
    '2742,10009': [75, 3.8], // basilisks
    '2792,10034': [37, 4.3], // cockatrice
    '2761,10005': [45, 2.3], // pyrefiends
    '2705,10028': [75, 3.0], // jellies
    '3417,3565': [120, 6.0], // bloodveld
    '2701,9775': [67, 5.5], // shadow warriors
    '2848,3678': [90, 12.5], // trolls
    '2896,9766': [50, 20.0], // blue dragons
    '2860,9840': [116, 14.8], // hellhounds
    '2722,10008': [77, 1.4], // turoth
    '2694,9997': [97, 6.0], // kurask
    '2515,10020': [86, 3.2], // dagannoth
    '2914,3046': [50, 7.5], // spiders
    '2375,3432': [34, 6.7], // birds
};

/**
 * One other player takes this share of our own part of the respawns. Live DeadHaggis on hellhounds: 86 ticks a kill beside 5.9
 * other players and 125 beside 9.3 (1,200 and 1,000 ticks of its tick record); 14.8 * (1 + 0.8 * others) gives 85 and 125.
 */
export const CROWD_SHARE = 0.8;
/** Slayer XP for each tick of a whole 1-99 row (998,458 XP in about 61,500 ticks). */
export const SLAYER_XP_PER_TICK = 16;
/** Ticks that one skipped task loses against the mean row: Turael's own task gives 9,035 XP in 1,030 ticks with its trip. */
export const SLAYER_SKIP_LOSS = 505;
/** The least mean player count that is a crowd: one other player for half of the time. */
const COMPANY = 0.5;
/** The skip must win by this factor, because it cannot be undone and the player count moves. */
const SKIP_MARGIN = 1.25;

type Tile = { readonly x: number; readonly z: number };
const stockOf = (site: Tile) => SLAYER_SITE_STOCK[`${site.x},${site.z}`];

/** Ticks for one own kill beside `others` players: the fight (4 ticks and 2.6 HP a tick), or the wait for our share. */
export function slayerKillTicks(site: Tile, others: number): number {
    const stock = stockOf(site);
    if (!stock) return 0;
    return Math.max(4 + stock[0] / 2.6, stock[1] * (1 + CROWD_SHARE * others));
}

/** Ticks that `left` kills at this camp lose against the mean row; negative for a camp that gives more XP a tick. */
export function slayerCampLoss(site: Tile, left: number, others: number, waited = 0): number {
    const stock = stockOf(site);
    return stock ? left * (Math.max(waited, slayerKillTicks(site, others)) - 10 * stock[0] / SLAYER_XP_PER_TICK) : 0;
}

/** Whether a new task from Turael costs less than the rest of this one. Only a camp with other players can cost that much. */
export const crowdLeaves = (site: Tile, left: number, others: number, waited = 0): boolean =>
    others >= COMPANY && slayerCampLoss(site, left, others, waited) > SKIP_MARGIN * SLAYER_SKIP_LOSS;

/** The wait must save this many ticks: a relog costs 6 on each board, and the logout and the login take about 25. */
const CROWD_WAIT_GAIN = 150;

/**
 * Ticks that `left` kills lose to the other players against the same camp with nobody in it. One kill with its walk takes
 * 4 ticks and one for each 2 HP: 62 ticks a hellhound, 60 a fire giant and 43 a lesser demon, live and in practice.
 */
export function crowdDelay(site: Tile, left: number, others: number): number {
    const stock = stockOf(site);
    return stock ? left * Math.max(0, stock[1] * (1 + CROWD_SHARE * others) - 4 - stock[0] / 2) : 0;
}

/** Whether to wait logged out before the walk to this camp: logged-out time costs no board tick. */
export const crowdWaits = (site: Tile, left: number, others: number): boolean =>
    others >= COMPANY && crowdDelay(site, left, others) > CROWD_WAIT_GAIN;

export const CROWD_LOOK_MS = 30_000;
/** 30 minutes of looks. After them the crowd rule decides as before. */
export const CROWD_MAX_LOOKS = 60;
/** Good counts in a row that end the wait: a player that banks is away for one or two. */
export const CROWD_CLEAR_LOOKS = 3;

export type CrowdWait = { end: 'clear' | 'timeout' | 'feed-error' | 'stopped'; looks: number; others: number };

/** Counts the players of a camp until `holds` is false for CROWD_CLEAR_LOOKS counts. The caller is logged out. */
export async function waitCrowdGone(o: {
    others: number;
    count: () => Promise<number | null>;
    holds: (others: number) => boolean;
    sleep: (ms: number) => Promise<unknown>;
    stop: () => boolean;
}): Promise<CrowdWait> {
    let others = o.others, clear = 0;
    for (let looks = 1; ; looks++) {
        await o.sleep(CROWD_LOOK_MS);
        if (o.stop()) return { end: 'stopped', looks, others };
        const now = await o.count();
        if (now === null) return { end: 'feed-error', looks, others };
        others = now;
        clear = o.holds(others) ? 0 : clear + 1;
        if (clear >= CROWD_CLEAR_LOOKS) return { end: 'clear', looks, others };
        if (looks >= CROWD_MAX_LOOKS) return { end: 'timeout', looks, others };
    }
}

/** The camp of a task with the lowest price: its kills, plus the ticks to earn the XP that weaker monsters do not give. */
export function pickSlayerSite<T extends Tile>(sites: readonly T[], others: readonly number[], left: number): number {
    const worth = sites.map(site => 10 * (stockOf(site)?.[0] ?? 0) / SLAYER_XP_PER_TICK), top = Math.max(...worth);
    const price: Record<string, number> = Object.fromEntries(sites.map((site, i) => [String(i), left * (slayerKillTicks(site, others[i] ?? 0) + top - worth[i]!)]));
    return Number(cheapestSite<string>(price, '0'));
}

/**
 * Whether a stop in the credit comes from the other players. Own hits worth two monsters with no credit are a worker or
 * server fault, whoever stands there, and so is an empty camp with nobody in it.
 */
export const isCrowdStall = (site: Tile, others: number, ownDamage: number): boolean =>
    others >= COMPANY && ownDamage < 2 * (stockOf(site)?.[0] ?? 0);

/** A mean of the player count over about 50 ticks: players bank, die and walk between the chambers. */
export const meanOthers = (mean: number | undefined, now: number): number => mean === undefined ? now : mean + (now - mean) / 50;

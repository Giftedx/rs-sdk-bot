import type { StyleTab } from '../../../core/src/open-board-style';

// The server keeps the failed lock count across logouts. A resumed stage 6 may already have two failures.
export function safeLockPick(failures: number, resumed: boolean, guardNear: boolean) {
    return !guardNear || (!resumed && failures < 2);
}

/** Up to 24 dry scimitar swings and a hard limit even when other combat grants XP. */
export function captainFightActive(elapsed: number, dry: number) {
    return elapsed < 480 && dry < 96;
}

/** The assisted opening has Attack from Vampire Slayer but starts the duel at Strength 1. */
export function captainStyle(tab: StyleTab | null | undefined, trainStrength: boolean) {
    if (!trainStrength || !tab?.known) return undefined;
    const target = tab.styles.find(s => s.trainsSkills.length === 1 && s.trainsSkills[0] === 'Strength');
    return target?.index === tab.currentStyle ? undefined : target?.index;
}

/** The skills Irena offers after The Tourist Trap (irena.rs2 irena_xpreward), two picks of 46,500 XP each. */
export const TOURIST_TRAP_SKILLS = ['fletching', 'agility', 'smithing', 'thieving'] as const;

/** The two picks from TOURIST_TRAP_PICKS=<skill>,<skill>; Agility twice when unset. */
export function touristTrapPicks(env: Record<string, string | undefined>): [string, string] {
    const picks = (env.TOURIST_TRAP_PICKS ?? 'agility,agility').split(',').map(v => v.trim().toLowerCase());
    if (picks.length !== 2 || !picks.every(p => (TOURIST_TRAP_SKILLS as readonly string[]).includes(p))) {
        throw Error(`TOURIST_TRAP_PICKS must name two of ${TOURIST_TRAP_SKILLS.join(', ')}: ${env.TOURIST_TRAP_PICKS}`);
    }
    return [picks[0]!, picks[1]!];
}

/** A dialog matcher for the next pick: `made` is the count of picks the server confirmed ("You advance your stat in"). */
export function nextPickMatcher(picks: readonly [string, string], made: () => number): RegExp {
    return { test: (t: string) => new RegExp(`^${picks[Math.min(made(), 1)]}`, 'i').test(t) } as unknown as RegExp;
}

/**
 * The coins for a stop at Shantay that buys the feathers of a second try and the pass (5). 110 feathers cost 1,140 coins from a
 * shelf that they empty, which is the highest price that they can have.
 */
export const TRAP_GOODS_COINS = 1150;
/** The coins for a stop that needs the pass alone, or five bronze bars and the pass. */
export const TRAP_PASS_COINS = 100;

/** The coins to take from the chest of Shantay, so that the pack holds `need` when it leaves. */
export const trapCoinTake = (held: number, stock: number, need: number): number => Math.max(0, Math.min(stock, need - held));

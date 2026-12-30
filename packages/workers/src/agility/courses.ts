// Agility course definitions, progressive tier selection, resume positions, and obstacle settlement rules.
import { xpForLevel } from '../../../core/src/xp-curve';
import type { Session } from '../../../core/src/inprocess';
import { waitTicks, waitUntil } from '../../../core/src/ticks';
import { canonicalCourseName, type AgilityCourseId, type AgilityOptions, type Course, type CourseDefinition, type Step } from './types';

export type Pos = { worldX: number; worldZ: number; level: number };

export const COURSES: Record<Course, CourseDefinition> = {
    gnome: {
        start: { x: 2474, z: 3437 },
        steps: [
            { name: 'log', id: 2295, x: 2474, z: 3435 },
            { name: 'net', id: 2285, x: 2473, z: 3425 },
            { name: 'branch', id: 2313, x: 2473, z: 3422 },
            { name: 'rope', id: 2312, x: 2478, z: 3420 },
            { name: 'treedown', id: 2314, x: 2486, z: 3419 },
            { name: 'net2', id: 2286, x: 2483, z: 3426 },
            // Each pipe has its own lock (gnome_course.rs2: gnome_obstacle_pipe_used and gnome_obstacle_pipe_used2).
            { name: 'pipe', id: 154, x: 2484, z: 3431, alt: [{ id: 4058, x: 2487, z: 3431 }], lock: 12 },
        ],
    },
    barbarian: {
        start: { x: 2552, z: 3561 },
        pit: { name: 'pit', id: 1755, x: 2547, z: 9951 },
        steps: [
            { name: 'ropeswing', id: 2282, x: 2551, z: 3550, startPos: { x: 2551, z: 3554 } },
            { name: 'log', id: 2294, x: 2550, z: 3546 },
            { name: 'net', id: 2284, x: 2538, z: 3545, approach: { x: 2539, z: 3546 } },
            { name: 'ledge', id: 2302, x: 2535, z: 3547 },
            { name: 'ladder', id: 3205, x: 2532, z: 3545, zero: true },
            { name: 'wall1', id: 1948, x: 2536, z: 3553, approach: { x: 2535, z: 3553 } },
            { name: 'wall2', id: 1948, x: 2539, z: 3553 },
            { name: 'wall3', id: 1948, x: 2542, z: 3553 },
        ],
    },
    wilderness: {
        start: { x: 2998, z: 3916 },
        pit: { name: 'pit', id: 1755, x: 3005, z: 10363 },
        steps: [
            { name: 'pipe', id: 2288, x: 3004, z: 3938, approach: { x: 3004, z: 3937 } },
            { name: 'ropeswing', id: 2283, x: 3005, z: 3952, startPos: { x: 3005, z: 3953 } },
            { name: 'stones', id: 2311, x: 3001, z: 3960 },
            { name: 'log', id: 2297, x: 3001, z: 3945 },
            {
                name: 'rocks',
                id: 2328,
                x: 2994,
                z: 3936,
                zero: true,
                alt: [
                    { id: 2328, x: 2993, z: 3936 },
                    { id: 2328, x: 2995, z: 3936 },
                ],
            },
        ],
    },
};

export const BRIMHAVEN_ARENA = {
    entry: { x: 2808, z: 3191, level: 0 },
    clerkTile: { x: 2807, z: 3190, level: 0 },
    traderTile: { x: 2811, z: 3192, level: 0 },
    ladderDown: { id: 3617, x: 2809, z: 3194, level: 0 },
    ladderUp: { id: 3618, x: 2805, z: 9590, level: 3 },
    spawnInside: { x: 2805, z: 9590, level: 3 },
    bounds: { x1: 2752, x2: 2815, z1: 9536, z2: 9599 },
    varpId: 309,
    paidBitMask: 2,
    clerkId: 437,
    feeCoins: 200,
    ticketId: 2996,
    climbRopeId: 3610,
    pillarLocIds: [3608, 3581] as readonly number[],
    obstacleMinLevel: new Map<number, number>([
        [3583, 20], // agilityarena_handholds
    ]),
    obstacleIds: new Set([3565, 3570, 3571, 3572, 3553, 3555, 3557, 3551, 3559, 3561, 3564, 3566, 3578, 3583]),
    platformX: [2761, 2772, 2783, 2794, 2805] as readonly number[],
    platformZ: [9546, 9557, 9568, 9579, 9590] as readonly number[],
} as const;

export const SUPPORTED_AGILITY_COURSES = ['gnome', 'barbarian', 'wilderness', 'brimhaven', 'progressive'] as const;

export function progressiveCourseForLevel(
    level: number,
    options: { barcrawl?: number; potion?: boolean } = {},
): Course {
    if (level >= 52 || (options.potion && level >= 49)) return 'wilderness';
    if (level >= 35 && options.barcrawl === 2) return 'barbarian';
    return 'gnome';
}

export function agilityOptions(
    course: string,
    target: string,
    env: Record<string, string | undefined> = process.env,
): AgilityOptions {
    const normalized = canonicalCourseName(course);
    if (normalized === 'ape-atoll') {
        throw Error('ape-atoll agility course is unsupported on this rev-289 server');
    }
    if (!['gnome', 'barbarian', 'wilderness', 'brimhaven', 'progressive'].includes(normalized)) {
        throw Error('unknown agility course');
    }
    const integer = (value: string | undefined, fallback: number, max: number) => {
        const n = Number(value ?? fallback);
        if (!Number.isSafeInteger(n) || n < 1 || n > max) throw Error('invalid agility target or budget');
        return n;
    };
    return {
        course: normalized as AgilityCourseId,
        target: integer(target, 0, 99),
        maxLaps: integer(env.AGI_MAX_LAPS ?? env.MAX_LAPS, 1000, 100000),
        maxTicks: integer(env.AGI_MAX_TICKS ?? env.CAP, 10000, 1000000),
        progressTicks: integer(env.AGI_PROGRESS_TICKS, 150, 10000),
        entryTicks: integer(env.AGI_ENTRY_TICKS, 2000, 100000),
        potion: env.AGI_POTION === '1',
        weave: env.AGI_WEAVE !== '0',
        ...(env.AGI_END_GROUND === '1' ? { endOnGround: true } : {}),
        ...(env.AGI_ALCH_IDS ? { alchIds: env.AGI_ALCH_IDS.split(',').map(Number).filter(n => Number.isSafeInteger(n) && n > 0) } : {}),
    };
}

export function agilityPreflight(o: AgilityOptions, base: number, current: number): string | null {
    if (o.course === 'ape-atoll') return 'ape-atoll agility course is unsupported on this rev-289 server';
    if (!Number.isFinite(base) || base < 1 || !Number.isFinite(current) || current < 1) return 'agility state unknown';
    if (base >= o.target && !o.stopOnMaxLaps && !o.endOnGround) return 'already at target';
    if (o.course === 'barbarian' && (current < 35 || o.barcrawl !== 2)) {
        return 'barbarian requires level 35 and observed completed Barcrawl';
    }
    if (o.course === 'wilderness' && current < 52 && !(o.potion && current >= 49)) {
        return 'wilderness requires entry level 52';
    }
    return null;
}

export function inBrimhavenArena(p: Pos): boolean {
    const b = BRIMHAVEN_ARENA.bounds;
    return p.level === 3 && p.worldX >= b.x1 && p.worldX <= b.x2 && p.worldZ >= b.z1 && p.worldZ <= b.z2;
}

export function inBrimhavenPit(p: Pos): boolean {
    const b = BRIMHAVEN_ARENA.bounds;
    return p.level === 0 && p.worldX >= b.x1 && p.worldX <= b.x2 && p.worldZ >= b.z1 && p.worldZ <= b.z2;
}

export function onCourse(c: Course | 'brimhaven', p: Pos): boolean {
    if (c === 'brimhaven') return inBrimhavenArena(p);
    const [x, z, w, h] = c === 'gnome' ? [2465, 3410, 30, 35] : c === 'barbarian' ? [2528, 3540, 30, 18] : [2988, 3930, 22, 40];
    return p.level >= 0
        && p.level <= (c === 'gnome' ? 2 : c === 'barbarian' ? 1 : 0)
        && p.worldX >= x
        && p.worldX <= x + w
        && p.worldZ >= z
        && p.worldZ <= z + h;
}

/**
 * The ground between the log and the rocks of the Wilderness course, and the log, which ends there. Its skeletons
 * (m46_61.jm2 npc 92) attack, and the server takes no logout for 16 ticks after a hit. No monster crosses an obstacle.
 */
export const bySkeletons = (p: Pos): boolean => p.level === 0 && p.worldZ >= 3936 && p.worldZ <= 3950
    && p.worldX >= 2985 && (p.worldX <= 2997 || (p.worldZ === 3945 && p.worldX <= 3001));
/** The ticks for the walk to the rocks and the climb, with the clicks that the server drops on the log. */
const ROCKS_TICKS = 40;
/**
 * Puts an account on the Wilderness course where the skeletons do not reach it, and tells if it stands there. A click on
 * the log that the server still carries out would walk the account to them, so a walk to the own tile takes its place.
 * From their ground the rocks lead to the start of the course (wilderness_course.rs2 wilderness_rocks: no slip).
 */
export async function leaveSkeletons(s: Pick<Session, 'sdk' | 'direct' | 'tick' | 'onTick' | 'ended'>): Promise<boolean> {
    const at = (): (Pos & { isDead?: boolean }) | undefined => s.sdk.getState()?.player as never;
    const here = at();
    if (!here || !onCourse('wilderness', here)) return false;
    if (!bySkeletons(here)) {
        await s.direct({ type: 'walkTo', x: here.worldX, z: here.worldZ, running: true, reason: 'SDK' });
        await waitTicks(s as Session, 2);
    }
    const until = s.tick() + ROCKS_TICKS, rocks = COURSES.wilderness.steps.find(step => step.name === 'rocks')!;
    for (;;) {
        const p = at();
        if (!p || p.isDead) return false;
        if (!bySkeletons(p)) return true;
        if (s.tick() >= until) return false;
        const x = Math.min(2995, Math.max(2993, p.worldX));
        await s.direct({ type: 'interactLoc', x, z: rocks.z, locId: rocks.id, optionIndex: 1, reason: 'SDK' });
        await waitUntil(s as Session, () => { const now = at(); return !now || !bySkeletons(now); }, { timeoutTicks: 6 });
    }
}

// Read the next reachable obstacle from the actual landing tile, including saves after a fall.
// Transient obstacle tiles never count as a completed action; runAgility waits for effects.
export function resumeStep(c: Course, p: Pos): number {
    if (c === 'gnome') {
        if (p.level === 2) return p.worldX < 2483 ? 3 : 4;
        if (p.level === 1) return 2;
        if (p.worldZ >= 3433) return 0;
        if (p.worldZ >= 3427) return p.worldX >= 2480 ? 6 : 1;
        return p.worldX >= 2480 ? 5 : 1;
    }
    if (c === 'barbarian') {
        if (p.level === 1) return p.worldX <= 2533 ? 4 : 3;
        if (p.worldZ >= 3552) {
            if (p.worldX < 2537) return 5;
            if (p.worldX < 2540) return 6;
            if (p.worldX < 2543) return 7;
            return 0;
        }
        if (p.worldX <= 2533) return 5;
        if (p.worldX < 2546) return 2;
        return 1;
    }
    if (p.worldZ <= 3938) return 0;
    if (p.worldX <= 2994 && p.worldZ <= 3946) return 4;
    if (p.worldZ >= 3959) return p.worldX >= 3002 ? 2 : 3;
    if (p.worldZ >= 3955) return 2;
    return 1;
}

export const AGILITY_FOOD_PATTERN = /^(lobster|swordfish|shark|trout|salmon|tuna|shrimp|shrimps|cooked meat|bread|banana|cheese|cake|2\/3 cake|slice of cake)$/i;

// consume.rs2 player_consume_item sets %eat_delay = map_clock + 2 and discards any earlier eat.
export const EAT_DELAY_TICKS = 2;
export function eatReady(lastEffectTick: number, nowTick: number): boolean {
    return nowTick > lastEffectTick + EAT_DELAY_TICKS;
}

export const OBSTACLE_SETTLE = { quietTicks: 1, maxTicks: 40 };

// Server %wilderness_course_progress progression (wilderness_course.rs2:170-178).
export const WILDERNESS_PROGRESS_ORDER: Readonly<Record<string, number>> = {
    pipe: 1,
    ropeswing: 2,
    stones: 3,
    log: 4,
    rocks: 5,
};

/** Agility XP of one lap of the Wilderness course, and of its ridge one way (wilderness_course.rs2 at the server's 25x). */
export const WILDERNESS_LAP_XP = 14_285, WILDERNESS_RIDGE_XP = 375;
/** Agility XP that the quests from Underground Pass to Troll Romance and the Fremennik Trials give at their ends, by journal name. */
export const QUEST_AGILITY_XP: Readonly<Record<string, number>> = { 'Underground Pass': 75_000, Regicide: 343_750, 'Troll Romance': 200_000, 'The Fremennik Trials': 70_310 };
/** The obstacles inside those quests gave 7,075 XP and more in six route runs (seeds 7, 8 and 9). */
export const QUEST_OBSTACLE_AGILITY_XP = 6_500;

/** Agility XP still to come from quests: `done` tells whether a quest is complete, and a quest of `late` comes too late to count. */
export function pendingQuestAgilityXp(done: (quest: string) => boolean, late: ReadonlySet<string> = new Set()): number {
    const open = Object.entries(QUEST_AGILITY_XP).filter(([name]) => !done(name) && !late.has(name));
    return open.length ? open.reduce((sum, [, xp]) => sum + xp, QUEST_OBSTACLE_AGILITY_XP) : 0;
}

/** The laps of the Wilderness course from `xp` to `toLevel` when `pending` XP still comes from quests and the ridge is crossed `crossings` more times. */
export function wildernessLapsTo(xp: number, toLevel: number, pending: number, crossings = 0): number {
    return Math.max(0, Math.ceil((xpForLevel(toLevel) - xp - pending - crossings * WILDERNESS_RIDGE_XP) / WILDERNESS_LAP_XP));
}

export function nextWildernessProgress(progress: number, stepName: string): number {
    const n = WILDERNESS_PROGRESS_ORDER[stepName] ?? 0;
    if (n <= 0) return progress;
    const v = progress + 1 >= n ? n : progress;
    return v === 5 ? 0 : v;
}

// Pick the nearest loc instance when alt coordinates exist; orthogonal adjacency scores 0, breaking Chebyshev ties by Manhattan distance.
export function resolveStepTarget(step: Step, p: Pos): { id: number; x: number; z: number } {
    if (!step.alt?.length) return { id: step.id, x: step.x, z: step.z };
    const candidates = [{ id: step.id, x: step.x, z: step.z }, ...step.alt];
    const score = (c: { x: number; z: number }) => {
        const dx = Math.abs(c.x - p.worldX);
        const dz = Math.abs(c.z - p.worldZ);
        return { primary: dx + dz === 1 ? 0 : Math.max(dx, dz), manhattan: dx + dz };
    };
    let best = candidates[0]!;
    let bestScore = score(best);
    for (let k = 1; k < candidates.length; k++) {
        const cand = candidates[k]!;
        const s = score(cand);
        if (s.primary < bestScore.primary || (s.primary === bestScore.primary && s.manhattan < bestScore.manhattan)) {
            best = cand;
            bestScore = s;
        }
    }
    return best;
}

/** The tiles north of the mouth of a pipe that a player inside it stands on. */
export const PIPE_DEPTH = 6;

/**
 * The target of an obstacle that holds one player at a time: the one where the player can enter first. `entered` has the
 * tick of the last entry of another player for the x of each target. The nearest target wins a tie.
 */
export function freeStepTarget(step: Step, p: Pos, tick: number, entered: ReadonlyMap<number, number>): { id: number; x: number; z: number } {
    const nearest = resolveStepTarget(step, p);
    if (step.lock === undefined || !step.alt?.length) return nearest;
    const enters = (c: { x: number; z: number }) => Math.max(
        tick + Math.ceil(Math.max(Math.abs(c.x - p.worldX), Math.abs(c.z - 1 - p.worldZ)) / 2),
        (entered.get(c.x) ?? -Infinity) + step.lock! + 1,
    );
    return [step, ...step.alt].reduce<{ id: number; x: number; z: number }>((best, c) => enters(c) < enters(best) ? { id: c.id, x: c.x, z: c.z } : best, nearest);
}

// Pre-step alignment tile before interactLoc:
// - Ropeswings: step onto $start_pos so distance(coord, $start_pos) === 0 skips p_delay($delay).
// - Barbarian net: required walk around to east side (2539, 3546) when west of net (x <= 2538, barbarian_course.rs2:69).
// - Wilderness pipe / Barbarian wall1: walk toward aligned entry tile until within 1 run tick of direct aligned routing.
export function stepApproachTile(course: Course, step: Step, p: Pos): { x: number; z: number; required?: boolean } | null {
    if (p.level !== 0) return null;
    if (step.startPos) {
        return p.worldX === step.startPos.x && p.worldZ === step.startPos.z ? null : step.startPos;
    }
    if (!step.approach) return null;
    if (course === 'barbarian' && step.name === 'net') {
        return p.worldX <= step.x ? { ...step.approach, required: true } : null;
    }
    if (course === 'wilderness' && step.name === 'pipe') {
        if (p.worldZ <= 3937 && p.worldX <= 3004 && Math.max(Math.abs(p.worldX - 3004), Math.abs(p.worldZ - 3937)) <= 2) {
            return null;
        }
        return step.approach;
    }
    if (course === 'barbarian' && step.name === 'wall1') {
        if (
            (p.worldX === 2535 && p.worldZ === 3553)
            || (p.worldX >= 2533 && p.worldX <= 2534 && p.worldZ >= 3552 && p.worldZ <= 3554)
        ) {
            return null;
        }
        return step.approach;
    }
    return p.worldX === step.approach.x && p.worldZ === step.approach.z ? null : step.approach;
}

export function wildernessStarted(name: string, p: Pos): boolean {
    if (p.level !== 0) return false;
    switch (name) {
        case 'pipe':
            return p.worldX === 3004 && p.worldZ >= 3940 && p.worldZ <= 3950;
        case 'ropeswing':
            // Strictly north of $start_pos (3005, 3953) so pre-stepping onto $start_pos does not trigger early pre-clicks.
            return p.worldX === 3005 && p.worldZ >= 3954 && p.worldZ <= 3958;
        case 'stones':
            return p.worldZ === 3960 && p.worldX >= 2996 && p.worldX <= 3001;
        case 'log':
            return p.worldZ === 3945 && p.worldX >= 2994 && p.worldX <= 3002;
        case 'rocks':
            return p.worldX >= 2993 && p.worldX <= 2995 && p.worldZ >= 3933 && p.worldZ <= 3936;
        default:
            return false;
    }
}

// Same-plane Gnome obstacle progress predicates; plane-changing obstacles (net, branch, treedown) always return false.
export function gnomeStarted(name: string, p: Pos): boolean {
    switch (name) {
        case 'log':
            return p.level === 0 && p.worldX === 2474 && p.worldZ >= 3429 && p.worldZ <= 3435;
        case 'rope':
            return p.level === 2 && p.worldZ === 3420 && p.worldX >= 2478 && p.worldX <= 2483;
        case 'net2':
            return p.level === 0 && p.worldX >= 2483 && p.worldX <= 2488 && p.worldZ >= 3426 && p.worldZ <= 3427;
        case 'pipe':
            return p.level === 0 && (p.worldX === 2484 || p.worldX === 2487) && p.worldZ >= 3431 && p.worldZ <= 3437;
        default:
            return false;
    }
}

// Same-plane Barbarian obstacle progress predicates; plane-changing obstacles (net, ladder) always return false.
export function barbarianStarted(name: string, p: Pos): boolean {
    switch (name) {
        case 'ropeswing':
            // Strictly south of $start_pos (2551, 3554) so pre-stepping onto $start_pos does not trigger early pre-clicks.
            return p.level === 0 && p.worldX === 2551 && p.worldZ >= 3549 && p.worldZ <= 3553;
        case 'log':
            return p.level === 0 && p.worldZ === 3546 && p.worldX >= 2541 && p.worldX <= 2550;
        case 'ledge':
            return p.level === 1 && ((p.worldZ === 3547 && p.worldX >= 2532 && p.worldX <= 2535) || (p.worldX === 2532 && p.worldZ === 3546));
        case 'wall1':
            return p.level === 0 && p.worldZ === 3553 && p.worldX >= 2536 && p.worldX <= 2537;
        case 'wall2':
            return p.level === 0 && p.worldZ === 3553 && p.worldX >= 2539 && p.worldX <= 2540;
        case 'wall3':
            return p.level === 0 && p.worldZ === 3553 && p.worldX >= 2542 && p.worldX <= 2543;
        default:
            return false;
    }
}

export function courseStarted(course: Course, name: string, p: Pos): boolean {
    if (course === 'wilderness') return wildernessStarted(name, p);
    if (course === 'gnome') return gnomeStarted(name, p);
    return barbarianStarted(name, p);
}

export function brimhavenPlatformZone(p: Pos): string {
    const ix = Math.round((p.worldX - BRIMHAVEN_ARENA.platformX[0]!) / 11);
    const iz = Math.round((p.worldZ - BRIMHAVEN_ARENA.platformZ[0]!) / 11);
    return `${ix},${iz}`;
}

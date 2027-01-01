// The players who can attack an account on the Wilderness Agility course. The course lies at Wilderness level 56, and a
// fight needs a difference of at most that many combat levels (pvp_combat.rs2 pvp_level_check). A new account has combat
// level 8, so a player above level 64 cannot attack it: neither the strong killers near the course nor their spells.
import type { Session } from '../packages/core/src/inprocess';
import { wildLevel } from '../packages/workers/src/combat/survivability';
import { CLONE_NAMES } from '../packages/workers/src/pvp/pk-gang-clone';
import { playersIn, playersInView, siteBox, type RosterRow } from '../packages/core/src/site-census';

/** The way from Edgeville to the gate of the course, and the tiles around it that a killer crosses in about 10 seconds. */
const WAY: readonly (readonly [number, number])[] = [[3100, 3560], [3100, 3690], [3040, 3820], [3012, 3904], [2998, 3916]], WAY_TILES = 26, WAY_FROM_Z = 3640;
/** The Wilderness level of the course. */
const COURSE_LEVEL = 56;

/**
 * The gate, the ridge and the course. A killer comes over the ridge only: in 63 trips on 31 December Goondelf crossed it once,
 * 56 seconds after its jump, and mostly turned back at the gate. So its jump alone does not end the laps. Its freeze spell
 * reaches 10 tiles, so it counts from KILLER_Z on, 20 seconds or more before that reach.
 */
const COURSE_VIEW = 14, KILLER_Z = 3890;
export const atCourse = (p: { worldX: number; worldZ: number }): boolean => p.worldZ >= 3885 && p.worldZ <= 3975 && p.worldX >= 2980 && p.worldX <= 3030;

function wayDistance(x: number, z: number): number {
    let best = Infinity;
    for (let i = 1; i < WAY.length; i++) {
        const [ax, az] = WAY[i - 1]!, [bx, bz] = WAY[i]!;
        const t = Math.max(0, Math.min(1, ((x - ax) * (bx - ax) + (z - az) * (bz - az)) / ((bx - ax) ** 2 + (bz - az) ** 2)));
        best = Math.min(best, Math.max(Math.abs(x - ax - t * (bx - ax)), Math.abs(z - az - t * (bz - az))));
    }
    return best;
}
/** True on the way to the course, its gate and the course. */
export const onCourseWay = (p: { worldX: number; worldZ: number; level: number }): boolean =>
    p.level === 0 && p.worldZ >= WAY_FROM_Z && p.worldZ <= 3990 && p.worldX >= 2960 && wayDistance(p.worldX, p.worldZ) <= WAY_TILES
    || p.level === 0 && p.worldZ >= 3904 && p.worldZ <= 3990 && p.worldX >= 2980 && p.worldX <= 3030;

/** A roster older than this says nothing. */
const FRESH_MS = 15_000;

export class WildWatch {
    private rows: RosterRow[] = [];
    private at = -Infinity;
    private readonly end: () => void;
    private readonly expectsRoster: boolean;

    /** `follow` gives the rosters of the world feed; without it the account knows only the players in its view. */
    constructor(private readonly exclude: ReadonlySet<string>, follow?: (accept: (rows: RosterRow[]) => void) => () => void, private readonly now: () => number = Date.now) {
        this.expectsRoster = !!follow;
        this.end = follow?.(rows => { this.rows = rows; this.at = this.now(); }) ?? (() => {});
    }

    /** The names of the players near the course who can attack an account of combat level `combat`. */
    hunters(state: Parameters<typeof playersInView>[0], combat: number | undefined): string[] {
        const feed = this.now() - this.at <= FRESH_MS ? this.rows : [];
        return [...new Set(playersIn([...playersInView(state), ...feed], siteBox('wild-laps', combat), this.exclude))];
    }

    /**
     * The hunters of the course and of the way to it. The combat levels are compared at the Wilderness level of the course,
     * not at that of the tile: Goondelf stood 5 tiles from HaggisMaxed at level 33, where it could not attack, and killed it
     * one level further north.
     */
    wayHunters(state: Parameters<typeof playersInView>[0], combat: number, me?: { worldX: number; worldZ: number }): string[] {
        const feed = this.now() - this.at <= FRESH_MS ? this.rows : [];
        if (me && atCourse(me)) {
            const close = [...playersInView(state), ...feed].filter(([, name, x, z, level, other]) => level === 0
                && Math.abs(other - combat) <= COURSE_LEVEL && !this.exclude.has(String(name).toLowerCase())
                && (z >= KILLER_Z && z <= 3975 && x >= 2940 && x <= 3030 || Math.max(Math.abs(x - me.worldX), Math.abs(z - me.worldZ)) <= COURSE_VIEW));
            return [...new Set(close.map(r => String(r[1])))];
        }
        const out = new Set(this.hunters(state, combat));
        for (const [, name, x, z, level, other] of [...playersInView(state), ...feed]) {
            // The hunter gang comes for the account, so it counts everywhere. Another player counts within 20 tiles of a level
            // where it can attack: a miner on its way home stopped HaggisMaxed at level 16 for 66 ticks.
            const reach = CLONE_NAMES.some(n => String(name).toLowerCase() === n) ? COURSE_LEVEL : wildLevel(x, z + 20);
            if (level === 0 && z >= WAY_FROM_Z && z <= 3990 && Math.abs(other - combat) <= reach && wayDistance(x, z) <= WAY_TILES
                && !this.exclude.has(String(name).toLowerCase())) out.add(String(name));
        }
        return [...out];
    }

    /** The wild-laps box covers the Deserted Keep landing, its web and the way west to the gate.
     * A live account needs a fresh roster before the lever or a return to this route. */
    soloHunters(state: Parameters<typeof playersInView>[0], combat: number | undefined): string[] {
        if (this.expectsRoster && !this.fresh()) return ['roster unavailable'];
        return this.hunters(state, combat);
    }

    /** The combat level of a player in the feed. */
    combatOf(name: string): number | undefined { return this.rows.find(r => r[1] === name)?.[5]; }

    /** False while the feed gives no rosters: then the account sees a killer only in its view, about 5 seconds before the first hit. */
    fresh(): boolean { return this.now() - this.at <= FRESH_MS; }

    of(s: Session): string[] {
        const st = s.sdk.getState();
        return this.hunters(st as never, (st?.player as { combatLevel?: number } | undefined)?.combatLevel);
    }

    /** Waits logged out until no such player was seen for `quietMs`, at most `maxMs`. With no feed it waits `quietMs`. `way`: the
     *  way to the course counts too, and a feed that is silent is no quiet time. */
    async clear(combat: number | undefined, quietMs = 60_000, maxMs = 30 * 60_000, sleep: (ms: number) => Promise<unknown> = ms => Bun.sleep(ms), way: boolean | 'solo' = false): Promise<void> {
        const start = this.now();
        let since = start;
        while (this.now() - since < quietMs && this.now() - start < maxMs) {
            await sleep(1000);
            if (way === 'solo') {
                if (this.soloHunters(null, combat).length) since = this.now();
            } else if (way && !this.fresh() || (way && combat !== undefined ? this.wayHunters(null, combat) : this.hunters(null, combat)).length) since = this.now();
        }
        if (way === 'solo' && this.now() - since < quietMs) throw Error('Wilderness approach did not clear');
    }

    stop(): void { this.end(); }
}

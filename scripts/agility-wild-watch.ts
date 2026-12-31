// The players who can attack an account on the Wilderness Agility course. The course lies at Wilderness level 56, and a
// fight needs a difference of at most that many combat levels (pvp_combat.rs2 pvp_level_check). A new account has combat
// level 8, so a player above level 64 cannot attack it: neither the strong killers near the course nor their spells.
import type { Session } from '../packages/core/src/inprocess';
import { playersIn, playersInView, siteBox, type RosterRow } from '../packages/core/src/site-census';

/** A roster older than this says nothing. */
const FRESH_MS = 15_000;

export class WildWatch {
    private rows: RosterRow[] = [];
    private at = -Infinity;
    private readonly end: () => void;

    /** `follow` gives the rosters of the world feed; without it the account knows only the players in its view. */
    constructor(private readonly exclude: ReadonlySet<string>, follow?: (accept: (rows: RosterRow[]) => void) => () => void, private readonly now: () => number = Date.now) {
        this.end = follow?.(rows => { this.rows = rows; this.at = this.now(); }) ?? (() => {});
    }

    /** The names of the players near the course who can attack an account of combat level `combat`. */
    hunters(state: Parameters<typeof playersInView>[0], combat: number | undefined): string[] {
        const feed = this.now() - this.at <= FRESH_MS ? this.rows : [];
        return [...new Set(playersIn([...playersInView(state), ...feed], siteBox('wild-laps', combat), this.exclude))];
    }

    of(s: Session): string[] {
        const st = s.sdk.getState();
        return this.hunters(st as never, (st?.player as { combatLevel?: number } | undefined)?.combatLevel);
    }

    /** Waits logged out until no such player was seen for `quietMs`, at most `maxMs`. With no feed it waits `quietMs`. */
    async clear(combat: number | undefined, quietMs = 60_000, maxMs = 30 * 60_000, sleep: (ms: number) => Promise<unknown> = ms => Bun.sleep(ms)): Promise<void> {
        const start = this.now();
        let since = start;
        while (this.now() - since < quietMs && this.now() - start < maxMs) {
            await sleep(1000);
            if (this.hunters(null, combat).length) since = this.now();
        }
    }

    stop(): void { this.end(); }
}

// Firemaking on the four normal logs that lie on the top floor of Lumbridge castle (static ground spawns of the map m50_50,
// level 2). The Light option of a log on the ground burns it where it lies, so a run needs a tinderbox and no axe.
// The rule (firemaking.rs2 light_logs_ground): after a fire %action_delay is the clock plus 4. The four logs stand within
// 3 tiles of each other, so each fire after the first costs 4 ticks. The floor is no bank zone (bank_zones.dbrow).
// A log comes back 100 ticks after its fire, and a fire burns for 100 to 199 ticks, so a round ends with a logout.
import type { Session } from '../../../core/src/inprocess';
import { canSessionLootGroundItem } from '../../../core/src/loot';
import { waitUntil } from '../../../core/src/ticks';

export const CASTLE_LOGS = 1511;
export type Tile = readonly [number, number];
export const CASTLE_LEVEL = 2;
export const CASTLE_ROUND: readonly Tile[] = [[3205, 3224], [3205, 3226], [3208, 3225], [3209, 3224]];
/** Ticks logged out after the last fire of a round: every fire is out after 199 ticks. */
export const CASTLE_WAIT_TICKS = 200;
/** A click that gave no fire after this many ticks is sent again. A second click on the same log costs nothing. */
const RESEND_TICKS = 8;
/** A log that gave no fire in this many ticks is left for the next round. */
const SPOT_LIMIT_TICKS = 40;

const distance = (a: Tile, b: Tile) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));

/** The order of the next round: the one that starts nearer to the player. */
export function roundOrder(spots: readonly Tile[], at: Tile): readonly Tile[] {
    return distance(at, spots[0]!) <= distance(at, spots.at(-1)!) ? spots : [...spots].reverse();
}

export interface CastleRound { fires: number; skipped: string[] }

/**
 * Burns the logs of `order` that lie there. It takes only a log that the loot guard allows: the one pile of the spawn tile,
 * never a log that a player dropped. A spot with no such log, or with a fire on it, is skipped.
 */
export async function runCastleRound(
    s: Session,
    order: readonly Tile[],
    opts: { stop: () => boolean; done: () => boolean; log?: (line: string) => void },
): Promise<CastleRound> {
    const xp = () => s.sdk.getSkillXp('Firemaking') ?? 0;
    const at = (): Tile => { const p = s.sdk.getState()?.player; return [p?.worldX ?? 0, p?.worldZ ?? 0]; };
    const logAt = ([x, z]: Tile) => (s.sdk.getState()?.groundItems ?? []).find(i => i.id === CASTLE_LOGS && i.x === x && i.z === z);
    let fires = 0, last = s.tick();
    const skipped: string[] = [];
    for (const spot of order) {
        if (opts.stop() || opts.done()) break;
        const log = logAt(spot);
        if (!log || !canSessionLootGroundItem(s, log)) { skipped.push(`${spot.join(',')}:${log ? 'refused' : 'absent'}`); continue; }
        const x0 = xp(), t0 = s.tick(), d = distance(at(), spot);
        const blocked = () => (s.sdk.getState()?.gameMessages ?? []).some(m => m.tick >= t0 && /can't light a fire here/i.test(m.text));
        const over = () => xp() > x0 || !logAt(spot) || blocked();
        while (!over() && !opts.stop() && s.tick() - t0 < SPOT_LIMIT_TICKS) {
            const result = await s.direct({ type: 'interactGroundItem', x: spot[0], z: spot[1], itemId: CASTLE_LOGS, optionIndex: 4, reason: 'SDK' });
            if (result && (result as { success?: boolean }).success === false) { opts.log?.(`FIRE click ${spot.join(',')} refused: ${JSON.stringify(result).slice(0, 200)}`); break; }
            await waitUntil(s, over, { timeoutTicks: RESEND_TICKS });
        }
        if (xp() > x0) {
            fires++;
            opts.log?.(`FIRE fire ${spot.join(',')} from=${d} gap=${s.tick() - last} click=${s.tick() - t0}`);
            last = s.tick();
        } else skipped.push(`${spot.join(',')}:${blocked() ? 'fire' : logAt(spot) ? 'no-fire' : 'taken'}`);
    }
    return { fires, skipped };
}

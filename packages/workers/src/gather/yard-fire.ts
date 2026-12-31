// Firemaking on the normal logs that lie in the lumber yard north-east of Varrock (static ground spawns of the map m51_54).
// The Light option of a log on the ground burns it where it lies, so a run needs a tinderbox and no axe.
// The rule (firemaking.rs2 light_logs_ground): after a fire %action_delay is the clock plus 4, so the next log that the
// player reaches within 4 ticks costs 4 ticks. A later arrival pays a new strike of 3 ticks.
// A log comes back 100 ticks after its fire, and a fire burns for 100 to 199 ticks, so a round ends with a logout.
import type { Session } from '../../../core/src/inprocess';
import { canSessionLootGroundItem } from '../../../core/src/loot';
import { waitUntil } from '../../../core/src/ticks';

export const YARD_LOGS = 1511;
export type Tile = readonly [number, number];
/** The spawns that a round can visit. 3300,3508 lies in a closed corner and is left out. */
const A: Tile = [3303, 3502], B: Tile = [3303, 3503], C: Tile = [3311, 3503], D: Tile = [3310, 3504], E: Tile = [3302, 3507],
    F: Tile = [3301, 3507], G: Tile = [3302, 3510], H: Tile = [3299, 3511];
export const YARD_ROUNDS: Readonly<Record<6 | 7 | 8, readonly Tile[]>> = {
    6: [A, B, E, F, G, H],
    7: [A, B, D, E, F, G, H],
    8: [A, B, C, D, E, F, G, H],
};
/** The four logs on the top floor of Lumbridge castle (level 2), all within 3 tiles of each other. */
export const CASTLE_ROUND: readonly Tile[] = [[3205, 3224], [3205, 3226], [3208, 3225], [3209, 3224]];
/** Ticks logged out after the last fire of a round: every fire is out after 199 ticks. */
export const YARD_WAIT_TICKS = 200;
/** A click that gave no fire after this many ticks is sent again. A second click on the same log costs nothing. */
const RESEND_TICKS = 8;
/** A log that gave no fire in this many ticks is left for the next round. */
const SPOT_LIMIT_TICKS = 40;

const distance = (a: Tile, b: Tile) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));

/** The order of the next round: the one that starts nearer to the player. */
export function roundOrder(spots: readonly Tile[], at: Tile): readonly Tile[] {
    return distance(at, spots[0]!) <= distance(at, spots.at(-1)!) ? spots : [...spots].reverse();
}

export interface YardRound { fires: number; skipped: string[] }

/**
 * Burns the logs of `order` that lie there. It takes only a log that the loot guard allows: the one pile of the spawn tile,
 * never a log that a player dropped. A spot with no such log, or with a fire on it, is skipped.
 */
export async function runYardRound(
    s: Session,
    order: readonly Tile[],
    opts: { stop: () => boolean; done: () => boolean; log?: (line: string) => void },
): Promise<YardRound> {
    const xp = () => s.sdk.getSkillXp('Firemaking') ?? 0;
    const at = (): Tile => { const p = s.sdk.getState()?.player; return [p?.worldX ?? 0, p?.worldZ ?? 0]; };
    const logAt = ([x, z]: Tile) => (s.sdk.getState()?.groundItems ?? []).find(i => i.id === YARD_LOGS && i.x === x && i.z === z);
    let fires = 0, last = s.tick();
    const skipped: string[] = [];
    for (const spot of order) {
        if (opts.stop() || opts.done()) break;
        const log = logAt(spot);
        if (!log || !canSessionLootGroundItem(s, log)) { skipped.push(`${spot.join(',')}:${log ? 'refused' : 'absent'}`); continue; }
        const x0 = xp(), t0 = s.tick(), d = distance(at(), spot);
        const blocked = () => (s.sdk.getState()?.gameMessages ?? []).some(m => m.tick >= t0 && /can't light a fire here/i.test(m.text));
        const over = () => xp() > x0 || !logAt(spot) || blocked();
        const off = opts.log ? s.onTick(() => { const g = s.sdk.getState(); opts.log!(`YARD_AT ${spot.join(',')} t=${s.tick() - t0} at=${at().join(',')} anim=${g?.player?.animId} ${(g?.gameMessages ?? []).filter(m => m.tick === s.tick()).map(m => m.text).join('|')}`); }) : () => {};
        let walked = false;
        while (!over() && !opts.stop() && s.tick() - t0 < SPOT_LIMIT_TICKS) {
            // The click did not bring the player there: a plain walk to the tile, then the click again.
            if (s.tick() > t0 && distance(at(), spot) > 0 && !walked) {
                walked = true;
                await s.direct({ type: 'walkTo', x: spot[0], z: spot[1], running: true, reason: 'SDK' });
                await waitUntil(s, () => distance(at(), spot) === 0, { timeoutTicks: 8 });
                opts.log?.(`YARD walk ${spot.join(',')} ended at ${at().join(',')}`);
            }
            const result = await s.direct({ type: 'interactGroundItem', x: spot[0], z: spot[1], itemId: YARD_LOGS, optionIndex: 4, reason: 'SDK' });
            if (result && (result as { success?: boolean }).success === false) { opts.log?.(`YARD click ${spot.join(',')} refused: ${JSON.stringify(result).slice(0, 200)}`); break; }
            await waitUntil(s, over, { timeoutTicks: RESEND_TICKS });
        }
        off();
        if (xp() > x0) {
            fires++;
            opts.log?.(`YARD fire ${spot.join(',')} from=${d} gap=${s.tick() - last} click=${s.tick() - t0}`);
            last = s.tick();
        } else skipped.push(`${spot.join(',')}:${blocked() ? 'fire' : logAt(spot) ? 'no-fire' : 'taken'}`);
    }
    return { fires, skipped };
}

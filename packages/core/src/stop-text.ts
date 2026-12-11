// The one classifier of stop-file text. A controller writes one of the exact SWARM_STOP texts (or the fleet-health
// prefix) and may clear or ignore it later. Any other text, an empty file included, is an owner hold: no caller
// may clear it or treat the account as free.
import { DRAIN_STOP_TEXT } from './live-update-pending';

export const SWARM_STOP = {
    removed: 'swarm plan removed or stopped',
    all: 'swarm stopped',
    job: 'swarm',
    recovery: 'swarm recovery stopped',
    inherited: 'inherited recovery stopped',
    lease: 'fleet controller lease unavailable',
    drain: DRAIN_STOP_TEXT,
} as const;

/** The first words of the stop text that scripts/fleet-health.ts writes. */
export const HEALTH_STOP_PREFIX = 'fleet-health auto-paused:';

const SWARM_STOP_TEXTS: ReadonlySet<string> = new Set(Object.values(SWARM_STOP));

/** True if the swarm controller wrote this exact stop text. */
export function swarmWroteStop(text: string | undefined): boolean {
    return text !== undefined && SWARM_STOP_TEXTS.has(text.trim());
}

/** True if a controller wrote this stop text (swarm or fleet-health); false for an owner hold or empty text. */
export function isAutoStopText(text: string | undefined): boolean {
    if (text === undefined) return false;
    const t = text.trim();
    return SWARM_STOP_TEXTS.has(t) || t.toLowerCase().startsWith(HEALTH_STOP_PREFIX);
}

// The readers of three facts of needs.ts, shared by `bun tools/now.ts` and the dashboard: the last words of the fleet
// agent, how long an account does nothing, and whether a hold is a pause. Pure: the caller reads the files.
// No worker imports this file, so an edit changes no worker release (worker-release.ts).
import type { NeedRun } from './needs';
import { activePlannedWait } from './planned-wait';
import { isAutoStopText } from './stop-text';

/** A status file older than this is not of a session that plays. */
const STATUS_MS = 60_000;

/** The last words of the fleet agent on its saves and on the live updates, from the end of .practice/fleet-agent.log. */
export function agentWords(tail: string): { saves: { goodAt: number | null; error: string | null }; update: { text: string; at: number } | null } {
    const rows = [...tail.matchAll(/^FLEET_AGENT (sync )?RESULT (ok|fail) (?:(?:fleet-sync|live-update) )?(?:Error: )?(.*?)[: ]*at (\d{4}-\S+)\r?$/gm)]
        .map(m => ({ save: !!m[1], ok: m[2] === 'ok', text: m[3]!.trim() || 'no cause given', at: Date.parse(m[4]!) }));
    const saves = rows.filter(r => r.save), last = saves.at(-1), update = rows.findLast(r => !r.save);
    return {
        // With no good save in the tail, the first line is the least that its age can be.
        saves: { goodAt: (saves.findLast(r => r.ok) ?? saves[0])?.at ?? null, error: last && !last.ok ? last.text : null },
        update: update ? { text: update.text, at: update.at } : null,
    };
}

interface Status { at?: number; tick?: number; plannedWait?: unknown; tickStats?: { currentStandStill?: number; currentDialogTicks?: number; currentWindowTicks?: number } }
/** The longest time in ticks that the account does nothing at this moment. Null when it does not play or waits on purpose. */
export function idleNow(status: Status | null, now: number): NonNullable<NeedRun['idle']> | null {
    const t = status?.tickStats;
    if (!t || now - (status.at ?? 0) > STATUS_MS || activePlannedWait(status.plannedWait, status.tick ?? 0)) return null;
    const waits = [{ how: 'still', ticks: t.currentStandStill ?? 0 }, { how: 'dialogue', ticks: t.currentDialogTicks ?? 0 }, { how: 'window', ticks: t.currentWindowTicks ?? 0 }] as const;
    return waits.reduce((a, b) => b.ticks > a.ticks ? b : a);
}

/** True when a person or an agent wrote the stop file of a run. `note` is the hold as tools/live-rows.ts words it: `stop file <path>: "<text>"`. Any other reason is a fault, not a pause. */
export function ownerHold(note: string | null): boolean {
    const stop = /^stop file \S+(?:: "(.*)")?$/.exec(note ?? '');
    return !!stop && !isAutoStopText(stop[1] ?? '');
}

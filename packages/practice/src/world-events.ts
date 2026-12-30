// Counts what the switches of a practice world really did: drops, buyers, other players, late clicks, doors. A switch that
// was on and changed nothing in a case proves nothing, so the case ends with a line that names it as a gap.
// The engine process counts and writes a small file. The bench process reads it before and after a case.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { isMainThread } from 'node:worker_threads';

/** engineCommand gives the engine this file when a switch is on. */
export const EVENTS_ENV = 'SIM_EVENT_FILE';

/** The public switch of each count. */
export const WORLD_SWITCHES = {
    drops: 'SIM_DROP_EVERY', shelves: 'SIM_LIVE_SHELVES', crowd: 'SIM_LIVE_CROWD', late: 'SIM_LATE_CLICKS', doors: 'SIM_LIVE_DOORS',
} as const;
export type WorldEvent = keyof typeof WORLD_SWITCHES;
export type EventCounts = Partial<Record<WorldEvent, number>>;

const counts: EventCounts = {};
let pending = false;
// Only the engine process holds EVENTS_ENV. The counts of an earlier engine of this instance end here.
if (isMainThread && process.env[EVENTS_ENV]) writeFileSync(process.env[EVENTS_ENV], '{}');

/** One event of the engine process. All events of one turn of the event loop make one write. */
export function countEvent(kind: WorldEvent, file: string | undefined = process.env[EVENTS_ENV]): void {
    counts[kind] = (counts[kind] ?? 0) + 1;
    if (!file || pending) return;
    pending = true;
    setTimeout(() => { pending = false; writeFileSync(file, JSON.stringify(counts)); }, 0);
}

export function readEvents(file: string): EventCounts {
    try { return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) as EventCounts : {}; } catch { return {}; }
}

/** Is the switch on? */
const on = (value: string | undefined) => !!value && value !== '0';

/** The events of a case for each switch that is on, and the switches with none. Nothing without a switch. */
export function eventLines(name: string, before: EventCounts, after: EventCounts, env: Readonly<Record<string, string | undefined>>): string[] {
    const asked = (Object.keys(WORLD_SWITCHES) as WorldEvent[]).filter(k => on(env[WORLD_SWITCHES[k]]));
    if (!asked.length) return [];
    const events = Object.fromEntries(asked.map(k => [k, (after[k] ?? 0) - (before[k] ?? 0)]));
    const none = asked.filter(k => !events[k]);
    return [
        `WORLD_EVENTS ${JSON.stringify({ case: name, ...events })}`,
        ...(none.length ? [`WORLD_EVENTS_GAP ${JSON.stringify({ case: name, none, why: 'the switch was on and changed nothing in this case, so the case says nothing about it' })}`] : []),
    ];
}

/** Reads the counts now, and gives the lines of eventLines for the time since then. */
export function watchEvents(name: string, file: string, env: Readonly<Record<string, string | undefined>> = process.env): () => string[] {
    const before = readEvents(file);
    return () => eventLines(name, before, readEvents(file), env);
}

// The readers of the facts of needs.ts, shared by `bun tools/now.ts` and the dashboard: the last words of the fleet
// agent, how long an account does nothing, whether a hold is a pause, and the free space of a drive. The last reader,
// unsavedLogins, is for `bun tools/now.ts` and `bun scripts/fleet-vault.ts status`. The first three are pure: the caller
// reads the files.
// No worker imports this file, so an edit changes no worker release (worker-release.ts).
import { existsSync, readdirSync, readFileSync, realpathSync, statfsSync, statSync } from 'node:fs';
import { join, parse } from 'node:path';
import type { NeedFacts, NeedRun } from './needs';
import { activePlannedWait } from './planned-wait';
import { liveStatusDir, resolveFleetDataDir } from './practice-paths';
import { MAIN_ACCOUNT } from './specialist-boards';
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

/** The folders that a live run writes to. `.practice/cache` can be a link to another drive, and its files are the route legs and the release pins. */
export const liveFolders = (root: string): string[] => [root, join(root, '.practice', 'cache')];

/** The drive with the least free space of the drives that hold the folders. Null when the system names none. */
export function driveFact(...folders: string[]): NonNullable<NeedFacts['host']>['drive'] {
    const drives = folders.flatMap(folder => {
        try {
            const real = realpathSync(folder), { bavail, bsize } = statfsSync(real);
            return [{ name: parse(real).root.replace(/(?<=.)[\\/]+$/, ''), freeGB: bavail * bsize / 2 ** 30 }];
        } catch { return []; }
    });
    return drives.sort((a, b) => a.freeGB - b.freeGB)[0] ?? null;
}

/**
 * The accounts that play live from this PC and have no copy of their login in the vault (fleet-vault.ts): a bot.env here
 * and no entry there. If the disk fails, that login is lost. They are the accounts with a live status file, the
 * jobs of swarm.json and those of `more`, with the newest play first. The main account is never sealed, so it does not
 * count. Null when this checkout has no vault.
 */
export function unsavedLogins(base: string, more: Iterable<string> = []): string[] | null {
    const vault = join(resolveFleetDataDir(base), 'fleet', 'vault'), status = liveStatusDir(base);
    if (!existsSync(vault)) return null;
    const saved = new Set(readdirSync(vault).map(f => f.replace(/\.json$/, '').toLowerCase()));
    const played = existsSync(status) ? readdirSync(status).filter(f => f.endsWith('.json')).map(f => ({ name: f.slice(0, -5), at: statSync(join(status, f)).mtimeMs })).sort((a, b) => b.at - a.at) : [];
    let jobs: { account?: string }[] = [];
    try { jobs = (JSON.parse(readFileSync(join(base, 'swarm.json'), 'utf8')) as { jobs?: typeof jobs }).jobs ?? []; } catch { /* no swarm on this PC */ }
    const seen = new Set<string>([MAIN_ACCOUNT, ...saved]);
    return [...played.map(p => p.name), ...jobs.flatMap(j => j.account ?? []), ...more].filter(name => {
        const id = name.toLowerCase(), first = !seen.has(id);
        seen.add(id);
        return first && existsSync(join(base, 'vendor', 'rs-sdk', 'bots', name, 'bot.env'));
    });
}

export const DEATH_MS = 2 * 60 * 60_000;
/** The deaths in one log of the swarm. The time of a DEATH line is that of the next line with a clock, else `wroteAt`. */
export function deathsIn(account: string, log: string, wroteAt: number): { account: string; at: number; text: string }[] {
    return [...log.matchAll(/^(?:\s*\|)*\s*(DEATH at=.*)$/gm)].map(m => {
        const clock = /\bat"?[=:](\d{13})\b/.exec(log.slice(m.index + m[0].length));
        return { account, at: clock ? Number(clock[1]) : wroteAt, text: m[1]!.replace(/ script=.*$/, '') };
    });
}
/** The deaths of the last two hours in the logs of the swarm of this PC, the newest first. */
export function recentDeaths(base: string, now: number): { account: string; at: number; text: string }[] {
    const dir = join(base, '.practice', 'swarm-logs');
    if (!existsSync(dir)) return [];
    return readdirSync(dir).filter(f => f.endsWith('.log')).flatMap(f => {
        const wroteAt = statSync(join(dir, f)).mtimeMs;
        return now - wroteAt > DEATH_MS ? [] : deathsIn(f.slice(0, -4), readFileSync(join(dir, f), 'utf8'), wroteAt);
    }).filter(d => now - d.at <= DEATH_MS).sort((a, b) => b.at - a.at);
}

// Click delay on the live server, read from saved tick records (packages/core/src/tick-record.ts). No login.
// Usage: bun tools/measure/click-delay.ts [--all] [record.ticks.ndjson.gz ...]
//   With no files it reads every record under .practice/ticks. Without --all it skips records of a local server.
//
// A record row `{k:'a',t}` is a click sent while the newest state the bot held was tick t; a row `{k:'s',t,d}` holds
// the state keys that changed on tick t (shim.ts publishTick: one row a server tick). The server reads client packets
// at the start of a tick, before npcs and players (World.ts cycle: processClientsIn, then processNpcs, then
// processPlayers), and applies these clicks on the tick that reads them:
// - bankWithdraw, bankDeposit, dropItem, useInventoryItem change `inventory`;
// - togglePrayer changes `prayers` (only a toggle alone in its tick: an on/off pair can leave no change).
// The delay of a click is the first later tick whose state shows its key changed, minus t. A delay of 1 is the
// fastest possible: the click reached the server before its next tick. Each tick above 1 is a lost tick, which a
// bot host nearer the server can win back. A click whose key also changed on its own send tick is skipped (something
// else moved that key).
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { isLocalServer } from '../../packages/core/src/localserver';
import { readRecord, recordRoot } from '../../packages/core/src/tick-record';

export const CLICK_EFFECT_KEY: Readonly<Record<string, string>> = {
    bankWithdraw: 'inventory',
    bankDeposit: 'inventory',
    dropItem: 'inventory',
    useInventoryItem: 'inventory',
    togglePrayer: 'prayers',
};
/** Ticks to look for the change; a click with no change in this window counts as `null`. */
export const DELAY_CAP = 8;

export type ClickDelay = { type: string; sent: number; delay: number | null; sendsInTick: number };

export function clickDelays(rows: readonly any[]): ClickDelay[] {
    const changed = new Map<number, Set<string>>();
    const sends = new Map<number, any[]>();
    for (const r of rows) {
        if (r.k === 's') changed.set(r.t, new Set(Object.keys(r.d ?? {})));
        else if (r.k === 'a') { const list = sends.get(r.t) ?? []; list.push(r); sends.set(r.t, list); }
    }
    const out: ClickDelay[] = [];
    for (const [sent, list] of sends) {
        for (const r of list) {
            const type: string = r.a?.type;
            const key = CLICK_EFFECT_KEY[type];
            if (!key) continue;
            if (type === 'togglePrayer' && list.filter(x => x.a?.type === 'togglePrayer').length !== 1) continue;
            if (changed.get(sent)?.has(key)) continue;
            let delay: number | null = null;
            for (let t = sent + 1; t <= sent + DELAY_CAP; t++) if (changed.get(t)?.has(key)) { delay = t - sent; break; }
            out.push({ type, sent, delay, sendsInTick: list.length });
        }
    }
    return out.sort((a, b) => a.sent - b.sent);
}

export type DelaySummary = { clicks: number; onTime: number; late: number; lost: number; lateTicks: number; histogram: Record<string, number> };

/** onTime: delay 1. late: delay 2+. lost: no change in DELAY_CAP ticks. lateTicks: ticks above 1, summed over late clicks. */
export function summarizeDelays(ds: readonly ClickDelay[]): DelaySummary {
    const histogram: Record<string, number> = {};
    let onTime = 0, late = 0, lost = 0, lateTicks = 0;
    for (const d of ds) {
        const k = d.delay === null ? `>${DELAY_CAP}` : String(d.delay);
        histogram[k] = (histogram[k] ?? 0) + 1;
        if (d.delay === null) lost++;
        else if (d.delay <= 1) onTime++;
        else { late++; lateTicks += d.delay - 1; }
    }
    return { clicks: ds.length, onTime, late, lost, lateTicks, histogram };
}

function recordFiles(dir: string): string[] {
    if (!existsSync(dir)) return [];
    const out: string[] = [];
    for (const name of readdirSync(dir)) {
        const full = join(dir, name);
        if (statSync(full).isDirectory()) out.push(...recordFiles(full));
        else if (name.endsWith('.ticks.ndjson.gz')) out.push(full);
    }
    return out;
}

const pct = (n: number, of: number) => (of ? (100 * n / of).toFixed(1) : '0.0');
const line = (s: DelaySummary) => `clicks=${s.clicks} onTime=${s.onTime} (${pct(s.onTime, s.clicks)}%) late=${s.late} (${pct(s.late, s.clicks)}%) lost=${s.lost} lateTicks=${s.lateTicks} hist=${JSON.stringify(s.histogram)}`;

if (import.meta.main) {
    const args = process.argv.slice(2);
    const all = args.includes('--all');
    const files = args.filter(a => !a.startsWith('--'));
    const list = files.length ? files : recordFiles(recordRoot());
    const every: ClickDelay[] = [];
    const servers = new Set<string>();
    for (const file of list) {
        const rows = readRecord(file);
        const meta = rows.find(r => r.k === 'meta');
        if (!all && meta?.server && isLocalServer(meta.server)) continue;
        const ds = clickDelays(rows);
        if (!ds.length) continue;
        if (meta?.server) servers.add(meta.server);
        every.push(...ds);
        console.log(`RECORD ${file.split(/[\\/]/).slice(-2).join('/')} ${meta?.account ?? '?'} ${line(summarizeDelays(ds))}`);
    }
    const types = [...new Set(every.map(d => d.type))].sort();
    for (const t of types) console.log(`TYPE ${t.padEnd(16)} ${line(summarizeDelays(every.filter(d => d.type === t)))}`);
    console.log(`RESULT servers=${[...servers].join(',') || 'none'} ${line(summarizeDelays(every))}`);
}

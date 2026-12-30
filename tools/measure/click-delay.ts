// Click delay on the live server, read from saved tick records (packages/core/src/tick-record.ts). No login.
// Usage: bun tools/measure/click-delay.ts [--all] [--account <name>] [--newest <n>] [record.ticks.ndjson.gz | folder ...]
//   With no files it reads every record under .practice/ticks. Without --all it skips records of a local server.
//   The LATE line is the share of ticks whose writes reached the server one tick late (lateTicks below). Measure practice
//   records too (--all <run folder>): there each write is on time, so what the line shows there is the error of the method.
//   packages/practice/src/late-clicks.ts plays the live share in a practice world.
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
import { createReadStream, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import { constants, createGunzip } from 'node:zlib';
import { isLocalServer } from '../../packages/core/src/localserver';
import { recordRoot } from '../../packages/core/src/tick-record';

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

/** Clicks with one effect that nothing else gives at that moment. `useInventoryItem` is out: a menu, an eat delay or a dialog can come first. */
const CLEAN_EFFECT: Readonly<Record<string, string>> = { bankWithdraw: 'inventory', bankDeposit: 'inventory', dropItem: 'inventory', togglePrayer: 'prayers', walkTo: 'position' };

export interface LateTicks { onTime: number; late: number; later: number; ticks: number[] }
/**
 * The ticks whose writes came late. The server reads the writes of a tick together, so the unit is the tick, not the click.
 * A click counts when its type is alone in its tick, its key was at rest on that tick and before, and the bot did not send
 * the type on the tick before or again before the effect: a second toggle hides the first. Late: the effect came on the second tick. Later: on
 * the third or fourth, where a refused click and a wait of the server look the same.
 */
export function lateTicks(rows: readonly any[]): LateTicks {
    const changed = new Map<number, Set<string>>(), sends = new Map<number, string[]>();
    let at = '';
    for (const r of rows) {
        if (r.k === 's') {
            const keys = new Set(Object.keys(r.d ?? {})), p = r.d?.player;
            if (p) { const now = `${p.worldX},${p.worldZ}`; if (at && now !== at) keys.add('position'); at = now; }
            changed.set(r.t, keys);
        } else if (r.k === 'a') sends.set(r.t, [...sends.get(r.t) ?? [], r.a?.type]);
    }
    const out: LateTicks = { onTime: 0, late: 0, later: 0, ticks: [] };
    for (const [sent, types] of sends) {
        const delays = [...new Set(types)].flatMap(type => {
            const key = CLEAN_EFFECT[type];
            if (!key || types.filter(x => x === type).length > 1 || sends.get(sent - 1)?.includes(type)) return [];
            for (let t = sent - (type === 'walkTo' ? 2 : 1); t <= sent; t++) if (!changed.has(t) || changed.get(t)!.has(key)) return [];
            for (let d = 1; d <= 4; d++) {
                if (!changed.has(sent + d)) return [];
                if (changed.get(sent + d)!.has(key)) return [d];
                if (sends.get(sent + d)?.includes(type)) return [];
            }
            return [];
        });
        if (!delays.length) continue;
        const first = Math.min(...delays);
        if (first === 1) out.onTime++;
        else { if (first === 2) out.late++; else out.later++; out.ticks.push(sent); }
    }
    return out;
}

/** The rows of a record, without the state values: a whole record holds some hundred MB. */
async function leanRows(file: string): Promise<any[]> {
    const rows: any[] = [];
    // The last member of a record that still grows can be torn.
    const lines = createInterface({ input: createReadStream(file).pipe(createGunzip({ finishFlush: constants.Z_SYNC_FLUSH })), crlfDelay: Infinity });
    for await (const line of lines) {
        let r: any;
        try { r = JSON.parse(line); } catch { continue; }
        if (r.k === 'meta') rows.push(r);
        else if (r.k === 'a') rows.push({ k: 'a', t: r.t, a: { type: r.a?.type } });
        else if (r.k === 's') rows.push({ k: 's', t: r.t, d: Object.fromEntries(Object.keys(r.d ?? {}).map(k => [k, k === 'player' ? { worldX: r.d.player?.worldX, worldZ: r.d.player?.worldZ } : 1])) });
    }
    return rows;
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
    const { values, positionals } = parseArgs({ allowPositionals: true, options: { all: { type: 'boolean' }, account: { type: 'string' }, newest: { type: 'string' } } });
    const startedAt = (file: string) => Number(/-(\d+)\.ticks\.ndjson\.gz$/.exec(file)?.[1] ?? 0);
    const list = (positionals.length ? positionals : [recordRoot()]).flatMap(p => (statSync(p).isDirectory() ? recordFiles(p) : [p]))
        .filter(f => !values.account || f.split(/[\\/]/).pop()!.toLowerCase().startsWith(`${values.account.toLowerCase()}-`))
        .sort((a, b) => startedAt(b) - startedAt(a)).slice(0, Number(values.newest ?? Infinity));
    const every: ClickDelay[] = [], late: LateTicks = { onTime: 0, late: 0, later: 0, ticks: [] };
    const servers = new Set<string>();
    for (const file of list) {
        const rows = await leanRows(file);
        const meta = rows.find(r => r.k === 'meta');
        if (!values.all && meta?.server && isLocalServer(meta.server)) continue;
        const ds = clickDelays(rows), l = lateTicks(rows);
        late.onTime += l.onTime; late.late += l.late; late.later += l.later;
        if (!ds.length) continue;
        if (meta?.server) servers.add(meta.server);
        every.push(...ds);
        console.log(`RECORD ${file.split(/[\\/]/).slice(-2).join('/')} ${meta?.account ?? '?'} ${line(summarizeDelays(ds))} clean=${l.onTime + l.late + l.later}${l.ticks.length ? ` lateTicksAt=${l.ticks.join(',')}` : ''}`);
    }
    const types = [...new Set(every.map(d => d.type))].sort();
    for (const t of types) console.log(`TYPE ${t.padEnd(16)} ${line(summarizeDelays(every.filter(d => d.type === t)))}`);
    console.log(`RESULT servers=${[...servers].join(',') || 'none'} ${line(summarizeDelays(every))}`);
    console.log(`LATE ${late.late} of ${late.onTime + late.late + late.later} ticks with a clean click came one tick late (${(100 * late.late / Math.max(1, late.onTime + late.late + late.later)).toFixed(2)}%), ${late.later} later`);
}

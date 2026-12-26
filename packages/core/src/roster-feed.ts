// The world feed sends the roster on one socket as a full frame, then as changes:
//   {t:'roster', k, p: [[slot, name, x, z, level, combat], ...], npcs}            the full frame
//   {t:'roster', k, d:1, lv: [slot, ...], j: [row, ...], m: [[slot, x, z, level, combat?], ...], npcs}   the changes
// lv lists the slots that left, j the rows that joined or changed, m the players that moved. An m row holds the
// combat level only when it changed.
// RosterFeed keeps the rows of one socket and gives each roster message back as a full frame.
import { gameDialAddress, installGameWebSocketProxy, LIVE_SERVER } from './websocket-proxy';

export type RosterRow = [slot: number, name: string, x: number, z: number, level: number, combat: number];

export class RosterFeed {
    private rows = new Map<number, RosterRow>();
    private full = false;

    // A message that is not a roster comes back as it is. So does a change frame that has no full frame before it.
    expand<T>(message: T): T {
        const m = message as any;
        if (m?.t !== 'roster') return message;
        if (Array.isArray(m.p)) {
            this.rows.clear();
            for (const r of m.p) if (Array.isArray(r)) this.rows.set(r[0], [...r] as RosterRow);
            this.full = true;
            return message;
        }
        if (!this.full) return message;
        for (const slot of Array.isArray(m.lv) ? m.lv : []) this.rows.delete(slot);
        for (const r of Array.isArray(m.j) ? m.j : []) if (Array.isArray(r)) this.rows.set(r[0], [...r] as RosterRow);
        for (const r of Array.isArray(m.m) ? m.m : []) {
            const row = Array.isArray(r) ? this.rows.get(r[0]) : undefined;
            if (row) { row[2] = r[1]; row[3] = r[2]; row[4] = r[3]; if (r.length > 4) row[5] = r[4]; }
        }
        return { t: 'roster', k: m.k, p: [...this.rows.values()].map(r => [...r]), npcs: m.npcs } as T;
    }
}

/**
 * Each roster of the live world feed, until the returned function is called. It needs no login. A socket that closes gives
 * no more rosters: the caller looks at the age of the last one.
 */
export function followWorldRoster(accept: (rows: RosterRow[]) => void): () => void {
    installGameWebSocketProxy();
    const feed = new RosterFeed(), ws = new WebSocket(gameDialAddress(`wss://${LIVE_SERVER}/worldfeed`));
    let beat: ReturnType<typeof setInterval> | undefined;
    ws.onopen = () => {
        ws.send(JSON.stringify({ t: 'roster', on: true }));
        beat = setInterval(() => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ t: 'ping' })); }, 30_000);
    };
    ws.onmessage = e => {
        try {
            const m = feed.expand(JSON.parse(String(e.data))) as { t?: string; p?: RosterRow[] };
            if (m.t === 'roster' && Array.isArray(m.p)) accept(m.p);
        } catch { /* not a roster frame */ }
    };
    ws.onclose = () => clearInterval(beat);
    return () => { clearInterval(beat); try { ws.close(); } catch { /* closed */ } };
}

/** One full roster of the live world feed. It needs no login. Throws after `timeoutMs`. */
export function readWorldRoster(timeoutMs = 15_000): Promise<RosterRow[]> {
    installGameWebSocketProxy();
    return new Promise((resolve, reject) => {
        const feed = new RosterFeed();
        const ws = new WebSocket(gameDialAddress(`wss://${LIVE_SERVER}/worldfeed`));
        const done = (f: () => void) => { clearTimeout(timer); try { ws.close(); } catch { /* closed */ } f(); };
        const timer = setTimeout(() => done(() => reject(Error('world feed: no roster'))), timeoutMs);
        ws.onopen = () => ws.send(JSON.stringify({ t: 'roster', on: true }));
        ws.onmessage = e => {
            const m = feed.expand(JSON.parse(String(e.data))) as { t?: string; p?: RosterRow[] };
            if (m.t === 'roster' && Array.isArray(m.p)) done(() => resolve(m.p as RosterRow[]));
        };
        ws.onerror = () => done(() => reject(Error('world feed: socket error')));
    });
}

import { MAP } from '../config';
import { publicView } from '../../publish-relay';
import { buildState } from './build';
import { localFrame } from '../../local-frame';
import { clients, refreshPrs, sampleCpu, scanProcs, setBuildMs } from './host';
import { runGate } from './plans';

// One state for everyone: built every 2 s only while a client watches, serialized once, sent to each SSE client.
let latest = { at: 0, json: '', tag: '' };
const sseTags = new WeakMap<ReadableStreamDefaultController, string>();
const deltaClients = new WeakSet<ReadableStreamDefaultController>();
const stalled = new WeakMap<ReadableStreamDefaultController, number>();
let localIndex: ReturnType<typeof localFrame>['index'] | undefined;
let patch = '', patchBase = '';
let lastGcAt = 0;
let gcScheduled = false;
const STATE_GC_INTERVAL_MS = 60_000;
const STATE_GC_HEAP_HIGH_BYTES = 24 * 1024 * 1024;
// A page that connects gets the last built state at once, and the next tick sends a new one. A build holds the
// server for 150 to 300 ms, and each other request of the loading page waits behind it. The publisher reads the
// state each 60 s, so the last state is younger than this limit while the publisher runs.
const FIRST_STATE_MAX_AGE_MS = 90_000;
function current() {
    if (Date.now() - latest.at > 1500) {
        try {
            // Serialize in a separate frame so the temporary state object graph can be reclaimed before GC.
            const t0 = performance.now();
            const json = serializeState();
            publicCache = null;
            setBuildMs(Math.round(performance.now() - t0));
            const now = Date.now();
            latest = { at: now, json, tag: `W/"${Bun.hash(json.replace(/"now":\d+/, '"now":0')).toString(36)}"` };
            if (!gcScheduled && (lastGcAt === 0 || now - lastGcAt >= STATE_GC_INTERVAL_MS || process.memoryUsage().heapUsed > STATE_GC_HEAP_HIGH_BYTES)) {
                lastGcAt = now;
                gcScheduled = true;
                setTimeout(() => { gcScheduled = false; Bun.gc(true); }, 0);
            }
        } catch (e) {
            localIndex = undefined;
            patch = '';
            // A malformed status file or a transient read failure must not stop the dashboard for every client.
            // Keep the last good state, and expose the failure so the page can show it.
            console.error(`state build failed: ${String(e)}`);
            if (latest.json) {
                try {
                    const stale = JSON.parse(latest.json);
                    stale.stateError = String(e);
                    const nextJson = JSON.stringify(stale);
                    latest = { at: Date.now(), json: nextJson, tag: `W/"${Bun.hash(nextJson.replace(/"now":\d+/, '"now":0')).toString(36)}"` };
                } catch {
                    // If the previous state cannot be parsed, fall through to a minimal error state.
                }
            }
            if (!latest.json) {
                const errJson = JSON.stringify({
                    now: Date.now(), stateError: String(e), bots: [], boards: [], events: [], results: [],
                    scripts: [], alerts: [], requests: [], mainPlan: null, capacity: null, swarm: null,
                    viewerTimings: [], race: null, gates: [], chain: null, gapHistory: [], economy: null,
                    pageVersion: 0, icons: {}, vault: null, collection: null, map: { ...MAP, ready: false },
                    sys: null, snapshotAt: null, liveTopsAt: 0, liveTops: 0, world: {}, worldPlayers: 0,
                });
                latest = { at: Date.now(), json: errJson, tag: `W/"${Bun.hash(errJson.replace(/"now":\d+/, '"now":0')).toString(36)}"` };
            }
        }
    }
    return latest.json;
}
function serializeState() {
    const state = buildState();
    for (const c of clients) {
        if (!deltaClients.has(c) || ssePublic.has(c)) continue;
        const frame = localFrame(state, localIndex);
        localIndex = frame.index;
        patchBase = latest.tag;
        patch = frame.patch;
        return frame.index.json;
    }
    localIndex = undefined;
    patch = '';
    return JSON.stringify(state);
}
// ---------- SSE broadcast ----------
const ssePublic = new WeakSet<ReadableStreamDefaultController>();
let publicCache: { sourceJson: string; json: string; tag: string } | null = null;

function publicTagFor(publicJson: string): string {
    const normalized = publicJson
        .replace(/"now":\d+/, '"now":0')
        .replace(/"hosted":\{"at":\d+,"kind":"public"\}/, '"hosted":{"at":0,"kind":"public"}');
    return `W/"${Bun.hash(normalized).toString(36)}"`;
}

function toPublicState(sourceJson: string): { json: string; tag: string } {
    if (publicCache && publicCache.sourceJson === sourceJson) {
        return { json: publicCache.json, tag: publicCache.tag };
    }
    const pub = publicView(JSON.parse(sourceJson));
    const json = JSON.stringify(pub);
    const tag = publicTagFor(json);
    publicCache = { sourceJson, json, tag };
    return { json, tag };
}

function broadcastSseTick(body: string, tag: string, change = patch, base = patchBase) {
    let fullMsg: string | null = null;
    let patchMsg: string | null = null;
    let pingMsg: string | null = null;
    let pub: { json: string; tag: string } | null | undefined;
    let pubFullMsg: string | null = null;
    let pubPingMsg: string | null = null;
    for (const c of clients) {
        // One queued snapshot is enough. A reader that catches up gets a full state if it missed the base.
        if ((c.desiredSize ?? 1) <= 0) {
            const ticks = (stalled.get(c) ?? 0) + 1;
            stalled.set(c, ticks);
            if (ticks >= 15) { clients.delete(c); try { c.close(); } catch { /* closed */ } }
            continue;
        }
        stalled.delete(c);
        if (ssePublic.has(c)) {
            if (pub === undefined) {
                try { pub = toPublicState(body); } catch { pub = null; }
            }
            if (!pub) continue;
            const unchanged = Boolean(pub.tag && sseTags.get(c) === pub.tag);
            try {
                if (unchanged) {
                    pubPingMsg ??= `data: ${JSON.stringify({ unchanged: true, now: Date.now(), tag: pub.tag })}\n\n`;
                    c.enqueue(pubPingMsg);
                } else {
                    pubFullMsg ??= `data: ${pub.json}\n\n`;
                    c.enqueue(pubFullMsg);
                    if (pub.tag) sseTags.set(c, pub.tag);
                }
            } catch { clients.delete(c); }
            continue;
        }
        const unchanged = Boolean(tag && sseTags.get(c) === tag);
        try {
            if (unchanged) {
                pingMsg ??= `data: ${JSON.stringify({ unchanged: true, now: Date.now(), tag })}\n\n`;
                c.enqueue(pingMsg);
            } else if (change && base && tag && deltaClients.has(c) && sseTags.get(c) === base) {
                patchMsg ??= `data: ${change}\n\n`;
                c.enqueue(patchMsg);
                sseTags.set(c, tag);
            } else {
                fullMsg ??= `data: ${body}\n\n`;
                c.enqueue(fullMsg);
                if (tag) sseTags.set(c, tag);
            }
        } catch { clients.delete(c); }
    }
}

function getLatest() {
    return {
        ...latest,
        tags: sseTags,
        deltaClients,
        publicClients: ssePublic,
        publicState: (json?: string) => toPublicState(json ?? current()),
        broadcast: broadcastSseTick,
    };
}
function startStateBackground() {
    setInterval(sampleCpu, 4000);
    setInterval(() => void scanProcs(), 60_000);
    setInterval(() => {
        // Release stale multi-MB serialized state when no browser client is connected.
        if (!clients.size && latest.json && Date.now() - latest.at >= FIRST_STATE_MAX_AGE_MS) {
            latest = { at: 0, json: '', tag: '' };
            localIndex = undefined;
            patch = '';
            publicCache = null;
            Bun.gc(true);
        }
    }, 30_000);
    setInterval(() => void refreshPrs(), 300_000);
    void refreshPrs();
    setInterval(() => void runGate(), 600_000);
    setTimeout(() => void runGate(), 20_000);
    setInterval(() => {
        if (!clients.size) return;
        const body = current();
        broadcastSseTick(body, latest.tag);
    }, 2000);
    // The first build reads every status file and every bot.env, which takes seconds. Do it at the start, so the
    // first page load does not wait for it.
    setTimeout(() => void current(), 1_000);
}

export {
    current,
    FIRST_STATE_MAX_AGE_MS,
    getLatest,
    startStateBackground,
};

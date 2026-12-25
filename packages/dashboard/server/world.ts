import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readWorn } from '../appearance';
import { fleetDisplayNames, playerKey } from '../player-name';
import { type DeathRecap } from '../death-recap';
import { keptReads } from '../rank-latest';
import { hiscoreRows, parseHiscoresApiRows, valueBoardRows, ONLINE_MS, RIVALS_PER_BOARD, type BoardRow, type HiscoreRow, type ValueRow } from '../world-view';
import { RosterFeed } from '../../core/src/roster-feed';
import { gameDialAddress } from '../../core/src/websocket-proxy';
import { append, DEMO, FILES, liveAccounts, OBJS, remoteNames, root, scanJsonl, SKILL_SLOTS, TRAINED_SKILLS, type Row, type Status } from './config';

// ---------- world feed: who is in the world, server tick, player count ----------
const roster = new Map<string, { name: string; x: number; z: number; level: number; combat: number; seen: number }>();
const rosterPresent = new Set<string>();
const firstSeen = new Map<string, number>();
let cachedAliases: Map<string, string> = new Map(), cachedAliasesAt = 0;
const world = { players: 0, tick: 0, tickAt: 0, tickMs: 400, connected: false, rev: 0 };
// The feed sends a roster every few seconds. A half-open socket reports no close, so silence is the only sign of it.
const FEED_SILENCE_MS = 60_000;
let feedSocket: WebSocket | null = null, feedHeardAt = 0, rosterAt = 0;
function dropFeed(ws: WebSocket) {
    if (feedSocket !== ws) return;
    feedSocket = null;
    world.connected = false;
    // The roster stays: the feed closes often, and each entry already expires 30 s after it was last seen.
    try { ws.close(); } catch { /* already closed */ }
    setTimeout(connectFeed, 1000);
}
function connectFeed() {
    try {
        const ws = new WebSocket(gameDialAddress('wss://rs-sdk-demo.fly.dev/worldfeed'));
        feedSocket = ws;
        feedHeardAt = Date.now();
        const feed = new RosterFeed();
        ws.onopen = () => { world.connected = true; ws.send(JSON.stringify({ t: 'roster', on: true })); };
        ws.onmessage = e => {
            try {
                if (feedSocket !== ws) return;
                const m = feed.expand(JSON.parse(String(e.data)));
                const now = Date.now();
                feedHeardAt = now;
                if (m.t === 'hello') { world.players = m.players ?? world.players; world.tick = m.tick ?? world.tick; world.tickAt = now; world.tickMs = m.tickMs ?? 400; world.rev = m.rev ?? 0; }
                if (m.t !== 'roster') return;
                if (!Array.isArray(m.p) || !m.p.every((p:any)=>Array.isArray(p)&&p.length>=6&&typeof p[1]==='string'&&Number.isFinite(p[2])&&Number.isFinite(p[3])&&Number.isFinite(p[4])&&Number.isFinite(p[5]))) return;
                world.players = m.p.length;
                rosterAt = now;
                if (m.k) { world.tick = m.k; world.tickAt = now; }
                rosterPresent.clear();
                if (now - cachedAliasesAt >= 5_000) {
                    cachedAliases = fleetDisplayNames([...liveAccounts(), ...remoteNames()]);
                    cachedAliasesAt = now;
                }
                const aliases = cachedAliases;
                for (const p of m.p) {
                    const n = playerKey(p[1]);
                    const name = aliases.get(n) ?? p[1];
                    rosterPresent.add(n);
                    if (!firstSeen.has(n)) {
                        if (firstSeen.size >= 4096) firstSeen.delete(firstSeen.keys().next().value!);
                        firstSeen.set(n, now);
                    }
                    const cur = roster.get(n);
                    if (cur) { cur.name = name; cur.x = p[2]; cur.z = p[3]; cur.level = p[4]; cur.combat = p[5]; cur.seen = now; }
                    else roster.set(n, { name, x: p[2], z: p[3], level: p[4], combat: p[5], seen: now });
                }
                // RosterFeed makes each roster message the full player set, so an absent name has left.
                for(const name of roster.keys())if(!rosterPresent.has(name))roster.delete(name);
            } catch (err) {
                console.error(`world feed message failed: ${String(err)}`);
            }
        };
        ws.onclose = () => dropFeed(ws);
        ws.onerror = () => dropFeed(ws);
    } catch { setTimeout(connectFeed, 5000); }
}
// The time of the last full player set that the feed gave to this process: 0 until the first one.
const getRosterAt = () => rosterAt;
const serverTick = () => world.tickAt ? world.tick + Math.floor((Date.now() - world.tickAt) / world.tickMs) : null;
const fmtTicks = (ticks: number) => { const s = Math.round(ticks * world.tickMs / 1000); return s >= 3600 ? `${Math.floor(s / 3600)}h ${Math.floor((s % 3600) / 60)}m` : s >= 60 ? `${Math.floor(s / 60)}m ${s % 60}s` : `${s}s`; };
const parseTime = (t: string) => { let s = 0; for (const [, n, u] of t.matchAll(/(\d+)([hms])/g)) s += Number(n) * (u === 'h' ? 3600 : u === 'm' ? 60 : 1); return Math.round(s * 1000 / world.tickMs); };

// ---------- hiscores: our ranks (and their history) ----------
const SKILL_BOARDS = ['Overall', ...TRAINED_SKILLS, 'Quest Points'];
const EXTRA = [{ board: 'Equipment', path: 'outfit' }, { board: 'Bank', path: 'bank' }, { board: 'Runite', path: 'runite' }];
const ALL_BOARDS = [...SKILL_BOARDS, ...EXTRA.map(e => e.board)];
// `changedAt` is the time at which the rows last moved.
type RankRead = { at: number; rows: Row[]; changedAt?: number };
const ranks = new Map<string, RankRead>();
type RankRec = { at: number; name: string; board: string; rank: number; level: number };
type RankEntry = { at: number; rank: number; level: number };
const rankHist = new Map<string, RankEntry[]>(); // name|board -> history, oldest first
// The whole file: append() keeps it below 4 MB, and the change of a day needs the rows of a day.
scanJsonl<RankRec>(FILES.ranks, Infinity, r => {
    const k = r.name + '|' + r.board;
    let l = rankHist.get(k);
    if (!l) { l = []; rankHist.set(k, l); }
    const last = l[l.length - 1];
    if (last && last.rank === r.rank && last.level === r.level) return;
    l.push({ at: r.at, rank: r.rank, level: r.level });
    if (l.length > 200) l.shift();
});
type IronmanInfo = { ironman: boolean; reason: string; pvpXp?: number; shopAdvantageGp?: number };
const ironmanByAccount = new Map<string, { at: number; info: IronmanInfo | null }>();
async function fetchIronman(name: string): Promise<IronmanInfo | null> {
    try {
        const r = await fetch(gameDialAddress(`${DEMO}/api/ironman/${encodeURIComponent(name.toLowerCase())}?profile=main`), { signal: AbortSignal.timeout(5_000) });
        if (!r.ok) return null;
        const d = await r.json() as any;
        if (!d || typeof d.ironman !== 'boolean') return null;
        return {
            ironman: d.ironman,
            reason: typeof d.reason === 'string' ? d.reason : '',
            ...(Number.isFinite(d.pvpXp) ? { pvpXp: d.pvpXp } : {}),
            ...(Number.isFinite(d.shopAdvantageGp) ? { shopAdvantageGp: d.shopAdvantageGp } : {}),
        };
    } catch { return null; }
}
// A quiet account is read every 30 minutes, one whose ranks moved in the last 2 hours every 5.
const ranksDueAt = (r: RankRead | undefined) => r ? r.at + (Date.now() - (r.changedAt ?? 0) > 2 * 3600_000 ? 1_800_000 : 300_000) : 0;
async function refreshRanks() {
    // The most overdue account first: one with no ranks, then the one that waits longest.
    const names = [...new Set([...liveAccounts(), ...remoteNames()])].sort((a, b) => ranksDueAt(ranks.get(a)) - ranksDueAt(ranks.get(b)));
    for (const name of names) {
        const key = name.toLowerCase(), known = ironmanByAccount.get(key);
        if (Date.now() - (known?.at ?? 0) > 1_800_000) {
            const im = await fetchIronman(name);
            // On transient fetch failure, retry in 5 minutes instead of hiding Iron Man status for 30 minutes.
            ironmanByAccount.set(key, im ? { at: Date.now(), info: im } : { at: Date.now() - 1_500_000, info: known?.info ?? null });
        }
        const r = ranks.get(name);
        if (Date.now() < ranksDueAt(r)) continue;
        try {
            const response = await fetch(gameDialAddress(`${DEMO}/hiscores/player/${encodeURIComponent(name.toLowerCase())}?profile=main`), { signal: AbortSignal.timeout(15_000) });
            // The hiscores have no page (404) for an account that never played.
            if (!response.ok && (response.status !== 404 || r?.rows.length)) throw Error(`Player ranks HTTP ${response.status}`);
            const rows: Row[] = response.ok ? hiscoreRows(await response.text(), SKILL_BOARDS) : [];
            let changed = !r || r.rows.length !== rows.length;
            if (!changed && r) {
                for (let ri = 0; ri < rows.length; ri++) {
                    const a = r.rows[ri]!, b = rows[ri]!;
                    if (a.board !== b.board || a.rank !== b.rank || a.level !== b.level || a.time !== b.time) { changed = true; break; }
                }
            }
            ranks.set(name, { at: Date.now(), rows, changedAt: changed ? Date.now() : r?.changedAt });
            for (const row of rows) {
                const k = name + '|' + row.board, l = rankHist.get(k) ?? [], last = l[l.length - 1];
                if (last && last.rank === row.rank && last.level === row.level) continue;
                const rec = { at: Date.now(), name, board: row.board, rank: row.rank, level: row.level };
                l.push({ at: rec.at, rank: rec.rank, level: rec.level }); if (l.length > 200) l.shift(); rankHist.set(k, l);
                append(FILES.ranks, rec);
            }
        } catch { /* next round */ }
        await Bun.sleep(1200);
    }
}
type RankDelta = { delta: number; since: number | null; hist?: number[] };
const NO_RANK_DELTA: RankDelta = { delta: 0, since: null };
/** The change of a rank in 24 hours. Only Overall carries its last ranks: the page draws no other line. */
function rankDelta(name: string, board: string): RankDelta {
    const l = rankHist.get(name + '|' + board);
    if (!l || l.length < 2) return NO_RANK_DELTA;
    // A row is written only when a rank changes, so the rank held 24 hours ago is the newest row older than that.
    const day = Date.now() - 86_400_000;
    let baseIdx = 0;
    for (let i = l.length - 1; i >= 0; i--) {
        if (l[i]!.at < day) { baseIdx = i; break; }
    }
    const base = l[baseIdx]!, now = l[l.length - 1]!, change = { delta: base.rank - now.rank, since: base.at };
    return board === 'Overall' ? { ...change, hist: l.slice(-30).map(x => x.rank) } : change;
}
// Live #1 per skill board (category = skill index + 1, Quest Points 100: packages/planner/src/scout-cli.ts),
// refreshed every 15 minutes, one request a second. The snapshot is only the fallback, with its age shown.
const CATEGORY: Record<string, number> = { Overall: 0, 'Quest Points': 100 };
SKILL_SLOTS
    .forEach((b, i) => { if (b) CATEGORY[b] = i + 1; });
// Same page shape as packages/planner/src/scout.ts parseBoard, but the time title now reads
// "2,935 ticks normalized to 400 ms per tick", which that parser's `ticks"` pattern misses.
function parseBoard(html: string): { rank: number; name: string; level: number; ticks: number }[] {
    const names = [...html.matchAll(/href="\/hiscores\/player\/([^"?]+)\?[^"]*"[^>]*>([^<]*)<\/a><br>/g)].map(m => decodeURIComponent(m[1]!));
    const ticks = [...html.matchAll(/title="([\d,]+) ticks\b/g)].map(m => Number(m[1]!.replace(/,/g, '')));
    const nums = [...html.matchAll(/(?:^|>)\s*([\d,]+)<br>/gm)].map(m => Number(m[1]!.replace(/,/g, '')));
    const n = names.length;
    if (ticks.length < n || nums.length < 2 * n) return [];
    return names.map((name, i) => ({ rank: nums[i]!, name, level: nums[n + i]!, ticks: ticks[i]! }));
}
const boardTops = new Map<string, { at: number; rows: BoardRow[] }>();
const readBefore = (read: { at: number } | undefined, ms: number) => !!read && Date.now() - read.at < ms;
async function refreshLiveTops() {
    for (const b of SKILL_BOARDS) {
        if (readBefore(boardTops.get(b), 900_000)) continue;
        try {
            const response = await fetch(gameDialAddress(`${DEMO}/hiscores?category=${CATEGORY[b]}&profile=main`), { signal: AbortSignal.timeout(15_000) });
            if (!response.ok) throw Error(`Board HTTP ${response.status}`);
            const rows = parseBoard(await response.text());
            if (rows[0]) boardTops.set(b, { at: Date.now(), rows: rows.slice(0, RIVALS_PER_BOARD) });
        } catch { /* keep the last value */ }
        await Bun.sleep(1000);
    }
}
const snapshotTopByBoard = new Map<string, { name: string; level: number; ticks: number }>();
const snapshot: { takenAt: string } | null = (() => {
    const candidates = [
        join(root, '.practice', 'live', 'specialist-launch', 'hiscores.json'),
        join(root, 'research', 'hiscores-live.json'),
    ];
    for (const file of candidates) {
        try {
            if (!existsSync(file)) continue;
            const parsed = JSON.parse(readFileSync(file, 'utf8'));
            for (const entry of parsed?.boards ?? []) {
                const row = entry?.rows?.[0];
                if (entry?.board && row) {
                    snapshotTopByBoard.set(entry.board, { name: row.name, level: row.level, ticks: row.ticks });
                }
            }
            return typeof parsed?.takenAt === 'string' ? { takenAt: parsed.takenAt } : null;
        } catch { /* try fallback */ }
    }
    return null;
})();
const snapshotTakenAt = snapshot?.takenAt ? (Date.parse(snapshot.takenAt) || 0) : 0;
function topOf(board: string): { name: string; level: number; ticks: number; at: number; live: boolean } | null {
    const t = boardTops.get(board), l = t?.rows[0];
    if (t && l) return { name: l.name, level: l.level, ticks: l.ticks, at: t.at, live: true };
    const s = snapshotTopByBoard.get(board);
    return s ? { name: s.name, level: s.level, ticks: s.ticks, at: snapshotTakenAt, live: false } : null;
}
// Player lookups (World plugin): any player's hiscore page, one request every 1.2 s, each kept 30 minutes. They are served
// only on demand, through /api/player; the state does not carry them. The hosted page cannot reach the hiscores
// itself (no CORS), so it shows no lookup detail.
type Lookup = { name: string; at: number; rows: HiscoreRow[]; worn: { slot: string; id:number; name: string }[] | null; wornAt: number | null; ironman?: IronmanInfo | null };
const lookups = new Map<string, Lookup>();
// Worn items of an online player (appearance.ts readWorn); lookups run one at a time, so this holds one feed slot.
const recapCache = new Map<string, { at: number; recap: DeathRecap | null }>();
const wornOf = (name: string, seen: { x: number; z: number } | undefined) => seen && OBJS.size ? readWorn(gameDialAddress(DEMO.replace(/^http/, 'ws') + '/worldfeed'), name, seen, OBJS) : Promise.resolve(null);
let lookupChain: Promise<unknown> = Promise.resolve();
const lookupPending = new Map<string, Promise<Lookup | null>>();
// At most this many distinct names wait on the serial chain; a further name gets null at once, so a flood of
// requests cannot hold the owner's lookups behind minutes of 1.2 s cooldowns.
const LOOKUP_QUEUE_MAX = 8;
function lookupPlayer(name: string): Promise<Lookup | null> {
    const key = playerKey(name), hit = lookups.get(key);
    if (hit && Date.now() - hit.at < 1_800_000) return Promise.resolve(hit);
    const pending = lookupPending.get(key);
    if (pending) return pending;
    if (lookupPending.size >= LOOKUP_QUEUE_MAX) return Promise.resolve(null);
    const job = lookupChain.then(async () => {
        const again = lookups.get(key);
        if (again && Date.now() - again.at < 1_800_000) return again;
        try {
            const r = await fetch(gameDialAddress(`${DEMO}/hiscores/player/${encodeURIComponent(key)}?profile=main`), { signal: AbortSignal.timeout(15_000) });
            if (!r.ok && r.status !== 404) return null;
            const rows = r.ok ? hiscoreRows(await r.text(), SKILL_BOARDS) : [], seen = roster.get(key), online = !!seen && Date.now() - seen.seen < ONLINE_MS;
            const [worn, ironman] = await Promise.all([online ? wornOf(name, seen) : Promise.resolve(null), fetchIronman(key)]);
            const entry: Lookup = { name, at: Date.now(), rows, worn, wornAt: worn ? Date.now() : null, ironman };
            lookups.delete(key); lookups.set(key, entry);
            if (lookups.size > 400) lookups.delete(lookups.keys().next().value!);
            return entry;
        } catch { return null; } finally { await Bun.sleep(1200); }
    }).finally(() => { lookupPending.delete(key); });
    lookupPending.set(key, job);
    lookupChain = job.catch(() => null);
    return job;
}

// Equipment, Bank and Runite boards: each page's top 50, read every 10 min, for the #1 holder, our accounts' ranks
// (a value board has no per-player page) and the value at the page's last rank.
const extraBoards = new Map<string, { at: number; rows: ValueRow[] }>();
async function refreshExtra() {
    for (const e of EXTRA) {
        if (readBefore(extraBoards.get(e.board), 600_000)) continue;
        try {
            const response = await fetch(gameDialAddress(`${DEMO}/hiscores/${e.path}?profile=main`), { signal: AbortSignal.timeout(15_000) });
            if (!response.ok) throw Error(`Value board HTTP ${response.status}`);
            const rows = valueBoardRows(await response.text());
            if (rows.length) extraBoards.set(e.board, { at: Date.now(), rows });
        } catch { /* next round */ }
    }
}
const extraBoardRowIndex = new WeakMap<ValueRow[], Map<string, ValueRow>>();
function extraBoardByName(rows: ValueRow[]): Map<string, ValueRow> {
    let map = extraBoardRowIndex.get(rows);
    if (!map) {
        map = new Map<string, ValueRow>();
        for (let i = 0; i < rows.length; i++) {
            const row = rows[i]!;
            const low = playerKey(row.name);
            if (!map.has(low)) map.set(low, row);
        }
        extraBoardRowIndex.set(rows, map);
    }
    return map;
}
// An account's rows on the value boards, in the shape of its skill rows (the value as the time text), with the
// board read's own time (`at`): the account's ranksAt is the time of its skill page. A read older than 30 minutes
// (the page has failed since) is not shown.
const valueRanks = (name: string): (Row & { at: number })[] => {
    const low = playerKey(name), now = Date.now(), out: (Row & { at: number })[] = [];
    for (let i = 0; i < EXTRA.length; i++) {
        const e = EXTRA[i]!;
        const t = extraBoards.get(e.board);
        if (!t || now - t.at >= 1_800_000) continue;
        const r = extraBoardByName(t.rows).get(low);
        if (r) out.push({ board: e.board, rank: r.rank, level: 0, time: r.text, at: t.at });
    }
    return out;
};

// ---------- role inference for accounts the names list does not know ----------
const NO_ROLE = new Set(['unknown', 'test', '', undefined, null]);
function inferRole(s: Status, rows: Row[]): string | null {
    let best: { name: string; level: number; xp: number } | null = null;
    for (const k of s.skills ?? []) {
        if (k.name === 'Hitpoints' || /^Stat\d+$/.test(k.name) || k.level <= 1) continue;
        if (!best || k.level > best.level || (k.level === best.level && (k.xp ?? 0) > best.xp)) best = { name: k.name, level: k.level, xp: k.xp ?? 0 };
    }
    if (!best) for (const r of rows) {
        if (['Overall', 'Hitpoints', 'Quest Points'].includes(r.board) || r.level <= 1) continue;
        if (!best || r.level > best.level) best = { name: r.board, level: r.level, xp: 0 };
    }
    return best ? best.name : null;
}

function startWorldFeed() {
    setInterval(() => {
        if (feedSocket && Date.now() - feedHeardAt > FEED_SILENCE_MS) {
            console.error(`world feed silent for ${FEED_SILENCE_MS / 1000} s: reconnecting`);
            dropFeed(feedSocket);
        }
    }, 15_000);
    connectFeed();
}

const ironmanTops = new Map<string, { at: number; rows: BoardRow[] }>();
async function refreshIronmanTops() {
    for (const b of SKILL_BOARDS) {
        const cat = CATEGORY[b];
        if (cat == null || readBefore(ironmanTops.get(b), 900_000)) continue;
        try {
            const response = await fetch(gameDialAddress(`${DEMO}/api/hiscores?category=${cat}&profile=main&ironman=1&limit=${RIVALS_PER_BOARD}`), { signal: AbortSignal.timeout(15_000) });
            if (!response.ok) continue;
            const rows = parseHiscoresApiRows(await response.json());
            ironmanTops.set(b, { at: Date.now(), rows });
        } catch { /* next round */ }
        await Bun.sleep(400);
    }
}

const keepReads = keptReads(FILES.rankLatest, { ranks, ironman: ironmanByAccount, boards: boardTops, ironmanBoards: ironmanTops, valueBoards: extraBoards }, { readOnly: process.env.DASH_READ_ONLY === '1' });
/** Runs a pass at once and then each minute, one at a time. A pass reads only what is due. */
function eachMinute(pass: () => Promise<void>) {
    let running = false;
    const run = () => {
        if (running) return;
        running = true;
        void pass().finally(() => { running = false; });
    };
    setInterval(run, 60_000);
    run();
}
function startHiscoresRefresh() {
    for (const pass of [refreshRanks, refreshLiveTops, refreshIronmanTops, refreshExtra]) eachMinute(pass);
    setInterval(keepReads, 120_000);
}

export {
    ALL_BOARDS,
    boardTops,
    connectFeed,
    EXTRA,
    extraBoards,
    firstSeen,
    fmtTicks,
    getRosterAt,
    inferRole,
    ironmanByAccount,
    ironmanTops,
    lookupPlayer,
    NO_ROLE,
    parseTime,
    rankDelta,
    ranks,
    recapCache,
    roster,
    serverTick,
    SKILL_BOARDS,
    snapshot,
    startHiscoresRefresh,
    startWorldFeed,
    topOf,
    valueRanks,
    world,
};

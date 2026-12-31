import { LIVE_TICK_MS } from '../../core/src/websocket-proxy';
import {createHash} from 'node:crypto';
import {createReadStream} from 'node:fs';
import {createInterface} from 'node:readline';
import {createGunzip} from 'node:zlib';
import {parsePracticeSave, relogsOfSave, saveClock, saveMetaOf} from '../../core/src/player-save';
import {BOARD_SKILLS} from '../../core/src/specialist-boards';
import {RELOG_PENALTY_TICKS} from '../../core/src/relog-cost';
import {resolveBaseId} from '../../workers/src/logistics';
import type {SupplyRequirement} from '../../core/src/launch-evidence';
import {xpForLevel} from '../../planner/src/curve';
import {SKILLS} from './save-library';

// Scored rehearsals run at the live tick.
export const SPECIALIST_TICK_MS = LIVE_TICK_MS;

function lastSkill(skills: readonly {xp: number}[], ticks: readonly number[] | undefined): number {
    const trained = SKILLS.map((name, i) => ({name, i})).filter(({name}) => BOARD_SKILLS.includes(name));
    if (trained.length !== BOARD_SKILLS.length || trained.some(({i}) => skills[i]!.xp < xpForLevel(99))) throw Error('saved board must reach level 99 in all skills');
    return trained.reduce((last, {i}) => (ticks?.[i] ?? 0) > (ticks?.[last] ?? 0) ? i : last, trained[0]!.i);
}

/** Validate raw v10 times before optional IRON and RLOG blocks, then price each clock at its own relog stamp. */
export function scoredClock(raw: Uint8Array, board: string) {
    const save = parsePracticeSave(raw), meta = saveMetaOf(save);
    // The board Overall has the time of the last level: the skill that reached 99 last.
    const index = board === 'Overall' ? lastSkill(save.skills, meta?.levelPlaytime) : SKILLS.indexOf(board);
    const boardTick = meta?.levelPlaytime?.[index], boardMs = meta?.levelPlaytimeMs?.[index];
    if (save.version !== 10 || boardTick === undefined || boardMs === undefined || meta?.playtimeMs === undefined)
        throw Error('need a current engine save with the board clock footer');
    if (save.skills[index]!.xp < xpForLevel(99)) throw Error('saved board must reach level 99');
    const {playtime: endPlaytime} = saveClock(raw);
    if (boardTick <= 0 || boardTick > endPlaytime) throw Error('invalid saved specialist clock');
    if (meta.playtimeMs !== BigInt(endPlaytime * SPECIALIST_TICK_MS)
        || boardMs !== BigInt(boardTick * SPECIALIST_TICK_MS))
        throw Error('saved clocks do not use the live 400 ms tick');
    const stamps = relogsOfSave(raw);
    const relogs = stamps?.relogs ?? 0, boardRelogs = stamps?.levelRelogs[index] ?? 0;
    if (boardRelogs < 0 || boardRelogs > relogs) throw Error('invalid saved specialist relog counts');
    return {
        endPlaytime: endPlaytime + relogs * RELOG_PENALTY_TICKS,
        boardTick: boardTick + boardRelogs * RELOG_PENALTY_TICKS,
    };
}

/** The engine writes both sides of a completed exchange. Count gross inputs, never client offers. */
export function observedSupplies(log: string, account: string, catalog: {id: number; name: string}[]): SupplyRequirement[] {
    const name = account.toLowerCase(), counts = new Map<number, number>();
    const catalogById = new Map(catalog.map(i => [i.id, i.name]));
    for (const line of log.split(/\r?\n/).filter(Boolean)) {
        const row = JSON.parse(line);
        if (typeof row?.from !== 'string' || typeof row.to !== 'string' || !Number.isSafeInteger(row.tick)
            || !Array.isArray(row.fromItems) || !Array.isArray(row.toItems)) throw Error('invalid practice trade ledger entry');
        const from = row.from.toLowerCase(), to = row.to.toLowerCase();
        if (from !== name && to !== name) continue;
        if (from === to) throw Error('trade ledger contains a self transfer');
        for (const item of to === name ? row.fromItems : row.toItems) {
            if (!Number.isSafeInteger(item?.id) || item.id < 0 || !Number.isSafeInteger(item.count) || item.count <= 0)
                throw Error('invalid incoming trade item');
            const id = catalogById.has(item.id) ? item.id : resolveBaseId(item.id);
            const count = (counts.get(id) ?? 0) + item.count;
            if (!Number.isSafeInteger(count)) throw Error('incoming trade item quantity overflow');
            counts.set(id, count);
        }
    }
    return [...counts].sort(([a], [b]) => a - b).map(([itemId, count]) => {
        const item = catalogById.get(itemId);
        if (!item) throw Error('incoming trade item lacks exact catalog ID ' + itemId);
        return {item, count, itemId};
    });
}

export function successfulWorkerLog(log: string): boolean {
    const lines = log.split(/\r?\n/), starts = lines.filter(l => l.startsWith('START '));
    const outs = lines.filter(l => l.startsWith('LOGOUT ')), results = lines.filter(l => l.startsWith('RESULT '));
    return starts.length >= 1 && starts.every(s => /^START \d+ \d+ \d+$/.test(s))
        && outs.length === 1 && outs[0] === 'LOGOUT logged-out'
        && results.length === 1 && /^RESULT ok\b/.test(results[0]!) && !lines.some(l => l.startsWith('REHEARSAL '))
        && lines.lastIndexOf(starts.at(-1)!) < lines.indexOf(outs[0]!) && lines.indexOf(outs[0]!) < lines.indexOf(results[0]!);
}

/** Read one or more segment tick records without retaining their large state streams. */
export async function confirmLivingSession(files: string | readonly string[], account: string, server: string) {
    const list = typeof files === 'string' ? [files] : files;
    let inSegment = false, segments = 0, life: number | undefined;
    for (const file of list) {
        const stream = createReadStream(file), unzip = createGunzip();
        stream.on('error', error => unzip.destroy(error));
        stream.pipe(unzip);
        const lines = createInterface({input: unzip, crlfDelay: Infinity});
        try {
            for await (const line of lines) {
                const row = JSON.parse(line);
                if (!inSegment) {
                    if (row.k !== 'meta') throw Error('incomplete specialist tick record');
                    if (row.account !== account || row.server !== server) throw Error('tick record identity differs');
                    inSegment = true;
                    segments++;
                    continue;
                }
                if (row.k === 'cut' || row.k === 'meta') throw Error('incomplete specialist tick record');
                if (row.k === 'end') { inSegment = false; continue; }
                const p = row.k === 's' || row.k === 'p' ? row.d?.player : null;
                if (!p) continue;
                if (!Number.isSafeInteger(p.lifeId) || p.isDead !== false || p.respawnCount !== 0 || (life !== undefined && p.lifeId !== life))
                    throw Error('specialist rehearsal life changed or is unknown');
                life = p.lifeId;
            }
        } finally {
            lines.close(); stream.destroy(); unzip.destroy();
        }
        if (inSegment) throw Error('specialist tick record has no complete observed life');
    }
    if (segments === 0 || life === undefined) throw Error('specialist tick record has no complete observed life');
}

export type AckEvidence = { ackCapped: number; ackHeldMs: number; maxSingleHoldMs: number };

export function parseAckEvidence(ackText: string): AckEvidence {
    let statCapped = 0;
    let heldMs = 0;
    let hasStat = false;
    for (const m of ackText.matchAll(/^ACK_STAT (\{.*\})$/gm)) {
        try {
            const j = JSON.parse(m[1]!) as { capped?: unknown; heldMs?: unknown };
            hasStat = true;
            statCapped += Number(j.capped) || 0;
            heldMs += Number(j.heldMs) || 0;
        } catch { /* ignore partial line */ }
    }
    let lineCapped = 0;
    let lineHeldMs = 0;
    let maxSingleHoldMs = 0;
    for (const line of ackText.split(/\r?\n/)) {
        if (!line.startsWith('ACK ')) continue;
        const m = /\bheld=(\d+(?:\.\d+)?)ms\b/.exec(line);
        if (m) {
            const ms = Number(m[1]);
            if (Number.isFinite(ms)) {
                lineHeldMs += ms;
                if (ms > maxSingleHoldMs) maxSingleHoldMs = ms;
            }
        }
        if (/\bCAPPED\b/.test(line)) lineCapped++;
    }
    return {
        ackCapped: Math.max(statCapped, lineCapped),
        ackHeldMs: Math.round(hasStat ? heldMs : lineHeldMs),
        maxSingleHoldMs: Math.round(maxSingleHoldMs),
    };
}

export type SupplierDigest = { count: number; source: string | null; configHash: string | null };

export function computeSuppliersDigest(
    specs: readonly { save: unknown; script: string; args?: string[]; env?: Record<string, string>; openedBy?: 'worker' }[],
    rootDir: string,
    hashClosure: (entries: string[], root: string, memo?: Map<string, unknown>) => string,
    resolveEntries: (script: string, args: string[], root: string) => string[],
    memo?: Map<string, unknown>,
): SupplierDigest {
    if (specs.length === 0) return {count: 0, source: null, configHash: null};
    const entries = [...new Set(specs.flatMap(s => resolveEntries(s.script, s.args ?? [], rootDir)))].sort();
    const source = memo !== undefined ? hashClosure(entries, rootDir, memo) : hashClosure(entries, rootDir);
    const normalized = specs.map(s => ({
        script: s.script,
        args: s.args ?? [],
        env: Object.entries(s.env ?? {}).sort(([a], [b]) => a.localeCompare(b)),
        save: s.save,
        ...(s.openedBy ? { openedBy: s.openedBy } : {}),
    }));
    const configHash = createHash('sha256').update(JSON.stringify(normalized)).digest('hex');
    return {count: specs.length, source, configHash};
}

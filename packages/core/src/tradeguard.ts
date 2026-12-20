import * as fs from 'node:fs';
import { join, resolve } from 'node:path';
import { ironmanGroundRules } from './ironman-ground';
import { IRONMAN_PARTNER_QUEST_ITEM_IDS } from './ironman-loss-gate';
import { playerNameForms } from '../../../vendor/rs-sdk/sdk/action-quantity';
import { writeAtomicFile } from './atomic-file';
import { listedAccounts } from './fleet';
import { simBotsDir, simStatusDir, statusReadDirs } from './practice-paths';
import { serverFromEnv } from './bot-env-server';

const root = resolve(import.meta.dir, '../../..');
const defaultVerifiedFile = join(root, '.practice/owned-accounts.json');
const defaultBotsDir = resolve(import.meta.dir, '../../../vendor/rs-sdk/bots');
const OWNED_CACHE_MS = 5 * 60_000;

export type OwnedAccountsOptions = {
    dir?: string;
    simDir?: string;
    statusDirs?: readonly string[];
    verifiedFile?: string;
    fresh?: boolean;
};

type CachedHosts = { sim?: string | null; dir?: string | null };
type BotScanCache = {
    at: number;
    key: string;
    dir: string;
    simDir: string;
    dirMtime: number;
    simDirMtime: number;
    dirScanned: boolean;
    servers: Map<string, CachedHosts>;
    statusVerified: Map<string, Set<string>>;
    unresolvedStatus: Array<{ lower: string; server: string }>;
};
let botScan: BotScanCache | null = null;
let verifiedCache: { file: string; mtimeMs: number; ctimeMs: number; size: number; entries: Record<string, { server: string; at?: number }> } | null = null;

function readBotServer(dir: string, name: string): string | null {
    try {
        const env = fs.readFileSync(join(dir, name, 'bot.env'), 'utf8');
        if (!/^PASSWORD=\S+/m.test(env)) return null;
        return serverFromEnv(env).toLowerCase();
    } catch { return null; }
}

function probeBotServer(dir: string, names: readonly string[]): string | null {
    const tried = new Set<string>();
    for (const name of names) {
        if (!name || tried.has(name)) continue;
        tried.add(name);
        const host = readBotServer(dir, name);
        if (host) return host;
    }
    return null;
}

function addStatusVerified(map: Map<string, Set<string>>, server: string, lower: string): void {
    let set = map.get(server);
    if (!set) {
        set = new Set();
        map.set(server, set);
    }
    set.add(lower);
}

// Invert status verification: read the small status directories and probe only their bot.env files
// instead of enumerating all directories under vendor/rs-sdk/bots.
function getBotScan(dir: string, simDir: string, statusDirs: readonly string[], force = false): BotScanCache {
    const now = Date.now();
    const key = `${dir}\0${simDir}\0${statusDirs.join('\0')}`;
    if (!force && botScan && botScan.key === key && now - botScan.at < OWNED_CACHE_MS) return botScan;
    const servers = new Map<string, CachedHosts>();
    const statusVerified = new Map<string, Set<string>>();
    const unresolvedStatus: Array<{ lower: string; server: string }> = [];
    for (const sDir of statusDirs) {
        if (!fs.existsSync(sDir)) continue;
        let files: string[];
        try { files = fs.readdirSync(sDir); } catch { continue; }
        for (const file of files) {
            if (!file.endsWith('.json') || file.startsWith('_')) continue;
            let status: any;
            try { status = JSON.parse(fs.readFileSync(join(sDir, file), 'utf8')); } catch { continue; }
            if (typeof status?.name !== 'string' || typeof status?.server !== 'string' || !status.pos || (status.skills?.length ?? 0) <= 0) continue;
            const stem = file.slice(0, -5);
            const lower = status.name.toLowerCase();
            if (stem.toLowerCase() !== lower) continue;
            const statusServer = status.server.toLowerCase();
            const candidates = [status.name, stem, lower];
            const cached = servers.get(lower) ?? {};
            const simHost = cached.sim !== undefined ? cached.sim : (cached.sim = probeBotServer(simDir, candidates));
            if (simHost && simHost === statusServer) addStatusVerified(statusVerified, simHost, lower);
            const dirHost = simHost === statusServer ? cached.dir : (cached.dir !== undefined ? cached.dir : (cached.dir = probeBotServer(dir, candidates)));
            if (dirHost && dirHost === statusServer) addStatusVerified(statusVerified, dirHost, lower);
            servers.set(lower, cached);
            if (!simHost && !dirHost && process.platform !== 'win32') {
                unresolvedStatus.push({ lower, server: statusServer });
            }
        }
    }
    botScan = { at: now, key, dir, simDir, dirMtime: 0, simDirMtime: 0, dirScanned: false, servers, statusVerified, unresolvedStatus };
    return botScan;
}

function scanBotDirsIfNeeded(scan: BotScanCache, dir: string, simDir: string): void {
    let mtime = 0;
    try { mtime = fs.statSync(dir).mtimeMs; } catch { /* missing bots dir */ }
    let simMtime = 0;
    try { simMtime = fs.statSync(simDir).mtimeMs; } catch { /* missing sim bots dir */ }
    if (scan.dirScanned && mtime === scan.dirMtime && simMtime === scan.simDirMtime) return;
    scan.dirScanned = true;
    scan.dirMtime = mtime;
    scan.simDirMtime = simMtime;
    for (const [botDir, slot] of [[dir, 'dir'], [simDir, 'sim']] as const) {
        if (!fs.existsSync(botDir)) continue;
        let entries: string[];
        try { entries = fs.readdirSync(botDir); } catch { continue; }
        for (const name of entries) {
            if (name.startsWith('_')) continue;
            const host = readBotServer(botDir, name);
            if (!host) continue;
            const lower = name.toLowerCase();
            const cached = scan.servers.get(lower) ?? {};
            cached[slot] = host;
            scan.servers.set(lower, cached);
        }
    }
    for (const { lower, server } of scan.unresolvedStatus) {
        const cached = scan.servers.get(lower);
        if (cached?.sim === server || cached?.dir === server) {
            addStatusVerified(scan.statusVerified, server, lower);
        }
    }
}

function readVerifiedEntries(verifiedFile: string, force = false): Record<string, { server: string; at?: number }> {
    let mtimeMs = 0, ctimeMs = 0, size = -1;
    try {
        const st = fs.statSync(verifiedFile);
        mtimeMs = st.mtimeMs;
        ctimeMs = st.ctimeMs;
        size = st.size;
    } catch { /* no verified registry yet */ }
    if (!force && verifiedCache && verifiedCache.file === verifiedFile
        && verifiedCache.mtimeMs === mtimeMs && verifiedCache.ctimeMs === ctimeMs && verifiedCache.size === size) {
        return verifiedCache.entries;
    }
    let entries: Record<string, { server: string; at?: number }> = {};
    try { entries = JSON.parse(fs.readFileSync(verifiedFile, 'utf8')); } catch (e) {
        // A partial or damaged file is read again on the next call; only a missing file is cached as empty.
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return {};
    }
    verifiedCache = { file: verifiedFile, mtimeMs, ctimeMs, size, entries };
    return entries;
}

// Called only after successful game authentication. This proves control, unlike a locally created bot.env.
export function recordOwnedAccount(name: string, server: string, verifiedFile = defaultVerifiedFile): void {
    const lower = name.toLowerCase();
    const serverLower = server.toLowerCase();
    const now = Date.now();
    // Skip rewriting the verified registry when this exact account/server was already recorded recently on disk
    // (e.g. rapid relog loops on one account), keeping verifiedCache warm for the subsequent tradePartners() call.
    const cached = readVerifiedEntries(verifiedFile);
    const existing = cached[lower];
    if (existing && existing.server?.toLowerCase() === serverLower
        && typeof existing.at === 'number' && now - existing.at < OWNED_CACHE_MS && verifiedCache && verifiedCache.size >= 0) {
        return;
    }
    let entries: Record<string, { server: string; at?: number }> = {};
    try { entries = JSON.parse(fs.readFileSync(verifiedFile, 'utf8')); } catch (e) {
        // Only a missing file is a first verified login. A damaged registry is never replaced with one entry.
        if ((e as NodeJS.ErrnoException).code !== 'ENOENT') return;
    }
    entries[lower] = { server: serverLower, at: now };
    writeAtomicFile(verifiedFile, JSON.stringify(entries), { ensureDir: true });
    try {
        const st = fs.statSync(verifiedFile);
        verifiedCache = { file: verifiedFile, mtimeMs: st.mtimeMs, ctimeMs: st.ctimeMs, size: st.size, entries };
    } catch {
        verifiedCache = null;
    }
}

// Credentials stay in bot.env. A previous live status or a verified login also proves account control.
// Keep the status and direct-probe cache across owned-accounts.json writes so a new specialist login never
// blocks an active supplier's trade tick on disk I/O.
export function ownedAccounts(server: string, opts?: OwnedAccountsOptions): Set<string> {
    const targetServer = server.toLowerCase();
    const dir = opts?.dir ?? defaultBotsDir;
    const simDir = opts?.simDir ?? simBotsDir(root);
    const verifiedFile = opts?.verifiedFile ?? defaultVerifiedFile;
    const statusDirs = opts?.statusDirs ?? [...statusReadDirs(root), simStatusDir(root)];
    const force = opts?.fresh === true;
    const scan = getBotScan(dir, simDir, statusDirs, force);
    const verified = readVerifiedEntries(verifiedFile, force);
    const names = new Set<string>(scan.statusVerified.get(targetServer));
    const missedVerified: string[] = [];
    for (const [key, entry] of Object.entries(verified)) {
        if (entry?.server?.toLowerCase() !== targetServer) continue;
        const lower = key.toLowerCase();
        const cached = scan.servers.get(lower) ?? {};
        if (cached.sim === undefined) cached.sim = probeBotServer(simDir, [key, lower]);
        if (cached.sim === targetServer) {
            scan.servers.set(lower, cached);
            names.add(lower);
            continue;
        }
        if (cached.dir === undefined) cached.dir = probeBotServer(dir, [key, lower]);
        scan.servers.set(lower, cached);
        if (cached.dir === targetServer) {
            names.add(lower);
            continue;
        }
        if (cached.sim === null && cached.dir === null) missedVerified.push(lower);
    }
    if (process.platform !== 'win32' && (missedVerified.length > 0 || scan.unresolvedStatus.some(u => u.server === targetServer))) {
        scanBotDirsIfNeeded(scan, dir, simDir);
        for (const lower of scan.statusVerified.get(targetServer) ?? []) names.add(lower);
        for (const lower of missedVerified) {
            const cached = scan.servers.get(lower);
            if (cached?.sim === targetServer || cached?.dir === targetServer) names.add(lower);
        }
    }
    return names;
}

// Trade partners: accounts this machine proved, plus every account fleet/owners.json lists on either side (a cloud
// account trades with a local one without either machine holding the other's credentials).
export function tradePartners(server: string): Set<string> {
    return new Set([...ownedAccounts(server), ...listedAccounts(server)]);
}

/**
 * The items a trade can hold without ending Iron Man status (rs-sdk `isPartnerQuestItem`): the Shield of Arrav and
 * Heroes' Quest hand-overs, which need another player, and their noted forms. One home: ironman-loss-gate.ts.
 */
export const IRONMAN_TRADE_ITEMS: ReadonlySet<number> = IRONMAN_PARTNER_QUEST_ITEM_IDS;

/** The refusal for accepting a trade on an Iron Man stage, or null when every offered item on both sides is exempt. */
export function ironmanTradeRefusal(state: any, exempt: (id: number) => boolean = id => IRONMAN_TRADE_ITEMS.has(id)): string | null {
    const offered: { id: number }[] = [...(state?.trade?.myOffer ?? []), ...(state?.trade?.theirOffer ?? [])];
    const bad = offered.filter(i => !exempt(i.id)).map(i => i.id);
    return bad.length ? `trade refused: items ${bad.join(',')} would end Iron Man status` : null;
}

export function tradeRefusal(action: any, state: any, owned: ReadonlySet<string>, ironman = ironmanGroundRules(), exempt?: (id: number) => boolean): string | null {
    let partner: string | null | undefined;
    if (action.type === 'interactPlayer' && action.optionIndex === 4) {
        partner = state?.nearbyPlayers?.find((p: any) => p.index === action.playerIndex)?.name;
    } else if (['clickComponent', 'clickComponentWithOption'].includes(action.type) && [3420, 3546].includes(action.componentId)) {
        partner = state?.trade?.partner;
        const iron = ironman ? ironmanTradeRefusal(state, exempt) : null;
        if (iron) return iron;
    } else return null;
    return partner && playerNameForms(partner.toLowerCase()).some(name => owned.has(name))
        ? null : 'trade refused: partner is not a known owned account';
}

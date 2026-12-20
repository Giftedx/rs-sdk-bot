// Several controllers share the demo server, each a named side: this PC is 'local' (the default), the Codex cloud
// environment 'cloud', a Claude Code cloud environment 'claude-cloud' (FLEET_SIDE=<name>).
// fleet/owners.json names the side and server of each account; credentials never enter it (bot.env stays on the
// machine that owns the account). A controller logs in only accounts of its own side (bot.ts openBot), so two
// machines never fight over one session; an account the file does not list is local. Trades trust the accounts the
// file lists on either side, besides the ones this machine proved itself (tradeguard.ts tradePartners).
// Cross-side transfers are orders in fleet/orders (scripts/fleet-trade.ts), synced through git (scripts/fleet-sync.ts);
// scripts/fleet-agent.ts syncs and runs this machine's side of each order.
import { existsSync, readFileSync, statSync } from 'node:fs';
import { hostname } from 'node:os';
import { join, resolve } from 'node:path';
import { isFleetAccountName } from './account-name';
import { resolveFleetDataDir } from './practice-paths';

const root = resolve(import.meta.dir, '..', '..', '..');
// Fleet data lives on its own branch, fleet-data, checked out at .practice/live/fleet-data (with fallback to .practice/fleet-data)
// so a sync never rebases the code checkout other sessions edit. fleet/ on master is the seed for a machine without it.
export const FLEET_WORKTREE = resolveFleetDataDir(root);
export const FLEET_DIR = () => resolve(process.env.FLEET_DIR ?? (existsSync(join(FLEET_WORKTREE, 'fleet', 'owners.json')) ? join(FLEET_WORKTREE, 'fleet') : join(root, 'fleet')));
export type Side = string;
export type Owner = { side: Side; server: string };
export const SIDE_NAME = /^[a-z][a-z0-9-]{0,23}$/;
export function mySide(): Side {
    const side = process.env.FLEET_SIDE || 'local';
    if (!SIDE_NAME.test(side)) throw Error(`fleet: FLEET_SIDE must be a short lower-case name, not ${side}`);
    return side;
}

let ownersCache: { file: string; mtimeMs: number; ctimeMs: number; size: number; map: Map<string, Owner> } | null = null;

function loadOwnersCached(file: string): Map<string, Owner> {
    let mtimeMs: number, ctimeMs: number, size: number;
    try {
        const st = statSync(file);
        mtimeMs = st.mtimeMs;
        ctimeMs = st.ctimeMs;
        size = st.size;
    } catch (e) {
        if ((e as NodeJS.ErrnoException)?.code === 'ENOENT') return new Map();
        throw e;
    }
    if (ownersCache && ownersCache.file === file && ownersCache.mtimeMs === mtimeMs && ownersCache.ctimeMs === ctimeMs && ownersCache.size === size) {
        return ownersCache.map;
    }
    const raw = JSON.parse(readFileSync(file, 'utf8')) as { accounts?: Record<string, Owner> };
    const out = new Map<string, Owner>();
    for (const [name, o] of Object.entries(raw.accounts ?? {})) {
        if (!isFleetAccountName(name) || typeof o?.side !== 'string' || !SIDE_NAME.test(o.side) || typeof o.server !== 'string') throw Error(`fleet owners: bad entry ${name}`);
        out.set(name.toLowerCase(), { side: o.side, server: o.server.toLowerCase() });
    }
    ownersCache = { file, mtimeMs, ctimeMs, size, map: out };
    return out;
}

export function loadOwners(file = join(FLEET_DIR(), 'owners.json')): Map<string, Owner> {
    return new Map(loadOwnersCached(file));
}

export const sideOf = (name: string, owners?: Map<string, Owner>): Side =>
    (owners ?? loadOwnersCached(join(FLEET_DIR(), 'owners.json'))).get(name.toLowerCase())?.side ?? 'local';

// Refuses a login on an account the other side owns.
export function assertSideOwns(name: string, side = mySide(), owners?: Map<string, Owner>): void {
    const owner = sideOf(name, owners);
    if (owner !== side) throw Error(`fleet: ${name} belongs to the ${owner} side; this controller is ${side}`);
}

// Accounts on `server` that the owners file lists, on either side.
export function listedAccounts(server: string, owners?: Map<string, Owner>): Set<string> {
    const target = server.toLowerCase();
    const map = owners ?? loadOwnersCached(join(FLEET_DIR(), 'owners.json'));
    const out = new Set<string>();
    for (const [n, o] of map) if (o.server === target) out.add(n);
    return out;
}

// Legacy controller heartbeat mirror. Fleet sync maintains it for older readers. New controllers
// use the authoritative per-side ref in fleet-lease.ts and consult the legacy record on first acquisition.
export const LEASE_MAX_AGE_MS = 15 * 60_000;
export type Lease = { side: Side; host: string; pid: number; at: number };
export const thisHost = () => hostname();
export function readLease(side: Side, dir = FLEET_DIR()): Lease | null {
    try {
        const l = JSON.parse(readFileSync(join(dir, 'leases', `${side}.json`), 'utf8'));
        return typeof l?.host === 'string' && Number.isFinite(l.at) ? { side, host: l.host, pid: Number(l.pid), at: l.at } : null;
    } catch { return null; }
}
// The other machine's lease that holds this side now, or null when this machine may run the side.
export function leaseHeldElsewhere(lease: Lease | null, host: string, now = Date.now()): Lease | null {
    return lease && lease.host !== host && now - lease.at < LEASE_MAX_AGE_MS ? lease : null;
}
// The lease a sync publishes: this machine's controller heartbeat (`mine`) unless another machine holds a fresh lease;
// null leaves the file as it is, for a machine with no live controller too.
export function nextLease(current: Lease | null, mine: Lease | null, now = Date.now()): Lease | null {
    return mine && !leaseHeldElsewhere(current, mine.host, now) ? mine : null;
}

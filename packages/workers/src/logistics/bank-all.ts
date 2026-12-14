// Walks an account to one hub bank and banks everything it carries and wears, then reads the whole bank.
// Fleet stock counts need every item in the bank: items in a pack or worn are not in a bank snapshot.
import type { Session } from '../../../core/src/inprocess';
import { depositPack } from '../../../core/src/deposit';
import { carriedItemId } from '../../../core/src/inventory-count';
import { waitUntil } from '../../../core/src/ticks';
import { coldTripScope } from '../../../core/src/route-plan';
import type { Tile } from '../../../core/src/world';
import { inspectFleetState } from './inspect';
import { walkTarget } from './walk';

export const BANK_ALL_DEFAULT: Tile = { x: 3185, z: 3436, level: 0 };
// The walk ends within this many tiles of the bank tile; the bank opens from there.
export const BANK_ALL_REACH = 6;

export type BankAllResult = {
    ok: boolean;
    detail: string;
    walked: boolean;
    packDeposited: number;
    wornRemoved: number;
    bankItems: number;
};

type Row = { id: number; count: number };
export type BankAllWalk = (to: Tile, stop?: () => boolean) => Promise<{ ok: boolean; reason?: string; detail?: string }>;

export function parseBankAllTarget(args: readonly string[], env: Record<string, string | undefined> = {}): Tile {
    const x = Number(env.BANK_X ?? args[0] ?? BANK_ALL_DEFAULT.x);
    const z = Number(env.BANK_Z ?? args[1] ?? BANK_ALL_DEFAULT.z);
    const level = Number(env.BANK_LEVEL ?? args[2] ?? BANK_ALL_DEFAULT.level);
    if (![x, z, level].every(Number.isSafeInteger)) throw Error('bank-all: invalid bank tile');
    return { x, z, level };
}

export function nearTile(p: { worldX: number; worldZ: number; level: number } | null | undefined, to: Tile, reach = BANK_ALL_REACH): boolean {
    return !!p && p.level === to.level && Math.max(Math.abs(p.worldX - to.x), Math.abs(p.worldZ - to.z)) <= reach;
}

// Ground-floor hub banks a long walk can stop at. Under host load a cross-map route search can run past its budget
// (`no route (search over N ms)`) or the route service can time out, while shorter legs still plan.
export const BANK_ALL_HUBS: readonly Tile[] = [
    { x: 3185, z: 3436, level: 0 }, { x: 3253, z: 3420, level: 0 }, { x: 3092, z: 3243, level: 0 }, { x: 3094, z: 3491, level: 0 },
    { x: 2946, z: 3368, level: 0 }, { x: 3013, z: 3355, level: 0 }, { x: 3222, z: 3218, level: 0 }, { x: 3269, z: 3167, level: 0 },
    { x: 2809, z: 3441, level: 0 }, { x: 2727, z: 3492, level: 0 }, { x: 2618, z: 3332, level: 0 }, { x: 2655, z: 3283, level: 0 },
];
export const BANK_ALL_LEGS = 4;
const far = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));

// A walk that failed because the search ran out of time, not because the map has no route.
export function searchTimedOut(r: { ok: boolean; reason?: string; detail?: string }): boolean {
    return !r.ok && (r.reason === 'timeout' || /^no route \(search over \d+ ms\)/.test(r.detail ?? ''));
}

// The Kandarin and eastern boxes of the walker's ferry rule (logistics/walk.ts walkWithFerryFallback).
const inKandarinBox = (t: Tile) => t.level === 0 && t.x >= 2440 && t.x < 2870 && t.z >= 3040 && t.z <= 3530;
const inEastBox = (t: Tile) => t.level === 0 && t.x >= 2870 && t.x <= 3280 && t.z >= 3150 && t.z <= 3510;

// The next leg: the hub nearest to `here` among hubs at least 40 tiles nearer the target than `here` and nearer to
// `here` than the target is. Null when no hub cuts the walk. For an eastern target no Kandarin hub counts: a walk
// east from Kandarin may go back to Ardougne North for the ferry, so a Seers or Catherby leg looped RearEntry
// between Ardougne North and Seers.
export function nextHub(here: Tile, target: Tile, hubs: readonly Tile[] = BANK_ALL_HUBS): Tile | null {
    const left = far(here, target), east = inEastBox(target);
    const cuts = hubs.filter(h => h.level === here.level && far(h, target) <= left - 40 && far(here, h) < left && far(here, h) > BANK_ALL_REACH
        && !(east && inKandarinBox(h)));
    return cuts.sort((a, b) => far(here, a) - far(here, b))[0] ?? null;
}

// Sum of each item id across rows: the totals that a move into the bank must keep.
export function totals(rows: readonly Row[]): Map<number, number> {
    const out = new Map<number, number>();
    for (const r of rows) {
        const id = carriedItemId(r.id);
        out.set(id, (out.get(id) ?? 0) + r.count);
    }
    return out;
}

export async function runBankAll(
    s: Session,
    target: Tile = BANK_ALL_DEFAULT,
    options: { stop?: () => boolean; log?: (line: string) => void; walk?: BankAllWalk } = {},
): Promise<BankAllResult> {
    const log = options.log ?? console.log;
    const walkTo = (to: Tile) => (options.walk ?? ((t, stop) => walkTarget(s, t, false, undefined, stop ? { stop } : undefined)))(to, options.stop);
    const result: BankAllResult = { ok: false, detail: '', walked: false, packDeposited: 0, wornRemoved: 0, bankItems: 0 };
    const fail = (detail: string) => ({ ...result, detail });
    const player = () => s.sdk.getState()?.player;
    const inv = () => s.sdk.getInventory();
    const gear = () => s.sdk.getEquipment();
    if (!await waitUntil(s, () => !!player(), { timeoutTicks: 20 })) return fail('player state unknown');

    if (!nearTile(player(), target)) {
        if (options.stop?.()) return fail('stop requested');
        const tile = (): Tile | null => { const p = player(); return p ? { x: p.worldX, z: p.worldZ, level: p.level } : null; };
        let walk: { ok: boolean; reason?: string; detail?: string } = await walkTo(target);
        // A search that ran out of time walks a nearer hub leg first, then searches again from there. Each hub is
        // walked once a run; with no new hub the search runs again in place (each try fills the shared leg store).
        const visited = new Set<string>();
        for (let leg = 1; !walk.ok && searchTimedOut(walk) && leg <= BANK_ALL_LEGS; leg++) {
            // The Ironman runner can settle and prepare this trip offline.
            // Do not pay for repeated probes or replace the recorded destination with a hub.
            if (coldTripScope.getStore()?.trip && walk.detail?.startsWith('route-service timeout')) break;
            if (options.stop?.()) return fail('stop requested');
            const here = tile(), next = here ? nextHub(here, target) : null;
            const hub = next && !visited.has(`${next.x},${next.z}`) ? next : null;
            if (hub) visited.add(`${hub.x},${hub.z}`);
            log(`BANK_ALL_LEG ${JSON.stringify({ leg, from: here, hub, after: walk.detail ?? walk.reason })}`);
            if (hub) {
                const step = await walkTo(hub);
                if (!step.ok && !searchTimedOut(step)) { walk = step; break; }
            }
            walk = await walkTo(target);
        }
        if (options.stop?.()) return fail('stop requested');
        const p = player();
        if (!walk.ok || !nearTile(p, target)) return fail(`walk failed: ${JSON.stringify(walk)} at=${p ? `${p.worldX},${p.worldZ},${p.level}` : 'unknown'}`);
        result.walked = true;
    }
    if (options.stop?.()) return fail('stop requested');

    const open = async () => {
        const generation = s.bankObservation?.()?.generation ?? 0;
        if (s.sdk.getState()?.bank?.isOpen) return true;
        if (!(await s.bot.openBank()).success) return false;
        return waitUntil(s, () => !!s.sdk.getState()?.bank?.isOpen && (s.bankObservation?.()?.generation ?? 0) > generation, { timeoutTicks: 20 });
    };
    const close = async () => {
        if (!s.sdk.getState()?.bank?.isOpen) return;
        await s.bot.closeBank();
        await waitUntil(s, () => !s.sdk.getState()?.bank?.isOpen, { timeoutTicks: 10 });
    };

    if (inv().length) {
        if (!await open()) return fail('bank did not open for the pack');
        result.packDeposited += await depositPack(s);
        if (!await waitUntil(s, () => inv().length === 0, { timeoutTicks: 10 })) return fail(`pack not empty after deposit: ${inv().length} slots`);
    }
    if (options.stop?.()) return fail('stop requested');

    if (gear().length) {
        // The 2004 bank has no deposit-worn button: each worn item goes to the pack with the bank closed.
        await close();
        for (const row of [...gear()]) {
            if (options.stop?.()) return fail('stop requested');
            const before = totals([...inv(), ...gear()]);
            await s.bot.unequipItem(row);
            const moved = await waitUntil(s, () => !gear().some(g => g.slot === row.slot), { timeoutTicks: 10 });
            const after = totals([...inv(), ...gear()]);
            if (!moved) return fail(`could not remove worn ${row.name ?? row.id}`);
            const id = carriedItemId(row.id);
            if ((after.get(id) ?? 0) !== (before.get(id) ?? 0)) return fail(`worn ${row.name ?? row.id} count changed on removal`);
            result.wornRemoved++;
        }
        if (!await open()) return fail('bank did not open for worn items');
        result.packDeposited += await depositPack(s);
        if (!await waitUntil(s, () => inv().length === 0, { timeoutTicks: 10 })) return fail(`pack not empty after worn deposit: ${inv().length} slots`);
    }
    if (gear().length) return fail(`still wearing ${gear().length} items`);
    await close();

    const observed = await inspectFleetState(s, { requireBank: true, stopped: options.stop, log });
    result.bankItems = observed?.items.length ?? 0;
    result.ok = inv().length === 0 && gear().length === 0 && !!observed;
    result.detail = `bank-all at=${target.x},${target.z} walked=${result.walked} packIds=${result.packDeposited} worn=${result.wornRemoved} bankIds=${result.bankItems}`;
    log(`BANK_ALL ${JSON.stringify(result)}`);
    return result;
}

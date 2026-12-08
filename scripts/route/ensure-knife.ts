// Ensures a Knife (946) is owned in pack or bank before knife-consuming stages (e.g. fletch-banked-willows after Temple of Ikov drops it).
// Usage: bun scripts/route/ensure-knife.ts <account>
import { ensureBankOpen } from '../../packages/core/src/bank-trip';
import { accountOf, getWorld, openBot, settle } from '../../packages/core/src/bot';
import type { Session } from '../../packages/core/src/inprocess';
import { ledgerPhaseOf, setLedgerPhase } from '../../packages/core/src/ledger';
import { waitTicks, waitUntil } from '../../packages/core/src/ticks';
import { knownBanks } from '../../packages/core/src/trip';
import { goTo } from '../../packages/core/src/walk';
import { dismissDialogs, ensureFreshBankOpen, hasDirectChannel } from '../../packages/workers/src/bank-artisan/burst';
import { KNIFE } from '../../packages/workers/src/gather/knife-reset';

export const LUMBRIDGE_KNIFE = { x: 3224, z: 3202, level: 0 } as const;
export const DRAYNOR_BANK = { x: 3092, z: 3243, level: 0 } as const;
const KNIFE_RESPAWN_WAIT_TICKS = 50;

export async function ensureKnife(
    s: Session,
    opts: { stop?: () => boolean; cap?: number; bankFinal?: boolean } = {},
): Promise<{ ok: boolean; source: 'pack' | 'bank' | 'ground'; ticks: number }> {
    const cap = opts.cap ?? Number(process.env.CAP ?? 1500);
    const start = s.tick();
    const over = () => !!opts.stop?.() || s.tick() - start >= cap;
    const inv = () => s.sdk.getInventory() ?? [];
    const held = () => inv().filter(i => i.id === KNIFE).reduce((n, i) => n + i.count, 0);

    await waitUntil(s, () => !!s.sdk.getState()?.player || over(), { timeoutTicks: 10 });
    if (over()) throw Error('ensure-knife stopped before state ready');
    if (held() > 0) return { ok: true, source: 'pack', ticks: s.tick() - start };

    const pos = () => s.sdk.getState()?.player;
    const near = (to: { x: number; z: number; level: number }, r = 4) => {
        const p = pos();
        return !!p && p.level === to.level && Math.max(Math.abs(p.worldX - to.x), Math.abs(p.worldZ - to.z)) <= r;
    };
    const walkTo = async (to: { x: number; z: number; level: number }, label: string) => {
        if (near(to, 2)) return;
        const prev = ledgerPhaseOf(s);
        setLedgerPhase(s, 'route-plan');
        try {
            const left = Math.max(20, cap - (s.tick() - start));
            const r = await goTo(s, await getWorld(), to, accountOf(s), { legTimeoutTicks: Math.min(250, left) });
            if (!r.ok && !near(to, 4)) throw Error(`ensure-knife ${label} walk failed: ${r.detail ?? r.reason}`);
        } finally {
            setLedgerPhase(s, prev);
        }
    };
    const openBankAt = async (bank: { x: number; z: number; level: number }) => {
        await dismissDialogs(s, over);
        if (!s.sdk.getState()?.bank?.isOpen) {
            if (!near(bank, 4)) await walkTo(bank, 'bank');
            const opened = hasDirectChannel(s)
                ? await ensureFreshBankOpen(s, { waitObservation: true, timeoutTicks: 15, stop: over })
                : await ensureBankOpen(s as any, { targetBank: bank, boundsRadius: 4, requireObservation: true, timeoutTicks: 15, stop: over });
            if (!opened.ok) {
                const retry = await ensureBankOpen(s as any, { targetBank: bank, boundsRadius: 4, requireObservation: true, timeoutTicks: 15, stop: over });
                if (!retry.ok) throw Error(`ensure-knife bank ${bank.x},${bank.z} did not open: ${retry.message ?? 'unknown'}`);
            }
        }
    };

    const p0 = pos();
    const nearest = p0
        ? knownBanks()
              .filter(b => b.level === p0.level)
              .sort((a, b) => Math.max(Math.abs(a.x - p0.worldX), Math.abs(a.z - p0.worldZ)) - Math.max(Math.abs(b.x - p0.worldX), Math.abs(b.z - p0.worldZ)))[0]
        : undefined;
    await openBankAt(nearest ?? DRAYNOR_BANK);
    const bankCount = () => (s.bankObservation?.()?.items ?? s.sdk.getState()?.bank?.items ?? [])
        .filter(i => i.id === KNIFE)
        .reduce((n, i) => n + i.count, 0);
    if (bankCount() > 0) {
        await s.bot.closeBank().catch(() => undefined);
        return { ok: true, source: 'bank', ticks: s.tick() - start };
    }
    if (inv().length >= 28) {
        const spare = inv().find(i => i.id !== KNIFE);
        if (spare) {
            await s.bot.depositItem(spare, 1);
            await waitUntil(s, () => inv().length < 28 || over(), { timeoutTicks: 5 });
        }
    }
    await s.bot.closeBank().catch(() => undefined);

    await walkTo(LUMBRIDGE_KNIFE, 'Lumbridge knife');
    let picked = held() > 0;
    for (let i = 0; i < KNIFE_RESPAWN_WAIT_TICKS && !picked && !over(); i++) {
        const ground = s.sdk.findGroundItem(/^knife$/i);
        if (!ground || ground.distance > 6) {
            await waitTicks(s, 2);
            continue;
        }
        await s.bot.pickupItem(ground).catch(() => undefined);
        await waitUntil(s, () => held() > 0 || over(), { timeoutTicks: 3 });
        picked = held() > 0;
    }
    if (held() < 1) throw Error('ensure-knife could not pick up Lumbridge knife');

    if (opts.bankFinal !== false) {
        await openBankAt(DRAYNOR_BANK);
        const kRow = inv().find(i => i.id === KNIFE);
        if (kRow) {
            await s.bot.depositItem(kRow, -1);
            await waitUntil(s, () => bankCount() > 0 || over(), { timeoutTicks: 5 });
        }
        await s.bot.closeBank().catch(() => undefined);
    }
    return { ok: true, source: 'ground', ticks: s.tick() - start };
}

if (import.meta.main) {
    const [account] = process.argv.slice(2);
    if (!account) {
        console.log('RESULT fail usage: bun scripts/route/ensure-knife.ts <account>');
        process.exit(2);
    }
    let stopped = '';
    const s = await openBot(account, { onStop: async (_session, detail) => { stopped = String(detail); } });
    try {
        const r = await ensureKnife(s, { stop: () => !!stopped, bankFinal: true });
        const ok = await settle([s], r.ok, `ensure-knife ${JSON.stringify(r)}`);
        console.log(`RESULT ${ok ? 'ok' : 'fail'} ensure-knife ${JSON.stringify(r)}`);
        if (!ok) process.exitCode = 1;
    } catch (err) {
        await settle([s], false, String(err));
        console.error(`RESULT fail ensure-knife ${String(err)}${stopped ? ` stopped=${stopped}` : ''}`);
        process.exitCode = 1;
    }
}

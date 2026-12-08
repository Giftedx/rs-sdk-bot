// Ensures a Knife (946) is owned in pack or bank before knife-consuming stages (e.g. fletch-banked-willows after Temple of Ikov drops it).
// Usage: bun scripts/route/ensure-knife.ts <account>
import { ensureBankOpen } from '../../packages/core/src/bank-trip';
import { accountOf, getWorld, openBot, settle } from '../../packages/core/src/bot';
import type { Session } from '../../packages/core/src/inprocess';
import { ledgerPhaseOf, setLedgerPhase } from '../../packages/core/src/ledger';
import { waitTicks, waitUntil } from '../../packages/core/src/ticks';
import { knownBanks } from '../../packages/core/src/trip';
import { goTo } from '../../packages/core/src/walk';
import { depositItemsBatchFast, dismissDialogs, ensureFreshBankOpen, hasDirectChannel, withdrawItemsBatchFast } from '../../packages/workers/src/bank-artisan/burst';
import { KNIFE } from '../../packages/workers/src/gather/knife-reset';

export const LUMBRIDGE_KNIFE = { x: 3224, z: 3202, level: 0 } as const;
export const SEERS_KNIFE = { x: 2704, z: 3475, level: 0 } as const;
export const SEERS_BANK = { x: 2725, z: 3493, level: 0 } as const;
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
    const CAMELOT_TELE_RUNES: readonly { id: number; min: number }[] = [
        { id: 563, min: 1 },
        { id: 556, min: 5 },
    ];
    const LUMBRIDGE_TELE_RUNES: readonly { id: number; min: number }[] = [
        { id: 563, min: 1 },
        { id: 556, min: 3 },
        { id: 557, min: 1 },
    ];
    const LUMBRIDGE_TELE_COMPONENT = 1167;
    const LUMBRIDGE_SPAWN = { x: 3222, z: 3218, level: 0 } as const;
    const useSeersKnife =
        near(SEERS_BANK, 30)
        || ((s.sdk.getSkill('Magic')?.baseLevel ?? 1) >= 45
            && !near(DRAYNOR_BANK, 60)
            && !near(LUMBRIDGE_KNIFE, 60));
    const knifeTarget = useSeersKnife ? SEERS_KNIFE : LUMBRIDGE_KNIFE;
    const teleToSeers = useSeersKnife && !near(knifeTarget, 60) && (s.sdk.getSkill('Magic')?.baseLevel ?? 1) >= 45;
    const teleBackToLumbridge = useSeersKnife && opts.bankFinal !== false && (s.sdk.getSkill('Magic')?.baseLevel ?? 1) >= 31;
    const teleRunes: readonly { id: number; min: number }[] = [
        ...(teleToSeers ? CAMELOT_TELE_RUNES : []),
        ...(teleBackToLumbridge ? LUMBRIDGE_TELE_RUNES : []),
    ];
    // Merge minimum counts for overlapping rune IDs (e.g. Law/Air) when pulling both teleports in one bank visit.
    const mergedTeleRunes: { id: number; min: number }[] = [];
    for (const r of teleRunes) {
        const cur = mergedTeleRunes.find(x => x.id === r.id);
        if (cur) cur.min += r.min;
        else mergedTeleRunes.push({ id: r.id, min: r.min });
    }
    const pulledIds = new Set<number>();
    let canLumbridgeAfterKnife = false;
    if (mergedTeleRunes.length > 0) {
        const bankItems = (s.bankObservation?.()?.items ?? s.sdk.getState()?.bank?.items ?? []) as { id: number; count: number }[];
        const curInv = inv();
        const cntInv = (id: number) => curInv.filter(i => i.id === id).reduce((n, i) => n + i.count, 0);
        const cntBank = (id: number) => bankItems.filter(i => i.id === id).reduce((n, i) => n + i.count, 0);
        const pull = (reqsSpec: readonly { id: number; min: number }[]) => {
            const reqs = reqsSpec.flatMap(r => {
                const need = Math.max(0, r.min - cntInv(r.id) - (pulledIds.has(r.id) ? 0 : 0));
                return need > 0 && cntBank(r.id) >= need ? [{ id: r.id, amount: need }] : [];
            });
            return reqs;
        };
        const toPull = pull(mergedTeleRunes);
        const newSlots = toPull.filter(r => cntInv(r.id) === 0).length;
        if (toPull.length > 0 && curInv.length + newSlots <= 27) {
            if (hasDirectChannel(s)) {
                await withdrawItemsBatchFast(s, toPull, { stop: over, timeoutTicks: 5 });
            } else {
                for (const r of toPull) {
                    const row = bankItems.find(i => i.id === r.id);
                    if (row) await s.bot.withdrawItem(r.id, r.amount);
                }
            }
            for (const r of toPull) pulledIds.add(r.id);
            canLumbridgeAfterKnife = teleBackToLumbridge && LUMBRIDGE_TELE_RUNES.every(r => inv().some(i => i.id === r.id && i.count >= r.min));
        } else if (!teleToSeers && teleBackToLumbridge) {
            const lumReqs = pull(LUMBRIDGE_TELE_RUNES);
            const lumSlots = lumReqs.filter(r => cntInv(r.id) === 0).length;
            if (lumReqs.length > 0 && curInv.length + lumSlots <= 27) {
                if (hasDirectChannel(s)) {
                    await withdrawItemsBatchFast(s, lumReqs, { stop: over, timeoutTicks: 5 });
                } else {
                    for (const r of lumReqs) {
                        const row = bankItems.find(i => i.id === r.id);
                        if (row) await s.bot.withdrawItem(r.id, r.amount);
                    }
                }
                for (const r of lumReqs) pulledIds.add(r.id);
                canLumbridgeAfterKnife = LUMBRIDGE_TELE_RUNES.every(r => inv().some(i => i.id === r.id && i.count >= r.min));
            }
        }
    }
    if (!teleBackToLumbridge && !useSeersKnife && !near(knifeTarget, 60) && (s.sdk.getSkill('Magic')?.baseLevel ?? 1) >= 31) {
        const bankItems = (s.bankObservation?.()?.items ?? s.sdk.getState()?.bank?.items ?? []) as { id: number; count: number }[];
        const curInv = inv();
        const cntInv = (id: number) => curInv.filter(i => i.id === id).reduce((n, i) => n + i.count, 0);
        const cntBank = (id: number) => bankItems.filter(i => i.id === id).reduce((n, i) => n + i.count, 0);
        const lumReqs = LUMBRIDGE_TELE_RUNES.flatMap(r => {
            const need = Math.max(0, r.min - cntInv(r.id));
            return need > 0 && cntBank(r.id) >= need ? [{ id: r.id, amount: need }] : [];
        });
        const newSlots = lumReqs.filter(r => cntInv(r.id) === 0).length;
        if (lumReqs.length > 0 && curInv.length + newSlots <= 27) {
            if (hasDirectChannel(s)) {
                await withdrawItemsBatchFast(s, lumReqs, { stop: over, timeoutTicks: 5 });
            } else {
                for (const r of lumReqs) {
                    const row = bankItems.find(i => i.id === r.id);
                    if (row) await s.bot.withdrawItem(r.id, r.amount);
                }
            }
            for (const r of lumReqs) pulledIds.add(r.id);
        }
    }
    if (inv().length >= 28) {
        const spare = inv().find(i => i.id !== KNIFE);
        if (spare) {
            await s.bot.depositItem(spare, 1);
            await waitUntil(s, () => inv().length < 28 || over(), { timeoutTicks: 5 });
        }
    }
    await s.bot.closeBank().catch(() => undefined);

    await walkTo(knifeTarget, useSeersKnife ? 'Seers knife' : 'Lumbridge knife');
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

    let finalBankTarget: { x: number; z: number; level: number } = useSeersKnife ? SEERS_BANK : DRAYNOR_BANK;
    if (canLumbridgeAfterKnife && !near(DRAYNOR_BANK, 80)) {
        if (typeof s.direct === 'function') {
            await s.direct({ type: 'clickComponent', componentId: LUMBRIDGE_TELE_COMPONENT, reason: 'SDK' });
            await waitUntil(s, () => near(LUMBRIDGE_SPAWN, 8) || over(), { timeoutTicks: 8 });
        }
        if (near(LUMBRIDGE_SPAWN, 16)) {
            finalBankTarget = DRAYNOR_BANK;
        }
    }

    if (opts.bankFinal !== false) {
        await openBankAt(finalBankTarget);
        const depIds = pulledIds.size > 0 ? [KNIFE, ...pulledIds] : [KNIFE];
        const present = depIds.filter(id => inv().some(i => i.id === id));
        if (present.length > 0 && hasDirectChannel(s)) {
            await depositItemsBatchFast(s, present.map(id => ({ id, amount: -1 })), { stop: over, timeoutTicks: 5 });
        } else {
            const kRow = inv().find(i => i.id === KNIFE);
            if (kRow) {
                await s.bot.depositItem(kRow, -1);
                await waitUntil(s, () => bankCount() > 0 || over(), { timeoutTicks: 5 });
            }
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

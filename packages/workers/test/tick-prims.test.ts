import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { dismissDialogs, dismissDialogSameTick } from '../src/bank-artisan/burst';
import { gatherItems } from '../../core/src/gather';
import { KNIFE, NORMAL_LOGS, preArmFiremakingKnife } from '../src/gather/wc-burn';
import { shouldAttemptShopUpgrade } from '../src/gather/tools';
import { appendShopSeen, shopSlug } from '../../core/src/shop-seen';

test('dismissDialogs clears dialog in same tick via direct without sleeping or duplicate send', async () => {
    let tick = 10;
    const sent: any[] = [];
    const s = {
        tick: () => tick,
        direct: async (a: any) => { sent.push(a); return { success: true }; },
        sdk: { getState: () => ({ dialog: { isOpen: true, options: [] }, modalOpen: false }) },
        onTick: () => () => {},
    };
    await dismissDialogSameTick(s);
    await dismissDialogSameTick(s);
    expect(sent).toEqual([{ type: 'closeModal', reason: 'SDK' }]);
    expect(tick).toBe(10);
    tick = 11;
    await dismissDialogSameTick(s);
    expect(sent).toHaveLength(2);
    // Explicit dismissDialogs(..., 1, { waitForClose: false }) shares the same-tick path.
    await dismissDialogs(s, undefined, 1, { waitForClose: false });
    expect(sent).toHaveLength(2);
});

test('preArmFiremakingKnife sends knife cut, make1, and follow-up tinderbox action together', async () => {
    const sent: any[] = [];
    const s = {
        direct: async (a: any) => { sent.push(a); return { success: true }; },
        sdk: {
            getInventory: () => [
                { id: 590, slot: 0 },
                { id: KNIFE, slot: 1 },
                { id: NORMAL_LOGS, slot: 2 },
            ],
        },
    };
    const ok = await preArmFiremakingKnife(s, 8889, { type: 'useItemOnItem', sourceSlot: 0, targetSlot: 2, reason: 'SDK' });
    expect(ok).toBe(true);
    expect(sent).toEqual([
        { type: 'useItemOnItem', sourceSlot: 1, targetSlot: 2, reason: 'SDK' },
        { type: 'clickComponent', componentId: 8889, reason: 'SDK' },
        { type: 'useItemOnItem', sourceSlot: 0, targetSlot: 2, reason: 'SDK' },
    ]);
    const noKnife = { direct: s.direct, sdk: { getInventory: () => [{ id: 590, slot: 0 }] } };
    expect(await preArmFiremakingKnife(noKnife, 8889)).toBe(false);
});

test('shouldAttemptShopUpgrade checks live SHOP_SEEN stock for tool shops', () => {
    const base = mkdtempSync(join(tmpdir(), 'tool-shop-seen-'));
    try {
        const now = Date.now();
        const gate = {};
        expect(shouldAttemptShopUpgrade(gate, 6, 100, undefined, { account: 'liveacct', shop: 'axeshop', itemId: 1353, base })).toBe(true);
        for (let i = 0; i < 3; i++) {
            appendShopSeen('live', { at: now - 500, tick: i + 1, bot: 'b', shop: shopSlug("Bob's Brilliant Axes."), items: [{ id: 1353, name: 'Steel axe', count: 0 }] }, base);
        }
        expect(shouldAttemptShopUpgrade(gate, 6, 100, undefined, { account: 'liveacct', shop: 'axeshop', itemId: 1353, base })).toBe(false);
    } finally {
        rmSync(base, { recursive: true, force: true });
    }
});

test('gatherItems stepMine sends 3-tick knife-reset burst when holding knife and normal logs', async () => {
    let tick = 0;
    let oreCount = 0;
    const directCalls: { tick: number; type: string; locId?: number }[] = [];
    const listeners = new Set<() => void>();
    const timer = setInterval(() => {
        tick++;
        if (tick === 2) oreCount = 1;
        for (const cb of [...listeners]) cb();
    }, 1);
    const s = {
        tick: () => tick,
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        direct: async (a: any) => {
            directCalls.push({ tick, type: a.type, ...(a.locId ? { locId: a.locId } : {}) });
            return { success: true };
        },
        sdk: {
            getState: () => ({
                player: { worldX: 2977, worldZ: 3245, level: 0 },
                inventory: [
                    { id: 1265, slot: 0, count: 1 },
                    { id: KNIFE, slot: 1, count: 1 },
                    { id: NORMAL_LOGS, slot: 2, count: 1 },
                    ...(oreCount ? [{ id: 436, slot: 3, count: oreCount }] : []),
                ],
                nearbyLocs: [{ id: 2090, name: 'Rocks', x: 2977, z: 3246, level: 0, distance: 1, reachable: true, optionsWithIndex: [{ text: 'Mine', opIndex: 1 }] }],
                dialog: { isOpen: false },
                modalOpen: false,
            }),
            getEquipment: () => [],
            getSkill: (name: string) => ({ level: name === 'Mining' ? 1 : 1 }),
        },
        bot: { interactLoc: async () => ({ success: true }) },
    } as any;
    try {
        const err = await gatherItems(
            s,
            {} as any,
            [{ id: 436, count: 1, how: 'mine' }],
            async () => ({ ok: true }),
        );
        expect(err).toBeNull();
        expect(directCalls).toEqual([
            { tick: 0, type: 'useItemOnItem' },
            { tick: 0, type: 'clickComponent' },
            { tick: 0, type: 'interactLoc', locId: 2090 },
            { tick: 0, type: 'closeModal' },
        ]);
    } finally {
        clearInterval(timer);
    }
});

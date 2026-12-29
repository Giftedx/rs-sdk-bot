import { expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('Entrana, Mage Arena cellar, Lighthouse, and Ape Atoll sellers are off the map', async () => {
    const { shopSellers, offMap, isEntrana, isMageArenaCellar, isLighthouse, isApeAtoll } = await import('../src/shop-index');
    expect(offMap({ x: 2808, z: 3342, level: 0 })).toBe(true);
    expect(isEntrana({ x: 2808, z: 3342, level: 0 })).toBe(true);
    expect(isMageArenaCellar({ x: 2534, z: 4714, level: 0 })).toBe(true);
    expect(offMap({ x: 2534, z: 4714, level: 0 })).toBe(true);
    expect(isLighthouse({ x: 2509, z: 3639, level: 1 })).toBe(true);
    expect(offMap({ x: 2509, z: 3639, level: 1 })).toBe(true);
    expect(isApeAtoll({ x: 2757, z: 2770, level: 0 })).toBe(true);
    expect(offMap({ x: 2757, z: 2770, level: 0 })).toBe(true);
    expect(isEntrana({ x: 2534, z: 4714, level: 0 })).toBe(false);
    expect(offMap({ x: 2528, z: 3048, level: 0 })).toBe(false);
    expect((shopSellers().get('eye_of_newt') ?? []).map(s => s.npc)).not.toContain('Frincos');
    expect((shopSellers().get('eye_of_newt') ?? []).map(s => s.npc)).toContain('Betty');
    expect((shopSellers().get('lawrune') ?? []).map(s => s.npc)).not.toContain('Lundail');
    expect((shopSellers().get('lobster_pot') ?? []).map(s => s.npc)).not.toContain('Jossik');
    expect((shopSellers().get('lawrune') ?? []).map(s => s.npc)).not.toContain('Tutab');
    expect((shopSellers().get('staff_of_air') ?? []).map(s => s.npc)).toContain('Zaff');
    expect((shopSellers().get('ring_mould') ?? []).map(s => s.npc)).toContain('Rommik');
    expect((shopSellers().get('ring_mould') ?? []).map(s => s.npc)).toContain('Dommik');
    // Port Phasmatys is behind the ghosts' toll; Ali Morrisane and the market seller of Pollnivneach open their shops from their talk alone.
    const buckets = (shopSellers().get('bucket_empty') ?? []).map(s => s.shop);
    expect(offMap({ x: 3658, z: 3477, level: 0 })).toBe(true);
    for (const shop of ['ahoy_generalshop', 'feud_morrisanes', 'pollnivneach_generalstore']) expect(buckets).not.toContain(shop);
    for (const shop of ['generalshop3', 'arheinstore']) expect(buckets).toContain(shop);
    expect((shopSellers().get('beer') ?? []).map(s => s.shop)).not.toContain('fd_bandit_bar');
});

test('shopSellers caches built sellers and invalidates when source files change', async () => {
    const { shopSellers } = await import('../src/shop-index');
    const dir = mkdtempSync(join(tmpdir(), 'shop-cache-'));
    try {
        const contentDir = join(dir, 'content');
        mkdirSync(contentDir, { recursive: true });
        const npcFile = join(contentDir, 'keeper.npc');
        const shopsFile = join(dir, 'shops.json');
        const npcsFile = join(dir, 'npcs.json');
        const cacheFile = join(dir, 'cache', 'shop-sellers.json');
        writeFileSync(npcFile, '[keeper]\nparam=shop_title,Keeper General Store\nparam=owned_shop,general_store\n');
        writeFileSync(shopsFile, JSON.stringify([{ inv: 'general_store', stock: [{ item: 'hammer', count: 5 }] }]));
        writeFileSync(npcsFile, JSON.stringify([{ id: 1, name: 'Keeper', src: 'keeper.npc:1', spawns: [{ x: 3200, z: 3200, level: 0 }] }]));

        const first = shopSellers(cacheFile, shopsFile, npcsFile, contentDir);
        expect(first.get('hammer')?.[0]?.shop).toBe('general_store');
        // The window title keys the shop's open record (shop-seen.ts), whichever line of the block holds it.
        expect(first.get('hammer')?.[0]?.title).toBe('Keeper General Store');
        expect(JSON.parse(readFileSync(cacheFile, 'utf8')).v).toBe(8);

        const hit = shopSellers(cacheFile, shopsFile, npcsFile, contentDir);
        expect(hit.get('hammer')?.[0]?.npc).toBe('Keeper');

        writeFileSync(npcFile, '[keeper]\nparam=owned_shop,other_store\n');
        writeFileSync(shopsFile, JSON.stringify([{ inv: 'other_store', stock: [{ item: 'chisel', count: 3 }] }]));
        const rebuilt = shopSellers(cacheFile, shopsFile, npcsFile, contentDir);
        expect(rebuilt.get('hammer')).toBeUndefined();
        expect(rebuilt.get('chisel')?.[0]?.shop).toBe('other_store');
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

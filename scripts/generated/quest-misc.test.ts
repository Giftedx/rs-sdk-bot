import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    FLOWER_COST_GP,
    FLOWER_FALLBACK_PURCHASES,
    FLOWER_GIRL,
    FLOWER_MIN_COINS,
    FLOWER_PURCHASE_PLAN,
    FLOWER_TARGET_COINS,
    MISC_APPROVAL_SHIFT,
    MISC_APPROVAL_TARGET,
    MISC_APPROVAL_VARP,
    MISC_BANK,
    flowerApprovalCoinsMin,
    flowerApprovalCoinsTarget,
    flowerApprovalCoinsToWithdraw,
    readMiscApproval,
    shouldUseFlowerApproval,
} from './quest-misc';

describe('quest-misc Flower Girl burst approval helpers', () => {
    test('readMiscApproval decodes bits 18..24 of transmitted varp 361 (misc_varbit_1)', () => {
        expect(readMiscApproval(undefined)).toBeUndefined();
        expect(readMiscApproval({})).toBeUndefined();
        expect(readMiscApproval({ varServ: { [MISC_APPROVAL_VARP]: 0 } })).toBe(0);
        // %misc_affection=40 (bits 25..31) | %misc_approval=32 (bits 18..24) | %misc_restotal=12345 (bits 0..17)
        const packed32 = ((40 << 25) | (32 << MISC_APPROVAL_SHIFT) | 12345) | 0;
        expect(readMiscApproval({ varServ: { [MISC_APPROVAL_VARP]: packed32 } })).toBe(32);
        const packed96 = ((40 << 25) | (96 << MISC_APPROVAL_SHIFT) | 0x3ffff) | 0;
        expect(readMiscApproval({ var: { [MISC_APPROVAL_VARP]: packed96 } })).toBe(96);
        const packed127 = ((40 << 25) | (127 << MISC_APPROVAL_SHIFT)) | 0;
        expect(readMiscApproval({ varServ: { [MISC_APPROVAL_VARP]: packed127 } })).toBe(127);
        // varServ takes precedence over client-predicted var.
        expect(readMiscApproval({
            varServ: { [MISC_APPROVAL_VARP]: 96 << MISC_APPROVAL_SHIFT },
            var: { [MISC_APPROVAL_VARP]: 32 << MISC_APPROVAL_SHIFT },
        })).toBe(96);
    });

    test('shouldUseFlowerApproval activates on live runs or funded packs, never on coinless presets', () => {
        expect(shouldUseFlowerApproval(0, {})).toBe(false);
        expect(shouldUseFlowerApproval(500, {})).toBe(false);
        expect(shouldUseFlowerApproval(FLOWER_MIN_COINS, {})).toBe(true);
        expect(shouldUseFlowerApproval(0, { IRONMAN_LIVE_STAGE: '1' })).toBe(true);
        expect(shouldUseFlowerApproval(0, { MISC_FLOWER_APPROVAL: '1' })).toBe(true);
        // Explicit opt-out overrides everything.
        expect(shouldUseFlowerApproval(10_000, { IRONMAN_LIVE_STAGE: '1', MISC_FLOWER_APPROVAL: '0' })).toBe(false);
    });

    test('coin target and withdraw sizing cover +64 approval with >6-sigma buffer and fall back cleanly when broke', () => {
        expect(flowerApprovalCoinsTarget(MISC_APPROVAL_TARGET)).toBe(0);
        expect(flowerApprovalCoinsTarget(127)).toBe(0);
        expect(flowerApprovalCoinsTarget(32)).toBe(FLOWER_TARGET_COINS);
        expect(flowerApprovalCoinsTarget(undefined)).toBe(FLOWER_TARGET_COINS);
        expect(flowerApprovalCoinsTarget(90)).toBe((6 * 2 + 40) * FLOWER_COST_GP);

        expect(flowerApprovalCoinsMin(MISC_APPROVAL_TARGET)).toBe(0);
        expect(flowerApprovalCoinsMin(32)).toBe(64 * 2 * FLOWER_COST_GP);
        expect(flowerApprovalCoinsMin(95)).toBe(12 * FLOWER_COST_GP);

        // Fresh live run: 0 carried, 43,000 banked -> withdraws full 3,300 gp.
        expect(flowerApprovalCoinsToWithdraw(0, 43_000, 32)).toBe(FLOWER_TARGET_COINS);
        // Partial carried coins -> withdraws only the deficit.
        expect(flowerApprovalCoinsToWithdraw(1_000, 43_000, 32)).toBe(FLOWER_TARGET_COINS - 1_000);
        // Already at target -> withdraws nothing.
        expect(flowerApprovalCoinsToWithdraw(FLOWER_TARGET_COINS, 43_000, 32)).toBe(0);
        // Approval already >= 96 -> withdraws nothing.
        expect(flowerApprovalCoinsToWithdraw(0, 43_000, 96)).toBe(0);
        // Coinless preset -> withdraws nothing so caller falls back to weed().
        expect(flowerApprovalCoinsToWithdraw(0, 0, 32)).toBe(0);
        expect(flowerApprovalCoinsToWithdraw(0, 500, 32)).toBe(0);
        // Resume with 10 approval left needs far fewer coins.
        expect(flowerApprovalCoinsToWithdraw(0, 1_000, 86)).toBe(900);
    });

    test('Flower Girl plan, coordinates, and overflow release match flower_girl.rs2 and m40_60/m39_60', () => {
        // 5-packet Tick-A burst: 3 continues + @multi2 opt 1 (2461) + 1 continue -> pauses on page 6.
        expect(FLOWER_PURCHASE_PLAN).toEqual(['R', 'R', 'R', 2461, 'R']);
        expect(FLOWER_PURCHASE_PLAN).toHaveLength(5);
        expect(FLOWER_FALLBACK_PURCHASES).toBeGreaterThanOrEqual(140);
        expect(MISC_BANK).toEqual({ x: 2622, z: 3895, level: 0 });
        expect(FLOWER_GIRL).toEqual({ x: 2514, z: 3866 });

        const src = readFileSync(join(import.meta.dir, 'quest-misc.ts'), 'utf8');
        expect(src).toContain('q.overflow.release(new Set([ITEM.flowers]))');
        expect(src).toContain('ClientProt.OPNPC1');
        expect(src).toContain('dropSlotsBurst');
    });
});

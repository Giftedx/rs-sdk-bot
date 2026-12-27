import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    FLOWER_COST_GP,
    FLOWER_FALLBACK_PURCHASES,
    FLOWER_GIRL,
    FLOWER_GIRL_DOOR,
    FLOWER_LEAVE,
    FLOWER_MIN_COINS,
    FLOWER_PURCHASE_PLAN,
    FLOWER_TARGET_COINS,
    MISC_APPROVAL_SHIFT,
    MISC_APPROVAL_TARGET,
    MISC_APPROVAL_VARP,
    MISC_BANK,
    MISC_CAMELOT_DEST,
    flowerApprovalCoinsMin,
    flowerApprovalCoinsTarget,
    flowerApprovalCoinsToWithdraw,
    flowerSold,
    giftGiven,
    miscExitCamelotWithdraw,
    openFlowerGirl,
    readMiscApproval,
    resumeWantsApproval,
    shouldMiscExitCamelotTele,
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
        expect(MISC_BANK).toEqual({ x: 2619, z: 3895, level: 0 });
        expect(FLOWER_GIRL).toEqual({ x: 2514, z: 3866 });

        const src = readFileSync(join(import.meta.dir, 'quest-misc.ts'), 'utf8');
        expect(src).toContain('q.overflow.release(new Set([ITEM.flowers]))');
        expect(src).toContain('ClientProt.OPNPC1');
        expect(src).toContain('dropSlotsBurst');
        expect(src).toContain('miscExitCamelotWithdraw(');
        expect(src).toContain('shouldMiscExitCamelotTele(');
    });

    test('the door of the house opens before a click on a Flower Girl behind it', async () => {
        const run = async (girl: { reachable?: boolean } | undefined) => {
            const sent: string[] = [];
            const q = {
                npc: () => girl, dialogOpen: () => true, waitUntil: async (f: () => boolean) => f(),
                walk: async (label: string) => { sent.push(label); }, talkTo: async () => { sent.push('talk'); },
                openDoor: async (_label: string, x: number, z: number) => { sent.push(`door ${x},${z}`); },
            } as unknown as Parameters<typeof openFlowerGirl>[0];
            return [await openFlowerGirl(q), ...sent];
        };
        expect(await run({ reachable: true })).toEqual([true, 'talk']);
        expect(await run({})).toEqual([true, 'talk']);
        expect(await run({ reachable: false })).toEqual([true, `door ${FLOWER_GIRL_DOOR.x},${FLOWER_GIRL_DOOR.z}`, 'talk']);
        expect(await run(undefined)).toEqual([false, 'to flower girl']);
        // Native m39_60: the door is loc 4696 at 17,28 of the map square.
        expect(readFileSync(join(import.meta.dir, '../../vendor/rs-sdk/server/content/maps/m39_60.jm2'), 'utf8')).toContain('0 17 28: 4696 ');
    });

    test('a late purchase waits for its last page, and a talk that must end has an answer on the choice page', () => {
        const page = (text: string, isOpen = true) => ({ isOpen, allComponents: [{ text: 'Flower Girl' }, { text }] });
        expect(['Thank you! Here you go.', 'Hello.'].map(text => flowerSold(page(text)))).toEqual([true, false]);
        expect([flowerSold(page('Thank you! Here you go.', false)), flowerSold(undefined)]).toEqual([false, false]);
        expect(['Yes, please.', 'No, thank you.'].map(text => FLOWER_LEAVE.some(re => re.test(text)))).toEqual([false, true]);
        const src = readFileSync(join(import.meta.dir, 'quest-misc.ts'), 'utf8');
        const loop = src.slice(src.indexOf('const buyFlowerApproval'), src.indexOf('const wantApproval'));
        expect(loop).not.toContain('closeDlg()');
    });

    test('a resume buys the missing approval before it goes to the King', () => {
        const low = MISC_APPROVAL_TARGET - 1;
        expect([resumeWantsApproval(low, 80, false), resumeWantsApproval(MISC_APPROVAL_TARGET, 80, false)]).toEqual([true, false]);
        expect([[80, false], [90, false], [90, true]].map(([quest, supported]) => resumeWantsApproval(undefined, quest as number, supported as boolean))).toEqual([false, true, false]);
    });

    test('a gift is given while a second one stays in the pack', () => {
        expect(giftGiven(1, 0)).toBe(true);
        // The row qp-mid-late shoots the monkey of Tai Bwo Wannai Trio with one shortbow and brings one for the princess.
        expect(giftGiven(2, 1)).toBe(true);
        expect(giftGiven(2, 2)).toBe(false);
        const src = readFileSync(join(import.meta.dir, 'quest-misc.ts'), 'utf8');
        const give = src.slice(src.indexOf('const give = async'), src.indexOf('// One Astrid talk per call'));
        expect(give).toContain('giftGiven(held, q.cnt(item))');
        expect(give).not.toContain('q.has(item)');
    });

    test('miscExitCamelotWithdraw and shouldMiscExitCamelotTele gate throne-room Camelot exit on live stage, Magic 45, bank stock, and pack room', () => {
        expect(MISC_CAMELOT_DEST).toEqual({ x: 2757, z: 3478 });
        // Live stage with Magic 91 and spare bank runes -> withdraws 1 Law + 5 Air.
        expect(miscExitCamelotWithdraw({
            liveStage: true, magicLevel: 91, heldLaws: 0, heldAirs: 0, bankLaws: 19, bankAirs: 100, freeSlots: 20,
        })).toEqual([{ id: 563, amount: 1 }, { id: 556, amount: 5 }]);
        // Already holding some runes -> tops up only missing runes & counts only newly added slots.
        expect(miscExitCamelotWithdraw({
            liveStage: true, magicLevel: 45, heldLaws: 1, heldAirs: 2, bankLaws: 0, bankAirs: 3, freeSlots: 0,
        })).toEqual([{ id: 556, amount: 3 }]);
        // Non-live preset, low Magic, short bank (post-reserve), or tight slots -> skips cleanly.
        expect(miscExitCamelotWithdraw({
            liveStage: false, magicLevel: 99, heldLaws: 0, heldAirs: 0, bankLaws: 50, bankAirs: 100, freeSlots: 20,
        })).toEqual([]);
        expect(miscExitCamelotWithdraw({
            liveStage: true, magicLevel: 44, heldLaws: 0, heldAirs: 0, bankLaws: 50, bankAirs: 100, freeSlots: 20,
        })).toEqual([]);
        expect(miscExitCamelotWithdraw({
            liveStage: true, magicLevel: 99, heldLaws: 0, heldAirs: 0, bankLaws: 0, bankAirs: 100, freeSlots: 20,
        })).toEqual([]);
        expect(miscExitCamelotWithdraw({
            liveStage: true, magicLevel: 99, heldLaws: 0, heldAirs: 0, bankLaws: 50, bankAirs: 4, freeSlots: 20,
        })).toEqual([]);
        expect(miscExitCamelotWithdraw({
            liveStage: true, magicLevel: 99, heldLaws: 0, heldAirs: 0, bankLaws: 50, bankAirs: 100, freeSlots: 1,
        })).toEqual([]);

        expect(shouldMiscExitCamelotTele({ magicLevel: 45, laws: 1, airs: 5 })).toBe(true);
        expect(shouldMiscExitCamelotTele({ magicLevel: 45, laws: 1, airs: 5 }, 'boat')).toBe(false);
        expect(shouldMiscExitCamelotTele({ magicLevel: 44, laws: 1, airs: 5 })).toBe(false);
        expect(shouldMiscExitCamelotTele({ magicLevel: 99, laws: 0, airs: 5 })).toBe(false);
        expect(shouldMiscExitCamelotTele({ magicLevel: 99, laws: 1, airs: 4 })).toBe(false);
    });
});

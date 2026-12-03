import { describe, expect, test } from 'bun:test';
import { ClientProt } from '../../../vendor/rs-sdk/server/webclient/src/io/ClientProt';
import {
    MM_CONTINUE_BURST,
    MM_DAERO_LEAVE_TICK2,
    MM_DAERO_TOPICS_TICK1,
    bridgeStagingWaypoints,
    canPickJailDoor,
    gliderPilotBurst,
    planTempleEscape,
    sendMmTalkTokens,
    spiritTreeBurst,
} from '../src/quest/mm-helpers';

describe('Monkey Madness pure helpers', () => {
    test('sendMmTalkTokens flushes up to 5 REV-289 RESUME/IF_BUTTON packets without mutating resumedPauseButton', () => {
        const opcodes: number[] = [];
        const p2s: number[] = [];
        let flushed = 0;
        const client = {
            chatModalId: 4901,
            resumedPauseButton: false,
            writeOpcode: (op: number) => opcodes.push(op),
            out: { p2: (v: number) => p2s.push(v) },
            flush: () => { flushed++; },
        };

        const sent = sendMmTalkTokens(client, MM_DAERO_TOPICS_TICK1);
        expect(sent).toBe(5);
        expect(flushed).toBe(1);
        expect(client.resumedPauseButton).toBe(false);
        expect(opcodes).toEqual(Array(5).fill(ClientProt.IF_BUTTON));
        expect(p2s).toEqual([2471, 2485, 2472, 2485, 2473]);

        opcodes.length = 0;
        p2s.length = 0;
        const sentMixed = sendMmTalkTokens(client, [2461, 'R', 'R', 802, 'R', 'R']);
        expect(sentMixed).toBe(5);
        expect(opcodes).toEqual([
            ClientProt.IF_BUTTON,
            ClientProt.RESUME_PAUSEBUTTON,
            ClientProt.RESUME_PAUSEBUTTON,
            ClientProt.IF_BUTTON,
            ClientProt.RESUME_PAUSEBUTTON,
        ]);
        expect(p2s).toEqual([2461, 4901, 4901, 802, 4901]);

        expect(sendMmTalkTokens({}, MM_CONTINUE_BURST)).toBe(0);
    });

    test('verified packet bursts respect <=5 tokens/tick and exact component ids', () => {
        expect(MM_CONTINUE_BURST.length).toBe(5);
        expect(MM_DAERO_TOPICS_TICK1).toEqual([2471, 2485, 2472, 2485, 2473]);
        expect(MM_DAERO_LEAVE_TICK2).toEqual([2485, 2485, 'R', 'R', 2461]);
        expect(spiritTreeBurst('varrock', 1)).toEqual(['R', 'R', 2461, 'R', 'R']);
        expect(spiritTreeBurst('village', 1)).toEqual(['R', 'R', 2462, 'R', 'R']);
        expect(spiritTreeBurst('village', 2)).toEqual(['R', 2473, 'R']);
        expect(gliderPilotBurst(2471, 14802)).toEqual([2471, 'R', 'R', 14802]);
    });

    test('bridgeStagingWaypoints stages at walkable (2791,2747) >=11 tiles west of Dugopul', () => {
        const dug = { x: 2802, z: 2746 };
        const fromWh = bridgeStagingWaypoints({ x: 2764, z: 2763 });
        expect(fromWh).toEqual([
            { x: 2786, z: 2758, tol: 1 },
            { x: 2791, z: 2747, tol: 1 },
        ]);
        for (const p of fromWh) {
            expect(Math.max(Math.abs(p.x - dug.x), Math.abs(p.z - dug.z))).toBeGreaterThanOrEqual(11);
        }

        const fromJail = bridgeStagingWaypoints({ x: 2771, z: 2796 });
        expect(fromJail[fromJail.length - 1]).toEqual({ x: 2791, z: 2747, tol: 1 });

        const fromGarden = bridgeStagingWaypoints({ x: 2746, z: 2800 });
        expect(fromGarden[0]).toEqual({ x: 2749, z: 2800, tol: 1 });
        expect(fromGarden[fromGarden.length - 1]).toEqual({ x: 2791, z: 2747, tol: 1 });
        expect(bridgeStagingWaypoints({ x: 2791, z: 2747 })).toEqual([]);
    });

    test('planTempleEscape handles Seed 9 landing, ladder-only exits, boxed trapdoor, and ladder blockage', () => {
        // Seed 9 landing (2805,2784) with guard at (2806,2783) walks directly west out to the temple floor.
        expect(planTempleEscape({ x: 2805, z: 2784 }, [{ x: 2806, z: 2783 }, { x: 2803, z: 2785 }])).toEqual({
            kind: 'floor',
            target: { x: 2801, z: 2784 },
        });

        // West & south blocked, only (2806,2785) reachable -> ladder (never walking onto ladder 2805,2785).
        expect(planTempleEscape(
            { x: 2805, z: 2784 },
            [{ x: 2803, z: 2784 }, { x: 2804, z: 2782 }, { x: 2805, z: 2782 }, { x: 2805, z: 2786 }],
        )).toEqual({ kind: 'ladder' });

        // At (2806,2785) hemmed in north/south -> climb ladder immediately.
        expect(planTempleEscape({ x: 2806, z: 2785 }, [{ x: 2805, z: 2783 }, { x: 2805, z: 2786 }])).toEqual({
            kind: 'ladder',
        });

        // Completely boxed at (2806,2784) with neither floor nor (2806,2785) reachable -> trapdoor retry.
        expect(planTempleEscape({ x: 2806, z: 2784 }, [{ x: 2804, z: 2783 }, { x: 2805, z: 2785 }, { x: 2806, z: 2782 }])).toEqual({
            kind: 'trapdoor',
        });

        // Boxed away from trapdoor -> wait for a guard to shift.
        expect(planTempleEscape({ x: 2805, z: 2784 }, [{ x: 2803, z: 2784 }, { x: 2805, z: 2782 }, { x: 2806, z: 2783 }, { x: 2806, z: 2785 }])).toEqual({
            kind: 'wait',
        });
    });

    test('canPickJailDoor enforces lane safety and allows early pick when guard exits west', () => {
        expect(canPickJailDoor([{ x: 2773, z: 2796 }], 0)).toBe(false);
        expect(canPickJailDoor([{ x: 2770, z: 2798, prevX: 2770, prevZ: 2799 }], 0)).toBe(false);
        expect(canPickJailDoor([{ x: 2770, z: 2798, prevX: 2771, prevZ: 2798 }], 0)).toBe(true);
        expect(canPickJailDoor([{ x: 2769, z: 2798 }], 0)).toBe(true);
        expect(canPickJailDoor([{ x: 2773, z: 2801 }], 180)).toBe(true);
    });
});

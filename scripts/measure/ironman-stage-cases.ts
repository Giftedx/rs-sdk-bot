// Login-free replays of strict Ironman live stages (#1704). Each case runs a stage module from scripts/ironman-live-run
// through run-module.ts on the practice bench engine, from a tracked fixture, and passes only on the stage's receipt
// (scripts/ironman-live-run/stage-receipt.ts): exit 0 with the stage's saved outputs met.
import type { BenchCase } from './bench-case-types';
import { loggedOutOnce } from './bench-case-helpers';

// Quest varps of an account with all 68 quests complete (145 QP): loop stages start with assertSweep15Start.
const QUESTS_145_VARPS: Record<number, number> = {
    0: 11, 5: 10, 10: 8, 11: 5, 14: 7, 17: 14, 26: 80, 29: 2, 30: 80, 31: 100, 32: 3, 60: 3, 62: 6, 63: 6, 65: 10, 67: 3,
    68: 16, 71: 4, 76: 6, 77: 2, 80: 4, 101: 145, 107: 5, 111: 9, 112: 7, 116: 15, 122: 7, 130: 4, 131: 9, 139: 75, 144: 100,
    145: 4, 147: 6, 148: 11, 150: 160, 159: 12, 160: 2, 161: 10, 165: 30, 175: 12, 176: 10, 178: 3, 179: 22, 180: 6, 188: 15,
    192: 2, 197: 30, 200: 5, 212: 14, 222: 30, 223: 9, 226: 7, 267: 8, 273: 110, 293: 65, 299: 1_048_576, 302: 60, 307: 110,
    314: 80, 317: 50, 320: 6, 328: 15, 335: 110, 339: 85, 347: 10, 351: 10, 359: 100, 365: 10, 382: 11, 385: 45, 387: 105,
};

/** The stage receipt run-module.ts printed, when it names the stage and passed. */
export function stageReceiptPassed(stdout: string, stage: string): boolean {
    const line = stdout.match(/^STAGE_RECEIPT (\{.+\})$/m)?.[1];
    if (!line || !loggedOutOnce(stdout)) return false;
    try {
        const r = JSON.parse(line) as { stage?: string; pass?: boolean; evaluation?: { pass?: boolean } };
        return r.stage === stage && r.pass === true && r.evaluation?.pass === true;
    } catch {
        return false;
    }
}

export function ironmanStageCases(): BenchCase[] {
    return [
        {
            // Loop D from Runecraft 98 at the Falador west bank: banked essence covers 99, so the stage skips mining and
            // crafts Body with the Falador Teleport home until Runecraft 99, then its receipt checks Runecraft at 99.
            key: 'extra:ironman-stage-loop-d-finish',
            script: 'scripts/ironman-live-run/run-module.ts',
            scriptArgs: ['--script', 'scripts/ironman-live-run/loop-d-live.ts', '--is-loop'],
            preset: 'fresh_lumbridge',
            presetConfig: {
                position: { x: 2946, z: 3368, level: 0 },
                varps: QUESTS_145_VARPS,
                skills: {
                    Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Ranged: 99, Prayer: 99, Magic: 99, Cooking: 99,
                    Woodcutting: 99, Fletching: 99, Fishing: 99, Firemaking: 99, Crafting: 99, Smithing: 99, Mining: 99,
                    Herblore: 99, Agility: 99, Thieving: 99, Runecraft: 98,
                },
                bank: [
                    { id: 1446, count: 1 }, // body talisman
                    { id: 1436, count: 400 }, // rune essence
                    { id: 563, count: 40 }, // law rune
                    { id: 556, count: 300 }, // air rune
                    { id: 1383, count: 1 }, // staff of water
                ],
            },
            pass: s => stageReceiptPassed(s, 'loop-d'),
            timeoutMs: 1_800_000,
        },
        {
            // Loop D from Runecraft 99 at the Edgeville bank, where a finished live run ends: the stage ends at its
            // start and only records the receipt.
            key: 'extra:ironman-stage-loop-d-at-99',
            script: 'scripts/ironman-live-run/run-module.ts',
            scriptArgs: ['--script', 'scripts/ironman-live-run/loop-d-live.ts', '--is-loop'],
            preset: 'fresh_lumbridge',
            presetConfig: {
                position: { x: 3094, z: 3489, level: 0 },
                varps: QUESTS_145_VARPS,
                skills: {
                    Attack: 99, Strength: 99, Defence: 99, Hitpoints: 99, Ranged: 99, Prayer: 99, Magic: 99, Cooking: 99,
                    Woodcutting: 99, Fletching: 99, Fishing: 99, Firemaking: 99, Crafting: 99, Smithing: 99, Mining: 99,
                    Herblore: 99, Agility: 99, Thieving: 99, Runecraft: 99,
                },
                bank: [{ id: 1446, count: 1 }, { id: 1436, count: 53 }, { id: 563, count: 40 }, { id: 556, count: 300 }],
            },
            pass: s => stageReceiptPassed(s, 'loop-d'),
            timeoutMs: 600_000,
        },
    ];
}

import { describe, expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    RELOG_LOGIN_TICKS, RELOG_PENALTY_TICKS, STUN_RELOG_LOGIN_TICKS, relogBeatsWait, relogBoardTicks, relogTicksPerBoard,
} from '../src/relog-cost';

describe('relog cost', () => {
    test('the penalty matches the server constant', () => {
        const playtime = join(import.meta.dir, '../../../vendor/rs-sdk/server/engine/src/util/Playtime.ts');
        if (!existsSync(playtime)) return; // a checkout with no SDK submodule
        const m = /export const RELOG_PENALTY_TICKS = (\d+);/.exec(readFileSync(playtime, 'utf8'));
        expect(Number(m?.[1])).toBe(RELOG_PENALTY_TICKS);
    });

    test('one relog costs each open board the penalty plus the login ticks', () => {
        expect(relogTicksPerBoard()).toBe(6 + RELOG_LOGIN_TICKS);
        expect(relogTicksPerBoard(STUN_RELOG_LOGIN_TICKS)).toBe(8);
        expect(relogTicksPerBoard(0)).toBe(6);
        expect(() => relogTicksPerBoard(-1)).toThrow(/login ticks/);
    });

    test('the board ticks of a relog scale with the open boards', () => {
        // HaggisIron at plan-24 with about 16 open boards: 16 x (6 + 3).
        expect(relogBoardTicks(16)).toBe(144);
        expect(relogBoardTicks(7, 2)).toBe(56);
        expect(relogBoardTicks(0)).toBe(0);
        expect(() => relogBoardTicks(1.5)).toThrow(/open boards/);
    });

    test('a relog beats only a wait longer than its price', () => {
        expect(relogBeatsWait(10, STUN_RELOG_LOGIN_TICKS)).toBe(true);
        expect(relogBeatsWait(8, STUN_RELOG_LOGIN_TICKS)).toBe(false);
        expect(relogBeatsWait(9)).toBe(false);
        expect(relogBeatsWait(10)).toBe(true);
        // The old price of about 1 tick would relog for a 2-tick wait.
        expect(relogBeatsWait(2)).toBe(false);
    });
});

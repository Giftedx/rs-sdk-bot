import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    BARCRAWL_BAR_KEYS,
    BARCRAWL_POST_SIGN_DELAY_TICKS,
    barcrawlPostSignDelay,
} from '../../packages/workers/src/quest/barcrawl';
import {
    decideElementalOreStep,
    ELEMENTAL_ROCK_RETRY_TICKS,
    ELEMENTAL_ROCK_SPAWN_DELAY_TICKS,
} from './quest-elemental';

describe('Barcrawl post-signature p_delay handling', () => {
    test('holds 3 ticks after signature only on Varrock bartenders whose message collides with Rusty Anchor', () => {
        expect(BARCRAWL_POST_SIGN_DELAY_TICKS).toEqual({ jollyboar: 3, bluemoon: 3 });
        expect(barcrawlPostSignDelay('jollyboar')).toBe(3);
        expect(barcrawlPostSignDelay('bluemoon')).toBe(3);
        for (const bar of BARCRAWL_BAR_KEYS) {
            if (bar === 'jollyboar' || bar === 'bluemoon') continue;
            expect(barcrawlPostSignDelay(bar)).toBe(0);
        }
    });

    test('quest-barcrawl waits barcrawlPostSignDelay after signature before leaving the bar', () => {
        const src = readFileSync(join(import.meta.dir, 'quest-barcrawl.ts'), 'utf8');
        expect(src).toContain('barcrawlPostSignDelay(name)');
        expect(src).toContain('if (postSignDelay > 0) await q.waitTicks(postSignDelay)');
    });
});

describe('Elemental Workshop rock spawn and retry timing', () => {
    test('waits out p_delay(1) on spawn tick and next tick before issuing first OpNpc attack', () => {
        expect(ELEMENTAL_ROCK_SPAWN_DELAY_TICKS).toBe(2);
        expect(ELEMENTAL_ROCK_RETRY_TICKS).toBe(6);

        // Tick 0: click rock when no elemental exists.
        expect(decideElementalOreStep({
            tick: 0, hasGroundOre: false, pickedTick: -10, mineIndex: undefined, minePresent: false,
            mineEngaged: false, spawnedAt: -Infinity, freshIndex: undefined, lastMinedAt: -ELEMENTAL_ROCK_RETRY_TICKS,
        })).toEqual({ kind: 'mine' });

        // Ticks 1..5: do not re-click rock while walking / p_arrivedelay / p_delay(1) runs.
        for (let t = 1; t < ELEMENTAL_ROCK_RETRY_TICKS; t++) {
            expect(decideElementalOreStep({
                tick: t, hasGroundOre: false, pickedTick: -10, mineIndex: undefined, minePresent: false,
                mineEngaged: false, spawnedAt: -Infinity, freshIndex: undefined, lastMinedAt: 0,
            })).toEqual({ kind: 'wait' });
        }

        // Tick 6: retry mine if still no spawn.
        expect(decideElementalOreStep({
            tick: 6, hasGroundOre: false, pickedTick: -10, mineIndex: undefined, minePresent: false,
            mineEngaged: false, spawnedAt: -Infinity, freshIndex: undefined, lastMinedAt: 0,
        })).toEqual({ kind: 'mine' });

        // Tick 10: fresh elemental observed -> wait (delayed on spawn tick).
        expect(decideElementalOreStep({
            tick: 10, hasGroundOre: false, pickedTick: -10, mineIndex: 42, minePresent: false,
            mineEngaged: false, spawnedAt: 10, freshIndex: 42, lastMinedAt: 6,
        })).toEqual({ kind: 'wait' });

        // Tick 11: still inside p_delay(1) -> wait (0 refused OpNpc).
        expect(decideElementalOreStep({
            tick: 11, hasGroundOre: false, pickedTick: -10, mineIndex: 42, minePresent: true,
            mineEngaged: false, spawnedAt: 10, freshIndex: undefined, lastMinedAt: 6,
        })).toEqual({ kind: 'wait' });

        // Tick 12: first unlocked tick (spawnedAt + 2) -> attack immediately.
        expect(decideElementalOreStep({
            tick: 12, hasGroundOre: false, pickedTick: -10, mineIndex: 42, minePresent: true,
            mineEngaged: false, spawnedAt: 10, freshIndex: undefined, lastMinedAt: 6,
        })).toEqual({ kind: 'attack', npcIndex: 42 });

        // Tick 13: once engaged, wait without spamming OpNpc.
        expect(decideElementalOreStep({
            tick: 13, hasGroundOre: false, pickedTick: -10, mineIndex: 42, minePresent: true,
            mineEngaged: true, spawnedAt: 10, freshIndex: undefined, lastMinedAt: 6,
        })).toEqual({ kind: 'wait' });
    });

    test('prioritizes ground ore pickup with 3-tick cooldown and preserves sweep import guard', () => {
        expect(decideElementalOreStep({
            tick: 20, hasGroundOre: true, pickedTick: -10, mineIndex: 42, minePresent: false,
            mineEngaged: false, spawnedAt: 10, freshIndex: undefined, lastMinedAt: 6,
        })).toEqual({ kind: 'pickup' });
        expect(decideElementalOreStep({
            tick: 22, hasGroundOre: true, pickedTick: 20, mineIndex: 42, minePresent: false,
            mineEngaged: false, spawnedAt: 10, freshIndex: undefined, lastMinedAt: 6,
        })).toEqual({ kind: 'wait' });
        expect(decideElementalOreStep({
            tick: 23, hasGroundOre: true, pickedTick: 20, mineIndex: 42, minePresent: false,
            mineEngaged: false, spawnedAt: 10, freshIndex: undefined, lastMinedAt: 6,
        })).toEqual({ kind: 'pickup' });

        const src = readFileSync(join(import.meta.dir, 'quest-elemental.ts'), 'utf8');
        expect(src).toContain('if (import.meta.main || !!(globalThis as { QUEST_SESSION?: unknown }).QUEST_SESSION)');
    });
});

import { describe, expect, test } from 'bun:test';
import { deathRecord } from '../../packages/core/src/death-recovery';
import { parseWaitOffline } from '../../packages/core/src/wait-offline';
import { parseSiteToken } from '../../packages/core/src/site-census';
import { healStep, type AccountView } from './plan-row-live';
import { afterDeath, deathReport, goodsLost, isDeath, killedByPlayer, type RowDeath } from './row-death';

const at = (x: number, z: number, by: string) =>
    deathRecord({ tick: 40, at: { x, z, level: 0 }, pack: [{ id: 995, count: 20 }, { id: 329, count: 1 }, { id: 329, count: 1 }], worn: [1329] }, `by=${by} taken=45 hits=1`, 90);
const first = (record = at(2995, 3366, 'Giant rat#87')): RowDeath => ({ step: 'scripts/route/steel-nails.ts 12', record, lost: new Map([[995, 20], [1329, 1]]), owned: new Map([[995, 5]]), logins: [{ tick: () => 60 }, { tick: () => 300 }], reported: false });

describe('a death in a step of a row', () => {
    test('the result of a step names it, and the reading died=false does not', () => {
        expect(['RESULT fail died during to gerrant', 'RESULT fail x died=true', 'RESULT fail x stopped=died', 'RESULT fail boulder died=false'].map(isDeath)).toEqual([true, true, true, false]);
    });
    test('a monster gives one new try for the whole entry', () => {
        const record = at(2995, 3366, 'Giant rat#87');
        expect(afterDeath({ first: null, record, partner: false })).toEqual({ again: true, wait: null });
        expect(afterDeath({ first: null, record: undefined, partner: false })).toEqual({ again: true, wait: null });
        expect(afterDeath({ first: first(), record, partner: false })).toEqual({ again: false, why: 'the second death of this entry, after scripts/route/steel-nails.ts 12' });
        expect(afterDeath({ first: null, record, partner: true }).again).toBe(false);
    });
    test('a player gives a new try only behind the census of a Wilderness site', () => {
        const wait = (x: number, z: number, by = 'player:Red Baron') => {
            const v = afterDeath({ first: null, record: at(x, z, by), partner: false });
            return v.again ? v.wait && [parseSiteToken(v.wait), (parseWaitOffline(v.wait) ?? 0) > 0, /\bcombat=90\b/.test(v.wait), v.wait.includes('Red Baron')] : v.why;
        };
        expect(wait(3226, 3745)).toEqual(['bone-yard', true, true, true]);
        expect(wait(2998, 3933)).toEqual(['wild-course', true, true, true]);
        expect(wait(3222, 3218)).toBe('killed by player:Red Baron, and no census watches that place');
        expect(killedByPlayer(at(2998, 3933, 'unknown'))).toBe(true);
        expect(killedByPlayer(at(3006, 3944, 'Skeleton#92'))).toBe(false);
        expect(killedByPlayer(at(2995, 3366, 'unknown'))).toBe(false);
    });
    test('the report names the goods lost, the goods got again and the ticks since the death', () => {
        const { held } = at(2995, 3366, 'Giant rat#87');
        expect([...held]).toEqual([[995, 20], [329, 2], [1329, 1]]);
        expect([...goodsLost(held, new Map([[329, 1], [1329, 1]]))]).toEqual([[995, 20], [329, 1]]);
        expect(JSON.parse(deathReport('plan-14-knights-sword', first(), 'passed', new Map([[995, 105]])).slice('PLAN_ROW_DEATH '.length))).toEqual({
            stage: 'plan-14-knights-sword', step: 'scripts/route/steel-nails.ts 12', at: '2995,3366,0', by: 'Giant rat#87',
            lost: { 995: 20, 1329: 1 }, again: { 995: 20 }, ticks: 320, end: 'passed',
        });
    });
    test('the next try starts at full Hitpoints, less the two that a walk rests for', () => {
        const view = (now: number) => ({ skills: {}, completeQuests: new Set(), coins: 0, hp: { now, max: 45 } }) as unknown as AccountView;
        expect([45, 43, 42].map(now => healStep(view(now), true))).toEqual([null, null, 'scripts/eat-to-full.ts AT=45 BANK=1']);
        expect(healStep(view(42))).toBeNull();
    });
});

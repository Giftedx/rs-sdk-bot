import { hurtStartStops, watchOreDamage } from '../src/gather/mining';
import { POISON_HITMARK } from '../../core/src/own-hitsplats';
import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { personGoodHeld, playPersonSteps } from '../../../scripts/ironman-live-run/plan-row-live';
import { personSteps } from '../../../scripts/ironman-live-run/plan-stages';
import { loadProvision, saveProvision } from '../../../scripts/ironman-live-run/provision-receipt';

const MM = 'plan-18-monkey-madness', ORE = 'scripts/aio-skiller.ts mining ore 3000 1 MAX_TRIPS=1 NO_ORE_TICKS=400 HURT_START=1 ORE_PROFILE=gold ORE_SITE=gold-alkharid';
const BAR = 'scripts/aio-skiller.ts smithing smelt 2000 gold MAX_MAKE=1 ORE_RESERVE=0 ORDER_MODE=exact', SETTING = `${MM}:1|444:1 ${ORE}|2357:1 ${BAR}`;

/** The rows of the order that the next account plays. */
const inOrder = <T>(run: () => T): T => {
    const before = process.env.IRONMAN_PLAN_ACCOUNT;
    process.env.IRONMAN_PLAN_ACCOUNT = 'NextSafe';
    try { return run(); } finally { if (before === undefined) delete process.env.IRONMAN_PLAN_ACCOUNT; else process.env.IRONMAN_PLAN_ACCOUNT = before; }
};
const read = (setting: string | undefined) => inOrder(() => personSteps(setting));

test('a setting names one stage and its steps, each with the good that it makes', () => {
    expect(read(undefined)).toBeNull();
    expect(read('')).toBeNull();
    const asked = read(SETTING)!;
    expect(asked.stage).toBe(MM);
    expect(asked.steps.map(s => s.text)).toEqual([ORE, BAR]);
    expect(asked.steps.map(s => [s.skipIfOwnedIds, s.skipIfOwnedMin])).toEqual([[[444], 1], [[2357], 1]]);
    expect(read(`${MM}:2|free:8 scripts/aio-logistics.ts bank-all 3092 3243 0`)!.steps[0]!.needsFreeSlots).toBe(8);
});

test('an unknown stage, step, setting or good is refused with its reason', () => {
    expect(() => read(`plan-18-no-such-row:1|2357:1 ${BAR}`)).toThrow('PLAN_ROW_FIRST: plan-18-no-such-row is no stage of this order');
    expect(() => read(`${MM}|2357:1 ${BAR}`)).toThrow('PLAN_ROW_FIRST: no number after the stage');
    expect(() => read(`${MM}:1`)).toThrow('PLAN_ROW_FIRST: no step');
    expect(() => read(`${MM}:1|${BAR}`)).toThrow('PLAN_ROW_FIRST: no good before the step');
    // No row of the order plays these scripts: a free command, and a script that a wrapper would start.
    expect(() => read(`${MM}:1|2357:1 scripts/fleet-order.ts x`)).toThrow('PLAN_ROW_FIRST: no row of this order plays scripts/fleet-order.ts');
    expect(() => read(`${MM}:1|2357:1 scripts/route/retry-safe-stop.ts "scripts/fleet-order.ts x"`)).toThrow('no row of this order plays scripts/fleet-order.ts');
    expect(() => read(`${MM}:1|2357:1 rm -rf /`)).toThrow('PLAN_ROW_FIRST:');
    // A guard of the run is no setting of a step.
    for (const key of ['EAT_GUARD=0', 'OWN_KILL_LOOT_GUARD=0', 'IRONMAN_LIVE_STAGE=0', 'STALL_TICKS=0', 'SESSION_HP_FLOOR=0']) {
        expect(() => read(`${MM}:1|2357:1 ${BAR} ${key}`)).toThrow(`PLAN_ROW_FIRST: no step of this order sets ${key.split('=')[0]}`);
        expect(() => read(`${MM}:1|2357:1 scripts/route/retry-safe-stop.ts "${BAR} ${key}"`)).toThrow(`no step of this order sets ${key.split('=')[0]}`);
    }
});

/** An account with `owned`, whose steps make their good, and the record of the row on disk. */
function account(owned: Map<number, number>) {
    const dir = mkdtempSync(join(tmpdir(), 'person-')), file = join(dir, 'p.json'), played: string[] = [], lines: string[] = [];
    const view = () => ({ bankObserved: true, ownedCounts: owned, skills: {}, completeQuests: new Set<string>(), coins: 0 }) as any;
    return {
        owned, played, lines, end: () => rmSync(dir, { recursive: true, force: true }),
        /** One start of the job. A step in `stopAt` ends with a stop, after its good when `made` says so. */
        start: (stopAt?: string, made = false) => {
            const asked = read(SETTING)!, provision = loadProvision(file, 'A', MM);
            return playPersonSteps({
                asked, stage: MM, view, provision, save: () => saveProvision(file, provision), line: l => lines.push(l),
                play: async step => {
                    played.push(step.text === ORE ? 'ore' : 'bar');
                    const make = () => { if (step.text === ORE) owned.set(444, 1); else { owned.set(444, 0); owned.set(2357, 1); } };
                    if (stopAt === step.text) { if (made) make(); throw Error('stop'); }
                    make();
                },
            });
        },
    };
}

test('the steps run once, and the log names the person', async () => {
    const a = account(new Map());
    await a.start();
    expect(a.played).toEqual(['ore', 'bar']);
    expect(a.lines[0]).toMatch(/^PLAN_ROW_FIRST \{.*"asked":"by a person"/);
    expect(a.lines.at(-1)).toMatch(/^PLAN_ROW_FIRST_DONE \{.*"asked":"by a person"/);
    // The quest took the bar, and the supervisor starts the job again: no second bar.
    a.owned.set(2357, 0);
    await a.start();
    expect(a.played).toEqual(['ore', 'bar']);
    expect(a.lines.at(-1)).toContain('played before');
    a.end();
});

test('a stop in the middle goes on with the good that is still missing', async () => {
    // Stopped before the ore, after the ore, before the bar and after the bar.
    for (const [stopAt, made, again] of [[ORE, false, ['ore', 'bar']], [ORE, true, ['bar']], [BAR, false, ['bar']], [BAR, true, []]] as const) {
        const a = account(new Map());
        await expect(a.start(stopAt, made)).rejects.toThrow('stop');
        a.played.length = 0;
        await a.start();
        expect(a.played).toEqual([...again]);
        expect(a.owned.get(2357)).toBe(1);
        a.owned.set(2357, 0);
        await a.start();
        expect(a.played).toEqual([...again]);
        a.end();
    }
});

test('steps that leave the good missing fail the row', async () => {
    const asked = read(SETTING)!, view = () => ({ bankObserved: true, ownedCounts: new Map(), skills: {}, completeQuests: new Set<string>(), coins: 0 }) as any;
    let saved = 0;
    await expect(playPersonSteps({ asked, stage: MM, view, provision: { account: 'A', stage: MM, steps: {} }, save: () => saved++, line: () => {}, play: async () => {} }))
        .rejects.toThrow(`PLAN_ROW_STEP_FAILED ${MM}: ${BAR}: RESULT fail 2357:1 still missing after the steps of a person`);
    expect(saved).toBe(0);
});

test('another stage, or no setting, plays nothing and says nothing', async () => {
    const quiet = { view: () => null, provision: { account: 'A', stage: 'plan-32-holy-grail', steps: {} }, save: () => { throw Error('saved'); }, line: () => { throw Error('said'); }, play: async () => { throw Error('played'); } };
    expect(await playPersonSteps({ ...quiet, asked: read(SETTING), stage: 'plan-32-holy-grail' })).toBe(false);
    expect(await playPersonSteps({ ...quiet, asked: null, stage: MM })).toBe(false);
});

test('a pack with room needs no bank step', () => {
    const [step] = read(`${MM}:1|free:8 scripts/aio-logistics.ts bank-all 3092 3243 0`)!.steps, view = (packUsed?: number) => ({ packUsed, skills: {}, completeQuests: new Set<string>(), coins: 0 }) as any;
    expect(personGoodHeld(step!, view(20))).toBe(true);
    expect(personGoodHeld(step!, view(21))).toBe(false);
    expect(personGoodHeld(step!, view())).toBe(false);
});

test('only HURT_START=1 lets the ore step of a person start hurt, with a third of the Hitpoints and no ore', () => {
    const hurt = { hp: 39, maxHp: 45, ore: 0 };
    expect(hurtStartStops({ ...hurt, allowed: false })).toBe(true);
    expect(hurtStartStops({ ...hurt, allowed: true })).toBe(false);
    // Run 52803289693: 37 of 75 after one poison hit on the way to the mine.
    expect(hurtStartStops({ hp: 37, maxHp: 75, ore: 0, allowed: true })).toBe(false);
    expect(hurtStartStops({ ...hurt, hp: 14, allowed: true })).toBe(true);
    expect(hurtStartStops({ ...hurt, ore: 1, allowed: true })).toBe(true);
    expect(hurtStartStops({ ...hurt, hp: 45, allowed: false })).toBe(false);
});

test('the check reads the decoded step that a wrapper starts, not its escapes', () => {
    const wrapped = (inner: string) => `${MM}:1|2357:1 scripts/route/retry-safe-stop.ts "${inner}"`;
    expect(() => read(wrapped(`${BAR} EAT\\u005fGUARD=0`))).toThrow('no step of this order sets EAT_GUARD');
    expect(() => read(wrapped(`${BAR} -- EAT\\u005fGUARD=0`))).toThrow('no step of this order sets EAT_GUARD');
    expect(() => read(wrapped('scripts\\u002ffleet-order.ts x'))).toThrow('no row of this order plays scripts/fleet-order.ts');
    expect(() => read(wrapped(`scripts/route/retry-safe-stop.ts \\"${BAR} EAT\\\\u005fGUARD=0\\"`))).toThrow('no step of this order sets EAT_GUARD');
    expect(() => read(`${MM}:1|2357:1 ${BAR} 'EAT_GUARD=0'`)).toThrow('no step of this order sets EAT_GUARD');
    expect(() => read(`${MM}:1|2357:1 ${BAR} "x`)).toThrow('unterminated');
    expect(read(wrapped(BAR))!.steps).toHaveLength(1);
});

test('with HURT_START=1 poison does not end the ore step above a third of the Hitpoints, and a hit does', () => {
    const play = (type: number, hpAfter: number, poisonOk: boolean) => {
        let hp = 41, tick: () => void = () => {};
        const seen: number[] = [], localPlayer = { damageTypes: [0, 0, 0, 0], damageCycles: [0, 0, 0, 0] };
        const s = { tick: () => 32, onTick: (f: () => void) => { tick = f; return () => {}; }, client: { localPlayer, getClientCycle: () => 100 },
            sdk: { getSkill: () => ({ level: hp, baseLevel: 65 }), getState: () => ({}) } };
        watchOreDamage(s as never, e => { seen.push(e.hpAfter); }, poisonOk);
        tick();
        hp = hpAfter; localPlayer.damageTypes[0] = type; localPlayer.damageCycles[0] = 170;
        tick();
        return seen;
    };
    expect(play(POISON_HITMARK, 40, true)).toEqual([]);
    expect(play(POISON_HITMARK, 40, false)).toEqual([40]);
    expect(play(POISON_HITMARK, 22, true)).toEqual([]);
    expect(play(POISON_HITMARK, 21, true)).toEqual([21]);
    expect(play(1, 40, true)).toEqual([40]);
});

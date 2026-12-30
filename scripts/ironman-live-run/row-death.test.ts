import { describe, expect, test } from 'bun:test';
import { deathRecord } from '../../packages/core/src/death-recovery';
import { parseWaitOffline } from '../../packages/core/src/wait-offline';
import { parseSiteToken } from '../../packages/core/src/site-census';
import { healStep, parseStatusView, stepDecision, type AccountView } from './plan-row-live';
import { deathLines } from '../route/retry-safe-stop';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import { planRowInfo, planStageForRow, type RowSpec } from './plan-stages';
import { noteRowDeath, type RowDeathNotes } from './repeat-failure';
import { afterDeath, deathAtLogin, deathBefore, deathReport, endStepDeath, goodsLost, isDeath, killedByPlayer, playRowEntry, recordOfLine, RowDeathAgain, stepDied, afterStepDeath, type RowDeath, type LastSeen, type RowDeaths, type StepDeath } from './row-death';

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
        // The banker at Lundail's lever faced the account before a player killed it.
        expect(wait(3092, 3957, 'Gundai#902')).toEqual(['wild-course', true, true, false]);
        expect(wait(3222, 3218, 'Man#1')).toBeNull();
        expect(wait(3222, 3218)).toBe('killed by player:Red Baron, and no census watches that place');
        expect(killedByPlayer(at(2998, 3933, 'unknown'))).toBe(true);
        expect(killedByPlayer(at(3006, 3944, 'Skeleton#92'))).toBe(false);
        expect(killedByPlayer(at(2995, 3366, 'unknown'))).toBe(false);
    });
    test('the report names the goods lost, the goods got again and the ticks since the death', () => {
        const { held } = at(2995, 3366, 'Giant rat#87');
        expect([...held]).toEqual([[995, 20], [329, 2], [1329, 1]]);
        expect([...goodsLost(held, new Map([[329, 1], [1329, 1]]))]).toEqual([[995, 20], [329, 1]]);
        expect(JSON.parse(deathReport('plan-14-knights-sword', first(), 'passed', new Map([[995, 105]])).slice('DEATH row '.length))).toEqual({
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

/** One death in a step of the row, with what the runner was asked to do, in order. */
const death = (deaths: RowDeaths, o: Partial<StepDeath> = {}) => {
    const did: string[] = [];
    let out = false;
    const run = endStepDeath({
        deaths, stage: 'plan-14-knights-sword', step: 'scripts/route/steel-nails.ts 12', result: 'RESULT fail steel-nails Error: mining health or life changed', partner: false,
        login: { tick: () => 60 }, logOut: async () => { out = true; did.push('logout'); },
        // The watch of the login writes the record during the logout.
        record: () => out ? at(2995, 3366, 'Giant rat#87') : undefined,
        goods: () => ({ owned: new Map([[995, 5], [329, 2], [1329, 1]]), carried: new Map([[329, 2], [1329, 1]]) }),
        waitFree: async () => { did.push('wait'); return true; }, emit: line => did.push(line), ...o,
    });
    return { did, run };
};
const reports = (deaths: RowDeaths, lines: string[]) => {
    deaths.report = (end, why) => {
        if (!deaths.first || deaths.first.reported) return;
        deaths.first.reported = true;
        lines.push(deathReport('plan-14-knights-sword', deaths.first, end, new Map([[995, 105]]), why));
    };
};

describe('the deaths of one row entry', () => {
    test('a step that names no death died when its login recorded one in the step', () => {
        const record = at(3028, 9738, 'unknown');
        const nails = 'RESULT fail steel-nails Error: mining health or life changed';
        expect(stepDied(nails, { record })).toBe(true);
        expect(stepDied(nails, { dead: true })).toBe(true);
        expect(stepDied(nails, {})).toBe(false);
        // A death of an earlier step of the same login.
        expect(stepDied(nails, { record, before: record })).toBe(false);
    });
    test('a step that ends well on a login that the death ends counts as a death, and a planned death does not', () => {
        const done = 'RESULT ok ticks=303 boughtTotal=1 stop=stock-target targetMet=1', record = {} as never;
        expect(stepDied(done, { ok: true, record, ending: true })).toBe(true);
        expect(stepDied(done, { ok: true, record })).toBe(false);
        expect(stepDied(done, { ok: true })).toBe(false);
    });

    test('a death in a step that ends well starts the row again, also in a step with tries', () => {
        // The first try of a step with `tries` gives 'again' (plan-row-live.ts afterFailure), and a step that ended well plays no second one.
        for (const failure of ['again', 'on', 'stop'] as const) expect(afterStepDeath({ cut: true, ok: true, meal: false, failure })).toBe('row');
        expect(afterStepDeath({ cut: true, ok: false, meal: false, failure: 'again' })).toBe('step');
        expect(afterStepDeath({ cut: true, ok: false, meal: false, failure: 'stop' })).toBe('row');
        expect(afterStepDeath({ cut: true, ok: false, meal: true, failure: 'stop' })).toBe('step');
    });

    test('without the cut `quest-again` a death in a step that ends well gives the next step a new login', () => {
        for (const failure of ['again', 'on', 'stop'] as const) {
            expect(afterStepDeath({ cut: false, ok: true, meal: false, failure })).toBe('login');
            expect(afterStepDeath({ cut: false, ok: false, meal: false, failure })).toBe('step');
        }
    });

    test('the death of a step in a child process keeps its tile and attacker, with unknown goods and ticks', async () => {
        const seen = deathLines();
        for (const piece of ['START 2658 3319 0\nDEATH at=2651,33', '18,0 wild=0 hp=30/44 by=Knight_of_Ardougne#23 taken=30 hits=1 script=aio-skiller.ts\nEVENTS {}']) seen.push(piece);
        const record = recordOfLine(`RETRY_SAFE_STOP_${seen.last()}`)!;
        expect(record).toEqual({ tick: 0, at: { x: 2651, z: 3318, level: 0 }, by: 'Knight_of_Ardougne#23', combat: 0 });
        expect(recordOfLine('RETRY_SAFE_STOP attempt=1 RESULT fail died')).toBeUndefined();
        const deaths: RowDeaths = { first: null };
        await death(deaths, { login: null, record: () => record }).run;
        expect(JSON.parse(deathReport('plan-08-thieve-knights', deaths.first!, 'passed', new Map()).slice('DEATH row '.length)))
            .toMatchObject({ at: '2651,3318,0', by: 'Knight_of_Ardougne#23', lost: null, again: {}, ticks: null });
        // Without the combat level no census can tell who hunts the account.
        expect(afterDeath({ first: null, record: { ...record, by: 'player:Red Baron', at: { x: 2998, z: 3933, level: 0 } }, partner: false }).again).toBe(false);
    });
    test('the first death starts the row once more, and the second one in any other step ends it as died, logged out', async () => {
        const lines: string[] = [], plays: boolean[] = [], did: string[] = [];
        const row = playRowEntry(async (deaths, again) => {
            plays.push(again);
            reports(deaths, lines);
            const d = death(deaths, { step: again ? 'scripts/aio-quester.ts sweep squire' : 'scripts/route/steel-nails.ts 12', emit: line => lines.push(line) });
            await d.run.finally(() => did.push(...d.did));
            throw new RowDeathAgain('plan-14-knights-sword', 'scripts/route/steel-nails.ts 12');
        });
        await expect(row).rejects.toThrow(/^died in plan-14-knights-sword, the second death of this entry, after scripts\/route\/steel-nails\.ts 12: PLAN_ROW_STEP_FAILED /);
        expect(plays).toEqual([false, true]);
        expect(did).toEqual(['logout', 'logout']);
        expect(lines.map(l => JSON.parse(l.slice('DEATH row '.length))).map(l => [l.step, l.end])).toEqual([['scripts/route/steel-nails.ts 12', 'died'], ['scripts/aio-quester.ts sweep squire', 'died']]);
    });
    test('the retry of a quest and the new start of the row share the one try', async () => {
        const deaths: RowDeaths = { first: null };
        // The quest plays again after its first death, with no new start of the row.
        await death(deaths, { step: 'scripts/aio-quester.ts sweep squire' }).run;
        expect(deaths.first?.step).toBe('scripts/aio-quester.ts sweep squire');
        await expect(death(deaths).run).rejects.toThrow('died in plan-14-knights-sword, the second death of this entry');
    });
    test('a row that passes after its death plays twice and reports nothing as failed', async () => {
        const lines: string[] = [];
        let plays = 0;
        expect(await playRowEntry(async deaths => {
            reports(deaths, lines);
            if (++plays === 1) { await death(deaths).run; throw new RowDeathAgain('plan-14-knights-sword', 'x'); }
            deaths.report!('passed');
            return 'done';
        })).toBe('done');
        expect(plays).toBe(2);
        expect(lines).toHaveLength(1);
        expect(lines[0]).toStartWith('DEATH row {');
    });
    test('a next try with no way to the kit fails with that reason in the line of the death', async () => {
        const lines: string[] = [];
        let plays = 0;
        await expect(playRowEntry(async deaths => {
            reports(deaths, lines);
            if (++plays === 1) { await death(deaths).run; throw new RowDeathAgain('plan-14-knights-sword', 'x'); }
            throw new Error('PLAN_ROW_COINS_SHORT plan-14-knights-sword: 40 of 560 coins');
        })).rejects.toThrow('PLAN_ROW_COINS_SHORT');
        expect(JSON.parse(lines[0]!.slice('DEATH row '.length))).toMatchObject({ end: 'failed', why: 'PLAN_ROW_COINS_SHORT plan-14-knights-sword: 40 of 560 coins', lost: { 995: 20 } });
        expect(plays).toBe(2);
    });
    test('an entry that ends for a cause outside the row hands its death to the next entry, and the death there ends the row', async () => {
        const lines: string[] = [], notes: RowDeathNotes = {}, stage = 'plan-14-knights-sword';
        const entry = (body: (deaths: RowDeaths) => Promise<unknown>) => {
            lines.length = 0;
            return playRowEntry(async deaths => { reports(deaths, lines); return body(deaths); }, deathBefore(notes[stage]));
        };
        await expect(entry(async deaths => {
            await death(deaths).run;
            throw new Error('LIVE_ACCOUNT_CAP: 11 fleet accounts are online');
        })).rejects.toThrow('LIVE_ACCOUNT_CAP');
        noteRowDeath(notes, 'plan-15', lines.join('\n'));
        expect(notes).toEqual({});
        noteRowDeath(notes, stage, `START\n${lines.join('\n')}\n[run-module] Stage failed`);
        expect(notes).toEqual({ [stage]: 'scripts/route/steel-nails.ts 12' });
        // A second refused login brings no death of its own, and the note stays.
        await expect(entry(async () => { throw new Error('LIVE_ACCOUNT_CAP: 11 fleet accounts are online'); })).rejects.toThrow('LIVE_ACCOUNT_CAP');
        expect(lines).toEqual([]);
        noteRowDeath(notes, stage, lines.join('\n'));
        await expect(entry(deaths => death(deaths, { emit: line => lines.push(line) }).run)).rejects.toThrow(`died in ${stage}, the second death of this entry, after scripts/route/steel-nails.ts 12`);
        expect(lines.map(l => JSON.parse(l.slice('DEATH row '.length)).end)).toEqual(['died']);
        expect(deathBefore(undefined)).toBeNull();
    });
    test('without a clear census the row goes on after a monster, and ends after a player that 1 Hitpoint names', async () => {
        const killed = (respawnHp: number | undefined, x = 3226, z = 3745) => {
            const waits: string[] = [], deaths: RowDeaths = { first: null };
            const run = death(deaths, { record: () => ({ ...at(x, z, 'Skeleton#92'), respawnHp }), waitFree: async w => { waits.push(parseSiteToken(w)!); return false; } }).run;
            return run.then(() => [...waits, 'goes on'], (e: Error) => [...waits, /, (.*?): PLAN_ROW/.exec(e.message)![1]]);
        };
        expect(await killed(90)).toEqual(['bone-yard', 'goes on']);
        expect(await killed(undefined)).toEqual(['bone-yard', 'goes on']);
        for (const hp of [1, 2]) expect(await killed(hp)).toEqual(['bone-yard', 'killed by Skeleton#92, and the census did not find the place free']);
        // The mark of an older kill leaves 1 Hitpoint after each death for a while, also in a town.
        expect(await killed(1, 2995, 3366)).toEqual(['goes on']);
    });
    test('the attacker is read after the logout: a player outside the Wilderness ends the row, one in it waits for the census', async () => {
        const killed = (x: number, z: number, free: boolean) => {
            const did: string[] = [], deaths: RowDeaths = { first: null };
            reports(deaths, did);
            return { did, run: death(deaths, { logOut: async () => { did.push('logout'); }, record: () => did.length ? at(x, z, 'player:Red Baron') : undefined, waitFree: async w => { did.push(parseSiteToken(w)!); return free; }, emit: line => did.push(line) }).run };
        };
        const town = killed(3222, 3218, true);
        await expect(town.run).rejects.toThrow('died in plan-14-knights-sword, killed by player:Red Baron, and no census watches that place');
        expect(town.did).toHaveLength(2);
        expect(town.did[1]).toStartWith('DEATH row {');
        const free = killed(3226, 3745, true);
        await free.run;
        expect(free.did).toEqual(['logout', 'bone-yard']);
        const camped = killed(2998, 3933, false);
        await expect(camped.run).rejects.toThrow('the census did not find the place free');
        expect(camped.did.map(l => l.slice(0, 10))).toEqual(['logout', 'wild-cours', 'DEATH row ']);
    });
    test('the new start of a training row reads the XP that the account has', () => {
        const steps = (row: string) => (planRowInfo(planStageForRow(row)!.id)!.spec as Extract<RowSpec, { steps: unknown }>).steps;
        const trained = ['mine-zoo-iron', 'thieve-knights', 'slayer-99'].map(row => {
            const step = steps(row).find(s => s.trains)!;
            const at = (xp: number) => stepDecision(step, { ...parseStatusView({ name: 'Iron', bank: [] }, 'Iron')!, skills: { [step.trains!.skill]: xp } }).run;
            return [row, at(xpForLevel(step.trains!.level) - 1), at(xpForLevel(step.trains!.level))];
        });
        expect(trained).toEqual([['mine-zoo-iron', true, false], ['thieve-knights', true, false], ['slayer-99', true, false]]);
    });
});

describe('a death that the row sees only at the next login', () => {
    const seen = (x: number, z: number, now: number, carried: [number, number][]): LastSeen => ({ at: { x, z, level: 0 }, hp: { now, max: 99 }, combat: 123, carried: new Map(carried) });
    // The pack and the worn gloves of magic-alch-lundail at its logout beside the Wilderness course.
    const course = seen(3092, 3957, 99, [[329, 26], [1329, 1], [1580, 1]]), kept: [number, number][] = [[1329, 1], [1580, 1], [329, 1]];
    test('the respawn tile, the Hitpoints of a respawn and lost goods together are a death', () => {
        // A kill by a player respawns with 1 Hitpoint, each other death with all of them (server death.rs2).
        for (const hp of [1, 2, 6, 7, 99]) expect(deathAtLogin(course, seen(3219, 3218, hp, kept))).toEqual({ tick: 0, at: { x: 3092, z: 3957, level: 0 }, by: 'unknown', combat: 123, held: course.carried, respawnHp: hp, seen: 'at login' });
    });
    test('the respawn with 1 Hitpoint of a record from the logout names a player, whoever faced the account', async () => {
        const monster = { ...deathAtLogin(course, seen(3219, 3218, 1, kept))!, by: 'Skeleton#92' };
        expect([1, 2, 6, 7, 8, 99].map(respawnHp => killedByPlayer({ ...monster, respawnHp }))).toEqual([true, true, true, true, false, false]);
    });
    test('a monster killed the character that stood alone in the Wilderness when the respawn gave all Hitpoints', () => {
        // Beside Chronozon, where no census counts players.
        const alone = (hp: number) => deathAtLogin(seen(3087, 9935, 99, [[329, 26], [1329, 1], [1580, 1]]), seen(3221, 3218, hp, kept))!;
        expect(afterDeath({ first: null, record: alone(99), partner: false })).toEqual({ again: true, wait: null });
        for (const hp of [1, 6]) expect(afterDeath({ first: null, record: alone(hp), partner: false }).again).toBe(false);
        expect(afterDeath({ first: null, record: { ...alone(99), respawnHp: undefined }, partner: false }).again).toBe(false);
    });
    test('few Hitpoints that no death took are no death', () => {
        const small = (now: number, carried: [number, number][], x = 3222, z = 3218): LastSeen => ({ ...seen(x, z, now, carried), hp: { now, max: 10 }, combat: 3 });
        const runes: [number, number][] = [[556, 3], [557, 1], [563, 1]];
        // A level 3 account with 10 Hitpoints teleports to Lumbridge hurt, with a small pack. One Hitpoint can come back, and one more item can be gone.
        for (const [before, now] of [[6, 6], [6, 7], [3, 4]] as const)
            expect(deathAtLogin(small(before, [[1381, 1], [1580, 1], ...runes], 3092, 3957), small(now, [[1381, 1]]))).toBeUndefined();
        // Hurt before the teleport landed, and only the runes are gone.
        expect(deathAtLogin(small(10, [[1381, 1], ...runes], 3092, 3957), small(6, [[1381, 1]]))).toBeUndefined();
        expect(deathAtLogin(seen(3092, 3957, 40, [[1381, 1], ...runes]), seen(3222, 3218, 5, [[1381, 1]]))).toBeUndefined();
        // The same account, killed by a player: it was whole, and its goods are gone.
        expect(deathAtLogin(small(10, [[1381, 1], [329, 12]], 3092, 3957), small(6, [[1381, 1]]))).toBeDefined();
        expect(deathAtLogin(course, seen(3219, 3218, 8, kept))).toBeUndefined();
    });
    test('each sign alone, or two of them, is no death', () => {
        expect(deathAtLogin(course, seen(3092, 3957, 99, kept))).toBeUndefined();
        expect(deathAtLogin(course, seen(3219, 3218, 55, kept))).toBeUndefined();
        expect(deathAtLogin(course, seen(3219, 3218, 99, [...course.carried]))).toBeUndefined();
        expect(deathAtLogin(seen(3225, 3220, 99, [...course.carried]), seen(3219, 3218, 99, kept))).toBeUndefined();
        expect(deathAtLogin(undefined, seen(3219, 3218, 99, kept))).toBeUndefined();
    });
    test('a teleport to Lumbridge before the logout is no death, also when its runes are gone', () => {
        const runes: [number, number][] = [[556, 3], [557, 1], [563, 1]];
        // The rest of the pack is there.
        expect(deathAtLogin(seen(3092, 3957, 99, [...course.carried, ...runes]), seen(3222, 3218, 99, [...course.carried]))).toBeUndefined();
        // Nothing but the runes and one staff in the pack: the count alone looks like a death.
        expect(deathAtLogin(seen(3092, 3957, 99, [[1381, 1], ...runes]), seen(3222, 3218, 99, [[1381, 1]]))).toBeUndefined();
        expect(deathAtLogin(seen(3092, 3957, 99, [[1381, 1], [1580, 1], ...runes]), seen(3222, 3218, 99, [[1381, 1]]))).toBeDefined();
    });
    test('the line of the death says it', async () => {
        const deaths: RowDeaths = { first: null }, lines: string[] = [];
        reports(deaths, lines);
        await death(deaths, { record: () => ({ ...deathAtLogin(course, seen(3219, 3218, 1, kept))!, combat: 0, at: { x: 2576, z: 3461, level: 0 } }) }).run;
        deaths.report!('passed');
        expect(JSON.parse(lines[0]!.slice('DEATH row '.length))).toMatchObject({ seen: 'at login', at: '2576,3461,0' });
    });
});

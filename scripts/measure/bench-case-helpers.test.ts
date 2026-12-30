import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { createSaveData } from '../../vendor/rs-sdk/sdk/test/utils/save-generator';
import { agilityFixturePreset, bothEntries, NATIVE_NULL_VARPS } from './bench-case-helpers';
import { namesSoloRule, soloEnv, soloRule } from './bench-case-types';
import { allBenchCases } from './aio-bench-cases';
import { PLAN_ROWS } from '../ironman-live-run/plan-stages';
import { firstEntryLine } from './cut-row';
import { EARLY_ORDER_BENCH_CASES } from './early-order-bench-cases';
import { buildSkillerAndWorkerCases } from './skiller-bench-cases';
import { baseId } from '../../packages/core/src/obj-pack';
import { applyLevers, haggisActivities } from '../../packages/planner/src/haggis';
import { buildStagingPlan } from './haggis-stage-seq';

test.each([1, 7])('the joined bank job from Magic %i fits the bill and checks all three finishes', start => {
    const c = buildSkillerAndWorkerCases().find(c => c.key === `extra:haggis-bank-${start}-75`)!;
    const { bank, inventory, equipment, skills } = c.presetConfig!;
    expect(skills).toEqual({ Magic: start, Smithing: 1, Cooking: 1 });
    if (start === 1) expect(inventory!.find(i => i.id === 558)?.count).toBe(5);
    expect(inventory!.filter(i => i.id === 2082)).toHaveLength(8);
    expect(inventory!.filter(i => i.id === 2106)).toHaveLength(8);
    const stock = new Map(buildStagingPlan().stock.map(i => [i.id, i.count]));
    for (const { id, count } of [...bank!, ...inventory!, ...equipment!]) {
        const left = (stock.get(id) ?? 0) - count;
        expect(left).toBeGreaterThanOrEqual(0);
        stock.set(id, left);
    }
    const done = 'RESULT ok bank smithing=20 cooking=99 magic=75';
    expect(c.pass(done)).toBe(true);
    for (const level of ['20', '99', '75']) expect(c.pass(done.replace(level, '1'))).toBe(false);
});

test('Slayer staging moves only tradeable stock and requires the handoff, quest, and five level 99s', () => {
    const cases = buildSkillerAndWorkerCases();
    for (const weapon of ['whip', 'dagger']) {
        const c = cases.find(c => c.key === 'extra:slayer-haggis-delivery-' + weapon)!;
        expect(c.presetConfig!.bank).toEqual([{ id: 294, count: 1 }]);
        expect(c.presetConfig!.varps).toMatchObject({101: 18, 147: 0});
        const kit = c.companions![0]!.presetConfig!.inventory!;
        const sent = new Map(kit.map(i => [baseId(i.id), i.count]));
        expect(sent.size).toBe(kit.length);
        const bill = new Map<number, number>();
        for (const activity of applyLevers(haggisActivities(), { disable: new Set(weapon === 'whip' ? [] : ['slayer-whip']) })) {
            if (activity.id !== 'slayer-stage' && activity.id !== 'slayer-early') continue;
            for (const { itemId, count } of activity.supplies ?? []) bill.set(itemId!, (bill.get(itemId!) ?? 0) + count);
        }
        expect(sent).toEqual(bill);
        expect(sent.get(weapon === 'whip' ? 4151 : 1231)).toBe(1);
        expect(sent.get(385)).toBe(weapon === 'whip' ? 68 : 60);
        for (const id of [294, 772, 1590]) expect(sent.has(id)).toBe(false);
        expect(c.pass('RESULT ok ok=5 failed=0')).toBe(false);
        const steps = c.scriptArgs!.join(' ');
        expect(steps).toContain('zanaris');
        expect(steps.includes('dusty-key')).toBe(weapon === 'whip');
    }
});

test('Haggis openers need the level, wine trigger and quest reward on the planned starting stats', () => {
    const cases = buildSkillerAndWorkerCases();
    const get = (name: string) => cases.find(c => c.key === 'extra:haggis-' + name)!;
    const cook = get('cook-35');
    expect(cook).toBeDefined();
    expect(cook.presetConfig?.skills?.Cooking).toBe(1);
    expect(cook.pass('RESULT ok level=35 wine=1 finalLevel=98')).toBe(false);
    expect(cook.pass('RESULT ok level=35 wine=0 finalLevel=99')).toBe(false);
    expect(cook.pass('RESULT ok level=36 wine=1 finalLevel=99')).toBe(false);
    expect(cook.pass('RESULT ok level=36 wine=1 finalLevel=99 timer=20 mode=magic-anvil ticks=290 level=75')).toBe(true);
    const magic = get('magic-anvil');
    expect(magic.presetConfig?.skills?.Magic).toBe(53);
    expect(magic.pass('RESULT ok level=74')).toBe(false);
    expect(magic.pass('RESULT ok level=75')).toBe(true);
    const witch = get('witch');
    expect(witch.presetConfig?.skills).toMatchObject({ Attack: 68, Strength: 1, Defence: 1, Hitpoints: 10, Magic: 75, Prayer: 43 });
    expect(witch.pass('RESULT ok qp=4 xp=hitpoints=100 died=false')).toBe(false);
    expect(witch.pass('RESULT ok qp=4 xp=hitpoints=158125 died=false')).toBe(true);
    for (const name of ['arena-whip', 'arena-dagger']) {
        const arena = get(name);
        expect(arena.presetConfig?.skills).toMatchObject({ Attack: 99, Defence: 99, Strength: 99, Hitpoints: 99, Magic: 76, Thieving: 1 });
        expect(arena.pass('RESULT ok qp=2 xp=attack=304375 died=false')).toBe(false);
        expect(arena.pass('RESULT ok qp=2 xp=attack=304375,thieving=54375 died=false')).toBe(true);
    }
});

test('the Lundail detour needs five paid laps, including when a fall costs one circuit its bonus', () => {
    const pass = buildSkillerAndWorkerCases().find(c => c.key === 'extra:lundail-wild-laps')!.pass;
    const sample = (paid: number, missed: number, pit: boolean) => {
        const rows = Array.from({ length: paid + missed }, (_, i) => {
            const xp = 310000 + i * 14285;
            return `AGILITY_PROGRESS level=83 xp=${xp} tick=1 step=log\nAGILITY_PROGRESS level=83 xp=${i < missed ? xp : xp + 12472} tick=2 step=rocks`;
        });
        if (pit) rows.unshift('AGILITY_ACTION {"event":"observation","at":"3000,10350,0"}');
        return rows.join('\n') + `\nLUNDAIL_LAPS {"laps":${paid + missed},"ticks":480,"xp":72987,"left":0,"at":[2998,3916]}\nLUNDAIL_LAWS {"want":126,"bought":126,"laws":126}\nRESULT ok`;
    };
    expect(pass(sample(5, 0, false))).toBe(true);
    expect(pass(sample(5, 1, true))).toBe(true);
    expect(pass(sample(5, 1, false))).toBe(false);
    expect(pass(sample(4, 1, true))).toBe(false);
    expect(pass(sample(6, 0, false))).toBe(false);
});

test('Haggis knight practice requires both level gains and all 49 iron bars', () => {
    const cases = buildSkillerAndWorkerCases();
    const find = (key: string) => cases.find(c => c.key === 'extra:haggis-knights-' + key)!;
    const heat = find('heat-auto');
    expect(heat.presetConfig).toEqual(find('auto').presetConfig);
    const ok = 'RESULT ok died=false relogs=10 relogFails=0 relogMode=auto thievingLevel=99 xpGained=946267 ironBars=49 heatTicks=147 magicGained=64925 magicLevel=80';
    expect(heat.pass(ok)).toBe(true);
    expect(heat.pass(ok.replace('ironBars=49', 'ironBars=48'))).toBe(false);
    expect(heat.pass(ok.replace('magicLevel=80', 'magicLevel=79'))).toBe(false);
    expect(heat.pass(ok.replace('thievingLevel=99', 'thievingLevel=98'))).toBe(false);
    expect(heat.pass(ok.replace('died=false', 'died=true'))).toBe(false);
});

test('the Fight Arena handoff needs both steps, the quest reward and Magic 80', () => {
    const joined = buildSkillerAndWorkerCases().find(c => c.key === 'extra:haggis-arena-knights')!;
    expect(joined.presetConfig?.skills).toMatchObject({ Thieving: 1, Magic: 76 });
    expect(joined.script).toBe('scripts/chain.ts');
    const ok = [
        '  | RESULT ok qp=2 questMsg=true casts=21 melee=0 xp=attack=304375,magic=33162,thieving=54375 died=false',
        '  | RESULT ok died=false relogs=72 relogFails=0 relogMode=auto thievingLevel=99 ironBars=24 heatTicks=72 magicGained=31800 magicLevel=80',
        'RESULT ok chain rounds=1 ok=2 failed=0',
    ].join('\n');
    expect(joined.pass(ok)).toBe(true);
    for (const missing of ['thieving=54375', 'casts=21', 'magicLevel=80', 'thievingLevel=99', 'ok=2 failed=0']) {
        expect(joined.pass(ok.replace(missing, ''))).toBe(false);
    }
});

test('Haggis Slayer compares staged weapons with the same bank and early task pool', () => {
    const cases = buildSkillerAndWorkerCases();
    const get = (name: string) => cases.find(c => c.key === 'extra:slayer-haggis-' + name)!;
    const dagger = get('dagger').presetConfig!;
    const whip = get('whip').presetConfig!;
    expect(whip.skills).toEqual(dagger.skills);
    expect(whip.varps).toEqual({ 43: 1, 65: 10, 147: 6 });
    expect(whip.varps).toEqual(dagger.varps);
    expect(whip.bank).toEqual(dagger.bank);
    expect(whip.equipment?.find(i => i.slot === 3)?.id).toBe(4151);
    expect(dagger.equipment?.find(i => i.slot === 3)?.id).toBe(1231);
    expect(get('dagger').pass('RESULT ok Slayer {"level":98}')).toBe(false);
    const plan = get('plan').presetConfig!;
    expect(plan.skills).toMatchObject({ Attack: 87, Strength: 83, Hitpoints: 72, Defence: 1, Magic: 76, Agility: 77 });
    expect(plan.varps).toMatchObject({ 101: 21, 65: 10, 147: 6, 178: 3, 197: 30, 226: 7 });
    expect(plan.bank).toEqual(get('plan-dagger').presetConfig!.bank);
    expect(get('plan-light').presetConfig!.bank).toEqual(get('early-light').presetConfig!.bank);
    expect(get('plan-light-key').presetConfig!.bank).toEqual(get('early-light-key').presetConfig!.bank);
    expect(get('plan-key-trip').presetConfig!.position).toEqual(plan.position);
    expect(get('plan-key-trip').presetConfig!.inventory?.some(i => i.id === 1590)).toBe(false);
    const swamp = get('lost-city-light');
    const start = swamp.presetConfig!;
    expect(start.skills).toEqual(plan.skills);
    expect(start.position).toEqual({ x: 3222, z: 3218, level: 0 });
    expect(start.varps).toEqual({ ...plan.varps, 101: 18, 147: 0 });
    expect(start.equipment ?? []).toHaveLength(0);
    expect(start.inventory?.some(i => [1231, 772, 1590].includes(i.id))).toBe(false);
    const light = get('plan-light').presetConfig!;
    expect(start.bank).toEqual([...light.bank!.filter(i => i.id !== 772), ...light.equipment!.map(({ id, count }) => ({ id, count }))]);
    expect(swamp.pass('RESULT ok ok=2 failed=0')).toBe(false);
    expect(swamp.pass('qp=3 zombies=2\nRESULT ok ok=2 failed=0')).toBe(false);
    for (const label of ['join', 'join-light']) {
        const joint = get(label);
        const p = joint.presetConfig!;
        expect(p.position).toEqual(plan.position);
        expect(p.inventory).toEqual(get('plan-key-trip').presetConfig!.inventory);
        expect(p.bank!.some(i => i.id === 1590)).toBe(false);
        expect(p.bank!.some(i => i.id === 1540)).toBe(true);
        expect(joint.pass('RESULT ok ok=2 failed=0')).toBe(false);
        expect(joint.pass('dustyKey=1\nRESULT ok ok=2 failed=0')).toBe(false);
    }
});

test('the null varps are the permanent coord and boolean varps of the server content', () => {
    const root = new URL('../../vendor/rs-sdk/server/content/', import.meta.url);
    const pack = readFileSync(new URL('pack/varp.pack', root), 'utf8').split(/\r?\n/);
    const definitions = [
        [4, 'ownedmcannon', 'quests/quest_mcannon/configs/quest_mcannon.varp', 'coord'],
        [9, 'beehive_free', 'areas/area_seers/configs/bees.varp', 'boolean'],
        [13, 'hemenster_pipe_stashed', 'quests/quest_fishingcompo/configs/quest_fishingcompo.varp', 'boolean'],
        [16, 'arhein_crate_coord', 'quests/quest_arthur/configs/quest_arthur.varp', 'coord'],
        [28, 'ikov_icearrowchest_coord', 'quests/quest_ikov/configs/quest_ikov.varp', 'coord'],
        [64, 'exit_essence_mine_coord', 'skill_runecraft/configs/essence_mine.varp', 'coord'],
        [181, 'fluffs_crate', 'quests/quest_fluffs/configs/quest_fluffs.varp', 'coord'],
        [209, 'macro_event_target_coord', 'macro events/configs/antimacro.varp', 'coord'],
    ] as const;
    expect(Object.keys(NATIVE_NULL_VARPS).map(Number)).toEqual(definitions.map(([id]) => id));
    for (const [id, name, path, type] of definitions) {
        expect(pack).toContain(`${id}=${name}`);
        const section = readFileSync(new URL('scripts/' + path, root), 'utf8').split(`[${name}]`)[1]!.split('[')[0]!;
        expect(section).toContain('scope=perm');
        expect(section).toContain('type=' + type);
        expect(NATIVE_NULL_VARPS[id]).toBe(-1);
    }
});

test('an agility fixture starts with the null varps and full special energy, and a varp of the preset wins', () => {
    const input = { position: { x: 2460, z: 3445, level: 0 }, varps: { 266: 1, 77: 2 } };
    const preset = agilityFixturePreset(input);
    expect(preset.position).toEqual(input.position);
    expect(input.varps).toEqual({ 266: 1, 77: 2 });
    // The generated save must hold the values before the first login.
    const bytes = Buffer.from(createSaveData(preset)), varp = (id: number) => bytes.readInt32BE(135 + id * 4);
    expect(bytes.readUInt16BE(133)).toBe(1005);
    expect(varp(1004)).toBe(1); // world_edition: no move of the character at the first login
    for (const id of Object.keys(NATIVE_NULL_VARPS).map(Number)) expect(varp(id)).toBe(-1);
    expect([varp(300), varp(266), varp(77)]).toEqual([1000, 1, 2]);
    expect(agilityFixturePreset({ varps: { 4: 123 } }).varps![4]).toBe(123);
});

const log = (first: readonly string[], second: readonly string[]) => [...first.map(firstEntryLine), ...second, 'RESULT ok cut-step {"cut":1,"stopped":true,"entries":[1,1],"ticks":8}'].join('\n');

test('the log of both entries has the lines of the first entry as that entry printed them', () => {
    const first = ['SMITH_TELEPORT {"ok":true,"ticks":4}', 'LEDGER ticks=71 xp=1'], second = ['RESULT ok smith-unlock {}', 'a CUT1| in a line stays'];
    expect(bothEntries([...first.map(firstEntryLine), ...second].join('\n'))).toBe([...first, ...second].join('\n'));
});

test('a stop case passes only when its two entries did what the settings of the step ask for', () => {
    const cases = new Map([...EARLY_ORDER_BENCH_CASES, ...buildSkillerAndWorkerCases()].map(c => [c.key, c]));
    const pass = (key: string, first: readonly string[], second: readonly string[]) => cases.get(key)!.pass(log(first, second));

    const shop = 'QUEST_PASSING_STOP {"stop":"wydin","item":2132,"took":1,"owned":1,"ticks":3}', rat = 'QUEST_PASSING_STOP {"stop":"thurgo-rat","item":2134,"took":1,"owned":1,"ticks":46}';
    for (const tick of [250, 400, 550]) {
        const squire = (first: readonly string[], second: readonly string[]) => pass(`extra:ritual-squire-stops-stop-${tick}`, first, [...second, 'MILESTONE 100 352']);
        expect(squire([shop, 'SQUIRE_WYDIN {"1933":1,"1951":1}', rat], [])).toBe(true);
        expect(squire([], [shop, rat])).toBe(true);
        // A first entry that opens the shop and leaves the meats on the shelf.
        expect(squire(['SQUIRE_WYDIN {"1933":1,"1951":1}'], [rat])).toBe(false);
    }

    const teleport = 'SMITH_TELEPORT {"ok":true,"ticks":4}', unlock = (first: readonly string[], casts: string) => pass('extra:smith-15-tower-superheat-stop-70', first, [`RESULT ok smith-unlock {"smithing":17,${casts}"ironBars":2,"ticks":236}`]);
    expect(unlock([teleport], '"casts":14,')).toBe(true);
    expect(unlock([], '"casts":14,')).toBe(false);
    expect(unlock([teleport], '')).toBe(false);

    const kit = [2132, 2134, 2138, 1985, 1059].map(id => `{"id":${id},"amount":1,"held":1}`).join(',');
    const nails = (first: readonly string[]) => pass('extra:steel-nails-12-superheat-stop-800', first,
        [`PACK_KEEP [${kit},{"id":1893,"amount":4,"held":4},{"id":995,"amount":100,"held":193}]`, 'RESULT ok steel-nails {"nails":12,"bars":6,"smithing":82,"mithrilAxe":false,"adamantAxe":true,"ticks":123}']);
    // The stop breaks off a cast. That is no use of the furnace.
    expect(nails([teleport, 'STEEL_NAILS_HEAT {"left":4,"err":"Error: worker finished: practice cut at tick 800"}'])).toBe(true);
    expect(nails([teleport, 'SMITH_SMELT {"bar":"steel","tries":0,"used":true,"ore":10,"bars":1,"want":6}'])).toBe(false);
    expect(nails([])).toBe(false);
});

test('a sweep or row case that forgets the Iron Man rule plays with it, unless its definition says why not', () => {
    const sweep = { key: 'extra:ahoy-new', script: 'scripts/aio-quester.ts', scriptArgs: ['sweep', 'ahoy'] };
    expect(soloEnv(sweep, {})).toEqual({ IRONMAN_ELIGIBLE: '1' });
    expect(soloEnv(sweep, { IRONMAN_ELIGIBLE: '0' })).toEqual({ IRONMAN_ELIGIBLE: '0' });
    expect(soloEnv({ ...sweep, notSolo: 'a helper hands the item over' }, {})).toEqual({});
    expect(soloEnv({ key: 'extra:atoll', script: 'scripts/chain.ts', scriptArgs: ['scripts/route/tutab-runes.ts'], solo: true }, {})).toEqual({ IRONMAN_ELIGIBLE: '1' });
    const row = { key: 'extra:row-ahoy', script: 'scripts/ironman-live-run/run-module.ts', scriptArgs: ['--script', 'scripts/ironman-live-run/plan-row-live.ts', '--row', 'ghosts-ahoy'] };
    expect(soloEnv(row, {})).toEqual({ IRONMAN_ELIGIBLE: '1' });
    expect(soloEnv({ ...row, key: 'extra:route:ironman-plan-stages:64-slayer-99' }, {})).toEqual({});
    expect(soloEnv({ key: 'x', script: 'scripts/aio-skiller.ts', scriptArgs: ['fishing', 'fly'] }, {})).toEqual({});
});

// The bench gives no rule to a chain or to one step of a plan row: such a worker attaches no shop guard, so the rule
// would refuse each shop buy. A new case names IRONMAN_ELIGIBLE=1 itself or has a notSolo reason. The number only goes down.
const STEP_CASES_WITHOUT_RULE = 561;
test('no new chain or step case of the Iron Man route plays without the rule and without a reason', () => {
    const words = (text: string) => text.replace(/"/g, '').split(/\s+/).filter(w => !/^[A-Z_0-9]+=/.test(w));
    const step = (text: string) => { const w = words(text); return /\/(?:aio(?:-\w+)?|chain)\.ts$/.test(w[0]!) ? w.slice(0, 3).join(' ') : w[0]!; };
    const steps = new Set(Object.values(PLAN_ROWS).flatMap(r => 'steps' in r ? r.steps.map(s => step(s.text)) : []));
    const open = allBenchCases().filter(c => !c.key.startsWith('extra:route:') && !soloRule(c) && !c.notSolo && !namesSoloRule(c)
        && [[c.script, ...c.scriptArgs].join(' '), ...c.scriptArgs].some(a => /aio-quester\.ts sweep /.test(a) || steps.has(step(a))));
    expect(open.length).toBeLessThanOrEqual(STEP_CASES_WITHOUT_RULE);
});

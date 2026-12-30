import { expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { coinRepairStep, ironBarStep, lostBowSteps, lostNailSteps, lostTalismanSteps, lostWeaponSteps, stepDecision } from '../../../scripts/ironman-live-run/plan-row-live';
import { BODY_TALISMAN_STEP, FAVOUR_RUNECRAFT_STEP, FIRE_MELEE_WEAPON_STEP, IRON_BAR_QUESTS, planRowSpec, type RowStep } from '../../../scripts/ironman-live-run/plan-stages';
import { stageSupply } from '../../../scripts/ironman-live-run/stage-supply';
import { loadIronmanNextCuts, loadIronmanNextOrder } from '../../planner/src/ironman-schedule';
import { questSweepNeeds } from '../src/quest/bank-needs';
import { XP_99 } from '../../../scripts/ironman-live-run/stage-receipt';
import { coinsMissing } from '../src/quest/prep-utils';

const DIR = join(import.meta.dir, '../../../scripts/generated');
/** The failure texts in strings of their own that say that money is short. `coins=<n>` only reports what the pack holds. */
const ownTexts = (source: string): string[] => [...source.matchAll(/\b(?:fail|Error)\((['"`])((?:(?!\1).)*)\1/g)].map(m => m[2]!)
    .filter(t => { const words = t.replace(/\$\{[^}]*\}/g, '#').replace(/coins=/g, ''); return /\b(?:coins?|gp|fare)\b/i.test(words) && /\b(?:needs?|requires?|missing|short|no|lost|cannot)\b/i.test(words); });

test('the row runner farms the coins that a quest names as missing', () => {
    const view = { coins: 62, bankObserved: true, skills: { Thieving: 13_034_431 }, completeQuests: new Set<string>() } as any;
    const farm = coinRepairStep('scripts/aio-quester.ts feud', `RESULT fail ${coinsMissing('The Feud', 62, 600)}  xp= at=3308,3120,0`, view);
    expect(farm).toMatch(/^scripts\/aio-skiller\.ts thieving knights TARGET_COINS=\d+/);
    expect(coinRepairStep('scripts/aio-quester.ts feud', 'RESULT fail The Feud needs 600 coins', view)).toBeNull();
    // A death can take all coins before a row whose plan has no coin farm.
    const broke = { ...view, coins: 0 };
    expect(coinRepairStep('scripts/route/herb-purse.ts 99', `RESULT fail herb-purse {"stop":"Error: ${coinsMissing('The boat to Karamja', 0, 60)}  xp="}`, broke)).toContain('thieving knights TARGET_COINS=');
    expect(coinRepairStep('scripts/aio-quester.ts cook-job hetty', `RESULT fail Error: ${coinsMissing("Witch's Potion", 0, 4)}`, broke)).toContain('thieving knights TARGET_COINS=');
});

test('a lost Elvarg fight plays the nail step of the row again, and no other quest failure does', () => {
    const spec = planRowSpec('dragon-slayer', []) as { steps: RowStep[] }, sweep = spec.steps.at(-1)!.text;
    const supply = lostNailSteps(sweep, 'RESULT fail quest-sweep dragon missing 1539:12', spec.steps);
    expect(supply.map(s => s.text.split(' ')[0])).toEqual(['scripts/route/steel-nails.ts', 'scripts/route/stall-cakes.ts']);
    expect(lostNailSteps(sweep, 'RESULT fail quest-sweep dragon missing 960:1,1539:12', spec.steps)).toHaveLength(2);
    expect(lostNailSteps(sweep, 'RESULT fail quest-sweep dragon missing 950:1', spec.steps)).toEqual([]);
    expect(lostNailSteps(sweep, 'RESULT ok quest-sweep dragon', spec.steps)).toEqual([]);
    expect(lostNailSteps(supply[0]!.text, 'RESULT fail quest-sweep dragon missing 1539:12', spec.steps)).toEqual([]);
    const merlin = planRowSpec('merlins-crystal', []) as { steps: RowStep[] };
    expect(lostNailSteps(merlin.steps[0]!.text, 'RESULT fail quest-sweep merlin missing 1539:12', merlin.steps)).toEqual([]);
});

test('a quest that uses an iron bar gets one first when the account has none', () => {
    const view = (bars: number, started: string[] = [], done: string[] = []) => ({
        bankObserved: true, ownedCounts: new Map([[2351, bars]]), startedQuests: new Set(started), completeQuests: new Set(done),
    }) as any;
    const make = 'scripts/route/smith-unlock.ts', steps: Record<string, string> = {
        'Death Plateau': 'scripts/aio-quester.ts sweep death', 'Troll Romance': 'scripts/aio-quester.ts sweep trolllove',
        'One Small Favour': FAVOUR_RUNECRAFT_STEP, 'Throne of Miscellania': 'scripts/aio-quester.ts sweep misc MISC_EXIT=boat',
    };
    for (const { quest } of IRON_BAR_QUESTS) {
        const step = steps[quest]!, name = quest.toLowerCase();
        expect(ironBarStep(step, view(0))).toBe(make);
        expect(ironBarStep(step, view(1))).toBeNull();
        expect(ironBarStep(step, view(0, [], [name]))).toBeNull();
        // A quest that is under way may have used its bar: only its own failure asks for a new one.
        expect(ironBarStep(step, view(0, [name]))).toBeNull();
        expect(ironBarStep(step, view(0, [name]), 'RESULT fail step talk to the king')).toBeNull();
    }
    expect(ironBarStep(steps['Troll Romance']!, view(0, ['troll romance']), 'RESULT fail quest-sweep trolllove missing 954:1,2351:1')).toBe(make);
    // The parts of the weather vane stay in the pack for the next try.
    const mend = ironBarStep(FAVOUR_RUNECRAFT_STEP, view(0, ['one small favour']), 'RESULT fail step mend the pillar  xp=strength=38200');
    expect(mend).toMatch(/^scripts\/route\/smith-unlock\.ts PACK_KEEP=/);
    for (const part of [4430, 4432, 4433]) expect(mend).toContain(`${part}:1`);
    expect(ironBarStep(FAVOUR_RUNECRAFT_STEP, view(1, ['one small favour']), 'RESULT fail step mend the pillar')).toBeNull();
    // cut-sweep --die knights-sword@35: the two bars lay on the ground, and each start ended the same way.
    const squire = 'scripts/aio-quester.ts sweep squire QUEST_SWEEP_STRICT_SOURCES=1', lost = 'RESULT fail quest-sweep squire missing 2351:2 (unsold; others in shops)';
    expect(ironBarStep(squire, view(0, ["the knight's sword"]), lost)).toBe(make);
    expect(ironBarStep(squire, view(1, ["the knight's sword"]), 'RESULT fail quest-sweep squire missing 2351:1')).toBe(make);
    expect(ironBarStep(squire, view(2), lost)).toBeNull();
    expect(ironBarStep(squire, view(0))).toBeNull();
    // Desert Treasure has a bar step of its own, and an unread bank proves nothing.
    expect(ironBarStep('scripts/aio-quester.ts sweep treasure', view(0))).toBeNull();
    expect(ironBarStep(steps['Death Plateau']!, { ...view(0), bankObserved: false })).toBeNull();
});

test('no quest writes a text of its own for missing coins: coinsMissing has the words that the runner reads', () => {
    expect(ownTexts("await q.fail(`The Feud needs ${n} coins`); throw Error('Totem missing fare '+x)")).toHaveLength(2);
    expect(ownTexts('q.fail(`store 2: no full temple set, coins=${n}`); q.fail(coinsMissing("The Feud", 1, 600))')).toHaveLength(0);
    const found = readdirSync(DIR).filter(f => /\.ts$/.test(f) && !/(?:\.test|-owned)\.ts$/.test(f)).flatMap(f =>
        // The -owned scripts keep a coin budget of their own and no row of a run plays them. A partner account reads the kit text of Shield of Arrav and Heroes' Quest (owner-hold.ts).
        ownTexts(readFileSync(join(DIR, f), 'utf8')).filter(t => !t.startsWith('${PARTNER_KIT_MISSING}')).map(t => `${f}: ${t}`));
    expect(found).toEqual([]);
    // A helper can build the text before the quest fails with it.
    const built = ['scripts/generated', 'scripts/route'].flatMap(d => readdirSync(join(DIR, '../..', d)).filter(f => /\.ts$/.test(f) && !/(?:\.test|-owned)\.ts$/.test(f))
        .filter(f => /['`][^'`\n]*\b(?:short of|not enough|too few) coins\b/.test(readFileSync(join(DIR, '../..', d, f), 'utf8').replace(/^\s*(?:\/\/|\*|\/\*).*$/gm, ''))));
    expect(built).toEqual([]);
});

test("Merlin's Crystal pays nobody, so a small purse starts no knight farm", () => {
    expect(readFileSync(join(DIR, 'quest-merlin.ts'), 'utf8')).not.toMatch(/\bcoins?\b|\b995\b/i);
    expect(questSweepNeeds('merlin', () => 99).coins).toBe(0);
    const owned = new Map([[30, 1], [530, 1], [590, 1], [2309, 1], [563, 32], [556, 107], [555, 21], [554, 37]]);
    const supply = stageSupply(['merlin'], { Magic: 737_627 }, id => owned.get(id) ?? 0, 266, () => false, { x: 2757, z: 3478, level: 0 });
    expect(supply.coins.floor).toBeLessThanOrEqual(60);
});

test('a Runecraft loop with no body talisman gets one from the guards', () => {
    const spec = planRowSpec('rc-fire-yanille', loadIronmanNextOrder()!, loadIronmanNextCuts());
    if (!spec || !('steps' in spec)) throw Error('no steps');
    const [guild, loop] = spec.steps, no = (what: string) => `RESULT fail rc-body-loop {"trips":0,"failure":"Error: the bank has no ${what}  xp= at=3011,3355,0"}`;
    for (const lost of ['talisman 1446', 'talisman 1446, rune 556', 'pickaxe, talisman 1446']) expect(lostTalismanSteps(loop!.text, no(lost))).toEqual([BODY_TALISMAN_STEP]);
    // The other goods, a death and another step have ways of their own.
    for (const lost of ['rune 556', 'talisman 1438']) expect(lostTalismanSteps(loop!.text, no(lost))).toEqual([]);
    expect(lostTalismanSteps(loop!.text, 'RESULT fail rc-body-loop {"failure":"stopped at mine: died"}')).toEqual([]);
    expect(lostTalismanSteps(guild!.text, no('talisman 1446'))).toEqual([]);
});

test('a Curse row that lost its talisman kills for that one', () => {
    const order = loadIronmanNextOrder()!, cuts = loadIronmanNextCuts();
    const lost = (name: string) => `RESULT fail Error: Error: next acquisition: ${name} required for requested altar xp= at=3184,3436,0`;
    for (const row of ['magic-66-curse', 'magic-curse-99']) {
        const spec = planRowSpec(row, order, cuts);
        if (!spec || !('steps' in spec)) throw Error('no steps');
        const text = spec.steps[0]!.text;
        expect(lostTalismanSteps(text, lost('water talisman1444')).map(s => s.text)).toEqual([expect.stringContaining('aio-fighter.ts wizard BANK_PACK=1 "UNTIL_ITEM=water talisman"')]);
        const body = lostTalismanSteps(text, lost('body talisman1446'));
        expect(body.map(s => s.text)).toEqual([BODY_TALISMAN_STEP.text]);
        // Runecraft is 99 at this row: the skip rule of the Runecraft row would leave the talisman out.
        expect(body[0]!.skipAtLevel?.skill).toBe('Magic');
        // No wizard or guard has these, and a death has a way of its own.
        for (const other of ['mind talisman1448', 'cosmic talisman1454']) expect(lostTalismanSteps(text, lost(other))).toEqual([]);
        expect(lostTalismanSteps(text, 'RESULT fail Error: own-curse splash stopped: died')).toEqual([]);
    }
    expect(lostTalismanSteps('scripts/aio-skiller.ts runecraft bank 99', lost('water talisman1444'))).toEqual([]);
});

test('a dragon step that lost its bow and the last bow string makes both again', () => {
    const order = loadIronmanNextOrder()!, cuts = loadIronmanNextCuts();
    const lost = 'RESULT fail script threw: Error: ranged-dragons prerequisite: missing magic_shortbow (861) or unstrung_magic_shortbow + bow_string';
    for (const row of ['ranged-dragons', 'watchtower']) {
        const spec = planRowSpec(row, order, cuts);
        if (!spec || !('steps' in spec)) throw Error('no steps');
        const dragons = spec.steps.find(s => s.text.startsWith('scripts/route/ranged-dragons.ts '))!;
        const steps = lostBowSteps(dragons.text, lost);
        expect(steps.map(s => s.text.split(' ').slice(0, 3).join(' '))).toEqual([
            'scripts/aio-skiller.ts woodcutting yews', 'scripts/aio-skiller.ts crafting inventory', 'scripts/aio-skiller.ts crafting bowstrings',
        ]);
        // Each item is made only when it is missing. Ranged is 99 at the Watch Tower, so no level leaves a step out.
        const run = (owned: [number, number][]) => steps.map(s => stepDecision(s, { skills: { Ranged: XP_99 }, coins: 0, completeQuests: new Set(), bankObserved: true, ownedIds: new Set(owned.map(o => o[0])), ownedCounts: new Map(owned) }).run);
        expect(run([])).toEqual([true, true, true]);
        expect(run([[72, 1]])).toEqual([false, false, true]);
        expect(run([[1777, 2], [1513, 1]])).toEqual([false, true, false]);
        expect(lostBowSteps(dragons.text, 'RESULT fail ranged-dragons out of usable arrows (<3)')).toEqual([]);
        expect(lostBowSteps(spec.steps.at(-1)!.text === dragons.text ? spec.steps[0]!.text : spec.steps.at(-1)!.text, lost)).toEqual([]);
    }
});

test('a Holy Grail sweep that lost every weapon it takes buys the scimitar of Zeke', () => {
    const spec = planRowSpec('holy-grail', loadIronmanNextOrder()!, loadIronmanNextCuts());
    if (!spec || !('steps' in spec)) throw Error('no steps');
    const sweep = spec.steps.find(s => / sweep grail\b/.test(s.text))!.text;
    for (const lost of ['1333:1', '954:1,1333:1']) {
        const steps = lostWeaponSteps(sweep, `RESULT fail quest-sweep grail missing ${lost} xp= at=2757,3478,0`);
        expect(steps.map(s => s.text)).toEqual([FIRE_MELEE_WEAPON_STEP.text]);
        const run = (id: number) => stepDecision(steps[0]!, { skills: {}, coins: 5_000, completeQuests: new Set(), bankObserved: true, ownedIds: new Set([id]), ownedCounts: new Map([[id, 1]]) }).run;
        // The sweep takes no dragon scimitar, dragon longsword or rune dagger, so these leave the purchase in.
        expect([1329, 1331, 1333, 35].map(run)).toEqual([false, false, false, false]);
        expect([4587, 1305, 1213].map(run)).toEqual([true, true, true]);
    }
    expect(lostWeaponSteps(sweep, 'RESULT fail quest-sweep grail missing 995:60')).toEqual([]);
    expect(lostWeaponSteps('scripts/aio-quester.ts sweep merlin', 'RESULT fail quest-sweep merlin missing 1333:1')).toEqual([]);
    // An empty purse has a way of its own: the purchase says so, and the row farms the coins that it can spend.
    const view = { skills: { Thieving: XP_99 }, coins: 0, completeQuests: new Set<string>(), bankObserved: true, ownedIds: new Set<number>(), ownedCounts: new Map<number, number>() };
    expect(coinRepairStep(FIRE_MELEE_WEAPON_STEP.text, 'RESULT fail boughtTotal=0 spentTotal=0 stop=coin-reserve', view)).toContain('2000');
});

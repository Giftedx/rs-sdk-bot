import { expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { coinRepairStep, ironBarStep, lostLoopSteps, lostNailSteps } from '../../../scripts/ironman-live-run/plan-row-live';
import { BODY_TALISMAN_STEP, FAVOUR_RUNECRAFT_STEP, IRON_BAR_QUESTS, planRowSpec, type RowStep } from '../../../scripts/ironman-live-run/plan-stages';
import { loadIronmanNextCuts, loadIronmanNextOrder } from '../../planner/src/ironman-schedule';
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

test('a Runecraft loop with no talisman gets one from the guards, and the runes of the row again', () => {
    const spec = planRowSpec('rc-fire-yanille', loadIronmanNextOrder()!, loadIronmanNextCuts());
    if (!spec || !('steps' in spec)) throw Error('no steps');
    const [guild, loop, quest] = spec.steps, no = (what: string) => `RESULT fail rc-body-loop {"trips":0,"failure":"Error: the bank has no ${what}  xp= at=3011,3355,0"}`;
    const texts = (what: string, text = loop!.text) => lostLoopSteps(text, no(what), spec.steps).map(s => s.text);
    expect(texts('talisman 1446')).toEqual([BODY_TALISMAN_STEP.text, guild!.text]);
    expect(texts('talisman 1446, rune 556')).toEqual([BODY_TALISMAN_STEP.text, guild!.text]);
    expect(texts('rune 556')).toEqual([guild!.text]);
    // A death, the air talisman of the levels below 20 and another step have no such way back.
    expect(texts('talisman 1438')).toEqual([]);
    expect(texts('talisman 1446', quest!.text)).toEqual([]);
    expect(lostLoopSteps(loop!.text, 'RESULT fail rc-body-loop {"failure":"stopped at mine: died"}', spec.steps)).toEqual([]);
});

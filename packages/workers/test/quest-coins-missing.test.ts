import { expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { coinRepairStep, lostNailSteps } from '../../../scripts/ironman-live-run/plan-row-live';
import { planRowSpec, type RowStep } from '../../../scripts/ironman-live-run/plan-stages';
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

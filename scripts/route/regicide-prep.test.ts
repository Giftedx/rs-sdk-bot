import { expect, test } from 'bun:test';
import { buildRegicidePrepPlan, REGICIDE_PREP_ITEMS } from './regicide-prep';

test('buildRegicidePrepPlan only requires druid law farming when banked laws are below 5', () => {
    const withFiveLaws = buildRegicidePrepPlan({ [REGICIDE_PREP_ITEMS.law]: 5 }, 0);
    expect(withFiveLaws.needDruidLaws).toBe(false);
    expect(withFiveLaws.needLimestone).toBe(true);
    expect(withFiveLaws.needCoal).toBe(8);
    expect(withFiveLaws.needShortbow).toBe(true);
    expect(withFiveLaws.needWool).toBe(4);
    expect(withFiveLaws.needSummons).toBe(true);

    const withFourLaws = buildRegicidePrepPlan({
        [REGICIDE_PREP_ITEMS.law]: 4,
        [REGICIDE_PREP_ITEMS.shortbow]: 1,
        [REGICIDE_PREP_ITEMS.ballOfWool]: 4,
    }, 1);
    expect(withFourLaws.needDruidLaws).toBe(true);
    expect(withFourLaws.needShortbow).toBe(false);
    expect(withFourLaws.needWool).toBe(0);
    expect(withFourLaws.needSummons).toBe(false);
});

test('buildRegicidePrepPlan plans the quest pestle and spade only when the bank has none', () => {
    const empty = buildRegicidePrepPlan({}, 0);
    expect(empty.needPestle).toBe(true);
    expect(empty.needSpade).toBe(true);
    const held = buildRegicidePrepPlan({ [REGICIDE_PREP_ITEMS.pestle]: 1, [REGICIDE_PREP_ITEMS.spade]: 1 }, 0);
    expect(held.needPestle).toBe(false);
    expect(held.needSpade).toBe(false);
    expect(REGICIDE_PREP_ITEMS.pestle).toBe(233);
    expect(REGICIDE_PREP_ITEMS.spade).toBe(952);
});

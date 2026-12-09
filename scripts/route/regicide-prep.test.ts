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

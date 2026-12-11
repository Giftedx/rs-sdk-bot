import { expect, test } from 'bun:test';
import { buildRegicidePrepPlan, lundailLawTrip, REGICIDE_PREP_ITEMS } from './regicide-prep';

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

// IronHaggis plan-53 farmed Taverley druids about 1,650 ticks for 5 laws; a Lundail trip is about 220 ticks.
test('lundailLawTrip buys the short laws at Lundail with a slash item and the coins, else leaves them to the druids', () => {
    const { law, coins } = REGICIDE_PREP_ITEMS;
    expect(lundailLawTrip({ [law]: 1, [coins]: 3000, 1333: 1 }, 5)).toBe(4);
    expect(lundailLawTrip({ [law]: 0, [coins]: 3000, 946: 1 }, 5)).toBe(5);
    expect(lundailLawTrip({ [law]: 5, [coins]: 3000, 1333: 1 }, 5)).toBe(0);
    expect(lundailLawTrip({ [law]: 0, [coins]: 3000 }, 5)).toBe(0);
    expect(lundailLawTrip({ [law]: 0, [coins]: 400, 1333: 1 }, 5)).toBe(0);
});

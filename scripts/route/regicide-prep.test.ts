import { expect, test } from 'bun:test';
import { lundailLawWantTotal, lundailTravelLaws } from '../../packages/workers/src/quest/legends-prep';
import { buildRegicidePrepPlan, lundailLawTrip, regicideCoalApproach, REGICIDE_PREP_ITEMS } from './regicide-prep';

test('an exact spawn pickup finishes inside the house when travel stops across the wall', async () => {
    const {pickupGroundItem} = await import('../../packages/workers/src/quest/prep-utils');
    const area = {x:2981,z:3369,tol:0,door:{x:2982,z:3371,id:1530}};
    const walks: unknown[] = [];
    let shut = true;
    const q = {
        cnt:()=>0, travel:async()=>{}, near:()=>false,
        findLoc:()=>shut ? area.door : undefined, opIndex:()=>1,
        opLoc:()=>{ shut=false; walks.push('open'); },
        waitUntil:async (pred:()=>boolean)=>pred(),
        s:{tick:()=>0,direct:({x,z}:{x:number;z:number})=>walks.push([x,z])},
    } as unknown as Parameters<typeof pickupGroundItem>[0];
    expect(await pickupGroundItem(q,'spade',952,area,1,0)).toBe(false);
    expect(walks).toEqual(['open',[2981,3369]]);
});

test('only a short coal top-up fits in the three-rock pocket', () => {
    expect(regicideCoalApproach(3)).toEqual({ x:3038, z:9801, tol:3 });
    expect(regicideCoalApproach(8)).toEqual({ x:3044, z:9770, tol:2 });
});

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

// A Lundail trip (about 220 ticks) is faster than Taverley druid kills for 5 laws (about 1,650 ticks).
test('lundailLawTrip buys the short laws at Lundail with a slash item and the coins, else leaves them to the druids', () => {
    const { law, coins, water } = REGICIDE_PREP_ITEMS;
    expect(lundailLawTrip({ [law]: 1, [coins]: 3000, 1333: 1 }, 5)).toBe(4);
    // 4 laws and 2 waters: the trip carries 2 laws for the Ardougne Teleport and buys them back with the short law.
    expect(lundailTravelLaws({ [law]: 4, [water]: 2 })).toBe(2);
    expect(lundailLawWantTotal(2, 0, lundailLawTrip({ [law]: 4, [water]: 2, [coins]: 3000, 1333: 1 }, 5))).toBe(3);
    // A trip that walks with the 2 laws still held buys the short law alone: 2 banked + 3 held.
    expect(lundailLawWantTotal(2, 2, 1)).toBe(3);
    // The coins cover the short law and the 2 travel laws.
    expect(lundailLawTrip({ [law]: 4, [water]: 2, [coins]: 200, 1333: 1 }, 5)).toBe(0);
    expect(lundailLawTrip({ [law]: 4, [water]: 2, [coins]: 300, 1333: 1 }, 5)).toBe(1);
    expect(lundailLawTrip({ [law]: 0, [coins]: 3000, 946: 1 }, 5)).toBe(5);
    expect(lundailLawTrip({ [law]: 5, [coins]: 3000, 1333: 1 }, 5)).toBe(0);
    expect(lundailLawTrip({ [law]: 0, [coins]: 3000 }, 5)).toBe(0);
    expect(lundailLawTrip({ [law]: 0, [coins]: 400, 1333: 1 }, 5)).toBe(0);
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

test('5+ laws banked, under 2 unlit arrows and another shortage: no Koftik trip, iron arrows supplied', async () => {
    const plan = buildRegicidePrepPlan({ [REGICIDE_PREP_ITEMS.law]: 6, [REGICIDE_PREP_ITEMS.unlitArrow]: 1 }, 1);
    expect(plan.needDruidLaws).toBe(false);
    expect(plan.needWool).toBe(4);
    expect(plan.needIronArrows).toBe(1);
    expect(buildRegicidePrepPlan({ [REGICIDE_PREP_ITEMS.ironArrow]: 3 }, 1).needIronArrows).toBe(0);
    // The prep has no Koftik or Underground Pass step left: the quest makes the fire arrows at the bridge.
    const src = await Bun.file(new URL('./regicide-prep.ts', import.meta.url)).text();
    expect(src).not.toMatch(/obtainKoftik|'to koftik'|upass slide|'to upass entrance'/i);
    expect(src).toMatch(/pattern: \/\^iron arrow\$\/i, wantTotal: needIronArrows/);
    const { LONG_PRESETS } = await import('../../packages/practice/src/presets-long');
    const inv = LONG_PRESETS.quest_regicide!.inventory ?? [];
    expect(inv.some(i => i.id === REGICIDE_PREP_ITEMS.unlitArrow)).toBe(false);
    expect(inv.filter(i => i.id === REGICIDE_PREP_ITEMS.ironArrow).reduce((n, i) => n + i.count, 0)).toBe(2);
});

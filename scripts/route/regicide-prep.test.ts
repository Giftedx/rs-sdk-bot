import { expect, test } from 'bun:test';
import { lundailBuyOrder, lundailCoinNeed, lundailLawWantTotal, lundailTravelLaws } from '../../packages/workers/src/quest/legends-prep';
import { KINGS_MESSENGER, MESSENGER_INTERVAL_MAX, MESSENGER_WAIT_TICKS, watchKingsMessenger } from './regicide-prep';
import { regicideHandOver, regicidePrepBank, walkAlchKit, regicidePrepWants, regicideMessageDelivered } from './regicide-prep';
import { questDefinitions } from '../../packages/core/src/quest-status';

test('Regicide can start during the trip to the bank without leaving a scroll in the full pack', () => {
    const id = questDefinitions().find(d => d.name === 'Regicide')!.id;
    let colour = 0xf80000;
    const client = { ingame: true, ifType: (i: number) => ({ colour: i === id ? colour : 0x00f800 }) };
    expect(regicideMessageDelivered(undefined)).toBe(false);
    expect(regicideMessageDelivered(client)).toBe(false);
    colour = 0xff0000;
    expect(regicideMessageDelivered(client)).toBe(false);
    colour = 0xf8f800;
    expect(regicideMessageDelivered(client)).toBe(true);
    colour = 0x00f800;
    expect(regicideMessageDelivered(client)).toBe(true);
});
import { ARDY_SOUTH_TREES, buildRegicidePrepPlan, canRegicideDirectTeleport, coalKnifeKit, grainDuringSummons, logsDuringSummons, lundailLawsFirst, lundailLawTrip, regicideCoalApproach, regicideCoalMineSite, REGICIDE_FLOAT_POCKET, regicideFloatBuy, regicideFloatFromEnv, REGICIDE_LAWS, REGICIDE_PREP_ITEMS, summonsAxeChoice, fundSummonsWait, summonsPickAllowed } from './regicide-prep';

test('summons work requires Thieving 99 and an unfunded pickaxe', () => {
    expect(summonsPickAllowed(99, 0, 12500)).toBe(true);
    expect(summonsPickAllowed(99, 1, 31999)).toBe(false);
    expect(summonsPickAllowed(98, 1, 0)).toBe(false);
});

test('the messenger wait steals with the knight farm, which never logs in again', async () => {
    const runs: any[] = [];
    let messenger = false, closes = 0;
    const s = { sdk: { getState: () => ({ bank: { isOpen: true } }) }, bot: { closeBank: async () => { closes++; } } } as any;
    const farm = (end: () => void) => async (_s: any, cfg: any, stop: () => boolean) => {
        runs.push(cfg);
        expect(stop()).toBe(false);
        end();
        const stopped = stop();
        messenger = false; // a condition that clears again still ended the farm
        expect(stop()).toBe(stopped);
        return { ok: !stopped, detail: stopped ? 'stopped' : 'target-coins', delta: { coins: 8850 } } as any;
    };
    const o = { held: 3000, banked: 1900, maxTicks: 1300, until: () => messenger };
    expect(await fundSummonsWait(s, o, farm(() => { messenger = true; }))).toEqual({ again: true, coins: 8850 });
    expect(runs[0]).toMatchObject({ skill: 'thieving', method: 'knights', env: { TARGET_COINS: '27100', TICKS: '1300', STUN_RELOG: '0' } });
    expect(await fundSummonsWait(s, o, farm(() => {}))).toEqual({ again: false, coins: 8850 });
    expect(await fundSummonsWait(s, o, async () => { throw Error('travel failed'); })).toEqual({ again: false, coins: 0 });
    expect(closes).toBe(3);
});

test('messenger work counts held and banked grain and keeps room for the message', () => {
    expect(grainDuringSummons(10, 3, 10)).toBe(7);
    expect(grainDuringSummons(10, 0, 26)).toBe(1);
    expect(grainDuringSummons(10, 10, 0)).toBe(0);
    expect(grainDuringSummons(NaN, 0, 0)).toBe(0);
});

test('messenger work chops regular logs beside East Ardougne wheat field only with axe and spare slots', () => {
    expect(logsDuringSummons(4, 1, 20, true)).toBe(3);
    expect(logsDuringSummons(4, 1, 25, true)).toBe(2);
    expect(logsDuringSummons(4, 4, 10, true)).toBe(0);
    expect(logsDuringSummons(4, 1, 10, false)).toBe(0);
    expect(logsDuringSummons(0, 1, 10, true)).toBe(0);
    expect(summonsAxeChoice({ 1351: 1, 1359: 1 }, [], 99)).toBe(1359);
    expect(summonsAxeChoice({ 1351: 1, 1359: 1 }, [], 15)).toBe(1351);
    expect(summonsAxeChoice({}, [1359], 41)).toBe(1359);
    expect(summonsAxeChoice({}, [], 99)).toBeUndefined();
    expect(ARDY_SOUTH_TREES.length).toBeGreaterThanOrEqual(3);
});

test('only a short coal top-up fits in the three-rock pocket', () => {
    expect(regicideCoalApproach(3)).toEqual({ x:3038, z:9801, tol:3 });
    expect(regicideCoalApproach(8)).toEqual({ x:3044, z:9770, tol:2 });
});

test('regicideCoalMineSite picks Mining Guild at Mining >= 60 and Dwarven Mine north ladder below 60', () => {
    const guild = regicideCoalMineSite(8, 99);
    expect(guild.guild).toBe(true);
    expect(guild.surfaceLadder).toEqual({ x: 3019, z: 3339, tol: 2 });
    expect(guild.approach).toEqual({ x: 3032, z: 9737, tol: 2 });
    expect(guild.exitLadder).toEqual({ x: 3019, z: 9739, tol: 2 });
    expect(regicideCoalMineSite(8, 60).guild).toBe(true);
    const north = regicideCoalMineSite(8, 59);
    expect(north.guild).toBe(false);
    expect(north.surfaceLadder).toEqual({ x: 3019, z: 3451, tol: 1 });
    expect(north.approach).toEqual({ x: 3044, z: 9770, tol: 2 });
});

test('canRegicideDirectTeleport enforces Plague City unlock, Magic level, and runes for Varrock and Ardougne teleports', () => {
    const pack = (m: Record<number, number>) => (id: number) => m[id] ?? 0;
    expect(canRegicideDirectTeleport('varrock', { count: pack({ 563: 1, 556: 3, 554: 1 }), wornIds: [], magicLevel: 25 })).toBe(true);
    expect(canRegicideDirectTeleport('varrock', { count: pack({ 563: 1, 556: 2, 554: 1 }), wornIds: [], magicLevel: 99 })).toBe(false);
    expect(canRegicideDirectTeleport('ardougne', { count: pack({ 563: 2, 555: 2 }), wornIds: [], magicLevel: 51, ardougneUnlocked: true })).toBe(true);
    expect(canRegicideDirectTeleport('ardougne', { count: pack({ 563: 2, 555: 2 }), wornIds: [], magicLevel: 51, ardougneUnlocked: false })).toBe(false);
    expect(canRegicideDirectTeleport('ardougne', { count: pack({ 563: 1, 555: 2 }), wornIds: [], magicLevel: 99, ardougneUnlocked: true })).toBe(false);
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

// IronKilt before Regicide: 1 law, a mithril scimitar and about 49k coins. The Lundail buy runs first, from the
// Ardougne South Bank, so the druid branch (Falador West Bank) no longer walks to the Ardougne lever and back.
test('lundailLawsFirst buys the short laws before the prep legs when Lundail can supply them', () => {
    const { law, coins } = REGICIDE_PREP_ITEMS;
    const bank: Record<number, number> = { [law]: 1, [coins]: 49_000, 1329: 1 };
    const plan = buildRegicidePrepPlan(bank, 0);
    expect(plan.needDruidLaws).toBe(true);
    expect(lundailLawsFirst(plan, bank)).toBe(REGICIDE_LAWS - 1);
    const after = { ...bank, [law]: REGICIDE_LAWS };
    const replanned = buildRegicidePrepPlan(after, 0);
    expect(replanned.needDruidLaws).toBe(false);
    expect(lundailLawsFirst(replanned, after)).toBe(0);
    // With the laws banked, the prep keeps its Ardougne legs (ropes and wool) and takes no Falador law detour.
    expect(replanned.needRopes).toBe(2);
    expect(replanned.needWool).toBe(4);
    // No slash item: the druids supply the laws on the Falador branch, as before.
    expect(lundailLawsFirst(plan, { [law]: 1, [coins]: 49_000 })).toBe(0);
});

// Live MoreHaggis plan-54 started twice at journal stage 11 with the fused bomb (3219). The prep bought wool and mined
// coal and limestone again: 491 and 438 ticks on seven open boards.
test('a start at stage 11 with the bomb made needs only the rope of the last crossing', () => {
    const { law, shortbow, spade, pestle, ironArrow, coins, rope } = REGICIDE_PREP_ITEMS;
    const bank = { [law]: 51, [shortbow]: 1, [spade]: 1, [pestle]: 1, [ironArrow]: 140, [coins]: 5104, 3219: 1, 3228: 1 };
    const none = { needSummons: false, needIronArrows: 0, needLimestone: false, needCoal: 0, needShortbow: false, needWool: 0, needDruidLaws: false, needPestle: false, needSpade: false };
    expect(buildRegicidePrepPlan(bank, 11)).toEqual({ ...none, needRopes: 1 });
    expect(buildRegicidePrepPlan({ ...bank, [rope]: 2 }, 11)).toEqual({ ...none, needRopes: 0 });
    // The lime dust is made and the still has not run: the coal is short, the limestone and the pot are not.
    expect(buildRegicidePrepPlan({ ...bank, 3219: 0, 3214: 1, 3220: 2, 3224: 1, [rope]: 1 }, 11)).toEqual({ ...none, needRopes: 0, needCoal: 8 });
    // Nothing made, or no stage read: the whole kit, as before the first crossing.
    expect(buildRegicidePrepPlan({ ...bank, 3219: 0 }, 11)).toEqual({ ...none, needRopes: 1, needLimestone: true, needCoal: 8, needWool: 4 });
    expect(buildRegicidePrepPlan(bank, 0)).toMatchObject({ needSummons: true, needRopes: 2 });
    // From the catapult on (12) nothing goes into the bomb, and from 13 on nobody crosses the pass.
    expect(buildRegicidePrepPlan({ [law]: 5 }, 12)).toMatchObject({ needLimestone: false, needCoal: 0, needWool: 0, needRopes: 1, needIronArrows: 2, needShortbow: true });
    expect(buildRegicidePrepPlan({ [law]: 5 }, 13)).toEqual({ ...none, needRopes: 0 });
    expect(regicidePrepWants(11, (id) => (id === 3219 ? 1 : 0)).get(REGICIDE_PREP_ITEMS.coal)).toBe(0);
});

test('the made parts go to the quest in the pack, and a stop in Falador or Rimmington banks there', () => {
    expect(regicideHandOver(11, { 3214: 1, 3220: 2, 3215: 1, 3224: 1, 3228: 1, 453: 8 })).toEqual([
        { id: 3214, amount: 1 }, { id: 3220, amount: 2 }, { id: 3215, amount: 1 }, { id: 3224, amount: 1 }, { id: 3228, amount: 1 }]);
    expect(regicideHandOver(1, { 3228: 1 })).toEqual([]);
    const at = (worldX: number, worldZ: number, level = 0) => ({ worldX, worldZ, level });
    const falador = { x: 2946, z: 3368, level: 0 }, ardougne = { x: 2655, z: 3283, level: 0 };
    expect([at(2927, 3211), at(2974, 3369)].map((p) => regicidePrepBank(11, p))).toEqual([falador, falador]);
    // Ardougne after its teleport, Tirannwn, the pass and the temple cavern: the crossing starts in West Ardougne.
    expect([at(2660, 3300), at(2238, 3181), at(2464, 9677), at(2173, 4725, 1)].map((p) => regicidePrepBank(11, p))).toEqual(Array(4).fill(ardougne));
    expect([regicidePrepBank(10, at(2927, 3211)), regicidePrepBank(0, undefined)]).toEqual([ardougne, ardougne]);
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
    expect(src).not.toMatch(/FALADOR_SPADE|falador spade|pickupGroundItem/);
    expect(src).not.toMatch(/obtainKoftik|'to koftik'|upass slide|'to upass entrance'/i);
    expect(src).toMatch(/pattern: \/\^iron arrow\$\/i, wantTotal: needIronArrows/);
    const { LONG_PRESETS } = await import('../../packages/practice/src/presets-long');
    const inv = LONG_PRESETS.quest_regicide!.inventory ?? [];
    expect(inv.some(i => i.id === REGICIDE_PREP_ITEMS.spade)).toBe(true);
    expect(inv.some(i => i.id === REGICIDE_PREP_ITEMS.unlitArrow)).toBe(false);
    expect(inv.filter(i => i.id === REGICIDE_PREP_ITEMS.ironArrow).reduce((n, i) => n + i.count, 0)).toBe(2);
});

test('the Regicide Lundail visit also buys the teleport float, and keeps the rune pickaxe coins', () => {
    const { law, coins } = REGICIDE_PREP_ITEMS;
    // Live IronKilt before plan-59: 1 law, 49,317 coins after the pack deposit, 100 air, mithril scimitar for the webs.
    const bank: Record<number, number> = { [law]: 1, [coins]: 49_317, 556: 100, 554: 79, 555: 77, 557: 71, 1329: 1 };
    // plan-stages.ts REGICIDE_FLOAT_ARGS: 24 teleport laws + 2 Legends laws, the elemental runes, 3 Legends cosmics + 1 ring.
    const float = regicideFloatFromEnv({ FLOAT_LAWS: '26', RUNES_HELD: '554:9,555:7,556:107,557:3,564:4', FLOAT_COIN_RESERVE: '32000' })!;
    const buy = regicideFloatBuy(bank, lundailLawTrip(bank, REGICIDE_LAWS), float)!;
    // 1 held + 4 for Regicide + 26 float = 31 laws; air and cosmic are short of RUNES_HELD.
    expect(buy.laws).toBe(26);
    expect(buy.runes.map((r) => [r.id, r.short])).toEqual([[556, 7], [564, 4]]);
    // The coins carried are lundailCoinNeed of the buy's lines: 30 laws, 7 air, 4 cosmics.
    expect(buy.coins).toBe(lundailCoinNeed([{ id: law, short: 30 }, { id: 556, short: 7 }, { id: 564, short: 4 }]));
    expect(bank[coins]! - buy.coins).toBeGreaterThanOrEqual(32_000);
    // A bank below the reserve cannot pay the pickaxe: it buys the whole float and keeps the pocket (live HaggisBTW, 0 laws).
    const poor = { ...bank, [law]: 0, [coins]: 5_279 };
    const poorBuy = regicideFloatBuy(poor, lundailLawTrip(poor, REGICIDE_LAWS), float)!;
    expect(poorBuy.laws).toBe(26);
    expect(5_279 - poorBuy.coins).toBeGreaterThanOrEqual(REGICIDE_FLOAT_POCKET);
    // With fewer coins it drops laws until the coins fit.
    const part = regicideFloatBuy({ ...poor, [coins]: 2_500 }, 5, float)!;
    expect(part.laws).toBeGreaterThan(5);
    expect(part.laws).toBeLessThan(26);
    expect(2_500 - part.coins).toBeGreaterThanOrEqual(REGICIDE_FLOAT_POCKET);
    expect(regicideFloatBuy({ ...poor, [coins]: 900 }, 5, float)).toBeUndefined();
    // The float adds no trip, and never spends the reserve.
    expect(regicideFloatBuy(bank, 0, float)).toBeUndefined();
    expect(regicideFloatBuy({ ...bank, [coins]: 32_100 }, 4, float)).toBeUndefined();
    expect(33_000 - regicideFloatBuy({ ...bank, [coins]: 33_000 }, 4, float)!.coins).toBeGreaterThanOrEqual(32_000);
    expect(regicideFloatBuy(bank, 4, undefined)).toBeUndefined();
    expect(regicideFloatFromEnv({ EADGAR_GRAIN: '10' })).toBeUndefined();
    expect(() => regicideFloatFromEnv({ FLOAT_LAWS: 'x' })).toThrow();
});

test('the messenger log shows each messenger seen, gone and the summons', () => {
    let t = 0;
    const listeners = new Set<() => void>();
    const state: any = { player: { worldX: 2620, worldZ: 3295, level: 0 }, nearbyNpcs: [], inventory: [] };
    const s: any = { tick: () => t, sdk: { getState: () => state }, onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); } };
    const lines: string[] = [];
    const stop = watchKingsMessenger(s, l => lines.push(l));
    const step = () => { t++; for (const l of [...listeners]) l(); };
    step();
    state.nearbyNpcs = [{ index: 4, id: KINGS_MESSENGER, name: 'Kings messenger', distance: 2 }];
    step(); step();
    state.nearbyNpcs = [];
    step();
    state.nearbyNpcs = [{ index: 9, id: KINGS_MESSENGER, name: 'Kings messenger', distance: 1 }];
    step();
    state.inventory = [{ id: REGICIDE_PREP_ITEMS.summons, count: 1 }];
    step(); step();
    stop();
    step();
    expect(listeners.size).toBe(0);
    expect(lines.map(l => JSON.parse(l.replace(/^REGICIDE_MESSENGER /, '')))).toEqual([
        { event: 'seen', tick: 2, at: '2620,3295,0', distance: 2 },
        { event: 'gone', tick: 4, at: '2620,3295,0', inView: 2 },
        { event: 'seen', tick: 5, at: '2620,3295,0', distance: 1 },
        { event: 'received', tick: 6, at: '2620,3295,0' },
    ]);
});

test('the messenger wait covers one whole timer interval and stays under the planned-wait cap', async () => {
    const { PLANNED_WAIT_MAX_TICKS } = await import('../../packages/core/src/planned-wait');
    // regicide_kings_messenger.rs2: settimer(spawn_kings_messenger, ~random_range(400, 1200)).
    const server = await Bun.file(new URL('../../vendor/rs-sdk/server/content/scripts/quests/quest_regicide/scripts/regicide_kings_messenger.rs2', import.meta.url)).text();
    expect(server).toContain(`~random_range(400, ${MESSENGER_INTERVAL_MAX})`);
    expect(MESSENGER_WAIT_TICKS).toBeGreaterThan(MESSENGER_INTERVAL_MAX);
    expect(MESSENGER_WAIT_TICKS + 20).toBeLessThanOrEqual(PLANNED_WAIT_MAX_TICKS);
    // The wait is declared and bounded by ticks, not by loop turns.
    const src = await Bun.file(new URL('./regicide-prep.ts', import.meta.url)).text();
    expect(src).toMatch(/declarePlannedWait\(q\.s, 'regicide-messenger', MESSENGER_WAIT_TICKS \+ 20\)/);
    expect(src).toMatch(/q\.s\.tick\(\) - waiting < MESSENGER_WAIT_TICKS/);
});

test('a Lundail visit buys the cheap runes before the laws and the natures after them', () => {
    const ids = (rows: readonly { id: number }[]) => rows.map(r => r.id);
    expect(ids(lundailBuyOrder([{ id: 563 }], [{ id: 561 }, { id: 556 }, { id: 557 }, { id: 564 }, { id: 560 }]))).toEqual([556, 557, 564, 563, 561, 560]);
    expect(ids(lundailBuyOrder([], [{ id: 561 }]))).toEqual([561]);
    // The few natures of the Superheat casts right after the trip say so.
    expect(ids(lundailBuyOrder([{ id: 563 }], [{ id: 556 }, { id: 561, first: true }, { id: 560 }]))).toEqual([556, 561, 563, 560]);
});

test('the coal trip takes the knife and a log only when the bank holds both and coal is short', () => {
    expect(coalKnifeKit({ 946: 1, 1511: 4 }, 8)).toEqual([{ id: 946, amount: 1 }, { id: 1511, amount: 1 }]);
    expect(coalKnifeKit({ 946: 1 }, 8)).toEqual([]);
    expect(coalKnifeKit({ 1511: 4 }, 8)).toEqual([]);
    expect(coalKnifeKit({ 946: 1, 1511: 4 }, 0)).toEqual([]);
});

test('the walk alchs take the natures, the staff and as many notes, platebodies first', () => {
    const bank = { 561: 90, 1387: 1, 1115: 10, 847: 200, 995: 5000 };
    expect(walkAlchKit(bank, 85)).toEqual({ casts: 85, staff: 1387, notes: [{ id: 1115, amount: 10 }, { id: 847, amount: 75 }], keep: new Set([561, 1387, 1116, 848]) });
    expect(walkAlchKit({ ...bank, 847: 5 }, 85)?.casts).toBe(15);
    for (const short of [{ ...bank, 561: 0 }, { ...bank, 1387: 0 }, { ...bank, 1115: 0, 847: 0 }]) expect(walkAlchKit(short, 85)).toBeUndefined();
    expect(walkAlchKit(bank, 0)).toBeUndefined();
});

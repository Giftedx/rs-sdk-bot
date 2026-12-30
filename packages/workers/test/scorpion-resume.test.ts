import { expect, test } from 'bun:test';
import { componentId } from '../../core/src/logout';
import { createOwnKillLootGuard } from '../../core/src/loot';
import { BARCRAWL_BAR_KEYS, BARCRAWL_FULL_COST, BARCRAWL_TELEPORT_BARS, SCORPION_CAGES_WITH_A, SCROLL, barcrawlCost, barcrawlCostFrom, barcrawlDoneByCage, barcrawlSigned, readBarcrawlCard, stoppedInTeleportOrder, type BarcrawlBar } from '../src/quest/barcrawl';
import { questEntry, resumeStart, scorpionCaveLegs, scorpionJournalStage, scorpionPlace, QUEST_RESUME, SCORPION_CAGE_EMPTY, SCORPION_OUTPOST_WEST, SCORPION_SEERS } from '../src/quest/resume';
import { COINS, catalogItem, needs, presetFor, scorpionAntipoisonNeeds, scorpionBarcrawlNeeds, shopPlan, upcomingQuestNeeds } from '../src/quest/sweep-plan';
import { keeperUnitPrice } from '../src/market/shop-price';
import { BARCRAWL_RESUME_ORDER, barcrawlCoinRefusal, barcrawlGnomeGatePath, barcrawlWalkPoints } from '../../../scripts/generated/quest-barcrawl';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ardyLeverCooldownTicks, cutWebOnce, pullArdyLever, slashYanilleWeb } from '../src/quest/legends-prep';
import {
    CHOMPY_ROAST_POST_COOK_DELAY_TICKS,
    CHOMPY_TOAD_PUSH_DELAY_TICKS,
    DRUID_BRIDGE_POST_LAND_FALLBACK_TICKS,
    HAUNTEDMINE_BOSS_SUMMON_CUTSCENE_TICKS,
    MORTTON_TEMPLE_INTERRUPT_GRACE_TICKS,
    ROUTEQUEST_RUNG_POST_MOVE_DELAY_TICKS,
    TRAIBORN_KEY_POST_ADD_DELAY_TICKS,
    CHOMPY_TOAD_LIFE_TICKS,
    chompyBaitWait,
    chompyNeedArrows,
    chompyWolfPrayerOps,
    chompyWolfWeaponId,
    druidBridgeJumpSettled,
    hellhoundRubyTiles,
    strikingGhast,
    isMyrequeCutsceneLevel,
    pickChompyWolf,
} from '../src/quest/prep-utils';

// Live HaggisIron after plan-37: bars 1-8 signed, the Dragon Inn and the Foresters Arms left, 9 coins in the pack.
const HAGGIS_SIGNED = new Set<BarcrawlBar>(['blurberry', 'jollyboar', 'bluemoon', 'risingsun', 'rustyanchor', 'zambo', 'deadman', 'flyinghorse']);
const scrollLines = (signed: ReadonlySet<BarcrawlBar>) => {
    const name: Record<BarcrawlBar, string> = {
        bluemoon: 'BlueMoon Inn', blurberry: "Blurberry's Bar", deadman: "Dead Man's Chest", dragoninn: 'Dragon Inn',
        flyinghorse: 'Flying Horse Inn', foresters: 'Foresters Arms', jollyboar: 'Jolly Boar Inn', zambo: 'Karamja Spirits Bar',
        risingsun: 'Rising Sun Inn', rustyanchor: 'Rusty Anchor Inn',
    };
    // scroll.rs2 scroll_barcrawl_card: com_4 to com_13 in this order.
    return (['bluemoon', 'blurberry', 'deadman', 'dragoninn', 'flyinghorse', 'foresters', 'jollyboar', 'zambo', 'risingsun', 'rustyanchor'] as BarcrawlBar[])
        .map((b) => (signed.has(b) ? `@gre@${name[b]} - Completed!` : `@red@${name[b]} - Not Completed...`));
};

test('the card prices the bars left: HaggisIron owes 30 coins, a Karamja bar adds both ships', () => {
    expect(BARCRAWL_FULL_COST).toBe(268);
    expect(barcrawlSigned(scrollLines(HAGGIS_SIGNED))).toEqual(HAGGIS_SIGNED);
    expect(barcrawlCost(HAGGIS_SIGNED)).toBe(30);
    const noZambo = new Set(HAGGIS_SIGNED);
    noZambo.delete('zambo');
    expect(barcrawlCost(noZambo)).toBe(30 + 7 + 60);
    expect(barcrawlSigned(scrollLines(HAGGIS_SIGNED).slice(1))).toBeUndefined();
    expect(barcrawlCoinRefusal(9, HAGGIS_SIGNED)).toBe('The bar crawl (2 bars left) has 9 coins: missing 995:30');
    expect(barcrawlCoinRefusal(30, HAGGIS_SIGNED)).toBeNull();
    expect(barcrawlCoinRefusal(267, new Set())).toContain('missing 995:268');
    expect([...BARCRAWL_RESUME_ORDER].sort()).toEqual([...BARCRAWL_BAR_KEYS].sort());
});

test('the card is read from the scroll interface, or the too-drunk message means every bar', async () => {
    expect(SCROLL.modal).toBe(componentId('scroll'));
    expect(SCROLL.lines).toEqual(Array.from({ length: 10 }, (_, i) => componentId(`scroll:com_${i + 4}`)));
    let modal = -1, drunk = 0, reads: number[] = [];
    const lines = scrollLines(HAGGIS_SIGNED);
    const io = (slot: number | undefined, tooDrunk = false) => ({
        cardSlot: () => slot,
        read: async (s: number) => { reads.push(s); if (tooDrunk) drunk++; else modal = SCROLL.modal; },
        modal: () => modal,
        text: (c: number) => (modal === SCROLL.modal ? lines[c - SCROLL.lines[0]!] : undefined),
        closeModal: async () => { modal = -1; },
        messages: () => drunk,
        wait: async (ok: () => boolean, ticks: number) => { for (let i = 0; i < ticks; i++) if (ok()) return true; return false; },
    });
    expect(await readBarcrawlCard(io(15))).toEqual(HAGGIS_SIGNED);
    expect(modal).toBe(-1);
    expect(await readBarcrawlCard(io(15, true))).toEqual(new Set(BARCRAWL_BAR_KEYS));
    reads = [];
    expect(await readBarcrawlCard(io(undefined))).toBeUndefined();
    expect(reads).toEqual([]);
});

test('the sweep stages the coins of the bars left, not of the whole Barcrawl', () => {
    const base = needs(presetFor('scorpion'), false, 'scorpion');
    expect(scorpionBarcrawlNeeds(base, 0, HAGGIS_SIGNED).get(COINS)).toBe((base.get(COINS) ?? 0) + 30);
    expect(scorpionBarcrawlNeeds(base, 0).get(COINS)).toBe((base.get(COINS) ?? 0) + 268);
    expect(scorpionBarcrawlNeeds(base, 2, HAGGIS_SIGNED).get(COINS)).toBe(base.get(COINS));
});

test('Hitpoints 99 takes an owned antipoison and buys none; Hitpoints 50 still needs one', () => {
    const base = scorpionBarcrawlNeeds(needs(presetFor('scorpion'), false, 'scorpion'), 0);
    const doses = [2448, 181, 183, 185, 175, 177, 179, 2446];
    expect(doses.some((id) => scorpionAntipoisonNeeds(base, [], [], 99).has(id))).toBe(false);
    expect(scorpionAntipoisonNeeds(base, [{ id: 175, count: 1 }], [], 99).get(175)).toBe(1);
    expect(scorpionAntipoisonNeeds(base, [], [{ id: 177, count: 1 }], 99).get(177)).toBe(1);
    expect(scorpionAntipoisonNeeds(base, [], [], 50).get(175)).toBe(1);
    expect(upcomingQuestNeeds('scorpion', [], [], 99).has(175)).toBe(false);
    expect(upcomingQuestNeeds('scorpion', [], []).get(175)).toBe(1);
});

test("the shop floor is the keeper's price: Jiminua sells Antipoison(3) at 432, and 739 coins cannot pay it beside the Barcrawl", () => {
    const jiminua = { x: 2767, z: 3122, level: 0 };
    const seller = () => ({ npc: 'Jiminua', npcId: 560, tile: jiminua });
    const unit = (d: string, s: { npc: string; tile: typeof jiminua }, cost: number) => keeperUnitPrice(s.npc, s.tile, d, cost);
    const plan = shopPlan([{ id: 175, count: 1 }], { x: 2613, z: 3092, level: 0 }, catalogItem, seller, () => [], unit);
    expect(plan.floor).toBe(432);
    // Live plan-37: 739 coins after the bank, 268 for the Barcrawl and 60 for the Karamja fares of the cure.
    expect(739 - 268 - 60 >= plan.floor).toBe(false);
    // Without a keeper price the floor is the value: 288, which let the sweep leave the bank 21 coins short.
    expect(shopPlan([{ id: 175, count: 1 }], { x: 2613, z: 3092, level: 0 }, catalogItem, seller).floor).toBe(288);
});

test('Scorpion Catcher resumes after the Seer, in place with the card and at the outpost without it', () => {
    const r = QUEST_RESUME.scorpion!;
    const journal = (lines: string[]) => lines.join('|');
    expect(scorpionJournalStage(journal(["@str@I've spoken to Thormac in the Sorcerer's Tower south-west", "@dbl@I need to go to the @dre@Seers' Village@dbl@ and talk to the @dre@Seers@dbl@ about the lost @dre@Kharid Scorpions@dbl@."]))).toBe(1);
    expect(scorpionJournalStage(journal(["@str@I've spoken to a Seer and been given the location of one", '@dbl@The first @dre@Kharid Scorpion@dbl@ is in a secret room']))).toBe(2);
    expect(scorpionJournalStage(journal(['@str@been given the location of one', '@dbl@The second @dre@Kharid Scorpion@dbl@ has been in a']))).toBe(3);
    expect(scorpionJournalStage('@red@QUEST COMPLETE!')).toBe(6);
    expect(questEntry('scorpion', 'Scorpion Catcher', 'started')).toEqual({ kind: 'resume', resume: r });
    expect(resumeStart(r, 'Scorpion Catcher', 2)).toMatchObject({ kind: 'resume', from: 2, spent: [], held: [] });
    expect(resumeStart(r, 'Scorpion Catcher', 3)).toMatchObject({ kind: 'resume', from: 2 });
    // Stage 1: Thormac gave the cage; the Seer is next. The sweep fetches the cage from the bank and stages at the Seers.
    expect(resumeStart(r, 'Scorpion Catcher', 1)).toMatchObject({ kind: 'resume', from: 1, held: [SCORPION_CAGE_EMPTY] });
    // The card at stage 1 comes from the tour, which signs bars before the Seer: the run goes on in place.
    expect(r.start!(1, () => 0, { x: 2965, z: 3376, level: 0 })).toEqual(SCORPION_SEERS);
    expect(r.start!(1, (id) => (id === 455 ? 1 : 0), { x: 2965, z: 3376, level: 0 })).toEqual({ x: 2965, z: 3376, level: 0 });
    expect(resumeStart(r, 'Scorpion Catcher', 6).kind).toBe('refuse');
    const falador = { x: 2965, z: 3376, level: 0 };
    expect(r.start!(2, (id) => (id === 455 ? 1 : 0), falador)).toEqual(falador);
    expect(r.start!(2, (id) => (id === SCORPION_CAGE_EMPTY ? 1 : 0), falador)).toEqual(SCORPION_OUTPOST_WEST);
    // Without a cage the run goes on beside the tower of Thormac, who gives another one.
    expect(r.start!(2, () => 0, falador)).toEqual(SCORPION_SEERS);
    // A cage with scorpion B: the outpost is done, so the run goes on from where it stands.
    expect(r.start!(2, (id) => (id === 460 ? 1 : 0), falador)).toEqual(falador);
});

// The tiles are those of the hosted uncut row qp-mid-skilling (seed 7), tick by tick through the dungeon.
test('the Taverley dungeon tile tells which part of the way to scorpion A is done', () => {
    const at = (x: number, z: number) => scorpionPlace({ x, z });
    for (const [x, z] of [[2885, 9797], [2885, 9811], [2888, 9830], [2921, 9823], [2923, 9819], [2937, 9812], [2951, 9793], [2936, 9777], [2935, 9759], [2907, 9712], [2931, 9691], [2922, 9757], [2923, 9765], [2930, 9777], [2925, 9803], [2924, 9803]] as const)
        expect({ x, z, place: at(x, z) }).toEqual({ x, z, place: 'ladder' });
    for (const [x, z] of [[2931, 9689], [2932, 9686]] as const) expect(at(x, z)).toBe('cell');
    for (const [x, z] of [[2923, 9803], [2911, 9803], [2896, 9794], [2893, 9782], [2894, 9776], [2885, 9769], [2877, 9777], [2877, 9787], [2872, 9795], [2875, 9799]] as const)
        expect({ x, z, place: at(x, z) }).toEqual({ x, z, place: 'gate' });
    for (const [x, z] of [[2875, 9798], [2877, 9795], [2876, 9794]] as const) expect(at(x, z)).toBe('room');
    for (const [x, z] of [[2966, 3401], [2884, 3398], [2822, 9774], [2845, 9761]] as const) expect(at(x, z)).toBeUndefined();
});

test('past the dusty gate the way to the secret wall goes on from the leg that the account stands in', () => {
    const legs = (x: number, z: number) => scorpionCaveLegs({ x, z }).map((l) => l.label);
    expect(legs(2923, 9803)).toEqual(['to south cave', 'to wall corridor', 'to wall']);
    expect(legs(2893, 9790)).toEqual(['to south cave', 'to wall corridor', 'to wall']);
    expect(legs(2885, 9769)).toEqual(['to wall corridor', 'to wall']);
    expect(legs(2877, 9781)).toEqual(['to wall corridor', 'to wall']);
    expect(legs(2872, 9795)).toEqual(['to wall']);
});

test('Scorpion Catcher goes on in the dungeon, inside the outpost, beside the tower and on Karamja without a bank pass', () => {
    const r = QUEST_RESUME.scorpion!;
    const start = (stage: number, here: { x: number; z: number; level?: number }, pack: Record<number, number>) =>
        resumeStart(r, 'Scorpion Catcher', stage, { here: { level: 0, ...here }, held: (id) => pack[id] ?? 0 });
    const inPlace = { kind: 'resume', from: 2, inPlace: true };
    // The dungeon: only scorpion B in the cage, or A too. A bank pass climbs out and comes back by the jail and the gate.
    expect(start(2, { x: 2885, z: 9811 }, { 460: 1 })).toMatchObject(inPlace);
    expect(start(2, { x: 2923, z: 9803 }, { 460: 1, 1590: 1 })).toMatchObject(inPlace);
    expect(start(3, { x: 2876, z: 9794 }, { 458: 1, 1590: 1 })).toMatchObject(inPlace);
    // The cage without scorpion B still needs the outpost.
    expect(start(2, { x: 2885, z: 9811 }, { 456: 1 })).not.toHaveProperty('inPlace');
    // Inside the outpost the only way out is the gate, which the router holds shut.
    expect(start(2, { x: 2551, z: 3570 }, { 460: 1 })).toMatchObject(inPlace);
    // The full cage: beside the tower, on its floors, or anywhere with the runes of the Camelot Teleport.
    expect(start(2, { x: 2757, z: 3478 }, { 463: 1 })).toMatchObject(inPlace);
    expect(start(2, { x: 2704, z: 3403, level: 2 }, { 463: 1 })).toMatchObject(inPlace);
    expect(start(2, { x: 3057, z: 3487, level: 1 }, { 463: 1, 563: 1, 556: 5 })).toMatchObject(inPlace);
    expect(start(2, { x: 3057, z: 3487, level: 1 }, { 463: 1 })).not.toHaveProperty('inPlace');
    // Scorpion C left, at Falador: the bank beside the landing holds the law rune for Camelot.
    expect(start(2, { x: 2966, z: 3401 }, { 458: 1 })).not.toHaveProperty('inPlace');
    // Karamja has no bank: with the card, the runes of the two teleports left and the coins, the bars go on.
    const barKit = { 456: 1, 455: 1, 995: 158, 563: 4, 556: 28, 555: 4, 554: 1 };
    expect(start(2, { x: 2850, z: 3150 }, barKit)).toMatchObject(inPlace);
    expect(start(2, { x: 2956, z: 3143, level: 1 }, barKit)).toMatchObject(inPlace);
    expect(start(2, { x: 2850, z: 3150 }, { ...barKit, 995: 100 })).not.toHaveProperty('inPlace');
    expect(start(2, { x: 2850, z: 3150 }, { ...barKit, 563: 2 })).not.toHaveProperty('inPlace');
    expect(start(2, { x: 2655, z: 3283 }, barKit)).not.toHaveProperty('inPlace');
});

test('a card signed bar after bar in the teleport order goes on in that order', () => {
    const signed = (n: number) => new Set(BARCRAWL_TELEPORT_BARS.slice(0, n));
    expect([...BARCRAWL_TELEPORT_BARS].sort()).toEqual([...BARCRAWL_BAR_KEYS].sort());
    for (const n of [0, 1, 5, 9, 10]) expect(stoppedInTeleportOrder(signed(n))).toBe(true);
    // The live card above lacks the Dragon Inn between the Flying Horse and the Blue Moon.
    expect(stoppedInTeleportOrder(HAGGIS_SIGNED)).toBe(false);
    expect(stoppedInTeleportOrder(new Set<BarcrawlBar>(['jollyboar']))).toBe(false);
});

test('on Karamja the ship there is paid and the ship off is not', () => {
    const toDeadman = new Set(BARCRAWL_TELEPORT_BARS.slice(0, 4)), off = new Set(BARCRAWL_TELEPORT_BARS.slice(0, 5));
    expect(barcrawlCostFrom(toDeadman, false)).toBe(barcrawlCost(toDeadman));
    expect(barcrawlCostFrom(toDeadman, true)).toBe(barcrawlCost(toDeadman) - 30);
    expect(barcrawlCostFrom(off, true)).toBe(barcrawlCost(off) + 30);
    // The uncut row holds 158 coins after Zambo's bar and 143 after the Dead Man's Chest.
    expect(barcrawlCoinRefusal(158, toDeadman)).toContain('missing 995:173');
    expect(barcrawlCoinRefusal(158, toDeadman, true)).toBeNull();
    expect(barcrawlCoinRefusal(143, off, true)).toBeNull();
});

test('a cage that holds scorpion A leaves the Taverley dungeon out', () => {
    expect(SCORPION_CAGES_WITH_A).toEqual([457, 458, 459, 463]);
    const src = readFileSync(join(import.meta.dir, '../../../scripts/generated/quest-scorpion.ts'), 'utf8');
    expect(src).toContain('const needA = !holdsA();');
});

test('a cage that holds scorpion B shows a finished Barcrawl, and the sweep stages no Barcrawl kit for it', () => {
    // pack/obj.pack: 456 empty, 457 a, 458 ab, 459 ac, 460 b, 461 bc, 462 c, 463 full.
    const done = (id: number) => barcrawlDoneByCage((held) => (held === id ? 1 : 0));
    expect([456, 457, 458, 459, 460, 461, 462, 463].filter(done)).toEqual([458, 460, 461, 463]);
    const base = new Map([[COINS, 10]]);
    expect(scorpionBarcrawlNeeds(base, done(460) ? 2 : undefined)).toEqual(base);
    expect(scorpionBarcrawlNeeds(base, done(457) ? 2 : undefined).get(COINS)).toBe(10 + BARCRAWL_FULL_COST);
});

test('Barcrawl walks Outpost->Stronghold gate and Rising Sun->Rusty Anchor via walkable midpoints to keep quest teleports', () => {
    const gatePath = barcrawlGnomeGatePath({ worldX: 2544, worldZ: 3571 }, true);
    expect(gatePath).toEqual([
        { x: 2551, z: 3473, tol: 4 },
        { x: 2461, z: 3380, tol: 2 },
    ]);
    expect(barcrawlGnomeGatePath({ worldX: 2690, worldZ: 3493 }, true)).toEqual([{ x: 2461, z: 3380, tol: 2 }]);
    expect(barcrawlGnomeGatePath({ worldX: 2544, worldZ: 3571 }, false)).toEqual([{ x: 2461, z: 3387, tol: 2 }]);
    const rustyPath = barcrawlWalkPoints('rustyanchor', { worldX: 2959, worldZ: 3368 });
    expect(rustyPath).toEqual([
        { x: 3019, z: 3274, tol: 4 },
        { x: 3045, z: 3257, tol: 4 },
    ]);
    expect(barcrawlWalkPoints('rustyanchor', { worldX: 3045, worldZ: 3257 })).toEqual([{ x: 3045, z: 3257, tol: 4 }]);
    expect(barcrawlWalkPoints('dragoninn', { worldX: 2575, worldZ: 3320 })).toEqual([{ x: 2556, z: 3078, tol: 4 }]);
});

test('Big Chompy Bird Hunting crafts 12 arrows when feathers allow, picks Attack-gated melee weapon, and flicks 0-drain wolf prayers', () => {
    expect(chompyNeedArrows(50, 100, 0, 0)).toBe(6);
    expect(chompyNeedArrows(0, 69, 0, 0)).toBe(12);
    expect(chompyNeedArrows(0, 36, 0, 0)).toBe(9);
    expect(chompyNeedArrows(0, 44, 0, 0)).toBe(11);
    expect(chompyWolfWeaponId((id) => id === 1351 || id === 1329, 99)).toBe(1329);
    expect(chompyWolfWeaponId((id) => id === 1351 || id === 1329, 10)).toBe(1351);
    expect(chompyWolfWeaponId((id) => id === 1351 || id === 35, 20)).toBe(35);
    expect(chompyWolfWeaponId((id) => id === 1351, 1)).toBe(1351);
    expect(chompyWolfWeaponId(() => false, 99)).toBeUndefined();
    expect(chompyWolfPrayerOps({ protectOn: false, activeOffence: [], offence: [10, 11], points: 40, needFlick: true }))
        .toEqual({ toggles: [14], flicked: false });
    expect(chompyWolfPrayerOps({ protectOn: true, activeOffence: [], offence: [10, 11], points: 40, needFlick: true }))
        .toEqual({ toggles: [14, 14, 10, 11], flicked: true });
    expect(chompyWolfPrayerOps({ protectOn: true, activeOffence: [10, 11], offence: [10, 11], points: 40, needFlick: true }))
        .toEqual({ toggles: [10, 11, 14, 14], flicked: true });
    expect(chompyWolfPrayerOps({ protectOn: true, activeOffence: [10, 11], offence: [10, 11], points: 4, needFlick: false }))
        .toEqual({ toggles: [10, 11], flicked: false });
    const idleWolf = { index: 1, inCombat: false, targetIndex: -1 };
    const attackerWolf = { index: 2, inCombat: true, targetIndex: 32768 + 77 };
    const otherPlayerWolf = { index: 3, inCombat: true, targetIndex: 32768 + 99 };
    expect(pickChompyWolf([idleWolf, attackerWolf], { selfIndex: 77, dist: (w) => (w.index === 1 ? 1 : 5) })?.index).toBe(2);
    expect(pickChompyWolf([idleWolf, attackerWolf], { selfIndex: 77, lockedIndex: 1, dist: () => 2 })?.index).toBe(2);
    expect(pickChompyWolf([idleWolf, otherPlayerWolf], { selfIndex: 77, dist: (w) => (w.index === 3 ? 1 : 5) })?.index).toBe(1);
    expect(pickChompyWolf([idleWolf, { index: 4, inCombat: false, targetIndex: -1 }], { selfIndex: 77, avoidIndex: 1, dist: (w) => (w.index === 1 ? 1 : 5) })?.index).toBe(4);
    expect(CHOMPY_TOAD_PUSH_DELAY_TICKS).toBe(2);
    expect(CHOMPY_ROAST_POST_COOK_DELAY_TICKS).toBe(2);
    const chompySrc = readFileSync(join(import.meta.dir, '../../../scripts/generated/quest-chompybird.ts'), 'utf8');
    const pickup = chompySrc.match(/const drop = ground\(ITEM\.bones\);([\s\S]*?)continue;/)?.[1];
    expect(pickup).toContain("type: 'pickupItem'");
    expect(pickup).toContain("await combine('tips'");
    expect(pickup).not.toContain('releaseWolfPrayer()');
    expect(chompySrc).toMatch(/finally\s*\{\s*releaseWolfPrayer\(\);/);
    expect(chompySrc).toContain('await q.waitTicks(CHOMPY_TOAD_PUSH_DELAY_TICKS)');
    expect(chompySrc).toContain('await q.waitTicks(CHOMPY_ROAST_POST_COOK_DELAY_TICKS)');
});

test('Morytania delay helpers eliminate Nature Spirit bridge, Mortton temple p_arrivedelay, and Myreque cutscene refusals', () => {
    // Nature Spirit bridge (quest_druidspirit.rs2:60-61): exactmove updates coord ~5-6t before Agility XP lands & delayed clears.
    expect(druidBridgeJumpSettled({ across: false, agilityXp: 1000, startAgilityXp: 1000, tick: 100, landedTick: undefined })).toBe(false);
    // Failed jump awards 20 XP while staying on the same side: never considered settled.
    expect(druidBridgeJumpSettled({ across: false, agilityXp: 1020, startAgilityXp: 1000, tick: 105, landedTick: undefined })).toBe(false);
    // Landed on far side while exactmove p_delay still runs (XP not awarded yet): waits.
    expect(druidBridgeJumpSettled({ across: true, agilityXp: 1000, startAgilityXp: 1000, tick: 107, landedTick: 107 })).toBe(false);
    expect(druidBridgeJumpSettled({ across: true, agilityXp: 1000, startAgilityXp: 1000, tick: 112, landedTick: 107 })).toBe(false);
    // Exact tick stat_advance(agility, 150) lands: settles immediately (0 wasted ticks).
    expect(druidBridgeJumpSettled({ across: true, agilityXp: 1150, startAgilityXp: 1000, tick: 112, landedTick: 107 })).toBe(true);
    // Fallback if already at 200M XP cap: settles after DRUID_BRIDGE_POST_LAND_FALLBACK_TICKS (6t).
    expect(DRUID_BRIDGE_POST_LAND_FALLBACK_TICKS).toBe(6);
    expect(druidBridgeJumpSettled({ across: true, agilityXp: 1000, startAgilityXp: 1000, tick: 113, landedTick: 107 })).toBe(true);

    // Shades of Mort'ton temple repair (flamtaer_temple.rs2:2): arrival + p_arrivedelay needs 4t grace before anim=832.
    expect(MORTTON_TEMPLE_INTERRUPT_GRACE_TICKS).toBe(4);

    // Myreque swamp bridge rung ~forcemove (agility.rs2:37-41) trailing p_delay(0) + Haunted Mine boss summon cutscene (7t).
    expect(ROUTEQUEST_RUNG_POST_MOVE_DELAY_TICKS).toBe(1);
    expect(HAUNTEDMINE_BOSS_SUMMON_CUTSCENE_TICKS).toBe(7);

    // In Search of the Myreque cutscene (route_cutscene.rs2:39,208-213): levels 1 & 2 are no-button cutscenes; 0 & 3 are live.
    expect(isMyrequeCutsceneLevel(1)).toBe(true);
    expect(isMyrequeCutsceneLevel(2)).toBe(true);
    expect(isMyrequeCutsceneLevel(0)).toBe(false);
    expect(isMyrequeCutsceneLevel(3)).toBe(false);

    // Source wiring checks.
    expect(readFileSync(join(import.meta.dir, '../../../scripts/generated/quest-druidspirit.ts'), 'utf8')).toContain('druidBridgeJumpSettled(');
    expect(readFileSync(join(import.meta.dir, '../src/quest/sweep-travel.ts'), 'utf8')).toContain('druidBridgeJumpSettled(');
    expect(readFileSync(join(import.meta.dir, '../../../scripts/generated/quest-mortton.ts'), 'utf8')).toContain('MORTTON_TEMPLE_INTERRUPT_GRACE_TICKS');
    expect(readFileSync(join(import.meta.dir, '../../../scripts/generated/quest-routequest.ts'), 'utf8')).toContain('isMyrequeCutsceneLevel(');
    expect(readFileSync(join(import.meta.dir, '../../../scripts/generated/quest-routequest.ts'), 'utf8')).toContain('ROUTEQUEST_RUNG_POST_MOVE_DELAY_TICKS');
    expect(readFileSync(join(import.meta.dir, '../../../scripts/generated/quest-hauntedmine.ts'), 'utf8')).toContain('HAUNTEDMINE_BOSS_SUMMON_CUTSCENE_TICKS');
    expect(TRAIBORN_KEY_POST_ADD_DELAY_TICKS).toBe(3);
    expect(readFileSync(join(import.meta.dir, '../../../scripts/generated/quest-demon.ts'), 'utf8')).toContain('TRAIBORN_KEY_POST_ADD_DELAY_TICKS');
    expect(readFileSync(join(import.meta.dir, '../../../scripts/generated/quest-biohazard.ts'), 'utf8')).toContain("{ x: 2592, z: 3338, level: 0, tol: 0 }");
    expect(readFileSync(join(import.meta.dir, '../../../scripts/route/morytania-prep.ts'), 'utf8')).toContain('!s.sdk.getState()?.bank?.isOpen');
    expect(readFileSync(join(import.meta.dir, '../../../scripts/generated/quest-dig.ts'), 'utf8')).toContain('q.locAt(L.chest.x, L.chest.z)?.id === 2360');
    expect(readFileSync(join(import.meta.dir, '../../../scripts/generated/quest-hauntedmine.ts'), 'utf8')).toContain('await takeTreusRewardKey(');
    expect(readFileSync(join(import.meta.dir, '../src/quest/treus.ts'), 'utf8')).toContain('await opts.waitUntil(() => opts.dialogOpen(), 2);');
    expect(readFileSync(join(import.meta.dir, '../../../scripts/generated/quest-mortton.ts'), 'utf8')).toContain('interrupted(q.T(), moved || !q.near(wx, wz, 1) || p?.animId === 832)');
    expect(readFileSync(join(import.meta.dir, '../../../scripts/generated/quest-mortton.ts'), 'utf8')).not.toContain('l0 === 10 ? 6 : 60');
    expect(readFileSync(join(import.meta.dir, '../../../scripts/generated/quest-druidspirit.ts'), 'utf8')).toContain('/blessings of Saradomin/i');
    const heroSrc = readFileSync(join(import.meta.dir, '../../../scripts/generated/quest-hero.ts'), 'utf8');
    expect(heroSrc).toContain('GRIP_SUMMON_DELAY_TICKS = 7');
    expect(heroSrc).toContain('q.T() >= lureDelayUntil');
    expect(readFileSync(join(import.meta.dir, '../../../scripts/generated/quest-zanaris.ts'), 'utf8')).toContain('/world starts to shimmer/i');
    const demonSrc = readFileSync(join(import.meta.dir, '../../../scripts/generated/quest-demon.ts'), 'utf8');
    expect(demonSrc).toContain('/yes you are right\\. here you go/i');
    expect(demonSrc.match(/slot: q\.slot\(ITEM\.silverlight\)!/g)?.length).toBe(1);
    expect(ardyLeverCooldownTicks(0)).toBe(8);
    expect(ardyLeverCooldownTicks(1)).toBe(8);
    expect(ardyLeverCooldownTicks(3)).toBe(11);
    expect(readFileSync(join(import.meta.dir, '../src/gather/thieving.ts'), 'utf8')).toContain('!st()?.bank?.isOpen &&\n            !st()?.modalOpen &&\n            canFreeEatBeforePick(');
    const mmSrc = readFileSync(join(import.meta.dir, '../../../scripts/generated/quest-mm.ts'), 'utf8');
    expect(mmSrc).toContain('await q.waitUntil(() => level() === 1 || !q.near(2805, 2785, 1), 4);');
    expect(mmSrc).toContain('await q.waitUntil(() => stop() || inCell() || q.stats.died, 10);');
    expect(mmSrc).toContain('idleTicks >= (adj ? 5 : 2)');
    expect(mmSrc).toContain('await q.waitUntil(() => level() === to || (q.T() > sentAt && q.dialogOpen()), 12);');
    expect(readFileSync(join(import.meta.dir, '../../../scripts/generated/quest-biohazard.ts'), 'utf8')).toContain('z: ELENA_DOOR.z - 1, tol: 0');
    const legSrc = readFileSync(join(import.meta.dir, '../../../scripts/generated/quest-legends.ts'), 'utf8');
    expect(legSrc).toContain("useL(ITEM.bar, LOC.anvil), 8)");
    expect(legSrc).toContain('tick() - vSeenAt >= 2');
    expect(legSrc).toContain('summonMark: m5');
    expect(legSrc).toContain('if (!nezLocked && tick() - last >= every)');
    expect(legSrc).toContain("walkTo: { x: 2728, z: 3350 }");
    expect(legSrc).toContain("if (z() < 3350) await opUntil('guild gate'");
    expect(legSrc).toContain("return n ? talkTo(n) : undefined; }, 6, 6));");
    expect(readFileSync(join(import.meta.dir, '../src/combat/slayer-training.ts'), 'utf8')).toContain('await walk({ x: 2728, z: 3351, level: 0 }, 1);');
});

test('slashYanilleWeb slashes only (2569,3118), waits past p_delay(1) without resending, and retries on fail message', async () => {
    let curZ = 3117;
    let tick = 0;
    let web2569 = true;
    const msgs: Array<{ text: string; observationId: number }> = [];
    const slashed: Array<{ x: number; z: number }> = [];
    const walked: Array<{ x: number; z: number }> = [];
    let attempts = 0;
    const locs = () => [
        ...(web2569 ? [{ id: 733, x: 2569, z: 3118 }] : []),
        { id: 733, x: 2570, z: 3118 }, // adjacent unused web must never be slashed
    ];
    const q = {
        pos: () => ({ worldX: 2569, worldZ: curZ, level: 0 }),
        st: () => ({ gameMessages: msgs }),
        has: () => false,
        findLoc: (pred: (l: any) => boolean) => locs().find(pred),
        opLoc: async (l: any) => {
            slashed.push({ x: l.x, z: l.z });
            attempts++;
        },
        useOnLoc: async (_id: number, l: any) => { slashed.push({ x: l.x, z: l.z }); attempts++; },
        s: {
            direct: async (a: any) => {
                walked.push({ x: a.x, z: a.z });
                curZ = a.z;
            },
        },
        waitUntil: async (pred: () => boolean, max: number) => {
            for (let i = 1; i <= max; i++) {
                tick++;
                if (attempts === 1 && i === 1) msgs.push({ text: 'You fail to cut through it.', observationId: tick });
                if (attempts === 2 && i === 3) web2569 = false; // p_delay(1) -> loc_change on tick +3
                if (pred()) return true;
            }
            return false;
        },
        fail: async (m: string) => { throw new Error(m); },
    } as any;
    await slashYanilleWeb(q, 3121);
    expect(slashed).toEqual([{ x: 2569, z: 3118 }, { x: 2569, z: 3118 }]);
    expect(walked).toEqual([{ x: 2569, z: 3121 }]);
});

test('pullArdyLever never resends OpLoc while player.delayed is true', async () => {
    let curZ = 3311;
    let delayed = true;
    const ops: Array<{ tick: number; delayed: boolean }> = [];
    let tick = 0;
    const q = {
        pos: () => ({ worldX: 2561, worldZ: curZ, level: 0 }),
        st: () => ({ player: { delayed }, dialog: { isOpen: false } }),
        dialogOpen: () => false,
        guard: async () => {},
        findLoc: () => ({ id: 1814, x: 2561, z: 3311 }),
        opLoc: async () => {
            ops.push({ tick, delayed });
            delayed = true;
        },
        waitTicks: async () => {
            tick++;
            if (tick === 2) delayed = false;
            if (tick === 11) curZ = 3956; // teleport lands while delayed=true on t=10
        },
        s: { sdk: { sendClickDialog: async () => {} } },
        fail: async (m: string) => { throw new Error(m); },
    } as any;
    await pullArdyLever(q);
    expect(ops).toEqual([{ tick: 2, delayed: false }]);
});

test('cutWebOnce returns at the fail message, at the cleared web, and at the cap', async () => {
    const run = async (failAt: number, clearAt: number, old: number) => {
        let tick = 0, sends = 0;
        const msgs = Array.from({ length: old }, (_, i) => ({ text: 'You fail to cut through it.', observationId: i + 1 }));
        const q = {
            st: () => ({ gameMessages: msgs }),
            waitUntil: async (ok: () => boolean, max: number) => {
                for (let i = 0; i < max && !ok(); i++) {
                    tick++;
                    if (tick === failAt) msgs.push({ text: 'You fail to cut through it.', observationId: old + 1 });
                }
                return ok();
            },
        };
        await cutWebOnce(q as never, async () => { sends++; }, () => tick >= clearAt);
        return { tick, sends };
    };
    expect(await run(1, 99, 0)).toEqual({ tick: 1, sends: 1 });
    expect(await run(1, 99, 3)).toEqual({ tick: 1, sends: 1 });
    expect(await run(99, 2, 3)).toEqual({ tick: 2, sends: 1 });
    expect(await run(99, 99, 3)).toEqual({ tick: 6, sends: 1 });
});

// Run 51753172989 seed 7: the loot gate refused id 1619 at 3509,9834 three times, and the row went on with no ruby.
test('the rubies of the Myreque hellhound are the account\'s own once their tiles are named', () => {
    const hound = { id: 1575, index: 40, name: 'Skeleton Hellhound', x: 3508, z: 9835, tileX: 3507, tileZ: 9834, size: 2, hp: 0, maxHp: 55 };
    expect(hellhoundRubyTiles(hound)).toEqual([{ x: 3509, z: 9834 }, { x: 3509, z: 9833 }]);
    const cave = (npcs: any[], ground: any[]) => ({
        player: { name: 'me', worldX: 3506, worldZ: 9834, level: 0, combat: undefined }, nearbyPlayers: [], nearbyNpcs: npcs, groundItems: ground,
    });
    const rubies = hellhoundRubyTiles(hound).map(t => ({ id: 1619, ...t, reachable: true, distance: 3 }));
    const named = createOwnKillLootGuard({ ironman: true }), unnamed = createOwnKillLootGuard({ ironman: true });
    for (const g of [named, unnamed]) {
        g.observe(cave([hound], []), 700);
        g.noteAttacked(cave([hound], []), hound, 700);
    }
    for (const t of hellhoundRubyTiles(hound)) named.expectScriptSpawn!(t.x, t.z, 0, 700, 1619, 1);
    for (const g of [named, unnamed]) g.observe(cave([], rubies), 703);
    for (const r of rubies) {
        expect(named.canLoot(cave([], rubies), r, 703)).toBe(true);
        expect(unnamed.canLoot(cave([], rubies), r, 703)).toBe(false);
    }
    expect(readFileSync(join(import.meta.dir, '../../../scripts/generated/quest-routequest.ts'), 'utf8')).toContain('hellhoundRubyTiles(');
});

// Run 51795580461 seed 8: a ghast beside Curpile closed his chat box with each hit, and three talks of 120 ticks brought no page.
test('a talk that lost its box stops for a visible ghast in combat beside the account, and for no other', () => {
    const ghast = { id: 1053, index: 6555, name: 'Ghast', combatLevel: 30, inCombat: true, distance: 1 };
    const hidden = { ...ghast, index: 6566, combatLevel: 0 }, idle = { ...ghast, index: 6567, inCombat: false }, far = { ...ghast, index: 6568, distance: 8 };
    const curpile = { id: 1051, index: 6569, name: 'Curpile Fyod', combatLevel: 0, inCombat: false, distance: 1 };
    expect(strikingGhast([curpile, hidden, idle, far])).toBeUndefined();
    expect(strikingGhast([curpile, hidden, { ...ghast, index: 1, distance: 2 }, ghast, far])?.index).toBe(6555);
    const script = readFileSync(join(import.meta.dir, '../../../scripts/generated/quest-routequest.ts'), 'utf8');
    expect(script).toContain('if (i > 0) await killGhast(label);');
    expect(script).toContain('shut => shut > 2 && !!ghast()');
});

test('the wait for a chompy is declared once a bait round, and only for the life of the last toad', () => {
    const log: string[] = [];
    const wait = chompyBaitWait(ticks => { log.push(`declare ${ticks}`); return outcome => log.push(`end ${outcome}`); });
    // No toad placed yet: nothing to wait for.
    wait.wait(90);
    wait.placed(100); wait.placed(103); wait.placed(106);
    wait.wait(108); wait.wait(109); wait.wait(206);
    expect(log).toEqual([`declare ${CHOMPY_TOAD_LIFE_TICKS - 2}`]);
    // The toad of another player still stands here: no new wait, so the stall watch acts again.
    wait.wait(208); wait.wait(300);
    expect(log).toHaveLength(1);
    wait.end('bait gone');
    wait.wait(301);
    wait.placed(340);
    wait.wait(342);
    wait.end('done');
    wait.end('done');
    expect(log).toEqual([`declare ${CHOMPY_TOAD_LIFE_TICKS - 2}`, 'end bait gone', `declare ${CHOMPY_TOAD_LIFE_TICKS - 2}`, 'end done']);
});

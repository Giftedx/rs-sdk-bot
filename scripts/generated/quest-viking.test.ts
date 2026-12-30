import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import {
    VIKING_DRAUGEN_FIGHT_TICKS,
    VIKING_DRAUGEN_PHASE_TICKS,
    VIKING_DRAUGEN_SPAWNS,
    VIKING_LOCATE_STEPS,
    VIKING_RESERVED_FOOD,
    VIKING_SPOTS,
    shouldAttackDraugen,
    isKoscheiProtectForm,
    KOSCHEI_HONOUR_DEATH_ANIM,
    decideKoscheiAttack,
    vikingMeleePrayerOps,
    KOSCHEI_PROTECT_HP,
    KOSCHEI_PROTECT_HP_SLOW,
    koscheiProtectHp,
    koscheiEatBelow,
    lastHunted,
    trackedButterfly,
    openTileNear,
    vikingTrials,
    vikingChainBackFrom,
    VIKING_CHAIN_BACK,
    VIKING_CAMELOT_DEST,
    shouldVikingCamelotTele,
    SEER_HEAD_HOLES,
} from './quest-viking';
import { wildernessLevel } from '../../packages/core/src/prayer-guard';

describe('The Fremennik Trials quest script', () => {
    test('importing quest-viking does not execute top-level login outside main or QUEST_SESSION', () => {
        expect(typeof shouldAttackDraugen).toBe('function');
        const source = readFileSync('scripts/generated/quest-viking.ts', 'utf8');
        expect(source).toContain('if (import.meta.main || !!(globalThis as { QUEST_SESSION?: unknown }).QUEST_SESSION)');
    });

    test('meal acceptance supports live sweep food while keeping all edible quest ingredients reserved', () => {
        // The eater keeps the reserved count of an item, also of one that is a meal.
        expect(readFileSync('scripts/generated/quest-viking.ts', 'utf8')).toContain('food: [...mealIds()], reservedFood: VIKING_RESERVED_FOOD');
        for (const count of Object.values(VIKING_RESERVED_FOOD)) expect(count).toBeGreaterThan(0);
    });

    test('shouldAttackDraugen refreshes combat cleanly before the 6-tick prayer-offence grace expires', () => {
        expect(shouldAttackDraugen(7, 100, -1, -99, false)).toBe(true);
        expect(shouldAttackDraugen(7, 102, 7, 100, true)).toBe(false);
        expect(shouldAttackDraugen(7, 102, 7, 100, false)).toBe(true);
        expect(shouldAttackDraugen(7, 105, 7, 100, true)).toBe(true);
        expect(shouldAttackDraugen(8, 102, 7, 100, true)).toBe(true);
    });

    test('Draugen budgets separate search steps from multi-spawn 1,000-tick combat retries', () => {
        expect(VIKING_LOCATE_STEPS).toBeGreaterThanOrEqual(300);
        expect(VIKING_DRAUGEN_SPAWNS).toBeGreaterThanOrEqual(12);
        expect(VIKING_DRAUGEN_FIGHT_TICKS).toBeGreaterThan(1000);
        expect(VIKING_DRAUGEN_PHASE_TICKS).toBeLessThan(24000);
        const source = readFileSync('scripts/generated/quest-viking.ts', 'utf8');
        expect(source).toContain('await q.attack(cur);');
        expect(source).not.toContain('q.s.bot.attack');
            expect(source).toContain("if (!up()) await q.walk('to arena ladder', [{ x: 2671, z: 10098, tol: 3 }]);");
    });

    test('a planned stop waits for the end of the fight with Koschei', () => {
        // The arena has no way out in a fight, and a login after it has few hitpoints and no food.
        const source = readFileSync('scripts/generated/quest-viking.ts', 'utf8');
        const order = ["await op('warrior ladder', LOC.warriorLadder", 'trial = await q.holdStop({ calm: true })', 'q.planLowHp(true);', 'koscheiFlick.tick(', 'trial.release()', "q.milestone('koschei')"].map(part => source.indexOf(part));
        expect(order).toEqual(order.toSorted((a, b) => a - b));
        expect(order[0]).toBeGreaterThan(0);
    });

    test('every NPC and loc anchor in quest-viking stays strictly outside the Wilderness', () => {
        expect(VIKING_SPOTS.length).toBeGreaterThan(10);
        for (const spot of VIKING_SPOTS) {
            expect(wildernessLevel(spot.x, spot.z)).toBe(0);
        }
    });
});

test('the text of a head without its disk is told from the head that still has it', () => {
    const server = readFileSync('vendor/rs-sdk/server/content/scripts/quests/quest_viking/scripts/viking_peer.rs2', 'utf8');
    const block = (head: string) => server.split(`[oploc1,${head}]`)[1]!.split('[oploc')[0]!;
    for (const [re, head, disk] of [[SEER_HEAD_HOLES.unicorn, 'viking_unimountedhead', 1], [SEER_HEAD_HOLES.bull, 'viking_bullmountedhead', 2]] as const) {
        const lines = block(head).split(/\r?\n/);
        expect(lines.filter(l => re.test(l))).toHaveLength(1);
        expect(lines[lines.findIndex(l => re.test(l)) - 1]).toContain(`viking_seerdoor_reddisk_${disk}) = ^true`);
    }
});

test('the Locate tests the last NPC that the server scans, not the butterfly', () => {
    const at = { x: 2646, z: 3661 };
    // Zones go from east to west, and in a column from north to south (ScriptIterators.ts): the guard at 2634,3651 is last.
    const guards = [{ x: 2650, z: 3652 }, { x: 2634, z: 3667 }, { x: 2634, z: 3651 }, { x: 2640, z: 3651 }];
    expect(lastHunted(at, guards)).toEqual([{ x: 2634, z: 3651 }]);
    // An NPC 16 tiles away is not scanned, and two in one zone can come in either order.
    expect(lastHunted(at, [...guards.slice(0, 2), { x: 2630, z: 3651 }, { x: 2632, z: 3664 }])).toEqual([{ x: 2634, z: 3667 }, { x: 2632, z: 3664 }]);
    expect(lastHunted(at, [])).toEqual([]);
    const server = readFileSync('vendor/rs-sdk/server/content/scripts/quests/quest_viking/scripts/viking_sigil.rs2', 'utf8').split('[proc,draugen_locate]')[1]!;
    expect(server.indexOf('npc_huntall(coord, 15, 0)')).toBeLessThan(server.indexOf('distance(coord, npc_coord) < 4'));
});

test('the tracked butterfly is the one on the side that the talisman points to', () => {
    const at = { x: 2665, z: 3587 };
    expect(trackedButterfly(at, [1, -1], [{ x: 2664, z: 3588 }, { x: 2674, z: 3580 }, { x: 2670, z: 3584 }])).toEqual({ x: 2670, z: 3584 });
    expect(trackedButterfly(at, [1, 0], [{ x: 2670, z: 3587 }])).toEqual({ x: 2670, z: 3587 });
    expect(trackedButterfly(at, [1, -1], [{ x: 2664, z: 3588 }])).toBeUndefined();
});

test('the hunt walks to an open tile by its goal, not to a tree', () => {
    const goal = { x: 2676, z: 3581 }, from = { x: 2665, z: 3587 };
    expect(openTileNear(goal, from, 3, () => true)).toEqual(goal);
    expect(openTileNear(goal, from, 3, t => t.x !== 2676)).toEqual({ x: 2675, z: 3582 });
    expect(openTileNear(goal, from, 3, () => false)).toBeUndefined();
});

// Lines of viking_journal.rs2, joined as readQuestJournalStage joins the journal components.
test('the journal before the Draugen gives each trial and the merchant chain step', () => {
    const brundt = '@str@I spoke to Brundt the Fremennik chieftan, and he told me|';
    expect(vikingTrials('@dbl@I can start this quest by speaking to @dre@Chieftain Brundt@dbl@')).toBeUndefined();
    // The start block after Manni's and Sigli's talks: the maze is open.
    expect(vikingTrials([brundt, '@dbl@I don\'t have any votes yet|',
        '@dbl@The @dre@Navigator@dbl@ will vote for me if I can pass his trial|',
        '@dbl@The @dre@Hunter@dbl@ will vote for me if I can pass his trial.|',
        '@dbl@The @dre@Reveller@dbl@ will vote for me if I can pass his trial|'].join(' ')))
        .toEqual({ swensen: 1, reveller: 1, sigli: 1, thorvald: 0, olaf: 0, sigmund: 0 });
    // The chain after Thora (sigmund_spoke_thora 13): Askeladden is next.
    const chain = (line: string) => vikingTrials([brundt, '@dbl@I have @dre@one@dbl@ vote so far|',
        '@str@I now have the Navigator\'s vote at the council.|',
        '@dbl@The @dre@Merchant@dbl@ will vote for me if I can pass his trial.|', line,
        '@dbl@The @dre@Warrior@dbl@ will vote for me if I can pass his trial|',
        '@dbl@The @dre@Bard@dbl@ will vote for me if I can pass his trial|'].join(' '));
    expect(chain('|@dbl@All @dre@Askeladden@dbl@ wants is @dre@some money@dbl@!||')).toEqual({ swensen: 2, reveller: 0, sigli: 0, thorvald: 1, olaf: 1, sigmund: 13 });
    expect(chain('@dbl@The @dre@bard@dbl@ is looking for some @dre@new boots@dbl@...||')!.sigmund).toBe(3);
    expect(chain('|')!.sigmund).toBe(1);
    expect(vikingTrials([brundt, '@str@I now have the Merchant\'s vote at the council.|'].join(' '))!.sigmund).toBe(15);
});

test('the swaps back start at the newest chain item held', () => {
    const holding = (...ids: number[]) => (id: number) => ids.includes(id);
    expect(vikingChainBackFrom(holding())).toBe(0);
    // The promissory note from Askeladden: Thora's swap (index 0) is next.
    expect(vikingChainBackFrom(holding(3709))).toBe(0);
    // The fish map: the fisherman's swap is next, and it gives the fish.
    expect(vikingChainBackFrom(holding(3704))).toBe(5);
    expect(VIKING_CHAIN_BACK[6]).toBe(3703);
    expect(vikingChainBackFrom(holding(3698))).toBe(VIKING_CHAIN_BACK.length - 1);
});

test('Koschei prayer flick covers Forms 1-3 only, releases on Form 4, and keeps <=4 toggles/tick with PFM on', () => {
    expect(isKoscheiProtectForm(1290)).toBe(true);
    expect(isKoscheiProtectForm(1291)).toBe(true);
    expect(isKoscheiProtectForm(1292)).toBe(true);
    expect(isKoscheiProtectForm(1293)).toBe(false);
    expect(vikingMeleePrayerOps({ protectOn: false, activeOffence: [], offence: [10, 11], points: 40, needFlick: true }))
        .toEqual({ toggles: [14], flicked: false });
    expect(vikingMeleePrayerOps({ protectOn: true, activeOffence: [], offence: [10, 11], points: 40, needFlick: true }))
        .toEqual({ toggles: [14, 14, 10, 11], flicked: true });
    expect(vikingMeleePrayerOps({ protectOn: true, activeOffence: [10, 11], offence: [10, 11], points: 40, needFlick: true }))
        .toEqual({ toggles: [10, 11, 14, 14], flicked: true });
    expect(vikingMeleePrayerOps({ protectOn: true, activeOffence: [10, 11], offence: [10, 11], points: 4, needFlick: false }))
        .toEqual({ toggles: [10, 11], flicked: false });
    expect(vikingMeleePrayerOps({ protectOn: true, activeOffence: [], offence: [10, 11], points: 0, needFlick: true }))
        .toEqual({ toggles: [], flicked: false });
});

test('Koschei forms 1 to 3 above the Hitpoints floor take the offence prayers without Protect from Melee', () => {
    const off = { protect: false, offence: [10, 11], points: 40 };
    // Protect from Melee, held by the prayer guard, goes off as the offence prayers go on.
    expect(vikingMeleePrayerOps({ ...off, protectOn: true, activeOffence: [], needFlick: true })).toEqual({ toggles: [14, 10, 11], flicked: false });
    // The flick takes every prayer off and on again in one tick, within the 5 user events of a tick.
    expect(vikingMeleePrayerOps({ ...off, protectOn: false, activeOffence: [10, 11], needFlick: true })).toEqual({ toggles: [10, 11, 10, 11], flicked: true });
    expect(vikingMeleePrayerOps({ ...off, protectOn: false, activeOffence: [10, 11], needFlick: false })).toEqual({ toggles: [], flicked: false });
    expect(vikingMeleePrayerOps({ ...off, points: 4, protectOn: true, activeOffence: [10, 11], needFlick: false })).toEqual({ toggles: [14, 10, 11], flicked: false });
    // At the floor the protected flick takes over: Protect from Melee first.
    expect(vikingMeleePrayerOps({ ...off, protect: true, protectOn: false, activeOffence: [10, 11], needFlick: true })).toEqual({ toggles: [14], flicked: false });
    // Form 3 (strength 60, no bonus) hits at most 7.
    expect(KOSCHEI_PROTECT_HP).toBeGreaterThan(3 * 7);
    expect(KOSCHEI_PROTECT_HP_SLOW).toBeGreaterThanOrEqual(5 * 7);
    expect([koscheiProtectHp(99, 99), koscheiProtectHp(7, 99), koscheiProtectHp(99, 60)]).toEqual([KOSCHEI_PROTECT_HP, KOSCHEI_PROTECT_HP_SLOW, KOSCHEI_PROTECT_HP_SLOW]);
    expect(koscheiEatBelow(47)).toBe(KOSCHEI_PROTECT_HP_SLOW + 10);
    // Few points left: Protect from Melee cannot hold the floor. The offence prayers stop with points to spare for it.
    expect(koscheiEatBelow(20, KOSCHEI_PROTECT_HP)).toBe(80);
    expect(vikingMeleePrayerOps({ ...off, points: 20, reserve: 20, protectOn: false, activeOffence: [10, 11], needFlick: true })).toEqual({ toggles: [10, 11], flicked: false });
    expect(vikingMeleePrayerOps({ ...off, protect: true, points: 20, reserve: 20, protectOn: false, activeOffence: [], needFlick: true })).toEqual({ toggles: [14], flicked: false });
    expect(koscheiEatBelow(99, koscheiProtectHp(99, 99))).toBe(KOSCHEI_PROTECT_HP + 10);
    expect(koscheiEatBelow(42)).toBe(80);
});

test('decideKoscheiAttack skips the 1-tick form-transition p_delay(0) and Form 4 death cutscene without losing ticks', () => {
    // Initial Form 1 spawn (lastId=0): attack immediately.
    expect(decideKoscheiAttack({ hp: 99, npcId: 1290, lastId: 0, tick: 100, lastHit: -99, toggled: false, blind: false, live: true }))
        .toBe('attack');
    // Form transitions 1->2, 2->3, 3->4 (viking_thorvald.rs2:238,258,268 p_delay(0)): skip the transition tick even if toggled.
    for (const [prev, next] of [[1290, 1291], [1291, 1292], [1292, 1293]] as const) {
        expect(decideKoscheiAttack({ hp: 99, npcId: next, lastId: prev, tick: 200, lastHit: 196, toggled: true, blind: false, live: false }))
            .toBe('transition');
        // Next tick after recording lastId=next & lastHit=tick-6: attacks immediately at earliest delayed=false tick.
        expect(decideKoscheiAttack({ hp: 99, npcId: next, lastId: next, tick: 201, lastHit: 194, toggled: false, blind: true, live: false }))
            .toBe('attack');
    }
    // Form 4 death cutscene (viking_thorvald.rs2:400-420): jumps to @viking_honour_death BEFORE ~damage_self, so hp
    // stays > 0 during p_delay(1) + anim(1331) + p_delay(3). Never resend into p_delay(1) or anim(1331).
    expect(decideKoscheiAttack({ hp: 0, npcId: 1293, lastId: 1293, tick: 300, lastHit: 294, toggled: false, blind: false, live: true, engaged: true }))
        .toBe('wait');
    expect(decideKoscheiAttack({ hp: 1, npcId: 1293, lastId: 1293, tick: 300, lastHit: 294, toggled: false, blind: false, live: true, animId: KOSCHEI_HONOUR_DEATH_ANIM, dialogOpen: true, engaged: true, lastCombatTick: 280 }))
        .toBe('wait');
    expect(decideKoscheiAttack({ hp: 1, npcId: 1293, lastId: 1293, tick: 300, lastHit: 294, toggled: false, blind: false, live: true, animId: -1, dialogOpen: false, engaged: true, lastCombatTick: 298 }))
        .toBe('wait');
    // Form 4 attacks immediately on first tick after transition (engaged=false), closes level-up modals, and recovers from >=8t stalls.
    expect(decideKoscheiAttack({ hp: 40, npcId: 1293, lastId: 1293, tick: 201, lastHit: 194, toggled: false, blind: false, live: true, animId: -1, dialogOpen: false, engaged: false, lastCombatTick: 200 }))
        .toBe('attack');
    expect(decideKoscheiAttack({ hp: 40, npcId: 1293, lastId: 1293, tick: 300, lastHit: 294, toggled: false, blind: false, live: true, animId: -1, dialogOpen: true, engaged: true, lastCombatTick: 298 }))
        .toBe('attack');
    expect(decideKoscheiAttack({ hp: 40, npcId: 1293, lastId: 1293, tick: 300, lastHit: 290, toggled: false, blind: false, live: true, animId: -1, dialogOpen: false, engaged: true, lastCombatTick: 290 }))
        .toBe('attack');
    // Normal mid-fight cadence on Forms 1-3: wait when engaged, attack on flick / 6t refresh / blind->live.
    expect(decideKoscheiAttack({ hp: 80, npcId: 1291, lastId: 1291, tick: 203, lastHit: 201, toggled: false, blind: false, live: true }))
        .toBe('wait');
    expect(decideKoscheiAttack({ hp: 80, npcId: 1291, lastId: 1291, tick: 203, lastHit: 201, toggled: true, blind: false, live: true }))
        .toBe('attack');
    expect(decideKoscheiAttack({ hp: 80, npcId: 1291, lastId: 1291, tick: 207, lastHit: 201, toggled: false, blind: false, live: true }))
        .toBe('attack');
    expect(decideKoscheiAttack({ hp: 80, npcId: 1291, lastId: 1291, tick: 203, lastHit: 201, toggled: false, blind: true, live: true }))
        .toBe('attack');
    const src = readFileSync('scripts/generated/quest-viking.ts', 'utf8');
    expect(src).toContain('decideKoscheiAttack(');
    expect(src).toContain('await q.waitUntil(lyre, 3);');
    expect(src).toContain('await q.waitUntil(() => x() < LOC.backstage.x, 2);');
    expect(src).toContain('const withdraw0 = msgs(/withdraw your lyre/i);');
    expect(src).toContain('shouldVikingCamelotTele(');
    expect(src).toContain("q.teleport('camelot teleport', 'magic:camelot_teleport'");
});

test('shouldVikingCamelotTele gates Camelot Teleport after Lalli cauldron on distance, keg, Magic 45, and runes', () => {
    expect(VIKING_CAMELOT_DEST).toEqual({ x: 2757, z: 3478 });
    // At Lalli's cauldron (2772,3623) -> 132 tiles from Poison Salesman (2737,3491): teleport!
    expect(shouldVikingCamelotTele({ pos: { worldX: 2772, worldZ: 3623 }, magicLevel: 45, laws: 1, airs: 5, hasKegLow: false })).toBe(true);
    // Already near Seers / Poison Salesman or already holds keg -> skip teleport.
    expect(shouldVikingCamelotTele({ pos: { worldX: 2750, worldZ: 3485 }, magicLevel: 99, laws: 1, airs: 5, hasKegLow: false })).toBe(false);
    expect(shouldVikingCamelotTele({ pos: { worldX: 2772, worldZ: 3623 }, magicLevel: 99, laws: 1, airs: 5, hasKegLow: true })).toBe(false);
    // Low Magic or missing runes -> fall back to walking.
    expect(shouldVikingCamelotTele({ pos: { worldX: 2772, worldZ: 3623 }, magicLevel: 44, laws: 1, airs: 5, hasKegLow: false })).toBe(false);
    expect(shouldVikingCamelotTele({ pos: { worldX: 2772, worldZ: 3623 }, magicLevel: 99, laws: 0, airs: 5, hasKegLow: false })).toBe(false);
    expect(shouldVikingCamelotTele({ pos: { worldX: 2772, worldZ: 3623 }, magicLevel: 99, laws: 1, airs: 4, hasKegLow: false })).toBe(false);
    expect(shouldVikingCamelotTele({ pos: undefined, magicLevel: 99, laws: 1, airs: 5, hasKegLow: false })).toBe(false);
    const src = readFileSync('scripts/generated/quest-viking.ts', 'utf8');
    expect(src).toContain("foresters: { re: /^bartender$/i, at: { x: 2690, z: 3493 } }");
    expect(src).toContain("if (vikingNeedsBeer(id => q.has(id)))");
    expect(src).toContain("await talk('foresters beer', 'foresters', [/beer please/i], got(ITEM.beer), 30);");
});

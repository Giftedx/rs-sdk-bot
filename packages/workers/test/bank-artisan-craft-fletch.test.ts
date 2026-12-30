import { expect, test } from 'bun:test';
import { RELOG_LOGOUT, RELOG_REOPEN, setRelogHook } from '../../core/src/bot';
import { componentId } from '../../core/src/logout';
import { BORROWED_FROM, loginWaitOf, markRelogEnded } from '../../core/src/relog-chain';
import { atGlassStop, EMPTY_SEAWEED_RELOGS, entranaBlowPlan, entranaOrbXp, ENTRANA_HOUSE_RANGE_LOC, ENTRANA_SHORE_SPAWNS, entranaCycleSeaweed, entranaEmptyShore, entranaSweepTarget, glassLevelUpStep, SEAWEED_RESPAWN_TICKS } from '../src/bank-artisan/crafting';
import {
    ENTRANA_SEAWEED_TOUR,
    entranaBatchTarget,
    entranaCanApproachLocDirect,
    entranaGlassNeedsNoTrip, entranaGlassOptions,
    entranaGlassProduct,
    entranaProductsToDrop,
    entranaRemainingBlowCount,
    entranaSeaweedTake,
    entranaStartBank,
    entranaTelegrabRunes,
    entranaTotalNeededUnits,
    entranaWalkBlowAction,
    inventoryRecipes,
    parseProductionCli,
    runEntranaGlass,
    runInventoryBank,
    runSpinBowstrings,
    shaftLogsNeeded,
    shouldBankFletchedLongbows,
    willowLogsForBankStrings,
} from '../src/bank-artisan';

test('six cut logs reach Fletching 10 before the Lumbridge trees respawn', () => {
    expect(shaftLogsNeeded(0, 980)).toBe(6);
    expect(shaftLogsNeeded(938, 980)).toBe(1);
    expect(shaftLogsNeeded(1125, 980)).toBe(0);
    expect(shaftLogsNeeded(375, 980, 125)).toBe(5);
});

test('willowLogsForBankStrings credits banked bow strings and existing unstrung bows exactly', () => {
    const target99 = 13_034_431;
    // 0 XP remaining -> 0 logs needed.
    expect(willowLogsForBankStrings(target99, target99, 348, 0)).toBe(0);
    // Already enough banked unstrung + bow strings to cover remaining XP.
    expect(willowLogsForBankStrings(target99 - 5_000, target99, 10, 5)).toBe(0);
    // 348 banked strings save exactly 348 willow logs vs cutting unstrung-only (12,528 -> 12,180 from 37,224 XP).
    const fxp40 = 37_224;
    const uncutOnly = willowLogsForBankStrings(fxp40, target99, 0, 0);
    const with348 = willowLogsForBankStrings(fxp40, target99, 348, 0);
    expect(uncutOnly - with348).toBe(348);
    // Mixed: 100 strings, 50 unstrung already banked -> 50 guaranteed string XP + 50 spare double-XP pairs + rest cut-only.
    expect(willowLogsForBankStrings(0, 50 * 1037.5 + 50 * 2075 + 10 * 1037.5, 100, 50)).toBe(60);
});

test('shouldBankFletchedLongbows stops banking once banked unstrung bows cover banked strings', () => {
    expect(shouldBankFletchedLongbows({ fletchBank: false, useBankStrings: true, bankRead: true, bankStrings: 346, bankUnstrung: 0 })).toBe(false);
    expect(shouldBankFletchedLongbows({ fletchBank: true, useBankStrings: false, bankRead: true, bankStrings: 346, bankUnstrung: 500 })).toBe(true);
    expect(shouldBankFletchedLongbows({ fletchBank: true, useBankStrings: true, bankRead: false, bankStrings: 0, bankUnstrung: 0 })).toBe(true);
    expect(shouldBankFletchedLongbows({ fletchBank: true, useBankStrings: true, bankRead: true, bankStrings: 346, bankUnstrung: 345 })).toBe(true);
    expect(shouldBankFletchedLongbows({ fletchBank: true, useBankStrings: true, bankRead: true, bankStrings: 346, bankUnstrung: 346 })).toBe(false);
    expect(shouldBankFletchedLongbows({ fletchBank: true, useBankStrings: true, bankRead: true, bankStrings: 346, bankUnstrung: 357 })).toBe(false);
    expect(shouldBankFletchedLongbows({ fletchBank: true, useBankStrings: true, bankRead: true, bankStrings: 0, bankUnstrung: 0 })).toBe(false);
});

test('glass takes the upstairs Gnome bank handoff but requires ground level for island stops', () => {
    const bank = { x: 2445, z: 3425, level: 1 };
    const upstairs = { worldX: 2445, worldZ: 3424, level: 1 };
    expect(atGlassStop(upstairs, bank, 2)).toBe(true);
    expect(atGlassStop({ ...upstairs, level: 0 }, bank, 2)).toBe(false);
    expect(atGlassStop(upstairs, bank, 0)).toBe(false);
    const pipe = { x: 2830, z: 3330 };
    const tile = { worldX: pipe.x, worldZ: pipe.z, level: 0 };
    expect(atGlassStop(tile, pipe, 0)).toBe(true);
    expect(atGlassStop({ ...tile, level: 1 }, pipe, 0)).toBe(false);
    expect(atGlassStop(undefined, pipe, 2)).toBe(false);
});

test('a level-up banner during glassblowing restarts the batch with no continue click', () => {
    const banner = { isOpen: true, pageId: 'p7', options: [{ text: 'Click here to continue' }] };
    // OPHELDU closes the banner (OpHeldUHandler -> clearPendingAction), so the fast path sends the restart at once.
    expect(glassLevelUpStep(banner, true, true, undefined)).toBe('restart');
    // The banner that the restart closed stays in the state for a tick: never click or close it (that would clear
    // the new batch's weak queue), and a later banner is a new page.
    expect(glassLevelUpStep(banner, true, true, 'p7')).toBe('stale');
    expect(glassLevelUpStep({ ...banner, pageId: 'p8' }, true, true, 'p7')).toBe('restart');
    // No fast restart, no page id or no level-up text: click continue as before.
    expect(glassLevelUpStep(banner, true, false, undefined)).toBe('click');
    expect(glassLevelUpStep({ ...banner, pageId: undefined }, true, true, undefined)).toBe('click');
    expect(glassLevelUpStep(banner, false, true, undefined)).toBe('click');
    expect(glassLevelUpStep({ isOpen: true, pageId: 'p9', options: [{ text: 'Vial' }, { text: 'Orb' }] }, false, true, undefined)).toBe('other');
    expect(glassLevelUpStep({ isOpen: false, options: [] }, true, true, undefined)).toBe('none');
    expect(glassLevelUpStep(null, true, true, undefined)).toBe('none');
});

test('the orb that has to stay is the last glass, and the lenses before it leave XP for it', () => {
    const plan = (held: number, remaining: number, needsOrb: boolean, level = 89) => {
        const p = entranaBlowPlan({ level, held, remaining, needsOrb });
        return [p.product.id, p.want];
    };
    expect(plan(18, 100, true)).toEqual([4542, 18]);
    expect(plan(18, 12, true)).toEqual([4542, 11]);
    expect(plan(7, 1, true)).toEqual([567, 1]);
    expect(plan(18, 12, false)).toEqual([4542, 12]);
    expect(plan(18, 12, true, 46)).toEqual([567, 12]);
    // A lens gives more XP than an orb. With 1 lens to the target the run would stop without its orb, so the orb comes first.
    const lens = entranaGlassProduct(89).blowXp;
    const near = (remaining: number, held: number, left: number): [number, number] => {
        const p = entranaBlowPlan({ level: 89, held, remaining, needsOrb: true, left });
        return [p.product.id, p.want];
    };
    expect(near(2, 7, lens)).toEqual([567, 1]);
    expect(near(2, 1, lens)).toEqual([567, 1]);
    expect(near(5, 7, 4 * lens)).toEqual([4542, 3]);
    expect(near(5, 7, 4 * lens + 1)).toEqual([4542, 4]);
    expect(near(5, 3, 4 * lens)).toEqual([4542, 3]);
    expect(entranaOrbXp(89, true)).toBe(62.5);
    expect(entranaOrbXp(89, false)).toBe(0);
    expect(entranaOrbXp(46, true)).toBe(0);
});

test('entranaGlassOptions and entranaGlassProduct validate bounds and select highest unlocked glass product', () => {
    expect(entranaGlassOptions({ MEMBERS: '1' })).toMatchObject({ maximum: 10, targetLevel: undefined, bucketCount: 10, members: true, returnPort: true });
    expect(entranaGlassOptions({ MEMBERS: '1', TARGET_LEVEL: '99', BUCKETS: '10' })).toMatchObject({ maximum: undefined, targetLevel: 99, bucketCount: 10 });
    // 13 buckets + 13 seaweed + pipe + coins fill the 28 inventory slots.
    expect(entranaGlassOptions({ MEMBERS: '1', BUCKETS: '13' })).toMatchObject({ bucketCount: 13 });
    expect(entranaGlassOptions({ MEMBERS: '1', MAX_MAKE: '0', KEEP_MOLTEN_GLASS: '6' })).toMatchObject({ maximum: 0, keepMoltenGlass: 6, keepOrb: false });
    expect(entranaGlassNeedsNoTrip({ targetReached: false, maximum: 0, keep: 6, held: 0 })).toBe(false);
    expect(entranaGlassNeedsNoTrip({ targetReached: false, maximum: 0, keep: 6, held: 6 })).toBe(true);
    expect(entranaGlassNeedsNoTrip({ targetReached: false, maximum: 1, keep: 0, held: 0 })).toBe(false);
    expect(entranaGlassNeedsNoTrip({ targetReached: true, maximum: undefined, keep: 1, held: 0 })).toBe(true);
    for (const bad of [{ MAX_MAKE: '0' }, { MAX_MAKE: '0', KEEP_MOLTEN_GLASS: '0' }, { TARGET_LEVEL: '1' }, { TARGET_LEVEL: '100' }, { BUCKETS: '0' }, { BUCKETS: '14' }, { BUCKETS: '15' }, { CAP: '0' }]) {
        expect(() => entranaGlassOptions(bad)).toThrow('invalid entrana glass');
    }
    expect(entranaGlassProduct(1)).toMatchObject({ id: 1919, menu: 'glass_crafting:com_15', totalXp: 937.5 });
    expect(entranaGlassProduct(33)).toMatchObject({ id: 229, menu: 'glass_crafting:shield', totalXp: 1375 });
    expect(entranaGlassProduct(46)).toMatchObject({ id: 567, menu: 'glass_crafting:com_11', totalXp: 1812.5 });
    expect(entranaGlassProduct(49)).toMatchObject({ id: 4542, menu: 'glass_crafting:com_27', totalXp: 1875 });
    expect(entranaGlassProduct(89, true).id).toBe(567);
    expect(ENTRANA_SEAWEED_TOUR.length).toBe(10);
    expect(entranaGlassOptions({ MEMBERS: '1' })).toMatchObject({ telegrab: false, waitRespawn: false, relogRespawn: false, keepOrb: false });
    expect(entranaGlassOptions({ MEMBERS: '1', SEAWEED_RELOG: '1' })).toMatchObject({ waitRespawn: false, relogRespawn: true, seaweedBatch: 10 });
    expect(entranaGlassOptions({ MEMBERS: '1', BUCKETS: '9', SEAWEED_BATCH: '18' })).toMatchObject({ bucketCount: 9, seaweedBatch: 18 });
    // The pipe, the buckets and the seaweed share 28 slots.
    expect(() => entranaGlassOptions({ MEMBERS: '1', BUCKETS: '10', SEAWEED_BATCH: '18' })).toThrow('invalid entrana glass options');
    expect(entranaGlassOptions({ MEMBERS: '1', TELEGRAB: '1', SEAWEED_WAIT: '1' })).toMatchObject({ telegrab: true, waitRespawn: true, keepOrb: false, keepMoltenGlass: false });
    expect(entranaGlassOptions({ MEMBERS: '1', TARGET_LEVEL: '99' })).toMatchObject({ keepOrb: true, keepMoltenGlass: true });
    expect(entranaGlassOptions({ MEMBERS: '1', TARGET_LEVEL: '46' })).toMatchObject({ keepOrb: true, keepMoltenGlass: true });
    expect(entranaGlassOptions({ MEMBERS: '1', TARGET_LEVEL: '45' })).toMatchObject({ keepOrb: false, keepMoltenGlass: false });
    expect(entranaGlassOptions({ MEMBERS: '1', TARGET_LEVEL: '99', KEEP_ORB: '0', KEEP_MOLTEN_GLASS: '0' })).toMatchObject({ keepOrb: false, keepMoltenGlass: 0 });
    expect(entranaGlassOptions({ MEMBERS: '1', MAX_MAKE: '1', KEEP_ORB: '1', KEEP_MOLTEN_GLASS: '1' })).toMatchObject({ keepOrb: true, keepMoltenGlass: 1 });
});

test('entranaBatchTarget and entranaRemainingBlowCount size the final cycle to keep 1 unblown Molten glass (1775)', () => {
    // s7 alignment (remXp=15,000): 9 smelts (+4,500) + 8 blows (+11,000) reaches 99 with 1 unblown molten glass left.
    expect(entranaBatchTarget({ remXp: 15_000, level: 98, bucketCount: 10, keepMoltenGlass: true, heldMoltenGlass: 0 })).toBe(9);
    expect(entranaRemainingBlowCount(15_000 - 9 * 500, 98)).toBe(8);
    // s8/s9 alignment (remXp=16,500): without keepMoltenGlass it smelts 9 and blows 9 (leaving 0); with keepMoltenGlass it smelts 10 and blows 9 (leaving 1).
    expect(entranaBatchTarget({ remXp: 16_500, level: 98, bucketCount: 10, keepMoltenGlass: false, heldMoltenGlass: 0 })).toBe(9);
    expect(entranaBatchTarget({ remXp: 16_500, level: 98, bucketCount: 10, keepMoltenGlass: true, heldMoltenGlass: 0 })).toBe(10);
    expect(entranaRemainingBlowCount(16_500 - 10 * 500, 98)).toBe(9);
    // Rare 7% boundary (remXp=17,500): totalNeed=11 > bucketCount=10 -> cycle N caps at 10, then post-99 top-up needs 1.
    expect(entranaTotalNeededUnits({ remXp: 17_500, level: 98, keepMoltenGlass: true, heldMoltenGlass: 0 })).toBe(11);
    expect(entranaBatchTarget({ remXp: 17_500, level: 98, bucketCount: 10, keepMoltenGlass: true, heldMoltenGlass: 0 })).toBe(10);
    expect(entranaBatchTarget({ remXp: 0, level: 99, bucketCount: 10, keepMoltenGlass: true, heldMoltenGlass: 0 })).toBe(1);
    // Desert Treasure takes 6 (KEEP_MOLTEN_GLASS=6).
    expect(entranaTotalNeededUnits({ remXp: 0, level: 99, keepMoltenGlass: 6, heldMoltenGlass: 1 })).toBe(5);
    expect(entranaGlassOptions({ MEMBERS: '1', KEEP_MOLTEN_GLASS: '6' })).toMatchObject({ keepMoltenGlass: 6 });
    expect(() => entranaGlassOptions({ MEMBERS: '1', KEEP_MOLTEN_GLASS: '14' })).toThrow('KEEP_MOLTEN_GLASS');
    expect(entranaBatchTarget({ remXp: 0, level: 99, bucketCount: 10, keepMoltenGlass: true, heldMoltenGlass: 1 })).toBe(0);
});

test('entranaStartBank picks Draynor en route to Port Sarim from Lumbridge Swamp and keeps Catherby from Catherby', () => {
    expect(entranaStartBank({ x: 3201, z: 3169, level: 0 })).toMatchObject({ x: 3092, z: 3243, level: 0 });
    expect(entranaStartBank({ x: 2808, z: 3441, level: 0 })).toMatchObject({ x: 2809, z: 3441, level: 0 });
    expect(entranaStartBank({ x: 3013, z: 3355, level: 0 })).toMatchObject({ x: 3013, z: 3355, level: 0 });
});

test('the two water seaweed spawns take Telekinetic Grab, and only with runes', () => {
    // 2803,3382 and 2804,3385 sit on water tiles with water on every side: no pickup or shore stand reaches them.
    for (const water of [{ x: 2803, z: 3382 }, { x: 2804, z: 3385 }]) {
        expect(entranaSeaweedTake({ ...water, reachable: false }, true)).toBe('telegrab');
        expect(entranaSeaweedTake({ ...water, reachable: false }, false)).toBe('skip');
    }
    expect(entranaSeaweedTake({ x: 2809, z: 3388, reachable: false }, true)).toBe('shore');
    expect(entranaSeaweedTake({ x: 2807, z: 3384, reachable: true }, true)).toBe('pickup');
    expect(entranaSeaweedTake({ x: 2807, z: 3384 }, false)).toBe('pickup');
});

test('entranaTelegrabRunes takes two casts a cycle plus one spare cycle, capped by the bank', () => {
    // 530 glass at 10 a cycle: 53 cycles + 1 spare = 108 casts.
    expect(entranaTelegrabRunes(530, 10, 33, 500)).toBe(108);
    expect(entranaTelegrabRunes(530, 10, 33, 24)).toBe(24);
    expect(entranaTelegrabRunes(530, 10, 32, 500)).toBe(0);
    expect(entranaTelegrabRunes(0, 10, 99, 500)).toBe(0);
    expect(entranaTelegrabRunes(5, 10, 99, 500)).toBe(4);
    // The laws that a later row holds stay in the bank.
    expect(entranaTelegrabRunes(299, 10, 66, 30, 6)).toBe(24);
    expect(entranaTelegrabRunes(299, 10, 66, 5, 6)).toBe(0);
    expect(entranaGlassOptions({ MEMBERS: '1', TELEGRAB: '1', WALK_RESERVE_COUNTS: 'lawrune:6' })).toMatchObject({ lawReserve: 6 });
    expect(entranaGlassOptions({ MEMBERS: '1', TELEGRAB: '1' })).toMatchObject({ lawReserve: 0 });
});

test('entranaProductsToDrop keeps one orb on final cycle and entranaCanApproachLocDirect gates on unobstructed rooms', () => {
    const inv = [
        { id: 1785, slot: 0 },
        { id: 567, slot: 1 },
        { id: 567, slot: 2 },
        { id: 229, slot: 3 },
        { id: 1925, slot: 4 },
    ];
    expect(entranaProductsToDrop(inv, false).map(i => i.slot)).toEqual([1, 2, 3]);
    expect(entranaProductsToDrop(inv, true).map(i => i.slot)).toEqual([2, 3]);

    // Range requires being inside the range house (past door 2822,3354); south tile 2822,3350 has a wall between it and 2822,3351.
    expect(entranaCanApproachLocDirect('range', { worldX: 2821, worldZ: 3353, level: 0 })).toBe(true);
    expect(entranaCanApproachLocDirect('range', { worldX: 2822, worldZ: 3350, level: 0 })).toBe(false);
    expect(entranaCanApproachLocDirect('range', { worldX: 2824, worldZ: 3354, level: 0 })).toBe(false);

    // Sandpit outdoor clearing south of the house.
    expect(entranaCanApproachLocDirect('sandpit', { worldX: 2819, worldZ: 3343, level: 0 })).toBe(true);
    expect(entranaCanApproachLocDirect('sandpit', { worldX: 2821, worldZ: 3352, level: 0 })).toBe(false);

    // Furnace open south mouth (walls at x=2829 and z=3353).
    expect(entranaCanApproachLocDirect('furnace', { worldX: 2832, worldZ: 3346, level: 0 })).toBe(true);
    expect(entranaCanApproachLocDirect('furnace', { worldX: 2828, worldZ: 3346, level: 0 })).toBe(false);
    expect(entranaCanApproachLocDirect('furnace', { worldX: 2832, worldZ: 3354, level: 0 })).toBe(false);
});

test('entranaWalkBlowAction re-arms glassblowing after MoveClick, level-ups, and stalls without sending while delayed', () => {
    const base = {
        delayed: false,
        moltenGlass: 10,
        targetReached: false,
        droppableCount: 0,
        afterMove: false,
        banner: 'none' as const,
        nowTick: 10,
        armedAtTick: 8,
        lastProgressTick: 9,
    };
    // Never sends any packet while delayed.
    expect(entranaWalkBlowAction({ ...base, delayed: true, afterMove: true })).toBe('wait');
    // Re-arms immediately after MoveClick (which clears weakqueue via clearPendingAction).
    expect(entranaWalkBlowAction({ ...base, afterMove: true })).toBe('arm');
    // Waits quietly while weakqueue is actively blowing orbs (no OpHeldU spam).
    expect(entranaWalkBlowAction(base)).toBe('wait');
    // Re-arms immediately on a Crafting level-up banner without clicking Continue.
    expect(entranaWalkBlowAction({ ...base, banner: 'restart' })).toBe('arm');
    // Safety recovery if weakqueue ever goes silent for >= 5 ticks.
    expect(entranaWalkBlowAction({ ...base, nowTick: 14, armedAtTick: 8, lastProgressTick: 9 })).toBe('arm');
    // Switches to dropping orbs once all molten glass is blown (or target level reached).
    expect(entranaWalkBlowAction({ ...base, moltenGlass: 0, droppableCount: 10 })).toBe('drop');
    expect(entranaWalkBlowAction({ ...base, moltenGlass: 1, targetReached: true, droppableCount: 9 })).toBe('drop');
    expect(entranaWalkBlowAction({ ...base, moltenGlass: 0, droppableCount: 0 })).toBe('wait');
});

/** Entrana with a pipe and one empty bucket in the pack and one seaweed on the shore. `login` gives the same island a new session. */
function entranaIsland() {
    let xp = 123_660;
    let pos = { worldX: 2822, worldZ: 3355, level: 0, lifeId: 1, respawnCount: 0, isDead: false };
    const counts: Record<number, number> = { 1785: 1, 1925: 1 };
    const inv = () => {
        const rows: { id: number; count: number; slot: number; name: string }[] = [];
        for (const [id, count] of Object.entries(counts)) {
            for (let k = 0; k < count; k++) rows.push({ id: +id, count: 1, slot: rows.length, name: String(id) });
        }
        return rows;
    };
    let glassWindowOpen = false;
    const groundItems = [{ id: 401, x: 2810, z: 3387, distance: 1 }];
    // The session that is logged in: the ticks and the tick listeners of a session end with it.
    let online = { tick: 0, listeners: new Set<() => void>() };
    const step = (n = 1) => { for (let i = 0; i < n; i++) { online.tick++; for (const cb of [...online.listeners]) cb(); } };
    const nearbyLocs = [
        { id: 2728, x: 2822, z: 3351, distance: 1, level: 0 },
        { ...ENTRANA_HOUSE_RANGE_LOC, distance: 1, level: 0 },
        { id: 2645, x: 2816, z: 3341, distance: 1, level: 0 },
        { id: 2781, x: 2833, z: 3351, distance: 1, level: 0 },
    ];
    const ticker = setInterval(() => step(), 5);
    const login = (): any => {
        const own = (online = { tick: 0, listeners: new Set<() => void>() });
        return {
            name: 'entrana-loop',
            tick: () => own.tick,
            ended: new Promise(() => {}),
            onTick: (cb: () => void) => { own.listeners.add(cb); return () => own.listeners.delete(cb); },
            direct: async (a: any) => {
                if (a?.type === 'walkTo') pos = { ...pos, worldX: a.x, worldZ: a.z };
                step();
                return { success: true };
            },
            sdk: {
                getState: () => ({
                    player: pos,
                    bank: { isOpen: false },
                    shop: { isOpen: false },
                    interface: { isOpen: glassWindowOpen },
                    dialog: { isOpen: false, options: [] },
                    groundItems: [...groundItems],
                    nearbyLocs,
                }),
                getNearbyLocs: () => nearbyLocs,
                getInventory: inv,
                getEquipment: () => [],
                getBankItems: () => [],
                getSkill: (name: string) => (name === 'Hitpoints' ? { level: 50, baseLevel: 50 } : { level: 52, baseLevel: 52 }),
                getSkillXp: () => xp,
                getDialog: () => ({ isOpen: false, options: [] }),
                sendCloseModal: async () => { glassWindowOpen = false; return { success: true }; },
                sendUseItemOnLoc: async (slot: number, x: number, z: number, locId: number) => {
                    const item = inv().find(i => i.slot === slot)!;
                    if (locId === 2728 && item.id === 401) { counts[401]!--; counts[1781] = (counts[1781] ?? 0) + 1; }
                    else if (locId === 2645 && item.id === 1925) { counts[1925]!--; counts[1783] = (counts[1783] ?? 0) + 1; }
                    else if (locId === 2781 && item.id === 1783) { counts[1783]!--; counts[1781]!--; counts[1925] = (counts[1925] ?? 0) + 1; counts[1775] = (counts[1775] ?? 0) + 1; xp += 500; }
                    else throw Error(`unexpected useItemOnLoc ${item.id} on ${locId} at ${x},${z}`);
                    step();
                    return { success: true };
                },
                sendUseItemOnItem: async () => { glassWindowOpen = true; step(); return { success: true }; },
                sendClickComponent: async (component: number) => {
                    glassWindowOpen = false;
                    // The fixture makes one glass for each click of a lens or an orb button.
                    const has = (...buttons: string[]) => buttons.some(b => component === componentId(`glass_crafting:${b}`));
                    const lens = has('com_27', 'com_26', 'com_25');
                    if (!lens && !has('com_11', 'com_10', 'com_9')) throw Error(`unexpected button ${component}`);
                    const product = lens ? 4542 : 567;
                    counts[1775]!--;
                    counts[product] = (counts[product] ?? 0) + 1;
                    xp += lens ? 1375 : 1312.5;
                    step(2);
                    return { success: true };
                },
            },
            bot: {
                pickupItem: async (g: any) => {
                    const idx = groundItems.indexOf(g);
                    if (idx >= 0) groundItems.splice(idx, 1);
                    counts[g.id] = (counts[g.id] ?? 0) + 1;
                    step();
                    return { success: true };
                },
                dropItem: async (item: { id: number }) => { counts[item.id]!--; step(); return { success: true }; },
                walkTo: async (x: number, z: number) => { pos = { ...pos, worldX: x, worldZ: z }; step(); return { success: true }; },
            },
        };
    };
    return { s: login(), login, counts, groundItems, ticker };
}

test('runEntranaGlass requires MEMBERS=1, exits immediately if at targetLevel, and executes full on-island cycle', async () => {
    const emptySession: any = {
        name: 'entrana-fixture',
        tick: () => 0,
        ended: new Promise(() => {}),
        onTick: () => () => {},
        sdk: { getState: () => ({ player: { lifeId: 1, worldX: 2822, worldZ: 3351, level: 0 }, bank: {}, shop: {}, interface: {}, groundItems: [], nearbyLocs: [] }), getInventory: () => [], getEquipment: () => [], getBankItems: () => [], getSkill: () => ({ level: 99, baseLevel: 99 }), getSkillXp: () => 13_034_431 },
    };
    await expect(runEntranaGlass(emptySession, entranaGlassOptions({}))).rejects.toThrow('MEMBERS=1 required');
    expect(await runEntranaGlass(emptySession, entranaGlassOptions({ MEMBERS: '1', TARGET_LEVEL: '99' }))).toMatchObject({ ok: true, made: 0, ticks: 0 });

    // Full 1-glass cycle already on Entrana with pipe + 1 empty bucket, finishing with returnPort=false.
    const { s, counts, groundItems, ticker } = entranaIsland();
    try {
        const res = await runEntranaGlass(s, entranaGlassOptions({ MEMBERS: '1', MAX_MAKE: '1', BUCKETS: '1', RETURN_MAINLAND: '0', CAP: '500' }));
        expect(res).toMatchObject({ ok: true, made: 1, smelted: 1, filled: 1, cooked: 1, gatheredSeaweed: 1, xpGain: 1875 });
        expect(counts[567] ?? 0).toBe(0);
        expect(counts[4542]).toBe(0);
        expect(counts[1925]).toBe(1);

        // KEEP_ORB=1 retains exactly one Unpowered orb (567) at completion (for Legends' Quest), dropping extras.
        groundItems.push({ id: 401, x: 2810, z: 3387, distance: 1 });
        counts[567] = 1; // extra orb already in pack -> should drop down to 1
        const resKeep = await runEntranaGlass(s, entranaGlassOptions({ MEMBERS: '1', MAX_MAKE: '1', BUCKETS: '1', RETURN_MAINLAND: '0', KEEP_ORB: '1', CAP: '500' }));
        expect(resKeep).toMatchObject({ ok: true, made: 1, smelted: 1, filled: 1, cooked: 1, gatheredSeaweed: 1, xpGain: 1875 });
        expect(counts[567]).toBe(1);
        expect(counts[1925]).toBe(1);

        // KEEP_MOLTEN_GLASS=1 with KEEP_ORB=1 smelts 2, blows 1, and exits holding 1 Unpowered orb (567) + 1 unblown Molten glass (1775).
        counts[1925] = 2;
        counts[567] = 0;
        counts[1775] = 0;
        groundItems.push({ id: 401, x: 2810, z: 3387, distance: 1 }, { id: 401, x: 2809, z: 3387, distance: 1 });
        const resKeepGlass = await runEntranaGlass(s, entranaGlassOptions({ MEMBERS: '1', MAX_MAKE: '1', BUCKETS: '2', RETURN_MAINLAND: '0', KEEP_ORB: '1', KEEP_MOLTEN_GLASS: '1', CAP: '500' }));
        expect(resKeepGlass).toMatchObject({ ok: true, made: 1, smelted: 2, filled: 2, cooked: 2, gatheredSeaweed: 2 });
        expect(counts[567]).toBe(1);
        expect(counts[1775]).toBe(1);
        expect(counts[1925]).toBe(2);
    } finally {
        clearInterval(ticker);
    }
});

test('entranaEmptyShore relogs for the respawn, goes on with the pack after two empty waits, and waits in game with no relog', () => {
    const base = { held: 8, want: 13, relog: true, emptyRelogs: 0, respawnIn: SEAWEED_RESPAWN_TICKS, waitInGame: false };
    expect(entranaEmptyShore(base)).toBe('relog');
    // Another player took the respawn: one more wait, then the pack goes on.
    expect(entranaEmptyShore({ ...base, emptyRelogs: EMPTY_SEAWEED_RELOGS - 1 })).toBe('relog');
    expect(entranaEmptyShore({ ...base, emptyRelogs: EMPTY_SEAWEED_RELOGS })).toBe('cook');
    expect(entranaEmptyShore({ ...base, held: 0, emptyRelogs: EMPTY_SEAWEED_RELOGS })).toBe('wait');
    // 9 ticks in game cost no more than the relog.
    expect(entranaEmptyShore({ ...base, respawnIn: 9 })).toBe('cook');
    // No relog (the setting is off, or the live gate is shut): 6 seaweed leave the shore, the last cycle waits for the rest.
    expect(entranaEmptyShore({ ...base, relog: false })).toBe('cook');
    expect(entranaEmptyShore({ ...base, relog: false, held: 5 })).toBe('wait');
    expect(entranaEmptyShore({ ...base, relog: false, waitInGame: true })).toBe('wait');
});

test('entranaCycleSeaweed takes a full batch, and whole sweeps of the shore when the last cycles hold all that is left', () => {
    expect(entranaCycleSeaweed(300, 18)).toBe(18);
    expect(entranaCycleSeaweed(48, 18)).toBe(16);
    expect(entranaCycleSeaweed(50, 18)).toBe(18);
    expect(entranaCycleSeaweed(17, 18)).toBe(17);
    expect(entranaCycleSeaweed(5, 18)).toBe(5);
    expect(entranaCycleSeaweed(0, 18)).toBe(0);
    expect(entranaCycleSeaweed(300, ENTRANA_SHORE_SPAWNS)).toBe(ENTRANA_SHORE_SPAWNS);
    expect(entranaCycleSeaweed(300, 5)).toBe(5);
    // A row of 300 seaweed plays as many cycles as with full batches, and 3 relogs fewer.
    let left = 300, cycles = 0, relogs = 0;
    while (left > 0) {
        const n = entranaCycleSeaweed(left, 18);
        left -= n;
        cycles++;
        relogs += Math.ceil(n / ENTRANA_SHORE_SPAWNS) - 1;
    }
    expect({ cycles, relogs }).toEqual({ cycles: Math.ceil(300 / 18), relogs: 2 * Math.ceil(300 / 18) - 3 });
});

test('entranaSweepTarget walks the shore from one end to the other and leaves the slow spawns when it needs fewer', () => {
    const land = ENTRANA_SEAWEED_TOUR.slice(0, ENTRANA_SHORE_SPAWNS);
    const sweep = (need: number, fromEast: boolean) => {
        const spots = [...land], out: string[] = [];
        for (let n = need; n > 0 && spots.length; n--) {
            const at = entranaSweepTarget(spots, n, fromEast)!;
            spots.splice(spots.indexOf(at), 1);
            out.push(`${at.x},${at.z}`);
        }
        return out;
    };
    const tour = land.map(t => `${t.x},${t.z}`);
    expect(sweep(8, true)).toEqual(tour);
    expect(sweep(18, false)).toEqual([...tour].reverse());
    // The five spawns that a player can stand on, from west to east, and the two of them at the east end.
    expect(sweep(5, false)).toEqual(['2804,3380', '2805,3381', '2807,3384', '2809,3385', '2810,3387']);
    expect(sweep(2, true)).toEqual(['2810,3387', '2809,3385']);
    expect(entranaSweepTarget([], 3, true)).toBeUndefined();
});

test('SEAWEED_BATCH above BUCKETS goes to the sandpit and the furnace once for each load', async () => {
    const { s, counts, groundItems, ticker } = entranaIsland();
    groundItems.push({ id: 401, x: 2809, z: 3385, distance: 1 }, { id: 401, x: 2807, z: 3384, distance: 1 });
    try {
        const o = entranaGlassOptions({ MEMBERS: '1', MAX_MAKE: '3', BUCKETS: '1', SEAWEED_BATCH: '3', RETURN_MAINLAND: '0', CAP: '900' });
        expect(await runEntranaGlass(s, o)).toMatchObject({ ok: true, made: 3, smelted: 3, filled: 3, cooked: 3, gatheredSeaweed: 3, cycles: 1 });
        expect(counts[1925]).toBe(1);
    } finally {
        clearInterval(ticker);
    }
});

test('SEAWEED_RELOG logs out for the respawn, goes on with the new session and counts the ticks of both', async () => {
    const island = entranaIsland();
    const { counts, groundItems, login, ticker } = island;
    counts[1925] = 2;
    const sessions = [island.s];
    const waits: number[] = [];
    // The world while nobody is logged in: what each wait leaves at the shore.
    const back = [[], [], [{ id: 401, x: 2810, z: 3387, distance: 1 }]];
    const clock = (tick: () => number) => {
        const t0 = tick();
        let run = 0;
        return { elapsed: () => tick() - t0 + run, dialTicks: 0, wait: async (n: number) => { run += n; waits.push(n); groundItems.push(...back[waits.length - 1]!); } };
    };
    const hook = (s: any) => {
        setRelogHook(s, RELOG_LOGOUT, async () => {});
        setRelogHook(s, RELOG_REOPEN, async () => {
            await loginWaitOf(s.name)?.();
            const next = login();
            sessions.push(next);
            hook(next);
            return next;
        });
    };
    hook(island.s);
    try {
        const o = entranaGlassOptions({ MEMBERS: '1', MAX_MAKE: '2', BUCKETS: '2', RETURN_MAINLAND: '0', SEAWEED_RELOG: '1', CAP: '900' });
        const res = await runEntranaGlass(island.s, o, undefined, { clock });
        // One seaweed picked, two waits with nothing back: cook it. The next visit starts empty and relogs once more.
        expect(res).toMatchObject({ ok: true, made: 2, gatheredSeaweed: 2, cycles: 2, relogs: 3 });
        expect(sessions).toHaveLength(4);
        const ticks = sessions.reduce((sum, s) => sum + s.tick(), 0);
        expect(Math.abs(res.ticks - ticks)).toBeLessThanOrEqual(2);
        expect(res).toMatchObject({ boardTicks: res.ticks + 18 });
        // Each wait ends after the respawn of the last pick, and never before a full respawn after an empty wait.
        expect(waits.every(n => n > 0 && n <= SEAWEED_RESPAWN_TICKS + 2)).toBe(true);
        expect(waits[1]).toBeGreaterThan(SEAWEED_RESPAWN_TICKS - 5);
    } finally {
        clearInterval(ticker);
    }
});

test('a pipe that another player takes first is waited for: logged out with SEAWEED_RELOG, in game without it', async () => {
    const pipe = { id: 1785, x: 2822, z: 3355, distance: 1 };
    const run = async (relog: '0' | '1', pipes: number) => {
        const { s, login, counts, groundItems, ticker } = entranaIsland();
        counts[1785] = 0;
        groundItems.push({ ...pipe });
        let left = pipes, waits = 0;
        const taken = (session: any) => {
            const own = session.bot.pickupItem;
            // Each pipe but the last goes to the other player in the tick of our click.
            session.bot.pickupItem = async (g: any) => {
                if (g.id !== 1785 || --left <= 0) return own(g);
                groundItems.splice(groundItems.indexOf(g), 1);
                if (relog === '0') setTimeout(() => groundItems.push({ ...pipe }), 40);
                return { success: false, reason: 'taken_by_other' };
            };
            setRelogHook(session, RELOG_LOGOUT, async () => {});
            setRelogHook(session, RELOG_REOPEN, async () => {
                await loginWaitOf(session.name)?.();
                return taken(login());
            });
            return session;
        };
        const clock = (tick: () => number) => ({ elapsed: tick, dialTicks: 0, wait: async () => { waits++; groundItems.push({ ...pipe }); } });
        try {
            const res = await runEntranaGlass(taken(s), entranaGlassOptions({ MEMBERS: '1', MAX_MAKE: '1', BUCKETS: '1', RETURN_MAINLAND: '0', SEAWEED_RELOG: relog, CAP: '900' }), undefined, { clock });
            return { res, waits };
        } finally {
            clearInterval(ticker);
        }
    };
    const away = await run('1', 2);
    expect(away.res).toMatchObject({ ok: true, made: 1, relogs: 1 });
    expect(away.waits).toBe(1);
    expect((await run('0', 2)).res).toMatchObject({ ok: true, made: 1, relogs: 0 });
    // Three pipes that went to another player end the run.
    expect((await run('1', 9)).res).toMatchObject({ ok: false, made: 0, relogs: 2, failure: 'Error: entrana glassblowingpipe pickup failed' });
});

test('SEAWEED_RELOG goes on in the same session after a refused logout, and a failed login ends the run', async () => {
    const run = async (hooks: (s: any, groundItems: any[]) => void) => {
        const { s, counts, groundItems, ticker } = entranaIsland();
        counts[1925] = 2;
        hooks(s, groundItems);
        const clock = (tick: () => number) => ({ elapsed: tick, dialTicks: 0, wait: async () => {} });
        try {
            return await runEntranaGlass(s, entranaGlassOptions({ MEMBERS: '1', MAX_MAKE: '2', BUCKETS: '2', RETURN_MAINLAND: '0', SEAWEED_RELOG: '1', CAP: '900' }), undefined, { clock });
        } finally {
            clearInterval(ticker);
        }
    };
    const refused = await run((s, groundItems) => {
        setRelogHook(s, RELOG_REOPEN, async () => { throw Error('not reached'); });
        setRelogHook(s, RELOG_LOGOUT, async () => {
            groundItems.push({ id: 401, x: 2809, z: 3385, distance: 1 });
            throw Error('relog logout: refused');
        });
    });
    expect(refused).toMatchObject({ ok: true, made: 2, relogs: 0 });
    // A row lends its session: the logout ends the session of the lender (plan-row-live.ts lendRelog).
    const failed = await run(s => {
        const lender: any = { name: s.name };
        s[BORROWED_FROM] = lender;
        setRelogHook(s, RELOG_LOGOUT, async () => { markRelogEnded(lender); });
        setRelogHook(s, RELOG_REOPEN, async () => { throw Error('the login failed'); });
    });
    expect(failed).toMatchObject({ ok: false, made: 0, relogs: 0 });
    expect(failed.failure).toContain('the login failed');
});

test('runInventoryBank allowEmpty=true succeeds with made=0 when bank inputs are absent', async () => {
    const recipe = inventoryRecipes().find(r => r.name === 'cut-bow:unstrung_willow_longbow')!;
    let tick = 0;
    let open = false;
    const s: any = {
        name: 'empty-willows',
        tick: () => tick,
        ended: new Promise(() => {}),
        bankObservation: () => (open ? { generation: 1, at: tick, items: [] } : null),
        sdk: {
            getState: () => ({ player: { lifeId: 1, worldX: 3092, worldZ: 3243, level: 0, respawnCount: 0, isDead: false }, bank: { isOpen: open, items: [] }, interface: { isOpen: false } }),
            getInventory: () => [{ id: 946, count: 1, slot: 0, name: 'Knife' }],
            getEquipment: () => [],
            getBankItems: () => [],
            getSkill: (name: string) => (name === 'Hitpoints' ? { level: 30 } : { level: 45, baseLevel: 45 }),
            getSkillXp: () => 62_000,
            getDialog: () => ({ isOpen: false, options: [] }),
            isBankOpen: () => open,
            sendCloseModal: async () => { open = false; return { success: true }; },
        },
        bot: {
            openBank: async () => { open = true; tick++; return { success: true }; },
            closeBank: async () => { open = false; tick++; return { success: true }; },
        },
    };
    const res = await runInventoryBank(s, recipe, { maximum: 500, cap: 200, partial: true, allowEmpty: true, members: true });
    expect(res).toMatchObject({ ok: true, made: 0, banked: 0 });
    expect(parseProductionCli(['bun', 'scripts/aio-skiller.ts', 'bot', 'cut-bow:unstrung_willow_longbow', 'ORDER_MODE=best-effort', 'ALLOW_EMPTY=1'])).toMatchObject({ partial: true, allowEmpty: true });
});

test('runInventoryBank deposits excess held non-stackable inputs before withdrawing partner inputs', async () => {
    const recipe = inventoryRecipes().find(r => r.name === 'bow-string:willow_longbow')!;
    let tick = 0;
    let open = false;
    let gen = 0;
    const inv: { id: number; count: number; slot: number; name: string }[] = Array.from({ length: 22 }, (_, slot) => ({
        id: 58,
        count: 1,
        slot,
        name: 'Willow longbow',
    }));
    const bank: { id: number; count: number; slot: number; name: string }[] = [
        { id: 58, count: 200, slot: 0, name: 'Willow longbow' },
        { id: 1777, count: 200, slot: 1, name: 'Bow string' },
    ];
    let xp = 1_000_000;
    const listeners = new Set<() => void>();
    const step = () => { tick++; for (const cb of [...listeners]) cb(); };
    const reindex = () => inv.forEach((it, idx) => { it.slot = idx; });
    const depositedExcess: Array<{ id: number; amount: number }> = [];
    const s: any = {
        name: 'excess-unstrung-bows',
        tick: () => tick,
        ended: new Promise(() => {}),
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        bankObservation: () => (open ? { generation: gen, at: tick, items: bank.map(b => ({ ...b })) } : null),
        direct: async (a: any) => {
            if (a.type === 'bankDeposit') {
                const row = inv.find(i => i.slot === a.slot);
                if (row) {
                    const take = a.amount === -1 ? inv.filter(i => i.id === row.id).length : Math.min(a.amount, inv.filter(i => i.id === row.id).length);
                    depositedExcess.push({ id: row.id, amount: take });
                    // Match RS Inventory.remove: delete from lowest slot upward without shifting surviving slot indices.
                    let left = take;
                    for (let i = 0; i < inv.length && left > 0; ) {
                        if (inv[i]!.id === row.id) { inv.splice(i, 1); left--; } else i++;
                    }
                    const b = bank.find(x => x.id === row.id);
                    if (b) b.count += take; else bank.push({ id: row.id, count: take, slot: bank.length, name: row.name });
                    gen++;
                }
            } else if (a.type === 'bankWithdraw') {
                const row = bank.find(b => b.slot === a.slot);
                if (row) {
                    const free = 28 - inv.length;
                    const take = Math.min(free, a.amount === -1 ? row.count : Math.min(a.amount, row.count));
                    row.count -= take;
                    const used = new Set(inv.map(x => x.slot));
                    let nextSlot = 0;
                    for (let k = 0; k < take; k++) {
                        while (used.has(nextSlot)) nextSlot++;
                        used.add(nextSlot);
                        inv.push({ id: row.id, count: 1, slot: nextSlot, name: row.name });
                    }
                    gen++;
                }
            } else if (a.type === 'useItemOnItem') {
                open = false;
                const bIdx = inv.findIndex(i => i.id === 58);
                const sIdx = inv.findIndex(i => i.id === 1777);
                if (bIdx >= 0 && sIdx >= 0) {
                    const hi = Math.max(bIdx, sIdx), lo = Math.min(bIdx, sIdx);
                    const outSlot = inv[bIdx]!.slot;
                    inv.splice(hi, 1);
                    inv.splice(lo, 1);
                    inv.push({ id: 847, count: 1, slot: outSlot, name: 'Willow longbow' });
                    xp += 1037.5;
                }
            } else if (a.type === 'closeModal' || a.type === 'walkTo') {
                open = false;
            }
            step();
            return { success: true };
        },
        sdk: {
            getState: () => ({
                player: { lifeId: 1, worldX: 3092, worldZ: 3243, level: 0, respawnCount: 0, isDead: false },
                inventory: inv,
                bank: { isOpen: open, items: bank, noteMode: false },
                interface: { isOpen: false },
                dialog: { isOpen: false, options: [] },
            }),
            getInventory: () => inv,
            getEquipment: () => [],
            getBankItems: () => bank,
            getSkill: (name: string) => (name === 'Hitpoints' ? { level: 99 } : { level: 92, baseLevel: 92 }),
            getSkillXp: () => xp,
            getDialog: () => ({ isOpen: false, options: [] }),
            isBankOpen: () => open,
            sendCloseModal: async () => { open = false; step(); return { success: true }; },
        },
        bot: {
            openBank: async () => { open = true; gen++; step(); return { success: true }; },
            closeBank: async () => { open = false; step(); return { success: true }; },
            depositItem: async (item: any, amount: number) => {
                const take = amount === -1 ? inv.filter(i => i.id === item.id).length : Math.min(amount, inv.filter(i => i.id === item.id).length);
                let left = take;
                for (let i = inv.length - 1; i >= 0 && left > 0; i--) {
                    if (inv[i]!.id === item.id) { inv.splice(i, 1); left--; }
                }
                reindex();
                gen++;
                step();
                return { success: true };
            },
        },
    };
    const res = await (async () => {
        const ticker = setInterval(() => step(), 2);
        try {
            return await runInventoryBank(s, recipe, { maximum: 14, cap: 120, partial: true, allowEmpty: true, members: true });
        } finally {
            clearInterval(ticker);
        }
    })();
    expect(res).toMatchObject({ ok: true, made: 14 });
    expect(depositedExcess.some(d => d.id === 58)).toBe(true);
});

test('runSpinBowstrings exits immediately with ok=true when PRODUCT_TARGET is already banked', async () => {
    let tick = 0;
    let open = false;
    let bankGen = 0;
    const bankRows = [{ id: 1777, count: 348, slot: 0, name: 'Bow string' }];
    const listeners = new Set<() => void>();
    const step = (n = 1) => { for (let i = 0; i < n; i++) { tick++; for (const cb of [...listeners]) cb(); } };
    const ticker = setInterval(() => step(), 5);
    const client = { selfSlot: 1, executeBotAction: () => ({ success: true }) };
    const s: any = {
        name: 'spin-target-met',
        tick: () => tick,
        client,
        ended: new Promise(() => {}),
        onTick: (cb: () => void) => { listeners.add(cb); return () => listeners.delete(cb); },
        bankObservation: () => (open ? { generation: bankGen, at: tick, items: bankRows } : null),
        direct: async () => ({ success: true }),
        close: async () => {},
        sdk: {
            config: { host: 'localhost' },
            getState: () => ({ player: { lifeId: 1, worldX: 2727, worldZ: 3492, level: 0, respawnCount: 0, isDead: false }, bank: { isOpen: open, items: bankRows }, interface: { isOpen: open }, dialog: { isOpen: false, options: [] }, inGame: true, nearbyLocs: [{ id: 2213, name: 'Bank booth', x: 2727, z: 3493, distance: 1, optionsWithIndex: [{ text: 'Use-quickly', opIndex: 1 }] }], nearbyNpcs: [] }),
            getNearbyLocs: () => [{ id: 2213, name: 'Bank booth', x: 2727, z: 3493, distance: 1, optionsWithIndex: [{ text: 'Use-quickly', opIndex: 1 }] }],
            findNearbyLoc: () => ({ id: 2213, name: 'Bank booth', x: 2727, z: 3493, distance: 1, optionsWithIndex: [{ text: 'Use-quickly', opIndex: 1 }] }),
            findNearbyNpc: () => null,
            getInventory: () => [],
            getEquipment: () => [],
            getBankItems: () => bankRows,
            getSkill: () => ({ level: 20, baseLevel: 20 }),
            getSkillXp: () => 4500,
            getStateAge: () => 0,
            getDialog: () => ({ isOpen: false, options: [] }),
            waitForCondition: async (fn: (st: any) => boolean) => { step(); if (!fn(s.sdk.getState())) throw Error('cond timeout'); return s.sdk.getState(); },
            sendInteractLoc: async () => { open = true; bankGen++; step(); return { success: true }; },
            sendCloseModal: async () => { open = false; step(); return { success: true }; },
        },
        bot: {
            openBank: async () => { open = true; bankGen++; step(); return { success: true }; },
            closeBank: async () => { open = false; step(); return { success: true }; },
            closeInterface: async () => { open = false; return { success: true }; },
        },
    };
    try {
        const res = await runSpinBowstrings('spin-target-met', ['1000', 'PICK_FLAX=1', 'PRODUCT_TARGET=348', 'RAW_RESERVE=0', 'DEPOSIT_CLUTTER=1'], {}, { session: s, ready: async () => true });
        expect(res).toMatchObject({ ok: true, made: 0, spunTotal: 0 });
    } finally {
        clearInterval(ticker);
    }
});

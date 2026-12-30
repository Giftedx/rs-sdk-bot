// Pirate's Treasure from preset quest_hunt (beside Redbeard Frank on the Port Sarim jetty; every skill 99; 10 bananas,
// white apron, spade, 200 coins, Varrock and Falador teleport runes from a helper). Reward: 2 QP, 450 coins, a gold
// ring and an emerald (quests/quest_hunt/scripts/dig.rs2:16-24).
// Varp %hunt: 0 -> 1 Redbeard ("I'm in search of treasure."), 2 the rum for the chest key, 3 the message read, then
// the dig in Falador park queues the completion.
// The Karamjan rum (431), chest key and message are tradeable=no (quest_hunt.obj), so the main account smuggles the
// rum: a teleport breaks it (skill_magic/scripts/spells/teleport.rs2:88-93), the customs officer takes it from the
// pack (areas/area_karamja/scripts/customs_officer.rs2:13,48-53), so it rides in Luthas's banana crate to Wydin's
// back room (banana_crate.rs2:50-68, luthas.rs2:12-27, food_store.rs2:20-37).
import { PROTECT, protectSessionPrayer } from '../../packages/core/src/prayer-guard';
import { openQuest, type PlanToken } from './quest-lib';
import { questFlags } from '../../packages/core/src/quest-status';
import { frankMenu, huntResumeStage, wydinFlour, wydinRoom } from '../../packages/workers/src/quest/sweep-plan';

const REDBEARD = { x: 3053, z: 3250 };
const WYDIN = { x: 3014, z: 3204 };
const WYDIN_DOOR = { id: 2069, x: 3012, z: 3204 };         // wydindoor, west wall of the back room
const GROCERY = { id: 2071, x: 3009, z: 3207 };            // grocerycrate in the back room
const SEAMEN = { x: 3028, z: 3218 };
const MUSA_DECK = { x: 2956, z: 3143 };                    // 1_46_49_12_7 (sailors.rs2:10)
const SARIM_DECK = { x: 3032, z: 3217 };                   // 1_47_50_24_17 (customs_officer.rs2:94)
const ZAMBO = { x: 2925, z: 3143 };
const LUTHAS = { x: 2939, z: 3154 };
const CRATE = { id: 2072, x: 2943, z: 3151 };              // bananacrate (maps/m45_49.jm2)
const CUSTOMS = { x: 2954, z: 3147 };
const INN_STAIRS = { x: 3227, z: 3393 };                   // woodenstairs 1725 (maps/m50_53.jm2)
const CHEST_DOOR = { x: 3222, z: 3395 };                   // loc_1533 on level 1, east wall of Hector's room
const CHEST = { id: 2079, x: 3218, z: 3396 };              // piratechest on level 1
const DIG = { x: 2999, z: 3383 };                          // 0_46_52_55_55 (general_use/scripts/spade.rs2:3)
const ITEM = { rum: 431, key: 432, message: 433, banana: 1963, apron: 1005, spade: 952 };

const q = await openQuest({ cap: 2500, lumbridgeOk: false, burst: true });
try {
    let questDone = false;
    const off = q.s.onTick(() => { if (q.msgCount(/quest complete/i) > 0) questDone = true; });
    const lvl0 = () => q.lvl() === 0;
    const worn = (id: number) => (q.st()?.equipment ?? []).some((e: any) => e.id === id);
    const wearApron = async (): Promise<void> => {
        if (worn(ITEM.apron)) return;
        await q.step('wear apron', () => {
            const sl = q.slot(ITEM.apron);
            return sl !== undefined ? q.s.direct({ type: 'useInventoryItem', slot: sl, optionIndex: 2, reason: 'SDK' }) : q.waitTicks(1);
        }, () => worn(ITEM.apron), 3, 3);
    };
    const disembark = async (label: string) => {
        for (let i = 0; i < 6 && !lvl0(); i++) {
            await q.guard(label);
            if (q.dialogOpen()) { await q.converse([], () => !q.dialogOpen(), 4, true, ['R']); continue; }
            const plank = q.findLoc(l => /^gangplank$/i.test(l.name));
            if (!plank) { await q.waitTicks(2); continue; }
            await q.opLoc(plank, q.opIndex(plank, /cross/i));
            await q.waitUntil(lvl0, 10);
        }
        if (!lvl0()) await q.fail(label);
    };
    const onDeck = (d: { x: number; z: number }) => () => q.lvl() === 1 && q.near(d.x, d.z, 8);

    // Wydin's back room: the apron worn (wydin_apron_required, food_store.rs2:1-14), the crate gives the rum
    // (food_store.rs2:29-37) right before p_delay(1) + banana prompt; break once rum is held.
    const room = () => {
        const p = q.pos();
        return p?.level === 0 ? wydinRoom(p.worldX, p.worldZ) : undefined;
    };
    const inBack = () => room() === 'storeroom';
    const leaveBack = async () => {
        if (inBack()) await q.step('out door', () => q.opLoc(q.locAt(WYDIN_DOOR.x, WYDIN_DOOR.z) ?? WYDIN_DOOR, 1), () => room() === 'shop', 8, 4);
    };
    const backRoomRum = async (strict: boolean): Promise<void> => {
        await wearApron();
        await q.walk('to back door', [{ x: WYDIN_DOOR.x, z: WYDIN_DOOR.z, tol: 0 }]);
        for (let i = 0; i < (strict ? 4 : 2) && !inBack(); i++) { await q.opLoc(q.locAt(WYDIN_DOOR.x, WYDIN_DOOR.z) ?? WYDIN_DOOR, 1); await q.waitUntil(inBack, 8); }
        if (!inBack()) { if (strict) await q.fail('back door'); return; }
        for (let i = 0; i < 3 && !q.has(ITEM.rum); i++) {
            await q.opLoc(q.locAt(GROCERY.x, GROCERY.z) ?? GROCERY, 1);
            await q.waitUntil(() => q.has(ITEM.rum) || q.dialogOpen(), 10);
            if (q.has(ITEM.rum)) break;
            if (q.dialogOpen()) await q.converse([/^no$/i], () => !q.dialogOpen(), 8);
        }
        if (q.has(ITEM.rum)) await q.waitTicks(1); // p_delay(1) after inv_add(rum) in food_store.rs2:37
        if (strict && !q.has(ITEM.rum)) await q.fail('grocery crate');
        await leaveBack();
        const flour = wydinFlour(process.env.QUEST_CHAIN_NEXT?.split(',')[0], q.s.sdk.getInventory(), q.s.bankView?.());
        if (flour && (await q.s.bot.openShop(/^wydin$/i)).success) {
            try {
                // One visit only. Murder Mystery checks actual stock again before leaving the bank.
                await q.s.bot.buyFromShop(/^pot of flour$/i, flour);
            } finally {
                await q.s.bot.closeShop();
            }
            console.log(`HUNT_FLOUR requested=${flour} held=${q.cnt(1933)}`);
        }
    };

    // opheld1 sets %hunt = 3 synchronously before @scroll_pirate_message (pirate_message.rs2:23-27).
    const readMessage = async (): Promise<void> => {
        await q.step('read message', () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(ITEM.message)!, optionIndex: 1, reason: 'SDK' }), () => q.sawText(/white knights/i) || (q.st()?.interface?.isOpen ?? false), 4, 3);
        if (q.st()?.interface?.isOpen) await q.s.direct({ type: 'closeModal', reason: 'SDK' });
    };
    const CLOSING = /ok thanks, i'll go and get it/i;
    let stage: 'start' | 'rum' | 'chest' | 'dig' = 'start';
    const dsStarted = questFlags((q.s as any).client)?.find(f => /^dragon slayer$/i.test(f.name))?.state === 'started';
    if (questFlags((q.s as any).client)?.find(f => /^pirate's treasure$/i.test(f.name))?.state === 'started') {
        if (q.has(ITEM.message)) stage = 'dig';
        else if (q.has(ITEM.key)) stage = 'chest';
        else {
            // With the rum in the pack Frank takes it here and asks the closing choice (redbeard_frank.rs2 [label,redbeard_hand_rum]).
            // A lost key or a read message ends at his menu, which is closed here.
            // Bench: extra:sweep-hunt-resume-rum, extra:sweep-hunt-resume-key, extra:sweep-hunt-resume-read.
            const menu = () => frankMenu(q.st()?.dialog?.options ?? []);
            await q.talk('redbeard resume', /^redbeard frank$/i, [CLOSING], () => q.has(ITEM.key) || menu() || q.sawText(/brought some rum|still have to finish/i), REDBEARD, 40, true);
            await q.converse([CLOSING], () => !q.dialogOpen() || menu(), 10);
            stage = huntResumeStage({ key: q.has(ITEM.key), message: q.has(ITEM.message) }, menu());
            if (menu()) await q.step('close menu', () => q.s.direct({ type: 'closeModal', reason: 'SDK' }), () => !q.dialogOpen(), 3, 3);
        }
        console.log(`NOTE pirate's treasure resumed at ${stage}: rum ${q.has(ITEM.rum)}, key ${q.has(ITEM.key)}, message ${q.has(ITEM.message)}`);
        q.milestone(1);
    }

    if (stage === 'start') {
        // 1. Redbeard Frank: "I'm in search of treasure." sets 1 (redbeard_frank.rs2:59-67).
        await q.talk('redbeard 1', /^redbeard frank$/i, [/in search of treasure/i], () => q.sawText(/no rum like karamja rum/i), REDBEARD, 40);
        q.milestone(1);
    }
    if (stage === 'rum' && !q.has(ITEM.rum)) {
        // Resume path: check whether rum was already shipped to Wydin's back room before sailing back to Karamja.
        await q.talk('wydin job', /^wydin$/i, [/can i get a job here/i, /no, it's a complete mess/i], () => q.sawText(/you're hired|something to do, won't it/i), WYDIN, 40);
        q.milestone('job');
        await backRoomRum(false);
    }
    if ((stage === 'start' || stage === 'rum') && !q.has(ITEM.rum)) {
        // 2. Sail straight from Redbeard to Musa Point (skip the Wydin detour until returning to Port Sarim).
        await q.walk('to seamen', [{ x: SEAMEN.x + 1, z: SEAMEN.z + 2, tol: 2 }]);
        const sailorPlan: readonly PlanToken[] = dsStarted ? ['R', 'R', 2472, 'R'] : ['R', 'R', 2461, 'R'];
        await q.talk('seaman', /^(seaman (lorris|thresnor)|captain tobias)$/i, [/^yes please/i], onDeck(MUSA_DECK), SEAMEN, 40, true, sailorPlan);
        await disembark('musa gangplank');
        q.milestone('karamja');

        await q.walk('to zambo', [{ x: ZAMBO.x + 1, z: ZAMBO.z, tol: 2 }]);
        for (let i = 0; i < 3 && !q.has(ITEM.rum); i++) {
            await q.guard('rum');
            const o = await q.s.bot.openShop(/^zambo$/i);
            if (!o.success) { console.log(`WARN openShop ${o.message}`); await q.waitTicks(2); continue; }
            const b = await q.s.bot.buyFromShop(/karamjan rum/i, 1);
            if (!b.success) console.log(`WARN buy rum ${b.message}`);
        }
        if (!q.has(ITEM.rum)) await q.fail('no rum');
        await q.s.direct({ type: 'closeModal', reason: 'SDK' });
        q.milestone('rum');

        // 3. Luthas's job, rum + 10 bananas in crate (banana_crate.rs2:45-51 deletes item immediately on oplocu with 0 p_delay).
        await q.talk('luthas job', /^luthas$/i, [/offer me employment/i], () => q.sawText(/i'll pay you 30 gold/i), LUTHAS, 40);
        const trees = () => (q.st()?.nearbyLocs ?? []).filter((l: any) => /^banana tree$/i.test(l.name) && !empty.has(`${l.x},${l.z}`)).sort((a: any, b: any) => a.distance - b.distance);
        const empty = new Set<string>();
        const karamjaProtect = protectSessionPrayer(q.s.sdk, PROTECT.melee);
        try {
            for (let i = 0; i < 60 && q.cnt(ITEM.banana) < 10; i++) {
                await q.guard('bananas');
                const t = trees()[0];
                if (!t) { if (empty.size) { empty.clear(); await q.waitTicks(20); } else await q.walk('to trees', [{ x: 2925, z: 3160, tol: 3 }]); continue; }
                const n = q.cnt(ITEM.banana);
                const emptyMsg0 = q.msgCount(/no bananas left/i);
                if ((q.st()?.inventory?.length ?? 0) >= 28) await q.fail(`bananas: pack full at ${n} of 10`);
                await q.opLoc(t, 1);
                const got = await q.waitUntil(() => q.cnt(ITEM.banana) > n || q.msgCount(/no bananas left/i) > emptyMsg0, 6);
                if (!got || q.cnt(ITEM.banana) <= n) empty.add(`${t.x},${t.z}`);
            }
        } finally {
            karamjaProtect.release();
        }
        if (q.cnt(ITEM.banana) < 10) await q.fail(`bananas: ${q.cnt(ITEM.banana)} of 10 from the plantation`);
        q.milestone('bananas');

        await q.walk('to crate', [{ x: CRATE.x - 1, z: CRATE.z, tol: 1 }]);
        const crateLoc = () => q.locAt(CRATE.x, CRATE.z) ?? CRATE;
        await q.step('rum in crate', () => q.useOnLoc(ITEM.rum, crateLoc()), () => !q.has(ITEM.rum), 8, 4);
        for (let i = 0; i < 30 && q.has(ITEM.banana); i++) {
            await q.guard('bananas');
            const n = q.cnt(ITEM.banana);
            await q.useOnLoc(ITEM.banana, crateLoc());
            await q.waitUntil(() => q.cnt(ITEM.banana) < n, 3);
        }
        if (q.has(ITEM.banana)) await q.fail('bananas left');

        // luthas.rs2:18-26 pays + sets %crate_rum = 2 before p_delay(3) and @multi4; walk away once p_delay finishes.
        const payMsg0 = q.msgCount(/luthas hands you 30 coins/i);
        await q.talk('luthas paid', /^luthas$/i, [/i'll be on my way/i], () => q.msgCount(/luthas hands you 30 coins/i) > payMsg0, LUTHAS, 40, true);
        q.milestone('shipped');

        // 4. Customs officer -> Port Sarim -> Wydin job (1 visit beside back door!) -> back room rum.
        await q.walk('to customs', [{ x: CUSTOMS.x - 1, z: CUSTOMS.z, tol: 2 }]);
        await q.talk('customs', /^customs officer$/i, [/journey on this ship/i, /search away/i, /^ok\.?$/i], onDeck(SARIM_DECK), CUSTOMS, 60, true);
        await disembark('sarim gangplank');
        q.milestone('sarim');

        if (stage === 'start') {
            await q.talk('wydin job', /^wydin$/i, [/can i get a job here/i, /no, it's a complete mess/i], () => q.sawText(/you're hired|something to do, won't it/i), WYDIN, 40);
            q.milestone('job');
        }
        await backRoomRum(true);
        q.milestone('rum back');
    }

    if (stage === 'start' || stage === 'rum') {
        // 5. Redbeard takes the rum and gives the chest key: 2 (redbeard_frank.rs2:41-48 sets varp + gives key before choice).
        // Trading with Wydin can leave the player west of the employee door. Approach the public exit from the aisle.
        await leaveBack();
        if (room() === 'shop') {
            // The corridor walker can open the employee door again. A local click stays on the shop side.
            await q.dash('Wydin aisle', 3013, 3209, 0, 8);
            await q.openDoor('Wydin north door', 3013, 3210);
            await q.dash('leave Wydin', 3013, 3211, 0, 6);
        }
        await q.talk('redbeard 2', /^redbeard frank$/i, [CLOSING], () => q.has(ITEM.key) && q.sawText(/with any luck his treasure/i), REDBEARD, 60, true);
        q.milestone(2);
    }

    if (stage !== 'dig') {
        // 6. Varrock teleport, Blue Moon Inn upstairs, Hector's chest -> read message (3).
        await q.teleport('varrock teleport', 'magic:varrock_teleport', 3212, 3424, { walkTo: { x: INN_STAIRS.x, z: INN_STAIRS.z + 2 } });
        if (!q.near(INN_STAIRS.x, INN_STAIRS.z + 2, 1)) await q.walk('to inn stairs', [{ x: INN_STAIRS.x, z: INN_STAIRS.z + 2, tol: 1 }]);
        await q.climb('inn stairs', () => q.findLoc(l => l.x === INN_STAIRS.x && l.z === INN_STAIRS.z), /climb-up|climb up/i, () => q.lvl() === 1);
        await q.openDoor('chest door', CHEST_DOOR.x, CHEST_DOOR.z);
        await q.step('key on chest', () => q.useOnLoc(ITEM.key, q.locAt(CHEST.x, CHEST.z) ?? CHEST), () => q.has(ITEM.message), 20, 3);
        await readMessage();
        q.milestone(3);
    }
    if (stage === 'dig' && q.has(ITEM.message)) await readMessage();

    // 7. Falador park dig: dig.rs2:7 checks npc_find(coord, falador_gardener, 10, 0), not inCombat; kill gardener if <= 10t of DIG.
    await q.teleport('falador teleport', 'magic:falador_teleport', 2965, 3378, { walkTo: DIG });
    if (!q.near(DIG.x, DIG.z, 0)) await q.walk('to park', [{ x: DIG.x, z: DIG.z, tol: 0 }]);
    const nearDig = (g: any) => Math.max(Math.abs(g.x - DIG.x), Math.abs(g.z - DIG.z)) <= 10;
    for (let i = 0; i < 12 && !questDone; i++) {
        await q.guard('dig');
        const g = q.npc(/^gardener$/i);
        if (g && nearDig(g)) {
            for (let k = 0; k < 12; k++) {
                await q.guard('dig');
                const gNow = q.npc(/^gardener$/i);
                if (!gNow || !nearDig(gNow)) break;
                if (!q.fighting(gNow)) await q.attackNpc(gNow);
                if (await q.waitUntil(() => { const m = q.npc(/^gardener$/i); return !m || !nearDig(m); }, 6)) break;
            }
            if (!q.near(DIG.x, DIG.z, 0)) await q.dash('back to x', DIG.x, DIG.z, 0);
        }
        await q.s.direct({ type: 'useInventoryItem', slot: q.slot(ITEM.spade)!, optionIndex: 1, reason: 'SDK' });
        await q.waitUntil(() => questDone, 10);
    }
    await q.converse([], () => !q.dialogOpen(), 10);
    q.milestone(100);
    off();
    await q.end(questDone, 'qp=2');
} catch (e) { await q.fail(String(e)); }

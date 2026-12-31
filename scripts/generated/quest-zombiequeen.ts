// Shilo Village from preset quest_zombiequeen (beside Mosol Rei, east of the Shilo gates; every skill 99; Jungle Potion
// done; spade, lit candle, rope, chisel, bronze wire, 3 bones and 14 sharks from a helper). Reward: 2 QP, 3,875
// Crafting XP before 25x (quests/quest_zombiequeen/scripts/quest_zombiequeen.rs2:1630-1635).
// Varps: %zombiequeen (116) 1 started, 4 dug, 5 lit, 6 roped, 7 in Ah Za Rhoon, 8 left it, 9 Bervirius' tomb, 10 bone
// door unlocked, 11 beads gate, 12 tomb door, 14 corpse, 15 complete (quest_zombiequeen.constant, quest.constant:62);
// %zq_map_mechanisms (117) bits: 2 dolmen notes, 4 door found, 5 and 6 scrolls read, 7-8 bones in the door, 9-11
// Nazastarool forms.
// Agility rolls here are stat_random(agility, 70-170, 250-253) on 256: at level 99 each still fails about 1 time in 100,
// so every obstacle is retried.
// Server truth: quests/quest_zombiequeen/scripts/*.rs2, areas/area_karamja/scripts/trufitus.rs2.
// A started quest goes on from its journal stage (SHILO_STAGE), the tile and the pack. ZQ_FROM=<SHILO_STAGE number> starts
// at a debug preset (packages/practice/src/presets-long.ts).
import { openQuest, type PlanToken } from './quest-lib';
import { enterShiloVillage } from '../../packages/workers/src/quest/legends-prep';
import { berviriusTombExited, canAttackNazastarool, NAZASTAROOL_SPAWN_DELAY_TICKS, pageCutWatch } from '../../packages/workers/src/quest/mm-helpers';
import { SHILO_STAGE, shiloPlace } from '../../packages/workers/src/quest/resume';
import { stoneInputLocked } from '../../packages/core/src/walk';
import { mealIds } from '../../packages/core/src/meals';

const ITEM = { belt: 625, spade: 952, candle: 33, rope: 954, chisel: 1755, wire: 1794, bones: 526, zbones: 610,
    shard: 604, key: 605, tattered: 607, crumpled: 608, pommel: 623, crystal: 611, notes: 624, ibeads: 618,
    dbeads: 616, corpse: 609 };
const LIGHTS = [33, 32, 594] as const;
const FOOD: number[] = [...mealIds()];
const MOSOL = { x: 2883, z: 2951 };
const TRUFITUS = { x: 2809, z: 3086 };
const MOUND = { x: 2921, z: 2999 };                     // ahzarhoon_entrance 2217 (maps/m45_46.jm2)
const RUBBLE_UP = { x: 2887, z: 9373 };                  // secretrubble 2220: z > 9344 -> 2888,9283 (:826-835)
const RUBBLE_DN = { x: 2886, z: 9283 };                  // secretrubble 2220: -> 2887,9374
const BOOK = { id: 2222, x: 2885, z: 9317 };             // secretrubblebook: the tattered scroll (:837-860)
const SACKS = { id: 2223, x: 2939, z: 9285 };            // zqsacks: the crumpled scroll (:882-892)
const GALLOWS = { id: 2224, x: 2934, z: 9325 };          // zqgallows: Zadimus' remains (:922-943)
const FALLS = { id: 2225, x: 2940, z: 9349 };            // zqwaterfallrocks: out to 2929,2947 (:977-1055)
const CLIMB = { id: 2231, x: 2794, z: 2979 };            // zqclimbingrocks: two forced moves of 2 tiles (:519-559)
const CAIRN = { id: 2234, x: 2762, z: 2990 };            // zqrocks: crawl to 2760,9389 (:613-649)
const DOLMEN = { id: 2235, x: 2766, z: 9364 };           // zqdolmen 2x2 (:1079-1143)
const HOLDS = { id: 2236, x: 2765, z: 9376 };            // zqhandholds: out to 2764,2976 (:1313-1332)
const SACRED = { x: 2796, z: 3088 };                     // bury zone 2794-2798, 3087-3090 (:951)
const TREES = { id: 2237, x: 2915, z: 3092 };            // zqquest_hidytree: reveals the doors (:135-146)

const g = globalThis as { QUEST_SCRIPT_ID?: string };
const prevScriptId = g.QUEST_SCRIPT_ID;
g.QUEST_SCRIPT_ID = 'quest-zombiequeen';
const q = await openQuest({ cap: 9000, eatAt: 45, food: FOOD, burst: true, inputLocked: stoneInputLocked });
try {
    const FROM = q.stageFrom('ZQ_FROM');
    let questDone = false;
    let fallsFellAt = -Infinity;
    const off = q.s.onTick(() => {
        if (q.msgCount(/quest complete|completed the shilo village/i) > 0) questDone = true;
        if (fallsFellAt >= 0 && q.T() - fallsFellAt > 305) {
            fallsFellAt = -Infinity;
            q.planLowHp(false);
        }
    });
    const x = () => q.pos()?.worldX ?? 0;
    const z = () => q.pos()?.worldZ ?? 0;
    // A game message of type 0 at or after tick t (the buffer is capped, so counts can stay flat).
    const msgSince = (re: RegExp, t: number) => (q.st()?.gameMessages ?? []).some((m: any) => m.type === 0 && m.tick >= t && re.test(m.text));
    const invOp = (id: number, re: RegExp) => {
        const it = q.inv().find((i: any) => i.id === id);
        const op = (it?.optionsWithIndex ?? []).find((o: any) => re.test(o.text))?.opIndex ?? 1;
        return q.s.direct({ type: 'useInventoryItem', slot: it?.slot ?? 0, optionIndex: op, reason: 'SDK' });
    };
    const wield = async (label: string, id: number) => {
        await q.step(label, () => invOp(id, /wield|wear/i), () => !q.has(id), 4, 3);
    };
    const loc = (l: { id: number; x: number; z: number }) => q.locAt(l.x, l.z) ?? q.findLoc((k: any) => k.id === l.id && Math.abs(k.x - l.x) <= 2 && Math.abs(k.z - l.z) <= 2) ?? l;
    // One dialog page per tick; pats in priority order (the first pattern that matches any option wins: Mosol's
    // menus offer "What can we do?" again beside the next step, mosol_rei.rs2:57).
    const answer = async (
        pats: RegExp[],
        ok: () => boolean,
        maxTicks: number,
        onChoice?: () => void,
        planState?: { plan: readonly PlanToken[]; used: boolean },
    ) => {
        if (!pats.length && !planState?.plan.length) return q.converse([], ok, maxTicks);
        const deadline = q.T() + maxTicks;
        while (q.T() < deadline && !q.stats.died) {
            if (ok()) return true;
            const d: any = q.s.sdk.getDialog();
            if (d?.isOpen && !d.isWaiting) {
                if (planState && !planState.used && planState.plan.length) {
                    planState.used = true;
                    if (planState.plan.some(t => typeof t === 'number')) onChoice?.();
                    if (await q.converse([], ok, 0, true, planState.plan)) return true;
                    continue;
                }
                if (!pats.length) {
                    return q.converse([], ok, Math.max(1, deadline - q.T()));
                }
                const opts: any[] = d.options ?? [];
                const isChoice = opts.some((o: any) => !/^\s*(click here to )?continue\s*$/i.test(o.text ?? ''));
                if (!isChoice) {
                    await q.converse([], () => ok() || !q.dialogOpen() || ((q.s.sdk.getDialog() as any)?.options ?? []).some((o: any) => !/^\s*(click here to )?continue\s*$/i.test(o.text ?? '')), Math.max(1, deadline - q.T()));
                    continue;
                }
                let opt: any;
                for (const re of pats) { opt = opts.find((o: any) => re.test(o.text)); if (opt) break; }
                if (!opt) console.log(`WARN no option match: ${opts.map((o: any) => o.text).join(' | ')}`);
                await q.s.sdk.sendClickDialog(opt ? opt.index : 0);
                if (opt) onChoice?.();
            }
            await q.waitTicks(1);
        }
        return ok();
    };
    // The Undead Ones (level 61) underground attack on sight, and a hit during a mesbox drops the click that resumes it.
    // It kills any within 5 tiles that has a target. A fight takes 40 to 90 ticks. A plan answers its first page in the next
    // tick, and the engine reads that input before the queue of the hit, so an action with a plan needs no fight first.
    // The gallows script waits p_delay(2) before its page: a hit in that wait runs at its end and closes the page unseen.
    const clearUndead = async (label: string) => {
        for (let k = 0; k < 6; k++) {
            const n = (q.st()?.nearbyNpcs ?? []).filter((m: any) => /^undead one$/i.test(m.name) && m.reachable !== false && m.distance <= 5 && (m.targetIndex ?? -1) >= 0).sort((a: any, b: any) => a.distance - b.distance)[0];
            if (!n) return;
            for (let j = 0; j < 8 && (q.st()?.nearbyNpcs ?? []).some((m: any) => m.index === n.index); j++) {
                await q.guard(label);
                await q.attack(n);
                await q.waitUntil(() => !(q.st()?.nearbyNpcs ?? []).some((m: any) => m.index === n.index), 6);
            }
        }
    };
    // Sends an action, then answers its dialog with pats until ok(); retried.
    const PAGE_CUTS_MAX = 4;
    const DELAYED_PAGE_ACT = new Set(['gallows']);
    const NO_UNDEAD_ACT = new Set(['sacks', 'ivory beads', 'dead beads', 'bone key', 'gate', 'rocks down', 'rocks up', 'gate out', 'exit', 'remains on dolmen']);
    const act = async (label: string, send: () => unknown, pats: RegExp[], ok: () => boolean, ticks = 25, tries = 5, onChoice?: () => void, started?: () => boolean, stepBack?: () => Promise<void>): Promise<void> => {
        for (let i = 0, cuts = 0; i < tries && !ok(); i++) {
            await q.guard(label);
            const plan = i === 0 ? q.planFor(label) : undefined;
            if (z() > 9000 && !NO_UNDEAD_ACT.has(label) && (!plan?.length || cuts >= PAGE_CUTS_MAX || DELAYED_PAGE_ACT.has(label))) await clearUndead(label);
            if (i > 0) q.stats.retries++;
            const watch = z() > 9000 ? pageCutWatch({ tick: () => q.T(), open: () => q.dialogOpen(), at: () => `${x()},${z()}` }) : undefined;
            let cut = false;
            const settled = () => ok() || (cut ||= !!watch?.());
            const planState = plan?.length ? { plan, used: false } : undefined;
            // A send that the engine refuses goes again 2 ticks later (quest-lib sendUntil): the candle sent on the dig's
            // last message tick waited the whole 15-tick try. An open dialog or started multi-delay script means the send
            // took effect and must not be resent into landing-hold.
            const sentAt = q.T();
            await q.sendUntil(send, (refused, left) => answer(pats, () => settled() || (refused() && !q.dialogOpen() && !started?.()), left(), onChoice, planState),
                () => settled() || q.dialogOpen() || !!started?.(), ticks);
            if (cut && !ok() && cuts++ < PAGE_CUTS_MAX) {
                console.log(`PAGE_CUT ${JSON.stringify({ label, cut: cuts, tick: q.T(), waited: q.T() - sentAt })}`);
                i--;
                continue;
            }
            if (!ok() && q.dialogOpen()) await answer(pats, ok, Math.max(1, ticks - (q.T() - sentAt)), onChoice, planState);
        }
        if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 8);
        if (!ok() && stepBack) {
            await stepBack();
            return act(label, send, pats, ok, ticks, tries, onChoice, started);
        }
        if (!ok()) await q.fail(label);
    };
    const drop = async (label: string, ids: number[]) => {
        const slots = q.inv().filter((e: any) => ids.includes(e.id));
        if (slots.length) {
            for (const it of slots) void q.s.direct({ type: 'dropItem', slot: it.slot, reason: 'SDK' });
            await q.waitUntil(() => !ids.some(id => q.has(id)), 4);
        }
        if (ids.some(id => q.has(id))) console.log(`WARN drop ${label}`);
    };
    const PFM = 14;
    const pfm = async (on: boolean) => {
        if (q.prayerGuardOn()) return;
        const pr: any = q.st()?.prayers;
        if (!!pr?.activePrayers?.[PFM] === on || (on && (pr?.prayerPoints ?? 0) <= 0)) return;
        await q.step(`pfm ${on}`, () => q.s.direct({ type: 'togglePrayer', prayerIndex: PFM, reason: 'SDK' }), () => !!(q.st() as any)?.prayers?.activePrayers?.[PFM] === on, 3, 3);
    };
    const topUp = async (hpTo: number) => {
        for (let i = 0; i < 8 && q.hp() < hpTo; i++) {
            const f = q.meal();
            if (!f) break;
            await q.s.direct({ type: 'useInventoryItem', slot: f.item.slot, optionIndex: f.opIndex, reason: 'SDK' });
            await q.waitTicks(3);
        }
    };
    const worn = (id: number) => (q.st()?.equipment ?? []).some((e: any) => e.id === id);
    const place = () => shiloPlace({ x: x(), z: z(), level: q.lvl() });
    // Cairn Isle, and the strip between the climbing rocks and the isle that the log bridge crosses.
    const onIsle = () => x() >= 2752 && x() <= 2772 && z() >= 2966 && z() <= 2992;
    const onStrip = () => x() >= 2773 && x() <= 2791 && z() >= 2976 && z() <= 2982;
    // Southbound from the waterfall or tomb, cross one stone at a time. A slip lands on the south bank.
    const stonesSouth = async () => {
        if (x() !== 2925 || z() > 2951) await q.walk('to stones s', [{ x: 2925, z: 2951, tol: 0 }]);
        for (let i = 0; i < 16 && z() > 2947; i++) {
            await q.guard('stones');
            if (x() !== 2925 || z() > 2951) {
                await q.walk('stones bank', [{ x: 2925, z: 2951, tol: 0 }]);
                continue;
            }
            const z0 = z(), nz = z0 - 1;
            const st = q.findLoc((l: any) => l.id >= 2333 && l.id <= 2335 && l.x === 2925 && l.z === nz);
            if (st) await q.opLoc(st, 1);
            else await q.s.direct({ type: 'walkTo', x: 2925, z: nz, running: false, reason: 'SDK' });
            await q.waitUntil(() => z() !== z0 && !q.pos()?.isMoving, 8);
            const ready = () => !stoneInputLocked(q.st() ?? {}, q.s.tick());
            if (!ready() && !await q.waitUntil(ready, 20)) await q.fail('stone landing');
        }
        if (z() > 2947) await q.fail('stones');
    };
    // The falls and the hillside doors lie east of the river, and Cairn Isle west of it.
    const crossRiver = async () => { if (x() >= 2909 && z() > 2947 && z() < 4000) await stonesSouth(); };
    // Cairn Isle: the climbing rocks from the east (2 columns, x 2794 and 2792), the log bridge west along z 2979
    // (a timer rolls Agility every 20 ticks on it, :561-608), the stacked rocks; "Yes Please" crawls to 2760,9389.
    // A fall (:563-605) drags the bot to the east bank near 2782,2971, on the far side of the climbing rocks, so a walk
    // to the bridge's far end has no route: false means it fell and is on that bank.
    const crossBridge = async (tx: number, tz: number, tol: number): Promise<boolean> => {
        const t0 = q.s.tick();
        for (let i = 0; i < 40 && !q.near(tx, tz, tol); i++) {
            await q.guard('cairn bridge');
            if (msgSince(/^you fall!/i, t0)) {
                await q.waitUntil(() => msgSince(/nearly drowned/i, t0), 30);
                await q.waitTicks(2);
                return false;
            }
            if (i % 5 === 0) await q.s.direct({ type: 'walkTo', x: tx, z: tz, running: true, reason: 'SDK' });
            await q.waitTicks(1);
        }
        if (!q.near(tx, tz, tol + 1)) await q.fail('cairn bridge');
        return true;
    };
    const toBervirius = async () => {
        if (place() === 'bervirius') return;
        for (let crossed = onIsle(), k = 0; !crossed; k++) {
            if (k >= 5) await q.fail('cairn bridge falls');
            if (!onStrip()) await q.walk('to cairn rocks', [{ x: CLIMB.x + 2, z: CLIMB.z, tol: 0 }]);
            for (let i = 0; i < 8 && x() > 2791; i++) {
                await q.guard('cairn climb');
                const t0 = q.s.tick();
                const lx = x() > 2794 ? 2794 : 2792;
                const r = q.findLoc((l: any) => l.id === CLIMB.id && l.x === lx && l.z === z()) ?? q.findLoc((l: any) => l.id === CLIMB.id && l.x === lx) ?? { id: CLIMB.id, x: lx, z: CLIMB.z };
                await q.opLoc(r, 1);
                // At 2793 the player is halfway up. Clicking the second rock during the
                // forced move can send the player straight back down from 2791.
                await q.waitUntil(() => x() === 2791 || msgSince(/fall and hurt/i, t0 + 1), 12);
            }
            if (x() > 2791) await q.fail('cairn climb');
            crossed = await crossBridge(2770, 2979, 1);
        }
        await q.walk('to stacked rocks', [{ x: 2762, z: 2989, tol: 1 }]);
        await act('crawl', () => q.opLoc(loc(CAIRN), 2), [/yes please/i], () => z() > 9000, 25, 6);
    };
    const exitBerviriusTomb = async () => {
        await q.walk('to holds', [{ x: HOLDS.x - 1, z: HOLDS.z, tol: 1 }]);
        for (let i = 0; i < 6 && z() > 9000; i++) {
            await q.guard('holds');
            await q.opLoc(loc(HOLDS), 1);
            await q.waitUntil(() => berviriusTombExited(q.pos()), 16);
        }
        if (z() > 9000) await q.fail('holds');
    };

    // Off Cairn Isle: the bridge east, then the climbing rocks from the west side jump 4 tiles east (:544-558).
    const fromCairn = async () => {
        if (!onIsle() && !onStrip()) return;
        if (onIsle()) await q.walk('cairn bridge back', [{ x: 2770, z: 2979, tol: 1 }]);
        if (!await crossBridge(2791, 2979, 0)) return;   // the bank is already east of the rocks
        for (let i = 0; i < 6 && x() < 2795; i++) {
            await q.guard('cairn climb back');
            if (x() !== 2791 || z() !== 2979) await q.walk('cairn rocks west', [{ x: 2791, z: 2979, tol: 0 }]);
            const r = q.findLoc((l: any) => l.id === CLIMB.id && l.x === 2792 && l.z === 2979) ?? { id: CLIMB.id, x: 2792, z: 2979 };
            await q.opLoc(r, 1);
            await q.waitUntil(() => x() >= 2795, 12);
        }
        if (x() < 2795) await q.fail('cairn climb back');
    };
    if (FROM < SHILO_STAGE.started) {
        // 1. Mosol Rei: "Why do I need to run?" > "Rashiliyia? Who is she?" > "What can we do?" > "I'll go to see the
        // Shaman." > "Yes, I'm sure..." gives the Wampum belt (mosol_rei.rs2:21-107).
        await q.walk('to mosol', [{ x: MOSOL.x + 1, z: MOSOL.z, tol: 3 }]);
        await act('mosol', () => { const n = q.npc(/^mosol rei$/i); return n ? q.talkTo(n) : q.waitTicks(1); },
            [/yes, i.m sure/i, /go to see the shaman/i, /what can we do/i, /rashiliyia\? who is she/i, /why do i need to run/i], () => q.has(ITEM.belt), 120, 3);
        q.milestone('belt');
        // 2. Trufitus: the belt on him > "Mosol Rei said something about a legend?" > "Why was it called Ah Za
        // Rhoon?" > "I am going to search for Ah Za Rhoon!" > "Yes, I will seriously look..." sets 1 and takes the
        // belt (trufitus.rs2:85-89, 500-543).
        await q.walk('to trufitus', [{ x: TRUFITUS.x + 1, z: TRUFITUS.z, tol: 3 }]);
        await act('trufitus', () => { const n = q.npc(/^trufitus$/i); return n ? q.useOnNpc(ITEM.belt, n) : q.waitTicks(1); },
            [/yes, i will seriously look/i, /going to search for ah za rhoon/i, /why was it called ah za rhoon/i, /mosol rei said something about a legend/i],
            () => !q.has(ITEM.belt), 120, 3);
        q.milestone(1);
    }
    // What the journal and the pack show of the cave. The gallows give the remains again to a player who owns no remains,
    // shard or key (:927-948).
    let tatteredRead = FROM >= SHILO_STAGE.dolmen || (FROM >= SHILO_STAGE.cave && (FROM - SHILO_STAGE.cave) % 2 === 1);
    let crumpledRead = FROM >= SHILO_STAGE.dolmen || FROM >= SHILO_STAGE.cave + 2;
    const needsBook = () => !tatteredRead && !q.has(ITEM.tattered);
    const needsSacks = () => !crumpledRead && !q.has(ITEM.crumpled);
    const needsRemains = () => FROM < SHILO_STAGE.tombOpen && ![ITEM.zbones, ITEM.shard, ITEM.key].some(id => q.has(id));
    const caveWork = () => needsBook() || needsSacks() || needsRemains();
    const readTattered = async () => {
        if (tatteredRead || !q.has(ITEM.tattered)) return;
        let yes = false;
        await act('read tattered', () => invOp(ITEM.tattered, /read/i), [/yes please/i], () => yes && !q.dialogOpen(), 5, 8, () => { yes = true; });
        await q.s.direct({ type: 'closeModal', reason: 'SDK' });
        tatteredRead = true;
    };
    const readCrumpled = async () => {
        if (crumpledRead || !q.has(ITEM.crumpled)) return;
        let yes = false;
        await act('read crumpled', () => invOp(ITEM.crumpled, /read/i), [/yes please/i], () => yes && !q.dialogOpen(), 5, 8, () => { yes = true; });
        await q.s.direct({ type: 'closeModal', reason: 'SDK' });
        crumpledRead = true;
    };
    if (place() !== 'ahzarhoon' && caveWork()) {
        // 3. The mound: Search sets 3; the spade digs it to the fissure (4); the lit candle into the fissure (5); the
        // rope on the fissure (6); Search > "Yes, I'll give it a go!" lowers the bot into Ah Za Rhoon (7; Agility
        // 32), 2898,9401 (quest_zombiequeen.rs2:329-483).
        // Route to the mound directly. A mandatory south-bank waypoint crosses away from the north approach.
        await q.walk('to mound', [{ x: MOUND.x, z: MOUND.z - 2, tol: 2 }]);
        const mound = () => q.findLoc((l: any) => l.id >= 2217 && l.id <= 2219 && Math.abs(l.x - MOUND.x) <= 1 && Math.abs(l.z - MOUND.z) <= 1) ?? { id: 2217, x: MOUND.x, z: MOUND.z };
        let t0 = q.s.tick();
        if (FROM < SHILO_STAGE.searchedMound) await act('search mound', () => q.opLoc(mound(), 2), [], () => q.sawText(/may need some tools/i) || msgSince(/start digging/i, t0), 10, 3);
        t0 = q.s.tick();
        if (FROM < SHILO_STAGE.dugMound) await act('dig', () => q.useOnLoc(ITEM.spade, mound()), [], () => msgSince(/might just be able to crawl/i, t0) || q.sawText(/already excavated/i), 15, 3, undefined, () => msgSince(/you start digging/i, t0));
        // The hole is a mound again 50 ticks after the last use, and the mound takes no candle and no rope: a look shows it.
        else if (FROM < SHILO_STAGE.ropedMound) await act('look at mound', () => q.opLoc(mound(), 1), [], () => mound().id !== 2217, 10, 3);
        for (const label of ['candle', 'rope'] as const) {
            if (FROM >= (label === 'candle' ? SHILO_STAGE.litMound : SHILO_STAGE.ropedMound)) continue;
            const id = label === 'candle' ? LIGHTS.find(x => q.cnt(x) > 0) : ITEM.rope;
            if (id === undefined) { await q.fail('missing light source at mound'); continue; }
            const before = q.cnt(id);
            if (!before) await q.fail('missing ' + label + ' at mound');
            await act(label, () => q.useOnLoc(id, mound()), [], () => q.cnt(id) === before - 1, 15, 3);
        }
        q.milestone(6);
        await act('fissure', () => q.opLoc(mound(), 2), [/give it a go/i], () => z() > 9000, 25, 4);
        q.milestone(7);
        await drop('spade', [ITEM.spade]);
    }
    if (place() === 'ahzarhoon') {
        // 4. Ah Za Rhoon: the rubble (2887,9373) to the lower cave; the hidden bookcase gives the tattered scroll, the
        // sacks the crumpled scroll, the gallows Zadimus' remains; both scrolls read (bits 5 and 6); the rubble back
        // up; the waterfall path out to the jungle (8 on leaving, :1057-1064).
        const upper = () => z() > 9344;
        if (upper() && caveWork()) await q.walk('to rubble', [{ x: RUBBLE_UP.x + 2, z: RUBBLE_UP.z, tol: 1 }]);
        const rubble = () => q.findLoc((l: any) => l.id === 2220) ?? { id: 2220, ...RUBBLE_UP };
        if (upper() && caveWork()) await act('rubble down', () => { const r = rubble(); console.log(`DBG rubble ${JSON.stringify({ x: r.x, z: r.z, ops: r.optionsWithIndex })} fb=${JSON.stringify(q.st()?.opFeedback ?? {})}`); return q.opLoc(r, q.opIndex(r, /search/i)); }, [/wriggle through/i], () => z() < 9300, 20, 4);
        if (needsBook()) {
            await q.walk('to book', [{ x: BOOK.x + 1, z: BOOK.z, tol: 1 }]);
            await act('book', () => q.opLoc(loc(BOOK), 2), [/quite sure/i], () => q.has(ITEM.tattered), 25, 6);
        }
        // The scrolls are read outside: here a hit can close the page.
        if (needsRemains()) {
            const toGallows = () => q.walk('to gallows', [{ x: GALLOWS.x - 1, z: GALLOWS.z, tol: 2 }]);
            await toGallows();
            // An undead that the session does not see hit seed 12 of hosted run 52926373365 every 4 ticks and closed each page. The
            // walk to the sacks and back leaves it behind, or brings it into view.
            await act('gallows', () => q.opLoc(loc(GALLOWS), 2), [/yes, i may find something/i], () => q.has(ITEM.zbones), 25, 4, undefined, undefined,
                async () => { await q.walk('to sacks', [{ x: SACKS.x - 1, z: SACKS.z, tol: 2 }]); await clearUndead('gallows'); await toGallows(); });
        }
        if (needsSacks()) {
            await q.walk('to sacks', [{ x: SACKS.x - 1, z: SACKS.z, tol: 2 }]);
            await act('sacks', () => q.opLoc(loc(SACKS), 2), [], () => q.has(ITEM.crumpled), 15, 4);
        }
        q.milestone('scrolls');
        if (!upper()) await q.walk('to rubble up', [{ x: RUBBLE_DN.x + 1, z: RUBBLE_DN.z, tol: 1 }]);
        if (!upper()) await act('rubble up', () => { const r = rubble(); return q.opLoc(r, q.opIndex(r, /search/i)); }, [/wriggle through/i], () => z() > 9340, 20, 4);
        await q.walk('to falls', [{ x: FALLS.x - 2, z: FALLS.z, tol: 2 }]);
        // A fall into the river took 32 Hitpoints at once.
        await q.feedTo(60, 'falls');
        q.planLowHp(true);
        try {
            await act('falls', () => q.opLoc(loc(FALLS), 2), [/follow the path/i], () => z() < 4000, 25, 4);
            // A fall from this ledge throws the bot to 2928,2950, and the water carries it to the north bank at 2932,2953
            // (quest_zombiequeen.rs2 oploc2 zqwaterfallrocks), which no walk leaves for Cairn Isle except the stones.
            if (z() > 2947) {
                fallsFellAt = q.T();
                await q.waitTicks(8);
            }
            if (z() >= 2951) await stonesSouth();
        } finally {
            if (fallsFellAt < 0) q.planLowHp(false);
        }
        q.milestone(8);
    }
    // The game drops a click on an item while the river carries the player, and beside a closeModal in the same tick.
    if ((!tatteredRead && q.has(ITEM.tattered)) || (!crumpledRead && q.has(ITEM.crumpled))) {
        await q.waitUntil(() => !(q.st()?.player as { delayed?: boolean } | undefined)?.delayed, 10);
        await readTattered();
        await q.waitTicks(1);
        await readCrumpled();
    }
    const beadsMade = () => q.has(ITEM.dbeads) || worn(ITEM.dbeads);
    const pommel = () => q.has(ITEM.pommel) || q.has(ITEM.ibeads) || beadsMade();
    const corpse = () => q.has(ITEM.corpse);
    const toTomb = !corpse() && place() !== 'rashiliyia';
    if (toTomb && (FROM < SHILO_STAGE.dolmen || !pommel())) {
        // 5. Bervirius' tomb (9): the dolmen gives the ivory pommel, the crystal and the notes (bit 2); the chisel on
        // the pommel makes the beads, the bronze wire on them the Beads of the Dead (crumpled scroll read,
        // :1246-1280); the hand holds out to 2764,2976.
        await crossRiver();
        await toBervirius();
        q.milestone(9);
        await q.walk('to dolmen', [{ x: DOLMEN.x - 1, z: DOLMEN.z + 2, tol: 2 }]);
        // The dolmen gives the notes once (:1105-1122), and a lost pommel again.
        await act('dolmen', () => q.opLoc(loc(DOLMEN), 2), [], () => pommel() && (FROM >= SHILO_STAGE.dolmen || q.has(ITEM.notes)), 25, 3);
    }
    if (toTomb && !beadsMade()) {
        await act('ivory beads', () => q.useOnItem(ITEM.chisel, ITEM.pommel), [], () => q.has(ITEM.ibeads), 10, 3);
        await act('dead beads', () => q.useOnItem(ITEM.wire, ITEM.ibeads), [], () => q.has(ITEM.dbeads), 10, 3);
        await drop('tomb leftovers', [ITEM.notes]);
        q.milestone('beads');
    }
    if (toTomb && place() === 'bervirius') await exitBerviriusTomb();
    if (toTomb) await fromCairn();
    if (toTomb && FROM < SHILO_STAGE.tombOpen && !q.has(ITEM.shard) && !q.has(ITEM.key)) {
        // 6. Zadimus' remains buried in Tai Bwo Wannai (2794-2798, 3087-3090) give the bone shard (:948-972).
        await q.walk('to sacred ground', [{ x: SACRED.x, z: SACRED.z, tol: 1 }]);
        await act('bury', () => invOp(ITEM.zbones, /bury|^drop/i), [], () => q.has(ITEM.shard), 20, 4);
        q.milestone('shard');
    }
    if (toTomb) {
        // 7. The palm trees (2915,3092) reveal the doors; Search on the doors sets bit 4 (:161-166); the chisel on the
        // shard makes the bone key (:1283-1299); the key on the doors sets 10 and opens them (:168-199); Open walks
        // into the tomb, 2929,9525 (:180-192).
        await q.walk('to trees', [{ x: TREES.x + 1, z: TREES.z + 1, tol: 2 }]);
        const door = () => q.findLoc((l: any) => [2240, 2241, 2238, 2239].includes(l.id));
        await act('trees', () => q.opLoc(loc(TREES), 2), [], () => !!door(), 10, 4);
        const opened = () => !!q.findLoc((l: any) => [2238, 2239].includes(l.id));
        if (FROM < SHILO_STAGE.tombOpen) {
            if (FROM < SHILO_STAGE.doorFound) await act('search door', () => { const d = door(); return d ? q.opLoc(d, 2) : q.waitTicks(1); }, [], () => q.sawText(/made out of bone/i), 12, 4);
            await act('bone key', () => q.useOnItem(ITEM.chisel, ITEM.shard), [], () => q.has(ITEM.key), 10, 3);
            await act('key on door', () => { const d = door(); return d ? q.useOnLoc(ITEM.key, d) : q.opLoc(loc(TREES), 2); }, [], opened, 12, 4);
        } else {
            // Unlocked doors open without the key (:160-164).
            await act('open door', () => q.opLoc(door() ?? loc(TREES), door() ? 1 : 2), [], opened, 12, 4);
        }
        if (q.has(ITEM.dbeads)) await wield('beads', ITEM.dbeads);
        await drop('chisel', [ITEM.chisel, ITEM.wire]);
        await act('enter tomb', () => { const d = q.findLoc((l: any) => [2238, 2239].includes(l.id)); return d ? q.opLoc(d, 1) : q.waitTicks(1); }, [], () => z() > 9000, 12, 4);
        q.milestone(10);
    }
    const inTomb = place() === 'rashiliyia';
    // The dolmen's room, north of the tomb door.
    const inRoom = () => x() <= 2900 && z() > 9480 && z() <= 9495;
    const gate = () => (q.st()?.nearbyLocs ?? []).filter((l: any) => (l.id === 2255 || l.id === 2256) && l.z === 9516 && l.reachable !== false).sort((a: any, b: any) => (a.x === x() ? 0 : 1) - (b.x === x() ? 0 : 1) || a.distance - b.distance)[0] ?? q.findLoc((l: any) => (l.id === 2255 || l.id === 2256) && l.z === 9516);
    if (inTomb && !corpse()) {
        // 8. Beads worn: the gate (2928,9516) lets the bot by (11) and Rashiliyia stays away (:255-312); the rocks
        // (2928,9512) down; the 3 bones in the tomb door (2892,9480) open it (12, :1399-1447); the dolmen (2892,9487)
        // raises Nazastarool 3 times (level 91, 68, 93, :1526-1577); the remains appear on the dolmen.
        if (!worn(ITEM.dbeads) && q.has(ITEM.dbeads)) await wield('beads', ITEM.dbeads);
        if (z() >= 9517) await q.walk('to gate', [{ x: 2929, z: 9518, tol: 1 }]);
        await act('gate', () => { const g = gate(); return g ? q.opLoc(g, 1) : q.waitTicks(1); }, [], () => z() <= 9515, 12, 4);
        await act('rocks down', () => { const r = q.findLoc((l: any) => l.id === 2257); return r ? q.opLoc(r, 1) : q.waitTicks(1); }, [], () => z() <= 9511, 12, 4);
        q.milestone(11);
        if (!inRoom()) await q.walk('to tomb door', [{ x: 2892, z: 9479, tol: 1 }]);
        const tdoor = () => q.findLoc((l: any) => l.id >= 2246 && l.id <= 2250 && l.z === 9480);
        // After the third bone the doors move the bot in (:1359-1364); a dialog page can leave it on the door tile
        // (2892,9480, trial t10), where Open walks it in.
        for (let i = 0; i < 8 && z() <= 9480; i++) {
            await q.guard('tomb door');
            const n0 = FROM < SHILO_STAGE.tombDoor ? q.cnt(ITEM.bones) : 0;
            const d = tdoor();
            if (d && n0 > 0) await q.useOnLoc(ITEM.bones, d);
            else if (d) await q.opLoc(d, 1);
            await q.converse([], () => (n0 > 0 && q.cnt(ITEM.bones) < n0) || z() > 9480, 10);
            await q.converse([], () => !q.dialogOpen() || z() > 9480, 10);
        }
        if (z() <= 9480) await q.fail('tomb door');
        q.milestone(12);
        fallsFellAt = -Infinity;
        q.planLowHp(false);
        await topUp(60);
        await pfm(true);
        const nazaPfm = q.prayerGuardOn() ? q.protectPrayer(PFM) : null;
        try {
            const dol = () => q.findLoc((l: any) => l.id === 2258 && l.z === 9487) ?? { id: 2258, x: 2892, z: 9487 };
            const appeared = () => q.sawText(/something appear on the dolmen/i) || msgSince(/something appear on the dolmen/i, 0);
            const summon = async (label: string) => {
                await act(label, () => q.opLoc(dol(), 2), [], () => !!q.npc(/^nazastarool$/i) || appeared() || corpse(), 30, 4);
            };
            await summon('dolmen 0');
            const kill = async (label: string) => {
                let gone = 0;
                let seenNpcIndex = -1;
                let seenNpcAt = -Infinity;
                for (let t = 0; t < 400; t++) {
                    await q.guard(label);
                    if (appeared()) return;
                    const dialog = q.dialogOpen();
                    if (dialog) {
                        const d: any = q.s.sdk.getDialog();
                        if (!d?.isWaiting) void q.s.sdk.sendClickDialog(0);
                    }
                    const n = q.npc(/^nazastarool$/i);
                    if (!n) {
                        seenNpcIndex = -1;
                        if (!dialog && ++gone >= 6) return;
                        await q.waitTicks(1);
                        continue;
                    }
                    gone = 0;
                    if (n.index !== seenNpcIndex) {
                        seenNpcIndex = n.index;
                        seenNpcAt = q.T();
                    }
                    const readyAt = q.T() - seenNpcAt === NAZASTAROOL_SPAWN_DELAY_TICKS;
                    if (!dialog && canAttackNazastarool(n as any, seenNpcAt, q.T()) && (readyAt || (t % 4 === 0 && !q.engaged(n)))) {
                        const op = (n as any).optionsWithIndex?.find((o: any) => /attack/i.test(o.text))?.opIndex ?? 2;
                        void q.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: op, reason: 'SDK' });
                    }
                    await q.waitTicks(1);
                }
            };
            for (let f = 1; f <= 3 && !appeared() && !corpse(); f++) {
                await clearUndead(`nazastarool ${f}`);
                if (!q.npc(/^nazastarool$/i) && !appeared()) {
                    await q.converse([], () => !!q.npc(/^nazastarool$/i) || appeared(), 25, false);
                }
                if (!q.npc(/^nazastarool$/i) && !appeared()) await summon(`dolmen ${f}`);
                await kill(`nazastarool ${f}`);
                // Single-step phase-transition mesboxes so @summon_nazastarool and its npc_delay(1) settle cleanly.
                await q.converse([], () => !!q.npc(/^nazastarool$/i) || appeared(), 25, false);
                q.milestone(`naza${f}`);
            }
            await q.converse([], () => !q.dialogOpen(), 10, false);
            // After the fight the bot can stand outside the door on 2893,9480 (2 of 3 runs), where the dolmen answers "I can't
            // reach that!": the door moves it back in (:1359-1364). No undead chase here: that is a way out of the room.
            for (let i = 0; i < 10 && !q.has(ITEM.corpse); i++) {
                await q.guard('remains');
                if (z() <= 9480) {
                    const d = q.findLoc((l: any) => l.id >= 2246 && l.id <= 2251 && l.z === 9480);
                    if (d) await q.opLoc(d, 1);
                    await q.waitUntil(() => z() > 9480, 6);
                    continue;
                }
                if (q.npc(/^nazastarool$/i)) {
                    await kill('nazastarool remains');
                    await q.converse([], () => appeared() || !q.dialogOpen(), 15, false);
                    continue;
                }
                await q.opLoc(dol(), 2);
                await answer([], () => q.has(ITEM.corpse) || !!q.npc(/^nazastarool$/i), 15);
            }
            if (!q.has(ITEM.corpse)) await q.fail('remains');
            await answer([], () => !q.dialogOpen(), 8);
        } finally {
            nazaPfm?.release();
        }
        await pfm(false);
        q.milestone(14);
    }
    if (inTomb) {
        // 9. Out: the rocks up, the gate from the south, the bone key on the exit doors (2928,9527) to 2916,3093
        // (:201-240).
        // The room has one way out: the tomb door moves the player from inside onto its south tile 2892,9480 (:1359-1364).
        // The planner takes the door for shut and stops at 2896,9489, inside the room.
        if (inRoom()) {
            await q.walk('to tomb door inside', [{ x: 2892, z: 9481, tol: 1 }]);
            await act('tomb door out', () => { const d = q.findLoc((l: any) => l.id >= 2246 && l.id <= 2251 && l.z === 9480); return d ? q.opLoc(d, 1) : q.waitTicks(1); }, [], () => z() <= 9480, 12, 4);
        }
        if (z() <= 9511) await q.walk('to rocks up', [{ x: 2928, z: 9510, tol: 1 }]);
        // A climb passes 2928,9513, and a fall goes on from there back to 2928,9511 (:1486-1501): only 2929,9515 is the top.
        await act('rocks up', () => { const r = q.findLoc((l: any) => l.id === 2257); return r ? q.opLoc(r, 1) : q.waitTicks(1); }, [], () => z() >= 9515, 12, 6);
        await act('gate out', () => { const g = gate(); return g ? q.opLoc(g, 1) : q.waitTicks(1); }, [], () => z() >= 9517, 12, 4);
        await q.walk('to exit', [{ x: 2929, z: 9525, tol: 1 }]);
        // Open lets a player out who holds no bone key (:231-245).
        await act('exit', () => { const d = q.findLoc((l: any) => l.id === 2242 || l.id === 2243); return d ? q.has(ITEM.key) ? q.useOnLoc(ITEM.key, d) : q.opLoc(d, 1) : q.waitTicks(1); }, [], () => z() < 4000, 12, 4);
    }
    // 10. Back in Bervirius' tomb, the remains on the dolmen queue the completion (:1120-1143, 1630-1635).
    await crossRiver();
    await toBervirius();
    await q.walk('to dolmen 2', [{ x: DOLMEN.x - 1, z: DOLMEN.z + 2, tol: 2 }]);
    await act('remains on dolmen', () => q.useOnLoc(ITEM.corpse, loc(DOLMEN)), [], () => questDone, 25, 4);
    await q.converse([], () => !q.dialogOpen(), 10);
    q.milestone(15);
    await exitBerviriusTomb();
    await fromCairn();
    await enterShiloVillage(q as any);
    await q.walk('to shilo bank', [{ x: 2852, z: 2955, tol: 1 }]);
    off();
    await q.end(questDone, 'qp=2');
} catch (e) { await q.fail(String(e)); }
finally { if (prevScriptId === undefined) delete g.QUEST_SCRIPT_ID; else g.QUEST_SCRIPT_ID = prevScriptId; }

// Shades of Mort'ton from preset quest_mortton (Herbi Flax's house in Mort'ton beside the shelf; every skill 99; Priest
// in Peril done; a hammer, a tinderbox, logs, a tarromin, a vial of water, ashes, a helper serum 207, coins).
// Reward: 3 QP, 2,000 Crafting and 2,000 Herblore XP (quests/quest_mortton/scripts/quest_mortton.rs2:136-142).
// Varp %morttonquest (quest_mortton.constant:17-34): 5 the diary read, 10 the serum, 15 Razmire's task, 20-40 the 5
// shades, 45 Razmire takes 2 remains, 47 Ulsquire sees 1, 50 the temple talk, 55 the first repair, 60 the temple at
// 100%, 65 the sacred oil, 70 the pyre logs, 75 the logs on a pyre, 80 the pyre lit, then Ulsquire.
// Server truth: quests/quest_mortton/scripts/*.rs2, minigames/game_mortton/scripts/flamtaer_temple.rs2,
// mortton_shades.rs2, mortton_pyre.rs2; skill_herblore/scripts/herblore.rs2:16-17 (the serum stage).
// The temple state is world-wide (flamtaer_temple.vars: %current_temple_build; the wall locs change for 9000 ticks,
// flamtaer_temple.rs2:138-153), so the script logs the wall levels it finds at the temple (TEMPLE line).
// A started journal runs this script again (packages/workers/src/quest/resume.ts morttonJournalStage) with
// MT_STAGE=<stage>: it skips each step whose stage is reached. Benches: extra:sweep-mortton-resume-*.
import { actionInterrupted, openQuest } from './quest-lib';
import { componentId } from '../../packages/core/src/logout';
import { questFlags } from '../../packages/core/src/quest-status';
import { canSessionLootGroundItem } from '../../packages/core/src/loot';
import {
    MORTTON_AFFLICTED_TALK, MORTTON_ALTAR_SANCTITY, MORTTON_CURE_TICKS, MORTTON_SHADE_COUNTED, morttonAltar, morttonBuildOf, morttonDoses, morttonDosesNeeded, MORTTON_JUNK, morttonNextWall, morttonNpcOption, morttonSets, morttonShadeLost, morttonShadesToKill, morttonShadeTarget, razmirePlanks,
} from '../../packages/workers/src/quest/sweep-plan';
import { morttonOilLost } from '../../packages/workers/src/quest/resume';
import { isNpcTargetingMe, isNpcTargetingOtherPlayer, resolveSelfSlot } from '../../packages/workers/src/combat/tick-combat';
import { MORTTON_TEMPLE_INTERRUPT_GRACE_TICKS } from '../../packages/workers/src/quest/prep-utils';
import { razmireVisitPlanks } from '../../packages/workers/src/quest/horror';

const ITEM = {
    book: 3395, remains: 3396, serum: [3414, 3412, 3410, 3408], tarromin: 253, vial: 227, ashes: 592, unf: 95,
    plank: 960, brick: 3420, paste: 1941, hammer: 2347, tinderbox: 590, logs: 1511, olive: [3424, 3422, 3426, 3428],
    sacred: [3432, 3430, 3434], pyreLogs: 3438, coins: 995,
};
const SHELF = { id: 4062, x: 3481, z: 3279 };
const VIAL_EMPTY = 229;
const VIAL_SPAWN = { x: 3481, z: 3278 };
const SINK = { id: 4063, x: 3495, z: 3288 };
const RAZMIRE = { x: 3489, z: 3296 };
const ULSQUIRE = { x: 3496, z: 3289 };
const ALTAR = { x: 3506, z: 3316 };
const PYRE = { id: 4093, x: 3504, z: 3275 };
// The 15 temple walls (maps/m54_51.jm2): templewall_base..10 (4068-4078) and templewallcorner_base..10 (4079-4089).
const WALLS: Array<[number, number]> = [[3504, 3314], [3504, 3315], [3504, 3316], [3504, 3317], [3504, 3318], [3505, 3314], [3505, 3318], [3506, 3318],
    [3507, 3314], [3507, 3318], [3508, 3314], [3508, 3315], [3508, 3316], [3508, 3317], [3508, 3318]];
const wallLevel = (id: number): number => (id >= 4068 && id <= 4078 ? id - 4068 : id >= 4079 && id <= 4089 ? id - 4079 : -1);

// A bare herb table adds two hunts of at most HERB_HUNT ticks (herbFromAfflicted) to the 5000 of the quest.
const HERB_HUNT = 6000;
const q = await openQuest({ cap: 5000 + 2 * HERB_HUNT, burst: true });
try {
    let questDone = false;
    const off = q.s.onTick(() => { if (q.msgCount(/completed a quest|quest complete/i) > 0) questDone = true; });
    const client: any = (q.s as any).client;
    const repairedP = (): number => client.var?.[343] ?? 0;   // %temple_repaired_p (transmit=yes, quest_mortton.varp)
    const resourcesP = (): number => client.var?.[344] ?? 0;  // %temple_resources_p
    const sanctityP = (): number => client.var?.[345] ?? 0;   // %temple_sanctity_p
    const serum = (): number | undefined => ITEM.serum.find(id => q.has(id));
    const first = (ids: number[]): number | undefined => ids.find(id => q.has(id));
    const shut = () => q.converse([], () => !q.dialogOpen(), 12);
    // One dialog page per tick; on an option page the LAST pattern that matches an option wins (a later step beats
    // an earlier one), or pick() decides.
    let lastPage = '';
    const DLG = process.env.MT_DLG !== '0';
    const chat = async (pats: RegExp[], ok: () => boolean, maxTicks: number, pick?: (opts: string[]) => RegExp | undefined): Promise<boolean> => {
        for (let i = 0; i < maxTicks && !q.stats.died; i++) {
            if (ok()) return true;
            const d: any = q.s.sdk.getDialog();
            if (d?.isOpen && !d.isWaiting) {
                const opts: any[] = d.options ?? [];
                const page = [d.text ?? '', ...(d.allComponents ?? []).map((c: any) => c.text ?? '')].filter(Boolean).join(' | ');
                if (page !== lastPage) { lastPage = page; if (DLG) console.log(`DLG ${q.T()} ${page.slice(0, 260)}${opts.length ? ` OPTS ${opts.map(o => `${o.index}:${o.text}`).join(' / ')}` : ''}`); }
                let idx: number | undefined;
                const want = pick?.(opts.map(o => o.text));
                if (want) idx = opts.find(o => want.test(o.text))?.index;
                if (idx === undefined) for (const re of [...pats].reverse()) { const o = opts.find(o => re.test(o.text)); if (o) { idx = o.index; break; } }
                if (idx === undefined && opts.some(o => !/click here to continue/i.test(o.text))) console.log(`WARN no option match: ${opts.map(o => o.text).join(' | ')}`);
                void q.s.sdk.sendClickDialog(idx ?? 0);
            }
            await q.waitTicks(1);
        }
        return ok();
    };
    const npcOf = (who: 'razmire' | 'ulsquire') => q.npc(who === 'razmire' ? /razmire/i : /ulsquire/i);
    const curedUntil = { razmire: -1, ulsquire: -1 };
    const afflictedTalk = () => {
        const d: any = q.s.sdk.getDialog();
        return !!d?.isOpen && [d.text ?? '', ...(d.allComponents ?? []).map((c: any) => c.text ?? '')].some(t => MORTTON_AFFLICTED_TALK.test(t));
    };
    // Opens a talk: the serum on the afflicted form (the NPC turns for 200 ticks, razmire_keelgan.rs2:33-48), or
    // Talk-to while the serum still works.
    const open = async (label: string, who: 'razmire' | 'ulsquire', requested: 1 | 3 | 4 = 1) => {
        const home = who === 'razmire' ? RAZMIRE : ULSQUIRE;
        for (let i = 0; i < 4 && !q.dialogOpen() && !q.st()?.shop?.isOpen; i++) {
            await q.guard(label);
            if (!npcOf(who) || q.cheb(home.x, home.z) > 10) await q.walk(`${label} approach`, [{ x: home.x, z: home.z + 1, tol: 3 }]);
            let n = npcOf(who);
            if (!n) { await q.waitTicks(1); continue; }
            // Razmire and Ulsquire stand in different houses: a use or talk from the other house cannot route
            // (the client's cant_reach), so the bot walks next to the NPC first (walkPath opens doors).
            if (n.distance > 2 || i > 0) {
                await q.walk(`${label} to npc`, [{ x: n.x, z: n.z, tol: 1 }]);
                n = npcOf(who);
                if (!n) { await q.waitTicks(1); continue; }
            }
            const op = morttonNpcOption(n.name, requested, q.T() < curedUntil[who]);
            if (op === null) {
                const sv = serum();
                if (!sv) await q.fail(`${label}: no serum`);
                await q.useOnNpc(sv!, n);
            } else {
                await q.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: op, reason: 'SDK' });
            }
            const sentAt = q.T();
            await q.waitUntil(() => q.dialogOpen() || !!q.st()?.shop?.isOpen, 20);
            if (afflictedTalk()) {
                console.log(`MORTTON_AFFLICTED_TALK ${label} npc=${n.name} op=${op} at ${q.T()}`);
                curedUntil[who] = -1;
                await shut();
                continue;
            }
            if (op === null && q.dialogOpen()) curedUntil[who] = sentAt + MORTTON_CURE_TICKS;
            if (!q.dialogOpen() && !q.st()?.shop?.isOpen) console.log(`WARN open ${label} try ${i}: npc=${n.name}@${n.x},${n.z} d=${n.distance} serum=${serum()} msg=${(q.st()?.gameMessages ?? []).slice(-1)[0]?.text} op=${JSON.stringify(q.st()?.opFeedback ?? {}).slice(0, 120)}`);
        }
        if (!q.dialogOpen() && !q.st()?.shop?.isOpen) await q.fail(`open ${label}`);
    };

    // Razmire's builders' store (razmire_keelgan.rs2:99-111,201-243).
    const buy = async (label: string) => {
        // One trip: as many sets as the free slots hold (1 plank, 1 limestone brick, 5 swamp paste), the add_temple_resources set
        // (flamtaer_temple.rs2:274-278).
        // A temple page ("~ Repairing the temple ~", flamtaer_temple.rs2:254-272) can still be open: close it first,
        // or open() takes it for Razmire's talk.
        // Drop spare logs/remains while modal=0 (OpHeldHandler refuses dropItem while Razmire's shop modal=5 or a modal dialog is open).
        const vial = () => q.inv().find((it: any) => it.id === VIAL_EMPTY);
        if (q.cnt(ITEM.logs) > 1 || (STAGE >= 50 && vial()) || (label === 'store 2' && q.cnt(ITEM.remains) > 1)) {
            if (q.st()?.shop?.isOpen) { await q.s.bot.closeShop(); await q.waitTicks(1); }
            await shut();
            if (STAGE >= 50 && vial()) {
                await q.s.direct({ type: 'dropItem', slot: vial()!.slot, reason: 'SDK' });
                await q.waitTicks(1);
            }
            while (q.cnt(ITEM.logs) > 1) {
                const extraLog = q.inv().find((it: any) => it.id === ITEM.logs);
                if (!extraLog) break;
                await q.s.direct({ type: 'dropItem', slot: extraLog.slot, reason: 'SDK' });
                await q.waitTicks(1);
            }
            if (label === 'store 2' && q.cnt(ITEM.remains) > 1) {
                const extraRemains = q.inv().find((it: any) => it.id === ITEM.remains);
                if (extraRemains) {
                    await q.s.direct({ type: 'dropItem', slot: extraRemains.slot, reason: 'SDK' });
                    await q.waitTicks(1);
                }
            }
        }
        if (!q.st()?.shop?.isOpen) { await shut(); await open(label, 'razmire', 4); }
        // From stage 55 Razmire's talk menu has "Can you open a store for me?" before the store menu (razmire_keelgan.rs2:205-208).
        if (!q.st()?.shop?.isOpen) await chat([/open a store for me/i, /building store/i], () => !!q.st()?.shop?.isOpen, 40);
        if (!q.st()?.shop?.isOpen) await q.fail(`${label}: store not open`);
        const free = 28 - q.inv().length;
        // The oil comes with the first sets: the altar takes it only for the 99 ticks after a build, too short for this trip.
        const wantOliveNow = !first(ITEM.olive) && free >= 2;
        if (wantOliveNow) {
            await q.s.bot.closeShop();
            await q.waitTicks(1);
            await open(`${label} general`, 'razmire', 3);
            if (!q.st()?.shop?.isOpen) await chat([/open a store for me/i, /general store/i], () => !!q.st()?.shop?.isOpen, 40);
            await q.s.bot.buyFromShop(/^olive oil\(3\)$/i, 1);
            await q.waitUntil(() => !!first(ITEM.olive), 4);
            await q.s.bot.closeShop();
            await q.waitTicks(1);
            await open(label, 'razmire', 4);
            if (!q.st()?.shop?.isOpen) await chat([/open a store for me/i, /building store/i], () => !!q.st()?.shop?.isOpen, 40);
        }
        const freeNow = 28 - q.inv().length;
        // Swamp paste stacks, so a set takes two slots and the paste one more.
        const sets = morttonSets(freeNow, q.cnt(ITEM.plank), q.cnt(ITEM.brick), q.cnt(ITEM.paste));
        for (const [re, id, n] of [[/^plank$/i, ITEM.plank, sets], [/limestone brick/i, ITEM.brick, sets], [/swamp paste/i, ITEM.paste, 5 * sets]] as Array<[RegExp, number, number]>) {
            for (let k = 0; k < 4 && q.cnt(id) < n; k++) {
                if (!q.st()?.shop?.isOpen) {
                    await open(label, 'razmire', 4);
                    if (!q.st()?.shop?.isOpen) await chat([/open a store for me/i, /building store/i], () => !!q.st()?.shop?.isOpen, 40);
                }
                const r: any = await q.s.bot.buyFromShop(re, n - q.cnt(id));
                if (!r.success) console.log(`WARN buy ${re}: ${r.message}`);
            }
        }
        await q.s.bot.closeShop();
        await q.waitTicks(1);
        console.log(`BUY ${label} olive=${first(ITEM.olive) ?? 0} planks=${q.cnt(ITEM.plank)} bricks=${q.cnt(ITEM.brick)} paste=${q.cnt(ITEM.paste)} coins=${q.cnt(ITEM.coins)} at ${q.T()}`);
    };
    // MT_FROM=ulsquire (debug preset quest_mortton_ulsquire): the state after Ulsquire sees a remains (47).
    const FROM = process.env.MT_FROM ?? '';
    const STAGE = q.stageFrom('MT_STAGE');
    // 4. Five Loar shades (a Loar Shadow turns when attacked, mortton_shades.rs2:81-111) and their remains (20-40,
    // :7-46). Auto retaliate is off, so the bot attacks each one that is on it.
    const self = () => resolveSelfSlot(q.st(), client);
    const onMe = (n: any) => isNpcTargetingMe(q.st(), n, self());
    const shadeOn = () => (q.st()?.nearbyNpcs ?? []).filter((n: any) => /^loar shade$/i.test(n.name) && onMe(n) && (n.hp ?? 1) > 0).sort((a: any, b: any) => a.distance - b.distance)[0];
    const shadeTarget = (): any => morttonShadeTarget<any>(q.st()?.nearbyNpcs ?? [], onMe, n => isNpcTargetingOtherPlayer(q.st(), n, self()));
    let kills = 0, patrol = 0;
    // The shadows wander 30 tiles from their spawns (mortton_shades.npc) and drift to the temple (proof logs).
    const PATROL = [{ x: 3488, z: 3285 }, { x: 3487, z: 3274 }, { x: 3480, z: 3280 }, { x: 3484, z: 3297 }, { x: 3497, z: 3292 }, { x: 3499, z: 3306 }, { x: 3500, z: 3316 }, { x: 3496, z: 3279 }];
    const badLoot = new Set<string>();
    // A shade drops its remains at any stage (mortton_shades.rs2:7-13): Razmire wants 5 until 45, the pyre 1 until 80.
    // `toCount` more kills must count for the quest: remains of kills before Razmire's task do not.
    const killShades = async (want: number, toCount = 0) => {
        const counted0 = q.msgCount(MORTTON_SHADE_COUNTED);
        const short = () => q.cnt(ITEM.remains) < want;
        const uncounted = () => Math.max(0, toCount - (q.msgCount(MORTTON_SHADE_COUNTED) - counted0));
        const mine = (g: any) => g.id === ITEM.remains && !badLoot.has(`${g.x},${g.z}`) && canSessionLootGroundItem(q.s, g);
        for (let i = 0; i < 80 && (short() || uncounted() > 0); i++) {
            await q.guard('shades');
            const ground = short() ? (q.st()?.groundItems ?? []).find((g: any) => g.distance <= 8 && mine(g)) : undefined;
            if (ground) {
                const r0 = q.cnt(ITEM.remains);
                const pr = await q.s.bot.pickupItem(ground);
                if (!pr.success || !(await q.waitUntil(() => q.cnt(ITEM.remains) > r0, 5))) {
                    badLoot.add(`${ground.x},${ground.z}`);
                }
                continue;
            }
            const t = shadeTarget();
            if (!t) {
                // No shade in view: walk the next point of a loop through the town's spawns (maps/m54_51.jm2).
                const pt = PATROL[patrol++ % PATROL.length]!;
                if (patrol % 4 === 1) console.log(`NOSHADE ${q.T()} to ${pt.x},${pt.z} loar=${JSON.stringify((q.st()?.nearbyNpcs ?? []).filter((n: any) => /loar/i.test(n.name)).map((n: any) => [n.name, n.x, n.z, n.reachable, n.hp]))}`);
                await q.walk('shades', [{ ...pt, tol: 2 }]);
                await q.waitTicks(2);
                continue;
            }
            await q.s.direct({ type: 'interactNpc', npcIndex: t.index, optionIndex: q.opIndex(t, /attack/i), reason: 'SDK' });
            const idx = t.index;
            const lootReady = (dist: number) => short() && (q.st()?.groundItems ?? []).some((g: any) => g.distance <= dist && mine(g));
            const prey = () => (q.st()?.nearbyNpcs ?? []).find((n: any) => n.index === idx && /loar/i.test(n.name));
            await q.waitUntil(() => morttonShadeLost(prey(), onMe) || lootReady(3), 40);
            const left = prey();
            if (left && (left.hp ?? 1) > 0 && !lootReady(3)) continue;
            kills++;
            // The remains drop after the death animation (obj_add after npc_death, mortton_shades.rs2:7-13).
            if (short()) await q.waitUntil(() => lootReady(4), 6);
            if (kills <= 12) console.log(`SHADE ${q.T()} t=${t.name}@${t.x},${t.z} reach=${t.reachable} after=${JSON.stringify((q.st()?.nearbyNpcs ?? []).filter((n: any) => n.index === idx).map((n: any) => [n.name, n.hp, n.maxHp]))} ground=${JSON.stringify((q.st()?.groundItems ?? []).filter((g: any) => g.distance <= 6).map((g: any) => [g.id, g.name]))} msg=${(q.st()?.gameMessages ?? []).slice(-1)[0]?.text}`);
        }
    };
    // The table beside the diary gives its herbs once. The Afflicted of the town drop a random herb on 23 of 128 kills
    // (afflicted.rs2) and 18 of 128 of those are tarromin (shared_droptables.rs2 randomherb): one of 40 kills. 29 live here.
    // Bench extra:sweep-mortton-bare-table.
    const herbFromAfflicted = async () => {
        const herb = 203, had = q.cnt(herb), t0 = q.T();
        let dead = 0;
        while (q.cnt(herb) <= had && q.T() - t0 < HERB_HUNT) {
            await q.guard('afflicted');
            const lies = () => (q.st()?.groundItems ?? []).find((g: any) => g.id === herb && g.distance <= 8 && !badLoot.has(`${g.x},${g.z}`) && canSessionLootGroundItem(q.s, g));
            const ground = lies();
            if (ground) {
                const pr = await q.s.bot.pickupItem(ground);
                if (!pr.success || !(await q.waitUntil(() => q.cnt(herb) > had, 5))) badLoot.add(`${ground.x},${ground.z}`);
                continue;
            }
            const t = (q.st()?.nearbyNpcs ?? []).filter((n: any) => /^afflicted$/i.test(n.name) && (n.hp ?? 1) > 0 && n.reachable !== false && !isNpcTargetingOtherPlayer(q.st(), n, self()))
                .sort((a: any, b: any) => a.distance - b.distance)[0];
            if (!t) {
                await q.walk('afflicted', [{ ...PATROL[patrol++ % PATROL.length]!, tol: 2 }]);
                await q.waitTicks(2);
                continue;
            }
            await q.s.direct({ type: 'interactNpc', npcIndex: t.index, optionIndex: q.opIndex(t, /attack/i), reason: 'SDK' });
            const prey = () => (q.st()?.nearbyNpcs ?? []).find((n: any) => n.index === t.index && /^afflicted$/i.test(n.name));
            await q.waitUntil(() => morttonShadeLost(prey(), onMe) || !!lies(), 40);
            if (prey() && (prey().hp ?? 1) > 0) continue;
            dead++;
            await q.waitUntil(() => !!lies(), 5);
        }
        console.log(`MORTTON_HERB_AGAIN ${JSON.stringify({ kills: dead, ticks: q.T() - t0, herb: q.cnt(herb) > had })}`);
        if (q.cnt(herb) <= had) await q.fail(`no tarromin from ${dead} Afflicted`);
    };
    // A resumed quest with too few doses for the store and the last talk brews once more (sweep-plan.ts morttonBrewKit).
    if (STAGE >= 10 && morttonDoses(id => q.cnt(id)) < morttonDosesNeeded(STAGE, morttonOilLost(STAGE, id => q.cnt(id))) && q.has(ITEM.ashes) && (q.has(ITEM.tarromin) || q.has(203)) && (q.has(ITEM.vial) || q.has(VIAL_EMPTY))) {
        const d0 = morttonDoses(id => q.cnt(id));
        if (!q.has(ITEM.tarromin)) {
            await q.step('clean tarromin', () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(203)!, optionIndex: 1, reason: 'SDK' }), () => q.has(ITEM.tarromin), 5, 2);
        }
        if (!q.has(ITEM.vial)) {
            await q.walk('sink', [{ x: ULSQUIRE.x, z: ULSQUIRE.z + 1, tol: 3 }]);
            await q.step('fill vial', () => q.useOnLoc(VIAL_EMPTY, q.locAt(SINK.x, SINK.z) ?? q.findLoc((l: any) => l.id === SINK.id)), () => q.has(ITEM.vial), 8, 4);
            await q.waitTicks(1);
        }
        await q.step('unf', () => q.useOnItem(ITEM.tarromin, ITEM.vial), () => q.has(ITEM.unf), 8, 3);
        await shut();
        await q.step('serum', () => q.useOnItem(ITEM.ashes, ITEM.unf), () => morttonDoses(id => q.cnt(id)) > d0, 8, 3);
        await shut();
        console.log(`MORTTON_BREW doses=${d0}->${morttonDoses(id => q.cnt(id))} at ${q.T()}`);
    }
    if (FROM !== 'ulsquire' && STAGE < 47) {
        if (STAGE < 5) {
            // 1. The diary from Herbi Flax's shelf (quest_mortton.rs2:1-11); read to the last page with the forward button book:com_86 (5, serum_book.rs2:3-29, book.rs2:31-48).
            await q.step('shelf', () => q.opLoc(SHELF), () => q.has(ITEM.book), 15, 4);
            await shut();
            await q.step('read', () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(ITEM.book)!, optionIndex: 1, reason: 'SDK' }), () => q.dialogOpen() || q.st()?.modalInterface > 0, 10, 3);
            await chat([], () => q.st()?.modalInterface > 0 && !q.dialogOpen(), 10);
            for (let i = 0; i < 12; i++) { await q.s.direct({ type: 'clickComponent', componentId: componentId('book:com_86'), reason: 'SDK' }); await q.waitTicks(1); }
            await q.s.sdk.sendCloseModal();
            await q.waitTicks(1);
            q.milestone(5);
        }
        if (STAGE < 10) {
            // The one-use table beside the diary gives two unidentified tarromin and a rogue's purse
            // (quest_mortton.rs2, oploc5). Search only for doses missing from the pack.
            const need = Math.max(0, 2 - q.cnt(3410));
            if (q.cnt(ITEM.tarromin) < need) {
                const dirty = 203, purse = 1533;
                if (q.cnt(ITEM.tarromin) + q.cnt(dirty) < need) {
                    if (q.inv().length > 25) await q.fail('Mortton table needs three free slots');
                    const before = q.cnt(dirty), other = q.cnt(purse), bare0 = q.msgCount(/search the table but find nothing/i);
                    const bare = () => q.msgCount(/search the table but find nothing/i) > bare0;
                    await q.step('herb table', () => q.opLoc({ id: 4064, x: 3482, z: 3278 }, 5),
                        () => (q.cnt(dirty) >= before + 2 && q.cnt(purse) > other) || bare(), 8, 2);
                    await shut();
                    if (bare()) {
                        while (q.cnt(ITEM.tarromin) + q.cnt(dirty) < need) await herbFromAfflicted();
                    } else await q.step('free table slot', () => q.s.direct({ type: 'dropItem', slot: q.slot(purse)!, reason: 'SDK' }),
                        () => q.cnt(purse) === other, 4, 2);
                }
                while (q.cnt(ITEM.tarromin) < need) {
                    const clean = q.cnt(ITEM.tarromin);
                    await q.step('clean tarromin', () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(dirty)!, optionIndex: 1, reason: 'SDK' }),
                        () => q.cnt(ITEM.tarromin) > clean, 5, 2);
                }
                console.log(`MORTTON_TABLE clean=${q.cnt(ITEM.tarromin)}`);
            }
            // 2a. The vials of water the pack lacks: the sweep withdraws banked ones and buys none (sweep-plan.ts QUEST_FINDS),
            // because live vial shelves read 0 on most visits. Two empty vials spawn in this house (maps/m54_51.jm2 OBJ
            // "0 25 14" and "0 25 15": 229) and the Mort'ton sink fills them (loc mortton_sink 4063 at 3495,3288,
            // water_sources.loc category watersource; water_sources.rs2 fill_container_water).
            const vialsShort = () => Math.max(0, Math.min(2 - q.cnt(3410), q.cnt(ITEM.tarromin), q.cnt(ITEM.ashes)) - q.cnt(ITEM.vial));
            if (vialsShort() > 0) {
                const blocked = new Set<string>();
                for (let i = 0; i < 40 && q.cnt(VIAL_EMPTY) < vialsShort(); i++) {
                    await q.guard('vial spawn');
                    const g = (q.st()?.groundItems ?? [])
                        .filter((it: any) => it.id === VIAL_EMPTY && it.distance <= 12 && !blocked.has(`${it.x},${it.z}`) && canSessionLootGroundItem(q.s, it))
                        .sort((a: any, b: any) => a.distance - b.distance)[0];
                    if (!g) {
                        if (q.cheb(VIAL_SPAWN.x, VIAL_SPAWN.z) > 3) await q.walk('vial spawn', [{ x: VIAL_SPAWN.x, z: VIAL_SPAWN.z, tol: 2 }]);
                        await q.waitTicks(1);
                        continue;
                    }
                    const e0 = q.cnt(VIAL_EMPTY);
                    await q.s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: g.id, reason: 'SDK' });
                    if (!(await q.waitUntil(() => q.cnt(VIAL_EMPTY) > e0, 6))) blocked.add(`${g.x},${g.z}`);
                }
                // The sink stands in Ulsquire's house: walk to the tile open() uses for his talk.
                if (q.has(VIAL_EMPTY)) await q.walk('sink', [{ x: ULSQUIRE.x, z: ULSQUIRE.z + 1, tol: 3 }]);
                for (let i = 0; i < 6 && q.has(VIAL_EMPTY) && vialsShort() > 0; i++) {
                    const sink = q.locAt(SINK.x, SINK.z) ?? q.findLoc((l: any) => l.id === SINK.id);
                    if (!sink) { await q.waitTicks(1); continue; }
                    const w0 = q.cnt(ITEM.vial);
                    await q.useOnLoc(VIAL_EMPTY, sink);
                    // fill_container_water changes the item before p_delay(0) releases the next input.
                    if (await q.waitUntil(() => q.cnt(ITEM.vial) > w0, 8)) await q.waitTicks(1);
                }
                console.log(`VIALS ${q.T()} water=${q.cnt(ITEM.vial)} empty=${q.cnt(VIAL_EMPTY)} short=${vialsShort()}`);
            }
            // 2. Serum 207: tarromin into the water, then the ashes (10, brew_potion.struct:286-300, herblore.rs2:16-17).
            // Only a brew at stage 5 sets stage 10. A held or banked serum does not, and below 10 a serum turns Razmire for
            // one tick only (razmire_keelgan.rs2:35-39), so brew one even when the pack already holds two.
            let brewed = 0;
            while (q.has(ITEM.tarromin) && q.has(ITEM.vial) && q.has(ITEM.ashes) && (brewed === 0 || q.cnt(3410) < 2)) {
                const u0 = q.cnt(ITEM.unf);
                await q.step('unf', () => q.useOnItem(ITEM.tarromin, ITEM.vial), () => q.cnt(ITEM.unf) > u0, 8, 3);
                await shut();
                const s0 = q.cnt(3410);
                await q.step('serum', () => q.useOnItem(ITEM.ashes, ITEM.unf), () => q.cnt(3410) > s0, 8, 3);
                await shut();
                brewed++;
            }
            q.milestone(10);
        }
        if (q.has(ITEM.book)) {
            await q.step('drop book', () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(ITEM.book)!, optionIndex: 5, reason: 'SDK' }), () => !q.has(ITEM.book), 6, 3);
            await shut();
        }

        // 3. Razmire: "What are all these shadow creatures?", "Yes, I'll dispatch those dark and evil creatures." (15,
        // razmire_keelgan.rs2:85-93,149-184).
        if (STAGE < 15) {
            const taken = () => q.sawText(/that's what i wanted to hear/i);
            for (let t = 0; t < 3 && !taken(); t++) {
                await open(`razmire 1.${t}`, 'razmire');
                let closed = 0;
                await chat([/what are all these shadow/i, /yes, i'll dispatch/i], () => {
                    closed = q.dialogOpen() ? 0 : closed + 1;
                    return taken() ? closed > 0 : closed >= 3;
                }, 80);
            }
            if (!taken()) await q.fail('Razmire did not give the task of the five shades');
            q.milestone(15);
        }

        if (STAGE < 45) await killShades(5, morttonShadesToKill(STAGE, 0));
        if (STAGE < 45) {
            if (q.cnt(ITEM.remains) < 5) await q.fail(`remains ${q.cnt(ITEM.remains)}`);
            console.log(`SHADES remains=${q.cnt(ITEM.remains)} tries=${kills} at ${q.T()}`);
            q.milestone(40);
        }

        // Room for the sets of one store trip.
        const junk = () => {
            const spare = q.inv().filter((it: any) => MORTTON_JUNK.includes(it.id));
            const logs = q.inv().filter((it: any) => it.id === ITEM.logs).slice(1);
            return [...spare, ...logs];
        };
        for (let i = 0; i < 6 && junk().length; i++) {
            await shut();
            for (const it of junk().slice(0, 5)) await q.s.direct({ type: 'dropItem', slot: it.slot, reason: 'SDK' });
            await q.waitTicks(1);
        }
        const clearShade = async () => {
            for (let k = 0; k < 3; k++) {
                const on = shadeOn() ?? (q.st()?.nearbyNpcs ?? []).find((n: any) => /^loar shade$/i.test(n.name) && (n.hp ?? 1) > 0 && n.distance <= 2);
                if (!on) break;
                await q.guard('clear shade');
                await q.s.direct({ type: 'interactNpc', npcIndex: on.index, optionIndex: q.opIndex(on, /attack/i), reason: 'SDK' });
                const idx = on.index;
                await q.waitUntil(() => !(q.st()?.nearbyNpcs ?? []).some((n: any) => n.index === idx && /loar/i.test(n.name) && (n.hp ?? 1) > 0), 40);
            }
        };

        // Kill attacking Loar shades and re-open if one closes Razmire's dialog mid-conversation.
        for (let t = 0; t < 4 && STAGE < 45 && !q.st()?.shop?.isOpen && q.cnt(ITEM.remains) > 3; t++) {
            await shut();
            await clearShade();
            await open(`razmire 2.${t}`, 'razmire');
            let closed = 0;
            await chat([/building store/i], () => {
                if (q.st()?.shop?.isOpen) return true;
                closed = q.dialogOpen() ? 0 : closed + 1;
                return closed >= 3;
            }, 60);
        }
        if (STAGE < 45) {
            if (q.cnt(ITEM.remains) > 3) await q.fail('razmire kept the remains');
            q.milestone(45);
        }
        await buy('store 1');

        // 6. Ulsquire sees a remains (47, ulsquire_shauncy.rs2:73-87).
        for (let t = 0; t < 4 && q.cnt(ITEM.remains) > 2; t++) {
            await shut();
            await clearShade();
            await open(`ulsquire 1.${t}`, 'ulsquire');
            let closed = 0;
            await chat([], () => {
                if (q.cnt(ITEM.remains) <= 2 && !q.dialogOpen()) return true;
                closed = q.dialogOpen() ? 0 : closed + 1;
                return closed >= 3;
            }, 40);
        }
        if (q.cnt(ITEM.remains) > 2) await q.fail('ulsquire kept the remains');
        q.milestone(47);
    } else if (STAGE < 50) {
        await buy('store 1');
    }
    // "What can you tell me about that temple?" sets 50 after the player's "How can you rebuild" line (:171-180).
    if (STAGE < 50) {
        let told = false;
        for (let t = 0; t < 3 && !told; t++) {
            await shut();
            await open(`ulsquire 2.${t}`, 'ulsquire');
            told = await chat([], () => q.sawText(/how can you rebuild a totally destroyed temple/i) && !q.dialogOpen(), 60,
                () => q.sawText(/how can you rebuild a totally destroyed temple/i) ? /^ok thanks/i : /about that temple/i);
            if (!told) console.log(`WARN ulsquire 2.${t} no temple talk at ${q.T()}`);
        }
        if (!told) await q.fail('ulsquire temple talk');
        q.milestone(50);
    }

    // 7. The temple: Repair on each wall until all 15 are templewall_10 (temple_repaired_p 100, flamtaer_temple.rs2:
    // 236-252); one build every 4 ticks (:21-46,155-156); the stages need %current_temple_build
    // (:138-153). A trip ends when the pack has no set left and the pool is under 100 (:27-33,64-66).
    // A build with all 15 walls up turns the broken altar (4092) into one that lights (4091) for 99 ticks (:91-93), and
    // walls of an old temple fall back alone. So the repair ends when the altar is ready, not when the walls are, and
    // starts again when the altar goes cold (live FastHaggis clicked Light on 4092 until the step failed).
    let trips = 1, ops = 0;
    const altar = () => q.findLoc((l: any) => l.x === ALTAR.x && l.z === ALTAR.z && l.id >= 4090 && l.id <= 4092);
    const altarState = () => morttonAltar(altar()?.id);
    const repairTemple = async () => {
        const wallAt = (x: number, z: number) => q.findLoc((l: any) => l.x === x && l.z === z && wallLevel(l.id) >= 0);
        const levels = () => WALLS.map(([x, z]) => wallLevel(wallAt(x, z)?.id ?? -1));
        await q.walk('to temple', [{ x: 3506, z: 3313, tol: 1 }]);
        console.log(`TEMPLE start levels=${levels().join(',')} repaired=${repairedP()} resources=${resourcesP()} sanctity=${sanctityP()} at ${q.T()}`);
        // The build total is one server counter. The least that it can be: this visit's own builds, and 150 for each %
        // repaired up to 25 (:236-240).
        const crafting = () => q.s.sdk.getSkill('Crafting')?.experience ?? 0;
        const crafting0 = crafting();
        let wall = -1;
        const nextWall = (lv: readonly number[]) => morttonNextWall(lv, Math.max(morttonBuildOf(crafting() - crafting0), 150 * Math.min(25, repairedP())),
            j => q.cheb(WALLS[j]![0], WALLS[j]![1]), wall);
        const hasSet = () => q.has(ITEM.plank) && q.has(ITEM.brick) && q.cnt(ITEM.paste) >= 5;
        // A build moved the stage to 60 (the message, :80-84), and the sanctity holds the 10% that the altar and the oil
        // need (:176,290) after the drain of 30 a 100 ticks (:160-164).
        const allowed = () => STAGE >= 60 || q.msgCount(/allowed to light the holy fire/i) > 0;
        const ready = () => allowed() && altarState() !== 'broken' && sanctityP() >= MORTTON_ALTAR_SANCTITY;
        for (let i = 0; i < 400 && !ready(); i++) {
            await q.guard('temple');
            if (!hasSet() && resourcesP() < 1) {
                // Out of resources: the next trip to the builders' store.
                trips++;
                await buy(`store ${trips}`);
                // Without a full set each more trip ends the same way: stop here and not after 400 rounds.
                if (!hasSet()) await q.fail(`store ${trips}: no full temple set, coins=${q.cnt(ITEM.coins)}`);
                await q.walk('to temple', [{ x: 3506, z: 3313, tol: 1 }]);
                continue;
            }
            const lv = levels();
            // One Repair click repeats by itself every 4 ticks (p_oploc(3), flamtaer_temple.rs2:18-60).
            let k = nextWall(lv);
            if (k < 0) {
                // All 15 at level 10: Repair still builds (stage and sanctity) without a wall change.
                k = 0;
            }
            const [wx, wz] = WALLS[k]!;
            const w = wallAt(wx, wz);
            if (!w) { await q.walk('to temple', [{ x: 3506, z: 3313, tol: 1 }]); continue; }
            const l0 = wallLevel(w.id);
            wall = k;
            if (q.dialogOpen()) {
                const d: any = q.s.sdk.getDialog();
                if (ops < 4) console.log(`WARN temple page: ${[d?.text ?? '', ...(d?.allComponents ?? []).map((c: any) => c.text ?? '')].filter(Boolean).join(' | ').slice(0, 300)}`);
                await shut();
            }
            await q.opLoc(w, q.opIndex(w, /repair/i));
            ops++;
            // Each repeat plays human_pickuptable, including a failed Crafting roll; flamtaer_temple.rs2:2 p_arrivedelay delays anim 1t.
            const interrupted = actionInterrupted(q.T(), MORTTON_TEMPLE_INTERRUPT_GRACE_TICKS);
            let prevX = q.pos()?.worldX ?? -1, prevZ = q.pos()?.worldZ ?? -1;
            await q.waitUntil(() => {
                const p = q.pos();
                const moved = !!p && (p.worldX !== prevX || p.worldZ !== prevZ);
                if (p) { prevX = p.worldX; prevZ = p.worldZ; }
                return (l0 !== 10 && nextWall(levels()) !== k)
                    || q.dialogOpen() || ready()
                    || (!hasSet() && resourcesP() < 1)
                    || interrupted(q.T(), moved || !q.near(wx, wz, 1) || p?.animId === 832);
            }, 60);
            if (i % 10 === 0) console.log(`TEMPLE ${q.T()} levels=${levels().join(',')} repaired=${repairedP()} resources=${resourcesP()} sanctity=${sanctityP()} sets=${q.cnt(ITEM.plank)}`);
        }
        if (!ready()) await q.fail(`temple ${repairedP()} allowed=${allowed()} altar=${altarState()}`);
        console.log(`TEMPLE done ops=${ops} trips=${trips} sanctity=${sanctityP()} altar=${altarState()} at ${q.T()}`);
        q.milestone(60);
    };

    // Razmire sells the planks of In Search of the Myreque: the next plank spawns are at the Barbarian Outpost.
    const nextQuestPlanks = async () => {
        const complete = (quest: RegExp) => questFlags((q.s as any).client)?.find(f => quest.test(f.name))?.state === 'complete';
        const planks = razmireVisitPlanks(razmirePlanks(complete(/^in search of the myreque$/i), q.inv(), q.s.bankView?.()),
            complete(/^horror from the deep$/i), 28 - q.inv().length, q.cnt(ITEM.coins));
        if (!planks || (q.T() >= curedUntil.razmire && !serum())) return;
        const had = q.cnt(ITEM.plank);
        await open('Myreque planks', 'razmire', 4);
        if (!q.st()?.shop?.isOpen) await chat([/open a store for me/i, /building store/i], () => !!q.st()?.shop?.isOpen, 40);
        if (q.st()?.shop?.isOpen) {
            try { await q.s.bot.buyFromShop(/^plank$/i, planks); }
            finally { await q.s.bot.closeShop(); }
            await q.waitUntil(() => q.cnt(ITEM.plank) >= had + planks, 4);
        }
        console.log(`MORTTON_PLANKS requested=${planks} held=${q.cnt(ITEM.plank)}`);
    };

    // 8. The altar lit with the tinderbox (flamtaer_temple.rs2:167-234); olive oil from Razmire's general store,
    // sanctified in the flame (65, :280-304); the sacred oil on the logs (70, mortton_pyre.rs2:1-42).
    // A death at 65 to 75 took the oil or the pyre logs: the altar gives the oil again (flamtaer_temple.rs2:280-304 from 60 on).
    if (STAGE < 80 && !first(ITEM.sacred) && !q.has(ITEM.pyreLogs)) {
        await shut();
        for (let t = 0; t < 6 && !first(ITEM.sacred); t++) {
            await shut();
            if (!first(ITEM.olive)) {
                await open('general store', 'razmire', 3);
                if (!q.st()?.shop?.isOpen) await chat([/open a store for me/i, /general store/i], () => !!q.st()?.shop?.isOpen, 40);
                await q.s.bot.buyFromShop(/^olive oil\(3\)$/i, 1);
                await q.waitUntil(() => !!first(ITEM.olive), 4);
                await q.s.bot.closeShop();
                await q.waitTicks(1);
                if (!first(ITEM.olive)) await q.fail('no olive oil at Razmire');
                // The cure of this visit pays for the planks too: a resumed quest may hold no dose for a visit at the end.
                await nextQuestPlanks();
            }
            if (!altar()) await q.walk('to temple', [{ x: 3506, z: 3313, tol: 1 }]);
            if (altarState() === 'broken' || sanctityP() < 10) { await repairTemple(); await shut(); }
            const a = altar();
            if (a && altarState() === 'ready') {
                await q.opLoc(a, q.opIndex(a, /light/i));
                await q.waitUntil(() => altarState() !== 'ready' || q.dialogOpen(), 20);
            }
            const lit = altar();
            if (lit && altarState() === 'lit') {
                q.milestone('altar');
                await q.useOnLoc(first(ITEM.olive)!, lit);
                await q.waitUntil(() => !!first(ITEM.sacred) || altarState() !== 'lit' || q.dialogOpen(), 12);
            }
            if (!first(ITEM.sacred)) console.log(`MORTTON_ALTAR_AGAIN try=${t + 1} altar=${altarState()} sanctity=${sanctityP()} at ${q.T()}`);
        }
        if (!first(ITEM.sacred)) await q.fail(`sacred oil altar=${altarState()} sanctity=${sanctityP()}`);
        await shut();
        q.milestone(65);
    }
    // From 70 a resume holds the pyre logs, or makes them again from the sacred oil and the logs.
    if (STAGE < 80 && !q.has(ITEM.pyreLogs) && (STAGE < 70 || first(ITEM.sacred))) {
        await q.step('pyre logs', () => q.useOnItem(first(ITEM.sacred)!, ITEM.logs), () => q.has(ITEM.pyreLogs), 8, 3);
        q.milestone(70);
    }

    // 9. A funeral pyre: the pyre logs (75), a remains, the tinderbox (80, mortton_pyre.rs2:44-209).
    if (STAGE < 80) {
        // A resume that lost its remains kills one more shade for the pyre.
        if (!q.has(ITEM.remains)) await killShades(1);
        await q.walk('to pyre', [{ x: PYRE.x + 1, z: PYRE.z + 1, tol: 1 }]);
        const pyreLoc = (ids: number[]) => q.findLoc((l: any) => ids.includes(l.id) && Math.abs(l.x - PYRE.x) <= 1 && Math.abs(l.z - PYRE.z) <= 1);
        // At 75 the logs may have left the pyre: held pyre logs go on again (mortton_pyre.rs2:44-91 takes them from 70).
        if (STAGE < 75 || (!pyreLoc([4094]) && q.has(ITEM.pyreLogs))) {
            await q.step('logs on pyre', () => q.useOnLoc(ITEM.pyreLogs, pyreLoc([4093]) ?? PYRE), () => !q.has(ITEM.pyreLogs), 12, 4);
            q.milestone(75);
        }
        await q.step('remains on pyre', () => { const p = pyreLoc([4094]); return p ? q.useOnLoc(ITEM.remains, p) : q.waitTicks(1); }, () => !!pyreLoc([4100]), 12, 4);
        await q.step('light pyre', () => { const p = pyreLoc([4100]); return p ? q.opLoc(p, q.opIndex(p, /light/i)) : q.waitTicks(1); }, () => !pyreLoc([4100]), 20, 4);
        q.milestone(80);
    }

    // 10. Ulsquire: "I've put the Shade's spirit to rest!" queues the completion (ulsquire_shauncy.rs2:106-110).
    await open('ulsquire 3', 'ulsquire');
    await chat([], () => questDone, 40);
    await shut();
    q.milestone(85);
    off();
    if (questDone) await nextQuestPlanks();
    await q.end(questDone, `qp=3 ops=${ops} trips=${trips}`);
} catch (e) { await q.fail(String(e)); }

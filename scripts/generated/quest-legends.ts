// Legends' Quest. Usage: bun scripts/generated/quest-legends.ts <main> [kitB=<main>b] [kitC=<main>c]
// Presets: <main> quest_legends (outside the guild gate), <kitB> quest_legends_kit_b, <kitC> quest_legends_kit_c (helpers
// that wait at the meeting tile 2816,2947 with the tradeable kits; each logs in when the main arrives). Every skill 99.
// LEG_FROM=B|C|D|E and LEG_TO=A|B|C|D|E run a slice: presets quest_legends_b, _c, _d, _e hold the state before that segment.
// Reward: 4 QP, 4 x 191,250 XP of the LEG_TRAIN skills (quests/quest_legends/scripts/radimus_erkle.rs2).
// Route, stages and dialogue answers are adapted from rs-stun-toolkit `legs/legends/seg-a.ts` to `seg-d.ts` (MIT,
// research/stun-toolkit-LICENSE.txt), which ran only in their lockstep sim, with rs2b0t `defs/legends/` (MIT) as a cross-check.
// Our SDK reads no varps, so every step gates on items, position and dialogue text.
//  A  0->5   Guard, Radimus, machete, ship and cart to Shilo, hack into the Kharazi jungle, map it, forester, Gujuo.
//  B  5->12  Cave, Ungadulu, golden bowl, blessing, pure water, trials, rune wall, 7 gems, Book of Binding, Nezikchened.
//  C 12->20  Seeds, the pool dries, bravery potion, winch, ledges, 3 heroes, crystal heart, boulder, Echned's dagger.
//  D 20->45  Viyeldi stabbed, Nezikchened again, sacred water, out, yommi tree, totem, heroes, final Nezikchened, gilded totem.
//  E 45->end Camelot teleport, Radimus, the training, quest complete.
import { openQuest } from './quest-lib';
import { boostSessionPrayer, type ProtectMode } from '../../packages/core/src/prayer-guard';
import { mealCount, mealForRoom, mealHeal, mealIds } from '../../packages/core/src/meals';
import { inferWeaponSpeedTicks } from '../../packages/core/src/weapon-speed';
import { inShiloVillage } from '../../packages/core/src/trip';
import { settle } from '../../packages/core/src/bot';
import { componentId } from '../../packages/core/src/logout';
import { ClientProt } from '../../vendor/rs-sdk/server/webclient/src/io/ClientProt';
import {
    LEGENDS_BLESS_KEEP_DOSES,
    LEGENDS_BLESS_MAX_PRAYER,
    LEGENDS_DRIVE_POST_DIALOG_TICKS,
    LEGENDS_KIT_HEAL,
    legendsGateWing,
    legendsLeavesFinal,
    LEGENDS_PRAYER_POTS,
    LEGENDS_RUNE_WALL,
    LEGENDS_SUPER_STRENGTH as SUPER_STR,
    legendsRockPocket,
    legendsBoostReserve,
    legendsDaggerThrown,
    legendsHoldPrayer,
    legendsSummonPrayer,
    legendsDoses,
    type LegendsSummon,
    createTrainingPicker,
    decideKharaziBeltStep,
    KHARAZI_JUNGLE_RECLICK_TICKS,
    LEGENDS_BOULDER_RECLICK_TICKS,
    quietBullroarerSpot,
    watchGujuoMeditation,
    LEGENDS_BARNABY,
    legendsGateLanding,
    legendsGuardToAsk,
    legendsGuildDone,
    shouldBurnLegendsBlessPrayer,
    shouldEquipLegendsFinalAxe,
    legendsFightLog,
    legendsFightTarget,
    inLegendsGemRoom,
    inKharaziBelt,
    inLegendsJungle,
    inLegendsLowerCaves,
    inLegendsOctagram,
    legendsCaveDepth,
    legendsCaveEscapeStep,
    legendsClock,
    legendsKitHeld,
    legendsOrbKeep,
    legendsOrbSpell,
    legendsDaggerStep,
    legendsFurnaceCrystals,
    legendsHeroesToFight,
    legendsJournalEntry,
    legendsJournalStage,
    legendsViyeldiDead,
    legendsBoulderApproachWaypoints,
    LEGENDS_YOMMI_MAX_REFILLS,
    planYommiSeedStep,
    recordLegendsDialogPage,
    LEGENDS_FINAL_HERO_READY_PATTERNS,
    isLegendsFinalHeroSummonLocked,
    LEGENDS_FIRE_SUMMON_RE,
    LEGENDS_WATER_SUMMON_RE,
    classifyLegendsFightRefusal,
} from '../../packages/workers/src/quest/legends-helpers';
import { relogHandle, relogWait, type QuestPrepHandle } from '../../packages/workers/src/quest/prep-utils';
import { readQuestJournalStage } from '../../packages/core/src/quest-journal';
import { questFlags } from '../../packages/core/src/quest-status';

const MAIN = process.argv[2]!;
const SOLO = process.env.LEG_SOLO === '1' || process.argv.includes('solo');
const KIT = { B: process.argv[3] ?? `${MAIN}b`, C: process.argv[4] ?? `${MAIN}c` };
const ORDER = ['A', 'B', 'C', 'D', 'E'];
let FROM = ORDER.indexOf(process.env.LEG_FROM ?? 'A');
const TO = ORDER.indexOf(process.env.LEG_TO ?? 'E');
// The journal stage that a started quest goes on from; 0 for a fresh run and for a preset (LEG_FROM). The tile, the pack and
// this stage say which steps are done: a stopped run stands at any of them.
let AT = 0;
let journal = '';
// LEG_PREP_ONLY=1 (with solo) runs only the solo prep (legends-prep.ts prepSoloSegA) and passes at the guild gate.
const PREP_ONLY = process.env.LEG_PREP_ONLY === '1';
const TRAIN = (process.env.LEG_TRAIN ?? 'Attack,Defence,Strength,Hitpoints').split(',').map(k => k.trim()).filter(Boolean);
const loadPrep = () => import('../../packages/workers/src/quest/legends-prep');

const ITEM = {
    map: 714, comp: 715, machete: 975, axe: 1359, bull: 716, scim: 1333, shark: 385, papyrus: 970, charcoal: 973, coins: 995, logs: 1511, rock: 1480,
    bar: 2357, hammer: 2347, lockpick: 1523, pick: 1275, soul: 566, mind: 558, earth: 557, law: 563, air: 556, water: 555, cosmic: 564,
    bowl: 721, bowlBless: 722, bowlPure: 726, reed: 727, book: 730, seeds: 735, seedsGerm: 736, weedU: 1525, weed: 1526, ardrigalU: 1527, ardrigal: 1528,
    vialWater: 227, vial: 229, weedSol: 737, ardrigalSol: 738, bravery: 739, rope: 954, orb: 567, crystalA: 741, crystalB: 742, crystalC: 743, heart: 744, heartGlow: 745,
    dagger: 746, daggerDone: 747, holyforce: 748, hat: 740, totem: 749, gift: 750,
};
const GEMS: Array<[number, number, number]> = [[1611, 2771, 9303], [1609, 2764, 9309], [1605, 2757, 9297], [1603, 2767, 9289], [1601, 2774, 9287], [1607, 2781, 9291], [1613, 2772, 9295]];
const PRAYER_POT = [...LEGENDS_PRAYER_POTS].reverse();
const SUPER_ATT = [149, 147, 145, 2436];
const NPC = { guards: [398, 399], radimus: 400, foresters: [401, 402], barnaby: 381, hajedy: 510, gujuo: 928, ungadulu: 929, nez: 934, viyeldi: 935, san: 936, irvig: 937, ranalph: 938, boulder: 939, echned: 940, deathwing: 79 };
const ANIMALS = [48, 143, 931];
const JUNGLE = [2887, 2889, 2890, 2892, 2893];
const PFM = 14;
const FIGHT_NAMES: Record<number, string> = { [NPC.nez]: 'nez', [NPC.san]: 'san', [NPC.irvig]: 'irvig', [NPC.ranalph]: 'ranalph', [NPC.viyeldi]: 'viyeldi' };
type Tile = { x: number; z: number };
type L = { id: number; x: number; z: number };
const loc = (id: number, x: number, z: number): L => ({ id, x, z });
const LOC = {
    gate: loc(2391, 2728, 3349), door: loc(2896, 2728, 3373), cupboard: loc(2885, 2724, 3370),
    shiloWood: loc(2262, 2867, 2952), shiloMetal: loc(2259, 2875, 2952), shiloCart: loc(2216, 2877, 2951),
    caveRock: loc(2902, 2782, 2935), caveExit: loc(2903, 2773, 9342), fireWall: loc(2908, 2788, 9326), fireWallN: loc(2908, 2795, 9333),
    bookcase: loc(2911, 2795, 9339), crevice: loc(2918, 2799, 9341), lockGate: loc(2913, 2809, 9332), lockGateL: loc(2912, 2810, 9332),
    boulder1: loc(2919, 2809, 9327), boulder2: loc(2920, 2809, 9323), boulder3: loc(2921, 2809, 9319), strGate: loc(2923, 2809, 9314), strGateL: loc(2922, 2810, 9314),
    jagged: loc(2926, 2789, 9295), markIn: loc(2927, 2779, 9305), markOut: loc(2927, 2776, 9303), magicGate: loc(2930, 2762, 9313), magicGateN: loc(2930, 2762, 9317),
    reeds: loc(2944, 2836, 2916), pool: loc(2942, 2837, 2915), anvil: loc(2783, 2790, 3101), vine: loc(2575, 2760, 3014), palm: loc(2577, 2870, 3115),
    winch: loc(2934, 2759, 9329), winchRope: loc(2935, 2759, 9329), rope: loc(2958, 2377, 4711), furnace: loc(2966, 2426, 4726), eyeRock: loc(2965, 2410, 4715),
    recess: loc(2969, 2422, 4691), barrier: loc(2971, 2421, 4690), pole: loc(2936, 2793, 2908),
};
const EXIT = /^(Ok,? thanks?|Thanks|Goodbye|Bye|No,? thanks|Nothing|Never ?mind|No, I'm having second thoughts|I'll be going)/i;
const MEET = { x: 2816, z: 2947 };
const GUJUO_SPOT = { x: 2815, z: 2935 };                     // inside kharazi_jungle, usually no animal within 10 tiles
const exact = (n: string) => new RegExp(`^${n}$`, 'i');
const SOIL = { x: 2778, z: 2916 };

type Q = Awaited<ReturnType<typeof openQuest>>;
const helpers: Q[] = [];
const openLegends = (session?: Q['s']) => openQuest({
    ...(session ? { session, ownsSession: true } : {}), cap: 12000, eatAt: 55, food: [...mealIds()], burst: true, others: () => helpers.map(h => h.s),
});
let handle: Q = await openLegends();
const login = relogHandle<Q & Pick<QuestPrepHandle, 'relogWait'>>(handle);
const q = login.q;
let relogs = 0, played = 0;
try {
    const x = () => q.pos()?.worldX ?? 0;
    const z = () => q.pos()?.worldZ ?? 0;
    const tick = () => q.s.tick();
    const open = () => q.dialogOpen();
    const worn = (id: number) => (q.st()?.equipment ?? []).some((e: any) => e?.id === id);
    const free = () => 28 - q.inv().length;
    const hpMax = () => q.s.sdk.getSkill('Hitpoints')?.baseLevel ?? 99;
    const prMax = () => q.s.sdk.getSkill('Prayer')?.baseLevel ?? 99;
    const prayer = () => q.st()?.prayers?.prayerPoints ?? 0;
    const pfmOn = () => !!q.st()?.prayers?.activePrayers?.[PFM];
    // Page text and game messages with a mark: a later step must not match an earlier page.
    const texts: string[] = [];
    let lastText = '', clock = legendsClock(), hp0 = q.hp(), questDone = false;
    const watchTexts = () => q.s.onTick(() => {
        const d: any = q.s.sdk.getDialog();
        const t = d?.isOpen ? [d.text ?? '', ...(d.allComponents ?? []).map((c: any) => c.text ?? '')].filter(Boolean).join(' ') : '';
        lastText = recordLegendsDialogPage(texts, lastText, t);
        for (const m of (q.st()?.gameMessages ?? []).slice(-4)) { const k = `#${m.tick}:${m.text}`; if (!texts.slice(-40).includes(k)) texts.push(k); }
        const h = q.hp(); if (h < hp0) clock.lastHit = tick(); hp0 = h;
        if (q.msgCount(/quest complete|completed the.*legends/i) > 0) questDone = true;
    });
    watchTexts();
    const waitLoggedOut = async (label: string, ticks: number): Promise<boolean> => {
        const old = handle, online = old.T();
        const session = await relogWait(old.s, label, ticks);
        if (!session) return false;
        await old.dispose().catch(() => undefined);
        handle = await openLegends(session);
        login.swap(Object.assign(handle, { relogWait: waitLoggedOut }));
        clock = legendsClock();
        hp0 = q.hp();
        watchTexts();
        relogs++;
        played += online;
        return true;
    };
    q.relogWait = waitLoggedOut;
    const mark = () => texts.length;
    const seen = (re: RegExp, m: number) => texts.slice(m).some(t => re.test(t));
    const npcsOf = (ids: number[]): any[] => (q.st()?.nearbyNpcs ?? []).filter((n: any) => ids.includes(n.id)).sort((a: any, b: any) => a.distance - b.distance);
    const ground = (id: number): any => (q.st()?.groundItems ?? []).filter((g: any) => g.id === id).sort((a: any, b: any) => a.distance - b.distance)[0];
    const owns = (id: number) => q.has(id) || worn(id);
    const live = (l: L, ids = [l.id]) => q.findLoc((k: any) => k.x === l.x && k.z === l.z && ids.includes(k.id)) ?? l;
    const attack = (n: any) => q.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: n.optionsWithIndex?.find((o: any) => /attack/i.test(o.text))?.opIndex ?? 2, reason: 'SDK' });
    const talkTo = (n: any) => q.talkTo(n);
    const held1 = (id: number) => q.s.direct({ type: 'useInventoryItem', slot: q.slot(id)!, optionIndex: 1, reason: 'SDK' });
    const dropIds = async (ids: number[]) => {
        for (let i = 0; i < 16; i++) {
            const it = q.inv().find((e: any) => ids.includes(e.id));
            if (!it) return;
            await q.guard('drop');
            await q.s.direct({ type: 'dropItem', slot: it.slot, reason: 'SDK' });
            await q.waitTicks(1);
        }
    };
    const pots = () => PRAYER_POT.filter(id => q.has(id)).length;
    const drinkPrayer = async () => { const p = PRAYER_POT.find(id => q.has(id)); if (p) { const before = prayer(); await held1(p); await q.waitUntil(() => prayer() > before, 5); } };
    const pfm = async (on: boolean) => {
        if (process.env.PRAYER_GUARD !== '0') return;
        if (pfmOn() !== on && (!on || prayer() > 0)) await q.s.direct({ type: 'togglePrayer', prayerIndex: PFM, reason: 'SDK' });
    };
    // A slot for the next item: rocks, logs and coins go first, then food.
    const room = async (n: number) => {
        await dropIds([ITEM.logs, ITEM.rock]);
        for (let k = 0; k < 12 && free() < n; k++) {
            if (q.has(ITEM.coins)) await dropIds([ITEM.coins]);
            else {
                const fid = mealForRoom(q.inv());
                if (fid !== undefined) { await held1(fid); await q.waitTicks(3); }
            }
        }
        if (free() < n) await q.fail(`room ${n}: ${free()} free`);
    };
    const topUp = async (hpFrac: number, prFrac: number) => {
        for (let k = 0; k < 10; k++) {
            const fid = mealIds().find(id => q.has(id));
            if (q.hp() < hpMax() * hpFrac && fid !== undefined) await held1(fid);
            else if (prayer() < prMax() * prFrac && pots()) await drinkPrayer();
            else return;
            await q.waitTicks(3);
        }
    };
    const summonPlan = (fight: LegendsSummon) => legendsSummonPrayer(fight, prMax(), prayer(), id => q.cnt(id));
    const prepareSummon = async (fight: LegendsSummon) => (await loadPrep()).prepareLegendsSummon(q as any, fight);
    // Answers pages until ok(): the first pattern in list order wins, an unplanned menu takes its exit. `start` is sent every
    // `every` ticks while no page is open. A page that stays open for 8 ticks with no change is closed.
    const drive = async (label: string, pats: RegExp[] | (() => RegExp[]), ok: () => boolean, ticks: number, start?: () => unknown, every = 6, postDialog = LEGENDS_DRIVE_POST_DIALOG_TICKS): Promise<boolean> => {
        const end = tick() + ticks;
        let last = -99, lastDialogAt = -99, sig = '', click = -99, page = '', since = tick();
        while (tick() < end) {
            await q.guard(label);
            if (ok()) return true;
            const d: any = q.s.sdk.getDialog();
            if (d?.isOpen) {
                lastDialogAt = tick();
                const now = `${d.pageId ?? ''}|${d.text ?? ''}`;
                if (now !== page) { page = now; since = tick(); }
                if (tick() - since >= 8) { await q.s.direct({ type: 'closeModal', reason: 'SDK' }); since = tick(); last = -99; await q.waitTicks(1); continue; }
                if (!d.isWaiting) {
                    const opts = (d.options ?? []).filter((o: any) => !/click here to continue/i.test(o.text));
                    if (opts.length) {
                        const s = opts.map((o: any) => o.text).join('|');
                        if (s !== sig || tick() - click >= 4) {
                            let pick: any;
                            for (const re of typeof pats === 'function' ? pats() : pats) { pick = opts.find((o: any) => re.test(o.text)); if (pick) break; }
                            if (!pick) { console.log(`WARN ${label}: unplanned menu ${s}`); pick = opts.find((o: any) => EXIT.test(o.text)); }
                            if (pick) await q.s.sdk.sendClickDialog(pick.index); else await q.s.direct({ type: 'closeModal', reason: 'SDK' });
                            sig = s; click = tick();
                        }
                    } else await q.s.sdk.sendClickDialog(0);
                }
            } else if (start && !(q.st() as any)?.player?.delayed && tick() - last >= every && tick() - lastDialogAt >= postDialog) { last = tick(); await start(); last = tick(); if (ok()) return true; }
            await q.waitTicks(1);
        }
        return ok();
    };
    const must = async (label: string, r: boolean | Promise<boolean>) => { if (!(await r)) await q.fail(label); };
    const shut = () => drive('pages', [], () => !open(), 15);
    const walk = (label: string, t: Tile, tol = 0) => q.walk(label, [{ ...t, tol }]);
    const opL = (l: L, op = 1, ids?: number[]) => q.opLoc(live(l, ids), op);
    const useL = (item: number, l: L, ids?: number[]) => q.useOnLoc(item, live(l, ids));
    const opUntil = (label: string, l: L, op: number, ok: () => boolean, pats: RegExp[] = [], ticks = 60, every = 6, ids?: number[]) =>
        must(label, drive(label, pats, ok, ticks, () => opL(l, op, ids), every));
    const useUntil = (label: string, item: number, l: L, ok: () => boolean, pats: RegExp[] = [], ticks = 40, every = 6, ids?: number[]) =>
        must(label, drive(label, pats, ok, ticks, () => q.has(item) ? useL(item, l, ids) : undefined, every));
    const useItems = (label: string, a: number, b: number, ok: () => boolean, ticks = 20) => must(label, drive(label, [], ok, ticks, () => q.useOnItem(a, b), 4));

    // ---- Survival ----
    const selfTarget = () => {
        const slot = (q.s as any).client?.selfSlot;
        return Number.isSafeInteger(slot) ? 32768 + (slot as number) : -1;
    };
    const attackers = () => npcsOf(ANIMALS).filter(n => n.hp !== 0 && (clock.ignoredUntil.get(n.index) ?? 0) <= tick()
        && ((selfTarget() >= 0 && n.targetIndex === selfTarget() && n.distance <= 3) ||
            (n.distance <= 1 && n.targetIndex === -1 && tick() - clock.lastHit < 6)));
    const fightOff = async (label: string) => {
        let last = -100, xp0 = q.xp('Hitpoints'), progress = tick();
        for (let j = 0; j < 200 && !open(); j++) {
            await q.guard(label);
            const a = attackers()[0];
            if (!a && tick() - clock.lastHit >= 6) break;
            if (q.xp('Hitpoints') !== xp0 || clock.lastHit === tick()) { xp0 = q.xp('Hitpoints'); progress = tick(); }
            if (a && tick() - progress >= 20) { clock.ignoredUntil.set(a.index, tick() + 8); break; }
            if (a && tick() - last >= 4) { last = tick(); await attack(a); }
            await q.waitTicks(1);
        }
    };
    const coverPfm = (mode?: ProtectMode) => q.prayerGuardOn() && (q.s.sdk.getSkill('Prayer')?.baseLevel ?? 1) >= 43 ? q.protectPrayer(PFM, mode) : null;
    const withPfm = async <T>(fn: () => Promise<T>, mode?: ProtectMode): Promise<T> => {
        const h = coverPfm(mode);
        try { return await fn(); } finally { h?.release(); }
    };
    // Melee until done(): nearest of ids, or one locked instance; Protect from Melee, prayer and boost upkeep.
    // Each NPC instance prints a LEGENDS_FIGHT_PHASE line when it leaves the view, and the fight a LEGENDS_FIGHT_END line.
    const fight = async (label: string, ids: number[], done: () => boolean, ticks: number, o: { home?: Tile; boost?: boolean; summonMark?: number; leave?: () => boolean } = {}) => withPfm(async () => {
            if (q.st()?.combatStyle?.currentStyle !== 1 && typeof q.s.sdk.sendSetCombatStyle === 'function') {
                await q.s.sdk.sendSetCombatStyle(1);
            }
            const weapon: any = (q.st()?.equipment ?? []).find((e: any) => e?.slot === 3);
            const weaponTicks = inferWeaponSpeedTicks(weapon?.id, weapon?.name);
            const phases = legendsFightLog(label, FIGHT_NAMES, tick(), weaponTicks);
            const offPhases = q.s.onTick(() => { for (const l of phases.observe(tick(), npcsOf(ids), q.st()?.combatEvents ?? [])) console.log(l); });
            let held: ReturnType<typeof coverPfm> = null, target = -1;
            const boost = q.prayerGuardOn() ? boostSessionPrayer(q.s.sdk, () => {
                const foe = npcsOf(ids).find(n => n.index === target);
                return legendsBoostReserve(label, foe && FIGHT_NAMES[foe.id], foe?.healthPercent);
            }) : null;
            try {
            let last = -100, sip = -100, nezSummonStart = -1, lastNezTick = -100, nezFaithAt = -1;
            let lastAttacked = -1, refuseMark = mark();
            const refusedUntil = new Map<number, number>();
            const npcFirstSeen = new Map<string, number>();
            for (let t = 0; t < ticks && !done(); t++) {
                await q.guard(label);
                if (o.leave?.()) return;
                if (texts.length > refuseMark) {
                    const fresh = texts.slice(refuseMark);
                    refuseMark = texts.length;
                    if (lastAttacked >= 0) {
                        for (const line of fresh) {
                            const cd = classifyLegendsFightRefusal(line);
                            if (cd !== null) {
                                refusedUntil.set(lastAttacked, tick() + cd);
                                if (target === lastAttacked) { target = -1; last = -100; }
                            }
                        }
                    }
                }
                const d: any = q.s.sdk.getDialog();
                const playerDelayed = Boolean((q.st() as any)?.player?.delayed);
                if (!playerDelayed && prayer() < 6 && tick() - sip >= 3 && pots()) { sip = tick(); await drinkPrayer(); }
                if (d?.isOpen && !d.isWaiting) { await q.s.sdk.sendClickDialog(0); await q.waitTicks(1); continue; }
                if (process.env.PRAYER_GUARD === '0' && !pfmOn() && prayer() > 0) await pfm(true);
                if (!playerDelayed && o.boost && tick() - sip >= 3) {
                    const boost = (k: string, pots2: number[]) => { const s: any = q.s.sdk.getSkill(k); return s && s.level - s.baseLevel < 8 ? pots2.find(id => q.has(id)) : undefined; };
                    const b = boost('Attack', SUPER_ATT) ?? boost('Strength', SUPER_STR);
                    if (b) { sip = tick(); await held1(b); }
                }
                const n = legendsFightTarget(npcsOf(ids), target, (q.s.client as { selfSlot?: number })?.selfSlot, q.st()?.tick ?? tick(), refusedUntil);
                if (n && n.index !== target) { target = n.index; last = -100; }
                if (o.summonMark !== undefined) {
                    if (legendsHoldPrayer(n, n?.id === NPC.nez && nezFaithAt < 0, n?.id === NPC.nez)) held ??= coverPfm('steady');
                    else { held?.release(); held = null; }
                }
                if (!n) { if (o.home && !q.near(o.home.x, o.home.z, 3) && t % 10 === 0) await walk(`${label} home`, o.home, 2); await q.waitTicks(1); continue; }
                const npcKey = `${n.id}:${n.index}`;
                const firstSeenTick = npcFirstSeen.get(npcKey) ?? tick();
                if (!npcFirstSeen.has(npcKey)) npcFirstSeen.set(npcKey, firstSeenTick);
                // nezikchened.rs2:115-150 holds p_delay through summon_nezi_part3 until 2 ticks after
                // "Your faith will help you little here." (p_delay(1)); skip attacking Nezikchened during that chant.
                let nezLocked = false;
                if (n.id === NPC.nez && o.summonMark !== undefined && seen(/defile my sanctuary|screams in rage/i, o.summonMark)) {
                    if (nezSummonStart < 0 || tick() - lastNezTick > 5) nezSummonStart = tick();
                    lastNezTick = tick();
                    if (nezFaithAt < 0 && seen(/Your faith will help you little here/i, o.summonMark)) nezFaithAt = tick();
                    nezLocked = (nezFaithAt < 0 || tick() - nezFaithAt < 2) && tick() - nezSummonStart < 35;
                }
                const heroReadyRe = LEGENDS_FINAL_HERO_READY_PATTERNS[n.id];
                if (!nezLocked && isLegendsFinalHeroSummonLocked({
                    npcId: n.id,
                    hasSummonMark: o.summonMark !== undefined,
                    firstSeenTick,
                    nowTick: tick(),
                    sawReadyMessage: heroReadyRe !== undefined && o.summonMark !== undefined && seen(heroReadyRe, o.summonMark),
                })) {
                    nezLocked = true;
                }
                const alreadyEngaged = Boolean((q.st() as any)?.player?.combat?.inCombat) && n.distance <= 1;
                // Until the first hit lands, every 2 ticks: an attack sent inside a summon's p_delay is dropped
                // (OpNpcHandler: no input while delayed), and the 10 or 25 tick wait after it cost each new NPC of the
                // final fight up to 23 ticks before its first hit.
                const every = n.distance > 1 ? 4 : !phases.struck(n.index) ? 2 : alreadyEngaged ? 25 : 10;
                if (!nezLocked && tick() - last >= every) { last = tick(); lastAttacked = n.index; await attack(n); }
                await q.waitTicks(1);
            }
            } finally {
                held?.release();
                boost?.release();
                (offPhases as any)?.();
                for (const l of phases.end()) console.log(l);
            }
            await pfm(false);
            if (!done()) await q.fail(`${label}: fight not done`);
    }, () => legendsDaggerThrown(q.st()));

    // ---- Jungle ----
    const jungleAt = (cx: number, cz: number) => q.findLoc((l: any) => JUNGLE.includes(l.id) && l.x === cx && l.z === cz);
    const canWalkTo = (tx: number, tz: number): boolean => {
        try {
            const r = q.s.sdk.findPath(tx, tz);
            return Boolean(r?.success && r?.reachedDestination);
        } catch {
            return false;
        }
    };
    const hack = async (label: string, cx: number, dir: -1 | 1, untilZ: number) => {
        for (let g = 0; g < 32; g++) {
            await q.guard(label);
            const z0 = z();
            const step = decideKharaziBeltStep(q.st()?.nearbyLocs ?? [], { x: x(), z: z0 }, cx, dir, untilZ, canWalkTo);
            if (step.kind === 'done') return;
            if (step.kind === 'align') { await q.dash(`${label} column`, step.x, step.z, 0, 15); continue; }
            if (step.kind === 'walk') { await q.dash(`${label} step`, step.x, step.z, 0, 10); continue; }
            if (step.kind === 'wait_respawn') { await q.waitUntil(() => Boolean(jungleAt(step.x, step.z)) || canWalkTo(step.x, step.z), 10); continue; }
            const l = step.loc;
            if (attackers().length) await fightOff(label);
            let moved = false;
            // The click repeats each KHARAZI_JUNGLE_RECLICK_TICKS, within the same 112-tick limit for one plant.
            for (let k = 0; k * KHARAZI_JUNGLE_RECLICK_TICKS < 112 && !moved; k++) {
                if (open()) await shut();
                const m = mark();
                await q.opLoc(l, 1);
                await q.waitUntil(() => (z() - z0) * dir >= 1 || seen(/blocked off|need an axe|need a machete|lost in this jungle/i, m) || !jungleAt(l.x, l.z), KHARAZI_JUNGLE_RECLICK_TICKS);
                if (seen(/need an axe|need a machete|lost in this jungle/i, m)) await q.fail(`${label}: axe, machete or notes missing`);
                if (seen(/blocked off/i, m)) { await q.waitTicks(Math.min(4 + 2 * k, 18)); continue; }
                moved = (z() - z0) * dir >= 1 || !jungleAt(l.x, l.z);
            }
            if (!moved) await q.fail(`${label}: chop ${l.x},${l.z}`);
        }
        await q.fail(`${label}: too many steps`);
    };
    const inCave = () => z() > 9000;
    const inLowerCaves = () => inLegendsLowerCaves({ x: x(), z: z(), level: q.lvl() });
    const inJungle = () => inLegendsJungle({ x: x(), z: z(), level: q.lvl() });
    // Through the belt at `column`. A run that stopped between the trees goes on in the column that it stands in.
    const crossBelt = async (label: string, column: number, dir: -1 | 1) => {
        const between = inKharaziBelt({ x: x(), z: z(), level: q.lvl() }), cx = between ? x() : column;
        if (!between) await walk(`${label} belt`, { x: column, z: dir > 0 ? 2936 : 2940 });
        await hack(label, cx, dir, dir > 0 ? 2940 : 2936);
        await dropIds([ITEM.logs]);
    };
    const beltNorth = async (label: string, column = 2816) => { if (inJungle()) await crossBelt(label, column, 1); };
    const beltSouth = async (label: string, column = 2816) => {
        if (inCave() || inLowerCaves() || (inJungle() && z() <= 2936)) return;
        if (AT) await toBelt(column);
        await crossBelt(label, column, -1);
    };
    const crossPlank = async () => {
        for (let i = 0; i < 8 && q.lvl() !== 0; i++) {
            await q.guard('plank');
            if (open()) { await shut(); continue; }
            const p = q.findLoc((l: any) => /^gangplank$/i.test(l.name));
            if (!p) { await q.waitTicks(2); continue; }
            await q.opLoc(p, q.opIndex(p, /cross/i));
            await q.waitUntil(() => q.lvl() === 0, 10);
        }
    };
    // Off the ship and out of Shilo Village, whose gates the route data has no edge for.
    const toOpenGround = async () => {
        if (q.lvl() === 1 && q.near(2775, 3234, 8)) await crossPlank();
        if ((x() >= 2868 && x() < 2880 && z() >= 2949 && z() <= 2954) || (q.near(2850, 2965, 40) && canWalkTo(2866, 2952))) await (await loadPrep()).exitShiloVillage(q as any);
    };
    const toBelt = async (column: number) => {
        await toOpenGround();
        if (!inJungle() && q.cheb(column, 2940) > 60) await q.travel('to the jungle belt', { x: column, z: 2941, tol: 3 });
    };
    // The swing: every oomlie bird, savage and wolf within 10 tiles rolls 1/6 to take a dislike, then 5/6 Gujuo. A swing within 8
    // ticks of a hit or an eat is "too busy". Gujuo walks up and opens the talk himself; a click during his walk sets both walking.
    const gujuo = async (label: string, pats: RegExp[], ok: () => boolean, ticks: number) => {
        if (AT && !q.has(ITEM.bull)) {
            await takeBullroarer();
            await beltSouth(`${label} in`, 2819);
        }
        await walk(`${label} spot`, GUJUO_SPOT, 0);
        const meditating = label === 'bless' ? watchGujuoMeditation(texts) : undefined;
        const start = async () => {
            const a = attackers()[0];
            if (a) return fightOff(label);
            if (meditating?.(tick()) || tick() - clock.lastHit < 13) return;
            const g = npcsOf([NPC.gujuo])[0];
            if (!g) clock.gujuoAt = -1; else if (clock.gujuoAt < 0) clock.gujuoAt = tick();
            if (g && (g.distance <= 2 || tick() - clock.gujuoAt >= 9)) return talkTo(g);
            if (g) return;
            const spot = quietBullroarerSpot(npcsOf(ANIMALS));
            if (!q.near(spot.x, spot.z, 0)) return q.s.direct({ type: 'walkTo', x: spot.x, z: spot.z, running: true, reason: 'SDK' });
            if (tick() - clock.lastSwing >= 10) { clock.lastSwing = tick(); return held1(ITEM.bull); }
        };
        await must(label, drive(label, pats, ok, ticks, start, 3));
    };
    const meet = async (who: 'B' | 'C') => {
        await walk(`meet ${who}`, MEET, 1);
        const name = KIT[who];
        const h = await openQuest({ name, cap: 2000, burst: true, others: () => [q.s] });
        helpers.push(h);
        if (!(await h.waitUntil(() => (h.st()?.nearbyPlayers ?? []).some((p: any) => p.name.toLowerCase() === MAIN.toLowerCase()), 20))) await q.fail(`kit ${who}: helper does not see the main`);
        const names = [...new Set(h.inv().map((i: any) => i.name as string))];
        console.log(`NOTE kit ${who}: free ${free()}, helper gives ${names.join(', ')}`);
        const want = h.inv().length;
        const serve = q.s.bot.serveTrades({ from: exact(name), maxTrades: 1, timeout: 60_000 });
        const give = await h.s.bot.trade(exact(MAIN), { give: names.map(n => ({ item: exact(n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), amount: -1 })), timeout: 60_000 });
        await serve;
        if (!give.success || h.inv().length > 0) await q.fail(`kit ${who}: trade ${JSON.stringify(give).slice(0, 200)} left ${h.inv().length}/${want}`);
        // An idle helper trips the 900-tick no-progress stop, so it logs out here.
        await h.dispose();
        helpers.splice(helpers.indexOf(h), 1);
        const lines: string[] = [];
        if (!(await settle([h.s], true, 'kit traded', { log: l => lines.push(l) }))) await q.fail(`kit ${who}: helper logout not confirmed: ${lines.filter(l => /LOGOUT|WARN/.test(l)).join(' / ')}`);
        q.milestone(`kit ${who}`);
    };

    // The forester north of the belt copies the finished map and gives the bullroarer.
    const takeBullroarer = async () => {
        if (q.has(ITEM.bull)) return;
        await beltNorth('out 2819', 2819);
        if (AT) await toBelt(2819);
        await dropIds([ITEM.logs, ITEM.papyrus, ITEM.charcoal]);
        if (AT) await walk('foresters', { x: 2819, z: 2941 }, 2);
        await must('forester', drive('forester', [/^Yes, go ahead make a copy!$/], () => q.has(ITEM.bull) && !open(), 160, () => {
            const n = npcsOf(NPC.foresters)[0]; return n ? q.useOnNpc(ITEM.comp, n) : undefined;
        }, 8));
        q.milestone('bullroarer');
    };
    const questFlag = () => questFlags((q.s as any).client)?.find(f => /^legends'? quest$/i.test(f.name))?.state ?? 'unknown';
    const questStarted = () => questFlag() === 'started';
    // The notes and the machete from the guild, the way to Shilo, and the map of the jungle.
    const mapTheJungle = async () => {
        if (!legendsGuildDone(q.has)) {
            if (AT && q.cheb(2728, 3350) > 30) await q.travel('to legends guild gate', { x: 2728, z: 3346, tol: 2 });
            // legends_guard.rs2:98-107 runs ~forcemove(2729,3348) + p_delay(0) + p_teleport(2728,3350) (5 ticks after if_close).
            // The guard only nods at a player whose quest has started, and the gate opens by hand (legends_gate.rs2).
            if (z() < 3350 && questStarted()) await opUntil('guild gate', LOC.gate, 1, () => legendsGateLanding(x(), z()) && !open(), [], 40, 6);
            if (z() < 3350) await must('guard', drive('guard', [/^What is this place\?$/, /^Can I go on the quest\?$/, /^Yes, I'd like to talk to Grand Vizier Erkle\.$/],
                () => legendsGateLanding(x(), z()) && !open(), 120, () => { const n = legendsGuardToAsk(npcsOf(NPC.guards)); return n ? talkTo(n) : undefined; }, 6, 6));
            q.milestone('gate');
            await walk('study', { x: 2725, z: 3369 }, 1);
            if (!q.has(ITEM.map) && !q.has(ITEM.comp)) await must('radimus', drive('radimus', [/^Yes actually, what's involved\?$/, /^Yes, it sounds great!$/, /^Terrible, I lost my map of the Kharazi Jungle\.$/, /^Yes, I'll pay for it\.$/], () => q.has(ITEM.map) && !open(), 120, () => { const n = npcsOf([NPC.radimus])[0]; return n ? talkTo(n) : undefined; }));
            q.milestone('notes');
            for (let k = 0; k < 8 && !q.has(ITEM.machete); k++) {
                await q.guard('cupboard');
                const openC = q.findLoc((l: any) => l.x === LOC.cupboard.x && l.z === LOC.cupboard.z && l.id === 2886);
                await q.s.direct({ type: 'walkTo', x: 2725, z: k % 2 ? 3371 : 3370, running: true, reason: 'SDK' });
                await q.waitTicks(3);
                await q.opLoc(openC ?? live(LOC.cupboard), openC ? 2 : 1);
                await q.waitUntil(() => q.has(ITEM.machete) || open() || (!openC && !!q.findLoc((l: any) => l.id === 2886)), 8);
                if (open()) await shut();
            }
            if (!q.has(ITEM.machete)) await q.fail('no machete');
            q.milestone('machete');
            await walk('gate inside', { x: 2728, z: 3350 }, 0);
            await opUntil('gate out', LOC.gate, 1, () => z() <= 3349, [], 40, 6);
        }
        const sailed = x() >= 2740 && z() < 3240, supplied = q.has(ITEM.comp) || (q.has(ITEM.papyrus) && q.has(ITEM.charcoal));
        if (!sailed) {
            await walk('to barnaby', { ...LEGENDS_BARNABY }, 3);
            await must('barnaby', drive('barnaby', [/^yes please/i], () => q.lvl() === 1 && q.near(2775, 3234, 8), 60, () => { const n = npcsOf([NPC.barnaby])[0]; return n ? talkTo(n) : undefined; }));
            await crossPlank();
        }
        if (!sailed || (z() > 3150 && !inJungle())) {
            await walk('to hajedy', { x: 2779, z: 3213 }, 3);
            await must('hajedy', drive('hajedy', [/^Yes please, I'd like to go to Shilo Village\.$/], () => q.near(2834, 2951, 4), 60, () => { const n = npcsOf([NPC.hajedy])[0]; return n ? talkTo(n) : undefined; }));
            q.milestone('shilo');
            if (SOLO) await (await loadPrep()).ensureObliSuppliesAtShilo(q as any);
            await walk('shilo gate', { x: 2866, z: 2952 }, 1);
            await opUntil('wood gate', LOC.shiloWood, 1, () => x() >= 2868, [], 40);
            await walk('metal gate', { x: 2874, z: 2952 }, 0);
            await opUntil('metal gate', LOC.shiloMetal, 1, () => x() >= 2875, [], 40);
            await walk('cart', { x: 2876, z: 2952 }, 0);
            await opUntil('cart', LOC.shiloCart, 2, () => x() >= 2880, [], 40);
        } else if (SOLO && !supplied && !inJungle()) {
            await (await loadPrep()).enterShiloVillage(q as any);
            await (await loadPrep()).ensureObliSuppliesAtShilo(q as any);
            await (await loadPrep()).exitShiloVillage(q as any);
        }
        if (!q.has(ITEM.comp) && !inJungle()) {
            await walk('jungle edge', { x: 2866, z: 2941 }, 0);
            q.milestone('edge');
            await hack('in 2866', 2866, -1, 2934);
        } else if (!q.has(ITEM.comp) && z() > 2934) await hack('in A', x(), -1, 2934);
        const mapHere = async (label: string) => {
            for (let k = 0; k < 8; k++) {
                if (q.has(ITEM.comp)) break;
                if (attackers().length) await fightOff(label);
                if (open()) await shut();
                const m = mark();
                await q.s.direct({ type: 'useInventoryItem', slot: q.slot(ITEM.map)!, optionIndex: 2, reason: 'SDK' });
                await drive(label, [], () => q.has(ITEM.comp) || seen(/still have some sections|already completed this part/i, m), 25);
                if (q.has(ITEM.comp) || seen(/still have some sections|already completed this part/i, m)) { await shut(); return; }
            }
            if (!q.has(ITEM.comp) && label === 'west') await q.fail(`${label}: mapping failed`);
        };
        if (!q.has(ITEM.comp)) {
            // A stopped run can have mapped the part it stands in: it takes all three parts again, and a mapped one answers at once.
            if (AT) await walk('middle', { x: 2866, z: 2934 }, 2);
            await mapHere('middle');
            await walk('east', { x: 2882, z: 2932 });
            await mapHere('east');
            await walk('west', { x: 2812, z: 2932 });
            await mapHere('west');
        }
        if (!q.has(ITEM.comp)) await q.fail('map not complete');
        q.milestone('map');
        if (!q.has(ITEM.gift)) await takeBullroarer();
    };
    // ---- A: guild, map, Gujuo ----
    const segA = async () => {
        if (inCave()) await escapeCave();
        if (AT) await toOpenGround();
        if (SOLO && !process.env.LEG_SKIP_PREP && !(AT && legendsKitHeld('A', owns))) {
            await beltNorth('out A');
            await (await loadPrep()).prepSoloSegA(q as any);
        }
        // The router keeps the cave wall runes until the wall takes them (the solo prep sets the same keep at its kit).
        q.keepForQuest(LEGENDS_RUNE_WALL);
        if (PREP_ONLY) return;
        await mapTheJungle();
        await beltSouth('in 2819', 2819);
        const m = mark();
        await gujuo('gujuo rescue', [/^I was hoping to attract the attention of a native\.$/, /^I want to develop friendly relations with your people\.$/,
            /^Can you get your people together\?$/, /^What can we do instead then\?$/, /^How do we make the totem pole\?$/, /^I will release Ungadulu\.\.\.$/],
            () => seen(/Gujuo disappears into the Kharazi Jungle/i, m) && !open(), 600);
        q.milestone('A');
    };

    // ---- B: Ungadulu, bowl, trials, book, Nezikchened ----
    const enterCave = async (label: string) => {
        if (inCave()) return;
        if (AT) await beltSouth(`${label} in`);
        await walk(`${label} rocks`, { x: 2781, z: 2933 }, 1);
        if (attackers().length) await fightOff(label);
        await opUntil(`${label} crawl`, LOC.caveRock, 1, inCave, [/^Yes, I'll crawl through/], 90, 6);
    };
    const leaveCave = async () => { await walk('cave exit', { x: 2773, z: 9341 }, 1); await opUntil('cave exit', LOC.caveExit, 1, () => !inCave(), [], 40, 6); };
    const caveStep = () => legendsCaveEscapeStep({ x: x(), z: z(), level: q.lvl() }, canWalkTo);
    const caveDepth = () => legendsCaveDepth({ z: z() }, caveStep());
    // From the entry room to the rune wall, past the trials that lie behind the player already.
    const trialsIn = async () => {
        const depth = AT ? caveDepth() : 0;
        if (depth < 1) {
            await walk('bookcase', { x: 2795, z: 9338 }, 2);
            await opUntil('bookcase', LOC.bookcase, 2, () => x() >= 2799, [/^Yes please!$/], 90, 6);
        }
        if (depth < 2) {
            await walk('lock gate', { x: 2809, z: 9333 }, 1);
            await opUntil('lock gate', LOC.lockGate, 2, () => z() <= 9331 && !open(), [], 200, 8);
        }
        if (depth < 3) await downTheBoulders();
        if (depth < 4) {
            await walk('jagged wall', { x: 2790, z: 9295 }, 0);
            await opUntil('jagged wall', LOC.jagged, 2, () => z() >= 9296, [], 40, 8);
        }
        await walk('rune door', { x: 2780, z: 9305 }, 2);
    };
    const inOctagram = () => inLegendsOctagram({ x: x(), z: z() });
    // The flames open to a click when the shaman is free (stage 12).
    const intoOctagram = async () => {
        await walk('fire wall seeds', { x: 2787, z: 9326 }, 0);
        await opUntil('octagram in', LOC.fireWall, 1, () => x() >= 2789, [], 30, 5);
        await q.waitTicks(2);
    };
    const toShaman = async (label: string) => {
        if (inOctagram()) return;
        await enterCave(label);
        await escapeCave(true);
        await intoOctagram();
    };
    const downTheBoulders = async () => {
        for (const [b, zz] of [[LOC.boulder1, 9326], [LOC.boulder2, 9322], [LOC.boulder3, 9318]] as Array<[L, number]>) await opUntil('boulder', b, 1, () => z() <= zz, [], 80, LEGENDS_BOULDER_RECLICK_TICKS);
        await opUntil('strength gate', LOC.strGate, 1, () => z() <= 9313 && !open(), [/^Yes, I'm very strong, I'll force them open\.$/, /^Yes, I'll try to push through\.$/], 120, 8);
    };
    const pureWater = async () => {
        await room(1);
        await walk('reeds', { x: 2836, z: 2917 }, 2);
        await useUntil('reed', ITEM.machete, LOC.reeds, () => q.has(ITEM.reed), [], 60);
        await useUntil('pool', ITEM.reed, LOC.pool, () => q.has(ITEM.bowlPure), [], 30);
        await shut();
    };
    // The bowl, the axe and the seeds that a death took (`bank`: the account goes for them in any case), and the water. The belt
    // empties the bowl, and the pool of the jungle fills it: up to stage 12, and again from stage 22 on (quest_legends.rs2
    // oplocu sacred_water).
    const treeKit = async (bank = false) => {
        if (bank || !bowlHeld() || !owns(ITEM.axe) || !q.has(ITEM.machete)) {
            await climbOut();
            await escapeCave();
            await beltNorth('out tree');
            await (await loadPrep()).soloSwapTree(q as any);
            if (q.has(ITEM.totem)) return;
            if (!bowlHeld()) await makeBowl();
            await beltSouth('in tree');
            if (!bowlHeld()) await blessBowl();
        }
        if (q.has(ITEM.bowlPure)) return;
        await climbOut();
        await escapeCave();
        await beltSouth('in for water');
        await pureWater();
    };
    // LEG_B2=1 (with LEG_FROM=B): a run stopped after the book (stage 11, Nezikchened summoned) restocks at Shilo and goes
    // back through the fire wall to summon him again.
    const kitFed = () => mealHeal(q.inv()) >= LEGENDS_KIT_HEAL;
    const bowlHeld = () => q.has(ITEM.bowlPure) || q.has(ITEM.bowlBless);
    const fireReady = () => summonPlan('fire').covered && (pots() > 0 || kitFed());
    const segBFight = async () => {
        // A run that stopped in front of the shaman with its supplies goes on there.
        if (AT && q.has(ITEM.book) && bowlHeld() && fireReady()) {
            await escapeCave(true);
            if (inCave() && q.has(ITEM.bowlPure)) return summonFight();
        } else {
            await escapeCave();
            await beltNorth('out B fight');
            // Without the book the gem room gives another one: its gems are clear since the first book (quest_legends.rs2 opobj3).
            if (!(await (await loadPrep()).soloSwapBFight(q as any))) return segBWallResume();
            if (!bowlHeld()) await makeBowl();
        }
        await beltSouth('in B fight');
        if (!bowlHeld()) await blessBowl();
        // Cutting the jungle belt empties the bowl (jungle_tree.rs2: "The water from your golden bowl evaporates"), so it
        // fills at the pool south of the belt.
        if (!q.has(ITEM.bowlPure)) await pureWater();
        await enterCave('cave B fight');
        await summonFight();
    };
    const summonFight = async () => {
        if (inOctagram()) {
            await topUp(0.85, 0);
            await prepareSummon('fire');
        } else {
            await walk('fire wall 2', { x: 2787, z: 9326 }, 0);
            if (!q.has(ITEM.bowlPure)) await q.fail(`LEG_B2 at the fire wall without the pure-water bowl: pack ${q.inv().map((it: any) => it.id).join(',')}`);
            await topUp(0.85, 0);
            await (await loadPrep()).enterLegendsOctagram(q as any, () =>
                useUntil('octagram', ITEM.bowlPure, LOC.fireWall, () => x() >= 2789, [], 30));
        }
        const m4 = mark();
        await withPfm(async () => {
            await must('summon', drive('summon', [], () => seen(LEGENDS_FIRE_SUMMON_RE, m4) && !open(), 60, () => { const n = npcsOf([NPC.ungadulu])[0]; return n ? q.useOnNpc(ITEM.book, n) : undefined; }, 5));
            await fight('nezikchened', [NPC.nez], () => seen(/pile of ashes/i, m4), 600);
        });
        await shut();
        await topUp(0.8, 0);
        q.milestone('B');
    };
    /** A golden bowl from the anvil beside the jungle, when the account holds none. */
    const makeBowl = async () => {
        if (!q.has(ITEM.bowl) && !q.has(ITEM.bowlBless) && !q.has(ITEM.bowlPure)) {
            await walk('anvil', { x: 2790, z: 3100 }, 1);
            for (let k = 0; k < 4 && !q.has(ITEM.bowl); k++) {
                const m2 = mark();
                await drive('bowl', [/^Yes$/], () => q.has(ITEM.bowl) || (!open() && seen(/make a mistake/i, m2)), 40, () => useL(ITEM.bar, LOC.anvil), 8);
                if (!q.has(ITEM.bowl) && q.cnt(ITEM.bar) < 2) {
                    if (SOLO) {
                        await (await loadPrep()).soloRefillBowlBars(q as any);
                        await walk('anvil', { x: 2790, z: 3100 }, 1);
                    } else {
                        await q.fail('out of gold bars');
                    }
                }
            }
            if (!q.has(ITEM.bowl)) await q.fail('no golden bowl');
            await shut();
            await dropIds([ITEM.hammer, ITEM.bar]);
        }
    };
    /** Gujuo's blessing. He blesses a second bowl at each later stage too (gujuo.rs2 gujuo_start). */
    const blessBowl = async () => {
        const unblessed = !q.has(ITEM.bowlBless);
        if (unblessed) await walk('bless spot', GUJUO_SPOT, 1);
        const burnPrayer = async () => {
            if (!shouldBurnLegendsBlessPrayer(prayer())) return;
            const BURN = [9, 10, 11, 12, 13, 14];
            const active = (i: number) => !!(q.st() as any)?.prayers?.activePrayers?.[i];
            const burnHold = q.holdPrayer();
            try {
                for (let t = 0; t < 200 && shouldBurnLegendsBlessPrayer(prayer()); t++) {
                    await q.guard('burn prayer');
                    if (t % 4 === 0) for (const i of BURN) if (!active(i)) await q.s.direct({ type: 'togglePrayer', prayerIndex: i, reason: 'SDK' });
                    await q.waitTicks(1);
                }
            } finally {
                for (let t = 0; t < 4 && BURN.some(active); t++) {
                    for (const i of BURN) if (active(i)) await q.s.direct({ type: 'togglePrayer', prayerIndex: i, reason: 'SDK' });
                    await q.waitTicks(1);
                }
                burnHold.release();
            }
        };
        if (unblessed) await burnPrayer();
        for (let k = 0; k < 20 && !q.has(ITEM.bowlBless); k++) {
            await q.guard('bless');
            const spareDoses = () => legendsDoses(id => q.cnt(id)) - (SOLO ? LEGENDS_BLESS_KEEP_DOSES : 0);
            while (prayer() < 42 && spareDoses() > 0) await drinkPrayer();
            if (prayer() < 42 && SOLO) {
                await beltNorth('bless recharge');
                await (await loadPrep()).rechargePrayerForBlessing(q as any);
                await beltSouth('bless retry in');
                await walk('bless spot', GUJUO_SPOT, 1);
                await burnPrayer();
            }
            if (prayer() < 42) await q.fail('prayer below 42 and no potion for the blessing');
            await gujuo('bless', [/^Yes, I'd like (you )?to bless my gold bowl\.$/, /^Ok thanks for your help\.$/, /^Ok, thanks\.\.\. Goodbye\.$/], () => (q.has(ITEM.bowlBless) && !open()) || (prayer() < 42 && !open()), 300);
        }
        if (!q.has(ITEM.bowlBless)) await q.fail('bowl not blessed');
    };
    const segB = async () => {
        if (SOLO && process.env.LEG_B2 === '1') { await segBFight(); return; }
        if (SOLO && AT === 10) { await segBFilled(); return; }
        // LEG_B_BOWL=1 (with LEG_FROM=B): a run stopped after Gujuo told it about the bowl (stage 8) goes to the B kit.
        const askWater = !(SOLO && process.env.LEG_B_BOWL === '1');
        const kitHeld = AT > 0 && !askWater && legendsKitHeld('B', owns);
        if (!askWater && !kitHeld) {
            await escapeCave();
            await beltNorth('out B');
            // The gem rocks are in Shilo Village. From outside its walls the nearest bank is in Yanille.
            if (AT && !inShiloVillage({ x: x(), z: z(), level: q.lvl() })) await toOpenGround();
            await (await loadPrep()).buyGemsBeforeBowl(q as any);
        }
        q.keepForQuest(LEGENDS_RUNE_WALL);
        if (askWater && AT < 7) {
            await enterCave('cave 1');
            await walk('fire wall', { x: 2787, z: 9326 }, 0);
            await opUntil('ungadulu', LOC.fireWall, 2, () => (q.s.sdk.getDialog()?.options ?? []).some((o: any) => /^Where do I get pure water from\?$/.test(o.text)) && !(q.s.sdk.getDialog()?.options ?? []).some((o: any) => /^Who are you\?$/.test(o.text)), [/^Who are you\?$/], 90, 6);
            await q.s.direct({ type: 'closeModal', reason: 'SDK' });
            await q.waitTicks(1);
            q.milestone('ungadulu');
        }
        if (askWater) {
            if (inCave()) await leaveCave();
            await beltSouth('in for Gujuo');
            const m = mark();
            await gujuo('gujuo water', [/^I need some pure water to douse some magic flames\.$/, /^Ok, thanks\.\.\. Goodbye\.$/, /^Ok thanks for your help\.$/], () => seen(/Gujuo disappears/i, m) && !open(), 500);
            q.milestone('water asked');
            await beltNorth('out B');
        }
        if (!SOLO) await meet('B');
        // A run that starts again at the bowl can have spent the laws of the rune wall: it buys them before the cave.
        else if (!kitHeld) await (await loadPrep()).soloSwapB(q as any, askWater ? { wallRunes: true } : { wallLaws: 2, wallRunes: true });
        await makeBowl();
        q.milestone('bowl');
        await beltSouth('in B');
        await blessBowl();
        q.milestone('blessed');
        await pureWater();
        q.milestone('pure water');
        await segBCave();
    };
    // Stage 10: the bowl is filled. The book and the pack say which part of the trials is left.
    const segBFilled = async () => {
        if (q.has(ITEM.book)) await segBFight();
        else if (inGemRoom() || legendsKitHeld('B', owns)) await segBCave(true);
        // Beside the Magic Guild the run came for the runes of the wall and waited for their shelf (legendsTrialGoodsAgain).
        else await segBWallResume(q.near(2599, 3088, 20));
    };
    const inGemRoom = () => inLegendsGemRoom({ x: x(), z: z() }) && inCave();
    const doorOffered = () => (q.s.sdk.getDialog()?.options ?? []).some((o: any) => /^Yes, I'll go through!$/.test(o.text));
    const WALL_RUNES = [ITEM.soul, ITEM.mind, ITEM.earth, ITEM.law, ITEM.law];
    // One rune on the rune wall (quest_legends.rs2): 'taken' (it merged), 'burnt' (the wall holds that rune already: it
    // burns red hot, deals 5 and drops to the floor) or 'inside' (all 5 are placed: any rune opens the door).
    const tryRune = async (r: number): Promise<'taken' | 'burnt' | 'inside'> => {
        const m = mark(), n0 = q.cnt(r);
        await drive(`probe ${r}`, [], () => q.cnt(r) < n0 || seen(/burns red hot/i, m) || inGemRoom() || doorOffered(), 30, () => useL(r, LOC.markIn), 6);
        if (inGemRoom()) return 'inside';
        if (seen(/burns red hot/i, m)) {
            await must(`drop ${r}`, drive(`drop ${r}`, [], () => q.cnt(r) < n0, 10));
            return 'burnt';
        }
        if (q.cnt(r) < n0) return 'taken';
        await q.fail(`rune ${r}: the wall gave no answer`);
        return 'burnt';
    };
    // The 5 runes in the wall's order. `probe`: the wall keeps the runes that a stopped run placed (%legends_bits), so the run
    // tries its runes until the wall takes one, and the order goes on from there. With tries from the first to the last, the wall
    // refuses only a rune that it holds, so a rune that drops to the floor is one that nothing needs again. False: the pack
    // lacks the rune that the wall needs next.
    const placeWallRunes = async (probe = false): Promise<boolean> => {
        let from = 0;
        if (probe) {
            from = -1;
            for (const k of [0, 1, 2, 3]) {
                const r = WALL_RUNES[k]!;
                if (!q.has(r)) continue;
                const res = await tryRune(r);
                if (res === 'inside') return true;
                if (res === 'taken') { from = k + 1; break; }
            }
            if (from < 0) return false;
            console.log(`LEGENDS_WALL_RESUME ${JSON.stringify({ placed: from, laws: q.cnt(ITEM.law) })}`);
            await drive('rune pages', [], () => !open() || (q.s.sdk.getDialog()?.options ?? []).length > 1, 10);
        }
        const m3 = mark();
        for (const r of WALL_RUNES.slice(from)) {
            if (doorOffered()) return true;
            const n0 = q.cnt(r);
            if (n0 === 0) return false;
            await must(`rune ${r}`, drive(`rune ${r}`, [], () => q.cnt(r) < n0, 40, () => useL(r, LOC.markIn), 6));
            if (seen(/burns red hot/i, m3)) await q.fail('rune wall refused a rune');
            await drive('rune pages', [], () => !open() || (q.s.sdk.getDialog()?.options ?? []).length > 1, 10);
        }
        return true;
    };
    let wallRunesBought = false;
    // From the cave rocks, or from the part of the trials that a stopped run stands in (`probe`), to the end of segment B.
    const segBCave = async (probe = false): Promise<void> => {
        if (!inGemRoom()) {
            if (!q.has(ITEM.bowlPure) && !inCave()) await pureWater();
            await enterCave('cave 2');
            await trialsIn();
            if (!(await placeWallRunes(probe))) {
                console.log(`LEGENDS_WALL_SHORT ${JSON.stringify({ pack: Object.fromEntries([...LEGENDS_RUNE_WALL.keys()].map(id => [id, q.cnt(id)])), again: wallRunesBought })}`);
                if (!SOLO || wallRunesBought) await q.fail('the pack lacks a rune of the rune wall');
                wallRunesBought = true;
                return segBWallResume(true);
            }
            q.keepForQuest();
            if (!inGemRoom()) await must('wall in', drive('wall in', [/^Yes, I'll go through!$/], inGemRoom, 30));
        }
        await shut();
        q.milestone('gem room');
        // Each rock keeps its gem over a death and refuses a second one (quest_legends.rs2 lg_gemplacerock).
        let added = false;
        for (const [g, gx, gz] of GEMS) {
            if (!q.has(g)) continue;
            await walk(`gem ${g}`, { x: gx, z: gz }, 2);
            const used = mark();
            await must(`gem ${g}`, drive(`gem ${g}`, [], () => !q.has(g) || seen(/already placed an? /i, used), 60, () => useL(g, loc(2928, gx, gz)), 6));
            if (!q.has(g)) added = true;
        }
        // The seventh gem shows the book. With all seven in, a search shows it again.
        if (!added && !ground(ITEM.book)) {
            const [, gx, gz] = GEMS.at(-1)!;
            await walk('gem rock', { x: gx, z: gz }, 2);
            await opUntil('gem rock', loc(2928, gx, gz), 2, () => !!ground(ITEM.book), [], 60, 8);
        }
        await q.waitUntil(() => !!ground(ITEM.book), 45);
        // A full pack sends the book back to the ground and clears the rocks. A gem that its rock holds already goes first.
        const spare = GEMS.map(([g]) => g).find(q.has);
        if (!free() && spare !== undefined) await dropIds([spare]);
        await room(1);
        await must('book', drive('book', [], () => q.has(ITEM.book), 40, () => { const g = ground(ITEM.book); return g ? q.s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: g.id, reason: 'SDK' }) : undefined; }, 4));
        q.milestone('book');
        await walk('wall out', { x: 2775, z: 9303 }, 1);
        await opUntil('wall out', LOC.markOut, 1, () => x() >= 2780 && z() >= 9305, [], 60, 6);
        await walk('jagged back', { x: 2789, z: 9296 }, 0);
        await opUntil('jagged back', LOC.jagged, 2, () => z() <= 9295, [], 40, 8);
        await trialsBack();
        // A partly used potion can be too small for the fire summon even with a full pack of food.
        if (SOLO && !fireReady()) {
            await segBFight();
            return;
        }
        await summonFight();
    };
    const trialsBack = async (spend = false) => {
        // A death wing hit closes every gate page, and each leaf answers only from its own tile.
        const me = () => {
            const slot = (q.s as any).client?.selfSlot;
            return Number.isSafeInteger(slot) ? 32768 + (slot as number) : -1;
        };
        const gateWing = (current = -1) => legendsGateWing(npcsOf([NPC.deathwing]), me(), current);
        // The guard keeps the last quarter of the points for a fight that names its prayer. After the sacred water an altar
        // comes before the next summon, so the wings may take those points.
        const cover = spend ? coverPfm() : null;
        try {
            for (let k = 0; k < 14 && z() < 9314; k++) {
                await q.guard('str gate back');
                // Every wing hit, even a 0, closes the page chain (7 pages), so any engaging/adjacent wing dies first.
                let wing = -1;
                for (let t = 0; t < 240; t++) {
                    const w = gateWing(wing);
                    if (!w) break;
                    await q.guard('death wing');
                    if (w.index !== wing || t % 4 === 0) { wing = w.index; await attack(w); }
                    await q.waitTicks(1);
                }
                const [leaf, tile] = k % 2 ? [LOC.strGate, { x: 2809, z: 9313 }] : [LOC.strGateL, { x: 2810, z: 9313 }];
                if (q.cheb(tile.x, tile.z) > 0) await q.dash('str gate tile', tile.x, tile.z, 1, 15);
                await drive('str gate back', [/^Yes, I'm very strong, I'll force them open\.$/], () => (z() >= 9314 && !open()) || (!!gateWing() && !open()), 40, () => opL(leaf, 1), 8);
            }
            if (z() < 9314) await q.fail('str gate back');
        } finally { cover?.release(); }
        for (const [b, zz] of [[LOC.boulder3, 9321], [LOC.boulder2, 9325], [LOC.boulder1, 9329]] as Array<[L, number]>) await opUntil('boulder back', b, 1, () => z() >= zz, [/^Yes, I'll try to climb out\.$/], 80, LEGENDS_BOULDER_RECLICK_TICKS);
        await walk('lock back', { x: 2810, z: 9331 }, 1);
        await opUntil('lock back', LOC.lockGateL, 1, () => z() >= 9332 && !open(), [], 60, 8);
        await walk('crevice', { x: 2800, z: 9340 }, 1);
        await opUntil('crevice', LOC.crevice, 2, () => x() <= 2798, [/^Yes please!$/], 60, 6);
    };
    // A run that logs in inside the trial cave walks out by the script's return path: the route data has no edge through
    // the quest locs between its parts (live HaggisIron plan-61: "no route" from 2788,9296, legendsCaveEscapeStep).
    // `stay`: only to the entry room, and not out of the shaman's octagram.
    const escapeCave = async (stay = false, spend = false) => {
        for (let k = 0; k < 9; k++) {
            const step = caveStep();
            if (step === 'none' || (stay && (step === 'exit' || step === 'octagram'))) return;
            console.log(`LEGENDS_CAVE_ESCAPE ${JSON.stringify({ step, at: { x: x(), z: z() } })}`);
            if (step === 'winch') {
                await walk('magic gate back', { x: 2762, z: 9319 }, 1);
                await opUntil('magic gate back', LOC.magicGateN, 1, () => z() <= 9313, [], 30, 8);
            } else if (step === 'octagram') {
                // Until the shaman is free (stage 12), only the pure water opens the flames.
                if (AT >= 12) await opUntil('escape octagram', LOC.fireWallN, 1, () => z() >= 9334, [], 30, 4);
                else await useUntil('escape octagram', ITEM.bowlPure, LOC.fireWall, () => x() <= 2787, [], 30);
            } else if (step === 'gemWall') {
                await walk('escape wall out', { x: 2775, z: 9303 }, 1);
                await opUntil('escape wall out', LOC.markOut, 1, () => x() >= 2780 && z() >= 9305, [], 60, 6);
            } else if (step === 'jagged') {
                await walk('escape jagged', { x: 2789, z: 9296 }, 0);
                await opUntil('escape jagged', LOC.jagged, 2, () => z() <= 9295, [], 40, 8);
            } else if (step === 'trials') {
                await trialsBack(spend);
            } else if (step === 'crevice') {
                await walk('escape crevice', { x: 2800, z: 9340 }, 1);
                await opUntil('escape crevice', LOC.crevice, 2, () => x() <= 2798, [/^Yes please!$/], 60, 6);
            } else if (step === 'exit') {
                await leaveCave();
                return;
            } else {
                await q.fail(`cave escape: no step from ${x()},${z()}`);
            }
        }
        await q.fail(`cave escape: still in the cave at ${x()},${z()}`);
    };
    // Resume at the rune wall: out of the cave, the wall laws and the B kit at the Shilo bank, then back to the wall.
    const segBWallResume = async (wallRunes = false): Promise<void> => {
        q.milestone('wall resume');
        await escapeCave();
        await beltNorth('wall resume out');
        await (await loadPrep()).soloSwapB(q as any, { wallLaws: 2, wallRunes });
        q.keepForQuest(LEGENDS_RUNE_WALL);
        await makeBowl();
        await beltSouth('wall resume in');
        if (!bowlHeld()) await blessBowl();
        // The belt empties the bowl both ways (jungle_tree.rs2), so it fills at the pool as in segment B.
        if (!q.has(ITEM.bowlPure)) await pureWater();
        await segBCave(true);
    };

    const pocket = (): string => legendsRockPocket(x(), z());
    const toLanding: Record<string, [L, Tile, string]> = {
        C: [loc(2964, 2390, 4718), { x: 2390, z: 4717 }, 'I'], I: [loc(2963, 2390, 4724), { x: 2390, z: 4723 }, 'H'], H: [loc(2962, 2387, 4728), { x: 2388, z: 4728 }, 'F'],
        F: [loc(2961, 2382, 4729), { x: 2382, z: 4728 }, 'E'], E: [loc(2960, 2377, 4728), { x: 2378, z: 4728 }, 'K'], K: [loc(2959, 2377, 4717), { x: 2376, z: 4717 }, 'A'],
    };
    const toCave: Record<string, [L, Tile, string]> = {
        A: [loc(2959, 2377, 4717), { x: 2378, z: 4717 }, 'K'], K: [loc(2960, 2377, 4728), { x: 2377, z: 4727 }, 'E'], E: [loc(2961, 2382, 4729), { x: 2382, z: 4730 }, 'F'],
        F: [loc(2962, 2387, 4728), { x: 2387, z: 4727 }, 'H'], H: [loc(2963, 2390, 4724), { x: 2390, z: 4725 }, 'I'], I: [loc(2964, 2390, 4718), { x: 2390, z: 4719 }, 'C'],
    };
    const traverse = async (table: Record<string, [L, Tile, string]>, goal: string) => {
        for (let k = 0; k < 16 && pocket() !== goal; k++) {
            const from = pocket(), step = table[from];
            if (!step) await q.fail(`no way from pocket ${from}`);
            const [l, stand, next] = step!;
            await walk(`pocket ${from}`, stand, 0);
            // A fall on rock ledges F/H/I lands in the main cave C; a hang on rocky_ledge1 (2378,4727) climbs to E after p_delay(5).
            let at = '', still = 0;
            const arrived = () => {
                const here = `${x()},${z()}`;
                still = here === at ? still + 1 : 0;
                at = here;
                const p = pocket();
                return !open() && (p === next || (p === 'C' && !['C', 'A', 'K', 'E', 'HANG'].includes(from) && still >= 4));
            };
            await opUntil(`pocket ${from} to ${next}`, l, 1, arrived, [/nothing more exciting/i, /want to climb over/i], 90, 12);
        }
        if (pocket() !== goal) await q.fail(`pocket ${pocket()}, wanted ${goal}`);
    };
    const segC = async () => {
        if (process.env.LEG_C2 !== '1') {
        await dropIds([ITEM.book, ITEM.hammer, ITEM.bar, ITEM.rock, ITEM.logs]);
        // After stage 12 the seeds have done their part here, and growTotem fetches lost ones for the soil.
        if (AT < 13 && !q.has(ITEM.seedsGerm)) {
            if (AT && !q.has(ITEM.bowlPure)) await treeKit();
            await room(1);
            await toShaman('cave seeds');
            await must('seeds', drive('seeds', [/Yommi tree seeds for Gujuo/i], () => q.has(ITEM.seeds) && !open(), 60, () => { const n = npcsOf([NPC.ungadulu])[0]; return n ? talkTo(n) : undefined; }));
            await q.s.direct({ type: 'closeModal', reason: 'SDK' });
            await must('germinate', drive('germinate', [], () => q.has(ITEM.seedsGerm) && !open(), 30, () => q.useOnItem(ITEM.seeds, ITEM.bowlPure), 4));
        }
        q.milestone('seeds');
        if (inOctagram()) await opUntil('octagram out', LOC.fireWallN, 1, () => z() >= 9334, [], 30, 4);
        if (inCave()) await leaveCave();
        await beltSouth('in for the pool');
        await room(1);
        await walk('reeds', { x: 2836, z: 2917 }, 2);
        await useUntil('reed', ITEM.machete, LOC.reeds, () => q.has(ITEM.reed), [], 40, 4);
        const m = mark();
        await useUntil('dry pool', ITEM.reed, LOC.pool, () => seen(/pool has dried up/i, m), [], 30, 4);
        await shut();
        q.milestone('pool dry');
        }
        if (AT < 15) {
            await beltSouth('in for Gujuo');
            await gujuo('gujuo recipe', [/water pool has dried up/i, /Where is the source of the spring/i, /If I went, could you help me/i],
                () => (q.s.sdk.getDialog()?.options ?? []).some((o: any) => /Where can I find Snake weed/i.test(o.text)), 400);
            await q.s.direct({ type: 'closeModal', reason: 'SDK' });
            await q.waitTicks(1);
            q.milestone('recipe');
        }
        if (!inLowerCaves()) await toLowerCaves();
        await traverse(toCave, 'C');
        await meltCrystals();
        if (z() > 4690) {
            if (AT >= 18) await walk('recess', { x: 2421, z: 4692 }, 2);
            await opUntil('barrier', LOC.barrier, 1, () => z() <= 4690, [], 20, 5);
        }
        q.milestone('barrier');
        await spiritDagger();
        q.milestone('C');
    };
    // The spirit under the boulder gives a dagger to an account without one (echned_zekin.rs2 echned_mustwater).
    const spiritDagger = async () => {
        await southOfBarrier();
        await room(1);
        await walk('boulder', { x: 2388, z: 4690 }, 3);
        await must('echned', drive('echned', [/^Er\.\.\. me/i, /need it for my quest/i, /What can I do about that/i, /do what I must/i, /^Ok, I'll do it/i], () => q.has(ITEM.dagger) && !open(), 120, () => {
            const b = npcsOf([NPC.boulder]).filter(n => n.z <= 4692)[0];
            return b ? q.s.direct({ type: 'interactNpc', npcIndex: b.index, optionIndex: 1, reason: 'SDK' }) : undefined;
        }, 10));
    };
    const southOfBarrier = async () => {
        if (!north()) return;
        if (pocket() !== 'C') await traverse(toCave, 'C');
        await walk('barrier south', { x: 2421, z: 4691 }, 0);
        await opUntil('barrier south', LOC.barrier, 1, () => !north(), [], 30, 6);
    };
    // The kit, the potion, the trials and the winch. The bravery potion works for good (%legends_bits), so with the kit in
    // the pack and no part of the potion left, it is drunk. The same goes for an account that stands behind the rune wall. A
    // pack that cannot pay for the magic gate goes back to the bank once (`again`).
    const toLowerCaves = async (again = false): Promise<void> => {
        const magic = q.s.sdk.getSkill('Magic')?.level ?? 1, charged = () => !!legendsOrbSpell(q.cnt, magic);
        const kitHeld = AT >= 15 && (caveStep() === 'winch' || (legendsKitHeld('C', owns) && charged()));
        const brave = again || (AT >= 15 && caveDepth() >= 5);
        if (!kitHeld) {
            await escapeCave();
            await beltNorth('out C');
            await dropIds([ITEM.bull, ITEM.reed, ITEM.logs]);
            if (!SOLO) await meet('C');
            else {
                const prep = await loadPrep();
                if (AT >= 15) await prep.soloOrbForCaves(q as any);
                await prep.soloSwapC(q as any);
                if (!bowlHeld()) {
                    await makeBowl();
                    await beltSouth('in to bless');
                    await blessBowl();
                    await beltNorth('out blessed');
                }
            }
        }
        q.keepForQuest(legendsOrbKeep(q.cnt, magic));
        // From stage 16 on the account was in the caves, so the potion is drunk.
        if (AT < 16 && (kitHeld ? [ITEM.vialWater, ITEM.weedSol, ITEM.ardrigalSol, ITEM.bravery].some(q.has) : !brave)) await drinkBravery(kitHeld);
        else if (!kitHeld) await toBelt(2816);
        await beltSouth('in C');
        if (!inCave()) {
            await walk('cave rocks', { x: 2781, z: 2933 }, 1);
            await opUntil('crawl', LOC.caveRock, 1, inCave, [/crawl through/i], 90, 6);
        }
        const depth = AT ? caveDepth() : 0;
        if (depth < 5) {
            await trialsIn();
            await opUntil('rune door', LOC.markIn, 1, () => q.near(2774, 9301, 1), [], 40, 8);
        }
        if (depth < 6) {
            if (SOLO && !again && !(charged() && q.has(ITEM.orb))) {
                console.log(`LEGENDS_GATE_SHORT ${JSON.stringify({ orb: q.has(ITEM.orb), water: q.cnt(ITEM.water), at: { x: x(), z: z() } })}`);
                return toLowerCaves(true);
            }
            await walk('magic gate', { x: 2763, z: 9312 }, 0);
            const orbSpell = legendsOrbSpell(q.cnt, magic)?.spell ?? 'magic:water_orb';
            await must('magic gate', drive('magic gate', [], () => z() >= 9320 && !open(), 40, () => {
                // The SDK has no spell-on-loc action: OPLOCT is x, z, loc id, spell component (Client.ts TGT_LOC).
                const c: any = (q.s as any).client, g = LOC.magicGate;
                c.writeOpcode(ClientProt.OPLOCT); c.out.p2(g.x); c.out.p2(g.z); c.out.p2(g.id); c.out.p2(componentId(orbSpell)); c.flush?.();
            }, 12));
            q.milestone('magic gate');
        }
        q.keepForQuest();
        await walk('winch', { x: 2760, z: 9328 }, 2);
        // The winch keeps the first rope and takes no second one.
        const atWinch = mark();
        await useUntil('rope', ITEM.rope, LOC.winch, () => !q.has(ITEM.rope) || seen(/already thrown a rope around/i, atWinch), [], 20, 4);
        await opUntil('winch', LOC.winchRope, 1, () => x() < 2500, [/shimmy down/i], 40, 8, [2934, 2935]);
        await shut();
        q.milestone('caves');
    };
    const drinkBravery = async (kitHeld: boolean) => {
        if (kitHeld && !(SOLO && await (await loadPrep()).rechargeForLegendsCaves(q as any))) await toOpenGround();
        const palm = { x: 2869, z: 3115 }, mixed = () => q.has(ITEM.bravery), weedIn = () => mixed() || q.has(ITEM.weedSol);
        // The way from the mainland has the ship to Brimhaven.
        if (kitHeld && !mixed() && (x() < 2740 || z() > 3240)) await q.travel('to the palm', { ...palm, tol: 3 });
        if (!mixed() && !q.has(ITEM.ardrigal)) {
        // Collect Ardrigal (palm 2869,3115) before Snake weed (vine 2761,3013): strictly shorter from Brimhaven dock
        // (after soloSwapC altar recharge), Shilo exit, and MEET -> belt (2816,2940), while keeping the same mixing step.
        await room(1);
        await walk('palm', { x: 2869, z: 3115 }, 3);
        await opUntil('palm', LOC.palm, 2, () => q.has(ITEM.ardrigalU) || q.has(ITEM.ardrigal), [], 40, 5);
        await must('ardrigal id', drive('ardrigal id', [], () => q.has(ITEM.ardrigal), 15, () => held1(ITEM.ardrigalU), 3));
        }
        if (!weedIn() && !q.has(ITEM.weed)) {
        await room(1);
        await walk('vine', { x: 2761, z: 3013 }, 3);
        await opUntil('vine', LOC.vine, 2, () => q.has(ITEM.weedU) || q.has(ITEM.weed), [], 40, 5);
        await must('weed id', drive('weed id', [], () => q.has(ITEM.weed), 15, () => held1(ITEM.weedU), 3));
        }
        if (!weedIn()) await useItems('weed mix', ITEM.weed, ITEM.vialWater, () => q.has(ITEM.weedSol));
        await useItems('bravery', ITEM.ardrigal, ITEM.weedSol, () => q.has(ITEM.bravery));
        await must('drink', drive('drink', [/bravely drink/i], () => !q.has(ITEM.bravery) && !open(), 30, () => held1(ITEM.bravery), 6));
        q.milestone('brave');
    };
    // The furnace keeps its pieces over a death, and a search gives the heart when all three are in. The journal of stage 16
    // tells how many it holds, but not two from three.
    const meltCrystals = async () => {
        const crystals = [ITEM.crystalA, ITEM.crystalB, ITEM.crystalC], hearts = () => q.has(ITEM.heart) || q.has(ITEM.heartGlow);
        const heroes: Array<[number, Tile]> = [[NPC.san, { x: 2386, z: 4707 }], [NPC.irvig, { x: 2402, z: 4706 }], [NPC.ranalph, { x: 2409, z: 4699 }]];
        const inFurnace = AT === 16 ? legendsFurnaceCrystals(journal) : 0;
        if (inFurnace > 1 && !hearts()) {
            await room(1);
            await walk('furnace', { x: 2425, z: 4725 }, 3);
            const m = mark();
            await opUntil('furnace pieces', LOC.furnace, 2, () => (hearts() || seen(/needs (one|two) more piece/i, m)) && !open(), [], 40, 8);
        }
        const allIn = AT >= 17 || hearts();
        for (const k of allIn ? [] : legendsHeroesToFight(crystals.map(q.has), inFurnace)) {
            const [id, home] = heroes[k]!;
            await room(1);
            await topUp(0.8, 0.6);
            await walk(`hero ${id}`, home, 3);
            await fight(`hero ${id}`, [id], () => q.has(crystals[k]!), 400, { home });
            await shut();
        }
        q.milestone('crystals');
        if (!hearts() && AT < 18) {
            await walk('furnace', { x: 2425, z: 4725 }, 3);
            for (const c of crystals) await useUntil(`furnace ${c}`, c, LOC.furnace, () => !q.has(c), [], 30, 5);
            if (allIn) await opUntil('furnace search', LOC.furnace, 2, hearts, [], 30, 8);
            await must('heart', drive('heart', [], () => hearts() && !open(), 25));
        }
        if (q.has(ITEM.heart)) {
            await walk('eye rock', { x: 2409, z: 4716 }, 2);
            await useUntil('eye rock', ITEM.heart, LOC.eyeRock, () => q.has(ITEM.heartGlow) && !open(), [], 30, 5);
        }
        if (q.has(ITEM.heartGlow)) {
            await walk('recess', { x: 2421, z: 4692 }, 2);
            await useUntil('recess', ITEM.heartGlow, LOC.recess, () => !q.has(ITEM.heartGlow) && !open(), [], 30, 5);
        }
    };

    // ---- D: Viyeldi, water, tree, totem, final fight ----
    const north = () => z() >= 4691;                          // north of the barrier, in the caves
    const toRope = async () => {
        if (!north()) { await walk('barrier', { x: 2421, z: 4690 }, 0); await opUntil('barrier north', LOC.barrier, 1, north, [], 30, 6); }
        await traverse(toLanding, 'A');
    };
    const segD = async () => {
        if (process.env.LEG_D2 === '1') {
            if (AT && AT < 35 && !q.has(ITEM.totem)) await totemAgain();
            await segDFinal();
            return;
        }
        // From stage 22 on the pool of the jungle has the sacred water too, so only an account in the caves takes it there.
        if (AT < 22 || (AT < 25 && inLowerCaves())) {
            const viyeldiDead = legendsViyeldiDead(journal), next = () => legendsDaggerStep(viyeldiDead, q.has);
            const dagger = process.env.LEG_D_WATER !== '1';
            if (AT && !inLowerCaves()) {
                if (dagger && next() === 'shaman') await holyForce();
                await toLowerCaves();
            }
            // Echned's boulder is the nearest one after segment C; a resumed run stands anywhere.
            const boulderAt = AT >= 20 ? { x: 2386, z: 4689 } : [{ x: 2373, z: 4692 }, { x: 2386, z: 4689 }, { x: 2392, z: 4678 }].sort((a, b) => q.cheb(a.x, a.z) - q.cheb(b.x, b.z))[0]!;
            if (dagger) {
                console.log(`LEGENDS_DAGGER_STEP ${JSON.stringify({ next: next(), viyeldiDead })}`);
                if (next() === 'spirit') await spiritDagger();
                if (next() === 'shaman') {
                    await holyForce();
                    await toLowerCaves();
                }
                if (next() === 'viyeldi') await stabViyeldi();
            }
            await sacredWater(boulderAt);
        } else if (!q.has(ITEM.bowlPure) || !owns(ITEM.axe)) await treeKit();
        await outToSoil();
        await growTotem();
        await segDFinal();
    };
    const stabViyeldi = async () => {
        await toRope();
        q.milestone('landing');
        let stab = -100, take = -100, vSeenAt = -1;
        for (let t = 0; t < 120 && !q.has(ITEM.daggerDone); t++) {
            await q.guard('viyeldi');
            const v = npcsOf([NPC.viyeldi])[0];
            if (v && vSeenAt < 0) vSeenAt = tick();
            // viyeldi.rs2:10-16 runs npc_add; p_teleport; p_delay(0); npc_setmode; p_delay(0) = 2 ticks before unlock.
            if (v && q.has(ITEM.dagger) && tick() - vSeenAt >= 2 && tick() - stab >= 3) { stab = tick(); await q.useOnNpc(ITEM.dagger, v); }
            else if (!v && open()) await q.s.sdk.sendClickDialog(0);
            else if (!v && tick() - take >= 6) { take = tick(); await q.s.direct({ type: 'pickupItem', x: 2379, z: 4712, itemId: ITEM.hat, reason: 'SDK' }); }
            await q.waitTicks(1);
        }
        if (!q.has(ITEM.daggerDone)) await q.fail('viyeldi not stabbed');
        await q.waitUntil(() => !npcsOf([NPC.viyeldi]).length, 14);
        await shut();
        q.milestone('viyeldi');
    };
    // Viyeldi dies once, and only his death lights the dagger. After a death took it, the shaman trades a second, dark one for
    // the Holy Force spell, and the spell brings the demon out (ungadulu.rs2 opnpcu, quest_legends.rs2 use_holy_force).
    const holyForce = async () => {
        await climbOut();
        await toShaman('holy force');
        await room(1);
        await must('holy force', drive('holy force', [], () => q.has(ITEM.holyforce) && !open(), 60, () => {
            const n = npcsOf([NPC.ungadulu])[0];
            return n && q.has(ITEM.dagger) ? q.useOnNpc(ITEM.dagger, n) : undefined;
        }, 5));
        q.milestone('holy force');
    };
    // The spell works within 5 tiles of the spirit. Its talk closes first: a page keeps the player busy.
    const readHolyForce = async (from: number, pushBoulder: () => unknown) => {
        let push = -100, read = -100;
        for (let t = 0; t < 80 && !seen(LEGENDS_WATER_SUMMON_RE, from); t++) {
            await q.guard('holy force');
            const spirit = npcsOf([NPC.echned])[0], near = spirit?.distance <= 4;
            if (open()) await (spirit ? q.s.direct({ type: 'closeModal', reason: 'SDK' }) : q.s.sdk.sendClickDialog(0));
            else if (near && tick() - read >= 6) { read = tick(); await held1(ITEM.holyforce); }
            else if (!near && tick() - push >= 8) { push = tick(); await pushBoulder(); }
            await q.waitTicks(1);
        }
        if (!seen(LEGENDS_WATER_SUMMON_RE, from)) await q.fail('holy force: the demon did not come');
    };
    // Past the barrier: the demon under the boulder (until stage 22), then the bowl in the pool that it hid.
    const sacredWater = async (boulderAt: Tile) => {
        const pushStand = { x: boulderAt.x + 2, z: boulderAt.z };
        await southOfBarrier();
        const goPushStand = async (label: string) => {
            const liveB = npcsOf([NPC.boulder]).filter(n => q.cheb(n.tileX ?? n.x, n.tileZ ?? n.z) <= 6)[0];
            const bPos = liveB ? { x: liveB.tileX ?? liveB.x, z: liveB.tileZ ?? liveB.z } : boulderAt;
            for (const wp of legendsBoulderApproachWaypoints({ x: x(), z: z() }, bPos)) {
                if (q.cheb(wp.x, wp.z) <= 12) await q.dash(label, wp.x, wp.z, 0, 12);
                if (q.cheb(wp.x, wp.z) > 0) await walk(label, wp, 0);
            }
            if (q.cheb(pushStand.x, pushStand.z) > 0) await walk(label, pushStand, 0);
        };
        await goPushStand('push stand');
        const pushBoulder = () => { const b = npcsOf([NPC.boulder]).filter(n => q.cheb(n.x, n.z) <= 4)[0]; return b ? q.s.direct({ type: 'interactNpc', npcIndex: b.index, optionIndex: 1, reason: 'SDK' }) : undefined; };
        if (AT !== 22) {
            await topUp(0.7, 0.5);
            await prepareSummon('water');
            const m = mark();
            await withPfm(async () => {
                if (AT !== 21 && q.has(ITEM.holyforce)) await readHolyForce(m, pushBoulder);
                else await must('reveal', drive('reveal', [], () => seen(LEGENDS_WATER_SUMMON_RE, m) && !open(), 60, pushBoulder, 8));
                await fight('nezikchened water', [NPC.nez], () => seen(/falls to the floor in a pile of ashes/i, m), 900, { boost: true });
            });
            await shut();
            q.milestone('nez water');
        }
        for (let k = 0; k < 6 && !q.has(ITEM.bowlPure); k++) {
            await q.guard('sacred water');
            await goPushStand('push stand 2');
            const m2 = mark();
            await drive('push', [], () => seen(/^(#\d+:)?You push the boulder|already/i, m2), 16, pushBoulder, 6);
            await shut();
            await drive('fill', [], () => q.has(ITEM.bowlPure), 14, () => { const p = q.findLoc((l: any) => l.id === 2941); return p ? q.useOnLoc(ITEM.bowlBless, p) : undefined; }, 4);
        }
        if (!q.has(ITEM.bowlPure)) await q.fail('no sacred water');
        await shut();
        q.milestone('sacred water');
    };
    const climbOut = async () => {
        if (!inLowerCaves()) return;
        await toRope();
        await walk('rope', { x: 2378, z: 4712 }, 1);
        await opUntil('rope up', LOC.rope, 1, () => z() > 9000, [], 30, 6);
    };
    const outToSoil = async () => {
        await climbOut();
        if (AT) await escapeCave(false, true);
        else {
            await walk('magic gate back', { x: 2762, z: 9319 }, 1);
            await opUntil('magic gate back', LOC.magicGateN, 1, () => z() <= 9313, [], 30, 8);
            await walk('wall back', { x: 2775, z: 9303 }, 1);
            await opUntil('wall back', LOC.markOut, 1, () => x() >= 2778, [], 40, 8);
            await walk('jagged back', { x: 2789, z: 9296 }, 0);
            await opUntil('jagged back', LOC.jagged, 2, () => z() <= 9295, [], 40, 10);
            await trialsBack(true);
            await walk('cave exit', { x: 2773, z: 9341 }, 0);
            await opUntil('cave exit', LOC.caveExit, 1, () => z() < 4000, [], 40, 8);
        }
        q.milestone('surface');
        await beltSouth('in for the soil');
        await walk('soil', { x: 2779, z: 2919 }, 1);
    };
    // The totem is gone before it stands on the pole: another tree (ungadulu.rs2 gives its seeds up to stage 35).
    const totemAgain = async () => {
        await treeKit(true);
        if (!q.has(ITEM.totem)) await growTotem();
    };
    const growTotem = async () => {
        const soil = (id: number) => loc(id, SOIL.x, SOIL.z);
        // A tree that this run planted before a stop can still stand; the stages below it are done.
        const standing = AT ? q.findLoc((l: any) => [2946, 2948, 2950, 2952, 2954].includes(l.id))?.id ?? 0 : 0;
        let planted = standing > 0;
        let seedRefills = 0;
        const maxPlantSteps = 6 + LEGENDS_YOMMI_MAX_REFILLS * 6;
        for (let k = 0; k < maxPlantSteps && !planted; k++) {
            const step = planYommiSeedStep({
                seedsGerm: q.cnt(ITEM.seedsGerm),
                seedsRaw: q.cnt(ITEM.seeds),
                hasBowlPure: q.has(ITEM.bowlPure),
                hasBowlBless: q.has(ITEM.bowlBless),
                refillsDone: seedRefills,
                maxRefills: LEGENDS_YOMMI_MAX_REFILLS,
            });
            if (step.kind === 'fail') await q.fail(step.reason);
            if (step.kind === 'fetch_seeds') {
                seedRefills++;
                await shut();
                await toShaman('yommi seeds');
                await room(1);
                await must('refill seeds', drive('refill seeds', [/I need more Yommi tree seeds/i], () => q.has(ITEM.seeds) && !open(), 80, () => {
                    const n = npcsOf([NPC.ungadulu])[0];
                    return n ? talkTo(n) : undefined;
                }));
                if (q.has(ITEM.seeds) && q.has(ITEM.bowlPure)) {
                    await must('germinate refill', drive('germinate refill', [], () => q.has(ITEM.seedsGerm) && !open(), 30, () => q.useOnItem(ITEM.seeds, ITEM.bowlPure), 4));
                }
                await opUntil('octagram out', LOC.fireWallN, 1, () => z() >= 9334, [], 30, 5);
                await q.waitTicks(2);
                await leaveCave();
                continue;
            }
            if (step.kind === 'germinate') {
                await must('germinate refill', drive('germinate refill', [], () => q.has(ITEM.seedsGerm) && !open(), 30, () => q.useOnItem(ITEM.seeds, ITEM.bowlPure), 4));
                continue;
            }
            if (step.kind === 'refill_water') {
                await pureWater();
                continue;
            }
            if (!q.near(2779, 2919, 2)) await walk('soil', { x: 2779, z: 2919 }, 1);
            const m3 = mark();
            const seeds0 = q.cnt(ITEM.seedsGerm);
            await drive('plant', [], () => seen(/plant the Yommi tree seed|withers and dies/i, m3) || q.cnt(ITEM.seedsGerm) < seeds0, 30, () => useL(ITEM.seedsGerm, soil(2956)), 8);
            const withered = seen(/withers and dies/i, m3) && !seen(/plant the Yommi tree seed/i, m3);
            if (!withered) await q.waitTicks(3);
            planted = seen(/plant the Yommi tree seed/i, m3) && !seen(/withers and dies/i, m3);
            await shut();
        }
        if (!planted) await q.fail('not planted');
        if (!q.has(ITEM.axe) && worn(ITEM.axe)) {
            if (!free()) await dropIds([ITEM.seedsGerm]);
            await must('unequip axe', drive('unequip axe', [], () => q.has(ITEM.axe), 20, () => q.s.sdk.sendUseEquipmentItem(3, 1), 3));
        }
        for (const [id, item, a, b] of [[2946, ITEM.bowlPure, /water the Yommi tree/i, /tall enough now/i], [2948, ITEM.axe, /prepare to chop/i, /chop the Yommi tree down/i], [2950, ITEM.axe, /professionally wield/i, /trim the branches/i], [2952, ITEM.axe, /professionally wield/i, /carve a wonderful totem pole/i]] as Array<[number, number, RegExp, RegExp]>) {
            if (id < standing) continue;
            const m4 = mark();
            await drive(`tree ${id}`, [], () => seen(a, m4), 40, () => { const l = q.findLoc((k: any) => k.id === id); return l ? q.useOnLoc(item, l) : undefined; }, 8);
            await drive(`tree ${id} end`, [], () => seen(b, m4), 12);
            if (!seen(b, m4)) await q.fail(`tree stage ${id}`);
        }
        await shut();
        if (!free()) await dropIds([ITEM.seedsGerm]);
        await must('totem', drive('totem', [], () => q.has(ITEM.totem), 40, () => { const l = q.findLoc((k: any) => k.id === 2954); return l ? q.opLoc(l, 1) : undefined; }, 5));
        q.milestone('totem');
    };
    // LEG_D2=1 (with LEG_FROM=D): a run that holds the totem (stage 30, Viyeldi killed) starts here, at the final fight.
    const segDFinal = async () => {
        if (AT < 35) await fightForPole();
        // The demon's death holds the player in p_delay for about 18 ticks after "final killing blow" (nezikchened.rs2
        // nezikchened_defeat), and a use sent inside it is dropped (OpLocUHandler). Sent every 2 ticks, the first use
        // after the delay lands.
        const won = tick();
        // The journal shows one text for the stages 35 (the pole waits for the totem) and 40 (it has it). Gujuo tells them apart:
        // he gives the gift at 40, and greets at 35.
        if (AT >= 35 && !q.has(ITEM.totem)) {
            if (SOLO && !inJungle() && !(owns(ITEM.axe) && q.has(ITEM.machete) && q.has(ITEM.comp))) await (await loadPrep()).legendsHandInGoods(q as any);
            await takeBullroarer();
            await beltSouth('in for the gift', 2819);
            const m = mark();
            await gujuo('gift or totem', [/^Ok thanks for your help/i], () => (q.has(ITEM.gift) || seen(/Things seem much happier now/i, m)) && !open(), 400);
            if (!q.has(ITEM.gift)) await totemAgain();
        }
        if (AT >= 35 && q.has(ITEM.totem)) {
            await beltSouth('in for the pole');
            await walk('pole', { x: 2792, z: 2909 }, 2);
        }
        await useUntil('pole', ITEM.totem, LOC.pole, () => !q.has(ITEM.totem), [], 60, 2);
        const placed = tick() - won;
        // Gujuo comes to the new pole by himself, and leaves with the player's session.
        if (AT >= 35 && !q.has(ITEM.gift) && !(await q.waitUntil(() => q.has(ITEM.gift) || npcsOf([NPC.gujuo]).length > 0, 12))) {
            await takeBullroarer();
            await beltSouth('in for the gift', 2819);
            await gujuo('gift', [], () => q.has(ITEM.gift) && !open(), 400);
        }
        await must('gift', drive('gift', [], () => q.has(ITEM.gift), 150, () => { const n = npcsOf([NPC.gujuo])[0]; return n ? talkTo(n) : undefined; }, 10));
        await shut();
        console.log(`LEGENDS_FINAL_TAIL ${JSON.stringify({ placed, gift: tick() - won })}`);
        q.milestone('D');
    };
    const fightForPole = async () => {
        const wornWeapon = (q.st()?.equipment ?? []).find((e: any) => e?.slot === 3)?.id;
        if (shouldEquipLegendsFinalAxe(wornWeapon, q.has(ITEM.axe), (skill) => q.s.sdk.getSkill(skill)?.baseLevel ?? 1)) {
            await must('equip axe', drive('equip axe', [], () => worn(ITEM.axe), 12, () => {
                const it = q.inv().find((e: any) => e.id === ITEM.axe);
                return it ? q.s.bot.equipItem(it) : undefined;
            }, 3));
        }
        // The heroes that fell stay down (quest_legends.rs2 legends_bits), so a second visit goes on where the first one ended.
        for (let visit = 0; visit < 4; visit++) {
            if (SOLO && (visit > 0 || !kitFed() || !pots() || !summonPlan('final').covered)) {
                await shut();
                await (await loadPrep()).soloRestockE(q as any, () => beltNorth('out final'));
            }
            await beltSouth('in final');
            await q.feedTo(Math.ceil(hpMax() * 0.8), 'legends final');
            await walk('pole', { x: 2792, z: 2909 }, 2);
            await prepareSummon('final');
            const m5 = mark(), won = () => seen(/Heard it all before|final killing blow/i, m5);
            await withPfm(async () => {
                await useUntil('evil pole', ITEM.totem, LOC.pole, () => seen(/defile my sanctuary/i, m5), [], 120, 8);
                await fight('final', [NPC.nez, NPC.san, NPC.irvig, NPC.ranalph], won, 1500, { boost: true, summonMark: m5,
                    leave: () => SOLO && legendsLeavesFinal(q.hp(), hpMax(), mealCount(q.inv()), q.canCast('magic:ardougne_teleport') || q.canCast('magic:camelot_teleport')) });
            }, 'steady');
            if (won()) return;
            console.log(`LEGENDS_FINAL_LEFT ${JSON.stringify({ visit, hp: q.hp(), points: prayer() })}`);
        }
        await q.fail('final: the fight was left 4 times');
    };

    // ---- E: Radimus ----
    // Both hand-ins come again after a death: Radimus gives new notes for 30 coins (radimus_erkle.rs2), and Gujuo a second
    // totem (gujuo.rs2 gujuo_lost_gift).
    const handInGoods = async () => {
        const held = () => q.has(ITEM.gift) && q.has(ITEM.comp);
        if (held()) return;
        if (SOLO && !inJungle()) await (await loadPrep()).legendsHandInGoods(q as any);
        if (held()) return;
        console.log(`LEGENDS_HAND_IN ${JSON.stringify({ gift: q.has(ITEM.gift), map: q.has(ITEM.comp) })}`);
        if (!q.has(ITEM.comp) || !q.has(ITEM.machete)) await mapTheJungle();
        if (q.has(ITEM.gift)) return;
        await beltSouth('in for the gift', 2819);
        await gujuo('gift again', [/lost the tribal gift/i], () => q.has(ITEM.gift) && !open(), 400);
        q.milestone('gift again');
    };
    const segE = async () => {
        if (AT === 45) await handInGoods();
        if (AT < 50 && (!q.has(ITEM.gift) || !q.has(ITEM.comp))) await q.fail('E needs the gilded totem and the map');
        if (attackers().length) await fightOff('E');
        const inGuild = AT > 0 && z() >= 3350 && q.near(2728, 3365, 20);
        if (!inGuild) {
            // The altar trip can consume the last law on an empty shop shelf. Clear the jungle before routing overland.
            if (!q.canCast('magic:camelot_teleport')) await beltNorth('out for guild');
            if (!AT || q.cheb(2728, 3350) > 30) await q.teleport('camelot teleport', 'magic:camelot_teleport', 2757, 3478, { walkTo: { x: 2728, z: 3350 } });
            await walk('guild gate', { x: 2728, z: 3350 }, 1);
            if (z() < 3350) await opUntil('guild gate', LOC.gate, 1, () => legendsGateLanding(x(), z()) && !open(), [], 40, 6);
        }
        if (AT < 50) {
            await walk('study', { x: 2725, z: 3369 }, 1);
            await must('hand in', drive('hand in', [], () => !q.has(ITEM.gift) && !q.has(ITEM.comp) && !open(), 80, () => { const n = npcsOf([NPC.radimus])[0]; return n ? talkTo(n) : undefined; }));
            q.milestone('hand in');
        }
        if (z() < 3374) {
            await walk('main doors', { x: 2728, z: 3372 }, 1);
            await opUntil('main doors', LOC.door, 1, () => z() >= 3374, [], 40, 6);
        }
        // Each training is a stage of its own after the hand-in (50), five apart.
        const picker = createTrainingPicker(TRAIN.slice(AT > 50 ? (AT - 50) / 5 : 0), (k) => q.xp(k));
        await must('training', drive('training', () => picker.pickPatterns(), () => questDone, 240, () => { const n = npcsOf([NPC.radimus]).filter(k => k.z >= 3373)[0]; return n ? talkTo(n) : undefined; }, 8));
        if (!picker.isSatisfied()) await q.fail(`training mismatch: ${JSON.stringify(picker.counts())}`);
        await q.s.direct({ type: 'closeModal', reason: 'SDK' });
        q.milestone('E');
    };

    const segs = [segA, segB, segC, segD, segE];
    if (PREP_ONLY) {
        // The solo prep ends with the loadout withdrawn at the Legends' Guild gate (prepSoloSegA). Its travel counts
        // 4 tiles (Chebyshev) from 2728,3346 as arrived (quest-lib travel), and segA talks to the guard from there.
        await segA();
        const atGate = Math.max(Math.abs(x() - 2728), Math.abs(z() - 3346)) <= 4 && z() < 3349;
        // The loadout of a later segment takes the mind rune from the bank, so the count holds both.
        const minds = q.cnt(ITEM.mind) + (q.s.bankView?.() ?? []).reduce((n, i) => n + (i.id === ITEM.mind ? i.count : 0), 0);
        await q.end(SOLO && atGate, `prep=done at=${x()},${z()} gate=${atGate} laws=${q.cnt(ITEM.law)} mind=${minds}`);
    } else {
        // Without LEG_FROM, a started quest reads its journal, and the segment of that stage goes on from there.
        if (process.env.LEG_FROM === undefined) {
            await q.waitUntil(() => questFlag() !== 'unknown', 20);
            if (questStarted()) {
                const stage = await readQuestJournalStage(q, 'legends', /Legends Quest/i, (body) => {
                    journal = body;
                    return legendsJournalStage(body);
                });
                const entry = legendsJournalEntry(stage);
                AT = stage;
                FROM = ORDER.indexOf(entry.from);
                if (entry.env) process.env[entry.env] = '1';
                console.log(`LEG_JOURNAL ${JSON.stringify({ stage, from: entry.from, env: entry.env ?? null, at: { x: x(), z: z(), level: q.lvl() }, cave: caveStep() })}`);
            }
        }
        // The guild takes the map in stage 45, and an account in the jungle or in the caves holds what it needs there.
        if (SOLO && AT >= 5 && AT < 45 && !inCave() && !inLowerCaves() && !inJungle() && await (await loadPrep()).legendsFieldKitAgain(q as any, { trialsDone: AT >= 12 })) await mapTheJungle();
        for (let i = FROM; i <= TO; i++) await segs[i]!();
        await q.end(TO < 4 || questDone, `qp=4 from=${ORDER[FROM]} to=${ORDER[TO]} questDone=${questDone} relogs=${relogs} played=${played + q.T()}`);
    }
} catch (e) {
    await q.fail(`error ${(e as Error).message}`);
}

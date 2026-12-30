// Shield of Arrav as a pair. Usage: bun scripts/generated/quest-arrav.ts <main> [helper=<main>p]
// To stage the Phoenix side alone, pass <helper> --prepare-helper. A helper with the key and the Phoenix half skips its
// part; ARRAV_HELPER_READY=1 also keeps the main logged in before the step (plan-row-live.ts releaseBeforeStep).
// Presets: <main> quest_arrav (beside the tramp), <helper> quest_arrav_helper (beside Reldo) or, with
// ARRAV_HELPER_READY=1, quest_arrav_helper_ready (the helper's part done). Every skill 99, rune set worn.
//
// Why two accounts (server truth, quests/quest_blackarmgang/scripts/quest_blackarmgang.rs2): the Phoenix half
// (arravshield1) is in the chest inside the Phoenix HQ, behind a door that opens only at %phoenixgang >= 9 (:14-30,
// :34-41); the Black Arm half (arravshield2) is in the cupboard upstairs in the Black Arm HQ, behind a door that opens
// only at %blackarmgang >= 3 (:99-105, 110-116). Straven and Katrine refuse a member of the other gang (straven.rs2:2-5,
// katrine.rs2:1-7), and the curator needs both halves in one pack (curator.rs2:7-23). The halves, the crossbows and the
// certificates are tradeable (quest_blackarmgang.obj).
//
// Method: the main joins the Black Arm Gang, which is the short side: the tramp (tramp.rs2:26-47), Katrine (katrine.rs2
// :14-78), 2 Phoenix crossbows to Katrine (:90-106). The helper does the Phoenix side once: Reldo, the book, Reldo,
// Baraek (20 coins), Straven, Jonny the Beard's report, Straven (key 759), the chest (shield half 763).
// Iron Man rule (engine/entity/Ironman.ts isPartnerQuestItem): a trade ends the main's Iron Man status unless every item
// in it is a partner-quest item. The key and the shield halves are; the crossbows are not. So the helper trades the main
// only the key and the Phoenix half, and the main takes both crossbows itself. Any player can use the key on the store
// door (quest_blackarmgang.rs2 [oplocu,phoenixdoor2]); the crossbows are fixed level-1 spawns (maps/m50_52.jm2), which
// the own-kill loot guard allows. The weaponsmaster blocks the pickup while he is within 10 tiles ([opobj3,
// phoenix_crossbow], weaponsmaster.rs2:18-24), so the helper kills him before the main arrives (helperStore).
// The main: the tramp, the weapon store (trade, key, crossbows), Katrine twice in one visit, the Black Arm half, 2
// certificates from the curator, the reward from King Roald (king_roald.rs2:9-28). Then it gives the second certificate
// to the helper, who claims too: both accounts finish the quest (needed for Heroes' Quest, quest_hero.rs2:1-7). The
// RESULT `mainTicks` stops at the main's quest complete message; the certificate trade comes after it.
// An Iron Man main skips the helper's claim (helperClaimsReward): the helper logs out after the trade, and the main goes
// to the king alone. The second certificate moves no board of the run, and the hand-over costs the main logged-in ticks.
// Bench: extra:arrav-ironman, and extra:arrav-ironman-resume for a main that already holds both halves.
import { openQuest, type PlanToken } from './quest-lib';
import { matchesPlayerName } from '../../vendor/rs-sdk/sdk/action-quantity';
import { canSessionLootGroundItem } from '../../packages/core/src/loot';
import { accountOnline, settle } from '../../packages/core/src/bot';
import { componentId } from '../../packages/core/src/logout';
import { isProtectedIronmanAccount } from '../../packages/core/src/ironman-ground-gate';
import { questFlags } from '../../packages/core/src/quest-status';
import { journalText, readQuestJournalStage } from '../../packages/core/src/quest-journal';
import { PARTNER_CANNOT_SERVE, PARTNER_KIT_MISSING } from '../ironman-live-run/owner-hold';
import type { Session } from '../../packages/core/src/inprocess';
import { onTutorialIsland } from '../../packages/workers/src/logistics/walk';
import { envReserveCounts } from '../../packages/core/src/walk-leg';
import { closeBankChecked, openBankChecked, prepHandle, withdrawIdsChecked } from '../../packages/workers/src/quest/prep-utils';
import { bankCastKit } from '../../packages/workers/src/quest/teleport-runes';
import { skipTutorialFast } from '../fast-skills-lib';

/** Leaves Tutorial Island when a fresh Shield of Arrav helper spawns there (e.g. SidePiece at 3093,3112,0). */
export async function leaveHelperTutorial(
    q: { s: Session; pos: () => { worldX: number; worldZ: number; level?: number } | undefined; milestone: (name: string) => void },
    skip: (s: Session, deadlineTick: number) => Promise<void> = skipTutorialFast,
): Promise<boolean> {
    if (!onTutorialIsland(q.pos())) return false;
    await skip(q.s, q.s.tick() + 120);
    q.milestone('h-tutorial');
    return true;
}

const MAIN = process.argv[2]!;
const PREPARE = process.argv[3] === '--prepare-helper';
const HELPER = PREPARE ? MAIN : process.argv[3] ?? `${MAIN}p`;
const READY = process.env.ARRAV_HELPER_READY === '1';

const ITEM = { book: 757, key: 759, report: 761, half1: 763, half2: 765, crossbow: 767, cert: 769 };
const NPC = { reldo: /^reldo$/i, baraek: /^baraek$/i, straven: /^straven$/i, jonny: /^jonny the beard$/i, weaponsmaster: /^weaponsmaster$/i, tramp: /^tramp$/i, katrine: /^katrine$/i, curator: /^curator$/i, king: /^king roald$/i };
const AT = {
    reldo: { x: 3209, z: 3495 }, baraek: { x: 3218, z: 3435 }, straven: { x: 3246, z: 9780 }, jonny: { x: 3223, z: 3395 },
    tramp: { x: 3208, z: 3391 }, katrine: { x: 3186, z: 3385 }, curator: { x: 3255, z: 3445 }, king: { x: 3222, z: 3476 },
    store: { x: 3251, z: 3386 },                       // outside the weapon store door, where a strong helper trades
    meet: { x: 3209, z: 3391 },                        // beside the tramp, where a weak helper trades (helperMeets)
};
const LOC = {
    bookcase: { id: 2402, x: 3212, z: 3493 },          // questbookcase op2 Check (quest_blackarmgang.rs2:1-12)
    cellar: { id: 1754, x: 3244, z: 3383 },            // ladder_cellar down to the Phoenix HQ (z + 6400)
    hqLadder: { id: 2405, x: 3244, z: 9783 },          // phoenixladder up to 3244,3382 (ladders.rs2:124-126)
    hqDoor: { id: 2397, x: 3247, z: 9779 },            // phoenixdoor, north wall; opens at %phoenixgang >= 9
    chest: { id: 2403, x: 3235, z: 9761 },             // phoenixshutchest -> phoenixopenchest 2404 (op1 Search)
    storeDoor: { id: 2398, x: 3251, z: 3385 },         // phoenixdoor2: the key on it from outside, op1 from inside
    storeLadder: { id: 1747, x: 3252, z: 3384 },       // ladder up; laddertop 1746 on level 1
    baDoor: { id: 2399, x: 3185, z: 3388 },            // blackarmdoor, south wall of 3185,3388; opens at %blackarmgang >= 3
    baStairs: { id: 1722, x: 3188, z: 3389 },          // stairs up to 3188,3392,1 (stairs.rs2:10)
    baStairsTop: { id: 1723, x: 3188, z: 3390 },       // stairstop down to 3188,3388,0 (stairs.rs2:55)
    cupboard: { id: 2400, x: 3188, z: 3385 },          // level 1; blackarmcupboardopen 2401 op2 Search
};
// RS2-verified dialog burst plans (areas/area_varrock/scripts/{tramp,katrine,curator,king_roald}.rs2).
export const ARRAV_TRAMP_PLAN: readonly PlanToken[] = ['R', 2485, 'R', 'R', 2462, 'R', 'R', 'R'];
export const ARRAV_KATRINE1_PLAN: readonly PlanToken[] = [
    'R', 'R', 2471, 'R', 'R', 2471, 'R', 'R', 2471, 'R', 'R', 'R', 'R', 2461,
    'R', 'R', 'R', 'R', 'R', 'R', 2461, 'R', 'R',
];
export const ARRAV_KATRINE2_PLAN: readonly PlanToken[] = ['R', 'R', 'R', 'R'];
export const ARRAV_CURATOR_PLAN: readonly PlanToken[] = ['R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R'];
export const ARRAV_KING_PLAN: readonly PlanToken[] = ['R', 'R', 'R', 'R', 'R', 'R', 'R'];
/**
 * True when the helper claims the second certificate at King Roald. An Iron Man run needs only the main's quest: live
 * NotHaggis ended with both shield halves in its pack because its 11 Hitpoints helper had no safe route past the
 * level 17 Monk of Zamorak in the palace hall.
 */
export function helperClaimsReward(main: string, env: Readonly<Record<string, string | undefined>> = process.env): boolean {
    return !isProtectedIronmanAccount(main, env);
}
const exact = (n: string) => new RegExp(`^${n}$`, 'i');
export function seesPartner(players: readonly { name: string }[], login: string): boolean {
    const target = exact(login);
    return players.some(p => matchesPlayerName(target, p.name));
}

export const ARRAV_SPOTS = [
    ...Object.values(AT),
    { x: LOC.bookcase.x, z: LOC.bookcase.z },
    { x: LOC.cellar.x, z: LOC.cellar.z },
    { x: LOC.hqLadder.x, z: LOC.hqLadder.z },
    { x: LOC.chest.x, z: LOC.chest.z },
    { x: LOC.storeDoor.x, z: LOC.storeDoor.z },
    { x: LOC.baDoor.x, z: LOC.baDoor.z },
    { x: LOC.cupboard.x, z: LOC.cupboard.z },
];

type Q = Awaited<ReturnType<typeof openQuest>>;
type MainSession = NonNullable<NonNullable<Parameters<typeof openQuest>[0]>['session']>;

/**
 * Why a helper cannot do the Phoenix side, from its quest journal before its first walk (empty: it can). A complete
 * Phoenix side leaves the chest empty (quest_blackarmgang.rs2:36), and Hero's Quest needs it complete (quest_hero.rs2:4),
 * so a Hero's Quest Phoenix partner is no Arrav partner. The helper part starts at Reldo, which serves only a quest not
 * started. A helper that holds the key and the Phoenix half did its part already. MoreHaggis plan-19-qp-free-early sent
 * Mightyrod, the HaggisIron Hero's Quest Phoenix partner, to Reldo.
 */
export function arravPartnerRefusals(journal: string | undefined, key: number, half: number, stage?: ArravStage): string[] {
    if (key >= 1 && half >= 1) return [];
    if (journal === 'complete') return ['Shield of Arrav complete: the Phoenix chest gives no second half'];
    if (journal !== 'started') return [];
    // A started helper resumes its Phoenix part from its journal stage, or it gave its key and half to the main.
    if (stage?.black) return ['Shield of Arrav started on the Black Arm side: the Phoenix chest is for the Phoenix side'];
    if (stage) return [];
    return ['Shield of Arrav started without the key and the Phoenix half: the helper part starts at Reldo'];
}

/**
 * The two sides of a Shield of Arrav journal (quest_blackarmgang/scripts/blackarmgang_journal.rs2): `black` is
 * %blackarmgang (1 the tramp, 2 Katrine asked for the crossbows, 3 joined) and `phoenix` is %phoenixgang (1 Reldo, 2
 * the book, 3 Reldo again, 4 Baraek, 8 Straven asked for the report, 9 joined). Undefined while no line is read.
 */
export type ArravStage = { black: number; phoenix: number; complete: boolean };
export function arravJournalStage(body: string): ArravStage | undefined {
    const t = journalText(body);
    if (/QUEST COMPLETE/i.test(t)) return { black: 0, phoenix: 0, complete: true };
    const black = /allowed me to join the Black Arm Gang/i.test(t) ? 3
        : /She offered to let me join the gang in return for stealing/i.test(t) ? 2
        : /speak to (?:their leader, )?Katrine/i.test(t) ? 1 : 0;
    const phoenix = /allowed me to join the Phoenix Gang/i.test(t) ? 9
        : /in return for killing Jonny the Beard/i.test(t) ? 8
        : /I should find them and join/i.test(t) ? 4
        : /I should speak to him next/i.test(t) ? 3
        : /if he knows anything more about this/i.test(t) ? 2
        : /Reldo says there is a quest hidden/i.test(t) ? 1 : 0;
    if (black || phoenix || /I can start this quest by speaking to Reldo/i.test(t)) return { black, phoenix, complete: false };
    return undefined;
}

/** A joined Phoenix helper that holds neither the key nor its half traded them to the main before. */
export const arravTraded = (stage: ArravStage | undefined, key: number, half: number): boolean =>
    stage?.phoenix === 9 && key < 1 && half < 1;

/** Only a helper with enough melee stats clears the Weaponsmaster (lvl 23); weaker helpers trade and let the main kill him. */
// Jonny the Beard has 8 hitpoints and hits 1 (varrock.npc [jonny_the_beard]). A new helper has 10 hitpoints and no food, so
// at the quest retreat floor of 5 it loses about as often as he does, and it then logs out too weak to start again. A
// logged-in tick of the helper costs no board. So it fights down to JONNY_FLOOR, rests beside Straven, where nothing
// attacks, and fights again. Hitpoints come back at 1 in 100 ticks (login.rs2 health_regen).
const WIND_STRIKE_RUNES = [556, 558] as const, WIND_STRIKE_TICKS = 5;
const JONNY_FLOOR = 3, JONNY_ROUNDS = 5, REST_HP = 10;
/** The hitpoints to rest to before the fight: all of a new helper's, and never the long rest of a strong one. */
export const helperRestTarget = (base: number): number => Math.min(base, REST_HP);

type HelperLevels = { attack: number; strength: number; defence: number; hitpoints: number };
export function shouldHelperClearWeaponsmaster(levels: HelperLevels): boolean {
    return levels.attack >= 30 && levels.strength >= 30 && levels.hitpoints >= 35;
}
/**
 * Where the pair trades. A hit closes the trade window (npc_combat_melee.rs2 if_close), and the Mugger beside the weapon
 * store (spawn 3249,3391, wander 12, hunt 5) attacks a new helper there: live ThirdLeg lost 8 of 11 hitpoints in 80 ticks
 * while FastHaggis stood beside it with no trade. No attacker reaches the tramp, and the main passes him on its way.
 * Benches: extra:arrav-weak-helper-black-0, extra:arrav-weak-helper-black-1.
 */
export const helperMeets = (levels: HelperLevels): { x: number; z: number } =>
    shouldHelperClearWeaponsmaster(levels) ? AT.store : AT.meet;
const helperLevels = (q: Q) => ({
    attack: q.s.sdk.getSkill('Attack')?.baseLevel ?? 0,
    strength: q.s.sdk.getSkill('Strength')?.baseLevel ?? 0,
    defence: q.s.sdk.getSkill('Defence')?.baseLevel ?? 0,
    hitpoints: q.s.sdk.getSkill('Hitpoints')?.baseLevel ?? 0,
});

// Starts `start` at the first call and returns the same promise to every later call.
export function onceStart<T>(start: () => Promise<T>): () => Promise<T> {
    let p: Promise<T> | undefined;
    return () => p ??= start();
}

export async function runQuestArrav(): Promise<void> {
// The main's session when quest-sweep hands it over, taken before the helper's login: the handoff ends after 60 s
// (sweep-travel.ts handOver) and the helper's login can take longer (route chain 50267156882 seed 7: BOOT 133562 ms).
const handed = (globalThis as { QUEST_SESSION?: MainSession }).QUEST_SESSION;
const mainSession = handed?.name.toLowerCase() === MAIN.toLowerCase() ? handed : undefined;
let m: Q | undefined, helper: Q | undefined;
// The main logs in when the helper is back outside the weapon store with the weaponsmaster dead, so the helper waits for
// the main, never the main for the helper. Each logged-in tick of the main costs every open board; a tick of the helper
// costs none. Route chain 50261125121 seed 7 started the main first: the helper came out 18 ticks after the main
// reached the store. A main that is already online starts its tramp talk before the helper's login: route chain
// 50268999170 started it after, and the main stood 42-44 ticks idle on seeds 7, 8 and 9 while the helper logged in.
// A started main goes on from its %blackarmgang (arravJournalStage). The row's bank-all step before this one banks its
// quest items, so they come out of the bank first.
// Benches: extra:arrav-resume-black-3, extra:arrav-resume-black-1, extra:arrav-helper-fresh, extra:arrav-helper-resume-phoenix-4.
let mainStage = 0;
const QUEST_ITEMS = [ITEM.key, ITEM.half1, ITEM.half2, ITEM.crossbow, ITEM.cert];
const readStage = (q: Q) => readQuestJournalStage(q as never, 'blackarmgang', /shield of arrav/i, arravJournalStage);
async function withdrawQuestItems(q: Q): Promise<void> {
    if (q.cheb(3185, 3436) > 12 && q.cheb(3253, 3421) > 12) await q.walk('main bank', [{ x: 3185, z: 3436, tol: 2 }]);
    await q.s.bot.openBank();
    if (!(await q.waitUntil(() => !!q.st()?.bank?.isOpen, 15))) await q.fail('main bank unavailable');
    for (const id of QUEST_ITEMS) {
        const row = q.st()?.bank?.items?.find((i: any) => i.id === id && i.count > 0);
        if (!row) continue;
        const before = q.cnt(id);
        await q.s.bot.withdrawItem(row, row.count);
        await q.waitUntil(() => q.cnt(id) > before, 10);
    }
    await q.s.bot.closeBank();
    await q.waitUntil(() => !q.st()?.bank?.isOpen, 8);
}
// The store until the helper is in the world: a strong helper comes out there, and the walk goes on beside its login.
const mainToMeeting = async (q: Q) => {
    const at = helper ? helperMeets(helperLevels(helper)) : AT.store;
    if (q.cheb(at.x, at.z) > 2) await q.walk('main to the helper', [{ x: at.x, z: at.z, tol: 1 }]);
};
// The row banks the whole pack at the Varrock west bank first (plan-stages.ts qp-free-early). One set of runes for Varrock
// Teleport comes back out there: it takes the main from the Black Arm cupboard to the square before the museum. Practice:
// extra:arrav-ironman-row.
const packCupboardCast = async (q: Q): Promise<void> => {
    if (q.canCast('magic:varrock_teleport') || q.cheb(3185, 3436) > 8) return;
    const held = envReserveCounts();
    const kit = bankCastKit('magic:varrock_teleport', q.s.sdk.getSkill('Magic')?.baseLevel ?? 1, q.s.bankView?.() ?? [],
        new Map([[563, held?.lawrune ?? 0], [556, held?.airrune ?? 0], [554, held?.firerune ?? 0]]));
    if (!kit.length) return;
    const bank = prepHandle(q);
    await openBankChecked(bank, 'cupboard teleport', { x: 3185, z: 3436, level: 0 });
    await withdrawIdsChecked(bank, kit);
    await closeBankChecked(bank);
};
const mainPrep = async (q: Q) => {
    const journal = questFlags((q.s as any).client)?.find(f => f.name === 'Shield of Arrav')?.state;
    mainStage = journal === 'started' ? (await readStage(q)).black : 0;
    if (mainStage > 0) {
        await withdrawQuestItems(q);
        console.log(`ARRAV_RESUME ${JSON.stringify({ black: mainStage, held: Object.fromEntries(QUEST_ITEMS.map(id => [id, q.cnt(id)])) })}`);
        if (mainStage < 3 && !q.has(ITEM.half1) && q.cnt(ITEM.cert) < 2) {
            await mainToMeeting(q);
        }
        return;
    }
    await packCupboardCast(q);
    if (q.cheb(AT.tramp.x, AT.tramp.z) > 8) await q.walk('main to tramp', [{ x: AT.tramp.x, z: AT.tramp.z + 1, tol: 2 }]);
    // 1. The tramp: "Is there anything down this alleyway?", "Do you think they would let me join?" sets 1.
    await q.talk('tramp', NPC.tramp, [/anything down this alleyway/i, /would let me join/i], () => q.sawText(/lady down there called katrine/i), AT.tramp, 60, true, ARRAV_TRAMP_PLAN);
    q.milestone(1);
    await mainToMeeting(q);
};
const mainReady = onceStart(async () => {
    const opened = await openQuest({ name: MAIN, session: mainSession, cap: 1500, others: () => helper ? [helper.s] : [], burst: true });
    m = opened;
    await mainPrep(opened);
    return opened;
});
// The rejection reaches the `await mainReady()` below.
const startMain = () => { mainReady().catch(() => {}); };
// A plan row keeps the main online between its steps (plan-row-live.ts pooled session): the bank-all step before this one
// leaves it at the bank. Route chain 50271303922 seed 7 read only the sweep handover here: the main sent nothing from
// t=19995 to t=20052 at 3185,3436 with the bank open, while the helper logged in and killed the weaponsmaster.
const mainOnline = mainSession !== undefined || accountOnline(MAIN);
if (mainOnline && !PREPARE) startMain();
const h: Q = await openQuest({ name: HELPER, cap: 6000, others: () => m ? [m.s] : [], burst: true, lowHpPlanned: PREPARE });
helper = h;
const done = (q: Q) => { let d = false; q.s.onTick(() => { if (!d && q.msgCount(/quest complete/i) > 0) d = true; }); return () => d; };
const attackOp = (n: any) => n.optionsWithIndex?.find((o: any) => /attack/i.test(o.text))?.opIndex ?? 2;
const ground = (q: Q, id: number): any[] => (q.st()?.groundItems ?? []).filter((g: any) => g.id === id && canSessionLootGroundItem(q.s, g)).sort((a: any, b: any) => a.distance - b.distance);
const loc = (q: Q, l: { id: number; x: number; z: number }, re?: RegExp) => q.locAt(l.x, l.z, re) ?? l;
// Kill an NPC, then pick up `drops` (item ids) from the floor. Wind Strike while the pack has its runes: it hits 2 where a
// new account's melee hits 1. False: the hitpoints fell to `floor` first.
async function killAndLoot(q: Q, label: string, re: RegExp, home: { x: number; z: number }, want: () => boolean, drop: number, floor: number, maxTicks = 300): Promise<boolean> {
    let lootAt = -10;
    for (let t = 0; t < maxTicks && !want(); t++) {
        await q.guard(label);
        if (q.hp() <= floor) return false;
        const g = ground(q, drop)[0];
        if (g) { if (t - lootAt >= 2) { lootAt = t; await q.s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: g.id, reason: 'SDK' }); } }
        else {
            const n = q.npc(re);
            if (!n) { if (t % 10 === 0) await q.dash(`${label} approach`, home.x, home.z, 3); }
            else if (q.has(WIND_STRIKE_RUNES[0]) && q.has(WIND_STRIKE_RUNES[1])) {
                if (t % WIND_STRIKE_TICKS === 0) await q.s.direct({ type: 'spellOnNpc', npcIndex: n.index, spellComponent: componentId('magic:wind_strike'), reason: 'SDK' });
            } else if (t % 4 === 0 && !q.engaged(n)) await q.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: attackOp(n), reason: 'SDK' });
        }
        await q.waitTicks(1);
    }
    if (!want()) await q.fail(`${label}: no drop`);
    return true;
}

async function restHelper(q: Q): Promise<void> {
    const target = helperRestTarget(helperLevels(q).hitpoints);
    if (q.hp() < target) console.log(`HELPER_REST ${JSON.stringify({ hp: q.hp(), target, tick: q.T() })}`);
    for (let t = 0; t < 1200 && q.hp() < target; t += 10) {
        await q.guard('helper rest');
        await q.waitTicks(10);
    }
    if (q.hp() < target) await q.fail(`helper rest ended at ${q.hp()} of ${target} hitpoints`);
}

// Open a chest or cupboard (it becomes `openId`), then Search it; the half comes after the message boxes
// (quest_blackarmgang.rs2:34-41, 110-116).
async function searchFor(q: Q, label: string, l: { id: number; x: number; z: number }, openId: number, item: number): Promise<void> {
    for (let i = 0; i < 6 && !q.has(item); i++) {
        await q.guard(label);
        if (i > 0) q.stats.retries++;
        // The open loc is found by its Search option near the tile (by id on the tile, a trial waited 10 ticks).
        const open = () => q.locs().find((o: any) => o.x === l.x && o.z === l.z && (o.id === openId || (o.optionsWithIndex ?? []).some((p: any) => /^search$/i.test(p.text))));
        const c = open();
        await q.opLoc(c ?? q.locAt(l.x, l.z) ?? l, c ? q.opIndex(c, /search/i) : 1);
        // The walk to the loc is part of the click, so the wait covers it (10 ticks was short in a trial).
        await q.waitUntil(() => q.has(item) || q.dialogOpen() || (!c && !!open()), 25);
        if (q.dialogOpen()) await q.converse([], () => q.has(item) && !q.dialogOpen(), 12);
    }
    if (!q.has(item)) await q.fail(`${label}: no item ${item}`);
}

// Takes both crossbows on level 1 of the weapon store. If the weaponsmaster is back, attack him first: the pickup is
// refused while he is within 10 tiles.
async function takeCrossbows(q: Q): Promise<void> {
    let pickedAt = -10;
    for (let i = 0; i < 100 && q.cnt(ITEM.crossbow) < 2; i++) {
        await q.guard('crossbows');
        const w = q.npc(NPC.weaponsmaster);
        if (w) { if (!q.engaged(w)) await q.s.direct({ type: 'interactNpc', npcIndex: w.index, optionIndex: attackOp(w), reason: 'SDK' }); }
        else { const g = ground(q, ITEM.crossbow)[0]; if (g && i - pickedAt >= 1) { pickedAt = i; await q.s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: g.id, reason: 'SDK' }); } }
        await q.waitTicks(1);
    }
    if (q.cnt(ITEM.crossbow) < 2) await q.fail(`crossbows ${q.cnt(ITEM.crossbow)}`);
}

const storeIn = (q: Q) => q.step('store door in', () => q.useOnLoc(ITEM.key, loc(q, LOC.storeDoor)), () => (q.pos()?.worldZ ?? 9999) <= LOC.storeDoor.z, 10, 4);
const storeOut = async (q: Q) => {
    await q.climb('store down', () => q.findLoc(l => l.x === LOC.storeLadder.x && l.z === LOC.storeLadder.z && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text))) ?? { ...LOC.storeLadder, id: 1746 }, /climb-down/i, () => q.lvl() === 0);
    await q.walk('store door out', [{ x: LOC.storeDoor.x, z: LOC.storeDoor.z, tol: 0 }]);
    await q.step('store door out', () => q.opLoc(loc(q, LOC.storeDoor), 1), () => (q.pos()?.worldZ ?? 0) > LOC.storeDoor.z, 10, 4);
};

// From the door to the upper floor. An account that was stopped upstairs stands there: the walker has no way down.
const storeUp = async (q: Q, tol: number) => {
    if (q.lvl() === 1) return;
    if (q.cheb(AT.store.x, AT.store.z) > 2 * tol) await q.walk('store door', [{ x: AT.store.x, z: AT.store.z, tol }]);
    await storeIn(q);
    await q.climb('store up', () => loc(q, LOC.storeLadder, /ladder/i), /climb-up/i, () => q.lvl() === 1);
};

// ---- The helper at the weapon store: clear the weaponsmaster for the main, then come out to trade ----
// The weaponsmaster (spawn 3246,3384 level 1, maps/m50_52.jm2) respawns after his death: respawnrate=700 in
// varrock.npc [weaponsmaster], which World.removeNpc scales by (4000 - players) / 4000 with players capped at 2000
// (World.ts scaleByPlayerCount): he stays dead for 350 ticks or more. So the helper kills him as soon as it is upstairs.
// The main's login, tramp, walk, trade, door and ladder take about 100 ticks after that (route chain 50261125121 seed 7:
// the main at the store 56 ticks after its start, the crossbows 41 ticks after that); takeCrossbows covers a respawn.
async function helperStore(q: Q): Promise<void> {
    await storeUp(q, 0);
    for (let i = 0; i < 60 && q.npc(NPC.weaponsmaster); i++) {
        await q.guard('weaponsmaster');
        const w = q.npc(NPC.weaponsmaster);
        if (w && !q.engaged(w)) await q.s.direct({ type: 'interactNpc', npcIndex: w.index, optionIndex: attackOp(w), reason: 'SDK' });
        await q.waitTicks(1);
    }
    if (q.npc(NPC.weaponsmaster)) await q.fail('weaponsmaster still alive');
    q.milestone('h-kill');
    await storeOut(q);
    q.milestone('h-ready');
}

// ---- The helper's Phoenix part (done once, before the main arrives) ----
// It ends outside the weapon store door with the key and the Phoenix half. `--prepare-helper` stops there, logged out:
// the tile of the quest_arrav_staged preset (packages/practice/src/presets-gang.ts).
// `from` is the helper's %phoenixgang from its journal (arravJournalStage): a helper that stopped part way goes on from
// that step. Reldo serves only a quest not started, so a started helper never talks to him again from the start.
async function helperPart(q: Q, from = 0): Promise<void> {
    await leaveHelperTutorial(q);
    const under = () => (q.pos()?.worldZ ?? 0) > 6000;
    if (from < 4 && q.cnt(995) < 20) {
        const p = q.pos();
        const nearBank = !!p && p.level === 0 && (
            Math.max(Math.abs(p.worldX - 3185), Math.abs(p.worldZ - 3436)) <= 12
            || Math.max(Math.abs(p.worldX - 3253), Math.abs(p.worldZ - 3421)) <= 12
        );
        if (!nearBank) await q.walk('helper bank', [{ x: 3185, z: 3436, tol: 2 }]);
        await q.s.bot.openBank();
        if (!(await q.waitUntil(() => !!q.st()?.bank?.isOpen, 15))) await q.fail('helper bank unavailable');
        const bankCoins = q.st()?.bank?.items?.find((i: any) => i.id === 995);
        const need = Math.max(0, 20 - q.cnt(995));
        if (bankCoins && need > 0) {
            await q.s.bot.withdrawItem(bankCoins, need);
            await q.waitUntil(() => q.cnt(995) >= 20, 10);
        }
        await q.s.bot.closeBank();
        await q.waitUntil(() => !q.st()?.bank?.isOpen, 8);
        if (q.cnt(995) < 20) await q.fail(`${PARTNER_KIT_MISSING} ["20 coins for Baraek"] helper needs 20 coins for Baraek (held=${q.cnt(995)})`);
    }
    if (from < 1) {
        await q.talk('reldo 1', NPC.reldo, [/in search of a quest/i], () => q.sawText(/a book called 'the shield of arrav'/i), AT.reldo);
        q.milestone('h-reldo');
    }
    if (from < 2) {
        // The take is after a chat page and a message box (quest_blackarmgang.rs2:8-12).
        if (!q.has(ITEM.book)) {
            await q.step('bookcase', () => q.opLoc(loc(q, LOC.bookcase), 2), () => q.has(ITEM.book) || q.dialogOpen(), 15, 4);
            await q.converse([], () => q.has(ITEM.book) && !q.dialogOpen(), 15);
        }
        if (!q.has(ITEM.book)) await q.fail('no book');
        // Reading sets %phoenixgang 2 before the book opens (arrav_book.rs2:1-11).
        await q.s.direct({ type: 'useInventoryItem', slot: q.slot(ITEM.book)!, optionIndex: 1, reason: 'SDK' });
        await q.waitTicks(1);
        await q.s.direct({ type: 'closeModal', reason: 'SDK' });
    }
    if (from < 3) {
        await q.talk('reldo 2', NPC.reldo, [], () => q.sawText(/baraek, the fur trader/i), AT.reldo);
        q.milestone('h-book');
    }
    if (from < 4) {
        await q.walk('to baraek', [{ x: AT.baraek.x, z: AT.baraek.z - 1, tol: 3 }]);
        await q.talk('baraek', NPC.baraek, [/where i can find the phoenix gang/i, /have 20 gold coins/i], () => q.sawText(/vtam corporation/i), AT.baraek);
        q.milestone('h-baraek');
    }
    const downCellar = async (label: string) => {
        await q.walk(`${label} cellar`, [{ x: 3244, z: 3382, tol: 1 }]);
        await q.climb(`${label} down`, () => loc(q, LOC.cellar, /ladder/i), /climb-down/i, under);
    };
    const upLadder = async (label: string) => {
        await q.walk(`${label} hq ladder`, [{ x: 3244, z: 9782, tol: 1 }]);
        await q.climb(`${label} up`, () => loc(q, LOC.hqLadder, /ladder/i), /climb-up/i, () => !under());
    };
    if (from < 8) {
        await downCellar('straven 1');
        await q.talk('straven 1', NPC.straven, [/i know who you are/i, /offer you my services/i], () => q.sawText(/jonny the beard/i), AT.straven);
        q.milestone('h-straven');
    }
    if (from < 9) {
        if (!q.has(ITEM.report)) {
            q.planLowHp(true);
            for (let round = 1; !q.has(ITEM.report); round++) {
                if (round > JONNY_ROUNDS) await q.fail(`jonny: no report after ${JONNY_ROUNDS} rounds`);
                if (q.hp() < helperRestTarget(helperLevels(q).hitpoints) && !under()) await downCellar('rest');
                await restHelper(q);
                if (under()) await upLadder('jonny');
                await q.walk('to jonny', [{ x: AT.jonny.x, z: AT.jonny.z, tol: 4 }]);
                if (!(await killAndLoot(q, 'jonny', NPC.jonny, AT.jonny, () => q.has(ITEM.report), ITEM.report, JONNY_FLOOR))) console.log(`JONNY_ROUND_LOST ${JSON.stringify({ round, hp: q.hp(), tick: q.T() })}`);
            }
            q.milestone('h-report');
        }
        if (!under()) await downCellar('straven 2');
        await q.talk('straven 2', NPC.straven, [], () => q.has(ITEM.key), AT.straven);
        q.milestone('h-joined');
    }
    if (!q.has(ITEM.key)) {
        if (!under()) await downCellar('straven spare');
        await q.talk('straven spare', NPC.straven, [], () => q.has(ITEM.key), AT.straven);
    }
    if (!q.has(ITEM.half1)) {
        if (!under()) await downCellar('hq');
        // The HQ door (joined: it opens and moves the player through, quest_blackarmgang.rs2:14-30, 66-86), the chest.
        await q.walk('hq door', [{ x: LOC.hqDoor.x, z: LOC.hqDoor.z + 1, tol: 1 }]);
        await q.step('hq door in', () => q.opLoc(loc(q, LOC.hqDoor), 1), () => (q.pos()?.worldZ ?? 9999) <= LOC.hqDoor.z, 10, 4);
        await q.walk('to chest', [{ x: LOC.chest.x, z: LOC.chest.z + 1, tol: 0 }]);
        await searchFor(q, 'chest', LOC.chest, 2404, ITEM.half1);
        q.milestone('h-half');
        await q.walk('hq door out', [{ x: LOC.hqDoor.x, z: LOC.hqDoor.z, tol: 0 }]);
        await q.step('hq door out', () => q.opLoc(loc(q, LOC.hqDoor), 1), () => (q.pos()?.worldZ ?? 0) > LOC.hqDoor.z, 10, 4);
    }
    if (under()) await upLadder('store');
    await helperToMeeting(q);
    q.milestone('h-store');
}
async function helperToMeeting(q: Q): Promise<void> {
    const at = helperMeets(helperLevels(q));
    if (q.cheb(at.x, at.z) > 0) await q.walk('helper to the meeting', [{ x: at.x, z: at.z, tol: 0 }]);
}

try {
    const journal = questFlags((h.s as any).client)?.find(f => f.name === 'Shield of Arrav')?.state;
    const hStage = journal === 'started' ? await readStage(h) : undefined;
    const refusals = arravPartnerRefusals(journal, h.cnt(ITEM.key), h.cnt(ITEM.half1), hStage);
    if (refusals.length) await h.fail(`${PARTNER_CANNOT_SERVE} ${JSON.stringify(refusals)}`);
    const traded = arravTraded(hStage, h.cnt(ITEM.key), h.cnt(ITEM.half1));
    if (hStage) console.log(`ARRAV_HELPER_RESUME ${JSON.stringify({ phoenix: hStage.phoenix, traded })}`);
    if (PREPARE) {
        await helperPart(h, hStage?.phoenix ?? 0);
        // The pre-stage runs beside earlier stages or while the main is logged out, so the rest costs no board a tick.
        h.planLowHp(true);
        await restHelper(h);
        const half = h.cnt(ITEM.half1), key = h.cnt(ITEM.key);
        return await h.end(half === 1 && key === 1, `phoenix-ready half=${half} key=${key}`);
    }
    // A helper that holds the key and the Phoenix half did its part before (a --prepare-helper pre-stage).
    const staged = READY || traded || (h.has(ITEM.key) && h.has(ITEM.half1));
    if (!staged) await helperPart(h, hStage?.phoenix ?? 0);
    if (!traded) {
        if (!h.has(ITEM.key) || !h.has(ITEM.half1)) await h.fail(`helper not ready key=${h.cnt(ITEM.key)} half1=${h.cnt(ITEM.half1)}`);
        if (shouldHelperClearWeaponsmaster(helperLevels(h))) await helperStore(h);
        else await helperToMeeting(h);
    }
    const helperPrep = h.T();
    console.log(`MILESTONE helper-ready ${helperPrep}`);
    startMain();
    const q = await mainReady();
    const mainDone = done(q), helperDone = done(h);
    let mainTicks = -1;
    const sees = (a: Q, name: string) => seesPartner(a.st()?.nearbyPlayers ?? [], name);

    // A main that went on past the trade holds the half (or the certificates it gave): a traded helper has nothing left.
    const needStore = mainStage < 3 && q.cnt(ITEM.crossbow) < 2;
    const alreadyTraded = traded || q.cnt(ITEM.cert) >= 2 || q.has(ITEM.half1) || mainStage >= 3;
    if (alreadyTraded) {
        if (traded && q.cnt(ITEM.cert) < 2 && !q.has(ITEM.half1)) await q.fail('helper traded its half before; the main holds no half');
        if (traded && needStore && !q.has(ITEM.key)) await q.fail('helper traded its key before; the main holds no key');
    } else {
        await mainToMeeting(q);
        if (!(await h.waitUntil(() => sees(h, MAIN), 30))) await q.fail('helper does not see the main');
        // 2. The trade: the key and the Phoenix half only. Both are partner-quest items, so the main stays an Iron Man.
        const serve = q.s.bot.serveTrades({ from: exact(HELPER), maxTrades: 1, timeout: 60_000 });
        const give = await h.s.bot.trade(exact(MAIN), { give: [{ item: /^key$/i, amount: 1 }, { item: /^broken shield$/i, amount: 1 }], timeout: 60_000 });
        await serve;
        if (!q.has(ITEM.key) || !q.has(ITEM.half1)) await q.fail(`trade: ${give.success ? 'ok' : (give as any).message} key=${q.has(ITEM.key)} half1=${q.has(ITEM.half1)}`);
        q.milestone('trade');
    }
    // 3. The weapon store: the key on the door from the north, the ladder, both crossbows, out again.
    if (needStore) {
        await storeUp(q, 1);
        await takeCrossbows(q);
        q.milestone('crossbows');
        await storeOut(q);
    }

    // The helper waits beside the king for the second certificate (runs beside the main's part), or logs out.
    const helperClaims = helperClaimsReward(MAIN);
    const helperTail = (async () => {
        if (!helperClaims) {
            // The main's end settles its own session only, so a slow helper logout cannot fail a finished quest.
            helper = undefined;
            await h.dispose().catch(() => undefined);
            await settle([h.s], true, `arrav helper ${HELPER} left after the trade`, { log: l => console.log(`HELPER_SETTLE ${l}`) });
            return 'left';
        }
        await h.walk('helper to king', [{ x: AT.king.x, z: AT.king.z - 2, tol: 2 }]);
        const r = await h.s.bot.serveTrades({ from: exact(MAIN), maxTrades: 1, timeout: 900_000 });
        if (!h.has(ITEM.cert)) return `no certificate (${JSON.stringify(r).slice(0, 120)})`;
        await h.talk('helper king', NPC.king, [], () => helperDone(), AT.king, 60, true, ARRAV_KING_PLAN);
        await h.converse([], () => !h.dialogOpen(), 10);
        return 'ok';
    })();

    // 4. Katrine: her room is reached from the east through two shut doors (loc_1530 at 3196,3384 and 3190,3384,
    // maps/m49_52.jm2); the HQ door 3185,3388 stays shut until joined. "Ok, no problem." sets 2. Her first talk does not
    // look at the crossbows (katrine.rs2 katrine_standard), so the second talk follows in the same visit: joined (3).
    if (mainStage < 3) {
        (q.s.sdk as any).blockDoorTemporarily?.(0, LOC.baDoor.x, LOC.baDoor.z, 120_000);
        await q.walk('to katrine', [{ x: 3197, z: 3384, tol: 0 }]);
        await q.openDoor('katrine door 1', 3196, 3384);
        await q.dash('katrine room', 3191, 3384, 0, 10);
        await q.openDoor('katrine door 2', 3190, 3384);
        if (mainStage < 2) {
            await q.talk('katrine 1', NPC.katrine, [/heard you're the black arm gang/i, /rather not reveal my sources/i, /become a member of your gang/i, /give me a try/i, /ok, no problem/i],
                () => q.sawText(/weapon stash just next to a temple/i), { x: 3190, z: 3384 }, 60, true, ARRAV_KATRINE1_PLAN);
            q.milestone(2);
        }
        await q.talk('katrine 2', NPC.katrine, [], () => q.cnt(ITEM.crossbow) === 0, AT.katrine, 60, true, ARRAV_KATRINE2_PLAN);
        q.milestone(3);
    }
    // 5. The HQ door, the stairs, the cupboard (Open, then Search).
    const cupboard = q.cnt(ITEM.cert) < 2 && !q.has(ITEM.half2);
    if (cupboard) {
        await q.walk('ba door', [{ x: LOC.baDoor.x, z: LOC.baDoor.z - 1, tol: 0 }]);
        await q.step('ba door in', () => q.opLoc(loc(q, LOC.baDoor), 1), () => (q.pos()?.worldZ ?? 0) >= LOC.baDoor.z, 10, 4);
        await q.climb('ba stairs up', () => loc(q, LOC.baStairs, /stair/i), /climb-up/i, () => q.lvl() === 1);
        await searchFor(q, 'cupboard', LOC.cupboard, 2401, ITEM.half2);
        q.milestone('half2');
        // Climb down and clear the Black Arm door first when the account cannot cast Varrock Teleport.
        if (!q.canCast('magic:varrock_teleport')) {
            await q.climb('ba stairs down', () => q.findLoc((l: any) => l.x === LOC.baStairsTop.x && l.z === LOC.baStairsTop.z && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text))) ?? LOC.baStairsTop, /climb-down/i, () => q.lvl() === 0);
            await q.walk('ba door out walk', [{ x: LOC.baDoor.x, z: LOC.baDoor.z, tol: 0 }]);
            await q.step('ba door out', () => q.opLoc(loc(q, LOC.baDoor), 1), () => (q.pos()?.worldZ ?? 9999) < LOC.baDoor.z, 10, 4);
            await q.waitTicks(1);
        }
        // Varrock teleport from the cupboard (3212,3424, 43 tiles from the museum): the walk from the HQ door was 56 ticks.
        await q.teleport('varrock teleport', 'magic:varrock_teleport', 3212, 3424);
    }
    // 6. The curator: both halves give 2 certificates (curator.rs2:7-23).
    if (q.cnt(ITEM.cert) < 2) {
        await q.walk('to curator', [{ x: AT.curator.x, z: AT.curator.z - 1, tol: 3 }]);
        await q.talk('curator', NPC.curator, [], () => q.cnt(ITEM.cert) >= 2, AT.curator, 60, true, ARRAV_CURATOR_PLAN);
        q.milestone(4);
    }
    // 7. King Roald: one certificate, 600 coins, the quest (king_roald.rs2:9-28).
    await q.walk('to king', [{ x: AT.king.x, z: AT.king.z - 1, tol: 2 }]);
    // 8. The second certificate to the helper. The king takes one certificate from each player in its own dialog
    // (king_roald.rs2 [opnpc1,king_roald] is a player script), so a helper already in sight gets its certificate first
    // and both talks run at once. Given after the main's quest, the main waited 16 ticks for the helper's talk
    // (route chain 50247987017 seed 7: mainTicks=286, ticks=302).
    const giveCert = async (): Promise<void> => {
        const g2 = await q.s.bot.trade(exact(HELPER), { give: [{ item: /^certificate$/i, amount: 1 }], timeout: 60_000 });
        if (!g2.success) console.log(`WARN certificate trade ${(g2 as any).message}`);
    };
    const certFirst = helperClaims && sees(q, HELPER) && q.cnt(ITEM.cert) >= 2;
    if (certFirst) await giveCert();
    await q.talk('king', NPC.king, [], () => mainDone(), AT.king, 60, true, ARRAV_KING_PLAN);
    mainTicks = q.T();
    await q.converse([], () => !q.dialogOpen(), 10);
    q.milestone(5);
    if (helperClaims && !certFirst) {
        if (!(await q.waitUntil(() => sees(q, HELPER), 200))) await q.fail('helper not at the king');
        await giveCert();
    }
    let tailTimer: ReturnType<typeof setTimeout> | undefined;
    const tail = await Promise.race([
        helperTail,
        new Promise<string>(r => { tailTimer = setTimeout(() => r('helper timeout'), 120_000); (tailTimer as { unref?(): void }).unref?.(); }),
    ]).finally(() => { if (tailTimer) clearTimeout(tailTimer); });
    await q.end(mainDone() && (!helperClaims || (tail === 'ok' && helperDone())), `qp=1 mainTicks=${mainTicks} helperPrep=${READY ? 'preset' : helperPrep} helper=${tail} helperDone=${helperDone()} helperTicks=${h.T()}`);
} catch (e) { await (m ?? h).fail(String(e)); }
}

if (import.meta.main || !!(globalThis as { QUEST_SESSION?: unknown }).QUEST_SESSION) {
    await runQuestArrav();
}

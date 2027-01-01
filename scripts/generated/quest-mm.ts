// Monkey Madness from preset quest_mm (beside King Narnode, Grand Tree ground floor), at the planner's state for the
// rival-mm row: The Grand Tree (varp 150 = 160) and Tree Gnome Village (varp 111 = 9) complete, Attack 99, Magic 99,
// Prayer 43, Strength, Defence 1. Research and stage list: research/quest-plan.md section 1h. A strict account can
// fight in melee (kiteDemon), buy gnome food (buyMeals) and leave by Varrock Teleport or battleOnFoot.
// Stages (MM_FROM=<n> starts later, from a debug preset with the quest varps set):
//   10 Narnode starts the quest (%mm_main 1, the royal seal)       20 glider to Gandius, shipyard gate, Caranock
//   30 glider back, Narnode's orders                               40 Daero (three topics, Leave), the hangar, Waydar
//   50 the reinitialisation puzzle (raw OPHELD5, mm-puzzle.ts)     60 Daero, Waydar's glider to Crash Island
//   70 Lumdo, Waydar orders him: chapter 2 cutscene, Ape Atoll (2801,2707)
// MM_STOP=<n> ends the run (as a pass) at that milestone.
// MM_RELOG=0 waits online for the jail guard and the child toy; else those waits run logged out for the price of a relog.
import { openQuest, fireCast, fireSpell as resolveFireSpell, talkLapse, type PlanToken } from './quest-lib';
import { mealIds } from '../../packages/core/src/meals';
import type { Session } from '../../packages/core/src/inprocess';
import { relogAllowed, relogSession } from '../../packages/core/src/bot';
import { offlineClock, waitForEvent, type OfflineClock } from '../../packages/core/src/wait-offline';
import { componentId } from '../../packages/core/src/logout';
import { holdSessionPrayer, protectSessionPrayer } from '../../packages/core/src/prayer-guard';
import { depositPack } from '../../packages/core/src/deposit';
import { purchaseArrived } from '../../packages/core/src/shop-stock-wait';
import { withdrawBatchFast } from '../../packages/core/src/bank-trip';
import { solvePanel, solved, applyClick } from './mm-puzzle';
import { consumeInputDelayMap, selectQuestFood } from '../../packages/core/src/sustain';
import {
    bridgeStagingWaypoints,
    dungeonStops,
    dungeonStopsFrom,
    sigilEntryHp,
    GARDEN_BEND,
    templeEdgeStall,
    gardenEntryHp,
    atollEatAt,
    gardenCrossingHp,
    gardenCrossingReady,
    nearestPest,
    gardenWalkPrayer,
    gardenGuardThreat,
    auntGardenExitTicks,
    auntLoginWait,
    auntTicksToGarden,
    jailDashBranch,
    inJailArcherLane,
    jailExitNarrow,
    jailExitTicks,
    jailPickBranch,
    jailRelogPays,
    JAIL_PERIOD_TICKS,
    JAIL_READY_TICKS,
    JAIL_RELOG_MAX,
    jailStagingTile,
    jailStagingWalkReady,
    inMonkeyCage,
    isAtollKnockedOut,
    minderApproach,
    minderInSight,
    opClickDropped,
    opPageClosedByHit,
    JAIL_FALLBACK_ITER,
    inSleeperZone,
    patrolTimerTick,
    ropeClickWait,
    ropeExitMove,
    ropeExitPlan,
    childTalkTicks,
    demonOffencePrayers,
    kitePrayers,
    MM_SIGIL_POINTS,
    backpackMonkeyPage,
    narnodeOpeningPage,
    WAREHOUSE_DOOR_FRONT,
    templeBlockingGuards,
    canReturnViaVarrock,
    mmLumbridgeCasts,
    mmVarrockCasts,
    mmTeleportRunes,
    MM_GLIDER_TOLL,
    MM_VARROCK_CASTS,
    templeBoxTicks,
    templeMove,
    templeStepMealAt,
    TEMPLE_POCKET_TICKS,
    TEMPLE_REROLL_STILL,
    mmPlace,
    onTempleRoof,
    mmStatueFirst,
    MM_TUNNEL_POINTS,
    demonOpeningPrayer,
    demonRetreat,
    demonStopHolds,
    mmFillPoints,
    mmSigilAltar,
    mmSigilLost,
    mmWayOut,
    WAYMOTTIN,
    mmReturnAltar,
    mmResumeAltar,
    mmInHall,
    type MMReturnTo,
    MM_CHILD_LENDS,
    mmJournal,
    zooknockHasIt,
    mmResumeFrom,
    mmCastsLeft,
    mmResumeKit,
    mmLostBones,
    mmPackWeapon,
    MM_QUEST_ITEMS,
    type MMJournal,
    type MMPlace,
    restockTripFits,
    tunnelFoodShort,
    type PatrolGuardState,
    templeGuardToClear,
    DRAGON_SCIMITAR,
    SCIMITAR_ONLINE_LOOKS,
    SCIMITAR_ONLINE_TICKS,
    SCIMITAR_RESTOCK_WAITS,
    scimitarWaitTicks,
    waitsForScimitar,
    coinsBeforeDaga,
    tutabTravelBudget,
    tutabLawPlan,
    tutabResumePlan,
    tutabLawOrder,
    atollRestock,
    atollPrayer,
    pastSkeletons,
    tunnelPrayer,
    battleGuideApproach,
    battleWieldReady,
    waiterTrading,
    MM_MEAL_COINS as MEAL_COINS,
    mmBankFoods, atollBankMeals, mmBankMeals, GRAND_TREE_BANK as KIT_BANK,
    tutabTravelOrder,
    tutabAffordable,
    tutabBananas,
} from '../../packages/workers/src/quest/mm-helpers';
import { EAT_TICKS, hpFloorOf } from '../../packages/core/src/hp-floor';
import { OWN_NPCS, prayAtChurch } from '../../packages/workers/src/quest/helpers';
import { behindKharidToll, nearestBanks } from '../../packages/workers/src/quest/sweep-plan';
import { countById } from '../../packages/core/src/inventory-count';
import { questFlags } from '../../packages/core/src/quest-status';
import { declarePlannedWait } from '../../packages/core/src/status';
import { readQuestJournalStage } from '../../packages/core/src/quest-journal';
import { fireCastKit } from '../../packages/workers/src/combat/open-board-cast';

const R = (n: number): PlanToken[] => Array.from({ length: n }, () => 'R');

const ITEM = {
    seal: 4004, orders: 4005, dentures: 4006, encBar: 4007, mould: 4020, amulet: 4021, amuletUnstrung: 4022,
    talisman: 4023, greegree: 4031, backpackMonkey: 4033, sigil: 4035, goldBar: 2357, wool: 1759, bones: 3183,
    banana: 1963, prayerPot: [2434, 139, 141, 143], food: 385,
};
// The meals the eaters take: sharks, then the gnome food that the Gnome Waiter sells in the Grand Tree, most HP a slot
// first: chocolate bomb and tangled toad's legs (15 HP), worm hole and veg ball (12 HP), battas (10-11 HP), crunchies
// (7-8 HP) (consume_normal.dbrow; gnome.inv [giannerestaurant]).
const BOMBS = [2229, 2231], BOWLS = [2233, 2235];
const BATTAS = [2219, 2221, 2223, 2225, 2227], CRUNCHIES = [2237, 2239, 2241, 2243];
const MEALS = [...mealIds()];
/** The meals of a second start of the demon fight: the entry needs almost full Hitpoints. */
const DEMON_MEALS = 6;
const WAITER = { x: 2449, z: 3502 };                   // gnome_waiter 2448,3503 and 2450,3503, Grand Tree l1
const NARNODE = { x: 2466, z: 3497 };                  // grandtree_narnode, Grand Tree l0
const TALK_PAGE_TICKS = 200;                           // a talkChoose try sends Talk-to for up to this many ticks
const TREE_LADDER = { x: 2466, z: 3495 };              // l0 ladder, l1 laddermiddle, l2 grandtree_laddermiddle, l3 top
const PILOT = { x: 2464, z: 3501 };                    // l3 gnomepilot (^ta_quir_priw 3_38_54_33_45)
const AL_KHARID_GATE = { x: 3268, z: 3227 };           // Al Kharid toll gate (border_gate.rs2, 10 coins)
const KAR_HEWO = { x: 3284, z: 3212 };                 // ^kar_hewo 0_51_50_20_11 (glider.constant:5, m51_50.jm2:5592)
const GANDIUS = { x: 2971, z: 2969 };                  // ^gandius 0_46_46_27_25 (glider.constant:1)
const GANDIUS_PILOT = { x: 2970, z: 2973 };
const SHIP_GATE = { x: 2945, z: 3041 };                // grandtree_fencegate_l
const CARANOCK = { x: 2956, z: 3025 };
const DAERO = { x: 2484, z: 3486 };                    // l1, the Grand Tree bar
const HANGAR = { x: 2393, z: 9892 };                   // 0_37_154_25_36 (mm_daero.rs2:234)
const PANEL = { x: 2394, z: 9883 };                    // bunker_controlpanal
const HANGAR_ON = { x: 2649, z: 4507 };                // 0_41_70_25_27, powered hangar (mm_puzzle.rs2:190)
const CRASH_ISLAND = { x: 2893, z: 2725 };             // 0_45_42_13_37 (mm_waydar.rs2:116)
const PUZZLE_COM = componentId('reinitialisation_puzzle:com_3');
const GLIDER_GANDIUS = 'glidermap:com_21';
const GLIDER_TREE = 'glidermap:com_22';

// MM_LOG=<file>: every console line also goes to that file (the prove tail keeps 16 lines).
if (process.env.MM_LOG) {
    const { appendFileSync } = await import('node:fs');
    const log0 = console.log.bind(console);
    console.log = (...a: unknown[]) => { log0(...a); try { appendFileSync(process.env.MM_LOG!, a.map(String).join(' ') + '\n'); } catch { /* the log is a debug aid */ } };
}
// The HP at or under which the MM tick eater eats; above the live watch's HP_EMERGENCY line (live-watch.ts hpEmergencyLine).
export const MM_EAT_AT = 22;

export interface QuestMMOptions {
    session?: Session;
    stop?: () => boolean;
    cap?: number;
    eatAt?: number;
    food?: number[];
    burst?: boolean;
    keepAlive?: boolean;
    daeroOption?: 1 | 2;
    onBattleOrders?: (s: Session) => Promise<void>;
    /** Goes to Tutab's rune shop and Daga's scimitar shop on the atoll after the quest and its training, buys these items and casts
     *  Camelot Teleport. */
    shop?: readonly { id: number; count: number }[];
    /** With an empty `shop`: the trip ends as a monkey at the Gorilla Statue in the temple of Marimbo (atoll-guards.ts). */
    temple?: boolean;
}

/** Where a new session goes on after a relog inside the quest, with the state that the first login read. */
interface MMLeg {
    /** The milestone to go on from. Undefined: the journal of a started quest gives it. */
    from?: number;
    /** The journal that the first leg of a resumed quest read. */
    journal?: MMJournal;
    session?: Session;
    weapon0?: number;
    travelCoins: number;
    /** The laws of MM_LAWS that Tutab's shop still has to sell (tutabLawPlan). travelCoins pays for them. */
    travelLaws: number;
    /** Relogs spent on the jail wait that the leg starts in. */
    jailRelogs: number;
    /** Ticks from the login to each exit of the jail guards that the last session left open. */
    jailExits?: readonly number[];
    /** The child has the bananas and the relog cleared his toy timer. */
    toyReady: boolean;
    /** The shop trip so far, after a logged-out wait at an empty shelf: the lines that are left, and the coins at its start. */
    shop?: { lines: readonly { id: number; count: number }[]; bought: { id: number; count: number; got: number }[]; coins: number; waits: number };
}
/** Thrown by a leg when its session was replaced: the next leg starts on the new one. */
class MMRelogged { constructor(readonly leg: MMLeg) {} }
// A relog that fails after the logout ends the run, and the next run resumes from the journal through a new login. More
// tries here cost no logged-in tick.
const MM_RELOG_ATTEMPTS = 40;
/** Ticks in the cell before the first logout click: the last arrow is about 8 ticks old on arrival, and 16 block it. */
const JAIL_LOGOUT_TICKS = 8;
/** Ticks the aunt's forecast can be off after a logged-out wait of up to one lap. */
const AUNT_LOGIN_SPARE = 6;

/**
 * Plays Monkey Madness. A leg that relogs (the jail's exit window, the child's toy timer) hands the new session to the
 * next leg. A caller that passes its own session keeps using it, so that run never relogs. MM_RELOG=0 turns relogs off.
 * A shop trip relogs on a passed session too: its caller goes on with latestSession.
 * With no MM_FROM, a started quest goes on from its journal, the quest items and the place (mmResumeFrom).
 */
export async function runQuestMM(opts: QuestMMOptions = {}): Promise<void> {
    const mayRelog = !opts.session && !opts.keepAlive && process.env.MM_RELOG !== '0';
    let leg: MMLeg = { from: process.env.MM_FROM === undefined ? undefined : Number(process.env.MM_FROM), travelCoins: 0, travelLaws: 0, jailRelogs: 0, toyReady: false };
    for (;;) {
        const next = await runMMLeg(opts, leg, mayRelog);
        if (!next) return;
        leg = next;
    }
}

async function runMMLeg(opts: QuestMMOptions, leg: MMLeg, mayRelog: boolean): Promise<MMLeg | null> {
const handoff = globalThis as { QUEST_SCRIPT_ID?: string };
const prevQuestId = handoff.QUEST_SCRIPT_ID;
handoff.QUEST_SCRIPT_ID = 'quest-mm';
// The shared eater stops the run on a bite the server drops, and a knockout's p_delay drops one (mm_jail.rs2:3-15, a shark
// at 20 HP on the jail lane), so eatAt 0 turns it off and the tick below eats at MM_EAT_AT.
let eatBananas = false;
const q = await openQuest({
    session: leg.session ?? opts.session,
    ownsSession: !!leg.session,
    stop: opts.stop,
    cap: opts.cap ?? Number(process.env.MM_CAP ?? 9000),
    eatAt: opts.eatAt ?? 0,
    food: opts.food ?? MEALS,
    reservedFood: () => eatBananas ? {} : { [ITEM.banana]: 5 },
    burst: opts.burst ?? true,
    lumbridgeOk: true,
    keepAlive: opts.keepAlive,
});
const tickOffs: (() => void)[] = [];
const addTick = (cb: () => void): (() => void) => { const u = q.s.onTick(cb); tickOffs.push(u); return u; };
try {
    const meals = (): number => MEALS.reduce((n, id) => n + q.cnt(id), 0);
    let nextBite = 0, sharks = -1, gardenReserve = 0;
    // The temple loop walks in this tick, so a meal waits (templeStepMealAt).
    let templeStepping = false;
    // A meal in the tick of a walk click drops the walk (World.ts processClientsIn), so none goes out on the way from the
    // rope through the warehouse door. The session's HP floor still eats at its line.
    let ropeExit = false;
    const greegree = (): boolean => (q.st()?.equipment ?? []).some((e: any) => e?.id === ITEM.greegree);
    const mealBusy = () => q.T() < nextBite || hpFloorOf(q.s)?.mealInFlight();
    // True when an eat went out at or after `t`: each meal sets nextBite to its send tick plus EAT_TICKS.
    const mealSentSince = (t: number): boolean => nextBite - EAT_TICKS >= t;
    // An eat clears a pending loc op (OpHeldHandler.ts clearPendingAction). A loc op sent during an eat's p_delay
    // (consume_effects.rs2 message_delay: 2 ticks for the chocolate bomb and the tangled toads legs) is lost too: route
    // chain 50264772666 seed 7 sent the bridge jump again 1 tick after a toads legs meal and stood 18 ticks. So a loc op
    // goes out only with no meal in flight, and the quest's own meals wait while a loc op is pending. The session's HP
    // floor (packages/core/src/hp-floor.ts) still eats at its line.
    let locOpPending = false;
    // P_DELAY sets delayedUntil = tick + 1 + n (engine PlayerOps.ts), and the engine still refuses input on that tick: a
    // meal with message_delay 2 refuses loc ops for the 3 ticks after its own. Route chain 50269333298 seeds 8 and 9 sent
    // the bridge jump 3 ticks after a meal (OpLoc delayed=true) and stood 18 ticks. So a loc op waits one tick past
    // mealBusy(): LOC_AFTER_MEAL_TICKS after a quest meal, and one tick after the HP floor's meal stops reading in flight.
    const LOC_AFTER_MEAL_TICKS = EAT_TICKS + 1;
    let floorMealSeen = -Infinity;
    const locOpBlocked = (): boolean =>
        mealBusy() || q.T() < nextBite - EAT_TICKS + LOC_AFTER_MEAL_TICKS || q.T() - floorMealSeen <= 1;
    const mealFree = async (): Promise<void> => { if (locOpBlocked()) await q.waitUntil(() => !locOpBlocked(), LOC_AFTER_MEAL_TICKS + 2); };
    addTick(() => {
        if (hpFloorOf(q.s)?.mealInFlight()) floorMealSeen = q.T();
        if (sharks >= 0 && meals() < sharks) q.stats.eats++;
        sharks = -1;
        if (mealBusy() || locOpPending) return;
        if (ropeExit) return;
        if (waiterTrading(!!q.st()?.shop?.isOpen, q.pos())) return;
        const eatAt = Math.max(MM_EAT_AT, gardenReserve - 1, atollEatAt(q.pos(), greegree(), q.s.sdk.getSkill('Hitpoints')?.baseLevel));
        if (templeStepping && place() === 'temple') {
            const inReach = (q.st()?.nearbyNpcs ?? []).filter((n: any) => /guard/i.test(n.name) && n.distance <= 1).length;
            if (q.hp() > templeStepMealAt(!!q.st()?.prayers?.activePrayers?.[14], inReach)) return;
        }
        const c = selectQuestFood(q.st(), { food: MEALS, eatAt });
        if (!c) return;
        nextBite = q.T() + EAT_TICKS; sharks = meals();
        void q.s.direct({ type: 'useInventoryItem', slot: c.item.slot, optionIndex: c.opIndex, reason: 'SDK' });
    });
    // STATUS every 100 ticks: HP, prayer points, the active prayer, potions and sharks left.
    addTick(() => {
        if (q.T() % 100 !== 0) return;
        const act = (q.st()?.prayers?.activePrayers ?? []).map((a: boolean, i: number) => a ? i : -1).filter((i: number) => i >= 0).join('+');
        const pots = [2434, 139, 141, 143].reduce((n, id, k) => n + q.cnt(id) * (4 - k), 0);
        console.log(`STATUS t=${q.T()} hp=${q.hp()} pray=${q.st()?.prayers?.prayerPoints} on=${act || '-'} doses=${pots} meals=${meals()} free=${28 - (q.inv()?.length ?? 0)}`);
    });
    // HIT lines: each HP drop with the NPCs within 3 tiles, so the damage source on the atoll is in the log.
    let hp0 = q.hp();
    addTick(() => {
        const h = q.hp();
        if (h > 0 && h < hp0) {
            const p = q.pos();
            const near = (q.st()?.nearbyNpcs ?? []).filter((n: any) => p && Math.max(Math.abs(n.x - p.worldX), Math.abs(n.z - p.worldZ)) <= 3).map((n: any) => n.name).join('/');
            console.log(`HIT ${hp0}->${h} t=${q.T()} at=${p?.worldX},${p?.worldZ},${p?.level} near=${near}`);
        }
        hp0 = h;
    });
    const place = (): MMPlace => { const p = q.pos(); return p ? mmPlace({ x: p.worldX, z: p.worldZ, level: p.level }) : 'mainland'; };
    const wornCnt = (id: number): number => (q.st()?.equipment ?? []).some((e: any) => e?.id === id) ? 1 : 0;
    // The varps never reach the client, so a started quest is read from its journal: 1 to 3 ticks, and none at a new start.
    let journal: MMJournal | undefined = leg.journal, start = leg.from;
    if (start === undefined) {
        const state = () => questFlags((q.s as any).client)?.find(f => f.name === 'Monkey Madness')?.state ?? 'unknown';
        await q.waitUntil(() => state() !== 'unknown', 5);
        start = 0;
        if (state() === 'started' || state() === 'complete') {
            let unread = '';
            for (let i = 0; i < 4 && !journal; i++) {
                await q.guard('journal');
                if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 10);
                // A hit closes the page (npc_combat_melee.rs2:36): read it again.
                journal = await readQuestJournalStage(q, 'mm', /^(@\w+@)?Monkey Madness/i, mmJournal)
                    .catch(e => { unread = String(e).slice(0, 120); return undefined; });
            }
            if (!journal) await q.fail(`journal unread: ${unread}`);
            start = mmResumeFrom(journal!, id => q.cnt(id) + wornCnt(id), place());
            console.log(`MM_RESUME ${JSON.stringify({ from: start, place: place(), at: q.pos() && `${q.pos()!.worldX},${q.pos()!.worldZ},${q.pos()!.level}`, ...journal })}`);
            if (opts.shop && start < 170) await q.fail('Tutab trip before the end of Monkey Madness and its training');
            if (start >= 170 && !opts.shop) { await q.end(true, 'complete with the training'); return null; }
        }
    }
    const FROM = opts.shop ? 999 : start;
    // A try that starts here passes no milestone 120, and the row must know that the shop is behind (plan-row-live.ts deathLawFarm).
    if (journal && FROM >= 120 && !opts.shop) q.milestone('past tutab');
    const STOP = Number(process.env.MM_STOP ?? 999);
    const ms = async (k: number | string): Promise<void> => { q.milestone(k); if (typeof k === 'number' && k >= STOP) await q.end(true, `stopped at ${k}`); };
    const near3 = (l: any, p: { x: number; z: number }, r: number) => Math.max(Math.abs(l.x - p.x), Math.abs(l.z - p.z)) <= r;
    const level = (): number => q.lvl();
    const z = (): number => q.pos()?.worldZ ?? 0;
    const shutDialog = () => q.converse([], () => !q.dialogOpen(), 10);
    const client: any = (q.s as any).client;
    // The melee weapon worn at the start (a strict account's, quest sweep fireMeleeWeapon): the greegree takes the weapon
    // slot on the atoll, so the weapon goes back on at the demon. A start on the atoll with the greegree worn has none.
    const weapon0: number | undefined = leg.weapon0 ?? q.s.sdk.getEquipment().find((i: any) => i?.slot === 3 && i.id !== 1387 && i.id !== ITEM.greegree)?.id
        ?? (journal ? mmPackWeapon(q.inv() as any[]) : undefined);

    // A page that opens during a walk (a level-up, a stray NPC line) is clicked through, so the walk goes on.
    let walking = false;
    const offWalk = addTick(() => {
        if (!walking) return;
        const d: any = q.s.sdk.getDialog();
        if (d?.isOpen && !d.isWaiting && !(d.options ?? []).some((o: any) => !/click here to continue/i.test(o.text))) void q.s.sdk.sendClickDialog(0);
    });
    const inTrunk = (x: number, zz: number): boolean => x >= 2463 && x <= 2468 && zz >= 3493 && zz <= 3498;
    const exitTree = async (): Promise<void> => {
        await q.dash('to tree door inside', 2465, 3493, 0, 12);
        await q.step('tree door out', () => { const d = q.findLoc(l => /tree door/i.test(l.name) && near3(l, { x: 2465, z: 3492 }, 2)); return d ? q.opLoc(d, q.opIndex(d, /open/i)) : q.waitTicks(1); }, () => z() <= 3491, 10, 4);
    };
    let atollWalk: ((label: string, pts: { x: number; z: number; tol?: number }[]) => Promise<void>) | null = null;
    const walk = async (label: string, pts: { x: number; z: number; tol?: number }[]): Promise<void> => {
        const g = pts[pts.length - 1]!;
        const p0 = q.pos();
        if (level() === 0 && p0 && inTrunk(p0.worldX, p0.worldZ) && !inTrunk(g.x, g.z)) await exitTree();
        if (atollWalk && p0 && p0.level === 0 && p0.worldX >= 2688 && p0.worldX <= 2816 && p0.worldZ >= 2688 && p0.worldZ <= 2816 && greegree()) {
            await atollWalk(label, pts);
            return;
        }
        walking = true;
        try { await q.walk(label, pts); } finally { walking = false; }
    };
    const ladder = async (label: string, p: { x: number; z: number }, dir: 'up' | 'down', to: number): Promise<void> => {
        const direct = dir === 'up' ? /^climb[- ]up/i : /^climb[- ]down/i;
        await q.step(label, async () => {
            const k = q.findLoc(l => /ladder|stair|tree/i.test(l.name) && near3(l, p, 1) && (l.optionsWithIndex ?? []).some((o: any) => /climb/i.test(o.text)));
            if (!k) return q.waitTicks(1);
            const op = (k.optionsWithIndex ?? []).find((o: any) => direct.test(o.text)) ?? (k.optionsWithIndex ?? []).find((o: any) => /climb/i.test(o.text));
            const sentAt = q.T();
            await q.opLoc(k, op.opIndex);
            await q.waitUntil(() => level() === to || (q.T() > sentAt && q.dialogOpen()), 12);
            if (q.T() > sentAt && q.dialogOpen()) await q.converse([dir === 'up' ? /^climb up/i : /^climb down/i], () => level() === to, 8);
        }, () => level() === to, 4, 5);
        await shutDialog();
    };
    const enterTree = async (): Promise<void> => {
        if (level() !== 0 || z() >= 3493 || z() > 6400) return;
        await walk('to tree door', [{ x: 2465, z: 3490, tol: 1 }]);
        await q.step('tree door', () => { const d = q.findLoc(l => /tree door/i.test(l.name) && near3(l, { x: 2465, z: 3492 }, 2)); return d ? q.opLoc(d, q.opIndex(d, /open/i)) : q.waitTicks(1); }, () => z() >= 3493, 10, 4);
    };
    const treeTo = async (to: number): Promise<void> => {
        if (level() === 0 && to > 0) await enterTree();
        if (level() === 0 && to > 0) await walk('to tree ladder', [{ x: TREE_LADDER.x + 1, z: TREE_LADDER.z, tol: 1 }]);
        while (level() < to) await ladder(`tree up ${level()}`, TREE_LADDER, 'up', level() + 1);
        while (level() > to) await ladder(`tree down ${level()}`, TREE_LADDER, 'down', level() - 1);
    };
    // Talk; burst verified single- or multi-phase plan on try 0 (with postWait for p_delay/fade exits), then fall back to choose().
    const talkChoose = async (
        label: string,
        re: RegExp,
        choose: (opts: string[]) => number,
        ok: () => boolean,
        max: number,
        home?: { x: number; z: number },
        must = true,
        onRetry?: () => Promise<void>,
        planOpts?: { plan?: readonly PlanToken[] | null; phases?: readonly (readonly PlanToken[])[]; postWait?: number },
    ): Promise<void> => {
        for (let i = 0; i < 3 && !ok(); i++) {
            await q.guard(label);
            if (i > 0) {
                q.stats.retries++;
                await onRetry?.();
                if (ok()) return;
            }
            let n = q.npc(re);
            if (home && (!n || n.distance > 12)) { await walk(`${label} approach`, [{ x: home.x, z: home.z, tol: 4 }]); n = q.npc(re); }
            if (!n) { await q.waitTicks(2); continue; }
            // The client sends nothing for an NPC with no route (cant_reach), and a wandering NPC (King Narnode) can
            // stand out of reach for a while: Talk-to goes again every 2 ticks after a refused send and every 20 ticks
            // with no page, for up to TALK_PAGE_TICKS a try. Re-approach home on target_not_found / cant_reach rather
            // than spinning on a stale NPC reference.
            const until = q.T() + TALK_PAGE_TICKS;
            while (!q.dialogOpen() && !ok() && q.T() < until) {
                const live = q.npc(re);
                if (!live) {
                    if (home) await walk(`${label} approach`, [{ x: home.x, z: home.z, tol: 4 }]);
                    if (!q.npc(re)) break;
                    continue;
                }
                const refused = q.refusal();
                const tr: any = await q.talkTo(live);
                if (tr?.success === false) {
                    console.log(`WARN talk ${label}: ${tr.reason ?? ''} ${tr.message ?? ''}`);
                    if (home && /target_not_found|cant_reach/i.test(String(tr.reason ?? '')) && !q.near(home.x, home.z, 4)) {
                        await walk(`${label} approach`, [{ x: home.x, z: home.z, tol: 4 }]);
                    }
                    await q.waitTicks(2);
                    continue;
                }
                // The server refuses a Talk-to sent in the tick the Grand Tree door lets the player in: route chain
                // 50247987017 waited 20 ticks on all three seeds, then the next send opened the page in 2.
                // A Talk-to that leaves the player still for 3 ticks with no page has lapsed: the walk landed on the
                // npc's own tile, where neither the op nor the approach fires (PathingEntity.ts:457). Route chain
                // 50373523891 seed 7 stood 18 t under Waydar until the 20 t resend, which opened the page at once.
                const lapsed = talkLapse(q.T, () => q.st()?.player);
                await q.waitUntil(() => q.dialogOpen() || ok() || refused() || lapsed(), 20);
                if (!q.dialogOpen() && !ok() && refused()) await q.waitUntil(() => q.dialogOpen() || ok(), 2);
            }
            if (ok()) return;
            // Grand Tree can queue level-up pages before the King speaks. Advance those singly,
            // keeping the opening plan available until the King's own greeting is on screen.
            let opening = i === 0 && label === 'narnode start' ? q.planFor(label) : undefined;
            if (i === 0 && !opening && q.dialogOpen()) {
                const phases = planOpts?.phases
                    ?? (planOpts?.plan === null ? undefined : (planOpts?.plan ? [planOpts.plan] : (q.planFor(label) ? [q.planFor(label)!] : undefined)));
                if (phases?.length) {
                    for (let p = 0; p < phases.length && !ok(); p++) {
                        if (p > 0) {
                            await q.waitUntil(() => !q.dialogOpen() || ok(), 6);
                            if (ok()) break;
                            await q.waitUntil(() => q.dialogOpen() || ok(), 15);
                            if (ok() || !q.dialogOpen()) break;
                        }
                        await q.converse([], ok, 0, true, phases[p]);
                    }
                    if (ok()) return;
                    const pw = planOpts?.postWait ?? 8;
                    if (!q.dialogOpen() && pw > 0) {
                        await q.waitUntil(() => ok() || q.dialogOpen(), pw);
                        if (ok()) return;
                    }
                }
            }
            for (let t = 0; t < max && !ok() && !q.stats.died; t++) {
                const d: any = q.s.sdk.getDialog();
                const opts: string[] = (d?.options ?? []).map((o: any) => String(o.text ?? ''));
                if (d?.isOpen && !d.isWaiting) {
                    if (opening && q.dialogOpen() && narnodeOpeningPage(d)) {
                        const plan = opening;
                        opening = undefined;
                        await q.converse([], ok, 0, true, plan);
                        continue;
                    }
                    const real = opts.some(o => !/click here to continue/i.test(o));
                    const k = real ? choose(opts) : -1;
                    if (real && k < 0) console.log(`WARN ${label} no choice: ${opts.join(' | ')}`);
                    void q.s.sdk.sendClickDialog(k >= 0 ? (d.options[k].index ?? k + 1) : 0);
                } else if (!d?.isOpen && t > 3) {
                    // The last manual answer can start a delayed island transfer. A retreat sent
                    // in that gap follows the player across the cutscene and targets the old island.
                    if (planOpts?.postWait && !ok()) {
                        await q.waitUntil(() => ok() || q.dialogOpen(), planOpts.postWait);
                        if (ok()) return;
                        if (q.dialogOpen()) continue;
                    }
                    break;
                }
                await q.waitTicks(1);
            }
        }
        if (must && !ok()) await q.fail(`talk ${label}`);
    };
    const pick = (...res: RegExp[]) => (opts: string[]): number => {
        for (const re of res) { const k = opts.findIndex(o => re.test(o)); if (k >= 0) return k; }
        return -1;
    };
    // The open main modal (the glider map, the puzzle, chapter title inter_199): state.modalInterface / state.interface.
    const isMain = (name: string): boolean => {
        const id = componentId(name);
        const s = q.st();
        return s?.modalInterface === id || (s?.interface?.isOpen === true && s?.interface?.interfaceId === id);
    };
    const glide = async (label: string, pilotAt: { x: number; z: number }, comp: string, land: { x: number; z: number }, landLevel: number): Promise<void> => {
        // gnome_glider.rs2:117,123-125: 3-token burst [2471, 'R', 'R'] opens glidermap (802) in 1 tick.
        await talkChoose(
            `${label} pilot`,
            /^gnome pilot/i,
            pick(/take me on the glider/i),
            () => isMain('glidermap'),
            20,
            pilotAt,
            true,
            undefined,
            { plan: [2471, 'R', 'R'], postWait: 2 },
        );
        await q.step(`${label} fly`, () => q.s.direct({ type: 'clickComponent', componentId: componentId(comp), reason: 'SDK' }), () => q.near(land.x, land.z, 8) && level() === landLevel, 12, 3);
    };
    // Chapter 2/3/4 cutscenes (quest_mm.rs2:290-646): burst verified phases across any p_delay, never call closeModal
    // during fade_out, fall back with walktrigger nudge after 12 shut ticks, and wait for inter_199 after fade_in p_delay(4).
    const cutscene = async (inCut: () => boolean, phases: readonly number[], done?: () => boolean): Promise<void> => {
        const finished = (): boolean => !inCut() && (!done || done());
        await q.waitUntil(() => q.dialogOpen() || finished(), 15);
        for (let p = 0; p < phases.length && !finished(); p++) {
            if (p > 0) {
                await q.waitUntil(() => !q.dialogOpen() || finished(), 5);
                if (finished()) break;
                await q.waitUntil(() => q.dialogOpen() || finished(), 10);
                if (finished() || !q.dialogOpen()) break;
            }
            if (q.dialogOpen()) await q.converse([], finished, 0, true, R(phases[p]!));
        }
        let shut = 0;
        for (let t = 0; t < 600 && !finished(); t++) {
            await q.guard('cutscene');
            const d: any = q.s.sdk.getDialog();
            shut = d?.isOpen ? 0 : shut + 1;
            if (d?.isOpen && !d.isWaiting) void q.s.sdk.sendClickDialog(0);
            if (shut >= 12 && inCut()) { const p = q.pos()!; shut = 0; void q.s.direct({ type: 'walkTo', x: p.worldX + 1, z: p.worldZ, running: false, reason: 'SDK' }); }
            await q.waitTicks(1);
        }
        // Wait for fade_in's p_delay(4) to complete (inter_199 opens after if_openoverlay(null), and Ch4 sets %mm_garkor first),
        // then close inter_199 so immediate IfButton actions (such as prayer toggles) are not blocked by modalMain.
        await q.waitUntil(() => isMain('inter_199'), 8);
        if (isMain('inter_199')) await (q.s.sdk as any).sendCloseModal?.();
    };

    // Poison (Karamja jungle spiders): an antipoison on the first "You have been poisoned!" after the last dose.
    const ANTIPOISON = [2448, 181, 183, 185, 2446, 175, 177, 179];   // super antipoison first
    let poisonSeen = Math.max(-1, ...(q.st()?.gameMessages ?? []).map((m: any) => m.observationId ?? -1));
    let antipoisons = 0;
    const offPoison = addTick(() => {
        if (q.dialogOpen() || (q.st() as any)?.player?.delayed) return;
        const m = (q.st()?.gameMessages ?? []).filter((x: any) => x.type === 0 && /you have been poisoned/i.test(x.text) && (x.observationId ?? -1) > poisonSeen);
        if (m.length === 0) return;
        poisonSeen = Math.max(...m.map((x: any) => x.observationId ?? -1));
        const pot = ANTIPOISON.find(id => q.has(id));
        if (pot !== undefined) { antipoisons++; void q.s.direct({ type: 'useInventoryItem', slot: q.slot(pot)!, optionIndex: 1, reason: 'SDK' }); }
    });
    // On the zoo walk use the same eating cooldown to heal and make room for teleport runes.
    let zooBites = 0;
    addTick(() => {
        if (mealBusy() || locOpPending) return;
        if (!eatBananas || !walking || q.hp() <= 0 || q.dialogOpen() || !q.has(ITEM.banana)) return;
        if (q.hp() > 31 && (!zooBites || q.hp() + 2 > (q.s.sdk.getSkill('Hitpoints')?.baseLevel ?? 0))) return;
        if (zooBites) zooBites--;
        nextBite = q.T() + EAT_TICKS;
        void q.s.direct({ type: 'useInventoryItem', slot: q.slot(ITEM.banana)!, optionIndex: 1, reason: 'SDK' });
    });
    const PFM = 14;
    const pfmOn = (): boolean => !!q.st()?.prayers?.activePrayers?.[PFM];
    // A prayer potion goes in whenever points run low (Protect from Melee drains one point a few ticks), before and while the prayer is on.
    let prayerPotCool = 0;
    const drinkPrayerPot = (): boolean => {
        const pot = ITEM.prayerPot.find(id => q.has(id));
        if (pot === undefined) return false;
        void q.s.direct({ type: 'useInventoryItem', slot: q.slot(pot)!, optionIndex: 1, reason: 'SDK' });
        return true;
    };
    addTick(() => {
        if (prayerPotCool > 0) { prayerPotCool--; return; }
        if (!pfmOn() || (q.st()?.prayers?.prayerPoints ?? 99) > 4 || q.hp() <= 0 || (q.st() as any)?.player?.delayed) return;
        if (drinkPrayerPot()) prayerPotCool = 3;
    });
    const setPfm = async (on: boolean): Promise<void> => {
        if (q.prayerGuardOn() || pfmOn() === on) return;
        if (on && (q.st()?.prayers?.prayerPoints ?? 0) <= 8) {
            const p0 = q.st()?.prayers?.prayerPoints ?? 0;
            if (drinkPrayerPot()) await q.waitUntil(() => (q.st()?.prayers?.prayerPoints ?? 0) > p0, 6);
        }
        await q.step(`protect from melee ${on ? 'on' : 'off'}`, () => q.s.direct({ type: 'togglePrayer', prayerIndex: PFM, reason: 'SDK' }), () => pfmOn() === on, 3, 3);
    };

    // Zooknock takes monkey bones in stage 100 (mm_zooknock.rs2:48-96). No shop sells them and the GE has no seller, but a
    // Karamja monkey (npc 132, 6 HP, wanders) spawns 20 tiles west of the Gandius glider (2948-2953, 2965-3001,
    // npc-spawns.json) and drops mm_normal_monkey_bones, id 3183 (quest_tbwt/scripts/monkey.rs2:73). An account that holds
    // none kills one there and takes the bones.
    const MONKEYS = { x: 2951, z: 2976 };
    const monkeyBones = async (): Promise<void> => {
        await walk('to the monkeys', [{ x: MONKEYS.x, z: MONKEYS.z, tol: 4 }]);
        let target: any;
        for (let t = 0; t < 150 && !q.has(ITEM.bones); t += 2) {
            await q.guard('monkey bones');
            const bones = ((q.st()?.groundItems ?? []) as any[]).filter(g => g.id === ITEM.bones && q.cheb(g.x, g.z) <= 12)
                .sort((a, b) => q.cheb(a.x, a.z) - q.cheb(b.x, b.z))[0];
            if (bones) { await q.s.bot.pickupItem(bones); await q.waitUntil(() => q.has(ITEM.bones), 8); continue; }
            const alive = target && (q.st()?.nearbyNpcs ?? []).some((n: any) => n.index === target.index && (n.hp ?? 1) > 0);
            if (!alive) target = q.npc(/^monkey$/i);
            if (target) await q.attackNpc(target);
            else await walk('monkey search', [{ x: MONKEYS.x, z: MONKEYS.z + (t % 20 < 10 ? 15 : -8), tol: 3 }]);
            await q.waitTicks(2);
        }
        if (!q.has(ITEM.bones)) await q.fail('monkey bones');
    };

    // A pack with fewer than MEAL_TARGET meals buys from the Gnome Waiter on the way to Daero, most HP a slot first
    // (Gianne's Restaurant, gnome.inv: 3 of each). The free slots cap the buy: 15 meals into 15 free slots. The atoll
    // took 14 sharks at Hitpoints 37 with no antipoison and no prayer potion (practice with 20 sharks, seed 7).
    // MEAL_SPARE_SLOTS stay free for the quest's items.
    // The staged kit has seven items. Daero takes the orders before the
    // five-banana handoff, releasing the fifth slot.
    const MEAL_TARGET = 20, MEAL_SPARE_SLOTS = process.env.IRONMAN_LIVE_STAGE === '1' ? 4 : 6;
    const freeAlKharidToll = (): boolean =>
        questFlags(q.s.client)?.some(f => /prince ali rescue/i.test(f.name) && f.state === 'complete') ?? false;
    const canGliderReturn = (): boolean =>
        q.canCast('magic:lumbridge_teleport') && (freeAlKharidToll() || q.cnt(995) >= MM_GLIDER_TOLL);
    const canReturnTele = (): boolean => canGliderReturn() || q.canCast('magic:varrock_teleport');
    const tollReserve = (): number =>
        freeAlKharidToll() || !q.canCast('magic:lumbridge_teleport')
            ? 0
            : Math.min(MM_VARROCK_CASTS, mmLumbridgeCasts(id => q.cnt(id))) * MM_GLIDER_TOLL;
    let travelCoins = leg.travelCoins, travelLaws = leg.travelLaws;
    const resumeLaws = (have: (id: number) => number, toll: number): void => {
        const plan = tutabResumePlan({ from: FROM, want: Number(process.env.MM_LAWS ?? 0), owned: have(563), casts: mmCastsLeft(FROM), coins: have(995) - toll, meals: meals() });
        travelLaws = plan.laws;
        travelCoins = plan.coins;
        if (plan.laws) console.log(`MM_LAW_PLAN ${JSON.stringify({ from: FROM, owned: have(563), coins: have(995), buy: plan.laws, cost: plan.coins })}`);
    };
    // A new process has no order of the bank pass. A leg that relogged brings its own.
    if (leg.from === undefined) resumeLaws(id => q.cnt(id), tollReserve());
    const buyMeals = async (target = MEAL_TARGET): Promise<void> => {
        const want = target - meals();
        const reserve = travelCoins + tollReserve();
        // A return crossing can be one meal short with only a crunchy (85) left in the purse.
        if (want <= 0 || q.cnt(995) - reserve < 85 || (q.inv()?.length ?? 28) + MEAL_SPARE_SLOTS >= 28) return;
        await walk('to the gnome waiter', [{ x: WAITER.x, z: WAITER.z, tol: 2 }]);
        // The shop can time out once (hosted run 47509088364 seed 8: "Timed out waiting for shop to open", 0 meals, and
        // no food for the atoll): two more tries.
        let o = await q.s.bot.openShop(/^gnome waiter$/i);
        for (let k = 1; k < 3 && !o.success; k++) {
            console.log(`WARN gnome waiter shop try ${k}: ${o.message}`);
            await q.waitTicks(2);
            o = await q.s.bot.openShop(/^gnome waiter$/i);
        }
        if (!o.success) { console.log(`WARN gnome waiter shop: ${o.message}`); return; }
        const coins0 = q.cnt(995), meals0 = meals();
        let free = 28 - (q.inv()?.length ?? 28) - MEAL_SPARE_SLOTS, money = coins0 - reserve, left = want, sent = 0, ordered = 0;
        const shelf: any[] = q.st()?.shop?.shopItems ?? [];
        // With a small HP bar and a short purse, poison costs bites. Buy
        // enough for both crossings when the pack has room for them.
        const stretch = (q.s.sdk.getSkill('Hitpoints')?.baseLevel ?? 99) < 44 &&
            money < MEAL_COINS && Math.min(free, want) >= 15;
        const menu = stretch ? [BATTAS, CRUNCHIES, BOWLS, BOMBS] : [BOMBS, BOWLS, BATTAS, CRUNCHIES];
        for (const ids of menu) {
            for (const item of shelf) {
                if (!ids.includes(item.id) || item.count <= 0) continue;
                // Only repeated purchases of the same slot increase by shop_delta; estimate total spend per item cleanly.
                const avgPrice = item.buyPrice * 1.05;
                let n = Math.min(item.count, free, left, Math.max(Number(money >= item.buyPrice), Math.floor(money / Math.max(1, Math.ceil(avgPrice)))));
                if (n <= 0) continue;
                ordered += n;
                free -= n; left -= n; money -= Math.ceil(n * (n === 1 ? item.buyPrice : avgPrice));
                while (n > 0) {
                    const chunk = n >= 5 ? 5 : 1;
                    await q.s.direct({ type: 'shopBuy', slot: item.slot, amount: chunk, reason: 'SDK' });
                    n -= chunk;
                    if (++sent % 5 === 0) await q.waitTicks(1);
                }
            }
        }
        await q.waitTicks(1);
        await q.s.direct({ type: 'closeShop', reason: 'SDK' });
        // The caller ends the quest when it counts too few meals.
        await purchaseArrived(q.s, () => meals() - meals0, ordered);
        console.log(`NOTE meals bought ${meals() - meals0} for ${coins0 - q.cnt(995)} coins (meals=${meals()})`);
    };
    // A strict account brings no preset kit: the gold bar is in its bank (the Waterfall Quest reward), the ball of wool
    // too when a sweep banked it (scripts/route/strict-wool.ts), and the coins for the waiter's meals. Hosted run
    // 47506364566 reached Zooknock without the bar at seeds 7, 8 and 9 ("zooknock: no enchanted bar"). The Grand Tree
    // bank is on floor 1 with the waiter. The pack items this script does not use go into the bank first: run 47507799411
    // carried 23 items from earlier quests, the waiter sold no meals into 2 free slots, and the bot died at 0 HP in the
    // dungeon after Zooknock at seeds 7, 8 and 9.
    const KEEP = new Set<number>([...Object.values(ITEM).flat(), 995, ...Array.from({ length: 13 }, (_, i) => 554 + i), ...ANTIPOISON, ...MEALS]);
    const stageKit = async (): Promise<void> => {
        const kit = [{ id: ITEM.goldBar, re: /^gold bar$/i }, { id: ITEM.wool, re: /^ball of wool$/i }].filter(k => !q.has(k.id));
        const coins = Math.max(0, MEAL_COINS - q.cnt(995));
        const unused = () => ((q.inv() ?? []) as any[]).filter(i => !KEEP.has(i.id));
        const lawsWant = Number(process.env.MM_LAWS ?? 0);
        if (!kit.length && !coins && !unused().length && !lawsWant) return;
        await walk('to grand tree bank', [{ x: KIT_BANK.x, z: KIT_BANK.z, tol: 3 }]);
        const o = await q.s.bot.openBank();
        if (!o.success) { console.log(`WARN grand tree bank: ${o.message}`); return; }
        await q.waitTicks(1);
        if (unused().length) {
            await depositPack(q.s, (it) => KEEP.has(it.id));
            await q.waitUntil(() => !unused().length, 8);
        }
        const bankRows = (): Array<{ id: number; count: number }> => (q.st()?.bank?.items ?? []) as Array<{ id: number; count: number }>;
        const bankCoins = countById(bankRows(), 995);
        const totalHave = (id: number) => q.cnt(id) + countById(bankRows(), id);
        const magicLevel = q.s.sdk.getSkill('Magic')?.baseLevel ?? 0;
        const freeToll = freeAlKharidToll();
        const preferLumbridge = magicLevel >= 31 && (freeToll || q.cnt(995) + bankCoins >= MM_VARROCK_CASTS * MM_GLIDER_TOLL);
        const runes = mmTeleportRunes(id => q.cnt(id), id => countById(bankRows(), id), MM_VARROCK_CASTS, preferLumbridge);
        const lumbridgeCasts = preferLumbridge ? Math.min(MM_VARROCK_CASTS, mmLumbridgeCasts(totalHave)) : 0;
        const gliderToll = !freeToll && lumbridgeCasts > 0 && lumbridgeCasts >= Math.min(MM_VARROCK_CASTS, mmVarrockCasts(totalHave))
            ? lumbridgeCasts * MM_GLIDER_TOLL
            : 0;
        const lawsReady = q.cnt(563) + (runes.find(r => r.id === 563)?.amount ?? 0);
        // Laws packed here cover every teleport, so Tutab's shelf is no stop.
        // MM_LAWS=<count> is the exception: the bank holds that many after the quest, for the teleports of the later rows.
        const lawPlan = tutabLawPlan({ want: lawsWant, owned: totalHave(563), casts: MM_VARROCK_CASTS, coins: q.cnt(995) + bankCoins - gliderToll, meals: MEAL_COINS });
        const extra = lawsWant ? lawPlan.coins
            : process.env.MM_TRAVEL_RUNES === '1' && lawsReady < MM_VARROCK_CASTS ? tutabTravelBudget(MEAL_COINS, q.cnt(995) + bankCoins) : 0;
        if (lawsWant) console.log(`MM_LAW_PLAN ${JSON.stringify({ want: lawsWant, owned: totalHave(563), coins: q.cnt(995) + bankCoins, buy: lawPlan.laws, cost: lawPlan.coins })}`);
        const takeCoins = Math.min(bankCoins, Math.max(0, MEAL_COINS + extra + gliderToll - q.cnt(995)));
        const batch: { id: number; amount: number }[] = [];
        let addedSlots = 0;
        for (const k of kit) {
            if (countById(bankRows(), k.id) > 0) { batch.push({ id: k.id, amount: 1 }); addedSlots++; }
        }
        for (const r of runes) { batch.push(r); if (!q.has(r.id)) addedSlots++; }
        if (takeCoins > 0) {
            batch.push({ id: 995, amount: takeCoins });
            if (!q.has(995)) addedSlots++;
        }
        // Reuse banked food (e.g. Cake = 12 HP free) before spending limited coins at Gianne's restaurant.
        const projectedCoins = q.cnt(995) + takeCoins;
        let foodFree = Math.max(0, Math.min(MEAL_TARGET - meals(), 28 - (q.inv()?.length ?? 28) - addedSlots - MEAL_SPARE_SLOTS));
        const plan = mmBankMeals(q.s.sdk.getSkill('Hitpoints')?.baseLevel ?? 0, id => q.cnt(id) + countById(bankRows(), id));
        const stocked = plan && projectedCoins >= plan.coins && projectedCoins < MEAL_COINS && lawsReady >= MM_VARROCK_CASTS;
        if (stocked) foodFree = Math.min(foodFree, Math.max(0, plan.take - meals()));
        for (const bf of mmBankFoods()) {
            const capSlots = stocked || bf.hp >= 12 ? foodFree : Math.max(0, foodFree - Math.ceil(projectedCoins / 140));
            if (capSlots <= 0) continue;
            const avail = countById(bankRows(), bf.id);
            const take = Math.min(avail, capSlots);
            if (take <= 0) continue;
            batch.push({ id: bf.id, amount: take });
            foodFree -= take;
        }
        if (batch.length) {
            await withdrawBatchFast(q.s, batch, (pred, ticks) => q.waitUntil(pred, ticks), { timeoutTicks: 10 });
        }
        travelCoins = Math.min(extra, Math.max(0, q.cnt(995) - MEAL_COINS));
        travelLaws = lawsWant ? lawPlan.laws : 0;
        await q.s.bot.closeBank();
        console.log(`NOTE kit from bank: goldBar=${q.cnt(ITEM.goldBar)} wool=${q.cnt(ITEM.wool)} coins=${q.cnt(995)} meals=${meals()} pack=${q.inv()?.length ?? 0}`);
    };

    // The prayer that the atoll's keeper holds (below): a teleport sets it.
    let want: number | 'auto' | null = null;
    const spirit = async (label: string, at: { x: number; z: number }, pats: RegExp[], land: { x: number; z: number }): Promise<void> => {
        await walk(`to ${label}`, [{ x: at.x, z: at.z - 2, tol: 2 }]);
        for (let i = 0; i < 3 && !q.near(land.x, land.z, 8); i++) {
            await q.guard(label);
            const t = q.findLoc(l => /tree/i.test(l.name) && near3(l, at, 2) && (l.optionsWithIndex ?? []).length > 0);
            if (!t) { await q.waitTicks(1); continue; }
            await q.opLoc(t, 1);
            await q.waitUntil(() => q.dialogOpen(), 15);
            const planned = i === 0 ? q.planFor(label) : undefined;
            await q.converse(pats, () => q.near(land.x, land.z, 8), 40, true, planned);
        }
        if (!q.near(land.x, land.z, 8)) await q.fail(label);
    };
    const VARROCK_TREE = { x: 3177, z: 3506 }, VILLAGE_TREE = { x: 2543, z: 3168 }, VARROCK_WEST = { x: 3185, z: 3438 };
    const away = (t: { x: number; z: number }): number => { const p = q.pos(); return p ? q.cheb(t.x, t.z) : 0; };
    const varrockTele = async (label: string): Promise<void> => {
        want = PFM;
        await q.teleport(`${label} tele`, 'magic:varrock_teleport', 3213, 3424);
        want = null;
        await setPfm(false);
    };
    /** Prays in the church near the teleport when the points are too few for what comes next (mmReturnAltar). */
    const churchStop = async (to: MMReturnTo, lumbridge: boolean): Promise<void> => {
        const church = mmReturnAltar(q.st()?.prayers?.prayerPoints ?? 0, to, lumbridge);
        if (church && !ITEM.prayerPot.some(id => q.has(id))) await prayAtChurch(q, church, Infinity, walk);
    };
    const lumbridgeToGrandTree = async (label: string, holdPfm = true, to?: MMReturnTo): Promise<void> => {
        if (holdPfm) want = PFM;
        await q.teleport(`${label} tele`, 'magic:lumbridge_teleport', 3221, 3218);
        if (holdPfm) { want = null; await setPfm(false); }
        if (to) await churchStop(to, true);
        const wx = () => q.pos()?.worldX ?? 0;
        if (wx() < AL_KHARID_GATE.x) {
            const tollPlan: readonly PlanToken[] = freeAlKharidToll() ? ['R', 'R'] : ['R', 'R', 2473, 'R'];
            await walk('to al kharid toll gate', [{ x: AL_KHARID_GATE.x - 1, z: AL_KHARID_GATE.z, tol: 1 }]);
            for (let i = 0; i < 4 && wx() < AL_KHARID_GATE.x; i++) {
                await q.guard('al kharid toll gate');
                const g = q.findLoc(l => /gate/i.test(l.name) && l.x === AL_KHARID_GATE.x && Math.abs(l.z - AL_KHARID_GATE.z) <= 1);
                if (!g) { console.log('WARN no al kharid toll gate loc'); await q.waitTicks(1); continue; }
                await q.opLoc(g, q.opIndex(g, /open|pay/i));
                await q.waitUntil(() => q.dialogOpen() || wx() >= AL_KHARID_GATE.x, 10);
                if (wx() >= AL_KHARID_GATE.x) break;
                await q.converse([/^yes, ok/i], () => wx() >= AL_KHARID_GATE.x && !q.dialogOpen(), 30, true, i === 0 ? tollPlan : undefined);
            }
            if (wx() < AL_KHARID_GATE.x) await q.fail('al kharid toll gate');
        }
        await walk('to kar-hewo glider', [{ x: KAR_HEWO.x, z: KAR_HEWO.z, tol: 2 }]);
        await glide('kar-hewo tree', KAR_HEWO, GLIDER_TREE, PILOT, 3);
    };
    /** To the village spirit tree (2542,3169): through the Varrock tree when that one is nearer. */
    const toVillageTree = async (): Promise<void> => {
        if (away(VARROCK_TREE) < away(VILLAGE_TREE)) await spirit('varrock tree', VARROCK_TREE, [/^yes please/i], { x: 2542, z: 3169 });
    };
    // ---- A resume (mmResumeFrom) can start anywhere: a stopped run casts Varrock Teleport to log out.
    // The bank pass of a resume: the runes of the casts that are left (each saves the walk out of the dungeon), the quest
    // items that are not in the pack and the coins for the waiter. The pack keeps the food that it has. `food`: the banked
    // meals to take, for a stop with no waiter after it.
    const resumeBank = async (bank: { x: number; z: number }, food = 0): Promise<void> => {
        if (FROM < 70) return;   // the bank stop beside Daero (stageKit) packs chapter 1's kit
        const held = (id: number) => q.cnt(id) + wornCnt(id);
        const needs = mmResumeKit(FROM, journal!, held);
        const wantCasts = mmCastsLeft(FROM);
        const magicLevel = q.s.sdk.getSkill('Magic')?.baseLevel ?? 0;
        const haveCasts = Math.max(mmVarrockCasts(held), magicLevel >= 31 ? mmLumbridgeCasts(held) : 0);
        const castsShort = haveCasts < wantCasts;
        // `food` is the stop before a second demon fight: Tutab is behind it. A leg that relogged has its order.
        const planLaws = !food && leg.from === undefined;
        const lawsShort = planLaws && FROM < 120 && !travelLaws && Number(process.env.MM_LAWS ?? 0) > held(563);
        if (!needs.length && !castsShort && !lawsShort && meals() >= Math.min(food, 2)) return;
        await walk('to the resume bank', [{ ...bank, tol: 3 }]);
        const o = await q.s.bot.openBank();
        if (!o.success) { console.log(`WARN resume bank: ${o.message}`); return; }
        await q.waitTicks(1);
        const rows = (q.st()?.bank?.items ?? []) as Array<{ id: number; count: number }>;
        const banked = (id: number) => countById(rows, id);
        const freeToll = freeAlKharidToll();
        const preferLumbridge = magicLevel >= 31 && (freeToll || q.cnt(995) + banked(995) >= wantCasts * MM_GLIDER_TOLL);
        const totalHave = (id: number) => held(id) + banked(id);
        const lumbridgeCasts = preferLumbridge ? Math.min(wantCasts, mmLumbridgeCasts(totalHave)) : 0;
        const gliderToll = !freeToll && lumbridgeCasts > 0 && lumbridgeCasts >= Math.min(wantCasts, mmVarrockCasts(totalHave))
            ? lumbridgeCasts * MM_GLIDER_TOLL
            : 0;
        const batch = [...needs, ...MM_QUEST_ITEMS.filter(id => !held(id))].filter(id => banked(id) > 0).map(id => ({ id, amount: 1 }))
            .concat(mmTeleportRunes(held, banked, wantCasts, preferLumbridge), atollBankMeals(food - meals(), banked));
        const coinsNeed = (!food && meals() < 8 ? MEAL_COINS : 0) + gliderToll;
        if (planLaws) resumeLaws(totalHave, gliderToll);
        const coins = Math.min(banked(995), Math.max(0, coinsNeed + (planLaws ? travelCoins : 0) - q.cnt(995)));
        if (coins > 0) batch.push({ id: 995, amount: coins });
        if (batch.length) await withdrawBatchFast(q.s, batch, (pred, ticks) => q.waitUntil(pred, ticks), { timeoutTicks: 10 });
        await q.s.bot.closeBank();
        console.log(`NOTE resume kit ${batch.map(b => `${b.id}x${b.amount}`).join(' ')} laws=${q.cnt(563)} pack=${q.inv()?.length ?? 0} missing=${mmResumeKit(FROM, journal!, held).join('/') || '-'}`);
        if (mmResumeKit(FROM, journal!, held).length) await q.fail(`resume: no ${mmResumeKit(FROM, journal!, held).join('/')} in the pack or the bank`);
    };
    /** From the mainland to the stronghold spirit tree (2461,3443), with the bank pass on the way. */
    const toStronghold = async (label: string): Promise<void> => {
        if (place() !== 'mainland') return;
        const church = async (): Promise<void> => {
            const p = q.pos(), altar = p && mmResumeAltar(q.st()?.prayers?.prayerPoints ?? 0, FROM, { x: p.worldX, z: p.worldZ });
            if (altar && label === 'resume' && !ITEM.prayerPot.some(id => q.has(id))) await prayAtChurch(q, altar, Infinity, walk);
        };
        await church();
        if (Math.min(away(VARROCK_TREE), away(VILLAGE_TREE)) > 150 && q.cnt(563) > 0 && q.canCast('magic:varrock_teleport')) await varrockTele(label);
        await church();
        if (away(VARROCK_TREE) < away(VILLAGE_TREE)) await resumeBank(VARROCK_WEST);
        await toVillageTree();
        await spirit('village tree', VILLAGE_TREE, [/where can i go/i, /gnome stronghold/i], { x: 2461, z: 3443 });
    };
    // The glider of the Grand Tree to Gandius on Karamja, and the way back.
    const toGandius = async (): Promise<void> => {
        await treeTo(3);
        await walk('to pilot', [{ x: PILOT.x + 1, z: PILOT.z - 1, tol: 1 }]);
        await glide('gandius', PILOT, GLIDER_GANDIUS, GANDIUS, 0);
        q.milestone('gandius');
    };
    const fromGandius = async (): Promise<void> => {
        await walk('to gandius pilot', [{ x: GANDIUS_PILOT.x, z: GANDIUS_PILOT.z - 2, tol: 2 }]);
        await setPfm(false);
        await glide('tree', GANDIUS_PILOT, GLIDER_TREE, PILOT, 3);
    };
    /** A resume that died before Zooknock got the monkey bones takes new ones on the way to Daero. */
    const resumeBones = async (): Promise<void> => {
        if (!journal || place() !== 'stronghold' || !mmLostBones(FROM, journal, id => q.cnt(id))) return;
        await toGandius();
        if ((q.st()?.prayers?.prayerPoints ?? 0) > 0) await setPfm(true);
        await monkeyBones();
        await fromGandius();
        q.milestone('bones');
    };
    if (journal && FROM < 70) { await toStronghold('resume'); await resumeBones(); }

    // 10. Narnode: "Yes" to "Start Monkey Madness?" (mm_narnode.rs2:70-137): inv_add(seal) runs before L132 objbox + ch1.
    // Finish the trailing objbox + 2 chatnpc pages and wait out L136 p_delay(0) before treeTo(3) sends MoveClick.
    if (FROM < 10) {
        await talkChoose('narnode start', /^king narnode/i, pick(/^yes$/i), () => q.has(ITEM.seal), 80, NARNODE);
        await shutDialog();
        await q.waitUntil(() => !(q.st() as any)?.player?.delayed, 5);
        await ms(10);
    }

    // 20. Glider to Gandius; the shipyard worker sees the seal and opens the gate (mm_caranock.rs2:45-61); Caranock.
    const inShipyard = (): boolean => (q.pos()?.worldX ?? 0) >= SHIP_GATE.x && z() >= 3012 && z() < 3100;
    if (FROM < 20) {
        if (place() !== 'yard') await toGandius();
        // Jungle spiders and jogres on the way (melee; a spider poisoned the bot 35 -> 20 HP in a test run).
        await setPfm(true);
        if (!q.has(ITEM.bones)) await monkeyBones();
        if (!inShipyard()) await walk('to shipyard gate', [{ x: SHIP_GATE.x - 2, z: SHIP_GATE.z, tol: 1 }]);
        for (let i = 0; i < 3 && (q.pos()?.worldX ?? 0) < SHIP_GATE.x; i++) {
            await q.guard('shipyard gate');
            const g = q.findLoc(l => /gate/i.test(l.name) && near3(l, SHIP_GATE, 1));
            if (!g) { await q.waitTicks(1); continue; }
            await q.opLoc(g, q.opIndex(g, /open/i));
            await q.waitUntil(() => q.dialogOpen(), 10);
            const planned = i === 0 ? q.planFor('shipyard gate') : undefined;
            await q.converse([], () => (q.pos()?.worldX ?? 0) >= SHIP_GATE.x, 40, true, planned);
        }
        if ((q.pos()?.worldX ?? 0) < SHIP_GATE.x) await q.fail('shipyard gate');
        await setPfm(false);
        await talkChoose('caranock', /caranock/i, () => -1, () => q.sawText(/see personally to the decommission/i) && !q.dialogOpen(), 60, CARANOCK);
        await ms(20);
    }

    // 30. Back by the Gandius glider; Narnode writes the orders (mm_narnode.rs2:143-202, stop on inv_add(orders)).
    if (FROM < 30) {
        if (place() === 'yard') {
            await setPfm(true);
            // The yard fence has one way out: the gate op moves the player to 2944,3041 (open_shipyard_gate, quest_grandtree.rs2:130-135).
            // The planner takes the fence for open and stops at 2958,3015, inside it.
            if (inShipyard()) {
                await walk('to shipyard gate inside', [{ x: SHIP_GATE.x + 1, z: SHIP_GATE.z, tol: 1 }]);
                await q.step('shipyard gate out', () => { const g = q.findLoc(l => /gate/i.test(l.name) && near3(l, SHIP_GATE, 1)); return g ? q.opLoc(g, q.opIndex(g, /open/i)) : q.waitTicks(1); }, () => (q.pos()?.worldX ?? 9999) < SHIP_GATE.x, 10, 4);
            }
            await fromGandius();
        }
        await treeTo(0);
        await talkChoose('narnode orders', /^king narnode/i, () => -1, () => q.has(ITEM.orders), 80, NARNODE);
        await ms(30);
    }

    // 40. Daero (l1): the orders, the three topics (Leave appears only after all three, mm_daero.rs2:129-133), the
    // blindfold to the hangar; Daero introduces Waydar (%mm_daero 5, started_reinit).
    // A resume in chapter 1 that stands outside the hangar: Daero takes the player back (mm_daero.rs2 daero_return_hangar).
    const backToHangar = async (): Promise<void> => {
        if (place() === 'hangar') return;
        await treeTo(1);
        await stageKit();
        await buyMeals();
        await talkChoose('daero return', /^daero$/i, pick(/^yes/i), () => place() === 'hangar', 40, DAERO, true, undefined, { postWait: 10 });
        await q.waitTicks(5);   // mm_daero.rs2:237-238: fade_in p_delay(4)
    };
    if (FROM < 40) {
      if (place() !== 'hangar') {
        await treeTo(1);
        await stageKit();
        await buyMeals();
        if (process.env.IRONMAN_LIVE_STAGE === '1' && meals() < 12) await q.fail('insufficient food for the first Atoll crossing');
        // A topic counts as opened when its submenu is seen (mm_daero.rs2:135-145 set the bit on entry).
        const seen = new Set<string>();
        const daeroMenu = (opts: string[]): number => {
            const yes = opts.findIndex(o => /^yes$/i.test(o));
            if (yes >= 0) return yes;
            if (opts.some(o => /south of karamja/i.test(o))) seen.add('journey');
            if (opts.some(o => /who is garkor/i.test(o))) seen.add('10th squad');
            if (opts.some(o => /who is caranock/i.test(o))) seen.add('caranock');
            let k = opts.findIndex(o => /^leave/i.test(o));
            if (k >= 0) return k;
            k = opts.findIndex(o => /who is it/i.test(o));
            if (k >= 0) return k;
            k = opts.findIndex(o => /return to previous menu/i.test(o));
            if (k >= 0) return k;
            for (const t of ['journey', '10th squad', 'caranock']) {
                k = opts.findIndex(o => new RegExp(`talk about (the )?${t}`, 'i').test(o));
                if (k >= 0 && !seen.has(t)) return k;
            }
            return opts.findIndex(o => /^talk about/i.test(o));
        };
        const daeroPhases: readonly (readonly PlanToken[])[] = [
            R(8),
            [...R(8), 2471, 2485, 2472, 2485, 2473, 2485, 2485, 'R', 'R', 2461, 'R', 'R', 'R', 'R'],
        ];
        await talkChoose('daero orders', /^daero$/i, daeroMenu, () => q.near(HANGAR.x, HANGAR.z, 12) && z() > 6400, 160, DAERO, true, undefined, { phases: daeroPhases, postWait: 10 });
        // Wait out ~fade_in; p_delay(4) at mm_daero.rs2:236-238 so the hangar talk is not dropped.
        await q.waitTicks(5);
        if (q.dialogOpen()) await q.waitUntil(() => !q.dialogOpen(), 3);   // the fade overlay reads as a dialog for a tick
        q.milestone('hangar');
      }
        await talkChoose('daero hangar', /^daero$/i, () => -1, () => q.sawText(/wait till reinitialisation is complete/i) && !q.dialogOpen(), 80);
        await ms(40);
    }

    // 50. The puzzle: the panel opens reinitialisation_puzzle; each click is OPHELD5 on com_3 (the lite client sends
    // INV_BUTTON5 for a non-inventory component, which no script handles; the real client sends OPHELD5,
    // Client.ts:11577). The last slide starts the hangar cutscene (timer 3, then 0_41_70_25_27, mm_puzzle.rs2:152-192).
    if (FROM < 50) {
        await backToHangar();
        const board = (): number[] | null => {
            const com = client?.ifType?.(PUZZLE_COM);
            if (!com?.linkObjType) return null;
            const b: number[] = [];
            for (let i = 0; i < 25; i++) {
                const raw = com.linkObjType[i] ?? 0;
                b.push(raw > 0 ? (raw - 1 - 3904) / 2 + 1 : 0);
            }
            return b.every(x => Number.isInteger(x) && x >= 0 && x <= 24) ? b : null;
        };
        const { ClientProt } = await import('../../vendor/rs-sdk/server/webclient/src/io/ClientProt');
        const click = (b: number[], slot: number): void => {
            const objId = 3904 + 2 * (b[slot]! - 1);
            client.writeOpcode(ClientProt.OPHELD5);
            client.out.p2(objId);
            client.out.p2(slot);
            client.out.p2(PUZZLE_COM);
        };
        await walk('to panel', [{ x: PANEL.x, z: PANEL.z + 1, tol: 1 }]);
        const panelOpen = (): boolean => { const b = board(); return !!b && b.some(x => x > 0); };
        await q.step('open panel', () => { const p = q.findLoc(l => /control panel|panel/i.test(l.name) && near3(l, PANEL, 3)); return p ? q.opLoc(p, 1) : q.waitTicks(1); }, panelOpen, 10, 4);
        let moves = 0;
        const t0 = q.T();
        const slid = (): boolean => q.msgCount(/slide the final piece into place/i) > 0;
        for (let round = 0; round < 12 && !slid() && !q.near(HANGAR_ON.x, HANGAR_ON.z, 10); round++) {
            const b = board();
            if (!b) { await q.waitTicks(1); continue; }
            if (solved(b)) break;
            const path = solvePanel(b);
            if (!path) await q.fail('puzzle: no solution');
            console.log(`PUZZLE round ${round} solution ${path!.length} moves`);
            const sim = b.slice();
            // mm_puzzle.rs2:116-150 has zero p_delay; send full USER_EVENT limit of 5 OPHELD5 clicks per tick.
            for (let i = 0; i < path!.length; i += 5) {
                for (const s of path!.slice(i, i + 5)) { click(sim, s); applyClick(sim, s); moves++; }
                client.flush?.();
                await q.waitTicks(1);
            }
            await q.waitUntil(slid, 3);
            if (slid()) break;
            const now = board();
            if (now && now.join() !== sim.join()) console.log(`WARN puzzle drift after round ${round}: ${now.join(',')}`);
            // The server drops a click unless the panel is the open modal (OpHeldHandler.ts:54). A board that did not move
            // means the panel shut, so the bot opens it again; the board keeps its place (mm_puzzle.rs2 mm_open_puzzle).
            if (now && now.join() === b.join()) { const p = q.findLoc(l => /control panel|panel/i.test(l.name) && near3(l, PANEL, 3)); if (p) { await q.opLoc(p, 1); await q.waitTicks(3); } }
        }
        console.log(`PUZZLE moves=${moves} ticks=${q.T() - t0}`);
        await q.waitUntil(() => q.near(HANGAR_ON.x, HANGAR_ON.z, 10), 40);
        if (!q.near(HANGAR_ON.x, HANGAR_ON.z, 10)) await q.fail('puzzle: no hangar cutscene');
        await ms(50);
    }

    // 60. Daero ("break Glough's code", %mm_daero 7), Waydar "Yes" (mm_waydar.rs2:5-20): Crash Island.
    if (FROM < 60) {
        await backToHangar();
        // Of a resume, the journal does not tell whether Daero has given his last orders: his other pages end the talk.
        await talkChoose('daero reinit', /^daero$/i, pick(/^no$/i), () => q.sawText(/good luck/i) && !q.dialogOpen(), 60, undefined, !journal);
        await talkChoose('waydar fly', /^waydar$/i, pick(/^yes$/i), () => q.near(CRASH_ISLAND.x, CRASH_ISLAND.z, 8), 40);
        // Jungle scorpions (38, melee) roam Crash Island: one took the bot 35 -> 11 HP and broke the Lumdo talk.
        await setPfm(true);
        await ms(60);
    }

    const MELEE = /scorpion|spider|snake|zombie|skeleton|^monkey guard$/i;
    // A hit closes the open dialog even at 0 damage (npc_combat_melee.rs2:36, npc_combat_ranged.rs2:48), so
    // aggressive pests within `r` tiles (scorpions 15, warehouse spiders 2, snakes 35) die by fire spell before a
    // dialog step. Not as a monkey: the greegree hides the spellbook (quest_mm.rs2:1148-1155).
    let pestCasts = 0;
    const clearPests = async (
        label: string,
        r = 2,
        opts: { count?: boolean; re?: RegExp; retreat?: { x: number; z: number }; equipStaff?: boolean; fight?: boolean } = {},
    ): Promise<void> => {
        const re = opts.re ?? MELEE;
        if (greegree()) return;
        const p0 = q.pos();
        if (!p0 || !nearestPest<any>(q.st()?.nearbyNpcs ?? [], re, p0, r)) return;
        const cast = (allowEquip: boolean) => fireCastKit(q.s.sdk.getSkill('Magic')?.level ?? 1, q.inv(),
            q.s.sdk.getEquipment().map((i: any) => i.id), allowEquip);
        const staffId = cast(!!opts.equipStaff)?.staff;
        if (staffId !== undefined) {
            const staff = q.inv().find((i: any) => i.id === staffId);
            if (staff) {
                await q.s.bot.equipItem(staff);
                await q.waitUntil(() => (q.st()?.equipment ?? []).some((e: any) => e?.id === staffId), 5);
            }
        }
        let last = -99;
        for (let t = 0; t < 60 && !greegree(); t++) {
            await q.guard(`${label} pests`);
            const p = q.pos();
            if (!p) return;
            const n = nearestPest<any>(q.st()?.nearbyNpcs ?? [], re, p, r);
            if (!n) return;
            if (q.T() - last >= 5) {
                const spell = cast(false);
                if (!spell && opts.fight) {
                    // No runes: a scorpion of 15 Hitpoints falls to the worn weapon. Left alone it hits through the whole talk.
                    if (q.dialogOpen()) void q.s.sdk.sendClickDialog(0);
                    last = q.T();
                    await q.attackNpc(n);
                    await q.waitTicks(1);
                    continue;
                }
                if (!spell) {
                    if (opts.retreat) await walk(`${label} retreat`, [{ x: opts.retreat.x, z: opts.retreat.z, tol: 1 }]);
                    return;
                }
                if (q.dialogOpen()) void q.s.sdk.sendClickDialog(0);
                last = q.T();
                if (opts.count !== false) pestCasts++;
                const comp = componentId(spell.component);
                await q.s.direct({ type: 'spellOnNpc', npcIndex: n.index, spellComponent: comp, reason: 'SDK' });
            }
            await q.waitTicks(1);
        }
    };
    // Ape Atoll's surface (the landing 2801,2707, the temple 2807,2785) and Crash Island (2893,2725) are separate islands:
    // the Crash Island retreat runs only on Crash Island. Hosted run 47509088364 seed 8 landed on the atoll 11 tiles from
    // the landing tile, the Waydar talk retried, and its retreat walk to Crash Island failed "quest corridor exhausted".
    const onAtoll = (): boolean => { const p = q.pos(); return !!p && p.level === 0 && p.worldX >= 2690 && p.worldX <= 2830 && p.worldZ >= 2680 && p.worldZ <= 2810; };
    const crashClear = async (): Promise<void> => {
        if (q.near(CRASH_ISLAND.x, CRASH_ISLAND.z, 30)) await clearPests('crash island', 3, { count: false, re: /scorpion/i, retreat: CRASH_ISLAND, equipStaff: true, fight: true });
    };

    // 70. Waydar ("Where are we?"), Lumdo (refuses), Waydar orders him: the chapter 2 cutscene, then Ape Atoll.
    if (FROM < 70) {
        if (place() !== 'crash') {
            await backToHangar();
            await talkChoose('waydar fly', /^waydar$/i, pick(/^yes$/i), () => q.near(CRASH_ISLAND.x, CRASH_ISLAND.z, 8), 40);
            await setPfm(true);
        }
        await crashClear();
        if (!journal?.waydarMet) await talkChoose('waydar island', /^waydar$/i, () => -1, () => q.sawText(/did our glider survive/i) && !q.dialogOpen(), 30, undefined, true, crashClear);
        await crashClear();
        if (!journal?.lumdoMet) await talkChoose('lumdo', /^lumdo$/i, () => -1, () => q.sawText(/will not take orders from you/i) && !q.dialogOpen(), 60, undefined, true, crashClear, { plan: q.has(ITEM.seal) ? R(25) : R(24) });
        // The cutscene runs in region 0_40_71 (2560-2623, 4544-4607); its 14 pages burst in 3 ticks.
        const inCut = (): boolean => { const p = q.pos(); return !!p && p.worldX >= 2560 && p.worldX < 2624 && p.worldZ >= 4544 && p.worldZ < 4608; };
        // Waydar orders Lumdo only when Lumdo is within 10 tiles of the player (mm_waydar.rs2:83, .npc_find(coord, ...)),
        // else the talk ends with no cutscene, so the bot stands on Waydar's Lumdo-facing side within 9 tiles.
        const cut2 = (): boolean => inCut() || onAtoll();
        for (let i = 0; i < 6 && !cut2(); i++) {
            await crashClear();
            for (let wait = 0; wait < 10 && !cut2(); wait++) {
                const l = q.npc(/^lumdo$/i);
                const w = q.npc(/^waydar$/i);
                if (!l || !w || Math.max(Math.abs(l.x - w.x), Math.abs(l.z - w.z)) <= 9) break;
                await q.waitTicks(1);
            }
            if (cut2()) break;
            const l = q.npc(/^lumdo$/i);
            const w = q.npc(/^waydar$/i);
            if (l && w) {
                const sx = w.x + Math.sign(l.x - w.x), sz = w.z + Math.sign(l.z - w.z);
                const p = q.pos();
                if (p && Math.max(Math.abs(p.worldX - l.x), Math.abs(p.worldZ - l.z)) > 8) {
                    await walk('to lumdo side', [{ x: sx, z: sz, tol: 1 }]);
                }
            }
            await talkChoose('waydar lumdo', /^waydar$/i, pick(/cannot convince lumdo/i), cut2, 60, undefined, i === 5, crashClear, { plan: i === 0 ? undefined : null, postWait: 10 });
        }
        await cutscene(inCut, [14], onAtoll);
        if (!onAtoll()) await q.fail('chapter 2 cutscene');
        await setPfm(false);
        await ms(70);
    }

    // ---- Ape Atoll (stages 80-120). A human is attacked by most of the island; the overhead prayer follows the
    // nearest threat (ranged: archers; melee: guards, zombies, scorpions, spiders), and a prayer potion goes in at 6 points.
    // The session floor excludes protected single-style attackers. Leave it in charge
    // of emergency eating and escape even while the quest builds a crossing reserve.
    const PFMISS = 13;
    const prayOn = (i: number): boolean => !!q.st()?.prayers?.activePrayers?.[i];
    const setPrayer = async (i: number, on: boolean): Promise<void> => {
        if (q.prayerGuardOn() || prayOn(i) === on) return;
        await q.step(`prayer ${i} ${on ? 'on' : 'off'}`, () => q.s.direct({ type: 'togglePrayer', prayerIndex: i, reason: 'SDK' }), () => prayOn(i) === on, 3, 4);
    };
    const pts = (): number => q.st()?.prayers?.prayerPoints ?? 0;
    let potCool = 0, potionsAtoll = 0;
    const offPot = addTick(() => {
        if (potCool > 0) { potCool--; return; }
        if (pts() > 6 || (want === null && !q.st()?.prayers?.activePrayers?.some((a: boolean) => a))) return;
        const pot = ITEM.prayerPot.find(id => q.has(id));
        if (pot === undefined) return;
        potCool = 4; potionsAtoll++;
        void q.s.direct({ type: 'useInventoryItem', slot: q.slot(pot)!, optionIndex: 1, reason: 'SDK' });
    });
    // Overhead prayer: `want` is a fixed prayer, null (no choice), or 'auto': Protect from Melee when an aggressive melee
    // NPC (huntmode aa_aggressive_melee in quest_mm.npc) is within 2 tiles, Protect from Missiles when an archer is in
    // its hunt range (ravine 15, posted and monkey archers 6), else off after 3 quiet ticks (the drain is 1 point per
    // 5 ticks for each). A monkey (greegree) needs none (mm_archer.rs2:24, aa_monkey_guard.rs2:27).
    // On the atoll a protect prayer that is on goes off and on in one tick every 3 ticks: the drain timer starts again at
    // 5 ticks (prayer.rs2:30-33, 41-43; it runs on while any prayer is on, so a switch from one protect prayer to another
    // does not restart it) and never fires, so the prayer costs no points between talks. With no flick a hosted run
    // reached 1 point by stage 110 at Prayer 47 (47454881143 seed 9). Never inside a talk, a choice or an interface: a
    // prayer click closes it (hosted run 47455562658: Zooknock's talk and the hole crate failed in 4 of 6 runs).
    let quiet = 0, lastFlick = -99, flicksAtoll = 0, wasOn = false;
    const PROTECT = [12, 13, 14];
    const flickTick = (): void => {
        const on = PROTECT.find(i => prayOn(i));
        if (on === undefined) { wasOn = false; return; }
        if (!wasOn) { wasOn = true; lastFlick = q.T() - 1; }   // the activation ran in the tick just seen
        // Every 3 ticks: at 4, a click that ran one tick late let the timer fire (practice seed 8: 23 points by stage 107).
        if (q.T() - lastFlick < 3 || pts() <= 0 || q.dialogOpen() || q.st()?.interface?.isOpen || q.st()?.modalOpen) return;
        lastFlick = q.T(); flicksAtoll++;
        if (process.env.MM_KITE_LOG) console.log(`FLICK t=${q.T()} prayer=${on} points=${pts()}`);
        void q.s.direct({ type: 'togglePrayer', prayerIndex: on, reason: 'SDK' });
        void q.s.direct({ type: 'togglePrayer', prayerIndex: on, reason: 'SDK' });
    };
    const offFlick = q.prayerGuardOn() ? () => {} : addTick(flickTick);
    // The temple's Gorilla Statue (2797,2794; quest_mm.loc mm_gorillastatue1, category prayer_altar, op Pray-at)
    // restores the prayer points. It stands 10 tiles from the floor tiles the temple escape walks to (2801-2802,
    // 2782-2788), on the way west to the child's garden. A run with no prayer potion that passed reached the battle with
    // 2 points (hosted run 47456541597 seed 7, Prayer 47 with the flicks), so a pack with none prays here after
    // any jail that it leaves below `below` points (the statue is 26 tiles east of the cell; practice
    // seed 7: 21 -> 47). Not from the temple floor: there the monkey guards held the walk 1,400 ticks and the bot died
    // with no food (hosted run 47459396058 seed 11). A walk that is not there in 60 ticks goes on without it.
    const STATUE = { x: 2797, z: 2794 };
    let praying = false;
    const prayAtStatue = async (below?: number, asMonkey = false): Promise<void> => {
        const base = q.s.sdk.getSkill('Prayer')?.baseLevel ?? 1;
        if (praying || ITEM.prayerPot.some(id => q.has(id)) || pts() >= (below ?? base - 4) || level() !== 0 || inCell() || (greegree() && !asMonkey)) return;
        praying = true;
        try {
            const p0 = pts(), until = q.T() + 60;
            if ((q.pos()?.worldX ?? 9999) < 2785) {
                await walkStop('to gorilla statue approach', [{ x: 2785, z: 2792, tol: 1 }], () => inCell() || q.T() > until);
            }
            const statuePfm = q.prayerGuardOn() && !inCell() ? q.protectPrayer(PFM) : null;
            try {
                // From Garkor the way south of him is as long, and an elder guard can stand in its gate (2802,2758).
                await walkStop('to the gorilla statue', [...(asMonkey ? [{ x: 2804, z: 2770, tol: 2 }] : []), { x: STATUE.x, z: STATUE.z - 1, tol: 1 }], () => inCell() || q.T() > until);
                for (let i = 0; i < 3 && pts() < base && !inCell() && q.near(STATUE.x, STATUE.z, 3); i++) {
                    await q.guard('gorilla statue');
                    const l = q.findLoc(k => k.x === STATUE.x && k.z === STATUE.z && /gorilla statue/i.test(k.name));
                    if (!l) break;
                    await q.opLoc(l, q.opIndex(l, /pray/i));
                    await q.waitUntil(() => pts() >= base || inCell(), 10);
                }
            } finally {
                statuePfm?.release();
            }
            console.log(`NOTE gorilla statue prayer ${p0} -> ${pts()}`);
        } finally { praying = false; }
    };
    const wantTick = (): void => {
        if (want === null || pts() <= 0) return;
        let w: number | null = typeof want === 'number' ? want : null;
        if (want === 'auto' && !greegree()) {
            const p = q.pos();
            if (p) w = atollPrayer(p, q.st()?.nearbyNpcs ?? []);
        }
        if (w !== null) {
            quiet = 0;
            if (!prayOn(w)) void q.s.direct({ type: 'togglePrayer', prayerIndex: w, reason: 'SDK' });
            return;
        }
        if (++quiet >= 3) for (const i of [PFM, PFMISS]) if (prayOn(i)) { void q.s.direct({ type: 'togglePrayer', prayerIndex: i, reason: 'SDK' }); break; }
    };
    // The guard prays from an NPC's first attack on, and most of the tunnel's hits are first attacks: a walk of 200 ticks
    // passes a new zombie each few ticks. So in the tunnel, and only there, Protect from Melee is on while one is near.
    // The walk out of the battle zone on foot uses it too: no later leg needs the points, and an account with no food that
    // falls to its Hitpoints floor there stops short of Lumdo.
    // On the way to Zooknock the last points are for the skeletons (tunnelPrayer): there the guard is held with the prayer off.
    let meleeCover: { release(): void } | undefined, coverExit = false;
    let saving: { release(): void } | undefined, skeletonsAhead = false, savedOff = -9;
    const coverTick = (): void => {
        const p = q.pos();
        if (p && pastSkeletons(p)) skeletonsAhead = false;
        const active = want !== null && !greegree() && !!p && pts() > 0 && (coverExit || place() === 'dungeon');
        const cover = active ? tunnelPrayer(p, q.st()?.nearbyNpcs ?? [], pts(), skeletonsAhead && !coverExit) : 'free';
        if (cover === 'on') meleeCover ??= protectSessionPrayer(q.s.sdk, PFM, 'steady');
        else { meleeCover?.release(); meleeCover = undefined; }
        if (cover !== 'save') { saving?.release(); saving = undefined; return; }
        saving ??= holdSessionPrayer(q.s.sdk);
        if (pfmOn() && q.T() - savedOff >= 3) {
            savedOff = q.T();
            void q.s.direct({ type: 'togglePrayer', prayerIndex: PFM, reason: 'SDK' });
        }
    };
    const offCover = q.prayerGuardOn() ? addTick(coverTick) : () => {};
    const offWant = q.prayerGuardOn() ? () => { offCover(); meleeCover?.release(); meleeCover = undefined; saving?.release(); saving = undefined; } : addTick(wantTick);
    const inCell =(): boolean => { const p = q.pos(); return !!p && p.level === 0 && p.worldX >= 2770 && p.worldX <= 2776 && p.worldZ >= 2793 && p.worldZ <= 2795; };
    const { applyKnownDoorBlocks, walkPath, sessionWalker } = await import('../../packages/core/src/walk');
    const pfAtoll: any = await import('../../vendor/rs-sdk/sdk/pathfinding');
    const gridAtoll: any = await import('../../vendor/rs-sdk/server/vendor/rsmod-pathfinder');
    const { withDoorPolicy } = await import('../../packages/core/src/door-policy');
    const walker = await sessionWalker(q.s as any);
    // On Ape Atoll (guarded tick-by-tick by offWant PFM/PFMISS switching + 22-HP shark eating, or non-aggro greegree),
    // static pre-walk prayer checks cannot satisfy mixed archer (floorLine 36) and melee (floorLine 96) zones on 35 HP.
    const atollWalker: typeof walker = {
        ...walker,
        hunters: () => [],
        danger: undefined,
        dangerAsync: undefined,
        planAsync: undefined,
        plan: (level, from, to) => {
            pfAtoll.initPathfinding();
            const blocks = applyKnownDoorBlocks(q.s.sdk, level, from, to).map((b: any) =>
                b.whenAxis === undefined ? { ...b, ...pfAtoll.getDoorAt(b.level, b.x, b.z) } : b,
            );
            return withDoorPolicy(gridAtoll, blocks, () =>
                pfAtoll.findLongPath(level, from.x, from.z, to.x, to.z, 500, (q.s.sdk as any).temporaryDoorBlocks?.active?.() ?? []),
            );
        },
    };
    // A walk that stops when `stop()` holds (a knockout teleport, a cutscene).
    const knockedOut = (): boolean => isAtollKnockedOut(q.st()?.player?.animId);
    const walkStop = async (label: string, pts0: { x: number; z: number; tol?: number }[], stop: () => boolean): Promise<void> => {
        const g = pts0[pts0.length - 1]!;
        for (let i = 0; i < 3 && !stop() && !q.near(g.x, g.z, g.tol ?? 2); i++) {
            await q.guard(label);
            walking = true;
            try {
                const r = await walkPath(atollWalker, i === 0 ? pts0 : [g], { stop: () => stop() || knockedOut() || q.stats.died || q.T() > 20000 });
                q.stats.walkTicks += r.ticks;
            } finally { walking = false; }
            if (knockedOut()) {
                // aa_archer_knockout / aa_guard_knockout play human_death (836) on tick 0 then delay 5-6 ticks
                // before p_telejump(jail); animId resets before teleport so wait until jailed rather than !knockedOut().
                await q.waitUntil(() => stop() || inCell() || q.stats.died, 10);
                break;
            }
        }
    };
    atollWalk = async (label: string, pts: { x: number; z: number; tol?: number }[]): Promise<void> => {
        const g = pts[pts.length - 1]!;
        await walkStop(label, pts, () => false);
        if (!q.near(g.x, g.z, (g.tol ?? 2) + 1)) await q.fail(`walk ${label}`);
    };
    // Knockout by the ravine archers (1 in 20 arrows, mm_archer.rs2:51-53), then the cell lock (2771,2795;
    // stat_random(thieving, 95, 295), mm_jail.rs2:1-11). The patrol guards (Aberab, Trefaji) knock a human back in
    // from 1 tile of a guard's SW tile in line of sight (mm_jail.rs2:181-203): the bot picks and leaves behind the
    // active guard as it leaves the lane (jailPickBranch), then runs west when the corridor is clear (jailDashClear).
    const DOOR = { x: 2771, z: 2795 };
    // Each patrol guard's SW tile (tileX/tileZ; x/z is the render tile, 1 off for a 2x2 and behind a walker) and the
    // last different tile it stood on, each tick near the jail.
    const guardTrack = new Map<number, PatrolGuardState & { since?: number }>();
    const nearJail = (): boolean => { const p = q.pos(); return !!p && p.level === 0 && Math.max(Math.abs(p.worldX - 2768), Math.abs(p.worldZ - 2798)) <= 16; };
    const jailGuards = (): PatrolGuardState[] => {
        const out: PatrolGuardState[] = [];
        for (const n of (q.st()?.nearbyNpcs ?? []) as any[]) {
            if (!/^(aberab|trefaji)$/i.test(n.name)) continue;
            const x = n.tileX ?? n.x - 1, z = n.tileZ ?? n.z - 1;
            const t = guardTrack.get(n.index);
            const s: PatrolGuardState & { since?: number } = !t ? { x, z } : t.x === x && t.z === z ? t : { x, z, prevX: t.x, prevZ: t.z, since: q.T() };
            if (s.since !== undefined) s.stood = q.T() - s.since;
            guardTrack.set(n.index, s);
            out.push(s);
        }
        return out;
    };
    // The last tick in which the patrol's timer ran (patrolTimerTick): the sleeping guard's timer runs in the same ticks.
    let patrolTick: number | undefined;
    let patrolAt = new Map<number, { x: number; z: number }>();
    addTick(() => {
        // Only the guards of the tick before count: a guard that comes back into view can be one tile on.
        const last = patrolAt;
        patrolAt = new Map();
        if (!nearJail()) return;
        for (const n of (q.st()?.nearbyNpcs ?? []) as any[]) {
            if (!/^(aberab|trefaji)$/i.test(n.name)) continue;
            const at = { x: n.tileX ?? n.x - 1, z: n.tileZ ?? n.z - 1 }, before = last.get(n.index);
            if (before && patrolTimerTick(before, at)) patrolTick = q.T();
            patrolAt.set(n.index, at);
        }
    });
    const fmtGuards = (gs: readonly PatrolGuardState[]): string => gs.map(g => `${g.x},${g.z}${g.prevX !== undefined ? `<${g.prevX},${g.prevZ}` : ''}`).join(' ');
    // Out of the door (2771,2796): up the lane to its top (2772,2801), hold there while jailDashBranch says so, then
    // run past the rest room door to 2764,2798, along z 2799 ('direct') or z 2798 by 2769,2798 ('south'). The NOTE
    // names the branch, the ticks held and 'timeout' when the hold ran out with a guard in the way.
    const STAGE = { x: 2772, z: 2801 }, BELOW = { x: 2769, z: 2798 }, PAST = { x: 2764, z: 2798 };
    const jailDash = async (label: string): Promise<void> => {
        const p0 = q.pos();
        if (!p0 || p0.level !== 0 || p0.worldX < 2770 || p0.worldX > 2773 || p0.worldZ < 2796 || p0.worldZ > 2802) return;
        let hold = 0, branch = jailDashBranch(jailGuards());
        for (let t = 0; t < 24 && branch === 'hold' && !inCell(); t++) {
            await q.guard(`${label} dash`);
            if (q.near(STAGE.x, STAGE.z, 0)) hold++;
            else void q.s.direct({ type: 'walkTo', x: STAGE.x, z: STAGE.z, running: true, reason: 'SDK' });
            await q.waitTicks(1);
            branch = jailDashBranch(jailGuards());
        }
        const timedOut = branch === 'hold';
        const t1 = q.T();
        let below = branch === 'south', sent = -9;
        for (let t = 0; t < 14 && !inCell() && !q.near(PAST.x, PAST.z, 1); t++) {
            if (below && q.near(BELOW.x, BELOW.z, 0)) { below = false; sent = -9; }
            if (t - sent >= 3) {
                const to = below ? BELOW : PAST;
                void q.s.direct({ type: 'walkTo', x: to.x, z: to.z, running: true, reason: 'SDK' });
                sent = t;
            }
            await q.waitTicks(1);
        }
        console.log(`NOTE ${label} dash branch=${timedOut ? 'timeout' : branch} hold=${hold} run=${q.T() - t1} jailed=${inCell()} guards=${fmtGuards(jailGuards())}`);
    };
    // MM_TRACE=1: the patrol guards, the aunt and the bot each tick near the jail and the garden (a debug aid).
    if (process.env.MM_TRACE) addTick(() => {
        const p = q.pos();
        if (!p || p.worldZ > 6400 || Math.max(Math.abs(p.worldX - 2760), Math.abs(p.worldZ - 2796)) > 18) return;
        const g = (q.st()?.nearbyNpcs ?? []).filter((n: any) => /^(aberab|trefaji|the monkey's aunt|monkey child)$/i.test(n.name)).map((n: any) => `${n.name.slice(0, 3)}@${n.tileX ?? n.x},${n.tileZ ?? n.z}`).join(' ');
        console.log(`JT ${q.T()} me=${p.worldX},${p.worldZ} ${g}`);
    });
    let dlg0 = '';
    if (process.env.MM_TRACE) addTick(() => {
        const d: any = q.s.sdk.getDialog();
        const sig = d?.isOpen ? `${d.isWaiting ? 'W ' : ''}${(d.options ?? []).map((o: any) => o.text).join('|')}#${String(d.text ?? '').slice(0, 40)}` : '-';
        if (sig !== dlg0) { dlg0 = sig; console.log(`DLG ${q.T()} ${sig}`); }
    });
    let rejails = 0;
    // Replaces the session with a new login and starts the leg `from` on it. `wait` gives the logged-out ticks before
    // the dial. It returns only when the logout was refused or the live release gate is shut: the leg then goes on.
    let gate: Promise<boolean> | null = null;
    const relogReady = (): Promise<boolean> => gate ??= mayRelog ? relogAllowed(q.s) : Promise.resolve(false);
    const relogTo = async (label: string, clock: OfflineClock, wait: () => number, next: Partial<MMLeg> & { from: number }, exits: readonly number[] = []): Promise<void> => {
        const old = q.s, t0 = q.T();
        let waited = 0, ended = false;
        void old.ended.then(() => { ended = true; });
        let session: Session;
        try {
            session = await relogSession(old, {
                attempts: MM_RELOG_ATTEMPTS,
                beforeLogin: async () => {
                    const n = Math.max(0, Math.round(wait()));
                    waited += n;
                    await clock.wait(n);
                },
            });
        } catch (error) {
            console.log(`NOTE relog ${label} failed at ${q.T()} ended=${ended}: ${String(error).slice(0, 160)}`);
            if (ended) throw error;
            gate = Promise.resolve(false);
            return;
        }
        (session as { questReserved?: unknown }).questReserved = (old as { questReserved?: unknown }).questReserved;
        console.log(`NOTE relog ${label} from=${next.from} at=${t0} logout=${q.T() - t0} offline=${waited} elapsed=${Math.round(clock.elapsed())}`);
        // In a lockstep bench the login itself is not on the clock.
        const gone = Math.round(clock.elapsed()) + (process.env.SIM_LOCKSTEP === '1' ? clock.dialTicks : 0);
        throw new MMRelogged({ journal, weapon0, travelCoins, travelLaws, jailRelogs: 0, toyReady: false, ...next, jailExits: exits.map(e => e - gone), session });
    };
    const newClock = (): OfflineClock | null => offlineClock({ live: process.env.SIM_LOCKSTEP !== '1', tick: () => q.s.tick() });
    // `reentry`: the stage that starts with this knockout, so a new session can go on from the cell. Without it the wait
    // stays online.
    const knockout = async (label: string, reentry?: number): Promise<void> => {
        want = 'auto';   // the archers win in auto; jungle spiders and snakes on the way get Protect from Melee
        let ravineArrival: number | undefined;
        if (!inCell()) {
            const p0 = q.pos();
            if (p0 && p0.worldX > 2736 && p0.worldZ < 2755) {
                await walkStop(`${label} to jungle edge`, [{ x: 2735, z: 2729, tol: 2 }], inCell);
            }
            const reachedCell = (): boolean => {
                if (!inCell()) return false;
                ravineArrival ??= q.T();
                return true;
            };
            // Protect from Missiles from the jungle edge on, not only at the ravine: the server reads the prayer when the
            // arrow leaves the bow and then blocks all of it (npc_combat_ranged.rs2 playerhit_n_ranged). Hosted run
            // 51275334345 seed 11 took 29 and 35 from the archers in 4 ticks at 2724,2749, before the bot stood at the
            // ravine. A snake or a spider on the way hits 1 to 3.
            const ravinePfm = q.prayerGuardOn() ? q.protectPrayer(PFMISS) : null;
            try {
                await walkStop(`${label} to ravine`, [{ x: 2721, z: 2753, tol: 2 }], reachedCell);
                for (let t = 0; t < 400 && !reachedCell(); t++) {
                    await q.guard(label);
                    await q.waitTicks(1);
                }
            } finally {
                ravinePfm?.release();
            }
            if (!inCell()) await q.fail(`${label}: no knockout`);
        }
        q.milestone(`${label} jailed`);
        // The gate check takes about a second live: it runs beside the wait, which it can shorten.
        let gateOpen = false;
        if (reentry !== undefined && leg.jailRelogs < JAIL_RELOG_MAX) void relogReady().then(ok => { gateOpen = ok; });
        const cellAt = q.T();
        const fails0 = q.msgCount(/fail to pick the lock/i);
        // The only way out is north up the lane (x 2772-2773, z 2796-2802) and west through the guards' room.
        const t0 = q.T();
        let pickBranch = 'none', exits = leg.jailExits ?? [], exitsAt = 0;
        for (let i = 0; i < JAIL_FALLBACK_ITER + 150 && inCell(); i++) {
            await q.guard(`${label} lock`);
            const d: any = q.s.sdk.getDialog();
            if (d?.isOpen && !d.isWaiting) void q.s.sdk.sendClickDialog(0);
            const guards = jailGuards();
            // Stage on 2771,2795 while no guard is within 1 tile of the door so pick starts on tick 0; drop back to 2771,2794 otherwise.
            const inputReady = jailStagingWalkReady(ravineArrival, q.T());
            const branch = inputReady ? jailPickBranch(guards, i) : 'wait';
            // Logged out, the wait for the guard to leave costs the relog and not its ticks. An early login meets the guard
            // low in the lane, and there only 2771,2794 is out of its reach, so the bot logs out on that tile.
            if (guards.length) {
                exits = jailExitNarrow(jailExitTicks(guards), exits, q.T() - exitsAt);
                exitsAt = q.T();
            }
            const clock = branch === 'wait' && gateOpen && guards.length ? newClock() : null;
            const relog = clock !== null && jailRelogPays(exits, clock.dialTicks);
            const stage = relog ? { x: 2771, z: 2794 } : jailStagingTile(guards);
            const staged = q.near(stage.x, stage.z, 0);
            if (!staged && inputReady) {
                void q.s.direct({ type: 'walkTo', x: stage.x, z: stage.z, running: true, reason: 'SDK' });
            }
            // The server refuses a logout for the 16 ticks after a hit (logout.rs2), and the knockout takes about 8 of them.
            if (relog && staged && (leg.jailRelogs > 0 || q.T() - cellAt >= JAIL_LOGOUT_TICKS)) {
                console.log(`NOTE ${label} relog exits=${exits.join('/')} guards=${fmtGuards(guards)}`);
                gateOpen = false;
                const events = exits.map(e => e - JAIL_READY_TICKS);
                await relogTo(label, clock, () => waitForEvent(events, JAIL_PERIOD_TICKS, clock.elapsed(), clock.dialTicks),
                    { from: reentry!, jailRelogs: leg.jailRelogs + 1 }, exits);
            }
            if (branch === 'wait') { await q.waitTicks(1); continue; }
            const door = q.findLoc(l => l.x === DOOR.x && l.z === DOOR.z && /jail door/i.test(l.name));
            if (!door) { await q.waitTicks(1); continue; }
            pickBranch = branch;
            console.log(`NOTE ${label} pick branch=${branch} at ${q.T()} guards=${fmtGuards(guards)}`);
            const f1 = q.msgCount(/fail to pick the lock/i), a1 = q.msgCount(/attempt to pick the lock/i);
            await q.opLoc(door, q.opIndex(door, /pick|open/i));
            await q.waitUntil(() => !inCell() || q.msgCount(/attempt to pick the lock/i) > a1, 3);
            if (inCell() && q.msgCount(/attempt to pick the lock/i) === a1) {
                // The op reached the door tile and no pick started (practice seed 9): click it again.
                console.log(`NOTE ${label} pick branch=reclick at ${q.T()} at=${q.pos()?.worldX},${q.pos()?.worldZ}`);
                await q.opLoc(door, q.opIndex(door, /pick|open/i));
                await q.waitUntil(() => !inCell() || q.msgCount(/attempt to pick the lock/i) > a1, 3);
            }
            await q.waitUntil(() => !inCell() || q.msgCount(/fail to pick the lock/i) > f1, 4);
        }
        if (inCell()) await q.fail(`${label}: lock`);
        const dExit: any = q.s.sdk.getDialog();
        if (dExit?.isOpen && !dExit.isWaiting) void q.s.sdk.sendClickDialog(0);
        console.log(`NOTE ${label} out at ${q.T()} wait=${q.T() - t0} lockFails=${q.msgCount(/fail to pick the lock/i) - fails0} branch=${pickBranch}`);
        await jailDash(label);
        await prayAtStatue(MM_TUNNEL_POINTS);
    };

    // A village walk as a human: a patrol guard or a summoned guard can knock the bot back into the cell on the way, so
    // a jailing picks the lock again and walks on.
    // `freed` runs after each knockout's lock pick, before the walk goes on.
    const walkAtoll = async (label: string, pts0: { x: number; z: number; tol?: number }[], retry?: { x: number; z: number; tol?: number }[], freed?: () => Promise<void>): Promise<void> => {
        const g = pts0[pts0.length - 1]!;
        for (let i = 0; i < 12 && !q.near(g.x, g.z, g.tol ?? 2); i++) {
            if (inCell()) { rejails++; await knockout(`${label} rejail`); await freed?.(); }
            // Missiles must be on when the archer shoots, before the turn at 2765,2792.
            // A spider can take the guard's attention while the archer has no visible target.
            let cover = q.prayerGuardOn() && inJailArcherLane(q.pos()) ? q.protectPrayer(PFMISS) : null;
            try {
                await walkStop(label, i === 0 ? pts0 : (retry ?? [g]), () => {
                    if (cover && !inJailArcherLane(q.pos())) { cover.release(); cover = null; }
                    return inCell();
                });
            } finally { cover?.release(); }
            if (!q.near(g.x, g.z, (g.tol ?? 2) + 1) && !inCell()) {
                await q.waitUntil(() => inCell() || q.near(g.x, g.z, (g.tol ?? 2) + 1), 6);
            }
        }
        if (!q.near(g.x, g.z, (g.tol ?? 2) + 1)) await q.fail(`walk ${label}`);
    };
    // The royal seal is needed only by the shipyard worker and Lumdo (mm_caranock.rs2:50, mm_lumdo.rs2:39): its slot goes
    // to food.
    if (q.has(ITEM.seal)) void q.s.direct({ type: 'dropItem', slot: q.slot(ITEM.seal)!, reason: 'SDK' } as any);
    // converse without the double click: a page that still reads the same one tick after a click is not clicked again
    // for 3 ticks (a second click on a choice page closed it with no effect in the crate tests).
    const converse1 = async (pats: RegExp[], ok: () => boolean, maxTicks: number): Promise<boolean> => {
        let sig0 = '', at0 = -9;
        for (let i = 0; i < maxTicks && !q.stats.died; i++) {
            if (ok()) return true;
            const d: any = q.s.sdk.getDialog();
            if (!d?.isOpen && sig0.includes("|") && !ok()) { const p: any = q.pos(); console.log(`CLOSE t=${q.T()} tick=${q.s.tick()} dmg=${p?.combat?.lastDamageTick} last=${sig0.split("#")[0]} npcs=${(q.st()?.nearbyNpcs ?? []).filter((k: any) => k.distance <= 10).map((k: any) => `${k.name}@${k.x},${k.z}`).join(" ")}`); sig0 = ""; }
            if (d?.isOpen && !d.isWaiting) {
                const opts: any[] = d.options ?? [];
                const sig = opts.map(o => o.text).join('|') + '#' + (d.text ?? '') + (d.allComponents ?? []).map((c: any) => c.text ?? '').join('');
                if (!(sig === sig0 && i - at0 < 3)) {
                    sig0 = sig; at0 = i;
                    const opt = opts.find(o => pats.some(re => re.test(o.text)));
                    if (opts.some(o => !/click here to continue/i.test(o.text)) && !opt) console.log(`WARN no option match: ${opts.map(o => o.text).join(' | ')}`);
                    void q.s.sdk.sendClickDialog(opt ? opt.index : 0);
                }
            }
            await q.waitTicks(1);
        }
        return ok();
    };
    const backpackChat = () => q.dialogOpen() && backpackMonkeyPage(q.s.sdk.getDialog());
    const finishBackpackChat = () => converse1([], () => !q.dialogOpen() || !backpackMonkeyPage(q.s.sdk.getDialog(), true), 8);
    // Talk with optional verified burst plan on try 0 (with postWait for p_delay/fade exits), falling back to converse1.
    const talk1 = async (
        label: string,
        re: RegExp | (() => any),
        pats: RegExp[],
        ok: () => boolean,
        maxTicks: number,
        home?: { x: number; z: number },
        tries = 4,
        must = true,
        shutMax = 6,
        planOpts?: { plan?: readonly PlanToken[] | null; postWait?: number; approach?: () => Promise<void>; missed?: (npc: any) => void },
    ): Promise<void> => {
        for (let i = 0; i < tries && !ok(); i++) {
            await q.guard(label);
            if (i > 0) { q.stats.retries++; console.log(`NOTE ${label} talk try ${i}`); }
            const find = (): any => typeof re === "function" ? re() : q.npc(re);
            let n = find();
            if (!n && home) { await walk(`${label} approach`, [{ x: home.x, z: home.z, tol: 3 }]); n = find(); }
            if (!n && planOpts?.approach && !q.dialogOpen()) {
                await planOpts.approach();
                if (ok()) return;
                n = find();
            }
            if (!n && (!planOpts?.approach || !q.dialogOpen())) {
                if (!planOpts?.approach) await q.waitTicks(2);
                continue;
            }
            // A stationary player can get a backpack page before Talk-to. Save the NPC plan for the NPC.
            if (backpackChat()) {
                if (!await finishBackpackChat()) continue;
                if (ok()) return;
                n = find();
                if (!n) continue;
            }
            if (!q.dialogOpen()) {
                await q.talkTo(n);
                await q.waitUntil(() => q.dialogOpen() || ok(), 5);
                if (!q.dialogOpen() && !ok()) {
                    // No page 5 ticks after Talk-to (practice extra:ironman-mm-garden: the child's first talk and the
                    // toy talk each stood 17 ticks with none): send it again.
                    console.log(`NOTE ${label} talk branch=resend at ${q.T()}`);
                    if (planOpts?.missed) { planOpts.missed(n); continue; }
                    const retry = find();
                    if (!q.dialogOpen() && !ok()) await q.talkTo(retry ?? n);
                    await q.waitUntil(() => q.dialogOpen() || ok(), 15);
                }
            }
            if (ok()) return;
            if (backpackChat()) {
                await finishBackpackChat();
                continue;
            }
            if (i === 0 && q.dialogOpen()) {
                const planned = planOpts?.plan === null ? undefined : (planOpts?.plan ?? q.planFor(label));
                if (planned?.length) {
                    await q.converse([], ok, 0, true, planned);
                    if (ok()) return;
                    const pw = planOpts?.postWait ?? 0;
                    if (!q.dialogOpen() && pw > 0) {
                        await q.waitUntil(() => ok() || q.dialogOpen(), pw);
                        if (ok()) return;
                    }
                }
            }
            let shut = 0;
            await converse1(pats, () => { shut = q.dialogOpen() ? 0 : shut + 1; return ok() || shut >= shutMax; }, maxTicks);
        }
        if (must && !ok()) await q.fail(`talk ${label}`);
    };
    // Lumdo delays the player through the landing. A scorpion can hit before the first
    // prayer input there takes effect, and another toggle can close Waydar's menu.
    const withCrashIslandCover = async (cross: () => Promise<void>) => {
        const cover = q.prayerGuardOn() ? protectSessionPrayer(q.s.sdk, PFM, 'steady') : null;
        try {
            // With no points left the crossing still goes on: the food covers the few hits of a scorpion.
            if (cover && pts() > 0 && !await q.waitUntil(pfmOn, 4)) await q.fail('melee protection unconfirmed before Lumdo crossing');
            if (cover && pts() <= 0) await topUp(40);
            await cross();
        } finally {
            cover?.release();
        }
    };
    // Both returns use the same two-option menu and three pages (mm_waydar.rs2:43-60).
    // A scorpion can close the menu even at zero damage, so check the area on each fresh talk.
    const returnWithWaydar = async () => {
        await q.waitTicks(1); // mm_lumdo.rs2:13 delays after the teleport
        for (let i = 0; i < 4 && !q.near(2393, 3466, 10); i++) {
            await crashClear();
            await talk1('waydar home', /^waydar$/i, [/return to your kingdom/i], () => q.near(2393, 3466, 10), 40, { x: 2897, z: 2727 }, 1, i === 3, 6, { postWait: 8 });
        }
    };
    // A loc on a named tile: op it, burst verified plan on try 0 (else converse1), until ok().
    class Jailed extends Error {}
    const locOp = async (
        label: string,
        at: { x: number; z: number },
        re: RegExp,
        op: RegExp,
        pats: RegExp[],
        ok: () => boolean,
        ticks = 30,
        tries = 8,
        pests = true,
        stopOpen = false,
        plan?: readonly PlanToken[] | null,
    ): Promise<void> => {
        let cleared = 0, resent = 0;
        for (let i = 0; i < tries && !ok(); i++) {
            await q.guard(label);
            if (i > 0) q.stats.retries++;
            if (knockedOut()) await q.waitUntil(() => inCell(), 10);
            if (inCell()) throw new Jailed(label);
            if (pests && q.near(at.x, at.z, 5)) await clearPests(label, 1);
            if (i > 0) console.log(`NOTE ${label} try ${i} npcs=${(q.st()?.nearbyNpcs ?? []).filter((k: any) => k.distance <= 6).map((k: any) => `${k.name}@${k.x},${k.z}`).join(' ')}`);
            const l = q.findLoc(k => k.x === at.x && k.z === at.z && re.test(k.name)) ?? q.findLoc(k => Math.max(Math.abs(k.x - at.x), Math.abs(k.z - at.z)) <= 2 && re.test(k.name) && (k.optionsWithIndex ?? []).some((o: any) => op.test(o.text)));
            if (!l) { console.log(`WARN ${label}: no loc at ${at.x},${at.z} near=${q.locs().filter((k: any) => Math.max(Math.abs(k.x - at.x), Math.abs(k.z - at.z)) <= 4).map((k: any) => `${k.name}@${k.x},${k.z}[${(k.optionsWithIndex ?? []).map((o: any) => o.text).join("/")}]`).join(" ")}`); await walkStop(`${label} approach`, [{ x: at.x, z: at.z, tol: 3 }], inCell); if (inCell()) throw new Jailed(label); continue; }
            // The quest's meal handlers hold from here: a banana each time mealBusy() ends (3 t) kept the op 4 t behind
            // the last meal until mealFree timed out (route chain 50293320617 seed 7, bananas t=27323/27326/27329).
            let hitClosed = false;
            locOpPending = true;
            let sentAt = q.T();
            let dropped = false;
            try {
                await mealFree();
                sentAt = q.T();
                const p0 = q.pos();
                const from = { x: p0?.worldX ?? 0, z: p0?.worldZ ?? 0 };
                await q.opLoc(l, q.opIndex(l, op));
                let tile = from, standing = q.s.tick();
                await q.waitUntil(() => {
                    if (q.dialogOpen() || ok() || inCell() || mealSentSince(sentAt)) return true;
                    if (knockedOut()) return true;
                    const p = q.pos();
                    dropped = opClickDropped(from, p ? { x: p.worldX, z: p.worldZ } : undefined, l, q.T() - sentAt, q.st()?.player?.animId ?? -1, q.dialogOpen());
                    if (p && (p.worldX !== tile.x || p.worldZ !== tile.z)) { tile = { x: p.worldX, z: p.worldZ }; standing = q.s.tick(); }
                    // Only an op that expects a choice page: a second op on a door would shut it again.
                    hitClosed = pats.length > 0 && opPageClosedByHit(tile, l, standing, q.st()?.player?.combat?.lastDamageTick, q.s.tick(), q.st()?.player?.animId ?? -1, q.dialogOpen());
                    return dropped || hitClosed;
                }, 15);
            } finally {
                locOpPending = false;
            }
            if (knockedOut()) await q.waitUntil(() => inCell(), 10);
            if (inCell()) throw new Jailed(label);
            if (ok()) break;
            // The server dropped the click (a script held the player), or a hit closed the page before the client showed it:
            // send it again now, not after the 15 t wait.
            if ((dropped || hitClosed) && resent < 2) {
                resent++;
                i--;
                console.log(`NOTE ${label} op ${dropped ? 'dropped' : 'page closed by a hit'} at ${q.T()}`);
                continue;
            }
            // A meal of the HP floor cleared the op: op the loc again when that meal is done (mealFree above). Route chain
            // 50261125121 waited 14 t at the bridge jump on every seed after a chocolate bomb in the op's tick.
            if (mealSentSince(sentAt) && !q.dialogOpen() && cleared < 4) {
                cleared++;
                i--;
                console.log(`NOTE ${label} op cleared by a meal at ${q.T()}`);
                continue;
            }
            if (i === 0 && q.dialogOpen()) {
                const planned = plan === null ? undefined : (plan ?? q.planFor(label));
                if (planned?.length) {
                    await q.converse([], ok, 0, true, planned);
                    if (inCell()) throw new Jailed(label);
                    if (ok()) break;
                    if (!q.dialogOpen()) {
                        await q.waitUntil(() => ok() || q.dialogOpen() || inCell(), 8);
                        if (inCell()) throw new Jailed(label);
                        if (ok()) break;
                    }
                }
            }
            let shut = 0;
            await converse1(pats, () => { shut = q.dialogOpen() ? 0 : shut + 1; return ok() || inCell() || shut >= 4; }, ticks);
            if (inCell()) throw new Jailed(label);
        }
        if (!ok()) await q.fail(`loc ${label}`);
        if (!stopOpen) await shutDialog();
    };
    /** The Grand Tree, Daero's hangar, Crash Island, the landing: from whichever of them the bot stands in. */
    const hangarToAtoll = async (village = false): Promise<void> => {
      if (place() !== 'hangar' && place() !== 'crash') {
        await enterTree();
        await treeTo(1);
        const food = atollRestock(q.has(ITEM.greegree), q.hp(), q.s.sdk.getSkill('Hitpoints')?.baseLevel ?? 99, meals(), q.cnt(995), travelCoins + tollReserve(), village);
        const room = 28 - (q.inv()?.length ?? 28) - MEAL_SPARE_SLOTS;
        if (meals() < food.minimum || (meals() < food.wanted && room >= 3)) {
            if (food.withdraw > 0 || meals() >= food.minimum) {
                await walk('to grand tree bank', [{ x: KIT_BANK.x, z: KIT_BANK.z, tol: 3 }]);
                const o = await q.s.bot.openBank();
                if (o.success) {
                    await q.waitTicks(1);
                    const banked = (id: number) => countById(q.st()?.bank?.items ?? [], id);
                    const slots = 28 - (q.inv()?.length ?? 28) - MEAL_SPARE_SLOTS;
                    const batch = atollBankMeals(Math.min(food.target - meals(), slots), banked);
                    const coins = Math.min(banked(995), food.withdraw);
                    if (coins > 0) batch.push({ id: 995, amount: coins });
                    if (batch.length) await withdrawBatchFast(q.s, batch, (pred, ticks) => q.waitUntil(pred, ticks), { timeoutTicks: 10 });
                    console.log(`NOTE restock from bank: ${JSON.stringify(batch)} meals=${meals()} coins=${q.cnt(995)}`);
                    await q.waitTicks(1);
                    await q.s.bot.closeBank();
                }
            }
            // The waiter stands off the way: his meals are for a pack that is still short.
            if (meals() < food.wanted) await buyMeals(food.target);
            if (meals() < food.minimum) await q.fail('insufficient food for the return Atoll crossing');
        }
        await talk1('daero return', /^daero$/i, [/^yes/i], () => z() > 4400 && level() === 0, 40, DAERO, 4, true, 6, { postWait: 10 });
        await q.waitTicks(5);   // mm_daero.rs2:237-238: fade_in p_delay(4) before if_openoverlay(null)
        // Wait out the fade overlay. A backpack page needs a continue click from talk1.
        if (q.dialogOpen()) await q.waitUntil(() => !q.dialogOpen() || backpackChat(), 3);
      }
        if (place() !== 'crash') await talk1('waydar back', /^waydar$/i, [/^yes/i], () => q.near(CRASH_ISLAND.x, CRASH_ISLAND.z, 8), 40, undefined, 4, true, 6, { postWait: 8 });
        await crashClear();
        await talk1('lumdo back', /^lumdo$/i, [], () => q.near(2802, 2707, 6), 20, { x: 2891, z: 2724 }, 4, true, 6, { postWait: 8 });
        await q.waitTicks(1);   // mm_lumdo.rs2:26: p_delay(0) after p_teleport
    };
    const returnToAtollViaVarrock = async (label: string, to: MMReturnTo): Promise<void> => {
        if (canGliderReturn()) {
            await lumbridgeToGrandTree(label, true, to);
        } else {
            await varrockTele(label);
            await churchStop(to, false);
            await toVillageTree();
            await spirit('village tree', VILLAGE_TREE, [/where can i go/i, /gnome stronghold/i], { x: 2461, z: 3443 });
        }
        await hangarToAtoll(to === 'gate');
    };
    const offAtoll = (): boolean => /^(mainland|stronghold|hangar|crash)$/.test(place());
    const wayOut = () => mmWayOut(c => q.canCast(c));
    /** Back to the landing for a resume. The zoo monkey does not survive a teleport or a spirit tree: that leg walks (below). */
    const resumeAtoll = async (): Promise<void> => {
        if (!journal || !offAtoll() || q.has(ITEM.backpackMonkey)) return;
        await toStronghold('resume');
        await resumeBones();
        if (place() === 'stronghold' && (mmResumeKit(FROM, journal, id => q.cnt(id) + wornCnt(id)).length || !wayOut())) {
            await treeTo(1);
            await resumeBank(KIT_BANK);
        }
        // The tunnel to Waymottin takes nearly all of 47 prayer points, and the walk back out without them failed in 4 of 6 plays
        // (hosted run 52763642419). So a pack with no teleport does not go in.
        if (mmSigilLost(FROM, id => q.cnt(id) + wornCnt(id), place()) && !wayOut()) await q.fail('resume: no runes for the Varrock or Lumbridge Teleport out of the dungeon of Waymottin');
        // Before Zooknock's second spell the garden and the tunnel are ahead, as on the return trip of a whole quest.
        await hangarToAtoll(FROM < 110);
    };
    /** A human gets into the village only through the jail. */
    const enterVillage = async (label: string, reentry: number): Promise<void> => {
        if (inCell() || place() === 'landing') await knockout(label, reentry);
    };
    if (FROM < 115 || FROM === 118) await resumeAtoll();   // the sigil (120) works anywhere

    // 80. Knockout, jail, lock.
    if (FROM < 80) {
        if (place() !== 'village') await knockout('jail1', 70);
        want = 'auto';
        await ms(80);
    }
    const inCellar = (): boolean => z() > 9152 && z() < 9216 && level() === 0;
    const onRoof = (): boolean => { const p = q.pos(); return !!p && onTempleRoof({ x: p.worldX, z: p.worldZ, level: p.level }); };
    const roofWay = async (): Promise<void> => {
        await walk('temple roof back', [{ x: 2794, z: 2774, tol: 1 }]);
        await locOp('temple down', { x: 2794, z: 2773 }, /ladder/i, /climb-down/i, [], () => level() === 0, 10);
    };

    const atollPath = (a: { x: number; z: number }, b: { x: number; z: number }): { x: number; z: number }[] | null => {
        if (a.x === b.x && a.z === b.z) return [];
        const turns = pfAtoll.findLongPath(0, a.x, a.z, b.x, b.z, 200) as { x: number; z: number }[], end = turns.at(-1);
        if (!end || end.x !== b.x || end.z !== b.z) return null;
        const out: { x: number; z: number }[] = [];
        let { x, z: atZ } = a;
        for (const t of turns) while (x !== t.x || atZ !== t.z) out.push({ x: x += Math.sign(t.x - x), z: atZ += Math.sign(t.z - atZ) });
        return out;
    };
    /** From the landing of the eastern rope to the front of the warehouse door, past the sleeping guard. */
    const leaveSleeper = async (): Promise<void> => {
        const land = q.pos(), t0 = q.T();
        if (!land || inCell()) return;
        const plan = ropeExitPlan({ x: land.worldX, z: land.worldZ }, atollPath);
        const go = (to: { x: number; z: number }) => void q.s.direct({ type: 'walkTo', x: to.x, z: to.z, running: true, reason: 'SDK' });
        go(plan.stops[0]!);
        await q.waitTicks(1);
        const p = q.pos();
        let hid = -1;
        if (p && inSleeperZone(p.worldX, p.worldZ) && !mealBusy()) {
            const meal = (q.inv() ?? []).filter((i: any) => MEALS.includes(i.id) && (consumeInputDelayMap().get(i.id) ?? 0) >= 3)
                .sort((a: any, b: any) => MEALS.indexOf(b.id) - MEALS.indexOf(a.id))[0];
            if (meal) {
                hid = meal.id;
                nextBite = q.T() + EAT_TICKS;
                sharks = meals();
                void q.s.direct({ type: 'useInventoryItem', slot: meal.slot, optionIndex: 1, reason: 'SDK' });
                await q.waitTicks(1);
            }
        }
        if (plan.stops.length > 1 && !inCell()) go(plan.stops[1]!);
        console.log(`NOTE rope landing=${land.worldX},${land.worldZ} at=${t0} patrol=${patrolTick ?? '-'} stops=${plan.stops.map(s => `${s.x},${s.z}`).join('/')} hide=${plan.hide} meal=${hid}`);
        await walkStop('to warehouse exit', [WAREHOUSE_DOOR_FRONT], inCell);
    };

    // 90. Garkor (2805,2762): his story sends you to Zooknock (%mm_garkor 2, mm_garkor.rs2:95-126). The dentures from the
    // crate (2767,2769) from its east tile: the sleeping guard calls guards on a human in 2762-2767,2767-2772
    // (mm_sleeping_monkey_guard.rs2:1-14). The crate over the hole (2769,2765) drops to the cellar (quest_mm.rs2:964-992),
    // the mould crate (2782,9172), the western rope (2764,9165) up (quest_mm.rs2:1012-1017).
    if (FROM < 90) {
        want = 'auto';
        // His last line of the first talk, or his reminder: if a hit closed the pages after his varp moved on, the next
        // talk gives only the reminder (mm_garkor.rs2:77-90), and the first line does not come again.
        const garkorDone = () => !!journal?.garkorMet || q.sawText(/just go and find my squad mage|working somewhere beneath the Ape Atoll/i);
        await enterVillage('jail resume', 80);
        if (!garkorDone()) await walkAtoll('to garkor', [{ x: 2804, z: 2770, tol: 1 }, { x: 2806, z: 2764, tol: 1 }]);
        // A hit (an archer, a scorpion) closes his pages and his varp keeps the place (mm_garkor.rs2:95-126), so the talk
        // goes on from the north tile until the last line. Burst full 25 'R' on try 0 only so interrupted resumes never over-send.
        for (let i = 0; i < 10 && !garkorDone(); i++) {
            if (inCell()) { rejails++; await knockout('garkor jail'); }
            await walkAtoll('to garkor', [{ x: 2804, z: 2770, tol: 1 }, { x: 2806, z: 2764, tol: 1 }]);
            await clearPests('garkor', 2);
            await talk1('garkor', /^garkor$/i, [], () => garkorDone(), 80, { x: 2805, z: 2762 }, 1, false, 6, { plan: i === 0 ? undefined : null });
        }
        if (!garkorDone()) await q.fail('talk garkor');
        await shutDialog();
        q.milestone('garkor');
        const inWh = [{ x: 2764, z: 2763, tol: 0 }, { x: 2765, z: 2765, tol: 0 }, { x: 2769, z: 2766, tol: 0 }, { x: 2769, z: 2768, tol: 0 }, { x: 2768, z: 2769, tol: 0 }];
        // A guard call in the warehouse means the jail: lock, walk back, try again (up to 3 times).
        for (let wh = 0; !inCellar(); wh++) {
          try {
        // The warehouse's south door (mm_bamboo_door_secure 2764,2764) needs an op from 2764,2763: with the door in the
        // path the walker paced 2760-2764,2763 for 1,650 ticks.
        await walkAtoll('to warehouse door', [{ x: 2806, z: 2767, tol: 1 }, { x: 2784, z: 2764, tol: 1 }, inWh[0]!], [{ x: 2779, z: 2764, tol: 1 }, inWh[0]!]);
        await locOp('warehouse door', { x: 2764, z: 2764 }, /door/i, /open/i, [], () => z() >= 2764, 6, 4, false);
        await walkStop('to denture crate', inWh.slice(1), inCell);
        if (inCell()) throw new Jailed('to denture crate');
        if (!q.has(ITEM.encBar)) await locOp('dentures', { x: 2767, z: 2769 }, /crate/i, /search/i, [/^yes$/i], () => q.has(ITEM.dentures) && !q.dialogOpen(), 30, 10);
        // The hole crate from its south tile: the warehouse spider (2 HP, respawnrate 4, huntrange 1) spawns at 2770,2766,
        // beside the north and east tiles, and each of its hits closes the crate's choice. Skip landing mesbox (stopOpen=true).
        // The sleeping guard can call the guards on this walk too: a knockout to the cell is a jail, not a walk failure.
        await walkStop('to hole south', [{ x: 2770, z: 2765, tol: 0 }, { x: 2769, z: 2764, tol: 0 }], inCell);
        if (inCell()) throw new Jailed('to hole south');
        await locOp('hole', { x: 2769, z: 2765 }, /crate/i, /search/i, [/^yes, i'm sure/i], () => inCellar(), 40, 10, true, true);
            break;
          } catch (e) {
            if (!(e instanceof Jailed) || wh >= 2) throw e;
            rejails++;
            await knockout('jail warehouse');
          }
        }
        q.milestone('cellar');
        await walk('to mould crate', [{ x: 2782, z: 9171, tol: 1 }]);
        await locOp('mould', { x: 2782, z: 9172 }, /crate/i, /search/i, [/^yes$/i], () => q.has(ITEM.mould) && !q.dialogOpen());
        // The eastern rope (2798,9169): the western one lands in a warehouse whose only ground door (2744,2767) is locked
        // (quest_mm.rs2:1019-1020). The eastern lands within 2 of 2764,2769, inside the sleeping guard's zone. His timer
        // runs every second tick and calls the guards on a human there, so the op goes out in the tick that puts the
        // landing on a timer tick (ropeClickWait), and the first run tick leaves the zone, or a meal hides the bot
        // (ropeExitPlan). The walk stops on the door's front tile: from the side tile (2765,2764) the door holds the player
        // one tick more (hosted run 50295358473 seed 8, Uyoro reached it then). A guard that a call put outside the shut
        // door cannot come in, so the bot waits inside until it leaves (ropeExitMove).
        await walk('to east rope', [{ x: 2797, z: 9169, tol: 0 }]);
        for (let i = 0; i < 6 && z() > 6400; i++) {
            await q.guard('east rope');
            await mealFree();
            ropeExit = true;
            await q.waitTicks(ropeClickWait(q.T(), patrolTick));
            const r = q.findLoc(l => l.x === 2798 && l.z === 9169 && /rope/i.test(l.name)) ?? { id: 4728, x: 2798, z: 9169 };
            await q.opLoc(r, 1);
            await q.waitUntil(() => z() < 6400, 10);
            if (z() > 6400) ropeExit = false;
        }
        if (z() > 6400) await q.fail('east rope');
        try {
        await leaveSleeper();
        const ropeGuards = () => (q.st()?.nearbyNpcs ?? [])
            .filter((n: any) => /^(duke|oipuis|uyoro|ouhai|uodai|monkey guard)$/i.test(n.name))
            .map((n: any) => ({ x: n.x, z: n.z }));
        if (!inCell() && ropeExitMove(ropeGuards()) === 'hold') {
            const t0 = q.T();
            ropeExit = false;
            await q.waitUntil(() => inCell() || ropeExitMove(ropeGuards()) === 'door', 55);
            ropeExit = true;
            console.log(`NOTE warehouse door held ${q.T() - t0} t for guards outside`);
        }
        for (let i = 0; i < 6 && z() >= 2764 && !inCell() && !knockedOut(); i++) {
            await q.guard('warehouse exit');
            await mealFree();
            if (knockedOut() || inCell()) break;
            const d = q.findLoc(l => l.x === 2764 && l.z === 2764 && /door/i.test(l.name)) ?? { id: 4710, x: 2764, z: 2764 };
            await q.opLoc(d, 1);
            await q.waitUntil(() => z() <= 2763 || inCell() || knockedOut(), 6);
        }
        } finally { ropeExit = false; }
        if (knockedOut()) await q.waitUntil(() => inCell(), 10);
        if (z() >= 2764 && !inCell()) await q.fail('warehouse exit');
        await ms(90);
    }
    // The village to the landing: the bridge ladder (2803,2734) up to level 2, the end of the bridge (2803,2727) drops
    // to 2803,2724 (quest_mm.rs2:1022-1043); then the dungeon ladder (2763,2703) down to 2763,9103.
    const walkSteps = (a: { x: number; z: number }, b: { x: number; z: number }): number | null => {
        if (a.x === b.x && a.z === b.z) return 0;
        const path = pfAtoll.findLongPath(0, a.x, a.z, b.x, b.z, 2000) as { x: number; z: number }[], end = path.at(-1);
        if (!end || end.x !== b.x || end.z !== b.z) return null;
        return path.reduce((n, t, i) => n + Math.max(Math.abs(t.x - (path[i - 1] ?? a).x), Math.abs(t.z - (path[i - 1] ?? a).z)), 0);
    };
    const dungeonWalk = async (label: string, direction: 'inward' | 'outward') => {
        // The walker can skip intermediate points in a batched walk.
        const p = q.pos();
        const stops = p ? dungeonStopsFrom(direction, { x: p.worldX, z: p.worldZ }, (a, b) => walkSteps(a, b)) : dungeonStops(direction);
        if (stops.length < dungeonStops(direction).length) console.log(`NOTE ${label} goes on at stop ${stops[0]!.x},${stops[0]!.z} from ${p!.worldX},${p!.worldZ}`);
        for (const stop of stops) await walk(label, [stop]);
    };
    const toDungeon = async (label: string, tries = 0, reentry?: number): Promise<void> => {
        if (inCell()) await knockout(`${label} jail`, reentry);
        // Stage at (2790,2749) outside Dugopul's 10-tile hunt zone (bridgeStagingWaypoints), then sprint directly onto
        // mm_bridge_ladder (4743 at 2803,2734) while dismissing dugopul_caught dialogs in the same tick.
        const sprintLoc = async (subLabel: string, id: number, xLoc: number, zLoc: number, nameRe: RegExp, maxTicks: number, done: () => boolean): Promise<void> => {
            let lastX = -1, lastZ = -1, idleTicks = 0, sent = false;
            locOpPending = true;
            try {
                for (let t = 0; t < maxTicks && !done() && !inCell() && !knockedOut(); t++) {
                    await q.guard(subLabel);
                    if (knockedOut() || inCell()) break;
                    const cur = q.pos();
                    const cx = cur?.worldX ?? -1, cz = cur?.worldZ ?? -1;
                    idleTicks = (cx === lastX && cz === lastZ) ? idleTicks + 1 : 0;
                    lastX = cx;
                    lastZ = cz;
                    const dOpen = q.dialogOpen();
                    if (dOpen) void q.s.sdk.sendClickDialog(0);
                    const adj = Math.max(Math.abs(cx - xLoc), Math.abs(cz - zLoc)) <= 1;
                    if ((!sent || dOpen || idleTicks >= (adj ? 5 : 2)) && !locOpBlocked()) {
                        const loc = q.findLoc(l => l.x === xLoc && l.z === zLoc && nameRe.test(l.name)) ?? { id, x: xLoc, z: zLoc };
                        await q.opLoc(loc, 1);
                        sent = true;
                        idleTicks = 0;
                    }
                    await q.waitTicks(1);
                }
            } finally {
                locOpPending = false;
            }
            if (knockedOut()) await q.waitUntil(() => inCell(), 10);
            if (inCell()) throw new Jailed(subLabel);
        };
        // The jungle north of 2727 is on the landing's side of the ravine: no bridge to cross.
        const northSide = (): boolean => z() < 6400 && z() > 2727 && place() !== 'landing';
        const me = q.pos(), statueFirst = me ? mmStatueFirst(pts(), { x: me.worldX, z: me.worldZ, level: me.level }) : 'no';
        if (statueFirst !== 'no') {
            console.log(`NOTE ${label} points=${pts()} at=${me!.worldX},${me!.worldZ},${me!.level}: the statue first`);
            if (statueFirst === 'climb down') await locOp(`${label} bridge ladder down`, { x: 2803, z: 2734 }, /ladder/i, /climb-down/i, [], () => level() === 0, 10, 8, false);
            await prayAtStatue(MM_TUNNEL_POINTS);
        }
        for (let k = 0; k < 8 && northSide(); k++) {
          try {
            if (inCell()) { rejails++; await knockout(`${label} jail`, reentry); }
            if (level() !== 2) {
                const p = q.pos() ?? { worldX: 2764, worldZ: 2763 };
                const pts = bridgeStagingWaypoints({ x: p.worldX, z: p.worldZ });
                if (pts.length > 0) await walkAtoll(`${label} to bridge staging`, pts);
                await sprintLoc(`${label} bridge ladder`, 4743, 2803, 2734, /ladder/i, 24, () => level() === 2);
                if (level() !== 2) {
                    await walkStop(`${label} to bridge ladder`, [{ x: 2803, z: 2735, tol: 0 }], inCell);
                    if (inCell()) throw new Jailed(label);
                    await locOp(`${label} bridge ladder`, { x: 2803, z: 2734 }, /ladder/i, /climb/i, [], () => level() === 2, 10, 8, false);
                }
            }
            await sprintLoc(`${label} jump`, 4745, 2803, 2727, /end of bridge/i, 16, () => level() === 0 && z() <= 2725);
            if (level() === 2 || z() > 2725) {
                await walkStop(`${label} bridge`, [{ x: 2803, z: 2728, tol: 0 }], inCell);
                if (inCell()) throw new Jailed(label);
                await locOp(`${label} jump`, { x: 2803, z: 2727 }, /end of bridge/i, /jump/i, [], () => level() === 0 && z() <= 2725, 10, 8, false);
            }
          } catch (e) {
            if (!(e instanceof Jailed)) throw e;
          }
        }
        if (northSide()) await q.fail(`${label}: bridge`);
        if (z() < 6400) {
            // A jail on the way eats the food of the second tunnel walk. This is the last place to turn back for more.
            if (label === 'zooknock2' && !greegree() && canReturnViaVarrock(q, freeAlKharidToll()) && tunnelFoodShort(q.hp(), meals(), 28 - (q.inv()?.length ?? 28) - MEAL_SPARE_SLOTS)) {
                await returnToAtollViaVarrock('zooknock2 landing restock', 'tunnel');
            }
            if (!greegree()) { want = PFM; await setPfm(true); }
            // A guard that Dugopul's call put on this side of the ravine can still reach a human here: a knockout puts the
            // bot back in the cell (practice seed 8 at t=1770 from 2799,2721), so the crossing starts again from it.
            await walkStop(`${label} to dungeon ladder`, [{ x: 2763, z: 2704, tol: 1 }], inCell);
            if (inCell() && tries < 4) {
                rejails++;
                console.log(`NOTE ${label} ladder walk jailed at ${q.T()} try ${tries + 1}`);
                return toDungeon(label, tries + 1, reentry);
            }
            if (!q.near(2763, 2704, 2)) await q.fail(`walk ${label} to dungeon ladder`);
            await locOp(`${label} dungeon down`, { x: 2763, z: 2703 }, /ladder/i, /climb/i, [], () => z() > 9000, 10);
        }
        // Protect from Melee for the whole human pass: the auto toggle came a tick late for the zombies (practice run 1:
        // 80 damage from 22 zombie hits, death on the next pass with the food gone).
        const w0 = want; if (!greegree()) want = PFM;
        skeletonsAhead = !pastSkeletons(q.pos() ?? { worldX: 0 });
        await dungeonWalk(`${label} to zooknock`, 'inward');
        skeletonsAhead = false;
        want = w0;
    };
    const ZOOKNOCK = { x: 2804, z: 9145 };
    // mm_zooknock.rs2:55-136: inv_del runs before ~objbox on every hand-in, and OpNpcU clears any open modal.
    // Hand-ins without a spell (dentures, gold bar, bones) return immediately when !q.has(id); mould and talisman burst
    // their verified spell phases across p_delay(4).
    const giveZooknock = async (
        label: string,
        id: number,
        ok: () => boolean,
        phases?: readonly (readonly PlanToken[])[],
        postWait = 0,
    ): Promise<void> => {
        // He has this one from an earlier visit and keeps it: the pack keeps the spare.
        let spare = false;
        for (let i = 0; i < 4 && q.has(id) && !spare; i++) {
            await q.guard(label);
            await clearPests(label, 1);
            const n = q.npc(/^zooknock$/i);
            if (!n) { await walk(`${label} approach`, [{ x: ZOOKNOCK.x, z: ZOOKNOCK.z - 2, tol: 2 }]); continue; }
            await q.useOnNpc(id, n);
            await q.waitUntil(() => !q.has(id) || (spare = q.dialogOpen() && zooknockHasIt(q.s.sdk.getDialog())), 15);
        }
        if (spare) {
            console.log(`NOTE ${label}: Zooknock has it already`);
            // Second bones: he asks whether to use them instead (mm_zooknock.rs2:104).
            await q.converse([/^no$/i], () => !q.dialogOpen(), 10);
            return;
        }
        if (q.has(id)) await q.fail(`${label}: not taken`);
        if (ok()) return;
        if (phases?.length) {
            await q.waitUntil(() => q.dialogOpen() || ok(), 6);
            for (let p = 0; p < phases.length && !ok(); p++) {
                if (p > 0) {
                    await q.waitUntil(() => !q.dialogOpen() || ok(), 6);
                    if (ok()) break;
                    await q.waitUntil(() => q.dialogOpen() || ok(), 12);
                    if (ok() || !q.dialogOpen()) break;
                }
                if (q.dialogOpen()) await q.converse([], ok, 0, true, phases[p]);
            }
            if (!ok() && postWait > 0) await q.waitUntil(() => ok() || q.dialogOpen(), postWait);
            if (ok()) return;
        }
        let shut = 0;
        await converse1([], () => { shut = q.dialogOpen() ? 0 : shut + 1; return ok() || shut >= 6; }, 40);
    };

    // 100. To Zooknock (2804,9145) through the dungeon (about 535 tiles): his story, and Garkor's request gives the
    // mission (%mm_zooknock 5, mm_zooknock.rs2:304-316, needs %mm_garkor 2). Then the dentures, the gold bar and the mould
    // (opnpcu, :48-96): the enchanted bar and the mould back (:163-201); the monkey bones go now too (the talisman
    // half is open from :315).
    // With the enchanted bar in the pack only the mould was missing.
    if (FROM < 100 && !q.has(ITEM.encBar)) {
        want = 'auto';
        await toDungeon('zooknock1', 0, 90);
        q.milestone('dungeon1');
        const optSeen = (re: RegExp): boolean => (q.s.sdk.getDialog()?.options ?? []).some((o: any) => re.test(o.text));
        // A hit closes his pages; his varps keep the story's place, so each new talk goes on from there.
        // Burst the full 55 'R' story on try 0 only so interrupted resumes never over-send.
        for (let i = 0; i < 12 && !optSeen(/need for the monkey amulet/i); i++) {
            await clearPests('zooknock', 2);
            await talk1('zooknock', /^zooknock$/i, [], () => optSeen(/need for the monkey amulet/i), 200, ZOOKNOCK, 1, false, 6, { plan: i === 0 ? undefined : null });
        }
        if (!optSeen(/need for the monkey amulet/i)) await q.fail('talk zooknock');
        await giveZooknock('dentures', ITEM.dentures, () => true);
        await giveZooknock('gold bar', ITEM.goldBar, () => true);
        // mm_zooknock.rs2:93-96,186-197: 6 'R' before if_close + p_delay(4) -> inv_add(encBar, mould); skip L197 doubleobjbox.
        await giveZooknock('mould', ITEM.mould, () => q.has(ITEM.encBar), [R(6)], 10);
        await giveZooknock('bones', ITEM.bones, () => true);
        // A hit on the mould page ends the use-on-Zooknock script after he keeps the mould but before
        // mm_zooknock_amulet_check. Asking about the amulet runs that check again (:259-261, all three parts are his);
        // his pages then end in a choice menu.
        let ranBarFallback = false;
        for (let i = 0; i < 6 && !q.has(ITEM.encBar); i++) {
            ranBarFallback = true;
            await clearPests('zooknock bar', 2);
            await talk1('zooknock bar', /^zooknock$/i, [/need for the monkey amulet/i], () => q.has(ITEM.encBar), 60, ZOOKNOCK, 1, false);
        }
        if (ranBarFallback && q.has(ITEM.encBar)) { let shutBar = 0; await converse1([/be back later/i], () => { shutBar = q.dialogOpen() ? 0 : shutBar + 1; return shutBar >= 3; }, 20); }
        if (!q.has(ITEM.encBar) || !q.has(ITEM.mould)) await q.fail('zooknock: no enchanted bar');
        await ms(100);
    }
    const topUp = async (min: number): Promise<void> => {
        for (let i = 0; i < 4 && q.hp() < min && meals() > 0; i++) {
            if (mealBusy()) {
                await q.waitUntil(() => q.hp() >= min || !mealBusy(), EAT_TICKS);
                if (q.hp() >= min || !meals()) break;
                if (mealBusy()) continue;
            }
            const h0 = q.hp();
            const id = MEALS.find(m => q.has(m))!;
            nextBite = q.T() + EAT_TICKS;
            await q.s.direct({ type: 'useInventoryItem', slot: q.slot(id)!, optionIndex: 1, reason: 'SDK' });
            await q.waitUntil(() => q.hp() > h0, 3);
            if (q.hp() > h0) q.stats.eats++;
        }
    };
    const wear = async (label: string, id: number): Promise<void> => {
        await q.step(`wear ${label}`, () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(id)!, optionIndex: 2, reason: 'SDK' }), () => !q.has(id), 4, 3);
    };
    const inAuntA = (x: number, zz: number): boolean => x >= 2740 && x <= 2746 && zz >= 2792 && zz <= 2798;
    // The aunt calls guards on a human within 5 tiles when both stand inside her garden (2740-2746,2792-2798) or both
    // outside it (mm_monkeys_aunt.rs2:5-30). She patrols (quest_mm.npc [mm_monkeys_aunt]): 2742,2794 (15 ticks),
    // 2743,2792 (30) by the child, then south and round through her house (2733-2737) and back in from the west. So the
    // bot is in the garden only while she is away from it (margin: 2737-2747,2791-2799) and waits at 2746,2800, outside
    // it and more than 5 tiles from her route, while she is there. A tick hook pulls it out when she comes back.
    // She calls only when both stand in the garden or both outside it (mm_monkeys_aunt.rs2:13-17), so a bot in the
    // garden is safe while she is outside it. The forecast (auntTicksToGarden) gives the ticks until she steps in; with
    // no forecast, near = in the garden, walking in (x 2738-2739), or at her last house stop (2737,2794) for 13 ticks or
    // more: she steps in at 2740 18 ticks after she arrives there.
    let auntDoorAt = -1;
    addTick(() => {
        const a = q.npc(/monkey's aunt/i);
        if (a && a.x === 2737 && a.z === 2794) { if (auntDoorAt < 0) auntDoorAt = q.T(); } else auntDoorAt = -1;
    });
    const auntNear = (): boolean => {
        const a = q.npc(/monkey's aunt/i);
        if (!a) return false;
        if (a.x >= 2738 && a.x <= 2746 && a.z >= 2792 && a.z <= 2798) return true;
        return auntDoorAt >= 0 && q.T() - auntDoorAt >= 13;
    };
    const meInA = (): boolean => { const p = q.pos(); return !!p && inAuntA(p.worldX, p.worldZ); };
    const OUTSIDE = { x: 2746, z: 2800 };
    // The aunt's tile and the tick she stepped onto it (-1: not seen arriving), for auntTicksToGarden: her patrol is
    // fixed, so the ticks until she steps into the garden follow from her tile and her time on it.
    let auntAt = '', auntSince = -1;
    addTick(() => {
        const a = q.npc(/monkey's aunt/i);
        const k = a ? `${a.tileX ?? a.x},${a.tileZ ?? a.z}` : '';
        if (k !== auntAt) { auntSince = auntAt && k ? q.T() : -1; auntAt = k; }
    });
    const auntAway = (): number | null => {
        const a = q.npc(/monkey's aunt/i);
        if (!a) return null;
        return auntTicksToGarden({ x: a.tileX ?? a.x, z: a.tileZ ?? a.z }, auntSince < 0 ? undefined : q.T() - auntSince);
    };
    // A bot in the garden leaves when she is due in no more ticks than its run out takes (auntGardenExitTicks); with no
    // forecast (she is off her patrol or out of view), when auntNear.
    const auntDue = (): boolean => {
        const p = q.pos();
        if (!p) return false;
        const away = auntAway();
        return away === null ? auntNear() : away <= auntGardenExitTicks(p.worldX, p.worldZ);
    };
    let auntWatch = false, auntExits = 0;
    addTick(() => {
        if (!auntWatch || !meInA() || !auntDue()) return;
        auntExits++;
        void q.s.direct({ type: 'walkTo', x: OUTSIDE.x, z: OUTSIDE.z, running: true, reason: 'SDK' });
    });
    // Wait until the aunt stays away for `need` ticks: a banana pick or a talk stage starts only when it ends before
    // she is due. The NOTE names the branch: go (no wait), predict (waited on the forecast), near (no forecast: waited
    // while auntNear).
    const auntFits = (need: number): boolean => { const away = auntAway(); return away === null ? !auntNear() : away >= need; };
    const auntWait = async (label: string, need: number): Promise<void> => {
        const t0 = q.T();
        let branch = 'go';
        for (let t = 0; t < 150 && !auntFits(need); t++) {
            branch = auntAway() === null ? 'near' : 'predict';
            await q.waitTicks(1);
        }
        console.log(`NOTE aunt ${label} branch=${branch} need=${need} waited=${q.T() - t0} away=${auntAway()}`);
    };
    // Ticks a bot needs for a garden job of `work` ticks: in from 2746,2800 (3 ticks) unless in the garden, then out
    // from the child's corner (auntGardenExitTicks(2743,2795) = 4).
    const auntNeed = (work: number): number => (meInA() ? 0 : 3) + work + auntGardenExitTicks(2743, 2795);
    const CHILD = { x: 2743, z: 2795 };

    // 110. Back to the landing (Varrock Teleport + Daero/Waydar/Lumdo when >=2 law runes remain, else dungeon exit),
    // second knockout and lock; temple roof -> trapdoor -> fire room -> amulet -> temple escape BFS -> monkey child ->
    // Zooknock greegree.
    if (FROM < 105) {
        want = 'auto';
      if (journal && q.has(ITEM.amuletUnstrung)) {
        // The string needs no fire room.
        await q.step('string amulet', () => q.useOnItem(ITEM.wool, ITEM.amuletUnstrung), () => q.has(ITEM.amulet), 6, 3);
      } else {
       if (place() !== 'fire') {
        if (z() > 6400 && canReturnViaVarrock(q, freeAlKharidToll())) {
            await returnToAtollViaVarrock('zooknock1', 'gate');
        } else if (z() > 6400) {
            want = PFM;
            await dungeonWalk('to dungeon exit', 'outward');
            want = 'auto';
            await locOp('dungeon up', { x: 2763, z: 9103 }, /ladder/i, /climb/i, [], () => z() < 6400, 10);
        }
        // A resume can stand beside the trapdoor. The guards there hold a walk out, so it goes straight down.
        const atTrapdoor = !!journal && place() === 'temple';
        if (!atTrapdoor) {
            // A resume can stand in the village; every other way here ends at the landing.
            if (!journal || place() !== 'village') await knockout('jail2', 100);
            want = 'auto';
            // A resume on the roof is past the ladder.
            const roof = onRoof();
            const templeInPfm = !roof && q.prayerGuardOn() && (q.pos()?.worldX ?? 0) >= 2785 ? q.protectPrayer(PFM) : null;
            try {
                if (!roof) await walkAtoll('to temple ladder', [{ x: 2794, z: 2772, tol: 0 }]);
            } finally {
                templeInPfm?.release();
            }
            // The temple and the fire room: the religious guards (level 167) and the zombie guards hit 10-12 through a late
            // toggle, so Protect from Melee stays on and the bot eats up to 30 first.
            await topUp(30);
            want = PFM;
            if (!roof) await locOp('temple ladder', { x: 2794, z: 2773 }, /ladder/i, /climb/i, [], () => level() === 1, 10);
            await walk('temple roof', [{ x: 2806, z: 2785, tol: 0 }]);
            await locOp('temple drop', { x: 2805, z: 2785 }, /ladder/i, /climb/i, [], () => level() === 0, 10);
        }
        want = PFM;
        if (atTrapdoor) await topUp(30);
        await locOp('trapdoor open', { x: 2807, z: 2785 }, /trapdoor/i, /open/i, [], () => !!q.findLoc(l => l.x === 2807 && l.z === 2785 && /climb/i.test((l.optionsWithIndex ?? []).map((o: any) => o.text).join())), 6);
        await locOp('trapdoor down', { x: 2807, z: 2785 }, /trapdoor/i, /climb/i, [], () => z() > 9152, 10);
       }
        q.milestone('fire room');
        for (let i = 0; i < 4 && q.has(ITEM.encBar); i++) {
            await q.guard('fire');
            // The wall of flame has no ops, so it may not be in nearbyLocs: mm_iban_firewall_straight (4765) at 2809,9191.
            const f = q.findLoc(l => /flame|fire/i.test(l.name) && l.x >= 2809 && l.x <= 2813 && l.z >= 9189 && l.z <= 9193) ?? { id: 4765, x: 2809, z: 9191 };
            if (!f) { await walk('to fire', [{ x: 2809, z: 9195, tol: 1 }]); continue; }
            await q.useOnLoc(ITEM.encBar, f);
            await q.waitUntil(() => q.has(ITEM.amuletUnstrung), 15);
        }
        if (!q.has(ITEM.amuletUnstrung)) await q.fail('fire: no amulet');
        await q.step('string amulet', () => q.useOnItem(ITEM.wool, ITEM.amuletUnstrung), () => q.has(ITEM.amulet), 6, 3);
      }
        q.milestone(105);
    }
    if (FROM < 107 && (place() === 'fire' || place() === 'temple')) {
        want = PFM;
        if (place() === 'fire') await walk('to temple rope', [{ x: 2807, z: 9201, tol: 1 }]);
        // The rope is a bridged level-1 loc (map m43_143) and is not in nearbyLocs, so the op goes by id
        // (mm_climbing_rope_bottom_temple 4881). It lands on a random tile within 2 of the trapdoor (mm_temple.rs2:28),
        // inside the box of the 2x2 trapdoor guards (blockwalk=all, wanderrange 1). The way out is the ladder beside it
        // (2805,2785) to level 1, then the south ladder top (2794,2773) down; a landing with no way to the ladder goes
        // back down the trapdoor and up the rope again for a new tile.
        const ropeUp = async (): Promise<void> => {
            for (let i = 0; i < 5 && z() > 6400; i++) {
                await q.guard('temple rope');
                const r = q.findLoc(l => /rope/i.test(l.name) && Math.abs(l.x - 2808) <= 2 && Math.abs(l.z - 9201) <= 2) ?? { id: 4881, x: 2808, z: 9201 };
                await q.opLoc(r, 1);
                await q.waitUntil(() => z() < 6400, 10);
            }
            if (z() > 6400) await q.fail('temple rope');
        };
        // The first tick between the guards is free: it belongs to the prayer and the first step, not to a meal.
        templeStepping = true;
        await ropeUp();
        const floorOut = (): boolean => level() === 0 && !q.near(2806, 2785, 3);
        // Only the trapdoor guards block a player (templeBlockingGuards): practice seed 9 stepped onto 2803,2788 under a
        // temple guard at 2802,2788 after 600 ticks of escape plans that counted it.
        const templeGuards = () => templeBlockingGuards<any>(q.st()?.nearbyNpcs ?? []);
        const boxAt = q.T();
        const lawLeft = () => canReturnViaVarrock(q, freeAlKharidToll()) ? 'spare' as const : q.cnt(563) > 0 && canReturnTele() ? 'last' as const : 'none' as const;
        // One clock of game ticks for the whole box, the fights and the new landings included.
        const boxLeft = (): number => boxAt + templeBoxTicks(lawLeft()) - q.T();
        const boxed = (): boolean => level() === 0 && z() < 6400 && !floorOut();
        // Boxed in human form: the trapdoor guards fight a player with no greegree and stay beside it (huntmode
        // aa_aggressive_melee, quest_mm.hunt; aa_monkey_guard.rs2 mm_religious_guard_attack), so steps alone do not
        // pass. Kill the guard whose tiles hold the way to the floor or the ladder (130 hitpoints, respawnrate 25,
        // quest_mm.npc), then take the way. With no single guard in the way it gives up after 20 ticks.
        const clearTempleGuard = async (): Promise<void> => {
            let target: any = null, clicked = -99, none = 0;
            while (boxLeft() > 0 && none < 20 && boxed()) {
                await q.guard('temple clear');
                const a = q.pos()!;
                const guards = templeGuards();
                // A way out or the trapdoor is open: the loop below takes it.
                const plan = templeMove({ x: a.worldX, z: a.worldZ }, guards);
                if (plan.kind !== 'wait') break;
                const g = templeGuardToClear<{ x: number; z: number; size: number; npc: any }>({ x: a.worldX, z: a.worldZ }, guards);
                if (process.env.MM_TRACE) console.log(`TC ${q.T()} ${a.worldX},${a.worldZ} plan=${plan.kind} g=${g ? `${g.x},${g.z}` : '-'} hp=${target?.healthPercent ?? '-'} guards=${guards.map((u: any) => `${u.x},${u.z}`).join(' ')}`);
                if (!g) { none++; await q.waitTicks(1); continue; }
                none = 0;
                if (!target || target.index !== g.npc.index || q.T() - clicked >= 8) {
                    if (!target || target.index !== g.npc.index) console.log(`NOTE temple boxed at ${a.worldX},${a.worldZ}: attack guard at ${g.x},${g.z}`);
                    target = g.npc;
                    clicked = q.T();
                    await q.attackNpc(target);
                }
                await q.waitTicks(1);
            }
            console.log(`NOTE temple clear end at ${q.pos()?.worldX},${q.pos()?.worldZ} level=${level()} out=${floorOut()}`);
        };
        const templeStepKey = (u: { x: number; z: number }): number => Math.min(
            u.x - 2802,
            Math.max(Math.abs(u.x - 2806), Math.abs(u.z - 2785)),
            Math.max(Math.abs(u.x - 2808), Math.abs(u.z - 2781)),
        );
        // Down the trapdoor and up the rope: a new random tile, and the guards lose their target.
        const reroll = async (): Promise<void> => {
            const p = q.pos()!, t0 = q.T();
            for (let i = 0; i < 4 && boxed(); i++) {
                await q.guard('temple retry');
                const td = q.findLoc(l => l.x === 2807 && l.z === 2785 && /trapdoor/i.test(l.name));
                if (!td) { await q.waitTicks(1); continue; }
                const ops = (td.optionsWithIndex ?? []).map((o: any) => o.text).join();
                await q.opLoc(td, q.opIndex(td, /climb/i.test(ops) ? /climb/i : /open/i));
                await q.waitUntil(() => z() > 9152, /climb/i.test(ops) ? 10 : 3);
            }
            if (z() > 6400) await ropeUp();
            console.log(`NOTE temple boxed at ${p.worldX},${p.worldZ}: new landing ${q.pos()?.worldX},${q.pos()?.worldZ} in ${q.T() - t0}`);
        };
        const p0 = q.pos()!;
        console.log(`NOTE temple landing ${p0.worldX},${p0.worldZ}`);
        const tried = new Map<string, number>();
        let still = 0, pocketAt = -1, kind = '';
        while (boxed() && boxLeft() > 0) {
            await q.guard('temple out');
            const a = q.pos()!, guards = templeGuards();
            const move = templeMove({ x: a.worldX, z: a.worldZ }, guards);
            if (move.kind !== kind) {
                kind = move.kind;
                console.log(`NOTE temple move=${kind} at ${q.T()} from ${a.worldX},${a.worldZ} via ${move.path.map(w => `${w.x},${w.z}`).join(' ')} guards=${guards.map(g => `${g.x},${g.z}`).join(' ')}`);
            }
            if (move.kind !== 'wait') pocketAt = -1; else if (pocketAt < 0) pocketAt = q.T();
            templeStepping = move.kind !== 'wait';
            if (move.kind === 'ladder') {
                // The op walks to 2806,2785 and climbs from there: 4 delayed ticks.
                await q.opLoc(q.findLoc(l => l.x === 2805 && l.z === 2785 && /ladder/i.test(l.name)) ?? { id: 4772, x: 2805, z: 2785 }, 1);
                await q.waitUntil(() => level() === 1 || !q.near(2805, 2785, 1), 4);
            } else if (move.kind === 'floor') {
                // Two tiles in one run tick when they lie in one line: the guards shift each tick, and a longer walk stops
                // at the first one (practice seed 8).
                const [s1, s2] = move.path;
                const straight = s1 && s2 && s2.x - s1.x === s1.x - a.worldX && s2.z - s1.z === s1.z - a.worldZ;
                const to = move.path.length <= 1 ? move.target : straight ? s2! : s1!;
                await q.s.direct({ type: 'walkTo', x: to.x, z: to.z, running: true, reason: 'SDK' });
            } else if (move.kind === 'trapdoor' && still >= TEMPLE_REROLL_STILL) {
                still = 0;
                await reroll();
                continue;
            } else if (move.kind === 'wait' && q.T() - pocketAt >= TEMPLE_POCKET_TICKS) {
                if (lawLeft() === 'spare') break;
                await clearTempleGuard();
                pocketAt = -1;
                continue;
            } else {
                // No way out yet: a step toward one moves the guards that follow the bot.
                const inGuard = (x: number, zz: number) => guards.some((g: any) => x >= g.x && x < g.x + (g.size ?? 2) && zz >= g.z && zz < g.z + (g.size ?? 2));
                const s = [[-1, 0], [-1, -1], [-1, 1], [0, -1], [0, 1], [1, -1], [1, 1], [1, 0]]
                    .map(([dx, dz]) => ({ x: a.worldX + dx!, z: a.worldZ + dz! }))
                    .filter(u => !(u.x === 2805 && u.z === 2785) && !(u.x === 2807 && u.z === 2785) && !inGuard(u.x, u.z) && pfAtoll.isTileWalkable(0, u.x, u.z)
                        && (tried.get(`${u.x},${u.z}`) ?? -99) < q.T() - 6)
                    // Toward the floor (x 2802), the ladder's tile or the east corridor's top (2808,2781, by 2807,2782 and
                    // 2808,2782), whichever is nearest.
                    .sort((u, v) => templeStepKey(u) - templeStepKey(v))[0];
                if (s) {
                    tried.set(`${s.x},${s.z}`, q.T());
                    templeStepping = true;
                    await q.s.direct({ type: 'walkTo', x: s.x, z: s.z, running: false, reason: 'SDK' });
                }
            }
            await q.waitTicks(1);
            const b = q.pos()!;
            still = b.worldX === a.worldX && b.worldZ === a.worldZ ? still + 1 : 0;
        }
        templeStepping = false;
        console.log(`NOTE temple box ${q.T() - boxAt} ticks at ${q.pos()?.worldX},${q.pos()?.worldZ} level=${level()} out=${floorOut()}`);
        if (level() === 1) await roofWay();
        // Boxed with no way out: the Varrock Teleport and back, on the last law too when the clock has run out.
        if (boxed() && lawLeft() !== 'none') {
            console.log(`NOTE temple boxed at ${q.pos()?.worldX},${q.pos()?.worldZ}: Varrock Teleport and back`);
            await returnToAtollViaVarrock('box', 'gate');
            await knockout('jail3', 107);
            want = 'auto';
        }
        if (!floorOut() && !(level() === 0 && z() < 2780)) await q.fail('temple out');
        // The steps can end at the top of the east corridor (x 2808-2809, z 2778-2782), which runs south out of the
        // temple. The walker's way west from there goes back through the guards' room, and a 2x2 guard on its first
        // tile held the bot for 900 ticks (hosted run 47608860721 seed 8). The corridor's south end has a way round.
        const pe = q.pos();
        if (pe && level() === 0 && pe.worldX >= 2808 && pe.worldX <= 2809 && pe.worldZ >= 2778 && pe.worldZ <= 2782) {
            await walkStop('temple east corridor', [{ x: 2808, z: 2777, tol: 0 }], inCell);
        }
        want = 'auto';
        await wear('amulet', ITEM.amulet);
        q.milestone(107);
    }
    // Without the amulet on, the child speaks no word that the player understands (mm_monkey_child.rs2:8-10).
    // Nor does an elder guard or Awowogei answer in words (mm_elder_guard.rs2:16-18).
    if (FROM < 120 && q.has(ITEM.amulet)) await wear('amulet', ITEM.amulet);
    if (FROM < 110 && !q.has(ITEM.talisman) && !journal?.talismanGiven) {
        // The walks through the village plan on the ground. A resume on the roof found no way down and lost its food there.
        if (onRoof()) { want = PFM; await roofWay(); }
        want = 'auto';
        await enterVillage('jail child', 107);
        const toOutside = async (): Promise<void> => {
            if (inCell()) await knockout('jail child');
            const p = q.pos();
            if (p && level() === 0 && p.worldX >= 2788 && p.worldZ >= 2772) {
                if (p.worldX >= 2800 && p.worldX <= 2802 && p.worldZ >= 2784 && p.worldZ <= 2788) {
                    const templeOutPfm = q.prayerGuardOn() ? q.protectPrayer(PFM) : null;
                    try {
                        const gs = templeBlockingGuards<any>(q.st()?.nearbyNpcs ?? []);
                        const hit = (x: number, zz: number) => gs.some(g => x >= g.x && x < g.x + g.size && zz >= g.z && zz < g.z + g.size);
                        const northClear = [2786, 2787, 2788].every(z => p.worldZ >= z || !hit(2801, z));
                        const north = [{ x: 2801, z: 2788, tol: 0 }, { x: 2797, z: 2789, tol: 1 }];
                        const way = northClear ? north : [{ x: 2801, z: 2783, tol: 0 }, { x: 2797, z: 2783, tol: 1 }];
                        const stalled = templeEdgeStall();
                        await walkStop('temple edge out', way, () => inCell() || (q.pos()?.worldX ?? 9999) <= 2798 || stalled(q.pos(), q.T()));
                        // The yard walk below approaches from the south. If that side
                        // stalled first, try the north edge once before the yard.
                        if (!northClear && !inCell() && stalled(q.pos(), q.T())) {
                            const stopNorth = templeEdgeStall();
                            await walkStop('temple alternate edge', north,
                                () => inCell() || (q.pos()?.worldX ?? 9999) <= 2798 || stopNorth(q.pos(), q.T()));
                        }
                    } finally {
                        templeOutPfm?.release();
                    }
                }
            }
            if (!inCell() && !greegree() && level() === 0 && (q.pos()?.worldX ?? 0) > GARDEN_BEND.x) {
                // Let the existing tick eater build the reserve during the temple exit.
                // No second food sender and no assumption that an accepted click healed.
                gardenReserve = gardenEntryHp(q.s.sdk.getSkill('Hitpoints')?.baseLevel ?? 99);
                const previous = want;
                let cover: { release(): void } | undefined;
                try {
                    if ((q.pos()?.worldX ?? 0) >= 2788) {
                        await walkStop('temple yard out', [{ x: 2786, z: 2788, tol: 1 }], () => inCell() || (q.pos()?.worldX ?? 9999) <= 2787);
                    }
                    if (!inCell()) {
                        // A Monkey Guard that followed the bot out of the yard hits in melee (max 28). With Protect from
                        // Missiles on it held the bot at 2787,2788 for 40 ticks: each meal's delay refused the flee walk,
                        // and the next hit came before HP reached the reserve (hosted chain 50319151459 seed 9, 9 sharks,
                        // hp-floor stop). While one targets the bot, the wait and the walk hold Protect from Melee
                        // (gardenWalkPrayer); Missiles go on for the archers when the guard is off.
                        const selfSlot = (q.s.client as any)?.selfSlot;
                        const guardOnMe = () => (q.st()?.nearbyNpcs ?? []).some((n: any) => gardenGuardThreat(n, selfSlot, q.pos()));
                        let held = -1;
                        const hold = (prayer: number) => {
                            if (held === prayer) return;
                            cover?.release();
                            want = prayer;
                            // The crossing needs confirmed protection while eating. A flick
                            // between a bite and the first step can expose a guard hit.
                            cover = q.prayerGuardOn() ? protectSessionPrayer(q.s.sdk, prayer, 'steady') : undefined;
                            held = prayer;
                        };
                        const need = () => gardenCrossingHp(gardenReserve, meals());
                        const healed = () => q.hp() >= need() && pts() > 0;
                        for (let t = 0; t < 40 && !inCell() && !healed() && pts() > 0 && (q.hp() >= need() || meals()); t++) {
                            hold(gardenWalkPrayer(guardOnMe()));
                            await q.waitTicks(1);
                        }
                        hold(gardenWalkPrayer(guardOnMe()));
                        const ready = () => {
                            hold(gardenWalkPrayer(guardOnMe()));
                            return gardenCrossingReady(q.hp(), need(), pts(), prayOn(held));
                        };
                        if (!ready()) await q.waitUntil(() => inCell() || ready() || pts() <= 0 || (q.hp() < need() && !meals()), 12);
                        if (!inCell() && !ready()) await q.fail(`garden approach unprotected hp=${q.hp()}/${need()} prayer=${pts()}`);
                        if (!inCell()) await walkStop('temple archers out', [GARDEN_BEND], () => { hold(gardenWalkPrayer(guardOnMe())); return inCell(); });
                        if (!inCell() && !q.near(GARDEN_BEND.x, GARDEN_BEND.z, 0)) await q.fail('garden north bend not reached');
                    }
                } finally {
                    cover?.release();
                    want = previous;
                    gardenReserve = 0;
                }
            }
            if (!q.near(OUTSIDE.x, OUTSIDE.z, 1) && !meInA()) await walkAtoll('to garden', [{ x: 2749, z: 2800, tol: 1 }, { x: OUTSIDE.x, z: OUTSIDE.z, tol: 0 }]);
        };
        // mm_monkey_child.rs2:12-58,111-180: burst each sub-stage on its first attempt, falling back to converse1 if the aunt interrupts.
        const childPlanUsed = new Set<number>();
        // The pages of the child's next talk stage (mm_monkey_child.rs2:1-58, the plans below), at 2 ticks a page for
        // auntWait: the toy (6 and the talisman box), the bananas (3 and the give), then stages 0-3 of the first talk.
        const childPages = (label: string): number => {
            if (label === 'child toy') return 7;
            if (q.cnt(ITEM.banana) >= 5 && q.sawText(/ok uncle!|did you get any bananas/i)) return 5;
            if (!q.sawText(/you look strange to me|i'm not a stranger/i)) return 4;
            if (!q.sawText(/then what are you|you do look like my uncle/i)) return 7;
            if (!q.sawText(/told me to pick loads|ok uncle!/i)) return 12;
            return 4;
        };
        // The childPlanUsed key of the child's next talk stage, as childTalk picks its plan; null when no plan is left.
        const childStage = (label: string): number | null => {
            if (label === 'child toy') return 4;
            if (q.cnt(ITEM.banana) >= 5 && q.sawText(/ok uncle!|did you get any bananas/i)) return 3;
            if (!q.sawText(/you look strange to me|i'm not a stranger/i)) return 0;
            if (!q.sawText(/then what are you|you do look like my uncle/i)) return 1;
            if (!q.sawText(/told me to pick loads|ok uncle!/i)) return 2;
            return q.cnt(ITEM.banana) >= 5 ? 3 : null;
        };
        const childWork = (label: string): number => {
            const stage = childStage(label);
            return childTalkTicks(childPages(label), stage !== null && !childPlanUsed.has(stage));
        };
        const childTalk = async (label: string, pats: RegExp[], ok: () => boolean, tries: number): Promise<void> => {
            for (let i = 0; i < tries && !ok(); i++) {
                await q.guard(label);
                await toOutside();
                // The server puts a talisman that finds a full pack on the ground, and the child then cries for a lost one.
                await q.overflow.makeRoom(label);
                await auntWait(label, auntNeed(childWork(label)));
                const child = q.npc(/^monkey child$/i);
                // Line 160 sets %mm_monkey_child before "Ok Uncle!"; opnpcu skips greeting pages (3 'R' -> inv_del + 100t timer).
                if (label === 'child' && !eatBananas && q.cnt(ITEM.banana) >= 5 && (!childPlanUsed.has(3) || i % 2 === 0) && q.sawText(/ok uncle!|did you get any bananas/i) && child && !q.dialogOpen()) {
                    await q.useOnNpc(ITEM.banana, child);
                    await q.waitUntil(() => q.dialogOpen() || ok(), 10);
                    if (ok()) break;
                    if (!childPlanUsed.has(3) && q.dialogOpen()) {
                        childPlanUsed.add(3);
                        await q.converse([], ok, 0, true, R(3));
                        if (ok()) break;
                    }
                    let shut = 0;
                    await converse1(pats, () => { shut = q.dialogOpen() ? 0 : shut + 1; return ok() || shut >= 2; }, 40);
                    if (ok()) break;
                    await toOutside();
                    await auntWait(label, auntNeed(childWork(label)));
                }
                let stagePlan: readonly PlanToken[] | null = null;
                let stepOk: () => boolean = ok;
                if (label === 'child toy') {
                    // mm_monkey_child.rs2:45-55: 6 'R' -> inv_add(talisman); skip L55 objbox.
                    if (!childPlanUsed.has(4)) { childPlanUsed.add(4); stagePlan = R(6); }
                } else if (label === 'child') {
                    if (!q.sawText(/you look strange to me|i'm not a stranger/i)) {
                        if (!childPlanUsed.has(0)) {
                            childPlanUsed.add(0);
                            stagePlan = R(4);
                            stepOk = () => ok() || (q.sawText(/you look strange to me/i) && !q.dialogOpen());
                        }
                    } else if (!q.sawText(/then what are you|you do look like my uncle/i)) {
                        if (!childPlanUsed.has(1)) {
                            childPlanUsed.add(1);
                            stagePlan = ['R', 'R', 'R', 'R', 2485, 'R', 'R'];
                            stepOk = () => ok() || (q.sawText(/you do look like my uncle/i) && !q.dialogOpen());
                        }
                    } else if (!q.sawText(/told me to pick loads|ok uncle!/i)) {
                        if (!childPlanUsed.has(2)) {
                            childPlanUsed.add(2);
                            stagePlan = ['R', 'R', 'R', 'R', 'R', 2462, 'R', 'R', 'R', 'R', 'R', 'R'];
                            stepOk = () => ok() || (q.sawText(/ok uncle!/i) && !q.dialogOpen());
                        }
                    } else if (!childPlanUsed.has(3) && q.cnt(ITEM.banana) >= 5) {
                        childPlanUsed.add(3);
                        stagePlan = R(4);
                    }
                }
                await talk1(label, /^monkey child$/i, pats, stepOk, 60, CHILD, 1, false, 2, { plan: stagePlan });
            }
            if (!ok()) await q.fail(`${label}: not done`);
        };
        auntWatch = true;
        // Five bananas from the garden's banana trees (2x2, one banana per pick, banana_tree.rs2:1-12), picked while the
        // aunt is away; the child takes them when the pack holds more than 4 (mm_monkey_child.rs2:186).
        const bad = new Set<string>();
        const pickableBananaTree = () => {
            const cur = q.pos() ?? OUTSIDE;
            return q.locs()
                .filter(l => (l.id >= 4749 && l.id <= 4753 || /banana tree/i.test(l.name)) && l.x >= 2740 && l.x <= 2747 && l.z >= 2791 && l.z <= 2798 && !bad.has(`${l.x},${l.z}`) && (l.optionsWithIndex ?? []).length > 0)
                .sort((a: any, b: any) => Math.max(Math.abs(a.x - cur.worldX), Math.abs(a.z - cur.worldZ)) - Math.max(Math.abs(b.x - cur.worldX), Math.abs(b.z - cur.worldZ)))[0];
        };
        for (let i = 0; !leg.toyReady && i < 20 && q.cnt(ITEM.banana) < 5; i++) {
            await q.guard('bananas');
            await toOutside();
            // The food trip after a death can fill the pack with meals.
            await q.overflow.makeRoom('bananas', 5 - q.cnt(ITEM.banana));
            await auntWait('banana', auntNeed(5));
            const t = pickableBananaTree();
            if (!t) { await q.waitTicks(1); continue; }
            const n0 = q.cnt(ITEM.banana);
            await q.opLoc(t, 1);
            await q.waitUntil(() => q.cnt(ITEM.banana) > n0, 5);
            if (q.cnt(ITEM.banana) === n0) bad.add(`${t.x},${t.z}`);
        }
        if (!leg.toyReady) {
            if (q.cnt(ITEM.banana) < 5) await q.fail(`bananas: ${q.cnt(ITEM.banana)}`);
            void relogReady();
            // The child who lent the talisman before cries for a lost one, and lends a new one after the same time.
            const cries = () => q.msgCount(/monkey child begins to cry/i) > 0;
            await childTalk('child', [/monkey's uncle/i, /how many bananas/i, ...MM_CHILD_LENDS], () => !q.has(ITEM.banana) || q.has(ITEM.talisman) || cries(), 10);
        }
        // A stopped run can have given the bananas: the child then hands the toy over at the first talk.
        const toyHeld = q.has(ITEM.talisman);
        const gaveAt = leg.toyReady || toyHeld ? -100 : q.T();
        eatBananas = true;
        if (!leg.toyReady) console.log(`NOTE bananas given at ${gaveAt}`);
        // The child gives the talisman when gettimer(mm_give_child_toy) < 1 (mm_monkey_child.rs2:46). A logout drops the
        // player's timers and gettimer reads a missing one as -1, so a relog here takes the place of the 100 ticks. The
        // login lands while the aunt is out of the garden.
        if (!leg.toyReady && !toyHeld && await relogReady()) {
            const clock = newClock(), aunt = q.npc(/monkey's aunt/i);
            if (clock) {
                const at = aunt && { x: aunt.tileX ?? aunt.x, z: aunt.tileZ ?? aunt.z }, stood = auntSince < 0 ? undefined : q.T() - auntSince;
                const need = childTalkTicks(7, true) + auntGardenExitTicks(CHILD.x, CHILD.z) + AUNT_LOGIN_SPARE;
                await relogTo('child toy', clock, () => at ? auntLoginWait(at, stood, clock.elapsed(), clock.dialTicks, need) : 0, { from: 107, toyReady: true });
            }
        }
        // The toy's 100-tick timer: the bot picks the garden's other bananas while the aunt is away (each tree holds 5,
        // banana_tree.rs2; 2 HP each, eaten on the walks below).
        if (!leg.toyReady) await toOutside();
        let picked = 0;
        for (let i = 0; i < 200 && q.T() - gaveAt < 95; i++) {
            await q.guard('extra bananas');
            const free = 28 - (q.inv()?.length ?? 0);
            if (free <= 3 || !auntFits(auntNeed(5))) { if (!meInA() && !q.near(OUTSIDE.x, OUTSIDE.z, 1)) await toOutside(); await q.waitTicks(1); continue; }
            const t = pickableBananaTree();
            if (!t) { await q.waitTicks(1); continue; }
            const n0 = q.cnt(ITEM.banana);
            await q.opLoc(t, 1);
            await q.waitUntil(() => q.cnt(ITEM.banana) > n0 || auntDue(), 5);
            if (q.cnt(ITEM.banana) > n0) picked++; else if (!auntDue()) bad.add(`${t.x},${t.z}`);
        }
        console.log(`NOTE extra bananas ${picked}`);
        await q.waitUntil(() => q.T() - gaveAt >= 100, 110);
        await childTalk('child toy', [...MM_CHILD_LENDS], () => q.has(ITEM.talisman), 6);
        auntWatch = false;
        console.log(`NOTE child done auntExits=${auntExits}`);
        q.milestone('talisman');
        if (STOP <= 108) await q.end(true, 'stopped at talisman');
    }
    if (FROM < 110) {
        if (canReturnViaVarrock(q, freeAlKharidToll()) && restockTripFits(meals(), 28 - (q.inv()?.length ?? 28) - MEAL_SPARE_SLOTS)) {
            await returnToAtollViaVarrock('zooknock2 restock', 'tunnel');
        }
        await toDungeon('zooknock2');
        await topUp(26);   // an eat inside the cutscene closes its page
        want = PFM;
        await setPfm(true);
        await clearPests('zooknock2', 2);
        // The chapter 3 cutscene runs in region 0_41_71 (2624-2687, 4544-4607) and returns the player to the coord
        // saved at its start (%mm_cutscene_coord).
        const inCut3 = (): boolean => { const p = q.pos(); return !!p && p.worldX >= 2624 && p.worldX < 2688 && p.worldZ >= 4544 && p.worldZ < 4608; };
        let sawCut3 = false;
        const offCut3 = addTick(() => { if (inCut3()) sawCut3 = true; });
        try {
            // mm_zooknock.rs2:131-136,216-228: 3 'R' -> if_close + p_delay(4) -> inv_add(greegree) + queue(mm_ch3_cutscene),
            // then 4 'R' to close L225-228 so the queued Ch3 cutscene starts immediately.
            await giveZooknock('bones', ITEM.bones, () => true);   // a stop between the two spells can leave them in the pack
            await giveZooknock('talisman', ITEM.talisman, () => inCut3() || sawCut3, [R(3), R(4)], 10);
            // A hit closes his talisman pages before the spell; asking about the talisman runs the same check again
            // (mm_zooknock.rs2:282-284, both parts are already his). stopOpen=true prevents burst past :285's choice.
            for (let i = 0; i < 4 && !q.has(ITEM.greegree) && !inCut3() && !sawCut3; i++) {
                want = PFM;
                await setPfm(true);
                await clearPests('zooknock greegree', 2);
                await q.talk('zooknock greegree', /^zooknock$/i, [/need for the monkey talisman/i], () => q.has(ITEM.greegree) || inCut3() || sawCut3, ZOOKNOCK, 80, true);
            }
            if (!q.has(ITEM.greegree)) await q.fail('chapter 3: no greegree');
            // Verify Protect from Melee is active before closing Zooknock's :285 choice so the queued cutscene is combat-safe.
            want = PFM;
            await setPfm(true);
            if (!inCut3() && !sawCut3) {
                let shut3 = 0;
                await converse1([/be back later/i], () => { shut3 = q.dialogOpen() ? 0 : shut3 + 1; return inCut3() || sawCut3 || shut3 >= 6; }, 60);
                await q.waitUntil(() => inCut3() || sawCut3, 30);
            }
            if (inCut3()) await cutscene(inCut3, [19]);
            if (!q.has(ITEM.greegree) || inCut3()) await q.fail('chapter 3');
        } finally {
            offCut3();
        }
        await ms(110);
    }
    // ---- Chapter 3: a monkey. The Karamjan greegree works only in the greegree zones (the atoll, its dungeons, the
    // Ardougne zoo; quest_mm.rs2:1102-1108) and drops back into the pack outside them (mm_greegree.rs2:12-40); a monkey
    // is ignored by the archers and the guards (mm_archer.rs2:24, aa_monkey_guard.rs2:27). It takes the weapon slot.
    const wearGreegree = async (label: string): Promise<void> => {
        for (let i = 0; i < 12 && !greegree(); i++) {
            await q.guard(label);
            const s = q.slot(ITEM.greegree);
            if (s === undefined) await q.fail(`${label}: no greegree`);
            await q.s.direct({ type: 'useInventoryItem', slot: s!, optionIndex: 2, reason: 'SDK' });
            // "You cannot use this whilst in combat" for 10 ticks after a hit (mm_greegree.rs2:6-9).
            await q.waitUntil(() => greegree(), 3);
        }
        if (!greegree()) await q.fail(`${label}: greegree not worn`);
    };
    const unwearGreegree = async (): Promise<void> => {
        await q.step('greegree off', () => q.s.direct({ type: 'useEquipmentItem', slot: 3, optionIndex: 1, reason: 'SDK' } as any), () => !greegree(), 4, 3);
    };
    // The west gate (2719-2721,2766) opens only for a monkey (quest_mm.rs2:1110-1146): Kruk's line, then a forcemove
    // 3 tiles north.
    const throughGate = async (label: string): Promise<void> => {
        await walk(`${label} to gate`, [{ x: 2720, z: 2763, tol: 1 }]);
        await locOp(`${label} gate`, { x: 2719, z: 2766 }, /bamboo gate/i, /open/i, [], () => z() >= 2768 && !q.dialogOpen(), 20, 6, false, false, ['R']);
    };
    // The village to the landing by the one-way bridge (quest_mm.rs2:1022-1043).
    const toLanding = async (label: string, freed?: () => Promise<void>): Promise<void> => {
        for (let k = 0; k < 8 && z() < 6400 && z() > 2727; k++) {
            try {
                if (inCell()) { rejails++; await knockout(`${label} jail`); await freed?.(); }
                if (level() !== 2) {
                    if (freed && q.has(ITEM.greegree) && !greegree()) await freed();
                    if (greegree()) {
                        await walkAtoll(`${label} to bridge ladder`, [{ x: 2803, z: 2735, tol: 1 }], undefined, freed);
                    } else {
                        const p = q.pos() ?? { worldX: 2764, worldZ: 2763 };
                        const pts = bridgeStagingWaypoints({ x: p.worldX, z: p.worldZ });
                        if (pts.length > 0) {
                            await walkAtoll(`${label} to bridge staging`, pts, undefined, freed);
                            if (freed && q.has(ITEM.greegree) && !greegree()) await freed();
                        }
                        if (!greegree()) {
                            await walkStop(`${label} to bridge ladder`, [{ x: 2803, z: 2735, tol: 0 }], inCell);
                            if (inCell()) throw new Jailed(`${label} to bridge ladder`);
                        } else {
                            await walkAtoll(`${label} to bridge ladder`, [{ x: 2803, z: 2735, tol: 1 }], undefined, freed);
                        }
                    }
                    await locOp(`${label} bridge ladder`, { x: 2803, z: 2734 }, /ladder/i, /climb/i, [], () => level() === 2, 10);
                }
                await walkStop(`${label} bridge`, [{ x: 2803, z: 2728, tol: 0 }], inCell);
                if (inCell()) throw new Jailed(`${label} bridge`);
                if (greegree()) await unwearGreegree();   // "You do not want to do that as a monkey" (quest_mm.rs2:1036-1040)
                await locOp(`${label} jump`, { x: 2803, z: 2727 }, /end of bridge/i, /jump/i, [], () => level() === 0 && z() <= 2725, 10);
            } catch (e) {
                if (!(e instanceof Jailed)) throw e;
            }
        }
        if (z() > 2727 && z() < 6400) await q.fail(`${label}: bridge`);
    };
    const ELDER = { x: 2801, z: 2757 };
    // mm_elder_guard_2 (2801,2757) talks; mm_elder_guard_1 (2798,2760) only growls. Both are "Elder Guard".
    const elder2 = (): any => (q.st()?.nearbyNpcs ?? []).filter((n: any) => /^elder guard$/i.test(n.name))
        .sort((a: any, b: any) => (Math.abs(a.x - ELDER.x) + Math.abs(a.z - ELDER.z)) - (Math.abs(b.x - ELDER.x) + Math.abs(b.z - ELDER.z)))[0];
    // Awowogei's hall: 2800-2804,2759-2765; its door (2802,2759) opens south onto the elder guards.
    const inThrone = (): boolean => { const p = q.pos(); return !!p && mmInHall({ x: p.worldX, z: p.worldZ }); };
    const throne = async (label: string, ok: () => boolean, stopOpen = false): Promise<void> => {
        await locOp(label, { x: 2802, z: 2765 }, /awowogei/i, /talk/i, [], ok, 80, 4, false, stopOpen);
    };
    const leaveThrone = async (): Promise<void> => {
        if (!inThrone()) return;
        await q.dash('to hall door', 2802, 2759, 0, 10);
        await talk1('elder leave', elder2, [/leave now/i], () => !inThrone() && !q.dialogOpen(), 20, undefined, 3, true, 6, { postWait: 8 });
    };
    // The minder's cage zones (mm_monkey_minder.rs2:7). He drops the bot on any walkable tile within 5 of him, and 2606,3275 is outside them.
    const inCage = (): boolean => { const p = q.pos(); return !!p && inMonkeyCage({ x: p.worldX, z: p.worldZ }); };

    const ARDOUGNE_TO_GATE = [{ x: 2571, z: 3322, tol: 2 }, { x: 2559, z: 3337, tol: 2 }, { x: 2512, z: 3340, tol: 2 }, { x: 2482, z: 3358, tol: 2 }, { x: 2463, z: 3369, tol: 2 }, { x: 2461, z: 3381, tol: 1 }];
    const GATE_TO_TREE = [{ x: 2460, z: 3410, tol: 2 }, { x: 2460, z: 3443, tol: 2 }, { x: 2458, z: 3463, tol: 2 }, { x: 2465, z: 3489, tol: 2 }];
    // The stronghold's south gate (gnome_areagate 190 at 2459,3383, gnome_gate.rs2) is not a door in the SDK
    // collision, so the walk goes to it, through it by op, then north to the Grand Tree.
    const throughStrongholdGate = async (label: string, pts: { x: number; z: number; tol?: number }[]): Promise<void> => {
        await walk(label, pts);
        zooBites = 0;
        // Femi asks for help with her boxes at the gate the first time (femi.rs2:75-90): "Sorry, I'm a bit busy."
        for (let i = 0; i < 8 && z() < 3385; i++) {
            await q.guard('stronghold gate');
            if (q.dialogOpen()) { await converse1([/bit busy/i], () => !q.dialogOpen(), 20); continue; }
            await q.opLoc(q.findLoc(l => /gate/i.test(l.name) && near3(l, { x: 2460, z: 3383 }, 2)) ?? { id: 190, x: 2459, z: 3383 }, 1);
            await q.waitUntil(() => z() >= 3385 || q.dialogOpen(), 8);
        }
        if (z() < 3385) await q.fail('stronghold gate');
    };

    // The landing or Crash Island to the Gnome Stronghold.
    const lumdoHome = async (): Promise<void> => {
        if (place() === 'landing' || place() === 'crash') await withCrashIslandCover(async () => {
            if (place() === 'landing') await talk1('lumdo out', /^lumdo$/i, [], () => (q.pos()?.worldX ?? 0) > 2880, 20, { x: 2803, z: 2707 }, 4, true, 6, { postWait: 8 });
            await returnWithWaydar();
        });
    };

    // Tutab's shop after the quest (mm_shopkeepers.rs2 [opnpc3,mm_tutab]: any quest stage, a worn greegree). Daero takes a
    // trained player straight to the hangar (mm_daero.rs2:9-19), and Camelot Teleport leaves the atoll.
    if (opts.shop) {
        if (offAtoll()) {
            if (place() === 'mainland') {
                if (away({ x: 2571, z: 3322 }) <= 90) await throughStrongholdGate('ardougne to gate', ARDOUGNE_TO_GATE);
                else await toStronghold('shop');
            }
            if (place() === 'stronghold' && level() === 0 && z() < 3440) await walk('gate to tree', GATE_TO_TREE);
            await hangarToAtoll();
        }
        q.milestone('shop landing');
        if (inCell() && !greegree()) await knockout('shop jail', 115);
        if (!greegree()) await wearGreegree('shop greegree');
        if (q.has(ITEM.amulet)) await wear('amulet', ITEM.amulet);
        // A meal goes down during the walk to the shop: the account comes from the knights at 55 to 61 Hitpoints.
        gardenReserve = 81;
        if (place() !== 'village') await throughGate('shop gate');
        if (opts.temple) {
            await walk('to the temple', [{ x: 2804, z: 2770, tol: 2 }, { x: STATUE.x, z: STATUE.z - 1, tol: 1 }]);
            await prayAtStatue(undefined, true);
            await q.end(greegree(), `ATOLL_TEMPLE ${JSON.stringify({ points: pts(), ticks: q.T() })}`);
            return null;
        }
        const lines = leg.shop?.lines ?? opts.shop, before = leg.shop?.coins ?? q.cnt(995), bought = [...leg.shop?.bought ?? []];
        const buyFrom = async (seller: string, at: { x: number; z: number; tol: number }, lines: readonly { id: number; count: number }[], purse = () => q.cnt(995)) => {
            if (!lines.length) return;
            await walk(`to ${seller}`, [at]);
            gardenReserve = 0;
            for (let i = 0; i < 3 && !q.st()?.shop?.isOpen; i++) await q.s.bot.openShop(new RegExp(`^${seller}$`, 'i'));
            if (!q.st()?.shop?.isOpen) await q.fail(`${seller}: no shop`);
            try {
                for (const { id, count } of lines) {
                    const shelf = q.st()?.shop?.shopItems?.find((item: { id: number }) => item.id === id);
                    const had = q.cnt(id), amount = shelf ? tutabAffordable(id, count, shelf.count, shelf.buyPrice, purse()) : 0;
                    console.log(`TUTAB_SHELF ${JSON.stringify({ id, shelf: shelf?.count ?? 0, price: shelf?.buyPrice ?? 0, want: count, buy: amount, coins: q.cnt(995) })}`);
                    for (let i = 0; amount > 0 && i < 2 && q.cnt(id) < had + amount; i++) {
                        await q.s.bot.buyFromShop(shelf!, had + amount - q.cnt(id));
                        await q.waitUntil(() => q.cnt(id) >= had + amount, 8);
                    }
                    bought.push({ id, count, got: q.cnt(id) - had });
                }
            } finally { await q.s.bot.closeShop(); }
        };
        await buyFrom('Tutab', { x: 2757, z: 2770, tol: 3 }, lines.filter(l => l.id !== DRAGON_SCIMITAR), () => coinsBeforeDaga(q.cnt(995), lines));
        const blade = lines.filter(l => l.id === DRAGON_SCIMITAR), waits = leg.shop?.waits ?? 0;
        const most = Number(process.env.SCIMITAR_WAITS ?? SCIMITAR_RESTOCK_WAITS);
        await buyFrom('Daga', { x: 2759, z: 2774, tol: 2 }, blade);
        // The monkey guards leave a worn greegree alone, and a login keeps the form (equip.rs2 update_all): the wait is safe here.
        for (let look = 0; blade[0] && waitsForScimitar(blade[0], bought.at(-1)!.got, waits, most, q.cnt(995)) && greegree(); look++) {
            const open = await relogAllowed(q.s), clock = open ? newClock() : null;
            if (clock) await relogTo('scimitar restock', clock, () => scimitarWaitTicks(waits),
                { from: 170, shop: { lines: blade, bought: bought.slice(0, -1), coins: before, waits: waits + 1 } });
            if (look >= SCIMITAR_ONLINE_LOOKS) break;
            // A closed release gate opens again within minutes, and the shelf fills while the account stands here.
            console.log(`SCIMITAR_ONLINE_WAIT ${JSON.stringify({ look, open, at: q.T() })}`);
            const looked = declarePlannedWait(q.s, 'scimitar restock', SCIMITAR_ONLINE_TICKS);
            await q.waitTicks(SCIMITAR_ONLINE_TICKS);
            looked('look');
            bought.pop();
            await buyFrom('Daga', { x: 2759, z: 2774, tol: 2 }, blade);
        }
        console.log(`TUTAB_RUNES ${JSON.stringify({ bought, spent: before - q.cnt(995), ticks: q.T() })}`);
        q.milestone('shop bought');
        if (q.cnt(563) > 0 && q.cnt(556) >= 5) {
            // The greegree hides the spellbook. An archer shoots each time that it comes off here, up to 28, and the knights leave the
            // account 55 to 61 Hitpoints: Protect from Missiles goes on in the same tick.
            // The hold keeps these two buttons out of the guard's count: without it they end its protection for the rows after this one.
            const shield = pts() > 0 && (q.s.sdk.getSkill('Prayer')?.baseLevel ?? 1) >= 40, hold = q.holdPrayer();
            try {
                if (shield && !prayOn(PFMISS)) void q.s.direct({ type: 'togglePrayer', prayerIndex: PFMISS, reason: 'SDK' });
                if (shield) want = PFMISS;
                await unwearGreegree();
                await q.teleport('camelot tele', 'magic:camelot_teleport', 2757, 3478, { noWalkFallback: true });
            } finally {
                want = null;
                if (shield && prayOn(PFMISS)) void q.s.direct({ type: 'togglePrayer', prayerIndex: PFMISS, reason: 'SDK' });
                hold.release();
            }
        }
        if (!offAtoll()) {
            // No teleport: the way back is the bridge, Lumdo and Waydar.
            if (inCell() && !greegree()) await knockout('shop way out', 115);
            if (!greegree() && place() !== 'landing') await wearGreegree('shop way out greegree');
            await toLanding('shop');
            await lumdoHome();
        }
        await q.end(offAtoll(), `TUTAB ${JSON.stringify(bought)}`);
        return null;
    }

    // 115. As a monkey: return via Varrock Teleport + Daero/Waydar/Lumdo before wearing greegree when >=2 laws remain
    // (else dungeon exit), then west gate, Garkor, Elder guard, Kruk over the watchtower bridge, and Awowogei.
    if (FROM < 115) {
        if (inCell() && !greegree()) await knockout('jail monkey', 110);
        if (z() > 6400 && !greegree() && canReturnViaVarrock(q, freeAlKharidToll())) {
            await returnToAtollViaVarrock('zooknock2', 'demon');
            want = 'auto';
            await wearGreegree('greegree');
            q.milestone('monkey');
        } else {
            want = 'auto';
            await wearGreegree('greegree');
            q.milestone('monkey');
            if (z() > 6400) {
                want = PFM;   // the zombies attack a monkey too (practice: death on this pass with the prayer off)
                await dungeonWalk('to dungeon exit 2', 'outward');
                want = 'auto';
                await locOp('dungeon up 2', { x: 2763, z: 9103 }, /ladder/i, /climb/i, [], () => z() < 6400, 10);
            }
        }
      if (!inThrone()) {
        if (place() !== 'village') await throughGate('gate1');
        await walk('to garkor m', [{ x: 2804, z: 2770, tol: 1 }, { x: 2806, z: 2764, tol: 1 }]);
        await talk1('garkor monkey', /^garkor$/i, [], () => q.sawText(/must win his trust/i) && !q.dialogOpen(), 60, { x: 2805, z: 2762 });
        await walk('to elder', [{ x: 2802, z: 2755, tol: 1 }]);
        // Kruk has spoken in an earlier session: the elder guard lets the player in at once (mm_elder_guard.rs2:30-41).
        await talk1('elder kruk', elder2, [/speak with awowogei again/i], () => (q.sawText(/name of kruk/i) || inThrone()) && !q.dialogOpen(), 30, ELDER);
       if (!inThrone()) {
        await walk('to west tower', [{ x: 2714, z: 2766, tol: 0 }]);
        await locOp('west tower up', { x: 2713, z: 2766 }, /ladder/i, /climb/i, [], () => level() === 2, 10);
        // Kruk walks the closed yard east of the gate (2726-2732,2760-2769, level 0): over the bridge (level 2) and
        // down the east tower (2729,2766, quest_mm.rs2:824-829).
        await walk('tower bridge', [{ x: 2728, z: 2766, tol: 0 }]);
        await locOp('east tower down', { x: 2729, z: 2766 }, /ladder/i, /climb/i, [], () => level() === 0, 10);
        const krukMsg0 = q.msgCount(/kruk escorts you/i);
        await talk1('kruk', /^kruk$/i, [], () => inThrone() && q.msgCount(/kruk escorts you/i) > krukMsg0, 40, { x: 2728, z: 2765 }, 4, true, 6, { postWait: 12 });
        await q.waitTicks(5);   // mm_kruk.rs2:33-34: fade_in p_delay(4) before if_openoverlay(null)
        if (q.dialogOpen()) await q.waitUntil(() => !q.dialogOpen(), 3);   // the fade overlay reads as a dialog for a tick
       }
      }
        q.milestone('awowogei');
        await throne('awowogei mission', () => q.sawText(/with one of the captives/i) && !q.dialogOpen());
        await ms(115);
    }

    // 120. The zoo trip: out by the elder guard, the bridge to the landing, Lumdo to Crash Island (mm_lumdo.rs2:5-16;
    // the greegree drops off), Waydar to the Gnomeball pitch (mm_waydar.rs2:58-68, 121-127), the stronghold spirit tree
    // to the Battlefield of Khazard (spirit_tree.rs2:1-23), the zoo (2600,3277): the greegree on (the zoo is a greegree
    // zone), the Monkey Minder cages the "monkey" (mm_monkey_minder.rs2:28-50), a zoo monkey jumps in the backpack
    // (mm_zoo_monkey.rs2:1-35), the greegree off, the minder lets the human out (:6-25). Back with the monkey (a spirit
    // tree or a teleport deletes it, teleport.rs2:109-112): walk to the Grand Tree, Daero's blindfold, Waydar, Lumdo,
    // the gate, the elder guard (Kruk has spoken: straight in, mm_elder_guard.rs2:30-41), Awowogei (:39-51), Garkor:
    // the chapter 4 cutscene (mm_garkor.rs2:128-138, quest_mm.rs2:211-256) and then the sigil (:25-47).
    const atZoo = (): boolean => q.near(2602, 3274, 30);
    // A resume can hold the zoo monkey (the way back is left), or Awowogei can have it (only Garkor is left).
    if (FROM < 118 && (!q.has(ITEM.backpackMonkey) || inCage())) {
        want = 'auto';
        if (/^(village|landing|cell)$/.test(place())) {
            if (inCell() && !greegree()) await knockout('jail zoo', 115);
            if (q.has(ITEM.greegree) && !greegree()) await wearGreegree('zoo way greegree');
            await leaveThrone();
            await toLanding('zoo');
        }
        want = PFM;
        await lumdoHome();
        want = 'auto';
        if (place() === 'mainland' && !atZoo() && away({ x: 2600, z: 3277 }) > 150) {
            await toVillageTree();
            // Its own label: the recorded plan of 'village tree' picks the stronghold.
            await spirit('village tree to khazard', VILLAGE_TREE, [/where can i go/i, /battlefield of khazard/i], { x: 2555, z: 3259 });
        }
        if (place() === 'stronghold') await spirit('stronghold tree', { x: 2461, z: 3444 }, [/where can i go/i, /battlefield of khazard/i], { x: 2555, z: 3259 });
        // Round the locked door of the Khazard building (2567-2569,3237-3239) that the SDK plans through.
        if (!inCage()) await walk('to zoo', [{ x: 2561, z: 3241, tol: 2 }, { x: 2566, z: 3232, tol: 2 }, { x: 2576, z: 3230, tol: 2 }, { x: 2581, z: 3248, tol: 2 }, { x: 2598, z: 3268, tol: 2 }, { x: 2603, z: 3272, tol: 2 }]);
        await wearGreegree('zoo greegree');
        const minder = (): any => (q.st()?.nearbyNpcs ?? [])
            .filter((n: any) => /^monkey minder$/i.test(n.name))
            .sort((a: any, b: any) => (a.distance ?? 99) - (b.distance ?? 99))[0];
        await talk1('minder cage', minder, [], () => inCage() && !q.dialogOpen(), 40, { x: 2602, z: 3274 }, 4, true, 6, { postWait: 10 });
        await q.waitTicks(5);   // mm_monkey_minder.rs2:48-49: fade_in p_delay(4) before if_openoverlay(null)
        if (q.dialogOpen()) await q.waitUntil(() => !q.dialogOpen(), 3);   // the fade overlay reads as a dialog for a tick
        const zooMonkey = (): any => (q.st()?.nearbyNpcs ?? []).filter((n: any) => /^monkey$/i.test(n.name) && (n.optionsWithIndex ?? []).some((o: any) => /talk/i.test(o.text)))
            .sort((a: any, b: any) => a.distance - b.distance)[0];
        await talk1('zoo monkey', zooMonkey, [], () => q.has(ITEM.backpackMonkey) && !q.dialogOpen(), 60);
        await unwearGreegree();
        // mm_monkey_minder.rs2:13-25: 3 'R' -> fade_out p_delay(3) -> p_telejump -> fade_in p_delay(4) -> L23 chatplayer;
        // wait for L23 to open (confirming p_delay(4) finished) then walk out immediately to skip L23-24.
        // From inside the cage use a visible minder on any side. The loaded client has the fence collision.
        const { guardianLoadedSight } = await import('../../packages/workers/src/quest/clue-guardian-travel');
        const ray = guardianLoadedSight(client);
        pfAtoll.initPathfinding();
        const blocked = new Set<string>();
        type Tile = { x: number; z: number };
        const here = (): Tile => ({ x: q.pos()?.worldX ?? 0, z: q.pos()?.worldZ ?? 0 });
        const line = (a: Tile, b: Tile) => `${a.x},${a.z}:${b.x},${b.z}`;
        const clear = (a: Tile, b: Tile) => !blocked.has(line(a, b)) && ray({ ...a, level: 0 }, { x: b.x, z: b.z, size: 1 });
        const minders = () => (q.st()?.nearbyNpcs ?? []).filter((n: any) => /^monkey minder$/i.test(n.name))
            .sort((a: any, b: any) => (a.distance ?? 99) - (b.distance ?? 99));
        const seenMinder = () => minders().find((n: any) => minderInSight(here(), n) && clear(here(), n));
        const approach = async () => {
            const plan = () => minderApproach(here(), minders(), clear,
                (a, dx, dz) => gridAtoll.canTravel(0, a.x, a.z, dx, dz, 1, 0, gridAtoll.CollisionType.NORMAL));
            let best = plan();
            if (!best) {
                await q.waitUntil(() => !inCage() || q.dialogOpen() || !!(best = plan()), 6);
                if (!best || !inCage() || q.dialogOpen()) return;
            }
            if (!q.near(best.tile.x, best.tile.z, 0)) await walk('minder sight', [{ ...best.tile, tol: 0 }]);
        };
        await talk1('minder out', seenMinder, [], () => !inCage(), 40, undefined, 20, true, 6, {
            postWait: 10, approach, missed: n => blocked.add(line(here(), n)),
        });
        await q.waitUntil(() => q.dialogOpen(), 6);
        q.milestone('zoo');
        if (STOP <= 117) await q.end(true, 'stopped outside zoo cage');
    }
    if (FROM < 120) {
      want = 'auto';
      if (FROM < 118) {
        if (travelCoins) zooBites = tutabBananas(28 - q.inv().length, id => travelLaws && id !== 563 ? 1 : q.cnt(id), q.cnt(ITEM.banana),
            (q.s.sdk.getSkill('Hitpoints')?.baseLevel ?? 0) - q.hp());
       if (offAtoll()) {
        if (place() === 'mainland') {
        await throughStrongholdGate('zoo to gate', [{ x: 2604, z: 3294, tol: 2 }, { x: 2593, z: 3306, tol: 2 }, ...ARDOUGNE_TO_GATE]);
        }
        if (place() === 'stronghold') await walk('gate to tree', GATE_TO_TREE);
        await hangarToAtoll();
       }
      }
        if (inCell() && !greegree()) await knockout('jail monkey 2', FROM === 118 ? 118 : 115);
        await wearGreegree('atoll greegree');
        if (place() !== 'village') await throughGate('gate2');
        // Tutab trades with a transformed player (mm_shopkeepers.rs2 opnpc3). This crossing already passes
        // the shop. Empty shelves leave the quest's normal walk out of the battle zone available.
        const order = travelLaws ? tutabLawOrder(28 - q.inv().length, q.cnt(563), travelLaws)
            : travelCoins ? tutabTravelOrder(28 - q.inv().length, id => q.cnt(id)) : [];
        if (order.length && greegree()) {
            await walk('to Tutab', [{ x: 2757, z: 2770, tol: 3 }]);
            const before = q.cnt(995), lawsBefore = q.cnt(563), shopAt = q.T();
            if (greegree() && (await q.s.bot.openShop(/^tutab$/i)).success) {
                try {
                    for (const { id, count } of order) {
                        if (id !== 563 && !q.cnt(563)) break;
                        const shelf = q.st()?.shop?.shopItems?.find((item: { id: number }) => item.id === id);
                        if (!shelf?.count || !shelf.buyPrice) continue;
                        const had = q.cnt(id), amount = tutabAffordable(id, count, shelf.count, shelf.buyPrice, travelCoins - before + q.cnt(995));
                        if (amount > 0) {
                            await q.s.bot.buyFromShop(shelf, amount);
                            await q.waitUntil(() => q.cnt(id) >= had + amount, 8);
                        }
                    }
                } finally {
                    await q.s.bot.closeShop();
                }
            }
            console.log(`MM_TRAVEL_RUNES spent=${before - q.cnt(995)} laws=${q.cnt(563)} air=${q.cnt(556)} bought=${q.cnt(563) - lawsBefore} ticks=${q.T() - shopAt}`);
            travelLaws = 0;
        }
      if (FROM < 118) {
        if (!inThrone()) await walk('to elder 2', [{ x: 2802, z: 2755, tol: 1 }]);
        await talk1('elder in', elder2, [/speak with awowogei again/i], () => inThrone() && !q.dialogOpen(), 30, ELDER, 4, true, 6, { postWait: 8 });
        // mm_awowogei.rs2:42-50,108: 2 'R' -> inv_del(backpackMonkey) + %mm_awowogei = ^awowogei_complete_mission; skip L109-115.
        await throne('awowogei captive', () => !q.has(ITEM.backpackMonkey) || q.sawText(/we will contact you when we are ready|still pondering/i), true);
        q.milestone('awowogei done');
      }
        await leaveThrone();
        await walk('to garkor 3', [{ x: 2804, z: 2770, tol: 1 }, { x: 2806, z: 2764, tol: 1 }]);
        // The chapter 4 cutscene runs in 1_41_71 (2624-2687, 4544-4607, level 1) and returns to the saved coord.
        const inCut4 = (): boolean => { const p = q.pos(); return !!p && p.level === 1 && p.worldX >= 2624 && p.worldX < 2688 && p.worldZ >= 4544 && p.worldZ < 4608; };
        // A login in the cutscene ends it (mm_login): Garkor then hands the sigil over in the same talk.
        await talk1('garkor ch4', /^garkor$/i, [], () => inCut4() || q.has(ITEM.sigil), 60, { x: 2805, z: 2762 }, 4, true, 6, { postWait: 10 });
        // quest_mm.rs2:523-640: 18 'R' -> if_close + p_delay(1) -> 7 'R' -> fade_out/in + %mm_garkor = ^garkor_learned_plan.
        if (!q.has(ITEM.sigil)) await cutscene(inCut4, [18, 7]);
        // mm_garkor.rs2:25-47: 13 'R' -> %mm_garkor = ^garkor_joined_10th_squad + inv_add(sigil); skip L41-47 objbox/chatter.
        await talk1('garkor sigil', /^garkor$/i, [], () => q.has(ITEM.sigil), 60, { x: 2805, z: 2762 });
        // The greegree stays worn until the sigil takes the bot to the battle zone: a staff or weapon in the weapon slot
        // ends the transform (equip.rs2:100-101), and the elder guards beside Garkor punch a human into the jail
        // (mm_elder_guard.rs2:59-74, mm_jail.rs2:45-48). The battle block wields them on arrival.
        await ms(120);
    }

    // A lost fight: the way to Waymottin is the way to Zooknock, as a human with Protect from Melee.
    if (mmSigilLost(FROM, id => q.cnt(id) + wornCnt(id), place())) {
        want = 'auto';
        await resumeAtoll();
        await toDungeon('waymottin');
        await talk1('waymottin', /^waymottin$/i, [], () => q.has(ITEM.sigil), 40, WAYMOTTIN);
        await shutDialog();
        q.milestone('sigil again');
        // The points for the demon come from the church beside a mainland bank.
        const out = wayOut();
        if (out) {
            want = PFM;
            await q.teleport('waymottin tele', out.spell, out.x, out.z);
            want = null;
            await setPfm(false);
        }
    }

    // The atoll helpers stop here: the battle keeps its own prayer and potions.
    want = null; offWant(); offPot(); offFlick();
    console.log(`NOTE atoll done antipoisons=${antipoisons} potions=${potionsAtoll} pestCasts=${pestCasts} rejails=${rejails} flicks=${flicksAtoll} prayer=${pts()} meals=${meals()}`);
    // 140. Wear the sigil (OPHELD2, mm_demon.rs2:1-5; timer 10, then the battle zone 1_42_143, a corner by player count,
    // :35-92). The jungle demon spawns 5-10 tiles away (:160). Its waves (max 31) are 0 under Protect from Magic
    // (:349-354); it melees only within 2 tiles (:332-336), so the bot keeps 4+ tiles away. Fire Wave (Magic 75, max 20)
    // with the staff of fire; the squad's hits (0-1) can never kill it (:403-417), and the kill counts only for the
    // top damage dealer (npc_findhero, :379).
    const PFMAGIC = 12;
    const pmOn = (): boolean => !!q.st()?.prayers?.activePrayers?.[PFMAGIC];
    const points = (): number => q.st()?.prayers?.prayerPoints ?? 0;
    let potions = 0;
    const drinkDose = async (): Promise<boolean> => {
        const pot = ITEM.prayerPot.find(id => q.has(id));
        if (!pot) return false;
        const p0 = points();
        potions++;
        await q.step('prayer potion', () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(pot)!, optionIndex: 1, reason: 'SDK' }), () => points() > p0, 3, 4);
        return points() > p0;
    };
    const keepPrayer = async (): Promise<void> => {
        if (points() <= 6) await drinkDose();
    };
    const inBattle = (): boolean => { const p = q.pos(); return !!p && p.level === 1 && p.worldX >= 2688 && p.worldX < 2752 && p.worldZ >= 9152 && p.worldZ < 9216; };
    let fightTicks = 0, casts = 0, blows = 0;
    let battleLanding: { x: number; z: number } | undefined;
    // A pack with no fire runes (fireCast: a strict account, whose rune shops other bot farms empty) fights the demon in
    // melee. Its stab and crush defence are 0 (quest_mm.npc [mm_demon]: slash and magic +50 only), and it melees only at
    // range < 3 (mm_demon.rs2:332-340). A cast sets its next attack 4 ticks on (npc_spell_cast(..., 4),
    // npc_combat_magic.rs2:101), a melee attack 6 (npc_combat_melee.rs2:39). So after each attack the bot runs in, hits
    // once and runs back to a tile at range 3 before the next one: every attack is a wave, 0 under Protect from Magic.
    const meleeFight = !fireCast(q.s.sdk.getSkill('Magic')?.level ?? 1, id => q.has(id), q.s.sdk.getEquipment().map((i: any) => i.id));
    const kiteDemon = async (demon: () => any) => {
        const ATTACK = 64, CAST = 69;   // seq demon_attack, demon_casting (all.seq ids)
        const zone = (x: number, zz: number) => ({ x: Math.min(2749, Math.max(2690, x)), z: Math.min(9213, Math.max(9154, zz)) });
        const foot = (n: any) => { const s = n.size ?? 3; return { x0: n.tileX ?? n.x - (s >> 1), z0: n.tileZ ?? n.z - (s >> 1), s }; };
        const edge = (n: any, px: number, pz: number): number => {
            const { x0, z0, s } = foot(n);
            const ax = px < x0 ? x0 - px : px > x0 + s - 1 ? px - (x0 + s - 1) : 0;
            const az = pz < z0 ? z0 - pz : pz > z0 + s - 1 ? pz - (z0 + s - 1) : 0;
            return Math.max(ax, az);
        };
        // The tile at range 3 straight out from the demon's side nearest the bot: the run between it and the tile beside
        // the demon is 2 straight steps, one tick (practice: a diagonal stand tile took 3 steps, and the bot was at range
        // 2 when the demon attacked).
        const standFor = (n: any, px: number, pz: number) => {
            const { x0, z0, s } = foot(n);
            const cx = Math.min(x0 + s - 1, Math.max(x0, px)), cz = Math.min(z0 + s - 1, Math.max(z0, pz));
            const ox = px - cx, oz = pz - cz;
            if (Math.abs(ox) >= Math.abs(oz)) return zone(ox > 0 ? x0 + s + 2 : x0 - 3, cz);
            return zone(cx, oz > 0 ? z0 + s + 2 : z0 - 3);
        };
        // A stab or crush style (the demon's slash defence is +50), the aggressive one when there is one.
        const tab = q.st()?.combatStyle;
        const style = (tab?.styles ?? []).filter((y: any) => /stab|crush/i.test(y.damageType))
            .sort((a: any, b: any) => Number(/aggressive/i.test(b.type)) - Number(/aggressive/i.test(a.type)))[0];
        if (style && tab?.currentStyle !== style.index) await q.s.sdk.sendSetCombatStyle(style.index);
        console.log(`NOTE demon melee weapon=${tab?.weaponName} style=${style?.name ?? '-'} ${style?.damageType ?? ''}`);
        let lastAtk = -99, cad = 4, prevAnim = -1, seenDead = 0;
        let blows = 0, waves = 0, demonMelee = 0, inRange = 0, hpMin = q.hp();
        const strength = demonOffencePrayers(q.s.sdk.getSkill('Prayer')?.baseLevel ?? 1)[0];
        const sent = new Map<number, { on: boolean; at: number }>();
        // The view can show a button two ticks after it goes out. A second button in between would undo the first.
        const setTo = (prayerIndex: number, on: boolean): void => {
            const s = sent.get(prayerIndex), shown = prayOn(prayerIndex);
            if (s && (shown === s.on || q.T() - s.at >= 2)) sent.delete(prayerIndex);
            if ((sent.get(prayerIndex)?.on ?? shown) === on) return;
            sent.set(prayerIndex, { on, at: q.T() });
            void q.s.direct({ type: 'togglePrayer', prayerIndex, reason: 'SDK' });
        };
        const prayerHold = holdSessionPrayer(q.s.sdk);
        let left = false;
        try {
        for (let t = 0; t < 3000; t++) {
            await q.guard('demon');
            const out = wayOut();
            if (out && demonRetreat({ points: points(), hp: q.hp(), canTeleport: true })) {
                console.log(`NOTE demon left at ${q.T()} points=${points()} hp=${q.hp()} blows=${blows}`);
                setTo(PFMAGIC, points() > 0);
                await q.teleport('demon retreat', out.spell, out.x, out.z);
                left = true;
                break;
            }
            const dl: any = q.s.sdk.getDialog();
            if (dl?.isOpen && !dl.isWaiting) void q.s.sdk.sendClickDialog(0);
            hpMin = Math.min(hpMin, q.hp());
            const n = demon();
            if (!n) { if (++seenDead >= 2) break; await q.waitTicks(1); continue; }
            seenDead = 0;
            const p = q.pos()!;
            const d = edge(n, p.worldX, p.worldZ);
            const a = n.animId ?? -1;
            const fresh = (a === ATTACK || a === CAST) && a !== prevAnim;
            prevAnim = a;
            const now = q.T();
            if (process.env.MM_KITE_LOG) console.log(`KITE t=${now} d=${d} anim=${a} k=${now - lastAtk} pm=${pmOn()} hp=${q.hp()} run=${q.st()?.player?.runEnergy} at=${p.worldX},${p.worldZ} demon=${foot(n).x0},${foot(n).z0}`);
            const predicted = lastAtk > 0 && now - lastAtk >= cad;
            const s = standFor(n, p.worldX, p.worldZ);
            const attackTick = (fresh || predicted) && d === 3 && s.x === p.worldX && s.z === p.worldZ;
            const stepOnCadence = (fresh || predicted) && !attackTick;
            const retreatTick = !fresh && !predicted && ((lastAtk > 0 && now - lastAtk === cad - 2 && d < 3) || (lastAtk < 0 && d < 3));
            const pray = kitePrayers({ sinceAttack: fresh || predicted ? 0 : lastAtk > 0 ? now - lastAtk : undefined, attackTick, points: points(), hp: q.hp() });
            // The buttons go out before the attack or the step, because a button ends both.
            setTo(PFMAGIC, pray.protect);
            if (strength !== undefined) setTo(strength, pray.strength);
            if (fresh || predicted) {
                lastAtk = fresh ? now : lastAtk + cad;
                cad = fresh && a === ATTACK ? 6 : 4;
                if (fresh && a === ATTACK) demonMelee++;
                else if (fresh) waves++;
                if (d < 3) inRange++;
                if (attackTick) {
                    await q.attack(n);
                    blows++;
                } else {
                    await q.s.direct({ type: 'walkTo', x: s.x, z: s.z, running: true, reason: 'SDK' });
                }
            } else if (retreatTick) {
                // Back to range 3: the run lands in the tick before the demon's next attack (an input sent after a
                // tick runs in the next one).
                await q.s.direct({ type: 'walkTo', x: s.x, z: s.z, running: true, reason: 'SDK' });
            }
            await q.waitTicks(1);
        }
        } finally {
            setTo(PFMAGIC, false);
            if (strength !== undefined) setTo(strength, false);
            prayerHold.release();
        }
        return { blows, waves, demonMelee, inRange, hpMin, left };
    };
    let demonStop: Awaited<ReturnType<typeof q.holdStop>> | undefined, offDemonStop: (() => void) | undefined, demonDown = false;
    /** One battle, from the points and the food to a dead demon. False: the bot left the arena with too few points. */
    const fightDemon = async (): Promise<boolean> => {
        // Equip mm_sigil (4035, wearpos=front) and keep it worn until arrival: equip.rs2:111-112 clears
        // teleport_mm_sigil if unequipped before mm_demon.rs2:17 fires.
        // An open page (Garkor's objbox) stops the sigil's normal timer (Player.ts processTimers, canAccess).
        if (q.dialogOpen()) await shutDialog();
        // The Gorilla Statue is 13 ticks from Garkor. The sigil works there too, and beside a church or a bank.
        const at = q.pos()!, tile = { x: at.worldX, z: at.worldZ, level: at.level }, altar = inBattle() ? null : mmSigilAltar(tile);
        const demonPoints = Math.min(MM_SIGIL_POINTS, q.s.sdk.getSkill('Prayer')?.baseLevel ?? 1);
        const fillForDemon = () => mmFillPoints({
            points, hasDose: () => ITEM.prayerPot.some(id => q.has(id)), drink: drinkDose,
            statue: async () => { if (altar) await prayAtChurch(q, altar, Infinity, walk); else await prayAtStatue(demonPoints, true); },
        }, demonPoints);
        if (altar) {
            // An escape took the points, the meals and the runes of the way out. The way out on foot goes through the village.
            if (meleeFight) await fillForDemon();
            const bank = nearestBanks(tile).find(b => !behindKharidToll(b));
            if (bank) await resumeBank(bank, DEMON_MEALS);
        }
        const maxHp = q.s.sdk.getSkill('Hitpoints')?.baseLevel ?? 99;
        const entryHp = sigilEntryHp(maxHp, meleeFight);
        for (let e = 0; e < 8 && q.hp() < entryHp; e++) {
            const c = selectQuestFood(q.st(), { food: MEALS, eatAt: maxHp - 1 });
            if (!c) break;
            await q.s.direct({ type: 'useInventoryItem', slot: c.item.slot, optionIndex: c.opIndex, reason: 'SDK' });
            await q.waitTicks(3);
        }
        if (q.hp() < entryHp) await q.fail(`insufficient health to wear sigil: ${q.hp()}/${maxHp}`);
        const junglePfm = q.prayerGuardOn() ? q.protectPrayer(PFMAGIC) : null;
        let openHold: { release(): void } | undefined;
        try {
            if (meleeFight && !inBattle()) {
                if (!(await fillForDemon())) await q.fail(`too few prayer points for the demon: ${points()}`);
                if (!q.prayerGuardOn() && !pmOn()) await q.step('protect before sigil', () => q.s.direct({ type: 'togglePrayer', prayerIndex: PFMAGIC, reason: 'SDK' }), pmOn, 3, 3);
            }
            // A planned stop waits until the demon is dead and the teleport took the account out (demonStopHolds). The hold is
            // `calm`, because planLowHp below ends each other hold: the waves of the demon do no damage under the prayer.
            const stop = demonStop = await q.holdStop({ calm: true });
            offDemonStop = addTick(() => {
                if (!demonStopHolds({ inArena: inBattle(), down: demonDown, hp: q.hp() })) { offDemonStop?.(); stop?.release(); }
            });
            // The teleport timer does not outlive a logout: a sigil still worn comes off first.
            const wornSigil = inBattle() ? undefined : q.s.sdk.getEquipment().find((i: any) => i?.id === ITEM.sigil);
            if (wornSigil) await q.step('sigil off', () => q.s.direct({ type: 'useEquipmentItem', slot: wornSigil.slot, optionIndex: 1, reason: 'SDK' } as any), () => q.has(ITEM.sigil), 4, 3);
            if (!inBattle()) await q.step('wear sigil', () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(ITEM.sigil)!, optionIndex: 2, reason: 'SDK' }), () => inBattle(), 40, 2);
            // The demon targets us during the opening dialogue. The arena has
            // no walking exit. The existing kite must own movement on arrival.
            if (meleeFight) q.planLowHp(true);
            q.milestone('battle');
            const landing = q.pos();
            if (landing) battleLanding = { x: landing.worldX, z: landing.worldZ };
            const demon = q.ownNpc(OWN_NPCS.jungleDemon).find;
            // The staff, then the start weapon, go into the weapon slot here and not at Garkor (the greegree kept the bot
            // a monkey beside the elder guards). Start on the first actionable tick after the cutscene.
            const wield = [1387, weapon0].filter((id): id is number => id !== undefined && q.has(id));
            console.log(`NOTE battle wield ${wield.join(',') || 'none'} at ${q.T()}`);
            let lastWield = -9, readyAt: number | undefined, askedAt = -9;
            // The guard turns a prayer on only at an attack, and the first wave comes one tick after the demon.
            openHold = q.prayerGuardOn() ? holdSessionPrayer(q.s.sdk) : undefined;
            const openPrayer = (): void => {
                if (!openHold || !demonOpeningPrayer({ tick: q.T(), readyAt, visible: !!demon(), on: pmOn(), points: points(), askedAt })) return;
                askedAt = q.T();
                void q.s.direct({ type: 'togglePrayer', prayerIndex: PFMAGIC, reason: 'SDK' });
            };
            const wieldNext = (): boolean => {
                while (wield.length && !q.has(wield[0]!)) wield.shift();
                const id = wield.length ? wield[0]! : (q.has(1727) ? 1727 : undefined);
                if (id === undefined) return true;
                if (q.T() - lastWield >= 2) { lastWield = q.T(); void q.s.direct({ type: 'useInventoryItem', slot: q.slot(id)!, optionIndex: 2, reason: 'SDK' }); }
                return false;
            };
            // Garkor's "Ready yourself" page is the sole dialog (mm_demon.rs2:151-152); exit converse once ready so
            // wieldNext's OpHeld never races a stale ResumePauseButton on the client's 1-tick lingering dialog frame.
            await q.converse([], () => {
                if (!q.prayerGuardOn() && !pmOn() && points() > 0) void q.s.direct({ type: 'togglePrayer', prayerIndex: PFMAGIC, reason: 'SDK' });
                const visible = !!demon();
                if (readyAt === undefined && q.sawText(/ready yourself, human/i)) readyAt = q.T();
                openPrayer();
                return battleWieldReady(q.T(), readyAt, visible);
            }, 80);
            for (let t = 0; t < 40; t++) {
                await q.guard('battle wield');
                if (!q.prayerGuardOn() && !pmOn() && points() > 0) void q.s.direct({ type: 'togglePrayer', prayerIndex: PFMAGIC, reason: 'SDK' });
                const visible = !!demon();
                openPrayer();
                const worn = wieldNext();
                if (visible && (q.prayerGuardOn() || pmOn()) && worn) break;
                await q.waitTicks(1);
            }
            if (!demon()) await q.fail('no jungle demon');
            for (const id of wield) if (q.has(id)) await wear(id === 1387 ? 'staff' : 'weapon', id);
            if (q.has(1727)) await wear('amulet of magic', 1727);
            if (!q.prayerGuardOn()) await q.step('protect from magic', () => q.s.direct({ type: 'togglePrayer', prayerIndex: PFMAGIC, reason: 'SDK' }), pmOn, 3, 3);
            const lastMsg = (re: RegExp): number => Math.max(-1, ...(q.st()?.gameMessages ?? []).filter((m: any) => m.type === 0 && re.test(m.text)).map((m: any) => m.observationId ?? m.tick));
            const runes0 = lastMsg(/do not have enough/i);
            const t0 = q.T();
            let seenDead = 0, lastCast = -99, lastStep = -99;
            if (meleeFight) {
                const k = await kiteDemon(demon);
                blows = k.blows;
                fightTicks = q.T() - t0;
                if (k.left) { offDemonStop?.(); stop?.release(); return false; }
                if (demon()) await q.fail('demon: not dead');
                console.log(`NOTE demon down after ${fightTicks} ticks casts=0 melee=${blows} waves=${k.waves} demonMelee=${k.demonMelee} inRange=${k.inRange} prayer=${points()} potions=${potions} hp=${q.hp()} hpMin=${k.hpMin}`);
            }
            // The magic loop leaves the prayer to the guard. The kite has its own hold, and the opening one ends after it.
            if (!meleeFight) openHold?.release();
            for (let t = 0; t < 1500 && !meleeFight; t++) {
                await q.guard('demon');
                const d: any = q.s.sdk.getDialog();
                if (d?.isOpen && !d.isWaiting) void q.s.sdk.sendClickDialog(0);
                await keepPrayer();
                if (!q.prayerGuardOn() && !pmOn() && points() > 0) await q.s.direct({ type: 'togglePrayer', prayerIndex: PFMAGIC, reason: 'SDK' });
                const n = demon();
                if (!n) { if (++seenDead >= 2) break; await q.waitTicks(1); continue; }
                seenDead = 0;
                const p = q.pos()!;
                const cx = n.tileX !== undefined ? n.tileX + 1 : n.x, cz = n.tileZ !== undefined ? n.tileZ + 1 : n.z;
                const dist = Math.max(Math.abs(p.worldX - cx), Math.abs(p.worldZ - cz));
                if (dist <= 3 && q.T() - lastStep >= 3) {
                    // Step 6 tiles straight away from the demon's centre, inside the zone.
                    const dx = Math.sign(p.worldX - cx) || 1, dz = Math.sign(p.worldZ - cz) || 1;
                    const tx = Math.min(2749, Math.max(2690, p.worldX + 6 * dx)), tz = Math.min(9213, Math.max(9154, p.worldZ + 6 * dz));
                    lastStep = q.T();
                    await q.s.direct({ type: 'walkTo', x: tx, z: tz, running: true, reason: 'SDK' });
                    await q.waitTicks(1);
                    continue;
                }
                if (q.T() - lastCast >= 5 && (dist >= 4 || q.T() - lastStep >= 2)) {
                    casts++; lastCast = q.T();
                    const comp = componentId(resolveFireSpell(q.s.sdk.getSkill('Magic')?.level ?? 1, id => q.has(id)));
                    await q.s.direct({ type: 'spellOnNpc', npcIndex: n.index, spellComponent: comp, reason: 'SDK' });
                }
                if (lastMsg(/do not have enough/i) > runes0) await q.fail('out of runes');
                await q.waitTicks(1);
            }
            if (!meleeFight) {
                fightTicks = q.T() - t0;
                if (demon()) await q.fail('demon: not dead');
                console.log(`NOTE demon down after ${fightTicks} ticks casts=${casts} prayer=${points()} potions=${potions} hp=${q.hp()}`);
            }
            if (!q.prayerGuardOn() && pmOn()) await q.s.direct({ type: 'togglePrayer', prayerIndex: PFMAGIC, reason: 'SDK' });
        } finally {
            if (meleeFight) q.planLowHp(false);
            openHold?.release();
            junglePfm?.release();
        }
        demonDown = true;
        return true;
    };
    if (FROM < 140) {
        for (let fight = 1; !await fightDemon(); fight++) if (fight >= 3) await q.fail('demon: left the arena 3 times');
        await ms(140);
    }

    // 150. Varrock Teleport out of the battle zone (the squad deletes itself when the player leaves, :212-220; %mm_main
    // is already 6), the Varrock young tree, the village tree to the stronghold, Narnode (mm_narnode.rs2:14-31).
    // With no law rune (a strict account: other bot farms empty the rune shops) the quest's own way out: Garkor ("How do
    // I leave this place?") sends the player to Zooknock, who teleports the player to the atoll within 7 tiles of
    // 2712,2784 (mm_demon.rs2:480-526). The cave holds no other exit: its trapdoors drop to a level-0 cave whose cracks
    // lead back up, and its crack 4734 to a walled room of the hangar with only the crack back (m42_143.jm2,
    // m37_154.jm2). From the atoll: as a monkey to the bridge and the landing (toLanding), Lumdo to Crash Island
    // (mm_lumdo.rs2:5-16), and Waydar "I need to return to your kingdom." to 2393,3466 by the Gnomeball pitch
    // (mm_waydar.rs2:43-60, 120-127).
    const battleOnFoot = async (): Promise<void> => {
        const approachGuide = async (name: RegExp) => {
            if (!inBattle() || q.dialogOpen()) return;
            const to = battleGuideApproach(battleLanding, q.pos(), !!q.npc(name));
            if (!to) return;
            await q.guard('battle guide approach');
            const sent = await q.s.direct({ type: 'walkTo', x: to.x, z: to.z, running: true, reason: 'SDK' });
            if (!(sent && typeof sent === 'object' && 'success' in sent && sent.success === false)) {
                await q.waitUntil(() => !!q.npc(name) || q.near(to.x, to.z, 0) || !inBattle(), 8);
            }
            console.log(`MM_GUIDE_APPROACH target=${name.source} visible=${!!q.npc(name)}`);
        };
        await approachGuide(/^garkor$/i);
        await talk1('garkor leave', /^garkor$/i, [], () => q.sawText(/speak to zooknock/i) && !q.dialogOpen(), 40, undefined, 4, true, 4);
        if (opts.onBattleOrders) await opts.onBattleOrders(q.s);
        await approachGuide(/^zooknock$/i);
        if (inBattle() && !q.npc(/^zooknock$/i) && !q.dialogOpen()) {
            // A resumed battle may have no landing. Garkor checks for the owned wizard
            // again and spawns one nearby if absent. Old dialogue cannot prove this handoff.
            await approachGuide(/^garkor$/i);
            await talk1('garkor locate wizard', /^garkor$/i, [],
                () => !!q.npc(/^zooknock$/i) && !q.dialogOpen(), 40, undefined, 1, false, 4);
        }
        const dropPfm = q.prayerGuardOn() ? q.protectPrayer(PFM) : null;
        try {
            await talk1('zooknock leave', /^zooknock$/i, [], () => z() < 6400 && level() === 0, 30, undefined, 4, true, 6, { postWait: 8 });
        } finally {
            dropPfm?.release();
        }
        q.planLowHp(true);
        coverExit = true;
        const offExitWant = addTick(q.prayerGuardOn() ? coverTick : wantTick), offExitFlick = q.prayerGuardOn() ? () => {} : addTick(flickTick);
        want = 'auto';
        try {
            const exitGreegree = async (ticks: number): Promise<void> => {
                for (let i = 0; i < ticks && q.has(ITEM.greegree) && !greegree(); i++) {
                    await q.guard('exit greegree');
                    if (i % 3 === 0) await q.s.direct({ type: 'useInventoryItem', slot: q.slot(ITEM.greegree)!, optionIndex: 2, reason: 'SDK' });
                    await q.waitTicks(1);
                }
            };
            await exitGreegree(14);
            if (!greegree() && q.has(ITEM.greegree)) {
                await walkAtoll('exit to bridge staging', [{ x: 2791, z: 2747, tol: 2 }], undefined, () => exitGreegree(16));
                await exitGreegree(16);
            }
            await toLanding('exit', () => exitGreegree(16));
        } finally {
            want = null; coverExit = false; offExitWant(); offExitFlick();
            meleeCover?.release(); meleeCover = undefined;
            if (!q.prayerGuardOn()) for (const i of PROTECT) if (prayOn(i)) void q.s.direct({ type: 'togglePrayer', prayerIndex: i, reason: 'SDK' });
        }
        if (greegree()) await unwearGreegree();
        q.planLowHp(false);
        await withCrashIslandCover(async () => {
            await talk1('lumdo exit', /^lumdo$/i, [], () => q.near(CRASH_ISLAND.x, CRASH_ISLAND.z, 8), 20, { x: 2803, z: 2709 }, 4, true, 6, { postWait: 8 });
            await returnWithWaydar();
        });
        console.log(`NOTE battle zone left on foot at ${q.T()}`);
    };
    if (FROM < 150) {
        await q.converse([], () => !q.dialogOpen(), 10);
        // A resume can stand outside the battle zone.
        if (inBattle() && !(q.cnt(563) >= 1 && canReturnTele())) await battleOnFoot();
        else if (inBattle()) {
            if (canGliderReturn()) await lumbridgeToGrandTree('report', false);
            else {
                await q.teleport('varrock teleport', 'magic:varrock_teleport', 3213, 3424);
                await toVillageTree();
                await spirit('village tree', VILLAGE_TREE, [/where can i go/i, /gnome stronghold/i], { x: 2461, z: 3443 });
            }
        } else {
            if (/^(village|landing|cell)$/.test(place())) {
                if (q.cnt(563) > 0 && canGliderReturn()) await lumbridgeToGrandTree('report');
                else if (q.cnt(563) > 0 && q.canCast('magic:varrock_teleport')) await varrockTele('report');
                else {
                    if (q.has(ITEM.greegree) && !greegree()) await wearGreegree('report greegree');
                    await toLanding('report');
                    await withCrashIslandCover(async () => {
                        await talk1('lumdo report', /^lumdo$/i, [], () => q.near(CRASH_ISLAND.x, CRASH_ISLAND.z, 8), 20, { x: 2803, z: 2709 }, 4, true, 6, { postWait: 8 });
                        await returnWithWaydar();
                    });
                }
            }
            await toStronghold('report');
        }
        await enterTree();
        await ms(150);
    }

    // 160. Narnode: the report, the reward (3 free slots, mm_narnode.rs2:89-100), the completion; Daero (l1): option 1
    // "Focus on increasing strength and stamina" (mm_daero.rs2:240-302): 35,000 Strength and Hitpoints, 20,000 Attack and
    // Defence base XP (x25).
    let questDone = false;
    const questMsg0 = q.msgCount(/quest complete|completed the\s+'?monkey madness/i);
    const offDone = addTick(() => { if (q.msgCount(/quest complete|completed the\s+'?monkey madness/i) > questMsg0) questDone = true; });
    if (FROM < 160) {
        await treeTo(0);
        // mm_narnode.rs2:15-31,90-100: 13 'R' (12 without sigil) -> if_close + p_delay(0) -> 2 'R' -> queue(mm_quest_complete);
        // stop as soon as questDone fires so mm_complete_dialogue's 7 chatter pages are skipped.
        const hasSigil = q.has(ITEM.sigil) || (q.st()?.equipment ?? []).some((e: any) => e?.id === ITEM.sigil);
        await talkChoose(
            'narnode report',
            /^king narnode/i,
            () => -1,
            () => questDone || (q.sawText(/sign up for training|you had better sign up/i) && !q.dialogOpen()),
            120,
            NARNODE,
            true,
            undefined,
            { phases: [R(hasSigil ? 13 : 12), R(2)], postWait: 6 },
        );
        await ms(160);
    }
    const str0 = q.xp('Strength');
    await treeTo(1);
    const daeroRe = opts.daeroOption === 2 ? /attack and defence/i : /strength and stamina/i;
    await talkChoose(
        'daero training',
        /^daero$/i,
        pick(daeroRe),
        () => q.xp('Strength') > str0,
        80,
        DAERO,
        true,
        undefined,
        { plan: [...R(10), opts.daeroOption === 2 ? 2462 : 2461], postWait: 35 },
    );
    q.milestone('training');
    await q.end(q.xp('Strength') > str0, `qp=3 questMsg=${questDone} fightTicks=${fightTicks} casts=${casts} potions=${potions} prayerLeft=${points()}`);
} catch (e) {
    if (e instanceof MMRelogged) {
        await q.dispose().catch(() => undefined);
        return e.leg;
    }
    await q.fail(`error ${String(e).slice(0, 200)}`);
} finally {
    for (const u of tickOffs) u();
    handoff.QUEST_SCRIPT_ID = prevQuestId;
}
return null;
}
if (import.meta.main || !!(globalThis as { QUEST_SESSION?: unknown }).QUEST_SESSION) await runQuestMM();

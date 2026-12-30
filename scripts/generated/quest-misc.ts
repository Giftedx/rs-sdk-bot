// Throne of Miscellania from preset quest_misc (north of King Vargas's throne room door, level 1 of the Miscellania
// castle; every skill 99; Heroes' Quest and The Fremennik Trials done; an iron sickle worn; helper items
// below). Reward: 1 QP (quest_misc.rs2:1-6). Server truth: quests/quest_misc/scripts/*.rs2.
// %misc_quest (varp 359, quest_misc.constant): King Vargas 10 (king_vargas.rs2:42-59; the approval is set to 32 of
// 127), Queen Sigrid 20 (queen_sigrid.rs2:56-81), the King 30 (king_vargas.rs2:76-88), Sigrid 40 (:83-96), Prince Brand's
// anthem 50 (prince_brand.rs2:22-36), Advisor Ghrim's correction 60 (advisor_ghrim.rs2:36-46), Sigrid's treaty 70
// (queen_sigrid.rs2:131-145), the King 80 (king_vargas.rs2:102-109), the giant pen 90 (:117-126); the King queues the
// completion when Princess Astrid has agreed (%misc_affection 40) and the approval is 96 or more (:139-168).
// Princess Astrid (male player, princess_astrid.rs2): 3 sets of 3 talks; each talk asks the next open question, and
// the 3 right answers come in a random order with a fourth nonsense option (misc_quest.rs2:28-48). Set 1 also needs
// flowers and the dance emote in her room, set 2 a bow, set 3 the blow-kiss emote and a ring (:622-766).
// The approval: each herb weeded in the garden by the castle adds 1 (area_miscellania/scripts/weed_herbs.rs2), with
// no decay before the quest ends (managing_miscellania.rs2:148-150).
// MI_FROM=<stage> starts at a debug preset (packages/practice/src/presets-long.ts). The sweep's resume
// (packages/workers/src/quest/resume.ts miscJournalStage) or MI_STAGE=<stage> picks the part from the journal and skips
// each peace talk already done; a second weeding stops on the gardener's full-approval line. Benches:
// extra:sweep-misc-resume-*.
import { openQuest, readQuestJournalStage } from './quest-lib';
import { MISC_AGREED, MISC_SUPPORTED, miscCourted, miscJournalStage, miscPeaceTalks } from '../../packages/workers/src/quest/resume';
import { bankShut, ensureBankOpen, leaveBank, withdrawBatchFast } from '../../packages/core/src/bank-trip';
import { countById } from '../../packages/core/src/inventory-count';
import { componentId } from '../../packages/core/src/logout';
import { loadTravel } from '../../packages/core/src/travel';
import { walkRoute } from '../../packages/core/src/walk';
import { envReserveCounts } from '../../packages/core/src/walk-leg';
import { dropSlotsBurst } from '../../packages/workers/src/gather/knife-reset';
import { ClientProt } from '../../vendor/rs-sdk/server/webclient/src/io/ClientProt';

const ITEM = { coins: 995, flowers: 2472, bow: 841, ring: 1635, bar: 2351, logs: 1511, anthemBad: 3894, anthemGood: 3895, treaty: 3896, nib: 3897, pen: 3898 };
const KING = { x: 2501, z: 3859 };                          // level 1
const ASTRID = { x: 2502, z: 3868 };                        // level 1
const BRAND = { x: 2502, z: 3852 };                         // level 1
const GHRIM = { x: 2499, z: 3857 };                         // level 1
const DOOR_S = { x: 2506, z: 3857 };                        // misc_ulby_throneroomdoor
const DOOR_N = { x: 2506, z: 3863 };
const STAIRS_N = { id: 1742, x: 2505, z: 3871 };            // level 0 <-> level 1 (1743)
const STAIRS_S = { id: 1742, x: 2505, z: 3848 };
const SIGRID = { x: 2612, z: 3877 };                        // level 1 of the Etceteria castle
const SIG_STAIRS = { id: 1738, x: 2613, z: 3867 };          // level 0; the top is 2614,3867 (1740)
const SIG_DOOR = { x: 2615, z: 3870 };                      // level 1
const DERRIK = { x: 2551, z: 3897 };
const HERBS = [4677, 4678, 4679];                           // misc_heather_light/normal/dark; 2524-2530, 3847-3855
const EMOTE = { dance: 'controls:com_18', kiss: 'controls:com_45' };
const NEED = 64;                                            // approval 32 -> 96

export const MISC_APPROVAL_VARP = 361;                      // misc_varbit_1 (transmit=yes, quest_misc.varp)
export const MISC_APPROVAL_SHIFT = 18;                      // misc_approval bits 18..24 (quest_misc.varbit)
export const MISC_APPROVAL_MASK = 0x7f;
export const MISC_APPROVAL_TARGET = 96;                     // ^MISC_APPROVAL_75_PERCENT (quest_misc.constant)
export const MISC_BANK = { x: 2619, z: 3895, level: 0 } as const; // inside Etceteria bank (2 tiles west of misc_banker 1360 at 2621,3895 across banktable 590)
export const FLOWER_GIRL = { x: 2514, z: 3866 } as const;   // misc_flowergirl (1378), 10 tiles SE of STAIRS_N
export const FLOWER_GIRL_DOOR = { x: 2513, z: 3868 } as const; // the house north of her stand (m39_60, loc 4696)
export const FLOWER_COST_GP = 15;                           // flower_girl.rs2:24-29 (50% +1 approval, 0 p_delay)
export const FLOWER_MIN_COINS = 2250;                       // 150 purchases (~97% coverage for +64 approval)
export const FLOWER_TARGET_COINS = 3300;                    // 220 purchases (>6σ coverage for +64 approval)
export const FLOWER_FALLBACK_PURCHASES = 148;
/** Tick-A 5-packet burst across flower_girl.rs2 pages 1..5 -> pauses on page 6 ("Thank you! Here you go."). */
export const FLOWER_PURCHASE_PLAN: readonly ('R' | number)[] = ['R', 'R', 'R', 2461, 'R'];

export const MISC_CAMELOT_DEST = { x: 2757, z: 3478 } as const;
const MISC_LAW_RUNE = 563;
const MISC_AIR_RUNE = 556;
const MISC_CAMELOT_MAGIC = 45;

/**
 * Optional Camelot Teleport runes (1 Law + 5 Air) withdrawn during the already-open Etceteria bank pass so live
 * runs teleport straight from King Vargas's throne room to Camelot (2757,3478) instead of sailing to Rellekka
 * Dock and walking ~215t to Seers' Village Magic Trees. Respects WALK_RESERVE_COUNTS and pack room.
 */
export function miscExitCamelotWithdraw(o: {
    liveStage: boolean;
    magicLevel: number;
    heldLaws: number;
    heldAirs: number;
    bankLaws: number;
    bankAirs: number;
    freeSlots: number;
}): { id: number; amount: number }[] {
    if (!o.liveStage || o.magicLevel < MISC_CAMELOT_MAGIC) return [];
    const needLaws = Math.max(0, 1 - o.heldLaws);
    const needAirs = Math.max(0, 5 - o.heldAirs);
    if (o.bankLaws < needLaws || o.bankAirs < needAirs) return [];
    const newSlots = (needLaws > 0 && o.heldLaws === 0 ? 1 : 0) + (needAirs > 0 && o.heldAirs === 0 ? 1 : 0);
    if (newSlots > o.freeSlots) return [];
    const out: { id: number; amount: number }[] = [];
    if (needLaws > 0) out.push({ id: MISC_LAW_RUNE, amount: needLaws });
    if (needAirs > 0) out.push({ id: MISC_AIR_RUNE, amount: needAirs });
    return out;
}

/** MISC_EXIT=boat: the next step buys at the Rellekka dock, and casts the teleport from there. */
export function shouldMiscExitCamelotTele(o: { magicLevel: number; laws: number; airs: number }, exit = process.env.MISC_EXIT): boolean {
    return exit !== 'boat' && o.magicLevel >= MISC_CAMELOT_MAGIC && o.laws >= 1 && o.airs >= 5;
}

/** Read live %misc_approval (0..127) from transmitted varp 361 (misc_varbit_1), or undefined if unavailable. */
export function readMiscApproval(
    client: { varServ?: Record<number, number>; var?: Record<number, number> } | undefined | null,
): number | undefined {
    const raw = client?.varServ?.[MISC_APPROVAL_VARP] ?? client?.var?.[MISC_APPROVAL_VARP];
    return typeof raw === 'number' ? (raw >>> MISC_APPROVAL_SHIFT) & MISC_APPROVAL_MASK : undefined;
}

/** Whether a resumed quest still lacks approval: by the server's number, else by the journal, which tells it at stage 90 only. */
export const resumeWantsApproval = (approval: number | undefined, quest: number, supported: boolean): boolean =>
    approval !== undefined ? approval < MISC_APPROVAL_TARGET : quest === 90 && !supported;

/** Enable Flower Girl burst approval on live route runs or when enough coins are carried (never on coinless presets). */
export function shouldUseFlowerApproval(
    carriedCoins: number,
    env: Record<string, string | undefined> = process.env,
): boolean {
    if (env.MISC_FLOWER_APPROVAL === '0') return false;
    if (carriedCoins >= FLOWER_MIN_COINS) return true;
    return env.IRONMAN_LIVE_STAGE === '1' || env.MISC_FLOWER_APPROVAL === '1';
}

/** Coin budget to guarantee reaching 75% approval (96/127) via Flower Girl (p=0.5 per 15gp purchase). */
export function flowerApprovalCoinsTarget(approval?: number): number {
    if (approval !== undefined && approval >= MISC_APPROVAL_TARGET) return 0;
    const remaining = approval !== undefined ? Math.max(1, MISC_APPROVAL_TARGET - approval) : NEED;
    const purchases = Math.min(220, remaining * 2 + Math.max(40, Math.ceil(remaining * 1.45)));
    return purchases * FLOWER_COST_GP;
}

/** Minimum coin stock worth preferring Flower Girl over herb weeding for the remaining approval. */
export function flowerApprovalCoinsMin(approval?: number): number {
    if (approval !== undefined && approval >= MISC_APPROVAL_TARGET) return 0;
    if (approval === undefined) return FLOWER_MIN_COINS;
    const remaining = Math.max(1, MISC_APPROVAL_TARGET - approval);
    return Math.min(FLOWER_MIN_COINS, Math.max(FLOWER_COST_GP * 12, remaining * FLOWER_COST_GP * 2));
}

/** Exact coin amount to withdraw at Etceteria bank (0 if already funded, complete, or bank lacks minimum). */
export function flowerApprovalCoinsToWithdraw(
    carriedCoins: number,
    bankCoins: number,
    approval?: number,
): number {
    const target = flowerApprovalCoinsTarget(approval);
    if (target <= 0 || carriedCoins >= target) return 0;
    if (carriedCoins + bankCoins < flowerApprovalCoinsMin(approval)) return 0;
    return Math.min(bankCoins, target - carriedCoins);
}

/** Princess Astrid takes one gift. The pack can hold another: the bow that shot the monkey of Tai Bwo Wannai Trio. */
export const giftGiven = (before: number, now: number): boolean => now < before;

/**
 * Clicks the Flower Girl and waits for her first page. She also walks through the house north of her stand. While its door
 * is shut no route leads to her, and the click gets no answer, so the door opens first.
 */
export async function openFlowerGirl(q: Pick<Awaited<ReturnType<typeof openQuest>>, 'npc' | 'walk' | 'openDoor' | 'talkTo' | 'waitUntil' | 'dialogOpen'>): Promise<boolean> {
    const girl = q.npc(/flower girl/i);
    if (!girl) { await q.walk('to flower girl', [{ ...FLOWER_GIRL, tol: 2 }]); return false; }
    if (girl.reachable === false) await q.openDoor('flower girl door', FLOWER_GIRL_DOOR.x, FLOWER_GIRL_DOOR.z);
    await q.talkTo(girl);
    return q.waitUntil(() => q.dialogOpen(), 8);
}

/** The answer that ends her talk when a purchase did not land: a talk closed on her choice page has no other way out. */
export const FLOWER_LEAVE: RegExp[] = [/^no, thank you/i];
/** The ticks a sent purchase packet may take: a late server tick answers it, and a second send would run into its talk. */
export const FLOWER_LATE_TICKS = 4;
/** Whether the open page is the last one of a purchase, which the first burst ends on. */
export const flowerSold = (dialog: { isOpen?: boolean; allComponents?: readonly { text?: string }[] } | null | undefined): boolean =>
    !!dialog?.isOpen && !!dialog.allComponents?.some(c => /here you go/i.test(c.text ?? ''));

const STAGES = ['start', 'weed', 'peace', 'pen'];

export async function runQuestMisc(): Promise<void> {
const q = await openQuest({ cap: 4000, burst: true });
// The resume stage: %misc_quest plus the Astrid and approval flags (resume.ts miscJournalStage); 0 on a fresh start.
const RESUME = q.stageFrom('MI_STAGE');
const QV = RESUME - (RESUME % 10);
const supported = (RESUME % 10 & MISC_SUPPORTED) !== 0;
const courting = QV > 0 && (RESUME % 10 & MISC_AGREED) === 0;
const talks = miscPeaceTalks(QV, id => q.cnt(id));
const FROM = process.env.MI_FROM ?? (QV === 0 || courting ? 'start' : QV < 20 ? 'weed' : talks.treaty ? 'peace' : 'pen');
const from = (s: string) => STAGES.indexOf(FROM) <= STAGES.indexOf(s);
const useFlower = shouldUseFlowerApproval(q.cnt(ITEM.coins), process.env);
try {
    let questDone = false;
    const seen = new Set<string>();
    let weeded = 0;
    const off = q.s.onTick(() => {
        if (q.msgCount(/quest complete/i) > 0) questDone = true;
        for (const m of (q.st()?.gameMessages ?? [])) {
            if (m.type !== 0 || !/weed some herbs/i.test(m.text)) continue;
            const k = `${m.tick}:${m.text}`;
            if (!seen.has(k)) { seen.add(k); weeded++; }
        }
    });
    const x = () => q.pos()?.worldX ?? 0;
    const z = () => q.pos()?.worldZ ?? 0;
    const lv = () => q.lvl();
    const closeDlg = async (answers: RegExp[] = []) => { if (q.dialogOpen()) await q.converse(answers, () => !q.dialogOpen(), 20); };
    const stairs = (l: { id: number; x: number; z: number }) => q.findLoc((k: any) => Math.abs(k.x - l.x) <= 1 && Math.abs(k.z - l.z) <= 1 && /stair/i.test(k.name)) ?? l;
    const climb = async (label: string, l: { id: number; x: number; z: number }, re: RegExp, toLevel: number) => {
        await q.climb(label, () => stairs(l), re, () => lv() === toLevel, 5);
    };
    // Miscellania castle: level 1 <-> level 0 by the north stairs.
    const down = async () => { if (lv() === 0) return; await leave(true); await q.walk('to stairs n', [{ x: STAIRS_N.x - 1, z: STAIRS_N.z, tol: 1 }]); await climb('stairs down', STAIRS_N, /climb-down/i, 0); };
    const up = async () => { if (lv() === 1) return; await q.walk('to stairs n', [{ x: STAIRS_N.x - 1, z: STAIRS_N.z, tol: 1 }]); await climb('stairs up', STAIRS_N, /climb-up/i, 1); };
    // The throne room (x 2499-2510, z 3857-3863, level 1) has a door in its north wall (2506,3863) and one in its south
    // wall (2506,3857). Each op walks the player through and shuts it (~open_and_close_door); from outside the guard
    // within 1 tile is asked first until %misc_quest > 0 (misc_door_guard.rs2:1-8).
    const inRoom = () => lv() === 1 && z() >= 3857 && z() <= 3863;
    const pass = async (label: string, d: { x: number; z: number }, side: () => boolean) => {
        const inner = d.z;
        const outer = d.z === DOOR_N.z ? d.z + 1 : d.z - 1;
        await q.walk(`${label} approach`, [{ x: d.x, z: inRoom() ? inner : outer, tol: 0 }]);
        await q.step(label, async () => { await closeDlg(); const l = q.locAt(d.x, d.z); return l ? q.opLoc(l, q.opIndex(l, /open/i)) : q.waitTicks(1); }, side, 8, 6);
    };
    const throne = async () => {
        await up();
        if (inRoom()) return;
        if (z() >= 3864) await pass('throne door n', DOOR_N, inRoom);
        else await pass('throne door s', DOOR_S, inRoom);
    };
    const leave = async (north: boolean) => {
        if (!inRoom()) return;
        if (north) await pass('out door n', DOOR_N, () => z() >= 3864);
        else await pass('out door s', DOOR_S, () => z() <= 3856);
    };
    const king = async (label: string, pats: RegExp[], ok: () => boolean) => {
        await throne();
        await q.talk(label, /king vargas/i, pats, ok, KING, 120);
        await closeDlg();
    };
    const sigrid = async (label: string, pats: RegExp[], ok: () => boolean) => {
        await down();
        await q.walk('to etceteria', [{ x: SIG_STAIRS.x - 1, z: SIG_STAIRS.z, tol: 1 }]);
        await climb('sigrid stairs up', SIG_STAIRS, /climb-up/i, 1);
        // Her room's south door (loc 1512, north wall of 2615,3870) is shut on a fresh server and stays open once opened.
        if (!q.locAt(SIG_DOOR.x, SIG_DOOR.z) || q.shutAt(SIG_DOOR.x, SIG_DOOR.z)) {
            await q.walk('sigrid door', [{ ...SIG_DOOR, tol: 0 }]);
            await q.openDoor('sigrid door', SIG_DOOR.x, SIG_DOOR.z);
            await q.walk('sigrid room', [{ x: SIG_DOOR.x, z: SIG_DOOR.z + 1, tol: 0 }]);
        }
        await q.talk(label, /queen sigrid/i, pats, ok, SIGRID, 120);
        await closeDlg();
        if (!q.locAt(SIG_DOOR.x, SIG_DOOR.z) || q.shutAt(SIG_DOOR.x, SIG_DOOR.z)) {
            await q.walk('sigrid door out', [{ x: SIG_DOOR.x, z: SIG_DOOR.z + 1, tol: 0 }]);
            await q.openDoor('sigrid door out', SIG_DOOR.x, SIG_DOOR.z);
            await q.walk('sigrid landing', [{ ...SIG_DOOR, tol: 0 }]);
        }
        await q.walk('sigrid stairs top', [{ x: 2614, z: 3868, tol: 1 }]);
        await climb('sigrid stairs down', { id: 1740, x: 2614, z: 3867 }, /climb-down/i, 0);
    };
    const emote = async (label: string, comp: string, reply: RegExp) => {
        if (!q.near(ASTRID.x, ASTRID.z, 8)) await q.walk(`${label} spot`, [{ ...ASTRID, tol: 3 }]);
        await q.step(label, async () => { await closeDlg(); return q.s.direct({ type: 'clickComponent', componentId: componentId(comp), reason: 'SDK' }); }, () => q.sawText(reply), 6, 4);
        await closeDlg();
    };
    const give = async (label: string, item: number, reply: RegExp) => {
        const held = q.cnt(item);
        if (!held) await q.fail(`missing ${label} item ${item}`);
        const given = () => giftGiven(held, q.cnt(item));
        await q.step(label, async () => { await closeDlg(); const n = q.npc(/princess astrid/i); return n ? q.useOnNpc(item, n) : q.walk('astrid', [{ ...ASTRID, tol: 2 }]); },
            () => q.dialogOpen() || given(), 10, 4);
        await q.converse([/^yes$/i], () => given() && q.sawText(reply) && !q.dialogOpen(), 30);
        if (!given()) await q.fail(label);
        await closeDlg();
    };
    // One Astrid talk per call; stops on the reply that shows the answer counted (or the set's end).
    // @multi4miscrand shuffles options per seed, so talk uses empty patterns and lets regex matching pick the answer.
    const astrid = async (label: string, pats: RegExp[], ok: () => boolean) => {
        await q.talk(label, /princess astrid/i, pats, ok, ASTRID, 80, false, []);
        await closeDlg();
    };
    // A resume inside her sets skips each step that the server has counted.
    const varp = (id: number): number | undefined => (q.s as any).client?.varServ?.[id];
    const courted = (step: Parameters<typeof miscCourted>[0], n = 0) => courting && miscCourted(step, varp, n);
    const astridSet = async (n: 1 | 2 | 3, pats: RegExp[], replies: RegExp[], end?: RegExp) => {
        for (const [i, r] of replies.entries()) if (!courted(`answers${n}`, i)) await astrid(`astrid ${n} ${r.source}`, pats, () => q.sawText(r));
        if (end) await astrid(`astrid ${n} end`, pats, () => q.sawText(end));
    };

    if (from('start')) {
        // 1. The door guard grants the audience (misc_door_guard.rs2:24-30); King Vargas: "If I may be so bold..." (10).
        // The door op asks the guard within 1 tile (misc_door_guard.rs2:1-8).
        if (!courting) {
        await q.walk('to throne door', [{ x: DOOR_N.x, z: DOOR_N.z + 1, tol: 0 }]);
        for (let i = 0; i < 4 && !q.sawText(/then you may pass/i); i++) {
            await q.guard('door guard');
            const d = q.locAt(DOOR_N.x, DOOR_N.z);
            if (d) await q.opLoc(d, q.opIndex(d, /open/i));
            await q.waitUntil(() => q.dialogOpen(), 10);
            await q.converse([], () => q.sawText(/then you may pass/i) && !q.dialogOpen(), 60);
        }
        if (!q.sawText(/then you may pass/i)) await q.fail('door guard');
        await throne();
        await king('king 1', [/if i may be so bold/i], () => q.sawText(/convince my daughter/i));
        q.milestone(10);
        } else await up();
        // 2. Princess Astrid (her room north of the throne room). Set 1: flowers, the dance, 3 answers (20).
        await leave(true);
        await q.walk('to astrid', [{ ...ASTRID, tol: 2 }]);
        if (!courted('set1')) await astrid('astrid start', [], () => q.sawText(/if you impress me enough/i));
        if (!courted('flowers')) await give('flowers', ITEM.flowers, /they're lovely/i);
        if (!courted('dance')) await emote('dance', EMOTE.dance, /you dance well/i);
        if (!courted('set2')) await astridSet(1, [/archery is a noble art/i, /^hahahaha!?$/i, /he's been very helpful/i],
            [/glad you agree/i, /wouldn't hit you as well/i, /wise decision/i], /call me 'princess'/i);
        q.milestone('astrid1');
        // Set 2: the bow, 3 answers (30).
        if (!courted('bow')) await give('bow', ITEM.bow, /it's lovely/i);
        if (!courted('set3')) await astridSet(2, [/quite fond of it myself/i, /sounds like a good idea/i, /what happened next/i],
            [/shares my interests/i, /that sounds like a good idea/i, /neither of us have an army/i], /onto the shortlist/i);
        q.milestone('astrid2');
        // Set 3: the blow kiss, 3 answers, the ring (40).
        if (!courted('kiss')) await emote('kiss', EMOTE.kiss, /you flatter me/i);
        await astridSet(3, [/what a great bard he makes/i, /much opportunity to/i, /lovely little country/i],
            [/quite the bard, he is/i, /take me with you sometime/i, /glad you like it/i]);
        await give('ring', ITEM.ring, /thought you'd never ask/i);
        q.milestone('astrid3');
        await down();
    }
    // 3. The approval: weed the herbs by the castle until 64 have counted (approval 32 -> 96 on a fresh start), or until
    // the gardener says the approval is full. At full approval weed_herbs.rs2 returns before "You swing your sickle": the
    // gardener says so only when he stands by his spawn, so 3 clicks in a row with no swing also count. A resume does not
    // know the approval (it decays each day, managing_miscellania.rs2:181-182): with check, it re-reads the journal every
    // 3 weeds and stops when the stage-90 support line is gone (misc_journal.rs2:110-124).
    const weed = async (check: boolean) => {
        let support = false, checked = weeded;
        const enough = () => (check ? support : weeded >= NEED);
        let swings = q.msgCount(/you swing your sickle/i), noSwing = 0;
        const full = () => q.sawText(/don't trouble yourself further/i) || noSwing >= 3;
        await down();
        // Inside the fence: 2523,3851 is the far side of the castle wall, where every herb has no route and each
        // refused click costs about a minute. The way in is the fence's north-east corner (2530,3855).
        await q.walk('to herbs', [{ x: 2527, z: 3852, tol: 1 }]);
        const t1 = q.T();
        let target: { id: number; x: number; z: number } | null = null;
        let sent = 0, lastCount = weeded, idle = 0;
        while (!enough() && !full() && q.T() - t1 < 1200) {
            await q.guard('weeding');
            if (check && weeded - checked >= 3) {
                checked = weeded;
                const stage = await readQuestJournalStage(q as never, 'misc', /Throne of Miscellania/i, miscJournalStage);
                support = stage === 100 || (stage !== undefined && (stage % 10 & MISC_SUPPORTED) !== 0);
                continue;
            }
            if (q.dialogOpen()) { await closeDlg(); continue; }
            if (weeded !== lastCount) { lastCount = weeded; target = null; idle = 0; }
            const locs = q.st()?.nearbyLocs ?? [];
            const prevTarget: { id: number; x: number; z: number } | null = target;
            const active: any = prevTarget && locs.find((l: any) => l.id === prevTarget.id && l.x === prevTarget.x && l.z === prevTarget.z && HERBS.includes(l.id));
            const herb: any = active ?? locs
                .filter((l: any) => HERBS.includes(l.id) && l.distance <= 12 && l.reachable !== false)
                .sort((a: any, b: any) => {
                    const da = Math.max(Math.abs(a.x - x()), Math.abs(a.z - z()));
                    const db = Math.max(Math.abs(b.x - x()), Math.abs(b.z - z()));
                    const ca = Math.abs(a.x - 2527) + Math.abs(a.z - 3851);
                    const cb = Math.abs(b.x - 2527) + Math.abs(b.z - 3851);
                    return da - db || ca - cb;
                })[0];
            if (!herb) { await q.walk('herbs', [{ x: 2527, z: 3851, tol: 2 }]); continue; }
            if (!active || ++idle > 10) {
                idle = 0;
                target = { id: herb.id, x: herb.x, z: herb.z };
                sent++;
                const now = q.msgCount(/you swing your sickle/i);
                noSwing = now > swings ? 0 : noSwing + 1;
                swings = now;
                await q.opLoc(herb, q.opIndex(herb, /weed|clear|pick/i));
            }
            await q.waitTicks(1);
        }
        console.log(`WEED weeded=${weeded} clicks=${sent} ticks=${q.T() - t1} check=${check} support=${support}`);
        if (!enough() && !full()) await q.fail('weeding');
        q.milestone('approval');
    };
    const approvalNow = (): number | undefined => readMiscApproval((q.s as any).client);
    let bankChecked = false;
    let approvalDone = false;
    const ensureFlowerCoins = async (): Promise<boolean> => {
        const cur = approvalNow();
        if (cur !== undefined && cur >= MISC_APPROVAL_TARGET) return true;
        const target = flowerApprovalCoinsTarget(cur);
        if (q.cnt(ITEM.coins) >= target) return true;
        if (bankChecked) return q.cnt(ITEM.coins) >= flowerApprovalCoinsMin(cur);
        bankChecked = true;
        await down();
        await q.walk('to misc bank', [{ x: MISC_BANK.x, z: MISC_BANK.z, tol: 0 }]);
        const opened = await ensureBankOpen(q.s, { targetBank: MISC_BANK, timeoutTicks: 10 });
        if (!opened.ok) return q.cnt(ITEM.coins) >= flowerApprovalCoinsMin(cur);
        const bankItems = q.st()?.bank?.items ?? [];
        const bankCoins = countById(bankItems, ITEM.coins);
        const need = flowerApprovalCoinsToWithdraw(q.cnt(ITEM.coins), bankCoins, cur);
        const reserves = envReserveCounts();
        const freeAfterCoins = 28 - q.inv().length - (need > 0 && q.cnt(ITEM.coins) === 0 ? 1 : 0);
        const exitRunes = miscExitCamelotWithdraw({
            liveStage: process.env.IRONMAN_LIVE_STAGE === '1',
            magicLevel: q.st()?.skills?.find((k: any) => k.name === 'Magic')?.baseLevel ?? 1,
            heldLaws: q.cnt(MISC_LAW_RUNE),
            heldAirs: q.cnt(MISC_AIR_RUNE),
            bankLaws: Math.max(0, countById(bankItems, MISC_LAW_RUNE) - (reserves?.lawrune ?? 0)),
            bankAirs: Math.max(0, countById(bankItems, MISC_AIR_RUNE) - (reserves?.airrune ?? 0)),
            freeSlots: freeAfterCoins,
        });
        const batch: { id: number; amount: number }[] = [];
        if (need > 0) batch.push({ id: ITEM.coins, amount: need });
        batch.push(...exitRunes);
        if (batch.length > 0) {
            await withdrawBatchFast(q.s, batch);
        }
        await leaveBank(q.s);
        await bankShut(q.s);
        console.log(`MISC_BANK coins=${q.cnt(ITEM.coins)} bankCoins=${bankCoins} withdrew=${need} approval=${cur ?? 'unknown'}`);
        return q.cnt(ITEM.coins) >= flowerApprovalCoinsMin(cur);
    };
    // Flower Girl approval (flower_girl.rs2:1-30): 0 p_delay, 15gp per purchase, 50% +1 approval, 2.0 ticks/purchase
    // by bursting pages 1..5 on Tick A and chaining RESUME + OPNPC1 on Tick B; stops at exact varp 361 approval >= 96.
    const buyFlowerApproval = async (check: boolean): Promise<boolean> => {
        const c: any = (q.s as any).client;
        if (typeof c?.writeOpcode !== 'function' || !c.out) return false;
        const startApproval = approvalNow();
        if (startApproval !== undefined && startApproval >= MISC_APPROVAL_TARGET) {
            approvalDone = true;
            q.milestone('approval');
            return true;
        }
        if (q.cnt(ITEM.coins) < flowerApprovalCoinsMin(startApproval) && !bankChecked) {
            await ensureFlowerCoins();
        }
        if (q.cnt(ITEM.coins) < FLOWER_COST_GP) return false;
        await down();
        await q.walk('to flower girl', [{ ...FLOWER_GIRL, tol: 2 }]);
        const t1 = q.T();
        let bought = 0, checked = 0, stalls = 0, support = false;
        const enough = (): boolean => {
            const cur = approvalNow();
            if (cur !== undefined) return cur >= MISC_APPROVAL_TARGET;
            return check ? support : bought >= FLOWER_FALLBACK_PURCHASES;
        };
        const girlNpc = () => q.npc(/flower girl/i);
        while (!enough() && q.cnt(ITEM.coins) >= FLOWER_COST_GP && q.T() - t1 < 900 && stalls < 10) {
            await q.guard('flower girl');
            if (approvalNow() === undefined && check && bought - checked >= 12) {
                checked = bought;
                await closeDlg(FLOWER_LEAVE);
                const stage = await readQuestJournalStage(q as never, 'misc', /Throne of Miscellania/i, miscJournalStage);
                support = stage === 100 || (stage !== undefined && (stage % 10 & MISC_SUPPORTED) !== 0);
                if (support) break;
            }
            if (!q.dialogOpen()) {
                if (!(await openFlowerGirl(q))) { stalls++; continue; }
            }
            for (const tok of FLOWER_PURCHASE_PLAN) {
                if (tok === 'R') { c.writeOpcode(ClientProt.RESUME_PAUSEBUTTON); c.out.p2(c.chatModalId !== -1 ? c.chatModalId : 0); }
                else { c.writeOpcode(ClientProt.IF_BUTTON); c.out.p2(tok); }
            }
            c.flush?.();
            await q.waitTicks(1);
            if (!(await q.waitUntil(() => flowerSold(q.s.sdk.getState()?.dialog), FLOWER_LATE_TICKS))) { stalls++; await closeDlg(FLOWER_LEAVE); continue; }
            const coinsBefore = q.cnt(ITEM.coins);
            const curBefore = approvalNow();
            const chainNext = coinsBefore >= FLOWER_COST_GP * 2
                && (curBefore !== undefined ? curBefore < MISC_APPROVAL_TARGET - 1 : (!check && bought + 1 < FLOWER_FALLBACK_PURCHASES));
            const n = girlNpc();
            const adj = !!n && Math.abs(n.x - x()) + Math.abs(n.z - z()) === 1;
            c.writeOpcode(ClientProt.RESUME_PAUSEBUTTON);
            c.out.p2(c.chatModalId !== -1 ? c.chatModalId : 0);
            if (chainNext && n && adj) {
                c.writeOpcode(ClientProt.OPNPC1);
                c.out.p2(n.index);
                c.flush?.();
            } else {
                c.flush?.();
                if (chainNext && n) await q.talkTo(n);
            }
            await q.waitTicks(1);
            if (await q.waitUntil(() => q.cnt(ITEM.coins) < coinsBefore, FLOWER_LATE_TICKS)) { bought++; stalls = 0; }
            else { stalls++; await closeDlg(FLOWER_LEAVE); }
        }
        await closeDlg(FLOWER_LEAVE);
        // Overflow flowers drop on the player's tile (InvOps.ts); release them so takeOverflow never picks them up.
        q.overflow.release(new Set([ITEM.flowers]));
        const endApproval = approvalNow();
        console.log(`FLOWERS bought=${bought} ticks=${q.T() - t1} approval=${startApproval ?? '?'}->${endApproval ?? '?'} coinsLeft=${q.cnt(ITEM.coins)} stalls=${stalls}`);
        if (!enough()) return false;
        approvalDone = true;
        q.milestone('approval');
        return true;
    };
    const wantApproval = RESUME === 0 || process.env.MI_FROM ? from('weed') : resumeWantsApproval(approvalNow(), QV, supported);
    if (wantApproval && !useFlower) {
        await weed(RESUME > 0);
        approvalDone = true;
    }
    if (from('peace')) {
        // 4. The peace: Sigrid (20), the King (30), Sigrid (40), Brand's anthem (50), Ghrim's (60), Sigrid's treaty (70).
        if (QV < 20) {
            await sigrid('sigrid 1', [], () => q.sawText(/officially recognise etceteria/i));
            q.milestone(20);
            if (useFlower && wantApproval && !approvalDone) await ensureFlowerCoins();
        }
        if (QV < 30) {
            await king('king 2', [], () => q.sawText(/better anthems/i));
            q.milestone(30);
        }
        if (QV < 40) {
            await sigrid('sigrid 2', [], () => q.sawText(/find a bard/i));
            q.milestone(40);
        }
        if (talks.brand) {
            // Brand's room is south of the throne room: up by the south stairs. A resume at 40 to 60 starts on level 1 by
            // the throne room, so it goes down first.
            if (QV >= 40) await down();
            await q.walk('to stairs s', [{ x: STAIRS_S.x - 1, z: STAIRS_S.z, tol: 1 }]);
            await climb('stairs s up', STAIRS_S, /climb-up/i, 1);
            // Two shut doors the planner treats as open: the landing's north door (2506,3851) and Brand's east door (2504,3853).
            if (q.shutAt(2506, 3851)) {
                await q.walk('brand landing', [{ x: 2506, z: 3851, tol: 0 }]);
                await q.openDoor('brand landing door', 2506, 3851);
            }
            if (q.shutAt(2504, 3853)) {
                await q.walk('brand corridor', [{ x: 2505, z: 3853, tol: 0 }]);
                await q.openDoor('brand door', 2504, 3853);
            }
            await q.talk(QV < 50 ? 'brand' : 'brand again', /prince brand/i, [], () => q.has(ITEM.anthemBad) && q.sawText(/don't mention it/i), BRAND, 120);
            await closeDlg();
            if (q.shutAt(2504, 3853)) {
                await q.walk('brand door out', [{ x: 2504, z: 3853, tol: 0 }]);
                await q.openDoor('brand door out', 2504, 3853);
            }
            if (q.shutAt(2506, 3851)) {
                await q.walk('brand corridor out', [{ x: 2505, z: 3853, tol: 0 }]);
                await q.openDoor('brand landing door out', 2506, 3851);
            }
            q.milestone(50);
        }
        if (talks.ghrim) {
            await throne();
            await q.talk(QV < 60 ? 'ghrim' : 'ghrim again', /advisor ghrim/i, [/what am i meant to be doing/i], () => q.has(ITEM.anthemGood) && q.sawText(/negotiating peace/i), GHRIM, 120);
            await closeDlg();
            q.milestone(60);
        }
        if (talks.treaty) {
            await sigrid(QV < 70 ? 'sigrid 3' : 'sigrid again', [], () => q.has(ITEM.treaty));
            q.milestone(70);
        }
    }
    if (from('pen')) {
        // 5. The King takes the treaty (80); Derrik makes the nib from the iron bar; the nib on the logs is the pen; the
        // King signs (90) and, with Astrid's yes and the approval, queues the completion.
        if (QV < 80) {
            await king('king 3', [], () => !q.has(ITEM.treaty) && q.sawText(/pen large enough/i));
            q.milestone(80);
        }
        if (QV < 90 && !q.has(ITEM.pen)) {
            if (!q.has(ITEM.nib)) {
                await down();
                await q.walk('to derrik', [{ x: DERRIK.x, z: DERRIK.z - 2, tol: 2 }]);
                await q.talk('derrik', /derrik/i, [/slightly strange request/i], () => q.has(ITEM.nib), DERRIK, 80);
                await closeDlg();
            }
            await q.step('pen', async () => { await closeDlg(); return q.useOnItem(ITEM.nib, ITEM.logs); }, () => q.has(ITEM.pen), 6, 4);
            q.milestone('pen');
        }
        if (useFlower && wantApproval && !approvalDone) {
            const okFlowers = await buyFlowerApproval(RESUME > 0);
            if (!okFlowers) {
                await weed(RESUME > 0);
                approvalDone = true;
            }
        }
        // Below 75 % approval the King refuses (king_vargas.rs2:148-151): a resume that skipped the weeding weeds now.
        const refused = () => q.sawText(/not yet very supportive/i);
        await king('king 4', [], () => questDone || refused());
        if (!questDone && refused()) {
            const okFlowers = useFlower && q.cnt(ITEM.coins) >= FLOWER_COST_GP * 12 ? await buyFlowerApproval(true) : false;
            if (!okFlowers) await weed(true);
            await king('king 4 again', [], () => questDone);
        }
        await q.waitUntil(() => questDone, 10);
    }
    off();
    if (!questDone) await q.fail('no quest complete message');
    q.milestone(100);
    if (process.env.IRONMAN_LIVE_STAGE === '1') {
        const flowerSlots = q.inv().filter((it: any) => it.id === ITEM.flowers).map((it: any) => it.slot as number);
        if (flowerSlots.length > 0) {
            await dropSlotsBurst(a => q.s.direct(a), flowerSlots, { step: () => q.waitTicks(1) });
            q.overflow.release(new Set([ITEM.flowers]));
        }
        let landedMainland = false;
        if (shouldMiscExitCamelotTele({
            magicLevel: q.st()?.skills?.find((k: any) => k.name === 'Magic')?.baseLevel ?? 1,
            laws: q.cnt(MISC_LAW_RUNE),
            airs: q.cnt(MISC_AIR_RUNE),
        })) {
            await q.teleport('camelot teleport', 'magic:camelot_teleport', MISC_CAMELOT_DEST.x, MISC_CAMELOT_DEST.z, { noWalkFallback: true });
            landedMainland = q.near(MISC_CAMELOT_DEST.x, MISC_CAMELOT_DEST.z, 10) && lv() === 0;
        }
        if (!landedMainland) {
            // The next gather starts on the mainland. Leave the two shut throne-room doors
            // through the quest's verified stairs before asking the walker for the pier.
            await down();
            const boat = loadTravel().find(t => t.id === 'npc:misc_sailor:rellekka@2581,3847');
            if (!boat?.from || boat.coins !== 0) throw Error('Miscellania return crossing unavailable');
            await q.walk('return to Sailor Fjord', [{ x: boat.from.x, z: boat.from.z, tol: 2 }]);
            const sailing = await walkRoute(q.s, [{ kind: 'travel', travel: boat, at: boat.from, to: boat.to }], { maxRetriesPerLeg: 1, legTimeoutTicks: 100 });
            if (!sailing.ok || !q.near(boat.to.x, boat.to.z, 8) || lv() !== 0) throw Error('Rellekka landing unobserved');
        }
    }
    await q.end(true, 'qp=1');
} catch (e) {
    await q.fail(`error ${(e as Error).message}`);
}
}

if (import.meta.main || !!(globalThis as { QUEST_SESSION?: unknown }).QUEST_SESSION) {
    await runQuestMisc();
}

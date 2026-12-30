// Dwarf Cannon from preset quest_dwarfcannon (2572,3464,0 beside the Dwarf Commander; Haggis levels after Waterfall:
// Crafting and Smithing 99, Magic 99, Hitpoints 97; 8 lobsters, 2 law + 8 air + 1 water runes). Reward at 25x: 18,750
// Crafting XP and 1 QP (quest_mcannon.rs2:24-26), plus 30 Crafting XP per cannon part.
// Server truth: vendor/rs-sdk/server/content/scripts/quests/quest_mcannon/scripts/*.rs2 (%mcannon 0..11).
// Loc spots come from the maps (m39_54, m40_53, m40_54, m40_153, m47_53 .jm2); ids from pack/loc.pack, obj.pack.
// The SDK state has no varps, so each MILESTONE is printed on the observed effect of the step that sets the varp.
// Random parts (handled): a railing fix rolls stat_random(crafting, 60, 150) and a fail cuts for stat_base(hp)/10, max 3
// (railings.rs2:72-91); a cannon inspect or repair rolls stat_random(smithing, 80, 300) | stat_random(crafting, 80, 350)
// (mcannon_broken_cannon.rs2:89-96). Each roll is retried until it lands.
//   Falador teleport to Nulodion (154 tiles) and Camelot teleport back (265 tiles), or caller-provided travel hooks.
import { accountOf, finish, getWorld, openBot } from '../../packages/core/src/bot';
import { mealIds } from '../../packages/core/src/meals';
import type { Session } from '../../packages/core/src/inprocess';
import { holdSessionEater } from '../../packages/core/src/sustain';
import { waitTicks, waitUntil } from '../../packages/core/src/ticks';
import { goTo, sessionWalker, walkPath, type PathPoint } from '../../packages/core/src/walk';
import { componentId } from '../../packages/core/src/logout';
import { messageTally } from '../../packages/core/src/message-tally';
import { countById } from '../../packages/core/src/inventory-count';
import { watchQuestOverflow, type QuestOverflow } from '../../packages/workers/src/quest/overflow-pickup';
import { journalText, readQuestJournalStage } from '../../packages/core/src/quest-journal';
import { questFlags } from '../../packages/core/src/quest-status';

const LOC = {
    towerLadder: { id: 1747, x: 2570, z: 3441 },     // ladders.rs2:52, 0_40_53_10_49 (needs %mcannon >= 2)
    towerLadder1: { id: 1747, x: 2570, z: 3443 },    // level 1 -> 2
    towerTop2: { id: 1746, x: 2570, z: 3443 },       // level 2 -> 1
    towerTop1: { id: 1746, x: 2570, z: 3441 },       // level 1 -> 0
    cave: { id: 2, x: 2622, z: 3392 },               // mcannoncave: teleport to 2620,9797
    crate: { id: 1, x: 2571, z: 9850 },              // mcannoncrateboy
    mud: { id: 13, x: 2621, z: 9796 },               // mcanmudpile: back to 2623,3391
    shedDoor: { id: 4, x: 2576, z: 3461 },           // mcannondoor1 (needs %mcannon >= 6)
    nulodionDoor: { id: 3, x: 3015, z: 3453 },       // mcannondoor (needs %mcannon >= 9), west wall of the porch
    cannon: { id: 5, x: 2577, z: 3461 },             // broken_multicannon
};
// The six broken railings, mcannonrailing1-6 (loc 15-20), far end first, so the last one is beside the commander.
const RAILINGS = [
    { id: 15, x: 2556, z: 3475 }, { id: 16, x: 2558, z: 3472 }, { id: 17, x: 2557, z: 3464 },
    { id: 18, x: 2559, z: 3462 }, { id: 19, x: 2564, z: 3460 }, { id: 20, x: 2572, z: 3460 },
];
const ITEM = { remains: 0, toolkit: 1, notes: 3, mould: 4, railing: 14, lobster: 379 };
const PARTS = ['Pipe', 'Barrel', 'Axle', 'Shaft'];
const LAWGOF = { x: 2571, z: 3463 };
const NULODION = { x: 3011, z: 3453 };
const LUMBRIDGE = { x: 3222, z: 3218 };
const PROTECT_FROM_MELEE = 14;
const TRACE = process.env.DC_TRACE === '1';

export type DwarfCannonTravelCtx = {
    s: Session;
    walk: (label: string, pts: PathPoint[]) => Promise<void>;
    step: (label: string, send: () => unknown, ok: () => boolean, ticks?: number, tries?: number) => Promise<void>;
    teleport: (label: string, comp: string, x: number, z: number) => Promise<void>;
    near: (x: number, z: number, r: number) => boolean;
    loc: typeof LOC;
    nulodion: typeof NULODION;
    lawgof: typeof LAWGOF;
};

export interface DwarfCannonOptions {
    bot?: string;
    session?: Session;
    cap?: number;
    from?: number;
    eatAt?: number;
    stop?: () => boolean;
    protectCaveMelee?: boolean;
    travelToNulodion?: (ctx: DwarfCannonTravelCtx) => Promise<void>;
    travelBackFromNulodion?: (ctx: DwarfCannonTravelCtx) => Promise<void>;
}

// The hitpoints one failed railing roll cuts: stat_base(hp)/10, at least 1 and at most 3 (railings.rs2:72-91).
export const railingCut = (baseHp: number): number => Math.min(3, Math.max(1, Math.floor(baseHp / 10)));
// Why the next railing roll must not go out: with no meal in the pack, a hitpoint level that a failed roll takes to 1
// or below. A 10-hitpoint account with one lobster cut itself to death in 12 failed rolls.
export const railingRefusal = (hp: number, baseHp: number, meal: boolean): string | undefined =>
    !meal && hp <= railingCut(baseHp) + 1 ? `low hp ${hp} of ${baseHp}, no food` : undefined;

// The commander's first talk is done when he gave railings: a railing came into the pack, or his "gives you six
// railings" page showed. inv_add drops the railings that do not fit on the floor (InvOps.ts INV_ADD), so a pack with
// fewer than 6 free slots never holds 6. A railing fix only reads the quest bits and its inv_del removes no railing
// when none is held (railings.rs2), so the quest needs no railing in the pack, and the overflow step leaves the dropped
// railings on the floor (it would spend a meal and a pickup on each).
// An account that took the railings in an earlier run gets "How are you doing with those railings?" instead
// (lawgof2.rs2 lawgof2_how_goes_fixing_those_fences, with one more railing when it holds none): the quest is past
// the first talk, so that page also ends it.
export const railingsGiven = (railings0: number, railings: number, sawGive: boolean): boolean => sawGive || railings > railings0;
export const GIVE_RAILINGS = /gives you six railings|replace them with these new ones|how are you doing with those railings/i;

// The banks where a start far from the commander takes the teleport runes: Ardougne North, and Seers' Village beside
// the Camelot Teleport landing. Live IronKilt began the quest at the landing after Legends with laws and airs but no
// water rune (legends-helpers.ts shiloSwapLoadout 'E'), skipped the Falador Teleport and walked 382 ticks to Nulodion.
// The bank with the shortest detour on the way to the commander (Chebyshev tiles) is taken when the detour is at most
// RUNE_BANK_DETOUR tiles: about 60 running ticks, against the 295 ticks that the teleport saves (bench
// extra:dwarfcannon-camelot-no-water: 386 ticks from the commander to Nulodion on foot, 91 with the teleport).
export const RUNE_BANKS = [{ x: 2615, z: 3332 }, { x: 2726, z: 3492 }] as const;
export const RUNE_BANK_DETOUR = 120;
/** Dwarf Cannon needs 2 laws (Falador + Camelot), 8 airs (3 + 5), and 1 water for the Nulodion round-trip. */
export const needsDwarfCannonTeleRunes = (counts: { law: number; air: number; water: number }): boolean =>
    counts.law < 2 || counts.air < 8 || counts.water < 1;
/** The runes of one Ardougne Teleport, and the air runes of a Camelot Teleport: the planner takes the shorter way of the two. */
export const FAR_CAST = { law: 2, air: 5, water: 2 } as const;
/** The late rows keep one law rune back from the walker (WALK_RESERVE_COUNTS), so a cast needs one more in the pack. */
const LAW_HELD_BACK = 1;
/**
 * The runes that the quest takes from the bank. LEGS_CAST=1 adds an Ardougne Teleport for the row after it: the toad's legs of
 * Tai Bwo Wannai Trio lie in the Gnome Stronghold, a walk of about 310 tiles from the Ardougne bank.
 */
export const cannonRunes = (legsCast: boolean): { law: number; air: number; water: number } =>
    legsCast ? { law: 2 + FAR_CAST.law + LAW_HELD_BACK, air: 8, water: 1 + FAR_CAST.water } : { law: 2, air: 8, water: 1 };
/** True when the pack pays a teleport to the commander on top of the runes of `need`. */
export const castsToCommander = (held: { law: number; air: number; water: number }, need: { law: number; air: number; water: number }, tiles: number): boolean =>
    tiles > 250 && held.law >= need.law + FAR_CAST.law && held.air >= need.air + FAR_CAST.air && held.water >= need.water + FAR_CAST.water;
// Where talk() walks before its click. The double gate at 2567-2568,3458 shuts by itself. Then the commander is in view
// from the tower side, but no route leads to him, and the client sends nothing. walkPath opens the gate on the way.
export const talkApproach = (person: { reachable?: boolean } | undefined, home: { x: number; z: number }): { x: number; z: number; tol: number } | undefined =>
    !person ? { ...home, tol: 6 } : person.reachable === false ? { ...home, tol: 1 } : undefined;
export const runeBankFor = (x: number, z: number, lawgof: { x: number; z: number }): { x: number; z: number } | undefined => {
    const d = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
    const at = { x, z };
    if (d(at, lawgof) <= 60) return undefined;
    const detour = (b: { x: number; z: number }) => d(at, b) + d(b, lawgof) - d(at, lawgof);
    return RUNE_BANKS.filter(b => detour(b) <= RUNE_BANK_DETOUR).sort((a, b) => detour(a) - detour(b))[0];
};
// True when a level-0 goal needs multimodal world travel (ladders, ships or teleports) rather than a same-floor ground corridor.
export const needsWorldRoute = (
    p: { worldX: number; worldZ: number; level: number } | null | undefined,
    goal: { x: number; z: number },
): boolean => {
    if (!p) return false;
    if (p.level !== 0) return true;
    const onKaramja = p.worldX >= 2700 && p.worldX <= 2965 && p.worldZ >= 2880 && p.worldZ <= 3260;
    const goalOnKaramja = goal.x >= 2700 && goal.x <= 2965 && goal.z >= 2880 && goal.z <= 3260;
    return onKaramja !== goalOnKaramja;
};

// The %mcannon stage that the journal shows (mcannon_journal.rs2), and whether the step of that stage is done: the six
// railings fixed at 1, the remains held at 2. Stages 6 and 7 share one line and read as 6. Benches:
// extra:dwarfcannon-resume-1 (from Lumbridge), extra:dwarfcannon-resume-2, extra:dwarfcannon-resume-5, extra:dwarfcannon-resume-7 and extra:dwarfcannon-resume-7-fixed.
export type DwarfCannonJournal = { stage: number; done: boolean };
export function dwarfcannonJournal(body: string): DwarfCannonJournal | undefined {
    const text = journalText(body);
    const at = (stage: number, done = false): DwarfCannonJournal => ({ stage, done });
    if (/QUEST COMPLETE!/i.test(text)) return at(11);
    if (/I've spoken to Nulodion/i.test(text)) return at(10);
    if (/The Commander asked me to find Nulodion/i.test(text)) return at(9);
    if (/I've fixed the broken multicannon/i.test(text)) return at(8);
    if (/The Commander has asked me to fix the multicannon/i.test(text)) return at(6);
    if (/I have rescued the dwarf child/i.test(text)) return at(5);
    if (/Next I need to find the Dwarf child/i.test(text)) return at(4);
    if (/He sent me to find the Goblin base/i.test(text)) return at(3);
    if (/I should take them back to the Commander/i.test(text)) return at(2, true);
    if (/asked me to check up on his guards at the watchtower/i.test(text)) return at(2);
    if (/I should report back to the Commander/i.test(text)) return at(1, true);
    if (/My first task is to fix the broken railings/i.test(text)) return at(1);
    if (/I can start this quest by speaking to the Commander of the Black Watch/i.test(text)) return at(0);
    return undefined;
}

/** The shed of the broken cannon, east of its door (west wall of 2576,3461). */
export const inShed = (p: { worldX: number; worldZ: number; level: number } | null | undefined): boolean =>
    !!p && p.level === 0 && p.worldX >= 2576 && p.worldX <= 2580 && p.worldZ >= 3460 && p.worldZ <= 3463;

type CannonHandoff<T> = { QUEST_SESSION?: T; QUEST_SESSION_TAKEN?: () => void };
export function takeCannonSession<T>(caller: T | undefined, handoff: CannonHandoff<T>) {
    if (caller) return caller;
    const staged = handoff.QUEST_SESSION;
    if (staged) handoff.QUEST_SESSION_TAKEN?.();
    return staged;
}

export async function runDwarfCannon(opts: DwarfCannonOptions = {}): Promise<{ ok: boolean; craftingXp: number; detail: string }> {
const owned = !opts.session;
const CAP = opts.cap ?? 3000;
const EAT_AT = opts.eatAt ?? 40;
const FROM_SET = opts.from ?? (process.env.FROM !== undefined ? Number(process.env.FROM) : undefined);
const s = takeCannonSession(opts.session, opts.bot ? {} : globalThis as CannonHandoff<Session>)
    ?? await openBot(opts.bot ?? process.argv[2]!);
// A quest session uses explicit healing thresholds. Release on exit when sharing a caller session.
const eatHold = holdSessionEater(s.sdk);
let off: (() => void) | undefined;
let overflow: QuestOverflow | undefined;
try {
    if (owned) await waitTicks(s, 3);
    const st = (): any => s.sdk.getState();
    const pos = (): any => st()?.player;
    const inv = (): any[] => st()?.inventory ?? [];
    const hp = (): number => s.sdk.getSkill('Hitpoints')?.level ?? 0;
    const xp = (k: string): number => s.sdk.getSkillXp(k) ?? 0;
    const cnt = (id: number): number => countById(inv(), id);
    const has = (id: number): boolean => cnt(id) > 0;
    const cheb = (x: number, z: number): number => { const p = pos(); return p ? Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) : 999; };
    const near = (x: number, z: number, r: number): boolean => cheb(x, z) <= r;
    const lvl = (): number => pos()?.level ?? -1;
    const dialogOpen = (): boolean => !!s.sdk.getDialog()?.isOpen;
    const sawText = (re: RegExp): boolean => {
        const d: any = s.sdk.getDialog();
        if (d?.text && re.test(d.text)) return true;
        return (st()?.recentDialogs ?? []).some((e: any) => re.test((e.text ?? []).join(' ')));
    };
    // Counts every game message seen, past the client's 50-message window; the tick hook reads it each tick.
    const tally = messageTally(() => st()?.gameMessages);
    const pullMessages = tally.pull, msgCount = tally.count;

    // Auto retaliate off (controls:com_3): a goblin hit never turns a walk or a loc click into a fight.
    await s.direct({ type: 'clickComponent', componentId: 151, reason: 'SDK' });
    const craft0 = xp('Crafting');
    const SK = ['Attack', 'Strength', 'Defence', 'Hitpoints', 'Ranged', 'Prayer', 'Magic', 'Crafting', 'Smithing'];
    const xp0: Record<string, number> = Object.fromEntries(SK.map(k => [k, xp(k)]));
    const p0 = pos();
    const life0 = p0?.lifeId;
    const respawn0 = p0?.respawnCount ?? 0;
    const t0 = s.tick();
    const T = (): number => s.tick() - t0;
    let died = false;
    let hpMin = hp();
    let eats = 0;
    let last = p0;
    let railTries = 0, railFails = 0, inspectFails = 0, repairFails = 0, walkTicks = 0;
    const jumps: string[] = [];
    let lastTrace = '';
    const done = new Set<string>();
    const milestone = (step: string | number): void => {
        const k = String(step);
        if (done.has(k)) return;
        done.add(k);
        console.log(`MILESTONE ${k} ${T()}`);
    };

    const halted = (): boolean => died || !!opts.stop?.();
    off = s.onTick(() => {
        pullMessages();
        const p = pos();
        const h = hp();
        if (h > 0 && h < hpMin) {
            hpMin = h;
            if (h <= 50) console.log(`WARN hp ${h} at ${T()} ${p?.worldX},${p?.worldZ},${p?.level}`);
        }
        if (p?.isDead || (p && p.respawnCount > respawn0) || (p && life0 !== undefined && p.lifeId !== life0)) died = true;
        if (p && last && Math.max(Math.abs(p.worldX - last.worldX), Math.abs(p.worldZ - last.worldZ)) > 20) {
            jumps.push(`${T()}:${last.worldX},${last.worldZ}->${p.worldX},${p.worldZ},${p.level}`);
            if (Math.max(Math.abs(p.worldX - LUMBRIDGE.x), Math.abs(p.worldZ - LUMBRIDGE.z)) <= 15) died = true;
        }
        if (p) last = p;
        if (TRACE) {
            const d: any = s.sdk.getDialog();
            const m = (st()?.gameMessages ?? []).filter((x: any) => x.type === 0).slice(-1)[0]?.text ?? '';
            const line = `${p?.worldX},${p?.worldZ},${p?.level} dlg=${d?.isOpen ? (d.isWaiting ? 'wait' : 'open') : '-'} opts=${(d?.options ?? []).map((o: any) => o.text).join('|')} anim=${p?.animId ?? ''} msg=${m}`;
            if (line !== lastTrace) { console.log(`TRACE ${T()} ${line}`); lastTrace = line; }
        }
        // At most half the base level: a 10-hitpoint account under EAT_AT 40 otherwise eats a meal each tick at full health.
        if (h > 0 && h <= Math.min(EAT_AT, Math.ceil((s.sdk.getSkill('Hitpoints')?.baseLevel ?? 10) / 2))) {
            // Any held meal, best heal first (meals.ts): an account with sharks
            // and no lobsters otherwise takes the railing cuts (up to 3 HP each at Crafting 1) unfed.
            const food = mealIds().map(id => inv().find(i => i.id === id)).find(Boolean);
            if (food) { eats++; void s.direct({ type: 'useInventoryItem', slot: food.slot, optionIndex: 1, reason: 'SDK' }); }
        }
    });
    // Nulodion's notes and mould drop on the floor from a full pack, and his next talk gives the notes again
    // (nulodion.rs2:22-23, 33-37): talk() and step() take the overflow back (overflow-pickup.ts).
    const watch = overflow = watchQuestOverflow(s, { food: mealIds() });
    const takeOverflow = async (label: string, skip?: ReadonlySet<number>): Promise<void> => {
        if (skip) watch.release(skip);
        if (dialogOpen() || !watch.pending().length) return;
        await watch.recover(label, { stopped: halted });
        await guard(label);
    };

    const detail = (): string => {
        const p = pos();
        const msgs = (st()?.gameMessages ?? []).filter((m: any) => m.type === 0).slice(-4).map((m: any) => m.text).join(' / ');
        return `at=${p?.worldX},${p?.worldZ},${p?.level} ticks=${T()} hpMin=${hpMin} eats=${eats} railTries=${railTries} railFails=${railFails} inspectFails=${inspectFails} repairFails=${repairFails} walkTicks=${walkTicks} died=${died} milestones=${[...done].join(',')} jumps=${jumps.join(';')} msgs=${msgs}`;
    };
    const fail = async (why: string): Promise<never> => {
        off?.();
        overflow?.stop();
        const msg = `${why} ${detail()}`;
        if (!owned) throw Error(msg);
        return finish([s], false, msg);
    };
    const guard = async (label: string): Promise<void> => {
        if (died) await fail(`died during ${label}`);
        if (opts.stop?.()) await fail(`stopped during ${label}`);
        if (T() > CAP) await fail(`tick cap during ${label}`);
    };

    const opLoc = (l: { id: number; x: number; z: number }, op = 1) =>
        s.direct({ type: 'interactLoc', x: l.x, z: l.z, locId: l.id, optionIndex: op, reason: 'SDK' });
    const findLoc = (pred: (l: any) => boolean): any =>
        (st()?.nearbyLocs ?? []).filter(pred).sort((a: any, b: any) => a.distance - b.distance)[0];
    const opIndex = (l: any, re: RegExp): number => l?.optionsWithIndex?.find((o: any) => re.test(o.text))?.opIndex ?? 1;
    const npc = (re: RegExp): any => (st()?.nearbyNpcs ?? []).filter((n: any) => re.test(n.name)).sort((a: any, b: any) => a.distance - b.distance)[0];
    const talkTo = (n: any) => s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: n.optionsWithIndex?.find((o: any) => /talk/i.test(o.text))?.opIndex ?? 1, reason: 'SDK' });

    // Sends, then waits up to `ticks` for `ok`; retries. A stray dialog page is clicked through between tries.
    const step = async (label: string, send: () => unknown, ok: () => boolean, ticks = 20, tries = 3): Promise<void> => {
        for (let i = 0; i < tries; i++) {
            await guard(label);
            if (ok()) return;
            watch.arm(ticks + 5);
            await send();
            await waitUntil(s, () => ok() || died, { timeoutTicks: ticks });
            await takeOverflow(label);
            if (ok()) return;
            const d: any = s.sdk.getDialog();
            if (d?.isOpen && !d.isWaiting) await s.sdk.sendClickDialog(0);
        }
        await guard(label);
        if (!ok()) await fail(`step ${label}`);
    };

    // Clicks one dialog page per tick: the first option matching a pattern, else "continue". Stops when ok() holds.
    const converse = async (pats: RegExp[], ok: () => boolean, maxTicks: number): Promise<boolean> => {
        for (let i = 0; i < maxTicks && !died; i++) {
            if (ok()) return true;
            const d: any = s.sdk.getDialog();
            if (d?.isOpen && !d.isWaiting) {
                const opt = (d.options ?? []).find((o: any) => pats.some(re => re.test(o.text)));
                void s.sdk.sendClickDialog(opt ? opt.index : 0);
            }
            await waitTicks(s, 1);
        }
        return ok();
    };
    // Talk until ok(); then wait until the dialog closes (3 shut ticks) so the next click is not dropped.
    // The NPC list only covers about 15 tiles, so the bot walks toward `home` (the spawn) when the NPC is not in it.
    // skip: items a give may drop that the quest needs no more of, left on the floor.
    const talk = async (label: string, re: RegExp, pats: RegExp[], ok: () => boolean, maxTicks = 60, home = LAWGOF, skip?: ReadonlySet<number>): Promise<void> => {
        for (let i = 0; i < 3; i++) {
            await guard(label);
            const approach = talkApproach(npc(re), home);
            if (approach) await walk(`${label} approach`, [approach]);
            const n = npc(re);
            if (!n) await fail(`${label}: no npc ${re}`);
            watch.arm(8 * 25 + maxTicks);
            // A click the server drops (inside a p_delay) is sent again after 2 ticks with no step and no dialog.
            for (let k = 0; k < 8 && !dialogOpen() && !died; k++) {
                const m = npc(re) ?? n;
                await talkTo(m);
                let at0 = '', still = 0;
                for (let w = 0; w < 25 && !dialogOpen() && !died; w++) {
                    await waitTicks(s, 1);
                    const at = `${pos()?.worldX},${pos()?.worldZ}`;
                    still = at === at0 ? still + 1 : 0;
                    at0 = at;
                    if (still >= 2) break;
                }
            }
            if (dialogOpen() || ok()) {
                // A game message restarts the count: the commander's repaired-cannon talk shuts the dialog and prints "pops
                // into the shed" between two p_delay(1) (lawgof2.rs2:147-151), 4 shut ticks in all.
                let shut = 0, said = msgCount(/[\s\S]/);
                await converse(pats, () => {
                    const n = msgCount(/[\s\S]/);
                    shut = dialogOpen() || n !== said ? 0 : shut + 1;
                    said = n;
                    return (ok() && !dialogOpen()) || shut >= 3;
                }, maxTicks);
            }
            await takeOverflow(label, skip);
            if (ok()) return;
        }
        await fail(`talk ${label}`);
    };

    const walk = async (label: string, pts: PathPoint[]): Promise<void> => {
        const goal = pts[pts.length - 1]!;
        const tol = goal.tol ?? 2;
        if (needsWorldRoute(pos(), goal)) {
            await guard(label);
            const tStart = T();
            const gr = await goTo(s, await getWorld(), { x: goal.x, z: goal.z, level: 0 }, accountOf(s));
            walkTicks += T() - tStart;
            if (gr.ok && lvl() === 0 && near(goal.x, goal.z, tol + 1)) return;
        }
        for (let i = 0; i < 3 && (lvl() !== 0 || !near(goal.x, goal.z, tol)); i++) {
            await guard(label);
            const r = await walkPath(walker, i === 0 ? pts : [goal], {
                ...(i > 0 ? { look: 8, reclickAt: 2 } : {}),
                stop: () => halted() || T() > CAP,
            });
            walkTicks += r.ticks;
            if (!r.ok && (lvl() !== 0 || !near(goal.x, goal.z, tol))) {
                if (i === 0 && (pos()?.worldZ ?? 0) < 9000 && goal.z < 9000) {
                    const tStart = T();
                    const gr = await goTo(s, await getWorld(), { x: goal.x, z: goal.z, level: 0 }, accountOf(s));
                    walkTicks += T() - tStart;
                    if (gr.ok && lvl() === 0 && near(goal.x, goal.z, tol + 1)) return;
                }
                await s.direct({ type: 'walkTo', x: goal.x, z: goal.z, running: true, reason: 'SDK' });
                await waitUntil(s, () => (lvl() === 0 && near(goal.x, goal.z, tol)) || halted(), { timeoutTicks: 20 });
            }
        }
        if (lvl() !== 0 || !near(goal.x, goal.z, tol + 1)) await fail(`walk ${label}`);
    };
    const climb = async (label: string, l: { id: number; x: number; z: number }, re: RegExp, arrived: () => boolean): Promise<void> => {
        await step(label, () => {
            const k = findLoc(x => x.id === l.id && x.x === l.x && x.z === l.z);
            return opLoc(l, opIndex(k, re));
        }, arrived, 15, 4);
    };
    const teleport = async (label: string, comp: string, x: number, z: number): Promise<void> => {
        await step(label, () => s.direct({ type: 'clickComponent', componentId: componentId(comp), reason: 'SDK' }), () => near(x, z, 6), 8, 3);
    };

    const walker = await sessionWalker(s as any);

    const magicLvl = (): number => s.sdk.getSkill('Magic')?.baseLevel ?? s.sdk.getSkill('Magic')?.level ?? 1;
    // The stage to go on from: FROM (opts.from or the env) names the last milestone that the account passed. Without
    // it, a started quest reads the journal (the SDK state has no varps), and a new quest starts at 0.
    let FROM = FROM_SET ?? 0;
    let stepDone = false;
    if (FROM_SET === undefined) {
        const flag = () => questFlags((s as any).client)?.find(f => /^dwarf cannon$/i.test(f.name))?.state ?? 'unknown';
        await waitUntil(s, () => flag() !== 'unknown', { timeoutTicks: 15 });
        if (flag() === 'started') {
            const j = await readQuestJournalStage({ s, waitUntil: (f, t) => waitUntil(s, f, { timeoutTicks: t }) }, 'mcannon', /Dwarf Cannon/i, dwarfcannonJournal);
            FROM = j.stage;
            stepDone = j.done;
            console.log(`DC_FROM ${JSON.stringify(j)}`);
        }
    }
    if (!Number.isSafeInteger(FROM) || FROM < 0 || FROM > 10) await fail(`FROM=${FROM}: no resume point`);
    // A stop at 9 goes to Nulodion next, not to the commander.
    if (FROM < 9) {
    const need = cannonRunes(process.env.LEGS_CAST === '1'), start = pos();
    if (FROM === 0 && magicLvl() >= 51 && start?.level === 0
        && castsToCommander({ law: cnt(563), air: cnt(556), water: cnt(555) }, need, Math.max(Math.abs(start.worldX - LAWGOF.x), Math.abs(start.worldZ - LAWGOF.z)))) {
        const cast = await goTo(s, await getWorld(), { ...LAWGOF, level: 0 }, accountOf(s));
        console.log(`DC_CAST ${JSON.stringify({ ok: cast.ok, law: cnt(563), water: cnt(555) })}`);
    }
    const runeBank = runeBankFor(pos()?.worldX ?? LAWGOF.x, pos()?.worldZ ?? LAWGOF.z, LAWGOF);
    // A run that goes on after a death starts in Lumbridge with no runes: the bank on its way has them.
    if (!opts.travelToNulodion && !opts.travelBackFromNulodion && magicLvl() >= 45
        && needsDwarfCannonTeleRunes({ law: cnt(563), air: cnt(556), water: cnt(555) }) && runeBank) {
        console.log(`DC_RUNE_BANK ${JSON.stringify({ bank: runeBank, law: cnt(563), air: cnt(556), water: cnt(555) })}`);
        await walk('to rune bank', [{ x: runeBank.x, z: runeBank.z, tol: 2 }]);
        const o = await s.bot.openBank();
        if (o.success) {
            const short: [RegExp, number][] = [[/^law rune$/i, need.law - cnt(563)], [/^air rune$/i, need.air - cnt(556)], [/^water rune$/i, need.water - cnt(555)]];
            for (const [re, want] of short) if (want > 0) await s.bot.withdrawItem(re, want);
            await waitTicks(s, 1);
            await s.bot.closeBank();
        }
    }
    }
    if (FROM < 8) {
    // 1. Commander: "Yeah, I'd love to help." sets 1 and gives six railings (lawgof2.rs2:30-41).
    if (FROM < 1) {
        const railings0 = cnt(ITEM.railing);
        await talk('commander 1', /^dwarf commander$/i, [/love to help/i], () => railingsGiven(railings0, cnt(ITEM.railing), sawText(GIVE_RAILINGS)), 60, LAWGOF, new Set([ITEM.railing]));
        milestone(1);
    }

    // 2. Six broken railings. Each try: two 2-tick searches, a choice, 2 ticks, then a Crafting roll (railings.rs2:66-91).
    // Sending the loc click from where the bot stands lets the client route to the railing in the same input.
    // The next railing click goes out on the tick the success message lands; a click the server drops inside the
    // p_delay(2) is sent again when no search message comes within 3 ticks.
    const OK_RAIL = /replace the railing with no problems|already fixed this railing/i;
    const FAIL_RAIL = /fail and cut yourself/i;
    const SEARCH = /you search the railing/i;
    // A run that goes on after a death stands far away, and a click on a railing out of view does nothing. The server asks
    // for no railing in the pack (railings.rs2 mcannon_fix_broken_railing).
    if (FROM === 1 && !stepDone && !near(LAWGOF.x, LAWGOF.z, 25)) await walk('to the railings', [{ x: LAWGOF.x, z: LAWGOF.z + 1, tol: 3 }]);
    for (const r of FROM < 2 && !(FROM === 1 && stepDone) ? RAILINGS : []) {
        const ok0 = msgCount(OK_RAIL);
        const fixed = () => msgCount(OK_RAIL) > ok0;
        for (let i = 0; i < 60 && !fixed(); i++) {
            await guard(`railing ${r.x},${r.z}`);
            const refusal = railingRefusal(hp(), s.sdk.getSkill('Hitpoints')?.baseLevel ?? 10, mealIds().some(id => has(id)));
            if (refusal) await fail(`railing ${r.x},${r.z}: ${refusal}`);
            const fails0 = msgCount(FAIL_RAIL);
            const search0 = msgCount(SEARCH);
            railTries++;
            let searched = false;
            for (let k = 0; k < 6 && !searched && !died; k++) {
                await opLoc(r);
                const at0 = `${pos()?.worldX},${pos()?.worldZ}`;
                for (let w = 0; w < 12 && !died; w++) {
                    await waitTicks(s, 1);
                    if (msgCount(SEARCH) > search0 || fixed()) { searched = true; break; }
                    if (w >= 2 && `${pos()?.worldX},${pos()?.worldZ}` === at0) break;
                }
            }
            if (fixed()) break;
            const choice = () => dialogOpen() && (s.sdk.getDialog()?.options ?? []).some((o: any) => /replace the railing/i.test(o.text));
            if (!(await waitUntil(s, () => died || choice() || fixed(), { timeoutTicks: 10 }))) continue;
            if (fixed()) break;
            const opt = (s.sdk.getDialog()?.options ?? []).find((o: any) => /replace the railing/i.test(o.text));
            if (opt) void s.sdk.sendClickDialog(opt.index);
            await waitUntil(s, () => died || fixed() || msgCount(FAIL_RAIL) > fails0, { timeoutTicks: 8 });
            if (msgCount(FAIL_RAIL) > fails0) railFails++;
        }
        if (!fixed()) await fail(`railing ${r.x},${r.z} not fixed`);
    }
    if (FROM < 2) {
        milestone('railings');
        // 3. Commander again: all six bits (getbit_range 5-10 = 63) set 2 (lawgof2.rs2:47-56).
        await talk('commander 2', /^dwarf commander$/i, [], () => sawText(/check up on a guard|watch tower/i));
        milestone(2);
    }

    // 4. Watch tower: ladder up twice, the remains on level 2 (obj 0 at 2567,3444,2, maps/m40_53.jm2), ladders down.
    // A double gate (loc 1557/1558 at 2567-2568,3458) shuts the fence: the client cannot route a loc click through it,
    // so walkPath (which opens it) goes first.
    if (FROM < 3) {
        if (!has(ITEM.remains)) {
            await walk('to tower', [{ x: LOC.towerLadder.x, z: LOC.towerLadder.z - 1, tol: 1 }]);
            await climb('tower up 1', LOC.towerLadder, /climb-up/i, () => lvl() === 1);
            await climb('tower up 2', LOC.towerLadder1, /climb-up/i, () => lvl() === 2);
            await step('remains', () => {
                const g = (st()?.groundItems ?? []).find((x: any) => x.id === ITEM.remains);
                return s.direct({ type: 'pickupItem', x: g?.x ?? 2567, z: g?.z ?? 3444, itemId: ITEM.remains, reason: 'SDK' });
            }, () => has(ITEM.remains), 10, 4);
            await climb('tower down 2', LOC.towerTop2, /climb-down/i, () => lvl() === 1);
            await climb('tower down 1', LOC.towerTop1, /climb-down/i, () => lvl() === 0);
        }
        // 5. Commander: the remains set 3 (lawgof2.rs2:80-86).
        await talk('commander 3', /^dwarf commander$/i, [], () => !has(ITEM.remains) && sawText(/seek out the goblins base|hide out/i));
        milestone(3);
    }

    // 6. Goblin cave by the Fishing Guild sets 4; the crate frees the child and his talk sets 5 (mcannon_crate.rs2:3-21).
    const inCave = () => (pos()?.worldZ ?? 0) > 9000;
    const setCavePfm = async (on: boolean): Promise<void> => {
        if (!opts.protectCaveMelee || process.env.PRAYER_GUARD !== '0') return;
        const p = () => !!st()?.prayers?.activePrayers?.[PROTECT_FROM_MELEE];
        const pts = () => st()?.prayers?.prayerPoints ?? 0;
        if (on && pts() <= 0) return;
        if (p() === on) return;
        await step(`cave pfm ${on ? 'on' : 'off'}`, () => s.direct({ type: 'togglePrayer', prayerIndex: PROTECT_FROM_MELEE, reason: 'SDK' }), () => p() === on || (on && pts() <= 0), 3, 2);
    };
    if (FROM < 5) {
        if (!inCave()) {
            await walk('to cave', [{ x: LOC.cave.x, z: LOC.cave.z + 1, tol: 2 }]);
            await setCavePfm(true);
            await step('cave', () => opLoc(LOC.cave), inCave, 12, 4);
        }
        if (FROM < 4) milestone(4);
        await walk('to crate', [{ x: LOC.crate.x, z: LOC.crate.z + 1, tol: 2 }]);
        // Only the message counts: %mcannon = 5 is set after it, and a walk click before the last page cancels the script.
        const freed = () => msgCount(/runs off into the caverns/i) > 0;
        await step('crate', async () => {
            await opLoc(LOC.crate);
            await waitUntil(s, () => dialogOpen() || halted(), { timeoutTicks: 15 });
            await converse([], freed, 20);
        }, freed, 5, 4);
        milestone(5);
    }
    // From 2615,9802 the client could not route a click to the mud pile ("I can't reach that!"): walk beside it first.
    if (inCave()) {
        await walk('to mud pile', [{ x: LOC.mud.x - 1, z: LOC.mud.z + 1, tol: 1 }]);
        await step('mud pile', () => opLoc(LOC.mud), () => !inCave(), 10, 4);
        await setCavePfm(false);
    }

    // 7. Commander: "Ok, I'll see what I can do." gives the tool kit and sets 6 (lawgof2.rs2:119-125).
    if (FROM < 6) {
        await walk('to commander', [{ x: LAWGOF.x, z: LAWGOF.z + 1, tol: 3 }]);
        await talk('commander 4', /^dwarf commander$/i, [/see what i can do/i], () => has(ITEM.toolkit));
        milestone(6);
    }

    // 8. The shed door (mcannondoor1), then the cannon: the first inspect sets 7; each later inspect rolls, lists the
    // parts, and the chosen part rolls again; with all four bits the inspect sets 8 (mcannon_broken_cannon.rs2).
    // A run that goes on here can stand anywhere, and a death took the tool kit: the commander has another one
    // (lawgof2.rs2 lawgof2_still_fixing_cannon).
    if (!inShed(pos()) && (FROM >= 6 || !has(ITEM.toolkit))) {
        await walk('to commander for the shed', [{ x: LAWGOF.x, z: LAWGOF.z + 1, tol: 3 }]);
        if (!has(ITEM.toolkit)) await talk('commander tool kit', /^dwarf commander$/i, [], () => has(ITEM.toolkit));
    }
    const doorShut = () => !!findLoc(l => l.id === LOC.shedDoor.id && l.x === LOC.shedDoor.x && l.z === LOC.shedDoor.z);
    await step('shed door', () => opLoc(LOC.shedDoor, opIndex(findLoc(l => l.id === LOC.shedDoor.id), /open/i)), () => !doorShut(), 10, 4);
    // With the four parts fixed in an earlier run, the first inspect ends the repair, and each later one says "strange".
    const working = () => sawText(/seems to be in working order/i) || msgCount(/strange dwarf contraption/i) > 0;
    const inspected0 = msgCount(/you inspect the multi cannon/i);
    const inspected = () => sawText(/better fix it with the toolkit/i) || (FROM >= 6 && msgCount(/you inspect the multi cannon/i) > inspected0);
    await step('inspect 1', async () => {
        await opLoc(LOC.cannon);
        await waitUntil(s, () => inspected() || died, { timeoutTicks: 15 });
        await converse([], () => !dialogOpen(), 4);
    }, inspected, 3, 4);
    if (FROM < 7) milestone(7);
    // The inspect click sent on the tick after "manage to fix it" lands inside p_delay(2) and is dropped (MEASURED
    // practice: 16 idle ticks per part). So it is sent again every 2 ticks until the inspect message comes.
    const INSPECT = /you see that there are some damaged|can't quite find the problem|you inspect the multi cannon/i;
    const inspect = async (): Promise<void> => {
        const n0 = msgCount(INSPECT);
        for (let k = 0; k < 10 && msgCount(INSPECT) <= n0 && !died && !working(); k++) {
            await opLoc(LOC.cannon);
            await waitUntil(s, () => msgCount(INSPECT) > n0 || died || working(), { timeoutTicks: 2 });
        }
    };
    const fixedMsg = /manage to fix it|already fixed this part/i;
    for (const part of PARTS) {
        const fixed0 = msgCount(fixedMsg);
        for (let i = 0; i < 30 && msgCount(fixedMsg) <= fixed0 && !working(); i++) {
            await guard(`repair ${part}`);
            const noFind0 = msgCount(/can't quite find the problem/i);
            const hard0 = msgCount(/too hard you fail/i);
            await inspect();
            const menu = () => dialogOpen() && (s.sdk.getDialog()?.options ?? []).some((o: any) => new RegExp(`^${part}$`, 'i').test(o.text));
            await waitUntil(s, () => died || menu() || working() || msgCount(/can't quite find the problem/i) > noFind0, { timeoutTicks: 15 });
            if (msgCount(/can't quite find the problem/i) > noFind0) { inspectFails++; continue; }
            if (!menu()) continue;
            const opt = (s.sdk.getDialog()?.options ?? []).find((o: any) => new RegExp(`^${part}$`, 'i').test(o.text));
            if (opt) void s.sdk.sendClickDialog(opt.index);
            await waitUntil(s, () => died || msgCount(fixedMsg) > fixed0 || msgCount(/too hard you fail/i) > hard0, { timeoutTicks: 8 });
            if (msgCount(/too hard you fail/i) > hard0) repairFails++;
        }
        if (working()) break;
        if (msgCount(fixedMsg) <= fixed0) await fail(`repair ${part}`);
    }
    await step('inspect done', async () => {
        await inspect();
        await waitUntil(s, () => working() || died, { timeoutTicks: 6 });
    }, working, 3, 4);
    milestone(8);
    }

    // 9. Commander: "Ok then, just for you!" sets 9 (lawgof2.rs2:139-175). The shed door shuts behind the bot
    // (~open_and_close_door) and no planned walk opens it, so the bot ops it from inside (west wall of 2576,3461).
    if (FROM < 9) {
        if (inShed(pos())) await step('shed door out', () => opLoc(LOC.shedDoor, opIndex(findLoc(l => l.id === LOC.shedDoor.id), /open/i)), () => (pos()?.worldX ?? 2576) < 2576, 10, 4);
        await walk('out of shed', [{ x: LAWGOF.x + 1, z: LAWGOF.z, tol: 2 }]);
        await talk('commander 5', /^dwarf commander$/i, [/just for you/i], () => sawText(/speak to nulodion|nulodion, the dwarf cannon/i), 80);
        milestone(9);
    }

    const travelCtx: DwarfCannonTravelCtx = { s, walk, step, teleport, near, loc: LOC, nulodion: NULODION, lawgof: LAWGOF };
    // 10. Travel to Nulodion (Falador teleport by default, walk fallback when runes are absent, or caller hook); his talk gives the notes and the mould and sets 10.
    // Nulodion gives the lost notes, then in the same talk or the next one the lost mould (nulodion.rs2 mcannon_lost_notes).
    const engineer = FROM < 10 || !has(ITEM.notes) || !has(ITEM.mould);
    if (!engineer) {
        // The notes and the mould are held from the stop.
    } else if (opts.travelToNulodion) {
        await opts.travelToNulodion(travelCtx);
    } else if (magicLvl() >= 37 && has(563) && cnt(556) >= 3 && has(555)) {
        await teleport('falador teleport', 'magic:falador_teleport', 2965, 3378);
    } else {
        await walk('to nulodion walk', [{ x: 3015, z: 3453, tol: 2 }]);
    }
    // Nulodion's room opens only by the quest door, which no planned walk opens: the porch, then the door by hand.
    if (engineer) {
        if ((pos()?.worldX ?? 3015) >= 3015 || !near(NULODION.x, NULODION.z, 4)) await walk('to nulodion porch', [{ x: LOC.nulodionDoor.x, z: LOC.nulodionDoor.z, tol: 0 }]);
        await step('nulodion door', () => opLoc(LOC.nulodionDoor, opIndex(findLoc(l => l.id === LOC.nulodionDoor.id), /open/i)), () => (pos()?.worldX ?? 3015) < 3015, 10, 4);
        await talk('nulodion', /^nulodion$/i, [], () => has(ITEM.notes) && has(ITEM.mould), 60, NULODION);
        milestone(10);
    }

    // 11. Travel back to commander (Camelot teleport by default, walk fallback when runes are absent, or caller hook); the commander takes both and queues the reward (lawgof2.rs2:177-201).
    if (opts.travelBackFromNulodion) {
        await opts.travelBackFromNulodion(travelCtx);
    } else if (magicLvl() >= 45 && has(563) && cnt(556) >= 5) {
        await teleport('camelot teleport', 'magic:camelot_teleport', 2757, 3478);
        await walk('back to commander', [{ x: LAWGOF.x, z: LAWGOF.z + 1, tol: 3 }]);
    } else {
        // Only a bot in Nulodion's room opens the quest door: a run that stopped at 10 can stand anywhere.
        if (near(NULODION.x, NULODION.z, 4) && (pos()?.worldX ?? 3015) < 3015) {
            await walk('to nulodion door out', [{ x: LOC.nulodionDoor.x - 1, z: LOC.nulodionDoor.z, tol: 0 }]);
            await step('nulodion door out', () => opLoc(LOC.nulodionDoor, opIndex(findLoc(l => l.id === LOC.nulodionDoor.id), /open/i)), () => (pos()?.worldX ?? 3014) >= 3015, 10, 4);
        }
        await walk('back to commander walk', [{ x: LAWGOF.x, z: LAWGOF.z + 1, tol: 3 }]);
    }
    const rewarded = () => xp('Crafting') - craft0 >= 18_750;
    await talk('commander 6', /^dwarf commander$/i, [], () => rewarded() || (!has(ITEM.notes) && !has(ITEM.mould)), 60);
    await waitUntil(s, () => rewarded() || halted(), { timeoutTicks: 10 });
    if (rewarded()) milestone(11);

    off?.();
    const gained = xp('Crafting') - craft0;
    console.log(`RATE crafting ${gained} ${T()}`);
    const gains = SK.map(k => [k, xp(k) - xp0[k]!] as const).filter(([, g]) => g > 0).map(([k, g]) => `${k.toLowerCase()}=${g}`).join(',');
    const ok = rewarded() && !died;
    const summary = `craftingXp=${gained} xp=${gains} ${detail()}`;
    if (owned) await finish([s], ok, summary);
    else if (!ok) throw Error(`dwarfcannon failed: ${summary}`);
    return { ok, craftingXp: gained, detail: summary };
} catch (e) {
    if (owned) { await finish([s], false, String(e)); return { ok: false, craftingXp: 0, detail: String(e) }; }
    throw e;
} finally {
    off?.();
    overflow?.stop();
    eatHold.release();
}
}

if (import.meta.main) {
    const res = await runDwarfCannon({ bot: process.argv[2]! });
    if (!res.ok) process.exit(1);
} else if ((globalThis as CannonHandoff<Session>).QUEST_SESSION) {
    await runDwarfCannon();
}

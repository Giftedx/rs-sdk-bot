// Rune Mysteries runner supporting arbitrary start locations (e.g. Lumbridge courtyard or Varrock).
// Reward: 1 QP, air talisman. Unlocks Aubury teleport for Rune Essence mining.
// Server truth: areas/area_lumbridge/scripts/duke_horacio.rs2, areas/area_wizard_tower/scripts/sedridor.rs2,
// areas/area_varrock/scripts/aubury.rs2.
import { openQuest, type PlanToken } from './quest-lib';
import { hasFastBankDirect, walkFromBank, withdrawBatchFast } from '../../packages/core/src/bank-trip';
import { knownBanks } from '../../packages/core/src/trip';
import { castable, elementalStaffRunes, hasNoTeleportCargo, spellRunes } from '../../packages/workers/src/quest/teleport-runes';
import { leaveTrollStronghold } from '../../packages/workers/src/quest/sweep-travel';
import type {Session} from '../../packages/core/src/inprocess';
import {walkRuneMysteries,runeMysteriesStartProblem,exitRuneTower,runeMysteriesDecision,sedridorOutcome,nearestBankTile,RUNE_MYSTERIES_ITEMS} from '../../packages/workers/src/runecraft';
import travel from '../../packages/planner/src/haggis-travel.json';
import {waitUntil} from '../../packages/core/src/ticks';
import {questFlags, type QuestFlag} from '../../packages/core/src/quest-status';

const DUKE = { x: 3212, z: 3220 };                        // level 1
const SEDRIDOR = { x: 3103, z: 9571 };                    // Wizards' Tower basement
const LADDER_TOP = { id: 2147, x: 3104, z: 3162 };        // wizards_tower_laddertop (maps/m48_49.jm2)
const LADDER_UP = { id: 2148, x: 3103, z: 9576 };
const AUBURY = { x: 3253, z: 3402 };
const ITEM = { talisman: 1438, pack: 290, notes: 291, antiDragonShield: 1540 }; // research_notes is named "Notes"

// Server-truth talk plans (duke_horacio.rs2, sedridor.rs2, aubury.rs2).
// Duke opens @multi3 (2472) only when Dragon Slayer shield dialogue is unlocked and no anti-dragon shield (1540) is held or worn; otherwise @multi2 (2461).
export const DUKE_PLAN_MULTI2: readonly PlanToken[] = ['R', 2461, 'R', 'R', 'R', 'R', 2461, 'R', 'R', 'R'];
export const DUKE_PLAN_MULTI3: readonly PlanToken[] = ['R', 2472, 'R', 'R', 'R', 'R', 2461, 'R', 'R', 'R'];
export const DUKE_PLAN_BOTH: readonly PlanToken[] = ['R', 2461, 2472, 'R', 'R', 'R', 'R', 2461, 'R', 'R', 'R'];
export const SEDRIDOR_1_PLAN: readonly PlanToken[] = ['R', 2473, 'R', 'R', 'R', 'R', 2461, 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 2461, 'R', 'R', 'R', 'R', 'R', 'R'];
// aubury.rs2:58-61 deletes research_package and sets %runemysteries=4 on token 5, leaving page 6 open; OPNPC1 starts aubury 2 on the next tick.
export const AUBURY_1_PLAN: readonly PlanToken[] = ['R', 2473, 'R', 'R', 'R'];
export const AUBURY_2_PLAN: readonly PlanToken[] = ['R', 'R', 'R', 'R'];
export const SEDRIDOR_2_PLAN: readonly PlanToken[] = Array.from({ length: 29 }, () => 'R' as const);

export function dukeTalkPlan(dragonState: QuestFlag['state'], hasShield: boolean): readonly PlanToken[] {
    if (hasShield || dragonState === 'not started') return DUKE_PLAN_MULTI2;
    if (dragonState === 'complete') return DUKE_PLAN_MULTI3;
    return DUKE_PLAN_BOTH;
}

export function inLumbridgeCastleFloor1(p: { worldX: number; worldZ: number; level: number } | null | undefined): boolean {
    return !!p && p.level === 1 && p.worldX >= 3202 && p.worldX <= 3217 && p.worldZ >= 3205 && p.worldZ <= 3231;
}

const DRAYNOR_BANK = { x: 3092, z: 3243, tol: 2 } as const;
const RUNE_MYSTERIES_TELE_SPELLS = [
    { comp: 'magic:varrock_teleport', minMagic: 25 },
    { comp: 'magic:lumbridge_teleport', minMagic: 31 },
] as const;

export interface RuneMysteriesTeleWithdraw {
    id: number;
    amount: number;
}

/**
 * Nearby level-0 bank to open at startup when Rune Mysteries begins far (>100 tiles) from Duke Horacio
 * (e.g. Ardougne North Bank after Family Crest), so one bank visit supplies Lumbridge Teleport to Duke
 * plus Varrock + Lumbridge Teleports for the Aubury round-trip without a 200t overland walk or Draynor detour.
 */
export function pickRuneMysteriesStartupBank(
    start: { worldX: number; worldZ: number; level?: number } | null | undefined,
    magicLevel: number,
    held: (id: number) => number,
    wornIds: readonly number[],
    freeSlots: number,
    opts: { dukeCheckpoint?: boolean } = {},
): { x: number; z: number; level: number } | undefined {
    if (opts.dukeCheckpoint || !start || (start.level ?? 0) !== 0 || magicLevel < 31) return undefined;
    if (hasNoTeleportCargo(held)) return undefined;
    if (Math.max(Math.abs(start.worldX - DUKE.x), Math.abs(start.worldZ - DUKE.z)) <= 100) return undefined;
    // Need at least 1 slot kept free for Duke Horacio's Air talisman plus room for any missing rune types.
    if (freeSlots <= 1 && held(563) === 0) return undefined;
    // Skip banking if pack already carries all 3 casts (2x Lumbridge + 1x Varrock).
    const staffMap = elementalStaffRunes();
    const covered = new Set<number>();
    for (const id of wornIds) for (const r of staffMap.get(id) ?? []) covered.add(r);
    const fullNeed = new Map<number, number>();
    for (const comp of ['magic:lumbridge_teleport', 'magic:varrock_teleport', 'magic:lumbridge_teleport']) {
        for (const [rawId, count] of Object.entries(spellRunes(comp) ?? {})) {
            const id = Number(rawId);
            if (!covered.has(id)) fullNeed.set(id, (fullNeed.get(id) ?? 0) + count);
        }
    }
    if ([...fullNeed.entries()].every(([id, count]) => held(id) >= count)) return undefined;
    return knownBanks()
        .filter(b => b.level === 0 && Math.max(Math.abs(b.x - start.worldX), Math.abs(b.z - start.worldZ)) <= 24)
        .sort((a, b) => Math.max(Math.abs(a.x - start.worldX), Math.abs(a.z - start.worldZ)) - Math.max(Math.abs(b.x - start.worldX), Math.abs(b.z - start.worldZ)))[0];
}

/**
 * Whether a brief Draynor Bank stop on the Lumbridge -> Wizards' Tower road can supply missing
 * Varrock / Lumbridge teleport runes to cut the ~386-tick Sedridor <-> Aubury round-trip walk.
 */
export function needsRuneMysteriesTeleBank(
    magicLevel: number,
    held: (id: number) => number,
    wornIds: readonly number[],
    freeSlots: number,
    opts: { dukeCheckpoint?: boolean } = {},
): boolean {
    if (opts.dukeCheckpoint || magicLevel < 25) return false;
    const eligible = RUNE_MYSTERIES_TELE_SPELLS.filter(s => magicLevel >= s.minMagic);
    if (eligible.every(s => castable(s.comp, held, wornIds, magicLevel))) return false;
    return freeSlots > 0 || held(563) > 0;
}

/**
 * Missing runes to withdraw for Rune Mysteries teleports (Varrock Teleport from Sedridor basement -> Aubury,
 * Lumbridge Teleport from Aubury -> Wizards' Tower, plus an optional startup Lumbridge Teleport when
 * starting far from Lumbridge Castle beside a bank). Prefers the full set when bank/slots cover it,
 * falling back cleanly to smaller subsets or empty.
 */
export function runeMysteriesTeleWithdraw(o: {
    magicLevel: number;
    held: (id: number) => number;
    wornIds: readonly number[];
    bank: Readonly<Record<number, number>>;
    freeSlots: number;
    includeStartupLumbridge?: boolean;
}): RuneMysteriesTeleWithdraw[] {
    if (o.magicLevel < 25) return [];
    const staffMap = elementalStaffRunes();
    const covered = new Set<number>();
    for (const id of o.wornIds) {
        for (const r of staffMap.get(id) ?? []) covered.add(r);
    }
    const varrock = RUNE_MYSTERIES_TELE_SPELLS[0];
    const lumbridge = RUNE_MYSTERIES_TELE_SPELLS[1];
    const eligible = RUNE_MYSTERIES_TELE_SPELLS.filter(s => o.magicLevel >= s.minMagic);
    const subsets: Array<readonly (typeof RUNE_MYSTERIES_TELE_SPELLS)[number][]> = o.includeStartupLumbridge && o.magicLevel >= 31
        ? [
            [lumbridge, varrock, lumbridge],
            [lumbridge, varrock],
            [lumbridge],
            [varrock],
        ]
        : eligible.length === 2
            ? [eligible, [varrock], [lumbridge]]
            : [eligible];

    for (const subset of subsets) {
        const totals = new Map<number, number>();
        for (const spell of subset) {
            const runes = spellRunes(spell.comp);
            if (!runes) continue;
            for (const [rawId, count] of Object.entries(runes)) {
                const id = Number(rawId);
                if (covered.has(id)) continue;
                totals.set(id, (totals.get(id) ?? 0) + count);
            }
        }
        const reqs: RuneMysteriesTeleWithdraw[] = [];
        let ok = true;
        let newSlots = 0;
        for (const [id, want] of totals) {
            const have = o.held(id);
            const need = Math.max(0, want - have);
            if (need === 0) continue;
            if ((o.bank[id] ?? 0) < need) {
                ok = false;
                break;
            }
            if (have === 0) newSlots++;
            reqs.push({ id, amount: need });
        }
        if (ok && newSlots <= o.freeSlots) return reqs;
    }
    return [];
}

export type RuneMysteriesQuest = Awaited<ReturnType<typeof openQuest>>;
export type RuneMysteriesResult = { ok: boolean; alreadyComplete: boolean; reward: boolean; eats: number; failure?: string; detail?: string };

export async function executeRuneMysteries(
    q: RuneMysteriesQuest,
    options: { dukeCheckpoint?: boolean; finishAtBank?: boolean; exitTrollStronghold?: (s: Session) => Promise<{ ok: boolean; detail?: string }> } = {},
): Promise<RuneMysteriesResult> {
    q.planLowHp?.(true);
    const flagState = (name: string): QuestFlag['state'] => questFlags((q.s as any).client)?.find(f => f.name === name)?.state ?? 'unknown';
    const questState = () => flagState('Rune Mysteries Quest');
    const dragonState = () => flagState('Dragon Slayer');
    await waitUntil(q.s, () => questState() !== 'unknown', { timeoutTicks: 15 });
    let decision = runeMysteriesDecision(questState(), q.inv().filter(i => i.count > 0).map(i => i.id));
    if (options.dukeCheckpoint && (decision !== 'duke' || RUNE_MYSTERIES_ITEMS.some(id => q.has(id)))) {
        throw Error('Duke checkpoint needs an unstarted quest and no quest items');
    }
    if (decision === 'observe') throw Error('Rune Mysteries journal unknown; cannot infer quest stage from talisman');
    const problem = runeMysteriesStartProblem(q.pos()?.combatLevel);
    if (problem && decision !== 'complete') throw Error(problem);
    const questDone = () => questState() === 'complete';
    const levelIs = (lv: number) => () => q.lvl() === lv;
    const inBasement = () => (q.pos()?.worldZ ?? 0) > 9000;
    const inDukeRoom = () => {
        const p = q.pos();
        return p?.level === 1 && p.worldX >= 3208 && p.worldX <= 3213 && p.worldZ >= 3218 && p.worldZ <= 3225;
    };
    const ensureRunOn = async () => {
        const p = q.pos();
        const varps = (q.s as any).client?.var;
        if ((p?.runEnergy ?? 100) >= 20 && varps?.[173] !== 1) {
            await q.s.direct({ type: 'clickComponent', componentId: 153, reason: 'SDK' });
        }
    };
    const hasAntiDragonShield = () => q.has(ITEM.antiDragonShield) || (q.st()?.equipment ?? []).some((i: any) => i.id === ITEM.antiDragonShield);
    const sed = /^sedridor$/i;
    const castleStairs = (dir: 'up' | 'down') => () => {
        const optionRe = dir === 'up' ? /climb-up|climb/i : /climb-down/i;
        return q.findLoc(l => /stair/i.test(l.name) && Math.max(Math.abs(l.x - 3205), Math.abs(l.z - 3209)) <= 4 && (l.optionsWithIndex ?? []).some((o: any) => optionRe.test(o.text)));
    };
    const stairsUp = castleStairs('up');
    const stairsDown = castleStairs('down');

    const leaveSedridor = async (label: string): Promise<void> => {
        if (inBasement()) {
            await q.openDoor(`${label} basement door exit`, 3108, 9570);
            await q.dash(`${label} to ladder up`, 3104, 9576, 1);
            await q.climb(`${label} ladder up`, () => q.locAt(LADDER_UP.x, LADDER_UP.z) ?? LADDER_UP, /climb-up|climb/i, () => !inBasement());
        }
        const p = q.pos();
        if (p?.level === 0 && p.worldX >= 3103 && p.worldX <= 3111 && p.worldZ >= 3160 && p.worldZ <= 3166)
            await exitRuneTower({ waitForLanding: () => waitUntil(q.s, () => !!q.locAt(LADDER_TOP.x, LADDER_TOP.z), { timeoutTicks: 15 }), openDoor: q.openDoor, dash: q.dash }, label);
    };

    const magicLevel = () => q.s.sdk.getState()?.skills?.find((k: any) => k.name === 'Magic')?.level ?? 1;
    const canTeleport = (comp: string) => castable(comp, q.cnt, (q.st()?.equipment ?? []).map((i: any) => i.id), magicLevel());
    const leaveTroll = async (): Promise<void> => {
        const res = await (options.exitTrollStronghold ?? leaveTrollStronghold)(q.s);
        if (!res.ok) throw Error(res.detail ?? 'Troll Stronghold exit failed');
    };
    const walkOrTravel = async (label: string, to: { x: number; z: number; tol?: number }) => {
        const tol = to.tol ?? 2;
        const p = q.pos();
        if (p?.level === 0 && q.near(to.x, to.z, tol)) return;
        const dist = p ? Math.max(Math.abs(p.worldX - to.x), Math.abs(p.worldZ - to.z)) : 0;
        if (((p?.level ?? 0) !== 0 || ((p?.combatLevel ?? 0) >= 20 && dist > 40)) && typeof q.travel === 'function') {
            await q.travel(label, { x: to.x, z: to.z, tol });
            return;
        }
        await walkRuneMysteries(p, { x: to.x, z: to.z, tol }, point => q.walk(label, [point]));
    };
    const tryTeleport = async (label: string, comp: string, x: number, z: number, walkFallback?: { x: number; z: number; tol?: number }) => {
        if (canTeleport(comp)) {
            await q.teleport(label, comp, x, z);
            return;
        }
        await leaveSedridor(label);
        await walkOrTravel(`walk fallback ${label}`, walkFallback ?? { x, z, tol: 2 });
    };
    let checkedTeleBank = false;
    const withdrawTeleRunesAtOpenBank = async (includeStartupLumbridge: boolean, reserveFreeSlots = 0): Promise<RuneMysteriesTeleWithdraw[]> => {
        await q.waitUntil(() => (q.st()?.bank?.items?.length ?? 0) > 0, 10);
        const bankMap: Record<number, number> = {};
        const bankRows = (q.st()?.bank?.items ?? []) as Array<{ id: number; count: number }>;
        for (const row of bankRows) {
            if (row.count > 0) bankMap[row.id] = (bankMap[row.id] ?? 0) + row.count;
        }
        const wornNow = (q.st()?.equipment ?? []).filter((i: any) => i.count > 0).map((i: any) => i.id);
        const reqs = runeMysteriesTeleWithdraw({
            magicLevel: magicLevel(),
            held: q.cnt,
            wornIds: wornNow,
            bank: bankMap,
            freeSlots: Math.max(0, 28 - reserveFreeSlots - q.inv().length),
            includeStartupLumbridge,
        });
        if (reqs.length > 0) {
            if (hasFastBankDirect(q.s) && typeof (q.s.sdk as { sendWithdraw?: unknown }).sendWithdraw === 'function') {
                await withdrawBatchFast(q.s, reqs, (pred, ticks) => q.waitUntil(pred, ticks), { timeoutTicks: 10 });
            } else {
                for (const req of reqs) {
                    const row = bankRows.find(i => i.id === req.id);
                    if (!row) continue;
                    const before = q.cnt(req.id);
                    await q.s.bot.withdrawItem(row as any, req.amount);
                    await q.waitUntil(() => q.cnt(req.id) >= before + req.amount, 8);
                }
            }
        }
        return reqs;
    };

    if (decision === 'complete') {
        await leaveSedridor('resume complete');
        if (q.pos()?.worldZ > 9000) throw Error('Rune Mysteries completed basement exit unobserved');
        return { ok: true, alreadyComplete: true, reward: q.has(ITEM.talisman), eats: q.stats.eats };
    }

    // 3. The Wizards' Tower: north door (loc 1536 at 3109,3166), inner door (3107,3162, diagonal), ladder down, the basement door.
    const toSedridor = async (label: string): Promise<void> => {
        if (inBasement()) {
            await q.openDoor(`${label} resumed basement door`, 3108, 9570);
            return;
        }
        await walkOrTravel(`${label} tower`, { x: 3109, z: 3167, tol: 1 });
        await q.openDoor(`${label} north door`, 3109, 3166);
        await q.dash(`${label} hall`, 3108, 3164, 1);
        await q.openDoor(`${label} inner door`, 3107, 3162);
        await q.climb(`${label} ladder down`, () => q.locAt(LADDER_TOP.x, LADDER_TOP.z) ?? LADDER_TOP, /climb-down/i, inBasement);
        // The basement door: loc_1530 at 3108,9570 (west wall, maps/m48_149.jm2). Shut, the talk click is rejected.
        await q.dash(`${label} corridor`, 3108, 9570, 0);
        await q.openDoor(`${label} basement door`, 3108, 9570);
    };

    // 0. Started with no quest item: Sedridor's branch names the stage (sedridor.rs2). He takes the talisman and gives
    // the package (stages 1 to 2), re-issues a lost package (3), or sends the bot to Aubury for the notes (4, 5); with
    // the talisman lost he asks for it, and the Duke re-issues it (duke_horacio.rs2 duke_rune_mysteries_in_progress).
    let needTalisman = decision === 'duke', toAubury = false;
    if (decision === 'sedridor') {
        // quest-sweep stages the quest in the Duke's room (castle level 1); the tower walk needs a surface start.
        if (inLumbridgeCastleFloor1(q.pos())) {
            await ensureRunOn();
            await q.openDoor('recover duke door leave', 3207, 3222);
            if (!stairsDown()) await q.walk('recover to stairs', [{ x: 3206, z: 3210, tol: 1 }]);
            await q.climb('recover castle stairs down', stairsDown, /climb-down/i, levelIs(0));
        }
        await leaveTroll();
        // A quest item in the bank counts as held for the server (obj_gettotal): Sedridor and the Duke then re-issue
        // nothing and Sedridor sends the bot "to get them from the bank". Take the quest's items out first; a run
        // resumed in the tower basement climbs out before the walk (walkPath takes no ladder).
        await leaveSedridor('recover bank');
        const bank = nearestBankTile({ x: q.pos()?.worldX ?? 0, z: q.pos()?.worldZ ?? 0 }, Object.values((travel as unknown as { banks: Record<string, { x: number; z: number; level: number }> }).banks));
        await q.walk('recover to bank', [{ x: bank.x, z: bank.z, tol: 3 }]);
        const opened: any = await q.s.bot.openBank();
        if (!opened?.success) throw Error('Rune Mysteries recovery: bank did not open');
        await q.waitUntil(() => (q.st()?.bank?.items?.length ?? 0) > 0, 10);
        const rows = (): any[] => q.st()?.bank?.items ?? [];
        for (const id of RUNE_MYSTERIES_ITEMS) {
            const row = rows().find((i: any) => i.id === id);
            if (!row || q.has(id)) continue;
            await q.s.bot.withdrawItem(row, 1);
            const got = await q.waitUntil(() => q.has(id), 10);
            console.log(`NOTE rune mysteries recovery: withdrew ${id} ${got ? 'ok' : 'unobserved'}`);
        }
        await q.s.bot.closeBank();
        decision = runeMysteriesDecision(questState(), q.inv().filter(i => i.count > 0).map(i => i.id));
        console.log(`NOTE rune mysteries recovery: after the bank ${decision}`);
    }
    if (decision === 'sedridor') {
        await toSedridor('recover');
        const outcome = () => sedridorOutcome(q.has(ITEM.pack), q.sawText);
        await q.talk('sedridor recover', sed, [/looking for the head wizard/i, /ok, here you are/i, /yes, certainly/i], () => outcome() !== 'unknown', SEDRIDOR, 120);
        const next = outcome();
        console.log(`NOTE rune mysteries recovery: sedridor says ${next}`);
        if (next === 'unknown' || next === 'bank') throw Error(`Rune Mysteries recovery: Sedridor named ${next === 'bank' ? 'a banked item the bank trip did not find' : 'no stage'}`);
        if (next === 'aubury') toAubury = true;
        if (next === 'duke') { needTalisman = true; await leaveSedridor('recover talisman'); }
        q.milestone('recover');
    }

    // 1. The Duke: "Have you any quests for me?", "Sure, no problem." gives the air talisman (duke_horacio.rs2:22-36).
    if (needTalisman) {
        if (!inLumbridgeCastleFloor1(q.pos())) {
            // A prior stage (e.g. Troll Romance at 2827,10065,1) can hand off on level 1 outside Lumbridge Castle:
            // exit Troll Stronghold via the west back exit & rocks first so routing never hits the Troll Arena Exit door.
            await leaveTroll();
            const wornStart = (q.st()?.equipment ?? []).filter((i: any) => i.count > 0).map((i: any) => i.id);
            const startupBank = typeof q.s.bot?.openBank === 'function'
                ? pickRuneMysteriesStartupBank(q.pos(), magicLevel(), q.cnt, wornStart, Math.max(0, 28 - q.inv().length), { dukeCheckpoint: options.dukeCheckpoint })
                : undefined;
            if (startupBank) {
                if (!q.near(startupBank.x, startupBank.z, 3)) {
                    await walkOrTravel('to startup bank', { x: startupBank.x, z: startupBank.z, tol: 2 });
                }
                const opened: any = await q.s.bot.openBank();
                if (opened?.success) {
                    checkedTeleBank = true;
                    const reqs = await withdrawTeleRunesAtOpenBank(true, 1);
                    if (reqs.length > 0) console.log(`RUNE_MYSTERIES_STARTUP_TELE ${JSON.stringify({ reqs })}`);
                    if (typeof q.s.bot.closeBank === 'function') await q.s.bot.closeBank();
                    else if (typeof q.s.bot.closeInterface === 'function') await q.s.bot.closeInterface();
                }
            }
            const pBeforeTele = q.pos();
            if (
                !options.dukeCheckpoint
                && pBeforeTele
                && pBeforeTele.level === 0
                && Math.max(Math.abs(pBeforeTele.worldX - DUKE.x), Math.abs(pBeforeTele.worldZ - DUKE.z)) > 100
                && canTeleport('magic:lumbridge_teleport')
            ) {
                await q.teleport('lumbridge startup teleport', 'magic:lumbridge_teleport', 3221, 3218);
            }
            const p = q.pos();
            const inSouthWing = p?.level === 0 && p.worldX >= 3204 && p.worldX <= 3216 && p.worldZ >= 3207 && p.worldZ <= 3211;
            const inCastleFront = p?.level === 0 && p.worldX >= 3213 && p.worldX <= 3225 && p.worldZ >= 3212 && p.worldZ <= 3225;
            if (inCastleFront) {
                await ensureRunOn();
                if (p.worldX >= 3217 && q.shutAt(3217, 3219) && q.shutAt(3217, 3218)) {
                    await q.openDoor('castle outer door', 3217, 3219);
                }
                await q.openDoor('castle south door', 3215, 3211);
            } else if (!inSouthWing) {
                await walkOrTravel('to castle stairs up', { x: 3205, z: 3209, tol: 2 });
            } else {
                await ensureRunOn();
            }
            if (!stairsUp()) {
                await walkOrTravel('to castle stairs up', { x: 3205, z: 3209, tol: 2 });
            }
            await q.climb('castle stairs up', stairsUp, /climb-up|climb/i, levelIs(1));
        }
        if (inLumbridgeCastleFloor1(q.pos())) {
            if (!inDukeRoom()) {
                await ensureRunOn();
                if (!q.near(3207, 3222, 14)) await q.walk('to duke door', [{ x: 3207, z: 3221, tol: 1, level: 1 }]);
                await q.openDoor('duke door enter', 3207, 3222);
            }
            await q.talk('duke', /^duke horacio$/i, [/any quests for me/i, /sure, no problem/i], () => q.has(ITEM.talisman), DUKE, 60, false, dukeTalkPlan(dragonState(), hasAntiDragonShield()));
            q.milestone(1);
        }
    }

    // 2. Down the castle: the Duke's door (loc 1536 at 3207,3222, level 1), the stairs at 3204,3207 (dragon row).
    if (inLumbridgeCastleFloor1(q.pos())) {
        await ensureRunOn();
        await q.openDoor('duke door leave', 3207, 3222);
        if (!stairsDown()) await q.walk('to stairs', [{ x: 3206, z: 3210, tol: 1 }]);
        await q.climb('castle stairs down', stairsDown, /climb-down/i, levelIs(0));
        q.milestone('castle');
    }

    if (options.dukeCheckpoint) {
        if (q.lvl() !== 0 || !q.has(ITEM.talisman) || questDone() || q.stats.died) throw Error('Duke checkpoint unobserved');
        return { ok: true, alreadyComplete: false, reward: true, eats: q.stats.eats };
    }

    if (q.has(ITEM.talisman) && !q.has(ITEM.pack) && !q.has(ITEM.notes)) {
        const wornNow = (q.st()?.equipment ?? []).filter((i: any) => i.count > 0).map((i: any) => i.id);
        const freeSlots = Math.max(0, 28 - q.inv().length);
        let withdrewFromBank = false;
        if (
            !checkedTeleBank
            && !inBasement()
            && typeof q.s.bot?.openBank === 'function'
            && needsRuneMysteriesTeleBank(magicLevel(), q.cnt, wornNow, freeSlots, { dukeCheckpoint: options.dukeCheckpoint })
        ) {
            await walkOrTravel('to draynor bank', DRAYNOR_BANK);
            const opened: any = await q.s.bot.openBank();
            if (opened?.success) {
                checkedTeleBank = true;
                withdrewFromBank = true;
                await withdrawTeleRunesAtOpenBank(false, 0);
            }
        }
        if (withdrewFromBank) {
            await walkFromBank(q.s, () => toSedridor('sed 1'));
        } else {
            await toSedridor('sed 1');
        }
        q.milestone('basement');

        // 4. Sedridor: "I'm looking for the head wizard.", "Ok, here you are.", "Yes, certainly." gives the package (2, 3).
        await q.talk('sedridor 1', sed, [/looking for the head wizard/i, /ok, here you are/i, /yes, certainly/i], () => q.has(ITEM.pack), SEDRIDOR, 120, false, SEDRIDOR_1_PLAN);
        q.milestone(3);
    }

    if (q.has(ITEM.pack) || toAubury) {
        // 5. Aubury's shop in Varrock
        await tryTeleport('varrock teleport', 'magic:varrock_teleport', 3212, 3424, { x: 3253, z: 3398, tol: 1 });
        if (!q.near(3253, 3398, 2)) await q.walk('to aubury', [{ x: 3253, z: 3398, tol: 1 }]);
        await q.openDoor('aubury door', 3253, 3399);
        if (q.has(ITEM.pack)) {
            await q.talk('aubury 1', /^aubury$/i, [/sent here with a package/i], () => !q.has(ITEM.pack), AUBURY, 60, true, AUBURY_1_PLAN);
            q.milestone(4);
            // aubury 1 leaves page 6 open; OPNPC1 closes it and starts aubury 2 on the same tick.
            const aubury = q.dialogOpen() ? q.npc(/^aubury$/i) : undefined;
            if (aubury) {
                await q.talkTo(aubury);
                await q.waitUntil(() => !q.dialogOpen() || q.sawText(/my gratitude to you/i), 3);
                if (q.dialogOpen() && !q.sawText(/my gratitude to you/i)) await q.converse([], () => !q.dialogOpen(), 3);
            }
        }
        await q.talk('aubury 2', /^aubury$/i, [], () => q.has(ITEM.notes), AUBURY, 60, false, AUBURY_2_PLAN);
        if (!q.has(ITEM.notes)) throw Error('Rune Mysteries notes unobserved; inspect bank or missing package/talisman stage');
        q.milestone(5);
    }

    if (q.has(ITEM.notes)) {
        // 6. Lumbridge teleport/walk, the tower again, Sedridor takes the notes and queues completion.
        if (q.lvl() === 0 && q.near(AUBURY.x, AUBURY.z, 10) && !canTeleport('magic:lumbridge_teleport')) await q.openDoor('aubury door exit', 3253, 3399);
        await tryTeleport('lumbridge teleport', 'magic:lumbridge_teleport', 3221, 3218, { x: 3109, z: 3167, tol: 1 });
        await toSedridor('sed 2');
        await q.talk('sedridor 2', sed, [], questDone, SEDRIDOR, 200, true, SEDRIDOR_2_PLAN);
        await q.converse([], () => !q.dialogOpen(), 10);
        q.milestone(6);
    }

    if (!await waitUntil(q.s, questDone, { timeoutTicks: 15 })) throw Error('Rune Mysteries completion unobserved; talisman is not completion proof');
    // Leave the basement; callers such as supply.ts can request Varrock East Bank staging explicitly.
    await leaveSedridor('finish');
    if (options.finishAtBank) {
        await tryTeleport('varrock finish', 'magic:varrock_teleport', 3212, 3424, { x: 3253, z: 3420, tol: 2 });
        if (!q.near(3253, 3420, 3)) await q.walk('varrock bank finish', [{ x: 3253, z: 3420, tol: 2 }]);
    }

    if (!q.has(ITEM.talisman)) throw Error('Rune Mysteries reward missing: recover earned air talisman from Sedridor');
    return { ok: questDone() && !q.stats.died, alreadyComplete: false, reward: q.has(ITEM.talisman), eats: q.stats.eats };
}

export async function runRuneMysteries(s: Session, options: { cap?: number; stop?: () => boolean; food?: number[]; eatAt?: number; dukeCheckpoint?: boolean; finishAtBank?: boolean } = {}): Promise<RuneMysteriesResult> {
    if (options.dukeCheckpoint && s.lifecycle?.domain !== 'practice') throw Error('Duke checkpoint needs a practice session');
    const q = await openQuest({ session: s, cap: options.cap ?? 4000, stop: options.stop, ...(options.food ? { food: options.food } : {}), eatAt: options.eatAt ?? 8, lumbridgeOk: true, burst: true, preserveAutoRetaliate: options.dukeCheckpoint });
    try {
        return await executeRuneMysteries(q, { dukeCheckpoint: options.dukeCheckpoint, finishAtBank: options.finishAtBank });
    } catch (error) {
        return { ok: false, alreadyComplete: false, reward: q.has(ITEM.talisman), eats: q.stats.eats, failure: String(error), detail: q.detail() };
    } finally { await q.dispose(); }
}

// Run directly, or imported by scripts/quest-sweep.ts with its session in globalThis.QUEST_SESSION.
const handed=(globalThis as {QUEST_SESSION?:Session}).QUEST_SESSION;
if(import.meta.main||handed){
 const {openBot,finish,serverFromEnv}=await import('../../packages/core/src/bot');
 const account=process.argv[2]!;
 const dukeCheckpoint=!handed&&process.argv[3]==='--duke-checkpoint';
 if (dukeCheckpoint) {
     if (!/^aiob[a-z0-9]+$/i.test(account ?? '')) throw Error('Duke checkpoint needs a bench fixture account');
     const { isLocalServer } = await import('../../packages/core/src/localserver');
     const { resolveBotEnvPath } = await import('../../packages/core/src/practice-paths');
     const env = await Bun.file(resolveBotEnvPath(account)).text();
     if (!isLocalServer(serverFromEnv(env))) throw Error('Duke checkpoint needs a local practice server');
 }
 const s=handed??await openBot(account);
 try{const result=await runRuneMysteries(s,{dukeCheckpoint});await finish([s],result.ok,`${dukeCheckpoint?'ironman-duke ':''}${JSON.stringify(result)}`);}
 catch(error){await finish([s],false,String(error));}
}

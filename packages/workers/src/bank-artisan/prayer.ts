// Banked/held bone burying worker consolidated from scripts/train-prayer.ts.
// Evidence: BONE=526 for prayer/bury-bones ladder coverage.
import { openBot, finish, getWorld, accountOf, sessionDied } from '../../../core/src/bot';
import type { Session } from '../../../core/src/inprocess';
import { waitUntil } from '../../../core/src/ticks';
import { walkPath, sessionWalker, goTo, type PathPoint } from '../../../core/src/walk';
import { boneXp, objId } from '../../../core/src/content-facts';
import { ferryWalk } from '../logistics/walk';
import { depositItemsBatchFast, hasDirectChannel, reserveUserEvents, tryDirectBankOpen, withdrawItemsBatchFast } from './burst';
import { xpForLevel } from './catalog';
import { walkCloseBank } from './magic';
import { combatDescend } from '../combat/melee-gather';
import { countById } from '../../../core/src/inventory-count';
import { readStatusRow } from '../../../core/src/practice-paths';
import { holdSessionPrayer } from '../../../core/src/prayer-guard';
import { surfaceTile } from '../../../core/src/zanaris';

const BONE = 526;
const PRAYER = 14;

export const BONE_XP: Record<number, number> = Object.fromEntries(
    ['bones', 'big bones', 'dragon bones'].map(bone => [objId(bone), boneXp(bone)]),
);

export interface PrayerOptions {
    target?: number;
    cap: number;
    maximum: number;
    reserve: number;
    bone?: number;
    held?: boolean;
    /** The bone count of the last observed bank (the status row); undefined when unknown. */
    bankBones?: number;
    /** Pack slots that a withdrawal leaves free (the wait filler keeps one for the item that its wait brings). */
    keepFreeSlots?: number;
    stop?: () => boolean;
}

export function prayerOptions(argv: string[] = process.argv, env: Record<string, string | undefined> = process.env): PrayerOptions {
    const bone = Number(env.BONE_ID ?? BONE);
    const held = env.BURY_HELD === '1';
    return {
        target: Number(argv[3] ?? env.TARGET_LEVEL ?? 43),
        cap: Number(env.CAP ?? 1500),
        maximum: Number(env.MAX_BURY ?? (held ? 1000000 : 175)),
        // BURY_HELD runs (the Ironman Prayer 99 steps) bury every owned bone: a kept 6 leaves Prayer short of 99, and the
        // Prayer 99 bone target (core/src/prayer-bones.ts) counts no reserve.
        reserve: Number(env.BONE_RESERVE ?? (held ? 0 : 6)),
        ...(bone === BONE ? {} : { bone }),
        ...(held ? { held } : {}),
    };
}

export function planPrayer(bones: number, xp: number, maximum = 175, reserve = 6, target = 43, each = BONE_XP[BONE]!) {
    return Math.max(0, Math.min(maximum, bones - reserve, Math.ceil((xpForLevel(target) - xp) / each)));
}

export function prayerBank(p: { worldX: number; worldZ: number; level: number }) {
    const near = (x: number, z: number, n: number) => p.level === 0 && Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) <= n;
    if (near(2655, 3283, 3)) return { x: 2655, z: 3283 };
    if (near(2619, 3332, 150)) return { x: 2619, z: 3332 };
    if (near(2725, 3493, 50)) return { x: 2725, z: 3493 };
    if (near(3185, 3436, 3)) return { x: 3185, z: 3436 };
    if (near(3253, 3420, 4)) return { x: 3253, z: 3420 };
    if (near(3092, 3243, 220)) return { x: 3092, z: 3243 };
    throw Error('no prayer progress: unsupported ordinary bank entry');
}

export const PRAYER_BANKS = [{ x: 2655, z: 3283 }, { x: 2619, z: 3332 }, { x: 2725, z: 3493 }, { x: 3185, z: 3436 }, { x: 3253, z: 3420 }, { x: 3092, z: 3243 }, { x: 3094, z: 3491 }];

/** The bone count in a status row's last observed bank; undefined when the row holds no bank list. */
export function statusBankBones(row: unknown, boneId: number): number | undefined {
    const bank = (row as { bank?: unknown } | null | undefined)?.bank;
    if (!Array.isArray(bank)) return undefined;
    return bank.reduce((n: number, i: { id?: unknown; count?: unknown }) => n + (i?.id === boneId && typeof i.count === 'number' ? i.count : 0), 0);
}

// The bank for a run that starts anywhere: the prayerBank entry, else the nearest known bank. A start underground
// (z >= 6400, such as after a disconnect in a dungeon) counts at its surface tile; the router walks out.
export function prayerTravelBank(p: { worldX: number; worldZ: number; level: number }) {
    try {
        return prayerBank(p);
    } catch {
        const { x, z } = surfaceTile({ x: p.worldX, z: p.worldZ, level: p.level });
        const d = (b: { x: number; z: number }) => Math.max(Math.abs(x - b.x), Math.abs(z - b.z));
        return PRAYER_BANKS.reduce((best, b) => (d(b) < d(best) ? b : best));
    }
}

type Approach = (s: Session, points: PathPoint[], cap: number, stop: () => boolean) => Promise<boolean>;

const approach: Approach = async (s, points, cap, stop) => {
    const last = points.at(-1)!;
    // An upstairs start walks down first by the stair walk the combat travel uses (the router alone stalls at the
    // Camelot Castle chapel door, 2750,3495).
    try {
        await combatDescend(s, stop);
    } catch (e) {
        console.log(`PRAYER_DESCEND_FAILED ${(e as Error).message}`);
        return false;
    }
    const p = s.sdk.getState()?.player;
    if (
        points.length === 1
        && p
        && (p.level !== 0 || Math.max(Math.abs(p.worldX - last.x), Math.abs(p.worldZ - last.z)) > 60)
        && !(await ferryWalk(s, { x: last.x, z: last.z, level: 0 }, async (tile, planBudgetMs) =>
            goTo(s, await getWorld(), tile, accountOf(s), { legTimeoutTicks: 100, planBudgetMs }),
        )).ok
    ) {
        return false;
    }
    return (await walkPath(await sessionWalker(s), points, { maxTicks: cap, stop })).ok;
};

export async function runPrayer(s: Session, o: PrayerOptions, walk: Approach = approach) {
    const goal = o.target ?? 43;
    const targetXp = xpForLevel(goal);
    const boneId = o.bone ?? 526;
    const XP = BONE_XP[boneId];
    if (XP === undefined) throw new Error('no prayer progress: unsupported bone id');
    if (
        !Number.isSafeInteger(goal)
        || goal < 43
        || goal > 99
        || !Number.isSafeInteger(o.cap)
        || o.cap < 1
        || o.cap > 1000000
        || !Number.isSafeInteger(o.maximum)
        || o.maximum < 1
        || o.maximum > 1000000
        || !Number.isSafeInteger(o.reserve)
        || o.reserve < (o.held ? 0 : 6)
    ) {
        throw new Error('no prayer progress: invalid bounded limits');
    }
    const state = () => s.sdk.getState();
    const inv = () => s.sdk.getInventory();
    const count = (items: readonly { id: number; count: number }[], id: number) => countById(items, id);
    const held = () => count(inv(), boneId);
    const xp = () => s.sdk.getSkillXp('Prayer') ?? 0;
    const level = () => s.sdk.getSkill('Prayer')?.baseLevel ?? 0;
    const hp = () => s.sdk.getSkill('Hitpoints')?.level ?? 0;
    if (!await waitUntil(s, () => !!state()?.player && hp() > 0 && level() > 0 && s.sdk.getSkillXp('Prayer') !== null, { timeoutTicks: 15 })) {
        throw new Error('no prayer progress: unknown skills');
    }
    const p0 = state()?.player;
    const start = s.tick();
    const initialXp = xp();
    const initialHp = hp();
    const initialLevel = level();
    if (!p0) throw new Error('no prayer progress: unknown entry');
    const bank = prayerTravelBank(p0);
    // A held run whose last observed bank holds none of this bone buries the pack where it stands: the bank trip would
    // only walk out of a dungeon and back for bones that are already in the pack. The reserve stays in the pack.
    const inPlace = !!o.held && o.bankBones === 0 && count(inv(), boneId) > o.reserve;
    const nearBank = () => {
        const p = state()?.player;
        return !!p && p.level === 0 && Math.max(Math.abs(p.worldX - bank.x), Math.abs(p.worldZ - bank.z)) <= 2;
    };
    const carried = () => [...inv(), ...s.sdk.getEquipment()].map(i => ({ id: i.id, count: i.count, slot: i.slot }));
    const worn = () => s.sdk.getEquipment().map(i => ({ id: i.id, count: i.count, slot: i.slot }));
    const entryCarried = JSON.stringify(carried());
    const entryEquipment = JSON.stringify(worn());
    console.log('PRAYER_ENTRY ' + JSON.stringify({ position: { x: p0.worldX, z: p0.worldZ, level: p0.level }, xp: initialXp, hp: initialHp, target: goal, cap: o.cap, maximum: o.maximum, reserve: o.reserve }));
    let travelling = !inPlace && !nearBank();
    let ended = false;
    let died = false;
    let unsafe = false;
    let stopRequested = false;
    let hpMin = hp();
    let buried = 0;
    let attempts = 0;
    let failure = '';
    let stop = 'input-insufficient';
    let firstBoneXp: number | undefined;
    let phase = 0;
    let toggledOn = false;
    let toggledOff = false;
    let verification: ReturnType<typeof holdSessionPrayer> | undefined;
    let prayerPointsOn = 0;
    let bankObservedAt: number | undefined;
    let snapshot: { id: number; count: number }[] | undefined;
    let initial: Map<number, number> | undefined;
    const bankCount = () => count(snapshot ?? [], boneId);
    const goalReached = () => level() >= goal || xp() >= targetXp;
    const stopped = () => (stopRequested ||= !!o.stop?.());
    const off = s.onTick(() => {
        stopped();
        const p = state()?.player;
        hpMin = Math.min(hpMin, hp());
        if (sessionDied(p0, p)) died = true;
        // Bank travel may cross floors (an upstairs start); bank work runs on the ground floor beside the bank.
        if (hp() < initialHp || !p || (!travelling && !inPlace && (p.level !== 0 || !nearBank()))) unsafe = true;
    });
    void s.ended?.then(() => { ended = true; });
    const over = () => ended || died || unsafe || stopped() || s.tick() - start >= o.cap;
    const capture = () => {
        const b = s.bankObservation?.();
        if (!b) throw new Error('no prayer progress: bank data unknown');
        snapshot = b.items.map(i => ({ id: i.id, count: i.count }));
        bankObservedAt = b.at;
    };
    const blockingUi = () => !!state()?.dialog?.isOpen || (!!state()?.interface?.isOpen && !state()?.bank?.isOpen);
    const open = async () => {
        if (state()?.bank?.isOpen && s.bankObservation?.()) {
            capture();
            return;
        }
        const gen = s.bankObservation?.()?.generation ?? 0;
        for (let attempt = 0; attempt < 2; attempt++) {
            if (blockingUi()) await s.bot.dismissBlockingUI();
            if (ended || died) throw new Error('no prayer progress: session ended before bank cleanup');
            // An event's NPC click can replace an accepted bank click in the same tick.
            // Return unspent bones on interruption without waiting for the SDK wall timeout.
            if (stopped() && hasDirectChannel(s)) {
                if (!await tryDirectBankOpen(s, bank, { requireObservation: true, timeoutTicks: 4, stop: () => ended || died })) continue;
            } else {
                if (!(await s.bot.openBank()).success) throw new Error('no prayer progress: bank open failed');
                await waitUntil(s, () => (!!state()?.bank?.isOpen && (s.bankObservation?.()?.generation ?? 0) > gen) || blockingUi() || ended || died, { timeoutTicks: 15 });
            }
            if (state()?.bank?.isOpen && (s.bankObservation?.()?.generation ?? 0) > gen) {
                capture();
                return;
            }
            if (!blockingUi()) break;
        }
        throw new Error('no prayer progress: bank readiness unknown');
    };
    const deposit = async () => {
        const item = inv().find(i => i.id === boneId);
        if (item) {
            const before = bankCount();
            const amount = held();
            if (hasDirectChannel(s)) {
                const res = await depositItemsBatchFast(s, [{ id: boneId, amount: -1 }], { timeoutTicks: 10 });
                if (!res.ok || !await waitUntil(s, () => held() === 0 && count(s.bankObservation?.()?.items ?? [], boneId) === before + amount, { timeoutTicks: 10 })) {
                    throw new Error('no prayer progress: bone deposit mismatch');
                }
            } else {
                if (!(await s.bot.depositItem(item, -1)).success || !await waitUntil(s, () => held() === 0 && count(s.bankObservation?.()?.items ?? [], boneId) === before + amount, { timeoutTicks: 10 })) {
                    throw new Error('no prayer progress: bone deposit mismatch');
                }
            }
        }
        capture();
    };
    const close = async () => {
        if (!(await s.bot.closeBank()).success || !await waitUntil(s, () => !state()?.bank?.isOpen, { timeoutTicks: 5 })) {
            throw new Error('no prayer progress: bank close unobserved');
        }
    };
    const totals = () => {
        const m = new Map<number, number>();
        for (const i of [...(snapshot ?? []), ...inv(), ...s.sdk.getEquipment()]) m.set(i.id, (m.get(i.id) ?? 0) + i.count);
        return m;
    };
    const prayerOn = () => state()?.prayers?.activePrayers?.[PRAYER];
    const buryHeld = async (planned: number) => {
        while (held() > 0 && buried < planned && !goalReached() && !over()) {
            if (state()?.interface?.isOpen && !state()?.bank?.isOpen) await s.bot.dismissBlockingUI();
            if (goalReached() || over()) break;
            const bone = inv().find(i => i.id === boneId);
            const option = bone?.optionsWithIndex.find(op => /^bury$/i.test(op.text));
            if (!bone || option?.opIndex !== 1) throw new Error('no prayer progress: observed Bury1 option missing');
            const before = held();
            const beforeXp = xp();
            let sent: { success: boolean };
            if (hasDirectChannel(s)) {
                const bankOpenNow = Boolean(state()?.bank?.isOpen);
                if (bankOpenNow) {
                    // MoveClickHandler.ts:30-32 closes bank_main synchronously ahead of burying bone 0 on the same tick.
                    await reserveUserEvents(s, 2);
                    const closedSent = await walkCloseBank(s, { reserve: false });
                    if (!closedSent) await close();
                    await s.direct({ type: 'useInventoryItem', slot: bone.slot, optionIndex: option.opIndex, reason: 'SDK' });
                } else {
                    await reserveUserEvents(s, 1);
                    await s.direct({ type: 'useInventoryItem', slot: bone.slot, optionIndex: option.opIndex, reason: 'SDK' });
                }
                sent = { success: true };
            } else {
                sent = await s.sdk.sendUseItem(bone.slot, option.opIndex);
            }
            attempts++;
            await waitUntil(s, () => (held() < before && xp() > beforeXp) || ended || died, { timeoutTicks: 8 });
            if (hasDirectChannel(s) && held() === before && xp() === beforeXp && state()?.bank?.isOpen && !ended && !died && !over()) {
                // Fallback to an observed bank close if the fast close did not clear bank_main before the bury arrived.
                await close();
                await reserveUserEvents(s, 1);
                await s.direct({ type: 'useInventoryItem', slot: bone.slot, optionIndex: option.opIndex, reason: 'SDK' });
                attempts++;
                await waitUntil(s, () => (held() < before && xp() > beforeXp) || ended || died, { timeoutTicks: 8 });
            }
            const debit = before - held();
            const gain = xp() - beforeXp;
            buried += Math.max(0, debit);
            if (!sent.success || debit !== 1 || gain <= 0) throw new Error('no prayer progress: Bury debit/XP unobserved');
            if (firstBoneXp === undefined) {
                firstBoneXp = gain;
                const low = Math.floor(XP);
                const high = Math.ceil(XP);
                if ((gain !== low && gain !== high) || (initialXp === 0 && gain !== low)) {
                    throw new Error(`no prayer progress: unexpected first bone XP ${gain}`);
                }
                phase = gain === high && high !== low ? XP - low : 0;
            }
            if (xp() !== initialXp + Math.floor(XP * buried + phase)) throw new Error('no prayer progress: unexpected bone XP rate');
        }
    };
    try {
        if (inPlace) {
            if (over()) throw Error('no prayer progress: stopped before burial');
            await s.bot.dismissBlockingUI();
            initial = totals();
            console.log('PRAYER_IN_PLACE ' + JSON.stringify({ held: held(), bankBones: o.bankBones }));
            await buryHeld(planPrayer(held(), initialXp, o.maximum, o.reserve, goal, XP));
        }
        if (travelling) {
            if (over()) throw Error('no prayer progress: stopped before bank travel');
            await s.bot.dismissBlockingUI();
            const points: PathPoint[] = p0.worldX >= 3180 && p0.level === 0 && p0.worldZ < 6400 && bank.x === 3092
                ? [{ x: 3180, z: 3270, tol: 2 }, { x: 3140, z: 3270, tol: 2 }, { x: 3100, z: 3270, tol: 2 }, { x: 3089, z: 3266, tol: 2 }, { x: 3092, z: 3250, tol: 1 }, { ...bank, tol: 1 }]
                : [{ ...bank, tol: 1 }];
            if (!await walk(s, points, Math.min(400, o.cap - (s.tick() - start)), over) || !nearBank() || over()) {
                throw Error('no prayer progress: ordinary bank travel failed');
            }
            travelling = false;
        }
        if (!inPlace) {
            if (over()) throw Error('no prayer progress: stopped before bank work');
            // A held run counts its pack again at the bank: the eat guard can eat on the way there.
            if (!o.held && JSON.stringify(carried()) !== entryCarried) throw Error('no prayer progress: entry assets changed during travel');
            await open();
            initial = totals();
            await deposit();
            const demand = Math.max(0, Math.ceil((targetXp - initialXp) / XP));
            if (!o.held && bankCount() - o.reserve < demand) {
                throw Error(`no prayer progress: insufficient owned bones: need ${demand}, available ${Math.max(0, bankCount() - o.reserve)}`);
            }
            if (!o.held && o.maximum < demand) throw Error(`no prayer progress: MAX_BURY ${o.maximum} below demand ${demand}`);
            const planned = planPrayer(bankCount(), initialXp, o.maximum, o.reserve, goal, XP);
            while (buried < planned && !goalReached() && !over()) {
                const batch = Math.min(planned - buried, 28 - inv().length - (o.keepFreeSlots ?? 0));
                if (batch < 1) throw new Error('no prayer progress: protected kit leaves no slots');
                const item = state()?.bank.items.find(i => i.id === boneId);
                if (hasDirectChannel(s)) {
                    const free = Math.max(0, 28 - inv().length);
                    if (!item || !(await withdrawItemsBatchFast(s, [{ id: boneId, amount: batch, name: item.name, fillAllIfFreeSlotsMatch: batch >= free }], { timeoutTicks: 8 })).ok || held() !== batch) {
                        throw new Error('no prayer progress: bone withdrawal mismatch');
                    }
                } else {
                    if (!item || !(await s.bot.withdrawItem(item, batch, { asNote: false })).success || !await waitUntil(s, () => held() === batch, { timeoutTicks: 8 })) {
                        throw new Error('no prayer progress: bone withdrawal mismatch');
                    }
                }
                if (!hasDirectChannel(s)) await close();
                await buryHeld(planned);
                if (held() > 0 || (buried < planned && !goalReached() && !over())) {
                    await open();
                    await deposit();
                }
            }
        }
        stop = stopped() ? 'stop-file' : goalReached() ? 'target-level' : over() ? (unsafe ? 'unsafe' : 'cap') : buried === o.maximum ? 'max-bury' : 'input-insufficient';
        if (goalReached() && !over()) {
            if (!await waitUntil(s, () => level() >= goal, { timeoutTicks: 5 })) throw new Error('no prayer progress: goal level unobserved');
            if (state()?.bank?.isOpen) await close();
            await s.bot.dismissBlockingUI();
            if (prayerOn() === undefined) throw new Error('no prayer progress: protection state unknown');
            // Unscoped toggles put the guard in manual mode for every later worker in this login.
            verification = holdSessionPrayer(s.sdk);
            if (!prayerOn()) await s.direct({ type: 'togglePrayer', prayerIndex: PRAYER, reason: 'verify Protect from Melee' });
            if (!await waitUntil(s, () => (prayerOn() === true && (state()?.prayers.prayerPoints ?? 0) > 0) || over(), { timeoutTicks: 8 }) || prayerOn() !== true || (state()?.prayers.prayerPoints ?? 0) <= 0) {
                throw new Error('no prayer progress: Protect from Melee ON/points unobserved');
            }
            toggledOn = true;
            prayerPointsOn = state()!.prayers.prayerPoints;
        }
    } catch (e) {
        failure = e instanceof Error ? e.message : String(e);
    } finally {
        try {
            if (!ended && !died) {
                if (prayerOn() === true) {
                    verification ??= holdSessionPrayer(s.sdk);
                    await s.direct({ type: 'togglePrayer', prayerIndex: PRAYER, reason: 'finish prayer verification OFF' });
                    if (!await waitUntil(s, () => prayerOn() === false, { timeoutTicks: 8 })) throw new Error('Protect from Melee OFF unobserved');
                }
                toggledOff = prayerOn() === false;
            }
        } catch (e) {
            failure ||= `no prayer progress: ${String(e)}`;
        } finally {
            verification?.release();
        }
        if (!ended && !died) {
            try {
                if (initial && !inPlace && nearBank()) {
                    await open();
                    await deposit();
                }
            } catch (e) {
                failure ||= `cleanup ${String(e)}`;
            }
        }
        off();
    }
    if (stopped()) stop = 'stop-file';
    const final = totals();
    const initialBones = initial?.get(boneId) ?? 0;
    const preserved = !!initial && [...new Set([...initial.keys(), ...final.keys()])].every(id => (final.get(id) ?? 0) === (initial!.get(id) ?? 0) - (id === boneId ? buried : 0));
    const equipmentPreserved = JSON.stringify(worn()) === entryEquipment;
    // An in-place run keeps its reserve, and any bones the target did not need, in the pack: there is no bank.
    const leftoverOk = inPlace ? held() >= o.reserve : held() === 0 && bankCount() >= o.reserve;
    if (!preserved || !equipmentPreserved || !leftoverOk) {
        failure ||= 'no prayer progress: final bank/reserve/asset proof failed';
    }
    const placed = inPlace || nearBank();
    const targetMet = !failure && !ended && !died && !unsafe && !stopped() && level() >= goal && xp() >= targetXp && placed && toggledOn && toggledOff && preserved;
    const gained = level() - initialLevel;
    // No bone above the reserve in the seen bank and pack: the step had nothing to do, and the next steps of its row go on.
    const noBones = !!initial && initialBones <= o.reserve;
    const bonesOut = !!o.held && stop === 'input-insufficient' && (buried > 0 || noBones) && held() === (inPlace ? o.reserve : 0);
    const heldOk = bonesOut && !failure && !ended && !died && !unsafe && !stopped() && placed && preserved;
    return {
        ok: targetMet || heldOk,
        gained,
        targetMet,
        target: goal,
        buried,
        attempts,
        initialBones,
        boneBank: bankCount(),
        heldBones: held(),
        consumed: initialBones - (final.get(boneId) ?? 0),
        xpGain: xp() - initialXp,
        initialXp,
        finalXp: xp(),
        finalLevel: level(),
        firstBoneXp: firstBoneXp ?? 0,
        rateVerified: firstBoneXp !== undefined && !failure,
        toggledOn,
        toggledOff,
        prayerPointsOn,
        prayerPointsFinal: state()?.prayers?.prayerPoints ?? 0,
        bankObservedAt,
        preserved,
        equipmentPreserved,
        hpMin,
        died,
        stop,
        ticks: s.tick() - start,
        failure: failure || (!targetMet && !heldOk ? 'no prayer progress: bounded goal unmet' : '-'),
    };
}

export async function runPrayerCli(
    method: string,
    account: string,
    args: readonly string[],
    env: Readonly<Record<string, string | undefined>>,
    stopFlag?: () => boolean,
): Promise<number> {
    if (method !== 'bury') throw Error(`unknown prayer method: ${method}`);
    let stopped = false;
    const s = await openBot(account, { onStop: async () => { stopped = true; } }).catch(e => finish([], false, `login: ${String(e)}`));
    const synthArgv = ['bun', 'aio-skiller', account, ...args];
    try {
        const opts = prayerOptions(synthArgv, env);
        const bankBones = opts.held ? statusBankBones(readStatusRow(account), opts.bone ?? BONE) : undefined;
        const r = await runPrayer(s, { ...opts, ...(bankBones === undefined ? {} : { bankBones }), stop: () => stopped || !!stopFlag?.() });
        console.log(`PRAYER_BANK ${JSON.stringify(r)}`);
        await finish([s], r.ok, `mode=prayer ${Object.entries(r).map(([k, v]) => `${k}=${v}`).join(' ')}`);
        return r.ok ? 0 : 1;
    } catch (e) {
        await finish([s], false, String(e));
        return 1;
    }
}

// Strict worker step for planner row rune-axe:
// Mines 8 coal + 1 runite ore in the Heroes' Guild basement, smelts 1 rune bar at the Falador furnace, smiths 1 rune axe
// at Doric's anvil, and returns to the Falador west bank.
// Reuses scripts/measure/rune-axe-make.ts route, adding strict bank kit staging, 3-tick knife fallback for non-rune
// pickaxes, and early exit when a rune axe is already owned.
// Usage: bun scripts/route/rune-axe.ts <account>
import { ensureBankOpen } from '../../packages/core/src/bank-trip';
import { accountOf, getWorld, openBot, settle } from '../../packages/core/src/bot';
import { depositPack } from '../../packages/core/src/deposit';
import type { Session } from '../../packages/core/src/inprocess';
import { ledgerPhaseOf, setLedgerPhase } from '../../packages/core/src/ledger';
import { componentId } from '../../packages/core/src/logout';
import { waitTicks, waitUntil } from '../../packages/core/src/ticks';
import { siteToken } from '../../packages/core/src/site-census';
import { CONTESTED_WORD, type RespawnWatch, offlineRespawnAsk, respawnWatch } from '../../packages/core/src/wait-offline';
import { goTo } from '../../packages/core/src/walk';
import { smithRecipe } from '../../packages/workers/src/bank-artisan/recipes';
import { HAMMER, SMITH_POST_DELAY_TICKS, smithBatchClickOption } from '../../packages/workers/src/bank-artisan/smithing';
import { KNIFE, NORMAL_LOGS, findKnifeResetLog, knifeCut, pickKnifeResetLog } from '../../packages/workers/src/gather/knife-reset';
import { HEROES_RUNITE_ROCKS, mineRock, observeHeroesRunite, oreProfileRespawnTicks, runMiningSession, selectAvailableRuniteRock } from '../../packages/workers/src/gather/mining';
import { normalizeGatherConfig } from '../../packages/workers/src/gather/types';
import { RUNITE_SPOTTER_SCRIPT, primeAction, readRuniteSpot, snipeStep, snipeTarget } from '../../packages/workers/src/gather/runite-spot';
import { PICKAXES } from './smith-unlock';
import { countById } from '../../packages/core/src/inventory-count';

export const RUNITE_ORE = 451;
export const COAL = 453;
export const RUNE_BAR = 2363;
export const RUNE_AXE = 1359;
export const RUNE_PICKAXE = 1275;
export const COAL_STAND = { x: 2936, z: 9894, level: 0 };
export const RUNITE_STAND = { x: 2937, z: 9883, level: 0 };
export const FURNACE = { x: 2975, z: 3368, id: 2781 };
export const FURNACE_STAND = { x: 2974, z: 3369, level: 0 };
export const DORIC_ANVIL = { x: 2950, z: 3451, id: 2782 };
export const ANVIL_STAND = { x: 2951, z: 3451, level: 0 };
export const FALADOR_WEST_BANK = { x: 2946, z: 3368, level: 0 };
// 8 coal + 1 runite ore + optional kit items already held.
export const RUNE_AXE_ORES_SLOTS = 9;
// The longest online wait for a runite rock that is due back within the rerun cost.
export const RUNITE_NO_ROCK_WAIT_TICKS = 30;
// Ticks to wait for the rock tiles to load before a depleted pair counts as seen.
export const RUNITE_SCAN_TICKS = 5;
/** The server's runite respawn delay (mine.dbrow runite_rock_table rock_respawnrate, 2400 ticks). */
export const RUNITE_RESPAWN_TICKS = oreProfileRespawnTicks('heroes-runite');
// The rerun logs in beside the rock with the mined coal still held, so it repeats only the login and a short scan,
// not the ticks this run spent.
export const RUNITE_RERUN_COST_TICKS = 15;
/** The logged-out wait while the spotter record has no respawn time and no latest return for any rock. */
export const SPOT_UNKNOWN_WAIT_TICKS = 600;

/**
 * The error for depleted rocks. `waitTicks` is the respawn left: the full delay when the depletion tick is unknown. The
 * site token lets the runner keep the rerun logged out while another player stands at the rocks (core/src/site-census.ts).
 */
export function runiteDepletedError(waitedTicks: number, waitTicks = RUNITE_RESPAWN_TICKS): string {
    const ask = offlineRespawnAsk({
        waitTicks,
        rerunCostTicks: RUNITE_RERUN_COST_TICKS,
        targetMet: false,
    });
    return `runite: depleted after ${waitedTicks}t${ask ? ` ${ask} ${CONTESTED_WORD} ${siteToken('heroes-runite')}` : ''}`;
}

/**
 * What the runite loop does with no minable rock: scan while the rock tiles load, wait online while the first rock
 * is due back within the rerun cost, else leave with a logged-out wait sized to the respawn left.
 */
export function runiteNoRockStep(o: {
    locs: Parameters<typeof observeHeroesRunite>[0];
    watch: RespawnWatch;
    tick: number;
    emptyTicks: number;
    maxOnlineWait?: number;
}): { action: 'wait' } | { action: 'leave'; error: string } {
    const seen = observeHeroesRunite(o.locs, o.watch, o.tick);
    if (seen < HEROES_RUNITE_ROCKS.length && o.emptyTicks < RUNITE_SCAN_TICKS) return { action: 'wait' };
    const left = o.watch.remaining(RUNITE_RESPAWN_TICKS, o.tick);
    const due = left <= RUNITE_RERUN_COST_TICKS;
    if (due && o.emptyTicks < (o.maxOnlineWait ?? RUNITE_NO_ROCK_WAIT_TICKS)) return { action: 'wait' };
    return { action: 'leave', error: runiteDepletedError(o.emptyTicks, due ? RUNITE_RESPAWN_TICKS : left) };
}

export function runeAxeKitMissing(
    heldOrWorn: (id: number) => boolean,
    invCount: number,
    heldOres: { coal?: number; runite?: number; bar?: number } = {},
): { needPick: boolean; needHammer: boolean; needBank: boolean } {
    const hasBar = (heldOres.bar ?? 0) > 0;
    const coalNeeded = hasBar ? 0 : Math.max(0, 8 - (heldOres.coal ?? 0));
    const runiteNeeded = hasBar ? 0 : Math.max(0, 1 - (heldOres.runite ?? 0));
    const needPick = !hasBar && (coalNeeded > 0 || runiteNeeded > 0) && !PICKAXES.some(id => heldOrWorn(id));
    const needHammer = !heldOrWorn(HAMMER);
    const freeSlots = 28 - invCount;
    return {
        needPick,
        needHammer,
        needBank: needPick || needHammer || freeSlots < coalNeeded + runiteNeeded,
    };
}

export async function makeRuneAxe(
    s: Session,
    opts: { cap?: number; stop?: () => boolean; bankFinal?: boolean } = {},
) {
    const cap = opts.cap ?? Number(process.env.CAP ?? 3000);
    if (!Number.isSafeInteger(cap) || cap < 1) throw Error('invalid rune-axe CAP');
    const start = s.tick();
    const inv = () => s.sdk.getInventory() ?? [];
    const eq = () => s.sdk.getEquipment?.() ?? [];
    const held = (id: number) => countById(inv(), id);
    const owns = (id: number) => held(id) > 0 || eq().some(e => e.id === id);
    const pos = () => s.sdk.getState()!.player!;
    const locs = () => s.sdk.getState()?.nearbyLocs ?? [];
    const left = () => cap - (s.tick() - start);
    const halt = () => !!opts.stop?.() || left() <= 0;

    if (owns(RUNE_AXE)) {
        return { ok: true, ticks: 0, axe: held(RUNE_AXE) || 1, alreadyOwned: true, legs: {} as Record<string, number> };
    }

    const legs: Record<string, number> = {};
    let mark = s.tick();
    const leg = (name: string) => {
        legs[name] = s.tick() - mark;
        mark = s.tick();
        console.log(`LEG ${name} ${legs[name]} at=${pos().worldX},${pos().worldZ},${pos().level}`);
    };
    const closeUi = async () => {
        const st = s.sdk.getState();
        if ((st?.dialog?.isOpen || st?.interface?.isOpen || (st as any)?.modalOpen) && typeof s.direct === 'function') {
            await s.direct({ type: 'closeModal', reason: 'SDK' });
            await waitUntil(s, () => !s.sdk.getState()?.dialog?.isOpen && !s.sdk.getState()?.interface?.isOpen, { timeoutTicks: 3 });
        }
    };
    const go = async (to: { x: number; z: number; level: number }, label: string) => {
        const p = pos();
        if (p.level === to.level && Math.max(Math.abs(p.worldX - to.x), Math.abs(p.worldZ - to.z)) <= 2) return;
        const prevPhase = ledgerPhaseOf(s);
        setLedgerPhase(s, 'route-plan');
        try {
            const r = await goTo(s, await getWorld(), to, accountOf(s));
            const after = pos();
            if (!r.ok && !(after.level === to.level && Math.max(Math.abs(after.worldX - to.x), Math.abs(after.worldZ - to.z)) <= 2)) {
                throw Error(`${label}: ${r.detail ?? r.reason}`);
            }
        } finally {
            setLedgerPhase(s, prevPhase);
        }
    };

    const fletchLv = () => s.sdk.getSkill('Fletching')?.baseLevel ?? s.sdk.getSkill('Fletching')?.level ?? 1;
    const kitState = runeAxeKitMissing(owns, inv().length, { coal: held(COAL), runite: held(RUNITE_ORE), bar: held(RUNE_BAR) });
    if (kitState.needBank) {
        await go(FALADOR_WEST_BANK, 'walk to Falador west bank');
        const opened = await ensureBankOpen(s as any, { targetBank: FALADOR_WEST_BANK, boundsRadius: 4, requireObservation: true, timeoutTicks: 15, stop: halt });
        if (!opened.ok) throw Error(`Falador west bank did not open: ${opened.message ?? 'unknown'}`);
        const bankRows = () => s.sdk.getState()?.bank?.items ?? [];
        if (bankRows().some(i => i.id === RUNE_AXE && i.count > 0)) {
            await s.bot.closeBank().catch(() => undefined);
            return { ok: true, ticks: s.tick() - start, axe: 1, alreadyOwned: true, legs };
        }
        const flv = fletchLv();
        const resetLogId = !owns(RUNE_PICKAXE)
            ? (pickKnifeResetLog(inv(), flv)?.id ?? pickKnifeResetLog(bankRows(), flv)?.id)
            : undefined;
        await depositPack(
            s,
            i => PICKAXES.includes(i.id) || i.id === HAMMER || i.id === KNIFE || (resetLogId !== undefined && i.id === resetLogId) || i.id === COAL || i.id === RUNITE_ORE || i.id === RUNE_BAR,
        );
        while (held(COAL) > 8) {
            const extraCoal = inv().find(i => i.id === COAL);
            if (!extraCoal) break;
            await s.bot.depositItem(extraCoal, 1);
            await waitTicks(s, 1);
        }
        if (resetLogId !== undefined && held(resetLogId) > 1) {
            const extraLog = inv().find(i => i.id === resetLogId);
            if (extraLog) await s.bot.depositItem(extraLog, held(resetLogId) - 1);
        }
        if (!PICKAXES.some(owns)) {
            const pickRow = PICKAXES.map(id => bankRows().find(i => i.id === id)).find(Boolean);
            if (!pickRow) throw Error('rune-axe: no pickaxe in pack, worn, or bank');
            if (!(await s.bot.withdrawItem(pickRow, 1)).success) throw Error('rune-axe: pickaxe withdraw refused');
            await waitUntil(s, () => owns(pickRow.id), { timeoutTicks: 5 });
        }
        if (!owns(HAMMER)) {
            const hammerRow = bankRows().find(i => i.id === HAMMER);
            if (!hammerRow) throw Error('rune-axe: no hammer in pack or bank');
            if (!(await s.bot.withdrawItem(hammerRow, 1)).success) throw Error('rune-axe: hammer withdraw refused');
            await waitUntil(s, () => owns(HAMMER), { timeoutTicks: 5 });
        }
        if (!owns(RUNE_PICKAXE)) {
            if (held(KNIFE) === 0) {
                const knifeRow = bankRows().find(i => i.id === KNIFE);
                if (knifeRow) {
                    await s.bot.withdrawItem(knifeRow, 1);
                    await waitUntil(s, () => held(KNIFE) > 0, { timeoutTicks: 5 });
                }
            }
            if (held(KNIFE) > 0 && resetLogId !== undefined && held(resetLogId) === 0) {
                const logRow = bankRows().find(i => i.id === resetLogId);
                if (logRow) {
                    await s.bot.withdrawItem(logRow, 1);
                    await waitUntil(s, () => held(resetLogId) > 0, { timeoutTicks: 5 });
                }
            }
        }
        if (held(RUNE_BAR) === 0) {
            const barRow = bankRows().find(i => i.id === RUNE_BAR);
            if (barRow) {
                await s.bot.withdrawItem(barRow, 1);
                await waitUntil(s, () => held(RUNE_BAR) > 0, { timeoutTicks: 5 });
            } else {
                if (held(RUNITE_ORE) === 0) {
                    const oreRow = bankRows().find(i => i.id === RUNITE_ORE);
                    if (oreRow) {
                        await s.bot.withdrawItem(oreRow, 1);
                        await waitUntil(s, () => held(RUNITE_ORE) > 0, { timeoutTicks: 5 });
                    }
                }
                if (held(COAL) < 8) {
                    const coalRow = bankRows().find(i => i.id === COAL);
                    const need = Math.min(8 - held(COAL), coalRow?.count ?? 0);
                    if (coalRow && need > 0) {
                        const wantCoal = held(COAL) + need;
                        await s.bot.withdrawItem(coalRow, need);
                        await waitUntil(s, () => held(COAL) >= wantCoal, { timeoutTicks: 5 });
                    }
                }
            }
        }
        await s.bot.closeBank().catch(() => undefined);
        leg('bankKit');
    }

    const mine = async (profile: string, ore: number, wantNew: number, wantTotal = wantNew) => {
        const useKnife = !owns(RUNE_PICKAXE) && !!findKnifeResetLog(inv(), fletchLv());
        const r = await runMiningSession(s, normalizeGatherConfig({
            skill: 'mining',
            method: 'at-site',
            args: [profile, String(wantNew), String(Math.max(1, left()))],
            env: { MINING_ROTATE: '1', MINING_DROP: '0', MINING_KNIFE: useKnife ? '1' : '0', IDLE_TICKS: '600' },
        }), halt);
        console.log(`MINE ${profile} ${r.detail}`);
        if (!r.ok || held(ore) < wantTotal) throw Error(`${profile}: ${held(ore)} of ${wantTotal}: ${r.detail}`);
    };
    const useOn = async (item: number, loc: { x: number; z: number; id: number }, product: number, label: string) => {
        await closeUi();
        const slot = inv().find(i => i.id === item)?.slot;
        const target = locs().find(l => l.x === loc.x && l.z === loc.z && l.id === loc.id);
        if (slot === undefined || !target) throw Error(`${label}: item ${slot !== undefined} loc ${!!target}`);
        await s.sdk.sendUseItemOnLoc(slot, target.x, target.z, target.id);
        if (product < 0) return;
        if (!(await waitUntil(s, () => halt() || held(product) > 0, { timeoutTicks: 20 })) || held(product) < 1) {
            throw Error(`${label}: no product`);
        }
    };
    const mineRuniteWithKnife = async (
        rock: NonNullable<ReturnType<typeof selectAvailableRuniteRock>>,
        spec: NonNullable<ReturnType<typeof findKnifeResetLog>>,
    ) => {
        const opt = rock.optionsWithIndex.find(o => /^mine$/i.test(o.text))?.opIndex ?? 1;
        const make1 = componentId(spec.menu);
        const cursor0 = Math.max(-1, ...(s.sdk.getState()?.gameMessages ?? []).map(m => m.observationId ?? m.tick));
        const refusal = () =>
            s.sdk.getState()?.gameMessages.find(
                m => (m.observationId ?? m.tick) > cursor0 && /can't reach|cannot reach|need a mining|no ore currently/i.test(m.text),
            )?.text;
        const rockUp = () => locs().some(l => l.x === rock.x && l.z === rock.z && l.id === rock.id && l.optionsWithIndex.some(o => /^mine$/i.test(o.text)));
        const t0 = s.tick();
        while (held(RUNITE_ORE) < 1 && !halt() && rockUp() && !refusal()) {
            // Server truth (mining.rs2:158): runite rolls p_delay(0) before depleting and awarding ore on the next tick.
            if (s.sdk.getState()?.player?.delayed) {
                await waitTicks(s, 1);
                continue;
            }
            const cut = knifeCut(inv(), make1, spec.id);
            if (!cut || typeof s.direct !== 'function') break;
            const actions: { type: string; [k: string]: unknown }[] = [];
            if (s.sdk.getState()?.dialog?.isOpen || s.sdk.getState()?.modalOpen) {
                actions.push({ type: 'closeModal', reason: 'SDK' });
            }
            for (const c of cut) actions.push({ ...c, reason: 'SDK' });
            actions.push({ type: 'interactLoc', x: rock.x, z: rock.z, locId: rock.id, optionIndex: opt, reason: 'SDK' });
            const replies = await Promise.all(actions.map(a => s.direct!(a as any)));
            const last = replies.at(-1) as { success?: boolean; message?: string } | undefined;
            if (last && last.success === false) {
                return { reason: String(last.message ?? 'rejected'), ticks: s.tick() - t0 };
            }
            const sentTick = s.tick();
            await waitUntil(s, () => halt() || held(RUNITE_ORE) >= 1 || !rockUp() || !!refusal() || (s.tick() > sentTick && !!(s.sdk.getState()?.dialog?.isOpen || s.sdk.getState()?.modalOpen)), { timeoutTicks: 3 });
        }
        return {
            reason: held(RUNITE_ORE) >= 1 ? 'mined' : refusal() ?? (!rockUp() ? 'rock-gone' : 'timeout'),
            ticks: s.tick() - t0,
        };
    };

    if (held(RUNE_BAR) < 1 && held(COAL) < 8) {
        await go(COAL_STAND, 'walk to the guild coal');
        leg('walkToCoal');
        await mine('coal_rock_table', COAL, 8 - held(COAL), 8);
        leg('mineCoal');
    }
    if (held(RUNE_BAR) < 1 && held(RUNITE_ORE) < 1) {
        if (!selectAvailableRuniteRock(locs(), HEROES_RUNITE_ROCKS, [], new Set())) {
            await go(RUNITE_STAND, 'walk to the guild runite');
        }
        let unreachable: { x: number; z: number } | undefined;
        const maxNoRockWait = Math.max(1, Number(process.env.RUNITE_WAIT_TICKS ?? RUNITE_NO_ROCK_WAIT_TICKS));
        const watch = respawnWatch();
        let emptyTicks = 0;
        let snipeLogged = '';
        let primeBase = -1;
        let primes = 0;
        console.log(`RUNITE_AT ${pos().worldX},${pos().worldZ},${pos().level}`);
        while (held(RUNITE_ORE) < 1 && !halt()) {
            const rock = selectAvailableRuniteRock(locs(), HEROES_RUNITE_ROCKS, [], new Set(), unreachable);
            if (!rock) {
                // A spotter account times the respawns (runite-spot.ts): wait beside the next rock due, else log out
                // until just before it. A lost race moves to the next rock due back. With no timed respawn, a rock
                // first seen down is back by its latest return (snipeTarget), which bounds the logged-out wait.
                const spot = readRuniteSpot(Date.now());
                if (spot) {
                    const next = snipeTarget(spot, Date.now());
                    const snipe = snipeStep(next);
                    if (snipe?.action === 'wait') {
                        if (snipeLogged !== `${next!.x},${next!.z}`) {
                            snipeLogged = `${next!.x},${next!.z}`;
                            console.log(`RUNITE_SNIPE ${JSON.stringify({ rock: snipeLogged, dueTicks: next!.dueTicks, known: next!.known, stand: snipe.stand })}`);
                        }
                        await go(snipe.stand, 'walk to the next runite rock');
                        const primeSpec = !owns(RUNE_PICKAXE) ? findKnifeResetLog(inv(), fletchLv()) : undefined;
                        if (primeSpec && typeof s.direct === 'function' && !s.sdk.getState()?.player?.delayed) {
                            if (primeBase < 0) primeBase = s.tick();
                            const act = primeAction(s.tick(), primeBase);
                            if (act === 'knife') {
                                const cut = knifeCut(inv(), componentId(primeSpec.menu), primeSpec.id);
                                if (cut) { await Promise.all(cut.map(c => s.direct!({ ...c, reason: 'SDK' } as any))); primes++; }
                            } else if (act === 'close' && (s.sdk.getState()?.dialog?.isOpen || s.sdk.getState()?.interface?.isOpen || (s.sdk.getState() as any)?.modalOpen)) {
                                await s.direct({ type: 'closeModal', reason: 'SDK' } as any);
                            }
                        }
                        const tBefore = s.tick();
                        await waitTicks(s, 1);
                        emptyTicks += Math.max(1, s.tick() - tBefore);
                        continue;
                    }
                    const waitTicksOff = snipe ? snipe.waitTicks : SPOT_UNKNOWN_WAIT_TICKS;
                    console.log(`RUNITE_SNIPE_LEAVE ${JSON.stringify({ next, waitTicks: waitTicksOff })}`);
                    throw Error(runiteDepletedError(emptyTicks, waitTicksOff));
                }
                const step = runiteNoRockStep({ locs: locs(), watch, tick: s.tick(), emptyTicks, maxOnlineWait: maxNoRockWait });
                if (step.action === 'leave') {
                    console.log(`RUNITE_NO_SPOTTER ${JSON.stringify({ script: RUNITE_SPOTTER_SCRIPT })}`);
                    const me = pos();
                    const near = ((s.sdk.getState() as { nearbyPlayers?: { name?: string; x?: number; z?: number; worldX?: number; worldZ?: number }[] } | null)?.nearbyPlayers ?? [])
                        .map(p => ({ name: p.name, x: p.worldX ?? p.x, z: p.worldZ ?? p.z }))
                        .filter(p => p.x !== undefined && p.z !== undefined && Math.max(Math.abs(p.x - me.worldX), Math.abs(p.z - me.worldZ)) <= 10);
                    console.log(`RUNITE_PLAYERS ${JSON.stringify(near)}`);
                    throw Error(step.error);
                }
                const tBefore = s.tick();
                await waitTicks(s, 1);
                emptyTicks += Math.max(1, s.tick() - tBefore);
                continue;
            }
            emptyTicks = 0;
            observeHeroesRunite(locs(), watch, s.tick());
            const resetSpec = !owns(RUNE_PICKAXE) ? findKnifeResetLog(inv(), fletchLv()) : undefined;
            const m = resetSpec
                ? await mineRuniteWithKnife(rock, resetSpec)
                : await mineRock(s, rock, halt, Math.max(1, left()), /^runite ore$/i);
            console.log(`RUNITE ${rock.x},${rock.z} ${m.reason} ticks=${m.ticks} primes=${primes}`);
            primeBase = -1;
            if (/reach/i.test(m.reason)) {
                if (unreachable) throw Error(`runite: ${m.reason}`);
                unreachable = { x: rock.x, z: rock.z };
                continue;
            }
            if (m.reason === 'rock-gone') { unreachable = undefined; continue; }
            if (m.reason !== 'mined' && m.reason !== 'timeout') throw Error(`runite: ${m.reason}`);
        }
        if (held(RUNITE_ORE) < 1) throw Error(runiteDepletedError(emptyTicks));
        leg('mineRunite');
    }
    if (held(RUNE_BAR) < 1) {
        await go(FURNACE_STAND, 'walk to the Falador furnace');
        leg('walkToFurnace');
        await useOn(RUNITE_ORE, FURNACE, RUNE_BAR, 'smelt');
        leg('smelt');
    }
    await go(ANVIL_STAND, "walk to Doric's anvil");
    leg('walkToAnvil');
    await useOn(RUNE_BAR, DORIC_ANVIL, -1, 'anvil');
    if (!(await waitUntil(s, () => halt() || !!s.sdk.getState()?.interface?.isOpen, { timeoutTicks: 20 })) || !s.sdk.getState()?.interface?.isOpen) {
        throw Error('anvil interface unopened');
    }
    const r = smithRecipe(RUNE_AXE);
    const click = smithBatchClickOption(1, 1, true);
    await s.sdk.sendClickComponentWithOption(r.component, click.option, r.slot);
    if (!(await waitUntil(s, () => halt() || held(RUNE_AXE) > 0, { timeoutTicks: 20 })) || held(RUNE_AXE) < 1) {
        throw Error('axe unobserved');
    }
    if (!halt() && !s.sdk.getDialog()?.isOpen) await waitTicks(s, SMITH_POST_DELAY_TICKS);
    leg('smith');
    await go(FALADOR_WEST_BANK, 'walk to the Falador west bank');
    if (opts.bankFinal) {
        const opened = await ensureBankOpen(s as any, { targetBank: FALADOR_WEST_BANK, boundsRadius: 4, requireObservation: true, timeoutTicks: 15, stop: halt });
        if (opened.ok) {
            await depositPack(s, i => i.id === RUNE_AXE);
            await s.bot.closeBank().catch(() => undefined);
        }
    }
    leg('walkToBank');
    return { ticks: s.tick() - start, axe: held(RUNE_AXE), ok: true, alreadyOwned: false, legs };
}

if (import.meta.main) {
    const [account] = process.argv.slice(2);
    if (!account) {
        console.log('RESULT fail usage: bun scripts/route/rune-axe.ts <account>');
        process.exit(2);
    }
    let stopped = '';
    const s = await openBot(account, { onStop: async (_session, detail) => { stopped = String(detail); } });
    try {
        const receipt = await makeRuneAxe(s, { stop: () => !!stopped, bankFinal: true });
        const ok = await settle([s], receipt.ok, `rune-axe ${JSON.stringify(receipt)}`);
        console.log(`RESULT ${ok ? 'ok' : 'fail'} rune-axe ${JSON.stringify(receipt)}`);
        if (!ok) process.exitCode = 1;
    } catch (err) {
        await settle([s], false, String(err));
        console.error(`RESULT fail rune-axe ${String(err)}${stopped ? ` stopped=${stopped}` : ''}`);
        process.exitCode = 1;
    }
}

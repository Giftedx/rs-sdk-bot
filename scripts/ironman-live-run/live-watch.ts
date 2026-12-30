// Reads the live status file of an account and reports anomalies (no progress, combat stagnation, HP emergency) that
// make live-runner.ts abort a stage.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { oneName, Refusal, runTool, toolArgs } from '../../packages/core/src/known-name';
import { activePlannedWait } from '../../packages/core/src/planned-wait';

export type AnomalyCode =
    | 'SAME_TICK_CONFLICT'
    | 'RUBBER_BAND'
    | 'STALL_HIGH_IDLE'
    | 'ZERO_PROGRESS_LOOP'
    | 'COMBAT_STAGNATION'
    | 'HP_EMERGENCY';

export interface LiveAnomaly {
    code: AnomalyCode;
    immediate?: boolean;
    detail: string;
}

export interface LiveWatchSnapshot {
    tick: number;
    pos?: { x: number; z: number; level: number };
    hpNow?: number;
    hpMax?: number;
    hurtCount?: number;
    xpSig: string;
    invSig: string;
    questSig: string;
    /** Hitpoints XP: it rises with each hit that deals damage, so with each kill. */
    hitpointsXp?: number;
    combos: Record<string, number>;
    bankCombosTotal: number;
    progressTick: number;
    goalProgressTick?: number;
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
    goalMinX?: number;
    goalMaxX?: number;
    goalMinZ?: number;
    goalMaxZ?: number;
}

export interface LiveWatchReport {
    ok: boolean;
    anomalies: LiveAnomaly[];
    snapshot: LiveWatchSnapshot;
    summaryLine: string;
}

const DESTRUCTIVE_COMBOS = [
    'interactNpc+pickupItem',
    'walkTo+pickupItem',
    'interactLoc+pickupItem',
    'interactNpc+interactLoc',
] as const;

// The ticks without progress after which an idle account is a stall.
const STALL_TICKS = 180;

function parseCombos(raw: any): Record<string, number> {
    const out: Record<string, number> = {};
    const list: any[] = raw?.inputs?.combos ?? [];
    for (const c of list) {
        if (c && typeof c.k === 'string' && typeof c.n === 'number') {
            out[c.k] = (out[c.k] ?? 0) + c.n;
        }
    }
    return out;
}

function totalXpSignature(raw: any): string {
    const skills = raw?.skills;
    if (Array.isArray(skills)) {
        return skills
            .map((s: any) => `${s?.name ?? ''}:${Math.round(Number(s?.xp ?? s?.exp ?? 0))}`)
            .sort()
            .join(',');
    }
    if (skills && typeof skills === 'object') {
        return Object.entries(skills)
            .map(([k, v]: [string, any]) => `${k}:${Math.round(Number(v?.xp ?? v?.exp ?? 0))}`)
            .sort()
            .join(',');
    }
    return `lxp:${Number(raw?.ledger?.xp ?? 0)}`;
}

function hitpointsXp(raw: any): number | undefined {
    const skills = raw?.skills;
    const row = Array.isArray(skills)
        ? skills.find((s: any) => s?.name === 'Hitpoints')
        : skills && typeof skills === 'object' ? skills.Hitpoints : undefined;
    const xp = Number(row?.xp ?? row?.exp);
    return row && Number.isFinite(xp) ? xp : undefined;
}

function invSignature(raw: any): string {
    const inv: any[] = Array.isArray(raw?.inventory) ? raw.inventory : [];
    const totals = new Map<number, number>();
    for (const it of inv) {
        if (it && typeof it.id === 'number') {
            totals.set(it.id, (totals.get(it.id) ?? 0) + (Number(it.count ?? 1)));
        }
    }
    return Array.from(totals.entries())
        .sort((a, b) => a[0] - b[0])
        .map(([id, n]) => `${id}x${n}`)
        .join(',');
}

function questSignature(raw: any): string {
    const qs: any[] = Array.isArray(raw?.quests) ? raw.quests : [];
    return qs
        .map((q: any) => `${q?.name ?? q?.id ?? ''}:${q?.stage ?? q?.status ?? ''}`)
        .sort()
        .join(',');
}

function readHurtCount(raw: any): number {
    const tickStatsHurt = Number(raw?.tickStats?.idleBy?.hurt ?? 0);
    const ledgerHurt = Number(raw?.ledger?.idleBy?.hurt ?? raw?.ledger?.hurt ?? 0);
    const directHurt = typeof raw?.hurt === 'number' ? raw.hurt : (raw?.hurt === true ? 1 : 0);
    return Math.max(
        Number.isFinite(tickStatsHurt) ? tickStatsHurt : 0,
        Number.isFinite(ledgerHurt) ? ledgerHurt : 0,
        Number.isFinite(directHurt) ? directHurt : 0,
    );
}

// How a status file relates to a stage. 'stale': written before the stage started (the session before it), so it must
// not judge the stage. 'carried': a fresh write by a session that began before the stage (a session shared across plan
// rows); its counters run from that session's start, so its first sample is only the stage's baseline. 'fresh': a
// session that began in the stage, judged from its first sample.
export function stageStatusRole(raw: { at?: unknown; started?: unknown } | null | undefined, stageStartMs: number): 'stale' | 'carried' | 'fresh' {
    if (!raw || typeof raw.at !== 'number' || raw.at < stageStartMs) return 'stale';
    return typeof raw.started === 'number' && raw.started >= stageStartMs ? 'fresh' : 'carried';
}

export function analyzeLiveStatus(cur: any, prev?: LiveWatchSnapshot | null): LiveWatchReport {
    const tick = Number(cur?.tick ?? 0);
    const pos = cur?.pos && typeof cur.pos.x === 'number'
        ? { x: Number(cur.pos.x), z: Number(cur.pos.z), level: Number(cur.pos.level ?? 0) }
        : undefined;
    const hpNow = typeof cur?.hp?.now === 'number' ? cur.hp.now : undefined;
    const hpMax = typeof cur?.hp?.max === 'number' ? cur.hp.max : undefined;
    const hurtCount = readHurtCount(cur);
    const combos = parseCombos(cur);
    const bankCombosTotal = (combos.bankDeposit ?? 0) + (combos.bankWithdraw ?? 0);
    const xpSig = totalXpSignature(cur);
    const invSig = invSignature(cur);
    const questSig = questSignature(cur);
    const hpXp = hitpointsXp(cur);

    const sameTickProgressReset = !prev || tick < prev.tick;
    const hpDelta = prev && !sameTickProgressReset && hpNow !== undefined && prev.hpNow !== undefined ? hpNow - prev.hpNow : 0;
    // Ignore passive +1 natural HP regeneration so a stalled injured account still triggers idle/zero-progress detection.
    const hpHealed = hpDelta >= 2 || (hpDelta > 0 && invSig !== prev?.invSig);
    const progressed =
        sameTickProgressReset ||
        xpSig !== prev.xpSig ||
        invSig !== prev.invSig ||
        questSig !== prev.questSig ||
        hpHealed;

    const px = pos?.x ?? 0;
    const pz = pos?.z ?? 0;
    const progressTick = progressed ? tick : prev.progressTick;
    // A hit that deals damage gives Hitpoints XP. A drop farm kills for a rare drop (live IronKilt plan-61: 2 ranarrs in
    // 1,317 ticks on a hosted bench seed), so its kills are goal progress for COMBAT_STAGNATION; a fight whose attacks
    // the game refuses or that deals no damage gives none.
    const dealtDamage = !sameTickProgressReset && hpXp !== undefined && prev.hitpointsXp !== undefined && hpXp > prev.hitpointsXp;
    const goalProgressed = sameTickProgressReset || invSig !== prev.invSig || questSig !== prev.questSig || dealtDamage;
    const rawGoalMinX = goalProgressed || !pos ? px : Math.min(prev.goalMinX ?? prev.minX, px);
    const rawGoalMaxX = goalProgressed || !pos ? px : Math.max(prev.goalMaxX ?? prev.maxX, px);
    const rawGoalMinZ = goalProgressed || !pos ? pz : Math.min(prev.goalMinZ ?? prev.minZ, pz);
    const rawGoalMaxZ = goalProgressed || !pos ? pz : Math.max(prev.goalMaxZ ?? prev.maxZ, pz);
    const rawGoalBoxSpan = Math.max(rawGoalMaxX - rawGoalMinX, rawGoalMaxZ - rawGoalMinZ);
    const travelledOverlandSinceGoal = !goalProgressed && !!pos && rawGoalBoxSpan > 48;
    const goalProgressTick = goalProgressed || travelledOverlandSinceGoal ? tick : (prev.goalProgressTick ?? prev.progressTick);
    const goalMinX = travelledOverlandSinceGoal ? px : rawGoalMinX;
    const goalMaxX = travelledOverlandSinceGoal ? px : rawGoalMaxX;
    const goalMinZ = travelledOverlandSinceGoal ? pz : rawGoalMinZ;
    const goalMaxZ = travelledOverlandSinceGoal ? pz : rawGoalMaxZ;
    const goalBoxSpan = travelledOverlandSinceGoal ? 0 : rawGoalBoxSpan;
    const minX = progressed || !pos ? px : Math.min(prev.minX, px);
    const maxX = progressed || !pos ? px : Math.max(prev.maxX, px);
    const minZ = progressed || !pos ? pz : Math.min(prev.minZ, pz);
    const maxZ = progressed || !pos ? pz : Math.max(prev.maxZ, pz);

    const snapshot: LiveWatchSnapshot = {
        tick,
        pos,
        hpNow,
        hpMax,
        hurtCount,
        xpSig,
        invSig,
        questSig,
        ...(hpXp !== undefined ? { hitpointsXp: hpXp } : {}),
        combos,
        bankCombosTotal,
        progressTick,
        goalProgressTick,
        minX,
        maxX,
        minZ,
        maxZ,
        goalMinX,
        goalMaxX,
        goalMinZ,
        goalMaxZ,
    };

    const anomalies: LiveAnomaly[] = [];

    // 1. SAME_TICK_CONFLICT
    const offendingCombos: string[] = [];
    let conflictDeltaMax = 0;
    for (const key of DESTRUCTIVE_COMBOS) {
        const curN = combos[key] ?? 0;
        const prevN = !sameTickProgressReset ? (prev?.combos[key] ?? 0) : 0;
        const delta = curN - prevN;
        if (delta > conflictDeltaMax) conflictDeltaMax = delta;
        if ((!prev && curN >= 3) || (prev && !sameTickProgressReset && delta >= 2)) {
            offendingCombos.push(`${key}=${curN}(+${delta})`);
        }
    }
    if (offendingCombos.length > 0) {
        anomalies.push({
            code: 'SAME_TICK_CONFLICT',
            immediate: conflictDeltaMax >= 3,
            detail: offendingCombos.join(', '),
        });
    }

    const ticksSinceProgress = tick - progressTick;
    const timeline = typeof cur?.timeline === 'string' ? cur.timeline : '';
    const tlTail = timeline.slice(-60);
    let idleChars = 0;
    let dialogChars = 0;
    let xpChars = 0;
    let animChars = 0;
    let moveChars = 0;
    for (const ch of tlTail) {
        if (ch === 'i') idleChars++;
        else if (ch === 'd') dialogChars++;
        else if (ch === 'x') xpChars++;
        else if (ch === 'a') animChars++;
        else if (ch === 'm') moveChars++;
    }
    const bankingActive = cur?.phase === 'bank' || (!sameTickProgressReset && prev && bankCombosTotal > prev.bankCombosTotal);
    const activeAnim =
        (typeof cur?.animId === 'number' && cur.animId !== -1) ||
        (typeof cur?.pos?.animId === 'number' && cur.pos.animId !== -1) ||
        (typeof cur?.player?.animId === 'number' && cur.player.animId !== -1);
    const skillContextText = `${cur?.phase ?? ''} ${cur?.goal ?? ''} ${cur?.progression?.method ?? ''} ${cur?.progression?.executing ?? ''}`;
    const slowGatherGrace =
        /fish|shark|harpoon|lobster|swordfish|monkfish|woodcut|yew|magic|chop|min(e|ing)|coal|mithril|adamant|runite|runecraft|smelt|cook/i.test(skillContextText) &&
        ticksSinceProgress < 240;
    // A wait the script declared on its status row, with its own bound (packages/core/src/status.ts declarePlannedWait),
    // or one of the named long waits. Idle outside them stays an anomaly.
    const plannedWait = activePlannedWait(cur?.plannedWait, tick);
    const longWaitGrace = plannedWait !== null ||
        (/runite|rune-axe|quest-hero|quest-arrav/i.test(skillContextText) && ticksSinceProgress < 2600);
    const hpRecoveryGrace =
        hpNow !== undefined &&
        hpMax !== undefined &&
        hpNow < Math.min(40, hpMax) &&
        (!prev || sameTickProgressReset || prev.hpNow === undefined || hpNow >= prev.hpNow) &&
        ticksSinceProgress < 160;

    // 2. RUBBER_BAND (do not trigger on a 1-4 tile resource-follow step while actively skilling/animating)
    const strip = typeof cur?.inputs?.strip === 'string' ? cur.inputs.strip : '';
    const stripTail = strip.slice(-80);
    const oscMatch = /(21){4,}|(12){4,}|(20){6,}/.exec(stripTail);
    const boxSpan = Math.max(maxX - minX, maxZ - minZ);
    const activelyGatheringStill =
        (activeAnim || animChars >= 2 || slowGatherGrace || longWaitGrace) &&
        moveChars < 12;
    const oscAnomaly =
        Boolean(oscMatch) &&
        !activelyGatheringStill &&
        !sameTickProgressReset &&
        ticksSinceProgress >= 40 &&
        boxSpan <= 8;
    const smallOscBox =
        Boolean(pos) &&
        !sameTickProgressReset &&
        !activelyGatheringStill &&
        ticksSinceProgress >= 120 &&
        boxSpan <= 4 &&
        boxSpan > 0 &&
        bankCombosTotal === prev.bankCombosTotal;
    if (oscAnomaly || smallOscBox) {
        anomalies.push({
            code: 'RUBBER_BAND',
            detail: oscMatch
                ? `strip_osc="${oscMatch[0]}" tail="${stripTail.slice(-30)}"`
                : `pos_osc box=${boxSpan} idle=${ticksSinceProgress}t`,
        });
    }

    // 3. STALL_HIGH_IDLE (never fire while actively animating or within slow resource gathering grace). The ticks of an
    // open dialogue count as idle only when one dialogue stood unchanged and unanswered for the whole limit
    // (packages/core/src/ledger.ts dialogStand).
    const dialogTicks = Number(cur?.tickStats?.currentSameDialogTicks ?? 0);
    if (dialogTicks >= STALL_TICKS) idleChars += dialogChars;
    if (tlTail.length >= 60 && ticksSinceProgress >= STALL_TICKS && !bankingActive && !activeAnim && !slowGatherGrace && !longWaitGrace && !hpRecoveryGrace) {
        const noProgressDelta = sameTickProgressReset || (xpSig === prev.xpSig && invSig === prev.invSig && questSig === prev.questSig);
        if (idleChars >= 48 && xpChars === 0 && animChars === 0 && noProgressDelta) {
            anomalies.push({
                code: 'STALL_HIGH_IDLE',
                detail: `idle=${idleChars}/60t xp=0${dialogTicks >= STALL_TICKS ? ` same_dialog=${dialogTicks}t` : ''}`,
            });
        }
    }

    // 4. ZERO_PROGRESS_LOOP (exclude active overland travel where boxSpan > 8 unless stuck >= 480t)
    const boxSpanNow = Math.max(maxX - minX, maxZ - minZ);
    const stuckLocalNoProgress = ticksSinceProgress >= 400 && (!pos || boxSpanNow <= 8);
    // Long overland supply trips (e.g. a shop sweep Taverly -> Port Sarim) move across a wide box with no XP or
    // inventory change; allow them longer before aborting. Live: a run aborted at 550t, box=166, 5 tiles from the shop.
    const stuckLongNoProgress = ticksSinceProgress >= (boxSpanNow > 40 ? 1200 : 480);
    if (!sameTickProgressReset && prev && !longWaitGrace && (stuckLocalNoProgress || stuckLongNoProgress)) {
        anomalies.push({
            code: 'ZERO_PROGRESS_LOOP',
            detail: `no_xp_inv_quest_for=${ticksSinceProgress}t box=${boxSpanNow}`,
        });
    }

    // 5. COMBAT_STAGNATION (>= 600t fighting in small box with 0 inventory, 0 quest advance and no damage dealt)
    const ticksSinceGoalProgress = tick - goalProgressTick;
    const combatInputsDelta =
        ((combos.interactNpc ?? 0) - (prev?.combos?.interactNpc ?? 0)) +
        ((combos['interactNpc+togglePrayer'] ?? 0) - (prev?.combos?.['interactNpc+togglePrayer'] ?? 0));
    if (!sameTickProgressReset && prev && !bankingActive && ticksSinceGoalProgress >= 600 && goalBoxSpan <= 32 && combatInputsDelta >= 8 && invSig === prev.invSig && questSig === prev.questSig) {
        anomalies.push({
            code: 'COMBAT_STAGNATION',
            detail: `no_inv_or_quest_for=${ticksSinceGoalProgress}t box=${goalBoxSpan}`,
        });
    }

    // 6. HP_EMERGENCY (never at full HP; scales for low-HP accounts, keeping <=12 critical at high HP;
    // fires only when HP is dropping, in combat, or hurt increased so steady/regenerating overland walks are not aborted)
    const criticalHp = hpEmergencyLine(hpMax);
    const hpBelowMax = hpMax === undefined || hpNow === undefined || hpNow < hpMax;
    const hpDropping = Boolean(prev && !sameTickProgressReset && prev.hpNow !== undefined && hpNow !== undefined && hpNow < prev.hpNow);
    const inCombatNow = cur?.player?.combat?.inCombat === true;
    const hurtIncreased = Boolean(prev && !sameTickProgressReset && hurtCount > (prev.hurtCount ?? 0));
    if (
        hpNow !== undefined &&
        hpBelowMax &&
        hpNow <= criticalHp &&
        (hpDropping || inCombatNow || hurtIncreased)
    ) {
        anomalies.push({
            code: 'HP_EMERGENCY',
            detail: `hp=${hpNow}/${hpMax ?? '?'}`,
        });
    }

    const posStr = pos ? `${pos.x},${pos.z},${pos.level}` : '?,?,?';
    const invCount = Array.isArray(cur?.inventory) ? cur.inventory.length : '?';
    const lTicks = Math.max(1, Number(cur?.ledger?.ticks ?? tick ?? 1));
    const lIdle = Number(cur?.ledger?.idle ?? 0);
    const idlePct = ((lIdle / lTicks) * 100).toFixed(1);
    // The idle ticks of a fight are mostly the weapon's own cooldown. `still` counts the ticks in which nothing ran.
    const still = Number(cur?.tickStats?.standStill ?? NaN);
    const stillPart = Number.isFinite(still) ? ` still=${((still / lTicks) * 100).toFixed(1)}%` : '';
    const topCombos = Object.entries(combos)
        .sort((a, b) => b[1] - a[1])
        .slice(0, 4)
        .map(([k, v]) => `${k}:${v}`)
        .join(' ');
    const baseInfo = `tick=${tick} pos=${posStr} hp=${hpNow ?? '?'}/${hpMax ?? '?'} inv=${invCount}/28 idle=${idlePct}%${stillPart} combos=[${topCombos}]${plannedWait ? ` wait=${plannedWait.reason}<=${plannedWait.until}` : ''}`;
    const summaryLine = anomalies.length === 0
        ? `[LIVE_HEALTH] ${baseInfo}`
        : `[LIVE_ANOMALY] ${anomalies.map(a => `${a.code}(${a.detail})`).join(' | ')} :: ${baseInfo}`;

    return {
        ok: anomalies.length === 0,
        anomalies,
        snapshot,
        summaryLine,
    };
}

// The HP at or under which a falling HP is an emergency: a quarter of the max, 2 to 12. Every quest eater eats above
// it (quest-lib defaultEatAt, quest-mm MM_EAT_AT; live-watch.test.ts pins the order), so the watch aborts only a bot
// whose own eater did not act.
export function hpEmergencyLine(hpMax: number | undefined): number {
    return hpMax !== undefined ? Math.min(12, Math.max(2, Math.floor(hpMax * 0.25))) : 12;
}

/**
 * Decides whether the runner should write `graceful-abort.flag` on an unhealthy
 * poll report: allows `COMBAT_STAGNATION` while combat/skill XP is still actively advancing.
 * While the stage plans low HP (run-module.ts holds planned-low-hp.flag for q.planLowHp,
 * such as the Koschei fake death), HP_EMERGENCY is skipped.
 */
export function shouldAbortForAnomalies(
    report: LiveWatchReport, consecutiveAnomalies: number, opts: { plannedLowHp?: boolean } = {},
): boolean {
    if (opts.plannedLowHp) report = { ...report, anomalies: report.anomalies.filter(a => a.code !== 'HP_EMERGENCY') };
    if (report.ok || report.anomalies.length === 0) return false;
    if (report.anomalies.some(a => a.immediate)) return true;
    // Combat stagnation and a few same-tick action pairs cost the worker little while the account still makes progress
    // (XP, items or quest state in the last 60 ticks). An abort restarts the stage and costs far more. A conflict count
    // that jumps by 3 or more between checks is immediate and still aborts.
    const tolerable = report.anomalies.every(a => a.code === 'COMBAT_STAGNATION' || a.code === 'SAME_TICK_CONFLICT');
    const activeXpProgress = report.snapshot.tick - report.snapshot.progressTick < 60;
    if (tolerable && activeXpProgress) {
        return false;
    }
    return consecutiveAnomalies >= 2;
}

// packages/core/src/status.ts statusHeartbeatMs: a worker writes the state of its account every 5 s.
const STATE_FRESH_S = 60;

/** What the command line says of one account: its name, the age of its state and the health line. An old state is not `ok`. */
export function watchText(account: string, raw: any, now: number): { ok: boolean; text: string } {
    const report = analyzeLiveStatus(raw, null), old = Math.round((now - Number(raw?.at)) / 1000), fresh = old < STATE_FRESH_S;
    const age = Number.isNaN(old) ? 'a state with no time' : `the state of ${old < 120 ? `${old} s` : `${Math.round(old / 60)} min`} ago`;
    return { ok: report.ok && fresh, text: `${account}, ${age}${fresh ? '' : ' (no worker writes it now)'}: ${report.summaryLine}` };
}

if (import.meta.main) {
    void runTool(() => {
        const args = toolArgs({ values: ['--account'], switches: ['--help'] });
        const usage = 'Usage: bun scripts/ironman-live-run/live-watch.ts <account>. Exit code 0: healthy. 1: an anomaly or an old state. 2: refused.';
        if (args.has('--help')) return console.log(usage);
        const dir = resolve(import.meta.dir, '..', '..', '.practice', 'live', 'status');
        const known = existsSync(dir) ? readdirSync(dir).filter(f => f.endsWith('.json')).map(f => f.slice(0, -'.json'.length)) : [];
        if (!known.length) throw new Refusal(`${dir} has the state of no account. Run the tool of the main checkout.`);
        const account = oneName('account', [...args.list('--account'), ...args.names], known);
        if (!account) throw new Refusal(usage);
        const { ok, text } = watchText(account, JSON.parse(readFileSync(join(dir, `${account}.json`), 'utf8')), Date.now());
        console.log(text);
        process.exit(ok ? 0 : 1);
    });
}

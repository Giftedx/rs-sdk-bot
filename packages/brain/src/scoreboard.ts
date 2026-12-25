// The owner-goal scoreboard: the plan's five scoreboards (main Overall, specialist wins, every quest, useful items,
// PK army) from read-only observations, written to .practice/live/scoreboard.json for tools/now.ts and the dashboard.
// Recorded goal proof, preparation and model estimates stay separate: a model tick count is never a live result.
// The Brain cycle worker (packages/fleet/src/brain-cycle-worker.ts) rebuilds the file when it is older than
// SCOREBOARD_MAX_AGE_MS. `bun packages/brain/src/scoreboard.ts [--write]` prints (and writes) it once.
import { LIVE_BASE, LIVE_SERVER, LIVE_TICK_MS } from '../../core/src/websocket-proxy';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { handNamed, ruleRoster } from '../../core/src/army-roster';
import { loadOwners, mySide } from '../../core/src/fleet';
import { fleetStatusRows, ownerOfIn, readSnapshotFiles } from '../../core/src/fleet-snapshots';
import { readKillReceipts } from '../../core/src/kill-receipt';
import { readBound } from '../../core/src/launch-evidence';
import {
    COMBAT_SKILLS,
    type ArmyAccount, type ArmyKill, type CollectionNeed, type CombatSkill, type GoalEvidence, type GoalRank, type OwnerGoals, type SpecialistGoal,
} from '../../core/src/owner-goals';
import { kitItems } from '../../core/src/pk-kits/kits';
import { liveRoot, practiceRoot, repoRoot, resolveFleetDataDir, resolveSpecialistHiscoresRel, statusReadDirs } from '../../core/src/practice-paths';
import { QP_FALLBACK, VARP_FOLDER, questJournalNames } from '../../core/src/quest-status';
import { SPECIALIST_BOARDS } from '../../core/src/specialist-boards';
import { boardsFromSnapshot, haggisActivities, haggisTravel, overallRequirementsFor, scheduleOverall, SKILLS, TRICKS } from '../../planner/src/haggis';
import { boardMax, OVERALL_CATEGORY } from '../../planner/src/ironman-hiscores';
import publicBoards from '../../planner/src/public-hiscores.json';
import { supplyBill, type BillRow } from '../../planner/src/supply-bill';

export const SCOREBOARD_MAX_AGE_MS = 600_000;
export const scoreboardFile = (root = repoRoot): string => join(liveRoot(root), 'scoreboard.json');

const RANK_AGE = 3_600_000, STOCK_AGE = 300_000;
const dated = (at: unknown, now: number): at is number => typeof at === 'number' && Number.isFinite(at) && at > 0 && at <= now;
const fresh = (at: unknown, now: number) => dated(at, now) && now - at < RANK_AGE;
const positive = (n: unknown): n is number => Number.isSafeInteger(n) && Number(n) > 0;
const read = (path: string): any => { try { return JSON.parse(readFileSync(path, 'utf8')); } catch { return null; } };
const key = (s: string) => s.toLowerCase();
const boardKey = (s: string) => key(s).replace(/[^a-z]/g, '');
const publicSkills = publicBoards.categoriesAfterOverall.filter((name): name is string => name !== null).map(boardKey);
function evidence(source: string, at: unknown, now: number, gap?: string): GoalEvidence {
    return { source, at: dated(at, now) ? at : null, ageMs: dated(at, now) ? now - at : null, ...(gap ? { gap } : {}) };
}
const snapshotTime = (s: any) => typeof s?.takenAt === 'string' ? Date.parse(s.takenAt) : NaN;
const compatibleSnapshot = (s: any) => s?.base === LIVE_BASE && s.tickMs === LIVE_TICK_MS && Array.isArray(s.boards);
const record = (s: any, board: string) => compatibleSnapshot(s)
    ? s.boards.find((b: any) => boardKey(String(b?.board)) === boardKey(board))?.rows?.find((r: any) => r?.rank === 1 && positive(r.ticks))
    : undefined;
const sourceStatus = (s: any) => s.side && s.side !== mySide() ? `fleet/snapshots/${s.side}.json` : `.practice/live/status/${s.name}.json`;

// A rank requires a dated live observation for the same account and server.
export function observedGoalRanks(statuses: readonly any[], snapshots: readonly { source: string; value: any }[], owned: ReadonlySet<string>, now: number): GoalRank[] {
    const chosen = new Map<string, GoalRank>();
    const add = (r: GoalRank) => {
        const id = key(r.account) + ':' + boardKey(r.board), prior = chosen.get(id);
        if (!prior || r.at > prior.at) chosen.set(id, { ...r, account: key(r.account) });
    };
    for (const s of statuses) {
        if (s?.practice || key(String(s?.server)) !== LIVE_SERVER || typeof s?.name !== 'string' || !owned.has(key(s.name))) continue;
        for (const r of Array.isArray(s.ranks) ? s.ranks : []) {
            const at = Object.hasOwn(r ?? {}, 'at') ? r.at : s.ranksAt;
            if (!r || typeof r.board !== 'string' || !positive(r.rank) || !fresh(at, now) || r.practice
                || (Object.hasOwn(r, 'server') && key(String(r.server)) !== LIVE_SERVER)
                || ['name', 'account'].some(k => Object.hasOwn(r, k) && key(String(r[k])) !== key(s.name))) continue;
            add({ account: s.name, board: r.board, rank: r.rank, at, source: sourceStatus(s) });
        }
    }
    for (const { source, value: s } of snapshots) {
        const at = snapshotTime(s);
        if (!compatibleSnapshot(s) || !fresh(at, now)) continue;
        for (const b of s.boards) for (const r of Array.isArray(b?.rows) ? b.rows : [])
            if (typeof b?.board === 'string' && typeof r?.name === 'string' && owned.has(key(r.name)) && positive(r.rank)) add({ account: r.name, board: b.board, rank: r.rank, at, source });
    }
    return [...chosen.values()].sort((a, b) => a.board.localeCompare(b.board) || a.account.localeCompare(b.account));
}

type Demand = { item: string; count: number; itemId?: number; consumer: string };
function collectionRows(demands: Demand[], catalog: any[], statuses: readonly any[], historical: readonly any[]): { bill: BillRow[]; targets: CollectionNeed[]; missing: CollectionNeed[] } {
    const bill = supplyBill(demands, catalog, statuses);
    const old = supplyBill(demands, catalog, historical);
    const targets = bill.map((r, index) => {
        const labels = new Set(demands.filter(d => d.itemId !== undefined ? r.ids.includes(d.itemId) : d.item === r.item || (r.aliases ?? []).includes(d.item)).map(d => d.consumer));
        const verifyOwned = Math.max(0, Math.min(r.need, old[index]?.owned ?? 0) - Math.min(r.need, r.owned));
        return { item: r.item, ...(r.ids.length === 1 ? { id: r.ids[0] } : {}), need: r.need, owned: r.owned, consumer: [...labels].sort().join('; ') || 'unresolved named supply', ...(verifyOwned ? { verifyOwned } : {}) };
    });
    return { bill, targets, missing: targets.filter(r => r.owned < r.need) };
}

export type OwnerGoalInputs = { root: string; now: number; statuses: readonly any[]; questNames: readonly string[]; fleetDir?: string };

export function buildOwnerGoals({ root, now, statuses, questNames, fleetDir = scoreboardFleetDir(root) }: OwnerGoalInputs): OwnerGoals {
    const ev = (source: string, at?: unknown, gap?: string) => evidence(source, at, now, gap);
    const specialistSource = resolveSpecialistHiscoresRel(root), specialistSnapshot = read(join(root, specialistSource));
    // The specialist file is the one that the fleet refreshes. A checkout without it has only the committed snapshot.
    const refreshed = compatibleSnapshot(specialistSnapshot) && !!record(specialistSnapshot, 'Overall');
    const mainSource = refreshed ? specialistSource : 'research/hiscores-live.json', mainSnapshot = refreshed ? specialistSnapshot : read(join(root, mainSource));
    const mainEvidence = [ev(mainSource, snapshotTime(mainSnapshot), compatibleSnapshot(mainSnapshot) ? !fresh(snapshotTime(mainSnapshot), now) ? 'Record snapshot is stale; refresh before a scored launch' : undefined : 'Live 400 ms record snapshot unavailable')];
    const fleetPath = fleetDir;
    let owners: ReturnType<typeof loadOwners> = new Map();
    try { owners = loadOwners(join(fleetPath, 'owners.json')); } catch { mainEvidence.push(ev('fleet/owners.json', undefined, 'Ownership registry unreadable')); }
    const live = statuses.filter(s => {
        if (typeof s?.name !== 'string' || !/^[A-Za-z0-9]{1,12}$/.test(s.name) || s.practice || key(String(s.server)) !== LIVE_SERVER || !dated(s.at, now)) return false;
        const owner = owners.get(key(s.name));
        return (!owner || owner.server === LIVE_SERVER) && (!owner || (s.side ?? mySide()) === owner.side);
    });
    // The caller supplies canonical rows; duplicate equal-account observations cannot turn into extra stock or levels.
    const byName = new Map<string, any>();
    for (const s of live) { const prior = byName.get(key(s.name)); if (!prior || s.at > prior.at) byName.set(key(s.name), s); }
    const rows = [...byName.values()];
    const owned = new Set([...rows.map(s => key(s.name)), ...[...owners].filter(([, o]) => o.server === LIVE_SERVER).map(([name]) => name)]);
    const ranks = observedGoalRanks(rows, [...(refreshed ? [] : [{ source: mainSource, value: mainSnapshot }]), { source: specialistSource, value: specialistSnapshot }], owned, now);
    const mainRank = ranks.find(r => r.account === 'haggis' && boardKey(r.board) === 'overall');
    let modelTicks: number | null = null, demands: Demand[] = [];
    const mainRecord = record(mainSnapshot, 'Overall');
    const recordTicks: number | null = mainRecord?.level === boardMax(OVERALL_CATEGORY) ? mainRecord.ticks : null;
    if (mainRecord && recordTicks === null) mainEvidence.push(ev(mainSource, snapshotTime(mainSnapshot), 'Overall leader has not reached the public level cap'));
    try {
        if (!compatibleSnapshot(mainSnapshot) || !mainRecord) throw Error('Overall record unavailable');
        const path = join(root, 'packages/planner/src/haggis-boards.json'), activities = haggisActivities(path);
        const travel = haggisTravel(path, join(root, 'packages/planner/src/haggis-travel.json'));
        const opts = { mode: 'realistic' as const, tricks: new Set(TRICKS), travel };
        const plan = scheduleOverall(boardsFromSnapshot(mainSnapshot), activities, opts);
        // Keep the supply estimate, but never compare a partial skill schedule to a public finish.
        if (SKILLS.length === publicSkills.length && SKILLS.every(id => publicSkills.includes(id))) modelTicks = plan.overallFinish;
        else mainEvidence.push(ev('packages/planner/src/haggis-boards.json', undefined, `The plan leaves out ${publicSkills.filter(id => !SKILLS.includes(id)).map(id => id[0]!.toUpperCase() + id.slice(1)).join(', ')}. Its supplies can change.`));
        demands = mainRank?.rank === 1 ? [] : overallRequirementsFor(activities, opts, plan).supplies.map(s => ({ ...s, consumer: 'main Overall' }));
        const unmeasured = plan.order.filter(p => p.start < (plan.overallFinish ?? 0)).filter(p => {
            const a = activities.find(a => a.id === p.id);
            return !a || /"evidence":"(?:ESTIMATE|CODE-READ)"/.test(JSON.stringify(a));
        }).length;
        mainEvidence.push(ev('packages/planner/src/haggis-boards.json', undefined, `${unmeasured} route activities before Overall have unmeasured inputs; model is not a live result`));
    } catch (e) { mainEvidence.push(ev('packages/planner/src/haggis-boards.json', undefined, String(e))); }
    const readinessRel = existsSync(join(liveRoot(root), 'haggis-readiness.json')) ? '.practice/live/haggis-readiness.json' : '.practice/haggis-readiness.json';
    const readiness = read(join(root, readinessRel));
    mainEvidence.push(ev(readinessRel, readiness?.at, Array.isArray(readiness?.gates) ? readiness.gates.filter((g: any) => !g?.pass).map((g: any) => g?.name).join('; ') || 'Readiness does not establish a recorded Overall win' : 'Launch readiness unavailable'));
    const launchTargetTicks = recordTicks === null ? null : recordTicks - Math.ceil(recordTicks * .02);
    const gapTicks = modelTicks === null || launchTargetTicks === null ? null : Math.max(0, modelTicks - launchTargetTicks);
    const main: OwnerGoals['main'] = { modelTicks, recordTicks, launchTargetTicks, gapTicks, rank: mainRank?.rank ?? null, rankAt: mainRank?.at ?? null, rank1: mainRank ? mainRank.rank === 1 : null, evidence: mainEvidence };

    const specialistEvidence = [ev(specialistSource, snapshotTime(specialistSnapshot), 'Formal candidates cover the registered specialist accounts; all winnable skill targets are not defined')];
    const targets = Object.entries(SPECIALIST_BOARDS).map(([account, board]): SpecialistGoal => {
        const source = `.practice/specialist-launch/${account}.json`, p = read(join(root, source)), rank = ranks.find(r => r.account === account && boardKey(r.board) === boardKey(board.name));
        const valid = p?.version === 1 && p.account === account && p.board === board.name && positive(p.planTicks) && /^[a-f0-9]{64}$/.test(String(p.context)) && Array.isArray(p.requirements);
        const targetSnapshot = record(specialistSnapshot, board.name) ? specialistSnapshot : mainSnapshot, leader = record(targetSnapshot, board.name);
        const planTicks = valid ? p.planTicks : null;
        const e = [ev(source, undefined, valid ? 'Plan is an estimate until the bound complete rehearsal passes launch validation' : 'Formal route plan unavailable'),
            ev(targetSnapshot === specialistSnapshot ? specialistSource : mainSource, snapshotTime(targetSnapshot), fresh(snapshotTime(targetSnapshot), now) ? undefined : 'Specialist record needs a fresh observation')];
        let rehearsalTicks: number | null = null;
        if (valid && p.rehearsal) try {
            const r = readBound(root, p.rehearsal, []);
            if (r?.context === p.context && r.ok === true && r.died === false && r.logout === 'logged-out' && r.startPlaytime === 0 && positive(r.endPlaytime) && r.planTicks === p.planTicks
                && positive(r.boardTicks?.[board.name]) && typeof r.actor === 'string' && r.actor.toLowerCase() !== account && /^(?:localhost|127\.0\.0\.1):\d+$/.test(String(r.server)) && dated(r.at, now)) {
                rehearsalTicks = r.boardTicks[board.name];
                e.push(ev(p.rehearsal.path, r.at, 'Full launch validator also checks source, raw logs, supplies and target freshness'));
            } else e.push(ev(p.rehearsal.path, r?.at, 'Bound rehearsal is incomplete or mismatched'));
        } catch (error) { e.push(ev(String(p.rehearsal.path), undefined, String(error))); }
        return { account, board: board.name, planTicks, recordTicks: leader?.ticks ?? null, rehearsalTicks, marginTicks: leader && planTicks !== null ? leader.ticks - Math.max(planTicks, rehearsalTicks ?? planTicks) : null, rank: rank?.rank ?? null, rankAt: rank?.at ?? null, rank1: rank ? rank.rank === 1 : null, evidence: e };
    });
    const rank1s = ranks.filter((r): r is GoalRank & { rank: 1 } => r.rank === 1 && r.account !== 'haggis' && publicSkills.includes(boardKey(r.board)));

    const implemented = [...new Set(questNames.filter(n => typeof n === 'string' && n.trim()))].sort(), completed = new Set<string>(), questEvidence: GoalEvidence[] = [], questStates = new Map<string, Map<string, boolean>>();
    let observedAccounts = 0;
    for (const s of rows) {
        const at = Object.hasOwn(s, 'questsAt') ? s.questsAt : s.at;
        const journal = Array.isArray(s.questJournal) ? s.questJournal : Array.isArray(s.quests) ? s.quests : [];
        if (!dated(at, now) || at > s.at || !journal.length) continue;
        observedAccounts++; questEvidence.push(ev(sourceStatus(s), at));
        const known = new Map<string, boolean>(); questStates.set(key(s.name), known);
        for (const q of journal) {
            const name = typeof q === 'string' ? q : q?.name;
            if (!implemented.includes(name)) continue;
            if (typeof q === 'string' || q.state === 'complete') { completed.add(name); known.set(name, true); }
            else if (now - at < STOCK_AGE && ['started', 'not started'].includes(q.state)) known.set(name, false);
        }
    }
    const quests = { complete: completed.size, total: implemented.length, remaining: implemented.filter(n => !completed.has(n)), observedAccounts, evidence: questEvidence.length ? questEvidence : [ev('.practice/live/status; fleet/snapshots', undefined, 'Quest journal observations unavailable')] };

    const side = mySide(), armyEvidence: GoalEvidence[] = [], roster = new Set<string>(), builds = new Map<string, string>();
    const requestedPlan = resolve(root, process.env.SWARM_PLAN ?? 'swarm.json'), relPlan = relative(resolve(root), requestedPlan);
    const planPath = relPlan !== '..' && !relPlan.startsWith('..\\') && !relPlan.startsWith('../') && !isAbsolute(relPlan) ? requestedPlan : join(root, 'swarm.json');
    const plans: { value: any; source: string; side: string }[] = [{ value: read(planPath), source: relative(root, planPath).replaceAll('\\', '/'), side }];
    const plansDir = join(fleetPath, 'plans');
    if (existsSync(plansDir)) for (const file of readdirSync(plansDir).filter(f => f.endsWith('.json')).sort()) {
        const p = read(join(plansDir, file));
        if (typeof p?.side === 'string' && p.side !== side) plans.push({ value: p, source: `fleet/plans/${file}`, side: p.side });
    }
    for (const { value: p, source, side: ownerSide } of plans) {
        armyEvidence.push(ev(source, p?.at, Array.isArray(p?.army) ? undefined : 'Declared army roster unavailable in this plan'));
        for (const entry of Array.isArray(p?.army) ? p.army : []) {
            const name = typeof entry === 'string' ? entry : entry?.account;
            if (typeof name !== 'string' || !/^[A-Za-z0-9]{1,12}$/.test(name) || key(name) === 'haggis') continue;
            const account = key(name), owner = owners.get(account);
            if ((owner?.side ?? 'local') !== ownerSide || owner && owner.server !== LIVE_SERVER) continue;
            roster.add(account);
            const build = typeof entry === 'object' ? entry.build : p.builds?.[name] ?? p.builds?.[account];
            if (typeof build === 'string') builds.set(account, build);
        }
    }
    // The roster rule of packages/core/src/army-roster.ts for this side's own accounts. Another side's rule accounts
    // count when that side publishes them in its plan's `army` (fleet-sync planView).
    const handJobs = handNamed(Array.isArray(plans[0]?.value?.jobs) ? plans[0]!.value.jobs : [], side);
    for (const account of ruleRoster(rows.filter((s: any) => owners.get(key(s.name))?.server === LIVE_SERVER), n => owners.get(key(n))?.side === side, handJobs)) roster.add(account);
    const accounts: ArmyAccount[] = [...roster].sort().map(account => {
        const s = byName.get(account), levels = Object.fromEntries(COMBAT_SKILLS.map(name => {
            const observations = (Array.isArray(s?.skills) ? s.skills : []).filter((k: any) => key(String(k?.name)) === key(name));
            const level = observations.length === 1 && positive(observations[0].level) && observations[0].level <= 99 ? observations[0].level : null;
            return [name, level];
        })) as Record<CombatSkill, number | null>;
        return { account, levels, missingLevels: COMBAT_SKILLS.reduce((n, k) => n + 99 - (levels[k] ?? 0), 0), maxed: COMBAT_SKILLS.every(k => levels[k] === 99), at: s?.at ?? null };
    });
    const catalog = read(join(root, 'knowledge/items.json')) ?? [];
    for (const [account, build] of builds) try {
        const kit = kitItems(build);
        for (const i of [...kit.equipment, ...kit.inventory]) demands.push({ item: catalog.find((c: any) => c.id === i.id)?.name ?? `item ${i.id}`, itemId: i.id, count: i.count, consumer: `army:${account}:${build}` });
    } catch (error) { armyEvidence.push(ev('packages/core/src/pk-kits/kits.ts', undefined, `${account}: ${String(error)}`)); }
    armyEvidence.push(ev('.practice/live/status; fleet/snapshots', undefined, 'Missing level observations are unverified target levels, not measured level deficits; no accepted Wilderness-control receipt'));
    // Kill receipts of this machine (packages/core/src/kill-receipt.ts): a receipt gives credit only when its own fields
    // also say live. With no credited receipt the count stays unknown.
    const killSource = '.practice/kill-receipts/live', verdicts = readKillReceipts({ root: join(practiceRoot(root), 'kill-receipts'), server: LIVE_SERVER, owned, now });
    const kills: ArmyKill[] = verdicts.filter(v => v.credited && v.receipt).map(v => ({ account: key(v.receipt!.account), victim: v.receipt!.victim, at: v.receipt!.at, wilderness: v.receipt!.wilderness, multi: v.receipt!.multi, feedMatched: v.receipt!.feed ? v.receipt!.feed.matched : null, receipt: relative(root, v.file).replaceAll('\\', '/') }));
    const refused = verdicts.filter(v => !v.credited), refusedWhy = [...new Set(refused.map(v => v.reason))].sort().join(', ');
    armyEvidence.push(ev(killSource, kills.length ? Math.max(...kills.map(k => k.at)) : undefined, `${kills.length ? `${kills.length} credited live kill receipts on this machine` : 'No credited live player-kill receipt on this machine'}${refused.length ? `; ${refused.length} refused (${refusedWhy})` : ''}; receipts of other fleet sides are not read`));
    const army: OwnerGoals['army'] = { roster: [...roster].sort(), accounts, maxed: accounts.filter(a => a.maxed).length, missingLevels: accounts.reduce((n, a) => n + a.missingLevels, 0), creditedKills: kills.length || null, kills, wildernessControl: null, evidence: armyEvidence };

    const knownContainer = (value: any) => Array.isArray(value) && value.every(i => positive(i?.count) && Number.isSafeInteger(i.baseId ?? i.id));
    const container = (value: any) => knownContainer(value) ? value : [];
    // status.ts marks worn items it could not confirm with equipmentObserved: false; they are not stock.
    const worn = (s: any) => s.equipmentObserved !== false && knownContainer(s.equipment);
    const stock = (recent: boolean) => rows.filter(s => key(s.name) !== 'haggis').map(s => ({
        name: s.name,
        inventory: !recent || now - s.at < STOCK_AGE ? container(s.inventory) : [], equipment: (!recent || now - s.at < STOCK_AGE) && worn(s) ? s.equipment : [],
        bank: dated(s.bankAt, now) && s.bankAt <= s.at && (!recent || now - s.bankAt < STOCK_AGE) ? container(s.bank) : [],
    }));
    const { bill, targets: supported, missing } = collectionRows(demands, catalog, stock(true), stock(false));
    const collectionEvidence = [ev('packages/planner/src/haggis-boards.json', snapshotTime(mainSnapshot), 'Route supply and declared army kits are a supported subset; full useful-item and best-in-slot targets are undefined; holdings require reservation and staging'),
        ...rows.map(s => ev(sourceStatus(s), s.bankAt, now - s.at >= STOCK_AGE || !dated(s.bankAt, now) || now - s.bankAt >= STOCK_AGE ? 'Old or unknown stock needs a fresh observation before supply coverage; verifyOwned is dated stock to check' : 'Recent stock observation; pack and bank use the maximum per item to avoid counting a withdrawal twice'))];
    const collection: OwnerGoals['collection'] = { targets: bill.length, held: bill.filter(r => r.short === 0).length, missing, scopeKnown: false, evidence: collectionEvidence };
    const metrics: Record<string, number> = {};
    if (main.rank1 !== null) metrics['main.rank1'] = main.rank1 ? 1 : 0;
    for (const rank of ranks) if (rank.account !== 'haggis' && publicSkills.includes(boardKey(rank.board))) metrics[`specialists.rank1:${rank.account}:${rank.board}`] = rank.rank === 1 ? 1 : 0;
    for (const name of implemented) {
        if (completed.has(name)) metrics[`quests.complete:${name}`] = 1;
        else if (rows.length && rows.every(s => questStates.get(key(s.name))?.get(name) === false)) metrics[`quests.complete:${name}`] = 0;
    }
    const currentStockObserved = rows.some(s => key(s.name) !== 'haggis' && ((now - s.at < STOCK_AGE && (knownContainer(s.inventory) || worn(s)))
        || dated(s.bankAt, now) && s.bankAt <= s.at && now - s.bankAt < STOCK_AGE && knownContainer(s.bank)));
    const stockObservations = [...owned].sort().map(name => {
        const s = byName.get(name), current = s && now - s.at < STOCK_AGE;
        return [name, !!current && knownContainer(s.inventory), !!current && s.equipmentObserved !== false && knownContainer(s.equipment),
            !!s && dated(s.bankAt, now) && s.bankAt <= s.at && now - s.bankAt < STOCK_AGE && knownContainer(s.bank)];
    });
    // A changed observation set starts a baseline; quantities and recording times do not define its identity.
    const stockObservationId = createHash('sha256').update(JSON.stringify(stockObservations)).digest('hex');
    for (const target of supported) if (!target.verifyOwned && (target.owned > 0 || currentStockObserved))
        metrics[`collection.units:${target.consumer}:${target.id === undefined ? 'name=' + key(target.item).replace(/\s+/g, ' ') : 'id=' + target.id}:need=${target.need}:observations=${stockObservationId}`] = Math.min(target.need, target.owned);
    for (const account of accounts) {
        for (const skill of COMBAT_SKILLS) if (account.levels[skill] !== null) metrics[`army.level:${account.account}:${skill}:target=99`] = account.levels[skill]!;
        if (COMBAT_SKILLS.every(skill => account.levels[skill] !== null)) metrics[`army.maxed:${account.account}`] = account.maxed ? 1 : 0;
    }
    // The count of credited receipts is a fact of this machine, 0 included, so the first kill is an improvement.
    metrics['army.creditedKills'] = kills.length;
    if (gapTicks !== null) metrics[`main.gapTicks:record=${recordTicks}`] = gapTicks === 0 ? 0 : -gapTicks;
    const remaining = [
        ...(main.rank1 === true ? [] : [`Overall rank 1 ${main.rank === null ? 'unknown' : `rank ${main.rank}`}${gapTicks === null ? '; model gap unknown' : `; ${gapTicks} ticks to launch margin`}`]),
        'Specialist target scope and priced winning margins need proof',
        ...(quests.remaining.length ? [`Quests ${quests.complete}/${quests.total}: ${quests.remaining.join(', ')}`] : quests.total ? [] : ['Implemented quest target list unavailable']),
        'Full useful-item and best-in-slot collection scope unknown',
        ...(missing.length ? [`Named supply lines ${collection.held}/${collection.targets} covered`] : []),
        ...(army.roster.length ? [`Army ${army.maxed}/${army.roster.length} maxed; ${army.missingLevels} target levels unverified or missing`] : ['Army roster unknown or empty']),
        ...(army.creditedKills === null ? ['Credited player kills unknown'] : []),
        'Wilderness control unknown',
    ];
    return { version: 1, at: now, main, specialists: { targets, rank1s, scopeKnown: false, evidence: specialistEvidence }, quests, collection, army, metrics, remaining, done: false };
}

// The newest non-practice status row per account across the status read directories.
function localStatusRows(root: string): any[] {
    const byName = new Map<string, any>();
    for (const dir of statusReadDirs(root)) {
        let files: string[] = [];
        try { files = readdirSync(dir).filter(f => f.endsWith('.json')); } catch { continue; }
        for (const f of files) {
            const row = read(join(dir, f));
            if (typeof row?.name !== 'string' || row.practice === true) continue;
            const prior = byName.get(key(row.name)), at = Number.isFinite(row.at) ? row.at : 0;
            if (!prior || at > (Number.isFinite(prior.at) ? prior.at : -1)) byName.set(key(row.name), row);
        }
    }
    return [...byName.values()];
}

// Live targets include public quests that the local practice build can lack.
export function questTargetNames(root: string): string[] {
    const known = new Map<string, number>((read(join(root, 'knowledge', 'quests.json')) ?? [] as { folder: string | null; varp: string; questPoints: number }[])
        .map((q: any) => [q.folder ?? VARP_FOLDER[q.varp] ?? q.varp, q.questPoints] as [string, number]));
    let journal = new Map<string, string>();
    try { journal = questJournalNames(root); } catch { /* no content tree */ }
    let folders: string[] = [];
    try { folders = readdirSync(join(root, 'vendor', 'rs-sdk', 'server', 'content', 'scripts', 'quests')).filter(f => f.startsWith('quest_')); } catch { /* no content tree */ }
    const names = new Set(folders.filter(f => (known.get(f) ?? QP_FALLBACK[f] ?? 0) > 0).map(f => journal.get(f)).filter((n): n is string => !!n));
    for (const title of publicBoards.additionalQuestNames) names.add(title);
    return names.size === publicBoards.questCount ? [...names] : [];
}

export type Scoreboard = {
    at: string;
    skills: { skill: string; bestLive: number; bands: { band: string; stage: string }[] }[];
    goals: OwnerGoals;
    progress: { skillLevels: number; skills99: number; questsLive: number; questTotal: number; done: boolean; remaining: string[] };
};

/**
 * The fleet directory the controllers use (FLEET_DIR in packages/core/src/fleet.ts) for this root: the FLEET_DIR
 * override, else the fleet-data worktree when it holds owners.json, else the seed fleet/ of the checkout.
 */
export function scoreboardFleetDir(root = repoRoot): string {
    if (process.env.FLEET_DIR) return resolve(process.env.FLEET_DIR);
    const worktree = join(resolveFleetDataDir(root), 'fleet');
    return existsSync(join(worktree, 'owners.json')) ? worktree : join(root, 'fleet');
}

export function buildScoreboard(root = repoRoot, now = Date.now(), fleetDir = scoreboardFleetDir(root)): Scoreboard {
    const side = mySide();
    const statuses = fleetStatusRows(localStatusRows(root), readSnapshotFiles(join(fleetDir, 'snapshots')), ownerOfIn(fleetDir), side);
    const goals = buildOwnerGoals({ root, now, statuses, questNames: questTargetNames(root), fleetDir });
    const liveRows = statuses.filter(s => key(String(s?.name)) !== 'haggis' && !s?.practice && key(String(s?.server)) === LIVE_SERVER && dated(s?.at, now));
    const skills = publicSkills.map(id => {
        const skill = id[0]!.toUpperCase() + id.slice(1);
        const levels = liveRows.flatMap(s => (Array.isArray(s.skills) ? s.skills : []).filter((k: any) => key(String(k?.name)) === id && Number.isInteger(k.level) && k.level >= 1 && k.level <= 99).map((k: any) => k.level as number));
        return { skill, bestLive: Math.max(1, ...levels), bands: [] };
    });
    return {
        at: new Date(now).toISOString(), skills, goals,
        progress: { skillLevels: skills.reduce((n, s) => n + s.bestLive, 0), skills99: skills.filter(s => s.bestLive >= 99).length, questsLive: goals.quests.complete, questTotal: goals.quests.total, done: goals.done, remaining: goals.remaining },
    };
}

export function writeScoreboard(board: Scoreboard, file: string): void {
    mkdirSync(resolve(file, '..'), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(board, null, 1) + '\n');
    try { renameSync(tmp, file); } catch (e) { rmSync(tmp, { force: true }); throw e; }
}

/** Rebuilds and writes the scoreboard when the file is missing or older than maxAgeMs; true when it wrote. */
export function refreshScoreboard(root = repoRoot, now = Date.now(), maxAgeMs = SCOREBOARD_MAX_AGE_MS, file = scoreboardFile(root)): boolean {
    try { if (now - statSync(file).mtimeMs < maxAgeMs) return false; } catch { /* missing: build */ }
    writeScoreboard(buildScoreboard(root, now), file);
    return true;
}

if (import.meta.main) {
    const started = performance.now(), board = buildScoreboard();
    const g = board.goals;
    console.log(`scoreboard: Overall rank ${g.main.rank ?? 'unknown'}; gap ${g.main.gapTicks ?? 'unknown'} ticks; specialist wins ${g.specialists.rank1s.length}; quests ${g.quests.complete}/${g.quests.total}; army ${g.army.maxed}/${g.army.roster.length} maxed; collection ${g.collection.held}/${g.collection.targets}; ${Math.round(performance.now() - started)} ms`);
    if (process.argv.includes('--write')) { writeScoreboard(board, scoreboardFile()); console.log(`wrote ${scoreboardFile()}`); }
}

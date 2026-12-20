// Reads the 22 Iron Man hiscore boards (Overall, the 20 skills, Quest Points) of the live server and projects when
// each account on a board finishes it.
// Source: rs-sdk server/engine/src/web/pages/hiscores.ts handleHiscoresJsonApi serves
// /api/hiscores?category=C&profile=main&ironman=1&limit=N&offset=N as {total, rows: [{rank, username, level, playtime}]}.
// RankedHiscoresWorker.ts ranks a board by level (high first), then by playtime + relogs * RELOG_PENALTY_TICKS (low
// first). That time is the account's board time when it reached its level, so each (level, ticks) pair of a row is one
// exact point of that account's progress on the board.
import { xpForLevel } from './curve';
export const LIVE_MAX_QP = 147; // Max's quest.constant includes the two points from Creature of Fenkenstrain.
import { fetchIronmanStatus, ironmanStatusUrl } from '../../core/src/ironman-status';
import { gameDialAddress } from '../../core/src/websocket-proxy';
import { HISCORE_SKILLS, type BoardRow } from './scout';

/** The snapshot file that the swarm hiscore refresh writes beside its scout snapshot (scout-cli.ts --ironman-out). */
export const IRONMAN_HISCORES_FILE = 'ironman-hiscores.json';
/** The most accounts one API request returns (handleHiscoresJsonApi clamps limit to 200). */
export const API_LIMIT = 200;
/** The most progress points kept for one account on one board. */
export const KEPT_POINTS = 8;
export const OVERALL_CATEGORY = 0;
export const QP_CATEGORY = 100;
const MAX_SKILL_LEVEL = 99;

export interface IronBoard { board: string; category: number; total: number; rows: BoardRow[] }
/** points[category][account] = [level, ticks][], oldest first, one per level. */
export type Points = Record<string, Record<string, [number, number][]>>;
/**
 * A tracked account that the Iron Man boards do not list, with its Iron Man status from /api/ironman (null when the
 * server did not answer) and its rows on the all-players boards. A save from before Iron Man tracking loads as
 * legacy (rs-sdk PlayerLoading.ts), and the Iron Man boards list only accounts the server holds as Iron Man.
 */
export interface OtherAccount { name: string; ironman: boolean | null; reason: string | null; boards: { category: number; rank: number; level: number; ticks: number }[] }
export interface IronSnapshot { base: string; takenAt: string; boards: IronBoard[]; points: Points; others?: OtherAccount[] }

export const RUNNER_SCRIPT = 'scripts/ironman-live-run/live-runner.ts';

/** The accounts of the enabled swarm.json jobs that run the Ironman live runner, in job order. */
export function ironmanAccounts(swarm: unknown): string[] {
    const jobs = (swarm as { jobs?: unknown })?.jobs;
    if (!Array.isArray(jobs)) return [];
    const out: string[] = [];
    for (const j of jobs as { account?: unknown; script?: unknown; enabled?: unknown; args?: unknown }[]) {
        if (j?.script !== RUNNER_SCRIPT || j.enabled !== true) continue;
        const args = Array.isArray(j.args) ? j.args.map(String) : [];
        const at = args.indexOf('--account');
        const account = at >= 0 && args[at + 1] && !args[at + 1]!.startsWith('--') ? args[at + 1]! : typeof j.account === 'string' ? j.account : null;
        if (account && !out.includes(account)) out.push(account);
    }
    return out;
}

/** The accounts of `accounts` that the Iron Man Overall board does not list. Each account with XP has an Overall row. */
export function accountsOffIronBoards(boards: readonly IronBoard[], accounts: readonly string[]): string[] {
    const overall = boards.find(b => b.category === OVERALL_CATEGORY);
    return accounts.filter(a => !overall?.rows.some(r => r.name === a.toLowerCase()));
}

/** Reads the `player` row of an all-players API page asked with `player=`; null when the board does not list it. */
export function parsePlayerRank(json: unknown): BoardRow | null {
    const p = (json as { player?: any })?.player;
    if (p === null) return null;
    if (!Number.isSafeInteger(p?.rank) || typeof p?.username !== 'string' || !Number.isSafeInteger(p?.level) || !Number.isSafeInteger(p?.playtime)) {
        throw Error('hiscore API page has no player row');
    }
    return { rank: p.rank, name: p.username.toLowerCase(), level: p.level, ticks: p.playtime };
}

/** The Iron Man status and all-players rows of one account: one request for the status, one for each board. */
export async function fetchOtherAccount(base: string, name: string, request: typeof fetch = fetch, pause = () => Bun.sleep(1000)): Promise<OtherAccount> {
    const account = name.toLowerCase();
    const status = await fetchIronmanStatus(ironmanStatusUrl(base, account), request);
    const boards: OtherAccount['boards'] = [];
    for (const { category } of ironmanBoards()) {
        const url = `${base}/api/hiscores?category=${category}&profile=main&limit=1&player=${encodeURIComponent(account)}`;
        const res = await request(gameDialAddress(url), { signal: AbortSignal.timeout(15_000), cache: 'no-store' });
        if (!res.ok) throw Error(`all-players hiscores ${category}: HTTP ${res.status}`);
        const row = parsePlayerRank(await res.json());
        if (row) boards.push({ category, rank: row.rank, level: row.level, ticks: row.ticks });
        await pause();
    }
    return { name: account, ironman: status?.ironman ?? null, reason: status ? status.reason : null, boards };
}

/** Why an account is not on the Iron Man boards, in the words of the now.ts line. */
export function offBoardNote(o: OtherAccount): string {
    if (o.ironman === null) return 'not on Iron Man boards (Iron Man status not known)';
    if (o.ironman) return 'an Iron Man that no Iron Man board lists';
    return o.reason === 'legacy' ? 'legacy, not on Iron Man boards' : `not an Iron Man (${o.reason || 'no reason given'}), not on Iron Man boards`;
}

/** The 22 boards in hiscore page order: Overall, the skills with a board, Quest Points. */
export function ironmanBoards(): { board: string; category: number }[] {
    const boards = [{ board: 'Overall', category: OVERALL_CATEGORY }];
    HISCORE_SKILLS.forEach((s, i) => { if (s) boards.push({ board: s, category: i + 1 }); });
    boards.push({ board: 'Quest Points', category: QP_CATEGORY });
    return boards;
}

/** The planner board id (haggis/model.ts BoardId) of a hiscore category. */
export function boardIdOf(category: number): string | null {
    if (category === OVERALL_CATEGORY) return 'overall';
    if (category === QP_CATEGORY) return 'questpoints';
    return HISCORE_SKILLS[category - 1]?.toLowerCase() ?? null;
}

/** Reads one page of the JSON API. Throws on a page that is not the shape the server writes. */
export function parseApiBoard(json: unknown): { total: number; rows: BoardRow[] } {
    const page = json as { total?: unknown; rows?: unknown };
    if (!page || !Number.isSafeInteger(page.total) || !Array.isArray(page.rows)) throw Error('hiscore API page has no total or rows');
    const rows = page.rows.map((r: any) => {
        if (!Number.isSafeInteger(r?.rank) || typeof r?.username !== 'string' || !Number.isSafeInteger(r?.level) || !Number.isSafeInteger(r?.playtime)) {
            throw Error('hiscore API row is not {rank, username, level, playtime}');
        }
        return { rank: r.rank as number, name: (r.username as string).toLowerCase(), level: r.level as number, ticks: r.playtime as number };
    });
    return { total: page.total as number, rows };
}

/** The highest level of a board: 99 for a skill, 20 x 99 for Overall, every quest point for Quest Points. */
export function boardMax(category: number): number {
    if (category === OVERALL_CATEGORY) return HISCORE_SKILLS.filter(Boolean).length * MAX_SKILL_LEVEL;
    if (category === QP_CATEGORY) return LIVE_MAX_QP;
    return MAX_SKILL_LEVEL;
}

/** The level of a new account: 10 Hitpoints, 1 in each other skill, no quest points. */
export function startLevel(category: number): number {
    if (category === OVERALL_CATEGORY) return HISCORE_SKILLS.filter(Boolean).length - 1 + 10;
    if (category === QP_CATEGORY) return 0;
    return HISCORE_SKILLS[category - 1] === 'Hitpoints' ? 10 : 1;
}

/** The amount that grows at a steady rate: XP for a skill, quest points for Quest Points. */
export function progressOf(category: number, level: number): number {
    return category === QP_CATEGORY ? level : xpForLevel(level);
}

/** Adds the rows of `boards` to `previous`: one point per new level, the last KEPT_POINTS of each account. */
export function mergePoints(previous: Points | undefined, boards: readonly IronBoard[], keep = KEPT_POINTS): Points {
    const out: Points = {};
    for (const b of boards) {
        const old = previous?.[b.category] ?? {};
        const next: Record<string, [number, number][]> = {};
        for (const row of b.rows) {
            const points = [...(old[row.name] ?? [])];
            const last = points[points.length - 1];
            if (!last || last[0] !== row.level) points.push([row.level, row.ticks]);
            next[row.name] = points.slice(-keep);
        }
        out[b.category] = next;
    }
    return out;
}

export interface Finish { ticks: number; exact: boolean; fromStart: boolean }

/**
 * The board time at which an account reaches the board's highest level. A finished account has its exact time.
 * Otherwise the rate is the progress between its oldest and newest points; with one point it is the average rate from
 * a new account at tick 0 (fromStart). Null when the account makes no progress.
 */
export function projectFinish(points: readonly [number, number][] | undefined, category: number): Finish | null {
    const last = points?.[points.length - 1];
    if (!last) return null;
    const max = boardMax(category);
    if (last[0] >= max) return { ticks: last[1], exact: true, fromStart: false };
    if (category === OVERALL_CATEGORY) return null;
    const fromStart = points!.length < 2;
    const first: [number, number] = fromStart ? [startLevel(category), 0] : points![0]!;
    const gained = progressOf(category, last[0]) - progressOf(category, first[0]);
    const spent = last[1] - first[1];
    if (gained <= 0 || spent <= 0) return null;
    const left = progressOf(category, max) - progressOf(category, last[0]);
    return { ticks: Math.round(last[1] + left * spent / gained), exact: false, fromStart };
}

/**
 * The Overall finish of `name`: its last skill to 99. Total level does not grow at a steady rate (low levels cost
 * little XP), so each skill is projected by its XP. Null when a skill board does not list the account.
 */
export function projectOverall(snapshot: IronSnapshot, name: string): Finish | null {
    const overall = snapshot.boards.find(b => b.category === OVERALL_CATEGORY)?.rows.find(r => r.name === name);
    if (overall && overall.level >= boardMax(OVERALL_CATEGORY)) return { ticks: overall.ticks, exact: true, fromStart: false };
    let last: Finish | null = null;
    let fromStart = false;
    for (const { category } of ironmanBoards()) {
        if (category === OVERALL_CATEGORY || category === QP_CATEGORY) continue;
        const row = snapshot.boards.find(b => b.category === category)?.rows.find(r => r.name === name);
        const finish = row ? projectFinish(snapshot.points[category]?.[name] ?? [[row.level, row.ticks]], category) : null;
        if (!finish) return null;
        fromStart ||= finish.fromStart;
        if (!last || finish.ticks > last.ticks) last = finish;
    }
    return last && { ticks: last.ticks, exact: false, fromStart };
}

export interface Rival { name: string; finish: Finish; lost: boolean }
export interface Verdict {
    board: string;
    category: number;
    total: number;
    leader: BoardRow | null;
    us: BoardRow | null;
    /** Our board time at the highest level: exact when done, else the plan finish, never under the time we hold now. */
    ourFinish: number | null;
    /** Accounts that are not ours whose finish comes before ourFinish, soonest first. A rival is lost when it
     * finished at a board time we already passed. */
    rivals: Rival[];
}

/**
 * One verdict per board for the account `us`. `planned` maps a category to the planner's board finish (logged-in
 * ticks from the first login). `nowTicks` is our board time now. Accounts in `ours` are never rivals.
 */
export function boardVerdicts(snapshot: IronSnapshot, us: string, ours: ReadonlySet<string>, planned: ReadonlyMap<number, number | null>, nowTicks: number): Verdict[] {
    const me = us.toLowerCase();
    return snapshot.boards.map(b => {
        const row = b.rows.find(r => r.name === me) ?? null;
        const max = boardMax(b.category);
        const plan = planned.get(b.category) ?? null;
        const ourFinish = row && row.level >= max ? row.ticks : plan === null ? null : Math.max(plan, nowTicks);
        const rivals: Rival[] = [];
        for (const r of b.rows) {
            if (ours.has(r.name)) continue;
            const finish = b.category === OVERALL_CATEGORY ? projectOverall(snapshot, r.name)
                : projectFinish(snapshot.points[b.category]?.[r.name] ?? [[r.level, r.ticks]], b.category);
            if (finish && (ourFinish === null || finish.ticks < ourFinish)) {
                rivals.push({ name: r.name, finish, lost: finish.exact && finish.ticks <= Math.min(nowTicks, ourFinish ?? nowTicks) });
            }
        }
        rivals.sort((a, c) => a.finish.ticks - c.finish.ticks);
        return { board: b.board, category: b.category, total: b.total, leader: b.rows[0] ?? null, us: row, ourFinish, rivals };
    });
}

/** Our board time now: the latest time on any board, because each board records the time of its last level. */
export function boardTimeNow(snapshot: IronSnapshot, us: string): number {
    const me = us.toLowerCase();
    return Math.max(0, ...snapshot.boards.flatMap(b => b.rows.filter(r => r.name === me).map(r => r.ticks)));
}

const ticksText = (t: number) => t.toLocaleString('en-US');

/** The now.ts lines and alerts for the accounts `accounts` (the live Ironman jobs). */
/** `planned`: the plan finish of each category, one map for every account or a map for each account (its own order). */
export function ironmanBoardLines(snapshot: IronSnapshot | null, accounts: readonly string[],
    planned: ReadonlyMap<number, number | null> | ((account: string) => ReadonlyMap<number, number | null>), ageMs: number | null): { lines: string[]; alerts: string[] } {
    if (!snapshot) return { lines: ['ironman-boards no Iron Man hiscore snapshot yet: the swarm hiscore refresh writes it'], alerts: [] };
    const age = ageMs === null ? 'age not known' : `${Math.round(ageMs / 60_000)} min old`;
    const ours = new Set(accounts.map(a => a.toLowerCase()));
    const lines: string[] = [];
    const alerts: string[] = [];
    for (const account of accounts) {
        const verdicts = boardVerdicts(snapshot, account, ours, typeof planned === 'function' ? planned(account) : planned, boardTimeNow(snapshot, account));
        const listed = verdicts.filter(v => v.us);
        if (!listed.length) {
            const other = snapshot.others?.find(o => o.name === account.toLowerCase());
            if (!other) lines.push(`ironman-boards ${account} on no Iron Man board (snapshot ${age})`);
            else {
                const label = (c: number) => ironmanBoards().find(b => b.category === c)?.board ?? String(c);
                const ranks = other.boards.map(b => `${label(b.category)} ${b.rank} (${b.level})`).join(', ');
                lines.push(`ironman-boards ${account} ${offBoardNote(other)}; all players: ${ranks || 'no row'} (snapshot ${age})`);
            }
            continue;
        }
        const first = listed.filter(v => v.us!.rank === 1).map(v => v.board);
        const maxed = listed.filter(v => v.us!.level >= boardMax(v.category)).map(v => v.board);
        const behind = listed.filter(v => v.us!.rank !== 1).map(v => `${v.board} ${v.us!.rank} (#1 ${v.leader!.name})`);
        lines.push(`ironman-boards ${account} rank 1 on ${first.length} of ${verdicts.length}` +
            `${behind.length ? `, behind on ${behind.join(', ')}` : ''}` +
            `, maxed ${maxed.length}${maxed.length ? ` (${maxed.join(', ')})` : ''}` +
            `${verdicts.length - listed.length ? `, not listed on ${verdicts.length - listed.length}` : ''} (snapshot ${age})`);
        const ourText = (v: Verdict) => v.ourFinish === null ? 'no plan finish' : ticksText(v.ourFinish);
        const lost = verdicts.filter(v => v.rivals[0]?.lost);
        if (lost.length) {
            lines.push(`ironman-boards ${account} rank 1 lost (a rival finished at a board time we passed): ` +
                lost.map(v => `${v.board} ${v.rivals[0]!.name} ${ticksText(v.rivals[0]!.finish.ticks)} vs ${ourText(v)}`).join(', '));
        }
        // A board is open while no rival finished before our board time now: a faster route can still win it.
        const ahead = verdicts.filter(v => v.rivals.length && !v.rivals[0]!.lost);
        if (ahead.length) {
            lines.push(`ironman-boards ${account} rival projected first: ` + ahead.map(v => {
                const f = v.rivals[0]!.finish;
                const how = f.exact ? 'done at ' : f.fromStart ? '~' : '';
                return `${v.board} ${v.rivals[0]!.name} ${how}${ticksText(f.ticks)} vs ${ourText(v)}`;
            }).join(', ') + ' (~: one snapshot, rate from tick 0)');
            alerts.push(`ironman rival projected first (${account}: ${ahead.map(v => v.board).join(', ')})`);
        }
    }
    return { lines, alerts };
}

/** Reads every row of one Iron Man board, API_LIMIT rows a request. */
export async function fetchIronmanBoard(base: string, category: number, request: typeof fetch = fetch): Promise<{ total: number; rows: BoardRow[] }> {
    const rows: BoardRow[] = [];
    let total = 0;
    do {
        const url = `${base}/api/hiscores?category=${category}&profile=main&ironman=1&limit=${API_LIMIT}&offset=${rows.length}`;
        const res = await request(gameDialAddress(url), { signal: AbortSignal.timeout(15_000), cache: 'no-store' });
        if (!res.ok) throw Error(`iron man hiscores ${category}: HTTP ${res.status}`);
        const page = parseApiBoard(await res.json());
        total = page.total;
        rows.push(...page.rows);
        if (!page.rows.length) break;
    } while (rows.length < total);
    return { total, rows };
}

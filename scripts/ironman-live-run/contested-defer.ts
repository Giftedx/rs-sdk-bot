// A plan row whose resource another player holds does not stop an Iron Man run: the runner (live-runner.ts) plays a later
// row that does not need it, and looks at the site again at the next stage edge. The world feed census costs no
// logged-in tick (packages/core/src/site-census.ts), and a login that finds the rocks taken costs 348 ticks on each open
// board (live NotHaggis plan-40-rune-axe, both runite rocks held by two players for more than an hour).
import { censusExclude, playersIn, readWorldRoster, RESOURCE_SITES, siteToken, type ResourceSite, type RosterRow } from '../../packages/core/src/site-census';
import { isLiveWorld } from '../../packages/core/src/websocket-proxy';
import { siteOfStep } from '../../packages/workers/src/gather/runite-spot';
import type { StageDef } from './stage-receipt';

/**
 * The sites that defer their row. A runite rock comes back after about 1,700 ticks, so a crowd takes the ore from each
 * login. A Shilo gem rock comes back within 200 ticks, so its row waits logged out (gateRerunLogin) and is not deferred.
 */
export const DEFER_SITES: ReadonlySet<ResourceSite> = new Set<ResourceSite>(['heroes-runite']);

/**
 * The rows that ironman-boards.json puts after the rune axe only for its speed. Each one plays with the axe that the
 * account holds: the server takes the best axe in the pack or worn, bronze to rune (woodcut.rs2 woodcutting_axe_checker),
 * and the worker withdraws the best banked axe. fletch-willow cuts Draynor willows (extra:fletch-willow-73-mithril
 * against extra:fletch-willow-73-rune). ranged-dragons cuts one magic log (extra:wc-magic-log-1-mithril), and
 * qp-frem-ikov-misc banks that log first. The order drops this need only while other players hold the rocks.
 */
export const SPEED_ONLY_REQUIRES: Readonly<Record<string, readonly string[]>> = {
    'fletch-willow': ['rune-axe'],
    'ranged-dragons': ['rune-axe'],
};

/**
 * The rows that cannot play without the row they name, where ironman-boards.json does not say so. The Yommi tree takes
 * only a rune axe (quest_legends.rs2 yommitree_adult), and the Legends prep without one stands at the runite rocks.
 */
export const HARD_REQUIRES: Readonly<Record<string, readonly string[]>> = { 'legends-quest': ['rune-axe'] };
/** True when no row of `order` stands before a row that HARD_REQUIRES gives it. */
export const hardNeedsMet = (order: readonly string[]): boolean => order.every((row, i) =>
    (HARD_REQUIRES[row] ?? []).every(need => order.indexOf(need) <= i));

/**
 * The rows that wait for a later place also when their site is free: `row` holds until `until` is the next row, once no
 * row of `after` is left to play. The rune axe costs the same ticks at each place, and each open board pays them, so with
 * the willows cut it goes behind the rows that close Ranged and Agility. Between those rows only the magic log rolls on
 * the axe (extra:wc-magic-log-1-mithril: 12 ticks more on average). The planner puts the axe 2,927 board ticks lower
 * before family-crest than right after fletch-willow, and the same before legends-quest; the earlier place leaves the
 * rows up to Legends for a deferral when other players hold the rocks.
 */
export const HOLD_ROWS: readonly { row: string; after: readonly string[]; until: string }[] = [
    { row: 'rune-axe', after: ['fletch-willow'], until: 'family-crest' },
];
/** True when the row at `at` waits and the row at `target` plays first. */
export function holdsRow(rows: readonly string[], at: number, target: number): boolean {
    const hold = HOLD_ROWS.find(h => h.row === rows[at]), later = rows.slice(at + 1);
    return !!hold && target > at && !hold.after.some(r => later.includes(r)) && rows.indexOf(hold.until, at + 1) > target;
}

/** Set for a stage that the runner can defer: its lost respawn race ends the stage (plan-row-live.ts), with no wait. */
export const DEFER_SITE_ENV = 'IRONMAN_DEFER_SITE';
/** The text of the stage failure that defers the row. It is not a fault and does not count as a repeat. */
export const ROW_CONTESTED = 'PLAN_ROW_CONTESTED';
export const rowContestedError = (stage: string, site: ResourceSite): Error => Error(`${ROW_CONTESTED} ${stage} ${siteToken(site)}`);
export const isRowContested = (text: string): boolean => new RegExp(`Stage failed: ${ROW_CONTESTED} `).test(text);

/** The site that defers a row with these steps, or null. */
export function deferSiteOf(steps: readonly string[]): ResourceSite | null {
    for (const step of steps) {
        const site = siteOfStep(step);
        if (site && DEFER_SITES.has(site)) return site;
    }
    return null;
}

/**
 * The place in `rows` of the row to play before the contested row at `at`: the first later row that `plays` accepts.
 * `plays` is false for an order in which a row lacks what it requires. `before` holds the rows played already and `after`
 * the rows that this run does not play. -1 when no row can go first. The nearest row keeps the order in which the rows
 * collect items for each other; the row with the lowest planned total (Witch's Potion, 23 rows ahead) saves 539 of
 * 2,705,974 board ticks for NotHaggis.
 */
export function deferTarget(
    rows: readonly string[], at: number, plays: (order: string[]) => boolean,
    o: { before?: readonly string[]; after?: readonly string[] } = {},
): number {
    for (let i = at + 1; i < rows.length; i++) {
        if (plays([...(o.before ?? []), ...rows.slice(0, at), rows[i]!, ...rows.slice(at, i), ...rows.slice(i + 1), ...(o.after ?? [])])) return i;
    }
    return -1;
}

/**
 * `stage` with the outputs that hold while the stages of `waiting` have not played. The outputs of a planned stage are
 * cumulative (plan-stages.ts planStages): its quest points and its 99s include those of every stage planned before it.
 * So a stage that goes before a deferred one must not ask for what the deferred one adds. `stages` is the planned order.
 */
export function withoutWaiting(stage: StageDef, stages: readonly StageDef[], waiting: readonly StageDef[]): StageDef {
    const at = stages.indexOf(stage), late = new Set(waiting);
    let qp = 0;
    const skills = new Set<string>();
    for (let i = 1; i < at; i++) {
        if (!late.has(stages[i]!)) continue;
        const before = stages[i - 1]!.outputs, after = stages[i]!.outputs;
        qp += (after.qpAtLeast ?? 0) - (before.qpAtLeast ?? 0);
        for (const s of after.skillsAt99 ?? []) if (!before.skillsAt99?.includes(s)) skills.add(s);
    }
    if (!qp && !skills.size) return stage;
    const { outputs } = stage;
    return { ...stage, outputs: {
        ...outputs,
        ...(outputs.qpAtLeast !== undefined ? { qpAtLeast: outputs.qpAtLeast - qp } : {}),
        ...(outputs.skillsAt99 ? { skillsAt99: outputs.skillsAt99.filter(s => !skills.has(s)) } : {}),
    } };
}

/**
 * The outputs of a stage that goes before a waiting one, for the module that plays it. run-module.ts finds its stage again
 * in the planned order and judges it before the runner does, so it needs the same outputs as the runner.
 */
export const STAGE_OUTPUTS_ENV = 'IRONMAN_STAGE_OUTPUTS';
/** The value of STAGE_OUTPUTS_ENV: undefined for a stage that keeps its planned outputs. */
export const stageOutputsEnv = (stage: StageDef, planned: StageDef): string | undefined =>
    stage === planned ? undefined : JSON.stringify({ stage: stage.id, outputs: stage.outputs });
/** `planned` with the outputs that the runner set for this stage id, else as planned. */
export function withEnvOutputs(planned: StageDef, value: string | undefined): StageDef {
    if (!value) return planned;
    const set = JSON.parse(value) as { stage: string; outputs: StageDef['outputs'] };
    return set.stage === planned.id ? { ...planned, outputs: set.outputs } : planned;
}

/** The other players at `site`; none when the world is not live or the feed gives no roster, so the row plays as planned. */
export async function siteCrowd(o: {
    site: ResourceSite; account: string; server: string | undefined; owned: (server: string) => Iterable<string>;
    read?: () => Promise<RosterRow[]>;
}): Promise<string[]> {
    if (!isLiveWorld(o.server)) return [];
    try {
        return playersIn(await (o.read ?? readWorldRoster)(), RESOURCE_SITES[o.site], censusExclude({ site: o.site, account: o.account, owned: o.owned(o.server!) }));
    } catch {
        return [];
    }
}

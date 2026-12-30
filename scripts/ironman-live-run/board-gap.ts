// A board that lacks a little XP closes at the edge of a row, from goods that the account owns, when the plan closes it much later.
// Magic is the one board that needs this: Prayer closes in the row after the quests that leave it short, and each other skill
// closes in the row that trains it. A High Alchemy needs a nature rune, and the rows after the alch row hold none.
import { findNearestBank } from '../../packages/core/src/bank-trip';
import { nativeTeleport } from '../../packages/core/src/magic-data';
import { spellFact } from '../../packages/core/src/content-facts';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import { openBoards } from './stage-table';
import type { IronmanActivity } from '../../packages/planner/src/ironman-schedule';

/** The parts of an AccountView (plan-row-live.ts) that the check reads. */
export interface GapView {
    skills: Record<string, number>;
    completeQuests: ReadonlySet<string>;
    bankObserved?: boolean;
    ownedCounts?: ReadonlyMap<number, number>;
    pos?: { x: number; z: number; level: number };
}

export interface GapPlan {
    /** The plan order, and the realistic ticks of a row in it. */
    order: readonly string[];
    rowTicks: (row: string) => number | undefined;
    activities: readonly Pick<IronmanActivity, 'id' | 'xp' | 'train'>[];
    /** Laws that quests on the way need (plan-stages.ts runeHolds). */
    heldLaws: number;
    /** Ticks of this row before its first own cast: the coin farm. */
    delay: number;
}

export interface GapStep { text: string; spell: string; casts: number; short: number; cost: number; away: number; closer: string }

const LAW = 563;
/** The most casts at one edge, 4 ticks each. */
export const GAP_CASTS = 14;
/** The loop of this row casts three teleports a trip, so its first trips close a small gap. */
const CAST_ROW = 'rc-fire-yanille';
/** Laws that the walks and quests of a row spend, the most over the seeds 11, 12, 14, 16 and 18 of hosted run 52685315548. */
const ROW_LAWS: Readonly<Record<string, number>> = { 'rune-mysteries': 12, 'family-crest': 14, 'legends-quest': 18 };
const OTHER_ROW_LAWS = 2;
/** Coins of a rune in the Magic Guild store, and the coins of a tick at the Ardougne knights (planner thieve-knights). */
const LAW_COINS = 240, ELEMENT_COINS = 17, COINS_PER_TICK = 11.95;
/** Tiles of a straight line for one tick of a run around the obstacles. */
const TILES_PER_TICK = 1.5;
/** The gain must be at least this many times the cost: the plan ticks of the rows are estimates. */
const MARGIN = 2;
const TELEPORTS: readonly { name: string; quest?: string }[] = [
    { name: 'varrock' }, { name: 'lumbridge' }, { name: 'falador' }, { name: 'camelot' }, { name: 'ardougne', quest: 'plague city' },
];

const tiles = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));

/** The next row of the plan that closes a Magic gap, its distance in ticks, and the laws that the rows before it spend. */
export function magicCloser(row: string, short: number, plan: GapPlan): { row: string; away: number; laws: number } | null {
    let away = plan.delay, laws = 0;
    for (const id of plan.order.slice(Math.max(0, plan.order.indexOf(row)))) {
        const a = plan.activities.find(x => x.id === id);
        if (id === CAST_ROW || (a?.xp?.magic ?? 0) >= short || (a?.train?.skill === 'magic' && a.train.toLevel >= 99)) return { row: id, away, laws };
        away += plan.rowTicks(id) ?? 0;
        laws += ROW_LAWS[id] ?? OTHER_ROW_LAWS;
    }
    return null;
}

/** The step that closes Magic before `row` starts, or null. The cost is in ticks of all open boards, the gain in ticks of Magic. */
export function boardGapStep(row: string, view: GapView | null, plan: GapPlan): GapStep | null {
    const xp99 = xpForLevel(99), own = view?.ownedCounts, pos = view?.pos;
    if (!view?.bankObserved || !own || !pos || view.skills.Magic === undefined || !plan.order.includes(row)) return null;
    const short = xp99 - view.skills.Magic;
    if (short <= 0) return null;
    const closer = magicCloser(row, short, plan);
    if (!closer) return null;
    // The last quests close Quest Points, so that board counts as open.
    const open = openBoards({ skills: view.skills, qp: 0 });
    const bank = tiles(pos, findNearestBank(pos).coord);
    const steps = TELEPORTS.flatMap(({ name, quest }): GapStep[] => {
        const t = nativeTeleport(name), casts = Math.ceil(short / spellFact(`${name}_teleport`).xp);
        if (casts > GAP_CASTS || view.skills.Magic! < xpForLevel(t.level) || (quest && !view.completeQuests.has(quest))) return [];
        const runes = Object.entries(t.runes).map(([id, n]) => ({ id: Number(id), need: n * casts }));
        if (runes.some(r => (own.get(r.id) ?? 0) < r.need + (r.id === LAW ? plan.heldLaws + closer.laws : 0))) return [];
        let coins = 0;
        for (const r of runes) coins += r.need * (r.id === LAW ? LAW_COINS : ELEMENT_COINS);
        const ticks = (bank + tiles(t.to, pos)) / TILES_PER_TICK + 4 * casts + coins / COINS_PER_TICK;
        return [{
            text: `scripts/aio-skiller.ts magic teleport ${name} ${casts} 200 MEMBERS=1 TELEPORT_TO_LEVEL=99`,
            spell: name, casts, short, cost: Math.round(ticks * open), away: Math.round(closer.away), closer: closer.row,
        }];
    });
    const best = steps.sort((a, b) => a.cost - b.cost)[0];
    return best && best.away >= MARGIN * best.cost ? best : null;
}

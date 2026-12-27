// Errand stacking: a later plan row's ground errand (a ground spawn, Morgan's garlic cupboard, a picked plant) runs at
// the earlier visit that comes nearest its source, and the later row takes the item from the bank. Live IronKilt's
// Horror from the Deep sweep (plan-44) walked from the Barbarian Outpost to the Lumbridge swamp for one swamp tar and
// back to the lighthouse: LIVE_HEALTH tick 1453 at 2531,3484 to tick 2653 at 2522,3598 (planner: 1,161 tiles against
// 499 direct). The Lost City sweep of qp-mid-skilling starts at 3144,3203, 16 tiles from a tar spawn.
//
// The pass walks the plan from the current row with the account's holdings. A quest sweep needs its preset items
// (sweep-needs.ts needs()); the ones it lacks and gathers from the ground (bank-needs.ts questSweepNeeds `ground`) are
// errands, and so are shop items that no shop stocks in the needed count but the ground has (shortShopGround). A quest that takes an item (knowledge/quests.json `takes`, the quest scripts' inv_del) uses it up; any other
// item stays held, so a second quest that needs it has no errand. An errand moves to an earlier step only when:
// - a place of that step (a quest start, or the source of a `foraging spawn` step) is at most ERRAND_REACH tiles from a
//   source of the item, and the errand's walk from that place (to the source, to the bank nearest it, back to the place)
//   is ERRAND_MIN_SAVE tiles shorter than the consumer's own detour (its start to its nearest source and back);
// - the consumer is a quest sweep (`aio-quester.ts sweep <key>`), which takes its preset items from the bank. A quester
//   mode only counts as a place and as a taker of the items its quest uses;
// - every quest that takes the item between the host and the consumer moves to the same host too, so no quest between
//   spends the stock that the consumer needs;
// - a ground spawn has a spawn tile for each unit within ERRAND_CLUSTER tiles of the chosen one, so the host does not
//   wait for a respawn.
// plan-row-live.ts runs the host's errands as a `foraging spawn` step (packages/workers/src/gather/foraging.ts runSpawn,
// which banks each trip) right before the host step.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { LOC_SOURCES, PICK_SOURCES } from '../../packages/core/src/gather';
import { wildernessLevel } from '../../packages/core/src/danger';
import { crossesSea, LEVEL_STEP, pickableTiles, SEA, spawnsByDistance } from '../../packages/core/src/spawn-index';
import type { Tile } from '../../packages/core/src/world-types';
import { levelForXp } from '../../packages/core/src/xp-curve';
import { questSweepNeeds, type QuestSweepGround } from '../../packages/workers/src/quest/bank-needs';
import { catalogItem, COINS, nearestBanks, presetFor } from '../../packages/workers/src/quest/sweep-plan';
import { needs } from '../../packages/workers/src/quest/sweep-needs';
import { planRowInfo, planStages, type RowStep } from './plan-stages';

export const ERRAND_REACH = 24;
export const ERRAND_MIN_SAVE = 48;
export const ERRAND_CLUSTER = 16;
// The tick cap of an errand step's gathering (runSpawn TICKS). It does not stop the first trip or the deposit of a held
// item, so it bounds only a second trip when the pack has no room for all the units at once.
export const ERRAND_FORAGE_TICKS = 400;
const MOLTEN_GLASS = 1775;

type How = QuestSweepGround['how'];
/** A quest sweep of the plan: where it starts, its preset items, its ground gathers and the items it takes. */
export interface PlanQuest {
    quest: string;
    start: Tile;
    needs: ReadonlyMap<number, number>;
    ground: readonly QuestSweepGround[];
    takes: ReadonlySet<number>;
    /** True for a quest sweep, which withdraws its preset items from the bank. */
    fromBank: boolean;
}
/** One step of a plan row: the places it works at, its quest, if it is one, and the items it leaves with the account. */
export interface PlanStep { anchors: readonly Tile[]; quest?: PlanQuest; gives?: { id: number; count: number } }
export interface PlanRow { index: number; row: string; steps: readonly PlanStep[] }

export interface StackedErrand {
    /** Plan index of the host row and the step the errand runs before. */
    host: number;
    before: number;
    id: number;
    how: How;
    /** Units to take, and the count the account holds after it (for a rerun's skip). */
    gather: number;
    holdAfter: number;
    source: Tile;
    /** Tiles from the host's place to the source, the bank nearest the source, and from each consumer's start to its own nearest source. */
    hostTiles: number;
    bank: Tile;
    bankTiles: number;
    for: { index: number; quest: string; count: number; ownTiles: number }[];
    /**
     * True when the host step is a quest sweep that gathers the item from the same spawns for its own use (an ingredient
     * that it does not take as it is): the sweep takes the errand's units there too (QUEST_SWEEP_CARRY, carryStep) and no
     * errand step runs.
     */
    carry?: true;
}

/** Straight-line tiles as spawn-index.ts ranks them: LEVEL_STEP for each floor, SEA across water. */
export function tileGap(a: Tile, b: Tile): number {
    return Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z)) + LEVEL_STEP * Math.abs(a.level - b.level) + (crossesSea(a, b) ? SEA : 0);
}

/** The source tiles of a ground item, nearest `near` first, Wilderness tiles left out (runSpawn refuses them). */
export function groundSources(id: number, how: How, near: Tile): Tile[] {
    const list = how === 'loc' ? (LOC_SOURCES[id] ? [LOC_SOURCES[id]!.tile] : [])
        : how === 'pick' ? (PICK_SOURCES[id] ? pickableTiles(PICK_SOURCES[id]!.loc) : [])
        : spawnsByDistance(id, near);
    return list.filter(t => wildernessLevel(t.x, t.z) === 0).sort((a, b) => tileGap(a, near) - tileGap(b, near));
}

type Errand = { index: number; step: number; order: number; quest: string; id: number; how: How; count: number; ownTiles: number };
type Taker = { order: number; id: number };

/**
 * Moves the plan's ground errands to the earliest-placed step that passes nearest their source (see the file comment).
 * `owned` counts the account's pack, bank and worn items; `sources` gives the source tiles of an item, nearest first.
 */
export function stackErrands(rows: readonly PlanRow[], o: {
    owned: (id: number) => number;
    sources?: (id: number, how: How, near: Tile) => Tile[];
    bankNear?: (at: Tile) => Tile | undefined;
    reach?: number; minSave?: number; cluster?: number;
}): StackedErrand[] {
    const sources = o.sources ?? groundSources;
    const bankNear = o.bankNear ?? ((at: Tile) => nearestBanks(at)[0]);
    const reach = o.reach ?? ERRAND_REACH, minSave = o.minSave ?? ERRAND_MIN_SAVE, cluster = o.cluster ?? ERRAND_CLUSTER;
    const stock = new Map<number, number>();
    const held = (id: number) => stock.get(id) ?? o.owned(id);
    const errands: Errand[] = [];
    const takers: Taker[] = [];
    const places: { index: number; step: number; order: number; anchors: readonly Tile[]; quest?: PlanQuest }[] = [];
    let order = 0;
    for (const row of rows) {
        row.steps.forEach((step, s) => {
            order++;
            places.push({ index: row.index, step: s, order, anchors: step.anchors, ...(step.quest ? { quest: step.quest } : {}) });
            if (step.gives) stock.set(step.gives.id, held(step.gives.id) + step.gives.count);
            const q = step.quest;
            if (!q) return;
            for (const [id, count] of q.needs) {
                const have = held(id);
                const lack = count - have;
                if (lack > 0 && q.fromBank) {
                    for (const g of q.ground.filter(x => x.for === id)) {
                        // An ingredient (redberries for a dye): the sweep uses the units the account holds first.
                        let count = lack;
                        if (g.id !== id) {
                            const part = held(g.id);
                            count = Math.max(0, g.count - part);
                            stock.set(g.id, Math.max(0, part - g.count));
                        }
                        const own = sources(g.id, g.how, q.start)[0];
                        if (!own || count === 0) continue;
                        errands.push({ index: row.index, step: s, order, quest: q.quest, id: g.id, how: g.how, count, ownTiles: tileGap(q.start, own) });
                    }
                }
                if (q.takes.has(id)) takers.push({ order, id });
                stock.set(id, q.takes.has(id) ? Math.max(0, have - count) : Math.max(have, count));
            }
        });
    }
    // The best host place for each errand: the least tiles to a source, then the earliest.
    type Pick = { e: Errand; host: (typeof places)[number]; source: Tile; tiles: number; bank: Tile; bankTiles: number; cost: number };
    const picks: Pick[] = [];
    for (const e of errands) {
        let best: Pick | null = null;
        for (const p of places) {
            if (p.order >= e.order) break;
            for (const a of p.anchors) {
                const src = sources(e.id, e.how, a)[0];
                if (!src) continue;
                const tiles = tileGap(a, src);
                const bank = bankNear(src);
                if (tiles > reach || !bank) continue;
                const bankTiles = tileGap(src, bank);
                const cost = tiles + bankTiles + tileGap(bank, a);
                if (2 * e.ownTiles - cost < minSave) continue;
                if (!best || cost < best.cost) best = { e, host: p, source: src, tiles, bank, bankTiles, cost };
            }
        }
        if (best) picks.push(best);
    }
    // Keep a host's errands for an item only when every taker of the item between the host and the last consumer moves
    // there too, and a spawn has a tile for each unit near the chosen source.
    const groups = new Map<string, Pick[]>();
    for (const p of picks) {
        const k = `${p.host.order}:${p.e.id}`;
        (groups.get(k) ?? groups.set(k, []).get(k)!).push(p);
    }
    const out: StackedErrand[] = [];
    for (const group of groups.values()) {
        group.sort((a, b) => a.e.order - b.e.order);
        const hostOrder = group[0]!.host.order, id = group[0]!.e.id;
        const consumers = new Set(group.map(p => p.e.order));
        const kept: Pick[] = [];
        for (const p of group) {
            const between = takers.filter(t => t.id === id && t.order > hostOrder && t.order < p.e.order);
            if (between.some(t => !consumers.has(t.order))) break;
            kept.push(p);
        }
        if (!kept.length) continue;
        const first = kept[0]!;
        const gather = kept.reduce((n, p) => n + p.e.count, 0);
        if (first.e.how === 'spawn' && sources(id, 'spawn', first.source).filter(t => tileGap(t, first.source) <= cluster).length < gather) continue;
        // A host sweep that gathers the item at the same spawns takes the errand's units in its own gather walk.
        const hq = first.host.quest;
        const own = hq?.fromBank && !hq.needs.has(id) ? hq.ground.find(g => g.id === id && g.how === first.e.how) : undefined;
        const ownSource = own ? sources(id, own.how, hq!.start)[0] : undefined;
        const carry = !!ownSource && tileGap(ownSource, first.source) <= cluster
            && (first.e.how !== 'spawn' || sources(id, 'spawn', first.source).filter(t => tileGap(t, first.source) <= cluster).length >= gather + own!.count);
        // plan-row-live.ts runs only the current row's errands, so the account holds `owned` when the host step starts.
        out.push({
            host: first.host.index, before: first.host.step, id, how: first.e.how, gather,
            holdAfter: o.owned(id) + gather, source: first.source, hostTiles: first.tiles, bank: first.bank, bankTiles: first.bankTiles,
            for: kept.map(p => ({ index: p.e.index, quest: p.e.quest, count: p.e.count, ownTiles: p.e.ownTiles })),
            ...(carry ? { carry: true as const } : {}),
        });
    }
    return out.sort((a, b) => a.host - b.host || a.before - b.before || a.id - b.id);
}

// Quest sweep keys whose content folder is not quest_<key> or quest_<key with underscores>.
const QUEST_FOLDER_ALIAS: Readonly<Record<string, string>> = {
    rj: 'quest_romeojuliet', scorpion: 'quest_scorpcatcher', dwarfcannon: 'quest_mcannon', arrav: 'quest_blackarmgang',
    hetty: 'quest_hetty', cook: 'quest_cook', fortress: 'quest_blackknight', merlin: 'quest_arthur',
};
let questTakesByFolder: Map<string, ReadonlySet<number>> | undefined;
/** The content folder of a quest sweep key, or undefined when knowledge/quests.json has none for it. */
export function questFolder(key: string): string | undefined {
    questTakesByFolder ??= new Map((JSON.parse(readFileSync(join(resolve(import.meta.dir, '..', '..'), 'knowledge', 'quests.json'), 'utf8')) as { folder: string | null; takes?: number[] }[])
        .flatMap(q => q.folder ? [[q.folder, new Set(q.takes ?? [])] as const] : []));
    const folders = [...questTakesByFolder.keys()];
    return [QUEST_FOLDER_ALIAS[key], `quest_${key}`].find(f => f && questTakesByFolder!.has(f))
        ?? folders.find(f => f.replace(/_/g, '') === `quest${key}`)
        ?? folders.find(f => f.startsWith(`quest_${key}_`));
}
/** The items that a quest sweep key's quest takes from the pack, or undefined for a key with no folder. */
export function questTakes(key: string): ReadonlySet<number> | undefined {
    const f = questFolder(key);
    return f ? questTakesByFolder!.get(f) : undefined;
}

/**
 * The quest key of a quester step: `aio-quester.ts sweep <key>`, `aio-quester.ts cook-job [<key>]` (Cook's Assistant
 * without one) or `aio-quester.ts <key>` (a quester mode). A prep mode such as `watchtower-prep` has none.
 */
export function questerKey(text: string): string | undefined {
    const m = text.trim().match(/^scripts\/aio-quester\.ts\s+(\S+)(?:\s+(\S+))?/);
    if (!m) return undefined;
    if (m[1] === 'sweep') return m[2];
    if (m[1] === 'cook-job') return m[2] && /^[a-z]+$/.test(m[2]) ? m[2] : 'cook';
    return /^[a-z]+$/.test(m[1]!) ? m[1] : undefined;
}

let shopStock: Map<string, number> | undefined;
/** The largest stock of an item in any shop (knowledge/shops.json, by item debugname), 0 when no shop sells it. */
export function maxShopStock(id: number): number {
    shopStock ??= (JSON.parse(readFileSync(join(resolve(import.meta.dir, '..', '..'), 'knowledge', 'shops.json'), 'utf8')) as { stock: { item: string; count: number }[] }[])
        .flatMap(shop => shop.stock).reduce((m, r) => m.set(r.item, Math.max(m.get(r.item) ?? 0, r.count)), new Map<string, number>());
    const name = catalogItem(id)?.debugname;
    return name ? shopStock.get(name) ?? 0 : 0;
}
/**
 * The shop items of a sweep that no shop stocks in the needed count but the ground has, as ground gathers. Wydin and the
 * Varrock food shop hold 1 redberry each, and a sweep that needs 3 buys 1 and waits for the restock.
 */
export function shortShopGround(shop: readonly { id: number; count: number; for: number; forCount: number }[], start: Tile): QuestSweepGround[] {
    return shop.flatMap(r => {
        if (maxShopStock(r.id) >= r.count) return [];
        const how: How = LOC_SOURCES[r.id] ? 'loc' : PICK_SOURCES[r.id] ? 'pick' : 'spawn';
        return groundSources(r.id, how, start).length ? [{ id: r.id, count: r.count, for: r.for, forCount: r.forCount, how }] : [];
    });
}

const planQuestMemo = new Map<string, Omit<PlanQuest, 'fromBank'> | null>();
/** The plan model of a quest key at these levels, or null when the key has no preset. */
export function planQuest(key: string, level: (skill: string) => number): Omit<PlanQuest, 'fromBank'> | null {
    const memoKey = `${key}|${['Attack', 'Strength', 'Defence', 'Hitpoints', 'Prayer', 'Magic', 'Ranged', 'Cooking'].map(level).join(',')}`;
    if (planQuestMemo.has(memoKey)) return planQuestMemo.get(memoKey)!;
    let out: Omit<PlanQuest, 'fromBank'> | null = null;
    try {
        const preset = presetFor(key);
        const base = needs(preset, false, key);
        base.delete(COINS);
        const n = questSweepNeeds(key, level);
        // A quest with no folder in knowledge/quests.json counts as taking all its items.
        out = { quest: key, start: n.start, needs: base, ground: [...n.ground, ...shortShopGround(n.shop, n.start)], takes: questTakes(key) ?? new Set(base.keys()) };
    } catch { out = null; }
    planQuestMemo.set(memoKey, out);
    return out;
}

/**
 * The plan rows from stage `stageId` on, as errand-stacking input: each quester step's quest (skipped when the account
 * has completed it) with its start as its place, and each `foraging spawn` step that the account's holdings do not skip
 * with the source nearest the place before it. Other steps have no place the pass knows. A quest's own ground sources
 * are no place: the quest goes there only when it lacks the item.
 */
export function planErrandRows(stageId: string, view: {
    skills: Record<string, number>; completeQuests: ReadonlySet<string>; ownedCounts?: ReadonlyMap<number, number>;
} | null): PlanRow[] {
    const stages = planStages();
    const at = stages.findIndex(s => s.id === stageId);
    if (at < 0) return [];
    const level = (skill: string) => levelForXp(view?.skills[skill] ?? 0);
    const rows: PlanRow[] = [];
    let last: Tile | undefined;
    for (const s of stages.slice(at)) {
        const info = planRowInfo(s.id);
        if (!info || !('steps' in info.spec)) continue;
        const steps = info.spec.steps.map((step: RowStep): PlanStep => {
            if ([step.quest, step.skipIfQuest].some(q => q && view?.completeQuests.has(q.toLowerCase()))) return { anchors: [] };
            if (step.skipIfQuestsDone?.length && step.skipIfQuestsDone.every(q => view?.completeQuests.has(q.toLowerCase()))) return { anchors: [] };
            const forage = step.text.match(/foraging spawn (\d+) (\d+)\b/);
            if (forage) {
                const id = Number(forage[1]);
                // plan-row-live.ts stepDecision: the step skips when the account owns skipIfOwnedMin of the ids together.
                const have = (step.skipIfOwnedIds ?? []).reduce((n, k) => n + (view?.ownedCounts?.get(k) ?? 0), 0);
                if (step.skipIfOwnedIds?.length && have >= (step.skipIfOwnedMin ?? 1)) return { anchors: [] };
                const how: How = LOC_SOURCES[id] ? 'loc' : PICK_SOURCES[id] ? 'pick' : 'spawn';
                const src = groundSources(id, how, last ?? { x: 3222, z: 3218, level: 0 })[0];
                if (src) last = src;
                // A step that keeps its item in the pack (HOLD=1) makes no bank stop, so it is no place for an errand that needs one.
                return { anchors: src && !/\bHOLD=1\b/.test(step.text) ? [src] : [], gives: { id, count: Number(forage[2]) } };
            }
            // The Entrana glass row keeps one molten glass (crafting.ts entranaGlassOptions keepMoltenGlass).
            if (/\bcrafting glass\b.*\bENTRANA=1\b/.test(step.text) && !step.text.includes('KEEP_MOLTEN_GLASS=0')
                && step.trains && level(step.trains.skill) < step.trains.level) return { anchors: [], gives: { id: MOLTEN_GLASS, count: 1 } };
            const key = questerKey(step.text);
            const q = key ? planQuest(key, level) : null;
            if (!q) return { anchors: [] };
            last = q.start;
            return { anchors: [q.start], quest: { ...q, fromBank: /^scripts\/aio-quester\.ts\s+sweep\s/.test(step.text.trim()) } };
        });
        rows.push({ index: info.index, row: info.row, steps });
    }
    return rows;
}

/**
 * The errand step that plan-row-live.ts runs before the host step. The account stands where the step before ended, not
 * at the host's place, so NEAR names the planned source: the gather takes the source on the way to the host, and not
 * the source nearest the account. Live HaggisIron plan-33 planned doogle leaves at 3152,3401 (9 tiles from the host
 * place), but from 2617,3299 the gather took the Feldip spawn at 2562,2973: a 183-tick walk and a bank walk to Castle
 * Wars, away from the host.
 */
export function errandStep(e: StackedErrand): RowStep {
    const near = `${e.source.x},${e.source.z},${e.source.level}`;
    return { text: `scripts/aio-skiller.ts foraging spawn ${e.id} ${e.gather} TICKS=${ERRAND_FORAGE_TICKS} NEAR=${near}`, skipIfOwnedIds: [e.id], skipIfOwnedMin: e.holdAfter };
}

/**
 * The host step with its carried errands: QUEST_SWEEP_CARRY=<id>:<count to own> (sweep-plan.ts sweepCarry) added to the
 * step's own carry list, if it has one. Live HaggisIron plan-33 ran the doogle leaves errand before Gertrude's Cat
 * (fluffs) from the Sheep Herder end at 2617,3299 (445 ticks and a relog); the fluffs sweep then walked to the same
 * spawn at 3152,3401 for its own leaves.
 */
export function carryStep(text: string, errands: readonly StackedErrand[]): string {
    if (!errands.length) return text;
    const add = errands.map(e => `${e.id}:${e.holdAfter}`).join(',');
    const m = text.match(/(^|\s)QUEST_SWEEP_CARRY=(\S+)/);
    return m ? text.replace(m[0], `${m[1]}QUEST_SWEEP_CARRY=${m[2]},${add}`) : `${text} QUEST_SWEEP_CARRY=${add}`;
}

/** Set PLAN_ROW_ERRANDS=0 to run the plan rows without stacked errands. */
export const ERRANDS_ENV = 'PLAN_ROW_ERRANDS';
/**
 * The stacked errands that stage `stageId` hosts for this account view (plan index from planRowInfo), empty when
 * ERRANDS_ENV is 0. plan-row-live.ts runs the ones with `before === i` right before its step i.
 */
export function hostErrands(stageId: string, view: Parameters<typeof planErrandRows>[1]): StackedErrand[] {
    if (process.env[ERRANDS_ENV] === '0' || !view) return [];
    const index = planRowInfo(stageId)?.index;
    if (index === undefined) return [];
    return stackErrands(planErrandRows(stageId, view), { owned: id => view.ownedCounts?.get(id) ?? 0 }).filter(e => e.host === index);
}

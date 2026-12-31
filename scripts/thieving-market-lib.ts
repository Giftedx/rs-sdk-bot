// The stalls of the market of East Ardougne for a thief of level 5 to 45, while helpers fight the guards and the knights.
// Rules (skill_thieving stealing.rs2, thieving.rs2 steal_from_stall): a guard within 5 tiles who sees the thief and is in no fight attacks, and
// the owner within 5 tiles who sees the thief refuses. A steal never fails in another way. A stall comes back after 8 ticks (cakes) or 16 ticks (silk).
// The silk stall at 2662,3314 has no owner: the only silk merchant stands at 2656,3301 (m41_51.jm2).
import type { Session } from '../packages/core/src/bot';
import { waitUntil } from '../packages/core/src/ticks';
import { BAKER_EAST_BLOCKERS } from '../packages/workers/src/gather/baker-tuck';
import { geometricStallSight, stallRecipes, tileWatchedNextTick, type StallSight } from '../packages/workers/src/gather/stall-sight';

type Tile = { x: number; z: number };
type Stall = Tile & { id: number; recipe: string; level: number; xp: number; respawn: number };
const SILK = 2560, BAKER = 2561, FUR = 2563, LOOT = [1891, 2309, 1901, 950, 958], SHARK = 385;
export const MARKET_STALLS_EARLY: readonly Stall[] = [
    { x: 2667, z: 3310, id: BAKER, recipe: 'stealing_bakery_stall', level: 5, xp: 400, respawn: 8 },
    { x: 2655, z: 3311, id: BAKER, recipe: 'stealing_bakery_stall', level: 5, xp: 400, respawn: 8 },
    { x: 2662, z: 3314, id: SILK, recipe: 'stealing_silk_stall', level: 20, xp: 600, respawn: 16 },
    { x: 2656, z: 3302, id: SILK, recipe: 'stealing_silk_stall', level: 20, xp: 600, respawn: 16 },
    { x: 2663, z: 3296, id: FUR, recipe: 'stealing_fur_stall', level: 35, xp: 900, respawn: 32 },
];
/** Every stall of the square hides what is behind it, also when it is bare. */
const BLOCKERS = [...BAKER_EAST_BLOCKERS, ...[[2655, 3311], [2662, 3314], [2656, 3302], [2663, 3296], [2667, 3303], [2657, 3314], [2658, 3297]].map(([x, z]) => ({ x: x!, z: z!, width: 2, length: 2 }))];
const sight: StallSight = (x, z, toX, toZ) => geometricStallSight(x, z, toX, toZ, BLOCKERS);
const AREA = { x: 2645, z: 3288, width: 46, length: 38 };
/** From the arrival at a stall to the experience: the click, p_arrivedelay and p_delay. */
const STEAL_TICKS = 3, DEPTH = 5, NEVER = 999;
/** After a hit no stall opens for 10 ticks, and a guard follows for a few tiles only: the thief runs here and comes back. */
const REFUGE = { x: 2686, z: 3306 }, COMBAT_TICKS = 11;
const far = (a: Tile, b: Tile) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));
const inArea = (t: Tile) => t.x >= AREA.x && t.x < AREA.x + AREA.width && t.z >= AREA.z && t.z < AREA.z + AREA.length;

/** The steps from each tile of the market to `goal`. */
export function stepsTo(goal: Tile, walkable: (x: number, z: number) => boolean): Map<number, number> {
    const key = (x: number, z: number) => x * 4096 + z, steps = new Map([[key(goal.x, goal.z), 0]]), queue = [goal];
    for (let i = 0; i < queue.length; i++) {
        const c = queue[i]!, n = steps.get(key(c.x, c.z))! + 1;
        for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]] as const) {
            const t = { x: c.x + dx, z: c.z + dz };
            if (!inArea(t) || steps.has(key(t.x, t.z)) || !walkable(t.x, t.z)) continue;
            if (dx && dz && (!walkable(c.x + dx, c.z) || !walkable(c.x, c.z + dz))) continue;
            steps.set(key(t.x, t.z), n);
            queue.push(t);
        }
    }
    return steps;
}

export interface Stop { stall: number; xp: number; ready: number; from: (t: Tile) => number; tile: Tile; respawn: number }
/** The next stall: the first one of the round of up to `depth` steals that gives the most experience for each tick. */
export function nextStop(at: Tile, now: number, stops: readonly Stop[], depth = DEPTH): Stop | undefined {
    let best: { rate: number; first: Stop } | undefined;
    const ready = new Map(stops.map(s => [s.stall, s.ready]));
    const go = (here: Tile, t: number, xp: number, left: number, first?: Stop) => {
        if (first && (left === 0)) {
            const rate = xp / Math.max(1, t - now);
            if (!best || rate > best.rate) best = { rate, first };
            return;
        }
        for (const s of stops) {
            const walk = s.from(here);
            if (walk >= NEVER) continue;
            const was = ready.get(s.stall)!, end = Math.max(t + Math.ceil(walk / 2), was) + STEAL_TICKS;
            ready.set(s.stall, end + s.respawn);
            go(s.tile, end, xp + s.xp, left - 1, first ?? s);
            ready.set(s.stall, was);
        }
    };
    go(at, now, 0, depth);
    return best?.first;
}

/** The chest with 50 coins in the house by the gem stall: 3,125 experience, more than level 43 to 45 needs. A pick of its door gives 375 more. */
const CHEST_LEVEL = 43, CHEST_DOOR = { id: 2551, x: 2674, z: 3304 }, CHEST_STAIRS = { id: 1738, x: 2673, z: 3300 }, CHEST = { id: 2568, x: 2671, z: 3299 };
const shouldRob = (me: Tile) => far(me, CHEST_DOOR) <= 20;
/** Picks the lock of the door, climbs the stairs and robs the chest. Ends at `goal`. A pick that fails costs one tick. */
export async function robChest(s: Session, goal: number, stopped: () => boolean): Promise<{ ticks: number; clicks: number }> {
    const level = () => s.sdk.getSkill('Thieving')?.baseLevel ?? 1, t0 = s.tick();
    let clicks = 0, last = -99, step = '';
    if (level() >= CHEST_LEVEL) await waitUntil(s, () => {
        if (level() >= goal || stopped()) return true;
        const state = s.sdk.getState() as any, p = state?.player, t = s.tick();
        if (!p) return false;
        const me = { x: p.worldX, z: p.worldZ }, inside = me.x >= 2673 && me.x <= 2675 && me.z >= 3299 && me.z <= 3303;
        const click = (name: string, l: { id: number; x: number; z: number }, op: RegExp, every: number) => {
            const loc = state.nearbyLocs.find((o: any) => o.x === l.x && o.z === l.z && o.optionsWithIndex.some((q: any) => op.test(q.text)));
            const o = loc?.optionsWithIndex.find((q: any) => op.test(q.text));
            if (!o || (step === name && t - last < every)) return;
            step = name; last = t; clicks++;
            void s.direct({ type: 'interactLoc', x: loc.x, z: loc.z, locId: loc.id, optionIndex: o.opIndex, reason: 'SDK' });
        };
        const walk = (x: number, z: number) => { if (step !== 'walk' || t - last >= 4) { step = 'walk'; last = t; void s.direct({ type: 'walkTo', x, z, running: true, reason: 'SDK' }); } };
        if (p.level === 1) click('chest', CHEST, /^search/i, 12);
        else if (inside) click('stairs', CHEST_STAIRS, /^climb-up/i, 5);
        else if (far(me, CHEST_DOOR) > 0) walk(CHEST_DOOR.x, CHEST_DOOR.z);
        else click('door', CHEST_DOOR, /^pick/i, 1);
        return false;
    }, { timeoutTicks: 120 });
    return { ticks: s.tick() - t0, clicks };
}

export interface MarketResult { ticks: number; steals: number; refused: number; hits: number; meals: number; ok: boolean }
/** Steals until `goal`. */
export async function stealMarket(s: Session, goal: number, stopped: () => boolean, trace = false): Promise<MarketResult> {
    const pf = await import('../vendor/rs-sdk/sdk/pathfinding');
    pf.initPathfinding();
    const walkable = (x: number, z: number) => pf.isTileWalkable(0, x, z) && !BLOCKERS.some(b => x >= b.x && x < b.x + b.width && z >= b.z && z < b.z + b.length);
    const recipes = new Map(stallRecipes().map(r => [r.name, r]));
    const sides = MARKET_STALLS_EARLY.map(st => [0, 1].flatMap(i => [{ x: st.x - 1, z: st.z + i }, { x: st.x + 2, z: st.z + i }, { x: st.x + i, z: st.z - 1 }, { x: st.x + i, z: st.z + 2 }])
        .filter(t => walkable(t.x, t.z)).map(t => ({ ...t, steps: stepsTo(t, walkable) })));
    const respawn = MARKET_STALLS_EARLY.map(st => st.respawn), gone = MARKET_STALLS_EARLY.map(() => -NEVER), hidden = MARKET_STALLS_EARLY.map(() => false);
    const res: MarketResult = { ticks: 0, steals: 0, refused: 0, hits: 0, meals: 0, ok: false };
    const t0 = s.tick();
    let sent = -99, sentStall = -1, xp0 = s.sdk.getSkillXp('Thieving') ?? 0, hp0 = 99, ate = -99, walked = '', walkedAt = -99, hitAt = -99, arrived = -99, plan: Stop | undefined;
    let was = { x: 0, z: 0 };
    return await new Promise<MarketResult>(resolve => {
        const off = s.onTick(() => {
            const state = s.sdk.getState() as any, p = state?.player, t = s.tick();
            if (!p) return;
            const level = s.sdk.getSkill('Thieving')?.baseLevel ?? 1, xp = s.sdk.getSkillXp('Thieving') ?? 0, me = { x: p.worldX, z: p.worldZ };
            if (level >= goal || stopped() || goal === 45 && level >= CHEST_LEVEL && t - hitAt >= COMBAT_TICKS && sentStall < 0 && shouldRob(me)) { off(); res.ticks = t - t0; res.ok = level >= goal; resolve(res); return; }
            if (p.hp < hp0 && hp0 < 99) { res.hits++; hitAt = t; sentStall = -1; }
            if (was.x !== me.x || was.z !== me.z) { was = me; arrived = t; }
            hp0 = p.hp;
            if (xp > xp0) {
                xp0 = xp; res.steals++;
                if (sentStall >= 0) gone[sentStall] = t;
                sentStall = -1; sent = -99;
            }
            const shown = MARKET_STALLS_EARLY.map(st => state.nearbyLocs.some((l: any) => l.id === st.id && l.x === st.x && l.z === st.z));
            shown.forEach((on, i) => {
                if (on && hidden[i] && t - gone[i]! >= 2 && t - gone[i]! < respawn[i]!) respawn[i] = t - gone[i]!;
                hidden[i] = !on;
            });
            const choose = (from: Tile, now: number) => {
                const npcs = state.nearbyNpcs;
                const stops: Stop[] = MARKET_STALLS_EARLY.flatMap((st, i) => {
                    if (level < st.level) return [];
                    const recipe = recipes.get(st.recipe)!;
                    const free = sides[i]!.filter(side => !tileWatchedNextTick(side, npcs, recipe, sight));
                    return free.map(side => ({ stall: i, xp: st.xp, respawn: respawn[i]!, tile: side, ready: shown[i] ? now : gone[i]! + respawn[i]!,
                        from: (a: Tile) => side.steps.get(a.x * 4096 + a.z) ?? NEVER }));
                });
                // One tile of each stall: the nearest one.
                const near = MARKET_STALLS_EARLY.flatMap((_, i) => stops.filter(o => o.stall === i).sort((a, b) => a.from(from) - b.from(from)).slice(0, 2));
                return { next: nextStop(from, now, near, near.length > 5 ? 4 : DEPTH), npcs };
            };
            const pack = state.inventory as any[];
            if (p.hp <= Math.max(6, p.maxHp * 0.6) && t - ate >= 3) {
                const meal = pack.find(i => i?.id === SHARK) ?? pack.find(i => LOOT.slice(0, 3).includes(i?.id));
                if (meal) { ate = t; res.meals++; void s.direct({ type: 'useInventoryItem', slot: meal.slot, optionIndex: 1, reason: 'SDK' }); return; }
            }
            if (t - hitAt < COMBAT_TICKS) {
                if (far(me, REFUGE) > 1) void s.direct({ type: 'walkTo', x: REFUGE.x, z: REFUGE.z, running: true, reason: 'SDK' });
                return;
            }
            if (sentStall >= 0) {
                // The step to the next stall is on its way when the delay of the steal ends.
                if (t === Math.max(arrived, sent) + 2 && t > sent + 1) {
                    const at = sentStall, held = gone[at]!, on = shown[at]!;
                    gone[at] = t + 1; shown[at] = false;
                    plan = choose(me, t + 1).next;
                    gone[at] = held; shown[at] = on;
                    if (plan && plan.from(me) > 0) void s.direct({ type: 'walkTo', x: plan.tile.x, z: plan.tile.z, running: true, reason: 'SDK' });
                }
                if (t - Math.max(arrived, sent) < 4) return;
                res.refused++; sentStall = -1;
            }
            const { next, npcs } = choose(me, t);
            if (trace) console.log(`MARKET t=${t - t0} at=${me.x},${me.z} hp=${p.hp} xp=${xp} shown=${shown.map(Number).join('')} respawn=${respawn.join('/')} next=${next ? `${next.stall}@${next.tile.x},${next.tile.z} in ${next.ready - t}` : '-'} fight=${npcs.filter((n: any) => /guard|knight/i.test(n.name) && far(n, me) <= 7).map((n: any) => `${n.name[0]}${n.x},${n.z}${n.inCombat ? '!' : ''}`).join(' ')}`);
            if (!next) return;
            const st = MARKET_STALLS_EARLY[next.stall]!, dist = next.from(me);
            const sure = dist === 0 || (dist <= 2 && sides[next.stall]!.every(o => (o.steps.get(me.x * 4096 + me.z) ?? NEVER) > dist || (o.x === next.tile.x && o.z === next.tile.z)));
            if (shown[next.stall] && sure) {
                const loc = state.nearbyLocs.find((l: any) => l.id === st.id && l.x === st.x && l.z === st.z), op = loc.optionsWithIndex.find((o: any) => /^steal/i.test(o.text));
                if (!op) return;
                const loot = pack.length >= 25 ? pack.find(i => LOOT.includes(i?.id)) : undefined;
                if (loot) void s.direct({ type: 'dropItem', slot: loot.slot, reason: 'SDK' });
                sent = t; sentStall = next.stall; walked = '';
                void s.direct({ type: 'interactLoc', x: st.x, z: st.z, locId: st.id, optionIndex: op.opIndex, reason: 'SDK' });
                return;
            }
            const goalKey = `${next.tile.x},${next.tile.z}`;
            if (dist > 0 && (walked !== goalKey || t - walkedAt >= 4)) {
                walked = goalKey; walkedAt = t;
                void s.direct({ type: 'walkTo', x: next.tile.x, z: next.tile.z, running: true, reason: 'SDK' });
            }
        });
    });
}

/** Helpers who fight the guards and the knights of the market: one in a fight does not watch the stalls, and a dead one comes back after 50 to 100 ticks. */
export class MarketWatch {
    kills = 0;
    private offs: (() => void)[] = [];
    private taken = new Map<Session, number>();
    constructor(private helpers: readonly Session[]) {}
    start(): void {
        for (const s of this.helpers) {
            let sent = -99;
            this.offs.push(s.onTick(() => {
                const state = s.sdk.getState() as any, p = state?.player, t = s.tick();
                if (!p) return;
                const me = { x: p.worldX, z: p.worldZ };
                const foes = state.nearbyNpcs.filter((n: any) => /^(guard|knight of ardougne)$/i.test(n.name) && inArea(n));
                const mine = foes.find((n: any) => n.index === this.taken.get(s) && (n.healthPercent ?? 100) !== 0);
                if (mine && t - sent < (mine.inCombat ? 12 : 6)) return;
                if (!mine && this.taken.has(s)) this.kills++;
                const others = new Set([...this.taken].filter(([h]) => h !== s).map(([, i]) => i));
                const weight = (n: any) => Math.min(...MARKET_STALLS_EARLY.map(st => far(n, st))) * 2 + far(n, me);
                const foe = mine ?? foes.filter((n: any) => !others.has(n.index) && !n.inCombat && (n.healthPercent ?? 100) !== 0).sort((a: any, b: any) => weight(a) - weight(b))[0];
                const op = foe?.optionsWithIndex.find((o: any) => /^attack$/i.test(o.text));
                if (!foe || !op) { this.taken.delete(s); return; }
                this.taken.set(s, foe.index); sent = t;
                void s.direct({ type: 'interactNpc', npcIndex: foe.index, optionIndex: op.opIndex, reason: 'SDK' });
            }));
        }
    }
    stop(): void { for (const off of this.offs.splice(0)) off(); }
}

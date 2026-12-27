// Fletching 10 for a strict solo account at the normal trees beside the Draynor bank, where the willow row (planner row
// wc-3t-draynor) ends. The Tourist Trap needs the level. A normal log is 15 arrow shafts and 187.5 Fletching XP (cut_logs.rs2
// at the server's 25x), so six logs reach level 10 (980 XP, packages/core/src/xp-curve.ts). The willow row leaves a knife and
// one log, so five trees are enough.
// The shafts are cut on the walks: an item use ends the click on a tree and leaves the walk (engine Player.ts
// clearPendingAction). A knife cut 2 ticks before the first swing makes that swing roll at once (gather/knife-reset.ts).
// The planner row fletch-10-unlock takes its trees at Lumbridge, and The Tourist Trap then walks back to the Draynor bank for
// its kit. An account with no knife or axe ends this step with "ok":false, and that row does the job.
// Bench: extra:fletch-10-row-fold beside extra:fletch-10-row-owned (the row of the plan with the wool owned) and
// extra:fletch-10-row-live, and extra:fletch-10-row-fold-resume after a stop. Both plan orders play the row from Taverley,
// after Druidic Ritual: extra:druid-to-trap-folded beside extra:druid-to-trap-live.
// Usage: bun scripts/route/fletch-unlock.ts <account> [level=10]   Env: CAP (default 400 ticks).
import { withdrawManyFast } from '../../packages/core/src/bank-fast';
import { ensureBankOpen } from '../../packages/core/src/bank-trip';
import { openBot, settle } from '../../packages/core/src/bot';
import { depositPack } from '../../packages/core/src/deposit';
import type { Session } from '../../packages/core/src/inprocess';
import { countById } from '../../packages/core/src/inventory-count';
import { componentId } from '../../packages/core/src/logout';
import { waitTicks } from '../../packages/core/src/ticks';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import { shaftLogsNeeded } from '../../packages/workers/src/bank-artisan/fletching';
import { KNIFE, NORMAL_LOGS, knifeCut } from '../../packages/workers/src/gather/knife-reset';
import { treeEdgeDistance } from '../../packages/workers/src/gather/woodcutting';
import { AXES, DRAYNOR_BANK, TREE_STAND, hasAxe } from './fm-unlock';
import { walk } from './smith-unlock';

type Tile = { x: number; z: number };
/** A tree can stand behind a wall: from a `hidden` tile the way leads over the corner and then `rest` tiles. */
type Tree = Tile & { wall?: { corner: Tile; rest: number; hidden: (p: Tile) => boolean } };
/** The normal trees (2x2, maps/m48_50.jm2) from the willows to the east side of the bank. Their west sides lie outside the reach
 *  of the jail guard at 3109,3237. The bank hides the third from the willows, and a fence hides the fifth from the fourth. */
export const BANK_TREES: readonly Tree[] = [
    { x: 3083, z: 3242 }, { x: 3086, z: 3243 },
    { x: 3099, z: 3242, wall: { corner: { x: 3098, z: 3239 }, rest: 3, hidden: p => p.x < 3098 && p.z < 3247 } }, { x: 3099, z: 3247 },
    { x: 3101, z: 3252, wall: { corner: { x: 3097, z: 3251 }, rest: 4, hidden: p => p.z < 3252 } }, { x: 3106, z: 3256 }, { x: 3109, z: 3256 }];
const BANK_STAND: Tile = { x: 3092, z: 3245 };
/** The bot sees locations this far (headless-slim.ts scanNearbyLocs). A tree farther away counts as standing. */
const VIEW = 15;
/** A swing rolls 2 ticks after the knife, and the player must stand beside the tree one tick before: 2 ticks of running. */
export const SWING_REACH = 4;
const SHAFTS = 52;
/** Slots for three logs over the held one and for the shafts. */
const ROOM = 4;

const cheb = (a: Tile, b: Tile) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));

/** Tiles of running to a side of the tree, 0 when the player can swing. */
export const tilesTo = (p: Tile, t: Tree): number => t.wall?.hidden(p) ? cheb(p, t.wall.corner) + t.wall.rest : treeEdgeDistance(p.x, p.z, t);

/** The first tree of the shortest way over `count` of these trees to `end`. */
export function nextTree(from: Tile, trees: readonly Tree[], count: number, end: Tile = BANK_STAND): Tree | undefined {
    const way = (at: Tile, left: readonly Tree[], n: number): number =>
        n < 1 || !left.length ? cheb(at, end) : Math.min(...left.map(t => cheb(at, t) + way(t, left.filter(o => o !== t), n - 1)));
    let best: Tree | undefined, cost = Infinity;
    for (const t of trees) {
        const c = cheb(from, t) + way(t, trees.filter(o => o !== t), count - 1);
        if (c < cost) { cost = c; best = t; }
    }
    return best;
}

/** The button for the next cut on the walk to a tree `tiles` away, with `spare` logs over the one that the knife keeps.
 *  A first cut takes 3 ticks. Make 5 starts the next one as it lands, which then takes 2 (cut_logs.rs2 %action_delay).
 *  A cut may cost one tick of the walk, because it saves two after the last tree. */
export function cutOnWalk(tiles: number, spare: number, chained: boolean): 'make1_a' | 'make5_a' | undefined {
    const left = tiles - (chained ? 4 : 6);
    if (spare < 1 || left < SWING_REACH - 2) return undefined;
    return spare > 1 && left >= SWING_REACH + 2 ? 'make5_a' : 'make1_a';
}

/** Takes the knife, the best axe and banked logs at the Draynor bank, only when the pack lacks one or has no room. */
async function kit(s: Session, logs: number): Promise<string | undefined> {
    const held = (id: number) => countById(s.sdk.getInventory(), id);
    const room = () => 28 - s.sdk.getInventory().length;
    if (held(KNIFE) && hasAxe(s) && room() >= ROOM) return undefined;
    const seen = s.bankView?.();
    if (seen && !held(KNIFE) && !countById(seen, KNIFE)) return 'no knife';
    await walk(s, DRAYNOR_BANK, 'Draynor bank');
    if (!(await ensureBankOpen(s as any, { targetBank: DRAYNOR_BANK, boundsRadius: 4, requireObservation: true })).ok) return 'bank closed';
    if (room() < ROOM) await depositPack(s, i => [KNIFE, NORMAL_LOGS, SHAFTS, ...AXES].includes(i.id));
    const rows = s.sdk.getState()?.bank?.items ?? [], axe = hasAxe(s) ? 0 : [...AXES].reverse().find(id => countById(rows, id) > 0) ?? 0;
    const take = [{ id: KNIFE, amount: 1 - held(KNIFE) }, { id: axe, amount: Math.min(1, axe) }, { id: NORMAL_LOGS, amount: Math.min(logs - held(NORMAL_LOGS), room() - 3) }]
        .map(i => ({ ...i, amount: Math.min(i.amount, countById(rows, i.id)) })).filter(i => i.amount > 0);
    if (take.length) await withdrawManyFast(s, take);
    await s.bot.closeBank();
    return held(KNIFE) && hasAxe(s) ? undefined : 'no knife or axe';
}

export async function fletchUnlock(s: Session, level = 10, cap = 400) {
    const start = s.tick();
    let trees = 0, cuts = 0;
    const logs = () => countById(s.sdk.getInventory(), NORMAL_LOGS);
    const need = () => shaftLogsNeeded(s.sdk.getSkillXp('Fletching') ?? 0, xpForLevel(level));
    const result = (why?: string) => ({ ok: need() === 0, fletching: s.sdk.getSkill('Fletching')?.baseLevel ?? 0, trees, cuts, ticks: s.tick() - start, ...(why ? { why } : {}) });
    if (need() === 0) return result();
    const why = await kit(s, need());
    if (why) return result(why);
    const at = (): Tile => { const p = s.sdk.getState()!.player!; return { x: p.worldX, z: p.worldZ }; };
    if (!BANK_TREES.some(t => cheb(at(), t) <= VIEW)) await walk(s, TREE_STAND, 'Draynor trees');
    const chopClick = (t: Tile) => {
        const loc = (s.sdk.getState()?.nearbyLocs ?? []).find(l => l.x === t.x && l.z === t.z && /^tree$/i.test(l.name));
        const optionIndex = loc?.optionsWithIndex.find(o => /chop/i.test(o.text))?.opIndex;
        return loc && optionIndex !== undefined ? { type: 'interactLoc' as const, x: loc.x, z: loc.z, locId: loc.id, optionIndex, reason: 'SDK' } : undefined;
    };
    const stands = (t: Tile) => cheb(at(), t) > VIEW || !!chopClick(t);
    const knife = async (button: 'make1_a' | 'make5_a') => {
        for (const a of knifeCut(s.sdk.getInventory(), componentId(`skill_multi3:${button}`)) ?? []) await s.direct({ ...a, reason: 'SDK' });
    };
    /** The change of the held logs. A cut and a swing show on the third tick after their click. */
    const change = async () => {
        const before = logs(), sent = s.tick();
        while (logs() === before && s.tick() - sent < 3) await waitTicks(s, 1);
        return logs() - before;
    };
    let goal: Tile | undefined, last: Tile | undefined, chained = false, dry = 0;
    while (need() > 0 && s.tick() - start < cap) {
        const here = at(), n = logs(), still = !!last && cheb(here, last) === 0;
        last = here;
        const enough = n >= need(), tree = enough ? undefined : nextTree(here, BANK_TREES.filter(stands), need() - n);
        if (!enough && !tree) {
            if (++dry > 60) return result('no tree grew back in 60 ticks');
            await waitTicks(s, 1);
            continue;
        }
        // A ground click on a tree behind the fence ends on the wrong side of the fence, so the walk goes to the corner.
        const to = tree?.wall?.hidden(here) ? tree.wall.corner : tree ?? BANK_STAND;
        const tiles = tree ? tilesTo(here, tree) : 0, click = tree && tiles <= SWING_REACH ? chopClick(tree) : undefined;
        if (click) {
            await knife('make1_a');
            await s.direct(click);
            if (await change() > 0) trees++;
            goal = undefined;
            chained = false;
            continue;
        }
        if ((still || goal !== to) && cheb(here, to) > 0) await s.sdk.sendWalk(to.x, to.z);
        goal = to;
        const button: ReturnType<typeof cutOnWalk> = enough ? (n > 1 ? 'make5_a' : 'make1_a') : cutOnWalk(tiles, n - 1, chained);
        chained = false;
        if (!button) { await waitTicks(s, 1); continue; }
        await knife(button);
        if (await change() < 0) { cuts++; chained = button === 'make5_a'; }
    }
    return result(need() > 0 ? 'cap' : undefined);
}

if (import.meta.main) {
    const [account, level = '10'] = process.argv.slice(2);
    if (!account) { console.log('RESULT fail usage: bun scripts/route/fletch-unlock.ts <account> [level]'); process.exit(2); }
    const s = await openBot(account);
    try {
        const r = await fletchUnlock(s, Number(level), Number(process.env.CAP ?? 400));
        const ok = await settle([s], true, `fletch-unlock ${JSON.stringify(r)}`);
        console.log(`RESULT ${ok ? 'ok' : 'fail'} fletch-unlock ${JSON.stringify(r)}`);
        if (!ok) process.exitCode = 1;
    } catch (err) {
        await settle([s], false, String(err));
        console.error(`RESULT fail fletch-unlock ${String(err)}`);
        process.exitCode = 1;
    }
}

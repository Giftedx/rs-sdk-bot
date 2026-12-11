// Cakes for a strict account's quest fight (planner row dragon-slayer setup). No shop counts for a strict account and
// Elvarg's breath gets past the anti-dragon shield (elvarg.rs2 elvarg_max_hit: 10 with the shield): hosted run
// 47518800157 lost seeds 7 and 8 at Elvarg with no food ("WARN retreat: hp 24 of 99, no food"). The account steals at
// the Ardougne baker's stalls (Thieving 5; cake 13 in 20, bread 5, chocolate slice 2; stealing.rs2) until the pack
// holds N cakes. Uses stallSight + stallWatched line-of-sight across both baker's stalls and drops bread/slices
// immediately during stall respawn instead of ending rounds.
// Usage: bun scripts/route/stall-cakes.ts <account> [cakes=6]   Env: CAP (default 1200 ticks).
import { openBot, settle } from '../../packages/core/src/bot';
import type { Session } from '../../packages/core/src/inprocess';
import { waitTicks } from '../../packages/core/src/ticks';
import { sessionWalker, walkPath, type PathDeps } from '../../packages/core/src/walk';
import { stallRecipes, type StallRecipe, type StallSight } from '../../packages/workers/src/gather';
import { STALL_SPOT } from '../trooper-food';
import { walk } from './smith-unlock';
import { countWhere } from '../../packages/core/src/inventory-count';

export const CAKE = 1891;
const CAKES = [1891, 1893, 1895];
const STALL_EXTRAS = new Set([2309, 1901]);
const ALL_STALL_FOOD = [1891, 1893, 1895, 2309, 1901];
const cakes = (s: Session) => countWhere(s.sdk.getInventory(), i => CAKES.includes(i.id));
const stallFoods = (s: Session) => countWhere(s.sdk.getInventory(), i => ALL_STALL_FOOD.includes(i.id));
const cheb = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));

export type BakerStallLoc = {
    id: number;
    name: string;
    x: number;
    z: number;
    options?: readonly string[];
    optionsWithIndex?: readonly { text: string; opIndex: number }[];
};
export type BakerNpc = { id: number; name: string; x: number; z: number; inCombat: boolean };

/** Line-of-sight across nearby 2x2 market stalls that block guard and Baker sight. */
export function stallBlockerSight(locs: readonly BakerStallLoc[]): StallSight {
    const blockers = locs.filter(l => /stall/i.test(l.name));
    return (x, z, toX, toZ) => {
        if (!blockers.length) return true;
        const dx = toX - x;
        const dz = toZ - z;
        const steps = Math.max(Math.abs(dx), Math.abs(dz)) * 4;
        for (let i = 1; i < steps; i++) {
            const px = Math.floor(x + 0.5 + (dx * i) / steps);
            const pz = Math.floor(z + 0.5 + (dz * i) / steps);
            if ((px === x && pz === z) || (px === toX && pz === toZ)) continue;
            if (blockers.some(b => px >= b.x && px < b.x + 2 && pz >= b.z && pz < b.z + 2)) return false;
        }
        return true;
    };
}

/** True if any guard or owner sees `tile` now or after taking one 1-tile step toward `tile`. */
export function tileWatchedNextTick(
    tile: { x: number; z: number },
    npcs: readonly BakerNpc[],
    recipe: StallRecipe,
    sight: StallSight,
    level = 0,
): boolean {
    for (const n of npcs) {
        const isGuard = (/^guard$/i.test(n.name) || recipe.guards.includes(n.id)) && !n.inCombat;
        const isOwner = recipe.owners.includes(n.id);
        if (!isGuard && !isOwner) continue;
        if (cheb(n, tile) > 6) continue;
        if (cheb(n, tile) <= 5 && sight(n.x, n.z, tile.x, tile.z, level)) return true;
        // Guard/owner can step 1 tile toward `tile` during the 1-tick interactLoc transit.
        const sx = n.x + Math.sign(tile.x - n.x);
        const sz = n.z + Math.sign(tile.z - n.z);
        if (cheb({ x: sx, z: sz }, tile) <= 5 && sight(sx, sz, tile.x, tile.z, level)) return true;
    }
    return false;
}

/** Pick the nearest baker's stall side tile outside Baker and guard line-of-sight. */
export function pickBakerStallTile(
    locs: readonly BakerStallLoc[],
    npcs: readonly BakerNpc[],
    here: { x: number; z: number },
    isBad: (t: { x: number; z: number }) => boolean,
    recipe: StallRecipe,
    sight: StallSight,
    level = 0,
): { tile: { x: number; z: number }; loc: BakerStallLoc } | undefined {
    const blocked = new Set<string>();
    for (const l of locs) {
        if (/stall/i.test(l.name)) {
            for (const dx of [0, 1]) for (const dz of [0, 1]) blocked.add(`${l.x + dx},${l.z + dz}`);
        }
    }
    const guards = npcs.filter(n => (/^guard$/i.test(n.name) || recipe.guards.includes(n.id)) && !n.inCombat);
    const owners = npcs.filter(n => recipe.owners.includes(n.id));
    const opts: { tile: { x: number; z: number }; loc: BakerStallLoc; score: number }[] = [];
    for (const loc of locs) {
        if (!/^baker'?s stall$/i.test(loc.name)) continue;
        const hasSteal = [...(loc.options ?? []), ...(loc.optionsWithIndex ?? []).map(o => o.text)].some(o => /steal/i.test(o));
        if (!hasSteal) continue;
        const sides = [
            [-1, 0], [-1, 1], [2, 0], [2, 1],
            [0, -1], [1, -1], [0, 2], [1, 2],
        ].map(([dx, dz]) => ({ x: loc.x + dx!, z: loc.z + dz! }));
        for (const tile of sides) {
            if (blocked.has(`${tile.x},${tile.z}`) || isBad(tile)) continue;
            if (tileWatchedNextTick(tile, npcs, recipe, sight, level)) continue;
            const nearGuard = guards.some(g => cheb(g, tile) <= 5) ? 4 : 0;
            const nearOwner = owners.some(b => cheb(b, tile) <= 5) ? 2 : 0;
            opts.push({ tile, loc, score: cheb(tile, here) + nearGuard + nearOwner });
        }
    }
    return opts.sort((a, b) => a.score - b.score)[0];
}

async function dropOneExtra(s: Session): Promise<boolean> {
    const extra = s.sdk.getInventory().find(i => STALL_EXTRAS.has(i.id));
    if (!extra) return false;
    await s.direct({ type: 'dropItem', slot: extra.slot, reason: 'SDK' });
    return true;
}

export async function stallCakes(s: Session, want = 6, cap = 1200) {
    const start = s.tick();
    const deadline = start + cap;
    if (cakes(s) >= want) return { cakes: cakes(s), stolen: 0, refused: 0, ticks: 0 };
    const recipe = stallRecipes().find(r => r.name === 'stealing_bakery_stall');
    if (!recipe) throw Error('stealing_bakery_stall recipe missing');
    const sightFor = stallBlockerSight;
    const hereNow = () => {
        const p = s.sdk.getState()?.player;
        return p ? { x: p.worldX, z: p.worldZ, level: p.level ?? 0 } : undefined;
    };
    const p0 = hereNow();
    if (!p0 || p0.level !== 0 || cheb(p0, STALL_SPOT) > 12) {
        await walk(s, { ...STALL_SPOT, level: 0 }, "baker's stalls");
    }

    const badUntil = new Map<string, number>();
    let walkerPromise: Promise<PathDeps> | null = null;
    let stolen = 0, refused = 0;
    const floor = Math.ceil((s.sdk.getSkill('Hitpoints')?.baseLevel ?? 10) / 2);
    while (cakes(s) < want && s.tick() < deadline) {
        const st = s.sdk.getState();
        if (st?.dialog?.isOpen) await s.bot.dismissBlockingUI();
        const me = st?.player;
        if (!st || !me) { await waitTicks(s, 1); continue; }
        if ((s.sdk.getSkill('Hitpoints')?.level ?? 0) <= floor) {
            const extra = s.sdk.getInventory().find(i => STALL_EXTRAS.has(i.id));
            if (extra) {
                await s.direct({ type: 'useInventoryItem', slot: extra.slot, optionIndex: 1, reason: 'SDK' });
                await waitTicks(s, 1);
                continue;
            }
            break;
        }
        const here = { x: me.worldX, z: me.worldZ };
        const now = s.tick();
        const locs = st.nearbyLocs as readonly BakerStallLoc[];
        const npcs = st.nearbyNpcs as readonly BakerNpc[];
        const sight = sightFor(locs);
        const choice = pickBakerStallTile(
            locs,
            npcs,
            here,
            t => (badUntil.get(`${t.x},${t.z}`) ?? 0) > now,
            recipe,
            sight,
            me.level ?? 0,
        );
        if (!choice) {
            await dropOneExtra(s);
            await waitTicks(s, 1);
            continue;
        }
        if (cheb(choice.tile, here) > 0) {
            if (typeof s.direct === 'function' && typeof s.onTick === 'function' && Boolean(s.client)) {
                const walker = await (walkerPromise ??= sessionWalker(s, { noFareFloat: true }));
                await walkPath(walker, [{ x: choice.tile.x, z: choice.tile.z, tol: 0 }], {
                    stop: () => s.tick() >= deadline,
                });
            } else {
                await s.bot.walkTo(choice.tile.x, choice.tile.z, 0, { timeout: 8000 });
            }
            const p = hereNow();
            if (!p || p.x !== choice.tile.x || p.z !== choice.tile.z) {
                badUntil.set(`${choice.tile.x},${choice.tile.z}`, s.tick() + 200);
                continue;
            }
            // Re-check guard and owner line-of-sight on arrival before clicking the stall.
            const stArr = s.sdk.getState();
            const arrNpcs = (stArr?.nearbyNpcs ?? []) as readonly BakerNpc[];
            const arrSight = stArr ? sightFor(stArr.nearbyLocs as readonly BakerStallLoc[]) : sight;
            if (!stArr || tileWatchedNextTick(p, arrNpcs, recipe, arrSight, p.level)) {
                continue;
            }
        }
        if (s.sdk.getInventory().length >= 28) {
            if (!(await dropOneExtra(s))) break;
            await waitTicks(s, 1);
            continue;
        }
        const option = choice.loc.optionsWithIndex?.find(op => /steal/i.test(op.text))?.opIndex ?? 2;
        const before = stallFoods(s);
        await s.direct({ type: 'interactLoc', x: choice.loc.x, z: choice.loc.z, locId: choice.loc.id, optionIndex: option, reason: 'SDK' } as never);
        let got = false;
        for (let i = 0; i < 3 && !got; i++) {
            await waitTicks(s, 1);
            got = stallFoods(s) > before;
        }
        if (got) {
            stolen++;
            if (cakes(s) < want) await dropOneExtra(s);
        } else {
            refused++;
            badUntil.set(`${choice.tile.x},${choice.tile.z}`, s.tick() + 4);
        }
    }
    while (s.tick() < deadline && (await dropOneExtra(s))) {
        await waitTicks(s, 1);
    }
    if (cakes(s) < want) throw Error(`${cakes(s)} cakes of ${want} (stolen ${stolen}, refused ${refused})`);
    return { cakes: cakes(s), stolen, refused, ticks: s.tick() - start };
}

if (import.meta.main) {
    const [name, count = '6'] = process.argv.slice(2);
    if (!name) {
        console.error('RESULT fail stall-cakes usage: stall-cakes <account> [cakes]');
        process.exit(1);
    }
    const s = await openBot(name);
    try {
        const receipt = await stallCakes(s, Number(count), Number(process.env.CAP ?? 1200));
        const ok = await settle([s], true, `stall-cakes ${JSON.stringify(receipt)}`);
        console.log(`RESULT ${ok ? 'ok' : 'fail'} stall-cakes ${JSON.stringify(receipt)}`);
        if (!ok) process.exitCode = 1;
    } catch (err) {
        await settle([s], false, String(err));
        console.error(`RESULT fail stall-cakes ${String(err)}`);
        process.exitCode = 1;
    }
}

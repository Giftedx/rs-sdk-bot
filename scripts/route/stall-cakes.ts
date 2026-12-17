// Dragon Slayer takes full cakes from the NPC baker. The timed runner settles between
// restocks. Standalone stall training still uses guarded theft and discards other foods.
// Usage: bun scripts/route/stall-cakes.ts <account> [cakes=6]   Env: CAP (default 1200 ticks).
import { getWorld, openBot, settle } from '../../packages/core/src/bot';
import { ensureBankOpen, withdrawBatchFast } from '../../packages/core/src/bank-trip';
import { buyFromShops } from '../../packages/workers/src/quest/sweep-travel';
import type { Session } from '../../packages/core/src/inprocess';
import { waitTicks } from '../../packages/core/src/ticks';
import { sessionWalker, walkPath, type PathDeps } from '../../packages/core/src/walk';
import { stallRecipes, type StallRecipe, type StallSight } from '../../packages/workers/src/gather';
import { tileWatchedNextTick, type BakerNpc } from '../../packages/workers/src/gather/thieving';
import { STALL_SPOT } from '../trooper-food';
import { walk } from './smith-unlock';
import { countById, countWhere } from '../../packages/core/src/inventory-count';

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
export { tileWatchedNextTick, type BakerNpc };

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

export function cakeOrder(inv: readonly {id:number;count:number}[], want: number) {
    const count = Math.max(0, want - countById(inv, CAKE));
    // Allow twice the base price for stock changes. Remaining coins stay on the account.
    return { count, withdraw: Math.max(0, count * 100 - countById(inv, 995)) };
}

async function questCakes(s: Session, want: number) {
    const start = s.tick();
    const order = () => cakeOrder(s.sdk.getInventory(), want);
    const { count, withdraw } = order();
    if (withdraw) {
        const bank = {x:2618,z:3332,level:0};
        await walk(s, bank, 'Ardougne north bank');
        if (!(await ensureBankOpen(s, {targetBank:bank,boundsRadius:4})).ok) throw Error('cake bank unavailable');
        const coins = s.sdk.getState()?.bank?.items.find(i => i.id === 995);
        if (!coins || coins.count < withdraw ||
            !(await withdrawBatchFast(s, [{ id: 995, amount: withdraw }], undefined, { requireObservation: true })).ok ||
            order().withdraw > 0) throw Error('cake funds unobserved');
        await s.bot.closeBank();
    }
    if (count) {
        if (s.sdk.getInventory().length + count > 28) throw Error('insufficient pack space for quest cakes');
        const baker = { npcId: 571, npc: 'Baker', tile: { x: 2654, z: 3311, level: 0 } };
        const error = await buyFromShops(s, await getWorld(), [{ id: CAKE, name: 'Cake', count, ...baker }]);
        if (error) throw Error(error);
        if (order().count) throw Error('quest cake purchase unobserved');
    }
    return { cakes: countById(s.sdk.getInventory(), CAKE), bought: count, ticks: s.tick() - start };
}

// The Ardougne bakery holds 3 cakes and restocks 1 each 800 ticks (ardougne_east.inv [bakery] stock2=cake,3,800). Live
// HaggisIron found it at 0 for Dragon Slayer's 15 and waited offline 2400 ticks (plan-22 stall-cakes 15): a buy of more
// than the shelf holds takes a login each restock. Such an order steals first, then buys what the theft left short.
export const BAKERY_CAKE_STOCK = 3;
export const cakeSource = (want: number): 'buy' | 'steal' => (want <= BAKERY_CAKE_STOCK ? 'buy' : 'steal');

export async function stallCakes(s: Session, want = 6, cap = 1200) {
    if (process.env.IRONMAN_LIVE_STAGE === '1') {
        if (cakeSource(want - cakes(s)) === 'buy') return questCakes(s, want);
        try {
            return await stealCakes(s, want, cap);
        } catch (e) {
            console.log(`STALL_CAKES_THEFT_SHORT ${JSON.stringify({ want, cakes: cakes(s), error: String(e) })}`);
            return questCakes(s, want);
        }
    }
    return stealCakes(s, want, cap);
}

async function stealCakes(s: Session, want: number, cap: number) {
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
    const alreadyAtStall = (s.sdk.getState()?.nearbyLocs ?? []).some(l => /^baker'?s stall$/i.test(l.name) && p0 && cheb(p0, l) <= 3);
    if (!p0 || p0.level !== 0 || (!alreadyAtStall && cheb(p0, STALL_SPOT) > 12)) {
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

// Cakes for a quest fight (Dragon Slayer's DRAGON_CAKES) and stall training. An account with Thieving 5 steals them at
// the east baker's stall from the tucked tile (stealAtBakerTuck): the Baker's shop holds 3 cakes and restocks 1 each
// 800 ticks (ardougne_east.inv [bakery] stock2=cake,3,800), and live HaggisIron found it at 0 for 15 and waited offline
// 2400 ticks. An account below Thieving 5 buys them. A steal locks the Baker's shop for 1,500 logged-in ticks, so no
// buy follows a steal. A guard who keeps the stall shut costs a relog with a wait and not the wait in game. At the cap the step ends
// with the cakes that it has.
// With `hurt` it steals only what the account lacks for the next fight (hurtCakes), and nothing for a healthy one.
// Usage: bun scripts/route/stall-cakes.ts <account> [cakes=6] [hurt]   Env: CAP (default 1200 ticks), BANK_PACK=1 (bank the pack first, for more cakes than it has slots).
import { borrowedFrom, getWorld, isRelogEnded, openBot, relogSession, settle } from '../../packages/core/src/bot';
import { depositPack } from '../../packages/core/src/deposit';
import { ensureBankOpen, withdrawBatchFast } from '../../packages/core/src/bank-trip';
import { leaveCombat } from '../../packages/core/src/combat-end';
import { eatBeforeWalk } from '../../packages/core/src/walk';
import { buyFromShops } from '../../packages/workers/src/quest/sweep-travel';
import type { Session } from '../../packages/core/src/inprocess';
import { stealAtBakerTuck } from '../../packages/workers/src/gather/baker-tuck';
import { walk } from './smith-unlock';
import { countById, countWhere } from '../../packages/core/src/inventory-count';
import { ANTIPOISON_IDS, foodTotalHeal, sessionPoisoned } from '../../packages/core/src/sustain';
import { ENTRY_HP, mealHp } from '../../packages/workers/src/quest/entry-check';
import { RELOG_PENALTY_TICKS } from '../../packages/core/src/relog-cost';
import { offlineClock } from '../../packages/core/src/wait-offline';

export const CAKE = 1891;
export const CAKES = [1891, 1893, 1895];
/** The stall gives bread too, and Merlin's Crystal takes one: KEEP_BREAD=1 keeps the first. */
const BREAD = 2309;
const wantsBread = (s: Session) => process.env.KEEP_BREAD === '1' && countById(s.sdk.getInventory(), BREAD) === 0;
const STALL_THIEVING = 5;
/** A trout. A quest takes no smaller food into a fight. */
const REAL_MEAL_HP = 7;
type StallDeps = { steal: typeof stealAtBakerTuck; leave: typeof leaveCombat; eat: typeof eatBeforeWalk; buy: typeof questCakes; relog: (s: Session) => Promise<Session> };
const BANK = { x: 2618, z: 3332, level: 0 };
const cakes = (s: Session) => countWhere(s.sdk.getInventory(), i => CAKES.includes(i.id));

const CAKE_HP = 12, SMALL_LACK_HP = 20, SPIDER_POISON_HP = 45;
/** The cakes that lift the account to three quarters of its Hitpoints, above the poison that no dose ends. A small lack is no
 *  reason for the walk: Horror from the Deep passed from 60 to 69 of 99 with no poison in five whole routes. */
export function hurtCakes(o: { hp: number; maxHp: number; poisoned: boolean; rows: readonly { id: number; count: number }[] }): number {
    const bare = o.poisoned && !ANTIPOISON_IDS.some(id => countById(o.rows, id) > 0);
    const lack = Math.ceil(o.maxHp * ENTRY_HP) + (bare ? SPIDER_POISON_HP : 0) - o.hp - mealHp(o.rows);
    return lack <= SMALL_LACK_HP ? 0 : Math.ceil(lack / CAKE_HP);
}

export const cakeSource = (thieving: number): 'buy' | 'steal' => (thieving >= STALL_THIEVING ? 'steal' : 'buy');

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
        await walk(s, BANK, 'Ardougne north bank');
        if (!(await ensureBankOpen(s, {targetBank:BANK,boundsRadius:4})).ok) throw Error('cake bank unavailable');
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

/** Banks everything but the cakes when the pack has no slot for each cake that is short. */
export async function bankForCakes(s: Session, want: number): Promise<boolean> {
    const short = Math.max(0, want - cakes(s));
    if (s.sdk.getInventory().length + short <= 28) return false;
    await walk(s, BANK, 'Ardougne north bank');
    if (!(await ensureBankOpen(s, { targetBank: BANK, boundsRadius: 4 })).ok) throw Error('cake bank unavailable');
    await depositPack(s, i => CAKES.includes(i.id));
    await s.bot.closeBank();
    if (s.sdk.getInventory().length + short > 28) throw Error('insufficient pack space for quest cakes');
    return true;
}

/**
 * A relog costs the 6-tick penalty and the login, and a guard or the Baker often stands there again after it. A cake
 * cost 42 ticks with 10 here, 32 with 30, and 44 without a relog (three to six hosted rows each: 52687911322, 52689398897,
 * 52689816224, 52688992188). Only a long stand is worth it.
 */
const GUARD_TICKS = 30;
/** World ticks that the guards get to walk on. They cost no board, because the account is logged out. */
const GUARD_WAIT_TICKS = 40;
/** Logs out for `ticks` world ticks and gives the new session. The old one when the server refused the logout or the bench has no clock. */
export async function relogAfter(s: Session, ticks: number): Promise<Session> {
    const clock = offlineClock({ live: process.env.SIM_LOCKSTEP !== '1', tick: () => s.tick() });
    if (!clock) return s;
    const bank = s.bankView?.() ?? null;
    let next: Session;
    try {
        next = await relogSession(s, { beforeLogin: () => clock.wait(Math.max(0, ticks - clock.elapsed())) });
    } catch (error) {
        if (isRelogEnded(borrowedFrom(s) ?? s)) throw error;
        console.log(`RELOG_WAIT refused ${String(error).slice(0, 160)}`);
        return s;
    }
    const view = next.bankView;
    if (bank) next.bankView = () => view?.() ?? bank;
    return next;
}

/** The cakes that are still to come when the other meals of the account count too. */
export function cakesBeside(want: number, rows: readonly { id: number; count: number }[]): number {
    const other = rows.reduce((n, r) => n + (CAKES.includes(r.id) || (foodTotalHeal(r.id) ?? 0) < REAL_MEAL_HP ? 0 : foodTotalHeal(r.id)! * r.count), 0);
    return Math.max(0, want - Math.floor(other / CAKE_HP));
}

/** Steals until the pack holds `want` cakes. At the cap it ends with what it has: `short` names the rest, and the step after it decides by its own need. */
export async function stallCakes(first: Session, want = 6, cap = 1200, deps: Partial<StallDeps> = {}) {
    let s = first;
    const { steal, leave, eat, buy, relog } = { steal: stealAtBakerTuck, leave: leaveCombat, eat: eatBeforeWalk, buy: questCakes, relog: (t: Session) => relogAfter(t, GUARD_WAIT_TICKS), ...deps };
    if (cakes(s) >= want) return { cakes: cakes(s), stolen: 0, refused: 0, ticks: 0 };
    const thieving = s.sdk.getSkill('Thieving')?.baseLevel ?? 1;
    if (cakeSource(thieving) === 'buy') {
        if (process.env.IRONMAN_LIVE_STAGE === '1') return questCakes(s, want);
        throw Error(`Thieving ${thieving} is below ${STALL_THIEVING} for the baker's stall`);
    }
    const floor = Math.ceil((s.sdk.getSkill('Hitpoints')?.baseLevel ?? 10) / 2);
    const hp = () => s.sdk.getSkill('Hitpoints')?.level ?? 0;
    // Under a quarter of the Hitpoints with no cake the thief stops at once. Bought cakes lift him over that line first.
    if (hp() <= floor / 2 && !cakes(s)) {
        await buy(s, Math.ceil((Math.floor(floor / 2) + 1 - hp()) / CAKE_HP));
        await eat(s, floor);
    }
    // The ticks of the sessions before a relog go to `past`, with the penalty of each relog.
    let past = 0, start = s.tick(), stolen = 0, refused = 0, fights = 0, relogs = 0, refusedRelog = false;
    const spent = () => past + s.tick() - start;
    for (;;) {
        const r = await steal(s, {
            done: () => cakes(s) >= want && !wantsBread(s),
            deadline: s.tick() + cap - spent(),
            ...(refusedRelog ? {} : { maxWatched: GUARD_TICKS }),
            keep: id => CAKES.includes(id) || (id === BREAD && wantsBread(s)),
            // The knight farm in front of this step can end at half the Hitpoints. The thief eats what he steals, so only
            // an empty pack at a quarter stops him.
            hpLow: () => hp() <= floor && (cakes(s) > 0 || hp() <= floor / 2),
            // One cake can leave him under half. With the pack empty again he steals the next one above a quarter.
            eat: async () => (await eat(s, floor)) || (!cakes(s) && hp() > floor / 2),
            walkTo: t => walk(s, t, "baker's stall tucked tile"),
        });
        stolen += r.stolen;
        refused += r.refused;
        if (cakes(s) >= want) break;
        if (spent() >= cap || r.why === 'deadline') break;
        if (r.why === 'guard') {
            const next = await relog(s);
            refusedRelog = next === s;
            // The logout of the old session takes ticks too.
            if (!refusedRelog) { past = spent() + RELOG_PENALTY_TICKS; start = 0; relogs++; }
            s = next;
            continue;
        }
        if (r.why !== 'combat') throw Error(`${cakes(s)} cakes of ${want} (stolen ${stolen}, refused ${refused}, ${r.why})`);
        // A guard saw the thief. The stall refuses him for 10 ticks after a hit, so he leaves the guard behind and comes back.
        fights++;
        await leave(s, { walkTicks: 60, quietTicks: 25, moves: 2 });
    }
    const short = Math.max(0, want - cakes(s));
    return { cakes: cakes(s), stolen, refused, ticks: spent(), ...(fights ? { fights } : {}), ...(relogs ? { relogs } : {}), ...(short ? { short } : {}) };
}


if (import.meta.main) {
    const [name, count = '6', mode] = process.argv.slice(2);
    if (!name) {
        console.error('RESULT fail stall-cakes usage: stall-cakes <account> [cakes] [hurt]');
        process.exit(1);
    }
    const s = await openBot(name);
    try {
        const hp = s.sdk.getSkill('Hitpoints'), poisoned = sessionPoisoned(s.sdk, s.tick());
        let want = mode === 'hurt' ? Math.min(Number(count), hurtCakes({ hp: hp?.level ?? 10, maxHp: hp?.baseLevel ?? 10, poisoned, rows: [...s.sdk.getInventory(), ...(s.bankView?.() ?? [])] })) : Number(count);
        if (process.env.BANK_PACK === '1') {
            await bankForCakes(s, want);
            // hurtCakes counts the other meals already.
            if (mode !== 'hurt') want = cakesBeside(want, [...s.sdk.getInventory(), ...(s.bankView?.() ?? [])]);
        }
        const receipt = { ...(await stallCakes(s, want, Number(process.env.CAP ?? 1200))), ...(mode === 'hurt' ? { hp: hp?.level, poisoned } : {}) };
        const ok = await settle([s], true, `stall-cakes ${JSON.stringify(receipt)}`);
        console.log(`RESULT ${ok ? 'ok' : 'fail'} stall-cakes ${JSON.stringify(receipt)}`);
        if (!ok) process.exitCode = 1;
    } catch (err) {
        await settle([s], false, String(err));
        console.error(`RESULT fail stall-cakes ${String(err)}`);
        process.exitCode = 1;
    }
}

// One weapon poison (187) for the dragon dagger of the Slayer row: a kwuarm that the account already owns, a vial of water
// (an empty vial fills at the fountain beside Falador west bank) and one blue dragon scale from Taverley Dungeon. The Slayer
// worker puts the owned poison on its dagger (slayer-training.ts poisonDragonDagger). The step is only a gain: when a part
// is missing or a leg fails, it says so and the row goes on with the plain dagger.
// Usage: bun scripts/route/weapon-poison.ts <account> [CAP=1200]
import { ensureBankOpen, withdrawBatchFast } from '../../packages/core/src/bank-trip';
import { mealIds } from '../../packages/core/src/meals';
import { foodTotalHeal } from '../../packages/core/src/sustain';
import { openBot, settle } from '../../packages/core/src/bot';
import { depositPack } from '../../packages/core/src/deposit';
import type { Session } from '../../packages/core/src/inprocess';
import { countById } from '../../packages/core/src/inventory-count';
import { waitUntil } from '../../packages/core/src/ticks';
import { runGenericCombatSession } from '../../packages/workers/src/combat/melee-gather';
import { FALADOR_WEST_BANK, walk } from './smith-unlock';

const POISON = 187, KWUARM = 263, DIRTY_KWUARM = 213, UNFINISHED = 105, SCALE = 243, DUST = 241, PESTLE = 233;
const VIAL = 229, WATER_VIAL = 227, SHIELD = 1540, DUSTY_KEY = 1590;
const POISONED_DAGGERS = [1231, 5698];
const FOUNTAIN = { x: 2949, z: 3381 };

export type Stock = (id: number) => number;
export type PoisonPlan = { skip: string } | { take: { id: number; amount: number }[]; scale: boolean };

/** What the step takes from the bank, or why it has no work. `owned` counts the bank and the pack. */
export function poisonPlan(owned: Stock, herblore: number): PoisonPlan {
    if (owned(POISON) > 0 || POISONED_DAGGERS.some(id => owned(id) > 0)) return { skip: 'poison owned' };
    if (herblore < 60) return { skip: 'Herblore 60' };
    const take: number[] = [];
    if (owned(UNFINISHED) > 0) take.push(UNFINISHED);
    else {
        const herb = [KWUARM, DIRTY_KWUARM].find(id => owned(id) > 0), vial = [WATER_VIAL, VIAL].find(id => owned(id) > 0);
        if (!herb) return { skip: 'no kwuarm' };
        if (!vial) return { skip: 'no vial' };
        take.push(herb, vial);
    }
    if (owned(DUST) > 0) return { take: [...take, DUST].map(id => ({ id, amount: 1 })), scale: false };
    if (owned(PESTLE) < 1) return { skip: 'no pestle and mortar' };
    if (owned(SCALE) > 0) return { take: [...take, PESTLE, SCALE].map(id => ({ id, amount: 1 })), scale: false };
    if (owned(SHIELD) < 1 || owned(DUSTY_KEY) < 1) return { skip: 'no shield or dusty key' };
    const food = [...mealIds()].reverse().find(id => owned(id) >= 5 && foodTotalHeal(id)! >= 7);
    if (food === undefined) return { skip: 'no food' };
    return { take: [...[...take, PESTLE, SHIELD, DUSTY_KEY].map(id => ({ id, amount: 1 })), { id: food, amount: 5 }], scale: true };
}

const held = (s: Session, id: number) => countById(s.sdk.getInventory(), id);
const worn = (s: Session, id: number) => s.sdk.getEquipment().some(i => i.id === id);

async function useOn(s: Session, a: number, b: number, made: number) {
    const from = s.sdk.getInventory().find(i => i.id === a)?.slot, to = s.sdk.getInventory().find(i => i.id === b)?.slot;
    if (from === undefined || to === undefined) throw Error(`no ${a} or ${b} in the pack`);
    await s.sdk.sendUseItemOnItem(from, to);
    if (!await waitUntil(s, () => held(s, made) > 0, { timeoutTicks: 8 })) throw Error(`${a} on ${b} made no ${made}`);
}

/** The herb, vial, grind and brew steps with everything but the scale in the pack. */
async function brew(s: Session) {
    if (!held(s, UNFINISHED)) {
        const dirty = s.sdk.getInventory().find(i => i.id === DIRTY_KWUARM);
        if (dirty) {
            await s.direct!({ type: 'useInventoryItem', slot: dirty.slot, optionIndex: 1, reason: 'identify kwuarm' });
            if (!await waitUntil(s, () => held(s, KWUARM) > 0, { timeoutTicks: 6 })) throw Error('kwuarm not identified');
        }
        if (!held(s, WATER_VIAL)) {
            await walk(s, { x: FOUNTAIN.x, z: FOUNTAIN.z - 2, level: 0 }, 'Falador fountain');
            const loc = s.sdk.getState()?.nearbyLocs.find(l => Math.max(Math.abs(l.x - FOUNTAIN.x), Math.abs(l.z - FOUNTAIN.z)) <= 1 && /fountain/i.test(l.name));
            const slot = s.sdk.getInventory().find(i => i.id === VIAL)?.slot;
            if (!loc || slot === undefined) throw Error(`fountain ${!!loc} vial ${slot !== undefined}`);
            await s.sdk.sendUseItemOnLoc(slot, loc.x, loc.z, loc.id);
            if (!await waitUntil(s, () => held(s, WATER_VIAL) > 0, { timeoutTicks: 12 })) throw Error('the vial did not fill');
        }
        await useOn(s, KWUARM, WATER_VIAL, UNFINISHED);
    }
    if (!held(s, DUST)) await useOn(s, PESTLE, SCALE, DUST);
    await useOn(s, DUST, UNFINISHED, POISON);
}

export async function makeWeaponPoison(s: Session, cap: number) {
    const start = s.tick();
    const bankOpen = async () => {
        await walk(s, FALADOR_WEST_BANK, 'Falador west bank');
        const r = await ensureBankOpen(s as never, { targetBank: FALADOR_WEST_BANK, boundsRadius: 4, requireObservation: true });
        if (!r.ok) throw Error('Falador west bank did not open');
    };
    const receipt = (x: object) => ({ ...x, ticks: s.tick() - start });
    const plan = (bank: Stock) => poisonPlan(id => bank(id) + held(s, id) + (worn(s, id) ? 1 : 0), s.sdk.getSkill('Herblore')?.baseLevel ?? 1);
    // The bank as last seen answers most skips with no walk.
    const seen = s.bankView?.();
    if (seen?.length) {
        const first = plan(id => countById(seen, id));
        if ('skip' in first) return receipt({ made: 0, skip: first.skip });
    }
    await bankOpen();
    const now = plan(id => countById(s.sdk.getState()?.bank?.items ?? [], id));
    if ('skip' in now) { await s.bot.closeBank(); return receipt({ made: 0, skip: now.skip }); }
    await depositPack(s);
    const got = await withdrawBatchFast(s as never, now.take.filter(t => !worn(s, t.id)), (pred, ticks) => waitUntil(s, pred, { timeoutTicks: ticks }), { timeoutTicks: 10 });
    await s.bot.closeBank();
    if (!got.ok) throw Error(`withdraw short on ${got.missing}`);
    if (now.scale) {
        const shield = s.sdk.getInventory().find(i => i.id === SHIELD);
        if (shield && !(await s.bot.equipItem(shield)).success) throw Error('the shield was not worn');
        const r = await runGenericCombatSession(s as never, { target: 'taverley_scales', cap, maximum: 1, includeGlobalLoot: false });
        console.log(`WEAPON_POISON_SCALE ${JSON.stringify({ held: held(s, SCALE), detail: String(r.detail).slice(0, 160) })}`);
        // The gather can bank its loot, and the parts with it.
        if (!held(s, SCALE) || !held(s, PESTLE)) {
            await bankOpen();
            const again = now.take.filter(t => ![SHIELD, DUSTY_KEY, ...mealIds()].includes(t.id)).concat({ id: SCALE, amount: 1 }).filter(t => !held(s, t.id));
            const more = await withdrawBatchFast(s as never, again, (pred, ticks) => waitUntil(s, pred, { timeoutTicks: ticks }), { timeoutTicks: 10 });
            await s.bot.closeBank();
            if (!more.ok) throw Error(`no ${more.missing} after the scale trip`);
        }
    }
    await brew(s);
    await bankOpen();
    await depositPack(s);
    await s.bot.closeBank();
    return receipt({ made: 1 });
}

if (import.meta.main) {
    const [name, ...args] = process.argv.slice(2);
    if (!name) { console.error('RESULT fail weapon-poison usage: weapon-poison <account> [CAP=1200]'); process.exit(1); }
    const cap = Number(args.find(a => a.startsWith('CAP='))?.slice(4) ?? 1200);
    const s = await openBot(name);
    let receipt: object;
    // A session that is still in game goes on with the plain dagger. One that ended is a failure of the session.
    try { receipt = await makeWeaponPoison(s, cap); }
    catch (error) { receipt = { made: 0, skip: `failed: ${String(error).slice(0, 160)}` }; }
    const ok = await settle([s], true, `weapon-poison ${JSON.stringify(receipt)}`);
    console.log(`RESULT ${ok ? 'ok' : 'fail'} weapon-poison ${JSON.stringify(receipt)}`);
    if (!ok) process.exitCode = 1;
}

// The empty vial of the Digsite Quest from Entrana: two spawns lie on the tables of the herb shop (passing-stops.ts
// ENTRANA_VIALS), and Frincos beside them sells 50. The dig-site row starts at the Draynor bank, about 45 tiles from the
// monks of Port Sarim. Other players keep the vial shelf of Jatix empty on most opens, and Jiminua is a boat farther.
// The monks refuse weapons and armour, so the trip banks the pack and the worn gear first.
// It ends well with no trip when the account owns a vial or a vial of water, or stands far from the dock, and also when
// the island gave none: the quest sweep then finds its own source.
// Usage: bun scripts/route/entrana-vial.ts <account>   Practice: extra:dig-from-draynor-entrana against
// extra:dig-from-draynor-sweep and extra:dig-from-draynor-sweep-jatix, extra:dig-from-draynor-owned and extra:dig-from-draynor-full
import { accountOf, getWorld } from '../../packages/core/src/bot';
import { disembark, sail } from '../../packages/core/src/boat';
import { onEntrana } from '../../packages/core/src/danger';
import { goTo } from '../../packages/core/src/walk';
import { depositAllExcept, openBankChecked, unequipAll, withdrawIdsChecked, type QuestPrepHandle } from '../../packages/workers/src/quest/prep-utils';
import { entranaVialStop, owned } from '../../packages/workers/src/quest/passing-stops';
import { openQuest } from '../generated/quest-lib';

const VIAL = 229, VIAL_OF_WATER = 227, COINS = 995, SHOP_COINS = 30;
const PORT = { x: 3046, z: 3236, level: 0 }, ISLAND = { x: 2830, z: 3335, level: 0 };
const PORT_DECK = { x: 3048, z: 3231 }, ISLAND_DECK = { x: 2834, z: 3331 };
const MONK = /^monk of entrana$/i;
/** From farther away the trip costs more than the way to the other sellers. */
export const PORT_REACH = 100;

export type VialTrip = 'skip' | 'trip' | 'leave';
/** What the account has to do from where it stands. On the island or its deck it always has to leave by the boat. */
export function vialTrip(at: { x: number; z: number; level: number }, vials: number): VialTrip {
    const ashore = { ...at, level: 0 }, deck = at.level === 1 && Math.max(Math.abs(at.x - ISLAND_DECK.x), Math.abs(at.z - ISLAND_DECK.z)) <= 10;
    if (deck || onEntrana(ashore)) return 'leave';
    return vials > 0 || at.level !== 0 || Math.max(Math.abs(at.x - PORT.x), Math.abs(at.z - PORT.z)) > PORT_REACH ? 'skip' : 'trip';
}

if (import.meta.main) {
    const name = process.argv[2];
    if (!name) { console.error('RESULT fail usage: entrana-vial.ts <account>'); process.exit(2); }
    const q = await openQuest({ cap: Number(process.env.CAP ?? 1_500), eatAt: 0, name });
    const handle: QuestPrepHandle = {
        ...q,
        near: (x, z, tol = 2) => q.near(x, z, tol),
        opLoc: (loc, op = 1) => q.opLoc(loc, op),
        waitTicks: (ticks = 1) => q.waitTicks(ticks),
        waitUntil: (pred, ticks = 10) => q.waitUntil(pred, ticks),
    };
    const vials = () => owned(q, VIAL) + owned(q, VIAL_OF_WATER);
    const walk = async (to: typeof PORT) => {
        const r = await goTo(q.s, await getWorld(), to, accountOf(q.s), { legTimeoutTicks: 200 });
        if (!r.ok) throw Error(`no walk to ${to.x},${to.z}`);
    };
    const boat = async (from: typeof PORT, deck: { x: number; z: number }, yes: RegExp) => {
        await walk(from);
        const r = await sail(q.s, { npc: MONK, choices: [yes], deck, converseTicks: 80 });
        if (!r.ok) throw Error(`boat ${r.detail}`);
        const off = await disembark(q.s);
        if (!off.ok) throw Error(`gangplank ${off.detail}`);
    };
    try {
        const start = q.T(), me = q.pos()!;
        const trip = vialTrip({ x: me.worldX, z: me.worldZ, level: me.level }, vials());
        if (trip === 'skip') await q.end(true, `entrana-vial skipped vials=${vials()} at=${me.worldX},${me.worldZ}`);
        else {
            if (trip === 'trip') {
                await unequipAll(handle);
                await openBankChecked(handle, 'entrana vial');
                await depositAllExcept(handle, new Set());
            }
            // The bank list can show a vial that the last status did not.
            if (trip === 'trip' && vials() > 0) {
                await q.s.bot.closeBank();
                await q.end(true, `entrana-vial skipped vials=${vials()} in the bank`);
            } else {
                if (trip === 'trip') {
                    await withdrawIdsChecked(handle, [{ id: COINS, amount: Math.min(SHOP_COINS, owned(q, COINS)) }]);
                    await q.s.bot.closeBank();
                    await boat(PORT, ISLAND_DECK, /^yes, okay/i);
                } else if (me.level === 1) await disembark(q.s);
                if (!q.cnt(VIAL)) await entranaVialStop(q);
                if (!q.cnt(VIAL) && (await q.s.bot.openShop(/^frincos$/i)).success) {
                    await q.waitUntil(() => (q.st()?.shop?.shopItems?.length ?? 0) > 0, 6);
                    await q.s.bot.buyFromShop(/^vial$/i, 1);
                    await q.waitUntil(() => q.cnt(VIAL) > 0, 6);
                    await q.s.bot.closeShop();
                }
                await boat(ISLAND, PORT_DECK, /^yes, i'm ready/i);
                console.log(`ENTRANA_VIAL ${JSON.stringify({ vials: q.cnt(VIAL), ticks: q.T() - start })}`);
                await q.end(true, `entrana-vial vials=${q.cnt(VIAL)} ticks=${q.T() - start}`);
            }
        }
    } catch (e) { await q.fail(`entrana-vial ${String(e).slice(0, 200)}`); }
}

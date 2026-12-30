// The empty vial of the Digsite Quest from Entrana: two spawns lie on the tables of the herb shop (passing-stops.ts
// ENTRANA_VIALS), and Frincos beside them sells 50. The dig-site row starts at the Draynor bank, about 45 tiles from the
// monks of Port Sarim. Other players keep the vial shelf of Jatix empty on most opens, and Jiminua is a boat farther.
// The monks refuse weapons and armour, so the trip banks the pack and the worn gear first.
// It ends well with no trip when the account owns a vial or a vial of water, stands far from the dock or cannot board, and
// also when the island gave none: the quest sweep then finds its own source.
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

export type VialTrip = 'skip' | 'trip' | 'leave' | 'ashore';
const onDeck = (at: { x: number; z: number; level: number }, deck: { x: number; z: number }) =>
    at.level === 1 && Math.max(Math.abs(at.x - deck.x), Math.abs(at.z - deck.z)) <= 10;
/** What the account has to do from where it stands. On the island or its deck it always has to leave by the boat, and on
 *  the deck at Port Sarim it has to cross the gangplank. */
export function vialTrip(at: { x: number; z: number; level: number }, vials: number): VialTrip {
    if (onDeck(at, ISLAND_DECK) || onEntrana(at)) return 'leave';
    if (onDeck(at, PORT_DECK)) return 'ashore';
    return vials > 0 || at.level !== 0 || Math.max(Math.abs(at.x - PORT.x), Math.abs(at.z - PORT.z)) > PORT_REACH ? 'skip' : 'trip';
}

/** What the trip does in the game. Each action throws when it did not work. */
export interface VialActions {
    /** What the account has to do from where it stands now (vialTrip). */
    place(): VialTrip;
    vials(): number;
    /** Banks the pack and the worn gear, and takes the coins of the shop. */
    kit(): Promise<void>;
    out(): Promise<void>;
    /** Takes the vial from the tables or buys it. */
    take(): Promise<void>;
    back(): Promise<void>;
    log(why: string): void;
}
/** The tries of the boat home. A stop on the island would hold the row, because the walker has no way off it. */
export const BACK_TRIES = 4;
/**
 * The trip. Until the account has left the mainland no problem fails it: the quest sweep has its own sources of a vial.
 * It throws only when the account cannot leave the island.
 */
export async function runVialTrip(a: VialActions): Promise<string> {
    if (a.place() === 'skip') return `skipped vials=${a.vials()}`;
    if (a.place() === 'trip') {
        try {
            await a.kit();
            // The bank can hold a vial that the last status did not show.
            if (a.vials() > 0) return `skipped vials=${a.vials()} in the bank`;
            await a.out();
        } catch (e) { a.log(`way out: ${String(e).slice(0, 160)}`); }
        if (a.place() !== 'leave') return `no trip vials=${a.vials()}`;
    }
    if (a.place() === 'leave' && a.vials() === 0) await a.take().catch(e => a.log(`vial: ${String(e).slice(0, 160)}`));
    for (let tries = 1; a.place() === 'leave' || a.place() === 'ashore'; tries++) {
        try { await a.back(); }
        catch (e) {
            a.log(`way back, try ${tries}: ${String(e).slice(0, 160)}`);
            if (tries >= BACK_TRIES) throw e;
        }
    }
    return `vials=${a.vials()}`;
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
    const at = () => { const p = q.pos()!; return { x: p.worldX, z: p.worldZ, level: p.level }; };
    const vials = () => owned(q, VIAL) + owned(q, VIAL_OF_WATER);
    const walk = async (to: typeof PORT) => {
        const r = await goTo(q.s, await getWorld(), to, accountOf(q.s), { legTimeoutTicks: 200 });
        if (!r.ok) throw Error(`no walk to ${to.x},${to.z}`);
    };
    const ashore = async () => {
        const off = await disembark(q.s);
        if (!off.ok) throw Error(`gangplank ${off.detail}`);
    };
    const boat = async (from: typeof PORT, deck: { x: number; z: number }, yes: RegExp) => {
        await walk(from);
        const r = await sail(q.s, { npc: MONK, choices: [yes], deck, converseTicks: 80 });
        if (!r.ok) throw Error(`boat ${r.detail}`);
        await ashore();
    };
    const start = q.T();
    try {
        const end = await runVialTrip({
            place: () => vialTrip(at(), vials()),
            vials,
            kit: async () => {
                // The pack goes first: a worn item comes off only into a free slot.
                await openBankChecked(handle, 'entrana vial');
                if (vials() > 0) return void await q.s.bot.closeBank();
                await depositAllExcept(handle, new Set());
                await unequipAll(handle);
                await depositAllExcept(handle, new Set());
                const worn = (q.st()?.equipment ?? []).map((e: { id?: number }) => e?.id).filter(Boolean);
                await withdrawIdsChecked(handle, [{ id: COINS, amount: Math.min(SHOP_COINS, owned(q, COINS)) }]);
                await q.s.bot.closeBank();
                if (worn.length) throw Error(`still worn: ${worn.join(',')}`);
            },
            out: () => boat(PORT, ISLAND_DECK, /^yes, okay/i),
            take: async () => {
                if (at().level === 1) await ashore();
                await entranaVialStop(q);
                if (q.cnt(VIAL) || !(await q.s.bot.openShop(/^frincos$/i)).success) return;
                await q.waitUntil(() => (q.st()?.shop?.shopItems?.length ?? 0) > 0, 6);
                await q.s.bot.buyFromShop(/^vial$/i, 1);
                await q.waitUntil(() => q.cnt(VIAL) > 0, 6);
                await q.s.bot.closeShop();
            },
            back: async () => {
                if (at().level === 1) await ashore();
                if (onEntrana(at())) await boat(ISLAND, PORT_DECK, /^yes, i'm ready/i);
            },
            log: why => console.log(`ENTRANA_VIAL_MISS ${JSON.stringify({ why, at: at(), ticks: q.T() - start })}`),
        });
        console.log(`ENTRANA_VIAL ${JSON.stringify({ vials: vials(), ticks: q.T() - start })}`);
        await q.end(true, `entrana-vial ${end} ticks=${q.T() - start}`);
    } catch (e) { await q.fail(`entrana-vial ${String(e).slice(0, 200)}`); }
}

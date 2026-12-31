// Law and elemental runes from Tutab's shop on Ape Atoll (mm_magic_shop: 1,000 of each, laws at 40 coins), for an account
// that has finished Monkey Madness. It is the source left when Lundail and the Magic Guild store are empty: the shop opens
// only for a player with that quest's greegree and M'speak amulet. scripts/generated/quest-mm.ts holds the way there.
// Usage: bun scripts/route/tutab-runes.ts <account> LAWS=<bank count> [RUNES_HELD=<rune id>:<bank count>,...] [KEEP_COINS=<count>]
//   Runes that Tutab does not sell are left out. SCIMITAR=1 also buys a dragon scimitar from Daga beside him.
//   LOOK=1 buys nothing: it opens both shops, which prints and records their shelves (SHOP_SEEN), and goes home.
//   Practice: extra:tutab-runes, extra:atoll-look, extra:atoll-scimitar, extra:atoll-scimitar-hurt, extra:atoll-scimitar-last, extra:atoll-scimitar-empty and
//   extra:atoll-scimitar-online. SCIMITAR_WAITS=<count> lowers the 30 logged-out waits at an empty shelf.
import { chainTick, latestSession } from '../../packages/core/src/bot';
import { countById } from '../../packages/core/src/inventory-count';
import { questFlags } from '../../packages/core/src/quest-status';
import { bankCounts, depositAllExcept, openBankChecked, withdrawIdsChecked, type QuestPrepHandle } from '../../packages/workers/src/quest/prep-utils';
import { DRAGON_SCIMITAR, DRAGON_SCIMITAR_COINS, mmBankFoods, mmPlace, SCIMITAR_LOWEST_PRICE, tutabCoins, TUTAB_RUNES } from '../../packages/workers/src/quest/mm-helpers';
import { guildRunesOrder, guildRunesShort, type GuildRunesOrder } from '../../packages/workers/src/market/spare-alch';
import { openQuest } from '../generated/quest-lib';
import { runQuestMM } from '../generated/quest-mm';

const COINS = 995, LAW = 563, AIR = 556, AMULET = 4021, GREEGREE = 4031, TRIP_MEALS = 3;
/** The Camelot Teleport that ends the trip. */
const HOME_RUNES: Readonly<Record<number, number>> = { [LAW]: 1, [AIR]: 5 };

/** The runes to buy, laws first: the bank holds the order's counts after the teleport home. Empty when no law is short. */
export function tutabOrder(own: (id: number) => number, o: Pick<GuildRunesOrder, 'laws' | 'held'>): { id: number; count: number }[] {
    if (own(LAW) >= o.laws) return [];
    return guildRunesShort(id => own(id) - (HOME_RUNES[id] ?? 0), o).filter(l => l.id in TUTAB_RUNES).map(l => ({ id: l.id, count: l.short }));
}

/** The scimitar for an account that owns none and has the coins of a full shelf that it may spend. */
export const scimitarOrder = (own: (id: number) => number, coins: number): { id: number; count: number }[] =>
    own(DRAGON_SCIMITAR) > 0 || coins < DRAGON_SCIMITAR_COINS ? [] : [{ id: DRAGON_SCIMITAR, count: 1 }];

/** Why a look at the shelves cannot start, by what the account shows at its login, or null when it can. */
export function lookRefusal(questDone: boolean, owns: (id: number) => boolean): string | null {
    if (!questDone) return 'Monkey Madness is not complete';
    const missing = [[GREEGREE, 'Monkey greegree'], [AMULET, "M'speak amulet"]] as const;
    const names = missing.filter(([id]) => !owns(id)).map(([id, name]) => `${name} (${id})`);
    return names.length ? `the account holds no ${names.join(' and no ')} in the pack, the bank or worn` : null;
}

/** One trip's order. The way passes Tutab first, so his runes are left out when they could take the coins of the scimitar. */
export function tripOrder(own: (id: number) => number, coins: number, o: Pick<GuildRunesOrder, 'laws' | 'held'>, scimitar: readonly { id: number; count: number }[]): { id: number; count: number }[] {
    const runes = tutabOrder(own, o), cost = runes.reduce((sum, l) => sum + tutabCoins(l.id, l.count), 0);
    return scimitar.length && coins < DRAGON_SCIMITAR_COINS + cost ? [...scimitar] : [...scimitar, ...runes];
}

/** The order of a new process that starts on the atoll, where no bank is: the scimitar when the pack can pay for it. Null: the start is elsewhere. */
export function atollResume(at: { x: number; z: number; level: number }, pack: (id: number) => number, scimitar: boolean): { id: number; count: number }[] | null {
    if (!['village', 'landing', 'cell', 'temple'].includes(mmPlace(at))) return null;
    return scimitar && pack(DRAGON_SCIMITAR) < 1 && pack(COINS) >= SCIMITAR_LOWEST_PRICE ? [{ id: DRAGON_SCIMITAR, count: 1 }] : [];
}

if (import.meta.main) {
    const name = process.argv[2];
    if (!name) { console.error('RESULT fail usage: tutab-runes.ts <account> LAWS=<bank count> [RUNES_HELD=...]'); process.exit(2); }
    const order = guildRunesOrder(process.env);
    const look = process.env.LOOK === '1', cap = Number(process.env.CAP ?? 2_500);
    let q = await openQuest({ cap, eatAt: 50, name });
    const handleOf = (): QuestPrepHandle => ({
        ...q,
        near: (x, z, tol = 2) => q.near(x, z, tol),
        opLoc: (loc, op = 1) => q.opLoc(loc, op),
        waitTicks: (ticks = 1) => q.waitTicks(ticks),
        waitUntil: (pred, ticks = 10) => q.waitUntil(pred, ticks),
    });
    let handle = handleOf();
    try {
        const first = q.s, start = first.tick(), done = questFlags(q.s.client)?.some(f => f.name === 'Monkey Madness' && f.state === 'complete');
        if (!done) await q.end(!look, look ? `atoll look refused: ${lookRefusal(false, () => true)}` : 'tutab-runes skipped: Monkey Madness is not complete');
        else {
            const shopTrip = async (lines: readonly { id: number; count: number }[], before: number): Promise<void> => {
                await runQuestMM({ session: q.s, keepAlive: true, shop: [...lines] });
                // A wait for the scimitar's restock replaces the session.
                const session = latestSession(first);
                if (session !== first) { await q.dispose().catch(() => undefined); q = await openQuest({ session, ownsSession: true, cap, eatAt: 50 }); handle = handleOf(); }
                await openBankChecked(handle, 'tutab runes');
                await depositAllExcept(handle, new Set());
                const laws = countById(q.st()?.bank?.items ?? [], LAW), blade = countById(q.st()?.bank?.items ?? [], DRAGON_SCIMITAR);
                await q.s.bot.closeBank();
                console.log(`TUTAB_LAWS ${JSON.stringify({ want: order.laws, laws, before, scimitar: blade, ticks: chainTick(first) - start })}`);
                await q.end(true, `tutab-runes laws=${laws} scimitar=${blade}`);
            };
            const at = q.pos(), held = (id: number) => countById(q.st()?.inventory ?? [], id);
            const armed = (q.st()?.equipment ?? []).some((e: { id?: number }) => e?.id === DRAGON_SCIMITAR);
            const resume = at && !look ? atollResume({ x: at.worldX, z: at.worldZ, level: at.level }, held, process.env.SCIMITAR === '1' && !armed) : null;
            if (resume) {
                console.log(`TUTAB_RESUME ${JSON.stringify({ at, lines: resume, coins: held(COINS), laws: held(LAW) })}`);
                await shopTrip(resume, held(LAW));
            } else {
                await openBankChecked(handle, 'tutab kit');
                await depositAllExcept(handle, new Set());
                const bank = bankCounts(q.s), own = (id: number) => bank[id] ?? 0;
                const worn = (id: number) => (q.st()?.equipment ?? []).some((e: { id?: number }) => e?.id === id);
                const scimitar = process.env.SCIMITAR === '1' && !worn(DRAGON_SCIMITAR) ? scimitarOrder(own, own(COINS) - (order.keepCoins ?? 0)) : [];
                const lines = look ? [LAW, DRAGON_SCIMITAR].map(id => ({ id, count: 0 })) : tripOrder(own, own(COINS) - (order.keepCoins ?? 0), order, scimitar);
                const kit = [GREEGREE, AMULET].filter(id => !worn(id));
                const coins = look ? 0 : own(COINS) - (order.keepCoins ?? 0);
                const refusal = look ? lookRefusal(true, id => worn(id) || own(id) > 0) : null;
                if (refusal) {
                    await q.s.bot.closeBank();
                    await q.end(false, `atoll look refused: ${refusal}`);
                } else if (!lines.length || (!look && coins < TUTAB_RUNES[LAW]!) || kit.some(id => own(id) < 1)) {
                    await q.s.bot.closeBank();
                    await q.end(true, `tutab-runes skipped ${JSON.stringify({ lines, coins, missing: kit.filter(id => own(id) < 1) })}`);
                } else {
                    let room = TRIP_MEALS;
                    const meals = mmBankFoods().flatMap(f => { const n = Math.min(room, own(f.id)); room -= n; return n > 0 ? [{ id: f.id, amount: n }] : []; });
                    await withdrawIdsChecked(handle, [...(coins > 0 ? [{ id: COINS, amount: coins }] : []), ...kit.map(id => ({ id, amount: 1 })), ...meals,
                        { id: LAW, amount: Math.min(own(LAW), 3) }, { id: AIR, amount: Math.min(own(AIR), 15) }, { id: 554, amount: Math.min(own(554), 3) }]);
                    await q.s.bot.closeBank();
                    await shopTrip(lines, own(LAW));
                }
            }
        }
    } catch (e) { await q.fail(`tutab-runes ${String(e).slice(0, 200)}`); }
}

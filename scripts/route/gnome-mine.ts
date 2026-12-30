// The Dragon Slayer nails and the adamant axe from the mine under the Grand Tree, in place of the Mining Guild trip of
// steel-nails.ts (order cut `gnome-mine`). The Grand Tree quest ends beside the root door of these tunnels
// (quest_grandtree.rs2 [oploc1,grandtree_rootdoor] opens at the end of the quest), and few players know them: iron in the
// west, coal and adamantite in the east. Three steps on the way of the order replace the one trip:
//   bun scripts/route/gnome-mine.ts <account> kit [NAILS=12] [BRONZE_WIRE=4] PACK_KEEP=<item id>:<count>,...
//     The bank stop between The Knight's Sword and Taverley, for the kit of the next rows. Without the runes of the bars it
//     makes the guild trip at once.
//   bun scripts/route/gnome-mine.ts <account> mine [NAILS=12]
//     From the end of The Grand Tree: iron to Mining 70 less the XP of the coal, the coal, the adamantite ore, and the bars
//     by Superheat Item. The quest sweep brings the kit (QUEST_SWEEP_NEXT_KIT). A stop here is no failure of the row.
//   bun scripts/route/gnome-mine.ts <account> smith [NAILS=12] [BRONZE_WIRE=4]
//     On the way from the Grand Tree bank to Draynor: the nails, the wire and the axe at the anvil of Varrock. Without all
//     bars in the bank it runs the guild trip of steel-nails.ts, which goes on with the bars that the bank has.
import { parsePackKeep, withdrawManyFast, withdrawPackKeep, type PackKeepItem } from '../../packages/core/src/bank-fast';
import { ensureBankOpen } from '../../packages/core/src/bank-trip';
import { accountOf, getWorld, openBot, settle } from '../../packages/core/src/bot';
import { depositPack } from '../../packages/core/src/deposit';
import { MINE_SOURCES } from '../../packages/core/src/gather';
import type { Session } from '../../packages/core/src/inprocess';
import { countById } from '../../packages/core/src/inventory-count';
import { componentId } from '../../packages/core/src/logout';
import { waitTicks, waitUntil } from '../../packages/core/src/ticks';
import { goTo } from '../../packages/core/src/walk';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import { HAMMER } from '../../packages/workers/src/bank-artisan/smithing';
import { equipUsablePickaxeInPack, mineVisiblePack } from '../../packages/workers/src/gather/mining';
import { fireMeleeWeapon, nearestBanks } from '../../packages/workers/src/quest/sweep-plan';
import { castable, spellRunes } from '../../packages/workers/src/quest/teleport-runes';
import { HAMMER_BUY_COINS, buyHammerAtStore, wireSite } from './bronze-wire';
import { BRONZE_BAR, FALADOR_WEST_BANK, IRON_ORE, KNIFE, NORMAL_LOG, PICKAXES, SUPERHEAT_MAGIC, mine, superheater, walk } from './smith-unlock';
import {
    ADAMANTITE_ORE, ADAMANT_BAR, AXE_TIERS, BRONZE_WIRE, COAL, STEEL_BAR, STEEL_NAILS, heatRunes, smithAxe, smithBronzeWire, smithNails, steelBarsFor,
    steelNails, takeAdamantite, trainMiningOnIron,
} from './steel-nails';

/** mine.dbrow coal_rock_table rock_exp 500 at the 25x rate. */
export const COAL_XP = 1_250;
/** Seven iron rocks in the west tunnel, and ten coal rocks, three adamantite rocks and an iron rock in the east one. */
export const IRON_FIELD = { x: 2438, z: 9902, tiles: 6 }, ORE_FIELD = { x: 2490, z: 9912, tiles: 9 };
const IRON_STAND = { x: 2438, z: 9903, level: 0 }, ORE_STAND = { x: 2487, z: 9914, level: 0 };
/** The tile in the mine before the root door. The casts run on the walk to it. */
export const ROOT_DOOR_SIDE = { x: 2467, z: 9905, level: 0 };
/** The tunnel of King Narnode. The step ends here, because a click on him does not open the root door. */
export const NARNODE_SIDE = { x: 2466, z: 9901, level: 0 };
/** Whether the account stands in the tunnels under the Grand Tree. */
export const inTunnels = (p: { worldX: number; worldZ: number } | null | undefined): boolean =>
    !!p && p.worldX >= 2430 && p.worldX <= 2500 && p.worldZ >= 9860 && p.worldZ <= 9930;
const inField = (f: typeof IRON_FIELD) => (t: { x: number; z: number }) => Math.max(Math.abs(t.x - f.x), Math.abs(t.z - f.z)) <= f.tiles;
export const TREE_COAL = MINE_SOURCES[COAL]!.tiles.filter(inField(ORE_FIELD));
export const TREE_ADAMANTITE = MINE_SOURCES[ADAMANTITE_ORE]!.tiles.filter(inField(ORE_FIELD));
/** What The Grand Tree leaves in the pack: the book, the journal, the scroll, the order and Glough's key. */
const QUEST_LEFTOVERS = [784, 785, 786, 787, 788];
const COINS = 995, COAL_ROUNDS = 4;
/** The mine step gives up after this many ticks and leaves the rest to the guild trip. With two miners beside it, it takes 570 to 730. */
export const MINE_CAP_TICKS = 1_500;

const held = (s: Session, id: number) => countById(s.sdk.getInventory(), id);
/** Aborts when an account that stood in the tunnels is out of them: it died, and stands in Lumbridge. */
export function tunnelSignal(s: Pick<Session, 'sdk' | 'onTick'>): { signal: AbortSignal; off: () => void } {
    const died = new AbortController(), at = () => s.sdk.getState()?.player;
    let inside = inTunnels(at());
    const off = s.onTick(() => { const p = at(); if (inside && p && !inTunnels(p)) died.abort('left the tunnels'); inside ||= inTunnels(p); });
    return { signal: died.signal, off };
}

/** A walk in the tunnels. Without the signal it goes on after a death, and its line to an underground tile ends in the Wilderness. */
async function tunnelWalk(s: Session, to: typeof IRON_STAND, what: string) {
    const { signal, off } = tunnelSignal(s);
    try {
        const r = await goTo(s, await getWorld(), to, accountOf(s), { legTimeoutTicks: 120, signal });
        if (!r.ok) throw Error(`${what} walk: ${r.detail ?? r.reason}`);
    } finally { off(); }
}

const free = (s: Session) => 28 - s.sdk.getInventory().length;

/** What the pack still lacks: iron and coal for the steel bars, and the coal and the ore of the axe bar. */
export function treeGoals(bars: number, count: (id: number) => number) {
    const steel = Math.max(0, bars - count(STEEL_BAR)), axe = count(ADAMANT_BAR) > 0 ? 0 : 1;
    return {
        steel, axe,
        iron: Math.max(0, steel - count(IRON_ORE)),
        coal: Math.max(0, 2 * steel + axe * AXE_TIERS.adamant.coal - count(COAL)),
        ore: Math.max(0, axe - count(ADAMANTITE_ORE)),
    };
}

/** Whether a mithril, adamant or rune axe is owned: then the guild trip ran at the bank stop, and the mine has no work. */
export const axeMade = (ids: readonly number[]): boolean => ids.some(id => id === 1355 || id === 1357 || id === 1359);

/** The steel bars that the ores in the pack give. */
export const steelCasts = (steel: number, iron: number, coal: number) => Math.min(steel, iron, Math.floor(coal / 2));

/**
 * The rows of the bank stop with the best melee weapon that the bank or the pack holds. The sweep of the Witch's House wields what the
 * pack brings, and the adamant axe of the guild trip is not there yet.
 */
export function kitRows(keep: readonly PackKeepItem[], owned: readonly { id: number; count: number }[], worn: readonly { id: number; count: number }[], level: (skill: string) => number): PackKeepItem[] {
    const weapon = fireMeleeWeapon([...owned, ...worn], level, { oneHanded: true });
    return weapon === undefined || countById(worn, weapon) > 0 || keep.some(k => k.id === weapon) ? [...keep] : [...keep, { id: weapon, amount: 1 }];
}

/** The Superheat Item casts of the trip: one for each steel bar and one for the axe bar. */
export const castsPaid = (nails: number, magic: number, count: (id: number) => number) =>
    magic >= SUPERHEAT_MAGIC && heatRunes(steelBarsFor(nails, count(STEEL_NAILS)) + 1).every(r => count(r.id) >= r.amount);

const guildTrip = (s: Session, nails: number, wire: number, keep: readonly PackKeepItem[] = []) =>
    steelNails(s, nails, { mithrilAxe: true, adamantAxe: true, guildCoal: true, superheat: true, bronzeWire: wire, keep });

async function bankKit(s: Session, keep: readonly PackKeepItem[], nails: number, wire: number) {
    const start = s.tick();
    await walk(s, FALADOR_WEST_BANK, 'Falador bank');
    if (!(await ensureBankOpen(s, { targetBank: FALADOR_WEST_BANK, boundsRadius: 4 })).ok) throw Error('Falador bank did not open');
    const owned = (id: number) => held(s, id) + countById(s.sdk.getState()?.bank?.items ?? [], id);
    if (!castsPaid(nails, s.sdk.getSkill('Magic')?.level ?? 1, owned)) {
        // The mine has no furnace. Without the runes the guild trip starts here, where the order without this cut makes it.
        console.log(`GNOME_MINE_GUILD ${JSON.stringify({ why: 'no runes for the bars' })}`);
        await s.bot.closeBank();
        return guildTrip(s, nails, wire, keep);
    }
    await depositPack(s);
    const worn = s.sdk.getEquipment().map(e => ({ id: e.id, count: 1 }));
    await withdrawPackKeep(s as any, kitRows(keep, s.sdk.getState()?.bank?.items ?? [], worn, skill => s.sdk.getSkill(skill)?.baseLevel ?? 1));
    await s.bot.closeBank();
    return { kit: s.sdk.getInventory().length, ticks: s.tick() - start };
}

async function dropLeftovers(s: Session) {
    const rows = s.sdk.getInventory().filter(i => QUEST_LEFTOVERS.includes(i.id));
    if (!rows.length) return;
    await Promise.all(rows.map(i => s.direct({ type: 'dropItem', slot: i.slot, reason: 'SDK' })));
    await waitTicks(s, 1);
}

/** The bars of the nails and of the axe from the tunnels. It throws when the kit or the ores do not come. */
export async function mineTree(s: Session, nails: number) {
    const start = s.tick(), bars = steelBarsFor(nails, held(s, STEEL_NAILS));
    const goals = () => treeGoals(bars, id => held(s, id));
    const casts = () => goals().steel + goals().axe;
    const receipt = () => ({ steel: held(s, STEEL_BAR), adamant: held(s, ADAMANT_BAR), mining: s.sdk.getSkill('Mining')?.baseLevel, ticks: s.tick() - start });
    const owned = [...s.sdk.getInventory(), ...s.sdk.getEquipment()].map(i => i.id);
    if (casts() === 0 || axeMade([...owned, ...(s.bankView?.() ?? []).map(i => i.id)])) return receipt();
    if (!PICKAXES.some(id => owned.includes(id))) throw Error('no pickaxe in the kit');
    if ((s.sdk.getSkill('Magic')?.level ?? 1) < SUPERHEAT_MAGIC || !heatRunes(casts()).every(r => held(s, r.id) >= r.amount)) throw Error('no runes for the bars');
    const left = () => MINE_CAP_TICKS - (s.tick() - start);
    await dropLeftovers(s);
    await equipUsablePickaxeInPack(s as any);
    const heater = await superheater(s), { signal, off } = tunnelSignal(s);
    const castSteel = async () => { await heater.cast('steel', steelCasts(goals().steel, held(s, IRON_ORE), held(s, COAL))); await heater.castOver(); };
    try {
        const inWest: typeof mine = (session, gathers) => mine(session, gathers, { ...IRON_FIELD, signal });
        const inEast: typeof mine = (session, gathers) => mine(session, gathers, { ...ORE_FIELD, signal });
        // The coal of the bars gives the last XP to Mining 70: one walk between the two ends of the mine is enough.
        const coalXp = goals().coal * COAL_XP;
        const xpShort = () => goals().ore > 0 && (s.sdk.getSkill('Mining')?.experience ?? 0) + coalXp < xpForLevel(AXE_TIERS.adamant.mining);
        if (goals().iron > 0 || xpShort()) {
            await tunnelWalk(s, IRON_STAND, 'Grand Tree iron');
            if (xpShort()) await trainMiningOnIron(s, AXE_TIERS.adamant.mining, goals().steel, inWest, left(), true, coalXp);
            if (goals().iron > 0) await inWest(s, [{ id: IRON_ORE, count: goals().iron, how: 'mine' }]);
        }
        await tunnelWalk(s, ORE_STAND, 'Grand Tree coal');
        for (let idle = 0; goals().coal > 0 && idle < COAL_ROUNDS && left() > 0 && !signal.aborted;) {
            const before = goals().coal;
            if (free(s) < 1) await castSteel();
            const count = Math.min(goals().coal, free(s));
            if (count < 1) throw Error('no free slot for the coal');
            if (!await mineVisiblePack(s, COAL, TREE_COAL, count, Math.max(1, left())))
                await inEast(s, [{ id: COAL, count, how: 'mine' }]).catch(err => console.log(`GNOME_MINE_COAL ${JSON.stringify({ err: String(err) })}`));
            idle = goals().coal < before ? 0 : idle + 1;
        }
        signal.throwIfAborted();
        if (goals().coal > 0) {
            // The guild trip goes on with these bars. The walk ends the mining: an ore that comes in with a cast stops the casts.
            await heater.castOnWalk(ROOT_DOOR_SIDE, { metal: 'steel', count: steelCasts(goals().steel, held(s, IRON_ORE), held(s, COAL)) });
            await heater.castOver();
            await castSteel();
            throw Error(`${goals().coal} coal short after ${s.tick() - start} ticks`);
        }
        if (goals().ore > 0) {
            if (free(s) < 1) await castSteel();
            if (!await takeAdamantite(s, { need: goals().steel, coal: held(s, COAL) }, inEast, undefined, TREE_ADAMANTITE)) throw Error('no adamantite ore');
        }
        signal.throwIfAborted();
        await heater.castOnWalk(ROOT_DOOR_SIDE, { metal: 'adamantite', count: goals().axe }, { metal: 'steel', count: goals().steel });
        await heater.castOver();
        // The casts that the walk leaves.
        await heater.cast('adamantite', goals().axe);
        await castSteel();
    } finally { heater.off(); off(); }
    if (casts() > 0) throw Error(`${casts()} bars short`);
    return receipt();
}

const VARROCK_TELEPORT = 'magic:varrock_teleport', LUMBRIDGE_TELEPORT = 'magic:lumbridge_teleport';
const VARROCK_LANDING = { x: 3213, z: 3424 };

async function castVarrock(s: Session): Promise<void> {
    if (!castable(VARROCK_TELEPORT, id => held(s, id), s.sdk.getEquipment().map(e => e.id), s.sdk.getSkill('Magic')?.level ?? 1)) return;
    await s.direct({ type: 'clickComponent', componentId: componentId(VARROCK_TELEPORT), reason: 'SDK' });
    await waitUntil(s, st => !!st?.player && Math.max(Math.abs(st.player.worldX - VARROCK_LANDING.x), Math.abs(st.player.worldZ - VARROCK_LANDING.z)) <= 5, { timeoutTicks: 10 });
}

/** Whether the bank and the pack hold each bar that the anvil needs. */
export const barsReady = (nails: number, count: (id: number) => number) =>
    count(ADAMANT_BAR) > 0 && count(STEEL_BAR) >= steelBarsFor(nails, count(STEEL_NAILS));

export async function smithBars(s: Session, nails: number, wire: number) {
    const start = s.tick(), p = s.sdk.getState()?.player;
    const at = p && { x: p.worldX, z: p.worldZ, level: p.level };
    const bank = (at && nearestBanks(at, accountOf(s))[0]) ?? FALADOR_WEST_BANK;
    await walk(s, bank, 'nearest bank');
    if (!(await ensureBankOpen(s, { targetBank: bank, boundsRadius: 6 })).ok) throw Error('the nearest bank did not open');
    const all = (id: number) => held(s, id) + countById(s.sdk.getState()?.bank?.items ?? [], id);
    if (!barsReady(nails, all)) {
        console.log(`GNOME_MINE_FALLBACK ${JSON.stringify({ steel: all(STEEL_BAR), adamant: all(ADAMANT_BAR) })}`);
        await s.bot.closeBank();
        return guildTrip(s, nails, wire);
    }
    const bars = steelBarsFor(nails, all(STEEL_NAILS)), wires = Math.min(all(BRONZE_BAR), Math.max(0, wire - all(BRONZE_WIRE)));
    const casts = [VARROCK_TELEPORT, LUMBRIDGE_TELEPORT].flatMap(spell => Object.entries(spellRunes(spell)!).map(([id, n]) => ({ id: Number(id), n })));
    const runes = new Map<number, number>();
    for (const { id, n } of casts) runes.set(id, (runes.get(id) ?? 0) + n);
    const kit = [
        { id: STEEL_BAR, amount: bars }, { id: ADAMANT_BAR, amount: 1 }, { id: BRONZE_BAR, amount: wires },
        all(HAMMER) > 0 ? { id: HAMMER, amount: 1 } : { id: COINS, amount: HAMMER_BUY_COINS },
        ...[KNIFE, NORMAL_LOG].map(id => ({ id, amount: Math.min(1, all(id)) })),
        ...[...runes].map(([id, amount]) => ({ id, amount })),
    ];
    await depositPack(s);
    await withdrawManyFast(s as any, kit.map(k => ({ id: k.id, amount: Math.min(k.amount, all(k.id)) })).filter(k => k.amount > 0));
    await s.bot.closeBank();
    await castVarrock(s);
    const site = wireSite();
    await buyHammerAtStore(s, site.hammerShop, 'Varrock general store');
    await walk(s, site.stand, 'Varrock anvil');
    if (bars > 0) await smithNails(s, bars);
    if (wires > 0) await smithBronzeWire(s, wires);
    // The axe comes last: the row skips this step when the account owns it.
    await smithAxe(s, 'adamant');
    return { nails: held(s, STEEL_NAILS), wire: held(s, BRONZE_WIRE), axe: held(s, AXE_TIERS.adamant.axe), ticks: s.tick() - start };
}

if (import.meta.main) {
    const args = process.argv.slice(2), [name, step] = args.filter(a => !a.includes('=') && a !== '--');
    const kv = new Map(args.filter(a => a.includes('=')).map(a => [a.slice(0, a.indexOf('=')), a.slice(a.indexOf('=') + 1)]));
    if (!name || !step || !['kit', 'mine', 'smith'].includes(step)) {
        console.error('RESULT fail gnome-mine usage: gnome-mine <account> kit|mine|smith [NAILS=12] [BRONZE_WIRE=4] [PACK_KEEP=<item id>:<count>,...]');
        process.exit(1);
    }
    const nails = Number(kv.get('NAILS') ?? 12), wire = Number(kv.get('BRONZE_WIRE') ?? 0);
    const s = await openBot(name);
    try {
        const receipt = step === 'kit' ? await bankKit(s, parsePackKeep(kv.get('PACK_KEEP')), nails, wire)
            : step === 'smith' ? await smithBars(s, nails, wire)
            // The smith step makes the guild trip for the bars that this one leaves.
            : await mineTree(s, nails).catch(err => {
                if (/rocks bare, wait \d/.test(String(err))) throw err;
                return { short: String(err) };
            });
        // A death leaves the account in Lumbridge, and the next quest starts from there.
        if (step === 'mine' && inTunnels(s.sdk.getState()?.player)) await tunnelWalk(s, NARNODE_SIDE, 'Grand Tree root door').catch(err => {
            if (inTunnels(s.sdk.getState()?.player)) throw err;
        });
        const text = `gnome-mine ${JSON.stringify({ step, ...receipt })}`, ok = await settle([s], true, text);
        console.log(`RESULT ${ok ? 'ok' : 'fail'} ${text}`);
        if (!ok) process.exitCode = 1;
    } catch (err) {
        await settle([s], false, String(err));
        console.error(`RESULT fail gnome-mine ${String(err)}`);
        process.exitCode = 1;
    }
}

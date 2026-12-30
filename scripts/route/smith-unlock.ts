// Smithing 15 and two iron bars for The Knight's Sword (planner row smith-15-unlock). No shop sells an iron bar
// (quest_squire.rs2 asks two), and an iron bar needs Smithing 15 (smelting.struct smelting_iron_bar). The account mines
// copper, tin and iron together, smelts bronze bars at the Falador furnace to Smithing 15 (155 XP a bar: productexp 62
// at 25x), then smelts the iron and mines more only if short of two bars (an iron smelt fails half the time, smelting.rs2
// randominc(1)). Everything goes into the Falador west bank at the end for the quest sweep.
// Usage: bun scripts/route/smith-unlock.ts <account>
//   [UNLOCK_TELEPORT=1: a pack with the runes of a Falador Teleport casts it where the row starts (lundail-laws.ts PACK_KEEP)]
//   Practice: extra:smith-15-tower starts where Imp Catcher ends, extra:squire-east-bank is the quest after it.
//   [UNLOCK_SUPERHEAT=1: Superheat Item makes the bars (superheatUnlock); without its level or runes the furnace does]
//   [UNLOCK_BUCKET=1: buys the bucket for the pie of The Knight's Sword where the teleport lands]
//   [PACK_KEEP=<item id>:<count>,...: what the pack holds at the end, for the casts of the quest sweep]
import { depositFast, parsePackKeep, withdrawFast, withdrawManyFast, withdrawPackKeep } from '../../packages/core/src/bank-fast';
import { bankShut, ensureBankOpen, leaveBank, walkFromBank } from '../../packages/core/src/bank-trip';
import { accountOf, getWorld, openBot, settle } from '../../packages/core/src/bot';
import { depositPack } from '../../packages/core/src/deposit';
import { MINE_SOURCES, gatherItems, type Gather } from '../../packages/core/src/gather';
import type { Session } from '../../packages/core/src/inprocess';
import { stoodIdle, waitTicks, waitUntil } from '../../packages/core/src/ticks';
import { goTo } from '../../packages/core/src/walk';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import { componentId } from '../../packages/core/src/logout';
import { countById } from '../../packages/core/src/inventory-count';
import { isMeal } from '../../packages/core/src/meals';
import { spawnsByDistance } from '../../packages/core/src/spawn-index';
import { castable } from '../../packages/workers/src/quest/teleport-runes';
import { TOOL_COINS, replaceTool } from '../../packages/workers/src/gather/start-tools';

export const FALADOR_WEST_BANK = { x: 2946, z: 3368, level: 0 };
export const VARROCK_EAST_BANK = { x: 3253, z: 3420, level: 0 };
export const AUBURY_TILE = { x: 3253, z: 3402, level: 0 };
export const FALADOR_TELEPORT_TILE = { x: 2965, z: 3378, level: 0 };
// nativeSmeltStands({ id: 2781, x: 2975, z: 3368, level: 0 }): the west side of the Falador furnace.
export const FALADOR_FURNACE_STAND = { x: 2974, z: 3369, level: 0 };
export const COPPER_ORE = 436, TIN_ORE = 438, IRON_ORE = 440, BRONZE_BAR = 2349, IRON_BAR = 2351, KNIFE = 946, NORMAL_LOG = 1511;
const AIR_RUNE = 556, WATER_RUNE = 555, LAW_RUNE = 563, COINS = 995;
/** The runes of one Falador Teleport. */
export const FALADOR_TELEPORT_RUNES = [{ id: LAW_RUNE, amount: 1 }, { id: AIR_RUNE, amount: 3 }, { id: WATER_RUNE, amount: 1 }] as const;
export const PICKAXES = [1275, 1271, 1273, 1269, 1267, 1265];
export const BRONZE_BAR_XP = 155;
export const IRON_BARS = 2;
// Bronze bars from the Smithing XP held to the level: 12 from none to Smithing 15 (1,860 XP).
export const bronzeBarsFor = (xp: number, level = 15) => Math.max(0, Math.ceil((xpForLevel(level) - xp) / BRONZE_BAR_XP));
// Iron ores for the bars still needed: two a bar (half the smelts fail) and two more, within the free pack slots.
export const ironOresFor = (barsNeeded: number, freeSlots: number) => Math.max(0, Math.min(freeSlots, barsNeeded * 2 + 2));

/**
 * The knife and normal log of the 3-tick mining reset (knife-reset.ts) that the account lacks, log first: a log lies at
 * the foot of the Wizards' Tower where imp-catcher ends, the knife beside Bob's in Lumbridge. The nail trip after The
 * Knight's Sword and wc-3t-draynor use both again. Nothing without a bank view: the bank may hold them.
 */
export function knifeKitGathers(packIds: Iterable<number>, bankIds: Iterable<number> | undefined, at?: { worldX: number; worldZ: number; level: number }): Gather[] {
    if (!bankIds) return [];
    const owned = new Set([...packIds, ...bankIds]);
    // A short walk to the foot of the tower pays. From Falador, crossing to Draynor and back costs more than plain mining.
    const nearLog = !at || owned.has(NORMAL_LOG) || spawnsByDistance(NORMAL_LOG, { x: at.worldX, z: at.worldZ, level: at.level })
        .some(t => Math.max(Math.abs(t.x - at.worldX), Math.abs(t.z - at.worldZ)) <= 32);
    return [NORMAL_LOG, KNIFE].filter(id => !owned.has(id) && (id !== NORMAL_LOG || nearLog)).map(id => ({ id, count: 1, how: 'spawn' }));
}

// The three rocks share a mine. Reserve both inputs for each bronze bar before using spare slots for iron.
export function unlockOres(bronze: number, slots: number, mining: number): Gather[] {
    const iron = mining >= 15 ? ironOresFor(IRON_BARS, slots - 2 * bronze) : 0;
    const ores: Gather[] = [{ id: COPPER_ORE, count: bronze, how: 'mine' }, { id: TIN_ORE, count: bronze, how: 'mine' }];
    if (iron) ores.push({ id: IRON_ORE, count: iron, how: 'mine' });
    return ores;
}

export const NATURE_RUNE = 561, FIRE_RUNE = 554, SUPERHEAT_MAGIC = 43, FIRES_A_CAST = 4;
export const FALADOR_EAST_BANK = { x: 3013, z: 3355, level: 0 };
export const AL_KHARID_BANK = { x: 3269, z: 3167, level: 0 };
const TELEPORT_PREP_BANKS: readonly { name: string; tile: { x: number; z: number; level: number }; toll?: boolean }[] = [
    { name: 'Al Kharid bank', tile: AL_KHARID_BANK, toll: true },
    { name: 'Draynor bank', tile: { x: 3092, z: 3245, level: 0 } },
    { name: 'Varrock west bank', tile: { x: 3185, z: 3436, level: 0 } },
    { name: 'Varrock east bank', tile: { x: 3253, z: 3420, level: 0 } },
    { name: 'Edgeville bank', tile: { x: 3094, z: 3491, level: 0 } },
    { name: 'Catherby bank', tile: { x: 2808, z: 3441, level: 0 } },
    { name: 'Seers bank', tile: { x: 2725, z: 3493, level: 0 } },
    { name: 'Ardougne south bank', tile: { x: 2655, z: 3283, level: 0 } },
    { name: 'Ardougne north bank', tile: { x: 2615, z: 3332, level: 0 } },
    { name: 'Yanille bank', tile: { x: 2613, z: 3093, level: 0 } },
];
/**
 * Picks the bank where `superheatUnlock` stages its kit: when a Falador Teleport is enabled and funded outside Falador,
 * banking at a closer bank and teleporting into Falador Square beats walking across the map to Falador east bank.
 */
export function superheatPrepBank(
    pos: { worldX: number; worldZ: number; level: number } | undefined,
    opts: { teleport?: boolean; canTele?: boolean; hasTollCoins?: boolean },
): { name: string; tile: { x: number; z: number; level: number }; teleportAfter: boolean } {
    if (!pos || !opts.teleport || !opts.canTele || inFalador(pos)) {
        return { name: 'Falador east bank', tile: FALADOR_EAST_BANK, teleportAfter: false };
    }
    const cost = (t: { x: number; z: number; level: number }, toll?: boolean) =>
        Math.max(Math.abs(pos.worldX - t.x), Math.abs(pos.worldZ - t.z)) + (toll && pos.worldX < 3268 ? 10 : 0);
    let best: (typeof TELEPORT_PREP_BANKS)[number] | undefined;
    let bestCost = Infinity;
    for (const candidate of TELEPORT_PREP_BANKS) {
        if (candidate.toll && !opts.hasTollCoins && pos.worldX < 3268) continue;
        const c = cost(candidate.tile, candidate.toll);
        if (c < bestCost) {
            best = candidate;
            bestCost = c;
        }
    }
    return best && bestCost + 55 < cost(FALADOR_EAST_BANK)
        ? { name: best.name, tile: best.tile, teleportAfter: true }
        : { name: 'Falador east bank', tile: FALADOR_EAST_BANK, teleportAfter: false };
}
/** The north chamber of the Dwarven Mine beside its stairs to east Falador: 5 tin, 4 copper and 5 iron rocks. */
export const DWARVEN_ORES = { x: 3054, z: 9778, level: 0 };
/** The foot of those stairs, and a tile past the door of the house at their top. */
const MINE_STAIRS = { x: 3058, z: 9776, level: 0 }, STAIRS_HOUSE_EXIT = { x: 3060, z: 3373, level: 0 };
/** What the Superheat unlock carries. Each other item costs an ore slot, so the start bank takes it. */
const SUPERHEAT_KIT: ReadonlySet<number> = new Set([
    ...PICKAXES, KNIFE, NORMAL_LOG, NATURE_RUNE, FIRE_RUNE, COPPER_ORE, TIN_ORE, IRON_ORE, BRONZE_BAR, IRON_BAR,
]);

export type SuperheatStep = { kind: 'mine'; gathers: Gather[] } | { kind: 'cast'; bars: number } | { kind: 'leave' };

/**
 * The next step of the Superheat unlock in the mine, for `bronze` bars to cast and `iron` ores to hold. A pack with too
 * few slots takes the tin and the copper in pairs. A cast frees one slot. Only the casts that make room for the last ores
 * run in the mine: the walk to the bank costs its ticks in any case, and the other casts run on it.
 */
export function superheatStep(bronze: number, iron: number, pack: { copper: number; tin: number; iron: number; free: number }): SuperheatStep {
    const mineStep = (tin: number, copper: number, fe: number): SuperheatStep => ({
        kind: 'mine',
        gathers: ([[TIN_ORE, tin], [COPPER_ORE, copper], [IRON_ORE, fe]] as const).filter(([, n]) => n > 0).map(([id, count]) => ({ id, count, how: 'mine' })),
    });
    const tin = Math.max(0, bronze - pack.tin), copper = Math.max(0, bronze - pack.copper), fe = Math.max(0, iron - pack.iron);
    const short = tin + copper + fe;
    if (!short) return { kind: 'leave' };
    if (short <= pack.free) return mineStep(tin, copper, fe);
    const pairSlots = pack.free + pack.tin + pack.copper, tinTo = Math.min(bronze, Math.ceil(pairSlots / 2));
    const tinNow = Math.max(0, Math.min(tinTo - pack.tin, pack.free));
    const copperNow = Math.max(0, Math.min(bronze - pack.copper, pairSlots - tinTo - pack.copper, pack.free - tinNow));
    const ironNow = Math.min(fe, pack.free - tinNow - copperNow);
    if (tinNow + copperNow + ironNow > 0) return mineStep(tinNow, copperNow, ironNow);
    const bars = Math.min(bronze, pack.tin, pack.copper, short - pack.free);
    if (bars < 1) throw Error(`no room in the pack for ${short} ores and no bar to cast`);
    return { kind: 'cast', bars };
}

const held = (s: Session, id: number) => countById(s.sdk.getInventory(), id);
const freeSlots = (s: Session) => 28 - s.sdk.getInventory().length;

// One normal log from the nearest tree for a mining reset; the level-up dialog of the first log is closed.
export async function cutMiningLog(s: Session, label: string) {
    if (held(s, NORMAL_LOG) > 0) return;
    const trees = () => (s.sdk.getState()?.nearbyLocs ?? [])
        .filter(l => /^tree$/i.test(l.name) && l.distance <= 12 && (l as any).reachable !== false && l.optionsWithIndex.some(o => /chop/i.test(o.text)))
        .sort((a, b) => a.distance - b.distance);
    for (let tries = 0; tries < 8 && held(s, NORMAL_LOG) === 0; tries++) {
        if (s.sdk.getState()?.modalOpen) await s.direct({ type: 'closeModal', reason: 'SDK' });
        const tree = trees()[0];
        if (!tree) throw Error('no normal tree within 12 tiles of the player');
        const op = tree.optionsWithIndex.find(o => /chop/i.test(o.text))!.opIndex;
        const hadDlg = Boolean(s.sdk.getDialog()?.isOpen);
        const sendTick = s.tick();
        const sent = await s.sdk.sendInteractLoc(tree.x, tree.z, tree.id, op);
        if (!sent.success) throw Error(`chop refused at ${tree.x},${tree.z}: ${sent.message}`);
        const idle = stoodIdle(s);
        await waitUntil(s, st => held(s, NORMAL_LOG) > 0 || (Boolean(st.dialog?.isOpen) && (!hadDlg || s.tick() > sendTick)) || idle(), { timeoutTicks: 40 });
        console.log(`${label} ${JSON.stringify({ tree: `${tree.x},${tree.z}`, logs: held(s, NORMAL_LOG) })}`);
    }
    if (held(s, NORMAL_LOG) === 0) throw Error('8 chops gave no normal log');
    const dlg = s.sdk.getDialog();
    if (dlg?.isOpen && !dlg.isWaiting) await s.direct({ type: 'closeModal', reason: 'SDK' });
}

export async function walk(s: Session, to: { x: number; z: number; level: number }, what: string) {
    const r = await goTo(s, await getWorld(), to, accountOf(s), { legTimeoutTicks: 120 });
    if (!r.ok) throw Error(`${what} walk: ${r.detail ?? r.reason}`);
}

// One bar a try: the ore is used on the furnace, which smelts with no menu (the proven path of the bank-artisan smelt
// worker, smithing.ts sendUseItemOnLoc). The smelt menu opens as a chat dialog whose buttons sendClickComponent does not
// press: 21 menu rounds made 0 bronze bars (hosted run 47486855965). A level-up banner is closed before the next try.
// An iron try can fail (the ore is used, no bar): the caller mines more ore.
export async function smelt(s: Session, bar: string, ore: number, wantBars: number, barId: number): Promise<number> {
    const startBars = held(s, barId);
    let idle = 0;
    for (let tries = 0; tries < 3 * wantBars + 10 && held(s, barId) - startBars < wantBars && held(s, ore) > 0; tries++) {
        const dlg = s.sdk.getDialog();
        if (dlg?.isOpen && !dlg.isWaiting) {
            await s.direct({ type: 'closeModal', reason: 'SDK' });
        }
        const furnace = s.sdk.findNearbyLoc(/^furnace$/i, { withOption: /smelt/i });
        const item = s.sdk.getInventory().find(i => i.id === ore);
        if (!furnace || !item) throw Error(`smelt ${bar}: ${furnace ? 'no ore' : 'no furnace in sight'}`);
        const before = held(s, ore);
        const r = await s.sdk.sendUseItemOnLoc(item.slot, furnace.x, furnace.z, furnace.id);
        if (!r.success) throw Error(`smelt ${bar} refused: ${r.message}`);
        const used = await waitUntil(s, () => held(s, ore) < before, { timeoutTicks: 10 });
        idle = used ? 0 : idle + 1;
        console.log(`SMITH_SMELT ${JSON.stringify({ bar, tries, used, ore: held(s, ore), bars: held(s, barId) - startBars, want: wantBars })}`);
        if (idle >= 3) throw Error(`smelt ${bar}: 3 tries used no ore`);
    }
    return held(s, barId) - startBars;
}

/** `within`: the gather stays in this area and ends short rather than walk to a mine elsewhere. */
export async function mine(s: Session, gathers: Gather[], within?: { x: number; z: number; tiles: number; /** Ends each walk to a rock. */ signal?: AbortSignal }) {
    const world = await getWorld();
    const err = await gatherItems(s, world, gathers, within && (async to =>
        Math.max(Math.abs(to.x - within.x), Math.abs(to.z - within.z)) > within.tiles
            ? { ok: false, reason: 'outside', detail: 'outside the mine of this trip' }
            : goTo(s, world, to, accountOf(s), { legTimeoutTicks: 100, ...(within.signal && { signal: within.signal }) })));
    if (err) throw Error(`mining: ${err}`);
}

/** Falador and the Dwarven Mine under it: a teleport saves nothing there. */
const inFalador = (p: { worldX: number; worldZ: number }) =>
    p.worldX >= 2880 && p.worldX <= 3070 && ((p.worldZ >= 3290 && p.worldZ <= 3460) || (p.worldZ >= 9690 && p.worldZ <= 9860));

/** Falador Teleport from the runes of the pack. False when the runes or the Magic level are short, or when no cast lands. */
export async function castFalador(s: Session): Promise<boolean> {
    const spell = 'magic:falador_teleport', laws = held(s, LAW_RUNE), at = s.tick();
    const landed = (p: { worldX: number; worldZ: number }) => Math.max(Math.abs(p.worldX - FALADOR_TELEPORT_TILE.x), Math.abs(p.worldZ - FALADOR_TELEPORT_TILE.z)) <= 5;
    for (let tries = 0; tries < 2 && held(s, LAW_RUNE) === laws; tries++) {
        if (!castable(spell, id => held(s, id), s.sdk.getEquipment().map(e => e.id), s.sdk.getSkill('Magic')?.level ?? 1)) break;
        await s.direct({ type: 'clickComponent', componentId: componentId(spell), reason: 'SDK' });
        if (await waitUntil(s, st => !!st?.player && landed(st.player), { timeoutTicks: 10 })) {
            console.log(`SMITH_TELEPORT ${JSON.stringify({ ok: true, ticks: s.tick() - at })}`);
            return true;
        }
    }
    console.log(`SMITH_TELEPORT ${JSON.stringify({ ok: false, laws: held(s, LAW_RUNE), ticks: s.tick() - at })}`);
    return false;
}

const BUCKET = 1925, BUCKET_OF_WATER = 1929, FALADOR_GENERAL_STORE = { x: 2957, z: 3386, level: 0 };
/**
 * A bucket from the general store, 11 tiles from the landing of the teleport. The Knight's Sword needs one for its pie, and
 * the quest's sweep walks to the spawn at 3020,3291 for it. An empty shelf leaves the bucket to that sweep.
 */
async function buyBucket(s: Session): Promise<void> {
    const owned = (id: number) => held(s, id) + countById(s.bankView?.() ?? [], id) > 0;
    if (owned(BUCKET) || owned(BUCKET_OF_WATER) || held(s, COINS) < 10) return;
    const at = s.tick();
    await walk(s, FALADOR_GENERAL_STORE, 'Falador general store');
    if ((await s.bot.openShop(/^shop (?:keeper|assistant)$/i)).success) {
        const row = s.sdk.getState()?.shop?.shopItems.find(i => i.id === BUCKET && i.count > 0);
        if (row) await s.bot.buyFromShop(row, 1);
        await s.bot.closeShop();
    }
    console.log(`SMITH_BUCKET ${JSON.stringify({ held: held(s, BUCKET), ticks: s.tick() - at })}`);
}

type Heat = { metal: 'bronze' | 'iron' | 'steel' | 'mithril' | 'adamantite'; count: number };
/**
 * Superheat Item in the pack: `cast` standing, `castOnWalk` on a walk of one floor with no door. The server refuses each
 * action in the two ticks after a cast (p_delay(1)): `castOver` waits for them. `off` ends the look at the casts.
 */
export async function superheater(s: Session) {
    const { runItemMagic, runWalkWeaveSuperheat } = await import('../../packages/workers/src/bank-artisan/magic');
    const { itemMagicRecipe } = await import('../../packages/workers/src/bank-artisan/recipes');
    let xpSeen = s.sdk.getSkillXp('Smithing') ?? 0, castAt = -9;
    const off = s.onTick(() => { const xp = s.sdk.getSkillXp('Smithing') ?? 0; if (xp !== xpSeen) { xpSeen = xp; castAt = s.tick(); } });
    const castOver = async () => { const left = castAt + 2 - s.tick(); if (left > 0) await waitTicks(s, left); };
    const cast = async (metal: Heat['metal'], count: number) => {
        if (count < 1) return;
        await castOver();
        const r = await runItemMagic(s, itemMagicRecipe(`superheat:${metal}`), { count, cap: 8 * count + 20, members: true });
        console.log(`SMITH_SUPERHEAT ${JSON.stringify({ metal, casts: r.casts, want: count, ticks: r.ticks })}`);
        if (!r.ok) throw Error(`Superheat ${metal}: ${r.casts} of ${count} (${r.stop})`);
    };
    // The casts that the walk leaves are for the caller.
    const castOnWalk = async (to: { x: number; z: number; level: number }, ...heats: Heat[]) => {
        const [first, second] = heats.filter(h => h.count > 0).map(h => ({ recipeName: `superheat:${h.metal}`, count: h.count }));
        if (!first) return;
        const r = await runWalkWeaveSuperheat(s, { mode: 'weave', destination: to, tolerance: 0, cap: 150, members: true, ...first, ...(second && { after: second }) })
            .catch(err => ({ ok: false, stop: String(err), casts: 0, ticks: 0 }));
        console.log(`SMITH_SUPERHEAT ${JSON.stringify({ to: `${to.x},${to.z}`, heats, ok: r.ok, casts: r.casts, stop: r.stop, ticks: r.ticks })}`);
    };
    return { cast, castOnWalk, castOver, off };
}

/**
 * The unlock with Superheat Item (superheat.rs2: one nature and four fire runes a bar, no fail roll): the bronze bars to
 * Smithing 15 and two iron bars from two ores, with no furnace. The ores come from the north chamber of the Dwarven Mine, 71
 * tiles from the Falador east bank. The furnace path takes the mine west of Falador, 187 tiles from the west bank, and goes
 * back for iron when its smelts fail. Null when the level or the runes are short: the furnace path then runs. A second
 * start goes on with the ores and the bars of the pack.
 */
async function superheatUnlock(s: Session, keep: ReturnType<typeof parsePackKeep>, opts: { teleport?: boolean; bucket?: boolean } = {}) {
    const start = s.tick();
    const bankItems = () => (s.sdk.getState()?.bank?.isOpen ? s.sdk.getState()?.bank?.items : s.bankView?.()) ?? [];
    const banked = (id: number) => countById(bankItems(), id);
    let bankedBars = banked(IRON_BAR);
    const bronzeLeft = () => bronzeBarsFor(s.sdk.getSkillXp('Smithing') ?? 0);
    const ironLeft = () => Math.max(0, IRON_BARS - bankedBars - held(s, IRON_BAR));
    const casts = () => bronzeLeft() + ironLeft();
    const barsHeld = () => held(s, BRONZE_BAR) + held(s, IRON_BAR);
    const runesShort = (count: (id: number) => number) => {
        const natures = Math.max(0, casts() - count(NATURE_RUNE)), fires = Math.max(0, FIRES_A_CAST * casts() - count(FIRE_RUNE));
        return natures || fires ? { natures, fires } : null;
    };
    const receipt = (made: number) => ({ smithing: s.sdk.getSkill('Smithing')?.baseLevel ?? 0, casts: made, ironBars: IRON_BARS, ticks: s.tick() - start });
    if (casts() === 0 && barsHeld() === 0) return receipt(0);
    const magic = s.sdk.getSkill('Magic')?.level ?? 1;
    const short = s.bankView?.() ? runesShort(id => held(s, id) + banked(id)) : null;
    if (magic < SUPERHEAT_MAGIC || short) {
        console.log(`SMITH_SUPERHEAT ${JSON.stringify({ furnace: true, magic, short })}`);
        return null;
    }
    const pickaxe = () => PICKAXES.some(id => held(s, id) > 0 || s.sdk.getEquipment().some(e => e.id === id));
    const others = () => s.sdk.getInventory().filter(i => !SUPERHEAT_KIT.has(i.id)).length;
    const oresHeld = () => held(s, COPPER_ORE) + held(s, TIN_ORE) + held(s, IRON_ORE);
    // A stop in the mine leaves the kit and the ores in the pack: no bank stop then. Two slots allow for gems of the rocks,
    // and each bar still to come keeps its slot.
    const roomy = () => others() <= 2 && freeSlots(s) + oresHeld() > casts();
    if (casts() > 0 && (!pickaxe() || runesShort(id => held(s, id)) || !roomy())) {
        const canTele = Boolean(
            opts.teleport
            && magic >= 37
            && s.bankView?.()
            && FALADOR_TELEPORT_RUNES.every(r => held(s, r.id) + banked(r.id) >= r.amount),
        );
        const prepBank = superheatPrepBank(s.sdk.getState()?.player ?? undefined, { teleport: opts.teleport, canTele, hasTollCoins: held(s, COINS) >= 10 });
        await walk(s, prepBank.tile, prepBank.name);
        if (!(await ensureBankOpen(s as any, { targetBank: prepBank.tile, boundsRadius: 6 })).ok) throw Error(`${prepBank.name} did not open`);
        await depositPack(s, i => SUPERHEAT_KIT.has(i.id) && i.id !== BRONZE_BAR && i.id !== IRON_BAR);
        bankedBars = banked(IRON_BAR);
        const lacks = runesShort(id => held(s, id) + banked(id)), n = casts();
        const teleNow = prepBank.teleportAfter && FALADOR_TELEPORT_RUNES.every(r => held(s, r.id) + banked(r.id) >= r.amount);
        const needBucketCoins = Boolean(
            teleNow && opts.bucket
            && banked(BUCKET) + held(s, BUCKET) + banked(BUCKET_OF_WATER) + held(s, BUCKET_OF_WATER) === 0
            && banked(COINS) >= 10,
        );
        // A death can take the pickaxe of the start kit. The new one lies on the way from Falador to the mine.
        const lostPickaxe = !pickaxe() && !PICKAXES.some(id => banked(id) > 0), coins = lostPickaxe ? TOOL_COINS : needBucketCoins ? 10 : 0;
        const tools = [...(pickaxe() ? [] : [PICKAXES.find(id => banked(id) > 0) ?? 0]), ...[KNIFE, NORMAL_LOG].filter(id => held(s, id) === 0)];
        if (!lacks) {
            await withdrawManyFast(s as any, [
                ...tools.filter(id => banked(id) > 0).map(id => ({ id, amount: 1 })),
                { id: NATURE_RUNE, amount: Math.max(0, n - held(s, NATURE_RUNE)) },
                { id: FIRE_RUNE, amount: Math.max(0, FIRES_A_CAST * n - held(s, FIRE_RUNE)) },
                { id: IRON_ORE, amount: Math.max(0, Math.min(banked(IRON_ORE), ironLeft() - held(s, IRON_ORE))) },
                ...(teleNow ? FALADOR_TELEPORT_RUNES.map(r => ({ id: r.id, amount: Math.max(0, r.amount - held(s, r.id)) })) : []),
                { id: COINS, amount: Math.max(0, Math.min(banked(COINS), coins - held(s, COINS))) },
            ].filter(r => r.amount > 0));
        }
        console.log(`SMITH_SUPERHEAT_KIT ${JSON.stringify({ bank: prepBank.name, tele: teleNow, lacks, pickaxe: pickaxe(), pack: s.sdk.getInventory().length, casts: n, ticks: s.tick() - start })}`);
        if (lacks || (!pickaxe() && !lostPickaxe) || runesShort(id => held(s, id))) { await leaveBank(s); await bankShut(s); return null; }
        if (teleNow) {
            await leaveBank(s);
            await bankShut(s);
            const jumped = await castFalador(s);
            if (jumped && opts.bucket) {
                const p = s.sdk.getState()?.player;
                if (p && p.level === FALADOR_TELEPORT_TILE.level && Math.max(Math.abs(p.worldX - FALADOR_TELEPORT_TILE.x), Math.abs(p.worldZ - FALADOR_TELEPORT_TILE.z)) <= 25) {
                    await buyBucket(s).catch(err => console.log(`SMITH_BUCKET ${JSON.stringify({ err: String(err) })}`));
                }
            }
        }
        if (lostPickaxe) {
            await leaveBank(s);
            await bankShut(s);
            await replaceTool(s, 'pickaxe');
        }
    }
    const made = casts();
    const { cast, castOnWalk, castOver, off } = await superheater(s);
    const inMine = () => (s.sdk.getState()?.player?.worldZ ?? 0) > 6400;
    const rockTiles = (id: number) => {
        const p = s.sdk.getState()?.player;
        return Math.min(...MINE_SOURCES[id]!.tiles.map(t => Math.max(Math.abs(t.x - (p?.worldX ?? 0)), Math.abs(t.z - (p?.worldZ ?? 0)))));
    };
    try {
        for (let empty = 0; ;) {
            const step = superheatStep(bronzeLeft(), ironLeft(), { copper: held(s, COPPER_ORE), tin: held(s, TIN_ORE), iron: held(s, IRON_ORE), free: freeSlots(s) });
            if (step.kind === 'leave') break;
            if (step.kind === 'cast') { await cast('bronze', step.bars); continue; }
            if (!inMine()) await walkFromBank(s, () => walk(s, DWARVEN_ORES, 'Dwarven Mine'));
            await castOver();
            const before = oresHeld();
            // A gem takes a slot and a rival takes a rock: both end a gather short, and the next step goes on from the pack.
            await mine(s, step.gathers.sort((a, b) => rockTiles(a.id) - rockTiles(b.id)))
                .catch(err => console.log(`SMITH_MINE ${JSON.stringify({ held: oresHeld(), err: String(err) })}`));
            empty = oresHeld() > before ? 0 : empty + 1;
            if (empty >= 3) throw Error(`3 gathers gave no ore: ${JSON.stringify(step.gathers)}`);
        }
        if (inMine()) {
            await castOnWalk(MINE_STAIRS, { metal: 'bronze', count: Math.min(2, bronzeLeft()) });
            await castOver();
            await walk(s, STAIRS_HOUSE_EXIT, 'Falador mine stairs');
        }
        // Bronze done and iron ore in the bank: no walk closed the bank, and the server refuses a cast while it is open.
        await leaveBank(s);
        await bankShut(s);
        // The casts at the bank make what this walk leaves.
        await castOnWalk(FALADOR_EAST_BANK, { metal: 'bronze', count: bronzeLeft() }, { metal: 'iron', count: ironLeft() });
        await castOver();
        await walk(s, FALADOR_EAST_BANK, 'Falador east bank');
        await cast('bronze', bronzeLeft());
        await cast('iron', ironLeft());
        await castOver();
    } finally { off(); }
    if (!(await ensureBankOpen(s as any, { targetBank: FALADOR_EAST_BANK, boundsRadius: 4 })).ok) throw Error('Falador east bank did not open');
    await depositPack(s);
    await withdrawPackKeep(s as any, keep);
    await s.bot.closeBank();
    return receipt(made);
}

/** The pack slots of the meals that make room for `kit` pickups: the fishing row can leave a pack full of its catch. */
export const kitRoomSlots = (pack: readonly { id: number; slot: number }[], kit: number): number[] =>
    pack.filter(i => isMeal(i.id)).slice(0, Math.max(0, kit - (28 - pack.length))).map(i => i.slot);

async function dropForKit(s: Session, kit: number): Promise<void> {
    for (const slot of kitRoomSlots(s.sdk.getInventory(), kit)) {
        const item = s.sdk.getInventory().find(i => i.slot === slot), before = s.sdk.getInventory().length;
        if (!item || !isMeal(item.id) || !(await s.bot.dropItem(item, 1)).success) return;
        await waitUntil(s, () => s.sdk.getInventory().length < before, { timeoutTicks: 3 });
        console.log(`SMITH_KIT_ROOM ${JSON.stringify({ dropped: item.id, free: freeSlots(s) })}`);
    }
}

/** `teleport`: UNLOCK_TELEPORT=1. `superheat`: UNLOCK_SUPERHEAT=1. `bucket`: UNLOCK_BUCKET=1. `keep`: PACK_KEEP. */
export async function smithUnlock(s: Session, opts: { teleport?: boolean; superheat?: boolean; bucket?: boolean; keep?: ReturnType<typeof parsePackKeep> } = {}) {
    const start = s.tick();
    const pos = () => s.sdk.getState()?.player;
    const near = (to: { x: number; z: number; level: number }, tol: number) => {
        const p = pos();
        return !!p && p.level === to.level && Math.max(Math.abs(p.worldX - to.x), Math.abs(p.worldZ - to.z)) <= tol;
    };
    const startAtVarrock = near(VARROCK_EAST_BANK, 30);
    const kit = startAtVarrock ? [] : knifeKitGathers(s.sdk.getInventory().map(i => i.id), s.bankView?.()?.map(i => i.id), pos() ?? undefined);
    await dropForKit(s, kit.length);
    for (const g of kit) {
        // The reset only saves ticks: a refused pickup leaves plain mining.
        const why = await gatherItems(s, await getWorld(), [g]).catch(String);
        console.log(`SMITH_KNIFE_KIT ${JSON.stringify({ item: g.id, held: held(s, g.id), why: why ?? null, ticks: s.tick() - start })}`);
    }
    if (!startAtVarrock) {
        const p = pos();
        if (opts.teleport && p && !inFalador(p)) await castFalador(s);
        if (opts.bucket && near(FALADOR_TELEPORT_TILE, 25)) await buyBucket(s).catch(err => console.log(`SMITH_BUCKET ${JSON.stringify({ err: String(err) })}`));
        const cast = opts.superheat ? await superheatUnlock(s, opts.keep ?? [], { teleport: opts.teleport, bucket: opts.bucket }) : null;
        if (cast) return { ...cast, ticks: s.tick() - start };
    }
    const startBank = startAtVarrock ? VARROCK_EAST_BANK : FALADOR_WEST_BANK;
    await walk(s, startBank, startAtVarrock ? 'Varrock east bank' : 'Falador bank');
    if (!(await ensureBankOpen(s as any, { targetBank: startBank, boundsRadius: 6 })).ok) throw Error('start bank did not open');
    await depositPack(s, i => i.id === KNIFE || i.id === NORMAL_LOG);
    if (held(s, NORMAL_LOG) > 1) {
        const extra = s.sdk.getInventory().find(i => i.id === NORMAL_LOG);
        if (extra) await s.bot.depositItem(extra, held(s, NORMAL_LOG) - 1);
    }
    const worn = s.sdk.getEquipment().some(e => PICKAXES.includes(e.id));
    if (!worn) {
        const row = s.sdk.getState()?.bank?.items.find(i => PICKAXES.includes(i.id));
        // With none in the bank, replaceTool gets one beside the mine.
        const coins = row ? undefined : s.sdk.getState()?.bank?.items.find(i => i.id === COINS);
        if (row && !(await s.bot.withdrawItem(row, 1)).success) throw Error('pickaxe withdraw refused');
        if (coins) await withdrawFast(s, coins, Math.min(TOOL_COINS, coins.count));
    }
    if (held(s, KNIFE) === 0) {
        const knifeRow = s.sdk.getState()?.bank?.items.find(i => i.id === KNIFE);
        if (knifeRow) await s.bot.withdrawItem(knifeRow, 1);
    }
    if (held(s, KNIFE) > 0 && held(s, NORMAL_LOG) === 0) {
        const logRow = s.sdk.getState()?.bank?.items.find(i => i.id === NORMAL_LOG);
        if (logRow) await s.bot.withdrawItem(logRow, 1);
        else if (!startAtVarrock && bronzeBarsFor(s.sdk.getSkillXp('Smithing') ?? 0) > 0) {
            // The starter axe works at level 1. Return it for the Firemaking row and free the iron ore slot.
            const axe = s.sdk.getState()?.bank?.items.find(i => i.id === 1351);
            if (axe && (await withdrawFast(s, axe, 1)).success) {
                await leaveBank(s);
                await cutMiningLog(s, 'SMITH_LOG').catch(err => console.log('SMITH_LOG ' + String(err)));
                if (!(await ensureBankOpen(s, { targetBank: startBank, boundsRadius: 6 })).ok) throw Error('bank after mining log unavailable');
                const tool = s.sdk.getInventory().find(i => i.id === axe.id);
                if (tool) await depositFast(s, tool, 1);
            }
        }
    }
    if (startAtVarrock) {
        const bankItems = s.sdk.getState()?.bank?.items ?? [];
        const bankCount = (id: number) => countById(bankItems, id);
        const ironRow = bankItems.find(i => i.id === IRON_ORE);
        if (ironRow && freeSlots(s) >= 20) await s.bot.withdrawItem(ironRow, 1);
        const magic = s.sdk.getSkill('Magic')?.baseLevel ?? 1;
        const canSupplyTele = magic >= 37
            && bankCount(LAW_RUNE) + held(s, LAW_RUNE) >= 1
            && bankCount(AIR_RUNE) + held(s, AIR_RUNE) >= 3
            && (bankCount(WATER_RUNE) + held(s, WATER_RUNE) >= 1 || bankCount(COINS) + held(s, COINS) >= 20);
        if (canSupplyTele) {
            for (const [id, want] of [[LAW_RUNE, 1], [AIR_RUNE, 3], [WATER_RUNE, 1]] as const) {
                const need = want - held(s, id);
                if (need > 0 && bankCount(id) >= need) {
                    const row = bankItems.find(i => i.id === id);
                    if (row) await s.bot.withdrawItem(row, need);
                }
            }
            if (held(s, WATER_RUNE) < 1 && held(s, COINS) < 20 && bankCount(COINS) >= 20) {
                const coinRow = bankItems.find(i => i.id === COINS);
                if (coinRow) await s.bot.withdrawItem(coinRow, 20);
            }
        }
    }
    await leaveBank(s);

    if (startAtVarrock && held(s, LAW_RUNE) >= 1 && held(s, AIR_RUNE) >= 3) {
        if (held(s, WATER_RUNE) < 1 && held(s, COINS) >= 10) {
            await walk(s, AUBURY_TILE, 'Aubury rune shop');
            const sh = await s.bot.openShop(/^aubury$/i);
            if (sh.success) {
                await s.bot.buyFromShop(/^water rune$/i, 1);
                await waitUntil(s, () => held(s, WATER_RUNE) >= 1, { timeoutTicks: 5 });
                await s.bot.closeShop();
            }
        }
        if (held(s, WATER_RUNE) >= 1) {
            await s.direct({ type: 'clickComponent', componentId: componentId('magic:falador_teleport'), reason: 'SDK' });
            await waitUntil(s, () => near(FALADOR_TELEPORT_TILE, 8), { timeoutTicks: 10 });
        }
    }
    if (!near(FALADOR_WEST_BANK, 60)) await walk(s, FALADOR_WEST_BANK, 'Falador bank');
    await bankShut(s);
    await replaceTool(s, 'pickaxe');

    const bronze = bronzeBarsFor(s.sdk.getSkillXp('Smithing') ?? 0);
    let bronzeMade = 0;
    if (bronze > 0) {
        await mine(s, unlockOres(bronze, freeSlots(s), s.sdk.getSkill('Mining')?.level ?? 1));
        await walk(s, FALADOR_FURNACE_STAND, 'Falador furnace');
        bronzeMade = await smelt(s, 'bronze', COPPER_ORE, bronze, BRONZE_BAR);
    }
    const smithing = s.sdk.getSkill('Smithing')?.baseLevel ?? 0;
    if (smithing < 15) throw Error(`Smithing ${smithing} after ${bronzeMade} bronze bars`);

    let ores = held(s, IRON_ORE);
    if (ores > 0) await smelt(s, 'iron', IRON_ORE, IRON_BARS, IRON_BAR);
    let iron = held(s, IRON_BAR);
    for (let round = 0; round < 4 && iron < IRON_BARS; round++) {
        const want = ironOresFor(IRON_BARS - iron, freeSlots(s)) - held(s, IRON_ORE);
        if (want > 0) await mine(s, [{ id: IRON_ORE, count: want, how: 'mine' }]);
        ores += Math.max(0, want);
        await walk(s, FALADOR_FURNACE_STAND, 'Falador furnace');
        await smelt(s, 'iron', IRON_ORE, IRON_BARS - iron, IRON_BAR);
        iron = held(s, IRON_BAR);
    }
    if (iron < IRON_BARS) throw Error(`${iron} iron bars after ${ores} ores`);

    await walk(s, FALADOR_WEST_BANK, 'Falador bank');
    if (!(await ensureBankOpen(s as any, { targetBank: FALADOR_WEST_BANK, boundsRadius: 4 })).ok) throw Error('Falador bank did not open');
    await depositPack(s);
    await withdrawPackKeep(s as any, opts.keep ?? []);
    await s.bot.closeBank();
    return { smithing: s.sdk.getSkill('Smithing')?.baseLevel ?? 0, bronzeBars: bronzeMade, ironOres: ores, ironBars: iron, ticks: s.tick() - start };
}

if (import.meta.main) {
    const name = process.argv[2];
    if (!name) {
        console.error('RESULT fail smith-unlock usage: smith-unlock <account>');
        process.exit(1);
    }
    const keep = parsePackKeep(process.env.PACK_KEEP);
    const s = await openBot(name);
    try {
        const receipt = await smithUnlock(s, { teleport: process.env.UNLOCK_TELEPORT === '1', superheat: process.env.UNLOCK_SUPERHEAT === '1', bucket: process.env.UNLOCK_BUCKET === '1', keep });
        const ok = await settle([s], true, `smith-unlock ${JSON.stringify(receipt)}`);
        console.log(`RESULT ${ok ? 'ok' : 'fail'} smith-unlock ${JSON.stringify(receipt)}`);
        if (!ok) process.exitCode = 1;
    } catch (err) {
        await settle([s], false, String(err));
        console.error(`RESULT fail smith-unlock ${String(err)}`);
        process.exitCode = 1;
    }
}

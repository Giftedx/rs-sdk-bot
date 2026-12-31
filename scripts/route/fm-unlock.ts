// Firemaking 30 for a strict solo account (planner row fm-30-unlock): Sea Slug needs it, and the firemaking worker
// refuses willow logs below it (firemakingPreflight, packages/workers/src/bank-artisan/firemaking.ts), so fm-willows
// waits for it. No row banks normal logs, so the account chops its own at the normal trees beside the Draynor bank with
// the best axe it owns, then the firemaking order worker (runFiremaking) burns them on the Draynor lines with the
// tinderbox from the pack or the bank.
// A normal log gives 1,000 Firemaking XP (firemaking.obj productexp 400 tenths, at the server's 25x), so Firemaking 30
// (7,345 XP, packages/core/src/xp-curve.ts) is 8 logs from none.
// Tree Gnome Village asks for six logs, and the spawns near it held two or three for each live account, which then
// waited for a respawn. So the row can leave six in the pack while that quest is open (FM_UNLOCK_SPARE_LOGS) and end with the
// pack of the next rows at the Draynor bank (FM_UNLOCK_KEEP). FM_UNLOCK_WATERFALL=1 goes on to Ned and Betty for the rope and
// the earth runes of Waterfall Quest, on the way to Doric's clay (quest/passing-stops.ts waterfallKitStop). The pack then also
// brings the mind and body runes that pay when the shelf at Betty's is low (bettyPurse). FM_UNLOCK_CHEESE=1 takes the cheese of
// Witch's House there too. The cheese is the fifteenth item of the pack. With fewer than 14 free slots the sweep of Doric's
// Quest banks the rope, which costs 288 ticks up to the end of Waterfall Quest (hosted run 51767230945), so the setting needs
// the three ores of Doric in sweep-plan.ts INPUTS_BEFORE_GIVES: with them the cheese costs 25 ticks (hosted run 51768237742).
// The bread stays on the list: that sweep fetches a loaf that is in the bank (hosted run 51767738317).
// The four logs on the top floor of Lumbridge Castle do not help: the stairs cost 65 ticks and four chopped logs 57 (hosted run
// 51753653882).
// Bench: extra:fm-30-kitchen-spare beside extra:fm-30-kitchen-plain, extra:sweep-doric-row-carry beside
// extra:sweep-doric-row-live for the sorted pack, extra:first-rows-carry beside extra:first-rows-plan for all rows from Lumbridge
// to Tree Gnome Village, and a start after a stop: extra:fm-30-resume-chop, extra:fm-30-resume-burn.
// Usage: bun scripts/route/fm-unlock.ts <account> [level=30]   Env: CAP (default 2000 ticks for the burn),
//   FM_UNLOCK_SPARE_LOGS=6, FM_UNLOCK_KEEP=946,1265,1511,995 (logistics/stage-kit.ts STAGE_KEEP), FM_UNLOCK_WATERFALL=1,
//   FM_UNLOCK_CHEESE=1. Level 1 cuts the spare logs and lights no fire.
import { withdrawManyFast } from '../../packages/core/src/bank-fast';
import { ensureBankOpen } from '../../packages/core/src/bank-trip';
import { openBot, settle } from '../../packages/core/src/bot';
import { depositPack } from '../../packages/core/src/deposit';
import type { Session } from '../../packages/core/src/inprocess';
import { stoodIdle, waitTicks, waitUntil } from '../../packages/core/src/ticks';
import { xpForLevel } from '../../packages/core/src/xp-curve';
import { isItemStackable } from '../../packages/workers/src/bank-artisan/catalog';
import { DRAYNOR_SITE, LOGS, TINDERBOX, firemakingOptions, runFiremaking, type FiremakingSite } from '../../packages/workers/src/bank-artisan/firemaking';
import { parseStageKeep } from '../../packages/workers/src/logistics/stage-kit';
import { sessionWalker, walkPath, type PathPoint } from '../../packages/core/src/walk';
import { bettyPurse, montaiWantsLogs, routeHandle, waterfallKitStop } from '../../packages/workers/src/quest/passing-stops';
import { walk } from './smith-unlock';
import { countById } from '../../packages/core/src/inventory-count';

export const NORMAL_LOG_XP = 1000;
export const KNIFE = 946;
const COINS = 995;
// Bronze to rune (axes.obj); the best one held is the one the server uses (woodcut.rs2 woodcutting_axe_checker).
export const AXES = [1351, 1349, 1353, 1361, 1355, 1357, 1359];
export const DRAYNOR_BANK = { x: 3092, z: 3243, level: 0 };
// The two normal trees west of the Draynor bank (3083,3242 and 3086,3243, maps/m48_50.jm2 loc 1278). East of Draynor,
// jail guards spawn at 3109,3237 / 3120,3238 / 3121,3249 / 3127,3248 (draynor.npc huntrange=5 and no wanderrange, so the
// NpcType.ts default 5: reach 10, danger/catalog.ts).
export const TREE_STAND = { x: 3085, z: 3244, level: 0 };
// Dense agro-free normal-tree cluster directly on the Lumbridge -> Draynor road (9 trees in 3180..3196, 3230..3242,
// outside bear 3176,3223 wander+hunt z<=3228 and giant spider 3200,3238 x>=3199). Hosted probe 50680600772 put the
// cluster north of the road (3184,3255): 50 more ticks before the first burn on seed 7.
export const LUMBRIDGE_WEST_TREES = { x: 3192, z: 3234, level: 0 };
// Safe burn start on DRAYNOR_SITE row 0 (z=3248, west of jail guards x>=3109 and north of dark wizards z<=3238);
// burning 8 logs finishes at 3087,3248, 5 tiles north of Draynor Bank for the next row.
export const DRAYNOR_BURN_START = { x: 3094, z: 3248, level: 0 };
// North-road corridor from LUMBRIDGE_WEST_TREES to DRAYNOR_BURN_START staying north of jail guards (spawns z<=3249,
// reach 10: z<=3259).
// The straight walk passed 3121,3249 / 3127,3248 and drew a guard onto the burn line (probe 50678059686 seed 8: 120 ticks).
// From 3182,3233 the corridor is 92 tiles against 88 straight.
export const DRAYNOR_NORTH_BURN_ROUTE: readonly PathPoint[] = [
    { x: 3128, z: 3264, tol: 3 },
    { x: 3104, z: 3262, tol: 2 },
    { x: DRAYNOR_BURN_START.x, z: DRAYNOR_BURN_START.z, tol: 1 },
];
const DRAYNOR_TREE_MAX_X = 3106;
// Draynor trees east of the bank stand inside the 3109,3237 guard's reach (3099,3242 and 3099,3247 chop stands are 8 and 9
// tiles away); north of z 3250 every chop stand is 12 or more tiles from all four guards.
const draynorTreeSafe = (t: { x: number; z: number }) => t.x <= 3095 || (t.x <= DRAYNOR_TREE_MAX_X && t.z >= 3250);
const ROUNDS = 3;

export interface ChopZone {
    name: 'lumbridge-west' | 'lumbridge-south' | 'draynor' | 'knife-log';
    stand: { x: number; z: number; level: number };
    allowsTree: (t: { x: number; z: number }) => boolean;
    primaryTree: (t: { x: number; z: number }) => boolean;
    scoreTree: (t: { x: number; z: number; distance: number }, player?: { worldX: number; worldZ: number } | null) => number;
}

const cheb = (a: { x: number; z: number }, b: { x: number; z: number }) =>
    Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));

// Twelve normal trees between the graveyard of Lumbridge and the swamp, for a new account that goes on to the swamp. Each is 15
// tiles or more from the goblins (3183..3197, 3244..3250), who took 6 of 10 hitpoints at LUMBRIDGE_WEST_TREES (route chain
// 52923710648 seed 8), 11 or more from the giant spiders, and out of the reach of the bear (x 3182 and lower).
export const LUMBRIDGE_SOUTH_TREES: ChopZone = {
    name: 'lumbridge-south',
    stand: { x: 3194, z: 3225, level: 0 },
    primaryTree: t => t.x >= 3185 && t.x <= 3196 && t.z >= 3213 && t.z <= 3229,
    allowsTree: t => t.x >= 3185 && t.x <= 3196 && t.z >= 3213 && t.z <= 3229,
    scoreTree: t => t.distance,
};

// When starting east of Draynor (e.g. Lumbridge graveyard after The Restless Ghost), chop on the direct road west
// instead of walking past Draynor Bank and wandering north of Draynor for 8 sparse trees.
export function selectChopZone(p?: { worldX: number; worldZ: number; level: number } | null): ChopZone {
    if (p && p.level === 0 && p.worldX >= 3130 && p.worldZ >= 3180 && p.worldZ <= 3270) {
        return {
            name: 'lumbridge-west',
            stand: LUMBRIDGE_WEST_TREES,
            // z >= 3231: the bear at 3176,3223 reaches 3170..3182 up to z 3229 (danger catalog), so no chop stand south of 3230.
            primaryTree: t => t.x >= 3180 && t.x <= 3196 && t.z >= 3231 && t.z <= 3242,
            allowsTree: t => t.x >= 3180 && t.x <= 3198 && t.z >= 3231 && t.z <= 3249,
            scoreTree: (t, cur) => t.distance + (cur ? Math.max(0, t.x - cur.worldX) * 0.35 : 0),
        };
    }
    return {
        name: 'draynor',
        stand: TREE_STAND,
        primaryTree: t => draynorTreeSafe(t) && t.z <= 3258,
        allowsTree: draynorTreeSafe,
        scoreTree: t => t.distance + 0.5 * cheb(t, DRAYNOR_BURN_START),
    };
}

export function pickChopTree<T extends { name: string; x: number; z: number; distance: number; reachable?: boolean; optionsWithIndex: { text: string; opIndex: number }[] }>(
    locs: readonly T[],
    zone: ChopZone,
    player?: { worldX: number; worldZ: number } | null,
): T | undefined {
    const valid = locs.filter(l => /^tree$/i.test(l.name) && zone.allowsTree(l) && l.reachable !== false && l.optionsWithIndex.some(o => /chop/i.test(o.text)));
    const primary = valid.filter(l => zone.primaryTree(l));
    const pool = primary.length ? primary : valid;
    return pool.sort((a, b) => zone.scoreTree(a, player) - zone.scoreTree(b, player))[0];
}

// The normal logs that lift the Firemaking XP held to the level.
export const logsFor = (xp: number, level = 30) => Math.max(0, Math.ceil((xpForLevel(level) - xp) / NORMAL_LOG_XP));

const held = (s: Session, id: number) => countById(s.sdk.getInventory(), id);
const fmXp = (s: Session) => s.sdk.getSkillXp('Firemaking') ?? 0;
export const hasAxe = (s: Session) => AXES.some(id => held(s, id) > 0 || s.sdk.getEquipment().some(e => e.id === id));

// Pack slots the chop needs: one a log still to cut, one for a banked axe, and one for a banked tinderbox.
export const freeSlotsShort = (
    packLength: number,
    logsHeld: number,
    want: number,
    axeHeld: boolean,
    tinderboxHeld = true,
) =>
    Math.max(0, Math.max(0, want - logsHeld) + (axeHeld ? 0 : 1) + (tinderboxHeld ? 0 : 1) - (28 - packLength));

// One Draynor bank stop, only when it is needed: it banks what the chop and the burn do not use when the pack is too
// full for the logs (the knight thieving stint before this row fills it: route run 47656663895 seed 9 stopped "pack full
// at 6 of 8 logs"), and it takes the best axe when the pack and the worn items hold none.
/**
 * Logs to hold before the burn: with a knife one log stays for the 3-tick mining of the next row (knife-reset.ts), which
 * does not use it up, so it is one of the spare logs of a later quest.
 */
export const chopGoal = (want: number, knifeHeld: boolean, spare = 0): number => want + Math.max(spare, knifeHeld ? 1 : 0);

export interface FmUnlockKit {
    /** Logs that stay in the pack after the burn. */
    spareLogs: number;
    /** What the pack keeps at the Draynor bank after the burn; null leaves the pack as it is. */
    keep: ReadonlyMap<number, number> | null;
    /** The rope and the earth runes of Waterfall Quest after the burn. */
    waterfall: boolean;
    /** With waterfall: the cheese of Witch's House on the same way. */
    cheese: boolean;
}
export function fmUnlockKit(env: Readonly<Record<string, string | undefined>> = process.env): FmUnlockKit {
    const spareLogs = Number(env.FM_UNLOCK_SPARE_LOGS ?? 0);
    if (!Number.isSafeInteger(spareLogs) || spareLogs < 0 || spareLogs > 14) throw Error('invalid FM_UNLOCK_SPARE_LOGS');
    return { spareLogs, keep: env.FM_UNLOCK_KEEP ? parseStageKeep(env.FM_UNLOCK_KEEP) : null, waterfall: env.FM_UNLOCK_WATERFALL === '1', cheese: env.FM_UNLOCK_CHEESE === '1' };
}

/** Starter gear that can be worn to free pack slots for logs: sword, shield, bronze arrows. */
const STARTER_WEAR = [{ id: 1277, slot: 3 }, { id: 1171, slot: 5 }, { id: 882, slot: 13 }];
/** The starter gear that a pack `short` slots too full puts on, none on an occupied slot. */
export const starterWear = (short: number, pack: readonly { id: number }[], worn: readonly { slot: number }[]): number[] =>
    short > 0 ? STARTER_WEAR.filter(w => pack.some(i => i.id === w.id) && !worn.some(e => e.slot === w.slot)).map(w => w.id).slice(0, short) : [];

// Clear east-west road beside LUMBRIDGE_WEST_TREES (3192,3234); burning 1 held log here frees a slot while advancing Firemaking.
const LUMBRIDGE_WEST_SITE: FiremakingSite = {
    name: 'Lumbridge west',
    bank: DRAYNOR_BANK,
    rows: [{ z: 3235, sx: 3196, ex: 3188 }, { z: 3236, sx: 3196, ex: 3188 }],
    localEntry: true,
};

/** The shrimps of the tutorial: an account that took no hit still holds them, and a bite frees one more slot. */
const SHRIMPS = 315;

/** How many of a kept item the pack holds after the bank stop: the spare logs, a whole stack, one of each other item, and none of
 *  what the account wears. */
export const kitTarget = (id: number, spareLogs: number, worn: readonly { id: number }[]): number =>
    worn.some(e => e.id === id) ? 0 : id === LOGS.normal.id ? spareLogs : isItemStackable(id) ? Infinity : 1;

type CountOf = (id: number) => number;
/** The moves at the bank for the ids that stay in the pack, `keep` and the runes for Betty: what comes out, and what goes in of
 *  the runes that the bank must hold after it. */
export function kitMoves(keep: ReadonlyMap<number, number>, purse: ReturnType<typeof bettyPurse>, spareLogs: number, bank: CountOf, pack: CountOf, worn: readonly { id: number }[]) {
    const leave = (id: number) => purse.find(p => p.id === id)?.leave ?? 0, ids = [...new Set([...keep.keys(), ...purse.map(p => p.id)])];
    return {
        ids: new Set(ids),
        take: ids.map(id => ({ id, amount: Math.min(bank(id) - leave(id), kitTarget(id, spareLogs, worn) - pack(id)) })).filter(i => i.amount > 0),
        give: purse.filter(p => bank(p.id) < p.leave && bank(p.id) + pack(p.id) > p.leave).map(p => ({ id: p.id, amount: p.leave - bank(p.id) })),
    };
}

/** The Draynor bank stop after the burn: the pack keeps `keep` and takes what the bank holds of it, so a pack that went to the
 *  bank before the chop comes back. A bank that stays closed or refuses a deposit costs no row its result. */
async function bankKit(s: Session, keep: ReadonlyMap<number, number>, spareLogs: number, purse: ReturnType<typeof bettyPurse>) {
    const t0 = s.tick();
    for (const e of s.sdk.getEquipment()) if (STARTER_WEAR.some(w => w.id === e.id) && !keep.has(e.id)) await s.direct({ type: 'useEquipmentItem', slot: e.slot, optionIndex: 1, reason: 'SDK' });
    const open = await ensureBankOpen(s as any, { targetBank: DRAYNOR_BANK, boundsRadius: 4, requireObservation: true });
    if (!open.ok) return console.log(`FM_UNLOCK_KIT ${JSON.stringify({ ok: false, why: open.message ?? 'bank closed', ticks: s.tick() - t0 })}`);
    let banked = 0, why: string | undefined;
    try {
        const rows = s.sdk.getState()?.bank?.items ?? [], moves = kitMoves(keep, purse, spareLogs, id => countById(rows, id), id => held(s, id), s.sdk.getEquipment());
        banked = await depositPack(s, i => moves.ids.has(i.id));
        if (moves.take.length) await withdrawManyFast(s, moves.take);
        // One click, in the tick that closes the bank.
        for (const { id, amount } of moves.give) await s.direct({ type: 'bankDeposit', slot: s.sdk.getInventory().find(i => i.id === id)!.slot, amount, reason: 'SDK' });
    } catch (err) { why = String(err); }
    await s.bot.closeBank();
    for (const w of STARTER_WEAR) {
        if (!keep.has(w.id) || s.sdk.getEquipment().some(e => e.slot === w.slot)) continue;
        const item = s.sdk.getInventory().find(i => i.id === w.id);
        if (item) await s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: 2, reason: 'SDK' });
    }
    console.log(`FM_UNLOCK_KIT ${JSON.stringify({ ok: !why, ...(why ? { why } : {}), banked, pack: s.sdk.getInventory().length, logs: held(s, LOGS.normal.id), coins: held(s, COINS), ticks: s.tick() - t0 })}`);
}

export async function starterRoom(s: Session, short: () => number, extraRoom = 0) {
    // The pack can update a tick after the worn slots. Retry only gear still in the pack with a free slot.
    // Eating twice costs food, and an impossible fit needs the bank regardless.
    for (let attempt = 0; attempt < 2 && short() > 0; attempt++) {
        const need = short();
        const wear = starterWear(need, s.sdk.getInventory(), s.sdk.getEquipment());
        const bite = attempt === 0 && need === wear.length + 1 && held(s, SHRIMPS) > 0;
        if (!bite && (wear.length === 0 || wear.length + extraRoom < need)) return;
        const target = Math.max(0, need - (bite ? wear.length + 1 : wear.length));
        for (const id of bite ? [...wear, SHRIMPS] : wear) {
            const item = s.sdk.getInventory().find(i => i.id === id);
            if (item) await s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: id === SHRIMPS ? 1 : 2, reason: 'SDK' });
        }
        if (await waitUntil(s, () => short() <= target, { timeoutTicks: 3 })) return;
    }
}

async function prepare(s: Session, level: number, goalFor: () => number, kit: FmUnlockKit): Promise<number> {
    const short = () => freeSlotsShort(s.sdk.getInventory().length, held(s, LOGS.normal.id), goalFor(), hasAxe(s), held(s, TINDERBOX) > 0);
    const burnable = () => (hasAxe(s) && held(s, TINDERBOX) > 0 && selectChopZone(s.sdk.getState()?.player).name === 'lumbridge-west')
        ? Math.min(held(s, LOGS.normal.id), logsFor(fmXp(s), level))
        : 0;
    let preBurnt = 0;
    if (kit.spareLogs) {
        await starterRoom(s, short, burnable());
        const toBurn = short();
        if (toBurn > 0 && toBurn <= burnable()) {
            try {
                const o = firemakingOptions({ TARGET_LEVEL: String(level), LOG: 'normal', TOOL_BUDGET: '0', PACK_ONLY: '1', CAP: '80', MAX_LOGS: String(toBurn), KEEP_LOGS: '1' });
                const r = await runFiremaking(s, o, LUMBRIDGE_WEST_SITE);
                preBurnt = r.logsBurnt ?? 0;
                console.log(`FM_UNLOCK_PREBURN ${JSON.stringify({ want: toBurn, ok: r.ok, logs: preBurnt, short: short() })}`);
            } catch (err) {
                console.log(`FM_UNLOCK_PREBURN ${JSON.stringify({ want: toBurn, ok: false, error: String(err), short: short() })}`);
            }
        }
    }
    if (hasAxe(s) && held(s, TINDERBOX) > 0 && short() === 0) return preBurnt;
    const want = goalFor();
    await walk(s, DRAYNOR_BANK, 'Draynor bank');
    if (!(await ensureBankOpen(s as any, { targetBank: DRAYNOR_BANK, boundsRadius: 4 })).ok) throw Error('Draynor bank did not open');
    if (short() > 0) {
        const banked = await depositPack(s, i => AXES.includes(i.id) || i.id === TINDERBOX || i.id === LOGS.normal.id || i.id === KNIFE);
        await waitUntil(s, () => short() === 0, { timeoutTicks: 4 });
        console.log(`FM_UNLOCK_BANK ${JSON.stringify({ banked, pack: s.sdk.getInventory().length, want })}`);
        if (short() > 0) throw Error(`pack still ${s.sdk.getInventory().length} of 28 after the bank stop`);
    }
    if (!hasAxe(s)) {
        const rows = s.sdk.getState()?.bank?.items ?? [];
        const row = [...AXES].reverse().map(id => rows.find(i => i.id === id)).find(Boolean);
        if (!row) throw Error('no axe in the pack or the bank');
        if (!(await s.bot.withdrawItem(row, 1)).success) throw Error('axe withdraw refused');
        await waitUntil(s, () => hasAxe(s), { timeoutTicks: 4 });
    }
    // The tinderbox comes before the optional knife check so knife withdrawal counts the tinderbox slot.
    const tinder = s.sdk.getState()?.bank?.items.find(i => i.id === TINDERBOX);
    // Without one the burn refuses each log after the chop, and the result names no tool for the row runner.
    if (!tinder && held(s, TINDERBOX) === 0) throw Error('no tinderbox in the pack or the bank');
    if (tinder && held(s, TINDERBOX) === 0) {
        await s.bot.withdrawItem(tinder, 1);
        await waitUntil(s, () => held(s, TINDERBOX) > 0, { timeoutTicks: 4 });
    }
    // Withdraw the knife when banked (and a normal log remains or a free slot) so firemaking pre-arms the first fire.
    const knife = s.sdk.getState()?.bank?.items.find(i => i.id === KNIFE);
    if (knife && held(s, KNIFE) === 0 && s.sdk.getInventory().length + Math.max(0, want - held(s, LOGS.normal.id)) < 28) {
        await s.bot.withdrawItem(knife, 1);
    }
    await s.bot.closeBank();
    return preBurnt;
}

// Chops normal logs until `want` are held. A felled tree stands as a stump a while; the next one takes over.
// Each early log is a Woodcutting level, and the level-up dialog stops the chop, so the loop closes the dialog in the
// tick it opens and clicks the tree again (bot.chopTree waits 30 s for a log that the open dialog stops).
export async function chop(s: Session, want: number, zone = selectChopZone(s.sdk.getState()?.player)) {
    if (held(s, LOGS.normal.id) >= want) return;
    const p0 = s.sdk.getState()?.player;
    if (!p0 || p0.level !== zone.stand.level || cheb({ x: p0.worldX, z: p0.worldZ }, zone.stand) > 10) {
        await walk(s, zone.stand, zone.name === 'lumbridge-west' ? 'Lumbridge west trees' : zone.name === 'lumbridge-south' ? 'Lumbridge south trees' : zone.name === 'knife-log' ? 'trees for a knife log' : 'Draynor trees');
    }
    const nextTree = () => pickChopTree(s.sdk.getState()?.nearbyLocs ?? [], zone, s.sdk.getState()?.player);
    let misses = 0;
    while (held(s, LOGS.normal.id) < want) {
        if (s.sdk.getInventory().length >= 28) throw Error(`pack full at ${held(s, LOGS.normal.id)} of ${want} logs`);
        if (s.sdk.getState()?.modalOpen) await s.direct({ type: 'closeModal', reason: 'SDK' });
        const tree = nextTree();
        if (!tree) {
            if (!await waitUntil(s, () => !!nextTree(), { timeoutTicks: 60 })) throw Error(`no normal tree in ${zone.name} grew back in 60 ticks`);
            continue;
        }
        const op = tree.optionsWithIndex.find(o => /chop/i.test(o.text))!.opIndex;
        const before = held(s, LOGS.normal.id);
        const hadDlg = Boolean(s.sdk.getDialog()?.isOpen);
        const sendTick = s.tick();
        const sent = await s.sdk.sendInteractLoc(tree.x, tree.z, tree.id, op);
        if (!sent.success) throw Error(`chop refused at ${tree.x},${tree.z}: ${sent.message}`);
        const standing = () => (s.sdk.getState()?.nearbyLocs ?? []).some(l => l.x === tree.x && l.z === tree.z && l.id === tree.id);
        const idle = stoodIdle(s);
        await waitUntil(
            s,
            st => held(s, LOGS.normal.id) > before || (Boolean(st.dialog?.isOpen) && (!hadDlg || s.tick() > sendTick)) || !standing() || idle(),
            { timeoutTicks: 40 },
        );
        const got = held(s, LOGS.normal.id) > before;
        const dlgOpen = Boolean(s.sdk.getDialog()?.isOpen) && (!hadDlg || s.tick() > sendTick);
        console.log(`FM_UNLOCK_CHOP ${JSON.stringify({ tree: `${tree.x},${tree.z}`, got, logs: held(s, LOGS.normal.id), want, dialog: dlgOpen })}`);
        if (got || dlgOpen) { misses = 0; continue; }
        if (++misses >= 6) throw Error(`6 chops in a row gave no log, the last at ${tree.x},${tree.z}`);
        await waitTicks(s, 1);
    }
}

/** From the trees to the burn line beside the Draynor bank, north of the jail guards. */
async function toDraynor(s: Session): Promise<void> {
    const p = s.sdk.getState()?.player;
    if (!p || p.level === DRAYNOR_BURN_START.level && cheb({ x: p.worldX, z: p.worldZ }, DRAYNOR_BURN_START) <= 16) return;
    if (p.level === 0 && p.worldX >= 3130 && p.worldZ >= 3220 && p.worldZ <= 3275) {
        const walked = await walkPath(await sessionWalker(s), [...DRAYNOR_NORTH_BURN_ROUTE], { maxTicks: 180 });
        if (walked.ok) return;
    }
    await walk(s, DRAYNOR_BURN_START, 'Draynor burn line');
}

export async function fmUnlock(s: Session, level = 30, cap = 2000, settings = fmUnlockKit()) {
    const start = s.tick(), xp0 = fmXp(s), q = routeHandle(s);
    const kit = montaiWantsLogs(q) ? settings : { ...settings, spareLogs: 0 };
    let burnt = 0;
    // Level 1 asks for no fire: the row then cuts the spare logs on the road and goes on to the bank.
    const logsOnly = level <= 1 && held(s, LOGS.normal.id) < kit.spareLogs;
    if (logsOnly) {
        await prepare(s, level, () => kit.spareLogs, kit);
        await chop(s, kit.spareLogs);
        await toDraynor(s);
    }
    for (let round = 0; round < ROUNDS && logsFor(fmXp(s), level) > 0; round++) {
        // Spare logs in the bank come out at the stop after the burn (bankKit).
        const spare = kit.spareLogs - (kit.keep ? countById(s.bankView?.() ?? [], LOGS.normal.id) : 0);
        const goalFor = () => chopGoal(logsFor(fmXp(s), level), held(s, KNIFE) > 0, spare);
        burnt += await prepare(s, level, goalFor, kit);
        const want = logsFor(fmXp(s), level);
        if (want <= 0) break;
        const goal = goalFor();
        await chop(s, goal);
        await toDraynor(s);
        const o = firemakingOptions({ TARGET_LEVEL: String(level), LOG: 'normal', TOOL_BUDGET: '0', PACK_ONLY: '1', CAP: String(cap), ...(kit.spareLogs ? { MAX_LOGS: String(want), KEEP_LOGS: '1' } : {}) });
        const r = await runFiremaking(s, o, DRAYNOR_SITE);
        burnt += r.logsBurnt ?? 0;
        console.log(`FM_UNLOCK_BURN ${JSON.stringify({ round, want, ok: r.ok, stop: r.stop, level: r.level, logs: r.logsBurnt, failure: r.failure, refused: r.refused })}`);
    }
    if (kit.keep && (burnt > 0 || logsOnly)) await bankKit(s, kit.keep, kit.spareLogs, kit.waterfall ? bettyPurse(q) : []);
    const lvl = s.sdk.getSkill('Firemaking')?.baseLevel ?? 0;
    if (kit.waterfall && lvl >= level) await waterfallKitStop(q, kit.cheese);
    return { ok: lvl >= level, firemaking: lvl, xp: fmXp(s) - xp0, logsBurnt: burnt, ticks: s.tick() - start };
}

if (import.meta.main) {
    const [account, level = '30'] = process.argv.slice(2);
    if (!account) { console.log('RESULT fail usage: bun scripts/route/fm-unlock.ts <account> [level]'); process.exit(2); }
    const s = await openBot(account);
    try {
        const r = await fmUnlock(s, Number(level), Number(process.env.CAP ?? 2000));
        const ok = await settle([s], r.ok, `fm-unlock ${JSON.stringify(r)}`);
        console.log(`RESULT ${ok ? 'ok' : 'fail'} fm-unlock ${JSON.stringify(r)}`);
        if (!ok) process.exitCode = 1;
    } catch (err) {
        await settle([s], false, String(err));
        console.error(`RESULT fail fm-unlock ${String(err)}`);
        process.exitCode = 1;
    }
}

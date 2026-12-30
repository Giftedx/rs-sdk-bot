// Strict Agility potion(4) (3032) maker for Tai Bwo Wannai Trio (planner row qp-mid-skilling).
// Earns 6 Brimhaven Agility Arena tickets -> buys 2x Toadflax (2998) -> gets 2x Vial of water (227): owned empty vials
// (229) filled at the nearest sink, then the nearest seller (Jiminua before the boat leaves Karamja), then the Ardougne
// Chaos Druid Tower (Thieving >= 46) or Taverley Chaos Druids -> collects 2x Swamp toad (2150) at Gnome Stronghold ->
// brews 2x Agility potion(3) (3034) and decants them into Agility potion(4) (3032) -> banks at Ardougne North Bank.
// Usage: bun scripts/route/tbwt-agility-potion.ts <account> [legs]
// `legs` takes the 2 toad's legs alone, before Tribal Totem: the potion then needs no trip off Karamja.
// Bench: extra:tbwt-agility-potion-resume (live HaggisIron plan-66 logout state, inside the druid tower).
//        extra:tbwt-agility-potion-arena (live HaggisIron plan-66 retry 3: inside the agility arena, Tamayu holds the potion).
import { ensureBankOpen, withdrawBatchFast } from '../../packages/core/src/bank-trip';
import { accountOf, getWorld, openBot, settle } from '../../packages/core/src/bot';
import { depositPack } from '../../packages/core/src/deposit';
import { gameTextWatch } from '../../packages/core/src/game-messages';
import type { Session } from '../../packages/core/src/inprocess';
import { ledgerPhaseOf, setLedgerPhase } from '../../packages/core/src/ledger';
import { componentId } from '../../packages/core/src/logout';
import { journalText, readQuestJournalStage } from '../../packages/core/src/quest-journal';
import { questFlags } from '../../packages/core/src/quest-status';
import { foodTotalHeal } from '../../packages/core/src/sustain';
import { canSessionLootGroundItem } from '../../packages/core/src/loot';
import { hasIronmanLossGate } from '../../packages/core/src/ironman-loss-gate';
import { PROTECT, protectSessionPrayer } from '../../packages/core/src/prayer-guard';
import { waitTicks, waitUntil } from '../../packages/core/src/ticks';
import { goTo } from '../../packages/core/src/walk';
import { BRIMHAVEN_ARENA, inBrimhavenArena, inBrimhavenPit } from '../../packages/workers/src/agility/courses';
import { ARDY_DRUID_STAND, ardyDruidRoomWalk } from '../../packages/workers/src/gather/thieving';
import { createTaverleyTravel, runGenericCombatSession } from '../../packages/workers/src/combat/melee-gather';
import { countById } from '../../packages/core/src/inventory-count';
import { attachIronmanShopGuard } from '../../packages/workers/src/market/ironman-shop-guard';
import { buyFromShops, sellerBuy } from '../../packages/workers/src/quest/sweep-travel';
import { gatherItems } from '../../packages/core/src/gather';
import { fireMeleeWeapon } from '../../packages/workers/src/quest/sweep-plan';

export const VIAL_WATER = 227;
export const VIAL_EMPTY = 229;
export const COINS = 995;
export const SWAMP_TOAD = 2150;
export const TOADS_LEGS = 2152;
export const AGILITY_TICKET = 2996;
export const TOADFLAX = 2998;
export const TOADFLAX_UNF = 3002;
export const AGILITY_POT_4 = 3032;
export const AGILITY_POT_3 = 3034;

const DRAYNOR_BANK = { x: 3092, z: 3243, level: 0 } as const;
const FALADOR_WEST_BANK = { x: 2946, z: 3368, level: 0 } as const;
const ARDY_NORTH_BANK = { x: 2616, z: 3332, level: 0 } as const;
export const SHILO_BANK = { x: 2852, z: 2955, level: 0 } as const;
export const BRIMHAVEN_SHIP_FARE = 30;
// agilityarena_zones.rs2:135-146 (spikes), :175-186 (pressurepad), :225-236 (sawblades) run
// ~agility_exactmove(..., delay=0) followed by p_delay(0) before stat_advance(agility, ...).
// Because client input runs before script resumption each tick, landing on tick T keeps player.delayed=true
// through ticks T, T+1, and T+2; stat_advance arrives at the end of T+2 so the bot is free on tick T+3
// (T+2 for poisondarts :283-285).
export const BRIMHAVEN_TRAP_SETTLE_TICKS = 3;

export function brimhavenOnDestSide(
    p: { worldX: number; worldZ: number },
    ncx: number,
    ncz: number,
    dx: number,
    dz: number,
): boolean {
    return dx !== 0
        ? Math.abs(p.worldX - ncx) <= 4 && Math.abs(p.worldZ - ncz) <= 2
        : Math.abs(p.worldZ - ncz) <= 4 && Math.abs(p.worldX - ncx) <= 2;
}

export function brimhavenTrapSettled(xpBefore: number, xpNow: number, level: number, delayed = false): boolean {
    if (level < 3) return true;
    if (delayed) return false;
    return xpNow > xpBefore;
}

export async function settleBrimhavenTrapLanding(
    s: Session,
    xpBefore: number,
    wait: typeof waitUntil = waitUntil,
): Promise<boolean> {
    const curXp = () => s.sdk.getSkill('Agility')?.experience ?? xpBefore;
    const curLevel = () => s.sdk.getState()?.player?.level ?? 3;
    const curDelayed = () => Boolean((s.sdk.getState()?.player as { delayed?: boolean } | undefined)?.delayed);
    if (brimhavenTrapSettled(xpBefore, curXp(), curLevel(), curDelayed())) return true;
    return wait(s, () => brimhavenTrapSettled(xpBefore, curXp(), curLevel(), curDelayed()), { timeoutTicks: BRIMHAVEN_TRAP_SETTLE_TICKS });
}
const ARDY_PORT = { x: 2683, z: 3275, level: 0 } as const;
const BRIMHAVEN_PORT = { x: 2772, z: 3234, level: 0 } as const;
const GNOME_GATE_SOUTH = { x: 2461, z: 3381, level: 0 } as const;
const GNOME_GATE_NORTH = { x: 2461, z: 3386, level: 0 } as const;
const GNOME_SWAMP = { x: 2421, z: 3510, level: 0 } as const;

const FOODS = [385, 373, 379, 329, 333, 1891, 315, 361] as const;

// The best melee weapon in the bank that the account can wield, by the sweep's shared rule (sweep-plan fireMeleeWeapon).
// A private id list here missed the adamant sword that the quest sweep brings for the jogres.
function bankWeapon<T extends { id: number; count: number }>(s: Session, bankItems: readonly T[]): T | undefined {
    const level = (skill: string) => s.sdk.getSkill?.(skill)?.baseLevel ?? 1;
    const id = fireMeleeWeapon(bankItems.map(i => ({ id: i.id, count: i.count })), level);
    return id === undefined ? undefined : bankItems.find(i => i.id === id);
}

// Wields the weapon and logs a refusal, so a druid trip without a weapon shows in the log.
async function wieldWeapon(s: Session, id: number): Promise<boolean> {
    const item = s.sdk.getInventory().find(i => i.id === id);
    if (item) await s.bot.equipItem(item);
    const worn = await waitUntil(s, () => s.sdk.getEquipment().some(e => e.id === id), { timeoutTicks: 3 });
    if (!worn) console.log(`[TBWT_POT] WIELD_REFUSED ${JSON.stringify({ id, held: !!item })}`);
    return !!worn;
}

const TIMED_BLADE_EDGES = new Set(['0,3-0,4', '2,0-2,1', '2,3-3,3']);
// Handholds fail ~21% at Agility 61 (drops to level 0 pit, ~15t climb-out); rope/log/ledge/plank/lowwall/monkeybars/pillar_top pass ~99-100%.
const HANDHOLDS_EDGES = new Set(['0,1-0,2', '2,0-3,0', '2,4-3,4']);
const TRAP_EDGE_COST: Record<string, number> = {
    // Floor spikes (~70% pass at lv61; fail is a ~3t knockback, no pit fall)
    '0,2-0,3': 1.8, '1,0-1,1': 1.8, '3,2-4,2': 1.8,
    // Pressure pads (~62% pass at lv61; fail is a ~3t knockback, no pit fall)
    '1,3-1,4': 2.2, '3,1-4,1': 2.2, '3,3-4,3': 2.2,
    // Spinning sawblades (~55% pass at lv61; fail is a ~4t knockback, no pit fall)
    '1,1-2,1': 2.8, '1,3-2,3': 2.8, '2,2-2,3': 2.8,
    // Poison darts (~50% pass + 6t cutscene + -2 Agility drain)
    '1,2-2,2': 5.0, '2,1-3,1': 5.0, '3,2-3,3': 5.0,
};
// Near-side trigger tile right before inviswall_serverside for each trap edge.
function getTrapTrigger(gx: number, gz: number, nx: number, nz: number): { x: number; z: number; cost: number } | undefined {
    const k = edgeKey(gx, gz, nx, nz);
    const cost = TRAP_EDGE_COST[k];
    if (cost === undefined) return undefined;
    switch (k) {
        case '0,2-0,3': return gz < nz ? { x: 2761, z: 9573, cost } : { x: 2761, z: 9574, cost };
        case '1,0-1,1': return gz < nz ? { x: 2772, z: 9551, cost } : { x: 2772, z: 9552, cost };
        case '3,2-4,2': return gx < nx ? { x: 2799, z: 9568, cost } : { x: 2800, z: 9568, cost };
        case '1,3-1,4': return gz < nz ? { x: 2772, z: 9584, cost } : { x: 2772, z: 9585, cost };
        case '3,1-4,1': return gx < nx ? { x: 2799, z: 9557, cost } : { x: 2800, z: 9557, cost };
        case '3,3-4,3': return gx < nx ? { x: 2799, z: 9579, cost } : { x: 2800, z: 9579, cost };
        case '1,1-2,1': return gx < nx ? { x: 2777, z: 9557, cost } : { x: 2778, z: 9557, cost };
        case '1,3-2,3': return gx < nx ? { x: 2777, z: 9579, cost } : { x: 2778, z: 9579, cost };
        case '2,2-2,3': return gz < nz ? { x: 2783, z: 9573, cost } : { x: 2783, z: 9574, cost };
        case '1,2-2,2': return gx < nx ? { x: 2777, z: 9568, cost } : { x: 2778, z: 9568, cost };
        case '2,1-3,1': return gx < nx ? { x: 2788, z: 9557, cost } : { x: 2789, z: 9557, cost };
        case '3,2-3,3': return gz < nz ? { x: 2794, z: 9573, cost } : { x: 2794, z: 9574, cost };
    }
    return undefined;
}
const BLOCKED_EDGES = new Set(['0,2-1,2']);
const PLANK_IDS = new Set([3570, 3571, 3572]);
const ARDY_DRUID_WANT_LOOT = new Set([VIAL_WATER, 563, 203, 205, 207, 209, 211, 213, 215, 217, 219, 2485]);
const DRUID_IGNORE_LOOT_IDS = [
    199, 201, 205, 209, 211, 213, 215, 217, 219, // herbs (keep 203 tarromin for 47 mortton, 207 ranarr for 41 eadgar)
    231, 1617, 1619, 1621, 1623, 985, 987, // snape grass, uncuts, key halves
] as const;

function edgeKey(ax: number, az: number, bx: number, bz: number): string {
    return ax < bx || (ax === bx && az < bz) ? `${ax},${az}-${bx},${bz}` : `${bx},${bz}-${ax},${az}`;
}

/**
 * The next platform on the way to the centre while the arrow stands still, or undefined to stay. An arrow lasts 98 ticks and the
 * centre is at most four platforms from each pillar. A failed trap or handhold costs 3 to 15 ticks of a wait of about 50, but an
 * account that waits at 0,2, where each way out is one of them, can miss the next pillar. That ends the ticket chain: about 200 ticks.
 * Bench case: extra:tbwt-agility-potion-tickets.
 */
export function idlePlatform(gx: number, gz: number, blocked?: ReadonlySet<string>): { nx: number; nz: number } | undefined {
    const nxt = Math.abs(gx - 2) + Math.abs(gz - 2) >= 2 ? bfsNextPlatform(gx, gz, 2, 2, blocked) : undefined, ek = nxt ? edgeKey(gx, gz, nxt.nx, nxt.nz) : '';
    return TRAP_EDGE_COST[ek] === undefined && !HANDHOLDS_EDGES.has(ek) ? nxt : undefined;
}

export function bfsNextPlatform(sx: number, sz: number, tx: number, tz: number, blocked?: ReadonlySet<string>): { nx: number; nz: number } | undefined {
    if (sx === tx && sz === tz) return undefined;
    const dist = new Map<string, number>([[`${sx},${sz}`, 0]]);
    const prev = new Map<string, string>();
    const settled = new Set<string>();
    const dirs: Array<[number, number]> = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    while (dist.size > settled.size) {
        let curKey = '';
        let bestD = Infinity;
        for (const [k, d] of dist) {
            if (!settled.has(k) && d < bestD) { bestD = d; curKey = k; }
        }
        if (!curKey) break;
        if (curKey === `${tx},${tz}`) break;
        settled.add(curKey);
        const [cx, cz] = curKey.split(',').map(Number) as [number, number];
        for (const [dx, dz] of dirs) {
            const nx = cx + dx, nz = cz + dz;
            if (nx < 0 || nx > 4 || nz < 0 || nz > 4) continue;
            const ek = edgeKey(cx, cz, nx, nz);
            if (BLOCKED_EDGES.has(ek)) continue;
            const trapCost = TRAP_EDGE_COST[ek];
            // A spike or pressure pad knocks the player back one tile. Prefer a cheap bypass
            // but do not turn a failed roll into a circuit of the arena.
            const penalty = trapCost !== undefined && trapCost <= 2.2 ? 1.5 : 18;
            const w = (TIMED_BLADE_EDGES.has(ek) ? 1.0 : HANDHOLDS_EDGES.has(ek) ? 2.5 : trapCost !== undefined ? trapCost : 1.1) + (blocked?.has(ek) ? penalty : 0);
            const nk = `${nx},${nz}`;
            const nd = bestD + w;
            if (nd < (dist.get(nk) ?? Infinity)) {
                dist.set(nk, nd);
                prev.set(nk, curKey);
            }
        }
    }
    const targetKey = `${tx},${tz}`;
    if (!prev.has(targetKey)) return undefined;
    let cur = targetKey;
    while (prev.get(cur) !== `${sx},${sz}`) cur = prev.get(cur)!;
    const [nx, nz] = cur.split(',').map(Number);
    return { nx: nx!, nz: nz! };
}

function held(s: Session, id: number): number {
    return countById((s.sdk.getInventory() ?? []), id);
}

function banked(s: Session, id: number): number {
    return countById((s.sdk.getState()?.bank?.items ?? []), id);
}

function owned(s: Session, id: number): number {
    return held(s, id) + banked(s, id);
}

async function closeUi(s: Session) {
    const st = s.sdk.getState();
    if (st?.dialog?.isOpen || st?.interface?.isOpen) {
        await s.direct({ type: 'closeModal', reason: 'SDK' }).catch(() => {});
        await waitUntil(s, () => !s.sdk.getState()?.dialog?.isOpen && !s.sdk.getState()?.interface?.isOpen, { timeoutTicks: 4 });
    }
}

async function closeDialog(s: Session) {
    const st = s.sdk.getState();
    if (st?.dialog?.isOpen || st?.modalOpen) {
        await s.direct({ type: 'closeModal', reason: 'SDK' }).catch(() => {});
        await waitUntil(s, () => !s.sdk.getState()?.dialog?.isOpen && !s.sdk.getState()?.modalOpen, { timeoutTicks: 4 });
    }
}

async function walkToTile(s: Session, to: { x: number; z: number; level: number }, label: string, tol = 2) {
    const pos = () => s.sdk.getState()!.player!;
    const near = () => {
        const p = pos();
        return p.level === to.level && Math.max(Math.abs(p.worldX - to.x), Math.abs(p.worldZ - to.z)) <= tol;
    };
    if (near()) return;
    const prev = ledgerPhaseOf(s);
    setLedgerPhase(s, 'route-plan');
    try {
        const r = await goTo(s, await getWorld(), to, accountOf(s));
        if (!r.ok && !near()) throw Error(`${label}: ${r.detail ?? r.reason}`);
    } finally {
        setLedgerPhase(s, prev);
    }
}

async function talkDialog(s: Session, npcRe: RegExp, picks: readonly RegExp[], done: () => boolean, maxTicks = 40) {
    for (let t = 0; t < maxTicks && !done(); t++) {
        const dlg = s.sdk.getState()?.dialog;
        if (dlg?.isOpen) {
            const opts = dlg.options ?? [];
            const hit = opts.find(o => picks.some(re => re.test(o.text)));
            if (hit) {
                await s.sdk.sendClickDialog(hit.index);
            } else if (opts.length > 0) {
                await s.sdk.sendClickDialog(opts[0]!.index);
            } else {
                await s.sdk.sendClickDialog(0);
            }
            await waitTicks(s, 1);
            continue;
        }
        const npc = (s.sdk.getState()?.nearbyNpcs ?? []).filter(n => npcRe.test(n.name)).sort((a, b) => a.distance - b.distance)[0];
        if (!npc) {
            await waitTicks(s, 2);
            continue;
        }
        const op = npc.optionsWithIndex.find(o => /talk/i.test(o.text)) ?? npc.optionsWithIndex[0];
        if (op) await s.sdk.sendInteractNpc(npc.index, op.opIndex);
        await waitUntil(s, () => done() || !!s.sdk.getState()?.dialog?.isOpen, { timeoutTicks: 8 });
    }
    await closeUi(s);
}

async function charterShip(s: Session, npcRe: RegExp, fromPort: { x: number; z: number; level: number }, picks: readonly RegExp[], destCheck: () => boolean) {
    await walkToTile(s, fromPort, 'port', 3);
    await talkDialog(s, npcRe, picks, destCheck, 60);
    await waitUntil(s, destCheck, { timeoutTicks: 10 });
    if (!destCheck()) throw Error('ship crossing did not reach destination');
}

export function onKaramjaIsland(p: { worldX: number; worldZ: number; level: number }): boolean {
    // Karamja/Brimhaven sits at x=2700..2965 (Lumbridge Swamp shed is at x=3201,z=3169 — never confuse them).
    return p.worldX >= 2700 && p.worldX <= 2965 && p.worldZ >= 2880 && p.worldZ <= 3260 && p.level === 0;
}

export function hasShiloBankAccess(client: unknown): boolean {
    return (client as { membersAccount?: number } | null)?.membersAccount === 1 &&
        questFlags(client)?.some(q => q.name === 'Shilo Village' && q.state === 'complete') === true;
}

// Two-way Gnome Stronghold <-> Khazard/Village Spirit Tree access requires both Tree Gnome Village
// (%treequest = ^tree_complete) and The Grand Tree (%grandtree = ^grandtree_complete; spirit_tree.rs2:2,26,50).
export function hasSpiritTreeAccess(client: unknown): boolean {
    if ((client as { membersAccount?: number } | null)?.membersAccount !== 1) return false;
    const flags = questFlags(client);
    return flags?.some(q => q.name === 'Tree Gnome Village' && q.state === 'complete') === true
        && flags?.some(q => q.name === 'The Grand Tree' && q.state === 'complete') === true;
}

export function inGnomeStronghold(p: { worldX: number; worldZ: number }): boolean {
    return p.worldZ >= 3385 && p.worldX < 2500;
}

export function chooseTbwtInitialBank(
    p: { worldX: number; worldZ: number; level: number },
    coins: number,
    shiloUnlocked: boolean,
): { bank: { x: number; z: number; level: number }; sailToMainlandFirst: boolean } {
    if (onKaramjaIsland(p)) {
        // Shilo Village bank stays on Karamja (Hajedy cart from Brimhaven, Obli vials beside Vigroy cart back to
        // Brimhaven Agility Arena), saving ~200t vs sailing to Ardougne North Bank and back.
        if (shiloUnlocked) {
            return { bank: SHILO_BANK, sailToMainlandFirst: false };
        }
        if (coins >= BRIMHAVEN_SHIP_FARE) {
            return { bank: ARDY_NORTH_BANK, sailToMainlandFirst: true };
        }
        throw Error(`cannot leave Karamja for initial bank: need ${BRIMHAVEN_SHIP_FARE} coins (have ${coins}) or Shilo Village access`);
    }
    const bank = [DRAYNOR_BANK, FALADOR_WEST_BANK, ARDY_NORTH_BANK]
        .sort((a, b) => (Math.abs(a.x - p.worldX) + Math.abs(a.z - p.worldZ)) - (Math.abs(b.x - p.worldX) + Math.abs(b.z - p.worldZ)))[0]!;
    return { bank, sailToMainlandFirst: false };
}

export function chooseTbwtFinalBank(
    p: { worldX: number; worldZ: number; level: number },
    spiritTreeUnlocked: boolean,
): { bank: { x: number; z: number; level: number }; exitGnomeGateFirst: boolean } {
    // End at Ardougne North Bank (keeping sweep tbwt staging at 0 extra exit ticks; sweep.ts exits Stronghold on foot
    // before banking). With Spirit Tree access, skip the manual south-gate exit so goTo rides Stronghold -> Khazard.
    return {
        bank: ARDY_NORTH_BANK,
        exitGnomeGateFirst: inGnomeStronghold(p) && !spiritTreeUnlocked,
    };
}

async function ensureMainland(s: Session) {
    const p = s.sdk.getState()!.player!;
    if (onKaramjaIsland(p)) {
        await charterShip(
            s,
            /^customs officer$/i,
            BRIMHAVEN_PORT,
            [/can i journey on this ship/i, /search away/i, /^ok\.?$/i],
            () => (s.sdk.getState()?.player?.worldX ?? 9999) < 2700,
        );
    }
}

// wantToadflax 0 from inside the arena (or its pit) only leaves it: no ticket, no trade.
async function earnBrimhavenToadflax(s: Session, wantToadflax: number, stop: () => boolean, beforeSail?: () => Promise<void>, sail = true) {
    const pEnter = s.sdk.getState()!.player!;
    const inside = inBrimhavenArena(pEnter) || inBrimhavenPit(pEnter);
    if (!inside && pEnter.worldX < 2740) {
        await charterShip(
            s,
            /^captain barnaby$/i,
            ARDY_PORT,
            [/^yes please/i],
            () => (s.sdk.getState()?.player?.worldX ?? 0) >= 2750,
        );
    }
    if (!inside) await walkToTile(s, BRIMHAVEN_ARENA.clerkTile, 'agility arena entrance', 2);
    const arenaPaid = () => (((s.client as any)?.varServ?.[BRIMHAVEN_ARENA.varpId] ?? 0) & BRIMHAVEN_ARENA.paidBitMask) !== 0;
    if (!inside && !arenaPaid()) {
        await talkDialog(s, /^cap'n izzy/i, [/use the agility arena/i, /here's 200 coins/i], arenaPaid, 50);
    }

    {
        const hint = s.client as { hintType?: number; hintTileX?: number; hintTileZ?: number };
        if (!inside) {
            const down = (s.sdk.getState()?.nearbyLocs ?? []).find(l => l.id === BRIMHAVEN_ARENA.ladderDown.id) ?? BRIMHAVEN_ARENA.ladderDown;
            await s.direct({ type: 'interactLoc', x: down.x, z: down.z, locId: down.id, optionIndex: 1, reason: 'SDK' });
            await waitUntil(s, () => inBrimhavenArena(s.sdk.getState()!.player!), { timeoutTicks: 12 });
            if (!inBrimhavenArena(s.sdk.getState()!.player!)) throw Error('failed to enter Brimhaven arena');
        }

        const xs = BRIMHAVEN_ARENA.platformX;
        const zs = BRIMHAVEN_ARENA.platformZ;
        const toGrid = (wx = s.sdk.getState()!.player!.worldX, wz = s.sdk.getState()!.player!.worldZ) => {
            let gx = 0, gz = 0;
            for (let i = 1; i < 5; i++) {
                if (Math.abs(wx - xs[i]!) < Math.abs(wx - xs[gx]!)) gx = i;
                if (Math.abs(wz - zs[i]!) < Math.abs(wz - zs[gz]!)) gz = i;
            }
            return { gx, gz, cx: xs[gx]!, cz: zs[gz]! };
        };
        const onPlatform = (wx: number, wz: number, gx: number, gz: number) =>
            Math.abs(wx - xs[gx]!) <= 2 && Math.abs(wz - zs[gz]!) <= 2;
        const reachedDest = (p: { worldX: number; worldZ: number; animId?: number }, nx: number, nz: number, dx: number, dz: number) => {
            if (p.animId !== -1) return false;
            const ncx = xs[nx]!, ncz = zs[nz]!;
            if (onPlatform(p.worldX, p.worldZ, nx, nz)) return true;
            const g = toGrid(p.worldX, p.worldZ);
            return g.gx === nx && g.gz === nz && (dx !== 0
                ? Math.abs(p.worldX - ncx) <= 4 && Math.abs(p.worldZ - ncz) <= 2
                : Math.abs(p.worldZ - ncz) <= 4 && Math.abs(p.worldX - ncx) <= 2);
        };
        const getEdgeKind = (ax: number, az: number, bx: number, bz: number) => {
            const k = edgeKey(ax, az, bx, bz);
            return TIMED_BLADE_EDGES.has(k) ? 'plain' : TRAP_EDGE_COST[k] !== undefined ? 'trap' : 'obs';
        };
        const brokenPlanks = new Set<string>();
        const agilLv = s.sdk.getSkill('Agility')?.baseLevel ?? 1;
        let lastObsKey = '';
        let lastObsId = 0;
        const edgeCooldownUntil = new Map<string, number>();
        let taggedHint = '';
        const needTickets = Math.max(0, wantToadflax * 3 - held(s, TOADFLAX) * 3);
        const cantReachWatch = () => gameTextWatch(() => s.sdk.getState()?.gameMessages, /can't reach that/i);

        const pitOutIfNeeded = async () => {
            const p = s.sdk.getState()!.player!;
            if (inBrimhavenPit(p)) {
                if (lastObsKey && PLANK_IDS.has(lastObsId)) brokenPlanks.add(lastObsKey);
                const rope = (s.sdk.getState()?.nearbyLocs ?? [])
                    .filter(l => l.id === BRIMHAVEN_ARENA.climbRopeId && l.reachable !== false)
                    .sort((a, b) => a.distance - b.distance)[0];
                if (rope) {
                    await s.direct({ type: 'interactLoc', x: rope.x, z: rope.z, locId: rope.id, optionIndex: 1, reason: 'SDK' });
                    await waitUntil(s, () => inBrimhavenArena(s.sdk.getState()!.player!), { timeoutTicks: 12 });
                } else {
                    await waitTicks(s, 2);
                }
                return true;
            }
            return false;
        };

        const activeBlockedEdges = () => {
            const now = s.tick();
            const set = new Set<string>();
            for (const [k, until] of edgeCooldownUntil) {
                if (until > now) set.add(k);
                else edgeCooldownUntil.delete(k);
            }
            return set;
        };

        const waitNotDelayed = async () => {
            if ((s.sdk.getState()?.player as { delayed?: boolean } | undefined)?.delayed) {
                await waitUntil(s, () => !(s.sdk.getState()?.player as { delayed?: boolean } | undefined)?.delayed, { timeoutTicks: 10 });
            }
        };

        const stepToward = async (targetWx: number, targetWz: number) => {
            await waitNotDelayed();
            const { gx, gz, cx, cz } = toGrid();
            const tg = toGrid(targetWx, targetWz);
            const blocked = activeBlockedEdges();
            const next = bfsNextPlatform(gx, gz, tg.gx, tg.gz, blocked) ?? bfsNextPlatform(gx, gz, tg.gx, tg.gz);
            if (!next) {
                edgeCooldownUntil.clear();
                await waitTicks(s, 2);
                return;
            }
            const { nx, nz } = next;
            const ncx = xs[nx]!, ncz = zs[nz]!;
            const dx = nx - gx, dz = nz - gz;
            const kind = getEdgeKind(gx, gz, nx, nz);
            const curEdge = edgeKey(gx, gz, nx, nz);

            if (kind === 'plain') {
                // Step to near-side bridge edge before checking active blade (3567) so timedblade2 walkTo never trips on stale mid-bridge collision.
                const midX = (cx + ncx) >> 1;
                const midZ = (cz + ncz) >> 1;
                const nearX = cx + dx * 2;
                const nearZ = cz + dz * 2;
                const entryX = ncx - dx * 2;
                const entryZ = ncz - dz * 2;
                const bladeUp = () => (s.sdk.getState()?.nearbyLocs ?? []).some(
                    l => l.id === 3567 && Math.abs(l.x - midX) <= 1 && Math.abs(l.z - midZ) <= 1,
                );
                const pStart = s.sdk.getState()!.player!;
                if (Math.abs(pStart.worldX - nearX) + Math.abs(pStart.worldZ - nearZ) > 1) {
                    await s.direct({ type: 'walkTo', x: nearX, z: nearZ, running: true, reason: 'SDK' });
                    const pWait0 = s.tick() + 2;
                    await waitUntil(s, () => {
                        const p = s.sdk.getState()!.player!;
                        return Math.abs(p.worldX - nearX) + Math.abs(p.worldZ - nearZ) <= 1 || (s.tick() >= pWait0 && p.worldX === pStart.worldX && p.worldZ === pStart.worldZ && p.animId === -1 && !(p as any).delayed) || p.level < 3;
                    }, { timeoutTicks: 6 });
                }
                for (let b = 0; b < 4 && bladeUp(); b++) await waitTicks(s, 1);
                await waitNotDelayed();
                const pCross0 = s.sdk.getState()!.player!;
                await s.direct({ type: 'walkTo', x: entryX, z: entryZ, running: true, reason: 'SDK' });
                let retried = false;
                const tCross0 = s.tick();
                await waitUntil(s, () => {
                    const p = s.sdk.getState()!.player!;
                    if (!retried && s.tick() - tCross0 >= 2 && p.worldX === pCross0.worldX && p.worldZ === pCross0.worldZ && p.animId === -1 && !(p as any).delayed) return true;
                    return reachedDest(p, nx, nz, dx, dz) || p.level < 3;
                }, { timeoutTicks: 10 });
                const pMid = s.sdk.getState()!.player!;
                if (pMid.level === 3 && !reachedDest(pMid, nx, nz, dx, dz) && pMid.worldX === pCross0.worldX && pMid.worldZ === pCross0.worldZ && pMid.animId === -1 && !(pMid as any).delayed) {
                    for (let b = 0; b < 3 && bladeUp(); b++) await waitTicks(s, 1);
                    await waitNotDelayed();
                    await s.direct({ type: 'walkTo', x: entryX, z: entryZ, running: true, reason: 'SDK' });
                    await waitUntil(s, () => reachedDest(s.sdk.getState()!.player!, nx, nz, dx, dz) || s.sdk.getState()!.player!.level < 3, { timeoutTicks: 8 });
                }
                const pEnd = s.sdk.getState()!.player!;
                if (pEnd.level === 3 && !reachedDest(pEnd, nx, nz, dx, dz)) {
                    edgeCooldownUntil.set(curEdge, s.tick() + 30);
                } else {
                    edgeCooldownUntil.delete(curEdge);
                }
                return;
            }
            if (kind === 'trap') {
                const trig = getTrapTrigger(gx, gz, nx, nz);
                const walkTargetX = trig ? trig.x : ncx - dx * 2;
                const walkTargetZ = trig ? trig.z : ncz - dz * 2;
                const pTrap0 = s.sdk.getState()!.player!;
                let trapXp0 = s.sdk.getSkill('Agility')?.experience ?? 0;
                await s.direct({ type: 'walkTo', x: walkTargetX, z: walkTargetZ, running: true, reason: 'SDK' });
                const tTrap0 = s.tick();
                let trapMovedTick = tTrap0;
                let lastX = pTrap0.worldX, lastZ = pTrap0.worldZ;
                let trapRetried = false;
                let crossed = false;
                const trapWaitEnd = tTrap0 + 16;
                while (s.tick() < trapWaitEnd) {
                    const hit = await waitUntil(s, () => {
                        const p = s.sdk.getState()!.player!;
                        // Refresh baseline while still on the start side so trailing XP from a prior obstacle
                        // arriving mid-approach never short-circuits settleBrimhavenTrapLanding.
                        if (!brimhavenOnDestSide(p, ncx, ncz, dx, dz)) {
                            trapXp0 = s.sdk.getSkill('Agility')?.experience ?? trapXp0;
                        }
                        if (p.worldX !== lastX || p.worldZ !== lastZ || p.animId !== -1 || !!(p as any).delayed) trapMovedTick = s.tick();
                        lastX = p.worldX; lastZ = p.worldZ;
                        if (reachedDest(p, nx, nz, dx, dz)) { crossed = true; return true; }
                        if (p.level < 3) return true;
                        return !trapRetried && s.tick() - trapMovedTick >= 2 && p.animId === -1 && !(p as any).delayed;
                    }, { timeoutTicks: Math.max(1, trapWaitEnd - s.tick()) });
                    const p = s.sdk.getState()!.player!;
                    if (crossed || p.level < 3) break;
                    if (!trapRetried && s.tick() - trapMovedTick >= 2 && p.animId === -1 && !(p as any).delayed) {
                        trapRetried = true;
                        await s.direct({ type: 'walkTo', x: walkTargetX, z: walkTargetZ, running: true, reason: 'SDK' });
                        continue;
                    }
                    if (!hit) break;
                }
                const pAfter = s.sdk.getState()!.player!;
                if (crossed && pAfter.level === 3) {
                    edgeCooldownUntil.delete(curEdge);
                    await settleBrimhavenTrapLanding(s, trapXp0);
                } else if (pAfter.level === 3) {
                    if (pAfter.animId !== -1 || !!(pAfter as any).delayed) {
                        await waitUntil(s, () => {
                            const p = s.sdk.getState()!.player!;
                            return (p.animId === -1 && !(p as any).delayed) || p.level < 3;
                        }, { timeoutTicks: 10 });
                    }
                    if (reachedDest(s.sdk.getState()!.player!, nx, nz, dx, dz)) {
                        edgeCooldownUntil.delete(curEdge);
                        await settleBrimhavenTrapLanding(s, trapXp0);
                    } else {
                        edgeCooldownUntil.set(curEdge, s.tick() + 35);
                    }
                }
                return;
            }

            const pNow = s.sdk.getState()!.player!;
            const allNear = s.sdk.getState()?.nearbyLocs ?? [];
            const minX = Math.min(cx, ncx), maxX = Math.max(cx, ncx);
            const minZ = Math.min(cz, ncz), maxZ = Math.max(cz, ncz);
            const brokenPlankLocs = allNear.filter(l => l.id === 3576 && (dx !== 0 ? l.x > minX && l.x < maxX : l.z > minZ && l.z < maxZ));
            const obs = allNear
                .filter(l => BRIMHAVEN_ARENA.obstacleIds.has(l.id)
                    && l.reachable !== false
                    && agilLv >= (BRIMHAVEN_ARENA.obstacleMinLevel.get(l.id) ?? 1)
                    && !brokenPlanks.has(`${l.id}:${l.x},${l.z}`)
                    && !(PLANK_IDS.has(l.id) && brokenPlankLocs.some(b => (dx !== 0 ? b.z === l.z : b.x === l.x)))
                    // Exclude endpoints belonging to perpendicular edges (e.g. monkeybars 2793 vs pillar_top 2786..2791).
                    && (dx !== 0
                        ? l.x >= minX + 2 && l.x <= maxX - 2 && Math.abs(l.z - cz) <= 2
                        : l.z >= minZ + 2 && l.z <= maxZ - 2 && Math.abs(l.x - cx) <= 2))
                .sort((a, b) => (Math.abs(a.x - pNow.worldX) + Math.abs(a.z - pNow.worldZ)) - (Math.abs(b.x - pNow.worldX) + Math.abs(b.z - pNow.worldZ)))[0];
            if (!obs) {
                const fallbackX = Math.max(cx - 2, Math.min(cx + 2, cx + dx * 2));
                const fallbackZ = Math.max(cz - 2, Math.min(cz + 2, cz + dz * 2));
                await s.direct({ type: 'walkTo', x: fallbackX, z: fallbackZ, running: true, reason: 'SDK' });
                await waitTicks(s, 3);
                edgeCooldownUntil.set(curEdge, s.tick() + 35);
                return;
            }
            // Step cardinal-adjacent to the obstacle first if on top of it (dObs===0) or >2 tiles away (or >1 for lowwall 3565).
            const dObs = Math.abs(pNow.worldX - obs.x) + Math.abs(pNow.worldZ - obs.z);
            const needStep = dObs === 0 || dObs > (obs.id === 3565 ? 1 : 2);
            if (needStep) {
                const ax = obs.x - dx;
                const az = obs.z - dz;
                await s.direct({ type: 'walkTo', x: ax, z: az, running: true, reason: 'SDK' });
                await waitUntil(s, () => {
                    const p = s.sdk.getState()!.player!;
                    const d = Math.abs(p.worldX - obs.x) + Math.abs(p.worldZ - obs.z);
                    return (d >= 1 && d <= (obs.id === 3565 ? 1 : 2)) || p.level < 3;
                }, { timeoutTicks: 6 });
            }
            lastObsKey = `${obs.id}:${obs.x},${obs.z}`;
            lastObsId = obs.id;
            const cr0 = cantReachWatch();
            const clickObs = () => s.direct({ type: 'interactLoc', x: obs.x, z: obs.z, locId: obs.id, optionIndex: 1, reason: 'SDK' }) as Promise<{ success?: boolean; data?: { routed?: boolean } } | undefined>;
            const res = await clickObs();
            if (!res?.success || res?.data?.routed === false || cr0()) {
                edgeCooldownUntil.set(curEdge, s.tick() + 35);
                await waitTicks(s, 1);
                return;
            }
            const pClick = s.sdk.getState()!.player!;
            let obsXp0 = s.sdk.getSkill('Agility')?.experience ?? 0;
            const arrivedDest = (p: { worldX: number; worldZ: number; animId?: number }) => {
                if (onPlatform(p.worldX, p.worldZ, nx, nz) && p.animId === -1) return true;
                // Low wall (3565) and rope swing (3566) land on the destination bridge stub (<= 4 tiles from ncx,ncz).
                if ((obs.id === 3565 || obs.id === 3566) && p.animId === -1) {
                    const g = toGrid(p.worldX, p.worldZ);
                    return g.gx === nx && g.gz === nz && Math.abs(p.worldX - ncx) <= 4 && Math.abs(p.worldZ - ncz) <= 4;
                }
                return false;
            };
            // Retry once after 2 idle ticks in case OpLocHandler dropped the click during a trailing 1t server p_delay.
            const isStuckIdle = (p: { worldX: number; worldZ: number; animId?: number; delayed?: boolean }) =>
                p.worldX === pClick.worldX && p.worldZ === pClick.worldZ && p.animId === -1 && !p.delayed;
            const waitEnd = s.tick() + 20;
            let movedTick = s.tick();
            let retriedClick = false;
            while (s.tick() < waitEnd) {
                const done = await waitUntil(s, () => {
                    const p = s.sdk.getState()!.player!;
                    if (!brimhavenOnDestSide(p, ncx, ncz, dx, dz)) {
                        obsXp0 = s.sdk.getSkill('Agility')?.experience ?? obsXp0;
                    }
                    if (!isStuckIdle(p)) movedTick = s.tick();
                    return cr0()
                        || arrivedDest(p)
                        || p.level < 3
                        || (!retriedClick && s.tick() - movedTick >= 2 && isStuckIdle(p))
                        || (s.tick() - movedTick >= 6 && isStuckIdle(p));
                }, { timeoutTicks: Math.max(1, waitEnd - s.tick()) });
                const p = s.sdk.getState()!.player!;
                if (cr0() || arrivedDest(p) || p.level < 3 || (retriedClick && isStuckIdle(p))) break;
                if (!retriedClick && s.tick() - movedTick >= 2 && isStuckIdle(p)) {
                    retriedClick = true;
                    await clickObs();
                    continue;
                }
                if (!done) break;
            }
            const curP = s.sdk.getState()!.player!;
            if (curP.level === 3 && !arrivedDest(curP)) {
                edgeCooldownUntil.set(curEdge, s.tick() + 35);
            } else {
                edgeCooldownUntil.delete(curEdge);
                if (curP.level === 3) await settleBrimhavenTrapLanding(s, obsXp0);
            }
        };

        const seenMsgs = new Set<string>();
        const tagRe = /more than one pillar|received an Agility Arena Ticket|only get one ticket at a time/i;
        const arenaStart = s.tick(), arenaDeadline = arenaStart + 6500;
        let lastLog = s.tick();
        while (s.tick() < arenaDeadline && held(s, AGILITY_TICKET) < needTickets && !stop()) {
            if (s.tick() - lastLog >= 100) {
                lastLog = s.tick();
                const p = s.sdk.getState()?.player;
                console.log(`[TBWT_POT] arena tick=${s.tick()} pos=${p?.worldX},${p?.worldZ},${p?.level} tickets=${held(s, AGILITY_TICKET)}/${needTickets} hint=${hint?.hintType}:${hint?.hintTileX},${hint?.hintTileZ}`);
            }
            const hp = s.sdk.getSkill('Hitpoints')?.level ?? 99;
            if (hp <= 22) {
                const food = s.sdk.getInventory().find(i => FOODS.includes(i.id as any));
                if (food) await s.direct({ type: 'useInventoryItem', slot: food.slot, optionIndex: 1, reason: 'SDK' });
            }
            await closeDialog(s);
            if (await pitOutIfNeeded()) continue;
            await waitNotDelayed();
            const hx = hint?.hintType === 2 && Number.isInteger(hint.hintTileX) ? hint.hintTileX : undefined;
            const hz = hint?.hintType === 2 && Number.isInteger(hint.hintTileZ) ? hint.hintTileZ : undefined;
            const curHint = hx !== undefined && hz !== undefined ? `${hx},${hz}` : '';
            if (curHint && curHint !== taggedHint) {
                const tg = toGrid(hx!, hz!);
                const pCur = s.sdk.getState()!.player!;
                const curG = toGrid(pCur.worldX, pCur.worldZ);
                const pillar = (s.sdk.getState()?.nearbyLocs ?? [])
                    .filter(l => BRIMHAVEN_ARENA.pillarLocIds.includes(l.id) && Math.abs(l.x - hx!) <= 1 && Math.abs(l.z - hz!) <= 1)
                    .sort((a, b) => (a.reachable === false ? 1 : 0) - (b.reachable === false ? 1 : 0))[0];
                if (curG.gx === tg.gx && curG.gz === tg.gz && (onPlatform(pCur.worldX, pCur.worldZ, tg.gx, tg.gz) || pillar?.reachable !== false)) {
                    if (pillar && pillar.reachable !== false) {
                        const beforeTix = held(s, AGILITY_TICKET);
                        const cr0 = cantReachWatch();
                        const hadTag = () => {
                            let hit = false;
                            for (const m of s.sdk.getState()?.gameMessages ?? []) {
                                const k = `${m.observationId}:${m.tick}:${m.text}`;
                                if (!seenMsgs.has(k)) {
                                    seenMsgs.add(k);
                                    if (tagRe.test(m.text)) hit = true;
                                }
                            }
                            return hit;
                        };
                        hadTag();
                        await s.direct({ type: 'interactLoc', x: pillar.x, z: pillar.z, locId: pillar.id, optionIndex: 1, reason: 'SDK' });
                        let got = false;
                        await waitUntil(s, () => {
                            if (hadTag() || held(s, AGILITY_TICKET) > beforeTix) {
                                got = true;
                                return true;
                            }
                            return cr0() || !!s.sdk.getState()?.dialog?.isOpen || hint?.hintTileX !== hx || hint?.hintTileZ !== hz;
                        }, { timeoutTicks: 8 });
                        await closeDialog(s);
                        if (got) {
                            taggedHint = curHint;
                            continue;
                        }
                    }
                    await s.direct({ type: 'walkTo', x: tg.cx, z: Math.max(9545, tg.cz - 1), running: true, reason: 'SDK' });
                    await waitTicks(s, 2);
                    continue;
                }
                await stepToward(hx!, hz!);
            } else {
                // Idle between hints: step closer to the central platform.
                const pIdle = s.sdk.getState()!.player!;
                const gIdle = toGrid(pIdle.worldX, pIdle.worldZ);
                const nxt = pIdle.animId === -1 ? idlePlatform(gIdle.gx, gIdle.gz, activeBlockedEdges()) : undefined;
                if (nxt) {
                    await stepToward(xs[nxt.nx]!, zs[nxt.nz]!);
                    continue;
                }
                await waitTicks(s, 2);
            }
        }
        if (held(s, AGILITY_TICKET) < needTickets) {
            throw Error(`earned ${held(s, AGILITY_TICKET)}/${needTickets} Agility Arena tickets`);
        }
        console.log(`[TBWT_POT] arena tickets=${needTickets} ticks=${s.tick() - arenaStart}`);

        const exitDeadline = s.tick() + 400;
        while (s.tick() < exitDeadline && (inBrimhavenArena(s.sdk.getState()!.player!) || inBrimhavenPit(s.sdk.getState()!.player!))) {
            await closeDialog(s);
            if (await pitOutIfNeeded()) continue;
            await waitNotDelayed();
            const pExit = s.sdk.getState()!.player!;
            const curG = toGrid(pExit.worldX, pExit.worldZ);
            if (curG.gx === 4 && curG.gz === 4 && onPlatform(pExit.worldX, pExit.worldZ, 4, 4)) {
                const up = (s.sdk.getState()?.nearbyLocs ?? []).find(l => l.id === BRIMHAVEN_ARENA.ladderUp.id);
                if (up && up.reachable !== false) {
                    await s.direct({ type: 'interactLoc', x: up.x, z: up.z, locId: up.id, optionIndex: 1, reason: 'SDK' });
                    await waitUntil(s, () => !inBrimhavenArena(s.sdk.getState()!.player!), { timeoutTicks: 10 });
                    continue;
                }
                await s.direct({ type: 'walkTo', x: BRIMHAVEN_ARENA.ladderUp.x, z: BRIMHAVEN_ARENA.ladderUp.z, running: true, reason: 'SDK' });
                await waitTicks(s, 3);
                continue;
            }
            await stepToward(BRIMHAVEN_ARENA.ladderUp.x, BRIMHAVEN_ARENA.ladderUp.z);
        }
        if (inBrimhavenArena(s.sdk.getState()!.player!)) throw Error('failed to exit Brimhaven Agility Arena');
    }
    if (wantToadflax <= 0) return;

    await walkToTile(s, BRIMHAVEN_ARENA.traderTile, 'Pirate Jackie', 2);
    const comp = componentId('agilityarena_trade:com_89');
    for (let tries = 0; tries < 5 && held(s, TOADFLAX) < wantToadflax; tries++) {
        const jackie = (s.sdk.getState()?.nearbyNpcs ?? []).find(n => /jackie/i.test(n.name));
        if (!jackie) {
            await waitTicks(s, 2);
            continue;
        }
        const op = jackie.optionsWithIndex.find(o => /trade/i.test(o.text)) ?? jackie.optionsWithIndex[0];
        if (op) await s.sdk.sendInteractNpc(jackie.index, op.opIndex);
        await waitUntil(s, () => !!s.sdk.getState()?.interface?.isOpen, { timeoutTicks: 8 });
        for (let k = 0; k < 2 && held(s, TOADFLAX) < wantToadflax; k++) {
            await s.direct({ type: 'clickComponent', componentId: comp, reason: 'SDK' });
            await waitTicks(s, 2);
        }
        await closeUi(s);
    }
    if (held(s, TOADFLAX) < wantToadflax) throw Error(`only traded ${held(s, TOADFLAX)}/${wantToadflax} Toadflax`);

    await beforeSail?.();
    if (!sail) return;
    await charterShip(
        s,
        /^customs officer$/i,
        BRIMHAVEN_PORT,
        [/can i journey on this ship/i, /search away/i, /^ok\.?$/i],
        () => (s.sdk.getState()?.player?.worldX ?? 9999) < 2700,
    );
}

async function gatherSwampToads(s: Session, wantLegs: number, stop: () => boolean) {
    if ((s.sdk.getState()?.player?.worldZ ?? 0) < 3385 && hasSpiritTreeAccess(s.client)) {
        // Let goTo use the Khazard -> Tree Gnome Village -> Stronghold Spirit Tree when unlocked.
        await walkToTile(s, GNOME_SWAMP, 'Gnome swamp via spirit tree', 4).catch(() => {});
    }
    if ((s.sdk.getState()?.player?.worldZ ?? 0) < 3385) {
        await walkToTile(s, GNOME_GATE_SOUTH, 'Gnome Stronghold south gate', 2);
        for (let i = 0; i < 6 && (s.sdk.getState()?.player?.worldZ ?? 0) < 3385 && !stop(); i++) {
            const gate = (s.sdk.getState()?.nearbyLocs ?? []).find(l => l.id === 190 || (/gate/i.test(l.name) && Math.abs(l.x - 2459) <= 2 && Math.abs(l.z - 3383) <= 2));
            if (gate) await s.direct({ type: 'interactLoc', x: gate.x, z: gate.z, locId: gate.id, optionIndex: 1, reason: 'SDK' });
            await waitUntil(s, () => (s.sdk.getState()?.player?.worldZ ?? 0) >= 3385, { timeoutTicks: 8 });
        }
    }
    await walkToTile(s, GNOME_SWAMP, 'Gnome swamp', 4);
    const toadDeadline = s.tick() + 300;
    while (s.tick() < toadDeadline && held(s, TOADS_LEGS) < wantLegs && !stop()) {
        while (held(s, SWAMP_TOAD) > 0 && held(s, TOADS_LEGS) < wantLegs) {
            const toad = s.sdk.getInventory().find(i => i.id === SWAMP_TOAD);
            if (!toad) break;
            const before = held(s, TOADS_LEGS);
            await s.direct({ type: 'useInventoryItem', slot: toad.slot, optionIndex: 1, reason: 'SDK' });
            await waitUntil(s, () => held(s, TOADS_LEGS) > before, { timeoutTicks: 4 });
        }
        if (held(s, TOADS_LEGS) >= wantLegs) break;
        const ground = (s.sdk.getState()?.groundItems ?? []).filter(g => g.id === SWAMP_TOAD).sort((a, b) => a.distance - b.distance)[0];
        if (ground) {
            const before = held(s, SWAMP_TOAD);
            await s.bot.pickupItem(ground);
            await waitUntil(s, () => held(s, SWAMP_TOAD) > before, { timeoutTicks: 10 });
        } else {
            await waitTicks(s, 3);
        }
    }
    if (held(s, TOADS_LEGS) < wantLegs) throw Error(`only collected ${held(s, TOADS_LEGS)}/${wantLegs} Toad's legs`);
}

async function dropUnbankables(s: Session) {
    for (let i = 0; i < 10 && s.sdk.getInventory().some(it => it.id === 2875); i++) {
        if (s.sdk.getState()?.interface?.isOpen) await s.bot.closeBank().catch(() => {});
        const toad = s.sdk.getInventory().find(it => it.id === 2875);
        if (!toad) break;
        const n0 = held(s, 2875);
        await s.direct({ type: 'dropItem', slot: toad.slot, reason: 'SDK' });
        await waitUntil(s, () => held(s, 2875) < n0, { timeoutTicks: 4 });
    }
}

async function gatherArdyDruidsVials(s: Session, wantVials: number, stop: () => boolean) {
    await walkToTile(s, { x: 2566, z: 3356, level: 0 }, 'Ardy druid door', 1);
    for (let i = 0; i < 16 && (s.sdk.getState()?.player?.worldX ?? 9999) > 2564 && !stop(); i++) {
        const door = s.sdk.getState()?.nearbyLocs.find(l => l.id === 2554 || (/door/i.test(l.name) && l.x === 2565 && l.z === 3356));
        if (door) {
            const pickOpt = door.optionsWithIndex?.find(o => /pick[- ]?lock/i.test(o.text))?.opIndex ?? 2;
            await s.sdk.sendInteractLoc(door.x, door.z, door.id, pickOpt);
        } else {
            await s.direct({ type: 'walkTo', x: 2563, z: 3356, running: true, reason: 'SDK' });
        }
        await waitUntil(s, () => (s.sdk.getState()?.player?.worldX ?? 9999) <= 2564 || stop(), { timeoutTicks: 5 });
    }
    if ((s.sdk.getState()?.player?.worldX ?? 9999) > 2564) throw Error('Ardy druid tower door stayed shut');

    await s.direct({ type: 'walkTo', x: ARDY_DRUID_STAND.x, z: ARDY_DRUID_STAND.z, running: true, reason: 'SDK' });
    await waitTicks(s, 2);

    const meleeProtect = protectSessionPrayer(s.sdk, PROTECT.melee);
    const failedLootUntil = new Map<string, number>();
    const unreachableNpcUntil = new Map<number, number>();
    const deadline = s.tick() + 1800;
    try {
        while (held(s, VIAL_WATER) < wantVials && s.tick() < deadline && !stop()) {
            await closeDialog(s);
            if ((s.sdk.getSkill('Hitpoints')?.level ?? 99) < 18) {
                const food = s.sdk.getInventory().find(i => FOODS.includes(i.id as any));
                if (food) {
                    await s.direct({ type: 'useInventoryItem', slot: food.slot, optionIndex: 1, reason: 'SDK' });
                    await waitTicks(s, 1);
                } else {
                    break;
                }
            }
            const inv = s.sdk.getInventory();
            const now = s.tick();
            const vialLoot = (s.sdk.getState()?.groundItems ?? [])
                .filter(g => g.id === VIAL_WATER && g.reachable !== false && g.distance <= 8 && canSessionLootGroundItem(s, g) && (failedLootUntil.get(`${g.id}:${g.x}:${g.z}`) ?? 0) <= now)
                .sort((a, b) => a.distance - b.distance)[0];
            if (vialLoot) {
                if (inv.length >= 27) {
                    const drop = inv.find(i => i.id !== COINS && i.id !== VIAL_WATER && i.id !== TOADFLAX && i.id !== TOADFLAX_UNF && i.id !== AGILITY_POT_3 && i.id !== 563);
                    if (drop) await s.direct({ type: 'dropItem', slot: drop.slot, reason: 'SDK' });
                }
                const before = held(s, VIAL_WATER);
                const r = await s.bot.pickupItem(vialLoot);
                if (!r.success && held(s, VIAL_WATER) === before) {
                    failedLootUntil.set(`${vialLoot.id}:${vialLoot.x}:${vialLoot.z}`, now + (/OwnKillLootGuard|own_kill_loot_guard/i.test(`${r.reason} ${r.message}`) ? 250 : 8));
                }
                continue;
            }
            const bonusLoot = inv.length < 22
                ? (s.sdk.getState()?.groundItems ?? [])
                    .filter(g => ARDY_DRUID_WANT_LOOT.has(g.id) && g.reachable !== false && g.distance <= 4 && canSessionLootGroundItem(s, g) && (failedLootUntil.get(`${g.id}:${g.x}:${g.z}`) ?? 0) <= now)
                    .sort((a, b) => a.distance - b.distance)[0]
                : undefined;
            if (bonusLoot) {
                const before = held(s, bonusLoot.id);
                const r = await s.bot.pickupItem(bonusLoot);
                if (!r.success && held(s, bonusLoot.id) === before) {
                    failedLootUntil.set(`${bonusLoot.id}:${bonusLoot.x}:${bonusLoot.z}`, now + (/OwnKillLootGuard|own_kill_loot_guard/i.test(`${r.reason} ${r.message}`) ? 250 : 8));
                }
                continue;
            }
            const player = s.sdk.getState()?.player;
            if (player?.combat?.inCombat) {
                await waitTicks(s, 1);
                continue;
            }
            const druid = (s.sdk.getState()?.nearbyNpcs ?? [])
                .filter(n => /^chaos druid$/i.test(n.name)
                    && !n.inCombat
                    && n.reachable !== false
                    && (unreachableNpcUntil.get(n.index) ?? 0) <= now
                    && n.x >= 2560 && n.x <= 2564 && n.z >= 3354 && n.z <= 3359)
                .sort((a, b) => a.distance - b.distance)[0];
            if (druid) {
                const atk = await s.bot.attack(druid);
                if (!atk.success) unreachableNpcUntil.set(druid.index, now + 15);
                await waitTicks(s, 2);
            } else {
                const walk = ardyDruidRoomWalk(player);
                if (walk) await s.direct({ type: 'walkTo', x: walk.x, z: walk.z, running: true, reason: 'SDK' });
                await waitTicks(s, walk ? 2 : 1);
            }
        }
    } finally {
        meleeProtect.release();
    }

    await leaveArdyDruidTower(s);
}

// The tower room is x 2560-2564, z 3354-3359 behind the locked door at 2565,3356. Live HaggisIron logged out inside it,
// so a retry of the step starts there and leaves by the door before its first walk.
const inArdyDruidTower = (p: { worldX: number; worldZ: number; level: number }) =>
    p.level === 0 && p.worldX >= 2560 && p.worldX <= 2564 && p.worldZ >= 3354 && p.worldZ <= 3359;

async function leaveArdyDruidTower(s: Session) {
    const p = s.sdk.getState()?.player;
    if (!p || !inArdyDruidTower(p)) return;
    await s.direct({ type: 'walkTo', x: 2564, z: 3356, running: true, reason: 'SDK' });
    await waitUntil(s, () => (s.sdk.getState()?.player?.worldX ?? 0) >= 2564 && (s.sdk.getState()?.player?.worldZ ?? 0) === 3356, { timeoutTicks: 6 });
    for (let i = 0; i < 16 && (s.sdk.getState()?.player?.worldX ?? 0) < 2565; i++) {
        const door = s.sdk.getState()?.nearbyLocs.find(l => (l.id === 2554 || l.id === 1532 || /door/i.test(l.name)) && l.x === 2565 && l.z === 3356);
        if (door) {
            const openOpt = door.optionsWithIndex?.find(opt => /^open$/i.test(opt.text))?.opIndex ?? 1;
            await s.sdk.sendInteractLoc(door.x, door.z, door.id, openOpt);
        } else {
            await s.direct({ type: 'walkTo', x: 2566, z: 3356, running: true, reason: 'SDK' });
        }
        await waitUntil(s, () => (s.sdk.getState()?.player?.worldX ?? 0) >= 2565, { timeoutTicks: 5 });
    }
    if ((s.sdk.getState()?.player?.worldX ?? 0) < 2565) throw Error('Ardy druid tower exit door stayed shut');
}

// Tamayu takes doses after the watched hunt until he holds 4 (tbwt_tamayu.rs2), and the journal (tbwt_journal.rs2) shows
// when no dose is left to give: the agility line, his kill, his spear reward, or the quest's end. Live HaggisIron gave
// the potion, failed the Cairn climb later in the row, and the next retry brewed a new potion.
export function tbwtPotionGiven(body: string): boolean | undefined {
    const text = journalText(body);
    if (!text) return undefined;
    return /QUEST COMPLETE/i.test(text)
        || /Tamayu has slain the Shaikahan/i.test(text)
        || /Tamayu has given me a Karambwan poisoned rune spear/i.test(text)
        || /increased his agility to match/i.test(text);
}

// A stopped run can leave the account inside the arena (live HaggisIron at 2785,9579,3 after a dropped session).
// The walker has no route from there: leave by the platforms and the ladder before any walk.
export async function leaveBrimhavenArena(s: Session, stop: () => boolean): Promise<boolean> {
    const p = s.sdk.getState()?.player;
    if (!p || !(inBrimhavenArena(p) || inBrimhavenPit(p))) return false;
    await earnBrimhavenToadflax(s, 0, stop);
    return true;
}

export async function makeTbwtAgilityPotion(s: Session, opts: { cap?: number; stop?: () => boolean } = {}) {
    const start = s.tick();
    const cap = opts.cap ?? Number(process.env.CAP ?? 11000);
    const stop = () => !!opts.stop?.() || s.tick() - start >= cap;
    const offShop = hasIronmanLossGate(s.client) ? attachIronmanShopGuard(s, { account: s.name }) : undefined;
    try {
    return await makeTbwtAgilityPotionInner(s, start, cap, stop);
    } finally {
        offShop?.();
    }
}

const SMALL_NET = 303;
/**
 * Whether the lake, Timfraku's start and Lubufu come before the Brimhaven arena (quest-tbwt.ts until 'lubufu'), with a
 * near-empty pack. The levels are the quest's
 * Agility 15 and Cooking 30, and Fishing 65 for the raw karambwan. The arena traps take about 25 Hitpoints, so an
 * account at 90 leaves its food in the bank for more karambwanji.
 */
export function tbwtLubufuOnTheWay(o: {
    onKaramja: boolean; toadflaxShort: number; trio?: string; junglePotion?: string; nets: number;
    level: (skill: string) => number;
}): boolean {
    return o.onKaramja && o.toadflaxShort > 0 && o.trio === 'not started' && o.junglePotion === 'complete' && o.nets > 0
        && o.level('Fishing') >= 65 && o.level('Cooking') >= 30 && o.level('Agility') >= 15 && o.level('Hitpoints') >= 90;
}

/** Free pack slots that the lake needs without a bank stop: 20 karambwanji for Lubufu, 1 bait and the seaweed. */
export const LAKE_FREE_SLOTS = 22;
// Food, Tribal Totem's own key and tool kit, and the few elemental runes that a teleport left: nothing a bank must keep.
// Toad's legs are food too, and the potion needs them.
const TOTEM_LEFTOVERS: ReadonlySet<number> = new Set([275, 1]);
const LOW_RUNES: ReadonlySet<number> = new Set([554, 555, 556, 557, 558]);
/** What a finished quest leaves in the pack and no later quest uses. Three of them took the lake's last slot, and the bank
 *  route is 400 ticks longer. */
const QUEST_LEFTOVERS: Readonly<Record<string, readonly number[]>> = {
    // Wolfbone arrowtips, ogre arrow shafts, flighted ogre arrows, ogre arrows, the bellows (empty and with gas).
    'Big Chompy Bird Hunting': [2861, 2864, 2865, 2866, 2871, 2872, 2873, 2874],
    // The iron sickle.
    'Throne of Miscellania': [3899],
};
export function lakeDrops(inv: readonly { id: number; count: number }[], questState: (name: string) => string | undefined = () => undefined): number[] {
    const done = new Set(Object.entries(QUEST_LEFTOVERS).flatMap(([name, ids]) => questState(name) === 'complete' ? ids : []));
    return [...new Set(inv.filter(i => TOTEM_LEFTOVERS.has(i.id) || done.has(i.id) || (LOW_RUNES.has(i.id) && i.count <= 40) || (i.id !== TOADS_LEGS && (foodTotalHeal(i.id) ?? 0) > 0)).map(i => i.id))];
}

/**
 * Whether the potion's 2 toad's legs come before Tribal Totem. The stage starts beside the Gnome Stronghold; without
 * them the potion step leaves Karamja for the swamp and comes back.
 */
export function wantsLegsFirst(o: {
    totem?: string; trio?: string; junglePotion?: string; shiloBank: boolean; spiritTree: boolean; legs: number; potions: number;
}): boolean {
    return o.totem === 'not started' && o.trio === 'not started' && o.junglePotion === 'complete' && o.shiloBank && o.spiritTree
        && o.legs < 2 && o.potions < 1;
}

export async function takeToadLegsFirst(s: Session, stop: () => boolean) {
    const flags = questFlags(s.client);
    const flag = (name: string) => flags?.find(f => f.name === name)?.state;
    const known = (id: number) => held(s, id) + countById(s.bankView?.() ?? [], id);
    const start = s.tick();
    const want = wantsLegsFirst({
        totem: flag('Tribal Totem'), trio: flag('Tai Bwo Wannai Trio'), junglePotion: flag('Jungle Potion'),
        shiloBank: hasShiloBankAccess(s.client), spiritTree: hasSpiritTreeAccess(s.client),
        legs: known(TOADS_LEGS), potions: known(AGILITY_POT_4),
    });
    if (want) {
        for (let i = 0; i < 3 && s.sdk.getInventory().length > 26; i++) {
            const food = s.sdk.getInventory().find(it => (foodTotalHeal(it.id) ?? 0) > 0);
            if (!food) break;
            const n = s.sdk.getInventory().length;
            await s.direct({ type: 'dropItem', slot: food.slot, reason: 'SDK' });
            await waitUntil(s, () => s.sdk.getInventory().length < n, { timeoutTicks: 4 });
        }
        await gatherSwampToads(s, 2, stop);
    }
    // Tribal Totem starts from the Ardougne bank. With the runes of the teleport the walk back through the gate falls away. The
    // legs of the bar tour (passing-stops.ts toadLegsStop) leave only this teleport, from the end of the quest before.
    if (want || (known(TOADS_LEGS) >= 2 && flag('Tribal Totem') === 'not started' && flag('Tai Bwo Wannai Trio') === 'not started')) {
        if (!stop() && held(s, 563) >= 2 && held(s, 555) >= 2) await walkToTile(s, ARDY_NORTH_BANK, 'Ardougne bank by teleport', 4);
    }
    return { ok: true, ticks: s.tick() - start, legs: known(TOADS_LEGS), needed: want };
}

async function brewAgilityPotion(s: Session) {
    // Brew Toadflax (2998) + Vial of water (227) -> Toadflax potion(unf) (3002)
    while (held(s, TOADFLAX) > 0 && held(s, VIAL_WATER) > 0) {
        const herb = s.sdk.getInventory().find(i => i.id === TOADFLAX)!;
        const vial = s.sdk.getInventory().find(i => i.id === VIAL_WATER)!;
        const before = held(s, TOADFLAX_UNF);
        await s.sdk.sendUseItemOnItem(herb.slot, vial.slot);
        await waitUntil(s, () => held(s, TOADFLAX_UNF) > before, { timeoutTicks: 5 });
    }
    // Brew Toad's legs (2152) + Toadflax potion(unf) (3002) -> Agility potion(3) (3034)
    while (held(s, TOADS_LEGS) > 0 && held(s, TOADFLAX_UNF) > 0) {
        const legs = s.sdk.getInventory().find(i => i.id === TOADS_LEGS)!;
        const unf = s.sdk.getInventory().find(i => i.id === TOADFLAX_UNF)!;
        const before = held(s, AGILITY_POT_3);
        await s.sdk.sendUseItemOnItem(legs.slot, unf.slot);
        await waitUntil(s, () => held(s, AGILITY_POT_3) > before, { timeoutTicks: 5 });
    }
    // Decant 2x Agility potion(3) -> Agility potion(4) (3032)
    if (held(s, AGILITY_POT_4) < 1 && held(s, AGILITY_POT_3) >= 2) {
        const pots = s.sdk.getInventory().filter(i => i.id === AGILITY_POT_3);
        await s.sdk.sendUseItemOnItem(pots[0]!.slot, pots[1]!.slot);
        await waitUntil(s, () => held(s, AGILITY_POT_4) >= 1, { timeoutTicks: 5 });
    }
    if (held(s, AGILITY_POT_4) < 1) throw Error('failed to brew Agility potion(4) (3032)');
}

/**
 * The potion with no trip off Karamja: the lake, Timfraku and Lubufu, the arena, then the Shilo Village bank by cart for
 * the vials of Obli beside it, and for the toad's legs of takeToadLegsFirst when the pack does not hold them. The quest takes its kit from the same
 * bank. False when the account lacks something for it; the bank route then does the whole step.
 */
async function potionAroundKaramja(s: Session, stop: () => boolean): Promise<boolean> {
    const flags = questFlags(s.client);
    const flag = (name: string) => flags?.find(f => f.name === name)?.state;
    const known = (id: number) => held(s, id) + countById(s.bankView?.() ?? [], id);
    const toadflaxShort = 2 - held(s, TOADFLAX);
    const ready = hasShiloBankAccess(s.client) && known(TOADS_LEGS) >= 2 && known(AGILITY_POT_4) < 1 && held(s, COINS) >= 320
        && tbwtLubufuOnTheWay({
            onKaramja: onKaramjaIsland(s.sdk.getState()!.player!), toadflaxShort,
            trio: flag('Tai Bwo Wannai Trio'), junglePotion: flag('Jungle Potion'), nets: held(s, SMALL_NET),
            level: skill => s.sdk.getSkill(skill)?.baseLevel ?? 1,
        });
    if (!ready) {
        console.log(`[TBWT_POT] not around Karamja legs=${known(TOADS_LEGS)} coins=${held(s, COINS)} nets=${held(s, SMALL_NET)}`);
        return false;
    }
    const inv = s.sdk.getInventory(), drops = lakeDrops(inv, flag);
    const free = 28 - inv.filter(i => !drops.includes(i.id)).length;
    console.log(`[TBWT_POT] around Karamja free=${free} drops=${drops.join(',')}`);
    if (free < LAKE_FREE_SLOTS) return false;
    for (let round = 0; round < 6 && s.sdk.getInventory().some(i => drops.includes(i.id)); round++) {
        const n = s.sdk.getInventory().length;
        // The server takes 5 clicks a tick.
        for (const i of s.sdk.getInventory().filter(i => drops.includes(i.id)).slice(0, 5)) await s.direct({ type: 'dropItem', slot: i.slot, reason: 'SDK' });
        await waitUntil(s, () => s.sdk.getInventory().length < n, { timeoutTicks: 3 });
    }
    const { runTbwt } = await import('../generated/quest-tbwt');
    await runTbwt({ session: s, until: 'lubufu' });
    await earnBrimhavenToadflax(s, 2, stop, undefined, false);
    if (held(s, VIAL_WATER) < 2) {
        const p = s.sdk.getState()!.player!;
        const obli = sellerBuy(VIAL_WATER, 2 - held(s, VIAL_WATER), { ...SHILO_BANK });
        const why = obli ? await buyFromShops(s, await getWorld(), [obli]) : 'no seller';
        console.log(`[TBWT_POT] vial buy around Karamja from=${obli?.npc} at=${p.worldX},${p.worldZ} vials=${held(s, VIAL_WATER)}/2${why ? ` ${why}` : ''}`);
    }
    if (held(s, TOADS_LEGS) >= 2 && held(s, VIAL_WATER) >= 2) {
        await brewAgilityPotion(s);
        return true;
    }
    await walkToTile(s, SHILO_BANK, 'Shilo bank for the legs', 3);
    const open = await ensureBankOpen(s as any, { targetBank: SHILO_BANK, boundsRadius: 4, requireObservation: true, timeoutTicks: 15, stop });
    if (!open.ok) throw Error(`failed to open the Shilo bank: ${open.message ?? 'unknown'}`);
    const take = ([[TOADS_LEGS, 2], [VIAL_WATER, 2]] as const)
        .map(([id, want]) => ({ id, amount: Math.min(want - held(s, id), banked(s, id)) })).filter(r => r.amount > 0);
    if (take.length && !(await withdrawBatchFast(s as any, take, undefined, { requireObservation: true })).ok) throw Error('the Shilo bank gave no potion kit');
    await s.bot.closeBank();
    await brewAgilityPotion(s);
    return true;
}

async function makeTbwtAgilityPotionInner(s: Session, start: number, cap: number, stop: () => boolean) {

    const leftArena = await leaveBrimhavenArena(s, stop);
    if (held(s, AGILITY_POT_4) >= 1) {
        return { ok: true, ticks: s.tick() - start, potion4: held(s, AGILITY_POT_4), alreadyOwned: true, leftArena };
    }
    const given = await readQuestJournalStage({ s, waitUntil: (f, ticks) => waitUntil(s, f, { timeoutTicks: ticks }) }, 'tbwt', /Tai Bwo Wannai Trio/i, tbwtPotionGiven);
    console.log(`[TBWT_POT] journal potionGiven=${given} leftArena=${leftArena}`);
    if (given) return { ok: true, ticks: s.tick() - start, potion4: 0, alreadyGiven: true, leftArena };

    await dropUnbankables(s);
    await leaveArdyDruidTower(s);
    const p0 = s.sdk.getState()!.player!;
    if (await potionAroundKaramja(s, stop)) return { ok: true, ticks: s.tick() - start, potion4: held(s, AGILITY_POT_4), alreadyOwned: false, karamjaOnly: true };
    const startPlan = chooseTbwtInitialBank(p0, held(s, COINS), hasShiloBankAccess(s.client));
    if (startPlan.sailToMainlandFirst) await ensureMainland(s);
    const initBank = startPlan.bank;
    await walkToTile(s, initBank, 'initial bank', 3);
    const opened0 = await ensureBankOpen(s as any, { targetBank: initBank, boundsRadius: 4, requireObservation: true, timeoutTicks: 15, stop });
    if (!opened0.ok) throw Error(`failed to open bank: ${opened0.message ?? 'unknown'}`);

    if (owned(s, AGILITY_POT_4) >= 1) {
        await s.bot.closeBank().catch(() => {});
        return { ok: true, ticks: s.tick() - start, potion4: owned(s, AGILITY_POT_4), alreadyOwned: true };
    }

    const total3 = owned(s, AGILITY_POT_3);
    const totalUnf = owned(s, TOADFLAX_UNF);
    const needPots = Math.max(0, 2 - total3);
    const wantVials = Math.max(0, needPots - totalUnf);
    let bankVials = banked(s, VIAL_WATER);
    console.log(`[TBWT_POT] initBank=${initBank.x},${initBank.z} vials=${owned(s, VIAL_WATER)}/${wantVials} unf=${totalUnf} pot3=${total3}`);

    const takeUpTo = async (id: number, count: number) => {
        if (count <= 0) return;
        const row = (s.sdk.getState()?.bank?.items ?? []).find(i => i.id === id);
        if (!row) return;
        await s.bot.withdrawItem(row, Math.min(count, row.count));
        await waitUntil(s, () => held(s, id) >= Math.min(count, row.count), { timeoutTicks: 5 });
    };

    const useArdyTower = (s.sdk.getSkill('Thieving')?.baseLevel ?? 1) >= 46;
    // An owned empty vial fills at the nearest sink or fountain (USE_SOURCES 227): no druid trip for it.
    if (!useArdyTower && owned(s, VIAL_WATER) + owned(s, VIAL_EMPTY) < wantVials) {
        await depositPack(s, i => i.id === 2528 || i.id === 2875);
        const wornWep = s.sdk.getEquipment().find(e => e.slot === 3)?.id;
        const bankItems = s.sdk.getState()?.bank?.items ?? [];
        const wep = wornWep ? undefined : bankWeapon(s, bankItems);
        if (wep) await s.bot.withdrawItem(wep, 1);
        const foodRow = FOODS.map(id => bankItems.find(i => i.id === id)).find(Boolean);
        if (foodRow) await s.bot.withdrawItem(foodRow, Math.min(4, foodRow.count));
        if (onKaramjaIsland(s.sdk.getState()!.player!) && held(s, COINS) < BRIMHAVEN_SHIP_FARE) {
            await takeUpTo(COINS, BRIMHAVEN_SHIP_FARE);
        }
        await s.bot.closeBank();
        if (wep) await wieldWeapon(s, wep.id);
        await ensureMainland(s);

        for (let trip = 0; trip < 3 && bankVials + held(s, VIAL_WATER) < wantVials && !stop(); trip++) {
            const tripBankVials = bankVials;
            console.log(`[TBWT_POT] druid trip=${trip + 1} ownedVials=${tripBankVials + held(s, VIAL_WATER)}/${wantVials}`);
            await runGenericCombatSession(s as any, {
                target: 'taverley_druid',
                cap: Math.min(1800, cap - (s.tick() - start)),
                maximum: 80,
                protectIndex: PROTECT.melee,
                includeGlobalLoot: false,
                ignoreLootIds: DRUID_IGNORE_LOOT_IDS,
                stop: () => stop() || held(s, VIAL_WATER) + tripBankVials >= wantVials,
            });
            const posNow = s.sdk.getState()!.player!;
            if (posNow.worldZ >= 6400) {
                const travel = createTaverleyTravel();
                await travel.walk(
                    s as any,
                    'taverley_druid',
                    FALADOR_WEST_BANK,
                    async (x, z, tol = 2) => { await walkToTile(s, { x, z, level: 0 }, 'taverley exit', tol); return true; },
                    stop,
                    2,
                );
            }
            await walkToTile(s, FALADOR_WEST_BANK, 'Falador bank after druids', 3);
            const rBank = await ensureBankOpen(s as any, { targetBank: FALADOR_WEST_BANK, boundsRadius: 4, requireObservation: true, timeoutTicks: 15, stop });
            if (!rBank.ok) throw Error('failed to open Falador bank after druids');
            bankVials = banked(s, VIAL_WATER);
            if (owned(s, VIAL_WATER) >= wantVials) break;
            await depositPack(s, i => i.id === 2528 || i.id === 2875 || FOODS.includes(i.id as any) || i.id === VIAL_WATER);
            bankVials = banked(s, VIAL_WATER);
            await s.bot.closeBank();
        }
    }

    if (!useArdyTower && owned(s, VIAL_WATER) + owned(s, VIAL_EMPTY) + owned(s, TOADFLAX_UNF) + owned(s, AGILITY_POT_3) < 2) {
        throw Error(`insufficient Vials of water (227): ${owned(s, VIAL_WATER)}/${wantVials}`);
    }

    // Withdraw exact potion supplies + coins (+ weapon if Ardy druid tower runs after Brimhaven).
    await depositPack(s, i => i.id === 2528 || i.id === 2875);
    const bankItems = s.sdk.getState()?.bank?.items ?? [];
    const wornWep = s.sdk.getEquipment().find(e => e.slot === 3)?.id;
    const wep = wornWep ? undefined : bankWeapon(s, bankItems);
    const coinRow = bankItems.find(i => i.id === COINS);
    if (coinRow) await takeUpTo(COINS, Math.min(600, coinRow.count));
    if (held(s, COINS) < 260) throw Error(`need >= 260 coins for Brimhaven + boat, have ${held(s, COINS)}`);
    const atKaramjaBank = onKaramjaIsland(s.sdk.getState()!.player!);
    await takeUpTo(VIAL_WATER, 2);
    // Only withdraw empty vials on the mainland (VIAL_WATER_SOURCES has no Karamja sink; Obli beside Shilo Bank sells
    // 50 Vials of water at 3 gp with 0 Ironman shop advantage right beside Vigroy's cart).
    if (!atKaramjaBank) await takeUpTo(VIAL_EMPTY, wantVials - held(s, VIAL_WATER));
    await takeUpTo(TOADFLAX_UNF, 2);
    await takeUpTo(TOADFLAX, 2);
    await takeUpTo(TOADS_LEGS, 2);
    await takeUpTo(AGILITY_POT_3, 2);
    await takeUpTo(AGILITY_TICKET, 6);
    if (wep && held(s, VIAL_WATER) < wantVials) await takeUpTo(wep.id, 1);
    const flags = questFlags(s.client);
    const flag = (name: string) => flags?.find(f => f.name === name)?.state;
    const lubufu = tbwtLubufuOnTheWay({
        onKaramja: atKaramjaBank, toadflaxShort: Math.max(0, 2 - held(s, TOADFLAX_UNF) - held(s, AGILITY_POT_3)) - held(s, TOADFLAX),
        trio: flag('Tai Bwo Wannai Trio'), junglePotion: flag('Jungle Potion'), nets: owned(s, SMALL_NET),
        level: skill => s.sdk.getSkill(skill)?.baseLevel ?? 1,
    });
    console.log(`[TBWT_POT] lubufuOnTheWay=${lubufu}`);
    if (lubufu) await takeUpTo(SMALL_NET, 1);
    else for (const fid of FOODS) {
        if (held(s, fid) > 0) break;
        const row = bankItems.find(i => i.id === fid);
        if (row) {
            await takeUpTo(fid, Math.min(4, row.count));
            break;
        }
    }
    await s.bot.closeBank();
    if (wep && held(s, wep.id) > 0) await wieldWeapon(s, wep.id);
    // Live HaggisIron plan-66 held 4 empty vials in the bank and farmed chaos druids for a 10/128 drop instead.
    const fillVials = atKaramjaBank ? 0 : Math.min(held(s, VIAL_EMPTY), wantVials - held(s, VIAL_WATER));
    if (fillVials > 0) {
        const why = await gatherItems(s, await getWorld(), [{ id: VIAL_WATER, count: fillVials, how: 'use' }]);
        console.log(`[TBWT_POT] vial fill empty=${fillVials} vials=${held(s, VIAL_WATER)}/${wantVials}${why ? ` ${why}` : ''}`);
    }

    const wantToadflaxTotal = Math.max(0, 2 - held(s, TOADFLAX_UNF) - held(s, AGILITY_POT_3));
    console.log(`[TBWT_POT] need toadflax=${wantToadflaxTotal} vialsNeeded=${Math.max(0, wantVials - held(s, VIAL_WATER))} legsNeeded=${Math.max(0, 2 - held(s, AGILITY_POT_3))} coins=${held(s, COINS)}`);
    // Every vial of water seller, nearest first (sellerBuy): Obli right beside Shilo Bank / Vigroy, then Jiminua before leaving Karamja.
    const buyVials = async (where: string) => {
        if (held(s, VIAL_WATER) >= wantVials) return;
        const p = s.sdk.getState()!.player!;
        const b = sellerBuy(VIAL_WATER, wantVials - held(s, VIAL_WATER), { x: p.worldX, z: p.worldZ, level: p.level });
        if (!b) return;
        const why = await buyFromShops(s, await getWorld(), [b]);
        console.log(`[TBWT_POT] vial buy ${where} from=${b.npc} vials=${held(s, VIAL_WATER)}/${wantVials}${why ? ` ${why}` : ''}`);
    };
    if (atKaramjaBank && held(s, VIAL_WATER) < wantVials) {
        await buyVials('shilo');
    }
    if (lubufu) {
        const { runTbwt } = await import('../generated/quest-tbwt');
        await runTbwt({ session: s, until: 'lubufu' });
    }
    if (held(s, TOADFLAX) < wantToadflaxTotal) {
        await earnBrimhavenToadflax(s, wantToadflaxTotal, stop, () => buyVials('karamja'));
    }

    if (held(s, VIAL_WATER) < wantVials) {
        await buyVials('mainland');
    }
    if (useArdyTower && held(s, VIAL_WATER) < wantVials) {
        console.log(`[TBWT_POT] ardy druid tower vials=${held(s, VIAL_WATER)}/${wantVials}`);
        await gatherArdyDruidsVials(s, wantVials, stop);
    }
    if (held(s, VIAL_WATER) + held(s, TOADFLAX_UNF) + held(s, AGILITY_POT_3) < 2) {
        throw Error(`insufficient Vials of water (227): ${held(s, VIAL_WATER)}/${wantVials}`);
    }

    const wantLegsTotal = Math.max(0, 2 - held(s, AGILITY_POT_3));
    if (held(s, TOADS_LEGS) < wantLegsTotal) {
        console.log(`[TBWT_POT] gathering ${wantLegsTotal} swamp toads`);
        await gatherSwampToads(s, wantLegsTotal, stop);
    }

    await brewAgilityPotion(s);

    // Bank at Gnome Stronghold Bank (beside the Stronghold Spirit Tree) when Spirit Trees are unlocked;
    // otherwise exit Gnome gate and bank at Ardougne North Bank.
    const finalPlan = chooseTbwtFinalBank(s.sdk.getState()!.player!, hasSpiritTreeAccess(s.client));
    if (finalPlan.exitGnomeGateFirst && inGnomeStronghold(s.sdk.getState()!.player!)) {
        await walkToTile(s, GNOME_GATE_NORTH, 'Gnome gate exit', 2);
        for (let i = 0; i < 6 && (s.sdk.getState()?.player?.worldZ ?? 0) >= 3385; i++) {
            const gate = (s.sdk.getState()?.nearbyLocs ?? []).find(l => l.id === 190 || (/gate/i.test(l.name) && Math.abs(l.x - 2459) <= 2 && Math.abs(l.z - 3383) <= 2));
            if (gate) await s.direct({ type: 'interactLoc', x: gate.x, z: gate.z, locId: gate.id, optionIndex: 1, reason: 'SDK' });
            await waitUntil(s, () => (s.sdk.getState()?.player?.worldZ ?? 0) < 3385, { timeoutTicks: 8 });
        }
        await s.direct({ type: 'walkTo', x: 2461, z: 3378, running: true, reason: 'SDK' });
        await waitUntil(s, () => (s.sdk.getState()?.player?.worldZ ?? 9999) <= 3380, { timeoutTicks: 8 });
    }
    await walkToTile(s, finalPlan.bank, 'final bank', 3);
    const finalBank = await ensureBankOpen(s as any, { targetBank: finalPlan.bank, boundsRadius: 4, requireObservation: true, timeoutTicks: 15, stop });
    if (!finalBank.ok) throw Error(`failed to open final bank (${finalPlan.bank.x},${finalPlan.bank.z},${finalPlan.bank.level}) to deposit Agility potion(4)`);
    await depositPack(s, i => i.id === 2528 || i.id === 2875);
    await s.bot.closeBank().catch(() => {});

    return { ok: true, ticks: s.tick() - start, potion4: 1, alreadyOwned: false };
}

if (import.meta.main) {
    const [account, mode] = process.argv.slice(2);
    if (!account) {
        console.log('RESULT fail usage: bun scripts/route/tbwt-agility-potion.ts <account>');
        process.exit(2);
    }
    let stopped = '';
    const s = await openBot(account, { onStop: async (_session, detail) => { stopped = String(detail); } });
    try {
        const receipt = mode === 'legs' ? await takeToadLegsFirst(s, () => !!stopped) : await makeTbwtAgilityPotion(s, { stop: () => !!stopped });
        const ok = await settle([s], receipt.ok, `tbwt-agility-potion ${JSON.stringify(receipt)}`);
        console.log(`RESULT ${ok ? 'ok' : 'fail'} tbwt-agility-potion ${JSON.stringify(receipt)}`);
        if (!ok) process.exitCode = 1;
    } catch (err) {
        await settle([s], false, String(err));
        console.error(`RESULT fail tbwt-agility-potion ${String(err)}${stopped ? ` stopped=${stopped}` : ''}`);
        process.exitCode = 1;
    }
}

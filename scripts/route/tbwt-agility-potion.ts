// Strict Agility potion(4) (3032) maker for Tai Bwo Wannai Trio (planner row qp-mid-skilling).
// Earns 6 Brimhaven Agility Arena tickets -> buys 2x Toadflax (2998) -> gathers 2x Vial of water (227) from Taverley
// Chaos Druids if missing -> collects 2x Swamp toad (2150) at Gnome Stronghold -> brews 2x Agility potion(3) (3034)
// and decants them into Agility potion(4) (3032) -> banks at Ardougne North Bank.
// Usage: bun scripts/route/tbwt-agility-potion.ts <account>
import { ensureBankOpen } from '../../packages/core/src/bank-trip';
import { accountOf, getWorld, openBot, settle } from '../../packages/core/src/bot';
import { depositPack } from '../../packages/core/src/deposit';
import type { Session } from '../../packages/core/src/inprocess';
import { ledgerPhaseOf, setLedgerPhase } from '../../packages/core/src/ledger';
import { componentId } from '../../packages/core/src/logout';
import { PROTECT } from '../../packages/core/src/prayer-guard';
import { waitTicks, waitUntil } from '../../packages/core/src/ticks';
import { goTo } from '../../packages/core/src/walk';
import { BRIMHAVEN_ARENA, inBrimhavenArena, inBrimhavenPit } from '../../packages/workers/src/agility/courses';
import { createTaverleyTravel, runGenericCombatSession } from '../../packages/workers/src/combat/melee-gather';

export const VIAL_WATER = 227;
export const COINS = 995;
export const SWAMP_TOAD = 2150;
export const TOADS_LEGS = 2152;
export const AGILITY_TICKET = 2996;
export const TOADFLAX = 2998;
export const TOADFLAX_UNF = 3002;
export const AGILITY_POT_4 = 3032;
export const AGILITY_POT_3 = 3034;
export const AGILITY_POT_2 = 3036;

const FALADOR_WEST_BANK = { x: 2946, z: 3368, level: 0 } as const;
const ARDY_NORTH_BANK = { x: 2616, z: 3332, level: 0 } as const;
const ARDY_PORT = { x: 2683, z: 3275, level: 0 } as const;
const BRIMHAVEN_PORT = { x: 2772, z: 3234, level: 0 } as const;
const GNOME_GATE_SOUTH = { x: 2461, z: 3381, level: 0 } as const;
const GNOME_GATE_NORTH = { x: 2461, z: 3386, level: 0 } as const;
const GNOME_SWAMP = { x: 2421, z: 3510, level: 0 } as const;

const MELEE_WEAPONS = [4587, 1305, 1434, 1333, 1303, 1215, 35, 1329, 1325, 2402, 1353, 1323, 1321] as const;
const FOODS = [385, 373, 379, 329, 333, 1891, 315, 361] as const;

const PLAIN_EDGES = new Set<string>();
const TRAP_EDGES = new Set([
    '0,3-0,4', '2,0-2,1', '2,3-3,3', // spinning blades
    '0,2-0,3', '1,0-1,1', '3,2-4,2',
    '1,3-1,4', '3,1-4,1', '3,3-4,3',
    '1,1-2,1', '1,3-2,3', '2,2-2,3',
    '1,2-2,2', '2,1-3,1', '3,2-3,3',
]);
const BLOCKED_EDGES = new Set(['0,2-1,2', '4,3-4,4']);
const PLANK_IDS = new Set([3570, 3571, 3572]);
const DRUID_IGNORE_LOOT_IDS = [
    199, 201, 205, 209, 211, 213, 215, 217, 219, // herbs (keep 203 tarromin for 47 mortton, 207 ranarr for 41 eadgar)
    231, 1617, 1619, 1621, 1623, 985, 987, // snape grass, uncuts, key halves
] as const;

function edgeKey(ax: number, az: number, bx: number, bz: number): string {
    return ax < bx || (ax === bx && az < bz) ? `${ax},${az}-${bx},${bz}` : `${bx},${bz}-${ax},${az}`;
}

function bfsNextPlatform(sx: number, sz: number, tx: number, tz: number, blocked?: ReadonlySet<string>): { nx: number; nz: number } | undefined {
    if (sx === tx && sz === tz) return undefined;
    const prev = new Map<string, string>();
    const seen = new Set<string>([`${sx},${sz}`]);
    const queue: Array<[number, number]> = [[sx, sz]];
    const dirs: Array<[number, number]> = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    while (queue.length > 0) {
        const [cx, cz] = queue.shift()!;
        if (cx === tx && cz === tz) break;
        const nbrs = dirs
            .map(([dx, dz]) => [cx + dx, cz + dz] as [number, number])
            .filter(([nx, nz]) => nx >= 0 && nx <= 4 && nz >= 0 && nz <= 4 && !BLOCKED_EDGES.has(edgeKey(cx, cz, nx, nz)))
            .sort(([ax, az], [bx, bz]) => (blocked?.has(edgeKey(cx, cz, ax, az)) ? 1 : 0) - (blocked?.has(edgeKey(cx, cz, bx, bz)) ? 1 : 0));
        for (const [nx, nz] of nbrs) {
            const nk = `${nx},${nz}`;
            if (seen.has(nk)) continue;
            if (blocked?.has(edgeKey(cx, cz, nx, nz)) && nbrs.some(([ox, oz]) => !seen.has(`${ox},${oz}`) && !blocked.has(edgeKey(cx, cz, ox, oz)))) {
                continue;
            }
            seen.add(nk);
            prev.set(nk, `${cx},${cz}`);
            queue.push([nx, nz]);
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
    return (s.sdk.getInventory() ?? []).filter(i => i.id === id).reduce((n, i) => n + i.count, 0);
}

function banked(s: Session, id: number): number {
    return (s.sdk.getState()?.bank?.items ?? []).filter(i => i.id === id).reduce((n, i) => n + i.count, 0);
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

async function ensureMainland(s: Session) {
    const p = s.sdk.getState()!.player!;
    if (p.worldX >= 2700 && p.worldZ >= 2900 && p.worldZ <= 3260 && p.level === 0) {
        await charterShip(
            s,
            /^customs officer$/i,
            BRIMHAVEN_PORT,
            [/can i journey on this ship/i, /search away/i, /^ok\.?$/i],
            () => (s.sdk.getState()?.player?.worldX ?? 9999) < 2700,
        );
    }
}

async function earnBrimhavenToadflax(s: Session, wantToadflax: number, stop: () => boolean) {
    await charterShip(
        s,
        /^captain barnaby$/i,
        ARDY_PORT,
        [/^yes please/i],
        () => (s.sdk.getState()?.player?.worldX ?? 0) >= 2750,
    );
    await walkToTile(s, BRIMHAVEN_ARENA.clerkTile, 'agility arena entrance', 2);
    const arenaPaid = () => (((s.client as any)?.varServ?.[BRIMHAVEN_ARENA.varpId] ?? 0) & BRIMHAVEN_ARENA.paidBitMask) !== 0;
    if (!arenaPaid()) {
        await talkDialog(s, /^cap'n izzy/i, [/use the agility arena/i, /here's 200 coins/i], arenaPaid, 50);
    }

    const cAny = s.client as any;
    const origActivate = cAny.activate;
    cAny.activate = function (this: any) {
        if (this.ptype0 === 115 && this.psize === 6) {
            const d: Uint8Array | undefined = this.conn?.in?.data;
            if (d) {
                const ht = d[0] & 0xff;
                if (ht >= 2 && ht <= 6) {
                    this.hintType = 2;
                    this.hintTileX = ((d[1] & 0xff) << 8) | (d[2] & 0xff);
                    this.hintTileZ = ((d[3] & 0xff) << 8) | (d[4] & 0xff);
                } else if (ht === 255) {
                    this.hintType = 0;
                }
            }
        }
        return origActivate.call(this);
    };

    try {
        const down = (s.sdk.getState()?.nearbyLocs ?? []).find(l => l.id === BRIMHAVEN_ARENA.ladderDown.id) ?? BRIMHAVEN_ARENA.ladderDown;
        await s.direct({ type: 'interactLoc', x: down.x, z: down.z, locId: down.id, optionIndex: 1, reason: 'SDK' });
        await waitUntil(s, () => inBrimhavenArena(s.sdk.getState()!.player!), { timeoutTicks: 12 });
        if (!inBrimhavenArena(s.sdk.getState()!.player!)) throw Error('failed to enter Brimhaven arena');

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
        const getEdgeKind = (ax: number, az: number, bx: number, bz: number) => {
            const k = edgeKey(ax, az, bx, bz);
            return PLAIN_EDGES.has(k) ? 'plain' : TRAP_EDGES.has(k) ? 'trap' : 'obs';
        };
        const brokenPlanks = new Set<string>();
        const agilLv = s.sdk.getSkill('Agility')?.baseLevel ?? 1;
        let lastObsKey = '';
        let lastObsId = 0;
        const edgeCooldownUntil = new Map<string, number>();
        let taggedHint = '';
        const needTickets = Math.max(0, wantToadflax * 3 - held(s, TOADFLAX) * 3);
        const cantReachCount = () => (s.sdk.getState()?.gameMessages ?? []).filter(m => /can't reach that/i.test(m.text)).length;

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

        const stepToward = async (targetWx: number, targetWz: number) => {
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
                await s.direct({ type: 'walkTo', x: ncx, z: ncz, running: true, reason: 'SDK' });
                await waitUntil(s, () => {
                    const p = s.sdk.getState()!.player!;
                    const g = toGrid(p.worldX, p.worldZ);
                    return (g.gx === nx && g.gz === nz && Math.abs(p.worldX - ncx) <= 2 && Math.abs(p.worldZ - ncz) <= 2) || p.level < 3;
                }, { timeoutTicks: 12 });
                const curG = toGrid();
                if (s.sdk.getState()!.player!.level === 3 && curG.gx === gx && curG.gz === gz) edgeCooldownUntil.set(curEdge, s.tick() + 45);
                else edgeCooldownUntil.delete(curEdge);
                return;
            }
            if (kind === 'trap') {
                const p0 = s.sdk.getState()!.player!;
                if (Math.abs(p0.worldX - cx) > 2 || Math.abs(p0.worldZ - cz) > 2) {
                    await s.direct({ type: 'walkTo', x: cx, z: cz, running: true, reason: 'SDK' });
                    await waitTicks(s, 3);
                }
                await s.direct({ type: 'walkTo', x: ncx, z: ncz, running: true, reason: 'SDK' });
                const crossed = await waitUntil(s, () => {
                    const p = s.sdk.getState()!.player!;
                    const g = toGrid(p.worldX, p.worldZ);
                    return (g.gx === nx && g.gz === nz && Math.abs(p.worldX - ncx) <= 2 && Math.abs(p.worldZ - ncz) <= 2) || p.level < 3;
                }, { timeoutTicks: 14 });
                if (crossed && s.sdk.getState()!.player!.level === 3) {
                    edgeCooldownUntil.delete(curEdge);
                } else if (s.sdk.getState()!.player!.level === 3) {
                    edgeCooldownUntil.set(curEdge, s.tick() + 45);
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
                    && (dx !== 0 ? l.x > minX && l.x < maxX && Math.abs(l.z - cz) <= 3 : l.z > minZ && l.z < maxZ && Math.abs(l.x - cx) <= 3))
                .sort((a, b) => (Math.abs(a.x - pNow.worldX) + Math.abs(a.z - pNow.worldZ)) - (Math.abs(b.x - pNow.worldX) + Math.abs(b.z - pNow.worldZ)))[0];
            if (!obs) {
                await s.direct({ type: 'walkTo', x: cx, z: cz, running: true, reason: 'SDK' });
                await waitTicks(s, 3);
                edgeCooldownUntil.set(curEdge, s.tick() + 45);
                return;
            }
            lastObsKey = `${obs.id}:${obs.x},${obs.z}`;
            lastObsId = obs.id;
            const cr0 = cantReachCount();
            const res = (await s.direct({ type: 'interactLoc', x: obs.x, z: obs.z, locId: obs.id, optionIndex: 1, reason: 'SDK' })) as { success?: boolean } | undefined;
            if (!res?.success || cantReachCount() > cr0) {
                await s.direct({ type: 'walkTo', x: cx, z: cz, running: true, reason: 'SDK' });
                await waitTicks(s, 3);
                edgeCooldownUntil.set(curEdge, s.tick() + 45);
                return;
            }
            await waitUntil(s, () => {
                const p = s.sdk.getState()!.player!;
                const g = toGrid(p.worldX, p.worldZ);
                return cantReachCount() > cr0 || (g.gx === nx && g.gz === nz && Math.abs(p.worldX - ncx) <= 3 && Math.abs(p.worldZ - ncz) <= 3) || p.level < 3;
            }, { timeoutTicks: 22 });
            const curG = toGrid();
            if (s.sdk.getState()!.player!.level === 3 && curG.gx === gx && curG.gz === gz) {
                edgeCooldownUntil.set(curEdge, s.tick() + 45);
            } else {
                edgeCooldownUntil.delete(curEdge);
            }
        };

        const seenMsgs = new Set<string>();
        const tagRe = /more than one pillar|received an Agility Arena Ticket|only get one ticket at a time/i;
        const arenaDeadline = s.tick() + 6500;
        let lastLog = s.tick();
        while (s.tick() < arenaDeadline && held(s, AGILITY_TICKET) < needTickets && !stop()) {
            if (s.tick() - lastLog >= 100) {
                lastLog = s.tick();
                const p = s.sdk.getState()?.player;
                console.log(`[TBWT_POT] arena tick=${s.tick()} pos=${p?.worldX},${p?.worldZ},${p?.level} tickets=${held(s, AGILITY_TICKET)}/${needTickets} hint=${cAny?.hintType}:${cAny?.hintTileX},${cAny?.hintTileZ}`);
            }
            const hp = s.sdk.getSkill('Hitpoints')?.level ?? 99;
            if (hp <= 22) {
                const food = s.sdk.getInventory().find(i => FOODS.includes(i.id as any));
                if (food) await s.direct({ type: 'useInventoryItem', slot: food.slot, optionIndex: 1, reason: 'SDK' });
            }
            await closeDialog(s);
            if (await pitOutIfNeeded()) continue;
            const hx: number | undefined = cAny?.hintType === 2 && Number.isInteger(cAny?.hintTileX) ? cAny.hintTileX : undefined;
            const hz: number | undefined = cAny?.hintType === 2 && Number.isInteger(cAny?.hintTileZ) ? cAny.hintTileZ : undefined;
            const curHint = hx !== undefined && hz !== undefined ? `${hx},${hz}` : '';
            if (curHint && curHint !== taggedHint) {
                const tg = toGrid(hx!, hz!);
                const curG = toGrid();
                if (curG.gx === tg.gx && curG.gz === tg.gz) {
                    const pillar = (s.sdk.getState()?.nearbyLocs ?? [])
                        .filter(l => BRIMHAVEN_ARENA.pillarLocIds.includes(l.id) && Math.abs(l.x - hx!) <= 1 && Math.abs(l.z - hz!) <= 1)
                        .sort((a, b) => (a.reachable === false ? 1 : 0) - (b.reachable === false ? 1 : 0))[0];
                    if (pillar) {
                        const beforeTix = held(s, AGILITY_TICKET);
                        const cr0 = cantReachCount();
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
                            return cantReachCount() > cr0 || !!s.sdk.getState()?.dialog?.isOpen || cAny?.hintTileX !== hx || cAny?.hintTileZ !== hz;
                        }, { timeoutTicks: 8 });
                        await closeDialog(s);
                        if (got) {
                            taggedHint = curHint;
                            continue;
                        }
                    }
                    await s.direct({ type: 'walkTo', x: tg.cx, z: tg.cz, running: true, reason: 'SDK' });
                    await waitTicks(s, 2);
                    continue;
                }
                await stepToward(hx!, hz!);
            } else {
                await waitTicks(s, 2);
            }
        }
        if (held(s, AGILITY_TICKET) < needTickets) {
            throw Error(`earned ${held(s, AGILITY_TICKET)}/${needTickets} Agility Arena tickets`);
        }

        const exitDeadline = s.tick() + 400;
        while (s.tick() < exitDeadline && (inBrimhavenArena(s.sdk.getState()!.player!) || inBrimhavenPit(s.sdk.getState()!.player!))) {
            await closeDialog(s);
            if (await pitOutIfNeeded()) continue;
            const curG = toGrid();
            if (curG.gx === 4 && curG.gz === 4) {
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
    } finally {
        cAny.activate = origActivate;
    }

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

    await charterShip(
        s,
        /^customs officer$/i,
        BRIMHAVEN_PORT,
        [/can i journey on this ship/i, /search away/i, /^ok\.?$/i],
        () => (s.sdk.getState()?.player?.worldX ?? 9999) < 2700,
    );
}

async function gatherSwampToads(s: Session, wantLegs: number, stop: () => boolean) {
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

export async function makeTbwtAgilityPotion(s: Session, opts: { cap?: number; stop?: () => boolean } = {}) {
    const start = s.tick();
    const cap = opts.cap ?? Number(process.env.CAP ?? 11000);
    const stop = () => !!opts.stop?.() || s.tick() - start >= cap;

    if (held(s, AGILITY_POT_4) >= 1) {
        return { ok: true, ticks: 0, potion4: held(s, AGILITY_POT_4), alreadyOwned: true };
    }

    await dropUnbankables(s);
    await ensureMainland(s);
    const p0 = s.sdk.getState()!.player!;
    const initBank = p0.worldX >= 2850 ? FALADOR_WEST_BANK : ARDY_NORTH_BANK;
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
    console.log(`[TBWT_POT] initBank=${initBank.x},${initBank.z} vials=${owned(s, VIAL_WATER)}/${wantVials} unf=${totalUnf} pot3=${total3}`);
    if (owned(s, VIAL_WATER) < wantVials) {
        await depositPack(s, i => i.id === 2528 || i.id === 2875);
        const wornWep = s.sdk.getEquipment().find(e => e.slot === 3)?.id;
        const bankItems = s.sdk.getState()?.bank?.items ?? [];
        const wep = wornWep ? undefined : MELEE_WEAPONS.map(id => bankItems.find(i => i.id === id)).find(Boolean);
        if (wep) await s.bot.withdrawItem(wep, 1);
        const foodRow = FOODS.map(id => bankItems.find(i => i.id === id)).find(Boolean);
        if (foodRow) await s.bot.withdrawItem(foodRow, Math.min(4, foodRow.count));
        await s.bot.closeBank();
        if (wep) {
            const invWep = s.sdk.getInventory().find(i => i.id === wep.id);
            if (invWep) await s.bot.equipItem(invWep);
        }

        for (let trip = 0; trip < 3 && owned(s, VIAL_WATER) < wantVials && !stop(); trip++) {
            const tripBankVials = banked(s, VIAL_WATER);
            console.log(`[TBWT_POT] druid trip=${trip + 1} ownedVials=${owned(s, VIAL_WATER)}/${wantVials}`);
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
            if (owned(s, VIAL_WATER) >= wantVials) break;
            await depositPack(s, i => i.id === 2528 || i.id === 2875 || FOODS.includes(i.id as any) || i.id === VIAL_WATER);
            await s.bot.closeBank();
        }
    }

    if (owned(s, VIAL_WATER) + owned(s, TOADFLAX_UNF) + owned(s, AGILITY_POT_3) < 2) {
        throw Error(`insufficient Vials of water (227): ${owned(s, VIAL_WATER)}/${wantVials}`);
    }

    // Withdraw exact potion supplies + coins for Brimhaven Agility Arena.
    await depositPack(s, i => i.id === 2528 || i.id === 2875);
    const bankItems = s.sdk.getState()?.bank?.items ?? [];
    const takeUpTo = async (id: number, count: number) => {
        if (count <= 0) return;
        const row = (s.sdk.getState()?.bank?.items ?? []).find(i => i.id === id);
        if (!row) return;
        await s.bot.withdrawItem(row, Math.min(count, row.count));
        await waitUntil(s, () => held(s, id) >= Math.min(count, row.count), { timeoutTicks: 5 });
    };
    const coinRow = bankItems.find(i => i.id === COINS);
    if (coinRow) await takeUpTo(COINS, Math.min(600, coinRow.count));
    if (held(s, COINS) < 260) throw Error(`need >= 260 coins for Brimhaven + boat, have ${held(s, COINS)}`);
    await takeUpTo(VIAL_WATER, 2);
    await takeUpTo(TOADFLAX_UNF, 2);
    await takeUpTo(TOADFLAX, 2);
    await takeUpTo(TOADS_LEGS, 2);
    await takeUpTo(AGILITY_POT_3, 2);
    await takeUpTo(AGILITY_TICKET, 6);
    for (const fid of FOODS) {
        if (held(s, fid) > 0) break;
        const row = bankItems.find(i => i.id === fid);
        if (row) {
            await takeUpTo(fid, Math.min(4, row.count));
            break;
        }
    }
    await s.bot.closeBank();

    const wantToadflaxTotal = Math.max(0, 2 - held(s, TOADFLAX_UNF) - held(s, AGILITY_POT_3));
    console.log(`[TBWT_POT] need toadflax=${wantToadflaxTotal} legsNeeded=${Math.max(0, 2 - held(s, AGILITY_POT_3))} coins=${held(s, COINS)}`);
    if (held(s, TOADFLAX) < wantToadflaxTotal) {
        await earnBrimhavenToadflax(s, wantToadflaxTotal, stop);
    }

    const wantLegsTotal = Math.max(0, 2 - held(s, AGILITY_POT_3));
    if (held(s, TOADS_LEGS) < wantLegsTotal) {
        console.log(`[TBWT_POT] gathering ${wantLegsTotal} swamp toads`);
        await gatherSwampToads(s, wantLegsTotal, stop);
    }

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

    // Exit Gnome gate if inside Stronghold, step clear south of gate, then bank at Ardougne North Bank.
    if ((s.sdk.getState()?.player?.worldZ ?? 0) >= 3385 && (s.sdk.getState()?.player?.worldX ?? 9999) < 2500) {
        await walkToTile(s, GNOME_GATE_NORTH, 'Gnome gate exit', 2);
        for (let i = 0; i < 6 && (s.sdk.getState()?.player?.worldZ ?? 0) >= 3385; i++) {
            const gate = (s.sdk.getState()?.nearbyLocs ?? []).find(l => l.id === 190 || (/gate/i.test(l.name) && Math.abs(l.x - 2459) <= 2 && Math.abs(l.z - 3383) <= 2));
            if (gate) await s.direct({ type: 'interactLoc', x: gate.x, z: gate.z, locId: gate.id, optionIndex: 1, reason: 'SDK' });
            await waitUntil(s, () => (s.sdk.getState()?.player?.worldZ ?? 0) < 3385, { timeoutTicks: 8 });
        }
        await s.direct({ type: 'walkTo', x: 2461, z: 3378, running: true, reason: 'SDK' });
        await waitUntil(s, () => (s.sdk.getState()?.player?.worldZ ?? 9999) <= 3380, { timeoutTicks: 8 });
    }
    await walkToTile(s, ARDY_NORTH_BANK, 'Ardy bank final', 3);
    const finalBank = await ensureBankOpen(s as any, { targetBank: ARDY_NORTH_BANK, boundsRadius: 4, requireObservation: true, timeoutTicks: 15, stop });
    if (!finalBank.ok) throw Error('failed to open Ardy bank to deposit Agility potion(4)');
    await depositPack(s, i => i.id === 2528 || i.id === 2875);
    await s.bot.closeBank().catch(() => {});

    return { ok: true, ticks: s.tick() - start, potion4: 1, alreadyOwned: false };
}

if (import.meta.main) {
    const [account] = process.argv.slice(2);
    if (!account) {
        console.log('RESULT fail usage: bun scripts/route/tbwt-agility-potion.ts <account>');
        process.exit(2);
    }
    let stopped = '';
    const s = await openBot(account, { onStop: async (_session, detail) => { stopped = String(detail); } });
    try {
        const receipt = await makeTbwtAgilityPotion(s, { stop: () => !!stopped });
        const ok = await settle([s], receipt.ok, `tbwt-agility-potion ${JSON.stringify(receipt)}`);
        console.log(`RESULT ${ok ? 'ok' : 'fail'} tbwt-agility-potion ${JSON.stringify(receipt)}`);
        if (!ok) process.exitCode = 1;
    } catch (err) {
        await settle([s], false, String(err));
        console.error(`RESULT fail tbwt-agility-potion ${String(err)}${stopped ? ` stopped=${stopped}` : ''}`);
        process.exitCode = 1;
    }
}

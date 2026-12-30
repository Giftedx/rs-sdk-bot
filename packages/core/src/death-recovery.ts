// Death recovery for every bot that is not on a record run. On death the server drops the pack and the worn items on
// the death tile for ^lootdrop_duration = 200 ticks (content/scripts/player/scripts/death.rs2:134-135,
// drop tables/configs/lootdrop.constant). A tradeable item shows only to its owner for objRevealTicks (100) of those
// (engine InvOps.ts INV_DROPALL, WorldConfig.ts). The bot runs back from the respawn, picks its own items up and
// wears again what it wore. Then the session ends as a death, as before: the controller decides what runs next.
// It does not go back into the Wilderness (a player kill gives the items to the killer), past the despawn, or when
// a hunting NPC stronger than the bot stands near the tile (lootRisk in loot.ts). `DEATH_RECOVERY <result> ...`.
import { appendFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { isOwnKillLootBlockedResult, lootRisk, unitValue, type LootTables } from './loot';
import { clientHasNpcMatch } from './own-hitsplats';
import { wildernessLevel } from './prayer-guard';
import { targetsMe } from './randomevents';
import { waitUntil, type TickSource } from './ticks';
import { countWhere } from './inventory-count';
import { combatEventCursor } from './combat-event-cursor';

export type Tile = { x: number; z: number; level: number };
/** The last tick alive of a session that ended in a death: the tile, what the account held, and the source of the most damage. */
export interface DeathRecord { readonly tick: number; readonly at: { readonly x: number; readonly z: number; readonly level: number }; readonly by: string; readonly combat: number; readonly held: ReadonlyMap<number, number>;
    /** The Hitpoints after the respawn, when the login saw it. A kill by a player, or the mark of one, leaves 1 (server death.rs2). */
    respawnHp?: number }
export type DeathSnapshot = { tick: number; at: Tile; lifeId?: number; pack: { id: number; count: number }[]; worn: number[] };

// Ticks the death drop stays on the ground, and the ticks kept back for the pickups at the end.
export const DROP_TICKS = 200, PICKUP_MARGIN = 15;
// A run covers at most 2 tiles a tick: a tile farther than this from the respawn cannot be reached in time.
export const RUN_TILES_PER_TICK = 2;
// Ticks to wait for the respawn; ticks for each pickup.
export const RESPAWN_TICKS = 20, PICKUP_TICKS = 8, PICKUP_TRIES = 3;
// A death tile this near (same level) gets one plain walk first: on the bench goTo stood 37 ticks before it moved
// for an 11-tile walk (extra:death-recovery, respawn=6 walk=49). The planned walk runs only when the plain one fails.
export const NEAR_WALK = 20;
// The drop lands where the server stopped the player, a few steps past the last state with Hitpoints (death.rs2 player_death).
export const DROP_DRIFT = 8;
const WEAR = /^(wield|wear)$/i;
const cheb = (a: { x: number; z: number }, b: { x: number; z: number }) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));

// The bot's state on its last tick alive.
export function snapshot(st: any): DeathSnapshot | null {
    const p = st?.player;
    if (!p || p.isDead) return null;
    return {
        tick: st.tick ?? 0, at: { x: p.worldX, z: p.worldZ, level: p.level ?? 0 }, lifeId: p.lifeId,
        pack: (st.inventory ?? []).map((i: any) => ({ id: i.id, count: i.count ?? 1 })),
        worn: (st.equipment ?? []).filter(Boolean).map((i: any) => i.id),
    };
}

/** The rune essence mine. Only a wizard's teleport goes in, to one of 22 tiles (essence_mine.rs2:25), so no walk plan ends there. */
const inEssenceMine = (t: { x: number; z: number }): boolean => t.x >= 2880 && t.x <= 2943 && t.z >= 4800 && t.z <= 4863;
/** Aubury's shop in Varrock, the nearest of those wizards to the respawn: 239 tiles. */
const AUBURY = { x: 3253, z: 3401, level: 0 };

/** True when a run in a straight line from `at` cannot reach the death tile, or the way into its mine, in `left` ticks. */
export const outOfReach = (d: Tile, at: { x: number; z: number }, left: number): boolean =>
    left <= 0 || cheb(at, inEssenceMine(d) && !inEssenceMine(at) ? AUBURY : d) > left * RUN_TILES_PER_TICK;

// Null when the bot can go back, else the reason it cannot.
export function deathPlan(d: DeathSnapshot, now: number, at: { x: number; z: number; level: number }): string | null {
    if (wildernessLevel(d.at.x, d.at.z) > 0) return 'wilderness';
    if (d.pack.length === 0 && d.worn.length === 0) return 'nothing';
    const left = d.tick + DROP_TICKS - PICKUP_MARGIN - now;
    // The flat distance is a lower bound on the walk on any level: a death tile upstairs is no nearer.
    if (outOfReach(d.at, at, left)) return 'too-far';
    return null;
}

export interface RecoverySession extends TickSource {
    direct(a: any): Promise<unknown>;
}
export interface RecoveryOptions {
    // Walks to the tile in at most `ticks` and resolves when the walk ends. The signal aborts it when it can no longer arrive.
    walk(to: Tile, signal: AbortSignal, ticks: number): Promise<{ ok: boolean; reason?: string; detail?: string }>;
    tables: LootTables;
    danger: ReadonlyMap<number, number>;
    friends: ReadonlySet<string>;
    log(line: string): void;
}

const until = (s: RecoverySession, pred: (st: any) => boolean, ticks: number) => waitUntil(s, st => !!st && pred(st), { timeoutTicks: ticks });
const countOf = (st: any, id: number) => countWhere((st?.inventory ?? []), (i: any) => i.id === id);

async function wearBack(s: RecoverySession, worn: readonly number[]): Promise<number> {
    let n = 0;
    for (const id of worn) {
        const st = s.sdk.getState();
        if ((st?.equipment ?? []).some((i: any) => i?.id === id)) continue;
        const item = (st?.inventory ?? []).find((i: any) => i.id === id);
        const op = item?.optionsWithIndex?.find((o: any) => WEAR.test(o.text ?? ''));
        if (!item || !op) continue;
        await s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: op.opIndex, reason: 'death-recovery' });
        if (await until(s, q => (q?.equipment ?? []).some((i: any) => i?.id === id), 3)) n++;
    }
    return n;
}

// The stall guard is off while a recovery runs (bot/open.ts), so a walk that does not answer the stop must not hold the login.
async function walkOrStop(o: RecoveryOptions, to: Tile, signal: AbortSignal, ticks: number): Promise<{ ok: boolean; reason?: string; detail?: string }> {
    return Promise.race([o.walk(to, signal, ticks), new Promise<{ ok: boolean; reason: string; detail: string }>(resolve => {
        const end = () => setImmediate(() => resolve({ ok: false, reason: 'aborted', detail: String(signal.reason) }));
        if (signal.aborted) end();
        else signal.addEventListener('abort', end, { once: true });
    })]);
}

/** From the respawn through Aubury's teleport into the essence mine. */
async function enterEssenceMine(s: RecoverySession, o: RecoveryOptions, signal: AbortSignal, ticks: number): Promise<{ ok: boolean; reason?: string; detail?: string }> {
    const inside = (st: any) => !!st?.player && inEssenceMine({ x: st.player.worldX, z: st.player.worldZ });
    if (inside(s.sdk.getState())) return { ok: true };
    const walked = await walkOrStop(o, AUBURY, signal, ticks);
    if (!walked.ok) return walked;
    for (let i = 0; i < 3 && !signal.aborted; i++) {
        const npc = (s.sdk.getState()?.nearbyNpcs ?? []).find((n: any) => /^aubury$/i.test(n.name ?? ''));
        const op = npc?.optionsWithIndex?.find((x: any) => /teleport/i.test(x.text ?? ''));
        if (npc && op) await s.direct({ type: 'interactNpc', npcIndex: npc.index, optionIndex: op.opIndex, reason: 'death-recovery' });
        if (await waitUntil(s, inside, { timeoutTicks: 12, signal })) return { ok: true };
    }
    return { ok: false, reason: 'no-mine-teleport' };
}

// Runs the recovery and returns its result line (also logged).
export async function recoverDeath(s: RecoverySession, d: DeathSnapshot, o: RecoveryOptions): Promise<string> {
    const begin = s.tick();
    // The tick each stage ended, counted from the start: the respawn and the walk.
    let respawn = -1, walk = -1;
    const stages = () => `${respawn >= 0 ? ` respawn=${respawn}` : ''}${walk >= 0 ? ` walk=${walk}` : ''}`;
    const done = (result: string, extra = '') => { const line = `DEATH_RECOVERY ${result} at=${d.at.x},${d.at.z} ticks=${s.tick() - begin}${stages()}${extra}`; o.log(line); return line; };
    const alive = await until(s, st => !!st?.player && !st.player.isDead && (d.lifeId === undefined || st.player.lifeId !== d.lifeId || cheb({ x: st.player.worldX, z: st.player.worldZ }, d.at) > 1), RESPAWN_TICKS);
    if (!alive) return done('skip-no-respawn');
    respawn = s.tick() - begin;
    const p = s.sdk.getState().player;
    const why = deathPlan(d, s.tick(), { x: p.worldX, z: p.worldZ, level: p.level ?? 0 });
    if (why) return done(`skip-${why}`);
    const deadline = d.tick + DROP_TICKS - PICKUP_MARGIN;
    const stop = new AbortController();
    // A walk that stands or takes a long way round ends as soon as the straight line is too long for the ticks left.
    const off = s.onTick(() => {
        const q = s.sdk.getState()?.player, left = deadline - s.tick();
        if (left <= 0 || q && outOfReach(d.at, { x: q.worldX, z: q.worldZ }, left)) stop.abort(new Error('the goods despawn first'));
    });
    let walked: { ok: boolean; reason?: string; detail?: string } = { ok: false };
    const near = (q: any) => !!q?.player && q.player.level === d.at.level && cheb({ x: q.player.worldX, z: q.player.worldZ }, d.at) <= 1;
    try {
        const plainWalk = async (): Promise<void> => {
            const from = s.sdk.getState()?.player;
            if (!from || from.level !== d.at.level || cheb({ x: from.worldX, z: from.worldZ }, d.at) > NEAR_WALK) return;
            await s.direct({ type: 'walkTo', x: d.at.x, z: d.at.z, running: true, reason: 'death-recovery' });
            if (await waitUntil(s, near, { timeoutTicks: NEAR_WALK, signal: stop.signal })) walked = { ok: true };
        };
        await plainWalk();
        const entered = walked.ok || stop.signal.aborted || !inEssenceMine(d.at) ? null : await enterEssenceMine(s, o, stop.signal, deadline - s.tick());
        if (entered && !entered.ok) walked = entered;
        else if (!walked.ok && !stop.signal.aborted) {
            walked = await walkOrStop(o, d.at, stop.signal, deadline - s.tick());
            // The planned walk can end two tiles from its goal.
            if (!near(s.sdk.getState()) && !stop.signal.aborted) await plainWalk();
        }
    } finally { off(); walk = s.tick() - begin; }
    const q = s.sdk.getState()?.player;
    if (!q || q.level !== d.at.level || cheb({ x: q.worldX, z: q.worldZ }, d.at) > 1) return done('skip-walk', ` now=${q ? `${q.worldX},${q.worldZ},${q.level}` : '?'} reason=${walked.reason ?? 'not-there'}${walked.detail ? ` detail=${walked.detail.slice(0, 160)}` : ''}`);
    // The pile nearest the death tile that holds most kinds of our own items, the most valuable item first.
    const ours = new Set([...d.pack.map(i => i.id), ...d.worn]);
    const byTile = new Map<string, any[]>();
    // The zone of the pile can come a tick after the last step.
    await until(s, st => (st.groundItems ?? []).some((g: any) => ours.has(g.id) && cheb(g, d.at) <= DROP_DRIFT), 3);
    for (const g of (s.sdk.getState()?.groundItems ?? []) as any[]) {
        if (!ours.has(g.id) || cheb(g, d.at) > DROP_DRIFT) continue;
        const key = `${g.x},${g.z}`;
        byTile.set(key, [...byTile.get(key) ?? [], g]);
    }
    const piles = ([...byTile.values()].sort((a, b) => b.length - a.length || cheb(a[0], d.at) - cheb(b[0], d.at))[0] ?? [])
        .sort((a, b) => unitValue(b.id, o.tables) * b.count - unitValue(a.id, o.tables) * a.count);
    if (!piles.length) {
        // Nothing to pick up is a failure of the walk: the line says what lies there.
        const seen = (s.sdk.getState()?.groundItems ?? []) as any[];
        const own = seen.filter(g => ours.has(g.id)).sort((a, b) => cheb(a, d.at) - cheb(b, d.at))[0];
        return done('empty', ` lost=${d.pack.length} worn=${d.worn.length} seen=${seen.length} nearest=${own ? `${own.id}@${own.x},${own.z}` : 'none'} left=${deadline - s.tick()}`);
    }
    let picked = 0;
    // The own-loot guard refuses a tile that holds two piles of one item, and its answer stays the same: the next item goes first.
    const refused = new Set<number>();
    for (const g of piles) {
        if (refused.has(g.id)) continue;
        const st = s.sdk.getState();
        const risk = lootRisk(st, { ...g, distance: 0 }, o.danger, o.friends);
        // A fight that the walk brought on is no reason to leave the gear; a stronger hunter or a stranger is.
        if (risk && risk !== 'combat' && risk !== 'hp') return done(`abort-${risk}`, ` picked=${picked} of=${piles.length}`);
        if ((st?.inventory ?? []).length >= 28) await wearBack(s, d.worn);
        const before = countOf(s.sdk.getState(), g.id);
        for (let k = 0; k < PICKUP_TRIES; k++) {
            if (!(s.sdk.getState()?.groundItems ?? []).some((x: any) => x.id === g.id && x.x === g.x && x.z === g.z)) break;
            const res = await s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: g.id, reason: 'death-recovery' });
            if (isOwnKillLootBlockedResult(res)) { refused.add(g.id); break; }
            if (await until(s, q2 => countOf(q2, g.id) > before, PICKUP_TICKS)) { picked++; break; }
        }
    }
    const worn = await wearBack(s, d.worn);
    return done(picked === piles.length ? 'ok' : 'partial', ` picked=${picked} of=${piles.length} worn=${worn}${refused.size ? ` refused=${[...refused].join('/')}` : ''}`);
}

// The flee guard (randomevents.ts `flee`) starts at this share of the maximum Hitpoints or at FLEE_HITS estimated hits
// of the attacker (randomevents/combat.ts fleeHpLine), whichever is higher, when no guard of the session eats from the pack (hp-floor.ts sessionFeeds).
// A 30 Hitpoints account flees at 9 or more; a 10 Hitpoints account flees at 6 against a level 9 Wizard.
export { FLEE_HP } from './hp-floor';

// ---- death cause ----
// The damage the player took in the last CAUSE_TICKS ticks, by source, from the state's combat events. On a death
// openBot logs `DEATH at=x,z,level wild=N hp=h/max by=<source> taken=<damage> hits=<n> script=<file>`: the source
// that did the most damage, so each death can be fixed by its cause. The client can miss hitsplats, so `taken` is
// the larger of the hitsplat damage and the Hitpoints the player lost in the same ticks, and with no hitsplat in the
// window `by` names the last NPC that attacked the player in ATTACKER_TICKS ticks.
export const CAUSE_TICKS = 20;
export const ATTACKER_TICKS = 100;
export type Hit = { tick: number; damage: number; source: string };

// The name of a damage source: an NPC as `name#id`, a player as `player:name`. The client names the source by the
// entity the player faces (StateCollector decodeFaceEntity), so an index below 0 is a hit with no known source.
export function sourceName(st: any, type: string, index: number): string {
    if (index < 0 && (type === 'npc' || type === 'other_player')) return 'unknown';
    if (type === 'npc') { const n = (st?.nearbyNpcs ?? []).find((x: any) => x.index === index); return n ? `${String(n.name ?? 'npc').replace(/\s+/g, '_')}#${n.id}` : `npc@${index}`; }
    if (type === 'other_player') { const q = (st?.nearbyPlayers ?? []).find((x: any) => x.index === index); return `player:${q?.name ?? index}`; }
    return type;
}

// The nearest player whose combat target is this player: a target slot that is no other nearby player (targetsMe).
export function attackingPlayer(st: any): any | undefined {
    const others = st?.nearbyPlayers;
    if (!others || others.length === 0) return undefined;
    let best: any | undefined;
    let bestDist = Infinity;
    for (let i = 0; i < others.length; i++) {
        const q = others[i];
        if (!q || q.combatTargetType !== 'player' || typeof q.combatTargetIndex !== 'number' || q.combatTargetIndex < 0) continue;
        let targetsOther = false;
        for (let k = 0; k < others.length; k++) {
            if (others[k]?.index === q.combatTargetIndex) { targetsOther = true; break; }
        }
        if (targetsOther) continue;
        const d = q.distance ?? 99;
        if (!best || d < bestDist) { best = q; bestDist = d; }
    }
    return best;
}

export function damageLog() {
    const hits: Hit[] = [];
    const events = combatEventCursor();
    // Hitpoints lost per tick, from the player's hp; the last NPC that attacked the player.
    const drops: { tick: number; damage: number }[] = [];
    let lastHp: number | undefined;
    let attacker: { tick: number; source: string } | undefined;
    let lastTick = 0;
    return {
        // Reads the new damage_taken events, the Hitpoints and the attackers of a tick.
        read(st: any, client?: unknown) {
            const tick = st?.tick ?? 0;
            lastTick = tick;
            const hp = st?.player?.hp;
            if (typeof hp === 'number' && Number.isFinite(hp)) {
                if (lastHp !== undefined && hp < lastHp) drops.push({ tick, damage: lastHp - hp });
                lastHp = hp;
            }
            const clientSlot = (client as { selfSlot?: unknown } | undefined)?.selfSlot;
            const selfSlot = typeof clientSlot === 'number' && clientSlot >= 0 ? clientSlot : st?.player?.index;
            const resolvedSelf = typeof selfSlot === 'number' && selfSlot >= 0 ? selfSlot : -1;
            let near: any | undefined;
            const npcs = clientHasNpcMatch(client, st, resolvedSelf) ? st?.nearbyNpcs : undefined;
            if (npcs && npcs.length > 0) {
                let nearDist = Infinity;
                for (let i = 0; i < npcs.length; i++) {
                    const n = npcs[i];
                    if (!n || typeof n.targetIndex !== 'number' || n.targetIndex < 32768 || !targetsMe(st, n, selfSlot)) continue;
                    const d = n.distance ?? 99;
                    if (!near || d < nearDist) { near = n; nearDist = d; }
                }
            }
            const foe = attackingPlayer(st);
            // A player that attacks this player is the attacker before an NPC: in the Wilderness the player kills.
            if (foe) attacker = { tick, source: `player:${foe.name ?? foe.index}` };
            else if (near) attacker = { tick, source: sourceName(st, 'npc', near.index) };
            // Each new event once; one publication can hold several hits (combat-event-cursor.ts).
            for (const e of events.next<any>(st?.combatEvents)) {
                // A hit of another player on an NPC is `damage_taken` too, with an NPC as its target.
                if (e?.type !== 'damage_taken' || (e.targetType !== undefined && e.targetType !== 'player')) continue;
                const named = sourceName(st, e.sourceType, e.sourceIndex);
                // A hit with no faced source counts for the attacker of the last ATTACKER_TICKS ticks.
                const hitTick = e.tick ?? st.tick ?? 0;
                const source = named === 'unknown' && attacker && hitTick - attacker.tick <= ATTACKER_TICKS ? attacker.source : named;
                const hit = { tick: hitTick, damage: e.damage ?? 0, source };
                hits.push(hit);
                if (!attacker || hit.tick >= attacker.tick) attacker = { tick: hit.tick, source: hit.source };
            }
            const now = tick;
            while (hits.length && now - hits[0]!.tick > CAUSE_TICKS) hits.shift();
            while (drops.length && now - drops[0]!.tick > CAUSE_TICKS) drops.shift();
        },
        // The death line's cause fields.
        cause(): string {
            const by = new Map<string, number>();
            for (const h of hits) by.set(h.source, (by.get(h.source) ?? 0) + h.damage);
            // The named source that did the most damage; hits with no known source fall to the last attacker.
            const top = [...by].sort((a, b) => b[1] - a[1]).find(([name]) => name !== 'unknown');
            const last = attacker && lastTick - attacker.tick <= ATTACKER_TICKS ? attacker.source : undefined;
            const taken = Math.max(hits.reduce((n, h) => n + h.damage, 0), drops.reduce((n, h) => n + h.damage, 0));
            return `by=${top?.[0] ?? last ?? 'unknown'} taken=${taken} hits=${hits.length}`;
        },
    };
}

// The alert line of a live death, in the .practice/alerts.jsonl format of scripts/monitor.ts. openBot writes it
// itself, so a death makes an alert when no monitor runs.
export type DeathAlert = { at: number; level: 'error'; key: string; text: string; bot: string };
export const deathAlert = (bot: string, line: string, at: number): DeathAlert =>
    ({ at, level: 'error', key: `died-${bot}-${at}`, bot, text: `${bot} died: ${line.slice(0, 160)}` });
export function appendDeathAlert(root: string, alert: DeathAlert): boolean {
    try {
        const prac = join(root, '.practice');
        mkdirSync(prac, { recursive: true });
        appendFileSync(join(prac, 'alerts.jsonl'), JSON.stringify(alert) + '\n');
        return true;
    } catch { return false; }
}

/** The death of a session for its runner (bot/monitors.ts deathRecordOf). `cause` is damageLog().cause(). */
export function deathRecord(d: DeathSnapshot, cause: string, combat: number): DeathRecord {
    const held = new Map<number, number>();
    for (const { id, count } of [...d.pack, ...d.worn.map(id => ({ id, count: 1 }))]) held.set(id, (held.get(id) ?? 0) + count);
    return { tick: d.tick, at: { ...d.at }, by: /^by=(.*?) taken=/.exec(cause)?.[1] ?? 'unknown', combat, held };
}

export const deathLine = (d: DeathSnapshot | null, hp: string, cause: string, script: string) =>
    `DEATH at=${d ? `${d.at.x},${d.at.z},${d.at.level}` : 'unknown'} wild=${d ? wildernessLevel(d.at.x, d.at.z) : 0} hp=${hp} ${cause} script=${script.split(/[\\/]/).at(-1) ?? script}`;

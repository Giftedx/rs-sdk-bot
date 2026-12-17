// The ticks of a melee fight loop by cause, so the idle ticks of a fight can be split and cut. The ledger
// (packages/core/src/ledger.ts) counts an idle tick with damage dealt in the last 8 ticks as `combat`: that bucket holds
// the weapon's own cooldown (3 of every 4 ticks with a scimitar, not waste) together with real gaps. This watcher reads
// the same state each tick and gives each fight tick one cause:
//   swing     the player hit or missed this tick (a damage_dealt splat on the NPC it faces, StateCollector.ts)
//   cooldown  the weapon is not ready yet (last swing + weapon speed): no swing is possible, so not waste
//   loot      the weapon is ready and the pack gained items, or the player walks after a pickup input
//   eat       the weapon is ready and the pack lost items (food, bones, potions)
//   respawn   the weapon is ready and no target NPC is alive and free within 15 tiles
//   walk      the weapon is ready, a target exists, and the player moved (walking to the next target)
//   retarget  the weapon is ready, a free target exists, no target is engaged and the player stands still
//   ready     the weapon is ready, a target is engaged and the player stands still: a swing that the loop did not get
//   away      bank open or the caller's away() (bank trip, travel): not a fight tick
// The `+prayer` counts are the retarget and ready ticks after a tick that sent a prayer toggle.
import { unwrapGuarded } from '../../../core/src/worker-execution';
import { isNpcTargetingMe, isNpcTargetingOtherPlayer, resolveSelfSlot } from './tick-combat';
import type { CombatSession } from './types';

export type FightTickKind = 'swing' | 'cooldown' | 'loot' | 'eat' | 'respawn' | 'walk' | 'retarget' | 'ready' | 'away';
export const FIGHT_TICK_KINDS: readonly FightTickKind[] = ['swing', 'cooldown', 'loot', 'eat', 'respawn', 'walk', 'retarget', 'ready', 'away'];
/** The kinds that are waste: the weapon was ready and the tick gave no swing. */
export const FIGHT_WASTE_KINDS: readonly FightTickKind[] = ['loot', 'eat', 'respawn', 'walk', 'retarget', 'ready'];

export interface FightTickView {
    away: boolean;
    swung: boolean;
    /** Ticks until the weapon is ready: 0 when ready. */
    cooldownLeft: number;
    packGained: boolean;
    packLost: boolean;
    moved: boolean;
    /** The last input sent was a pickup. */
    looting?: boolean;
    /** `engaged`: the player targets a live NPC or one targets it; `free`: a free target is in reach; else `none`. */
    target: 'engaged' | 'free' | 'none';
}

export function classifyFightTick(v: FightTickView): FightTickKind {
    if (v.away) return 'away';
    if (v.swung) return 'swing';
    if (v.cooldownLeft > 0) return 'cooldown';
    if (v.packGained) return 'loot';
    if (v.packLost) return 'eat';
    if (v.moved && v.looting) return 'loot';
    if (v.target === 'none') return 'respawn';
    if (v.moved) return 'walk';
    return v.target === 'free' ? 'retarget' : 'ready';
}

type NpcView = {
    index: number;
    id: number;
    hp?: number | null;
    distance?: number;
    reachable?: boolean;
    inCombat?: boolean;
    targetIndex?: number;
};

/** The target state of one tick for NPC types `ids`. */
export function fightTargetOf(st: any, ids: ReadonlySet<number>, selfSlot?: number): FightTickView['target'] {
    const npcs: NpcView[] = st?.nearbyNpcs ?? [];
    const combat = st?.player?.combat;
    let free = false;
    for (const n of npcs) {
        if (!ids.has(n.id) || n.hp === 0) continue;
        if ((combat?.targetType === 'npc' && combat.targetIndex === n.index) || isNpcTargetingMe(st, n, selfSlot)) return 'engaged';
        if (!free && n.reachable !== false && (n.distance ?? 99) <= 15 && n.inCombat !== true && (n.targetIndex ?? -1) === -1
            && !isNpcTargetingOtherPlayer(st, n, selfSlot)) free = true;
    }
    return free ? 'free' : 'none';
}

export interface FightTickTally {
    counts: Record<FightTickKind, number>;
    ticks: number;
    kills: number;
    /** Ticks from each kill to the first swing after it, minus the weapon speed: the retarget cost of a kill. */
    killGaps: number[];
    prayerTicks: number;
    speed: number;
}

function median(xs: readonly number[]): number {
    if (!xs.length) return 0;
    const s = [...xs].sort((a, b) => a - b);
    return s[Math.floor(s.length / 2)]!;
}

/** The FIGHT_TICKS line: counts by cause, the waste share of the fight ticks, and the kill-to-swing gaps. */
export function formatFightTicks(t: FightTickTally): string {
    const fight = t.ticks - t.counts.away;
    const waste = FIGHT_WASTE_KINDS.reduce((n, k) => n + t.counts[k], 0);
    const gaps = t.killGaps;
    return `FIGHT_TICKS ${JSON.stringify({
        ...t.counts,
        fight,
        waste,
        wastePct: fight > 0 ? Math.round((1000 * waste) / fight) / 10 : 0,
        kills: t.kills,
        killGapSum: gaps.reduce((a, b) => a + b, 0),
        killGapMedian: median(gaps),
        killGapMax: gaps.length ? Math.max(...gaps) : 0,
        prayer: t.prayerTicks,
        speed: t.speed,
    })}`;
}

/**
 * Classifies every tick of `s` from now until dispose(). `speed` gives the weapon speed in ticks, `away` marks the
 * ticks outside the fight (bank trips, travel). `sender` is the session whose direct() sends the inputs: the owned
 * session under a combat cleanup scope, whose own direct is read-only (survivability.ts combatPotionSession).
 */
export function watchFightTicks(
    s: Pick<CombatSession, 'tick' | 'sdk' | 'onTick'> & { direct?: (a: any) => unknown; client?: unknown },
    o: { ids: ReadonlySet<number>; speed: () => number; away?: () => boolean; sender?: { direct?: (a: any) => unknown } },
) {
    const counts = Object.fromEntries(FIGHT_TICK_KINDS.map(k => [k, 0])) as Record<FightTickKind, number>;
    const tally: FightTickTally = { counts, ticks: 0, kills: 0, killGaps: [], prayerTicks: 0, speed: 4 };
    let cursor = -1;
    // Splats from before the watch are not swings of this fight.
    for (const e of s.sdk.getState()?.combatEvents ?? []) cursor = Math.max(cursor, e.observationId ?? e.tick ?? -1);
    let lastSwing = -1;
    let lastHit: number | undefined;
    let killAt: number | undefined;
    let lastX: number | undefined, lastZ: number | undefined;
    let lastPack: Map<number, number> | undefined;
    let prayerSent = false, prayerSentBefore = false;
    let lastInput: string | undefined, lastInputAt = -1;
    // The inputs the loop sends, through direct() and through the SDK's action messages (BotActions.pickupItem), as the
    // ledger reads them (ledger.ts startLedger).
    const note = (a: any) => {
        if (a?.type === 'togglePrayer') prayerSent = true;
        else if (typeof a?.type === 'string') {
            lastInput = a.type;
            lastInputAt = s.tick();
        }
    };
    const restore: (() => void)[] = [];
    const wrap = (obj: any, key: string, see: (arg: any) => void) => {
        const orig = obj?.[key];
        if (typeof orig !== 'function') return;
        const own = Object.prototype.hasOwnProperty.call(obj, key);
        const bound = orig.bind(obj);
        let disposed = false;
        const wrapper = (arg: any, ...rest: any[]) => {
            if (!disposed) see(arg);
            return bound(arg, ...rest);
        };
        try {
            obj[key] = wrapper;
        } catch {
            // A read-only input path: the line does not see its inputs.
            return;
        }
        restore.push(() => {
            disposed = true;
            if (obj[key] !== wrapper) return;
            if (own) obj[key] = orig;
            else delete obj[key];
        });
    };
    // FIGHT_TICKS_TRACE=1 prints one FIGHT_TICK line for each tick that is not a cooldown (bench diagnosis).
    const trace = process.env.FIGHT_TICKS_TRACE === '1';
    const sender = (o.sender ?? s) as { direct?: (a: any) => unknown; sdk?: unknown };
    wrap(sender, 'direct', note);
    // Wrap the SDK object itself. A plan row's SDK is an execution-context proxy (plan-row-live.ts wrapAsyncObj): each
    // read gives a new function bound to the store of the read, and a write goes to the SDK under it. Through the proxy
    // the restore does not find its own wrapper: the wrapper stays after the fight, and the next script of the same
    // session (quest-hero after hero-prep's fight) sends its SDK actions through the fight's stale function. No action
    // gets to the game (route chain run 50019079316, plan-39-heroes-quest: 1,225 ticks in Achietties' dialog).
    const sdk = sender.sdk && typeof sender.sdk === 'object' ? unwrapGuarded(sender.sdk) : sender.sdk;
    wrap(sdk, 'send', msg => {
        if (msg?.type === 'sdk_action') note(msg.action);
    });
    const observe = () => {
        const st = s.sdk.getState();
        const p = st?.player;
        if (!st || !p) return;
        const now = s.tick();
        let swung = false;
        // One publication can carry several events under one observationId (the NPC's hit and the player's): read every
        // event newer than the last publication seen, then move the cursor.
        const seen = cursor;
        for (const e of st.combatEvents ?? []) {
            const c = e.observationId ?? e.tick ?? -1;
            if (c <= seen) continue;
            if (c > cursor) cursor = c;
            if (e.type === 'damage_dealt' && e.sourceType === 'player' && e.targetType === 'npc') {
                swung = true;
                lastHit = e.targetIndex;
            }
        }
        const speed = Math.max(1, o.speed());
        tally.speed = speed;
        const cooldownLeft = lastSwing < 0 ? 0 : Math.max(0, lastSwing + speed - now);
        if (swung) {
            if (killAt !== undefined) {
                tally.killGaps.push(Math.max(0, now - killAt - speed));
                killAt = undefined;
            }
            lastSwing = now;
        }
        if (lastHit !== undefined) {
            const npc = (st.nearbyNpcs ?? []).find((n: NpcView) => n.index === lastHit);
            if (!npc || npc.hp === 0) {
                tally.kills++;
                killAt = lastSwing;
                lastHit = undefined;
            }
        }
        const pack = new Map<number, number>();
        for (const i of st.inventory ?? []) if (i && i.count > 0) pack.set(i.id, (pack.get(i.id) ?? 0) + i.count);
        let gained = false, lost = false;
        if (lastPack) {
            for (const [id, n] of pack) if (n > (lastPack.get(id) ?? 0)) gained = true;
            for (const [id, n] of lastPack) if (n > (pack.get(id) ?? 0)) lost = true;
        }
        const moved = lastX !== undefined && (lastX !== p.worldX || lastZ !== p.worldZ);
        lastX = p.worldX;
        lastZ = p.worldZ;
        lastPack = pack;
        const kind = classifyFightTick({
            away: !!st.bank?.isOpen || !!o.away?.(),
            swung,
            cooldownLeft,
            packGained: gained,
            packLost: lost,
            moved,
            looting: lastInput === 'pickupItem',
            target: fightTargetOf(st, o.ids, resolveSelfSlot(st, s.client)),
        });
        tally.ticks++;
        counts[kind]++;
        if (trace && kind !== 'away' && kind !== 'cooldown') {
            const c = p.combat;
            const near = (st.nearbyNpcs ?? []).filter((n: NpcView) => o.ids.has(n.id) && (n.distance ?? 99) <= 3)
                .map((n: NpcView & { x?: number; z?: number }) => `${n.index}:d${n.distance}:hp${n.hp}:t${n.targetIndex}:${n.inCombat ? 'c' : '-'}`).join(' ');
            console.log(`FIGHT_TICK t=${now} ${kind} at=${p.worldX},${p.worldZ} anim=${p.animId ?? -1} dlg=${st.dialog?.isOpen ? 1 : 0} modal=${st.modalOpen ? 1 : 0} tgt=${c?.targetType ?? '-'}:${c?.targetIndex ?? -1} in=${lastInput ?? '-'}@${lastInputAt} npcs=[${near}]`);
        }
        if (prayerSentBefore && (kind === 'ready' || kind === 'retarget')) tally.prayerTicks++;
        prayerSentBefore = prayerSent;
        prayerSent = false;
    };
    const off = typeof s.onTick === 'function' ? s.onTick(observe) : () => {};
    return {
        observe,
        tally: (): FightTickTally => ({ ...tally, counts: { ...counts }, killGaps: [...tally.killGaps] }),
        line: () => formatFightTicks(tally),
        dispose: () => {
            off();
            for (const r of restore.splice(0)) r();
        },
    };
}

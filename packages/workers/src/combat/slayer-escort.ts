// Helpers of one Slayer account wound its monsters. The most damage gets the kill, and the last attacker must be the same
// account or the XP is halved (skill_slayer/scripts/slayer_task.rs2 check_progress_task). So a helper stops below its share
// and the slayer ends the fight. In single combat a monster is free again 8 ticks after the last attack of another player
// (player_combat.rs2 player_in_combat_check). All sessions run in one process and share the board.
import type { Session } from '../../../core/src/inprocess';
import { countById } from '../../../core/src/inventory-count';
import { PROTECT, protectSessionPrayer } from '../../../core/src/prayer-guard';
import { RETALIATE_OFF } from '../../../core/src/retaliate';
import { waitTicks } from '../../../core/src/ticks';
import type { NearbyNpc } from '../../../../vendor/rs-sdk/sdk/types';
import { findAttackOp, isNpcTargetingMe, resolveSelfSlot } from './tick-combat';

/** Ticks without an attack before another player can fight a monster in single combat. */
export const QUIET_TICKS = 8;

export type Camp = { x: number; z: number; level: number; ids: readonly number[] };
type Wound = { by: string; stage: number; working: boolean; quietFrom: number; dealt: number };

/** May the helper swing again? A hit up to `maxHit` must leave the slayer more than the helper dealt, but for `risk` of the range. */
export function mayWound(o: { maxHp: number; hp: number; dealt: number; stages: number; stage: number; maxHit: number; risk: number }): boolean {
    const share = o.maxHp / (o.stages + 1);
    return o.dealt + o.maxHit * (1 - o.risk) < share && o.hp > o.maxHit;
}

export class WoundBoard {
    readonly wounds = new Map<number, Wound>();
    victim: number | undefined;
    camp: Camp | undefined;
    ended = false;
    stats = { wounds: 0, taken: 0, fresh: 0, dealt: 0 };
    constructor(readonly slayer: Session, readonly helpers: readonly string[], readonly stages = 1) {}
    now(): number { return this.slayer.tick(); }
    /** The slayer may attack it now. */
    ready(index: number, slack = 0): boolean {
        const w = this.wounds.get(index);
        return !!w && !w.working && w.stage >= this.stages && this.now() + slack - w.quietFrom >= QUIET_TICKS;
    }
    busy(index: number): boolean { return this.wounds.has(index) && !this.ready(index); }
    soon(ticks: number): boolean { return [...this.wounds.keys()].some(i => this.ready(i, ticks)); }
    drop(index: number | undefined): void { if (index !== undefined) this.wounds.delete(index); }
}

const boards = new WeakMap<Session, WoundBoard>();
export const setWoundBoard = (s: Session, b: WoundBoard): void => { boards.set(s, b); };
export const woundBoardOf = (s: Session): WoundBoard | undefined => boards.get(s);

/** One helper beside the slayer: wounds the monsters of `board.camp` until the board ends. */
export async function runWoundHelper(s: Session, board: WoundBoard, o: { maxHit: number; risk: number; log?: (line: string) => void }): Promise<void> {
    if (s.sdk.getState()?.autoRetaliateEnabled !== false) await s.direct({ type: 'clickComponent', componentId: RETALIATE_OFF, reason: 'wound helper' });
    const guard = protectSessionPrayer(s.sdk, PROTECT.melee, 'steady');
    let mine: number | undefined, dealt = 0, seen = s.tick(), sentAt = -9, stopped = true;
    const swing = (n: NearbyNpc) => {
        const op = findAttackOp(n);
        if (op === undefined) return;
        sentAt = s.tick();
        stopped = false;
        void s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: op, reason: 'SDK' });
    };
    const halt = () => {
        const p = s.sdk.getState()?.player;
        // A step ends the attack. A walk to the own tile sends no path, and the helper went on to the kill.
        if (p && !stopped) {
            const to = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([x, z]) => ({ x: p.worldX + x!, z: p.worldZ + z! }))
                .find(t => s.sdk.getState()?.nearbyNpcs.every(n => n.x !== t.x || n.z !== t.z)) ?? { x: p.worldX + 1, z: p.worldZ };
            void s.direct({ type: 'walkTo', x: to.x, z: to.z, running: true, reason: 'SDK' });
        }
        stopped = true;
    };
    let over = false;
    void s.ended.then(() => { over = true; });
    try {
        while (!board.ended && !over) {
            const st = s.sdk.getState(), camp = board.camp;
            if (!st?.player || !camp) { await waitTicks(s, 1); continue; }
            const self = resolveSelfSlot(st, s.client);
            const hits = (st.combatEvents ?? []).filter(e => e.tick > seen && e.type === 'damage_dealt' && e.sourceType === 'player' && e.targetType === 'npc');
            seen = Math.max(seen, ...(st.combatEvents ?? []).map(e => e.tick));
            for (const e of hits) if (e.targetIndex === mine) { dealt += e.damage; board.stats.dealt += e.damage; }
            const w = mine === undefined ? undefined : board.wounds.get(mine);
            const npc = mine === undefined ? undefined : st.nearbyNpcs.find(n => n.index === mine);
            if (mine !== undefined && (!w || w.by !== s.name || !npc || npc.hp === 0 || board.victim === mine)) {
                if (w?.by === s.name && board.victim !== mine) board.drop(mine);
                mine = undefined;
                halt();
            } else if (mine !== undefined && w && npc) {
                w.dealt = dealt;
                if (hits.length) w.quietFrom = board.now();
                const maxHp = npc.maxHp ?? 0, hp = npc.hp ?? maxHp;
                if (w.working && maxHp && dealt > 0 && !mayWound({ maxHp, hp, dealt, stages: board.stages, stage: w.stage, maxHit: o.maxHit, risk: o.risk })) {
                    halt();
                    w.working = false;
                    w.stage++;
                    w.quietFrom = board.now();
                    board.stats.wounds++;
                } else if (!w.working && st.player.combat?.targetType === 'npc' && st.player.combat.targetIndex === mine) {
                    stopped = false;
                    halt();
                } else if (w.working && st.player.combat?.targetIndex !== mine && s.tick() - sentAt >= 2) swing(npc);
            }
            if (mine === undefined) {
                const p = st.player;
                const free = st.nearbyNpcs.filter(n => camp.ids.includes(n.id) && n.hp !== 0 && n.reachable !== false && n.index !== board.victim && findAttackOp(n) !== undefined
                    && Math.max(Math.abs((n.tileX ?? n.x) - camp.x), Math.abs((n.tileZ ?? n.z) - camp.z)) <= 15 && !board.wounds.has(n.index));
                const onMe = free.filter(n => isNpcTargetingMe(st, n, self));
                const pick = (onMe.length ? onMe : free.filter(n => !(n.targetIndex >= 32768))).sort((a, b) => a.distance - b.distance)[0];
                if (pick) {
                    mine = pick.index;
                    dealt = 0;
                    board.wounds.set(mine, { by: s.name, stage: 0, working: true, quietFrom: board.now(), dealt: 0 });
                    swing(pick);
                } else if (Math.max(Math.abs(p.worldX - camp.x), Math.abs(p.worldZ - camp.z)) > 8 && s.tick() - sentAt >= 5) {
                    sentAt = s.tick();
                    void s.direct({ type: 'walkTo', x: camp.x, z: camp.z, running: true, reason: 'SDK' });
                }
            }
            await waitTicks(s, 1);
        }
    } finally {
        guard?.release();
        o.log?.(`WOUND_HELPER ${JSON.stringify({ name: s.name, hp: s.sdk.getState()?.player?.hp, food: countById(s.sdk.getInventory(), 385), prayer: s.sdk.getState()?.prayers?.prayerPoints })}`);
    }
}

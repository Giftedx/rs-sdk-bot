// The account's own cannon beside its Slayer fight. A cannon hit counts for its owner (cannon_fire.rs2 npc_heropoints), so the
// task gets the kill. In single combat the cannon fires at the monster that fights the player, in one of its 8 directions,
// and at any monster while nothing holds the player. A camp that refuses the cannon gives the plain fight.
import { countById } from '../../../core/src/inventory-count';
import type { Session } from '../../../core/src/inprocess';
import { CANNON_BALL, CANNON_LIFE, CANNON_PARTS, pickupCannon, setupCannon, type PlacedCannon } from './cannon';

/** The four parts and the balls, by id. */
export const CANNON_KIT: readonly number[] = [6, 8, 10, 12, 2];
/** The balls of one bank visit: a task fires about 500. */
const PACK_BALLS = 1_500;
type Stock = readonly { id: number; count: number }[];
/** SLAYER_CANNON=1 takes the own cannon to the tasks. The whole kit goes, or nothing. */
export function cannonWithdrawals(pack: Stock, bank: Stock, on = process.env.SLAYER_CANNON === '1'): { id: number; amount: number }[] {
    if (!on || !CANNON_KIT.every(id => countById(pack, id) + countById(bank, id) >= (id === 2 ? MIN_BALLS : 1))) return [];
    return CANNON_KIT.map(id => ({ id, amount: Math.min(countById(bank, id), (id === 2 ? PACK_BALLS : 1) - countById(pack, id)) })).filter(r => r.amount > 0);
}
/** The slots that the kit fills in the pack. */
export const cannonSlots = (pack: Stock): number => CANNON_KIT.filter(id => countById(pack, id) > 0).length;

/** The first load and one more: below it the cannon stays in the pack. */
const MIN_BALLS = 60;
/** Ticks between two loads. The cannon holds 30 balls and fires at most one a tick. */
export const SLAYER_RELOAD_TICKS = 45;
/** The way to the cannon and back costs swings, so a load waits until the fight is near it. */
const RELOAD_REACH = 7;
/** Camps under the cannon ban (cannon_setup.rs2): the Slayer Tower, the Fremennik cave and the lighthouse cavern. */
/** In these camps the cannon gave no gain (hosted run 52912481123): the walk to it costs more swings than it saves. */
const POOR_CAMPS: ReadonlySet<string> = new Set(['ice giants', 'ice warriors', 'blue dragons']);
export const cannonBarred = (at: { x: number; z: number }): boolean =>
    (at.x >= 3392 && at.x < 3456 && at.z >= 3520 && at.z < 3584)
    || (at.x >= 2688 && at.x < 2816 && at.z >= 9984 && at.z < 10048)
    || (at.x >= 2496 && at.x < 2560 && at.z >= 4608 && at.z < 4672);

export function slayerCannon(s: Session) {
    let placed: PlacedCannon | undefined, placedAt = 0, loadedAt = 0, off = false, loads = 0, setups = 0, setupTicks = 0, fireDue = false;
    const balls = () => s.sdk.getInventory().find(i => CANNON_BALL.test(i.name));
    const owned = () => CANNON_PARTS.every(re => s.sdk.getInventory().some(i => re.test(i.name)));
    const distance = () => {
        const p = s.sdk.getState()?.player;
        return !p || !placed ? Infinity : Math.max(Math.abs(p.worldX - placed.centre.x), Math.abs(p.worldZ - placed.centre.z));
    };
    const pickUp = async () => {
        if (!placed) return;
        const got = await pickupCannon(s, placed).catch(() => false);
        console.log('SLAYER_CANNON ' + JSON.stringify({ act: 'pickup', got, loads, setups, setupTicks, ticks: s.tick() - placedAt, left: balls()?.count ?? 0 }));
        placed = undefined;
        if (!got) off = true;
    };
    return {
        /** Sets the cannon up at the stand of the camp. */
        async place(at: { x: number; z: number }, task?: string): Promise<void> {
            if (off || (task !== undefined && POOR_CAMPS.has(task)) || placed || cannonBarred(at) || !owned() || (balls()?.count ?? 0) < MIN_BALLS) return;
            try {
                placed = await setupCannon(s, { centre: at });
                placedAt = loadedAt = s.tick();
                setups++;
                setupTicks += placed.setupTicks;
                console.log('SLAYER_CANNON ' + JSON.stringify({ act: 'setup', at: [placed.x, placed.z], ticks: placed.setupTicks }));
            } catch (e) {
                off = true;
                console.log('SLAYER_CANNON ' + JSON.stringify({ act: 'refused', at: [at.x, at.z], error: String(e).slice(0, 160) }));
            }
        },
        /** One step a tick. True when it sent a click that takes the place of the attack. */
        async tick(): Promise<boolean> {
            if (!placed) return false;
            const now = s.tick(), reach = distance();
            if (now - placedAt >= CANNON_LIFE - 150 && reach <= RELOAD_REACH) {
                const at = placed.centre;
                await pickUp();
                await this.place(at);
                return true;
            }
            const st = s.sdk.getState(), ball = balls();
            const empty = (st?.gameMessages ?? []).some(m => (m.tick ?? -1) > loadedAt && /out of ammo/i.test(m.text ?? ''));
            if (fireDue) {
                fireDue = false;
                void s.direct({ type: 'interactLoc', x: placed.x, z: placed.z, locId: placed.id, optionIndex: 1, reason: 'cannon fire' });
                return true;
            }
            if (!ball || reach > RELOAD_REACH || !(empty || now - loadedAt >= SLAYER_RELOAD_TICKS)) return false;
            loadedAt = now;
            loads++;
            fireDue = empty;
            void s.direct({ type: 'useItemOnLoc', itemSlot: ball.slot, x: placed.x, z: placed.z, locId: placed.id, reason: 'cannon load' });
            return true;
        },
        placed: () => placed !== undefined,
        near: () => distance() <= 25,
        pickUp,
        count: () => countById(s.sdk.getInventory(), 2),
    };
}
export type SlayerCannon = ReturnType<typeof slayerCannon>;

// The way of a fresh account from Falador to the Nature altar, one server tick at a time: a run that never stops, and a
// kit trade beside the Air ruins that opens in the tick in which the account arrives.
import type { Session } from '../../../core/src/inprocess';
import { componentId } from '../../../core/src/logout';
import { waitTicks } from '../../../core/src/ticks';

export type Tile = readonly [x: number, z: number];

/** A shortest path from the Tele-other landing in Falador to the north side of the Air ruins: 104 tiles from the best landing. */
export const AIR_RUN: readonly Tile[] = [[2983, 3377], [2998, 3362], [3006, 3348], [3006, 3332], [2999, 3318], [2989, 3302], [2985, 3296]];
/** Walls close the other sides of this tile, so an account that comes from the north stops at [2985, 3294], beside the ruins. */
export const AIR_KIT_STAND: Tile = [2986, 3294];
export const AIR_RUINS_TILE: Tile = [2985, 3294];
/** A shortest path from the glory landing on Karamja to the Nature ruins: 311 tiles, through the members gate. */
export const NATURE_RUN: readonly Tile[] = [
    [2902, 3172], [2886, 3168], [2870, 3174], [2855, 3183], [2839, 3194], [2823, 3186], [2807, 3183], [2791, 3179], [2776, 3174], [2765, 3166],
    [2765, 3150], [2779, 3134], [2795, 3118], [2807, 3102], [2813, 3086], [2822, 3070], [2833, 3056], [2848, 3041], [2860, 3025], [2867, 3020],
];

const INVENTORY = 3214, OPLOCU = 184;
/** The next click leaves with this many tiles to go, so a late tick does not stop the run. */
const CLICK_AHEAD = 8;
/** Inputs that the server takes from one player in one tick. */
const INPUTS = 5;

const gap = (a: Tile, b: Tile) => Math.max(Math.abs(a[0] - b[0]), Math.abs(a[1] - b[1]));

/** The point of the run to click now, or null while the last click still has tiles to go. */
export function runClick(at: Tile, points: readonly Tile[], sent: number, moved: boolean): number | null {
    let next = Math.max(0, sent);
    while (next < points.length - 1 && gap(at, points[next]!) <= CLICK_AHEAD) next++;
    return next !== sent || !moved ? next : null;
}

const here = (s: Session): Tile => {
    const p = s.sdk.getState()!.player!;
    return [p.worldX, p.worldZ];
};

/** Runs along the points and drops the items of `drop` on the way. Ends when `arrived` is true after a tick. */
export async function runPoints(s: Session, points: readonly Tile[], deadline: number, arrived: (at: Tile) => boolean, drop: (id: number) => boolean = () => false): Promise<void> {
    let sent = -1, last: Tile | null = null;
    const dropped = new Set<number>();
    while (!arrived(here(s))) {
        if (s.tick() >= deadline) throw Error(`run to ${points.at(-1)} stopped at ${here(s)}`);
        const at = here(s);
        const junk = s.sdk.getInventory().filter(i => drop(i.id) && !dropped.has(i.slot)).slice(0, INPUTS - 1);
        for (const i of junk) { dropped.add(i.slot); void s.direct({ type: 'dropItem', slot: i.slot, reason: 'SDK' }); }
        const next = runClick(at, points, sent, last !== null && gap(at, last) > 0);
        if (next !== null) {
            sent = next;
            void s.direct({ type: 'walkTo', x: points[next]![0], z: points[next]![1], running: true, reason: 'SDK' });
        }
        last = at;
        await waitTicks(s, 1);
    }
}

const playerIndex = (s: Session, name: string) => s.sdk.getNearbyPlayers().find(p => p.name.toLowerCase() === name.toLowerCase())?.index;
const click = (s: Session, component: string) => void s.direct({ type: 'clickComponent', componentId: componentId(component), reason: 'SDK' });
const askTrade = (s: Session, other: string) => {
    const index = playerIndex(s, other);
    if (index !== undefined) void s.direct({ type: 'interactPlayer', playerIndex: index, optionIndex: 4, reason: 'SDK' });
};

/**
 * The helper waits on AIR_KIT_STAND with the kit, the talisman in `itemIds[0]`. The account runs up to it, takes the whole kit and uses the
 * talisman on the ruins in the tick in which the trade closes. The backpack of the account is empty before the trade.
 */
export async function kitAtRuins(s: Session, helper: Session, itemIds: readonly number[], ruinsId: number, inside: () => boolean, deadline: number): Promise<void> {
    const side = componentId('tradeside:inv');
    let done = false, offered = false;
    const off = helper.onTick(() => {
        if (done) return;
        const trade = helper.sdk.getTradeState();
        if (!trade.isOpen) {
            // Both ask one tick before the account arrives, so the window opens in the next tick, whoever the server handles first.
            const me = helper.sdk.getNearbyPlayers().find(p => p.name.toLowerCase() === s.name.toLowerCase());
            if (me && !offered && gap([me.x, me.z], AIR_KIT_STAND) <= 3) askTrade(helper, s.name);
            return;
        }
        if (trade.screen === 'confirm') return click(helper, 'tradeconfirm:accept');
        if (!offered) {
            offered = true;
            for (const id of itemIds) {
                const item = helper.sdk.getInventory().find(i => i.id === id);
                if (item) void helper.direct({ type: 'clickComponentWithOption', componentId: side, optionIndex: 4, slot: item.slot, reason: 'SDK' });
            }
            if (itemIds.length < INPUTS) click(helper, 'trademain:accept');
            return;
        }
        click(helper, 'trademain:accept');
        click(helper, 'tradeconfirm:accept');
    });
    try {
        const client = s.client as { writeOpcode(op: number): void; out: { p2(v: number): void }; flush(): void };
        let closed = 0;
        while (!inside()) {
            if (s.tick() >= deadline) throw Error('the kit trade at the Air ruins exceeded its cap');
            const trade = s.sdk.getTradeState(), ruins = s.sdk.getNearbyLocs().find(l => l.id === ruinsId);
            const talisman = s.sdk.getInventory().find(i => i.id === itemIds[0]);
            if (talisman && ruins) {
                await s.direct({ type: 'useItemOnLoc', itemSlot: talisman.slot, x: ruins.x, z: ruins.z, locId: ruins.id, reason: 'SDK' });
            } else if (trade.isOpen && trade.screen === 'confirm' && trade.myAccepted && ruins) {
                // The helper's turn comes first: its confirm puts the talisman in slot 0 before this input counts.
                if (gap(here(s), AIR_RUINS_TILE) > 0) await s.direct({ type: 'walkTo', x: AIR_RUINS_TILE[0], z: AIR_RUINS_TILE[1], running: true, reason: 'SDK' });
                client.writeOpcode(OPLOCU);
                for (const v of [ruins.x, ruins.z, ruins.id, itemIds[0]!, 0, INVENTORY]) client.out.p2(v);
                client.flush();
            } else if (trade.isOpen) {
                click(s, 'trademain:accept');
                click(s, 'tradeconfirm:accept');
            } else if (!offered) askTrade(s, helper.name);
            else if (++closed > 3) { offered = false; closed = 0; } // the window closed without the kit
            await waitTicks(s, 1);
        }
    } finally {
        done = true;
        off();
    }
}

/** Rubs the glory and picks Karamja in one tick. */
export async function gloryToKaramja(s: Session, gloryIds: readonly number[], arrived: () => boolean, deadline: number): Promise<void> {
    let rubbedAt = -10;
    while (!arrived()) {
        if (s.tick() >= deadline) throw Error('the glory teleport to Karamja exceeded its cap');
        const glory = s.sdk.getInventory().find(i => gloryIds.includes(i.id));
        if (glory && s.tick() - rubbedAt >= 5) {
            rubbedAt = s.tick();
            await s.direct({ type: 'useInventoryItem', slot: glory.slot, optionIndex: 4, reason: 'SDK' });
            click(s, 'multi5:com_2');
        }
        await waitTicks(s, 1);
    }
}

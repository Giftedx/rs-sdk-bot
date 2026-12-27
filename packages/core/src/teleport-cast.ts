// One cast of a teleport spell for a script that casts outside the walker. The walker's own cast is walk/travel.ts.
import type { Session } from './inprocess';
import { countById } from './inventory-count';
import { componentId } from './logout';
import { waitUntil } from './ticks';

const LAW_RUNE = 563;

/**
 * Casts from the pack until `landed`, at most three times. teleport.rs2 takes the runes on the tick of the cast and drops the cast with
 * no message when a random event is due: law runes that stay in the pack for 5 ticks show it. One dropped cast in the Haunted Mine sent
 * the account out on foot, 304 to 309 ticks (hosted run 51833626953).
 */
export async function castUntilLanded(s: Session, spell: string, landed: () => boolean, stop: () => boolean = () => false,
    beforeCast?: (attempt: number) => void | Promise<void>): Promise<boolean> {
    const laws = () => countById(s.sdk.getInventory(), LAW_RUNE);
    for (let attempt = 0; attempt < 3 && !stop() && !landed(); attempt++) {
        if (beforeCast) {
            await beforeCast(attempt);
            if (stop() || landed()) break;
        }
        const before = laws(), sent = s.tick();
        await s.direct({ type: 'clickComponent', componentId: componentId(spell), reason: 'SDK' });
        await waitUntil(s, () => stop() || landed() || (s.tick() - sent >= 5 && laws() === before), { timeoutTicks: 8 });
    }
    return landed();
}

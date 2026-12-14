import type { Session } from '../../../core/src/inprocess';
import { waitUntil } from '../../../core/src/ticks';

export const northTrapdoor = { x: 3405, z: 3507, closed: 1568, open: 1570 };
export const eastTrapdoor = { x: 3422, z: 3485, closed: 3432, open: 3433 };

// Opening the trapdoor only changes the loc. The next input can descend
// immediately, but only the player's landing confirms the crossing.
export async function descendTrapdoor(
    s: Session, door: typeof northTrapdoor, arrived: () => boolean, tries: number,
    guard?: () => Promise<void>,
): Promise<boolean> {
    const { x, z } = door;
    const current = () => s.sdk.getState()?.nearbyLocs.find(l =>
        l.x === x && l.z === z && (l.id === door.closed || l.id === door.open));
    for (let i = 0; i < tries && !arrived(); i++) {
        await guard?.();
        if (arrived()) return true;
        const loc = current();
        const locId = loc?.id ?? door.closed;
        const opening = locId === door.closed;
        const option = opening ? /^open$/i : /climb-down/i;
        const optionIndex = loc?.optionsWithIndex?.find(o => option.test(o.text))?.opIndex ?? 1;
        await s.direct({ type: 'interactLoc', locId, x, z, optionIndex, reason: 'SDK' });
        await waitUntil(s, () => arrived() || (opening && current()?.id === door.open), { timeoutTicks: 12 });
        if (arrived()) return true;
        if (opening && current()?.id === door.open) continue;
        const dialog = s.sdk.getState()?.dialog;
        if (dialog?.isOpen && !dialog.isWaiting) await s.sdk.sendClickDialog(0);
    }
    return arrived();
}

// The player's side of the Mercenary Captain with a CaptainHelper beside him (scripts/agility-camp-helpers.ts).
import type { Session } from '../packages/core/src/inprocess';
import { waitTicks, waitUntil } from '../packages/core/src/ticks';
import type { CaptainHelper } from './agility-camp-helpers';
import type { openQuest, PlanToken } from './generated/quest-lib';

type Quest = Awaited<ReturnType<typeof openQuest>>;
const METAL_KEY = 1839;

// mercenary_captain.rs2 approach_merc_capt to merc_capt_ownbattle: every page but the last ("The guards gather around").
const CHALLENGE: readonly PlanToken[] = ['R', 2471, 'R', 'R', 2462, 'R', 'R', 2462, 'R', 'R', 'R', 'R', 2462, 'R', 'R', 2461, 'R', 'R', 'R'];

/**
 * Talks to the captain up to the last page of the challenge, lets the helper cast its last spell and ends the talk one
 * tick later. The captain then fights the player when the spell lands, so the player gets the key. Returns the talks.
 */
export async function challengeCaptain(s: Session, q: Quest, helper: CaptainHelper): Promise<number> {
    const key = () => q.has(METAL_KEY);
    const lastPage = () => !!s.sdk.getDialog()?.isOpen && /guards gather around to watch/i.test(JSON.stringify(s.sdk.getDialog()));
    let talks = 0;
    while (!key() && talks < 6) {
        talks++;
        for (let t = 0; t < 40 && !q.dialogOpen(); t++) {
            await q.guard('captain');
            const n = q.npc(/^mercenary captain$/i);
            if (n && t % 6 === 0) await q.talkTo(n);
            await waitTicks(s, 1);
        }
        await q.converse([/wow! a real captain/i, /love to work for a tough guy/i, /can't i do something for a strong captain/i, /sorry sir, i don't think/i, /funny captain who can't fight/i], lastPage, 40, true, CHALLENGE);
        if (!lastPage()) continue;
        await waitUntil(s, () => helper.holds(), { timeoutTicks: 30 });
        const flew = helper.finish();
        await waitTicks(s, 1);
        await s.direct({ type: 'clickDialogOption', optionIndex: 0, reason: 'SDK' });
        await flew;
        await waitUntil(s, key, { timeoutTicks: 10 });
    }
    if (!key()) await q.fail('no metal key');
    if (q.dialogOpen()) await s.direct({ type: 'closeModal', reason: 'SDK' });
    return talks;
}

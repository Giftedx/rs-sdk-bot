// The player's side of the mining camp with helpers (scripts/agility-camp-helpers.ts).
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

const SLAVE_CLOTHES = [1844, 1845, 1846];
const wearsSlaveClothes = (s: Session) => SLAVE_CLOTHES.every(id => (s.sdk.getState()?.equipment ?? []).some(e => e.id === id));

// mining_slave.rs2 mining_slave_male to mining_slave_male_picklock, up to the first roll.
const TO_LOCK: readonly PlanToken[] = ['R', 2461, 'R', 'R', 2462, 'R', 'R', 2461, 'R', 'R', 2461, 'R', 'R', 'R', 2461,
    'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 2461, 'R', 'R'];
/** The blocked tiles around this slave (m51_47.jm2). */
const SLAVE_ROCKS = new Set(['3281,3015', '3284,3015', '3287,3015', '3285,3017', '3281,3018', '3284,3014', '3283,3014', '3288,3014', '3289,3014']);
/** The third fail and every later one ends in the cell when a mercenary is this near (mining_slave.rs2:116). */
const GUARD_RANGE = 10;

/** The next five clicks at the lock: page and choice in turn, with no more than `rolls` tries. Exported for the test. */
export function lockClicks(page: string, rolls: number): PlanToken[] {
    const PICK: PlanToken[] = ['R', 'R', 2461];
    const at = /nearby bits of wood/i.test(page) ? 0 : /didn't manage to pick/i.test(page) ? 1 : /give it another go|let's give it a go/i.test(page) ? 2 : -1;
    if (at < 0) return /trade clothes now|do you have the desert clothes/i.test(page) ? ['R', 2461, 'R', 'R', 'R'] : /yes, i'll trade/i.test(page) ? [2461, 'R', 'R', 'R', 'R'] : ['R', 'R', 'R', 'R', 'R'];
    const out: PlanToken[] = [];
    // The first click of each round is the try. The page of a try that opened the lock takes the same three clicks.
    for (let i = at, tries = 0; out.length < 5; i++) {
        if (i % 3 === 0 && ++tries > rolls) break;
        out.push(PICK[i % 3]!);
    }
    return out;
}

/**
 * Opens the lock of the slave nearest to the gate and trades clothes. The talk stays open between two tries, so the
 * player tries again only while no mercenary is near. A click that the page does not take does
 * nothing. Returns the ticks from the first page.
 */
export async function freeSlave(s: Session, q: Quest): Promise<number> {
    const me = () => s.sdk.getState()!.player!;
    const slave = () => s.sdk.getNearbyNpcs().filter(n => /^male slave$/i.test(n.name) && Math.abs((n.tileX ?? n.x) - 3287) <= 3 && Math.abs((n.tileZ ?? n.z) - 3016) <= 3)[0];
    const guardNear = () => s.sdk.getNearbyNpcs().some(n => /^mercenary$/i.test(n.name)
        && Math.max(Math.abs((n.tileX ?? n.x) - me().worldX), Math.abs((n.tileZ ?? n.z) - me().worldZ)) <= GUARD_RANGE);
    const fails0 = q.msgCount(/^you fail!/i);
    const fails = () => q.msgCount(/^you fail!/i) - fails0;
    const page = () => JSON.stringify(s.sdk.getDialog() ?? '');
    // From these tiles the mercenary at the gate (3276,3026) and the one that the helper holds at x 3299 are 11 tiles away.
    const quiet = (x: number, z: number) => x === 3288 || x < 3288 && z <= 3015;
    const beside = (n: { tileX?: number; tileZ?: number; x: number; z: number }) => {
        const nx = n.tileX ?? n.x, nz = n.tileZ ?? n.z;
        return [[nx + 1, nz], [nx, nz - 1], [nx - 1, nz], [nx, nz + 1]].map(([x, z]) => ({ x: x!, z: z! }))
            .find(c => quiet(c.x, c.z) && !SLAVE_ROCKS.has(`${c.x},${c.z}`));
    };
    let start = -1, waits = 0;
    for (let turn = 0; turn < 8 && !wearsSlaveClothes(s); turn++) {
        for (let t = 0; t < 40 && !q.dialogOpen(); t++) {
            await q.guard('slave');
            const n = slave();
            if (!n) { if (t === 0) await s.direct({ type: 'walkTo', x: 3287, z: 3017, running: true, reason: 'SDK' }); }
            else {
                const c = beside(n), at = me();
                if (c && (at.worldX !== c.x || at.worldZ !== c.z) && t < 25) await s.direct({ type: 'walkTo', x: c.x, z: c.z, running: true, reason: 'SDK' });
                else await q.talkTo(n);
            }
            await waitTicks(s, 1);
        }
        if (start < 0) start = s.tick();
        if (/new 'recruit'/i.test(page())) {
            // The plan ends on the page before the first roll.
            await waitTicks(s, q.sendPlan(TO_LOCK));
        }
        let shut = 0;
        for (let t = 0; t < 150 && !wearsSlaveClothes(s) && shut < 3 && !(waits > 0 && waits % 25 === 0); t++) {
            await q.guard('slave lock');
            shut = q.dialogOpen() ? 0 : shut + 1;
            if (q.dialogOpen()) {
                const clicks = lockClicks(page(), guardNear() ? 2 - fails() : 9);
                if (clicks.length) q.sendPlan(clicks); else waits++;
                if (process.env.AGI_TRACE) console.log(`SLAVE t=${s.tick()} me=${me().worldX},${me().worldZ} fails=${fails()} near=${guardNear()} clicks=${clicks.join()} guards=${s.sdk.getNearbyNpcs().filter(n => /^mercenary$/i.test(n.name)).map(n => `${n.tileX}:${n.tileZ}`).join()} ${s.sdk.getDialog()?.text?.slice(0, 60) ?? ''}`);
            }
            await waitTicks(s, 1);
        }
    }
    if (!wearsSlaveClothes(s)) await q.fail('no slave clothes');
    console.log(`SLAVE_LOCK ticks=${s.tick() - start} fails=${fails()} waits=${waits}`);
    return s.tick() - start;
}

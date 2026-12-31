// The player's side of the mining camp with helpers (scripts/agility-camp-helpers.ts).
import type { Session } from '../packages/core/src/inprocess';
import { waitTicks, waitUntil } from '../packages/core/src/ticks';
import type { CaptainHelper } from './agility-camp-helpers';
import type { openQuest, PlanToken } from './generated/quest-lib';

type Quest = Awaited<ReturnType<typeof openQuest>>;
const METAL_KEY = 1839;

// mercenary_captain.rs2 approach_merc_capt to merc_capt_ownbattle: every page but the last ("The guards gather around").
export const CHALLENGE: readonly PlanToken[] = ['R', 2471, 'R', 'R', 2462, 'R', 'R', 2462, 'R', 'R', 'R', 'R', 2462, 'R', 'R', 2461, 'R', 'R', 'R'];

export const CHALLENGE_PATS = [/wow! a real captain/i, /love to work for a tough guy/i, /can't i do something for a strong captain/i, /sorry sir, i don't think/i, /funny captain who can't fight/i];

/**
 * Talks to the captain up to the last page of the challenge, lets the helper cast its last spell and ends the talk one
 * tick later. The captain then fights the player when the spell lands, so the player gets the key. Returns the talks.
 */
export async function challengeCaptain(s: Session, q: Quest, helper: CaptainHelper): Promise<number> {
    const key = () => q.has(METAL_KEY);
    const lastPage = () => !!s.sdk.getDialog()?.isOpen && /guards gather around to watch/i.test(JSON.stringify(s.sdk.getDialog()));
    let talks = 0, lost = 0;
    while (!key() && talks < 6) {
        talks++;
        for (let t = 0; t < 40 && !q.dialogOpen(); t++) {
            await q.guard('captain');
            const n = q.npc(/^mercenary captain$/i);
            if (n && t % 6 === 0) await q.talkTo(n);
            await waitTicks(s, 1);
        }
        if (!lastPage()) await q.converse(CHALLENGE_PATS, lastPage, 40, true, CHALLENGE);
        if (!lastPage()) continue;
        await waitUntil(s, () => helper.holds(), { timeoutTicks: 30 });
        // The page stays open until the server took the spell. After that click the captain fights the player, not the helper.
        if (!await helper.finish()) { talks--; if (++lost > 8) break; continue; }
        await s.direct({ type: 'clickDialogOption', optionIndex: 0, reason: 'SDK' });
        await waitUntil(s, key, { timeoutTicks: 7 });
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
const SLAVE = { x: 3302, z: 3016 };
/** The third fail and every later one ends in the cell when a mercenary is this near (mining_slave.rs2:116). */
const GUARD_RANGE = 10;

/** The most ticks at the slave. Each hit shuts the page, so the limit counts ticks, not talks. */
const SLAVE_TICKS = 300;
/** From the page of a later talk ("Hello again") to the result of one try. */
const AGAIN = /hello again, do you want to try/i, AGAIN_CLICKS: readonly PlanToken[] = ['R', 2461, 'R', 'R', 'R'];

/** The place of a page in a round at the lock: 0 the try, 1 its result, 2 the choice of one more try, -1 another page. */
const roundAt = (page: string) => /nearby bits of wood/i.test(page) ? 0 : /didn't manage to pick/i.test(page) ? 1 : /give it another go|let's give it a go/i.test(page) ? 2 : -1;

/** The tries in `clicks`, sent on this page. Exported for the test. */
export function lockTries(page: string, clicks: readonly PlanToken[]): number {
    if (AGAIN.test(page)) return clicks.length === AGAIN_CLICKS.length ? 1 : 0;
    const at = roundAt(page);
    return at < 0 ? 0 : clicks.filter((_, k) => (at + k) % 3 === 0).length;
}

/** The next five clicks at the lock: page and choice in turn, with no more than `rolls` tries. Exported for the test. */
export function lockClicks(page: string, rolls: number): PlanToken[] {
    const PICK: PlanToken[] = ['R', 'R', 2461];
    if (AGAIN.test(page)) return rolls > 0 ? [...AGAIN_CLICKS] : [];
    const at = roundAt(page);
    if (at < 0) return /satisfying/i.test(page) ? ['R', 'R', 2461, 'R', 'R'] : /do you want to trade|do you have the desert clothes/i.test(page) ? ['R', 2461, 'R', 'R', 'R'] : /yes, i'll trade/i.test(page) ? [2461, 'R', 'R', 'R', 'R'] : ['R', 'R', 'R', 'R', 'R'];
    const out: PlanToken[] = [];
    // The first click of each round is the try. The page of a try that opened the lock takes the same three clicks.
    for (let i = at, tries = 0; out.length < 5; i++) {
        if (i % 3 === 0 && ++tries > rolls) break;
        out.push(PICK[i % 3]!);
    }
    return out;
}

/**
 * Opens the lock of the slave in the south-east corner and trades clothes. The talk stays open between two tries, so the
 * player tries again only while no mercenary is near. Each hit of a Rowdy Guard shuts the page, also a hit that the
 * prayer stops (npc_combat_melee.rs2 playerhit_n_melee), so the player talks again at once. A click that the page does
 * not take does nothing. Returns the ticks from the first page.
 */
export async function freeSlave(s: Session, q: Quest): Promise<number> {
    const me = () => s.sdk.getState()!.player!;
    const slave = () => s.sdk.getNearbyNpcs().filter(n => /^male slave$/i.test(n.name) && Math.abs((n.tileX ?? n.x) - SLAVE.x) <= 4 && Math.abs((n.tileZ ?? n.z) - SLAVE.z) <= 4)[0];
    const guardBy = (at: { x: number; z: number }) => s.sdk.getNearbyNpcs().some(n => /^mercenary$/i.test(n.name)
        && Math.max(Math.abs((n.tileX ?? n.x) - at.x), Math.abs((n.tileZ ?? n.z) - at.z)) <= GUARD_RANGE);
    const guardNear = () => guardBy({ x: me().worldX, z: me().worldZ });
    const fails0 = q.msgCount(/^you fail!/i);
    const fails = () => q.msgCount(/^you fail!/i) - fails0;
    const page = () => JSON.stringify(s.sdk.getDialog() ?? '');
    let start = -1, waits = 0, sent = -99, tries = 0, freed = false, talks = 0;
    const last = s.tick() + SLAVE_TICKS;
    while (s.tick() < last && !wearsSlaveClothes(s)) {
        talks++;
        for (let t = 0; t < 40 && !q.dialogOpen(); t++) {
            await q.guard('slave');
            const n = slave();
            if (!n) { if (t === 0) await s.direct({ type: 'walkTo', x: SLAVE.x, z: SLAVE.z, running: true, reason: 'SDK' }); }
            else if (t % (n.distance <= 1 ? 3 : 7) === 0) await q.talkTo(n);
            await waitTicks(s, 1);
        }
        if (start < 0) start = s.tick();
        if (/new 'recruit'/i.test(page())) {
            // The plan ends on the page before the first roll.
            await waitUntil(s, () => !q.dialogOpen(), { timeoutTicks: q.sendPlan(TO_LOCK) });
        }
        let held = 0;
        while (s.tick() < last && !wearsSlaveClothes(s) && q.dialogOpen()) {
            await q.guard('slave lock');
            if (q.dialogOpen()) {
                // A late batch reaches the server with the next one, so the tries of the last tick can still be open.
                const near = guardNear(), now = page(), open = s.tick() - sent < 2 ? tries : 0;
                freed ||= /satisfying|trade clothes now|yes, i'll trade/i.test(now);
                // The slave stands still while he talks. With a mercenary in range he could stay on the wrong side for good,
                // so the player lets him go, waits at the east end and talks again when both are out of range.
                held = near && !freed && open === 0 && fails() >= 2 ? held + 1 : 0;
                if (held > 4) {
                    console.log(`SLAVE_WAIT t=${s.tick()} me=${me().worldX},${me().worldZ} fails=${fails()}`);
                    await s.direct({ type: 'closeModal', reason: 'SDK' });
                    await s.direct({ type: 'walkTo', x: SLAVE.x, z: SLAVE.z, running: true, reason: 'SDK' });
                    for (let w = 0; w < 80; w++) {
                        await q.guard('slave wait');
                        const n = slave();
                        if (w > 2 && n && !guardBy({ x: n.tileX ?? n.x, z: n.tileZ ?? n.z })) break;
                        await waitTicks(s, 1);
                    }
                    break;
                }
                const clicks = near && open > 0 && fails() + open >= 2 ? [] : lockClicks(now, near ? 2 - fails() - open : 9);
                if (clicks.length) { q.sendPlan(clicks); sent = s.tick(); tries = lockTries(now, clicks); } else waits++;
                if (process.env.AGI_TRACE) console.log(`SLAVE t=${s.tick()} me=${me().worldX},${me().worldZ} fails=${fails()} near=${guardNear()} clicks=${clicks.join()} guards=${s.sdk.getNearbyNpcs().filter(n => /^mercenary$/i.test(n.name)).map(n => `${n.tileX}:${n.tileZ}`).join()} ${s.sdk.getDialog()?.text?.slice(0, 60) ?? ''}`);
            }
            await waitTicks(s, 1);
        }
    }
    if (!wearsSlaveClothes(s)) await q.fail(`no slave clothes talks=${talks} fails=${fails()}`);
    console.log(`SLAVE_LOCK ticks=${s.tick() - start} talks=${talks} fails=${fails()} waits=${waits}`);
    return s.tick() - start;
}

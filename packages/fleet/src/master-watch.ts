// The fleet agent asks GitHub for the head of master beside its sync and trade passes, and starts a live update as soon
// as the head is new. A fleet sync of some minutes, or the 10 minutes between two syncs, then delays no merge.
export const MASTER_POLL_MS = 30_000;
// A pass that failed runs again at the next poll. A pass that waits (for a live run, a hold, a local edit) runs again
// after this time. While the same outcome lasts, the passes come slower: each pause is a tenth of the time so far.
export const WAIT_RETRY_MS = 60_000;
// A pass runs at least this often without a new head: it also puts a missing SDK patch back (reload.ts).
export const UPDATE_PASS_MS = 10 * 60_000;
// The log gets the same line again only after this time.
export const REPEAT_LINE_MS = 60 * 60_000;

type Outcome = 'done' | 'wait' | 'fail';
// `at`: the end of the last pass. `since`: the end of the first pass in a row with this outcome.
export type LastPass = { at: number; head: string | null; outcome: Outcome; since: number };

export const updateOutcome = (line: string): Outcome =>
    !line.startsWith('RESULT ok') ? 'fail' : / live-update (?:wait|paused|vendor: .* waits )/.test(line) ? 'wait' : 'done';

export function updateDue(last: LastPass | null, head: string | null, now: number, passMs = UPDATE_PASS_MS): boolean {
    if (!last || now - last.at >= passMs) return true;
    // GitHub gave no answer, and a pass asks it first.
    if (head === null) return false;
    if (head !== last.head) return true;
    if (last.outcome === 'done') return false;
    return now - last.at >= Math.max(last.outcome === 'wait' ? WAIT_RETRY_MS : 0, (last.at - last.since) / 10);
}

export type MasterWatch = {
    /** One pass now, whatever the head is. */
    pass(head?: string | null): Promise<void>;
    /** Asks for the head, and runs a pass when one is due. */
    poll(): Promise<void>;
    /** A pass runs now. */
    busy(): boolean;
};

export function watchMaster(o: {
    /** The head of master on GitHub. It throws with the reason when GitHub gives no answer. */
    head: () => Promise<string>;
    /** Runs one live update and gives its RESULT line. */
    update: (head: string | null) => Promise<string>;
    log: (line: string) => void;
    /** True while the agent must start nothing. */
    held?: () => boolean;
    passMs?: number;
    now?: () => number;
}): MasterWatch {
    const now = o.now ?? Date.now;
    let last: LastPass | null = null, running = false, unsettled = false;
    let said = { line: '', at: -Infinity };
    // A pass with nothing to do writes no line, except the one that ends a failure or a wait.
    const say = (line: string) => {
        const quiet = / live-update (?:none|off|paused)/.test(line), at = now();
        if ((quiet && !unsettled) || (line === said.line && at - said.at < REPEAT_LINE_MS)) return;
        said = { line, at };
        unsettled = !quiet && updateOutcome(line) !== 'done';
        o.log(line);
    };
    const pass = async (head: string | null = null) => {
        running = true;
        try {
            const line = await o.update(head), outcome = updateOutcome(line), at = now();
            last = { at, head, outcome, since: last?.outcome === outcome ? last.since : at };
            say(line);
        } finally { running = false; }
    };
    return {
        pass,
        busy: () => running,
        poll: async () => {
            if (running || o.held?.()) return;
            let head: string | null = null;
            try { head = await o.head(); } catch (error) { say(`RESULT fail live-update poll: ${error instanceof Error ? error.message : String(error)}`); }
            if (!o.held?.() && updateDue(last, head, now(), o.passMs)) await pass(head);
        },
    };
}

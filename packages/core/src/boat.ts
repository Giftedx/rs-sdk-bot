// Bounded charter-boat legs, extracted from scripts/foodcourier.ts (sail, converse, disembark).
// Callers keep their own fare accounting, health checks and route policy. Pass a `before` hook for health,
// a `stop` for death or a cap, and an absolute `deadline` tick. Results report the observed boundary.
import { ClientProt } from '../../../vendor/rs-sdk/server/webclient/src/io/ClientProt';
import { waitTicks, waitUntil, type TickSource } from './ticks';

type Pos = { worldX: number; worldZ: number; level: number };
type DialogOption = { index: number; text: string };
type NearbyPlank = {
    id?: number;
    name?: string;
    x?: number;
    z?: number;
    distance?: number;
    optionsWithIndex?: Array<{ text: string; opIndex: number }>;
};

// Gangplank loc IDs from vendor/rs-sdk gangplank.loc: `_off` exits ship decks, `_on` boards ships.
export const DISEMBARK_PLANK_IDS = new Set([2082, 2084, 2086, 2088, 2413, 2415]);
export const BOARD_PLANK_IDS = new Set([2081, 2083, 2085, 2087, 2412, 2414]);

export interface BoatSession extends TickSource {
    sdk: {
        getState(): any;
        getDialog(): { isOpen: boolean; isWaiting?: boolean; options: DialogOption[] } | null | undefined;
        sendClickDialog(index: number): Promise<unknown>;
        findNearbyLoc(pattern: RegExp, options?: { withOption?: string | RegExp; reachable?: boolean }): unknown;
        sendInteractLoc?(x: number, z: number, locId: number, optionIndex: number): Promise<unknown>;
    };
    bot: {
        talkTo(npc: RegExp): Promise<{ success: boolean; message?: string }>;
        interactLoc(loc: any, option: string): Promise<unknown>;
        walkTo?(x: number, z: number, tol?: number): Promise<unknown>;
    };
}
export interface BoatLimits {
    stop?: () => boolean;
    deadline?: number;                       // absolute game tick
    before?: () => Promise<void> | void;     // runs before each attempt (caller health checks)
}
export interface SailOptions extends BoatLimits {
    npc: RegExp;
    choices: RegExp[];                       // dialogue options to pick; other prompts take option 0
    deck: { x: number; z: number };
    deckRange?: number;                      // default 8, on level 1
    attempts?: number;                       // talk attempts, default 3
    converseTicks?: number;                  // dialogue ticks per attempt, default 60
    retryTicks?: number;                     // wait after a rejected talk, default 2
    onTalkFail?: (message: string) => void;
    talk?: () => Promise<{ success: boolean; message?: string }>; // opens the dialogue in place of bot.talkTo
    // Answers the whole dialogue in one flush when the first page opens. Returns the ticks the server needs to drain
    // it, or 0 when nothing was sent. The page-by-page answers start again 2 ticks after the drain.
    answerAll?: () => number;
}
export interface DisembarkOptions extends BoatLimits {
    attempts?: number;                       // default 4
    missTicks?: number;                      // wait when no gangplank is in view, default 2
    crossTicks?: number;                     // ground wait after a cross, default 10
}
export type BoatOutcome = 'arrived' | 'stopped' | 'deadline' | 'rejected' | 'unobserved';
export interface BoatResult { ok: boolean; outcome: BoatOutcome; ticks: number; talks: number; rejected: number; detail: string }

const pos = (s: BoatSession): Pos | undefined => s.sdk.getState()?.player;
const at = (p: Pos | undefined) => p ? `${p.worldX},${p.worldZ},${p.level}` : 'unknown';

function limits(s: BoatSession, o: BoatLimits) {
    const halted = (): BoatOutcome | null => o.stop?.() ? 'stopped' : o.deadline !== undefined && s.tick() >= o.deadline ? 'deadline' : null;
    const left = (n: number) => o.deadline === undefined ? n : Math.max(0, Math.min(n, o.deadline - s.tick()));
    return { halted, left };
}

export function onDeck(p: Pos | undefined, deck: { x: number; z: number }, range = 8): boolean {
    return !!p && p.level === 1 && Math.max(Math.abs(deck.x - p.worldX), Math.abs(deck.z - p.worldZ)) <= range;
}

// Writes a server-truth dialogue plan in one flush (5 USER_EVENT packets per tick); returns drain ticks or 0 on mocks.
export function sendTalkPlan(client: unknown, plan: readonly ('R' | number)[]): number {
    const c = client as {
        chatModalId?: number;
        writeOpcode?: (opcode: number) => void;
        out?: { p2?: (value: number) => void };
        flush?: () => void;
    } | undefined;
    if (!c || typeof c.writeOpcode !== 'function' || typeof c.out?.p2 !== 'function') return 0;
    let n = 0;
    const modalId = typeof c.chatModalId === 'number' && c.chatModalId !== -1 ? c.chatModalId : 0;
    for (const token of plan) {
        if (token === 'R') {
            c.writeOpcode(ClientProt.RESUME_PAUSEBUTTON);
            c.out.p2(modalId);
        } else {
            c.writeOpcode(ClientProt.IF_BUTTON);
            c.out.p2(token);
        }
        n++;
    }
    c.flush?.();
    return Math.ceil(n / 5);
}

// Talk to the boat NPC and answer its dialogue until the player stands on the destination deck.
export async function sail(s: BoatSession, o: SailOptions): Promise<BoatResult> {
    const start = s.tick(), { halted, left } = limits(s, o);
    const landed = () => onDeck(pos(s), o.deck, o.deckRange ?? 8);
    let talks = 0, rejected = 0, why: BoatOutcome | null = null;
    const done = (outcome: BoatOutcome, detail: string): BoatResult => ({ ok: outcome === 'arrived', outcome, ticks: s.tick() - start, talks, rejected, detail });
    for (let attempt = 0; attempt < (o.attempts ?? 3) && !landed(); attempt++) {
        if ((why = halted())) return done(why, `${why} before talk at=${at(pos(s))}`);
        await o.before?.();
        if ((why = halted())) return done(why, `${why} before talk at=${at(pos(s))}`);
        talks++;
        const t = o.talk ? await o.talk() : await s.bot.talkTo(o.npc);
        if (!t.success) {
            rejected++; o.onTalkFail?.(t.message ?? '');
            if ((why = halted())) return done(why, `${why} after rejected talk at=${at(pos(s))}`);
            const n = left(o.retryTicks ?? 2); if (n > 0) await waitTicks(s, n);
            continue;
        }
        let answered = false, quietUntil = -1;
        for (let i = 0; i < (o.converseTicks ?? 60) && !landed(); i++) {
            if ((why = halted())) return done(why, `${why} in dialogue at=${at(pos(s))}`);
            const d = s.sdk.getDialog();
            if (d?.isOpen && !answered && o.answerAll) {
                answered = true;
                const drain = o.answerAll();
                if (drain > 0) quietUntil = s.tick() + drain + 2;
            }
            if (d?.isOpen && !d.isWaiting && s.tick() >= quietUntil) {
                const opt = d.options.find(c => o.choices.some(re => re.test(c.text)));
                await s.sdk.sendClickDialog(opt ? opt.index : 0);
            }
            await waitTicks(s, 1);
        }
    }
    if (landed()) return done('arrived', `deck at=${at(pos(s))}`);
    return done(rejected === talks && talks > 0 ? 'rejected' : 'unobserved', `no deck arrival talks=${talks} rejected=${rejected} at=${at(pos(s))}`);
}

// Pick the deck exit gangplank, excluding dockside boarding (_on) planks when an _off exit is present.
export function pickDisembarkPlank(s: BoatSession, maxDist = 12): NearbyPlank | null | undefined {
    const queried = s.sdk.findNearbyLoc(/^gangplank$/i, { withOption: /^cross$/i, reachable: true }) as NearbyPlank | null | undefined;
    const p = pos(s);
    const dist = (l: NearbyPlank) => l.distance ?? (p && l.x !== undefined && l.z !== undefined ? Math.max(Math.abs(l.x - p.worldX), Math.abs(l.z - p.worldZ)) : 0);
    const locs = (s.sdk.getState()?.nearbyLocs ?? []) as NearbyPlank[];
    const hasCross = (l: NearbyPlank) => /^gangplank$/i.test(l.name ?? '') && (l.optionsWithIndex ?? []).some(o => /^cross$/i.test(o.text));
    const exits = locs.filter(l => hasCross(l) && l.id !== undefined && DISEMBARK_PLANK_IDS.has(l.id) && dist(l) <= maxDist).sort((a, b) => dist(a) - dist(b));
    if (exits.length) return exits[0];
    if (queried && !BOARD_PLANK_IDS.has(queried.id ?? -1)) return queried;
    const nonBoard = locs.filter(l => hasCross(l) && !BOARD_PLANK_IDS.has(l.id ?? -1) && dist(l) <= maxDist).sort((a, b) => dist(a) - dist(b));
    return nonBoard[0] ?? queried;
}

async function flushDialog(s: BoatSession, halted: () => BoatOutcome | null, maxPages = 6): Promise<void> {
    for (let k = 0; k < maxPages && pos(s)?.level !== 0 && !halted(); k++) {
        const d = s.sdk.getDialog();
        if (!d?.isOpen) return;
        if (!d.isWaiting) await s.sdk.sendClickDialog(0);
        await waitTicks(s, 1);
    }
}

// Cross the gangplank until the player stands on level 0.
export async function disembark(s: BoatSession, o: DisembarkOptions = {}): Promise<BoatResult> {
    const start = s.tick(), { halted, left } = limits(s, o);
    let crossings = 0, why: BoatOutcome | null = null;
    const done = (outcome: BoatOutcome, detail: string): BoatResult => ({ ok: outcome === 'arrived', outcome, ticks: s.tick() - start, talks: crossings, rejected: 0, detail });
    for (let i = 0; i < (o.attempts ?? 4); i++) {
        if (pos(s)?.level === 0) return done('arrived', `ground at=${at(pos(s))}`);
        if ((why = halted())) return done(why, `${why} on deck at=${at(pos(s))}`);
        await o.before?.();
        await flushDialog(s, halted);
        if (pos(s)?.level === 0) return done('arrived', `ground at=${at(pos(s))}`);
        if ((why = halted())) return done(why, `${why} on deck at=${at(pos(s))}`);
        const plank = pickDisembarkPlank(s);
        if (!plank) { const n = left(o.missTicks ?? 2); if (n > 0) await waitTicks(s, n); continue; }
        crossings++;
        await s.bot.interactLoc(plank, 'Cross');
        const n = left(o.crossTicks ?? 10);
        if (n > 0) await waitUntil(s, st => st?.player?.level === 0, { timeoutTicks: n });
        if (pos(s)?.level === 0) return done('arrived', `ground at=${at(pos(s))}`);
        if ((why = halted())) return done(why, `${why} on deck at=${at(pos(s))}`);
        await flushDialog(s, halted);
        if (pos(s)?.level === 0) return done('arrived', `ground at=${at(pos(s))}`);
        // Fallback: bot.interactLoc can time out on gangplank tiles; walk beside the plank and send the loc packet directly.
        if (typeof s.sdk.sendInteractLoc === 'function' && plank.x !== undefined && plank.z !== undefined && plank.id !== undefined) {
            const cur = pos(s);
            if (cur && Math.max(Math.abs(plank.x - cur.worldX), Math.abs(plank.z - cur.worldZ)) > 1 && typeof s.bot.walkTo === 'function') {
                await s.bot.walkTo(plank.x, plank.z, 1);
                if (pos(s)?.level === 0) return done('arrived', `ground at=${at(pos(s))}`);
                if ((why = halted())) return done(why, `${why} on deck at=${at(pos(s))}`);
            }
            const opIndex = plank.optionsWithIndex?.find(opt => /^cross$/i.test(opt.text))?.opIndex ?? 1;
            await s.sdk.sendInteractLoc(plank.x, plank.z, plank.id, opIndex);
            const n2 = left(o.crossTicks ?? 10);
            if (n2 > 0) await waitUntil(s, st => st?.player?.level === 0, { timeoutTicks: n2 });
        }
    }
    if (pos(s)?.level === 0) return done('arrived', `ground at=${at(pos(s))}`);
    return done(halted() ?? 'unobserved', `no ground arrival crossings=${crossings} at=${at(pos(s))}`);
}

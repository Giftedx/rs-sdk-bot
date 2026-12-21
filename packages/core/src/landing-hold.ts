// Holds a click that the server would drop after a loc op's landing.
//
// A loc script that teleports the player and then runs p_delay(n) (knowledge/landing-holds.json, built by
// packages/knowledge/src/landing-holds.ts) leaves the player delayed for the landing tick and n more. The server drops
// each op packet that a delayed player sends (OpLocHandler.ts:14, "cannot interact while delayed", and the other client
// handlers that check player.delayed), and the script that sent the click then waits its own retry time. Live HaggisIron
// plan-61 lost 14 ticks at each of 7 Kharazi belt crossings (jungle_tree.rs2:161-162, p_delay(0)) and 5-7 ticks at each
// cave boulder (quest_legends.rs2:549-552, p_delay(2)) that way.
//
// The in-process shim (inprocess/shim.ts) tells this hold what it sends, whether a dialogue is open, and when the server
// places the local player by teleport. After a listed loc op, a teleport that moves the player sets the first tick the
// server accepts a click: the landing tick + 1 + n, with n the table's `dialogDelay` when a dialogue opened after the op
// and `delay` when none did. A click sent before that tick waits for it. A teleport the table does not list, and a kind
// of path that can land with no delay (`free`, `dialogFree`), set no hold.
//
// A loc or item script that prints its last game message and then runs p_delay(n) holds the player the same way
// (the table's `messages`). Shilo Village's dig prints "You might just be able to crawl through it..." and runs
// p_delay(1), and the candle used on the fissure in that tick was dropped (route chain 50304550294 seed 8). Within
// LANDING_ARM_TICKS of a held op, a new game message that the table lists sets the first accepted tick: the message tick
// + 1 + n.
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export interface LandingHoldEntry { delay?: number; free?: true; dialogDelay?: number; dialogFree?: true }
export type LandingHoldTable = Readonly<Record<string, LandingHoldEntry>>;
export type MessageHoldTable = Readonly<Record<string, { delay: number; queue?: true }>>;

// The client actions whose packets the server drops while the player is delayed: OpLoc*, OpNpc*, OpObj*, OpPlayer*,
// OpHeld*, InvButton* (bank, shop and worn items) and MoveClick. Dialogue, interface buttons and prayers are not held.
export const HELD_WHILE_DELAYED: ReadonlySet<string> = new Set([
    'interactLoc', 'useItemOnLoc', 'spellOnLoc', 'interactNpc', 'talkToNpc', 'useItemOnNpc', 'spellOnNpc', 'pickupItem',
    'interactGroundItem', 'spellOnGroundItem', 'interactPlayer', 'spellOnPlayer', 'useInventoryItem', 'useItemOnItem',
    'spellOnItem', 'dropItem', 'useEquipmentItem', 'bankDeposit', 'bankWithdraw', 'shopBuy', 'shopSell', 'walkTo',
]);

// The ticks a listed loc op stays armed for its landing: the walk to the loc and the script's own ticks before it moves
// the player. A repeat of the same op arms it again.
export const LANDING_ARM_TICKS = 30;

// Telekinetic Grab (telegrab.rs2:70-77, the sole OpObjT/ApObjT handler in rev 289) executes p_delay(2),
// ~give_spell_xp + obj_takeitem, then p_delay(1). Holding delayed actions until tick + 1 + 1 once Magic XP rises
// avoids 2 refused MoveClick/op packets per cast (e.g. 108/seed on Entrana seaweed glassblowing).
export const TELEGRAB_POST_XP_DELAY = 1;

let loaded: { holds: LandingHoldTable; messages: MessageHoldTable; modals: ReadonlySet<number> } | null = null;
function loadTables(): { holds: LandingHoldTable; messages: MessageHoldTable; modals: ReadonlySet<number> } {
    if (loaded) return loaded;
    try {
        const file = join(resolve(import.meta.dir, '..', '..', '..'), 'knowledge', 'landing-holds.json');
        const j = JSON.parse(readFileSync(file, 'utf8')) as {
            holds?: LandingHoldTable;
            messages?: MessageHoldTable;
            modals?: Record<string, unknown>;
        };
        const modals = new Set<number>();
        for (const k of Object.keys(j.modals ?? {})) {
            const id = Number(k);
            if (Number.isSafeInteger(id) && id >= 0) modals.add(id);
        }
        loaded = { holds: j.holds ?? {}, messages: j.messages ?? {}, modals };
    } catch {
        loaded = { holds: {}, messages: {}, modals: new Set<number>() };
    }
    return loaded;
}
export const landingHoldTable = (): LandingHoldTable => loadTables().holds;
export const messageHoldTable = (): MessageHoldTable => loadTables().messages;
export const delayedModalTable = (): ReadonlySet<number> => loadTables().modals;

const messagePatternRe = (text: string): RegExp =>
    new RegExp(`^${text.split(/<[^>]*>/).map(p => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*?')}$`);

type SplitMessageMatchers = { exact: Map<string, { delay: number; queue?: true }>; patterns: { re: RegExp; delay: number; queue?: true }[] };
// Split message table into O(1) exact literal lookups and `<...>` template regexes so high-frequency game messages
// avoid scanning hundreds of regexes per tick.
function splitMessageMatchers(table: MessageHoldTable): SplitMessageMatchers {
    const exact = new Map<string, { delay: number; queue?: true }>();
    const patterns: { re: RegExp; delay: number; queue?: true }[] = [];
    for (const [text, h] of Object.entries(table)) {
        const entry = h.queue ? { delay: h.delay, queue: true as const } : { delay: h.delay };
        if (/<[^>]*>/.test(text)) patterns.push({ re: messagePatternRe(text), ...entry });
        else exact.set(text, entry);
    }
    return { exact, patterns };
}
// Each table text as a matcher of the client's message: `<...>` is a computed part of the script's text.
export function messageMatchers(table: MessageHoldTable): { re: RegExp; delay: number }[] {
    return Object.entries(table).map(([text, h]) => ({ re: messagePatternRe(text), delay: h.delay }));
}
let defaultMessageMatchers: SplitMessageMatchers | null = null;
/** Server-derived p_delay (in ticks) for a game message that suspends the player, or undefined. */
export function messageHoldDelay(text: string): number | undefined {
    if (!defaultMessageMatchers) defaultMessageMatchers = splitMessageMatchers(messageHoldTable());
    let delay = defaultMessageMatchers.exact.get(text)?.delay;
    for (const m of defaultMessageMatchers.patterns) {
        if (m.re.test(text) && (delay === undefined || m.delay > delay)) delay = m.delay;
    }
    return delay;
}

type Action = { type?: string; locId?: unknown; npcId?: unknown; componentId?: unknown; optionIndex?: unknown; [k: string]: unknown } | null | undefined;

// The table key of a loc op: `<loc id>:<op>`, the op 1-5, u (item on the loc) or t (spell on the loc).
export function locOpKey(action: Action): string | null {
    if (!action || typeof action.locId !== 'number') return null;
    if (action.type === 'interactLoc' && typeof action.optionIndex === 'number') return `${action.locId}:${action.optionIndex}`;
    if (action.type === 'useItemOnLoc') return `${action.locId}:u`;
    if (action.type === 'spellOnLoc') return `${action.locId}:t`;
    return null;
}

// The table key of an NPC op: `npc:<npc id>:<op>`, the op 1-5, u (item on the NPC) or t (spell on the NPC).
export function npcOpKey(action: Action, npcId?: number): string | null {
    if (!action) return null;
    const id = typeof npcId === 'number' ? npcId : typeof action.npcId === 'number' ? action.npcId : null;
    if (id === null) return null;
    if (action.type === 'interactNpc' && typeof action.optionIndex === 'number') return `npc:${id}:${action.optionIndex}`;
    if (action.type === 'talkToNpc') return `npc:${id}:1`;
    if (action.type === 'useItemOnNpc') return `npc:${id}:u`;
    if (action.type === 'spellOnNpc') return `npc:${id}:t`;
    return null;
}

export interface LandingHold {
    /** Notes an action that goes to the server in `tick` (with optional resolved NPC type ID, current Magic XP, and
     * synchronous OpHeld1 p_delay unlock offset in ticks from `opHeldActionInputDelay`). */
    sent(action: Action, tick: number, npcId?: number, magicXp?: number, opHeldDelay?: number): void;
    /** Notes a published tick: `teleported` when the server placed the local player by teleport, `moved` when its tile
     * changed, `dialog` when a dialogue is open, `messages` the game messages that are new in it, `magicXp` current
     * Magic XP, `mainModalId` the client's open main modal ID (-1 when closed). */
    tick(tick: number, teleported: boolean, moved: boolean, dialog?: boolean, messages?: readonly string[], magicXp?: number, mainModalId?: number): void;
    /** The first tick `action` may go out: `tick` itself unless the server would drop it. */
    readyAt(action: Action, tick: number): number;
}

export function createLandingHold(
    table: LandingHoldTable = landingHoldTable(),
    messages: MessageHoldTable = messageHoldTable(),
    modals: ReadonlySet<number> = delayedModalTable(),
): LandingHold {
    let armed: { key: string; entry: LandingHoldEntry; at: number; dialog: boolean } | null = null;
    let telegrab: { at: number; xp: number } | null = null;
    let modalHeld = false;
    let until = -Infinity, opAt = -Infinity;
    let exactMessages: Map<string, { delay: number; queue?: true }> | null = null;
    let patternMatchers: { re: RegExp; delay: number; queue?: true }[] | null = null;
    return {
        sent(action, tick, npcId, magicXp, opHeldDelay) {
            if (action?.type && HELD_WHILE_DELAYED.has(action.type)) opAt = tick;
            if (typeof opHeldDelay === 'number' && opHeldDelay > 0) {
                until = Math.max(until, tick + opHeldDelay);
            }
            if (action?.type === 'spellOnGroundItem') {
                telegrab = typeof magicXp === 'number' && Number.isFinite(magicXp) ? { at: tick, xp: magicXp } : null;
            } else if (action?.type && (HELD_WHILE_DELAYED.has(action.type)
                || (action.type === 'clickComponent' && action.componentId !== 152 && action.componentId !== 153))) {
                telegrab = null;
            }
            const key = locOpKey(action) ?? npcOpKey(action, npcId);
            if (key) {
                const e = table[key];
                // A repeat click on the same op while its script runs keeps the dialogue that the script opened.
                armed = e ? { key, entry: e, at: tick, dialog: armed?.key === key && armed.dialog } : null;
            } else if (action?.type && (HELD_WHILE_DELAYED.has(action.type)
                || (action.type === 'clickComponent' && action.componentId !== 152 && action.componentId !== 153))) {
                // Interface buttons (e.g. Gnome Glider map) run their own if_button script rather than the armed op.
                armed = null;
            }
        },
        tick(tick, teleported, moved, dialog = false, texts = [], magicXp, mainModalId) {
            modalHeld = typeof mainModalId === 'number' && modals.has(mainModalId);
            if (texts.length) {
                if (!exactMessages || !patternMatchers) {
                    const split = splitMessageMatchers(messages);
                    exactMessages = split.exact;
                    patternMatchers = split.patterns;
                }
                const opArmed = tick - opAt <= LANDING_ARM_TICKS;
                for (const t of texts) {
                    const ex = exactMessages.get(t);
                    if (ex !== undefined && (opArmed || ex.queue)) until = Math.max(until, tick + 1 + ex.delay);
                    for (const m of patternMatchers) if ((opArmed || m.queue) && m.re.test(t)) until = Math.max(until, tick + 1 + m.delay);
                }
            }
            if (telegrab) {
                if (tick - telegrab.at > LANDING_ARM_TICKS) {
                    telegrab = null;
                } else if (typeof magicXp === 'number' && Number.isFinite(magicXp) && magicXp > telegrab.xp) {
                    until = Math.max(until, tick + 1 + TELEGRAB_POST_XP_DELAY);
                    telegrab = null;
                }
            }
            if (armed && tick - armed.at > LANDING_ARM_TICKS) armed = null;
            if (!armed) return;
            if (dialog) armed.dialog = true;
            if (!teleported || !moved) return;
            const e = armed.entry;
            const delay = armed.dialog ? (e.dialogFree ? undefined : e.dialogDelay) : (e.free ? undefined : e.delay);
            if (delay !== undefined) until = Math.max(until, tick + 1 + delay);
        },
        readyAt(action, tick) {
            if (!action?.type || !HELD_WHILE_DELAYED.has(action.type)) return tick;
            const target = modalHeld ? Math.max(until, tick + 1) : until;
            return tick < target ? target : tick;
        },
    };
}

// Shared helpers for the hand-authored quest scripts in `scripts/generated/` (`quest-*.ts`, `dwarfcannon.ts`, `waterfall.ts`):
// walkPath first (it opens doors; SDK collision treats doors as open), clicks sent again when the server drops them
// inside a p_delay, one dialog page per tick, MILESTONE / WARN lines, and death detection.
import { openBot, finish, getWorld, accountOf, kittenBoxOpen } from '../../packages/core/src/bot';
import { crossesSea } from '../../packages/core/src/spawn-index';
import { hasSessionPrayerGuard, holdSessionPrayer, levelUpDialog, npcDead, protectSessionPrayer, type ProtectMode, PROTECT } from '../../packages/core/src/prayer-guard';
import type { Session } from '../../packages/core/src/inprocess';
import { waitTicks, waitUntil } from '../../packages/core/src/ticks';
import { scriptStopHolds } from '../../packages/core/src/stop-hold';
import { setCombatStyleSeen } from '../../packages/core/src/open-board-style';
import { startQuestSustain, selectQuestFood, defaultEatAt, resolveQuestFood } from '../../packages/core/src/sustain';
export { resolveQuestFood } from '../../packages/core/src/sustain';
import { holdSessionEater, type QuestInputLock } from '../../packages/core/src/sustain';
import { hpFloorOf } from '../../packages/core/src/hp-floor';
import { classifyLegendsFightRefusal } from '../../packages/workers/src/quest/own-npc';
import { arenaContactTick, atCorridorPoint, corridorRouteTarget, corridorRouteTargets, nearCorridorGround, ownNpc as followOwnNpc, routesMidRun, type OwnNpcRule, type SeenNpc, walkQuestCorridorRecovering } from '../../packages/workers/src/quest/helpers';
import type { PlayerCombatState } from '../../vendor/rs-sdk/sdk/types';
import { EARLY_WALK_GRACE_MS, nearPlanStart, sessionWalker, settle, spliceWorth, unwrap, walkPath, walkWhilePlanning, goTo, type PathPoint } from '../../packages/core/src/walk';
import { componentId } from '../../packages/core/src/logout';
import { messageTally, questEndTally } from '../../packages/core/src/message-tally';
import { ClientProt } from '../../vendor/rs-sdk/server/webclient/src/io/ClientProt';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { castable, countAboveKeep, isTeleportUnlocked } from '../../packages/workers/src/quest/teleport-runes';
import { questFlags } from '../../packages/core/src/quest-status';
import { fireCast } from '../../packages/workers/src/quest/fire-spells';
import { castsWithStaff, staffToWield, wornStaffRunes } from '../../packages/workers/src/quest/cast-staff';
import { needs, reservedEdible } from '../../packages/workers/src/quest/sweep-needs';
import { inWilderness, isMulti, wildernessLevel } from '../../packages/core/src/danger';
import { loadOwners } from '../../packages/core/src/fleet';
import { magicKit, type MagicKit } from '../../packages/core/src/magic-kit';
import { GIANT_BOWS, GIANT_ARROWS, rangedKit, selectGiantArrows } from '../../packages/core/src/ranged-tiers';
import { readOpponents, wornWeaponStyle, type CombatStyle } from '../../packages/core/src/opponent';
import { ThreatBook, classifyThreat, PROTECT_LEVELS, type Member, type Sighting, type ThreatClass } from '../../packages/core/src/pvp-threat';
import { objPack } from '../../packages/core/src/obj-pack';
import { guardGatedSession } from '../../packages/core/src/loot';
import { hasIronmanLossGate } from '../../packages/core/src/ironman-loss-gate';
import { attachIronmanShopGuard } from '../../packages/workers/src/market/ironman-shop-guard';
import { countById } from '../../packages/core/src/inventory-count';
import { castUntilLanded } from '../../packages/core/src/teleport-cast';
import { watchQuestOverflow } from '../../packages/workers/src/quest/overflow-pickup';
import { writeOpObjU, type OpObjUClient } from '../../packages/core/src/op-obj-u';
import { delayedModalTable, messageHoldDelay } from '../../packages/core/src/landing-hold';
import { isLastPage, warmLastPages } from './last-page';

let sweepTravelMod: Promise<typeof import('../../packages/workers/src/quest/sweep-travel')> | undefined;
const loadSweepTravel = () => (sweepTravelMod ??= import('../../packages/workers/src/quest/sweep-travel'));
let presetsMod: Promise<typeof import('../../packages/practice/src/presets')> | undefined;
const loadPresets = () => (presetsMod ??= import('../../packages/practice/src/presets'));
let combatMod: Promise<typeof import('../../packages/workers/src/combat')> | undefined;
const loadCombat = () => (combatMod ??= import('../../packages/workers/src/combat'));

type DialogueClickSdk = {
    clickDialogByText(pattern: string | RegExp): Promise<{ success: boolean; message?: string }>;
    sendClickDialog(index?: number): Promise<{ success: boolean; message?: string }>;
};

/** Accumulate multi-line IF_SETTEXT updates on a chat layer into whole dialogue pages. */
export function createBurstPageRecorder(chatRoots: ReadonlySet<number>, onRecord: (text: string) => void) {
    let layer = -1;
    const seen = new Set<number>();
    let joined = '';
    return (id: number, layerId: number, text: unknown): void => {
        if (typeof text !== 'string' || !text || !chatRoots.has(layerId)) return;
        if (layerId !== layer || seen.has(id)) {
            layer = layerId;
            seen.clear();
            joined = '';
        }
        seen.add(id);
        joined = joined ? `${joined} ${text}` : text;
        onRecord(joined);
    };
}

export function clickDialoguePage(sdk: DialogueClickSdk, option?: { text: string }): Promise<{ success: boolean; message?: string }> {
    // Selection already matched the author's patterns. The SDK compiles strings as regex, so bind this click
    // to the selected visible text literally while retaining its page and component guard.
    return option ? sdk.clickDialogByText(new RegExp('^' + option.text.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&') + '$', 'i')) : sdk.sendClickDialog(0);
}
/** A wandering NPC can leave an accepted Talk-to stranded on the approach tile.
 * Arm after dispatch and let the caller check for a fresh page or refusal first. */
export function talkLapse(tick: () => number, player: () => {
    worldX: number; worldZ: number; delayed?: boolean; animId?: number;
} | undefined | null): () => boolean {
    const from = player();
    let lastX = from?.worldX, lastZ = from?.worldZ, stillAt = tick();
    return () => {
        const p = player();
        if (!p || p.worldX !== lastX || p.worldZ !== lastZ) {
            lastX = p?.worldX;
            lastZ = p?.worldZ;
            stillAt = tick();
            return false;
        }
        return tick() - stillAt >= 3 && !p.delayed && (p.animId ?? -1) <= 0;
    };
}

type DialogueOption = { text: string; componentId?: number; buttonType?: number };
const CONTINUE_TEXT = /click here to continue/i;
// One line for each quest retry, so a stage log shows which step repeated and where the retry ticks went.
export const questRetryLine = (kind: 'step' | 'talk' | 'walk', label: string, attempt: number, tick: number, at: string): string =>
    `QUEST_RETRY ${JSON.stringify({ kind, label, attempt, tick, at })}`;

/**
 * The pack slots to drop: every item not in `keep`, and each copy of a kept item past its cap in `keepMax` (by item id,
 * counted in slot order). Without a cap a kept id keeps every copy, so a loot that repeats fills the pack.
 */
export function spareSlots(inv: readonly { id: number; slot: number }[], keep: ReadonlySet<number>, keepMax: Readonly<Record<number, number>> = {}): number[] {
    const seen = new Map<number, number>();
    const out: number[] = [];
    for (const it of [...inv].sort((a, b) => a.slot - b.slot)) {
        const n = (seen.get(it.id) ?? 0) + 1;
        seen.set(it.id, n);
        if (!keep.has(it.id) || n > (keepMax[it.id] ?? Infinity)) out.push(it.slot);
    }
    return out;
}
/**
 * The account's own items of a pack that a quest script drops from: each id it holds at the start that the quest does
 * not give (`finds`). A restart inside the quest cannot tell a find from an own item, so a find is never an own item.
 */
export function ownItems(inv: readonly { id: number }[], finds: ReadonlySet<number>): Set<number> {
    return new Set(inv.map(i => i.id).filter(id => !finds.has(id)));
}
export const BUTTON_OK = 1;
export const BUTTON_CONTINUE = 6;

// A repeated loc action can be cancelled by combat without changing the loc.
// Only count quiet ticks at the work tile, never approach time or duplicate snapshots.
export function actionInterrupted(start: number, grace: number) {
    let last = start;
    return (tick: number, workingOrWalking: boolean) => {
        if (workingOrWalking) last = tick;
        return tick - last >= grace;
    };
}
export const BURST_SETTLE_TICKS = 4;
export const BURST_GRACE_TICKS = 2;
export const isContinueOnlyOptions = (options: readonly DialogueOption[], strictButtonType = false): boolean =>
    options.length > 0 && options.every(o =>
        CONTINUE_TEXT.test(o.text)
        && o.buttonType !== BUTTON_OK
        && (!strictButtonType || o.buttonType === undefined || o.buttonType === BUTTON_CONTINUE),
    );
// True when `step()` sees a continue-only message dialog opened AFTER its action tick. Any game action
// (OpLoc, OpObj, OpHeld, OpNpc, OpNpcU, IfButton teleport) or TALK_EARLY clears the previous dialog on the server,
// while SDK state still exposes the old page until the next tick; clicking it same-tick sends a refused ResumePauseButton.
export function stepMessageReady(
    tick: number,
    locSentAt: number,
    sendFinishedAt: number,
    closedAt: number,
    dialog: { isOpen?: boolean; isWaiting?: boolean; options?: readonly DialogueOption[] } | null | undefined,
): boolean {
    if (locSentAt === tick || sendFinishedAt === tick || closedAt === tick) return false;
    return !!dialog?.isOpen && !dialog.isWaiting && isContinueOnlyOptions(dialog.options ?? []);
}
// Eating food via startQuestSustain sends OpHeld, which closes an open chat modal (modal=2 -> 0) on the server
// before the next tick's SDK state arrives; talkTurns must not blast sendPlan() into a modal closed same-tick.
export function talkDialogIntact(tick: number, sustainAteAt: number): boolean {
    return sustainAteAt < tick;
}
// One dialogue page: the SDK state, or the page that the live client holds.
export type DialoguePage = { isOpen: boolean; isWaiting: boolean; options: readonly DialogueOption[] };
const pageKey = (p: DialoguePage): string =>
    p.isOpen ? JSON.stringify([p.isWaiting, p.options.map(o => [o.text, o.componentId ?? null, o.buttonType ?? null])]) : 'closed';
// The SDK state can be a tick behind the client. Client.clickDialogOption reads the client: it refuses a continue
// after the server closed the chat (seer.rs2 seer_looking_glass: if_close, then three p_delay(3)) or while an
// earlier continue waits for its next page (resumedPauseButton).
export const liveDialoguePage = (client: any): DialoguePage | undefined => {
    if (!client || typeof client.chatModalId !== 'number') return undefined;
    const isOpen = client.chatModalId !== -1;
    return { isOpen, isWaiting: !!client.resumedPauseButton, options: isOpen ? client.getDialogOptions?.() ?? [] : [] };
};
// Why the live page differs from the page that a refused click answered, or undefined for the same page.
export const dialogueTransition = (clicked: DialoguePage, live: DialoguePage | undefined): string | undefined => {
    if (!live) return undefined;
    if (!live.isOpen) return 'closed';
    if (live.isWaiting) return 'waiting';
    return pageKey(live) !== pageKey(clicked) ? 'new page' : undefined;
};
// Refused clicks that an observed transition can excuse in one conversation.
export const MAX_DIALOGUE_TRANSITIONS = 6;
export type BurstClient = {
    chatModalId: number;
    resumedPauseButton?: boolean;
    dialogInputOpen?: boolean;
    writeOpcode(opcode: number): void;
    out: { p2(value: number): void };
    flush?(): void;
    getDialogOptions?(): readonly DialogueOption[];
};
export type DialogueBurstDeps = {
    enabled: boolean;
    client(): BurstClient | undefined;
    tick(): number;
    textSeq(): number;
    continueRoots?: ReadonlySet<number>;
    maxBatch?: number;
    safeContinueRun?: () => number;
    settleTicks?: number;
    onBurst?(textSeq: number, tick: number, count?: number): void;
};
// Splits a fence-free long dialogue plan (> 10 tokens) into 5-token per-tick batches so sendPlan can abort
// remaining batches if combat or an early modal close ends the dialogue (e.g. Monkey Madness Waydar/Lumdo on Crash Island).
export function splitPlanBatches(plan: readonly PlanToken[], cap = 5, minPaced = 11): PlanToken[][] | null {
    if (plan.length < minPaced || plan.includes('F')) return null;
    const batches: PlanToken[][] = [];
    for (let i = 0; i < plan.length; i += cap) batches.push(plan.slice(i, i + cap));
    return batches;
}

// Count leading consecutive continue ('R') tokens in a TALK_PLANS / plan tail before any choice modal or fence.
export function safeContinueRunLength(plan: readonly PlanToken[] | undefined): number {
    if (!plan?.length) return 0;
    let count = 0;
    for (const token of plan) {
        if (token !== 'R') break;
        count++;
    }
    return count;
}
// Advance a remaining plan tail past a single clicked token ('R' or choice componentId), consuming leading 'F' fences.
export function advancePlanTail(tail: readonly PlanToken[] | undefined, token: PlanToken): PlanToken[] | undefined {
    if (!tail?.length) return undefined;
    let idx = 0;
    while (idx < tail.length && tail[idx] === 'F') idx++;
    if (idx >= tail.length) return undefined;
    const expected = tail[idx];
    if (token === 'R') return expected === 'R' ? tail.slice(idx + 1) : undefined;
    return typeof expected === 'number' && expected === token ? tail.slice(idx + 1) : undefined;
}
// Safe Q_BURST state machine: bursts only continue-only chat modals bounded by safeContinueRun / maxBatch,
// latches client.resumedPauseButton, and falls back to single-step when a burst stalls or hits an unverified run.
export function createDialogueBurster(deps: DialogueBurstDeps) {
    const maxBatch = deps.maxBatch ?? 5;
    const settleTicks = deps.settleTicks ?? BURST_SETTLE_TICKS;
    let singleStep = false;
    let pending: { tick: number; seq: number; modalId: number } | null = null;
    const begin = (allowBurst = true): void => {
        singleStep = !allowBurst;
        pending = null;
    };
    const settle = (): { fallback: boolean; reason?: 'unchanged' | 'settlement' } => {
        if (!pending) return { fallback: false };
        const c = deps.client();
        const live = liveDialoguePage(c);
        const seq = deps.textSeq();
        const t = deps.tick();
        if (!live || !live.isOpen || seq > pending.seq || c!.chatModalId !== pending.modalId) {
            pending = null;
            return { fallback: false };
        }
        if (!live.isWaiting && t > pending.tick) {
            pending = null;
            singleStep = true;
            return { fallback: true, reason: 'unchanged' };
        }
        if (live.isWaiting && t - pending.tick >= settleTicks) {
            if (c) c.resumedPauseButton = false;
            pending = null;
            singleStep = true;
            return { fallback: true, reason: 'settlement' };
        }
        return { fallback: false };
    };
    const onRefused = (): void => {
        pending = null;
        singleStep = true;
    };
    const tryBurst = (dialog: DialoguePage | undefined, option: DialogueOption | undefined, choice: boolean): boolean => {
        if (!deps.enabled || singleStep || option || choice) return false;
        if (!dialog?.isOpen || dialog.isWaiting || !isContinueOnlyOptions(dialog.options ?? [])) return false;
        const c = deps.client();
        if (!c || typeof c.chatModalId !== 'number' || c.chatModalId === -1 || c.dialogInputOpen) return false;
        if (deps.continueRoots && !deps.continueRoots.has(c.chatModalId)) return false;
        const live = liveDialoguePage(c);
        if (!live?.isOpen || live.isWaiting || !isContinueOnlyOptions(live.options, true)) return false;
        const allowedRun = deps.safeContinueRun
            ? Math.max(0, Math.floor(deps.safeContinueRun()))
            : (deps.maxBatch !== undefined ? maxBatch : 1);
        const batch = Math.min(maxBatch, allowedRun);
        if (batch <= 0) return false;
        const seq = deps.textSeq();
        const t = deps.tick();
        const modalId = c.chatModalId;
        for (let k = 0; k < batch; k++) {
            c.writeOpcode(RESUME);
            c.out.p2(modalId);
        }
        c.flush?.();
        c.resumedPauseButton = true;
        pending = { tick: t, seq, modalId };
        deps.onBurst?.(seq, t, batch);
        return true;
    };
    return { begin, settle, onRefused, tryBurst, isSingleStep: () => singleStep };
}
export type ConverseIO = {
    tick(): number;
    stopped(): boolean;
    guard(): Promise<void>;
    dialog(): any;
    live(): DialoguePage | undefined;
    click(option?: { text: string }): Promise<{ success: boolean; message?: string }>;
    wait(): Promise<void>;
    fail(why: string): Promise<never>;
    log(line: string): void;
    // True while a sent plan or burst drains: the SDK can show a page that the batch already answered.
    planGrace(): boolean;
    // True when it answered the page itself (Q_BURST continues).
    burst?(option: DialogueOption | undefined, choice: boolean, dialog?: DialoguePage): boolean;
    settleBurst?(): void;
    burstRefused?(): void;
    clicked?(dialog: any, option: DialogueOption | undefined, choice: boolean): void;
    // True on the state of a continue click on a script's last page: the page reads closed (TALK_EARLY, last-page.ts).
    closedEarly?(): boolean;
};
/**
 * Whether a walk without a route may go on toward `to`. Underground tiles lie 6400 north of the surface, so a plain walk
 * from the surface toward one goes north into the Wilderness.
 */
export const plainWalkAllowed = (from: { z: number }, to: { z: number }): boolean => (from.z < 6400) === (to.z < 6400);

// One dialog page per tick: the first option matching a pattern, else "continue". Stops when ok() holds.
export async function converseDialogue(
    io: ConverseIO,
    pats: RegExp[],
    ok: () => boolean,
    maxTicks: number,
    options?: { allowBurst?: boolean },
): Promise<boolean> {
    const deadline = io.tick() + maxTicks;
    const allowBurst = options?.allowBurst ?? true;
    let transitions = 0;
    while (io.tick() < deadline && !io.stopped()) {
        await io.guard();
        io.settleBurst?.();
        if (ok()) return true;
        const d: any = io.dialog();
        if (d?.isOpen && !d.isWaiting) {
            const opts: DialogueOption[] = d.options ?? [];
            const opt = opts.find(o => pats.some(re => re.test(o.text)));
            const choice = opts.some(o => !CONTINUE_TEXT.test(o.text) || o.buttonType === BUTTON_OK);
            if (choice && !opt) io.log(`WARN no option match: ${opts.map(o => o.text).join(' | ')}`);
            const beforeClick = io.tick();
            if (allowBurst && io.burst?.(opt, choice, d)) { await io.wait(); continue; }
            if (io.planGrace()) {
                const live = io.live();
                if (live && (!live.isOpen || live.isWaiting)) { await io.wait(); continue; }
            }
            const reply = await io.click(opt);
            if (!reply.success) {
                if (io.planGrace()) { await io.wait(); continue; }
                io.burstRefused?.();
                const live = io.live();
                const moved = dialogueTransition({ isOpen: true, isWaiting: false, options: opts }, live);
                const what = opt ? `option "${opt.text}"` : 'continue';
                if (moved && transitions < MAX_DIALOGUE_TRANSITIONS) {
                    transitions++;
                    io.log(`NOTE dialogue ${what} refused (${reply.message ?? ''}): live page ${moved}, wait ${transitions}/${MAX_DIALOGUE_TRANSITIONS}`);
                    await io.wait(); continue;
                }
                const flags = live ? `open=${live.isOpen} waiting=${live.isWaiting}${moved ? ` ${moved} after ${transitions} waits` : ' same page'}` : 'unobserved';
                await io.fail(`dialogue click refused: ${reply.message} (${what}; options ${JSON.stringify(opts.map(o => o.text))}; live ${flags})`);
            }
            io.clicked?.(d, opt, choice);
            if (io.closedEarly?.() && ok()) return true;
            if (io.tick() !== beforeClick) continue;
        }
        await io.wait();
    }
    return ok();
}
// Root interface ids of every interface interface_chat/scripts/chat.rs2 sets text on, from content/pack/interface.pack.
const CONTINUE_CHAT_NAMES = /^(chat[1-4]|npcchat[1-4]|message[1-5]|objbox[1-4](?:_special)?|doubleobjbox|inter_213)$/;
const CHAT_NAMES = /^(chat[1-4]|npcchat[1-4]|message[1-5]|multi[2-5](?:dupe)?|multiobj[2-4]|multiobj3_close|objbox[1-4](?:_special)?|doubleobjbox|inter_213|skill_multi[2-5])$/;
let cachedChatRootSets: { chatRoots: Set<number>; continueRoots: Set<number>; choiceRoots: Set<number> } | null = null;
function loadChatRootSets(): { chatRoots: Set<number>; continueRoots: Set<number>; choiceRoots: Set<number> } {
    if (cachedChatRootSets) return cachedChatRootSets;
    const rows = readFileSync(join(import.meta.dir, '..', '..', 'vendor', 'rs-sdk', 'server', 'content', 'pack', 'interface.pack'), 'utf8')
        .split(/\r?\n/).map(l => l.split('=')).filter((parts): parts is [string, string] => parts.length >= 2 && !!parts[1]?.trim());
    const chatRoots = new Set(rows.filter(([, n]) => CHAT_NAMES.test(n.trim())).map(([id]) => Number(id)));
    const continueRoots = new Set(rows.filter(([, n]) => CONTINUE_CHAT_NAMES.test(n.trim())).map(([id]) => Number(id)));
    const choiceRoots = new Set([...chatRoots].filter(id => !continueRoots.has(id)));
    cachedChatRootSets = { chatRoots, continueRoots, choiceRoots };
    return cachedChatRootSets;
}
function lazyReadonlySet(loader: () => Set<number>): ReadonlySet<number> {
    return new Proxy(new Set<number>(), {
        get(_target, prop) {
            const real = loader();
            const val = Reflect.get(real, prop, real);
            return typeof val === 'function' ? val.bind(real) : val;
        },
        has(_target, prop) {
            return Reflect.has(loader(), prop);
        },
    });
}
const CHAT_ROOTS = lazyReadonlySet(() => loadChatRootSets().chatRoots);
export const CONTINUE_ROOTS = lazyReadonlySet(() => loadChatRootSets().continueRoots);
export const CHOICE_ROOTS = lazyReadonlySet(() => loadChatRootSets().choiceRoots);
const RESUME = ClientProt.RESUME_PAUSEBUTTON;
// Magic level per spell: skill_magic/scripts/magic.rs2 refuses a cast while stat(magic) < levelrequired.
export const parseSpellLevels = (dbrow: string): Map<string, number> => {
    const levels = new Map<string, number>();
    for (const row of dbrow.split(/^\[/m)) {
        const spell = /^data=spell,\^(\w+)/m.exec(row)?.[1], level = /^data=levelrequired,(\d+)/m.exec(row)?.[1];
        if (spell && level) levels.set(spell, Number(level));
    }
    return levels;
};
let cachedSpellLevels: Map<string, number> | null = null;
function getSpellLevels(): ReadonlyMap<string, number> {
    if (!cachedSpellLevels) {
        cachedSpellLevels = parseSpellLevels(
            readFileSync(join(import.meta.dir, '..', '..', 'vendor', 'rs-sdk', 'server', 'content', 'scripts', 'skill_magic', 'configs', 'magic_spells.dbrow'), 'utf8'),
        );
    }
    return cachedSpellLevels;
}
// Why a teleport component cannot be cast (the caller walks instead), or undefined when it can. Every teleport here costs one law rune.
export const teleportRefusal = (comp: string, magic: number, laws: number, levels?: ReadonlyMap<string, number>): string | undefined => {
    const map = levels ?? getSpellLevels();
    const need = map.get(comp.replace(/^magic:/, ''));
    if (need === undefined) return `no pinned level for ${comp}`;
    if (magic < need) return `Magic ${magic} < ${need}`;
    if (laws < 1) return 'no law rune';
    return undefined;
};
// The teleports a retreat casts, in order: the first that the pack, a worn staff and the Magic level allow. A spell that
// a quest locks (Ardougne before Plague City) gives a message and no jump, and the retreat goes on to its walk.
export const RETREAT_TELEPORTS: readonly string[] = ['magic:varrock_teleport', 'magic:lumbridge_teleport', 'magic:falador_teleport', 'magic:camelot_teleport', 'magic:ardougne_teleport'];
export const retreatTeleport = (comps: readonly string[], canCast: (comp: string) => boolean): string | undefined => comps.find(canCast);
// A quest's retreat teleports: its own exit spell first, none while it holds an item that a teleport destroys.
export const retreatTeleportsFor = (first: string | undefined, blocked: boolean): readonly string[] =>
    blocked ? [] : first ? [first, ...RETREAT_TELEPORTS.filter(c => c !== first)] : RETREAT_TELEPORTS;
// The walk tiles of a retreat: straight away from the foe first, then the seven other directions, each at RETREAT_TILES,
// half of it and 8 tiles. The client refuses a tile with no path ("Failed to walk"), so the retreat sends the next one.
// With no foe seen, the first direction is east, or south inside the Wilderness: the Wilderness level falls to the south
// (danger.ts wildernessLevel), and an east walk keeps the same level and the same attackers.
export const retreatTiles = (at: { x: number; z: number }, foe: { x: number; z: number } | undefined, far = 30): { x: number; z: number }[] => {
    const wild = !foe && wildernessLevel(at.x, at.z) > 0;
    let dx = foe ? Math.sign(at.x - foe.x) : wild ? 0 : 1, dz = foe ? Math.sign(at.z - foe.z) : wild ? -1 : 0;
    if (!dx && !dz) dx = 1;
    const ring: [number, number][] = [[1, 0], [1, 1], [0, 1], [-1, 1], [-1, 0], [-1, -1], [0, -1], [1, -1]];
    const start = ring.findIndex(([x, z]) => x === dx && z === dz);
    const order = [0, 1, 7, 2, 6, 3, 5, 4].map(k => ring[(start + k) % 8]!);
    const out: { x: number; z: number }[] = [];
    for (const d of [far, Math.ceil(far / 2), 8]) for (const [x, z] of order) out.push({ x: at.x + x * d, z: at.z + z * d });
    return out;
};
// The fail message of a retreat: a death names the death and the hitpoints the retreat started at, never the
// hitpoints after the respawn.
export const retreatFailure = (label: string, died: boolean, hpAtStart: number, maxHp: number, how: string): string =>
    died ? `died during ${label} (retreat from hp ${hpAtStart} of ${maxHp}, ${how})` : `retreat during ${label}: hp ${hpAtStart} of ${maxHp}, no food, ${how}`;
// Why a fight the quest script starts must not start: under half the base hitpoints with no food to eat. The retreat
// then has hitpoints left for a teleport cast or a walk.
export const fightRefusal = (hp: number, maxHp: number, food: boolean): string | undefined =>
    !food && hp < Math.ceil(maxHp / 2) ? `hp ${hp} of ${maxHp}, no food` : undefined;
export { fireCast, fireSpell } from '../../packages/workers/src/quest/fire-spells';
export let bursts = 0;
// A planned conversation token: 'R' continue, 'F' fence to the next tick, or a choice component id.
export type PlanToken = 'R' | 'F' | number;
// Choice components of the multi-option dialogs: CHOICE[4][0] is option 1 of a four-option page.
export const CHOICE: Readonly<Record<2 | 3 | 4 | 5, readonly number[]>> = { 2: [2461, 2462], 3: [2471, 2472, 2473], 4: [2482, 2483, 2484, 2485], 5: [2494, 2495, 2496, 2497, 2498] };
// Recorded plans: talk-plans.json holds, for a quest script and a talk label, the clicks that talk took in a passing
// run. `talk` sends them as its plan the first time the label runs. TALK_PLANS=off ignores the file. TALK_RECORD=<dir>
// writes the clicks of this run to <dir>/<quest>.json; `bun scripts/measure/talk-plans.ts` moves them into the file.
// The quest script in use: the sweep runs a quest script inside its own process and names it in QUEST_SCRIPT_ID.
const questId = (): string => (globalThis as { QUEST_SCRIPT_ID?: string }).QUEST_SCRIPT_ID ?? basename(process.argv[1] ?? '', '.ts');
const PLAN_FILE = join(import.meta.dir, 'talk-plans.json');
let cachedTalkPlans: Record<string, Record<string, PlanToken[]>> | null = null;
function getTalkPlans(): Record<string, Record<string, PlanToken[]>> {
    if (!cachedTalkPlans) {
        cachedTalkPlans = process.env.TALK_PLANS !== 'off' && existsSync(PLAN_FILE)
            ? JSON.parse(readFileSync(PLAN_FILE, 'utf8'))
            : {};
    }
    return cachedTalkPlans!;
}
const TALK_RECORD = process.env.TALK_RECORD;
const recordedPlans: Record<string, PlanToken[]> = {};
if (TALK_RECORD) process.on('exit', () => { try { mkdirSync(TALK_RECORD, { recursive: true }); writeFileSync(join(TALK_RECORD, `${questId()}.json`), JSON.stringify(recordedPlans)); } catch { /* a record is optional */ } });
export let recorded = 0;
// Q_BURST=1: blind dialogue bursts (research/quest-plan.md "Dialogue burst"); off by default. A quest that passes with
// bursts turns them on with openQuest({burst: true}); Q_BURST=0 turns them off for that quest too.
const BURST = process.env.Q_BURST === '1';
// talk returns a tick before a talk plan's last batch reaches the server, once the quest state already holds. The
// caller's next command then goes out behind that batch. The engine reads five user events a tick and carries the rest
// in order, so it reads the last continue and the next command in the same tick: on route chain 50268828597 the player
// moved on the state that showed the dialog closed in 15 of 15 such walks. TALK_EARLY=0 turns it off.
const TALK_EARLY = process.env.TALK_EARLY !== '0';
export let talkEarly = 0;
// True on the state before a plan's last batch reaches the server: a plan sent on state `sentAt` with `drain` batches
// reaches it in ticks sentAt + 1 to sentAt + drain.
export const planLastBatchNext = (tick: number, sentAt: number, drain: number): boolean => drain > 1 && tick === sentAt + drain - 1;
// A kill for a drop needs no more ticks once the target shows 0 hitpoints: its drop lands when it vanishes, about 3 ticks
// later, and the next attack can go first. It also ends when the target has left view, or when the player is out of
// combat 2 ticks after the attack went out: the attack did not land. Route chain 50284592498 seed 8 waited 2 ticks a
// kill for the body to vanish, and 10 ticks for an attack that did not land, at the Lumbridge chickens (Tourist Trap).
export const killSettled = (st: any, index: number, sentAt: number, tick: number): boolean => {
    const n = (st?.nearbyNpcs ?? []).find((m: any) => m?.index === index);
    if (!n || n.hp === 0) return true;
    return tick >= sentAt + 2 && st?.player?.combat?.inCombat === false;
};
let burstNote = false;
const noteBursts = (): void => { if (!burstNote) { burstNote = true; process.on('exit', () => console.log(`NOTE bursts=${bursts} recorded=${recorded} Q_BURST=1`)); } };
if (BURST) noteBursts();

export interface Loc { id: number; x: number; z: number }
export const LUMBRIDGE = { x: 3222, z: 3218 };
// Ticks after a teleport click within which a landing by Lumbridge is the spell's, not a respawn.
export const TELEPORT_TICKS = 10;
export const SKILLS = ['Attack', 'Strength', 'Defence', 'Hitpoints', 'Ranged', 'Prayer', 'Magic', 'Cooking', 'Woodcutting', 'Fletching', 'Fishing', 'Firemaking', 'Crafting', 'Smithing', 'Mining', 'Herblore', 'Agility', 'Thieving', 'Runecraft', 'Slayer'];

// A fight for a drop the quest needs (Scorpion Catcher's Jailer and its jail key) uses the method the account can use
// now. The order is: the worn bow with fitting arrows in the ammo slot; the bow and fitting arrows from the pack, wielded
// first; the strongest strike spell whose runes the pack and a staff cover for one cast (magicKit), one cast every five
// ticks; then melee: the best melee weapon of the hand and the pack (wielded first), or the fists of an
// unarmed account, attacked on the bow's cadence. The fight chooses the method again each tick, so an empty quiver turns
// it to the strike spell or the blade. With the target in view and no usable method (a worn bow with no arrows, no strike
// runes and no melee weapon in the pack), the fight returns a refusal. The bows are GIANT_BOWS: the core BOWS list of attackNpc
// stops at oak, and the Attack option of a worn magic shortbow with no arrows gives only "There is no ammo left in your quiver."
export type DropFightItem = { id: number; count: number; slot?: number };
export type DropFightTarget = { index: number; id?: number };

// Call at each automatic attack opportunity. False requests a new click. The SDK can retain a facing
// target while we take damage, so retry after eight ticks without an outgoing hit (including a miss).
export function createQuestEngagement() {
    let index = -1, id: number | undefined, contact = -Infinity;
    return (npc: DropFightTarget, combat: Pick<PlayerCombatState, 'inCombat' | 'targetType' | 'targetIndex'> | undefined,
        events: Parameters<typeof arenaContactTick>[0], tick: number): boolean => {
        if (npc.index === index && npc.id === id && tick >= contact && combat?.inCombat &&
            combat.targetType === 'npc' && combat.targetIndex === npc.index && npc.index >= 0) {
            contact = arenaContactTick(events, index, contact, tick);
            if (tick - contact < 8) return true;
        }
        index = npc.index;
        id = npc.id;
        contact = tick;
        return false;
    };
}
export type DropFightGround = { x: number; z: number; id: number };
export type DropFightIO = {
    tick(): number; worn(): DropFightItem[]; pack(): DropFightItem[]; ranged(): number; magic(): number;
    /** The best of `owned` for melee that the account can wield (sweep-plan.ts fireMeleeWeapon, which this file does not load). */
    blade?(owned: readonly DropFightItem[]): number | undefined;
    target(): DropFightTarget | undefined; engaged(target: DropFightTarget): boolean;
    drop(): DropFightGround | undefined; held(): boolean;
    equip(item: DropFightItem): Promise<void>; attack(target: DropFightTarget): Promise<void>;
    cast(target: DropFightTarget, component: string): Promise<void>; pickup(g: DropFightGround): Promise<void>;
    wait(): Promise<void>;
};
export type DropFightKind = 'ranged' | 'magic' | 'melee';
export type DropFightMethod = { kind: 'ranged'; wield?: DropFightItem } | { kind: 'magic'; kit: MagicKit; wield?: DropFightItem } | { kind: 'melee'; wield?: DropFightItem };
export type DropFightResult = { ok: boolean; detail?: string; methods: DropFightKind[]; ticks: number };
export const DROP_FIGHT_REFUSAL = 'no usable ammunition or strike runes';
const WEAPON_SLOT = 3, AMMO_SLOT = 13;
// Melee weapons by object name (content pack/obj.pack), including wieldable tools. Certificates cannot be wielded.
// A staff hits in melee too, so a worn staff with no runes fights.
const MELEE_NAME = /(^|_)(scimitar|sword|longsword|2h_sword|dagger|mace|axe|pickaxe|battleaxe|warhammer|spear|halberd|claws|staff|battlestaff|silverlight|excalibur)(_|$|p)/;
const objName = (id: number): string => objPack().get(id) ?? '';
const isRangedWeapon = (id: number): boolean => bowLevel(id) !== undefined || wornWeaponStyle(id) === 'ranged';
const isMeleeWeapon = (id: number): boolean => !objName(id).startsWith('cert_') && !isRangedWeapon(id) && MELEE_NAME.test(objName(id));
const bowLevel = (id: number): number | undefined => GIANT_BOWS.find(t => (t.ids as readonly number[]).includes(id))?.level;
export function dropFightMethod(worn: readonly DropFightItem[], pack: readonly DropFightItem[], ranged: number, magic: number, best?: number): DropFightMethod | null {
    const weapon = worn.find(i => i.slot === WEAPON_SLOT);
    const ammo = worn.find(i => i.slot === AMMO_SLOT && i.count > 0);
    const wornLevel = weapon ? bowLevel(weapon.id) : undefined;
    const fits = (id: number, level: number) => GIANT_ARROWS.some(a => a.id === id && a.level <= Math.min(ranged, level));
    if (wornLevel !== undefined && wornLevel <= ranged) {
        if (ammo && fits(ammo.id, wornLevel)) return { kind: 'ranged' };
        const id = selectGiantArrows(pack, ranged, wornLevel);
        const stack = id === undefined ? undefined : pack.find(i => i.id === id && i.count > 0);
        if (stack) return { kind: 'ranged', wield: stack };
    } else {
        // A bow in the pack is wielded only when arrows it fires are worn or in the pack.
        for (const tier of GIANT_BOWS) {
            if (tier.level > ranged) continue;
            const bow = pack.find(i => (tier.ids as readonly number[]).includes(i.id));
            if (bow && ((ammo && fits(ammo.id, tier.level)) || selectGiantArrows(pack, ranged, tier.level) !== undefined)) return { kind: 'ranged', wield: bow };
        }
    }
    const kit = magicKit([...pack, ...worn].map(i => ({ id: i.id, count: i.count })), magic, 1);
    if (kit) {
        const staff = kit.staff !== undefined && !worn.some(i => i.id === kit.staff) ? pack.find(i => i.id === kit.staff) : undefined;
        return staff ? { kind: 'magic', kit, wield: staff } : { kind: 'magic', kit };
    }
    // Melee: the `best` weapon when the pack holds it, else a worn weapon that is not a bow, else a melee weapon from the
    // pack, else the fists of an unarmed account. The first melee weapon of the pack can be a pickaxe for a later quest: the
    // Jailer took 51 to 216 ticks with it (mean 136) and 51 to 63 with a scimitar. A worn bow with no ammunition cannot hit,
    // so only a pack weapon gives it melee.
    const better = weapon?.id === best ? undefined : pack.find(i => i.count > 0 && i.id === best);
    if (weapon && !isRangedWeapon(weapon.id) && !better) return { kind: 'melee' };
    const blade = better ?? pack.find(i => i.count > 0 && isMeleeWeapon(i.id));
    if (blade) return { kind: 'melee', wield: blade };
    return weapon ? null : { kind: 'melee' };
}
/**
 * A worn bow with an empty quiver, and the arrows of the pack that it fires. The server answers its attack only with
 * "There is no ammo left in your quiver.", so the account wields the arrows, or takes the bow off and hits with its hands
 * (extra:sweep-druidspirit-empty-bow).
 */
export function emptyBow(worn: readonly DropFightItem[], pack: readonly DropFightItem[], ranged: number): { bow: DropFightItem; arrows?: DropFightItem } | undefined {
    const bow = worn.find(i => i.slot === WEAPON_SLOT);
    const level = bow && bowLevel(bow.id);
    if (!bow || level === undefined || worn.some(i => i.slot === AMMO_SLOT && i.count > 0)) return undefined;
    const id = selectGiantArrows(pack, ranged, level);
    return { bow, arrows: id === undefined ? undefined : pack.find(i => i.id === id && i.count > 0) };
}
// The fight takes the drop from the ground every third tick. It ends when the drop is held, on a refusal or after `ticks`.
export async function fightForDrop(io: DropFightIO, ticks: number): Promise<DropFightResult> {
    const methods: DropFightKind[] = [];
    const t0 = io.tick();
    let lastCast = -Infinity;
    for (let t = 0; t < ticks && !io.held(); t++) {
        const g = io.drop(), n = io.target();
        if (g) { if (t % 3 === 0) await io.pickup(g); }
        else if (n) {
            const worn = io.worn(), pack = io.pack(), m = dropFightMethod(worn, pack, io.ranged(), io.magic(), io.blade?.([...worn, ...pack]));
            if (!m) return { ok: false, detail: DROP_FIGHT_REFUSAL, methods, ticks: io.tick() - t0 };
            if (methods[methods.length - 1] !== m.kind) methods.push(m.kind);
            if (m.wield) {
                await io.equip(m.wield);
                if (!io.worn().some(i => i.id === m.wield!.id && i.count > 0)) return { ok: false, detail: `equipment not observed: ${m.wield.id}`, methods, ticks: io.tick() - t0 };
            }
            else if (m.kind !== 'magic') { if (!io.engaged(n)) await io.attack(n); }
            else if (io.tick() - lastCast >= 5) { lastCast = io.tick(); await io.cast(n, m.kit.component); }
        }
        await io.wait();
    }
    const ok = io.held();
    return ok ? { ok, methods, ticks: io.tick() - t0 } : { ok, detail: `no drop in ${ticks} ticks`, methods, ticks: io.tick() - t0 };
}


function defaultFleetFriends(): ReadonlySet<string> {
    try {
        return new Set(loadOwners().keys());
    } catch {
        return new Set<string>();
    }
}

export function wildCanAttack(me: { x: number; z: number; combat: number }, them: { x: number; z: number; combatLevel: number }): boolean {
    const a = wildernessLevel(me.x, me.z);
    const b = wildernessLevel(them.x, them.z);
    return a > 0 && b > 0 && Math.abs(me.combat - them.combatLevel) <= Math.min(a, b);
}

export function chooseWildernessProtectIndex(style: CombatStyle | null, prayerLevel: number): number | undefined {
    const order: readonly CombatStyle[] = style
        ? [style, ...(['melee', 'magic', 'ranged'] as const).filter(s => s !== style)]
        : ['melee', 'magic', 'ranged'];
    for (const candidate of order) {
        if (prayerLevel >= PROTECT_LEVELS[candidate]) {
            return candidate === 'ranged' ? PROTECT.missiles : candidate === 'magic' ? PROTECT.magic : PROTECT.melee;
        }
    }
    return undefined;
}

export interface WildernessThreatWatchOptions {
    friends?: ReadonlySet<string>;
    range?: number;
    attackStyle?: (anim: number, spot: number) => CombatStyle | null;
}

/**
 * Why a quest walk leaves the Wilderness for these dangerous players, or null to walk on. The Wilderness is full of bots
 * that attack each player they can, most of them unarmed: a punch does little, so the walk goes on with the protect prayer
 * up. It leaves for two or more of them on multi-way ground (here or at a player; the Chaos Temple at 3239,3608 and the
 * walk to it from Varrock are multi-way), a weapon or an appearance the client did not read, a spell or ranged attack,
 * and for half hitpoints or less while a player attacks.
 */
export function wildyRetreatReason(threats: readonly ThreatClass[], me: { hp: number; maxHp: number; multi: boolean }, wornKnown: (name: string) => boolean): string | null {
    if (threats.length === 0) return null;
    // On multi-way ground each of them can hit at once: one unarmed player is a punch, two or more are a pile.
    if (threats.length >= 2 && (me.multi || threats.some(t => t.record.multi))) return `${threats.length} players on multi-way ground`;
    for (const t of threats) {
        const r = t.record;
        if (!wornKnown(r.name)) return `${r.name} worn items unread`;
        if (r.worn.weapon !== undefined) return `${r.name} armed ${r.worn.weapon}`;
        if (r.lastAttack && r.lastAttack.style !== 'melee') return `${r.name} attacks with ${r.lastAttack.style}`;
    }
    if (threats.some(t => t.record.targeting !== null) && me.hp * 2 <= me.maxHp) return `hp ${me.hp} of ${me.maxHp} under attack`;
    return null;
}

/** Tracks non-fleet Wilderness players via ThreatBook/classifyThreat and returns active dangerous threats. */
export function createWildernessThreatWatch(s: Session, opts: WildernessThreatWatchOptions = {}) {
    const friends = opts.friends ?? defaultFleetFriends();
    const book = new ThreatBook({
        friends,
        weaponStyle: id => wornWeaponStyle(id),
        attackStyle: opts.attackStyle ?? (() => null),
        multiAt: (x, z) => isMulti(0, x, z),
        wildAt: (x, z) => wildernessLevel(x, z),
    });

    // Names whose worn items the client read on the last look: an unread appearance may hide a weapon.
    const wornSeen = new Set<string>();
    const check = (): ThreatClass[] => {
        const st = s.sdk.getState();
        const p = st?.player;
        if (!p || p.isDead || wildernessLevel(p.worldX, p.worldZ) <= 0) return [];
        const opps = readOpponents(s.client);
        const oppByIndex = new Map(opps.map(o => [o.index, o]));
        const selfSlot = (s.client as { selfSlot?: number } | undefined)?.selfSlot ?? (p as { index?: number }).index;
        const member: Member = {
            name: s.name,
            x: p.worldX,
            z: p.worldZ,
            combat: p.combatLevel ?? 3,
            prayer: st?.prayers?.prayerPoints ?? 0,
            prayerLevel: s.sdk.getSkill('Prayer')?.level ?? 1,
            hp: p.hp,
        };
        const sightings: Sighting[] = [];
        for (const q of st?.nearbyPlayers ?? []) {
            if (!q?.name || q.name.toLowerCase() === s.name.toLowerCase()) continue;
            const opp = oppByIndex.get(q.index);
            if (opp) wornSeen.add(q.name.toLowerCase()); else wornSeen.delete(q.name.toLowerCase());
            const targeting = q.combatTargetType === 'player' && selfSlot !== undefined && q.combatTargetIndex === selfSlot ? s.name : null;
            sightings.push({
                name: q.name,
                combat: q.combatLevel ?? opp?.combatLevel ?? 3,
                x: q.x ?? q.worldX,
                z: q.z ?? q.worldZ,
                inView: true,
                worn: opp ? { weapon: opp.worn.rhand, torso: opp.worn.torso, legs: opp.worn.legs, back: opp.worn.back, hat: opp.worn.hat } : undefined,
                protect: opp?.protect,
                skulled: opp?.skulled,
                targeting,
            });
        }
        const records = book.observe(s.tick(), [member], sightings);
        return records
            .map(r => classifyThreat(r, [member], { canAttack: wildCanAttack, range: opts.range }))
            .filter(c => c.dangerous)
            .sort((a, b) => Number(b.record.targeting !== null) - Number(a.record.targeting !== null) || a.record.nearest.dist - b.record.nearest.dist);
    };

    return {
        wornKnown: (name: string) => wornSeen.has(name.toLowerCase()),
        inWilderness: () => {
            const p = s.sdk.getState()?.player;
            return !!p && wildernessLevel(p.worldX, p.worldZ) > 0;
        },
        check,
    };
}

// lumbridgeOk: the script teleports to Lumbridge, so a jump there is not a death (respawn and life id still count).
// name: the account (default process.argv[2]). others: more sessions of a two-account quest (quest-arrav.ts); fail()
// and end() log them out too. ownsSession: the caller opened `session` for this run, so fail() ends it as end() does
// instead of throwing.
// Suppresses raw interactNpc Attack / spellOnNpc sends against dying NPCs in npc_delay(2) across all quest scripts
// (including scripts calling q.s.direct directly), while preserving Talk-to/Pickpocket/Pluck/Fish/Prod and Koschei.
export function isDyingNpcAttackAction(
    action: { type?: string; npcIndex?: unknown; optionIndex?: unknown } | null | undefined,
    state: any,
): boolean {
    if (!action || (action.type !== 'interactNpc' && action.type !== 'spellOnNpc') || typeof action.npcIndex !== 'number') return false;
    const live = (state?.nearbyNpcs ?? []).find((m: any) => m.index === action.npcIndex);
    if (!live || !npcDead(live, state)) return false;
    return action.type === 'spellOnNpc' || isAttackOption(live, action.optionIndex);
}
const isAttackOption = (npc: any, optionIndex: unknown): boolean => {
    const opt = (npc?.optionsWithIndex as readonly { text?: string; opIndex?: number }[] | undefined)?.find((o) => o.opIndex === optionIndex);
    return opt ? /^attack$/i.test(opt.text ?? '') : optionIndex === 2;
};

export async function openQuest(opts: { session?: Session; ownsSession?: boolean; inputLocked?: QuestInputLock; stop?:()=>boolean|string; cap?: number; eatAt?: number | ((maxHp: number) => number); largestMeal?: () => boolean; food?: number[]; strictFood?: boolean; reservedFood?: Readonly<Record<number,number>>|(()=>Readonly<Record<number,number>>); trace?: boolean; lumbridgeOk?: boolean; retreatTeleports?: () => readonly string[]; name?: string; others?: () => Session[]; resend?: boolean; burst?: boolean; keepAlive?: boolean; preserveAutoRetaliate?: boolean; lowHpPlanned?: boolean; wildernessThreat?: boolean; threatFriends?: ReadonlySet<string>; escapeThreat?: (threat: ThreatClass, s: Session) => Promise<{ handled: boolean; how: string } | void> } = {}) {
    const CAP = opts.cap ?? 3000;
    const BURST = process.env.Q_BURST !== '0' && (opts.burst ?? process.env.Q_BURST === '1');
    if (BURST) noteBursts();
    const EAT_AT = opts.eatAt ?? defaultEatAt;
    // feedTo lifts the line of the eater for the length of its wait.
    let feedLine = 0;
    // Preferred food IDs come first; remaining edible foods act as fallback unless strictFood is set or food is empty.
    // quest-sweep marks the preset's edible ingredients on the session (questReserved), and reservedFood adds script reserves.
    const FOOD = resolveQuestFood(opts.food, opts.strictFood);
    const TRACE = opts.trace ?? process.env.Q_TRACE === '1';
    // quest-sweep.ts stages items and travel in its own login, then hands that session over here.
    const handoff = globalThis as { QUEST_SESSION?: Session; QUEST_SESSION_TAKEN?: () => void };
    const offered = handoff.QUEST_SESSION;
    const matching = offered && (!opts.name || offered.name.toLowerCase() === opts.name.toLowerCase());
    // The last-page table reads the content scripts (about 0.8 s): before the login, not on the first click.
    if (TALK_EARLY) warmLastPages();
    const s: Session = opts.session ?? (matching ? offered : undefined) ?? await openBot(opts.name ?? process.argv[2]!);
    // A quest session has no eat guard (packages/core/src/eat-guard.ts): a fish can be a quest item here. Only the
    // quest sustain below eats, with the reserve rules of the quest. The hold has no release.
    holdSessionEater(s.sdk);
    // A gated Iron Man session outside the stage runner (a partner pre-stage) takes no pile without the loot guard: the
    // mmtha0205 plan-19 pre-stage killed Jonny the Beard three times and never saw his intelligence report.
    // The loss gate lets no shop buy out without the shop guard.
    if (guardGatedSession(s)) {
        if (hasIronmanLossGate(s.client)) attachIronmanShopGuard(s, { account: s.name });
        console.log(`OWN_KILL_LOOT_GUARD ${JSON.stringify({ account: s.name, attached: 'openQuest' })}`);
    }
    // quest-sweep's handoff waits for this before another bot in the same process may hand over its session.
    if (s === offered) handoff.QUEST_SESSION_TAKEN?.();
    const ready = () => {
        const state = s.sdk.getState();
        const p = state?.player;
        return s.tick() > 0 && !!p && p.worldX > 0 && p.worldZ > 0 && Array.isArray(state?.inventory) && (s.sdk.getSkill('Hitpoints')?.baseLevel ?? 0) > 0;
    };
    if (!ready()) {
        const enterTick = s.tick();
        await waitUntil(s, () => s.tick() > enterTick && ready(), { timeoutTicks: 3 });
    }
    const st = (): any => s.sdk.getState();
    const pos = (): any => st()?.player;
    const checkEngagement = createQuestEngagement();
    const engaged = (n: DropFightTarget) => {
        const state = s.sdk.getState();
        return checkEngagement(n, state?.player?.combat, state?.combatEvents ?? [], s.tick()) && !bowEmpty() && !dialogOpen();
    };
    const bowEmpty = (): boolean => !!emptyBow(s.sdk.getEquipment?.() ?? [], [], 1);
    // The account has this NPC as its target, with a weapon that can hit it. A foe that hits back keeps the target of an
    // empty bow in the client (StateCollector.ts), but the server sends no shot: the script must click again. An open chat
    // is the same: the server swings only while no chat is open (Player.ts canAccess), and the next attack click closes it.
    const fighting = (n: { index: number }): boolean => {
        const c = s.sdk.getState()?.player?.combat;
        return !!c?.inCombat && c.targetIndex === n.index && !bowEmpty() && !dialogOpen();
    };
    const inv = (): any[] => st()?.inventory ?? [];
    const hp = (): number => s.sdk.getSkill('Hitpoints')?.level ?? 0;
    const xp = (k: string): number => s.sdk.getSkillXp(k) ?? 0;
    const cnt = (id: number): number => countById(inv(), id);
    const has = (id: number): boolean => cnt(id) > 0;
    const slot = (id: number): number | undefined => inv().find(i => i.id === id)?.slot;
    const cheb = (x: number, z: number): number => { const p = pos(); return p ? Math.max(Math.abs(p.worldX - x), Math.abs(p.worldZ - z)) : 999; };
    const near = (x: number, z: number, r: number): boolean => cheb(x, z) <= r;
    // A teleport helps only when its landing is nearer to the target than the account. A resumed account can stand past the
    // landing: it then walks on and keeps the law rune. 12 tiles are the ticks of the cast.
    const nearer = (landing: { x: number; z: number }, dest: { x: number; z: number }): boolean =>
        Math.max(Math.abs(landing.x - dest.x), Math.abs(landing.z - dest.z)) + 12 < cheb(dest.x, dest.z);
    const lvl = (): number => pos()?.level ?? -1;
    // Q_BURST and talk plans: a page whose text arrived after the last answer still waits for one, even before the SDK state
    // shows it open (the recorder reads packets, the SDK state lags a tick). When the client exposes chatModalId, a closed
    // modal (-1) clears the pending guard immediately so IF_CLOSE ends never stall dialogOpen() for five ticks.
    const lite: any = (s as any).client;
    let textSeq = 0, answeredSeq = 0, textAt = -1;
    let planSentAt = -100;
    const pagePending = (): boolean => {
        if (!BURST && s.tick() - planSentAt > 8) return false;
        if (textSeq <= answeredSeq || s.tick() - textAt > 5) return false;
        if (lite && typeof lite.chatModalId === 'number') return lite.chatModalId !== -1;
        return true;
    };
    // The state of a continue click on a script's last page (TALK_EARLY): the page reads closed on it.
    let closedAt = -1;
    // The box "Congratulations, you just advanced a magic level." belongs to no script, and the next command closes it on
    // the server. Inside a step it counts as closed: a step that waits for an NPC's page would end on the box of the
    // teleport before it, with nothing sent (the Rising Sun barmaid after the Falador Teleport, bench case
    // extra:sweep-scorpion-level-up-box).
    let steps = 0;
    const levelUpBox = (): boolean => levelUpDialog({ dialog: { isOpen: true }, recentDialogs: st()?.recentDialogs }, -Infinity, lite);
    const dialogOpen = (): boolean => {
        if (closedAt === s.tick()) return false;
        if (lite && typeof lite.chatModalId === 'number' && lite.chatModalId === -1 && !lite.dialogInputOpen) return false;
        if (steps > 0 && levelUpBox()) return false;
        // The session answers the box of a kitten by itself (attachKittenBox): no step ends on it, and no loop clicks it away.
        if (kittenBoxOpen(st()?.dialog)) return false;
        return !!s.sdk.getDialog()?.isOpen || pagePending();
    };
    const delayedModals = delayedModalTable();
    const delayedModalOpen = (): boolean => {
        const id = typeof lite?.mainModalId === 'number' ? lite.mainModalId : st()?.modalInterface;
        return typeof id === 'number' && id >= 0 && delayedModals.has(id);
    };
    // A mid-dialogue `if_close; mes(...); p_delay(n); ~chatnpc(...)` pause (e.g. Timfraku in tbwt_timfraku.rs2:95-98)
    // closes the chatbox for n+1 ticks before resuming; keep converse() waiting instead of re-clicking the NPC.
    const talkDelayActive = (): boolean => {
        if (delayedModalOpen()) return true;
        const now = s.tick();
        for (const m of st()?.gameMessages ?? []) {
            if (!m?.text || typeof m.tick !== 'number') continue;
            const d = messageHoldDelay(m.text);
            if (d !== undefined && d > 0 && now <= m.tick + d) return true;
        }
        return false;
    };
    // Dialog text seen so far: getDialog().text is often empty and recentDialogs keeps few pages, so every tick's page
    // text (text plus allComponents[].text) is kept here (last 400 pages).
    const pages: string[] = [];
    let lastPage = '';
    // A burst or talk plan skips pages, so the tick read above never sees them. Every IF_SETTEXT passes through
    // ifMutable and then sets .text (lite/protocol/incoming.ts IF_SETTEXT), so a text setter on each component it
    // returns records every page text the client receives, rendered or not. Only the chat interfaces count (CHAT_ROOTS):
    // other interfaces' text (side panels) once matched a step check that the dialogue had not reached. The server sets
    // a page's text before IF_OPENCHAT (chat.rs2 chatnpc_page), so chatModalId cannot tell them apart.
    let restoreBurstHooks: (() => void) | undefined;
    if (lite && typeof lite.ifMutable === 'function') {
        const before = lite.ifMutable;
        // Any dialogue answer, also a script's own sendClickDialog (quest-tree.ts ballista), answers the pages so far.
        const click = s.sdk.sendClickDialog;
        const clickByText = s.sdk.clickDialogByText;
        (s.sdk as any).sendClickDialog = async (option?: number) => { const seq = textSeq; const r: any = await click.call(s.sdk, option); if (r?.success) answeredSeq = Math.max(answeredSeq, seq); return r; };
        (s.sdk as any).clickDialogByText = async (pattern: string | RegExp) => { const seq = textSeq; const r: any = await clickByText.call(s.sdk, pattern); if (r?.success) answeredSeq = Math.max(answeredSeq, seq); return r; };
        const recordBurstLine = createBurstPageRecorder(CHAT_ROOTS, joined => { pages.push(joined); if (pages.length > 400) pages.shift(); if (BURST) recorded++; textSeq++; textAt = s.tick(); });
        lite.__burstPageSink = recordBurstLine;
        lite.ifMutable = function (id: number) {
            const com: any = before.call(this, id);
            if (com && !com.__pageText) {
                let v = com.text;
                Object.defineProperty(com, 'text', { configurable: true, enumerable: true, get: () => v, set: (x: any) => { v = x; lite.__burstPageSink?.(id, com.layerId, x); } });
                com.__pageText = true;
            }
            return com;
        };
        restoreBurstHooks = () => {
            if (lite.__burstPageSink === recordBurstLine) lite.__burstPageSink = undefined;
            lite.ifMutable = before;
            (s.sdk as any).sendClickDialog = click;
            (s.sdk as any).clickDialogByText = clickByText;
        };
    }
    const pageText = (): string => {
        const d: any = s.sdk.getDialog();
        if (!d?.isOpen) return '';
        return [d.text ?? '', ...(d.allComponents ?? []).map((c: any) => c.text ?? '')].filter(Boolean).join(' ');
    };
    const dlgSig = (): string => {
        const d: any = s.sdk.getDialog();
        if (!d?.isOpen) return '';
        const text = [d.text ?? '', ...(d.allComponents ?? []).map((c: any) => c.text ?? '')].filter(Boolean).join(' ');
        const opts = (d.options ?? []).map((o: any) => `${o.componentId ?? ''}:${o.text ?? ''}`).join(',');
        return `${d.pageId ?? ''}|${lite?.chatModalId ?? ''}|${text}|${opts}`;
    };
    const sawText = (re: RegExp): boolean => {
        const now = pageText();
        if (now && re.test(now)) return true;
        if (pages.some(p => re.test(p))) return true;
        return (st()?.recentDialogs ?? []).some((e: any) => re.test((e.text ?? []).join(' ')));
    };
    // Counts every game message seen, past the client's 50-message window; the tick hook reads it each tick.
    const tally = messageTally(() => st()?.gameMessages);
    // A quest that the journal shows as complete counts as its end message when the server sends none.
    const questEnd = questEndTally(() => questFlags(lite), () => dialogOpen() || !!st()?.modalOpen);
    const msgCount = (re: RegExp): number => questEnd.count(re, tally.count(re));

    const rawDirect = s.direct;
    const emptyBowAt = (a: any) => {
        const npc = a?.type === 'interactNpc' && (st()?.nearbyNpcs ?? []).find((n: any) => n.index === a.npcIndex);
        if (!npc || !isAttackOption(npc, a.optionIndex)) return undefined;
        const pack = st()?.inventory ?? [];
        const empty = emptyBow(s.sdk.getEquipment(), pack, s.sdk.getSkill('Ranged')?.level ?? 1);
        return empty && (empty.arrows || pack.length < 28) ? empty : undefined;
    };
    const rearm = async ({ bow, arrows }: NonNullable<ReturnType<typeof emptyBow>>): Promise<void> => {
        const done: any = await (arrows ? s.bot.equipItem(arrows as any) : s.bot.unequipItem(bow as any));
        console.log(`QUEST_EMPTY_BOW ${JSON.stringify({ bow: bow.id, arrows: arrows?.id ?? null, ok: done?.success ?? null, tick: s.tick() })}`);
    };
    let lastNpcOp: number | undefined;
    const guardedDirect = ((a: any) => {
        if (a?.type === 'interactNpc' || a?.type === 'spellOnNpc') lastNpcOp = a.npcIndex;
        if (isDyingNpcAttackAction(a, st())) return Promise.resolve({ success: false, message: 'npc dying' });
        const empty = emptyBowAt(a);
        return empty ? rearm(empty).then(() => rawDirect.call(s, a)) : rawDirect.call(s, a);
    }) as typeof s.direct;
    try { if (typeof rawDirect === 'function') s.direct = guardedDirect; } catch {}

    // Auto retaliate off (controls:com_3), so a hit never turns a walk or a loc click into a fight.
    // Server truth (IfButtonHandler.ts:20): sidebar component 151 is invisible while bank modal=5 is open, so sending
    // IfButton 151 with bank.isOpen=true is refused and does NOT close the bank (50778880843 watchtower s7/s8/s9).
    // Skip when already off; otherwise close any open bank modal first so 151 succeeds cleanly.
    if (!opts.preserveAutoRetaliate && st()?.autoRetaliateEnabled !== false) {
        if (st()?.bank?.isOpen) {
            await s.direct({ type: 'closeModal', reason: 'SDK' });
            await waitUntil(s, () => !st()?.bank?.isOpen, { timeoutTicks: 4 });
        }
        await s.direct({ type: 'clickComponent', componentId: 151, reason: 'SDK' });
    }
    const xp0: Record<string, number> = Object.fromEntries(SKILLS.map(k => [k, xp(k)]));
    const p0 = pos();
    const life0 = p0?.lifeId;
    const respawn0 = p0?.respawnCount ?? 0;
    const t0 = s.tick();
    const T = (): number => s.tick() - t0;
    const stats = { died: false, hpMin: hp(), eats: 0, walkTicks: 0, retries: 0 };
    const noteRetry = (kind: 'step' | 'talk' | 'walk', label: string, attempt: number): void => {
        stats.retries++;
        const p = pos();
        console.log(questRetryLine(kind, label, attempt, s.tick(), `${p?.worldX},${p?.worldZ},${p?.level}`));
    };
    // The tick of the last teleport click or routed walk: a jump that lands by Lumbridge within TELEPORT_TICKS of it,
    // or during a routed walk, is the Lumbridge teleport (the router casts the teleports the account can), not a
    // respawn. A death shows as isDead, a respawn count or a new life id.
    let lastCastAt = -TELEPORT_TICKS, routing = false;
    let last = p0;
    const jumps: string[] = [];
    let lastTrace = '';
    const done = new Set<string>();
    const milestone = (step: string | number): void => {
        const k = String(step);
        if (done.has(k)) return;
        done.add(k);
        console.log(`MILESTONE ${k} ${T()}`);
    };
    let sustainAteAt = -100;
    const sustain = startQuestSustain({sdk:s.sdk,tick:()=>s.tick(),onTick:cb=>s.onTick(cb),ended:s.ended,direct:async action=>{
        const at = s.tick();
        sustainAteAt = at;
        const reply=await s.direct(action);
        if(!reply||typeof reply!=='object'||!('success' in reply)||typeof reply.success!=='boolean')throw Error('quest consume reply unknown');
        if (reply.success) sustainAteAt = s.tick();
        else if (sustainAteAt === at) sustainAteAt = -100;
        return{success:reply.success,message:'message' in reply?String(reply.message):undefined};
    // An eat that the game dropped is sent again, twice at most (sustain.ts dropRetries).
    }},{food:FOOD,eatAt:(max:number)=>Math.max(feedLine,typeof EAT_AT==='function'?EAT_AT(max):EAT_AT),reserved:()=>reservedNow(),largest:opts.largestMeal,inputLocked:opts.inputLocked,dropRetries:2,onConsumed:()=>{stats.eats++;}});
    // A give into a full pack drops the rest on the player's tile; talk() and step() take it back (overflow-pickup.ts).
    const overflow = watchQuestOverflow(s, { food: FOOD, reserved: () => reservedNow() });
    let lastHp = hp();
    const wildyWatch = opts.wildernessThreat ? createWildernessThreatWatch(s, { friends: opts.threatFriends }) : null;
    let wildyThreat: ThreatClass | null = null;
    let wildyProtect: { release(): void } | null = null;
    let wildyProtectIdx: number | undefined;
    let wildyToggleTick = -10;
    let wildyPassKey = '';
    let questEndSaid = false;
    const off = s.onTick(() => {
        for (const see of ownSeers) see();
        tally.pull();
        questEnd.pull();
        if (!questEndSaid && questEnd.quest() && tally.count(/quest complete/i) === 0) {
            questEndSaid = true;
            console.log(`QUEST_END_BY_JOURNAL ${JSON.stringify({ quest: questEnd.quest(), tick: s.tick() })}`);
        }
        const p = pos();
        const h = hp();
        if (h > 0 && h < stats.hpMin) {
            stats.hpMin = h;
            if (h <= 50) console.log(`WARN hp ${h} at ${T()} ${p?.worldX},${p?.worldZ},${p?.level}`);
        }
        if (h > 0 && h < lastHp) lastHitAt = T();
        lastHp = h;
        if (h > 0 && h <= RETREAT_AT && !retreating && !lowHpPlanned && !foodLeft()) { retreating = true; console.log(`WARN retreat: hp ${h} of ${maxHp()}, no food, at ${T()}`); }
        if (wildyWatch && p && !p.isDead && !retreating) {
            const threats = wildyWatch.check();
            if (threats.length > 0) {
                const top = threats[0]!;
                const why = wildyRetreatReason(threats, { hp: h, maxHp: maxHp(), multi: isMulti(0, p.worldX, p.worldZ) }, wildyWatch.wornKnown);
                if (why) {
                    wildyThreat = top;
                    retreating = true;
                }
                const prayers = st()?.prayers;
                const prayPts = prayers?.prayerPoints ?? 0;
                const prayLvl = s.sdk.getSkill('Prayer')?.level ?? 1;
                const prayIdx = prayPts > 0 ? chooseWildernessProtectIndex(top.cover, prayLvl) : undefined;
                if (prayIdx !== undefined) {
                    if (hasSessionPrayerGuard(s.sdk) && process.env.PRAYER_GUARD !== '0') {
                        if (wildyProtectIdx !== prayIdx) {
                            wildyProtect?.release();
                            wildyProtect = protectSessionPrayer(s.sdk, prayIdx);
                            wildyProtectIdx = prayIdx;
                        }
                    } else if (!prayers?.activePrayers?.[prayIdx] && s.tick() - wildyToggleTick >= 3) {
                        wildyToggleTick = s.tick();
                        void s.direct({ type: 'togglePrayer', prayerIndex: prayIdx, reason: 'SDK' }).catch(() => undefined);
                    }
                }
                const passKey = threats.map(t => t.record.name).join(',');
                if (why) console.log(`WARN wildy threat: ${top.record.name} cb=${top.record.combat} d=${top.record.nearest.dist} wild=${top.record.wild} style=${top.style} targeting=${top.record.targeting ?? '-'} why=${why} at ${T()}`);
                else if (passKey !== wildyPassKey) console.log(`WILDY_PASS ${JSON.stringify({ players: threats.map(t => ({ name: t.record.name, cb: t.record.combat, d: t.record.nearest.dist, targeting: t.record.targeting !== null })), wild: top.record.wild, hp: h, at: T() })}`);
                wildyPassKey = why ? '' : passKey;
            }
        }
        if (p?.isDead || (p && p.respawnCount > respawn0) || (p && life0 !== undefined && p.lifeId !== life0)) stats.died = true;
        if (p && last && Math.max(Math.abs(p.worldX - last.worldX), Math.abs(p.worldZ - last.worldZ)) > 20) {
            jumps.push(`${T()}:${last.worldX},${last.worldZ}->${p.worldX},${p.worldZ},${p.level}`);
            if (!opts.lumbridgeOk && Math.max(Math.abs(p.worldX - LUMBRIDGE.x), Math.abs(p.worldZ - LUMBRIDGE.z)) <= 15 && T() > 5 && T() - lastCastAt > TELEPORT_TICKS && !routing) stats.died = true;
        }
        if (p) last = p;
        if (TRACE) {
            const d: any = s.sdk.getDialog();
            const m = (st()?.gameMessages ?? []).filter((x: any) => x.type === 0).slice(-1)[0]?.text ?? '';
            const rd = { tick: pages.length, text: [lastPage] };
            const line = `rd=${rd ? rd.tick + ":" + (rd.text ?? []).join(" ").slice(0, 40) : "-"} ${p?.worldX},${p?.worldZ},${p?.level} dlg=${d?.isOpen ? (d.isWaiting ? 'wait' : 'open') : '-'} txt=${(d?.text ?? '').slice(0, 50)} opts=${(d?.options ?? []).map((o: any) => o.text).join('|')} msg=${m}`;
            if (line !== lastTrace) { console.log(`TRACE ${T()} ${line}`); lastTrace = line; }
        }
        const pt = pageText();
        if (pt && pt !== lastPage) { pages.push(pt); if (pages.length > 400) pages.shift(); lastPage = pt; }
    });

    const detail = (): string => {
        const p = pos();
        const msgs = (st()?.gameMessages ?? []).filter((m: any) => m.type === 0).slice(-4).map((m: any) => m.text).join(' / ');
        return `at=${p?.worldX},${p?.worldZ},${p?.level} ticks=${T()} hpMin=${stats.hpMin} eats=${stats.eats} walkTicks=${stats.walkTicks} retries=${stats.retries} died=${stats.died} milestones=${[...done].join(',')} jumps=${jumps.join(';')} msgs=${msgs}`;
    };
    const gains = (): string => SKILLS.map(k => [k, xp(k) - xp0[k]!] as const).filter(([, g]) => g > 0).map(([k, g]) => `${k.toLowerCase()}=${g}`).join(',');
    const all = (): Session[] => [s, ...(opts.others?.() ?? []).filter(o => o !== s)];
    let cancelPlan: (() => void) | null = null;
    const clearPacedPlan = () => { cancelPlan?.(); cancelPlan = null; };
    void s.ended?.then(clearPacedPlan, () => {});
    // Fights in a closed room, which a stop of the session must not cut (packages/core/src/stop-hold.ts).
    const stopHolds = scriptStopHolds(s, () => fail('stopped'));
    const dispose = async () => { clearPacedPlan(); stopHolds.releaseAll(); try { if (s.direct === guardedDirect) s.direct = rawDirect; } catch {} overflow.stop(); lowHpPlanned = false; wildyProtect?.release(); wildyProtect = null; wildyProtectIdx = undefined; hpFloorOf(s)?.configure({ plannedLowHp: undefined, questFood: undefined }); await sustain.settle(); off(); restoreBurstHooks?.(); };
    const fail = async (why: string): Promise<never> => { await dispose(); const message=`${why} ${sustain.failure()??''} xp=${gains()} ${detail()}`; if((opts.session&&!opts.ownsSession)||opts.keepAlive)throw Error(message); return finish(all(), false, message); };
    // A fight the account cannot win ends the quest before it ends the account: at the hitpoint floor (a quarter of the
    // base level, at least 5) with no food left to eat, the bot teleports out or walks up to RETREAT_TILES away from
    // whatever hits it (retreat below), waits for the server's 16 ticks after combat (logout.rs2 p_preventlogout), and
    // the run fails with the retreat. Demon Slayer on
    // an 81-hitpoint, Attack 6 account went from 81 to 0 over 300 ticks at Delrith with no food and no such rule.
    const maxHp = (): number => s.sdk.getSkill('Hitpoints')?.baseLevel ?? 10;
    const RETREAT_AT = Math.max(5, Math.ceil(maxHp() * 0.25)), RETREAT_TILES = 30, COMBAT_LOGOUT_TICKS = 17;
    // A quest started on its own (bun scripts/generated/quest-<name>.ts <account>) reserves its preset's edible
    // ingredients itself (Black Knight's Fortress' cabbage): quest-sweep's handover marks the same on the session.
    const scriptQuest = basename(process.argv[1] ?? '').match(/^quest-([a-z0-9]+)\.ts$/)?.[1];
    let presetReserved: Readonly<Record<number, number>> = {};
    if (scriptQuest) {
        const { PRESETS } = await loadPresets();
        const preset = PRESETS[`quest_${scriptQuest}`];
        if (preset) presetReserved = reservedEdible(needs(preset), scriptQuest);
    }
    const reservedNow = (): Readonly<Record<number, number>> => ({ ...presetReserved, ...((s as { questReserved?: Record<number, number> }).questReserved ?? {}), ...((typeof opts.reservedFood === 'function' ? opts.reservedFood() : opts.reservedFood) ?? {}) });
    // lowHpPlanned: an account that logs in under the retreat floor rests first (planLowHp(false) ends it).
    let lowHpPlanned = opts.lowHpPlanned ?? false;
    const planLowHp = (on: boolean): void => { lowHpPlanned = on; };
    // The session HP floor (packages/core/src/hp-floor.ts) keeps the same reserve as the quest sustain and honors plannedLowHp.
    // A scene that locks input (opts.inputLocked) drops every eat, so three dropped eats there are no reason to flee: the
    // Underground Pass run that fled in the temple collapse had its next walk refused and failed (route run 51626594693).
    hpFloorOf(s)?.configure({ reserved: reservedNow, questFood: () => foodLeft(), plannedLowHp: () => lowHpPlanned || opts.inputLocked?.(st() ?? {}, s.tick()) === true });
    // Food is what the eater would eat: the quest's food list and its later forms, beyond the reserved counts. A shrimp in
    // the pack of a lobster-only quest is not food and does not hold the retreat back.
    // The meal the eater would take now at any hitpoints. A quest's own top-up and food count use it, so the cakes and
    // bread the sweep stages (sweep-plan MEALS) count as food even when the quest's list names only fish.
    const meal = () => selectQuestFood(st(), { food: FOOD, eatAt: Number.MAX_SAFE_INTEGER, reserved: reservedNow() });
    const foodLeft = (): boolean => !!meal();
    // Before a step that can hit hard: eat to `goal` Hitpoints while the pack has food. It costs no tick at or above the goal.
    const feedTo = async (goal: number, label: string): Promise<void> => {
        const to = Math.min(goal, maxHp()), from = hp(), at = T(), done = () => stats.died || hp() >= to || !foodLeft();
        if (done()) return;
        feedLine = to - 1;
        try { await waitUntil(s, done, { timeoutTicks: 40, signal: sustain.aborted }); } finally { feedLine = 0; }
        console.log(`QUEST_FEED ${JSON.stringify({ label, from, to: hp(), goal: to, food: foodLeft(), ticks: T() - at })}`);
    };
    let retreating = false, lastHitAt = -1;
    // A step whose content takes the bot to low hitpoints with no harm (Koschei in The Fremennik Trials ends at 0 hp
    // and the trial passes) switches the retreat off for its length.
    // The retreat, in order: a teleport the pack allows (retreatTeleports, else RETREAT_TELEPORTS); a walk tile that the
    // client accepts (retreatTiles: in a closed room, such as the Biohazard mourner room behind its door, the straight
    // tile has no path and the client refuses it); with no tile accepted, the foe attacked back, because auto retaliate
    // is off and a bot that stands still takes every hit.
    const retreat = async (label: string): Promise<never> => {
        const p = pos(), npcs: any[] = st()?.nearbyNpcs ?? [];
        const hostile = npcs.filter(n => n.combatTargetType === 'player' || n.inCombat).sort((a, b) => a.distance - b.distance)[0];
        const foe = hostile ?? npcs.sort((a, b) => a.distance - b.distance)[0];
        const foeTile = wildyThreat ? { x: wildyThreat.record.x, z: wildyThreat.record.z } : foe && { x: foe.x, z: foe.z };
        const hpAtStart = hp();
        const threatTag = wildyThreat ? `wilderness threat ${wildyThreat.record.name}(wild=${wildyThreat.record.wild},style=${wildyThreat.style})` : null;
        console.log(`RETREAT hp ${hpAtStart} of ${maxHp()} at ${T()} ${p.worldX},${p.worldZ},${p.level} foe=${wildyThreat ? `${wildyThreat.record.name}@${wildyThreat.record.x},${wildyThreat.record.z}` : foe ? `${foe.name}@${foe.x},${foe.z}` : '-'}`);
        const finishRetreat = (how: string): Promise<never> => fail(threatTag
            ? (stats.died ? `died during ${label} (${threatTag}, hp ${hpAtStart} of ${maxHp()}, ${how})` : `${threatTag} during ${label}: hp ${hpAtStart} of ${maxHp()}, ${how}`)
            : retreatFailure(label, stats.died, hpAtStart, maxHp(), how));
        const safe = () => stats.died || (!pos()?.combat?.inCombat && T() - lastHitAt > COMBAT_LOGOUT_TICKS);
        let how = 'no teleport, no walk, no foe';
        if (wildyThreat && opts.escapeThreat && !stats.died) {
            const escaped = await opts.escapeThreat(wildyThreat, s).catch(() => undefined);
            if (escaped?.handled) return finishRetreat(escaped.how);
        }
        const tele = wildernessLevel(p.worldX, p.worldZ) <= 20 ? retreatTeleport(opts.retreatTeleports?.() ?? RETREAT_TELEPORTS, canCast) : undefined;
        if (tele && !stats.died) {
            const at0 = pos();
            const jumped = (): boolean => { const q = pos(); return !!q && !!at0 && (q.level !== at0.level || Math.max(Math.abs(q.worldX - at0.worldX), Math.abs(q.worldZ - at0.worldZ)) > 20); };
            lastCastAt = T();
            await s.direct({ type: 'clickComponent', componentId: componentId(tele), reason: 'SDK' });
            await waitUntil(s, () => stats.died || jumped(), { timeoutTicks: 8 });
            lastCastAt = T();
            console.log(`RETREAT_TELEPORT ${JSON.stringify({ label, comp: tele, jumped: jumped(), died: stats.died, at: pos() && { x: pos()!.worldX, z: pos()!.worldZ, level: pos()!.level } })}`);
            if (jumped() && !stats.died) return finishRetreat(`teleported by ${tele}`);
            how = `${tele} gave no jump`;
        }
        let to: { x: number; z: number } | undefined;
        for (const t of retreatTiles({ x: p.worldX, z: p.worldZ }, foeTile, RETREAT_TILES)) {
            if (stats.died) break;
            const r: any = await s.direct({ type: 'walkTo', x: t.x, z: t.z, running: true, reason: 'SDK' });
            if (r && r.success === false) continue;
            to = t;
            break;
        }
        if (to) {
            how = `walked to ${to.x},${to.z}`;
            for (let i = 0; i < 3 && !stats.died; i++) {
                if (i > 0) await s.direct({ type: 'walkTo', x: to.x, z: to.z, running: true, reason: 'SDK' });
                if (await waitUntil(s, safe, { timeoutTicks: 40 })) break;
            }
        } else if (!wildyThreat && hostile && !stats.died) {
            // Only an NPC in combat: the nearest bystander (a banker, a quest NPC) is never attacked.
            how = 'no walk tile accepted, fought back';
            const present = (): any => (st()?.nearbyNpcs ?? []).find((n: any) => n.index === hostile.index);
            for (let i = 0; i < 40 && !stats.died && present(); i++) {
                await attackNpc(present());
                await waitUntil(s, () => stats.died || !present(), { timeoutTicks: 5 });
            }
            if (!stats.died) await waitUntil(s, safe, { timeoutTicks: 40 });
        }
        return finishRetreat(how);
    };
    // Before a fight the quest script starts: a fight under half the base hitpoints with no food fails the run here,
    // before the first blow, not at the retreat floor in the fight. The staff of a teleport on the way goes back too.
    const fightReady = async (label: string): Promise<void> => {
        await guard(label);
        const refusal = fightRefusal(hp(), maxHp(), foodLeft());
        // In a fight (a later round of a fight loop) the logout waits out the combat window while the foe hits, so the
        // bot retreats first.
        if (refusal && (pos()?.combat?.inCombat || (lastHitAt >= 0 && T() - lastHitAt <= COMBAT_LOGOUT_TICKS))) await retreat(`${label} (no fight at ${refusal})`);
        if (refusal) await fail(`${label}: no fight at ${refusal}`);
        await wieldWeaponBack();
    };
    const guard = async (label: string): Promise<void> => {
        const asked=opts.stop?.();
        if(asked)await fail(typeof asked==='string'?asked:`stopped during ${label}`);
        if (stats.died) await fail(`died during ${label}`);
        if (retreating) await retreat(label);
        if (sustain.failure()) await fail(`${sustain.failure()} during ${label}`);
        if (T() > CAP) await fail(`tick cap during ${label}`);
    };
    const end = async (ok: boolean, extra = ''): Promise<void> => {
        await dispose();
        const message = `${extra} ${sustain.failure()??''} xp=${gains()} ${detail()}`;
        const passed = ok && !stats.died && !sustain.failure();
        if (opts.keepAlive) {
            if (!passed) throw Error(message);
            return;
        }
        return finish(all(), passed, message);
    };

    let locSentAt = -1;
    // The loc of the last click, when the client found no route to it: a shut door stands between. `step` opens it.
    let noRouteTo: { x: number; z: number } | undefined;
    const opLoc = async (l: Loc, op = 1) => {
        const at = s.tick();
        const result = await s.direct({ type: 'interactLoc', x: l.x, z: l.z, locId: l.id, optionIndex: op, reason: 'SDK' }) as { success?: boolean; reason?: string; data?: { routed?: boolean } } | null;
        if (result?.success === true) locSentAt = at;
        // The client also sends a click without a route (data.routed false) and reports success.
        noRouteTo = result?.reason === 'cant_reach' || result?.data?.routed === false ? { x: l.x, z: l.z } : undefined;
        return result;
    };
    const locs = (): any[] => st()?.nearbyLocs ?? [];
    const findLoc = (pred: (l: any) => boolean): any => locs().filter(pred).sort((a: any, b: any) => a.distance - b.distance)[0];
    const locAt = (x: number, z: number, re?: RegExp): any => findLoc(l => l.x === x && l.z === z && (!re || re.test(l.name)));
    const opIndex = (l: any, re: RegExp): number => l?.optionsWithIndex?.find((o: any) => re.test(o.text))?.opIndex ?? 1;
    const npc = (re: RegExp): any => (st()?.nearbyNpcs ?? []).filter((n: any) => re.test(n.name)).sort((a: any, b: any) => a.distance - b.distance)[0];
    // The own NPC of a quest among the ones of other players (helpers.ts ownNpc). Call `wake` at each action that calls the
    // NPC. With no player slot in the client, `find` gives the nearest one.
    const ownSeers: (() => void)[] = [];
    const ownNpc = (rule: OwnNpcRule) => {
        const own = followOwnNpc(rule);
        const all = () => (st()?.nearbyNpcs ?? []) as any[];
        const me = (): number | undefined => { const self = lite?.selfSlot; return Number.isSafeInteger(self) && self >= 0 ? 32768 + self : undefined; };
        const refusals = () => tally.count(NPC_REFUSED);
        let known = refusals();
        const see = () => {
            const now = refusals();
            if (now > known && lastNpcOp !== undefined) {
                const text = (st()?.gameMessages ?? []).filter((m: any) => m.type === 0 && NPC_REFUSED.test(m.text)).sort((a: any, b: any) => (b.observationId ?? b.tick) - (a.observationId ?? a.tick))[0]?.text;
                const ticks = text ? classifyLegendsFightRefusal(text) : null;
                if (ticks !== null) own.refuse(lastNpcOp, s.tick() + ticks);
            }
            known = now;
            own.see(all(), me());
        };
        ownSeers.push(see);
        return {
            wake: (): void => own.wake(all()),
            find: (): any => {
                if (me() === undefined) return all().filter((n: SeenNpc) => rule.is(n)).sort((a: any, b: any) => a.distance - b.distance)[0];
                see();
                return own.find(all(), s.tick());
            },
        };
    };
    // One attack click, with no wait. bot.attack waits for the fight to start, and after a click that the engine
    // refuses (a knockback or a placement holds the player for a tick) it waited about 110 ticks while the bot stood
    // idle. A fight loop calls this again every few ticks.
    const isDyingNpc = (n: any): boolean => {
        const cur = st();
        const live = (cur?.nearbyNpcs ?? []).find((k: any) => k.index === n?.index) ?? n;
        return !!live && npcDead(live, cur);
    };
    const attack = (n: any) => {
        if (isDyingNpc(n)) return Promise.resolve({ success: false, message: 'npc dying' });
        return s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: n.optionsWithIndex?.find((o: any) => /attack/i.test(o.text))?.opIndex ?? 2, reason: 'SDK' });
    };
    const talkTo = (n: any) => s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: n.optionsWithIndex?.find((o: any) => /talk/i.test(o.text))?.opIndex ?? 1, reason: 'SDK' });
    const useOnLoc = (item: number, l: Loc) => s.direct({ type: 'useItemOnLoc', itemSlot: slot(item)!, x: l.x, z: l.z, locId: l.id, reason: 'SDK' });
    const useOnNpc = (item: number, n: any) => s.direct({ type: 'useItemOnNpc', itemSlot: slot(item)!, npcIndex: n.index, reason: 'SDK' });
    const useOnItem = (a: number, b: number) => s.direct({ type: 'useItemOnItem', sourceSlot: slot(a)!, targetSlot: slot(b)!, reason: 'SDK' });
    // An item on a ground item (packages/core/src/op-obj-u.ts): sent only while the pack holds the item and the obj is in
    // this player's state on that tile, since the engine drops any other OPOBJU with no message. Otherwise waits a tick.
    const useOnObj = (item: number, o: { x: number; z: number; id: number }): unknown => {
        const at = slot(item);
        const seen = (st()?.groundItems ?? []).some((g: any) => g.id === o.id && g.x === o.x && g.z === o.z);
        const sent = at !== undefined && seen && writeOpObjU(s.client as OpObjUClient | undefined, { x: o.x, z: o.z, obj: o.id, useObj: item, useSlot: at });
        console.log(`QUEST_USE_OBJ ${JSON.stringify({ item, slot: at ?? null, obj: o.id, at: [o.x, o.z], seen, sent, tick: T() })}`);
        return sent ? undefined : waitTicks(s, 1);
    };

    // The overflow of a give into a full pack, taken back before the step or talk checks its result or tries again: a
    // giver that gives again while the pack holds none (Nulodion) would drop each new copy too. An open dialog waits: an
    // eat or a pickup would shut it, and the next step or talk takes the piles.
    const takeOverflow = async (label: string): Promise<void> => {
        if (!overflow.pending().length || dialogOpen()) return;
        await overflow.recover(label, { stopped: () => stats.died || retreating || !!sustain.failure() });
        await guard(label);
    };
    // Take it before a send; it tells if the server refused that send. The engine refuses an op sent while it holds the
    // player (the tick after a gate, a door or a placement) and sends no message: opFeedback counts it. An op sent in
    // the last tick of a walk can get "I can't reach that!" and no count. An accepted op that stops a walk raises the
    // count too, so wait about 2 ticks for an effect before sending again.
    const refusal = (): (() => boolean) => {
        const rejected = () => (s.sdk.getState() as any)?.opFeedback?.opRejectedCount ?? 0;
        const r0 = rejected(), u0 = msgCount(/can't reach that/i);
        return () => rejected() > r0 || msgCount(/can't reach that/i) > u0;
    };
    // Sends, then lets `settle` wait for the effect; sends again on a refusal, at most 4 more times within `ticks`. The
    // engine also drops an op sent inside a script delay (OpLocUHandler: "cannot interact while delayed"): Shilo
    // Village's candle went to the fissure on the tick of "You might just be able to crawl through it...", one tick
    // before the dig script's last p_delay ended, and waited 13 ticks (route chain 50304550294 seed 8). An accepted op
    // that stops a walk raises the count too, so it waits 2 ticks for an effect before it sends again.
    const sendUntil = async (send: () => unknown, settle: (refused: () => boolean, left: () => number) => Promise<unknown>,
        until: () => boolean, ticks: number, fast = true): Promise<void> => {
        const sentAt = s.tick();
        const left = () => Math.max(1, ticks - (s.tick() - sentAt));
        for (let quick = 0; ; quick++) {
            const refused = refusal(), unreached0 = msgCount(/can't reach that/i);
            await send();
            await settle(fast ? refused : () => false, left);
            if (!fast || until() || !refused() || quick >= 4 || s.tick() - sentAt >= ticks) return;
            // "I can't reach that!" ends the op: no effect follows, so it sends again at once. Route chain
            // 50278693727 seed 7 lost 2 ticks here at Ana's mine cart in each Tourist Trap run.
            if (msgCount(/can't reach that/i) > unreached0) continue;
            await waitUntil(s, until, { timeoutTicks: 2 });
            if (until()) return;
        }
    };
    // Sends, then waits up to `ticks` for `ok`; retries. A stray dialog page is clicked through between tries.
    const step = async (label: string, send: () => unknown, ok: () => boolean, ticks = 20, tries = 3): Promise<void> => {
        steps++;
        try { await stepTries(label, send, ok, ticks, tries); } finally { steps--; }
    };
    const stepTries = async (label: string, send: () => unknown, ok: () => boolean, ticks: number, tries: number): Promise<void> => {
        for (let i = 0; i < tries; i++) {
            await guard(label);
            if (ok()) return;
            if (i === 0) noRouteTo = undefined;
            else {
                noteRetry('step', label, i);
                if (noRouteTo) await openDoorNear(noRouteTo, label);
            }
            // The engine refuses an action sent while it holds the player (the tick after a gate, a placement, a
            // knockback) and sends no message. opFeedback counts the refusal. Without this the step waited its whole
            // bound: the trace showed 10 to 15 lost ticks each time. The step waits 2 ticks for an effect, because an
            // accepted action that stops the walk raises the count too, and then sends again, at most 4 times.
            // `resend: false` in openQuest keeps one send for each try: ikov, tree and grandtree are slower with it.
            const fast = opts.resend !== false;
            // "I can't reach that!" counts as a refusal (refusal above): the trace showed the step wait its bound, 11
            // to 19 ticks, then the resend land (Tourist Trap: Ana in the mine cart).
            const until = () => ok() || stats.died || retreating || !!sustain.failure();
            // A message page holds the server script until it is clicked: the Witch's House pot gives its key only
            // after "You find a key hidden under the flower pot." (quest_ball.rs2:7-8). The step clicks it when it
            // opens; the trace showed the click 10 ticks late, at the end of the try, then a second send.
            let sendFinishedAt = -1;
            const message = () => stepMessageReady(s.tick(), locSentAt, sendFinishedAt, closedAt, s.sdk.getDialog() as any);
            const sentAt = s.tick();
            overflow.arm(ticks + 5);
            await sendUntil(async () => { const r: any = await send(); if (r?.success !== false) sendFinishedAt = s.tick(); return r; }, async (refused, left) => {
                await waitUntil(s, () => until() || refused() || message(), { timeoutTicks: left() });
                for (let pages = 0; pages < 4 && !until() && message() && s.tick() - sentAt < ticks; pages++) {
                    await s.sdk.sendClickDialog(0);
                    await waitUntil(s, () => until() || !message(), { timeoutTicks: Math.min(2, left()) });
                    if (!until()) await waitUntil(s, () => until() || message(), { timeoutTicks: left() });
                }
            }, until, ticks, fast);
            await guard(label);
            await takeOverflow(label);
            if (ok()) return;
            const d: any = s.sdk.getDialog();
            if (d?.isOpen && !d.isWaiting) await s.sdk.sendClickDialog(0);
        }
        await guard(label);
        if (!ok()) await fail(`step ${label}`);
    };

    // The clicks of the talk under record, or null.
    let recording: PlanToken[] | null = null;
    const plannedLabels = new Set<string>();
    let burstSentAt = -100;
    let activePlanTail: PlanToken[] | undefined;
    const burster = createDialogueBurster({
        enabled: BURST,
        client: () => (s as any).client,
        tick: () => s.tick(),
        textSeq: () => textSeq,
        continueRoots: CONTINUE_ROOTS,
        safeContinueRun: () => safeContinueRunLength(activePlanTail),
        onBurst: (seq, tick, count = 1) => {
            bursts++;
            answeredSeq = seq;
            burstSentAt = tick;
            if (activePlanTail) activePlanTail = activePlanTail.slice(count);
        },
    });
    const converse = async (pats: RegExp[], ok: () => boolean, maxTicks: number, allowBurst = true, plan?: readonly PlanToken[]): Promise<boolean> => {
        let seededTail = false;
        if (plan?.length) {
            await guard('dialogue');
            if (ok()) return true;
            const c: any = (s as any).client;
            if (dialogOpen() && c && typeof c.writeOpcode === 'function' && c.out) {
                const drain = sendPlan(plan);
                if (drain > 0) {
                    await waitUntil(s, () => ok() || stats.died || retreating || !!sustain.failure(), { timeoutTicks: drain });
                }
                await guard('dialogue');
                if (ok()) { clearPacedPlan(); return true; }
            } else if (!activePlanTail) {
                activePlanTail = [...plan];
                seededTail = true;
            }
        }
        burster.begin(allowBurst);
        try {
            return await converseDialogue({
                tick: () => s.tick(), stopped: () => stats.died, guard: () => guard('dialogue'),
                dialog: () => s.sdk.getDialog(), live: () => liveDialoguePage((s as any).client),
                click: opt => clickDialoguePage(s.sdk, opt), wait: () => waitTicks(s, 1), fail, log: line => console.log(line),
                planGrace: () => (s.tick() - planSentAt <= 8) || (s.tick() - burstSentAt <= BURST_GRACE_TICKS),
                settleBurst: () => {
                    const res = burster.settle();
                    if (res.fallback) console.log(`NOTE dialogue burst fallback: ${res.reason}`);
                },
                burstRefused: () => burster.onRefused(),
                burst: (opt, choice, dlg) => burster.tryBurst(dlg, opt, choice),
                // A choice records its component; a choice with no component ends the record for this talk.
                closedEarly: () => closedAt === s.tick(),
                clicked: (d, opt, choice) => {
                    // A continue click on a script's last page ends the script in the same server cycle, so the caller's
                    // next command can go out behind it, as after a talk plan's last batch.
                    if (TALK_EARLY && !choice && !opt) {
                        const text = [d?.text ?? '', ...(d?.allComponents ?? []).map((c: any) => c.text ?? '')].filter(Boolean).join(' ');
                        if (isLastPage(text)) {
                            closedAt = s.tick();
                            talkEarly++;
                            console.log(`TALK_EARLY page t${s.tick()} ${JSON.stringify(text.slice(0, 60))}`);
                        }
                    }
                    const token: PlanToken | undefined = choice ? (opt ?? d.options[0])?.componentId : 'R';
                    if (activePlanTail) activePlanTail = token !== undefined ? advancePlanTail(activePlanTail, token) : undefined;
                    if (!recording) return;
                    if (token === undefined) recording = null; else recording.push(token);
                },
            }, pats, ok, maxTicks, { allowBurst });
        } finally {
            clearPacedPlan();
            if (seededTail) activePlanTail = undefined;
        }
    };

    // A planned conversation, adapted from TestingPurposes/rs-stun-toolkit q-lib.ts `talk` (MIT). The whole token list
    // leaves in one write on the tick the first page shows: 'R' continues a page, a number clicks that choice
    // component (CHOICE below), and 'F' pads with CHAT_SETMODE, a counted packet with no game effect, to the next
    // multiple of five. The engine reads five user events a tick and carries the rest to the next tick in order, so a
    // fence puts the token after it on a later tick. A continue sent to a choice page is refused, never applied.
    // Returns the number of ticks the plan needs to drain.
    // While a plan drains, the SDK can show a page that the plan has answered: a refused click then is not a fault.
    const sendPlan = (plan: readonly PlanToken[]): number => {
        clearPacedPlan();
        const c: any = (s as any).client;
        const writeTokens = (tokens: readonly PlanToken[]): number => {
            let k = 0;
            for (const t of tokens) {
                if (t === 'R') { c.writeOpcode(RESUME); c.out.p2(c.chatModalId !== -1 ? c.chatModalId : 0); k++; }
                else if (t === 'F') { while (k % 5 !== 0) { c.writeOpcode(ClientProt.CHAT_SETMODE); c.out.p1(0); c.out.p1(0); c.out.p1(0); k++; } }
                else { c.writeOpcode(ClientProt.IF_BUTTON); c.out.p2(t); k++; }
            }
            c.flush?.();
            return k;
        };
        const batches = splitPlanBatches(plan);
        let n = 0;
        if (batches) {
            writeTokens(batches[0]!);
            n = plan.length;
            let nextIdx = 1;
            let offPaced: () => void = () => {};
            const stopPaced = () => {
                offPaced();
                if (cancelPlan === stopPaced) cancelPlan = null;
            };
            cancelPlan = stopPaced;
            offPaced = s.onTick(() => {
                if (nextIdx >= batches.length || stats.died || !dialogOpen() || !talkDialogIntact(s.tick(), sustainAteAt)) {
                    stopPaced();
                    return;
                }
                writeTokens(batches[nextIdx++]!);
                if (nextIdx >= batches.length) stopPaced();
            });
        } else {
            n = writeTokens(plan);
        }
        bursts++;
        answeredSeq = textSeq;
        planSentAt = s.tick();
        return Math.ceil(n / 5);
    };

    const walker = await sessionWalker(s as any);
    // A locked door the SDK plans through (collision treats doors as open) becomes a wall for this session.
    const blockDoor = (level: number, x: number, z: number): boolean => !!(s.sdk as any).blockDoorTemporarily?.(level, x, z, 3_600_000);
    // The corridor start is routed to on the ground only for the walk a restart begins with: no corridor walk of this
    // run has arrived yet, and the account still stands on the floor it logged in on. A quest that climbs on purpose
    // (Black Knights' Fortress walks its secret-wall corridor upstairs) has changed floor or walked by then.
    const loginLevel = lvl();
    let corridorArrived = false;
    // The items that a later step of this quest consumes (the Legends' Quest rune wall takes 1 soul, 1 mind, 1 earth
    // and 2 law runes). The world router of walk, travel and the teleport walk fallback casts a teleport only with the
    // carried runes above these counts: a pack that holds only the 2 wall laws walks, and keeps both for the wall.
    let questKeep: ReadonlyMap<number, number> | undefined;
    const keepForQuest = (keep?: ReadonlyMap<number, number>): void => {
        questKeep = keep && [...keep.values()].some(n => n > 0) ? keep : undefined;
        console.log(`QUEST_KEEP ${JSON.stringify(questKeep ? Object.fromEntries(questKeep) : {})}`);
    };
    const keptForQuest = (): ReadonlyMap<number, number> | undefined => questKeep;
    const routeOpts = (signal: AbortSignal, reserve?: ReadonlyMap<number, number>): { signal: AbortSignal; reserve?: ReadonlyMap<number, number> } => {
        const keep = mergeKeep(questKeep, reserve);
        return keep ? { signal, reserve: keep } : { signal };
    };
    // log: walkPath's input and re-plan lines and each attempt's result, for a walk under diagnosis.
    const walk = async (label: string, pts: PathPoint[], log?: (line: string) => void): Promise<void> => {
        await guard(label);
        const restartStart = !corridorArrived && lvl() === loginLevel;
        const single = pts.length === 1 ? pts[0]! : null;
        const pNow = pos();
        // An underground start (z >= 6400) to a surface target also asks the router: it knows the ladders out of a
        // dungeon, which the straight corridor walk cannot climb (the Ice Queen's lair to Draynor routes over 5 ladders).
        const underground = !!pNow && pNow.worldZ >= 6400;
        const arrived = async (r: { ok: boolean; detail?: string }): Promise<void> => {
            await guard(label);
            if(!r.ok)await fail(`walk ${label}: ${r.detail}`);
            corridorArrived = true;
        };
        // The corridor walk; `signal` stops it when a plan with a travel leg comes while it walks (early-walk.ts).
        const corridor=(signal?:AbortSignal)=>walkQuestCorridorRecovering({tick:()=>s.tick(),stop:()=>stats.died||retreating||!!opts.stop?.()||!!sustain.failure()||!!signal?.aborted,
            near:(point,tolerance)=>{const p=pos();return atCorridorPoint(p&&{x:p.worldX,z:p.worldZ,level:p.level},point,tolerance);},walk:(points,options)=>walkPath(walker,points,{...options,...(log?{log}:{}),...(signal?{signal}:{})}),
            onAttempt:(attempt,result)=>{stats.walkTicks+=result.ticks;if(attempt>0)noteRetry('walk',label,attempt);log?.(`attempt ${attempt} ${JSON.stringify(result)}`);},
            // As in teleport() below: the world router can cast a teleport on the way, so a landing by Lumbridge
            // during this walk is not a respawn, and the quest guards abort it between and inside its legs.
            route:restartStart || routesMidRun(pts, pNow && { x: pNow.worldX, z: pNow.worldZ, level: pNow.level }) ? async to=>{
                const t1=T(),ac=new AbortController();
                routing=true;
                const stopOff=s.onTick(()=>{if(stats.died||retreating||sustain.failure()||T()>CAP)ac.abort('quest guard');});
                let routed:{ok:boolean;reason?:string}={ok:false,reason:'no target'};
                try{const [world,{walkFar}]=await Promise.all([getWorld(),loadSweepTravel()]);
                    const p0=pos();
                    for(const target of corridorRouteTargets(to,p0&&{x:p0.worldX,z:p0.worldZ,level:p0.level})){
                        if(ac.signal.aborted)break;
                        if(target.level===corridorRouteTarget(to).level){routed=await walkFar(s,world,target,150,routeOpts(ac.signal));continue;}
                        // The ground walk ends near the point on the surface; the walk up the stairs plans from there.
                        const near=new AbortController();
                        const nearOff=s.onTick(()=>{const p=pos();if(nearCorridorGround(p&&{x:p.worldX,z:p.worldZ,level:p.level},target))near.abort('near');});
                        try{routed=await walkFar(s,world,target,150,routeOpts(AbortSignal.any([ac.signal,near.signal])));}finally{nearOff();}
                        const g=pos();
                        console.log(`QUEST_CORRIDOR_GROUND ${JSON.stringify({label,to:target,ok:routed.ok,near:near.signal.aborted,reason:routed.ok?undefined:routed.reason,at:g&&{x:g.worldX,z:g.worldZ,level:g.level}})}`);
                    }}
                catch(e){routed={ok:false,reason:String(e)};}
                finally{stopOff();routing=false;lastCastAt=T();stats.walkTicks+=T()-t1;}
                const at=pos();
                console.log(`QUEST_CORRIDOR_ROUTE ${JSON.stringify({label,to:{x:to.x,z:to.z},ok:routed.ok,reason:routed.ok?undefined:routed.reason,at:at&&{x:at.worldX,z:at.worldZ,level:at.level}})}`);
                return routed.ok&&atCorridorPoint(at&&{x:at.worldX,z:at.worldZ,level:at.level},{...to,level:corridorRouteTarget(to).level},Math.max(4,to.tol??2));
            } : undefined,
        },pts,t0+CAP);
        // The first walk of a run asks the router too: a walk on foot to a target across water (Shilo Village from the
        // Legends' Guild) gets only to the shore. A walk of 150 tiles or more gets the full plan budget. The planner
        // compares its travel routes with the walk-only route, so a plan with a travel leg is the faster one: the straight
        // line to an island (395 tiles to Shilo Village, plan cost 385 ticks) is not a walk.
        let walkedEarly: { ok: boolean; detail?: string } | null = null;
        if (single && pNow && pNow.level === 0 && single.z < 6400 && !inWilderness(pNow.worldX, pNow.worldZ) && !inWilderness(single.x, single.z)) {
            const straight = Math.max(Math.abs(pNow.worldX - single.x), Math.abs(pNow.worldZ - single.z));
            if (straight >= 55) {
                try {
                    const [world, { sweepPlan, walkFar, accountWithoutReserve }] = await Promise.all([getWorld(), loadSweepTravel()]);
                    const start = { x: pNow.worldX, z: pNow.worldZ, level: 0 };
                    const fast = (p: Awaited<ReturnType<typeof sweepPlan>>) => !!p && (underground || p.legs.some(l => l.kind === 'travel'));
                    const planning = settle(sweepPlan(world, start, { x: single.x, z: single.z, level: 0 }, accountWithoutReserve(accountOf(s), questKeep), underground || straight >= 150 ? 15000 : 1500));
                    // A plan that does not come in the grace: the corridor walk starts while the search goes on. A plan
                    // with a travel leg stops it near the plan's start, or farther on when the plan still costs less than
                    // the straight line that is left (a corridor walk is never shorter): walkFar then searches again from
                    // there, and goTo walks while it searches. Live IronKilt and HaggisIron stood through 37 such searches
                    // (79.2 s) and then walked the corridor all 37 times. An underground start waits: the corridor walk
                    // cannot climb out.
                    const early = underground
                        ? { kind: 'plan' as const, plan: await planning }
                        : await walkWhilePlanning({
                            planned: planning,
                            graceMs: EARLY_WALK_GRACE_MS,
                            wants: (p) => {
                                const at = pos();
                                if (!fast(p) || !at) return false;
                                const here = { x: at.worldX, z: at.worldZ, level: at.level };
                                if (nearPlanStart(here, start)) return true;
                                const left = Math.max(Math.abs(here.x - single.x), Math.abs(here.z - single.z));
                                const gone = Math.max(Math.abs(here.x - start.x), Math.abs(here.z - start.z));
                                return spliceWorth(p, gone + left, start, here);
                            },
                            walk: (signal) => {
                                console.log(`QUEST_WALK_EARLY ${JSON.stringify({ label, to: { x: single.x, z: single.z }, straight })}`);
                                return corridor(signal);
                            },
                        });
                    if (early.kind === 'walked') {
                        const at = pos();
                        console.log(`QUEST_WALK_EARLY_END ${JSON.stringify({ label, to: { x: single.x, z: single.z }, ok: early.walked.ok, at: at && { x: at.worldX, z: at.worldZ, level: at.level } })}`);
                        walkedEarly = early.walked;
                    }
                    const plan = early.kind === 'walked' ? null : early.kind === 'splice' ? early.plan : unwrap(early.plan);
                    if (!walkedEarly && !fast(plan)) console.log(`QUEST_WALK_MULTIMODAL_SKIP ${JSON.stringify({ label, to: { x: single.x, z: single.z }, planned: !!plan, fast: !!plan?.legs.some(l => l.kind === 'travel'), cost: plan?.cost ?? null, straight })}`);
                    if (plan && fast(plan)) {
                        const t1 = T(), ac = new AbortController();
                        routing = true;
                        const stopOff = s.onTick(() => { if (stats.died || retreating || sustain.failure() || T() > CAP) ac.abort('quest guard'); });
                        let routed: { ok: boolean; reason?: string };
                        try { routed = await walkFar(s, world, { x: single.x, z: single.z, level: 0 }, 150, routeOpts(ac.signal)); }
                        catch (e) { routed = { ok: false, reason: String(e) }; }
                        finally { stopOff(); routing = false; lastCastAt = T(); stats.walkTicks += T() - t1; }
                        console.log(`QUEST_WALK_MULTIMODAL ${JSON.stringify({ label, to: { x: single.x, z: single.z }, ok: routed.ok, cost: plan.cost, straight, ...(early.kind === 'splice' ? { spliced: true } : {}) })}`);
                        await guard(label);
                        if (routed.ok && lvl() === 0 && near(single.x, single.z, Math.max(4, single.tol ?? 2))) {
                            corridorArrived = true;
                            return;
                        }
                    }
                } catch (e) { console.log(`QUEST_WALK_MULTIMODAL_SKIP ${JSON.stringify({ label, error: String(e).slice(0, 160) })}`); }
            }
        }
        // A corridor walk that ran while the plan searched ends the walk here: outside the try, so a failed walk fails
        // the quest and is not walked again.
        return arrived(walkedEarly ?? await corridor());
    };
    // reserve: item ids and counts the router may not spend on a teleport (a law-rune farm keeps the runes it farms).
    const stopAsked = opts.stop;
    const travel = async (label: string, to: { x: number; z: number; level?: number; tol?: number }, opts: { reserve?: ReadonlyMap<number, number> } = {}): Promise<void> => {
        await guard(label);
        const target = { x: to.x, z: to.z, level: to.level ?? 0 };
        const tol = to.tol ?? 3;
        const arrived = () => lvl() === target.level && near(target.x, target.z, Math.max(4, tol));
        let routed: { ok: boolean; reason?: string; detail?: string } = { ok: false };
        // The walk fallback routes without the reserve, so a reserved travel routes twice and never falls back.
        for (let attempt = 0; attempt < (opts.reserve ? 2 : 1); attempt++) {
            const t1 = T(), ac = new AbortController();
            routing = true;
            const stopOff = s.onTick(() => { if (stats.died || retreating || sustain.failure() || T() > CAP || stopAsked?.()) ac.abort('quest guard'); });
            try { const [world, { walkFar }] = await Promise.all([getWorld(), loadSweepTravel()]); routed = await walkFar(s, world, target, 150, routeOpts(ac.signal, opts.reserve)); }
            catch (e) { routed = { ok: false, reason: String(e), detail: String(e) }; }
            finally { stopOff(); routing = false; lastCastAt = T(); stats.walkTicks += T() - t1; }
            await guard(label);
            if (routed.ok && arrived()) {
                corridorArrived = true;
                return;
            }
        }
        const here = pos();
        const needsCrossing = here && here.worldZ < 6400 && target.z < 6400 && crossesSea({ x: here.worldX, z: here.worldZ }, target);
        if (!opts.reserve && lvl() === target.level && target.level === 0 && !needsCrossing && here && plainWalkAllowed({ z: here.worldZ }, target)) {
            await walk(label, [{ x: target.x, z: target.z, tol }]);
            return;
        }
        await fail(`travel ${label}: ${routed.detail ?? routed.reason ?? 'not arrived'}`);
    };

    // Talk until ok(); then wait until the dialog closes (3 shut ticks). The NPC list covers about 15 tiles, so the
    // bot walks toward `home` first when the NPC is not in it.
    // The shut door or gate closest to an unreachable target, within 10 tiles of it, and with a route from the player.
    const openDoorNear = async (target: { x: number; z: number }, label: string): Promise<void> => {
        const d = locs().filter((l: any) => /door|gate/i.test(l.name ?? '') && l.reachable !== false && Math.max(Math.abs(l.x - target.x), Math.abs(l.z - target.z)) <= 10
            && (l.optionsWithIndex ?? []).some((o: any) => /^open$/i.test(o.text)))
            .sort((a: any, b: any) => Math.max(Math.abs(a.x - target.x), Math.abs(a.z - target.z)) - Math.max(Math.abs(b.x - target.x), Math.abs(b.z - target.z)))[0];
        if (!d) return;
        console.log(`NOTE ${label}: opening ${d.name} at ${d.x},${d.z}`);
        await opLoc(d, opIndex(d, /^open$/i));
        await waitUntil(s, () => !shutAt(d.x, d.z) || dialogOpen() || stats.died, { timeoutTicks: 3 });
    };
    const planFor = (label: string): readonly PlanToken[] | undefined => process.env.TALK_PLANS === 'off' ? undefined : getTalkPlans()[questId()]?.[label];
    const talk = async (label: string, re: RegExp, pats: RegExp[], ok: () => boolean, home: { x: number; z: number }, maxTicks = 60, stopOpen = false, plan?: readonly PlanToken[], startedMessage?: RegExp, holdOpen?: () => boolean): Promise<void> => {
        await talkTurns(label, re, pats, ok, home, maxTicks, stopOpen, plan, startedMessage, holdOpen);
        await takeOverflow(label);
    };
    const talkTurns = async (label: string, re: RegExp, pats: RegExp[], ok: () => boolean, home: { x: number; z: number }, maxTicks: number, stopOpen: boolean, plan?: readonly PlanToken[], startedMessage?: RegExp, holdOpen?: () => boolean): Promise<void> => {
        const done = (): boolean => ok() && (stopOpen || !dialogOpen());
        for (let i = 0; i < 3; i++) {
            await guard(label);
            if (done()) return;
            if (i > 0) noteRetry('talk', label, i);
            const messagesAtStart = startedMessage ? msgCount(startedMessage) : 0;
            if (!npc(re) && npcMayShow([cheb(home.x, home.z)])) await waitUntil(s, () => !!npc(re) || done(), { timeoutTicks: 3 });
            if (done()) return;
            if (!npc(re)) {
                await walk(`${label} approach`, [{ x: home.x, z: home.z, tol: 5 }]);
                if (done()) return;
            }
            const n = npc(re);
            if (!n) await fail(`${label}: no npc ${re}`);
            overflow.arm(8 * 25 + maxTicks);
            let freshDialog = false;
            for (let k = 0; k < 8 && !freshDialog && !delayedModalOpen() && !done() && !stats.died; k++) {
                await guard(label);
                const blocked0 = msgCount(/can't reach that/i);
                const beforeTalk = startedMessage ? msgCount(startedMessage) : 0;
                const rej0 = Number(st()?.opFeedback?.opRejectedCount ?? 0);
                const clickTick0 = s.tick();
                const hadDialog0 = dialogOpen();
                const seqBefore0 = textSeq;
                const sigBefore0 = hadDialog0 ? dlgSig() : '';
                const tr: any = await talkTo(npc(re) ?? n);
                if (done()) { clearPacedPlan(); activePlanTail = undefined; recording = null; return; }
                if (tr && tr.success === false) {
                    console.log(`WARN talk ${label}: ${tr.reason ?? ""} ${tr.message ?? ""}`);
                    if (!dialogOpen() && npc(re)?.reachable === false) await openDoorNear(npc(re) ?? n, label);
                    continue;
                }
                const sentTick = s.tick();
                const waitedToSend = sentTick > clickTick0;
                const hadDialog = waitedToSend ? dialogOpen() : hadDialog0;
                const seqBefore = waitedToSend ? textSeq : seqBefore0;
                const sigBefore = waitedToSend ? (hadDialog ? dlgSig() : '') : sigBefore0;
                const posKey = () => `${pos()?.worldX},${pos()?.worldZ}`;
                let at0 = posKey(), still = 0;
                let sawClosed = !hadDialog;
                const rejected = (): boolean => Number(st()?.opFeedback?.opRejectedCount ?? 0) > rej0;
                const openedFresh = (): boolean => {
                    if (!dialogOpen()) { sawClosed = true; return false; }
                    if (hadDialog || waitedToSend) {
                        if (s.tick() <= sentTick) return false;
                        if (sawClosed || textSeq > seqBefore) return true;
                        const sig = dlgSig();
                        return !!sig && sig !== sigBefore;
                    }
                    return true;
                };
                for (let w = 0; w < 25 && !openedFresh() && !rejected() && !delayedModalOpen() && !done() && !stats.died; w++) {
                    await waitTicks(s, 1);
                    await guard(label);
                    if (rejected() || openedFresh()) break;
                    if (msgCount(/can't reach that/i) > blocked0) break;
                    const at = posKey();
                    still = at === at0 ? still + 1 : 0;
                    at0 = at;
                    // A fresh acknowledgement can precede the first page by p_delay(2).
                    if (still >= 2 && (still >= 4 || !startedMessage || msgCount(startedMessage) === beforeTalk)) break;
                }
                const intact = talkDialogIntact(s.tick(), sustainAteAt);
                freshDialog = !rejected() && openedFresh() && intact;
                if (done()) { clearPacedPlan(); activePlanTail = undefined; recording = null; return; }
                // Sustain OpHeld closed the modal on the server this tick; wait one tick so SDK sees modal=0 before re-talking.
                if (!intact && !done() && !stats.died) await waitTicks(s, 1);
                // On the live server a player can shut a door that is open on a fresh practice server.
                // The client sends nothing for a target with no route, so no message comes back; the reachable flag says the same.
                if (!freshDialog && (msgCount(/can't reach that/i) > blocked0 || npc(re)?.reachable === false)) await openDoorNear(npc(re) ?? n, label);
            }
            if (!freshDialog && !delayedModalOpen()) { const m: any = npc(re); const p = pos(); console.log(`WARN talk ${label} no dialog: npc ${m?.x},${m?.z} d=${m?.distance} me ${p?.worldX},${p?.worldZ} op=${JSON.stringify(st()?.opFeedback ?? {})}`); }
            // The plan goes out once, on the first open page; converse() answers whatever it leaves. A label uses its
            // recorded plan the first time it runs: a later talk with the same label can be at another stage.
            const first = i === 0 && !plannedLabels.has(label);
            if (freshDialog) plannedLabels.add(label);
            const talkPlan = plan ?? planFor(label);
            const planned = first ? talkPlan : undefined;
            if (planned && freshDialog && talkDialogIntact(s.tick(), sustainAteAt)) {
                activePlanTail = undefined;
                const drain = sendPlan(planned);
                if (drain > 0) {
                    // The plan's last batch reaches the server in tick planSentAt + drain.
                    const lastBatchNext = (): boolean => TALK_EARLY && ok() && dialogOpen() && planLastBatchNext(s.tick(), planSentAt, drain);
                    await waitUntil(s, () => done() || stats.died || retreating || !!sustain.failure() || lastBatchNext(), { timeoutTicks: drain });
                    if (!done() && !stats.died && !retreating && lastBatchNext()) {
                        talkEarly++;
                        console.log(`TALK_EARLY ${label} t${s.tick()} tokens ${planned.length} drain ${drain}`);
                        activePlanTail = undefined; recording = null;
                        // A follow-up talk must target its NPC instead of sending its plan into the previous page.
                        closedAt = s.tick();
                        return;
                    }
                }
            } else {
                activePlanTail = talkPlan ? [...talkPlan] : undefined;
            }
            if (done()) { clearPacedPlan(); activePlanTail = undefined; recording = null; return; }
            recording = TALK_RECORD && first && !planned ? [] : null;
            const started = !!startedMessage && msgCount(startedMessage) > messagesAtStart;
            if ((freshDialog && (dialogOpen() || started)) || talkDelayActive() || !!holdOpen?.() || ok()) {
                let shut = 0;
                try {
                    await converse(pats, () => {
                        shut = (dialogOpen() || talkDelayActive()) ? 0 : shut + 1;
                        // A fresh acknowledgement or mid-dialogue cutscene (if_close + p_delay, e.g. Harold's drinks
                        // or Winelda's teleport) owns the intervening delay. Restart only when the shut budget expires.
                        return done() || talkShutExhausted(shut, !!holdOpen?.(), !!startedMessage && msgCount(startedMessage) > messagesAtStart);
                    }, maxTicks, !stopOpen);
                } finally {
                    activePlanTail = undefined;
                }
            } else {
                activePlanTail = undefined;
            }
            await takeOverflow(label);
            if (ok()) { if (recording?.length) recordedPlans[label] = recording; recording = null; return; }
            recording = null;
        }
        await fail(`talk ${label}`);
    };

    // A loc click that moves the bot (ladder, stairs, door): retried until arrived().
    const climb = async (label: string, find: () => any, re: RegExp, arrived: () => boolean, tries = 4): Promise<void> => {
        await step(label, () => {
            const k = find();
            if (!k) return waitTicks(s, 1);
            return opLoc(k, opIndex(k, re));
        }, arrived, 15, tries);
    };
    // An elemental staff in the pack in place of a spell's runes: the sweep packs the staff and none of the runes it stands
    // in for (packages/workers/src/quest/cast-staff.ts STAFF_CAST_QUESTS). `castsWith` says whether the pack and the worn
    // or packed staff cast a spell of `runes` ([rune id, count] pairs); wieldCastStaff wields the staff when the pack lacks
    // a rune that it stands in for, and returns whether the spell can be cast then. wieldWeaponBack wields the weapon that
    // the staff replaced, before a melee blow.
    const wornIds = (): number[] => s.sdk.getEquipment().filter((i: any) => i.count > 0).map((i: any) => i.id);
    const packIds = (): number[] => inv().map((i: any) => i.id);
    let staffReplaced: number | undefined;
    const castsWith = (runes: readonly (readonly [number, number])[]): boolean => castsWithStaff(runes, cnt, wornIds(), packIds());
    const staffRunes = (): Set<number> => wornStaffRunes(wornIds());
    const wieldStaff = async (id: number): Promise<void> => {
        const before = s.sdk.getEquipment().find((i: any) => i.slot === 3 && i.count > 0)?.id;
        const item: any = inv().find((i: any) => i.id === id);
        if (!item) return;
        await s.bot.equipItem(item);
        await waitUntil(s, () => wornIds().includes(id), { timeoutTicks: 5 });
        if (before !== undefined && staffReplaced === undefined && !wornStaffRunes([before]).size) staffReplaced = before;
        console.log(`QUEST_CAST_STAFF ${JSON.stringify({ staff: id, worn: wornIds().includes(id), replaced: staffReplaced ?? null })}`);
    };
    const wieldCastStaff = async (runes: readonly (readonly [number, number])[]): Promise<boolean> => {
        const id = staffToWield(runes, cnt, wornIds(), packIds());
        if (id !== undefined) await wieldStaff(id);
        return castsWith(runes);
    };
    const wieldWeaponBack = async (): Promise<void> => {
        const id = staffReplaced;
        if (id === undefined || wornIds().includes(id)) return;
        const item: any = inv().find((i: any) => i.id === id);
        if (!item) return;
        await s.bot.equipItem(item);
        await waitUntil(s, () => wornIds().includes(id), { timeoutTicks: 5 });
    };
    // Every rune the spell costs, or a worn staff for it, and the spell's Magic level (packages/workers/src/quest/teleport-runes.ts); short
    // of any, the bot walks to the same spot instead. Monk's Friend leaves 8 law runes beside 1 air: Lumbridge still
    // needs 3 air, and Magic 31, which UnderMyKilt and TrouserSnake (Magic 1) lack.
    const magic = (): number => s.sdk.getState()?.skills?.find((k: any) => k.name === 'Magic')?.level ?? 1;
    let ardyScrollLocked = false;
    // A staff in the pack that casts the spell when wielded, for a spell that the pack and the worn items do not cast.
    const packCastStaff = (comp: string): number | undefined =>
        castable(comp, cnt, wornIds(), magic()) ? undefined : packIds().find((id) => wornStaffRunes([id]).size > 0 && castable(comp, cnt, [id], magic()));
    const canCast = (comp: string): boolean => {
        if (!castable(comp, cnt, wornIds(), magic()) && packCastStaff(comp) === undefined) return false;
        if (comp === 'magic:ardougne_teleport' && ardyScrollLocked) return false;
        return isTeleportUnlocked(comp, questFlags(s.client));
    };
    const teleport = async (label: string, comp: string, x: number, z: number, teleportOpts?: { walkTo?: { x: number; z: number }; noWalkFallback?: boolean }): Promise<void> => {
        const walkFallback = async (reason?: string): Promise<void> => {
            if (teleportOpts?.noWalkFallback) return;
            const dest = teleportOpts?.walkTo ?? { x, z };
            // The sweep's far walk first: hub to hub by the known banks, the Ardougne boats for a target east of the
            // mountain, and the world router for the last leg, which knows the ladders and doors between an upstairs end
            // (the Black Knights' Fortress's first floor, 3029,3505) and the ground. One routed walk from the Barbarian
            // Outpost to Falador (410 tiles) ran out its plan budget. The router casts the teleports the account can
            // (Lumbridge Teleport on the way to Varrock), so a landing by Lumbridge during the walk is not a respawn.
            // A death, the retreat threshold, a sustain failure or the tick cap abort the walk between and inside its
            // legs, and guard() then acts on them as after any walk.
            await guard(label);
            let routed: { ok: boolean; reason?: string };
            routing = true;
            const ac = new AbortController();
            const stopOff = s.onTick(() => { if (stats.died || retreating || sustain.failure() || T() > CAP) ac.abort('quest guard'); });
            try { const [world, { walkFar }] = await Promise.all([getWorld(), loadSweepTravel()]); routed = await walkFar(s, world, { x: dest.x, z: dest.z, level: 0 }, 150, routeOpts(ac.signal)); }
            finally { stopOff(); routing = false; lastCastAt = T(); }
            console.log(`QUEST_TELEPORT_WALK ${JSON.stringify({ label, to: { x: dest.x, z: dest.z }, ok: routed.ok, reason: routed.ok ? undefined : routed.reason, at: pos() && { x: pos()!.worldX, z: pos()!.worldZ, level: pos()!.level } })}`);
            await guard(label);
            if (routed.ok && near(dest.x, dest.z, 6)) return;
            // walkPath keeps to one floor: from upstairs (Juliet's room, 3158,3425,1) take the nearest way down first.
            for (let i = 0; i < 3 && lvl() > 0; i++) {
                const from = lvl();
                const down = findLoc(l => l.distance <= 20 && (l.optionsWithIndex ?? []).some((o: any) => /climb-down/i.test(o.text)));
                if (!down) await fail(`${label}: no way down from level ${from}`);
                // bot.interactLoc opens a shut door on the way to the stairs.
                await s.bot.interactLoc(down, down.optionsWithIndex.find((o: any) => /climb-down/i.test(o.text)).opIndex);
                await waitUntil(s, () => lvl() < from, { timeoutTicks: 30 });
            }
            const refusal = reason ?? teleportRefusal(comp, magic(), cnt(563)) ?? 'short of a rune';
            await walk(`${label} (walk, ${refusal})`, [{ x: dest.x, z: dest.z, tol: 4 }]);
        };
        if (!canCast(comp)) {
            await walkFallback();
            return;
        }
        const staff = packCastStaff(comp);
        if (staff !== undefined) await wieldStaff(staff);
        const xp0 = s.sdk.getState()?.skills?.find((k: any) => k.name === 'Magic')?.experience ?? 0;
        const unlearnt0 = comp === 'magic:ardougne_teleport' ? msgCount(/haven't learnt how to cast/i) : 0;
        const unlearnt = () => comp === 'magic:ardougne_teleport' && msgCount(/haven't learnt how to cast/i) > unlearnt0;
        // A rejected op can belong to the prayer guard. Only retry when the law rune stays in the pack.
        steps++;
        try {
            await castUntilLanded(s, comp, () => near(x, z, 6),
                () => unlearnt() || stats.died || retreating || !!sustain.failure(), async attempt => {
                    await guard(label);
                    if (attempt) noteRetry('step', label, attempt);
                    lastCastAt = T();
                });
            await guard(label);
        } finally { steps--; }
        if (!near(x, z, 6)) {
            if (!unlearnt()) await fail(`step ${label}`);
            ardyScrollLocked = true;
            await walkFallback('Plague City scroll unread');
            return;
        }
        // The landing names the spell the click cast: a Magic XP gain with the player elsewhere is another teleport's.
        const xp1 = s.sdk.getState()?.skills?.find((k: any) => k.name === 'Magic')?.experience ?? 0;
        console.log(`QUEST_TELEPORT ${JSON.stringify({ label, comp, component: componentId(comp), to: { x, z }, at: pos() && { x: pos()!.worldX, z: pos()!.worldZ, level: pos()!.level }, magicXp: xp1 - xp0 })}`);
    };
    // Casts only with the runes above the quest keep (keepForQuest) and only to a landing nearer to `dest`: a leg that a spare
    // set shortens. Returns whether the account landed.
    const spareCast = async (label: string, comp: string, landing: { x: number; z: number }, dest: { x: number; z: number }): Promise<boolean> => {
        if (!castable(comp, countAboveKeep(cnt, questKeep), wornIds(), magic()) || !canCast(comp) || !nearer(landing, dest)) return false;
        await teleport(label, comp, landing.x, landing.z, { noWalkFallback: true });
        return near(landing.x, landing.z, 6);
    };
    // Opens the shut door on tile (x, z) on the bot's level; nothing if it is open. walkPath does not see every
    // door (a diagonal door, a door the SDK plan never crosses), so a quest names its doors by tile.
    const shutAt = (x: number, z: number): any => findLoc(l => l.x === x && l.z === z && (l.optionsWithIndex ?? []).some((o: any) => /^open$/i.test(o.text)));
    const openDoor = async (label: string, x: number, z: number): Promise<void> => {
        if (!shutAt(x, z)) return;
        await step(label, () => { const d = shutAt(x, z); return d ? opLoc(d, opIndex(d, /^open$/i)) : undefined; }, () => !shutAt(x, z), 12, 4);
    };
    // Client-routed walk click (the client routes round walls but not through shut doors), retried until near.
    const dash = async (label: string, x: number, z: number, tol = 1, ticks = 30): Promise<void> => {
        const t1 = T();
        await step(label, () => s.direct({ type: 'walkTo', x, z, running: true, reason: 'SDK' }), () => near(x, z, tol), ticks, 3);
        stats.walkTicks += T() - t1;
    };
    const exitManor = async () => {
        // The stair landing is behind the closed corridor door. Only the crypt side has a direct click.
        if ((pos()?.worldX ?? 0) < 3114) await walk('to east wing door', [{ x: 3118, z: 3356, tol: 0 }]);
        else await dash('to east wing door', 3118, 3356, 0);
        await openDoor('east wing door', 3119, 3356);
        await dash('to manor east exit', 3122, 3360, 0);
        // The door animation first puts the player on 3123,3360. Hand off only on the outside tile.
        await step('manor east door', () => { const d = findLoc(l => l.id === 136 && l.x === 3123 && l.z === 3360); return d ? opLoc(d, 1) : waitTicks(s, 1); }, () => near(3123, 3361, 0), 10, 4);
    };

    // A bow account wields the bow and the arrows in its pack before a fight the quest script runs itself (Prince Ali's
    // jail guard, Hazeel Cult's Alomone): at a low Attack its hands cut nothing down. The sweep brings them as
    // QUEST_ARROWS; a pack without them wields nothing and the fight goes on as it stands. A bow with no arrow left in
    // the quiver or the pack is no weapon.
    const bowKit = () => rangedKit([...s.sdk.getEquipment(), ...(st()?.inventory ?? [])],
        st()?.skills?.find((k: any) => k.name === 'Ranged')?.baseLevel, 1);
    const wieldBow = async (kit = bowKit()): Promise<void> => {
        if (!kit) return;
        const worn = () => s.sdk.getEquipment().map((i: any) => i.id);
        for (const id of [kit.bow, kit.arrows]) {
            if (worn().includes(id)) continue;
            const item: any = (st()?.inventory ?? []).find((i: any) => i.id === id);
            if (!item) throw Error('Missing ranged item ' + id);
            await s.bot.equipItem(item);
            if (!await waitUntil(s, () => worn().includes(id), { timeoutTicks: 5 })) throw Error('Could not equip ranged item ' + id);
        }
    };
    // One blow at an NPC in a fight the quest script runs itself, with the kit the account fights with: a bow in the pack
    // or worn is wielded and the Attack option clicked; without one, a strike spell the pack's runes allow is cast at the
    // cast rate (five ticks, player_magic.rs2) with the staff wielded; with neither, the Attack option alone. The sweep
    // brings the bow and QUEST_ARROWS, or the staff and QUEST_CASTS' runes, for a Ranged-over-Attack or Magic-over-Attack
    // account. A ranged or melee blow repeats on its own; a cast does not, so the caller calls again each few ticks.
    let lastStrikeAt = -Infinity;
    const strikeKit = (): MagicKit | null => {
        const magic = st()?.skills?.find((k: any) => k.name === 'Magic')?.baseLevel ?? 1;
        // The runes that the quest keeps for a later step are no ammunition: a Fire Strike at a druid took the mind rune of
        // the Legends' Quest rune wall.
        const held = new Map<number, number>();
        for (const i of [...(st()?.inventory ?? []), ...s.sdk.getEquipment()] as any[]) held.set(i.id, (held.get(i.id) ?? 0) + i.count);
        return magicKit([...held].map(([id, count]) => ({ id, count: count - (questKeep?.get(id) ?? 0) })).filter(i => i.count > 0), magic, 1);
    };
    const attackNpc = async (n: any, opts?: { keepTarget: boolean }) => {
        if (isDyingNpc(n)) return;
        const worn = () => s.sdk.getEquipment().map((i: any) => i.id);
        const bow = bowKit();
        const kit = bow ? null : strikeKit();
        if (kit) {
            if (kit.staff !== undefined && !worn().includes(kit.staff)) { const staff = (st()?.inventory ?? []).find((i: any) => i.id === kit.staff); if (staff) { await s.bot.equipItem(staff); await waitUntil(s, () => worn().includes(kit.staff!), { timeoutTicks: 5 }); } }
            if (T() - lastStrikeAt < 5) return;
            lastStrikeAt = T();
            await s.direct({ type: 'spellOnNpc', npcIndex: n.index, spellComponent: componentId(kit.component), reason: 'SDK' });
            return;
        }
        if (opts?.keepTarget && engaged(n)) return;
        if (bow) await wieldBow(bow);
        return s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: n.optionsWithIndex?.find((o: any) => /attack/i.test(o.text))?.opIndex ?? 2, reason: 'SDK' });
    };
    // One blow at a foe of a fire quest (Tree Gnome Village, The Grand Tree, Fight Arena), called each tick: the
    // strongest fire spell the pack casts (fireCast), one cast every five ticks; with no such runes (a melee account,
    // fireMelee: the sweep packs none), the Attack option, clicked again when the player is not on this foe and every
    // five ticks. Returns the blow sent, or undefined on a tick with none.
    let lastFireAt = -Infinity;
    const fireBlow = async (n: any): Promise<'cast' | 'melee' | undefined> => {
        if (isDyingNpc(n)) return undefined;
        const comp = fireCast(s.sdk.getSkill('Magic')?.level ?? 1, has, s.sdk.getEquipment().map((i: any) => i.id));
        if (comp) {
            if (T() - lastFireAt < 5) return undefined;
            lastFireAt = T();
            await s.direct({ type: 'spellOnNpc', npcIndex: n.index, spellComponent: componentId(comp), reason: 'SDK' });
            return 'cast';
        }
        const c = pos()?.combat;
        if (c?.inCombat && c.targetIndex === n.index && T() - lastFireAt < 5) return undefined;
        lastFireAt = T();
        await attack(n);
        return 'melee';
    };
    // Before a melee fight of an account whose build has a level cap (a Defence 1 account): the style of the wielded
    // weapon, or of the bare hands, that gives its XP to Strength and Hitpoints only (giantStyle). The engine keeps one
    // style index for every weapon tab, so a fight needs this call after each change of the weapon.
    // Only the quest melee helper can fall back to Attack for a maxed melee account.
    // The same for any one skill: `styleOnly(label, 'Ranged')` sets the bow style that trains only Ranged (rapid), so a
    // fight gives no Defence XP from the long range style.
    const selectStyle = async (label: string, skill: string, questMelee: boolean): Promise<void> => {
        const tab = () => st()?.combatStyle;
        const wielded = (): string => s.sdk.getEquipment().find((i: any) => i.slot === 3)?.name || 'Unarmed';
        await waitUntil(s, () => !!tab()?.known && tab()?.weaponName === wielded(), { timeoutTicks: 10 });
        const { giantStyle, questStrengthStyle } = await loadCombat();
        let style: ReturnType<typeof giantStyle>;
        try {
            if (tab()?.weaponName !== wielded()) throw Error(`combat tab shows ${tab()?.weaponName}, wielded ${wielded()}`);
            style = questMelee ? questStrengthStyle(tab(), k => s.sdk.getSkill(k)?.baseLevel ?? 0) : giantStyle(tab(), skill);
        } catch (e) { return fail(`${label}: no ${skill}-only style: ${e instanceof Error ? e.message : String(e)}`); }
        const set = () => { const c = tab(); return !!c?.known && c.currentStyle === style.index && c.weaponName === style.weapon; };
        if (!await setCombatStyleSeen(s, () => s.sdk.sendSetCombatStyle(style.index), set)) await fail(`${label}: style ${style.name} of ${style.weapon} unobserved`);
        console.log(`STYLE ${label} ${style.weapon} ${style.index} ${style.name} ${T()}`);
    };
    const styleOnly = (label: string, skill: string): Promise<void> => selectStyle(label, skill, false);
    const strengthStyle = (label: string): Promise<void> => selectStyle(label, 'Strength', true);
    // The quest stage to start from: the script's own env override (a debug preset), else the stage that the quest sweep
    // read from the journal of a started quest (packages/workers/src/quest/resume.ts), else 0.
    const stageFrom = (env: string): number => {
        const raw = process.env[env] ?? (s as { questFrom?: number }).questFrom ?? 0;
        const from = Number(raw);
        if (!Number.isSafeInteger(from) || from < 0) throw Error(`Invalid ${env}: ${raw}`);
        return from;
    };
    // The same for a script whose stages have names: the env override is a name, the sweep's stage an index in names.
    const stageName = <T extends string>(env: string, names: readonly T[]): T => {
        const raw = process.env[env];
        if (raw !== undefined) {
            if (!names.includes(raw as T)) throw Error(`Invalid ${env}: ${raw}`);
            return raw as T;
        }
        const at = (s as { questFrom?: number }).questFrom ?? 0;
        const name = names[at];
        if (name === undefined) throw Error(`Invalid ${env} stage index: ${at}`);
        return name;
    };
    const prayerGuardOn = (): boolean => process.env.PRAYER_GUARD !== '0';
    const protectPrayer = (prayerIndex: number, mode?: ProtectMode): { release(): void } =>
        prayerGuardOn() ? protectSessionPrayer(s.sdk, prayerIndex, mode) : { release() {} };
    const holdPrayer = (): { release(): void } =>
        prayerGuardOn() ? holdSessionPrayer(s.sdk) : { release() {} };
    const waitContact = (ticks: number, ok: () => boolean = () => false): Promise<boolean> => {
        const startTick = s.tick();
        const hadDialog = dialogOpen();
        const seqBefore = textSeq;
        const sigBefore = hadDialog ? dlgSig() : '';
        let sawClosed = !hadDialog;
        const fresh = (): boolean => {
            const open = dialogOpen();
            if (!open) { sawClosed = true; return false; }
            return contactDialogFresh({
                hadDialog,
                dialogOpen: open,
                tick: s.tick(),
                startTick,
                sawClosed,
                textSeq,
                seqBefore,
                sig: dlgSig(),
                sigBefore,
            });
        };
        return waitNpcContact({
            at: () => `${pos()?.worldX},${pos()?.worldZ},${pos()?.level}`,
            reached: () => fresh() || ok() || stats.died || retreating || T() > CAP,
            tick: async () => { await waitTicks(s, 1); await guard('npc contact'); },
        }, ticks);
    };
    return {
        stageFrom, stageName,
        waitNpcContact: waitContact,
        s, st, pos, engaged, fighting, inv, hp, xp, cnt, has, slot, cheb, near, nearer, lvl, dialogOpen, sawText, msgCount, T, stats, milestone, dispose, strengthStyle, styleOnly,
        prayerGuardOn, protectPrayer, holdPrayer, holdStop: stopHolds.start,
        blockDoor, guard, planLowHp, fail, end, gains, detail, opLoc, locs, findLoc, locAt, opIndex, npc, ownNpc, talkTo, refusal, attack, useOnLoc, useOnNpc, useOnItem, useOnObj,
        step, sendUntil, converse, sendPlan, planFor, walk, travel, keepForQuest, keptForQuest, talk, overflow, takeOverflow, climb, teleport, spareCast, canCast, openDoor, shutAt, dash, exitManor, wieldBow, attackNpc, fireBlow, fightReady,
        castsWith, staffRunes, wieldCastStaff, wieldWeaponBack, meal, food: FOOD as readonly number[],
        waitTicks: async (n: number) => { const until=s.tick()+n;if(n>0)await waitUntil(s,()=>s.tick()>=until||stats.died||retreating||T()>CAP,{timeoutTicks:n,signal:sustain.aborted});await guard('wait'); },
        feedTo,
        waitUntil: async (f: () => boolean, ticks: number) => {const reached=await waitUntil(s, () => f() || stats.died||retreating||T()>CAP, { timeoutTicks: ticks,signal:sustain.aborted });await guard('wait condition');return reached;},
    };
}

/** The answers of the server to an attack on the NPC of another player (own-npc.ts classifyLegendsFightRefusal). */
const NPC_REFUSED = /not after you|not your (?:opponent|enemy|chompy bird)|someone else's prey|someone else is (?:already )?fighting that/i;

/** A spot farther than this many tiles gets no wait for its NPC to show (talk's bound before waitNpcContact). */
export const NPC_SHOW_TILES = 15;

/**
 * Whether a short wait for an NPC that the state does not show yet can find it: only when one of its spots is within
 * NPC_SHOW_TILES (the NPC list can fill a tick late, after a climb). For a far NPC the wait finds nothing and costs its
 * whole bound before the walk (dig-site, bench extra:dig-sweep-kharid-opal-kit: 3 such waits of 3 ticks each a seed).
 */
export function npcMayShow(spotDistances: readonly number[]): boolean {
    return spotDistances.length === 0 || spotDistances.some(d => d <= NPC_SHOW_TILES);
}

/** The still ticks after which an op on an NPC with no dialog counts as missed (waitNpcContact). */
export const CONTACT_STILL_TICKS = 3;

/**
 * Whether an open dialog observed during waitNpcContact is a fresh dialog from the newly sent NPC interaction
 * rather than a stale page left open by the previous NPC (e.g. Dig Site student sample/tip handoffs).
 */
export function contactDialogFresh(i: {
    hadDialog: boolean;
    dialogOpen: boolean;
    tick: number;
    startTick: number;
    sawClosed: boolean;
    textSeq: number;
    seqBefore: number;
    sig: string;
    sigBefore: string;
}): boolean {
    if (!i.dialogOpen) return false;
    if (!i.hadDialog) return true;
    if (i.tick <= i.startTick) return false;
    return i.sawClosed || i.textSeq > i.seqBefore || (!!i.sig && i.sig !== i.sigBefore);
}

/**
 * The wait after an op on an NPC (a talk, an item used on it): it ends at reached() (the dialog, or the caller's own
 * check), or once the player has stood still CONTACT_STILL_TICKS ticks with neither. A wandering NPC, such as a Digsite
 * student, steps off the tile that the walk aimed at. The player stops there and no dialog comes, so the caller sends
 * the op again at once instead of at the timeout (route chain 50291468678 seed 7: 10 still ticks at 3349,3411).
 */
export async function waitNpcContact(d: { at(): string; reached(): boolean; tick(): Promise<void> }, timeoutTicks: number): Promise<boolean> {
    let at0 = d.at(), still = 0;
    for (let w = 0; w < timeoutTicks && !d.reached(); w++) {
        await d.tick();
        const at = d.at();
        still = at === at0 ? still + 1 : 0;
        at0 = at;
        if (still >= CONTACT_STILL_TICKS) break;
    }
    return d.reached();
}

// The router reserve of a walk: for each item, the larger of the quest keep (keepForQuest) and the call's own reserve.
export const TALK_SHUT_TICKS = 3;
export const TALK_HOLD_OPEN_SHUT_TICKS = 14;
/** Whether `talk()` should treat a closed chatbox as an ended dialogue and re-click the NPC. */
export function talkShutExhausted(shut: number, holdOpen: boolean, started: boolean): boolean {
    return shut >= (holdOpen ? TALK_HOLD_OPEN_SHUT_TICKS : TALK_SHUT_TICKS) && !started;
}

export function mergeKeep(...keeps: ReadonlyArray<ReadonlyMap<number, number> | undefined>): ReadonlyMap<number, number> | undefined {
    const out = new Map<number, number>();
    for (const keep of keeps) for (const [id, n] of keep ?? []) if (n > 0) out.set(id, Math.max(out.get(id) ?? 0, n));
    return out.size ? out : undefined;
}

// The journal reader lives in core: the quest sweep reads the stage of a started quest before the script runs.
export { readQuestJournalStage, type JournalQuestReader } from '../../packages/core/src/quest-journal';

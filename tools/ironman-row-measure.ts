// The row measure of tools/ironman-stage-review.ts --measure: where the ticks of one plan row go, read tick by tick
// from tick records (packages/core/src/tick-record.ts). Each tick of a row gets one phase from the state and the
// commands of the record, in this order:
//   bank      the bank is open                      shop      a shop is open
//   combat    the player is in combat
//   action    a skill gave XP and the player did not jump (lighting a fire steps one tile and can open a level-up dialog)
//   dialogue  a dialog is open
//   travel    the player moved (a jump of more than 2 tiles or a level change is a teleport, ladder or stair)
//   action    also: the inventory changed, or an animation played
//   (world)   with none of these, a loc within LOC_NEAR tiles changed in place (a door, gate or stair op runs the tick
//             after arrival), or a server message came (a server script: a drink, a boat trip). The tick takes the
//             phase of the effect nearest to it.
// A tick with none of these is idle, in one of four kinds:
//   timer     inside a delay the server sets: the next effect came with no new command (a gather loop such as
//             mining.rs2:77 `%action_delay = map_clock + $mining_rate`, or the delay of a teleport). The tick goes to
//             the phase of that loop or command. TIMER_RULES cites the rule of each skill.
//   bot wait  the last command had its effect and the bot sent nothing: the phase `wait` (waits online)
//   respawn   a bot wait for the target of the next command (an npc, a loc or a ground item) that was not in view and
//             appears: the phase `wait`, a wait on the world that code cannot cut
//   script    a bot wait inside a server script that holds the player (p_delay, then a teleport or forcemove, such as
//             the cutscenes of quest_arena): the phase `wait`, which code cannot cut. See serverScripts. A practice
//             record holds player.delayed (patches/rs-sdk.md 15): an idle tick after a delayed state is a script wait.
//   rest      the last command was refused, or had no effect for longer than a server delay: the command's phase
// Waits offline are the wall time between the sessions of an attempt: they cost no board ticks.
//
// Floors (the least ticks the game rules allow), per phase:
//   travel    for each walk between jumps, its steps / 2 tiles per tick (run), rounded up. The steps are the shortest
//             path of the route data (vendor/rs-sdk/sdk/pathfinding.ts findLongPath), but never more than the steps the
//             player took (a door the pathfinder holds shut can make its path longer) and never less than the
//             Chebyshev distance. Each jump with the timer ticks before it counts as seen.
//   action    rewards x k: k is the least gap between two XP rewards of the skill seen in the span (the server delay)
//   dialogue  one tick for each dialog page: a page shows for one tick at least
//   wait      0: no rule makes the bot wait
//   bank, shop, combat: no rule floor here; the least ticks of any attempt measured, labelled "best seen"
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { jailPickBranch, MINDER_CALL_TILE, minderInSight, type PatrolGuardState } from '../packages/workers/src/quest/mm-helpers';

export type Phase = 'travel' | 'bank' | 'shop' | 'dialogue' | 'combat' | 'action' | 'wait';
export const PHASES: readonly Phase[] = ['travel', 'bank', 'shop', 'dialogue', 'combat', 'action', 'wait'];
export type IdleKind = 'timer' | 'botWait' | 'rest' | 'respawn' | 'script' | 'rule';

/** The server rule of the action delay of each skill (vendor/rs-sdk/server/content/scripts/...). */
export const TIMER_RULES: Record<string, string> = {
    Mining: 'skill_mining/scripts/mining.rs2:77 %action_delay = map_clock + $mining_rate (the pickaxe)',
    Runecraft: 'skill_runecraft/scripts/runecraft.rs2:44 p_delay(1), :99 p_delay(3)',
    Woodcutting: 'skill_woodcutting/scripts/woodcut.rs2:59 %action_delay = map_clock + 3',
    Fishing: 'skill_fishing/scripts/fishing_spots/freshfish.rs2:38 %action_delay = map_clock + 4',
    Firemaking: 'skill_firemaking/scripts/firemaking.rs2:59 +3, :62 +4',
    Fletching: 'skill_fletching/scripts/cut_logs.rs2:84 %action_delay = map_clock + 2',
    Cooking: 'skill_cooking/scripts/cooking.rs2:172 p_delay(1)',
    Smithing: 'skill_smithing/scripts/smithing/smithing.rs2:272 p_delay(1), :286 p_delay(2)',
    Thieving: 'skill_thieving/scripts/thieving.rs2:49 %action_delay = map_clock + $stun_ticks',
};

/** The ready margin of a phase above its floor: max(10% of the floor, 20 ticks). */
export const READY_MARGIN = 0.1;
export const READY_MARGIN_TICKS = 20;

/** The longest server delay this measure accepts as a timer: no action delay of TIMER_RULES is longer. */
export const MAX_TIMER_TICKS = 8;

interface Snap {
    x: number; z: number; level: number; anim: number; run: number; players: number;
    xp: Map<string, number>; inv: string; bank: boolean; shop: boolean; dialog: string | null; combat: boolean;
    /** The page that waits for the bot: its text, options, component texts and client page id; null while closed or
     * after a continue click (isWaiting). */
    page: string | null;
    messages: string[];
    /** The locs within LOC_NEAR tiles (id@x,z), the npcs in view (index to tile), and the ground items in view (id@x,z). */
    near: string; locs: Set<string>; npcs: Map<number, { x: number; z: number }>; items: Set<string>;
    /** The tiles of the npcs in view that a quest rule checks (RULE_NPCS). */
    ruleNpcs: { name: string; x: number; z: number; tileX: number; tileZ: number }[];
    /** A greegree is worn: the Monkey's Aunt ignores a monkey (quest_mm.rs2:1168-1172). */
    greegree: boolean;
    /** The QUEST_TIMERS entry whose page is open (its line is in the dialog text or a component), or -1. */
    questTimer: number;
    /** player.delayed: the engine refuses a command next tick (a server script holds the player). Only the practice server sends it. */
    delayed?: boolean;
}

/** The target of a command: an npc index, a loc or a ground item (the command's own fields). */
export interface Target { npc?: number; loc?: string; item?: string }

export interface Command { t: number; i: number; type: string; ok: boolean | null; message: string; running?: boolean; target?: Target }

export interface Tick {
    t: number; phase: Phase; idle?: IdleKind; jump: boolean; moved: number; x: number; z: number; level: number;
    run: number; players: number; xpSkill?: string; page: boolean; messages: string[];
    /** The skill of the reward run an action tick belongs to (loopTicks). */
    skill?: string;
    /** A tick whose only effect is the world's: a loc next to the player changed, or a server message came. */
    world?: 'loc' | 'message';
    /** A timer tick of the action delay that the last action set (engineGaps). */
    engine?: boolean;
    /** The quest rule of a `rule` tick (ruleWaits). */
    rule?: string;
    /** The state of the tick before said player.delayed: the engine refused any command in this tick. */
    held?: boolean;
}

export interface Span {
    source: string; account: string; row: string; file: string; from: number; to: number;
    /** The session logged in inside this row (its record starts in the row). */
    login: boolean; startedAt: number; endedAt?: number;
    /** The steps of the row that started in this span (plan-row-live.ts runStep marks): the step and its first tick. */
    steps?: { step: string; from: number }[];
    ticks: Tick[]; commands: Command[]; packets: Map<number, number[]>;
}

const DEFINITE: Record<string, Phase> = {
    walkTo: 'travel', bankDeposit: 'bank', bankWithdraw: 'bank', shopBuy: 'shop', shopSell: 'shop', closeShop: 'shop',
    talkToNpc: 'dialogue', clickDialogOption: 'dialogue', submitCountDialog: 'dialogue',
    setCombatStyle: 'combat', setSpecialAttack: 'combat', spellOnNpc: 'combat', spellOnPlayer: 'combat', interactPlayer: 'combat',
};

/** A loc this close to the player that changes in a tick with no other effect is the effect of an op (a door opens). */
export const LOC_NEAR = 3;

/** Server messages that say a command failed: they are no effect. */
const FAIL_MESSAGE = /^(I can't reach that|Nothing interesting happens|You can't|I can't)/i;

const objKey = (id: unknown, x: unknown, z: unknown) => `${id}@${x},${z}`;

/** The target of a command line (`a` line of a tick record). */
export function commandTarget(a: any): Target | undefined {
    if (typeof a?.npcIndex === 'number') return { npc: a.npcIndex };
    if (typeof a?.locId === 'number') return { loc: objKey(a.locId, a.x, a.z) };
    if (typeof a?.itemId === 'number' && typeof a?.x === 'number' && /pickup|GroundItem/i.test(String(a.type))) return { item: objKey(a.itemId, a.x, a.z) };
    return undefined;
}

const inView = (s: Snap, t: Target) => (t.npc !== undefined && s.npcs.has(t.npc)) || (t.loc !== undefined && s.locs.has(t.loc)) || (t.item !== undefined && s.items.has(t.item));

function snapOf(s: any, prev: Snap | null, prior: Record<string, unknown> | null): Snap {
    const p = s.player ?? {};
    const px = Number(p.worldX ?? prev?.x ?? 0), pz = Number(p.worldZ ?? prev?.z ?? 0);
    const locs = ((s.nearbyLocs ?? []) as any[]);
    // Delta lines replace entire collections. Share the derived indexes while their source is unchanged.
    const xp = prev && s.skills === prior?.skills ? prev.xp : new Map<string, number>();
    if (xp !== prev?.xp) {
        for (const k of (s.skills ?? []) as any[]) if (k?.name) xp.set(k.name, Number(k.experience ?? k.xp ?? 0));
    }
    const msgs = (s.gameMessages ?? []) as any[];
    return {
        x: Number(p.worldX ?? prev?.x ?? 0), z: Number(p.worldZ ?? prev?.z ?? 0), level: Number(p.level ?? prev?.level ?? 0),
        anim: Number(p.animId ?? -1), run: Number(p.runEnergy ?? 100), players: Array.isArray(s.nearbyPlayers) ? s.nearbyPlayers.length : 0,
        xp, inv: prev && s.inventory === prior?.inventory ? prev.inv : JSON.stringify(((s.inventory ?? []) as any[]).map(i => [i.slot, i.id, i.count])),
        bank: !!s.bank?.isOpen, shop: !!s.shop?.isOpen,
        dialog: s.dialog?.isOpen ? JSON.stringify([s.dialog.text ?? '', (s.dialog.options ?? []).map((o: any) => o?.text ?? o)]) : null,
        // A ~mesbox page (chat.rs2 mesbox_page) shows its lines in components: the dialog text is empty and the option
        // is "Click here to continue" on each page, and two pages can repeat a line ("And wait...", quest_arthur.rs2:15-16),
        // so the client page id tells them apart.
        page: s.dialog?.isOpen && !s.dialog.isWaiting
            ? JSON.stringify([s.dialog.text ?? '', (s.dialog.options ?? []).map((o: any) => o?.text ?? o), ((s.dialog.allComponents ?? []) as any[]).map(c => c?.text ?? '').filter(Boolean), s.dialog.pageId ?? null])
            : null,
        combat: !!p.combat?.inCombat,
        // Server messages only: a message with a sender is another player's chat.
        messages: prev && s.gameMessages === prior?.gameMessages ? prev.messages : msgs.filter(m => !m?.sender).map(m => `${m?.tick ?? ''}:${String(m?.text ?? '')}`),
        near: prev && s.nearbyLocs === prior?.nearbyLocs && px === prev.x && pz === prev.z ? prev.near : locs.filter(l => Math.max(Math.abs(l.x - px), Math.abs(l.z - pz)) <= LOC_NEAR).map(l => objKey(l.id, l.x, l.z)).sort().join(' '),
        locs: prev && s.nearbyLocs === prior?.nearbyLocs ? prev.locs : new Set(locs.map(l => objKey(l.id, l.x, l.z))),
        npcs: prev && s.nearbyNpcs === prior?.nearbyNpcs ? prev.npcs : new Map(((s.nearbyNpcs ?? []) as any[]).filter(n => typeof n?.index === 'number').map(n => [n.index as number, { x: Number(n.x), z: Number(n.z) }])),
        items: prev && s.groundItems === prior?.groundItems ? prev.items : new Set(((s.groundItems ?? []) as any[]).map(i => objKey(i.id, i.x, i.z))),
        ruleNpcs: prev && s.nearbyNpcs === prior?.nearbyNpcs ? prev.ruleNpcs : ((s.nearbyNpcs ?? []) as any[]).filter(n => RULE_NPCS.has(n?.name)).map(n => ({ name: String(n.name), x: Number(n.x), z: Number(n.z), tileX: Number(n.tileX ?? n.x), tileZ: Number(n.tileZ ?? n.z) })),
        greegree: ((s.equipment ?? []) as any[]).some(e => GREEGREES.has(e?.id)),
        questTimer: s.dialog?.isOpen ? questTimerOf([s.dialog.text ?? '', ...((s.dialog.allComponents ?? []) as any[]).map(c => c?.text ?? '')]) : -1,
        ...(typeof p.delayed === 'boolean' ? { delayed: p.delayed } : {}),
    };
}

/**
 * Rebuilds the state of a record from its delta lines, one line at a time, and keeps the snapshot of a published tick
 * only when `keep(t)`. A streamed record (ironman-stage-review.ts forEachRecordLine) keeps one state, not its lines.
 */
export function stateFolder(keep: (t: number) => boolean = () => true): { add(line: any): void; states: Map<number, Snap> } {
    const states = new Map<number, Snap>();
    let state: Record<string, unknown> = {};
    let prior: Record<string, unknown> | null = null;
    let last: Snap | null = null;
    return {
        states,
        add(l: any): void {
            if (l.k !== 's' && l.k !== 'p') return;
            state = { ...state, ...(l.d ?? {}) };
            for (const k of l.x ?? []) delete state[k];
            if (l.k === 's' && typeof l.t === 'number' && keep(l.t)) {
                last = snapOf(state, last, prior);
                prior = state;
                states.set(l.t, last);
            }
        },
    };
}

/** The state of every published tick of a record, rebuilt from its delta lines. */
function snaps(lines: readonly any[]): Map<number, Snap> {
    const folder = stateFolder();
    for (const l of lines) folder.add(l);
    return folder.states;
}

export interface RowSpan { row: string | null; from: number; to: number; login: boolean; steps?: { step: string; from: number }[] }

/**
 * The row spans of a record: from each row mark (`m` line, or meta.row at its start) to the next mark of another row or
 * the end. A step mark (`m` with a step) of the open row stays in its span.
 */
export function rowSpans(lines: readonly any[]): RowSpan[] {
    const meta = lines.find(l => l.k === 'meta') ?? {};
    const end = lines.find(l => l.k === 'end');
    const last = Math.max(0, ...lines.map(l => (typeof l.t === 'number' ? l.t : 0)));
    const stop = typeof end?.t === 'number' ? end.t : last;
    const marks = lines.filter(l => l.k === 'm');
    const out: RowSpan[] = [];
    // A record of a fresh session starts at tick 1; a record that a later step of a session opens starts at its tick.
    const first = Math.min(...lines.filter(l => (l.k === 's' || l.k === 'p') && typeof l.t === 'number').map(l => l.t as number));
    let row: string | null = typeof meta.row === 'string' ? meta.row : null, from = Number.isFinite(first) ? Math.max(0, first - 1) : 0, login = first <= 2;
    let steps: { step: string; from: number }[] = [];
    const close = (to: number) => out.push({ row, from, to, login, ...(steps.length ? { steps } : {}) });
    for (const m of marks) {
        if (m.step && m.row === row) { steps.push({ step: String(m.step), from: m.t }); continue; }
        if (m.t > from || row !== null) close(m.t);
        row = m.row; from = m.t; login = false; steps = m.step ? [{ step: String(m.step), from: m.t }] : [];
    }
    close(stop);
    return out.filter(s => s.to > s.from || s.row !== null);
}

/** The phase of the ticks and commands of one row span of a record. */
export function measureSpan(lines: readonly any[], from: number, to: number, info: Omit<Span, 'ticks' | 'commands' | 'packets' | 'from' | 'to'>, states = snaps(lines)): Span {
    const results = new Map<number, any>(lines.filter(l => l.k === 'r').map(l => [l.i, l.r]));
    const commands: Command[] = lines.filter(l => l.k === 'a' && l.t >= from && l.t < to).map(l => {
        const r = results.get(l.i);
        const target = commandTarget(l.a);
        return { t: l.t, i: l.i, type: String(l.a?.type ?? 'unknown'), ok: r === undefined ? null : r?.success !== false, message: String(r?.message ?? ''), ...(l.a?.running !== undefined ? { running: !!l.a.running } : {}), ...(target ? { target } : {}) };
    });
    const packets = new Map<number, number[]>();
    for (const l of lines) if (l.k === 'n' && l.t >= from && l.t < to) packets.set(l.t, [...(packets.get(l.t) ?? []), ...l.ops]);
    const ticks: Tick[] = [];
    let prev = states.get(from) ?? null;
    for (let t = from + 1; t <= to; t++) {
        const s = states.get(t);
        if (!s) continue;
        const moved = prev ? Math.max(Math.abs(s.x - prev.x), Math.abs(s.z - prev.z)) : 0;
        const jump = !!prev && (moved > 2 || s.level !== prev.level);
        let xpSkill: string | undefined, best = 0;
        if (prev) for (const [k, v] of s.xp) { const d = v - (prev.xp.get(k) ?? v); if (d > best) { best = d; xpSkill = k; } }
        const seen = new Set(prev?.messages ?? []);
        const messages = s.messages.filter(m => !seen.has(m)).map(m => m.slice(m.indexOf(':') + 1));
        // An XP tick is an action, also with a step (lighting a fire steps one tile, firemaking.rs2) or the level-up
        // dialog that the XP opens.
        const phase: Phase | null = s.bank ? 'bank' : s.shop ? 'shop' : s.combat ? 'combat' : (xpSkill && !jump) ? 'action'
            : s.dialog ? 'dialogue' : (moved > 0 || jump) ? 'travel' : ((prev && s.inv !== prev.inv) || s.anim !== -1) ? 'action' : null;
        // With no other effect, a loc next to the player that changed in place (a door, gate or stair op) or a server
        // message (a server script: a drink, a boat trip) is the world's effect, not a bot wait.
        const world = phase ? undefined : prev && !moved && !jump && s.near !== prev.near ? 'loc' as const
            : messages.some(m => !FAIL_MESSAGE.test(m)) ? 'message' as const : undefined;
        ticks.push({ t, phase: phase ?? 'wait', ...(phase || world ? {} : { idle: 'botWait' as IdleKind }), ...(world ? { world } : {}), jump, moved, x: s.x, z: s.z, level: s.level,
            run: s.run, players: s.players, ...(xpSkill ? { xpSkill } : {}), page: !!s.page && s.page !== prev?.page, messages,
            ...(prev?.delayed ? { held: true } : {}) });
        prev = s;
    }
    worldPhases(ticks);
    classifyIdle(ticks, commands);
    respawnWaits(ticks, commands, states);
    serverScripts(ticks, commands);
    engineGaps(ticks, commands);
    ruleWaits(ticks, commands, states);
    loopTicks(ticks);
    return { ...info, from, to, ticks, commands, packets };
}

/** The phase of a world tick: the phase of the next effect within a server delay, else of the effect before, else action. */
export function worldPhases(ticks: Tick[]): void {
    const real = (k: Tick) => !k.idle && !k.world;
    for (let j = 0; j < ticks.length; j++) {
        const k = ticks[j]!;
        if (!k.world) continue;
        const near = ticks.slice(j + 1, j + 2 + MAX_TIMER_TICKS).find(real) ?? ticks.slice(Math.max(0, j - MAX_TIMER_TICKS), j).reverse().find(real);
        k.phase = near?.phase ?? 'action';
    }
}

/**
 * Bot waits for a respawn: a stretch of bot waits that the next command ends, when the command's target (an npc, a loc
 * or a ground item) was not in view at the start of the stretch and is in view when the command goes out. The ticks
 * until the target appears are waits on the world (idle `respawn`), which code cannot cut. A walk toward the target can
 * end the stretch first (the kill sweep walks to a new chicken, then attacks it): the target is then that of the first
 * other command within APPROACH_TICKS of the walk. The target must be in view when the walk goes out, or first show
 * within SPAWN_NEAR tiles of the tile the bot stood on, inside the view range: either way it was absent, and the walk
 * did not bring it into view.
 */
export const APPROACH_TICKS = 8;
const tileOfKey = (key: string): { x: number; z: number } | undefined => {
    const m = /@(-?\d+),(-?\d+)/.exec(key);
    return m ? { x: Number(m[1]), z: Number(m[2]) } : undefined;
};
export const SPAWN_NEAR = 8;
export function respawnWaits(ticks: Tick[], commands: readonly Command[], states: ReadonlyMap<number, Snap>): void {
    for (let j = 0; j < ticks.length; j++) {
        if (ticks[j]!.idle !== 'botWait') continue;
        let e = j;
        while (e + 1 < ticks.length && ticks[e + 1]!.idle === 'botWait') e++;
        const first = ticks[j]!, last = ticks[e]!;
        const end = commands.find(x => x.t >= first.t && x.t <= last.t + 1);
        const approach = end && !end.target && end.type === 'walkTo' ? commands.find(x => x.t >= end.t && x.t <= end.t + APPROACH_TICKS && x.type !== 'walkTo') : undefined;
        const c = approach?.target ? approach : end;
        const target = c?.target, start = states.get(first.t);
        if (!c || !target || !start || inView(start, target)) { j = e; continue; }
        let absent: boolean;
        if (c === approach) {
            // The first state that shows the target, and the target's tile there (an npc's tile, or the tile of id@x,z).
            let at: { x: number; z: number } | undefined;
            for (let t = first.t; t <= c.t && !at; t++) {
                const s = states.get(t);
                if (s && inView(s, target)) at = target.npc !== undefined ? s.npcs.get(target.npc) : tileOfKey(target.loc ?? target.item ?? '');
            }
            const walkSent = states.get(end!.t);
            absent = (!!walkSent && inView(walkSent, target)) || (!!at && Number.isFinite(at.x) && Math.max(Math.abs(at.x - start.x), Math.abs(at.z - start.z)) <= SPAWN_NEAR);
        } else {
            const sent = states.get(c.t);
            absent = !!sent && inView(sent, target);
        }
        if (absent) {
            for (let n = j; n <= e; n++) {
                const s = states.get(ticks[n]!.t);
                if (s && inView(s, target)) break;
                ticks[n]!.idle = 'respawn';
            }
        }
        j = e;
    }
}

/** Commands that neither move the player nor act on the world: a prayer flick goes on through a cutscene. */
const NO_ACT = new Set(['togglePrayer']);

/**
 * Bot waits inside a server script. A move (a step or a jump) is the server's when the bot sent no command since the
 * player last stood still: a teleport or forcemove of a script that holds the player with p_delay (quest_arena
 * jeremy_servil.rs2 ogre_attack_justin, hengrad.rs2). A stretch of bot waits with no command in it is a wait on the
 * script (idle `script`) when the server moves the player at its end, or when it starts right after a server move and
 * the effect at its end came with no command.
 */
export function serverScripts(ticks: Tick[], commands: readonly Command[]): void {
    // A server that sends player.delayed says it outright: no command could run in a held tick.
    for (const k of ticks) if (k.held && (k.idle === 'botWait' || k.idle === 'rest')) k.idle = 'script';
    const acts = commands.filter(c => !NO_ACT.has(c.type));
    const sent = (from: number, to: number) => acts.some(c => c.t >= from && c.t < to);
    const moves = (k: Tick) => k.moved > 0 || k.jump;
    const server = new Set<number>();
    let still: number | null = null;
    for (const k of ticks) {
        if (!moves(k)) { still = k.t; continue; }
        if (still !== null && !sent(still, k.t)) server.add(k.t);
    }
    for (let j = 0; j < ticks.length; j++) {
        if (ticks[j]!.idle !== 'botWait') continue;
        let e = j;
        while (e + 1 < ticks.length && ticks[e + 1]!.idle === 'botWait') e++;
        // The effect at the end of the stretch: past any timer ticks (a prayer flick starts one with no effect), and past
        // quiet ticks with no move: a server message or another wait of the same script (the Grand Tree hangar op, then
        // a modal, "sound...", 8 still ticks and the teleport: route chain 50373523891 seed 7 t21102-21123).
        let a = e + 1;
        while (a < ticks.length && !moves(ticks[a]!) && (ticks[a]!.idle === 'timer' || ticks[a]!.idle === 'botWait' || ticks[a]!.idle === 'script' || ticks[a]!.world === 'message')) a++;
        const first = ticks[j]!, after = ticks[a], before = ticks[j - 1];
        const quiet = after && !sent(first.t - 1, after.t);
        if (quiet && (server.has(after.t) || (before && server.has(before.t)))) for (let n = j; n <= e; n++) ticks[n]!.idle = 'script';
        j = e;
    }
}

// Quest rules that refuse an op, or catch the player, while an npc stands near (vendor/rs-sdk/server/content/scripts/
// quests/). The quest workers keep their own copy of these tiles; ruleWaits reads them from the record's npc tiles.
// Distances are square (|dx| and |dz|), as in the engine's npc and hunt iterators.
type Tile = { x: number; z: number };
const cheb = (a: Tile, b: Tile) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));

// The Knight's Sword: the search of Sir Vyvin's cupboard (2984,3336, level 2) refuses while he stands within 1 tile of
// the player (quest_squire.rs2:212 npc_find(coord, sir_vyvin, 1, 0)). Only these two tiles south of it reach it
// (scripts/generated/quest-squire.ts CUPBOARD_STANDS).
const VYVIN_NAME = 'Sir Vyvin';
const VYVIN_CUPBOARD_STANDS: readonly Tile[] = [{ x: 2984, z: 3335 }, { x: 2985, z: 3335 }];
const vyvinBlocksCupboard = (v: Tile) => VYVIN_CUPBOARD_STANDS.every(t => cheb(t, v) <= 1);
const inVyvinRoom = (t: Tile, level: number) => level === 2 && t.x >= 2981 && t.x <= 2985 && t.z >= 3334 && t.z <= 3336;

// Witch's House: Nora T. Hagg walks her row z 3463, 1 tile a tick, with timer=1. Her check (witch.rs2:1-8) catches a
// player within 3 tiles, off her row, in line of sight and with no hedge on the tile toward her row (a hedge or hedge
// corner for a player north of her, a hedge only south of her). Hedge tiles from maps/m45_54.jm2 (as in
// scripts/generated/quest-ball.ts COVER_N and COVER_S). Line of sight is not modelled.
const WITCH_NAME = 'Nora T. Hagg';
const WITCH_ROW = 3463;
const WITCH_COVER_S = new Set([2903, 2907, 2908, 2909, 2915, 2916, 2917, 2923, 2924, 2925, 2929, 2930, 2931].map(x => `${x},3461`));
const WITCH_COVER_N = new Set([2902, 2903, 2904, 2905, 2906, 2907, 2908, 2909, 2911, 2912, 2913, 2914, 2919, 2920, 2921, 2926, 2927, 2928, 2932].map(x => `${x},3465`));
const witchCatches = (t: Tile, wx: number) => cheb(t, { x: wx, z: WITCH_ROW }) <= 3 && t.z !== WITCH_ROW
    && !(t.z > WITCH_ROW ? WITCH_COVER_N.has(`${t.x},${t.z - 1}`) : WITCH_COVER_S.has(`${t.x},${t.z + 1}`));
// The walkable tiles round her pen (scripts/generated/quest-ball.ts): x 2901 (z 3460-3465), z 3460 (x 2901-2933), x 2933
// (z 3460-3466), z 3466 (x 2912-2933).
const gardenCorridor = (t: Tile) => (t.x === 2901 && t.z >= 3460 && t.z <= 3465) || (t.z === 3460 && t.x >= 2901 && t.x <= 2933)
    || (t.x === 2933 && t.z >= 3460 && t.z <= 3466) || (t.z === 3466 && t.x >= 2912 && t.x <= 2933);
const inWitchGarden = (t: Tile, level: number) => level === 0 && t.x >= 2900 && t.x <= 2934 && t.z >= 3459 && t.z <= 3467;

// Monkey Madness: the Monkey's Aunt (timer 2 t) calls the guards on a human within 5 tiles (mm_monkeys_aunt.rs2:5-29
// huntall(npc_coord, 5, 0)), unless both are on different sides of her garden edge (2740-2746,2792-2798; lines 15-18),
// or she is in her house (2733-2739,2792-2794) and the player is out of 2732-2739,2789-2796 (lines 19-21). Her timer also
// closes the player's dialog (line 22). So a human talks to the Monkey Child only from a tile beside it that she does
// not catch. A worn greegree (ids 4024-4031, category mm_greegree) turns the check off (lines 8-10).
const AUNT_NAME = "The Monkey's Aunt";
const CHILD_NAME = 'Monkey Child';
const GREEGREES: ReadonlySet<number> = new Set([4024, 4025, 4026, 4027, 4028, 4029, 4030, 4031]);
const inAuntGarden = (t: Tile) => t.x >= 2740 && t.x <= 2746 && t.z >= 2792 && t.z <= 2798;
const auntCatches = (t: Tile, a: Tile) => cheb(t, a) <= 5 && inAuntGarden(t) === inAuntGarden(a)
    && !(a.x >= 2733 && a.x <= 2739 && a.z >= 2792 && a.z <= 2794 && !(t.x >= 2732 && t.x <= 2739 && t.z >= 2789 && t.z <= 2796));
const besideChild = (c: Tile): Tile[] => [{ x: c.x + 1, z: c.z }, { x: c.x - 1, z: c.z }, { x: c.x, z: c.z + 1 }, { x: c.x, z: c.z - 1 }];

// Monkey Madness, the Marim jail: the patrol guards Aberab and Trefaji (2x2) knock a human back into the cell from 1
// tile of a guard's SW tile in line of sight (mm_jail.rs2:181-203). The way out is behind the active guard as it leaves
// the lane down the column, with the other guard resting (route 10 -> 11, mm_jail.rs2:205-259): jailPickBranch
// (packages/workers/src/quest/mm-helpers.ts) gives that window from the guards' SW tiles and their last different tiles.
const JAIL_GUARDS: ReadonlySet<string> = new Set(['Aberab', 'Trefaji']);
const inJailCell = (t: Tile, level: number) => level === 0 && t.x >= 2770 && t.x <= 2776 && t.z >= 2793 && t.z <= 2795;

/**
 * Quest timers that a page starts: the script that shows the page sets a timer, and the next step of the quest waits
 * for it. Its bot waits until the timer ends are rule waits.
 */
export const QUEST_TIMERS: readonly { page: RegExp; ticks: number; rule: string }[] = [
    // The talisman comes only after the timer (lines 46-56).
    { page: /You give the monkey child your bananas/, ticks: 100, rule: 'mm_monkey_child.rs2:142 settimer(mm_give_child_toy, 100) before the child gives the talisman' },
];
const questTimerOf = (lines: readonly string[]) => QUEST_TIMERS.findIndex(q => lines.some(l => q.page.test(l)));

/** The 10th squad sigil: its op sets a timer, and the teleport and this message come when it ends. */
export const SIGIL_SHAKE = /sigil begins to shake violently/i;
export const SIGIL_TICKS = 10;
export const SIGIL_RULE = 'mm_demon.rs2:4 settimer(teleport_mm_sigil, 10) before the sigil takes the player to the battle';
const MINDER_NAME = 'Monkey Minder';
export const MINDER_RULE = 'Player.ts:1334 the zoo minder answers a Talk-to from the cage only with line of sight (mm-helpers minderInSight)';
// Big Chompy Bird Hunting: a placed bloated toad rolls random(5) = 1 every 25 ticks for a chompy, 4 rolls at most
// (bloated_toad.rs2:89-117 ai_queue4, npc_queue(4, ..., 25)). Before the player has Rantz's bow, the chompy queues Rantz
// 15-24 ticks after it lands (chompy_bird.rs2:12 npc_queue(11, 0, add(15, random(10)))); his shot takes 2 + 3 more ticks
// and ends with "Rantz keeps missing the chompy bird..." (:221-253), the message the quest waits for.
const TOAD_NAME = 'Bloated Toad';
const CHOMPY_NAME = 'Chompy bird';
/** A toad farther than this from the player is not the bait the player waits on. */
const CHOMPY_TOAD_NEAR = 10;
/** The most ticks from a chompy's landing to Rantz's miss message: 15 + 9 + 2 + 3, and one tick to show it. */
export const CHOMPY_SHOT_TICKS = 30;
const RANTZ_MISS = /Rantz keeps missing the chompy bird/;

/** The npcs whose tiles a quest rule checks. */
const RULE_NPCS: ReadonlySet<string> = new Set([VYVIN_NAME, WITCH_NAME, AUNT_NAME, CHILD_NAME, MINDER_NAME, ...JAIL_GUARDS, TOAD_NAME, CHOMPY_NAME]);
export const VYVIN_RULE = 'quest_squire.rs2:212 Sir Vyvin within 1 tile of both cupboard stands';
export const WITCH_RULE = 'witch.rs2:1-8 the witch catches a player who leaves cover sooner';
export const AUNT_RULE = "mm_monkeys_aunt.rs2:5-29 the Monkey's Aunt within 5 tiles of each tile beside the Monkey Child";
export const JAIL_RULE = 'mm_jail.rs2:181-259 the jail patrol: no way out of the cell before the active guard leaves the lane';
export const CHOMPY_ROLL_RULE = 'bloated_toad.rs2:89-117 a placed toad rolls 1 in 5 for a chompy every 25 ticks';
export const CHOMPY_SHOT_RULE = 'chompy_bird.rs2:12,221-253 Rantz shoots 20-29 ticks after the chompy lands';

/** The tiles of a step from `a` to `b` (at most 2 apart, the run of one tick): the tile between them, if any, and `b`. */
export function stepsBetween(a: { x: number; z: number }, b: { x: number; z: number }): { x: number; z: number }[] {
    const dx = b.x - a.x, dz = b.z - a.z;
    if (Math.max(Math.abs(dx), Math.abs(dz)) < 2) {
        // A diagonal step at a corridor corner goes round it: the hedge rows block the diagonal (2901,3461 -> 2902,3460 is
        // 2 steps through 2901,3460).
        const corner = dx && dz ? [{ x: a.x, z: b.z }, { x: b.x, z: a.z }].find(gardenCorridor) : undefined;
        return corner ? [corner, b] : [b];
    }
    return [{ x: a.x + Math.sign(dx), z: a.z + Math.sign(dz) }, b];
}

/**
 * The earliest tick at which a player who starts on `path[0]` at tick `from` stands on the last tile of `path`. The
 * player moves 0, 1 or 2 tiles of the path a tick and is never on a tile that `caught(tile, t)` names at tick t.
 */
export function earliestArrival(path: readonly { x: number; z: number }[], from: number, until: number, caught: (tile: { x: number; z: number }, t: number) => boolean): number {
    const last = path.length - 1;
    let reach = new Set([0]);
    for (let t = from; t < until; t++) {
        if (reach.has(last)) return t;
        const next = new Set<number>();
        for (const s of reach) for (let n = s; n <= Math.min(last, s + 2); n++) if (!caught(path[n]!, t + 1)) next.add(n);
        reach = next;
    }
    return until;
}

/**
 * Bot waits that a quest rule forces (idle `rule`): at that tick the server refuses the op, or catches the player. The
 * npc's tile in the state of the tick shows the rule, not a claim of the bot.
 * - Sir Vyvin's cupboard (quest_squire.rs2:212): a tick in his room in which he stands within 1 tile of both stand tiles.
 * - A quest timer (QUEST_TIMERS): the bot waits from the tick its page opens until the timer ends. The aunt rule below
 *   names only the waits after it.
 * - The Monkey Child (mm_monkeys_aunt.rs2:5-29): a tick on level 0 within 10 tiles of the child, with no greegree worn,
 *   in which the aunt catches each tile beside the child.
 * - The witch's garden (witch.rs2:1-8; her check at tick T uses the player and witch tiles of the state of T-1): a walk
 *   through the garden, its ticks moves and bot waits after a walkTo only. On the same path, with the witch at her recorded tiles, the
 *   player could arrive at its end no sooner than earliestArrival. Its bot waits above that cut are rule waits. A tick
 *   with the witch out of view counts as no catch.
 * - The 10th squad sigil (mm_demon.rs2:4): the bot waits in the SIGIL_TICKS before its shake message.
 * - The zoo cage (MINDER_RULE): a tick on the call tile in which no Monkey Minder in view is in sight.
 * - The Marim jail (mm_jail.rs2:181-259): in each stretch of ticks in the cell, the bot waits and commands with no effect
 *   up to the first tick on which jailPickBranch gives 'outbound'. A command sent on that tick acts on the next one, so
 *   the ticks after it are the bot's own, also when the bot misses that window and waits for the next.
 */
export function ruleWaits(ticks: Tick[], commands: readonly Command[], states: ReadonlyMap<number, Snap>): void {
    const npc = (t: number, name: string) => states.get(t)?.ruleNpcs.find(n => n.name === name);
    for (const k of ticks) {
        if (k.idle !== 'botWait' || !inVyvinRoom(k, k.level)) continue;
        const v = npc(k.t, VYVIN_NAME);
        if (v && vyvinBlocksCupboard(v)) Object.assign(k, { idle: 'rule' as IdleKind, rule: VYVIN_RULE });
    }
    for (let j = 0; j < ticks.length; j++) {
        const q = states.get(ticks[j]!.t)?.questTimer ?? -1;
        if (q < 0 || states.get(ticks[j - 1]?.t ?? -1)?.questTimer === q) continue;
        const end = ticks[j]!.t + QUEST_TIMERS[q]!.ticks;
        for (const k of ticks.slice(j + 1)) {
            if (k.t >= end) break;
            if (k.idle === 'botWait') Object.assign(k, { idle: 'rule' as IdleKind, rule: QUEST_TIMERS[q]!.rule });
        }
    }
    for (const [j, m] of ticks.entries()) {
        if (!m.messages.some(x => SIGIL_SHAKE.test(x))) continue;
        for (const k of ticks.slice(0, j)) {
            if (k.t > m.t - SIGIL_TICKS && (k.idle === 'botWait' || k.idle === 'rest')) Object.assign(k, { idle: 'rule' as IdleKind, rule: SIGIL_RULE });
        }
    }
    for (const k of ticks) {
        if (k.idle !== 'botWait' || k.level !== 0 || k.x !== MINDER_CALL_TILE.x || k.z !== MINDER_CALL_TILE.z) continue;
        const minders = (states.get(k.t)?.ruleNpcs ?? []).filter(n => n.name === MINDER_NAME);
        if (minders.length && !minders.some(n => minderInSight(k, n))) Object.assign(k, { idle: 'rule' as IdleKind, rule: MINDER_RULE });
    }
    for (const k of ticks) {
        const c = npc(k.t, CHILD_NAME), a = npc(k.t, AUNT_NAME);
        if (k.idle !== 'botWait' || k.level !== 0 || !c || !a || states.get(k.t)?.greegree || cheb(k, c) > 10) continue;
        if (besideChild(c).every(t => auntCatches(t, a))) Object.assign(k, { idle: 'rule' as IdleKind, rule: AUNT_RULE });
    }
    // Big Chompy Bird Hunting: the waits beside a placed toad with no chompy in view are its rolls; the waits from a
    // chompy's landing to Rantz's miss message are his shot.
    for (const k of ticks) {
        if (k.idle !== 'botWait' || k.level !== 0 || npc(k.t, CHOMPY_NAME)) continue;
        if ((states.get(k.t)?.ruleNpcs ?? []).some(n => n.name === TOAD_NAME && cheb(k, n) <= CHOMPY_TOAD_NEAR)) Object.assign(k, { idle: 'rule' as IdleKind, rule: CHOMPY_ROLL_RULE });
    }
    for (let j = 0; j < ticks.length; j++) {
        if (!npc(ticks[j]!.t, CHOMPY_NAME) || npc(ticks[j - 1]?.t ?? -1, CHOMPY_NAME)) continue;
        const landed = ticks[j]!.t;
        const miss = ticks.slice(j).find(k => k.t - landed <= CHOMPY_SHOT_TICKS && k.messages.some(m => RANTZ_MISS.test(m)));
        if (!miss) continue;
        for (const k of ticks.slice(j)) {
            if (k.t > miss.t) break;
            if (k.idle === 'botWait') Object.assign(k, { idle: 'rule' as IdleKind, rule: CHOMPY_SHOT_RULE });
        }
    }
    const guards = new Map<string, PatrolGuardState>();
    let windowOpen = false, lastCell = -2;
    for (const k of ticks) {
        const gs: PatrolGuardState[] = [];
        for (const n of states.get(k.t)?.ruleNpcs ?? []) {
            if (!JAIL_GUARDS.has(n.name)) continue;
            const g = guards.get(n.name);
            const now: PatrolGuardState = !g ? { x: n.tileX, z: n.tileZ } : g.x === n.tileX && g.z === n.tileZ ? g : { x: n.tileX, z: n.tileZ, prevX: g.x, prevZ: g.z };
            guards.set(n.name, now);
            gs.push(now);
        }
        if (!inJailCell(k, k.level)) continue;
        if (k.t !== lastCell + 1) windowOpen = false;
        lastCell = k.t;
        if (windowOpen) continue;
        windowOpen = jailPickBranch(gs, 0) === 'outbound';
        if (k.idle === 'botWait' || k.idle === 'rest') Object.assign(k, { idle: 'rule' as IdleKind, rule: JAIL_RULE });
    }
    // The command before a tick moves it: a walk only after a walkTo. A loc op moves the player at the server's pace (the
    // back door 2862 at 2901,3465 takes the player through 1 tile a tick).
    const acts = commands.filter(c => !NO_ACT.has(c.type));
    const walked = (t: number) => acts.filter(c => c.t < t).at(-1)?.type === 'walkTo';
    const walk = (k: Tick) => !k.jump && inWitchGarden(k, k.level) && walked(k.t) && (k.idle === 'botWait' || (k.moved > 0 && k.moved <= 2 && !k.idle));
    for (let j = 0; j < ticks.length; j++) {
        if (!walk(ticks[j]!)) continue;
        let e = j;
        while (e + 1 < ticks.length && walk(ticks[e + 1]!) && ticks[e + 1]!.t === ticks[e]!.t + 1) e++;
        const seg = ticks.slice(j, e + 1);
        j = e;
        const waits = seg.filter(k => k.idle === 'botWait');
        const caughtAt = (tile: { x: number; z: number }, t: number) => { const w = npc(t, WITCH_NAME); return !!w && witchCatches(tile, w.x); };
        // No witch in view, or a real tile that the model calls caught (it has no line of sight): no rule wait.
        if (!waits.length || !seg.some(k => npc(k.t, WITCH_NAME)) || seg.some(k => caughtAt(k, k.t))) continue;
        const path = [{ x: seg[0]!.x, z: seg[0]!.z }];
        for (const k of seg.slice(1)) if (k.moved) path.push(...stepsBetween(path.at(-1)!, k));
        const end = seg.at(-1)!.t;
        const cut = end - earliestArrival(path, seg[0]!.t, end, caughtAt);
        for (const k of waits.slice(0, Math.max(0, waits.length - cut))) Object.assign(k, { idle: 'rule' as IdleKind, rule: WITCH_RULE });
    }
}

/** The ticks after an action in which the next action cannot start: firemaking.rs2:62 sets %action_delay to +4. */
export const ACTION_DELAY_TICKS = 4;

const INTERACTION = /^(interact|useItemOn(Loc|Npc|GroundItem)$|pickupItem$)/;

/**
 * Bot waits of 1-2 ticks inside the action delay (idle `timer`, `engine`). A skill action sets %action_delay
 * (firemaking.rs2:62 map_clock + 4 on a lit fire, woodcut.rs2:59, mining.rs2:77), and the next action of any skill waits
 * for it, so a bot that sends sooner gains no tick. The stretch follows an action tick, and the next action tick comes
 * within ACTION_DELAY_TICKS of it. Also the tick between the arrival at a loc and the first action of the interaction
 * that walked there: an op runs the tick after arrival.
 */
export function engineGaps(ticks: Tick[], commands: readonly Command[]): void {
    for (let j = 1; j < ticks.length; j++) {
        if (ticks[j]!.idle !== 'botWait') continue;
        let e = j;
        while (e + 1 < ticks.length && ticks[e + 1]!.idle === 'botWait') e++;
        const before = ticks[j - 1]!, first = ticks[j]!;
        const len = e - j + 1;
        const next = ticks.slice(e + 1, e + 1 + ACTION_DELAY_TICKS).find(k => k.phase === 'action' && !k.idle);
        const inDelay = len <= 2 && before.phase === 'action' && !before.jump && !!next && next.t - before.t <= ACTION_DELAY_TICKS;
        const last = commands.filter(c => c.t < first.t && !NO_ACT.has(c.type)).at(-1);
        const arrival = len === 1 && before.moved > 0 && !before.jump && ticks[e + 1]?.phase === 'action' && !!last && INTERACTION.test(last.type)
            && !commands.some(c => c.t === first.t && c.type === 'walkTo');
        if (inDelay || arrival) for (let n = j; n <= e; n++) Object.assign(ticks[n]!, { idle: 'timer' as IdleKind, phase: 'action' as Phase, engine: true });
        j = e;
    }
}

/**
 * The ticks between two XP rewards of one skill at most MAX_TIMER_TICKS apart are the server's loop: the reward came on
 * its delay whatever the tick showed (a 1-tile step, no command). They go to the action phase; the idle ones are timer.
 */
export function loopTicks(ticks: Tick[]): void {
    let last: { skill: string; at: number } | null = null;
    for (let j = 0; j < ticks.length; j++) {
        const k = ticks[j]!;
        if (k.xpSkill && k.phase === 'action') {
            if (last && last.skill === k.xpSkill && k.t - ticks[last.at]!.t <= MAX_TIMER_TICKS) {
                for (let n = last.at + 1; n < j; n++) {
                    const m = ticks[n]!;
                    if (m.phase !== 'travel' && m.phase !== 'wait' && m.phase !== 'action') continue;
                    if (m.jump) continue;
                    m.phase = 'action';
                    m.skill = k.xpSkill;
                    if (m.idle) m.idle = 'timer';
                }
            }
            k.skill = k.xpSkill;
            last = { skill: k.xpSkill, at: j };
        }
    }
    // The other action ticks: the skill of the next reward within a server delay, else of the reward before.
    for (let j = 0; j < ticks.length; j++) {
        const k = ticks[j]!;
        if (k.phase !== 'action' || k.skill) continue;
        const near = ticks.slice(j + 1, j + 2 + MAX_TIMER_TICKS).find(n => n.xpSkill) ?? ticks.slice(Math.max(0, j - MAX_TIMER_TICKS), j).reverse().find(n => n.xpSkill);
        k.skill = near?.xpSkill ?? 'no XP';
    }
}

/** The phase a command works in: its type, else the phase of the first effect after it. */
export function commandPhase(c: Command, ticks: readonly Tick[]): Phase {
    const definite = DEFINITE[c.type];
    if (definite) return definite;
    const next = ticks.find(k => k.t > c.t && k.t <= c.t + MAX_TIMER_TICKS + 4 && !k.idle);
    return next?.phase ?? 'action';
}

/** The idle kind and phase of each idle tick (the header of this file). */
export function classifyIdle(ticks: Tick[], allCommands: readonly Command[]): void {
    // A prayer flick neither moves the player nor acts on the world: a tick after flicks alone is a bot wait.
    const commands = allCommands.filter(c => !NO_ACT.has(c.type));
    let ci = 0, lastCmd: Command | null = null, lastEffect: Tick | null = null;
    for (let k = 0; k < ticks.length; k++) {
        const tick = ticks[k]!;
        // A command sent in tick t acts from tick t + 1.
        while (ci < commands.length && commands[ci]!.t < tick.t) lastCmd = commands[ci++]!;
        if (!tick.idle) { lastEffect = tick; continue; }
        let next: Tick | null = null;
        for (let j = k + 1; j < ticks.length && j <= k + MAX_TIMER_TICKS * 4; j++) if (!ticks[j]!.idle) { next = ticks[j]!; break; }
        const commandBefore = (t: number) => commands.some(c => c.t >= tick.t && c.t < t);
        if (!lastCmd) continue;
        if (lastCmd.ok === false && (!lastEffect || lastCmd.t >= lastEffect.t)) {
            tick.idle = 'rest'; tick.phase = commandPhase(lastCmd, ticks); continue;
        }
        if (lastEffect && lastCmd.t < lastEffect.t) {
            // The command had its effect: a loop the server keeps running, or the bot waits.
            if (next && !commandBefore(next.t) && next.t - lastEffect.t <= MAX_TIMER_TICKS && (lastEffect.phase === 'action' || lastEffect.phase === 'combat' || next.jump)) {
                tick.idle = 'timer'; tick.phase = next.jump ? 'travel' : lastEffect.phase;
            }
            continue;
        }
        // An accepted command with no effect yet.
        if (next && !commandBefore(next.t) && next.t - lastCmd.t <= MAX_TIMER_TICKS + 1) { tick.idle = 'timer'; tick.phase = next.jump ? 'travel' : next.phase; }
        else { tick.idle = 'rest'; tick.phase = commandPhase(lastCmd, ticks); }
    }
}

export interface PhaseStat {
    ticks: number; commands: number; packets: number; ops: Map<number, number>;
    timer: number; botWait: number; rest: number;
    /** Bot waits for the target of the next command to respawn (respawnWaits). */
    respawn: number;
    /** Bot waits inside a server script that holds the player (serverScripts). */
    script: number;
    /** Bot waits that a quest rule forces (ruleWaits), by rule. */
    rule: number; ruleBy: Map<string, number>;
    floor: number | null; floorRule: string; timerRules: Set<string>;
    /** Timer ticks by the skill of the effect that ended them (a chance roll that failed, or a delay longer than the least seen). */
    timerBy: Map<string, number>;
    refused: Map<string, number>; messages: Map<string, number>; players: number; walkTicks: number; jumps: number;
    /** Travel ticks with no run energy: the player walks 1 tile a tick. */
    noRun: number;
    /** Action ticks and rewards by skill. */
    skills: Map<string, { ticks: number; rewards: number }>;
    /** Travel ticks by what came after the walk: a phase, or the skill of an action. */
    toward: Map<string, number>;
}

const bump = <K>(m: Map<K, number>, k: K, n = 1) => m.set(k, (m.get(k) ?? 0) + n);

/** The steps of the shortest path from `a` to `b` on one level, or null when the route data has no path. */
export type PathSteps = (level: number, a: { x: number; z: number }, b: { x: number; z: number }) => number | null;

/** The floor of one walk: its shortest steps, at most the steps taken and at least the Chebyshev distance, at 2 a tick. */
export function walkFloor(level: number, a: { x: number; z: number }, b: { x: number; z: number }, taken: number, path?: PathSteps): number {
    const chebyshev = Math.max(Math.abs(b.x - a.x), Math.abs(b.z - a.z));
    const shortest = chebyshev > 0 && path ? path(level, a, b) : null;
    return Math.ceil(Math.max(chebyshev, Math.min(shortest ?? chebyshev, Math.max(taken, chebyshev))) / 2);
}

/** Ticks, commands, packets, idle split and rule floor of each phase of the spans of one attempt. */
export function phaseStats(spans: readonly Span[], path?: PathSteps): Map<Phase, PhaseStat> {
    const out = new Map<Phase, PhaseStat>(PHASES.map(p => [p, {
        ticks: 0, commands: 0, packets: 0, ops: new Map(), timer: 0, botWait: 0, rest: 0, respawn: 0, script: 0, rule: 0, ruleBy: new Map(), floor: 0, floorRule: '', timerRules: new Set(), timerBy: new Map(),
        refused: new Map(), messages: new Map(), players: 0, walkTicks: 0, jumps: 0, noRun: 0, skills: new Map(), toward: new Map(),
    }]));
    // A stretch is a run of rewards of one skill at most MAX_TIMER_TICKS apart: n rewards take (n - 1) x k + 1 ticks.
    const rewardGap = new Map<string, number>(), rewards = new Map<string, number>(), stretches = new Map<string, number>();
    let pages = 0;
    for (const span of spans) {
        const byTick = new Map(span.ticks.map(k => [k.t, k]));
        let after = 'row end';
        for (let j = span.ticks.length - 1; j >= 0; j--) {
            const k = span.ticks[j]!;
            if (k.phase === 'travel') bump(out.get('travel')!.toward, after);
            else if (k.phase !== 'wait') after = k.phase === 'action' ? (k.skill ?? 'no XP') : k.phase;
        }
        for (const k of span.ticks) {
            const st = out.get(k.phase)!;
            st.ticks++; st.players += k.players;
            if (k.idle === 'timer') st.timer++; else if (k.idle === 'botWait') st.botWait++; else if (k.idle === 'rest') st.rest++; else if (k.idle === 'respawn') st.respawn++; else if (k.idle === 'script') st.script++;
            else if (k.idle === 'rule') { st.rule++; bump(st.ruleBy, k.rule ?? 'rule'); }
            for (const m of k.messages) bump(st.messages, m.slice(0, 70));
            // The dialogue floor counts the pages of dialogue ticks: a page on an XP tick (a level-up) is an action tick.
            if (k.page && k.phase === 'dialogue') pages++;
            if (k.jump) st.jumps++;
            if (k.phase === 'travel' && k.moved > 0 && k.run <= 0) st.noRun++;
            if (k.phase === 'action') {
                const sk = st.skills.get(k.skill ?? 'no XP') ?? { ticks: 0, rewards: 0 };
                sk.ticks++; if (k.xpSkill) sk.rewards++;
                st.skills.set(k.skill ?? 'no XP', sk);
            }
        }
        const cmdPhase = new Map<number, Phase>();
        for (const c of span.commands) {
            const p = commandPhase(c, span.ticks);
            cmdPhase.set(c.t, cmdPhase.get(c.t) ?? p);
            const st = out.get(p)!;
            st.commands++;
            if (c.ok === false) bump(st.refused, `${c.type}: ${c.message.slice(0, 60)}`);
        }
        for (const [t, ops] of span.packets) {
            const p = cmdPhase.get(t) ?? byTick.get(t)?.phase ?? byTick.get(t + 1)?.phase ?? 'wait';
            const st = out.get(p)!;
            st.packets += ops.length;
            for (const op of ops) bump(st.ops, op);
        }
        // Timer rules: the skill of the effect that ends each timer stretch.
        for (let j = 0; j < span.ticks.length; j++) {
            const k = span.ticks[j]!;
            if (k.idle !== 'timer') continue;
            if (k.engine) {
                out.get(k.phase)!.timerRules.add('the action delay of the last action: skill_firemaking/scripts/firemaking.rs2:62 %action_delay = calc(map_clock + 4)');
                bump(out.get(k.phase)!.timerBy, 'action delay');
                continue;
            }
            const end = span.ticks.slice(j + 1).find(n => !n.idle);
            const rule = end?.xpSkill ? TIMER_RULES[end.xpSkill] ?? `${end.xpSkill}: no rule tabled, the gap seen` : end?.jump ? 'teleport, ladder or stair delay seen' : 'effect seen with no new command';
            out.get(k.phase)!.timerRules.add(rule);
            bump(out.get(k.phase)!.timerBy, end?.xpSkill ?? (end?.jump ? 'teleport, ladder or stair' : 'no new command'));
        }
        // Travel floor: each walk between jumps (walkFloor); each jump at the ticks it took with its timer.
        let walk: { x: number; z: number; level: number; taken: number } | null = null, walks = 0, jumpTicks = 0;
        let pos = span.ticks[0] ? { x: span.ticks[0].x, z: span.ticks[0].z, level: span.ticks[0].level } : null;
        const close = () => { if (walk && pos) walks += walkFloor(walk.level, walk, pos, walk.taken, path); walk = null; };
        for (const k of span.ticks) {
            if (k.phase === 'travel' && !k.jump && k.idle !== 'timer') {
                walk ??= pos ? { ...pos, taken: 0 } : null;
                if (walk) walk.taken += k.moved;
                out.get('travel')!.walkTicks++;
            }
            if (k.jump || (k.phase === 'travel' && k.idle === 'timer')) { close(); jumpTicks++; }
            else if (k.phase !== 'travel') close();
            pos = { x: k.x, z: k.z, level: k.level };
        }
        close();
        out.get('travel')!.floor! += walks + jumpTicks;
        // Action floor: the least gap between two rewards of a skill.
        const lastReward = new Map<string, number>();
        for (const k of span.ticks) {
            if (!k.xpSkill || k.phase !== 'action') continue;
            bump(rewards, k.xpSkill);
            const before = lastReward.get(k.xpSkill);
            if (before !== undefined && k.t - before <= MAX_TIMER_TICKS) rewardGap.set(k.xpSkill, Math.min(rewardGap.get(k.xpSkill) ?? Infinity, k.t - before));
            else bump(stretches, k.xpSkill);
            lastReward.set(k.xpSkill, k.t);
        }
    }
    const travel = out.get('travel')!;
    travel.floorRule = `walks at 2 tiles a tick on the ${path ? 'shortest path' : 'straight line (no route data loaded)'}, ${travel.jumps} jump(s) at the ticks seen`;
    const action = out.get('action')!;
    if (rewards.size) {
        const gap = (skill: string) => rewardGap.get(skill) ?? 1;
        action.floor = [...rewards].reduce((n, [skill, count]) => n + (count - (stretches.get(skill) ?? 0)) * gap(skill) + (stretches.get(skill) ?? 0), 0);
        action.floorRule = 'rewards at the least gap seen: ' + [...rewards].map(([skill, count]) => `${skill} ${count} in ${stretches.get(skill) ?? 0} run(s), ${gap(skill)} t apart`).join(', ');
    } else { action.floor = null; action.floorRule = 'no XP reward: best seen'; }
    out.get('dialogue')!.floor = pages; out.get('dialogue')!.floorRule = `${pages} page(s), 1 t each`;
    out.get('wait')!.floorRule = 'no rule makes the bot wait';
    for (const p of ['bank', 'shop', 'combat'] as const) { out.get(p)!.floor = null; out.get(p)!.floorRule = 'best seen'; }
    return out;
}

/** `run` names the run that played the attempt for the shared sum: `live <account>`, or `bench` for every seed. */
export interface Attempt { label: string; kind: 'bench' | 'live'; spans: Span[]; run?: string }

let opNames: Map<number, string> | undefined;
/** The opcode names of the webclient's ClientProt (a const enum: read from its source text). */
export function opcodeName(op: number, root = join(import.meta.dir, '..')): string {
    if (!opNames) {
        opNames = new Map();
        try {
            const text = readFileSync(join(root, 'vendor/rs-sdk/server/webclient/src/io/ClientProt.ts'), 'utf8');
            for (const m of text.matchAll(/^\s*([A-Z0-9_]+) = (\d+),/gm)) opNames.set(Number(m[2]), m[1]!);
        } catch { /* names are optional */ }
    }
    return opNames.get(op) ?? String(op);
}

const top = <K>(m: Map<K, number>, n: number, name: (k: K) => string = String) =>
    [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([k, c]) => `${name(k)} ${c}`).join(', ');

export interface AttemptReport { attempt: Attempt; stats: Map<Phase, PhaseStat>; ticks: number; logins: number }

/** The best seen of each phase: the least ticks of any attempt in which the phase ran. */
export function bestSeen(reports: readonly AttemptReport[]): Map<Phase, number> {
    const best = new Map<Phase, number>();
    for (const r of reports) for (const [p, st] of r.stats) if (st.ticks > 0) best.set(p, Math.min(best.get(p) ?? Infinity, st.ticks));
    return best;
}

/**
 * A phase of an attempt against its floor: `n` ticks above it, the ticks of the phase that code can cut, and the margin.
 * `cut` is the part of `n` that code can cut, and `uncut` the rest, which `uncutCause` names.
 */
export interface PhaseWaste {
    p: Phase; floor: number; floorLabel: string; n: number; cause: string; codeCut: number; margin: number;
    cut: number; uncut: number; uncutCause: string;
}

/** The cause of the ticks above the floor that code cannot cut: server chance timers, combat hit rolls, or the walk. */
function uncutCause(p: Phase, st: PhaseStat, uncut: number): string {
    if (!uncut) return '';
    if (p === 'combat') return `combat hit rolls ${uncut} t`;
    if (p === 'travel') return `walks above the path floor ${uncut} t`;
    const timer = Math.min(st.timer, uncut), respawn = Math.min(st.respawn, uncut - timer), script = Math.min(st.script, uncut - timer - respawn);
    const rule = Math.min(st.rule, uncut - timer - respawn - script);
    // A timer that ends in a skill's effect is that skill's chance roll; one with no new command is a server delay.
    const skills = [...st.timerBy].filter(([k]) => k !== 'no new command' && k !== 'action delay').sort((a, b) => b[1] - a[1]).map(([k]) => k);
    const delay = Math.min(st.timerBy.get('action delay') ?? 0, timer), chance = timer - delay;
    const parts = chance ? [`${skills.length ? `${skills.join(', ')} chance timers` : 'server delays'} ${chance} t`] : [];
    if (delay) parts.push(`action delays ${delay} t`);
    if (respawn) parts.push(`respawn waits ${respawn} t`);
    if (script) parts.push(`server script waits ${script} t`);
    if (rule) parts.push(`quest rule waits ${rule} t (${top(st.ruleBy, 2)})`);
    if (uncut > timer + respawn + script + rule) parts.push(`${uncut - timer - respawn - script - rule} t with no named cause`);
    return parts.join(', ');
}

/** Each phase that ran, its floor (the rule floor, else the best seen) and its ticks above it, with the causes the record shows. */
export function phaseWaste(stats: ReadonlyMap<Phase, PhaseStat>, best: ReadonlyMap<Phase, number>): PhaseWaste[] {
    const out: PhaseWaste[] = [];
    for (const p of PHASES) {
        const st = stats.get(p)!;
        if (!st.ticks && !st.commands) continue;
        const floor = st.floor ?? best.get(p) ?? st.ticks;
        const cause = [
            st.refused.size ? `refused ${[...st.refused.values()].reduce((x, y) => x + y, 0)} (${top(st.refused, 2)})` : '',
            st.rest ? `${st.rest} t of commands with no effect` : '',
            st.botWait ? `${st.botWait} t the bot sent nothing` : '',
            st.respawn ? `${st.respawn} t waiting for a respawn` : '',
            st.script ? `${st.script} t inside a server script` : '',
            st.rule ? `${st.rule} t a quest rule forces (${top(st.ruleBy, 2)})` : '',
            // Travel counts its timers (teleport, ladder and stair delays) in its floor.
            p !== 'travel' && st.timer ? `${st.timer} t of server timers (a chance roll that failed, or a delay longer than the least seen)` : '',
            p === 'travel' && st.walkTicks ? `${st.walkTicks} walk ticks` : '',
            st.noRun ? `${st.noRun} t with no run energy` : '',
            st.messages.size ? `messages: ${top(st.messages, 2)}` : '',
            st.ticks && st.players / st.ticks >= 1 ? `${(st.players / st.ticks).toFixed(1)} players near` : '',
        ].filter(Boolean).join('; ');
        const n = Math.max(0, st.ticks - floor), codeCut = st.botWait + st.rest, cut = Math.min(codeCut, n);
        out.push({
            p, floor, floorLabel: st.floor === null ? `best seen ${floor}` : `floor ${floor} (${st.floorRule})`, n,
            cause: cause || 'no cause in the record', codeCut, margin: Math.max(Math.round(floor * READY_MARGIN), READY_MARGIN_TICKS),
            cut, uncut: n - cut, uncutCause: uncutCause(p, st, n - cut),
        });
    }
    return out;
}

// The shared sum (tools/ironman-stage-review.ts --shared): the waste of each phase is the waste of one part of the shared
// code, added up over the rows. A tick above the floor costs one tick on each board still open at the row, so the sum
// counts board-ticks: the waste times the open boards. Each row counts the mean over the runs that played it (a live
// account's attempts add up, the bench seeds count as one run), as the cost to expect for the next run.
export const CODE_PART: Record<Phase, string> = {
    travel: 'walker and route service', bank: 'banking', shop: 'shop buying', dialogue: 'dialogue and quest steps',
    combat: 'combat', action: 'gather and skill actions', wait: 'bot waits between commands',
};

/** RELOG_PENALTY_TICKS (vendor/rs-sdk/server/engine/src/util/Playtime.ts): the ticks a relog adds to each open board. */
export const RELOG_TICKS = 6;

/** A row of the plan order: the boards still open when it starts, and the reports of its measured attempts. */
export interface RowMeasure { row: string; openBoards: number; reports: readonly AttemptReport[] }

/** The count of a cause that log lines name, in one row of one run (a mean per seed for the bench). A log line holds no ticks. */
export interface LogCause { cause: string; row: string; run: string; count: number }

export interface SharedPart { phase: Phase; part: string; boardTicks: number; ticks: number; codeCut: number; codeCutBoardTicks: number; rows: { row: string; ticks: number; openBoards: number }[] }

const fmt = (n: number) => n.toLocaleString('en-US', { maximumFractionDigits: 1 });

/** Print the waste of each part of the shared code over all rows, ranked by board-ticks, then the causes of the logs. */
export function sharedReport(rows: readonly RowMeasure[], causes: readonly LogCause[], log: (line: string) => void = console.log): SharedPart[] {
    const parts = new Map<Phase, SharedPart & { refused: Map<string, number>; messages: Map<string, number> }>(
        PHASES.map(p => [p, { phase: p, part: CODE_PART[p], boardTicks: 0, ticks: 0, codeCut: 0, codeCutBoardTicks: 0, rows: [], refused: new Map(), messages: new Map() }]));
    const runRows = new Map<string, number>();
    for (const r of rows) {
        if (!r.reports.length) continue;
        const best = bestSeen(r.reports);
        const byRun = new Map<string, AttemptReport[]>();
        for (const rep of r.reports) {
            const run = rep.attempt.run ?? rep.attempt.kind;
            byRun.set(run, [...(byRun.get(run) ?? []), rep]);
        }
        const sums = new Map<Phase, { n: number; cut: number }>();
        for (const [run, reps] of byRun) {
            bump(runRows, run);
            const scale = reps[0]!.attempt.kind === 'bench' ? 1 / reps.length : 1;
            for (const rep of reps) {
                for (const w of phaseWaste(rep.stats, best)) {
                    const sum = sums.get(w.p) ?? { n: 0, cut: 0 };
                    sum.n += (w.n * scale) / byRun.size;
                    sum.cut += (Math.min(w.n, w.codeCut) * scale) / byRun.size;
                    sums.set(w.p, sum);
                    const part = parts.get(w.p)!, st = rep.stats.get(w.p)!;
                    if (w.n > 0) {
                        for (const [k, c] of st.refused) bump(part.refused, k, c);
                        for (const [k, c] of st.messages) bump(part.messages, k, c);
                    }
                }
            }
        }
        for (const [p, sum] of sums) {
            if (sum.n <= 0) continue;
            const part = parts.get(p)!;
            part.ticks += sum.n;
            part.codeCut += sum.cut;
            part.codeCutBoardTicks += sum.cut * r.openBoards;
            part.boardTicks += sum.n * r.openBoards;
            part.rows.push({ row: r.row, ticks: sum.n, openBoards: r.openBoards });
        }
    }
    const ranked = [...parts.values()].filter(p => p.ticks > 0).sort((a, b) => b.boardTicks - a.boardTicks);
    log(`\n== shared waste: ${rows.filter(r => r.reports.length).length} of ${rows.length} row(s) measured; runs: ${[...runRows].map(([run, n]) => `${run} ${n} row(s)`).join(', ') || 'none'}`);
    log('   board-ticks = the ticks above the floor x the boards open at the row, the mean over the runs that played the row (the bench seeds count as one run)');
    for (const [i, p] of ranked.entries()) {
        const rowsText = [...p.rows].sort((a, b) => b.ticks * b.openBoards - a.ticks * a.openBoards).slice(0, 5).map(x => `${x.row} ${fmt(x.ticks)} t x ${x.openBoards}`).join(', ');
        const causeText = [p.refused.size ? `refused ${top(p.refused, 3)}` : '', p.messages.size ? `messages ${top(p.messages, 3)}` : ''].filter(Boolean).join('; ');
        log(`SHARED ${i + 1} ${p.part} (${p.phase}): ${fmt(p.boardTicks)} board-t = ${fmt(p.ticks)} t over ${p.rows.length} row(s); code can cut ${fmt(p.codeCut)} t (${fmt(p.codeCutBoardTicks)} board-t); rows: ${rowsText}${causeText ? `; ${causeText}` : ''}`);
    }
    const open = new Map(rows.map(r => [r.row, r.openBoards]));
    const byCause = new Map<string, { count: number; weight: number; runs: Map<string, number>; rows: Map<string, number>; outside: number }>();
    for (const c of causes) {
        const e = byCause.get(c.cause) ?? { count: 0, weight: 0, runs: new Map(), rows: new Map(), outside: 0 };
        e.count += c.count;
        bump(e.runs, c.run, c.count);
        bump(e.rows, c.row, c.count);
        const boards = open.get(c.row);
        if (boards === undefined) e.outside += c.count;
        else e.weight += c.count * boards;
        byCause.set(c.cause, e);
    }
    log(`\n== shared log causes: counts per run (a log line holds no ticks; a bench count is the mean per seed). A wait offline is a relog: ${RELOG_TICKS} t on each open board`);
    for (const [cause, e] of [...byCause].sort((a, b) => b[1].weight - a[1].weight)) {
        const relog = cause.startsWith('wait offline') ? `; ${fmt(e.weight * RELOG_TICKS)} board-t of relogs` : '';
        log(`CAUSE ${cause}: ${fmt(e.count)} over ${e.rows.size} row(s) (${[...e.runs].map(([r, n]) => `${r} ${fmt(n)}`).join(', ')}); open-board weight ${fmt(e.weight)}${relog}${e.outside ? `; ${fmt(e.outside)} in rows outside the order` : ''}; rows: ${[...e.rows].sort((a, b) => b[1] * (open.get(b[0]) ?? 0) - a[1] * (open.get(a[0]) ?? 0)).map(([r, n]) => `${r} ${fmt(n)}`).join(', ')}`);
    }
    return ranked.map(({ refused: _r, messages: _m, ...p }) => p);
}

// The ready rule (tools/ironman-stage-review.ts header) has two checks. The CODE check: each phase passes when the ticks
// of it that code can cut (bot waits, commands with no effect, refused commands) are within max(10%, 20 t) of its floor.
// The rest of the ticks above the floor (server chance timers, combat hit rolls, walks above the path floor) do not
// fail it, and the verdict names them. The METHOD check is the reviewer's: the "method" field of the row in
// scripts/ironman-live-run/ready-rows.json records the evidence that the method (tool, gear, site, order) is the best
// measured option for those ticks.

/** The code check of one attempt: the phases whose cuttable ticks are over the margin, and the uncuttable ticks. */
export function codeCheck(phases: readonly PhaseWaste[]): { pass: boolean; over: PhaseWaste[]; uncut: PhaseWaste[] } {
    const over = phases.filter(w => w.cut > w.margin);
    return { pass: !over.length, over, uncut: phases.filter(w => w.uncut > 0).sort((x, y) => y.uncut - x.uncut) };
}

/** The READY_CHECK line of one attempt. */
export function readyCheckLine(phases: readonly PhaseWaste[]): string {
    const { pass, over, uncut } = codeCheck(phases);
    const fails = over.map(w => `${w.p} cut ${w.cut} t over a margin of ${w.margin} (+${w.n} above floor)`).join('; ');
    const rest = uncut.map(w => `${w.p} ${w.uncut} t (${w.uncutCause})`).join('; ');
    return `READY_CHECK code ${pass ? 'pass' : `fail: ${fails}`}; uncuttable: ${rest || 'none'}`;
}

/** The READY_ROW line: the code check over the attempts and the spread of their board cost, so luck shows as luck. */
export function readyRowLine(row: string, reports: readonly AttemptReport[], code: readonly boolean[]): string {
    const cost = reports.map(r => r.ticks + 6 * r.logins);
    const lo = Math.min(...cost), hi = Math.max(...cost);
    const passed = code.filter(Boolean).length;
    // A bench label holds the record's folder: keep its last part (seed-7 aiobf_x).
    const label = (r: AttemptReport) => r.attempt.label.replace(/\S*[\\/]/g, '');
    return `READY_ROW ${row}: code ${passed === code.length ? 'pass' : 'fail'} (${passed}/${code.length} attempt(s) pass); board cost ${reports.map((r, i) => `${label(r)} ${cost[i]}`).join(', ')}; spread ${lo}-${hi} t (${lo ? Math.round((hi - lo) / lo * 100) : 0}%); method: the reviewer's "method" in ready-rows.json`;
}

/** Print the measure of each attempt and the bench against live comparison (the header of this file). */
export function measureReport(row: string, attempts: readonly Attempt[], log: (line: string) => void = console.log, path?: PathSteps): AttemptReport[] {
    const reports = attempts.map(a => ({ attempt: a, stats: phaseStats(a.spans, path), ticks: a.spans.reduce((n, s) => n + s.ticks.length, 0), logins: a.spans.filter(s => s.login).length }));
    const best = bestSeen(reports);
    const code: boolean[] = [];
    log(`\n== measure ${row}: ${attempts.length} attempt(s) from tick records`);
    for (const r of reports) {
        const { attempt: a, stats } = r;
        const offline = a.spans.slice(1).reduce((n, s, i) => n + Math.max(0, (s.startedAt - (a.spans[i]!.endedAt ?? s.startedAt)) / 1000), 0);
        log(`MEASURE ${a.label}: board cost ${r.ticks + 6 * r.logins} t = logged-in ${r.ticks} t + 6 x ${r.logins} login(s) in the row (a login after the account's first is a relog)${offline ? `; offline ${Math.round(offline)} s of wall time between sessions (no board ticks)` : ''}`);
        for (const span of a.spans) {
            const steps = span.steps ?? [];
            steps.forEach((st, i) => {
                const to = steps[i + 1]?.from ?? span.to;
                const ticks = span.ticks.filter(k => k.t > st.from && k.t <= to);
                const by = new Map<string, number>();
                for (const k of ticks) bump(by, k.phase === 'action' ? `action ${k.skill ?? 'no XP'}` : k.idle === 'botWait' ? 'bot wait' : k.phase);
                log(`  STEP ${st.step}: ${ticks.length} t (${top(by, 4)})`);
            });
        }
        const phases = phaseWaste(stats, best);
        for (const w of phases) {
            const st = stats.get(w.p)!;
            log(`  PHASE ${w.p}: ${st.ticks} t, ${st.commands} command(s); idle timer ${st.timer}, bot wait ${st.botWait}, respawn ${st.respawn}, script ${st.script}, rule ${st.rule}, rest ${st.rest}; ${w.floorLabel}`);
            if (st.timer) log(`    timer rule: ${[...st.timerRules].join('; ')}`);
            if (st.toward.size) log(`    toward: ${top(st.toward, 8)}`);
            if (st.skills.size) log(`    by skill: ${[...st.skills].sort((x, y) => y[1].ticks - x[1].ticks).map(([k, v]) => `${k} ${v.ticks} t (${v.rewards} reward(s))`).join(', ')}`);
            log(`    packets ${st.packets}${st.ops.size ? `: ${top(st.ops, 6, op => opcodeName(op))}` : ' (none recorded: a record from before the n lines, or no command)'}`);
        }
        const waste = phases.filter(w => w.n > 0).sort((x, y) => y.n - x.n);
        log(`  WASTE ${waste.reduce((n, w) => n + w.n, 0)} t above floor: ${waste.map(w => `${w.p} +${w.n} (${w.cause})`).join(' | ') || 'none'}`);
        log(`  ${readyCheckLine(phases)}`);
        code.push(codeCheck(phases).pass);
    }
    if (reports.length) log(readyRowLine(row, reports, code));
    const bench = reports.filter(r => r.attempt.kind === 'bench'), live = reports.filter(r => r.attempt.kind === 'live');
    if (bench.length && live.length) {
        const mean = (rs: AttemptReport[], f: (st: PhaseStat) => number, p: Phase) => rs.reduce((n, r) => n + f(r.stats.get(p)!), 0) / rs.length;
        log(`BENCH_VS_LIVE ${row}: bench ${bench.length} attempt(s) mean ${Math.round(bench.reduce((n, r) => n + r.ticks, 0) / bench.length)} t, live ${live.length} mean ${Math.round(live.reduce((n, r) => n + r.ticks, 0) / live.length)} t`);
        for (const p of PHASES) {
            const b = mean(bench, s => s.ticks, p), l = mean(live, s => s.ticks, p);
            if (!b && !l) continue;
            const factors: [string, number][] = [
                ['bot waits', mean(bench, s => s.botWait, p) - mean(live, s => s.botWait, p)],
                ['commands with no effect', mean(bench, s => s.rest, p) - mean(live, s => s.rest, p)],
                ['server timers', mean(bench, s => s.timer, p) - mean(live, s => s.timer, p)],
                ['walk ticks', mean(bench, s => s.walkTicks, p) - mean(live, s => s.walkTicks, p)],
            ];
            const players = (rs: AttemptReport[]) => mean(rs, s => (s.ticks ? s.players / s.ticks : 0), p);
            const reason = factors.filter(([, d]) => Math.abs(d) >= 1).sort((x, y) => Math.abs(y[1]) - Math.abs(x[1])).map(([k, d]) => `${k} ${d > 0 ? '+' : ''}${Math.round(d)}`).join(', ');
            log(`  ${p}: bench ${Math.round(b)} t, live ${Math.round(l)} t (${b - l >= 0 ? '+' : ''}${Math.round(b - l)}); bench minus live: ${reason || 'no factor of 1 t or more'}; players near ${players(bench).toFixed(1)} vs ${players(live).toFixed(1)}`);
        }
        const start = (r: AttemptReport) => r.attempt.spans[0]?.ticks[0];
        const bs = start(bench[0]!), ls = start(live[0]!);
        if (bs && ls) log(`  start tile: bench ${bs.x},${bs.z},${bs.level}, live ${ls.x},${ls.z},${ls.level}`);
    }
    return reports;
}

// Runs Jogre bone fires beside the log fires of one Firemaking line.
// Logs: a roll each 4 ticks (skill_firemaking/scripts/firemaking.rs2, %action_delay). Jogre bones: tinderbox on a bone in
// the pack drops that bone and starts a 3-tick timer, which lights a Jogre bone on the tile where the player then stands
// (quests/quest_tbwt/scripts/tbwt_jogre_bones.rs2). The timer does not read %action_delay. A walk or an interaction with
// the ground clears it, so the log after an armed timer comes from the pack.
// Clock: a packet that is sent when the client shows tick n counts in tick n + 1. A fire in tick T pushes the player one
// tile west in tick T, refuses the packets of T + 1 and pays its XP in T + 1.
// Trade of a full pack (interface_trade/scripts/trade.rs2) between the log fires of T and T + 4. The server reads the
// players in a random order, and the same clicks fit both orders:
//   T - 1  the player asks the helper, before its log burns
//   T + 1  the helper asks. The window opens now when the player comes first in the order, else at the ask of T + 2.
//   next   the helper offers everything and accepts
//   T + 3  the player accepts both screens
//   last   the helper confirms: T + 3 when the player comes first, else T + 4, before the player's click on the next log
// A click on a log closes an open trade and the items go back, so a trade that fails costs bone fires and no log fire.
import type { Session } from '../packages/core/src/inprocess';
import { waitTicks } from '../packages/core/src/ticks';

export const OBJ_JOGRE_BONES = 3125;
export const TINDERBOX = 590;
export const JOGRE_XP = 2250;
const LOG_LEVELS: Readonly<Record<number, number>> = { 1511: 1, 1521: 15, 1519: 30, 1517: 45, 1515: 60, 1513: 75 };

export type FmOp =
    | { op: 'pack-log' | 'ground-log' | 'take'; id: number; x: number; z: number; again?: true }
    | { op: 'arm'; x: number; z: number }
    /** `ask`: the trade request before the log fire. `trade`: the ticks after that fire, on the tile where it pushed the player.
     * `size` is the number of items. The acts with `again` play when the first trade failed:
     * a second trade and a ground log after it, then a trade with `wait`, which stops the logs until the pack is full. */
    | { op: 'ask'; x: number; z: number; load: number; size: number; again?: true }
    | { op: 'trade'; x: number; z: number; load: number; size: number; again?: true; wait?: true }
    | { op: 'jogre'; x: number; z: number };

export interface FmFire { op: 'pack-log' | 'ground-log' | 'jogre'; tick: number; x: number; z: number }
export interface FmRunResult { ok: boolean; reason: string; fires: FmFire[]; skipped: number }

export const TRADE_OFFER_ALL = { componentId: 3322, optionIndex: 4 }, TRADE_ACCEPT = 3420, TRADE_CONFIRM = 3546;
const LOG_CLOCK = 4, TIMER = 3, PACK_SLOTS = 28;
/** From this level each roll of a fire succeeds (stat_random(firemaking, 64, 512)). */
const SURE_LEVEL = 43;
/** The most ticks without a log fire for the last try of a trade. A lost pack costs about 25. */
const TRADE_WAIT = 14;
/** At level 1 a roll fails 3 times in 4, so 12 failed rolls in a row are normal. */
const MAX_MISSES = 60;
/** The timer can start a little before the level of sure rolls. The log fire between the start of the timer
 * and the bone fire gives the last levels. */
const ARM_LEVEL = 40;

/**
 * Plays the acts in order. The log clock decides: a log click that comes one tick late starts a new attempt and costs 4 ticks,
 * and a lost bone costs about 1 tick. So an act that would delay the next log is left out, and no act waits for the proof of
 * the act before it.
 */
export async function runFmOps(s: Session, ops: readonly FmOp[], opt: { stop?: () => boolean; trace?: (line: string) => void; givers?: readonly string[] } = {}): Promise<FmRunResult> {
    const fires: FmFire[] = [];
    const trace = opt.trace ?? (() => {});
    const stop = opt.stop ?? (() => false);
    type Tile = { x: number; z: number };
    const pos = () => { const p = s.sdk.getState()!.player!; return { x: p.worldX, z: p.worldZ }; };
    const steps = (t: Tile) => { const p = pos(); return Math.max(Math.abs(p.x - t.x), Math.abs(p.z - t.z)); };
    const on = (t: Tile) => steps(t) === 0;
    const pack = () => s.sdk.getInventory() as { id: number; slot: number }[];
    const slot = (id: number) => pack().find(i => i.id === id)?.slot;
    const held = (id: number) => pack().filter(i => i.id === id).length;
    const level = () => s.sdk.getSkill('Firemaking')?.baseLevel ?? 1;
    const usable = (id: number) => level() >= (LOG_LEVELS[id] ?? 100);
    const KINDS = Object.keys(LOG_LEVELS).map(Number).sort((a, b) => LOG_LEVELS[b]! - LOG_LEVELS[a]!);
    const packLog = (id: number) => [id, ...KINDS].find(k => usable(k) && slot(k) !== undefined);
    const useOn = (id: number) => {
        const a = slot(TINDERBOX), b = slot(id);
        if (a !== undefined && b !== undefined) void s.direct({ type: 'useItemOnItem', sourceSlot: a, targetSlot: b, reason: 'SDK' });
    };
    const click = (id: number, t: Tile, optionIndex: 3 | 4) => void s.direct({ type: 'interactGroundItem', x: t.x, z: t.z, itemId: id, optionIndex, reason: 'SDK' });
    const ground = (id: number, t: Tile) => ((s.sdk.getState() as { groundItems?: { id: number; x: number; z: number }[] } | undefined)?.groundItems ?? [])
        .some(g => g.id === id && g.x === t.x && g.z === t.z);
    const lies = (o: { id?: number; x: number; z: number }) => [o.id ?? 0, ...KINDS].find(q => usable(q) && ground(q, o));
    const beat = async () => {
        await waitTicks(s, 1);
        const st = s.sdk.getState();
        if (st?.dialog?.isOpen || st?.modalOpen) void s.direct({ type: 'closeModal', reason: 'SDK' });
    };
    const walk = async (t: Tile) => {
        for (let n = 0; !on(t) && n < 40 && !stop(); n++) {
            if (n % 5 === 0) void s.direct({ type: 'walkTo', x: t.x, z: t.z, running: true, reason: 'SDK' });
            await beat();
        }
    };
    // `free`: the first tick whose packets count. `due`: the tick of the next log roll. `boneDue`: the tick of the bone timer, or 0.
    let free = s.tick() + 1, due = -Infinity, boneDue = 0, skipped = 0;
    const lit = (op: FmFire['op'], at: Tile) => {
        fires.push({ op, tick: s.tick(), x: at.x, z: at.z });
        free = s.tick() + 2;
        if (op !== 'jogre') due = s.tick() + LOG_CLOCK;
        if (op === 'jogre' || boneDue <= s.tick()) boneDue = 0;
        trace(`FIRE ${op} t=${s.tick()} ${at.x},${at.z}`);
    };
    const skip = (o: FmOp, why: string) => { skipped++; trace(`SKIP ${o.op} t=${s.tick()} ${why} me=${JSON.stringify(pos())}`); };
    const done = (ok: boolean, reason: string): FmRunResult => ({ ok, reason, fires, skipped });

    /** Takes items of one tile while the clock leaves a tick for each. Returns the items that stay on the ground. */
    const take = async (t: Tile, ids: readonly number[]): Promise<number[]> => {
        const before = new Map(ids.map(id => [id, held(id)] as const));
        for (;;) {
            while (s.tick() + 1 < free && !stop()) await beat();
            const got = new Map([...before].map(([id, n]) => [id, held(id) - n] as const));
            const rest = ids.filter(id => { const n = got.get(id)!; if (n > 0) got.set(id, n - 1); return n <= 0; });
            const id = rest.find(k => ground(k, t));
            const at = s.tick() + 1 + Math.max(0, Math.ceil(steps(t) / 2) - 1);
            if (id === undefined || stop() || (due !== -Infinity && at >= due)) return rest;
            // Lost logs can fill the pack with bones. A log is worth more than a bone.
            const spare = pack().length >= PACK_SLOTS && id !== OBJ_JOGRE_BONES ? slot(OBJ_JOGRE_BONES) : undefined;
            if (spare !== undefined) void s.direct({ type: 'dropItem', slot: spare, reason: 'SDK' });
            click(id, t, 3);
            await beat();
            trace(`TAKE ${id} t=${s.tick()} held=${pack().length}`);
        }
    };

    // The first click on a log starts a 3-tick attempt. A pickup in these ticks does not stop its clock.
    const firstLog = ops.find((o): o is Extract<FmOp, { id: number }> => o.op === 'ground-log');
    if (ops[0]?.op === 'take' && firstLog && on(firstLog)) {
        click(firstLog.id, firstLog, 4);
        due = s.tick() + 1 + 3;
        await beat();
    }
    const giver = (load: number) => {
        const name = opt.givers?.[load]?.toLowerCase();
        return ((s.sdk.getState() as { nearbyPlayers?: { index: number; name: string; worldX: number; worldZ: number }[] } | undefined)?.nearbyPlayers ?? []).find(p => p.name.toLowerCase() === name);
    };
    const beside = (p: { worldX: number; worldZ: number }) => { const m = pos(); return Math.abs(m.x - p.worldX) + Math.abs(m.z - p.worldZ) === 1; };
    const request = (p: { index: number }) => void s.direct({ type: 'interactPlayer', playerIndex: p.index, optionIndex: 4, approach: false, reason: 'SDK' });
    const press = (componentId: number) => void s.direct({ type: 'clickComponent', componentId, reason: 'SDK' });
    /** Drops what does not fit beside the items of the trade: bones that lost their fire, then the lowest logs. */
    const makeRoom = (size: number, leaves: number) => {
        const over = pack().length - leaves + size - PACK_SLOTS;
        const order = (id: number) => (id === OBJ_JOGRE_BONES ? 0 : LOG_LEVELS[id] ?? 100);
        const spare = pack().filter(i => i.id !== TINDERBOX).sort((a, b) => order(a.id) - order(b.id));
        for (const i of spare.slice(0, Math.max(0, Math.min(over, 4)))) void s.direct({ type: 'dropItem', slot: i.slot, reason: 'SDK' });
    };
    // The pack before the last trade. The trade came when the pack is larger after it.
    let traded: { from: number; size: number } | undefined, tryAgain = false;
    const received = () => !traded || pack().length >= traded.from + traded.size / 2;

    let owed: number[] = [];
    for (let k = 0; k < ops.length; k++) {
        const o = ops[k]!, at = { x: o.x, z: o.z };
        if (stop()) return done(false, 'stopped');
        // The answer of the second trade can show before its log burns, so that log does not read the pack.
        if ('again' in o && o.again && (o.op === 'ground-log' ? !tryAgain : received())) continue;
        // The XP of a fire shows one tick after the push, and the level decides which log burns. A bone fire can come in that tick.
        while (o.op !== 'jogre' && o.op !== 'trade' && s.tick() + 1 < free && !stop()) await beat();
        if (o.op === 'take') {
            const ids = [o.id];
            while (ops[k + 1]?.op === 'take') ids.push((ops[++k] as { id: number }).id);
            owed = await take(at, ids.sort((a, b) => Number(a === OBJ_JOGRE_BONES) - Number(b === OBJ_JOGRE_BONES)));
            if (owed.length) skip(o, `left ${owed.join(',')}`);
            continue;
        }
        if (o.op === 'ask') {
            if (!giver(o.load)) { skip(o, 'no helper'); continue; }
            const log = ops.slice(k + 1).find(q => q.op === 'ground-log' || q.op === 'pack-log');
            const ready = () => { const p = giver(o.load); return p && beside(p) ? p : undefined; };
            // The next log burns on this tile, so the walk is not lost.
            if (!on(at)) await walk(at);
            while (!ready() && s.tick() + 2 < due && !stop()) await beat();
            const p = ready();
            if (!on(at) || !p || s.tick() + 1 === due) { skip(o, `helper ${p ? 'here' : 'away'}, log ${due}`); continue; }
            makeRoom(o.size, log?.op === 'pack-log' && !lies(log) ? 1 : 0);
            request(p);
            await beat();
            trace(`ASK ${o.load} t=${s.tick()}`);
            continue;
        }
        if (o.op === 'trade') {
            if (o.wait) {
                if (!on(at)) await walk(at);
                for (const end = s.tick() + TRADE_WAIT; s.tick() < end && !received() && !stop(); await waitTicks(s, 1)) {
                    const t = s.sdk.getTradeState(), p = giver(o.load);
                    if (!p) break;
                    if (t.isOpen) { if (t.theirOffer.length || t.screen === 'confirm') { if (t.screen !== 'confirm') press(TRADE_ACCEPT); press(TRADE_CONFIRM); } }
                    else if ((end - s.tick()) % 3 === 0 && beside(p)) { makeRoom(o.size, 0); request(p); }
                }
                trace(`TRADE ${o.load} t=${s.tick()} held=${pack().length} waited ${received() ? '' : (s.sdk.getState()?.gameMessages ?? []).slice(-6).map(m => `${m.tick} ${m.text}`).join(' | ')}`);
                continue;
            }
            const from = pack().length;
            tryAgain = !!o.again;
            if (!on(at) || !giver(o.load) || s.tick() + 2 >= due) { skip(o, `log ${due}`); traded = { from, size: o.size }; continue; }
            traded = { from, size: o.size };
            for (; s.tick() + 1 < due && !stop(); await waitTicks(s, 1)) {
                const t = s.sdk.getTradeState(), p = giver(o.load), left = due - s.tick() - 1;
                trace(`WINDOW t=${s.tick()} ${t.screen ?? 'none'} offer=${t.theirOffer.length} helper=${p ? `${p.worldX},${p.worldZ}` : 'away'}${s.sdk.getState()?.dialog?.isOpen ? ' dialog' : ''}`);
                if (t.isOpen && t.partner && t.partner.toLowerCase() !== p?.name.toLowerCase()) void s.direct({ type: 'closeModal', reason: 'SDK' });
                else if (t.isOpen) { if (left === 1) { if (t.screen !== 'confirm') press(TRADE_ACCEPT); press(TRADE_CONFIRM); } }
                else {
                    if (s.sdk.getState()?.dialog?.isOpen) void s.direct({ type: 'closeModal', reason: 'SDK' });
                    if (left === 2 && p && beside(p)) request(p);
                }
            }
            trace(`TRADE ${o.load} t=${s.tick()} held=${pack().length}`);
            continue;
        }
        if (o.op === 'arm') {
            // A walk and a trade request clear the timer.
            if (!received() && ops[k - 1]?.op === 'ask') { skip(o, 'trade again'); continue; }
            if (s.tick() + 1 >= due) { skip(o, 'no tick left'); continue; }
            const next = ops.slice(k + 1).find(q => q.op === 'jogre');
            // The timer must end after the next log fire, and its roll must succeed.
            if (level() < ARM_LEVEL || slot(OBJ_JOGRE_BONES) === undefined || packLog(0) === undefined || !next || !ground(OBJ_JOGRE_BONES, next)) { skip(o, 'no bone, log or level'); continue; }
            if (!on(at)) await walk(at);
            while (s.tick() + 1 < Math.max(free, due - 2) && !stop()) await beat();
            if (s.tick() + 1 >= due) { skip(o, 'no tick left'); continue; }
            const n = held(OBJ_JOGRE_BONES);
            useOn(OBJ_JOGRE_BONES);
            await beat();
            boneDue = s.tick() + TIMER + (held(OBJ_JOGRE_BONES) < n ? 0 : 1);
            trace(`ARM t=${boneDue - TIMER}`);
            continue;
        }
        if (o.op === 'jogre') {
            // After a bone fire the first packet counts 2 ticks later. A click for the next log clears the timer.
            if (!boneDue || !on(at) || boneDue + 2 > due) { skip(o, `timer ${boneDue}, log ${due}`); boneDue = 0; continue; }
            while (on(at) && s.tick() <= boneDue && !stop()) await beat();
            if (on(at)) { skip(o, 'no fire'); boneDue = 0; } else lit('jogre', at);
            continue;
        }

        const planned: number = o.id;
        // A pack log burns from the ground when the pack has none that the level allows.
        const lying = () => (o.op === 'ground-log' || packLog(planned) === undefined ? lies(o) : undefined);
        let id = lying(), fromPack = id === undefined, log = id ?? packLog(planned) ?? 0, n = held(log);
        if (!log) { skip(o, `no log ${planned}`); owed = []; continue; }
        const send = () => { if (fromPack) useOn(log); else { boneDue = 0; click(log, at, 4); } };
        if (fromPack && !on(at)) await walk(at);
        while (s.tick() + 1 < (fromPack ? Math.max(free, due) : free) && !stop()) await beat();
        send();
        let start = s.tick() + 1, stood = on(at), fire: FmFire['op'] | undefined, misses = 0;
        // One tick. It says if a fire pushed the player off the tile.
        const burned = async (): Promise<boolean> => {
            await beat();
            if (on(at)) {
                if (!stood) { stood = true; start = Math.max(start, s.tick()); }
                return false;
            }
            // A roll in the tick of the arrival pushes at once, so the player never shows on the tile.
            const p = pos();
            if (!stood && !(s.tick() >= due && p.x === at.x - 1 && p.z === at.z)) return false;
            // A late click leaves the timer time to light its own bone on this tile. The log stays there, and its clock runs.
            const bone = fromPack && boneDue > 0 && s.tick() !== due && (s.tick() === boneDue || s.tick() === boneDue + 1);
            fire = bone ? 'jogre' : fromPack ? 'pack-log' : 'ground-log';
            return true;
        };
        while (misses < (level() < SURE_LEVEL ? MAX_MISSES : 4) && !stop() && !await burned()) {
            if (!stood) { if (s.tick() - start > 12) break; continue; }
            if (due < start) due = start + LOG_CLOCK - 1;
            if (s.tick() < due) continue;
            // A failed roll or a late click: both give the next roll 4 ticks later.
            misses++;
            due += LOG_CLOCK;
            trace(`MISS t=${s.tick()} ${o.op} level=${level()}`);
            if (await burned()) break;
            if (!fromPack && (id = lying()) !== log) {
                // A second click for a pickup can take the log of this tile. It is in the pack then.
                fromPack = id === undefined;
                log = id ?? packLog(planned) ?? 0;
                n = held(log);
                if (!log) break;
                if (fromPack) { send(); start = s.tick() + 1; due = start + LOG_CLOCK - 1; continue; }
            }
            if (fromPack) {
                if (await burned()) break;
                if (held(log) === n) { send(); start = s.tick() + 1; due = start + LOG_CLOCK - 1; }
                continue;
            }
            const extra = owed.find(q => ground(q, at));
            if (extra !== undefined) {
                const had = held(extra);
                click(extra, at, 3);
                if (await burned()) break;
                if (held(extra) > had) owed.splice(owed.indexOf(extra), 1);
            }
            send();
        }
        owed = [];
        if (fire) lit(fire, at); else skip(o, `log ${log} did not light`);
    }
    while (s.tick() < free - 1) await beat();
    return done(true, 'done');
}

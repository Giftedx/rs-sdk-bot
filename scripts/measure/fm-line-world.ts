// A small copy of the server rules that decide the Jogre route: the log clock, the bone timer, the refused packets after a
// fire, clicks that come one tick late, and the trades with the helpers in a random player order. It plays a run in
// milliseconds, so it gives the share of runs under a time.
// Rules: skill_firemaking/scripts/firemaking.rs2, quests/quest_tbwt/scripts/tbwt_jogre_bones.rs2 and
// interface_trade/scripts/trade.rs2. Its only walls
// are those at the ends of the rows.
// Usage: bun scripts/measure/fm-line-world.ts [--late 0.04] [--runs 300] [--under 630]
import type { Session } from '../../packages/core/src/inprocess';
import { levelForXp } from '../../packages/planner/src/curve';
import { type FmOp, type FmRunResult, JOGRE_XP, OBJ_JOGRE_BONES, runFmOps, TINDERBOX, TRADE_ACCEPT, TRADE_CONFIRM } from '../firemaking-cadence';
import { buildJogreRoute, giveJogreLoad, JOGRE_WALLS, type JogreTrade } from '../firemaking-jogre';
import { FIREMAKING_TIERS } from '../firemaking-specialist';

type Act = Record<string, unknown> & { type: string };
interface Drop { id: number; x: number; z: number }
const tier = (id: number) => FIREMAKING_TIERS.find(t => t.itemId === id);

export interface LineRun { result: FmRunResult; ticks: number; level: number; xp: number; late: number; trades: number }

/** A player in the copy of the trade rules. Player 0 burns the logs, and each other player hands over one load. */
interface Trader { x: number; z: number; pack: (number | undefined)[]; offer: number[]; partner: number; status: '' | 'asked' | 'main' | 'confirm'; screen: '' | 'offer' | 'confirm'; inbox: Act[]; ask: number; way: { x: number; z: number } | undefined }
const trader = (x: number, z: number, pack: readonly number[]): Trader => ({ x, z, pack: [...pack], offer: [], partner: -1, status: '', screen: '', inbox: [], ask: -1, way: undefined });
const put = (t: Trader, id: number) => { const k = t.pack.findIndex(p => p === undefined); if (k >= 0) t.pack[k] = id; else t.pack.push(id); };
const NAME = (k: number) => `player${k}`;

/** Plays the acts on a fresh world. `late` is the share of the ticks whose clicks count one tick later. */
export async function playLine(ops: readonly FmOp[], drops: readonly Drop[], o: { late?: number; random?: () => number; trace?: (line: string) => void; xp?: number; pack?: readonly number[]; trades?: readonly JogreTrade[]; order?: () => number } = {}): Promise<LineRun> {
    const random = o.random ?? Math.random, late = o.late ?? 0;
    const ground = drops.map(d => ({ ...d }));
    const me = trader(ops[0]!.x, ops[0]!.z, [TINDERBOX, ...(o.pack ?? [])]), pack = me.pack;
    const helpers = (o.trades ?? []).map(t => trader(t.spots[0]!.wait.x, t.spots[0]!.wait.z, t.ids)), all = [me, ...helpers];
    const shuffle = o.order ?? Math.random;
    let order: Trader[] = [], reroll = 0, given = 0;
    let tick = 0, xp = o.xp ?? 0, clock = -1, freeAt = 0, timer = 0, trigger = false, lateTicks = 0;
    // The level messages: `levels` wait, one is open. Each opens in the queue step of a tick, after the clicks and the bone timer.
    let levels = 0, message = false, closing = false;
    let target: { id: number; x: number; z: number; op: number } | undefined, way: { x: number; z: number } | undefined, resume: (() => void) | undefined;
    const watchers = new Set<() => void>();
    const level = () => levelForXp(xp);
    const roll = () => Math.floor(random() * 256) < 1 + Math.floor(64 * (99 - level()) / 98) + Math.floor(512 * (level() - 1) / 98);
    const lying = (id: number, t: { x: number; z: number }) => ground.findIndex(g => g.id === id && g.x === t.x && g.z === t.z);
    const burn = (id: number, gain: number) => {
        const at = { x: me.x, z: me.z };
        me.x += JOGRE_WALLS.has(`${me.x},${me.z}`) ? 1 : -1;
        freeAt = tick + 1;
        resume = () => { const k = lying(id, at); if (k >= 0) ground.splice(k, 1); const was = level(); xp += gain; if (level() > was) levels++; };
    };
    const light = (id: number, x: number, z: number) => {
        const kind = tier(id)!;
        if (lying(id, { x, z }) < 0 || level() < kind.reqLevel) { target = undefined; return; }
        target = { id, x, z, op: 4 };
        if (clock < tick) clock = tick + 3;
        else if (clock === tick) {
            clock = tick + 4;
            if (roll()) { target = undefined; burn(id, kind.xp25x); }
        }
    };
    const moved = () => { if (trigger) { trigger = false; timer = 0; } };
    const close = (t: Trader) => {
        const other = all[t.partner];
        for (const p of [t, other]) if (p?.screen) { for (const id of p.offer) put(p, id); Object.assign(p, { offer: [], screen: '', partner: -1 }); }
    };
    /** The clicks on the two trade screens. */
    const tradeClick = (t: Trader, a: Act) => {
        const other = all[t.partner];
        if (!t.screen || !other) return;
        if (a.type === 'clickComponentWithOption') {
            const id = t.pack[Number(a.slot)];
            if (t.screen !== 'offer' || id === undefined) return;
            t.pack.forEach((p, k) => { if (p === id) { t.offer.push(id); t.pack[k] = undefined; } });
            t.status = other.status = '';
        } else if (a.componentId === TRADE_ACCEPT && t.screen === 'offer') {
            t.status = 'main';
            if (other.status !== 'main') return;
            if ([[t, other], [other, t]].some(([p, q]) => p!.pack.filter(i => i !== undefined).length + q!.offer.length > 28)) { close(t); return; }
            for (const p of [t, other]) Object.assign(p, { screen: 'confirm', status: '' });
        } else if (a.componentId === TRADE_CONFIRM && t.screen === 'confirm') {
            t.status = 'confirm';
            if (other.status !== 'confirm') return;
            [t.offer, other.offer] = [other.offer, t.offer];
            given++;
            close(t);
        }
    };
    const request = (t: Trader) => {
        const other = all[t.ask]!, k = all.indexOf(t);
        if (Math.abs(other.x - t.x) + Math.abs(other.z - t.z) !== 1) return;
        const who = t.ask;
        t.ask = -1;
        if (other.screen || (other === me && (resume || message))) return;
        t.partner = who;
        if (other.partner === k && t.status === 'asked') {
            for (const p of [t, other]) Object.assign(p, { screen: 'offer', status: '', ask: -1, way: undefined });
            target = undefined; way = undefined;
        } else other.status = 'asked';
    };
    const helperTurn = (t: Trader) => {
        if (t.screen) return;
        if (t.ask >= 0) {
            const p = all[t.ask]!;
            if (Math.abs(p.x - t.x) + Math.abs(p.z - t.z) !== 1) t.x += Math.sign(p.x - t.x);
            request(t);
        } else if (t.way) { t.x += Math.sign(t.way.x - t.x); t.z += Math.sign(t.way.z - t.z); }
    };
    const packet = (a: Act) => {
        if (a.type === 'clickComponent' || a.type === 'clickComponentWithOption') { tradeClick(me, a); return; }
        close(me);
        // A close click works in the queue step. Each other click closes the message at once.
        if (a.type === 'closeModal') closing = true; else message = false;
        if (a.type === 'interactPlayer') { target = undefined; way = undefined; me.ask = Number(a.playerIndex); return; }
        if (a.type !== 'closeModal') me.ask = -1;
        if (a.type === 'interactGroundItem') { way = undefined; target = { id: Number(a.itemId), x: Number(a.x), z: Number(a.z), op: Number(a.optionIndex) }; return; }
        if (a.type === 'walkTo') { target = undefined; way = { x: Number(a.x), z: Number(a.z) }; moved(); return; }
        if (a.type === 'dropItem') { const id = pack[Number(a.slot)]; if (id !== undefined) { pack[Number(a.slot)] = undefined; ground.push({ id, x: me.x, z: me.z }); target = undefined; } return; }
        if (a.type !== 'useItemOnItem') return;
        const slot = Number(a.targetSlot), id = pack[slot];
        if (id === undefined) return;
        if (id !== OBJ_JOGRE_BONES && level() < tier(id)!.reqLevel) return;
        pack[slot] = undefined;
        ground.push({ id, x: me.x, z: me.z });
        if (id === OBJ_JOGRE_BONES) { target = undefined; timer = tick + 3; trigger = true; } else light(id, me.x, me.z);
    };
    const step = (t: { x: number; z: number }) => { for (let n = 0; n < 2; n++) { me.x += Math.sign(t.x - me.x); me.z += Math.sign(t.z - me.z); } };
    const world = () => {
        tick++;
        if (tick >= reroll) { order = all.map(t => ({ t, k: shuffle() })).sort((a, b) => a.k - b.k).map(q => q.t); reroll = tick + 100 + Math.floor(shuffle() * 51); }
        for (const t of order) {
            if (t.inbox.length && random() < late) { if (t === me) lateTicks++; continue; }
            for (const a of t.inbox) {
                if (t === me) { if (tick > freeAt) packet(a); }
                else if (a.type === 'interactPlayer') { close(t); t.way = undefined; t.ask = Number(a.playerIndex); }
                else if (a.type === 'walkTo') { close(t); t.ask = -1; t.way = { x: Number(a.x), z: Number(a.z) }; }
                else if (a.type === 'closeModal') close(t);
                else tradeClick(t, a);
            }
            t.inbox = [];
        }
        for (const t of order) if (t === me) turn(); else helperTurn(t);
    };
    const turn = () => {
        if (tick < freeAt) return;
        if (resume) { resume(); resume = undefined; }
        if (closing) closing = message = false;
        if (me.screen) return;
        if (timer && tick >= timer && tick >= freeAt && !message) {
            const k = lying(OBJ_JOGRE_BONES, me);
            if (k < 0) timer = 0;
            else if (roll()) { timer = 0; burn(OBJ_JOGRE_BONES, JOGRE_XP); return; } else timer = tick + 3;
        }
        if (tick <= freeAt && resume) return;
        if (levels && !message) { levels--; message = true; }
        const there = () => !!target && me.x === target.x && me.z === target.z;
        const act = () => {
            const t = target!;
            if (t.op === 4) { light(t.id, t.x, t.z); return; }
            target = undefined;
            const k = lying(t.id, t), room = pack.findIndex(p => p === undefined);
            if (k < 0 || (room < 0 && pack.length >= 28)) return;
            ground.splice(k, 1);
            if (room >= 0) pack[room] = t.id; else pack.push(t.id);
        };
        if (me.ask >= 0) { moved(); if (!message) request(me); return; }
        // The server lights or takes a ground item in a tick without a step.
        if (target) { moved(); if (!there()) step(target); else if (!message) act(); } else if (way) { step(way); if (me.x === way.x && me.z === way.z) way = undefined; }
    };
    const session = (t: Trader) => ({
        tick: () => tick,
        onTick: (cb: () => void) => { watchers.add(cb); return () => watchers.delete(cb); },
        direct: (a: Act) => { t.inbox.push(a); return Promise.resolve({ success: true }); },
        sdk: {
            getState: () => ({
                player: { worldX: t.x, worldZ: t.z }, groundItems: ground, tick, modalOpen: t.screen !== '', dialog: { isOpen: t === me && message },
                nearbyPlayers: all.flatMap((p, index) => (p === t ? [] : [{ index, name: NAME(index), worldX: p.x, worldZ: p.z }])),
            }),
            getTradeState: () => ({
                isOpen: t.screen !== '', screen: t.screen || null, partner: t.screen ? NAME(t.partner) : null, myOffer: t.offer.map(id => ({ id })),
                theirOffer: (all[t.partner]?.offer ?? []).map(id => ({ id })), myAccepted: t.status !== '', partnerAccepted: false,
            }),
            getInventory: () => t.pack.flatMap((id, slot) => (id === undefined ? [] : [{ id, slot }])),
            getSkill: () => ({ baseLevel: level() }),
            getSkillXp: () => xp,
        },
    }) as unknown as Session;
    const s = session(me), over = () => level() >= 99 || tick > 1500;
    helpers.forEach((h, n) => void giveJogreLoad(session(h), NAME(0), o.trades![n]!, over).catch(e => { fault = e; }));
    let result: FmRunResult | undefined, fault: unknown;
    void runFmOps(s, ops, { ...(o.trace ? { trace: o.trace } : {}), givers: helpers.map((_, n) => NAME(n + 1)), stop: over }).then(r => { result = r; }, e => { fault = e; });
    while (!result) {
        for (let n = 0; n < 12; n++) await Promise.resolve();
        if (fault) throw fault;
        if (result) break;
        world();
        for (const w of [...watchers]) w();
    }
    return { result, ticks: tick, level: level(), xp, late: lateTicks, trades: given };
}

if (import.meta.main) {
    const arg = (k: string, d: number) => { const i = process.argv.indexOf(k); return i >= 0 ? Number(process.argv[i + 1]) : d; };
    const late = arg('--late', 0), runs = arg('--runs', 300), under = arg('--under', 630), start = 9;
    const route = buildJogreRoute(), drops = route.tiles.flatMap(t => t.ids.map(id => ({ id, x: t.x, z: t.z })));
    const all: LineRun[] = [];
    for (let n = 0; n < runs; n++) all.push(await playLine(route.ops, drops, { late, trades: route.trades }));
    const times = all.map(r => (r.level >= 99 ? r.ticks + start : Infinity)).sort((a, b) => a - b), q = (p: number) => times[Math.floor(p * (runs - 1))];
    console.log(`late=${late} runs=${runs} trades=${(all.reduce((n, r) => n + r.trades, 0) / runs).toFixed(2)} mean=${(all.reduce((n, r) => n + r.ticks + start, 0) / runs).toFixed(1)} level99=${times.filter(Number.isFinite).length} p5=${q(0.05)} median=${q(0.5)} p90=${q(0.9)} max=${times.at(-1)} under${under}=${(100 * times.filter(t => t < under).length / runs).toFixed(1)}% under619=${(100 * times.filter(t => t < 619).length / runs).toFixed(1)}%`);
}

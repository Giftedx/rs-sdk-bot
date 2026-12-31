// A small copy of the server rules that decide the Jogre route: the log clock, the bone timer, the refused packets after a
// fire, and clicks that come one tick late. It plays a run in milliseconds, so it gives the share of runs under a time.
// Rules: skill_firemaking/scripts/firemaking.rs2 and quests/quest_tbwt/scripts/tbwt_jogre_bones.rs2. It has no walls and no players.
// Usage: bun scripts/measure/fm-line-world.ts [--late 0.04] [--runs 300] [--under 630]
import type { Session } from '../../packages/core/src/inprocess';
import { levelForXp } from '../../packages/planner/src/curve';
import { type FmOp, type FmRunResult, JOGRE_XP, OBJ_JOGRE_BONES, runFmOps, TINDERBOX } from '../firemaking-cadence';
import { buildJogreRoute } from '../firemaking-jogre';
import { FIREMAKING_TIERS } from '../firemaking-specialist';

type Act = Record<string, unknown> & { type: string };
interface Drop { id: number; x: number; z: number }
const tier = (id: number) => FIREMAKING_TIERS.find(t => t.itemId === id);

export interface LineRun { result: FmRunResult; ticks: number; level: number; xp: number; late: number }

/** Plays the acts on a fresh world. `late` is the share of the ticks whose clicks count one tick later. */
export async function playLine(ops: readonly FmOp[], drops: readonly Drop[], o: { late?: number; random?: () => number; trace?: (line: string) => void; xp?: number; pack?: readonly number[] } = {}): Promise<LineRun> {
    const random = o.random ?? Math.random, late = o.late ?? 0;
    const ground = drops.map(d => ({ ...d })), pack: (number | undefined)[] = [TINDERBOX, ...(o.pack ?? [])];
    const me = { x: ops[0]!.x, z: ops[0]!.z };
    let tick = 0, xp = o.xp ?? 0, clock = -1, freeAt = 0, timer = 0, trigger = false, lateTicks = 0;
    let target: { id: number; x: number; z: number; op: number } | undefined, way: { x: number; z: number } | undefined, resume: (() => void) | undefined;
    let inbox: Act[] = [];
    const watchers = new Set<() => void>();
    const level = () => levelForXp(xp);
    const roll = () => Math.floor(random() * 256) < 1 + Math.floor(64 * (99 - level()) / 98) + Math.floor(512 * (level() - 1) / 98);
    const lying = (id: number, t: { x: number; z: number }) => ground.findIndex(g => g.id === id && g.x === t.x && g.z === t.z);
    const burn = (id: number, gain: number) => {
        const at = { ...me };
        me.x--;
        freeAt = tick + 1;
        resume = () => { const k = lying(id, at); if (k >= 0) ground.splice(k, 1); xp += gain; };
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
    const packet = (a: Act) => {
        if (a.type === 'interactGroundItem') { way = undefined; target = { id: Number(a.itemId), x: Number(a.x), z: Number(a.z), op: Number(a.optionIndex) }; return; }
        if (a.type === 'walkTo') { target = undefined; way = { x: Number(a.x), z: Number(a.z) }; moved(); return; }
        if (a.type === 'dropItem') { const id = pack[Number(a.slot)]; if (id !== undefined) { pack[Number(a.slot)] = undefined; ground.push({ id, ...me }); target = undefined; } return; }
        if (a.type !== 'useItemOnItem') return;
        const slot = Number(a.targetSlot), id = pack[slot];
        if (id === undefined) return;
        if (id !== OBJ_JOGRE_BONES && level() < tier(id)!.reqLevel) return;
        pack[slot] = undefined;
        ground.push({ id, ...me });
        if (id === OBJ_JOGRE_BONES) { target = undefined; timer = tick + 3; trigger = true; } else light(id, me.x, me.z);
    };
    const step = (t: { x: number; z: number }) => { for (let n = 0; n < 2; n++) { me.x += Math.sign(t.x - me.x); me.z += Math.sign(t.z - me.z); } };
    const world = () => {
        tick++;
        if (inbox.length && random() < late) lateTicks++;
        else { for (const a of inbox) if (tick > freeAt) packet(a); inbox = []; }
        if (tick < freeAt) return;
        if (resume) { resume(); resume = undefined; }
        if (timer && tick >= timer && tick >= freeAt) {
            const k = lying(OBJ_JOGRE_BONES, me);
            if (k < 0) timer = 0;
            else if (roll()) { timer = 0; burn(OBJ_JOGRE_BONES, JOGRE_XP); return; } else timer = tick + 3;
        }
        if (tick <= freeAt && resume) return;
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
        if (target) { moved(); if (!there()) step(target); if (there()) act(); } else if (way) { step(way); if (me.x === way.x && me.z === way.z) way = undefined; }
    };
    const s = {
        tick: () => tick,
        onTick: (cb: () => void) => { watchers.add(cb); return () => watchers.delete(cb); },
        direct: (a: Act) => { inbox.push(a); return Promise.resolve({ success: true }); },
        sdk: {
            getState: () => ({ player: { worldX: me.x, worldZ: me.z }, groundItems: ground, tick }),
            getInventory: () => pack.flatMap((id, slot) => (id === undefined ? [] : [{ id, slot }])),
            getSkill: () => ({ baseLevel: level() }),
            getSkillXp: () => xp,
        },
    } as unknown as Session;
    let result: FmRunResult | undefined, fault: unknown;
    void runFmOps(s, ops, { ...(o.trace ? { trace: o.trace } : {}), stop: () => level() >= 99 || tick > 1500 }).then(r => { result = r; }, e => { fault = e; });
    while (!result) {
        for (let n = 0; n < 12; n++) await Promise.resolve();
        if (fault) throw fault;
        if (result) break;
        world();
        for (const w of [...watchers]) w();
    }
    return { result, ticks: tick, level: level(), xp, late: lateTicks };
}

if (import.meta.main) {
    const arg = (k: string, d: number) => { const i = process.argv.indexOf(k); return i >= 0 ? Number(process.argv[i + 1]) : d; };
    const late = arg('--late', 0), runs = arg('--runs', 300), under = arg('--under', 630), start = 9;
    const route = buildJogreRoute(), drops = route.tiles.flatMap(t => t.ids.map(id => ({ id, x: t.x, z: t.z })));
    const all: LineRun[] = [];
    for (let n = 0; n < runs; n++) all.push(await playLine(route.ops, drops, { late }));
    const times = all.map(r => (r.level >= 99 ? r.ticks + start : Infinity)).sort((a, b) => a - b), q = (p: number) => times[Math.floor(p * (runs - 1))];
    console.log(`late=${late} runs=${runs} level99=${times.filter(Number.isFinite).length} p5=${q(0.05)} median=${q(0.5)} p90=${q(0.9)} max=${times.at(-1)} under${under}=${(100 * times.filter(t => t < under).length / runs).toFixed(1)}% under619=${(100 * times.filter(t => t < 619).length / runs).toFixed(1)}%`);
}

// Writes scripts/measure/live-stages.json.gz: for each live Iron Man run in the tick records, the exact account at the
// start of each stage (the XP, the pack, the worn items, the bank and the complete quests) and the logged-in ticks that the stage took.
// A stage with failed tries also has the tick and the kind of each stop, and each attack of another player that killed the account.
// A practice game drifts from the live account: another stage made the nails, or luck gave other drops. From this file,
// tools/cut-sweep.ts --live <account> starts each stage with what the live account held there.
//
// Usage: bun tools/live-stages.ts [--accounts <account>,<account>] [--base <main checkout>] [--write]
// It ends when it takes over 1.5 GB of memory. --write keeps the stages of each account that --accounts does not name.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { mainCheckout } from '../packages/core/src/heavy-admission';
import { wornWeaponStyle } from '../packages/core/src/opponent';
import { PROTECT } from '../packages/core/src/prayer-guard';
import { GONE, inWilderness, type Attack, type Style } from '../packages/practice/src/live-attack';
import { goodsOf, LIVE_STAGES_FILE, readLiveStages, type GoodsStatus, type LiveStage, type LiveStages, type LiveTries } from '../scripts/measure/live-goods';
import { linesOf, part as partOf } from './live-crowd';
import { stageName } from './live-parity';

type Held = GoodsStatus['inventory'];
type Skill = { level: number; experience: number };
interface Seen { skills?: Skill[]; inventory?: Held; equipment?: Held; bank?: Held }

/** The account at the start of each stage, from the lines of its records in the order of time. A stage counts once: a later try starts part-way. */
export function stageStarts(records: Iterable<Iterable<string>>): Map<string, ReturnType<typeof goodsOf>> {
    const out = new Map<string, ReturnType<typeof goodsOf>>(), tried = new Set<string>(), now: Seen = {};
    for (const lines of records) {
        let stage = '', fresh = false;
        for (const line of lines) {
            if (/^\{"k":"m(eta)?"/.test(line)) {
                const row = /"row":"([^"]+)"/.exec(line)?.[1];
                if (row && stageName(row) !== stage) { stage = stageName(row); fresh = !tried.has(stage); }
                continue;
            }
            if (!/^\{"k":"[ps]"/.test(line) || !fresh && !/"(?:skills|inventory|equipment|bank)":/.test(line)) continue;
            const d = (JSON.parse(line) as { d: Omit<Seen, 'bank'> & { bank?: { items?: Held } } }).d;
            if (d.skills?.length === 21) now.skills = d.skills;
            if (d.inventory) now.inventory = d.inventory;
            if (d.equipment) now.equipment = d.equipment;
            if (d.bank?.items?.length) now.bank = d.bank.items;
            if (!fresh || !now.skills || !now.inventory) continue;
            fresh = false;
            tried.add(stage);
            if (now.bank) out.set(stage, goodsOf({
                skills: now.skills.map(s => ({ currentLevel: s.level, xp: s.experience })),
                inventory: now.inventory, equipment: now.equipment ?? [], bank: now.bank, bankAt: 1,
            }));
        }
    }
    return out;
}

/** The complete quests at the start of each stage: those of the receipt of the stage that ended before it. */
export function stageQuests(logs: Iterable<string>): Map<string, string[]> {
    const ends = [...logs].flatMap(text => [...text.matchAll(/^STAGE_RECEIPT (\{.*\})\r?$/gm)].map(m => JSON.parse(m[1]!) as { stage: string; finishedAt: string; state?: { quests?: string[] } }))
        .sort((a, b) => a.finishedAt.localeCompare(b.finishedAt));
    const out = new Map<string, string[]>();
    let before: string[] | undefined;
    for (const e of ends) {
        const stage = stageName(e.stage);
        if (before && !out.has(stage)) out.set(stage, before);
        before = e.state?.quests ?? before;
    }
    return out;
}

/** The attackers are in view this long before their first hit. */
const LEAD = 15;
/** Hits of one attack are at most this far apart. */
const QUIET = 20;
/** A shorter look at a stage is a login that found another state: no entry of its own. */
const MIN_ENTRY = 10;
const LIVE_TICK_MS = 400, MAX_GAP = 3_000;

interface Frame { t: number; x: number; z: number; l: number; players: Map<number, [combat: number, x: number, z: number, weapon: number]>;
    /** The style that our protect prayer covers. */
    cover: Style | null }
const STYLES = ['melee', 'ranged', 'magic'] as const;
const styleOf = (weapon: number): Style => STYLES.indexOf(wornWeaponStyle(weapon)) as Style;
/** The index of each protect prayer in `activePrayers`, by style (prayer-guard PROTECT). */
const PROTECTS = [PROTECT.melee, PROTECT.missiles, PROTECT.magic];
/** The attack that killed the account at tick `dead`, from the frames, hits and holds of its record. */
export function attackOf(frames: readonly Frame[], hits: readonly (readonly [number, number])[], holds: readonly number[], dead: number): Omit<Attack, 'at'> & { from: number } | null {
    const marks = [...hits.map(h => h[0]), ...holds].filter(t => t <= dead).sort((a, b) => b - a);
    let first = marks[0];
    if (first === undefined || dead - first > QUIET) return null;
    for (const t of marks) if (first - t <= QUIET) first = t; else break;
    const from = first - LEAD, seen = frames.filter(f => f.t >= from && f.t <= marks[0]!), start = seen[0];
    if (!start || !inWilderness(start.z)) return null;
    // An attacker is in view for most of the hits. The others walk past.
    const count = new Map<number, number>(), struck = hits.filter(([t]) => t >= first! && t <= marks[0]!);
    for (const [t] of struck) for (const index of seen.findLast(f => f.t <= t)?.players.keys() ?? []) count.set(index, (count.get(index) ?? 0) + 1);
    const attackers = [...count].filter(([, n]) => n >= struck.length / 2).map(([index]) => index);
    const p = attackers.map(index => {
        const steps: number[] = [];
        let combat = 0, last = '';
        for (const f of seen) {
            const who = f.players.get(index), dx = who ? who[1] - f.x : GONE, dz = who ? who[2] - f.z : GONE;
            if (who) combat = who[0];
            if (`${dx} ${dz}` === last || !steps.length && !who) continue;
            last = `${dx} ${dz}`;
            steps.push(f.t - from, dx, dz);
        }
        return [combat, ...steps];
    });
    const w = attackers.map(index => seen.reduce<number[]>((steps, f) => {
        const weapon = f.players.get(index)?.[3];
        return weapon === undefined || weapon < 0 || weapon === steps.at(-1) ? steps : [...steps, f.t - from, weapon];
    }, []));
    // The weapon in the hand at a hit is the one that hit, and the prayer of that tick is the one that the server read.
    const mark = (t: number): [] | [Style, number] => {
        const f = seen.findLast(f => f.t <= t), weapon = f?.players.get(attackers[0]!)?.[3];
        if (!f || weapon === undefined || weapon < 0) return [];
        const style = styleOf(weapon);
        return [style, f.cover === style ? 1 : 0];
    };
    // The hold shows at the first step that it stops. The spell came at the last tick with a staff in the hand.
    const heldUnder = (t: number): [] | [number] => {
        const f = seen.findLast(f => f.t <= t && attackers.some(i => { const weapon = f.players.get(i)?.[3] ?? -1; return weapon >= 0 && styleOf(weapon) === 2; }));
        return f ? [f.cover === 2 ? 1 : 0] : [];
    };
    const spans: [number, number][] = [];
    for (const t of holds.filter(t => t >= first! && t <= marks[0]!)) {
        const last = spans.at(-1);
        if (last && t - last[0] - last[1] <= 5) last[1] = t - last[0] + 1;
        else spans.push([t, 1]);
    }
    return { from, x: start.x, z: start.z, l: start.l, n: marks[0]! - from, p, hits: struck.map(([t, d]) => [t - from, d, ...mark(t)] as const), holds: spans.map(([t, n]) => [t - from, n, ...heldUnder(t)] as const), ...(w.some(s => s.length) ? { w } : {}) };
}

const PLAYER = /"kind":"player","index":(\d+),"name":"[^"]*","combatLevel":(\d+),"x":\d+,"z":\d+,"worldX":(\d+),"worldZ":(\d+)(?:[^{}]*?"weaponId":(-?\d+))?/g;
const SELF = /"player":\{"name":"[^"]*".*?"worldX":(\d+),"worldZ":(\d+),"level":(\d)/;
/** `ledger` is the count that the log prints for the session. */
export interface Session { startedAt: number; ticks: number; ledger: number; dropped: boolean; stages: { stage: string; ticks: number; attacks: Attack[] }[] }
/** One live session: the ticks that it gave to each stage, and the attacks that killed the account there. */
export function sessionOf(lines: Iterable<string>): Session {
    const out: Session = { startedAt: 0, ticks: 0, ledger: 0, dropped: false, stages: [] };
    let stage = '', last = -1, me = { x: 0, z: 0, l: 0 }, players: Frame['players'] = new Map(), cover: Style | null = null, part: Session['stages'][number] | undefined;
    const frames: (Frame & { stageTick: number })[] = [], hits: [number, number][] = [], holds: number[] = [], told = new Set<string>();
    for (const line of lines) {
        if (/^\{"k":"m(eta)?"/.test(line)) {
            out.startedAt ||= Number(/"startedAt":(\d+)/.exec(line)?.[1] ?? 0);
            stage = stageName(/"row":"([^"]+)"/.exec(line)?.[1] ?? stage);
            continue;
        }
        if (/^\{"k":"end"/.test(line)) {
            out.dropped = line.includes('"reason":"disconnected"');
            out.ledger = Number(/"t":(\d+)/.exec(line)?.[1] ?? 0);
        }
        if (line[6] !== 's' && line[6] !== 'p') continue;
        const t = Number(/"t":(\d+)/.exec(line)?.[1] ?? -1), passed = last >= 0 && t > last ? Math.min(t - last, 5) : 0;
        last = t;
        if (part?.stage !== stage) out.stages.push(part = { stage, ticks: 0, attacks: [] });
        part.ticks += passed;
        out.ticks += passed;
        const at = SELF.exec(line);
        if (at) me = { x: Number(at[1]), z: Number(at[2]), l: Number(at[3]) };
        const near = partOf(line, 'nearbyPlayers');
        if (near !== undefined) players = new Map([...near.matchAll(PLAYER)].map(m => [Number(m[1]), [Number(m[2]), Number(m[3]), Number(m[4]), Number(m[5] ?? -1)]]));
        const prayers = /"activePrayers":\[([^\]]*)\]/.exec(line)?.[1]?.split(',');
        if (prayers) cover = ([0, 1, 2] as const).find(i => prayers[PROTECTS[i]!] === 'true') ?? null;
        if (!inWilderness(me.z) && !/you are dead/i.test(line)) { if (frames.length) { frames.length = hits.length = holds.length = 0; } continue; }
        frames.push({ t, ...me, players, cover, stageTick: part.ticks });
        if (frames.length > 400) frames.shift();
        if (/"(?:combatEvents|gameMessages)":/.test(line)) {
            const d = (JSON.parse(line) as { d: { combatEvents?: { tick: number; type: string; damage: number; targetType?: string }[]; gameMessages?: { text: string; tick: number }[] } }).d;
            // Each state repeats the last events, and two hits of one tick can be equal.
            const inLine = new Map<string, number>();
            for (const c of d.combatEvents ?? []) {
                // A hit of another player on a monster is `damage_taken` too, with the monster as its target.
                if (c.type !== 'damage_taken' || c.targetType !== 'player') continue;
                const same = `${c.tick} ${c.damage}`, nth = (inLine.get(same) ?? 0) + 1, key = `${same} ${nth}`;
                inLine.set(same, nth);
                if (told.has(key)) continue;
                told.add(key);
                if (t - c.tick < 3) hits.push([c.tick, c.damage]);
            }
            // Each state repeats the last messages too.
            const fresh = (d.gameMessages ?? []).filter(m => !told.has(`${m.tick} ${m.text}`) && told.add(`${m.tick} ${m.text}`) && t - m.tick < 3);
            for (const m of fresh) if (/magical force stops you/.test(m.text)) holds.push(m.tick);
            if (fresh.some(m => /you are dead/i.test(m.text)) && frames.length > 1) {
                const attack = attackOf(frames, hits, holds, t);
                if (attack) {
                    const { from, ...rest } = attack, first = frames.find(f => f.t >= from)!;
                    part.attacks.push({ at: first.stageTick, ...rest });
                }
                frames.length = hits.length = holds.length = 0;
            }
        }
    }
    return out;
}

/** The sessions that ended with a wait or a relog of the bot itself, as `<stage> <ledger ticks>`: no new stage entry
 *  follows their `LEDGER ticks=` line in the log of the stage. */
export const ownWaits = (logs: Readonly<Record<string, string>>): Set<string> => new Set(Object.entries(logs).flatMap(([stage, text]) => {
    const marks = [...text.matchAll(/^(?:LEDGER ticks=(\d+)|(PLAN_ROW_WAIT_OFFLINE|PLAN_ROW_START)) /gm)];
    return marks.flatMap((m, i) => m[1] && marks[i + 1]?.[2] !== 'PLAN_ROW_START' ? [`${stage} ${m[1]}`] : []);
}));

/** The failed tries of each stage, from its sessions in the order of time. */
export function stageTries(sessions: readonly Session[], waits: ReadonlySet<string>): Map<string, LiveTries> {
    const out = new Map<string, LiveTries>(), done = new Map<string, number>();
    const total = new Map<string, number>();
    for (const s of sessions) for (const p of s.stages) total.set(p.stage, (total.get(p.stage) ?? 0) + p.ticks);
    sessions.forEach((s, i) => {
        for (const p of s.stages) {
            const before = done.get(p.stage) ?? 0, end = before + p.ticks, tries = out.get(p.stage) ?? { stops: [], attacks: [] };
            done.set(p.stage, end);
            tries.attacks.push(...p.attacks.map(a => ({ ...a, at: a.at + before })));
            const next = sessions[i + 1], cut = p === s.stages.at(-1) && next?.stages[0]?.stage === p.stage;
            if (cut && p.stage && p.ticks >= MIN_ENTRY && total.get(p.stage)! - end >= MIN_ENTRY && !p.attacks.length && !waits.has(`${p.stage} ${s.ledger}`)) {
                const away = Math.round((next.startedAt - s.startedAt) / LIVE_TICK_MS) - s.ticks;
                tries.stops.push({ at: end, how: s.dropped ? 'drop' : 'stop', gap: Math.min(MAX_GAP, Math.max(1, away)) });
            }
            if (tries.stops.length || tries.attacks.length) out.set(p.stage, tries);
        }
    });
    return out;
}

/** This tool runs beside a live run, which logs out when the PC has too little memory. */
export const MEMORY_LIMIT = 1.5 * 1024 ** 3;
/** The lines of each record, one record at a time. A record is free before the next one opens, and memory over the limit ends the tool. */
export function* recordsOf(files: readonly string[], read: (file: string) => Iterable<string> = linesOf, used: () => number = () => process.memoryUsage().rss): Generator<Generator<string>> {
    const lines = function* (file: string): Generator<string> {
        let n = 0;
        for (const line of read(file)) {
            if (n++ % 200 === 0 && used() > MEMORY_LIMIT) {
                Bun.gc(true);
                if (used() > MEMORY_LIMIT) throw Error(`stopped: over ${MEMORY_LIMIT / 1024 ** 3} GB of memory in ${file}. Nothing is written.`);
            }
            yield line;
        }
    };
    for (const file of files) {
        yield lines(file);
        Bun.gc(true);
    }
}

if (import.meta.main) {
    const { values } = parseArgs({ options: { accounts: { type: 'string', default: 'WeeHaggis,HaggisNew' }, base: { type: 'string', default: mainCheckout(resolve(import.meta.dir, '..')) }, write: { type: 'boolean', default: false } } });
    const root = join(values.base, '.practice', 'ticks'), all = readdirSync(root, { recursive: true }) as string[];
    const at = (f: string) => Number(/-(\d{13})\.ticks/.exec(f)?.[1] ?? 0);
    // One account at a time is enough: the others keep their stages.
    const runs: LiveStages = readLiveStages();
    for (const account of values.accounts.split(',')) {
        const files = all.filter(f => new RegExp(`[\\\\/]${account}-\\d{13}\\.ticks`, 'i').test(f)).sort((a, b) => at(a) - at(b)).map(f => join(root, f));
        const starts = stageStarts(recordsOf(files)), logs = join(values.base, '.practice', 'ironman-live-run', 'logs', account);
        const texts = Object.fromEntries(existsSync(logs) ? readdirSync(logs).filter(f => f.endsWith('.log')).map(f => [stageName(f.slice(0, -4)), readFileSync(join(logs, f), 'utf8')]) : []);
        const sessions: Session[] = [], ticks = new Map<string, number>();
        for (const lines of recordsOf(files)) sessions.push(sessionOf(lines));
        for (const p of sessions.flatMap(s => s.stages)) ticks.set(p.stage, (ticks.get(p.stage) ?? 0) + p.ticks);
        const quests = stageQuests(Object.values(texts)), tries = stageTries(sessions, ownWaits(texts));
        for (const [stage, t] of tries) console.log(`  ${stage}: ${t.stops.map(s => `${s.how} at ${s.at}, ${s.gap} ticks away`).join('; ')}${t.attacks.map(a => `; killed: ${a.hits.length} hits and ${a.holds.length} holds of ${a.p.length} players from ${a.at}`).join('')}`);
        runs[account] = Object.fromEntries([...starts].flatMap(([stage, goods]): [string, LiveStage][] => stage && ticks.get(stage) ? [[stage, { ticks: ticks.get(stage)!, ...(texts[stage]?.includes('STAGE_RECEIPT ') ? {} : { open: true }), goods: { ...goods, ...(quests.has(stage) ? { quests: quests.get(stage)! } : {}) }, ...(tries.has(stage) ? { tries: tries.get(stage)! } : {}) }]] : []));
        const stages = Object.values(runs[account]!);
        console.log(`${account}: ${files.length} records, ${stages.length} stages, ${stages.reduce((n, s) => n + s.ticks, 0)} ticks${Object.entries(runs[account]!).filter(([, s]) => s.open).map(([n]) => `, ${n} has not ended`).join('')}`);
    }
    if (values.write) {
        const gz = Bun.gzipSync(JSON.stringify(runs), { level: 9 });
        writeFileSync(LIVE_STAGES_FILE, gz);
        console.log(`${LIVE_STAGES_FILE}: ${gz.length} bytes`);
    }
}

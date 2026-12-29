import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { listConfigFilesByExt, parseConfigs } from '../config';
import { buildDbTables } from '../dbtables';
import { engineLocLevel, mapTiles, parseJm2 } from '../jm2';
import { approachTiles, forceApproachFlags, loadCollision, smallRegion } from '../loc-reach';
import { parsePack } from '../pack';
import { contentRoot, knowledgeDir } from '../paths';
import { kindOf, mapAssumptions, minimize, rollFailed } from './assumptions';
import { freeQuestEdges } from '../free-quest';
import { runAll } from './interpreter';
import { parseScripts, stripComments } from './parser';
import { MAX_CAPPED, MAX_RUNS, MOVE_TEXT, OPS, skipBuildFile, STILL_PROCS } from './tables';
import {
    Unsupported,
    type BuildInput, type BuildOutput, type Coord, type Ctx, type Placement, type RunResult,
    type Script, type ShortcutEdge, type ShortcutGap,
} from './types';

export function movingScripts(scripts: Map<string, Script>): Set<string> {
    const moving = new Set<string>();
    const queue: string[] = [];
    const callers = new Map<string, string[]>();
    const addCaller = (callee: string, caller: string) => {
        let list = callers.get(callee);
        if (!list) callers.set(callee, list = []);
        list.push(caller);
    };
    for (const [k, s] of scripts) {
        const t = s.body.map(b => b.text).join('\n');
        if (MOVE_TEXT.test(t)) {
            moving.add(k);
            queue.push(k);
            continue;
        }
        if (t.includes('~')) for (const m of t.matchAll(/~(\w+)/g)) if (!STILL_PROCS.has(m[1]!)) addCaller(`proc,${m[1]}`, k);
        if (t.includes('@')) for (const m of t.matchAll(/@(\w+)/g)) addCaller(`label,${m[1]}`, k);
        if (t.includes('queue(')) for (const m of t.matchAll(/\b(?:weak|strong|long)?queue\((\w+)/g)) addCaller(`queue,${m[1]}`, k);
    }
    for (let i = 0; i < queue.length; i++) {
        const list = callers.get(queue[i]!);
        if (!list) continue;
        for (const caller of list) {
            if (!moving.has(caller)) {
                moving.add(caller);
                queue.push(caller);
            }
        }
    }
    return moving;
}

export function buildShortcuts(inp: BuildInput): BuildOutput {
    const scripts = parseScripts(inp.scriptFiles);
    const constants = new Map<string, { value: string; src: string }>();
    for (const { text, file } of inp.constantFiles) stripComments(text).forEach((l, i) => {
        const m = l.match(/^\^(\w+)\s*=\s*(.+)$/);
        if (m && !constants.has(m[1]!)) constants.set(m[1]!, { value: m[2]!.trim(), src: `${file}:${i + 1}` });
    });
    const ctx: Ctx = { scripts, constants, locConfigs: inp.locConfigs, paramTypes: new Map(), questVarps: inp.questVarps, moving: movingScripts(scripts), ast: new Map(), db: new Map(inp.dbTables.map(t => [t.table, t.rows])) };
    const ids = new Map([...inp.locPack].map(([id, n]) => [n, id]));

    // Trigger for one loc and option: its own [oplocN,name], else its category's [oplocN,_category].
    const triggerFor = (loc: string, op: string) => scripts.get(`${op},${loc}`) ?? (() => { const c = inp.locConfigs.get(loc)?.props.category?.[0]; return c ? scripts.get(`${op},_${c}`) : undefined; })();

    const targets = new Map<Script, string[]>();
    const changeTargets = (t: Script) => { let v = targets.get(t); if (!v) { v = [...t.body.map(b => b.text).join('\n').matchAll(/\bloc_change\s*\(\s*(\w+)/g)].map(m => m[1]!); targets.set(t, v); } return v; };

    type RelevantTrigger = { trig: Script; handler: string; option: string; optionText: string | null; moving: boolean };
    const triggersByLoc = new Map<string, RelevantTrigger[]>();
    const relevantTriggers = (locName: string): RelevantTrigger[] => {
        let list = triggersByLoc.get(locName);
        if (list) return list;
        list = [];
        if (!inp.excludeLocNames.has(locName)) {
            const cfg = inp.locConfigs.get(locName);
            for (const op of OPS) {
                const trig = triggerFor(locName, op);
                if (!trig || skipBuildFile(trig.file)) continue;
                const key = `${trig.type},${trig.name}`;
                const moving = ctx.moving.has(key);
                const changes = changeTargets(trig).some(n => OPS.some(o => { const t = triggerFor(n, o); return !!t && !skipBuildFile(t.file) && ctx.moving.has(`${t.type},${t.name}`); }));
                if (!moving && !changes) continue;
                const option = op === 'oplocu' ? 'opu' : `op${op.slice(5)}`;
                const optionText = op === 'oplocu' ? 'Use' : cfg?.props[option]?.[0] ?? null;
                list.push({ trig, handler: `${trig.file}:${trig.line}`, option, optionText, moving });
            }
        }
        triggersByLoc.set(locName, list);
        return list;
    };

    const placements = new Map<string, Placement[]>();
    for (const l of inp.locs) {
        const n = inp.locPack.get(l.id);
        if (!n || relevantTriggers(n).length === 0) continue;
        let a = placements.get(n);
        if (!a) placements.set(n, a = []);
        a.push({ locName: n, id: l.id, x: l.x, z: l.z, level: l.level, shape: l.shape, angle: l.angle, src: l.src, ...(l.bridged ? { bridged: true as const } : {}) });
    }

    // The tiles the player can stand on to operate the loc. Each run starts on one of them, so a landing that
    // moves the player from `coord` is exact. A tile in a small closed pocket (the open middle of a log) is not one:
    // no walk ends there. Without collision, or with no such tile, the run starts on the loc tile.
    const sameTile = (a: Coord, b: Coord) => a.x === b.x && a.z === b.z && a.level === b.level;
    const startsOf = (p: Placement): Coord[] => {
        if (!inp.collision) return [];
        const props = inp.locConfigs.get(p.locName)?.props;
        const size = (k: string) => { const v = Number(props?.[k]?.[0]); return Number.isInteger(v) && v > 0 ? v : 1; };
        return approachTiles(inp.collision, { x: p.x, z: p.z, level: p.level, shape: p.shape, angle: p.angle, width: size('width'), length: size('length'), forceapproach: forceApproachFlags(props?.forceapproach?.[0]) })
            .filter(t => !smallRegion(inp.collision!, t));
    };

    const edges: ShortcutEdge[] = [], gaps: ShortcutGap[] = [];
    const handlers = new Set<string>();
    const capped = new Map<string, number>();
    const queue: Placement[] = [];
    for (const group of placements.values()) for (const p of group) queue.push(p);
    const seen = new Set<string>();
    let qi = 0;
    while (qi < queue.length) {
        const p = queue[qi++]!;
        const pk = `${p.locName},${p.x},${p.z},${p.level}`;
        if (seen.has(pk)) continue; seen.add(pk);
        const triggers = relevantTriggers(p.locName);
        if (!triggers.length) continue;
        const starts = startsOf(p);
        const runs: Placement[] = starts.length ? starts.map(start => ({ ...p, start })) : [p];
        const locTile = { x: p.x, z: p.z, level: p.level };
        for (const { trig, handler, option, optionText, moving } of triggers) {
            if ((capped.get(handler) ?? 0) >= MAX_CAPPED) { if (moving) gaps.push({ locName: p.locName, option, handler, src: p.src, gap: `not run: this handler passed ${MAX_RUNS} condition branches on ${MAX_CAPPED} other placements` }); continue; }
            // One gap record per placement and handler; it lists each distinct reason once.
            const why = new Set<string>();
            const merged = new Map<string, ShortcutEdge>();
            let ran = false, hitCap = false;
            // When the first start tile never reads the initial player position before overwriting it, every start tile
            // of the same placement produces identical interpreter runs; reuse that result across the remaining starts.
            let startIndependentOut: ReturnType<typeof runAll> | undefined;
            for (const q of runs) {
                let out: ReturnType<typeof runAll>;
                const t0 = performance.now(); if (process.env.SHORTCUTS_TRACE) console.error(`run ${handler} ${pk}${q.start ? ` from ${q.start.x},${q.start.z}` : ''}`);
                if (startIndependentOut) {
                    out = startIndependentOut;
                } else {
                    try { out = runAll(ctx, trig, q); }
                    catch (err) { if (err instanceof Unsupported) { why.add(err.message); continue; } throw err; }
                    if (!out.usedInitialPos) startIndependentOut = out;
                }
                ran = true;
                if (out.gap?.startsWith('more than')) hitCap = true;
                // A loc_change in a run that does not move adds the new loc at this tile; its own triggers run later.
                for (const r of out.results) if (!r.st.moved) for (const c of r.st.changes) {
                    const id = ids.get(c.locName);
                    if (id !== undefined && !inp.excludeLocNames.has(c.locName)) queue.push({ ...p, locName: c.locName, id, via: { locName: p.via?.locName ?? p.locName, option, src: c.line } });
                }
                const ms = performance.now() - t0;
                if (process.env.SHORTCUTS_DEBUG && ms > 200) console.error(`slow ${Math.round(ms)}ms ${handler} ${pk} runs=${out.results.length}`);
                if (!moving) continue;
                const movedRuns = out.results.filter(r => r.st.moved);
                if (out.gap) why.add(out.gap);
                for (const r of movedRuns) if (!r.st.pos) why.add(r.st.posWhy ?? 'destination not resolved');
                // A run that assumes an obstacle timer is still running (`%x_used >= map_clock`) is the "being used" refusal.
                const busy = (r: RunResult) => r.assumptions.some(a => a.value === 'T' && /^[^@]*(>=?) map_clock/.test(a.key));
                // A run that ends where it started did not move the player. From a start, the loc tile can be a landing (a wall's own tile).
                const done = movedRuns.filter(r => !busy(r) && r.st.pos && !sameTile(r.st.pos.c, q.start ?? locTile));
                const outcome = (r: RunResult) => JSON.stringify([r.st.pos, r.st.fee, r.st.consumes]);
                const isFail = (r: RunResult) => r.assumptions.some(rollFailed);
                const success = minimize(done.filter(r => !isFail(r)), outcome);
                const fails = done.filter(isFail);
                for (const r of success) {
                    const b = mapAssumptions(r.assumptions);
                    // The failure run that matches this run on every other assumption.
                    const keys = new Map(r.assumptions.map(a => [a.key, a.value]));
                    const fail = fails.find(f => f.assumptions.every(a => rollFailed(a) || !keys.has(a.key) || keys.get(a.key) === a.value));
                    const fa = fail?.assumptions.find(rollFailed);
                    const req = b.requires;
                    const pos = r.st.pos!;
                    const e: ShortcutEdge = {
                        kind: kindOf(trig.file, req, fa?.sym.meta?.stat),
                        locName: p.locName, id: p.id, option, optionText,
                        from: { ...locTile }, ...(q.start ? { starts: [{ ...q.start }] } : {}), to: pos.c, exact: pos.exact,
                        ...(p.bridged ? { bridged: true as const } : {}),
                        ...(Object.keys(req).length ? { requires: req } : {}),
                        ...(r.st.fee ? { fee: r.st.fee } : {}),
                        ...(r.st.consumes.length ? { consumes: r.st.consumes } : {}),
                        ...(r.st.damage.length ? { damage: r.st.damage } : {}),
                        ...(b.side.length ? { side: b.side } : {}),
                        ...(b.choices.length ? { choices: b.choices } : {}),
                        ...(b.conditions.length ? { conditions: b.conditions } : {}),
                        ...(fa && fail ? { failure: { stat: fa.sym.meta!.stat!, low: fa.sym.meta!.low!, high: fa.sym.meta!.high!, src: `${fa.file}:${fa.line}`, to: fail.st.pos?.c ?? null, exact: !!fail.st.pos?.exact, damage: fail.st.damage } } : {}),
                        ...(p.via ? { via: p.via } : {}),
                        twoWay: false,
                        src: p.src, toSrc: r.st.moveSrc!, handler,
                        ...(b.requireSrc.length ? { requireSrc: b.requireSrc } : {}),
                    };
                    // Runs with the same arrival and needs merge, from every start; a world condition is kept only
                    // when every merged run assumes it.
                    const k = JSON.stringify([e.to, e.exact, e.requires, e.side, e.choices, e.fee, e.consumes, e.damage]);
                    const old = merged.get(k);
                    if (!old) { merged.set(k, e); continue; }
                    const common = (old.conditions ?? []).filter(c => e.conditions?.includes(c));
                    if (common.length) old.conditions = common; else delete old.conditions;
                    if (!old.failure && e.failure) old.failure = e.failure;
                    if (q.start && old.starts && !old.starts.some(t => sameTile(t, q.start!))) old.starts.push({ ...q.start });
                }
            }
            if (hitCap) capped.set(handler, (capped.get(handler) ?? 0) + 1);
            if (!moving) continue;
            if (ran) handlers.add(handler);
            if (why.size) gaps.push({ locName: p.locName, option, handler, src: p.src, gap: [...why].slice(0, 4).join(' | ') + (why.size > 4 ? ` | +${why.size - 4} more` : '') });
            edges.push(...merged.values());
        }
    }
    const near = (a: Coord, b: Coord) => a.level === b.level && Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z)) <= 3;
    const byFromCell = new Map<number, ShortcutEdge[]>();
    const cellKey = (level: number, cx: number, cz: number) => (level << 24) | ((cx & 0xfff) << 12) | (cz & 0xfff);
    for (const e of edges) {
        const k = cellKey(e.from.level, e.from.x >> 2, e.from.z >> 2);
        let bucket = byFromCell.get(k);
        if (!bucket) byFromCell.set(k, bucket = []);
        bucket.push(e);
    }
    for (const e of edges) {
        let twoWay = false;
        const minCx = (e.to.x - 3) >> 2, maxCx = (e.to.x + 3) >> 2;
        const minCz = (e.to.z - 3) >> 2, maxCz = (e.to.z + 3) >> 2;
        outer: for (let cx = minCx; cx <= maxCx; cx++) {
            for (let cz = minCz; cz <= maxCz; cz++) {
                const bucket = byFromCell.get(cellKey(e.to.level, cx, cz));
                if (!bucket) continue;
                for (const o of bucket) {
                    if (o !== e && near(o.from, e.to) && near(o.to, e.from)) {
                        twoWay = true;
                        break outer;
                    }
                }
            }
        }
        e.twoWay = twoWay;
    }
    edges.sort((a, b) => a.kind.localeCompare(b.kind) || a.locName.localeCompare(b.locName) || a.from.x - b.from.x || a.from.z - b.from.z || a.from.level - b.from.level || a.to.x - b.to.x || a.to.z - b.to.z);
    return { edges, gaps, handlers: handlers.size };
}

export function loadInput(): BuildInput {
    const root = contentRoot();
    const read = (rel: string) => readFileSync(join(root, rel), 'utf8');
    const locs: BuildInput['locs'] = [];
    const floors = new Set<number>();
    const emptyObjIds = new Set<number>();
    for (const f of readdirSync(join(root, 'maps'))) {
        if (!f.endsWith('.jm2')) continue;
        const text = read(`maps/${f}`);
        const parsed = parseJm2(f, text, { npcs: false, objIds: emptyObjIds });
        const { bridges, floors: fileFloors } = mapTiles(f, text);
        for (const k of fileFloors) floors.add(k);
        for (const l of parsed.locs) {
            const level = engineLocLevel(l, bridges);
            if (level === l.level) locs.push(l);
            else if (level >= 0) locs.push({ ...l, level, bridged: true });
        }
    }
    const kd = knowledgeDir();
    const json = <T>(f: string): T => JSON.parse(readFileSync(join(kd, f), 'utf8')) as T;
    const exclude = new Set<string>([
        ...json<{ locName: string }[]>('transports.json').map(t => t.locName),
        ...json<{ loc: string }[]>('doors.json').map(d => d.loc),
    ]);
    const filesByExt = listConfigFilesByExt(['.rs2', '.constant', '.loc', '.dbtable', '.dbrow'], root);
    const locConfigs = new Map<string, ReturnType<typeof parseConfigs>[number]>();
    for (const f of filesByExt.get('.loc')!) for (const b of parseConfigs(read(f), f)) locConfigs.set(b.name, b);
    return {
        scriptFiles: filesByExt.get('.rs2')!.map(f => ({ text: read(f), file: f })),
        constantFiles: filesByExt.get('.constant')!.map(f => ({ text: read(f), file: f })),
        locConfigs,
        locPack: parsePack(read('pack/loc.pack')),
        locs,
        questVarps: new Set(json<{ varp: string }[]>('quests.json').map(q => q.varp)),
        excludeLocNames: exclude,
        dbTables: buildDbTables(
            filesByExt.get('.dbtable')!.flatMap(f => parseConfigs(read(f), f)),
            filesByExt.get('.dbrow')!.flatMap(f => parseConfigs(read(f), f)),
        ),
        collision: loadCollision(floors),
    };
}

const RUNTIME_QUEST_LOCS = new Set([
    'gertrudefence',
    'watchladderdown',
    'crandor_rock_opening',
    'enclavecave',
    'troll_pass_entrance',
    'troll_pass_exit',
    'death_fullstyle',
    'troll_climbingrocks',
    'troll_climbingrocks_top',
    'troll_climbingrocks_bottom',
    'troll_mountain_shortcut_climbingrocks1',
    'troll_mountain_shortcut_climbingrocks2',
    // The ungated ways out of the Troll Stronghold (quest_troll.rs2:116-118, :201-220): the stairs between its
    // three floors, the back exit and the top exits. A quest row that ends inside (Troll Romance ends on floor 1) walks
    // out by them.
    'troll_stronghold_stairs',
    'troll_stronghold_stairstop',
    'troll_stronghold_exit',
    'troll_stronghold_top_exit_left',
    'troll_stronghold_top_exit_mid',
    'troll_stronghold_top_exit_right',
    // The ladder down from Thorvald's balcony (viking_thorvald.rs2:441-442), with no check. The Koschei fight ends with
    // the player on the balcony (2667,3692,1; viking_thorvald.rs2:419), and the ladder is its one way down.
    'viking_warrior_ladder_down',
]);

export function filterRuntimeShortcutEdges(edges: readonly ShortcutEdge[], gaps: readonly ShortcutGap[] = []): ShortcutEdge[] {
    const free = new Set(freeQuestEdges(edges, gaps));
    return edges.filter(
        e => e.kind === 'shortcut' || e.kind === 'passage' || e.kind === 'course' || (e.kind === 'quest' && (RUNTIME_QUEST_LOCS.has(e.locName) || free.has(e))),
    );
}

export function runShortcutsCli(argv: readonly string[] = process.argv.slice(2)): void {
    const out = buildShortcuts(loadInput());
    const fullCounts: Record<string, number> = {};
    for (const e of out.edges) fullCounts[e.kind] = (fullCounts[e.kind] ?? 0) + 1;
    const runtimeEdges = filterRuntimeShortcutEdges(out.edges, out.gaps);
    const runtimeCounts: Record<string, number> = {};
    for (const e of runtimeEdges) runtimeCounts[e.kind] = (runtimeCounts[e.kind] ?? 0) + 1;

    const file = join(knowledgeDir(), 'shortcuts.json');
    writeFileSync(file, JSON.stringify({
        note: 'Generated by packages/knowledge/src/shortcuts.ts (lean runtime edges: shortcut, passage, course, allowlisted quest passages, and quest locs whose checks the walker tests, free-quest.ts). Run with --full to dump all quest/minigame edges and gaps to .practice/knowledge/shortcuts-full.json.',
        counts: { edges: runtimeEdges.length, fullEdges: out.edges.length, gaps: out.gaps.length, handlers: out.handlers, byKind: runtimeCounts, fullByKind: fullCounts },
        edges: runtimeEdges, gaps: [],
    }, null, 1) + '\n');
    console.log(`wrote ${file}${existsSync(file) ? '' : ' (missing)'}`);
    console.log(`edges ${runtimeEdges.length} (full ${out.edges.length}), gaps ${out.gaps.length}, handlers ${out.handlers}`);
    for (const [k, v] of Object.entries(runtimeCounts).sort()) console.log(`  ${k}: ${v}`);

    const fullArg = argv.find(a => a === '--full' || a.startsWith('--full='));
    if (fullArg) {
        const root = resolve(import.meta.dir, '..', '..', '..');
        const fullFile = fullArg.startsWith('--full=') ? resolve(fullArg.slice('--full='.length)) : join(root, '.practice', 'knowledge', 'shortcuts-full.json');
        mkdirSync(dirname(fullFile), { recursive: true });
        writeFileSync(fullFile, JSON.stringify({
            note: 'Full diagnostic shortcuts output generated with --full.',
            counts: { edges: out.edges.length, gaps: out.gaps.length, handlers: out.handlers, byKind: fullCounts },
            edges: out.edges, gaps: out.gaps,
        }, null, 1) + '\n');
        console.log(`wrote full diagnostics to ${fullFile}`);
    }
}

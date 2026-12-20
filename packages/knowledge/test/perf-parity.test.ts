import { expect, test } from 'bun:test';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { listConfigFiles, listConfigFilesByExt } from '../src/config';
import { parseDropProcs, parseDrops } from '../src/drops';
import { parseStaffItems } from '../src/gear';
import { buildItemSources } from '../src/item-sources';
import { parseJm2 } from '../src/jm2';
import { block, find, findAll, loadContent, modelRung } from '../src/method-model';
import { contentRoot } from '../src/paths';
import { buildShortcuts, movingScripts, parseScripts, stripComments } from '../src/shortcuts';
import { buildNpcTravel } from '../src/npc-travel';
import { buildSkillTools } from '../src/skill-tools';
import { allFacts, spotcheck } from '../src/spotcheck';
import { cachedValue } from '../src/table-cache';

test('parseJm2 skips MAP sections, preserves comment line numbers, and filters LOC/OBJ spawns cleanly', () => {
    const fixture = [
        '==== MAP ====',
        '0 0 0: h1 u75 // ==== OBJ ====',
        '0 0 1: h1 u75',
        '',
        '==== NPC ====',
        '0 1 2: 50 // guard',
        '==== LOC ====',
        '1 3 4: 2090 10 2',
        '0 5 6: 9999',
        '==== OBJ ====',
        '0 7 8: 526 3',
        '0 9 10: 995',
    ].join('\r\n');

    const full = parseJm2('m50_50.jm2', fixture);
    expect(full).toEqual({
        npcs: [{ id: 50, x: 3201, z: 3202, level: 0, src: 'maps/m50_50.jm2:6' }],
        locs: [
            { id: 2090, x: 3203, z: 3204, level: 1, src: 'maps/m50_50.jm2:8', shape: 10, angle: 2 },
            { id: 9999, x: 3205, z: 3206, level: 0, src: 'maps/m50_50.jm2:9', shape: 10, angle: 0 },
        ],
        objs: [
            { id: 526, x: 3207, z: 3208, level: 0, src: 'maps/m50_50.jm2:11', count: 3 },
            { id: 995, x: 3209, z: 3210, level: 0, src: 'maps/m50_50.jm2:12', count: 1 },
        ],
    });

    const filtered = parseJm2('m50_50.jm2', fixture, {
        locIds: new Set([2090]),
        objIds: new Set([526]),
        npcs: false,
    });
    expect(filtered).toEqual({
        npcs: [],
        locs: [full.locs[0]!],
        objs: [full.objs[0]!],
    });

    const realText = readFileSync(join(contentRoot(), 'maps', 'm49_53.jm2'), 'utf8');
    const realFull = parseJm2('m49_53.jm2', realText);
    const realFiltered = parseJm2('m49_53.jm2', realText, {
        locIds: new Set([2783]),
        objIds: new Set([526]),
        npcs: false,
    });
    expect(realFiltered.npcs).toEqual([]);
    expect(realFiltered.locs).toEqual(realFull.locs.filter(l => l.id === 2783));
    expect(realFiltered.objs).toEqual(realFull.objs.filter(o => o.id === 526));

    // Edge cases: leading/trailing whitespace, single-digit IDs, comments on headers/rows/EOF, malformed rows, unknown sections.
    const edgeFixture = [
        '  ==== MAP ==== // trailing comment',
        '0 0 0: h1 // ==== LOC ====',
        '  ==== NPC ====  ',
        '  0 0 0: 5   // single-digit id with leading/trailing spaces',
        '0 1 2: 50 1 2 // extra optional columns on NPC',
        '0 1 2: 50 junk',
        '0  1 2: 50',
        '==== OTHER ====',
        '0 1 2: 99',
        '==== LOC ====',
        '  0 3 4: 7 10 2 // inline comment',
        '0 3 5: 7 10 junk',
        '0 3 6: 8',
        '==== OBJ ====',
        '0 4 5: 9 // single-digit obj with EOF comment below',
        '// trailing comment at EOF',
    ].join('\n');
    expect(parseJm2('m10_20.jm2', edgeFixture)).toEqual({
        npcs: [
            { id: 5, x: 640, z: 1280, level: 0, src: 'maps/m10_20.jm2:4' },
            { id: 50, x: 641, z: 1282, level: 0, src: 'maps/m10_20.jm2:5' },
        ],
        locs: [
            { id: 7, x: 643, z: 1284, level: 0, src: 'maps/m10_20.jm2:11', shape: 10, angle: 2 },
            { id: 8, x: 643, z: 1286, level: 0, src: 'maps/m10_20.jm2:13', shape: 10, angle: 0 },
        ],
        objs: [
            { id: 9, x: 644, z: 1285, level: 0, src: 'maps/m10_20.jm2:15', count: 1 },
        ],
    });
    expect(parseJm2('m10_20.jm2', edgeFixture, { npcs: false, locIds: new Set([7]), objIds: new Set([9]) })).toEqual({
        npcs: [],
        locs: [{ id: 7, x: 643, z: 1284, level: 0, src: 'maps/m10_20.jm2:11', shape: 10, angle: 2 }],
        objs: [{ id: 9, x: 644, z: 1285, level: 0, src: 'maps/m10_20.jm2:15', count: 1 }],
    });
});

test('cachedValue invalidates on tag change and respects KNOWLEDGE_CACHE=0', () => {
    const name = `perf-parity-test-${process.pid}`;
    let builds = 0;
    const build = (v: number) => { builds++; return { v }; };
    const prevEnv = process.env.KNOWLEDGE_CACHE;
    try {
        delete process.env.KNOWLEDGE_CACHE;
        expect(cachedValue(name, 1, 'tag-a', () => build(1))).toEqual({ v: 1 });
        expect(builds).toBe(1);
        expect(cachedValue(name, 1, 'tag-a', () => build(2))).toEqual({ v: 1 });
        expect(builds).toBe(1);
        expect(cachedValue(name, 1, 'tag-b', () => build(3))).toEqual({ v: 3 });
        expect(builds).toBe(2);

        process.env.KNOWLEDGE_CACHE = '0';
        expect(cachedValue(name, 1, 'tag-b', () => build(4))).toEqual({ v: 4 });
        expect(builds).toBe(3);
    } finally {
        if (prevEnv === undefined) delete process.env.KNOWLEDGE_CACHE;
        else process.env.KNOWLEDGE_CACHE = prevEnv;
        const cacheDir = join(import.meta.dir, '..', '..', '..', '.practice', 'cache', 'knowledge');
        if (existsSync(cacheDir)) {
            for (const entry of readdirSync(cacheDir)) {
                if (entry.startsWith(`${name}-`)) rmSync(join(cacheDir, entry), { force: true });
            }
        }
    }
});

test('buildItemSources cached output matches KNOWLEDGE_CACHE=0 uncached output identically', () => {
    const market = {
        at: new Date(10_000).toISOString(),
        file: 'research/test-market.json',
        prices: { copper_ore: { ask: 10, bid: 8, sell: 12 } },
    };
    const cached = buildItemSources({ market });
    const prev = process.env.KNOWLEDGE_CACHE;
    let uncached: ReturnType<typeof buildItemSources>;
    try {
        process.env.KNOWLEDGE_CACHE = '0';
        uncached = buildItemSources({ market });
    } finally {
        if (prev === undefined) delete process.env.KNOWLEDGE_CACHE;
        else process.env.KNOWLEDGE_CACHE = prev;
    }
    expect(cached).toEqual(uncached);
}, 20000);

test('listConfigFilesByExt matches listConfigFiles identically for multiple extensions', () => {
    const exts = ['.obj', '.param', '.dbtable', '.loc'] as const;
    const grouped = listConfigFilesByExt(exts);
    for (const ext of exts) {
        expect(grouped.get(ext)).toEqual(listConfigFiles(ext));
    }
});

test('stripComments preserves line counts, string literals, and CRLF across fast and comment paths', () => {
    const noComments = '  [oploc1,foo]  \r\n  p_teleport(0_50_50_1_1);  \n';
    expect(stripComments(noComments)).toEqual(['[oploc1,foo]', 'p_teleport(0_50_50_1_1);', '']);

    const withComments = [
        'mes("keep // and /* inside \\"quotes\\""); // trailing',
        '/* block start',
        '   ignored middle */ code_after();',
        'plain_line();',
    ].join('\r\n');
    expect(stripComments(withComments)).toEqual([
        'mes("keep // and /* inside \\"quotes\\"");',
        '',
        'code_after();',
        'plain_line();',
    ]);
});

test('shortcuts movingScripts and buildShortcuts merge complementary branches and detect twoWay pairs', () => {
    const scriptText = [
        '[proc,hop_helper](coord $dest)',
        'p_teleport($dest);',
        '',
        '[oploc1,portal_a]',
        'if (%misc_flag = 1) { ~hop_helper(0_50_50_10_10); } else { ~hop_helper(0_50_50_10_10); }',
        '',
        '[oploc1,portal_b]',
        'p_teleport(0_50_50_1_1);',
    ].join('\n');
    const scripts = parseScripts([{ text: scriptText, file: 'scripts/areas/test/portals.rs2' }]);
    const moving = movingScripts(scripts);
    expect(moving.has('proc,hop_helper')).toBe(true);
    expect(moving.has('oploc1,portal_a')).toBe(true);
    expect(moving.has('oploc1,portal_b')).toBe(true);

    const out = buildShortcuts({
        scriptFiles: [{ text: scriptText, file: 'scripts/areas/test/portals.rs2' }],
        constantFiles: [],
        locConfigs: new Map([
            ['portal_a', { name: 'portal_a', props: { op1: ['Enter'] }, propLines: { op1: [2] }, file: 'test.loc', line: 1 }],
            ['portal_b', { name: 'portal_b', props: { op1: ['Enter'] }, propLines: { op1: [5] }, file: 'test.loc', line: 4 }],
        ]),
        locPack: new Map([[101, 'portal_a'], [102, 'portal_b'], [103, 'irrelevant_tree']]),
        locs: [
            { id: 103, x: 3200, z: 3200, level: 0, shape: 10, angle: 0, src: 'maps/m50_50.jm2:1' },
            { id: 101, x: 3201, z: 3201, level: 0, shape: 10, angle: 0, src: 'maps/m50_50.jm2:2' },
            { id: 102, x: 3210, z: 3210, level: 0, shape: 10, angle: 0, src: 'maps/m50_50.jm2:3' },
        ],
        questVarps: new Set(),
        excludeLocNames: new Set(),
        dbTables: [],
    });
    expect(out.edges).toHaveLength(2);
    const a = out.edges.find(e => e.locName === 'portal_a')!;
    expect(a.to).toEqual({ x: 3210, z: 3210, level: 0 });
    expect(a.conditions).toBeUndefined();
    expect(a.twoWay).toBe(true);
    expect(out.edges.find(e => e.locName === 'portal_b')!.twoWay).toBe(true);
});

test('knowledge prefilters and method-model facade indexes preserve exact results', () => {
    expect(parseDrops('[proc,noop]\nreturn;', 'noop.rs2')).toEqual([]);
    expect(parseDropProcs('[oploc1,foo]\nmes("hi");', 'foo.rs2').size).toBe(0);
    expect(parseStaffItems([{ text: '[oploc1,foo]\nmes("no staff check");' }]).size).toBe(0);

    const c = loadContent();
    const smithBlock = block(c, 'scripts/skill_smithing/scripts/smithing/smithing.rs2', 'smithing_anvil');
    expect(smithBlock).not.toBeNull();
    expect(smithBlock!.to).toBeGreaterThan(smithBlock!.from);
    const smeltFacts = modelRung(c, {
        id: 'smithing/smelt-bronze',
        skill: 'smithing',
        kind: 'smelt',
        level: 1,
        label: 'Bronze',
        row: null,
        outputs: ['bronze_bar'],
        inputs: [],
    });
    expect(smeltFacts.xpPerAction).toBe(6.2);

    const brewFacts = modelRung(c, {
        id: 'herblore/potion-attack',
        skill: 'herblore',
        kind: 'potion',
        level: 3,
        label: 'Attack potion',
        row: null,
        outputs: [],
        inputs: ['guam_leaf', 'eye_of_newt'],
    });
    expect(brewFacts.xpPerAction).toBe(25);
});

test('skill-tools, npc-travel, and spotcheck caches preserve deterministic parity and caller mutation isolation', () => {
    const toolsA = buildSkillTools();
    const toolsB = buildSkillTools();
    expect(toolsB).toEqual(toolsA);
    const committedTools = JSON.parse(readFileSync(join(import.meta.dir, '..', '..', '..', 'knowledge', 'skill-tools.json'), 'utf8'));
    expect(toolsA.gaps).toEqual(committedTools.gaps);
    expect(toolsA.records.length).toBe(committedTools.records.length);
    const dartsA = toolsA.records.find(r => r.id === 'fletching/darts');
    const dartsB = toolsB.records.find(r => r.id === 'fletching/darts');
    expect(dartsA).toBeDefined();
    expect(dartsB).toEqual(dartsA);

    const travelA = buildNpcTravel();
    const travelB = buildNpcTravel();
    expect(travelB).toEqual(travelA);
    expect(travelA.records.length).toBeGreaterThan(20);

    const factsBefore = allFacts();
    const origCount = factsBefore.length;
    factsBefore.pop();
    expect(allFacts().length).toBe(origCount);

    const sc1 = spotcheck(40, 1);
    const sc2 = spotcheck(40, 1);
    expect(sc1).toEqual(sc2);
    expect(sc1.checked).toBe(40);
    expect(sc1.wrong).toEqual([]);
});

test('method-model find and findAll reset stateful /g regexes across lines', () => {
    const c = loadContent();
    const globalRe = /^\[/g;
    const hits = findAll(c, 'scripts/skill_smithing/scripts/smithing/smithing.rs2', globalRe);
    expect(hits.length).toBeGreaterThan(1);
    globalRe.lastIndex = 5;
    const first = find(c, 'scripts/skill_smithing/scripts/smithing/smithing.rs2', globalRe);
    expect(first).not.toBeNull();
    expect(first!.line).toBe(hits[0]!.line);
});

test('shortcuts buildShortcuts preserves start-dependent edges, merges start-independent starts, and isolates cached db_find rows', () => {
    const scriptText = [
        '[proc,check_axis](coord $loc, coord $pos, int $angle)(boolean)',
        'if (coordx($pos) < coordx($loc)) { return(true); }',
        'return(false);',
        '',
        '[oploc1,abs_portal]',
        'p_telejump(0_50_50_10_10);',
        'def_int $after = coordx(coord);',
        '',
        '[oploc1,coord_branch]',
        'if (coordx(coord) < coordx(loc_coord)) { p_telejump(0_50_50_12_10); } else { p_telejump(0_50_50_8_10); }',
        '',
        '[oploc1,rel_walk]',
        '~agility_walk(2, 0);',
        '',
        '[oploc1,axis_gate]',
        'if (~check_axis(loc_coord, coord, loc_angle) = true) { p_telejump(0_50_50_10_11); }',
        '',
        '[oploc1,db_portal]',
        'db_find(portals:tag, dest_a);',
        'def_dbrow $r1 = db_findnext;',
        'db_find(portals:tag, dest_a);',
        'def_dbrow $r2 = db_findnext;',
        'if ($r2 ! null) { p_telejump(db_getfield($r2, portals:target, 0)); }',
    ].join('\n');
    const locNames = ['abs_portal', 'coord_branch', 'rel_walk', 'axis_gate', 'db_portal'] as const;
    const out = buildShortcuts({
        scriptFiles: [{ text: scriptText, file: 'scripts/areas/test/pos.rs2' }],
        constantFiles: [],
        locConfigs: new Map(locNames.map((name, i) => [
            name,
            { name, props: { op1: ['Use'] }, propLines: { op1: [i * 2 + 2] }, file: 'test.loc', line: i * 2 + 1 },
        ])),
        locPack: new Map(locNames.map((name, i) => [200 + i, name])),
        locs: locNames.map((_, i) => ({
            id: 200 + i,
            x: 3205 + i * 10,
            z: 3205,
            level: 0,
            shape: 10,
            angle: 0,
            src: `maps/m50_50.jm2:${i + 1}`,
        })),
        questVarps: new Set(),
        excludeLocNames: new Set(),
        dbTables: [{
            table: 'portals',
            columns: [{ name: 'tag', types: ['string'] }, { name: 'target', types: ['coord'] }],
            def: 'test.dbtable:1',
            rows: [{
                name: 'row_a',
                data: { tag: [['dest_a']], target: [['0_50_50_20_20']] },
                src: { tag: ['test.dbrow:2'], target: ['test.dbrow:3'] },
                def: 'test.dbrow:1',
            }],
        }],
        collision: { at: (x, z) => (z === 3205 && x >= 3205 && (x - 3205) % 10 === 0 ? 0x100 : 0), floor: () => true },
    });

    const absEdges = out.edges.filter(e => e.locName === 'abs_portal');
    expect(absEdges).toHaveLength(1);
    expect(absEdges[0]!.to).toEqual({ x: 3210, z: 3210, level: 0 });
    expect(absEdges[0]!.starts).toHaveLength(4);

    const coordEdges = out.edges.filter(e => e.locName === 'coord_branch');
    expect(coordEdges).toHaveLength(2);
    expect(coordEdges.find(e => e.to.x === 3212)?.starts).toEqual([{ x: 3214, z: 3205, level: 0 }]);
    expect(coordEdges.find(e => e.to.x === 3208)?.starts).toHaveLength(3);

    const relEdges = out.edges.filter(e => e.locName === 'rel_walk');
    expect(relEdges).toHaveLength(4);
    expect(relEdges.map(e => [e.starts![0]!.x, e.to.x])).toEqual([
        [3224, 3226],
        [3225, 3227],
        [3225, 3227],
        [3226, 3228],
    ]);

    const axisEdges = out.edges.filter(e => e.locName === 'axis_gate');
    expect(axisEdges).toHaveLength(1);
    expect(axisEdges[0]!.starts).toEqual([{ x: 3234, z: 3205, level: 0 }]);
    expect(axisEdges[0]!.to).toEqual({ x: 3210, z: 3211, level: 0 });

    const dbEdges = out.edges.filter(e => e.locName === 'db_portal');
    expect(dbEdges).toHaveLength(1);
    expect(dbEdges[0]!.to).toEqual({ x: 3220, z: 3220, level: 0 });
    expect(dbEdges[0]!.starts).toHaveLength(4);
});

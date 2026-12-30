import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { QUEST_RESUME, resumeStart } from '../src/quest/resume';
import { REPO_ROOT } from '../src/quest/types';
import { bridgesBetween, PASS_BRIDGES, type PassBridge } from '../src/quest/upass-ledge';
import { dollParts, inUpassCellRoom, inUpassRim, passIsland, UPASS_ENTRIES, upassEntry, UPASS_DOVE_WAIT_TICKS, UPASS_ITEM, UPASS_STAGES, upassArea2Step, upassDoveReady, upassInPlace, type UpassArea2Step, type UpassStage } from '../src/quest/upass-resume';

const QUEST = 'vendor/rs-sdk/server/content/scripts/quests/quest_upass';
const r = QUEST_RESUME.upass!;
const tile = (x: number, z: number, level = 0) => ({ x, z, level });
const holding = (...ids: number[]) => (id: number) => ids.filter(i => i === id).length;
const { doll, staff, zamrobetop, zamrobebottom } = UPASS_ITEM;
const at = (stage: UpassStage) => UPASS_STAGES.indexOf(stage);

describe('underground pass resume in place', () => {
    // The upper cave at %upass 2-4: the journal shows the bridge line for each (upass_journal.rs2), so the tile and the
    // items name the part. The tiles are the landing tiles of the obstacles in quest-upass.ts.
    test('the upper cave at %upass 2-4 goes on from the part where the account stands', () => {
        const { horn, spade, rope } = UPASS_ITEM;
        const parts: [ReturnType<typeof tile>, UpassStage][] = [
            [tile(2440, 9718), 'swing'], [tile(2462, 9699), 'swing'], [tile(2466, 9699), 'swing'], [tile(2491, 9690), 'swing'],
            [tile(2477, 9677), 'grid'], [tile(2481, 9678), 'grid'],
            [tile(2464, 9677), 'orbs'], [tile(2416, 9698), 'orbs'], [tile(2386, 9677), 'orbs'], [tile(2454, 9683), 'orbs'], [tile(2383, 9669), 'orbs'],
            [tile(2423, 9660), 'area2'], [tile(2392, 9646), 'area2'], [tile(2371, 9645), 'area2'], [tile(2374, 9638), 'area2'],
            [tile(2381, 9619), 'area2'], [tile(2404, 9620), 'area2'], [tile(2413, 9605), 'area2'], [tile(2380, 9600), 'area2'],
        ];
        for (const [t, block] of parts) expect([t, upassInPlace(2, t, holding(spade, rope))]).toEqual([t, block]);
        // The swing needs the rope; the mud and the rat pit need the spade.
        expect(upassInPlace(2, tile(2462, 9699), holding())).toBeUndefined();
        expect(upassInPlace(2, tile(2466, 9699), holding())).toBe('swing');
        expect(upassInPlace(2, tile(2423, 9660), holding())).toBeUndefined();
        expect(upassInPlace(2, tile(2392, 9646), holding())).toBeUndefined();
        expect(upassInPlace(2, tile(2374, 9638), holding())).toBe('area2');
        // With the unicorn horn: the paladins, from the unicorn's side and from the tunnel 2 landing.
        expect(upassInPlace(2, tile(2380, 9600), holding(horn))).toBe('paladins');
        expect(upassInPlace(2, tile(2371, 9666), holding(horn))).toBe('paladins');
        expect(upassInPlace(2, tile(2615, 3332), holding(horn))).toBeUndefined();
        // East of the bridge (before the shot, %upass 1) and on the spike grid no part starts.
        for (const t of [tile(2449, 9716), tile(2470, 9677), tile(2440, 9600)]) expect([t, upassInPlace(2, t, holding(spade, rope))]).toEqual([t, undefined]);
        expect(resumeStart(r, 'Underground Pass', 3, { here: tile(2381, 9619), held: holding() }))
            .toEqual({ kind: 'resume', from: at('area2'), spent: [], held: [], extra: [], inPlace: true });
    });

    test('the cells block starts at the step where the account stands', () => {
        const steps: [ReturnType<typeof tile>, UpassArea2Step | undefined][] = [
            [tile(2423, 9660), 'cell'], [tile(2393, 9656), 'cell'], [tile(2371, 9645), 'cell'], [tile(2392, 9646), 'ledge'],
            [tile(2376, 9644), 'ledge'], [tile(2374, 9638), 'cage1'], [tile(2379, 9619), 'cage1'], [tile(2381, 9619), 'cage2'],
            [tile(2397, 9630), 'cage2'], [tile(2404, 9620), 'pipe'], [tile(2419, 9605), 'pipe'], [tile(2413, 9605), 'railing'],
            [tile(2397, 9598), 'railing'], [tile(2384, 9600), 'horn'], [tile(2372, 9600), 'horn'], [tile(2464, 9677), undefined],
        ];
        for (const [t, step] of steps) expect([t, upassArea2Step(t)]).toEqual([t, step]);
        // A stop inside the cell stands behind the picked lock: the walk to the outside of the door has no way.
        for (const [t, room] of [[tile(2393, 9654), true], [tile(2392, 9650), true], [tile(2393, 9656), false], [tile(2392, 9646), false]] as const) expect([t, inUpassCellRoom(t)]).toEqual([t, room]);
        for (const file of ['quest-upass.ts', 'quest-regicide.ts'])
            expect(readFileSync(join(REPO_ROOT, 'scripts/generated', file), 'utf8')).toMatch(/if \(!inUpassCellRoom\(\{ x: x\(\), z: z\(\), level: q\.lvl\(\) \}\)\) \{\s+await q\.walk\([`']to cell/);
        const src = readFileSync(join(REPO_ROOT, 'scripts/generated/quest-upass.ts'), 'utf8');
        expect(src).toContain("if (z() >= 9691) await slide('slide 4', 2491, 9691);");
        expect(src).toContain("if (x() >= 2483) await slide('slide 5', 2482, 9679);");
        expect(src).toContain("const step = UPASS_AREA2_STEPS.indexOf(upassArea2Step({ x: x(), z: z(), level: q.lvl() }) ?? 'cell');");
        // The rockslide moves the bot across from the side it stands on.
        const obstacles = readFileSync(join(REPO_ROOT, QUEST, 'scripts/upass_obstacles.rs2'), 'utf8');
        expect(obstacles).toContain('if(coordz(coord) > coordz(loc_coord)) {');
    });

    // IronKilt plan-58: "RESULT fail temple reward space ... at=2162,4653,1" after the disciple, robes worn, and the retry
    // "refused: Underground Pass journal stage 2 has no resume from the start tile" (.practice/swarm-logs/IronKilt.log).
    test('the live stop south of the temple bridges goes on at the temple block, with no bank pass', () => {
        const live = { here: tile(2162, 4653, 1), held: holding(doll, zamrobetop, zamrobebottom) };
        expect(resumeStart(r, 'Underground Pass', 7, live)).toEqual({ kind: 'resume', from: at('temple'), spent: [], held: [], extra: [], inPlace: true });
    });

    test('each area with the doll names the block that starts there', () => {
        const withDoll = holding(doll);
        expect(upassInPlace(2, tile(2162, 4653, 1), withDoll)).toBe('temple');
        expect(upassInPlace(2, tile(2162, 4660, 1), withDoll)).toBe('temple');
        expect(upassInPlace(2, tile(2140, 4647, 1), holding(doll, zamrobetop, zamrobebottom))).toBe('altar');
        expect(upassInPlace(2, tile(2140, 4647, 1), holding(doll, zamrobetop))).toBe('temple');
        expect(upassInPlace(2, tile(2140, 4647, 1), holding(doll, zamrobebottom))).toBe('temple');
        expect(upassInPlace(2, tile(2113, 4729, 1), withDoll)).toBe('dove');
        expect(upassInPlace(2, tile(2134, 4701, 1), withDoll)).toBe('dove');
        expect(upassInPlace(2, tile(2162, 4666, 1), withDoll)).toBe('dove');
        expect(upassInPlace(2, tile(2323, 9803), withDoll)).toBe('lower');
        expect(upassInPlace(2, tile(2356, 9908), withDoll)).toBe('lower');
        expect(upassInPlace(2, tile(2157, 4565, 1), withDoll)).toBe('demons');
        expect(upassInPlace(2, tile(2159, 4569, 1), withDoll)).toBe('demons');
        // Across broken bridges from the witch's room, and in the upper cave, no block starts.
        for (const t of [tile(2135, 4556, 1), tile(2123, 4562, 1), tile(2146, 4583, 1), tile(2150, 4546, 1), tile(2450, 9716)]) {
            expect([t, upassInPlace(2, t, withDoll)]).toEqual([t, undefined]);
        }
    });

    test("Iban's staff walks out from the upper cave and to King Lathas from any other tile", () => {
        expect(upassInPlace(2, tile(2482, 9607), holding(staff))).toBe('out');
        expect(upassInPlace(2, tile(2495, 9714), holding(staff, doll))).toBe('out');
        expect(upassInPlace(2, tile(2615, 3332), holding(staff))).toBe('lathas');
        expect(upassInPlace(2, tile(2550, 3300), holding(staff))).toBe('lathas');
        expect(resumeStart(r, 'Underground Pass', 9, { here: tile(2615, 3332), held: holding(staff) }))
            .toEqual({ kind: 'resume', from: at('lathas'), spent: [], held: [], extra: [], inPlace: true });
    });

    test('with no doll the dwarves and the rim of the main cavern go on at Nilhoof; other tiles refuse by name', () => {
        expect(upassInPlace(2, tile(2336, 9794), holding())).toBe('main');
        // The skull door landing, the way south, the tunnel, and the way from it to the bridge to the witch: hosted run
        // 51764777794 stopped at 2170,4554.
        for (const t of [tile(2173, 4725, 1), tile(2171, 4640, 1), tile(2168, 4614, 1), tile(2150, 4546, 1), tile(2166, 4549, 1), tile(2170, 4554, 1), tile(2159, 4582, 1), tile(2120, 4731, 1), tile(2115, 4600, 1)]) {
            expect([t, upassInPlace(2, t, holding())]).toEqual([t, 'main']);
        }
        // The far ends of the bridges: the witch, the cat, the demons, the north and the temple.
        for (const b of Object.values(PASS_BRIDGES)) expect([b.back, inUpassRim({ ...b.back, level: 1 })]).toEqual([b.back, false]);
        for (const t of [tile(2131, 4602, 1), tile(2162, 4653, 1), tile(2423, 9660), tile(2615, 3332)]) {
            expect([t, upassInPlace(2, t, holding())]).toEqual([t, undefined]);
        }
        // Inside the pass without the spade that the mud needs: no block, and no walk to a bank.
        expect(resumeStart(r, 'Underground Pass', 3, { here: tile(2423, 9660), held: holding() })).toEqual({
            kind: 'refuse', reason: 'refused: Underground Pass journal stage 3 has no resume from the start tile or from 2423,9660,0',
        });
    });

    test('each tile of the pass has a way on at each stage', () => {
        const { horn, spade, rope } = UPASS_ITEM;
        const entry = (stage: number, t: ReturnType<typeof tile>, ...ids: number[]) => UPASS_ENTRIES[upassEntry(stage, t, holding(spade, rope, 884, 841, 590, ...ids))!];
        // The first crossing: the block of the tile.
        expect([entry(2, tile(2462, 9699)), entry(2, tile(2477, 9677)), entry(2, tile(2464, 9677)), entry(3, tile(2423, 9660)), entry(4, tile(2371, 9666), horn), entry(5, tile(2173, 4725, 1)), entry(6, tile(2323, 9803))])
            .toEqual(['swing', 'grid', 'orbs', 'area2', 'paladins', 'main', 'main']);
        // A second crossing: the obstacles again and no work that is done. Before, the tile alone named a block whose work is done.
        expect([entry(2, tile(2480, 9718)), entry(3, tile(2464, 9677)), entry(4, tile(2423, 9660)), entry(4, tile(2495, 9716), horn), entry(5, tile(2423, 9660)), entry(7, tile(2477, 9677), doll)])
            .toEqual(['again 2', 'again 3', 'again 4', 'again 4', 'again 5', 'again 7']);
        // The unicorn is dead and the horn is not in the pack yet.
        expect(entry(4, tile(2380, 9600))).toBe('again 4');
        // The islands of the main cavern across the broken bridges, with and without the doll.
        for (const t of [tile(2135, 4556, 1), tile(2123, 4562, 1), tile(2146, 4583, 1), tile(2125, 4588, 1), tile(2150, 4546, 1), tile(2173, 4725, 1)]) {
            expect([t, entry(7, t, doll), entry(7, t)]).toEqual([t, 'again 7', 'again 7']);
        }
        for (const t of [tile(2131, 4602, 1), tile(2159, 4569, 1), tile(2157, 4565, 1)]) expect([t, entry(6, t)]).toEqual([t, 'again 6']);
        // The parts of the doll name the way in the dwarves' cave: a fall from a bridge can end there before the shadow.
        expect(entry(7, tile(2323, 9803), doll)).toBe('again 7');
        expect(entry(7, tile(2134, 4701, 1), doll)).toBe('dove');
        expect(entry(9, tile(2482, 9607))).toBe('out');
        // Outside the pass the sweep fetches the kit first.
        for (const v of [2, 3, 4, 5, 6, 7, 9]) expect([v, upassEntry(v, tile(2615, 3332), holding(doll))]).toEqual([v, undefined]);
    });

    test('the islands of the main cavern and the bridges between them', () => {
        for (const [name, b] of Object.entries(PASS_BRIDGES)) if (b.tunnel === 'south') {
            expect([name, passIsland({ ...b.back, level: 1 })]).toEqual([name, name]);
            expect([name, passIsland({ ...b.out, level: 1 })]).toEqual([name, b.after]);
        }
        // The work of the demons block and the witch: Othainian, Doomion, Holthion, the shadow chest, the cat, the corridor.
        for (const [t, name] of [[tile(2123, 4562, 1), 'west 2'], [tile(2134, 4563, 1), 'demons'], [tile(2133, 4556, 1), 'demons'], [tile(2136, 4577, 1), 'demons'], [tile(2131, 4602, 1), 'cat'], [tile(2159, 4569, 1), 'witch'], [tile(2157, 4565, 1), undefined], [tile(2150, 4546, 1), undefined]] as const) {
            expect([t, passIsland(t)]).toEqual([t, name]);
        }
        const way = (from: PassBridge | undefined, to: PassBridge | undefined) => bridgesBetween(from, to).map(b => `${b.name}${b.back ? ' back' : ''}`);
        expect(way(undefined, 'west 2')).toEqual(['witch', 'cat', 'west 1', 'west 2']);
        expect(way('cat', 'west 2')).toEqual(['west 1', 'west 2']);
        expect(way('west 2', 'demons')).toEqual(['west 2 back', 'west 1 back', 'demons']);
        expect(way('demons', undefined)).toEqual(['demons back', 'cat back', 'witch back']);
        expect(way('cat', 'cat')).toEqual([]);
    });

    test('stages 0, 1 and 10 keep their start-tile resume or refusal', () => {
        const inside = { here: tile(2162, 4653, 1), held: holding(doll, staff) };
        expect(upassInPlace(0, inside.here, inside.held)).toBeUndefined();
        expect(resumeStart(r, 'Underground Pass', 1, inside)).toEqual({ kind: 'resume', from: at('cave'), spent: [], held: [], extra: [] });
        expect(resumeStart(r, 'Underground Pass', 10, inside)).toEqual({ kind: 'refuse', reason: 'refused: Underground Pass journal stage 10 is complete' });
    });

    test('a quest with no inPlace ignores the tile', () => {
        const held = holding(doll);
        const murder = QUEST_RESUME.murder!;
        expect(murder.inPlace).toBeUndefined();
        expect(resumeStart(murder, 'Murder Mystery', 1, { here: tile(2162, 4653, 1), held }))
            .toEqual(resumeStart(murder, 'Murder Mystery', 1, { here: tile(3222, 3218, 0), held }));
    });
});

describe('the doll search and the server', () => {
    test('dollParts reads each line of the server search', () => {
        const src = readFileSync(join(REPO_ROOT, QUEST, 'scripts/quest_upass.rs2'), 'utf8');
        const search = src.slice(src.indexOf('[opheld1,ibandoll]'), src.indexOf('[oplocu,cave_temple_altar]'));
        const lines = [...search.matchAll(/mes\("([^"]+)"\)/g)].map(m => m[1]!);
        expect([...dollParts(lines)].sort()).toEqual(['ashes', 'blood', 'dove', 'shadow']);
        expect([...dollParts(['Blood has been smeared onto the doll.', 'The doll is made from old wood and cloth.'])]).toEqual(['blood']);
        expect([...dollParts(['Burnt ash has been smeared onto the doll.'])]).toEqual(['ashes']);
        expect([...dollParts(['Crushed bones have been spread onto the doll.'])]).toEqual(['dove']);
        expect([...dollParts(['Dark liquid has been smeared onto the doll.'])]).toEqual(['shadow']);
        expect(dollParts(['You carefully search the doll...']).size).toBe(0);
    });

    test('the item ids and the tiles are the server ones', () => {
        const obj = readFileSync(join(REPO_ROOT, 'vendor/rs-sdk/server/content/pack/obj.pack'), 'utf8');
        for (const [id, name] of [[doll, 'ibandoll'], [staff, 'ibanstaff'], [zamrobetop, 'zamrobetop'], [zamrobebottom, 'zamrobebottom'], [UPASS_ITEM.gauntlets, 'klanks_gauntlets'], [UPASS_ITEM.dove, 'ibansdove']] as const) {
            expect(obj).toContain(`\n${id}=${name}\n`);
        }
        const src = readFileSync(join(REPO_ROOT, QUEST, 'scripts/quest_upass.rs2'), 'utf8');
        // The altar throws the bot to 2482,9607 (0_38_150_50_7) and the tunnels land in the dwarves' cave and the main cavern.
        expect(src).toContain('p_teleport(0_38_150_50_7);');
        expect(upassInPlace(2, tile(38 * 64 + 50, 150 * 64 + 7), holding(staff))).toBe('out');
        expect(src).toContain('p_teleport(0_36_153_32_2);');
        expect(upassInPlace(2, tile(36 * 64 + 32, 153 * 64 + 2), holding(doll))).toBe('lower');
        expect(src).toContain('p_teleport(1_33_73_1_57);');
        expect(upassInPlace(2, tile(33 * 64 + 1, 73 * 64 + 57, 1), holding(doll))).toBe('dove');
        expect(src).toContain('p_teleport(1_33_73_61_53);');
        expect(upassInPlace(2, tile(33 * 64 + 61, 73 * 64 + 53, 1), holding())).toBe('main');
    });

    test('quest-upass.ts searches the doll on a resume and skips the parts and robes it holds', () => {
        const src = readFileSync(join(REPO_ROOT, 'scripts/generated/quest-upass.ts'), 'utf8');
        expect(src).toContain("FROM !== 'start' && q.has(ITEM.doll) ? await searchDoll() : new Set()");
        for (const part of ['shadow', 'ashes', 'blood', 'dove']) expect(src).toContain(`if (!done.has('${part}'))`);
        expect(src).toContain('if (!holds(ITEM.robeTop) || !holds(ITEM.robeBottom)) {');
        expect(src).toContain("if (z() > 4662) await bridge('temple 1')");
        expect(src).toContain("if (z() > 4653) await bridge('temple 2')");
        for (const block of ['altar', 'out', 'lathas']) expect(src).toContain(`if (from('${block}')) {`);
        // A run that got the doll in the witch's room leaves the room, also on a second crossing from 4 to 6 (bench
        // extra:sweep-upass-again-city-4: "RESULT fail walk bridge witch approach ... at=2156,4567,1").
        expect(src).toMatch(/if \(again !== 7\) \{\s+if \(x\(\) <= 2157 && z\(\) <= 4566\) await cross\('witch door out'/);
        // kardia.rs2:59-61 p_delay(0) after cat pickup and quest_upass.rs2:511-523 2*p_delay(1) after dove pickup.
        expect(src).toContain('await q.waitTicks(1);');
        expect(src).toContain('upassDoveReady(');
        expect(UPASS_DOVE_WAIT_TICKS).toBeGreaterThanOrEqual(16);
        expect(upassDoveReady(false, 1, 0, 99, 99)).toBe(false);
        expect(upassDoveReady(true, 0, 0, 99, 99)).toBe(false);
        expect(upassDoveReady(true, 1, 0, 99, 99)).toBe(true);
        expect(upassDoveReady(true, 0, 0, 89, 99)).toBe(true);
        // Temple of Ikov chest open step covers 12-tile approach (~8t) + p_delay(1) (3t) = 11t > 10t.
        const ikovSrc = readFileSync(join(REPO_ROOT, 'scripts/generated/quest-ikov.ts'), 'utf8');
        expect(ikovSrc).toContain('open chest ${cx},${cz}');
        expect(ikovSrc).toContain('() => !!open(), 15, 3');
    });
});

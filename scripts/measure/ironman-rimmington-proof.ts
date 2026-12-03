// Mines a fixed Rimmington ore batch from a solo Ironman logout save.
import assert from 'node:assert/strict';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { withdrawBatchFast } from '../../packages/core/src/bank-trip';
import { openBot, serverFromEnv, settle } from '../../packages/core/src/bot';
import { BRONZE_PICKAXE } from '../../packages/core/src/gather';
import { isLocalServer } from '../../packages/core/src/localserver';
import { readPracticeSave, waitPracticeSave, type PracticeSave } from '../../packages/core/src/player-save';
import { resolveBotEnvPath } from '../../packages/core/src/practice-paths';
import { waitTicks } from '../../packages/core/src/ticks';
import { mineRock } from '../../packages/workers/src/gather/mining';
import { walkPlanned } from '../../packages/workers/src/quest/cook-job';

const PACK = 93, WORN = 94, BANK = 95;
const MINING = 14;
const DRAYNOR = { x: 3092, z: 3242, level: 0 };
const CAULDRON = { x: 2967, z: 3205, level: 0 };
const MINE = { x: 2977, z: 3239, level: 0 };
const ORES = [
    { id: 434, product: /^clay$/i, rocks: [2108, 2109], count: 6, xp: 750 },
    { id: 436, product: /^copper ore$/i, rocks: [2090, 2091], count: 4, xp: 1750 },
    { id: 440, product: /^iron ore$/i, rocks: [2092, 2093], count: 4, xp: 3500 },
];
const QUEST_VARPS = [29, 67, 101];
const expectedPack = { [BRONZE_PICKAXE]: 1, ...Object.fromEntries(ORES.map(ore => [ore.id, ore.count])) };
const expectedXp = ORES.reduce((total, ore) => total + ore.xp, 0);
// A mined ore can also roll an uncut gem, which gives no Mining XP (skill_mining/scripts/mining.rs2 mining_gem_table:
// diamond, ruby, emerald, sapphire). The gem is a bonus: the pack check leaves it out and the result reports it.
export const UNCUT_GEMS = new Set([1617, 1619, 1621, 1623]);

function packCounts(save: PracticeSave) {
    const counts: Record<number, number> = {};
    for (const item of save.inventories[PACK] ?? []) counts[item.id] = (counts[item.id] ?? 0) + item.count;
    return counts;
}

// The end pack split into the counted pack (tool and ores) and the bonus gems.
export function splitGems(counts: Record<number, number>) {
    const pack: Record<number, number> = {}, gems: Record<number, number> = {};
    for (const [id, n] of Object.entries(counts)) (UNCUT_GEMS.has(Number(id)) ? gems : pack)[Number(id)] = n;
    return { pack, gems };
}

// Iron by tick manipulation. A chop at a level-0 tree sets %action_delay to map_clock + 3 before the axe check
// (skill_woodcutting/scripts/woodcut.rs2), and a mining swing started while that delay is pending rolls when it ends
// (skill_mining/scripts/mining.rs2 mining_firstswing) instead of after the bronze pickaxe's mining_rate of 7. The tree2
// at 2967,3244 and the iron rock at 2969,3242 are one diagonal step apart; a loc is reached from its side tiles only
// (engine RectangleBoundary.reachRectangle1).
export const TICK_TREE = { x: 2967, z: 3244, id: 1278 };
export const TICK_IRON = { x: 2969, z: 3242, ids: [2092, 2093] };
// The chop runs from 2968,3243 and the swing from 2969,3243 (trace of run 47061130085, seed 7): one step apart.
const TICK_IRON_SIDE = { x: 2969, z: 3243 }, TICK_TREE_SIDE = { x: 2968, z: 3243 };

async function prove(name: string, path: string, tool: 'banked' | 'carried', tickTree = false) {
    const root = resolve(import.meta.dir, '../..');
    assert.match(name, /^aiob[a-z0-9]+$/i, 'bench fixture required');
    assert.equal(basename(path).toLowerCase(), `${name.toLowerCase()}.sav`, 'same fixture save required');
    assert.equal(dirname(realpathSync(path)), realpathSync(resolve(root, 'vendor/rs-sdk/server/engine/data/players/main')));
    assert.ok(isLocalServer(serverFromEnv(readFileSync(resolveBotEnvPath(name, root), 'utf8'))), 'practice server required');
    const before = readPracticeSave(path);
    const carried = tool === 'carried';
    const { x, z, level } = before.position;
    assert.ok(level === CAULDRON.level && Math.max(Math.abs(x - CAULDRON.x), Math.abs(z - CAULDRON.z)) <= 1, 'Witch’s Potion exit at the cauldron');
    assert.deepEqual(QUEST_VARPS.map(id => before.vars[id]), [2, 3, 2], 'Cook and Witch’s Potion complete');
    assert.deepEqual(packCounts(before), carried ? { [BRONZE_PICKAXE]: 1 } : {}, 'inherited pack');
    assert.deepEqual(before.inventories[WORN], [], 'empty inherited equipment');
    const bank = before.inventories[BANK]!;
    assert.equal(bank.filter(item => item.id === BRONZE_PICKAXE).reduce((total, item) => total + item.count, 0), carried ? 0 : 1, 'inherited bank pickaxe');
    assert.equal(before.skills[MINING]!.rawExperience, 0, 'fresh Mining');
    assert.equal(before.skills[3]!.level, 10, '10 HP entry');
    const beforeStamp = statSync(path).mtimeMs;
    const session = await openBot(name);
    const start = session.tick();
    const initial = session.sdk.getState()?.player;
    try {
        assert.ok(initial && !initial.isDead && initial.hp === 10, '10 HP login');
        const deadline = start + 1600;
        const stop = () => {
            const player = session.sdk.getState()?.player;
            return session.tick() >= deadline || !player || player.isDead || player.hp !== 10
                || player.lifeId !== initial.lifeId || player.respawnCount !== initial.respawnCount;
        };
        const waitUntilTicks = async (pred: () => boolean, ticks: number) => {
            for (let i = 0; i < ticks && !pred() && !stop(); i++) await waitTicks(session, 1);
            return pred();
        };
        const walk = async (destination: { x: number; z: number }) => {
            const result = await walkPlanned(session, { x: destination.x, z: destination.z, tol: 0 }, { deadline, stop });
            assert.ok(result.ok, `walk ${destination.x},${destination.z}: ${result.detail}`);
        };
        if (!carried) {
            await walk(DRAYNOR);
            assert.ok((await session.bot.openBank()).success, 'open inherited bank');
            const withdrawal = await withdrawBatchFast(session, [{ id: BRONZE_PICKAXE, amount: 1 }], undefined, { requireObservation: true });
            assert.ok(withdrawal.ok && withdrawal.withdrawn[BRONZE_PICKAXE] === 1, 'withdraw owned bronze pickaxe');
            assert.ok((await session.bot.closeBank()).success, 'close inherited bank');
        }
        const bankTicks = session.tick() - start;
        await walk(MINE);
        const miningStart = session.tick();
        for (const ore of ORES) {
            const held = () => session.sdk.getInventory().filter(item => item.id === ore.id).reduce((total, item) => total + item.count, 0);
            let previous = held();
            let lastProgress = session.tick();
            let reason = 'rock not in sight';
            while (held() < ore.count && !stop() && session.tick() - lastProgress < 150) {
                if (tickTree && ore.id === 440) {
                    const locs = session.sdk.getState()?.nearbyLocs ?? [];
                    const tree = locs.find(l => l.level === 0 && l.x === TICK_TREE.x && l.z === TICK_TREE.z && l.id === TICK_TREE.id);
                    const iron = locs.find(l => l.level === 0 && l.x === TICK_IRON.x && l.z === TICK_IRON.z && TICK_IRON.ids.includes(l.id)
                        && l.optionsWithIndex.some(o => /^mine$/i.test(o.text)));
                    const chop = tree?.optionsWithIndex.find(o => /^chop/i.test(o.text));
                    const mine = iron?.optionsWithIndex.find(o => /^mine$/i.test(o.text));
                    if (tree && iron && chop && mine) {
                        // Start from the rock side tile: the tile the chop runs from is one step from it, so each
                        // click moves one tile and runs on arrival.
                        const at = (t: { x: number; z: number }) => { const p = session.sdk.getState()?.player; return !!p && p.worldX === t.x && p.worldZ === t.z; };
                        if (!at(TICK_IRON_SIDE) && !at(TICK_TREE_SIDE)) await walk(TICK_IRON_SIDE);
                        const t0 = session.tick();
                        await session.sdk.sendInteractLoc(tree.x, tree.z, tree.id, chop.opIndex);
                        // An interaction runs the tick after the player arrives (trace of run 47061571754: arrival
                        // `ran=false`, next tick `ran=true`). The chop moves at t0 + 1 and runs at t0 + 2, setting the
                        // delay to t0 + 5; the swing moves at t0 + 3, starts at t0 + 4 and rolls at t0 + 5.
                        const reached = await waitUntilTicks(() => session.tick() >= t0 + 2, 3) && at(TICK_TREE_SIDE);
                        await session.sdk.sendInteractLoc(iron.x, iron.z, iron.id, mine.opIndex);
                        const got = await waitUntilTicks(() => held() > previous || session.tick() >= t0 + 5, 6) && held() > previous;
                        console.log(`TICK_IRON ${JSON.stringify({ t0, reached, ticks: session.tick() - t0, got })}`);
                        if (held() > previous) { previous = held(); lastProgress = session.tick(); }
                        continue;
                    }
                }
                const rock = session.sdk.getState()?.nearbyLocs
                    .filter(loc => loc.level === 0 && Math.max(Math.abs(loc.x - MINE.x), Math.abs(loc.z - MINE.z)) <= 12
                        && ore.rocks.includes(loc.id) && loc.optionsWithIndex.some(option => /^mine$/i.test(option.text)))
                    .sort((a, b) => a.distance - b.distance)[0];
                if (rock) reason = (await mineRock(session, rock, stop, 35, ore.product)).reason;
                if (held() > previous) {
                    previous = held();
                    lastProgress = session.tick();
                } else {
                    await waitTicks(session, 1);
                }
            }
            assert.equal(held(), ore.count, `mine item ${ore.id}: ${reason}`);
        }
        await walk(MINE);
        assert.ok(!stop(), 'finish within budget on the same 10 HP life');
        const miningTicks = session.tick() - miningStart;
        assert.ok(await settle([session], true, 'Rimmington mining logout'), 'acknowledged logout');
        const { matched, save } = await waitPracticeSave(path, state => statSync(path).mtimeMs > beforeStamp
            && state.skills[MINING]!.rawExperience === expectedXp * 10);
        assert.ok(matched, 'new mining logout save');
        assert.deepEqual(save.position, MINE, 'common Rimmington tile');
        const { pack: counted, gems } = splitGems(packCounts(save));
        assert.deepEqual(counted, expectedPack, 'only the owned tool, mined ore and bonus gems in pack');
        assert.deepEqual(save.inventories[WORN], before.inventories[WORN], 'equipment');
        const remaining = carried ? bank : bank.filter(item => item.id !== BRONZE_PICKAXE).map((item, slot) => ({ ...item, slot }));
        assert.deepEqual(save.inventories[BANK], remaining, 'bank stock after the mining run');
        assert.deepEqual(save.skills.filter(skill => skill.index !== MINING), before.skills.filter(skill => skill.index !== MINING), 'other skills and HP');
        assert.deepEqual(QUEST_VARPS.map(id => save.vars[id]), QUEST_VARPS.map(id => before.vars[id]), 'quest state and points');
        console.log(`RESULT ok ironman-rimmington ${JSON.stringify({ tool, bankTicks, approachTicks: miningStart - start - bankTicks, miningTicks, pack: expectedPack, gems, miningXp: expectedXp })}`);
    } catch (error) {
        await settle([session], false, String(error));
        throw error;
    }
}

if (import.meta.main) {
    const [name, path, tool, mode] = process.argv.slice(2);
    try {
        assert.ok(name && path && (tool === 'banked' || tool === 'carried') && (mode === undefined || mode === 'tick-tree'),
            'usage: ironman-rimmington-proof <bench-account> <save> <banked|carried> [tick-tree]');
        await prove(name, path, tool, mode === 'tick-tree');
    } catch (error) {
        console.error(`RESULT fail ironman-rimmington ${String(error)}`);
        process.exitCode = 1;
    }
}

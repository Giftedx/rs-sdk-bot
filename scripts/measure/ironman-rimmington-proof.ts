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

async function prove(name: string, path: string, tool: 'banked' | 'carried') {
    const root = resolve(import.meta.dir, '../..');
    assert.match(name, /^aiob[a-z0-9]+$/i, 'bench fixture required');
    assert.equal(basename(path).toLowerCase(), `${name.toLowerCase()}.sav`, 'same fixture save required');
    assert.equal(dirname(realpathSync(path)), realpathSync(resolve(root, 'vendor/rs-sdk/server/engine/data/players/main')));
    assert.ok(isLocalServer(serverFromEnv(readFileSync(resolveBotEnvPath(name, root), 'utf8'))), 'practice server required');
    const before = readPracticeSave(path);
    const carried = tool === 'carried';
    const { x, z, level } = before.position;
    assert.ok(level === CAULDRON.level && Math.max(Math.abs(x - CAULDRON.x), Math.abs(z - CAULDRON.z)) <= 1, 'Witch’s Potion exit at the cauldron');
    // Earlier quests set more quest points on the guide-order route; the mining run must not change any (checked below).
    assert.deepEqual([before.vars[29], before.vars[67]], [2, 3], 'Cook and Witch’s Potion complete');
    assert.deepEqual(packCounts(before), carried ? { [BRONZE_PICKAXE]: 1 } : {}, 'inherited pack');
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
    const [name, path, tool] = process.argv.slice(2);
    try {
        assert.ok(name && path && (tool === 'banked' || tool === 'carried'), 'usage: ironman-rimmington-proof <bench-account> <save> <banked|carried>');
        await prove(name, path, tool);
    } catch (error) {
        console.error(`RESULT fail ironman-rimmington ${String(error)}`);
        process.exitCode = 1;
    }
}

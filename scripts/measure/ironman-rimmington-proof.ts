import assert from 'node:assert/strict';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, resolve } from 'node:path';
import { withdrawBatchFast } from '../../packages/core/src/bank-trip';
import { openBot, serverFromEnv, settle } from '../../packages/core/src/bot';
import { isLocalServer } from '../../packages/core/src/localserver';
import { readPracticeSave, waitPracticeSave, type PracticeSave } from '../../packages/core/src/player-save';
import { resolveBotEnvPath } from '../../packages/core/src/practice-paths';
import { waitTicks } from '../../packages/core/src/ticks';
import { mineRock } from '../../packages/workers/src/gather/mining';
import { walkPlanned } from '../../packages/workers/src/quest/cook-job';

const PACK = 93, WORN = 94, BANK = 95;
const PICK = 1265, MINING = 14;
const DRAYNOR = { x: 3092, z: 3242, level: 0 };
const HETTY = { x: 2968, z: 3205, level: 0 };
const MINE = { x: 2977, z: 3239, level: 0 };
const ORES = [
    { id: 434, product: /^clay$/i, rocks: [2108, 2109], count: 6, xp: 750 },
    { id: 436, product: /^copper ore$/i, rocks: [2090, 2091], count: 4, xp: 1750 },
    { id: 440, product: /^iron ore$/i, rocks: [2092, 2093], count: 4, xp: 3500 },
];
const QUEST_VARPS = [29, 67, 101];
const expectedPack = { [PICK]: 1, ...Object.fromEntries(ORES.map(ore => [ore.id, ore.count])) };
const expectedXp = ORES.reduce((total, ore) => total + ore.xp, 0);

function packCounts(save: PracticeSave) {
    const counts: Record<number, number> = {};
    for (const item of save.inventories[PACK] ?? []) counts[item.id] = (counts[item.id] ?? 0) + item.count;
    return counts;
}

async function prove(name: string, path: string, exit: string) {
    const root = resolve(import.meta.dir, '../..');
    assert.match(name, /^aiob[a-z0-9]+$/i, 'bench fixture required');
    assert.equal(basename(path).toLowerCase(), `${name.toLowerCase()}.sav`, 'same fixture save required');
    assert.equal(dirname(realpathSync(path)), realpathSync(resolve(root, 'vendor/rs-sdk/server/engine/data/players/main')));
    assert.ok(isLocalServer(serverFromEnv(readFileSync(resolveBotEnvPath(name, root), 'utf8'))), 'practice server required');
    const before = readPracticeSave(path);
    assert.deepEqual(before.position, exit === 'a1' ? DRAYNOR : HETTY, 'matched Witch’s Potion exit');
    assert.deepEqual(QUEST_VARPS.map(id => before.vars[id]), [2, 3, 2], 'Cook and Witch’s Potion complete');
    assert.deepEqual(before.inventories[PACK], [], 'empty inherited pack');
    assert.deepEqual(before.inventories[WORN], [], 'empty inherited equipment');
    const bank = before.inventories[BANK]!;
    assert.equal(bank.filter(item => item.id === PICK).reduce((total, item) => total + item.count, 0), 1, 'inherited bank pickaxe');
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
        await walk(DRAYNOR);
        const returnTicks = session.tick() - start;
        assert.ok((await session.bot.openBank()).success, 'open inherited bank');
        const withdrawal = await withdrawBatchFast(session, [{ id: PICK, amount: 1 }], undefined, { requireObservation: true });
        assert.ok(withdrawal.ok && withdrawal.withdrawn[PICK] === 1, 'withdraw owned bronze pickaxe');
        assert.ok((await session.bot.closeBank()).success, 'close inherited bank');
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
        assert.deepEqual(packCounts(save), expectedPack, 'only the owned tool and mined ore in pack');
        assert.deepEqual(save.inventories[WORN], before.inventories[WORN], 'equipment');
        const remaining = bank.filter(item => item.id !== PICK).map((item, slot) => ({ ...item, slot }));
        assert.deepEqual(save.inventories[BANK], remaining, 'compacted bank minus the owned tool');
        assert.deepEqual(save.skills.filter(skill => skill.index !== MINING), before.skills.filter(skill => skill.index !== MINING), 'other skills and HP');
        assert.deepEqual(QUEST_VARPS.map(id => save.vars[id]), QUEST_VARPS.map(id => before.vars[id]), 'quest state and points');
        console.log(`RESULT ok ironman-rimmington ${JSON.stringify({ exit, returnTicks, bankAndApproachTicks: miningStart - start - returnTicks, miningTicks, pack: expectedPack, miningXp: expectedXp })}`);
    } catch (error) {
        await settle([session], false, String(error));
        throw error;
    }
}

const [name, path, exit] = process.argv.slice(2);
try {
    assert.ok(name && path && (exit === 'a1' || exit === 'a2'), 'usage: ironman-rimmington-proof <bench-account> <save> <a1|a2>');
    await prove(name, path, exit);
} catch (error) {
    console.error(`RESULT fail ironman-rimmington ${String(error)}`);
    process.exitCode = 1;
}

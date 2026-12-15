// Resume the full Mining Guild pack at the last coal. Verify the actual save after logout.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { openBot, serverFromEnv, settle } from '../../packages/core/src/bot';
import { countById } from '../../packages/core/src/inventory-count';
import { isLocalServer } from '../../packages/core/src/localserver';
import { waitPracticeSave } from '../../packages/core/src/player-save';
import { resolveBotEnvPath } from '../../packages/core/src/practice-paths';
import { playerSavePath } from '../../packages/practice/src/save-library';
import { finishSteelLoad } from '../route/morytania-prep';

const name = process.argv[2] ?? '';
if (!/^[A-Za-z0-9_]{1,12}$/.test(name) || process.env.SIM_LOCKSTEP !== '1') throw Error('requires lockstep practice');
const server = serverFromEnv(readFileSync(resolveBotEnvPath(name, resolve(import.meta.dir, '../..')), 'utf8'));
if (!isLocalServer(server)) throw Error('requires local practice');
const s = await openBot(name);
let closed = false;
try {
    const pack = s.sdk.getInventory();
    if (pack.length !== 28 || countById(pack, 440) !== 8 || countById(pack, 453) !== 15 ||
        countById(pack, 1623) !== 2) throw Error('expected a full pack with eight iron, fifteen coal and two gems');
    const start = s.tick();
    const bars = await finishSteelLoad(s, 8);
    const ticks = s.tick() - start;
    closed = true;
    if (!await settle([s], bars === 7, 'Morytania steel load')) throw Error('steel did not settle');
    const result = await waitPracticeSave(playerSavePath(name), save => {
        const items = save.inventories[93] ?? [];
        return countById(items, 2353) === 7 && countById(items, 440) === 1 && countById(items, 453) === 1 &&
            countById(items, 1623) === 2 && save.skills[3]!.level > 0;
    }, { timeoutMs: 3000, intervalMs: 50 });
    if (!result.matched || bars !== 7) throw Error('missing bars, spare ore, gems or surviving player');
    console.log('RESULT ok morytania-steel bars=7 iron=1 coal=1 gems=2 hp=' + result.save.skills[3]!.level + ' ticks=' + ticks);
} finally {
    if (!closed) await settle([s], false, 'steel checkpoint failed');
}

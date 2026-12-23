// Practice only. Start at the Dwarven Mine with two sapphires and no slot for the final ore.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { openBot, serverFromEnv, settle } from '../../packages/core/src/bot';
import { countById } from '../../packages/core/src/inventory-count';
import { isLocalServer } from '../../packages/core/src/localserver';
import { waitPracticeSave } from '../../packages/core/src/player-save';
import { resolveBotEnvPath } from '../../packages/core/src/practice-paths';
import { playerSavePath } from '../../packages/practice/src/save-library';
import { finishSteelTrip, MITHRIL_AXE, STEEL_NAILS } from '../route/steel-nails';

const name = process.argv[2] ?? '', mode = process.argv[3];
if (!/^[A-Za-z0-9_]{1,12}$/.test(name) || !['bank','spare'].includes(mode ?? '') || process.env.SIM_LOCKSTEP !== '1')
    throw Error('requires lockstep steel checkpoint');
const server = serverFromEnv(readFileSync(resolveBotEnvPath(name, resolve(import.meta.dir, '../..')), 'utf8'));
if (!isLocalServer(server)) throw Error('requires local practice');
const s = await openBot(name);
let closed = false;
try {
    const pack = s.sdk.getInventory();
    if (pack.length !== 28 || countById(pack, 440) !== 6 || countById(pack, 453) !== 16 || countById(pack, 1623) !== 2)
        throw Error('expected full Dragon Slayer pack');
    const result = await finishSteelTrip(s, { bars: 6, nails: 12, axe: 'mithril', spareLog: mode === 'spare', start: s.tick() });
    closed = true;
    if (!await settle([s], true, 'steel-nails checkpoint')) throw Error('steel did not settle');
    const saved = await waitPracticeSave(playerSavePath(name), save => {
        const bag = save.inventories[93] ?? [], bank = save.inventories[95] ?? [];
        return countById(bag, STEEL_NAILS) === 12 && countById(bag, MITHRIL_AXE) === 1 &&
            countById([...bag, ...bank], 1623) === 2 && countById([...bag, ...bank], 1511) === 1 &&
            countById(save.inventories[94] ?? [], 35) === 1 && save.skills[3]!.level > 0;
    }, { timeoutMs: 3000, intervalMs: 50 });
    if (!saved.matched) throw Error('missing saved nails, axe, gems, log, Excalibur or surviving player');
    console.log('RESULT ok steel-nails-full nails=12 axe=1 gems=2 hp=' + saved.save.skills[3]!.level + ' ticks=' + result.ticks);
} finally {
    if (!closed) await settle([s], false, 'steel checkpoint failed');
}

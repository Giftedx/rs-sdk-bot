// Practice only. Walk out of Zooknock's view after Garkor gives orders, then let the quest recover.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { serverFromEnv } from '../../packages/core/src/bot';
import { isLocalServer } from '../../packages/core/src/localserver';
import { resolveBotEnvPath } from '../../packages/core/src/practice-paths';
import { waitUntil } from '../../packages/core/src/ticks';

const name = process.argv[2] ?? '';
if (!/^[A-Za-z0-9]{1,12}$/.test(name) || process.env.SIM_LOCKSTEP !== '1') throw Error('requires a lockstep practice account');
const server = serverFromEnv(readFileSync(resolveBotEnvPath(name, resolve(import.meta.dir, '../..')), 'utf8'));
if (!isLocalServer(server)) throw Error('MM guide fixture refuses a live endpoint');
process.env.MM_FROM = '130';
const { runQuestMM } = await import('../generated/quest-mm');
await runQuestMM({
    async onBattleOrders(s) {
        const visible = () => s.sdk.getState()?.nearbyNpcs.some(n => /^zooknock$/i.test(n.name));
        const start = s.sdk.getState()?.player;
        if (!start || !visible()) throw Error('expected the wizard in view after orders');
        // The other southern sigil landing (mm_demon.rs2). Yield at the first missing view.
        await s.direct({ type: 'walkTo', x: 2729, z: 9173, running: true, reason: 'SDK' });
        await waitUntil(s, () => visible() === false, { timeoutTicks: 25 });
        const p = s.sdk.getState()?.player;
        if (visible() !== false || !p || p.level !== 1 || p.worldX <= start.worldX) {
            throw Error(`failed to leave Zooknock's view at ${p?.worldX},${p?.worldZ}`);
        }
        console.log(`MM_GUIDE_LOST from=${start.worldX},${start.worldZ} to=${p.worldX},${p.worldZ}`);
    },
});

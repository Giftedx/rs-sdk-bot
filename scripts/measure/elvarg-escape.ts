// Practice only. Let the session guard take the gate under real damage with only emergency food left.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { finish, openBot, serverFromEnv } from '../../packages/core/src/bot';
import { ELVARG_GATE, hpFloorOf } from '../../packages/core/src/hp-floor';
import { isLocalServer } from '../../packages/core/src/localserver';
import { resolveBotEnvPath } from '../../packages/core/src/practice-paths';
import { waitUntil } from '../../packages/core/src/ticks';

const name = process.argv[2] ?? '';
if (!/^[A-Za-z0-9]{1,12}$/.test(name) || process.env.SIM_LOCKSTEP !== '1') throw Error('requires a lockstep practice account');
const server = serverFromEnv(readFileSync(resolveBotEnvPath(name, resolve(import.meta.dir, '../..')), 'utf8'));
if (!isLocalServer(server)) throw Error('Elvarg escape fixture refuses a live endpoint');
let stopped = '';
const s = await openBot(name, { onStop: async (_, detail) => { stopped = String(detail); } });
try {
    const floor = hpFloorOf(s);
    if (!floor) throw Error('missing HP floor');
    const dragon = () => s.sdk.getState()?.nearbyNpcs.find(n => n.id === 742);
    await waitUntil(s, () => !!dragon() || !!stopped, { timeoutTicks: 8 });
    const n = dragon();
    const attack = n?.optionsWithIndex?.find(o => /^attack$/i.test(o.text));
    if (!n || !attack || stopped) throw Error(stopped || 'Elvarg not attackable');
    await s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: attack.opIndex, reason: 'SDK' });
    await waitUntil(s, () => !!stopped, { timeoutTicks: 360 });
    const p = s.sdk.getState()?.player;
    const hp = s.sdk.getSkill('Hitpoints')?.level ?? 0;
    const stats = floor.stats();
    const outside = p && p.worldX < ELVARG_GATE.x && p.worldX >= 2838 && Math.abs(p.worldZ - ELVARG_GATE.z) <= 2 && p.level === 0;
    const passed = !!outside && hp > 0 && stats.escapes === 1 && stats.walks > 0 && !stats.teleports &&
        /^stop=hp-floor .* escape=lair-exit /.test(stopped);
    await finish([s], passed, `Elvarg hp=${hp} pos=${p?.worldX},${p?.worldZ} ${stopped || 'no stop'}`);
} catch (e) {
    await finish([s], false, String(e));
}

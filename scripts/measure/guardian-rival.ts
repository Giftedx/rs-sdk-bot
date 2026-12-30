// Practice only. Priest in Peril when another player gets the kill of the temple guardian: the second account hits the
// guardian once and lets it fight on, so nobody else can attack it. It ends the fight when the first account is in view,
// then logs out. The first account runs scripts/aio-quester.ts priestperil as a child, and its lines pass through.
// Usage: bun scripts/measure/guardian-rival.ts <bot> <rival>
import { resolve } from 'node:path';
import { openBot, settle } from '../../packages/core/src/bot';
import { waitTicks, waitUntil } from '../../packages/core/src/ticks';
import { disableAutoRetaliate } from '../../packages/workers/src/pvp/squad';

const [bot, rivalName] = process.argv.slice(2);
if (!bot || !rivalName) { console.log('RESULT fail usage: bun scripts/measure/guardian-rival.ts <bot> <rival>'); process.exit(2); }
/** A world tick can wait for the route planner of the other session (lockstep ROUTE_HOLD_MS, 45 s). */
const idleMs = 50_000;
const env = { ...process.env };
process.env.STALL_TICKS = '0';
const rival = await openBot(rivalName, { log: line => console.log(`MILESTONE rival ${line}`), onStop: async () => {} });
const guardian = () => rival.sdk.getState()?.nearbyNpcs.find(n => /^temple guardian$/i.test(n.name));
const attack = async () => {
    const dog = guardian(), option = dog?.optionsWithIndex.find(o => /attack/i.test(o.text));
    if (dog && option) await rival.direct({ type: 'interactNpc', npcIndex: dog.index, optionIndex: option.opIndex, reason: 'SDK' });
};
const xp = () => rival.sdk.getSkill('Hitpoints')?.experience ?? 0;
await disableAutoRetaliate(rival);
for (let i = 0, start = xp(); i < 20 && xp() === start; i++) {
    await attack();
    await waitUntil(rival, () => xp() > start, { timeoutTicks: 5, idleMs });
}
const at = rival.sdk.getState()!.player!;
await rival.direct({ type: 'walkTo', x: at.worldX, z: at.worldZ, running: false, reason: 'SDK' });
const root = resolve(import.meta.dir, '..', '..');
const child = Bun.spawn(['bun', resolve(root, 'scripts/aio-quester.ts'), bot, 'priestperil'], { cwd: root, env, stdout: 'inherit', stderr: 'inherit', windowsHide: true });
let over = false;
void child.exited.then(() => { over = true; });
while (!over && !rival.sdk.getState()?.nearbyPlayers.length) await waitTicks(rival, 1, { idleMs });
for (let i = 0; !over && guardian() && i < 200; i++) {
    if (i % 5 === 0) await attack();
    await waitTicks(rival, 1, { idleMs });
}
console.log(`MILESTONE rival ${guardian() ? 'no kill' : 'kill'}`);
await settle([rival], true, 'the rival leaves');
process.exit(await child.exited);

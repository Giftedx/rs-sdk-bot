// Practice only. Priest in Peril when another player gets the kill of the temple guardian: the second account fights the
// guardian with bare hands from the start, so the first account comes into a fight of another player. After the kill the
// second account logs out. The first account runs scripts/aio-quester.ts priestperil as a child, and its lines pass through.
// Usage: bun scripts/measure/guardian-rival.ts <bot> <rival>
import { resolve } from 'node:path';
import { openBot, settle } from '../../packages/core/src/bot';
import { waitTicks } from '../../packages/core/src/ticks';

const [bot, rivalName] = process.argv.slice(2);
if (!bot || !rivalName) { console.log('RESULT fail usage: bun scripts/measure/guardian-rival.ts <bot> <rival>'); process.exit(2); }
/** A world tick can wait for the route planner of the other session (lockstep ROUTE_HOLD_MS, 45 s). */
const idleMs = 50_000;
const env = { ...process.env };
process.env.STALL_TICKS = '0';
const rival = await openBot(rivalName, { log: line => console.log(`MILESTONE rival ${line}`), onStop: async () => {} });
const root = resolve(import.meta.dir, '..', '..');
const child = Bun.spawn(['bun', resolve(root, 'scripts/aio-quester.ts'), bot, 'priestperil'], { cwd: root, env, stdout: 'inherit', stderr: 'inherit', windowsHide: true });
const guardian = () => rival.sdk.getState()?.nearbyNpcs.find(n => /^temple guardian$/i.test(n.name));
let over = false;
void child.exited.then(() => { over = true; });
// A kill before the first account saw the fight does not count: the rival waits for the next guardian and takes it first.
for (let i = 0, shared = false, there = false; !over && !(shared && !guardian()) && i < 900; i++) {
    const dog = guardian(), appeared = !!dog && !there, option = dog?.optionsWithIndex.find(o => /attack/i.test(o.text));
    there = !!dog;
    shared ||= there && !!rival.sdk.getState()?.nearbyPlayers.length;
    if ((appeared || i % 5 === 0) && dog && option) await rival.direct({ type: 'interactNpc', npcIndex: dog.index, optionIndex: option.opIndex, reason: 'SDK' });
    await waitTicks(rival, 1, { idleMs });
}
console.log(`MILESTONE rival ${guardian() ? 'no kill' : 'kill'}`);
await settle([rival], true, 'the rival leaves');
process.exit(await child.exited);

// A child process of controllers.test.ts. Subscribe before signalling readiness
// so even a fast parent cannot send a command between listeners.
import { takeLease } from '../src/controllers';

if (!process.send || !process.disconnect) throw Error('lease racer needs a parent IPC channel');
const message = () => new Promise<unknown>(resolve => process.once('message', resolve));
const start = message();
process.send('ready');
const startAt = Number(await start);
if (!Number.isSafeInteger(startAt)) throw Error('missing lease race start time');
await Bun.sleep(Math.max(0, startAt - Date.now() - 20));
while (Date.now() < startAt) { /* all children try in the same millisecond */ }
console.log(takeLease(process.argv[2]!) ? 'TOOK' : 'REFUSED');
const release = message();
process.send('attempted');
if (await release !== 'release') throw Error('unexpected lease race command');
process.disconnect();

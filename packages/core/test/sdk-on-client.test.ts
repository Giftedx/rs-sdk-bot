import { expect, test } from 'bun:test';
import { resolve } from 'node:path';

// The bot installs its packet observer and its Iron Man gates in `onClient` (packages/core/src/inprocess/connect.ts). A
// merge of upstream into the SDK fork can drop the call with no conflict. So this runs the real startSession of the pinned
// SDK on a fake cache, connection and client, in its own process, because mock.module holds for the whole process.
const lite = (file: string) => JSON.stringify(resolve(import.meta.dir, '../../../vendor/rs-sdk/server/webclient/src/lite', file));
const PROBE = `
import { mock } from 'bun:test';
let calls = [];
class Refused extends Error {}
mock.module(${lite('cache.ts')}, () => ({ loadCache: async () => ({ checksums: [] }), invalidateCache() {} }));
mock.module(${lite('world/LocIndex.ts')}, () => ({ LocIndex: { load: async () => ({}) } }));
mock.module(${lite('net/GameConnection.ts')}, () => ({
    CLIENT_VERSION: 0, LoginError: Refused, OutdatedClientError: Refused,
    GameConnection: { connect: async () => ({ close() { calls.push('close'); } }) },
}));
mock.module(${lite('LiteClient.ts')}, () => ({ LiteClient: class {
    isLoggedOut() { return calls.includes('packets'); }
    isInGame() { return true; }
    async pumpPackets() { calls.push('packets'); }
} }));
globalThis.fetch = async () => new Response(null, { status: 404 });
const { startSession } = await import(${lite('session.ts')});
const session = async onClient => {
    calls = [];
    try { await (await startSession({ host: 'localhost:1', username: 'a', password: 'b', onClient })).stopped; }
    catch (error) { calls.push(error.message); }
    return calls;
};
console.log('CALLS ' + JSON.stringify([await session(() => { calls.push('onClient'); }), await session(() => { throw Error('no gate'); })]));
`;

test('the pinned SDK calls onClient before its first packet, and an error there closes the connection', async () => {
    const p = Bun.spawn([process.execPath, '-e', PROBE], { cwd: resolve(import.meta.dir, '../../..'), stdout: 'pipe', stderr: 'pipe', timeout: 20_000, windowsHide: true });
    const [stdout, stderr] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text(), p.exited]);
    const calls = /^CALLS (.*)$/m.exec(stdout)?.[1];
    if (!calls) throw Error(stderr || stdout);
    expect(JSON.parse(calls)).toEqual([['onClient', 'packets', 'close'], ['close', 'no gate']]);
}, 25_000);

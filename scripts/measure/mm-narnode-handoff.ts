// Preserve the queued level-up pages between the Daconia hand-in and the Royal Seal.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { finish, openBot, serverFromEnv } from '../../packages/core/src/bot';
import { isLocalServer } from '../../packages/core/src/localserver';
import { resolveBotEnvPath } from '../../packages/core/src/practice-paths';

const name = process.argv[2] ?? '';
if (!/^[A-Za-z0-9]{1,12}$/.test(name) || process.env.SIM_LOCKSTEP !== '1') throw Error('requires a lockstep practice account');
const server = serverFromEnv(readFileSync(resolveBotEnvPath(name, resolve(import.meta.dir, '../..')), 'utf8'));
if (!isLocalServer(server)) throw Error('Narnode fixture refuses a live endpoint');
process.env.GT_FROM = '150';
process.env.MM_FROM = '0';
process.env.MM_STOP = '10';
const { runQuestGrandTree } = await import('../generated/quest-grandtree');
const { runQuestMM } = await import('../generated/quest-mm');
const session = await openBot(name);
try {
    const result = await runQuestGrandTree({ session, cap: 120 });
    if (!result.ok || session.sdk.getInventory().some(i => i.id === 793 || i.id === 4004)) throw Error('invalid handoff');
} catch (error) {
    await finish([session], false, String(error));
}
await runQuestMM({ session, cap: 80 });

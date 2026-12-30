// Practice-only checks of the login slot and of the logout under poison, against a real server. The live login takes a
// slot (packages/core/src/live-account-cap.ts); a practice login takes none, so `slot` calls it around two real logins.
// Usage: bun scripts/measure/login-logout-check.ts <account> slot|poison
// Bench cases: extra:login-slot-takeover and extra:logout-after-poison.
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { openBot, serverFromEnv, settle } from '../../packages/core/src/bot';
import { takeLiveAccountPlace } from '../../packages/core/src/live-account-cap';
import { isLocalServer } from '../../packages/core/src/localserver';
import { ownSplats, POISON_HITMARK } from '../../packages/core/src/own-hitsplats';
import { resolveBotEnvPath } from '../../packages/core/src/practice-paths';
import { waitTicks, waitUntil } from '../../packages/core/src/ticks';

const [name = '', mode = ''] = process.argv.slice(2);
if (!/^[A-Za-z0-9]{1,12}$/.test(name) || !['slot', 'poison'].includes(mode)) throw Error('Usage: login-logout-check.ts <account> slot|poison');
if (!isLocalServer(serverFromEnv(readFileSync(resolveBotEnvPath(name, resolve(import.meta.dir, '../..')), 'utf8')))) throw Error('login-logout-check refuses a live server');

/** Two logins of one account, the second one while the first plays. The slot follows the session that is online. */
async function slot(): Promise<boolean> {
    const dir = mkdtempSync(join(tmpdir(), 'login-slot-')), file = join(dir, name.toLowerCase());
    const text = () => (existsSync(file) ? readFileSync(file, 'utf8') : null);
    const place = () => takeLiveAccountPlace(name, { owned: new Set([name.toLowerCase()]), dir, online: async () => [], renewMs: 300 });
    const facts: Record<string, unknown> = {};
    try {
        const firstPlace = await place(), first = await openBot(name, { onSessionEnd: async () => {} });
        let firstEnd: string | null = null;
        void first.ended.then(e => { firstEnd = e.reason; });
        firstPlace(first);
        const firstText = text();
        const secondPlace = await place(), pending = text();
        const second = await openBot(name, { onSessionEnd: async () => {} });
        secondPlace(second);
        const secondText = text();
        await waitTicks(second, 5);
        Object.assign(facts, { firstText, pending, secondText, firstEnd, afterTakeover: text() });
        const out = await settle([second], true, 'login slot check');
        Object.assign(facts, { out, afterLogout: text() });
        return out && firstEnd !== null && !!secondText?.startsWith('online') && secondText !== firstText && facts.afterTakeover === secondText && facts.afterLogout === null;
    } finally {
        console.log(`LOGIN_SLOT_CHECK ${JSON.stringify(facts)}`);
        rmSync(dir, { recursive: true, force: true });
    }
}

/** A logout right after a poison splat with no attacker near. The server closes the logout only for a hit of an attacker. */
async function poison(): Promise<boolean> {
    const s = await openBot(name);
    const hurt = await waitUntil(s, () => ownSplats(s.client)?.some(h => h.type === POISON_HITMARK) === true, { timeoutTicks: 80 });
    const from = s.tick();
    let last = from;
    s.onTick(() => { last = s.tick(); });
    const out = await settle([s], hurt, 'logout after poison');
    console.log(`POISON_LOGOUT_CHECK ${JSON.stringify({ hurt, out, ticks: last - from })}`);
    return out && hurt;
}

const ok = await (mode === 'slot' ? slot() : poison());
console.log(`RESULT ${ok ? 'ok' : 'fail'} login-logout-check ${mode}`);
process.exit(ok ? 0 : 1);

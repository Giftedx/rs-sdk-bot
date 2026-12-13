// Reserve the named local Ironman account on LIVE_SERVER without logging in.

import { LIVE_SERVER } from '../../packages/core/src/websocket-proxy';
import { resolve } from 'node:path';
import { reserveFleetOwner } from '../../packages/core/src/fleet-owner-claim';

const [flag, account, ...extra] = process.argv.slice(2);
if (flag !== '--account' || !account || extra.length) throw Error('usage: register-owner.ts --account <name>');
const ROOT = resolve(import.meta.dir, '..', '..');
const reservation = `task-${crypto.randomUUID()}`;
const ok = await reserveFleetOwner(ROOT, {
    account,
    side: 'local',
    server: LIVE_SERVER,
    reservation,
});
console.log('reserveFleetOwner', account, ok);
if (!ok) process.exit(1);

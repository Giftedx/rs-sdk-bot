// Reserves the local fleet owner claim for IrnBru on LIVE_SERVER before the strict Ironman live run.

import { LIVE_SERVER } from '../../packages/core/src/websocket-proxy';
import { resolve } from 'node:path';
import { reserveFleetOwner } from '../../packages/core/src/fleet-owner-claim';

const ROOT = resolve(import.meta.dir, '..', '..');
const reservation = `task-${crypto.randomUUID()}`;
const ok = await reserveFleetOwner(ROOT, {
    account: 'IrnBru',
    side: 'local',
    server: LIVE_SERVER,
    reservation,
});
console.log('reserveFleetOwner IrnBru:', ok, 'reservation:', reservation);
if (!ok) process.exit(1);

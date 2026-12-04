// Reserves the local fleet owner claim for IrnBru on rs-sdk-demo.fly.dev before the strict Ironman live run.

import { resolve } from 'node:path';
import { reserveFleetOwner } from '../../packages/core/src/fleet-owner-claim';

const ROOT = resolve(import.meta.dir, '..', '..');
const reservation = `task-${crypto.randomUUID()}`;
const ok = await reserveFleetOwner(ROOT, {
    account: 'IrnBru',
    side: 'local',
    server: 'rs-sdk-demo.fly.dev',
    reservation,
});
console.log('reserveFleetOwner IrnBru:', ok, 'reservation:', reservation);
if (!ok) process.exit(1);

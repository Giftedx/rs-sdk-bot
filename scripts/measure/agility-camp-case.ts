// Practice case for the helpers of The Tourist Trap (scripts/agility-camp-helpers.ts): an account at quest stage 1 beside
// the Mercenary Captain gets the metal key through its challenge, and two mages kill the mercenaries at the slave.
// Usage: bun scripts/measure/agility-camp-case.ts <bot> <captainHelper> <mageSouth> <mageEast>
import { finish, openBot } from '../../packages/core/src/bot';
import { waitTicks, waitUntil } from '../../packages/core/src/ticks';
import { CAPTAIN_SPAWN, CaptainHelper, mercenaryMageEast, mercenaryMageSouth } from '../agility-camp-helpers';
import { challengeCaptain } from '../agility-camp-player';
import { openQuest } from '../generated/quest-lib';

const [bot, cap, south, east] = process.argv.slice(2);
if (!bot || !cap || !south || !east) { console.log('usage: agility-camp-case.ts <bot> <captainHelper> <mageSouth> <mageEast>'); process.exit(2); }
const s = await openBot(bot);
const captain = new CaptainHelper(cap);
const mages = [mercenaryMageSouth(south), mercenaryMageEast(east)];
let ok = false, note = '';
try {
    await Promise.all([captain.start(), ...mages.map(m => m.start())]);
    const q = await openQuest({ session: s, burst: true, cap: 1500, eatAt: 4, lumbridgeOk: true });
    if (!await waitUntil(s, () => captain.holds(), { timeoutTicks: 400 })) throw Error(`captain not held: hp=${captain.hp} ${captain.lastError()?.message ?? ''}`);
    const t0 = s.tick();
    const talks = await challengeCaptain(s, q, captain);
    const keyTicks = s.tick() - t0;
    for (const m of mages) m.startKills();
    const t1 = s.tick();
    await waitUntil(s, () => mages.every(m => m.dead()), { timeoutTicks: 300 });
    ok = mages.every(m => m.dead());
    note = `keyTicks=${keyTicks} talks=${talks} mercTicks=${s.tick() - t1} ${mages.map(m => m.state()).join(' ')} captainSpawn=${CAPTAIN_SPAWN.x}`;
    await waitTicks(s, 1);
} catch (e) { note = e instanceof Error ? e.message : String(e); }
await Promise.all([captain.close(), ...mages.map(m => m.close())]);
await finish([s], ok, note);

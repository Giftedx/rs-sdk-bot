// Practice case for the helpers of The Tourist Trap (scripts/agility-camp-helpers.ts): an account at quest stage 1 beside
// the Mercenary Captain gets the metal key through its challenge, enters the camp and gets the clothes of the slave.
// Usage: bun scripts/measure/agility-camp-case.ts <bot> <captainHelper> <guardHelper>
import { finish, openBot } from '../../packages/core/src/bot';
import { waitTicks, waitUntil } from '../../packages/core/src/ticks';
import { CaptainHelper, MercenaryKiller } from '../agility-camp-helpers';
import { challengeCaptain, freeSlave } from '../agility-camp-player';
import { openQuest } from '../generated/quest-lib';

const [bot, cap, guardName] = process.argv.slice(2).filter(a => !a.includes('='));
if (!bot || !cap || !guardName) { console.log('usage: agility-camp-case.ts <bot> <captainHelper> <guardHelper>'); process.exit(2); }
const s = await openBot(bot);
const captain = new CaptainHelper(cap);
const guards = new MercenaryKiller(guardName);
let ok = false, note = '';
try {
    await Promise.all([captain.start(), guards.start()]);
    const q = await openQuest({ session: s, burst: true, cap: 1500, eatAt: 4, lumbridgeOk: true });
    if (!await waitUntil(s, () => captain.holds() && guards.wounded(), { timeoutTicks: 400 })) throw Error(`not held: captain hp=${captain.hp} guards ${guards.state()} ${captain.lastError()?.message ?? ''} ${guards.lastError()?.message ?? ''}`);
    const t0 = s.tick();
    guards.startKills();
    const talks = await challengeCaptain(s, q, captain);
    const t1 = s.tick();
    for (let t = 0; t < 40 && (s.sdk.getState()?.player?.worldX ?? 0) < 3274; t++) {
        const gate = s.sdk.getState()?.nearbyLocs.find(l => l.id === 2673 && l.x === 3273 && l.z === 3029);
        if (gate && t % 8 === 0) await s.direct({ type: 'interactLoc', x: gate.x, z: gate.z, locId: gate.id, optionIndex: 1, reason: 'SDK' });
        await waitTicks(s, 1);
    }
    const t2 = s.tick();
    const lock = await freeSlave(s, q);
    ok = true;
    note = `keyTicks=${t1 - t0} talks=${talks} gateTicks=${t2 - t1} slaveTicks=${s.tick() - t2} lockTicks=${lock} ${guards.state()}`;
} catch (e) { note = e instanceof Error ? e.message : String(e); }
await Promise.all([captain.close(), guards.close()]);
await finish([s], ok, note);

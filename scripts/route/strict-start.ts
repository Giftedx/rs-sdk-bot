// The first segment of a strict solo route: a brand-new account (no save; the engine puts it on Tutorial Island,
// PlayerLoading.load) skips the tutorial and logs out where the skip lands, with what the skip gives. Its end save is
// the exact start state of every later segment (scripts/measure/route-chain.ts).
import { finish, openBot } from '../../packages/core/src/bot';
import { skipTutorialFast } from '../fast-skills-lib';

const TUTORIAL_CAP_TICKS = 200;

if (import.meta.main) {
    const [account] = process.argv.slice(2);
    if (!account) { console.log('RESULT fail usage: bun scripts/route/strict-start.ts <account>'); process.exit(2); }
    const s = await openBot(account);
    try {
        const t0 = s.tick();
        await skipTutorialFast(s, t0 + TUTORIAL_CAP_TICKS);
        const p = s.sdk.getState()!.player!;
        const pack = (s.sdk.getInventory() ?? []).map(i => `${i.id}x${i.count}`).join(',');
        await finish([s], true, `strict-start ticks=${s.tick() - t0} at=${p.worldX},${p.worldZ},${p.level} pack=${pack}`);
    } catch (e) { await finish([s], false, `strict-start ${String(e)}`); }
}

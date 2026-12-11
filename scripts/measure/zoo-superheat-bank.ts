// Bench worker: strict banked zoo iron for the Ironman smith-magic row. Each trip mines a pack of iron at the six
// Ardougne zoo rocks with the knife reset (runMiningSession at-site, MINING_DROP=0), Superheats the ore into iron bars
// (runWalkWeaveSuperheat: `site` casts at the rocks before the walk, `weave` casts on the walk), deposits the bars at the
// Ardougne south bank and walks back. It reports the ticks, ores, bars and XP so a planner row can price an iron bar.
// `ore` casts nothing: it walks the ore to the bank, for a furnace loop that needs no nature runes.
// Start at the zoo rocks with a pickaxe (worn or in the pack), a knife, one log, nature runes and a staff of fire worn.
// Usage: bun scripts/measure/zoo-superheat-bank.ts <bot> [trips=2] [site|weave|ore] [CAP=<total ticks>]
import { finish, openBot } from '../../packages/core/src/bot';
import { waitTicks } from '../../packages/core/src/ticks';
import { sessionWalker, walkPath } from '../../packages/core/src/walk';
import { depositItemsBatchFast, ensureFreshBankOpen } from '../../packages/workers/src/bank-artisan/burst';
import { runWalkWeaveSuperheat } from '../../packages/workers/src/bank-artisan/magic';
import { runMiningSession } from '../../packages/workers/src/gather/mining';
import { MINING_SITES } from '../../packages/workers/src/gather/mining-rotation';
import { normalizeGatherConfig } from '../../packages/workers/src/gather/types';
import { countById } from '../../packages/core/src/inventory-count';

const [bot, tripsArg, modeArg] = process.argv.slice(2);
const TRIPS = Number(tripsArg ?? 2);
const MODE = modeArg ?? 'weave';
const CAP = Number(process.env.CAP ?? 3000);
if (!bot || !Number.isSafeInteger(TRIPS) || TRIPS < 1 || (MODE !== 'site' && MODE !== 'weave' && MODE !== 'ore') || !Number.isSafeInteger(CAP) || CAP < 1) {
    console.log('RESULT fail usage: bun scripts/measure/zoo-superheat-bank.ts <bot> [trips=2] [site|weave|ore] [CAP=<total ticks>]');
    process.exit(2);
}

const IRON_ORE = 440, IRON_BAR = 2351, KNIFE = 946, LOGS = 1511, NATURE = 561;
const KEEP = new Set([KNIFE, LOGS, NATURE, 1265, 1267, 1269, 1271, 1273, 1275]);
const SITE = MINING_SITES.find(t => t.key === 'ardougne-zoo-iron')!;
const ROCKS = { x: 2603, z: 3234, level: 0 };

let stopped = '';
const s = await openBot(bot, { onStop: async (_session, detail) => { stopped = String(detail); } }).catch(e => finish([], false, `login: ${String(e)}`));
try {
    const xp = (k: string) => s.sdk.getSkillXp(k) ?? 0;
    const held = (id: number) => countById((s.sdk.getInventory() ?? []), id);
    const xp0 = { mining: xp('Mining'), smithing: xp('Smithing'), magic: xp('Magic') };
    const nature0 = held(NATURE);
    const start = s.tick();
    const left = () => CAP - (s.tick() - start);
    const halt = () => !!stopped || left() < 1;
    let ores = 0, bars = 0, failure = '';
    const trips: { mine: number; cast: number; bank: number; back: number; ores: number; overlap: number }[] = [];
    for (let trip = 1; trip <= TRIPS && !failure; trip++) {
        const t0 = s.tick();
        // One slot stays free for a gem (1 in 256 a roll), so the pack never fills before the last ore.
        const room = 28 - (s.sdk.getInventory() ?? []).length - 1;
        if (room < 1) { failure = 'no pack room'; break; }
        const mined = await runMiningSession(s, normalizeGatherConfig({
            skill: 'mining', method: 'at-site', args: ['iron_rock_table', String(room), String(Math.max(1, left()))],
            env: { MINING_ROTATE: '1', MINING_DROP: '0', MINING_SITE: SITE.key, MINING_KNIFE: '1', IDLE_TICKS: '300' },
        }), halt);
        const got = held(IRON_ORE);
        if (!mined.ok || got < room) { failure = `mining trip ${trip}: ${mined.detail}`; break; }
        const t1 = s.tick();
        let overlap = 0;
        if (MODE === 'ore') {
            const walk = await walkPath(await sessionWalker(s), [{ ...SITE.bank, tol: 2 }], { maxTicks: Math.max(1, left()), stop: halt });
            if (!walk.ok) { failure = `walk to bank trip ${trip}: ${walk.detail}`; break; }
        } else {
            const cast = await runWalkWeaveSuperheat(s, {
                mode: MODE === 'site' ? 'stationary' : 'weave', destination: SITE.bank, tolerance: 2, count: got, cap: Math.max(1, left()), stop: halt,
            });
            if (!cast.ok) { failure = `superheat trip ${trip}: ${cast.stop} casts=${cast.casts}`; break; }
            overlap = cast.weaveTicksOverlapped;
            // superheat.rs2 ends in p_delay(1): a booth click inside the delay is lost and openBank then waits 10 s.
            await waitTicks(s, 3);
        }
        const t2 = s.tick();
        const ui = s.sdk.getState();
        if (ui?.dialog?.isOpen || ui?.interface?.isOpen) {
            console.log(`BANK_UI dialog=${!!ui?.dialog?.isOpen} interface=${!!ui?.interface?.isOpen}`);
            await s.bot.dismissBlockingUI();
        }
        let open = await ensureFreshBankOpen(s, { waitObservation: true, timeoutTicks: 15, stop: halt });
        if (!open.ok) {
            const p = s.sdk.getState()?.player;
            console.log(`BANK_RETRY at=${p?.worldX},${p?.worldZ} ${open.message ?? ''}`);
            await s.bot.dismissBlockingUI();
            open = await ensureFreshBankOpen(s, { waitObservation: true, timeoutTicks: 15, stop: halt });
        }
        if (!open.ok) { failure = `bank trip ${trip}: ${open.message ?? 'not open'}`; break; }
        const out = [...new Set((s.sdk.getInventory() ?? []).filter(i => !KEEP.has(i.id)).map(i => i.id))];
        const barsHeld = held(IRON_BAR);
        const dep = await depositItemsBatchFast(s, out.map(id => ({ id })), { stop: halt });
        if (!dep.ok || held(IRON_BAR) > 0 || held(IRON_ORE) > 0) { failure = `deposit trip ${trip}`; break; }
        bars += barsHeld;
        ores += got;
        const t3 = s.tick();
        const back = await walkPath(await sessionWalker(s), [{ ...ROCKS, tol: 1 }], { maxTicks: Math.max(1, left()), stop: halt });
        if (!back.ok) { failure = `walk back trip ${trip}: ${back.detail}`; break; }
        const t4 = s.tick();
        trips.push({ mine: t1 - t0, cast: t2 - t1, bank: t3 - t2, back: t4 - t3, ores: got, overlap });
        console.log(`TRIP ${trip} ${JSON.stringify(trips.at(-1))}`);
    }
    const ticks = s.tick() - start;
    const receipt = {
        mode: MODE, trips: trips.length, ores, bars, ticks, ticksPerOre: Number((ticks / Math.max(1, ores)).toFixed(3)),
        miningXp: xp('Mining') - xp0.mining, smithingXp: xp('Smithing') - xp0.smithing, magicXp: xp('Magic') - xp0.magic,
        natureUsed: nature0 - held(NATURE), legs: trips,
    };
    const ok = !failure && trips.length === TRIPS && (MODE === 'ore' ? bars === 0 && ores > 0 : bars === ores);
    await finish([s], ok, `${ok ? '' : failure + ' '}zoo-superheat ${JSON.stringify(receipt)}`);
} catch (e) { await finish([s], false, String(e)); }

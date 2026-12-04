// Bench worker: the strict detour that makes an adamant axe for wc-3t-draynor, from the Draynor bank and back to the
// Draynor willows. It walks to the Lumbridge Swamp east mine, mines one adamantite ore (3242,3165 or 3243,3164) and six
// coal (the rocks 2-9 tiles west) with the knife reset, Superheats them into an adamantite bar on the walk to Thurgo's
// anvil at 2999,3144 (superheat:adamantite, staff of fire worn), smiths the adamant axe and walks to the willows. The map
// files hold no other adamantite and coal near Draynor and no nearer anvil. A Lumbridge Teleport start is slower: the
// walk from the castle to the mine goes round the swamp's west side (4t cast + 108t walk, against 86t from the bank).
// Start at the Draynor bank with a pickaxe, a hammer, nature runes, a knife and a normal log, a staff of fire worn,
// Mining 70, Smithing 71.
// Usage: bun scripts/measure/adamant-axe-make.ts <bot> [KNIFE=0] (env CAP=<total ticks>)
import { finish, openBot } from '../../packages/core/src/bot';
import { waitUntil } from '../../packages/core/src/ticks';
import { sessionWalker, walkPath } from '../../packages/core/src/walk';
import { runWalkWeaveSuperheat } from '../../packages/workers/src/bank-artisan/magic';
import { runMiningSession } from '../../packages/workers/src/gather/mining';
import { normalizeGatherConfig } from '../../packages/workers/src/gather/types';
import { smithRecipe } from '../../packages/workers/src/bank-artisan/recipes';
import { pickNearestAnvilLoc, smithBatchClickOption } from '../../packages/workers/src/bank-artisan/smithing';

const [bot] = process.argv.slice(2);
const CAP = Number(process.env.CAP ?? 3000);
if (!bot || !Number.isSafeInteger(CAP) || CAP < 1) {
    console.log('RESULT fail usage: bun scripts/measure/adamant-axe-make.ts <bot> [CAP=<total ticks>]');
    process.exit(2);
}

const ADAMANTITE_ORE = 449, COAL = 453, ADAMANT_BAR = 2361, ADAMANT_AXE = 1357;
const KNIFE_RESET = !process.argv.slice(3).includes('KNIFE=0');
const MINE_AT = { x: 3240, z: 3164 };
const ANVIL_AT = { x: 3000, z: 3144 };
const WILLOWS = { x: 3087, z: 3236 };

let stopped = '';
const s = await openBot(bot, { onStop: async (_session, detail) => { stopped = String(detail); } }).catch(e => finish([], false, `login: ${String(e)}`));
try {
    const held = (id: number) => (s.sdk.getInventory() ?? []).filter(i => i.id === id).reduce((n, i) => n + i.count, 0);
    const pos = () => s.sdk.getState()!.player!;
    const start = s.tick();
    const left = () => CAP - (s.tick() - start);
    const halt = () => !!stopped || left() <= 0;
    const legs: Record<string, number> = {};
    let mark = s.tick();
    const leg = (name: string) => { legs[name] = s.tick() - mark; mark = s.tick(); console.log(`LEG ${name} ${legs[name]} at=${pos().worldX},${pos().worldZ}`); };
    const walkTo = async (to: { x: number; z: number }, tol: number, label: string) => {
        const t0 = s.tick();
        let prev = pos(), prevTick = t0;
        const slow: string[] = [];
        const off = s.onTick(() => {
            const p = pos(), t = s.tick();
            if (t === prevTick) return;
            const d = Math.max(Math.abs(p.worldX - prev.worldX), Math.abs(p.worldZ - prev.worldZ));
            if (process.env.WALK_LOG === '1') {
                // The client's route history (newest first): two new entries in a tick are two server steps.
                const c = (s as unknown as { client?: { mapBuildBaseX?: number; mapBuildBaseZ?: number; localPlayer?: { routeX: ArrayLike<number>; routeZ: ArrayLike<number> } } }).client;
                const lp = c?.localPlayer;
                const r = lp ? [0, 1, 2].map(i => `${(c!.mapBuildBaseX ?? 0) + lp.routeX[i]!},${(c!.mapBuildBaseZ ?? 0) + lp.routeZ[i]!}`).join(' ') : '-';
                console.log(`WTICK ${label} ${t - t0} srv=${t} @${p.worldX},${p.worldZ} d=${d} route=${r}`);
            }
            if (d < 2) slow.push(`${t - t0}:${d}@${p.worldX},${p.worldZ}`);
            prev = p; prevTick = t;
        });
        const log = process.env.WALK_LOG === '1' ? (m: string) => console.log(`WLOG ${label} ${s.tick() - t0} srv=${s.tick()} @${pos().worldX},${pos().worldZ} ${m}`) : undefined;
        const w = await walkPath(await sessionWalker(s), [{ x: to.x, z: to.z, tol }], { maxTicks: Math.max(1, left()), stop: halt, ...(log ? { log } : {}) }).finally(off);
        console.log(`WALK ${label} ticks=${s.tick() - t0} clicks=${w.clicks} repaths=${w.repaths} doors=${w.doors} slow=${slow.join(' ')}`);
        if (!w.ok) throw Error(`${label}: ${w.detail}`);
    };
    // Mines `want` ore with the shared at-site miner: rocks within 8 tiles from the map files, the 3-tick knife reset
    // (cut_logs.rs2 sets %action_delay 2 ticks on, so the adamant pickaxe rolls every 3 ticks, not 4) and the next rock
    // armed before the ore lands. The knife and the normal log come from smith-magic-varrock's zoo kit.
    const mine = async (profile: string, ore: number, want: number) => {
        const r = await runMiningSession(s, normalizeGatherConfig({
            skill: 'mining', method: 'at-site', args: [profile, String(want), String(Math.max(1, left()))],
            env: { MINING_ROTATE: '1', MINING_DROP: '0', MINING_KNIFE: KNIFE_RESET ? '1' : '0', IDLE_TICKS: '600' },
        }), halt);
        console.log(`MINE ${profile} ${r.detail}`);
        if (!r.ok || held(ore) < want) throw Error(`${profile}: ${held(ore)} of ${want}: ${r.detail}`);
    };

    await walkTo(MINE_AT, 2, 'walk to the swamp mine');
    leg('walkToMine');
    await mine('adamantite_rock_table', ADAMANTITE_ORE, 1);
    leg('mineAdamantite');
    await mine('coal_rock_table', COAL, 6);
    leg('mineCoal');
    // The cast is woven into the walk to the anvil: walk clicks and the Superheat go on separate ticks.
    const cast = await runWalkWeaveSuperheat(s, {
        mode: 'weave', destination: { ...ANVIL_AT, level: 0 }, tolerance: 3, count: 1,
        cap: Math.max(1, left()), stop: halt, recipeName: 'superheat:adamantite', members: true,
    } as Parameters<typeof runWalkWeaveSuperheat>[1]);
    if (!cast.ok || held(ADAMANT_BAR) < 1) throw Error(`superheat: ${cast.stop} bars=${held(ADAMANT_BAR)}`);
    console.log(`WEAVE ${JSON.stringify(cast)}`);
    // The weave walk has no door step: it ends outside Thurgo's hut, and the walker opens the door.
    await walkTo(ANVIL_AT, 3, 'walk into the hut');
    leg('walkToAnvil');
    const r = smithRecipe(ADAMANT_AXE);
    const anvil = pickNearestAnvilLoc(s.sdk.getState()?.nearbyLocs, s.sdk.getState()?.player);
    const bar = (s.sdk.getInventory() ?? []).find(i => i.id === ADAMANT_BAR);
    if (!anvil || !bar) throw Error(`anvil ${!!anvil} bar ${!!bar}`);
    await s.sdk.sendUseItemOnLoc(bar.slot, anvil.x, anvil.z, anvil.id);
    const ifaceOpen = () => !!s.sdk.getState()?.interface?.isOpen;
    if (!await waitUntil(s, () => halt() || ifaceOpen(), { timeoutTicks: 20 }) || !ifaceOpen()) throw Error('anvil interface unopened');
    const click = smithBatchClickOption(1, 1, true);
    await s.sdk.sendClickComponentWithOption(r.component, click.option, r.slot);
    if (!await waitUntil(s, () => halt() || held(ADAMANT_AXE) > 0, { timeoutTicks: 20 }) || held(ADAMANT_AXE) < 1) throw Error('axe unobserved');
    leg('smith');
    await walkTo(WILLOWS, 3, 'walk to the willows');
    leg('walkToWillows');
    const ticks = s.tick() - start;
    const receipt = { ticks, axe: held(ADAMANT_AXE), legs };
    await finish([s], true, `adamant-axe ${JSON.stringify(receipt)}`);
} catch (e) { await finish([s], false, `${String(e)}${stopped ? ` stopped=${stopped}` : ''}`); }

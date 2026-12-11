// Bench worker: the strict detour that makes an adamant axe for wc-3t-draynor, from the Draynor bank and back to the
// Draynor willows. It mines one adamantite ore and six coal with the knife reset, makes an adamantite bar, smiths the
// adamant axe at an anvil and walks to the willows. ROUTE picks the mine, the bar method and the anvil (ROUTES below).
// Map files (vendor/rs-sdk/server/content/maps): the only adamantite rocks on the surface near Draynor are at the
// Lumbridge Swamp east mine (3242,3165 and 3243,3164, coal 2-9 tiles west) and the Al Kharid mine (3298,3317). The
// Dwarven Mine has 3 adamantite rocks (3035,9764, 3042,9772, 3042,9774) and 5 coal within 8 tiles of 3038,9764, north
// of the Mining Guild door (3046,9756), so no Mining 60 gate. The usable furnaces are Lumbridge (3226,3255), Falador
// (2975,3368) and Al Kharid (3272,3185); the anvils are Thurgo's hut (2999,3144), Varrock west (3188,3421-3426),
// Varrock east and Doric's (2950,3451, needs Doric's Quest: smithing.rs2 doric_anvil, varp 31 doricquest = 100).
// smelting.rs2 [oplocu,_smithing_furnace]: an ore used on a furnace smelts one bar (smelt_ore_single), no interface.
// Start at the Draynor bank with a pickaxe, a hammer, a knife and a normal log (superheat: also nature runes and a
// staff of fire worn), Mining 70, Smithing 71.
// Usage: bun scripts/measure/adamant-axe-make.ts <bot> [ROUTE=<name>] [KNIFE=0] (env CAP=<total ticks>)
import { finish, openBot } from '../../packages/core/src/bot';
import { waitUntil } from '../../packages/core/src/ticks';
import { sessionWalker, walkPath } from '../../packages/core/src/walk';
import { runWalkWeaveSuperheat } from '../../packages/workers/src/bank-artisan/magic';
import { runMiningSession } from '../../packages/workers/src/gather/mining';
import { normalizeGatherConfig } from '../../packages/workers/src/gather/types';
import { smithRecipe } from '../../packages/workers/src/bank-artisan/recipes';
import { pickNearestAnvilLoc, smithBatchClickOption } from '../../packages/workers/src/bank-artisan/smithing';
import { walkTarget } from '../../packages/workers/src/logistics/walk';
import { countById } from '../../packages/core/src/inventory-count';

export type AxeTile = { x: number; z: number; tol: number };
// mine: the stand tile for the at-site miner (rocks within 8 tiles). furnace: the stand tile next to the furnace, or
// 'superheat' (cast woven into the walk to the anvil). anvil: a tile next to the anvil.
export type AxeRoute = { mine: AxeTile; furnace: AxeTile | 'superheat'; anvil: AxeTile };
const SWAMP_MINE: AxeTile = { x: 3240, z: 3164, tol: 2 };
const DWARF_MINE: AxeTile = { x: 3038, z: 9764, tol: 1 };
const LUMBRIDGE_FURNACE: AxeTile = { x: 3226, z: 3253, tol: 1 };
const FALADOR_FURNACE: AxeTile = { x: 2974, z: 3370, tol: 2 };
const THURGO_ANVIL: AxeTile = { x: 3000, z: 3144, tol: 3 };
const VARROCK_WEST_ANVIL: AxeTile = { x: 3187, z: 3426, tol: 1 };
const DORIC_ANVIL: AxeTile = { x: 2950, z: 3453, tol: 1 };
export const ROUTES: Readonly<Record<string, AxeRoute>> = {
    superheat: { mine: SWAMP_MINE, furnace: 'superheat', anvil: THURGO_ANVIL },
    'swamp-lumbridge-thurgo': { mine: SWAMP_MINE, furnace: LUMBRIDGE_FURNACE, anvil: THURGO_ANVIL },
    'swamp-lumbridge-varrock': { mine: SWAMP_MINE, furnace: LUMBRIDGE_FURNACE, anvil: VARROCK_WEST_ANVIL },
    'dwarf-falador-doric': { mine: DWARF_MINE, furnace: FALADOR_FURNACE, anvil: DORIC_ANVIL },
    'dwarf-falador-thurgo': { mine: DWARF_MINE, furnace: FALADOR_FURNACE, anvil: THURGO_ANVIL },
};
export const WILLOWS: AxeTile = { x: 3087, z: 3236, tol: 3 };

// The script arguments after the bot name: ROUTE=<name> (default superheat) and KNIFE=0.
export function parseAxeArgs(args: readonly string[]): { route: string; knife: boolean } {
    const route = args.find(a => a.startsWith('ROUTE='))?.slice(6) ?? 'superheat';
    if (!ROUTES[route]) throw Error(`unknown ROUTE ${route}: ${Object.keys(ROUTES).join(', ')}`);
    return { route, knife: !args.includes('KNIFE=0') };
}

// A walk that changes plane or goes underground (z >= 6400) needs the planned walker (stairs); the rest walk the path.
export const needsPlannedWalk = (from: { x: number; z: number }, to: { x: number; z: number }) => (from.z >= 6400) !== (to.z >= 6400);

const ADAMANTITE_ORE = 449, COAL = 453, ADAMANT_BAR = 2361, ADAMANT_AXE = 1357;

async function main() {
    const [bot, ...rest] = process.argv.slice(2);
    const CAP = Number(process.env.CAP ?? 3000);
    let parsed: ReturnType<typeof parseAxeArgs>;
    try { parsed = parseAxeArgs(rest); } catch (e) { console.log(`RESULT fail ${String(e)}`); process.exit(2); }
    if (!bot || !Number.isSafeInteger(CAP) || CAP < 1) {
        console.log('RESULT fail usage: bun scripts/measure/adamant-axe-make.ts <bot> [ROUTE=<name>] [KNIFE=0] (env CAP=<total ticks>)');
        process.exit(2);
    }
    const { route: routeName, knife } = parsed;
    const route = ROUTES[routeName]!;

    let stopped = '';
    const s = await openBot(bot, { onStop: async (_session, detail) => { stopped = String(detail); } }).catch(e => finish([], false, `login: ${String(e)}`));
    try {
        const held = (id: number) => countById((s.sdk.getInventory() ?? []), id);
        const pos = () => s.sdk.getState()!.player!;
        const start = s.tick();
        const left = () => CAP - (s.tick() - start);
        const halt = () => !!stopped || left() <= 0;
        const legs: Record<string, number> = {};
        let mark = s.tick();
        const leg = (name: string) => { legs[name] = s.tick() - mark; mark = s.tick(); console.log(`LEG ${name} ${legs[name]} at=${pos().worldX},${pos().worldZ}`); };
        const walkTo = async (to: AxeTile, label: string) => {
            const p = pos();
            if (needsPlannedWalk({ x: p.worldX, z: p.worldZ }, to)) {
                const r = await walkTarget(s as never, { x: to.x, z: to.z, level: 0 }, false);
                if (!r.ok) throw Error(`${label}: ${JSON.stringify(r).slice(0, 300)}`);
                return;
            }
            const w = await walkPath(await sessionWalker(s), [{ x: to.x, z: to.z, tol: to.tol }], { maxTicks: Math.max(1, left()), stop: halt });
            if (!w.ok) throw Error(`${label}: ${w.detail}`);
        };
        // Mines `want` ore with the shared at-site miner: rocks within 8 tiles from the map files, the 3-tick knife reset
        // (cut_logs.rs2 sets %action_delay 2 ticks on, so the pickaxe rolls every 3 ticks) and the next rock armed before
        // the ore lands.
        const mine = async (profile: string, ore: number, want: number) => {
            const r = await runMiningSession(s, normalizeGatherConfig({
                skill: 'mining', method: 'at-site', args: [profile, String(want), String(Math.max(1, left()))],
                env: { MINING_ROTATE: '1', MINING_DROP: '0', MINING_KNIFE: knife ? '1' : '0', IDLE_TICKS: '600' },
            }), halt);
            console.log(`MINE ${profile} ${r.detail}`);
            if (!r.ok || held(ore) < want) throw Error(`${profile}: ${held(ore)} of ${want}: ${r.detail}`);
        };
        const nearestLoc = (re: RegExp) => (s.sdk.getState()?.nearbyLocs ?? [])
            .filter(l => re.test(l.name) && l.reachable !== false)
            .sort((a, b) => a.distance - b.distance)[0];

        console.log(`ROUTE ${routeName} ${JSON.stringify(route)}`);
        await walkTo(route.mine, 'walk to the mine');
        leg('walkToMine');
        await mine('adamantite_rock_table', ADAMANTITE_ORE, 1);
        leg('mineAdamantite');
        await mine('coal_rock_table', COAL, 6);
        leg('mineCoal');
        if (route.furnace === 'superheat') {
            // The cast is woven into the walk to the anvil: walk clicks and the Superheat go on separate ticks.
            const cast = await runWalkWeaveSuperheat(s, {
                mode: 'weave', destination: { x: route.anvil.x, z: route.anvil.z, level: 0 }, tolerance: 3, count: 1,
                cap: Math.max(1, left()), stop: halt, recipeName: 'superheat:adamantite', members: true,
            } as Parameters<typeof runWalkWeaveSuperheat>[1]);
            if (!cast.ok || held(ADAMANT_BAR) < 1) throw Error(`superheat: ${cast.stop} bars=${held(ADAMANT_BAR)}`);
            console.log(`WEAVE ${JSON.stringify(cast)}`);
        } else {
            await walkTo(route.furnace, 'walk to the furnace');
            leg('walkToFurnace');
            // smelting.rs2 use_furnace: the ore used on the furnace smelts one bar with the 6 coal (smelt_ore_single).
            const furnace = nearestLoc(/^furnace$/i);
            const ore = (s.sdk.getInventory() ?? []).find(i => i.id === ADAMANTITE_ORE);
            if (!furnace || !ore) throw Error(`furnace ${!!furnace} ore ${!!ore}`);
            await s.sdk.sendUseItemOnLoc(ore.slot, furnace.x, furnace.z, furnace.id);
            if (!await waitUntil(s, () => halt() || held(ADAMANT_BAR) > 0, { timeoutTicks: 25 }) || held(ADAMANT_BAR) < 1) throw Error('bar unobserved');
            leg('smelt');
        }
        // The weave walk has no door step: it ends outside Thurgo's hut, and the walker opens the door.
        await walkTo(route.anvil, 'walk to the anvil');
        leg('walkToAnvil');
        const r = smithRecipe(ADAMANT_AXE);
        const anvil = pickNearestAnvilLoc(s.sdk.getState()?.nearbyLocs, s.sdk.getState()?.player);
        const bar = (s.sdk.getInventory() ?? []).find(i => i.id === ADAMANT_BAR);
        if (!anvil || !bar) throw Error(`anvil ${!!anvil} bar ${!!bar}`);
        await s.sdk.sendUseItemOnLoc(bar.slot, anvil.x, anvil.z, anvil.id!);
        const ifaceOpen = () => !!s.sdk.getState()?.interface?.isOpen;
        if (!await waitUntil(s, () => halt() || ifaceOpen(), { timeoutTicks: 20 }) || !ifaceOpen()) throw Error('anvil interface unopened');
        const click = smithBatchClickOption(1, 1, true);
        await s.sdk.sendClickComponentWithOption(r.component, click.option, r.slot);
        if (!await waitUntil(s, () => halt() || held(ADAMANT_AXE) > 0, { timeoutTicks: 20 }) || held(ADAMANT_AXE) < 1) throw Error('axe unobserved');
        leg('smith');
        await walkTo(WILLOWS, 'walk to the willows');
        leg('walkToWillows');
        const ticks = s.tick() - start;
        const receipt = { ticks, axe: held(ADAMANT_AXE), route: routeName, legs };
        await finish([s], true, `adamant-axe ${JSON.stringify(receipt)}`);
    } catch (e) { await finish([s], false, `${String(e)}${stopped ? ` stopped=${stopped}` : ''}`); }
}

if (import.meta.main) await main();

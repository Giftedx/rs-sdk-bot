// Bench worker: the strict rune axe (rune-axe row) in one trip from the Falador west bank and back. The Heroes' Guild
// basement holds both ores: 8 coal at the rocks round 2936,9894 (11 coal rocks lie 6-20 tiles from the runite, the
// nearest 8 within 8 tiles of that stand) and one runite ore at 2937,9882 (stand 2937,9883; the rock at 2941,9884
// answers "I can't reach that!" from the west side, so it is the second choice). The ore smelts at the Falador
// furnace (2975,3368) with one use, no menu (smelting.rs2 use_furnace: an ore goes to smelt_ore_single), and the bar
// becomes the axe at Doric's anvil (2950,3451; smithing.rs2 lets it smith after Doric's Quest). Start at the Falador
// west bank with a rune pickaxe and a hammer, Heroes' Quest and Doric's Quest done, Mining 85, Smithing 86.
// Usage: bun scripts/measure/rune-axe-make.ts <bot> (env CAP=<total ticks>)
import { accountOf, finish, getWorld, openBot } from '../../packages/core/src/bot';
import { waitTicks, waitUntil } from '../../packages/core/src/ticks';
import { goTo } from '../../packages/core/src/walk';
import { smithRecipe } from '../../packages/workers/src/bank-artisan/recipes';
import { smithBatchClickOption } from '../../packages/workers/src/bank-artisan/smithing';
import { HEROES_RUNITE_ROCKS, mineRock, runMiningSession, selectAvailableRuniteRock } from '../../packages/workers/src/gather/mining';
import { normalizeGatherConfig } from '../../packages/workers/src/gather/types';

const [bot] = process.argv.slice(2);
const CAP = Number(process.env.CAP ?? 3000);
if (!bot || !Number.isSafeInteger(CAP) || CAP < 1) {
    console.log('RESULT fail usage: bun scripts/measure/rune-axe-make.ts <bot> (env CAP=<total ticks>)');
    process.exit(2);
}

const RUNITE_ORE = 451, COAL = 453, RUNE_BAR = 2363, RUNE_AXE = 1359;
const COAL_STAND = { x: 2936, z: 9894, level: 0 }, RUNITE_STAND = { x: 2937, z: 9883, level: 0 };
const FURNACE = { x: 2975, z: 3368, id: 2781 }, FURNACE_STAND = { x: 2974, z: 3369, level: 0 };
const DORIC_ANVIL = { x: 2950, z: 3451, id: 2782 }, ANVIL_STAND = { x: 2951, z: 3451, level: 0 };
const BANK = { x: 2946, z: 3368, level: 0 };

let stopped = '';
const s = await openBot(bot, { onStop: async (_session, detail) => { stopped = String(detail); } }).catch(e => finish([], false, `login: ${String(e)}`));
try {
    const held = (id: number) => (s.sdk.getInventory() ?? []).filter(i => i.id === id).reduce((n, i) => n + i.count, 0);
    const pos = () => s.sdk.getState()!.player!;
    const locs = () => s.sdk.getState()?.nearbyLocs ?? [];
    const start = s.tick();
    const left = () => CAP - (s.tick() - start);
    const halt = () => !!stopped || left() <= 0;
    const legs: Record<string, number> = {};
    let mark = s.tick();
    const leg = (name: string) => { legs[name] = s.tick() - mark; mark = s.tick(); console.log(`LEG ${name} ${legs[name]} at=${pos().worldX},${pos().worldZ},${pos().level}`); };
    const go = async (to: { x: number; z: number; level: number }, label: string) => {
        const r = await goTo(s, await getWorld(), to, accountOf(s));
        const p = pos();
        if (!r.ok && !(p.level === to.level && Math.max(Math.abs(p.worldX - to.x), Math.abs(p.worldZ - to.z)) <= 2)) throw Error(`${label}: ${r.detail}`);
    };
    // The shared at-site miner: the rocks within 8 tiles of the stand from the map files, one roll each 3 ticks with
    // the rune pickaxe (mining_rate 2).
    const mine = async (profile: string, ore: number, want: number) => {
        const r = await runMiningSession(s, normalizeGatherConfig({
            skill: 'mining', method: 'at-site', args: [profile, String(want), String(Math.max(1, left()))],
            env: { MINING_ROTATE: '1', MINING_DROP: '0', IDLE_TICKS: '600' },
        }), halt);
        console.log(`MINE ${profile} ${r.detail}`);
        if (!r.ok || held(ore) < want) throw Error(`${profile}: ${held(ore)} of ${want}: ${r.detail}`);
    };
    // One item used on one loc; the effect is the product in the pack.
    const useOn = async (item: number, loc: { x: number; z: number; id: number }, product: number, label: string) => {
        const slot = (s.sdk.getInventory() ?? []).find(i => i.id === item)?.slot;
        const target = locs().find(l => l.x === loc.x && l.z === loc.z && l.id === loc.id);
        if (slot === undefined || !target) throw Error(`${label}: item ${slot !== undefined} loc ${!!target}`);
        await s.sdk.sendUseItemOnLoc(slot, target.x, target.z, target.id);
        if (product < 0) return;
        if (!await waitUntil(s, () => halt() || held(product) > 0, { timeoutTicks: 20 }) || held(product) < 1) throw Error(`${label}: no product`);
    };

    await go(COAL_STAND, 'walk to the guild coal');
    leg('walkToCoal');
    await mine('coal_rock_table', COAL, 8);
    leg('mineCoal');
    await go(RUNITE_STAND, 'walk to the guild runite');
    // The runite as the heroes-runite ore worker mines it: a reachable full rock (selectAvailableRuniteRock), one click,
    // the server's own 3-tick loop with the rune pickaxe until the ore or the rock is gone.
    // A rock the server cannot reach from here ("I can't reach that!") is skipped for the other one.
    let unreachable: { x: number; z: number } | undefined;
    console.log(`RUNITE_AT ${pos().worldX},${pos().worldZ},${pos().level}`);
    while (held(RUNITE_ORE) < 1 && !halt()) {
        const rock = selectAvailableRuniteRock(locs(), HEROES_RUNITE_ROCKS, [], new Set(), unreachable);
        if (!rock) { await waitTicks(s, 1); continue; }
        const m = await mineRock(s, rock, halt, Math.max(1, left()), /^runite ore$/i);
        console.log(`RUNITE ${rock.x},${rock.z} ${m.reason} ticks=${m.ticks}`);
        if (/reach/i.test(m.reason)) { if (unreachable) throw Error(`runite: ${m.reason}`); unreachable = { x: rock.x, z: rock.z }; continue; }
        if (m.reason !== 'mined' && m.reason !== 'rock-gone' && m.reason !== 'timeout') throw Error(`runite: ${m.reason}`);
    }
    if (held(RUNITE_ORE) < 1) throw Error('runite: no ore');
    leg('mineRunite');
    await go(FURNACE_STAND, 'walk to the Falador furnace');
    leg('walkToFurnace');
    await useOn(RUNITE_ORE, FURNACE, RUNE_BAR, 'smelt');
    leg('smelt');
    await go(ANVIL_STAND, "walk to Doric's anvil");
    leg('walkToAnvil');
    await useOn(RUNE_BAR, DORIC_ANVIL, -1, 'anvil');
    if (!await waitUntil(s, () => halt() || !!s.sdk.getState()?.interface?.isOpen, { timeoutTicks: 20 }) || !s.sdk.getState()?.interface?.isOpen) throw Error('anvil interface unopened');
    const r = smithRecipe(RUNE_AXE), click = smithBatchClickOption(1, 1, true);
    await s.sdk.sendClickComponentWithOption(r.component, click.option, r.slot);
    if (!await waitUntil(s, () => halt() || held(RUNE_AXE) > 0, { timeoutTicks: 20 }) || held(RUNE_AXE) < 1) throw Error('axe unobserved');
    leg('smith');
    await go(BANK, 'walk to the Falador west bank');
    leg('walkToBank');
    const receipt = { ticks: s.tick() - start, axe: held(RUNE_AXE), legs };
    await finish([s], true, `rune-axe ${JSON.stringify(receipt)}`);
} catch (e) { await finish([s], false, `${String(e)}${stopped ? ` stopped=${stopped}` : ''}`); }

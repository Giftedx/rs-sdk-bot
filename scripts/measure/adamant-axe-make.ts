// Bench worker: the strict detour that makes an adamant axe for wc-3t-draynor, from the Draynor bank and back to the
// Draynor willows. It walks to the Lumbridge Swamp east mine, mines one adamantite ore (3242,3165 or 3243,3164) and six
// coal (the rocks 2-9 tiles west), Superheats them into an adamantite bar (superheat:adamantite, staff of fire worn), walks
// to the anvil at 2999,3144 (the nearest one to the willows), smiths the adamant axe and walks to the willows.
// Start at the Draynor bank with a pickaxe, a hammer and nature runes, a staff of fire worn, Mining 70, Smithing 71.
// Usage: bun scripts/measure/adamant-axe-make.ts <bot> [CAP=<total ticks>]
import { finish, openBot } from '../../packages/core/src/bot';
import { waitTicks, waitUntil } from '../../packages/core/src/ticks';
import { sessionWalker, walkPath } from '../../packages/core/src/walk';
import { runWalkWeaveSuperheat } from '../../packages/workers/src/bank-artisan/magic';
import { smithRecipe } from '../../packages/workers/src/bank-artisan/recipes';
import { pickNearestAnvilLoc, smithBatchClickOption } from '../../packages/workers/src/bank-artisan/smithing';

const [bot] = process.argv.slice(2);
const CAP = Number(process.env.CAP ?? 3000);
if (!bot || !Number.isSafeInteger(CAP) || CAP < 1) {
    console.log('RESULT fail usage: bun scripts/measure/adamant-axe-make.ts <bot> [CAP=<total ticks>]');
    process.exit(2);
}

const ADAMANTITE_ORE = 449, COAL = 453, ADAMANT_BAR = 2361, ADAMANT_AXE = 1357;
const ADAMANTITE_ROCKS = [{ x: 3242, z: 3165 }, { x: 3243, z: 3164 }];
const COAL_ROCKS = [{ x: 3240, z: 3166 }, { x: 3239, z: 3165 }, { x: 3238, z: 3165 }, { x: 3236, z: 3166 }, { x: 3235, z: 3165 }, { x: 3234, z: 3166 }, { x: 3233, z: 3167 }];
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
        const w = await walkPath(await sessionWalker(s), [{ x: to.x, z: to.z, tol }], { maxTicks: Math.max(1, left()), stop: halt });
        if (!w.ok) throw Error(`${label}: ${w.detail}`);
    };
    // Mines `want` of `ore` from the rocks at `tiles`: one click on a rock with ore, then wait for the ore or for the rock
    // to change (depleted); another rock or the same one after its respawn. A depleted rock keeps its Mine option under a
    // new loc id, so a rock counts as full only with a loc id seen on these tiles when the walk arrived.
    const fullIds = new Map<string, Set<number>>();
    const mine = async (ore: number, want: number, tiles: { x: number; z: number }[], label: string) => {
        const ids = fullIds.get(label) ?? new Set((s.sdk.getState()?.nearbyLocs ?? []).filter(l => tiles.some(t => t.x === l.x && t.z === l.z)).map(l => l.id));
        fullIds.set(label, ids);
        let idle = 0;
        while (held(ore) < want && !halt()) {
            const rock = (s.sdk.getState()?.nearbyLocs ?? [])
                .filter(l => tiles.some(t => t.x === l.x && t.z === l.z) && ids.has(l.id) && l.optionsWithIndex?.some(o => /^mine$/i.test(o.text)))
                .sort((a, b) => a.distance - b.distance)[0];
            if (!rock) { await waitTicks(s, 1); if (++idle > 600) throw Error(`${label}: no rock to mine`); continue; }
            idle = 0;
            const n0 = held(ore);
            const op = rock.optionsWithIndex!.find(o => /^mine$/i.test(o.text))!.opIndex;
            await s.direct({ type: 'interactLoc', x: rock.x, z: rock.z, locId: rock.id, optionIndex: op, reason: 'SDK' });
            await waitUntil(s, () => halt() || held(ore) > n0
                || !(s.sdk.getState()?.nearbyLocs ?? []).some(l => l.x === rock.x && l.z === rock.z && l.id === rock.id), { timeoutTicks: 120 });
        }
        if (held(ore) < want) throw Error(`${label}: ${held(ore)} of ${want}`);
    };

    await walkTo(MINE_AT, 2, 'walk to the swamp mine');
    leg('walkToMine');
    await mine(ADAMANTITE_ORE, 1, ADAMANTITE_ROCKS, 'adamantite');
    leg('mineAdamantite');
    await mine(COAL, 6, COAL_ROCKS, 'coal');
    leg('mineCoal');
    const p = pos();
    const cast = await runWalkWeaveSuperheat(s, {
        mode: 'stationary', destination: { x: p.worldX, z: p.worldZ, level: p.level }, tolerance: 2, count: 1,
        cap: Math.max(1, left()), stop: halt, recipeName: 'superheat:adamantite', members: true,
    } as Parameters<typeof runWalkWeaveSuperheat>[1]);
    if (!cast.ok || held(ADAMANT_BAR) < 1) throw Error(`superheat: ${cast.stop} bars=${held(ADAMANT_BAR)}`);
    await waitTicks(s, 1);
    leg('superheat');
    await walkTo(ANVIL_AT, 3, 'walk to the anvil');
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

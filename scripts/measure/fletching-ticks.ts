// Practice measurement: the tick of each Fletching action that the server accepts.
//   bun scripts/measure/fletching-ticks.ts [--seeds 7,8,9]       runs the cases and prints the tables (hosted: measure_script)
//   bun scripts/measure/fletching-ticks.ts <account> <helper> <7|4>   plays one case (the bench starts it)
// "7": seven stacks in one trade, first action on the tick on which the trade closes.
// "4": four stacks (the helper's 4 offers and its accept fill one tick), so the trade closes one tick sooner.
import { existsSync, mkdirSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { levelForXp, xpForLevel } from '../../packages/planner/src/curve';
import { openBot } from '../../packages/core/src/bot';
import { parsePracticeSave, saveMetaOf } from '../../packages/core/src/player-save';
import { FLETCHING_TIERS, OBJ_HEADLESS_ARROW, type FletchArrowTier } from '../fletching-specialist';
import { finish, skipTutorialFast, TRADE_CONFIRM_ACCEPT_ID, TRADE_MAIN_ACCEPT_ID, TRADE_SIDE_INV_ID, waitTicks } from '../gathering-specialist-lib';

const FLETCHING = 9, INVENTORY = 3214, OPHELDU = 200;
const tiers = (...names: string[]) => FLETCHING_TIERS.filter(t => names.includes(t.name));
// trade: the stacks of the trade (headless arrows first). The others lie on the floor of the tile where the tutorial skip lands.
const KINDS = {
    7: { tiers: FLETCHING_TIERS, trade: 7 },
    4: { tiers: tiers('bronze', 'mithril', 'rune'), trade: 4 },
    mix3: { tiers: FLETCHING_TIERS, trade: 4 },
    mix2: { tiers: tiers('bronze', 'steel', 'mithril', 'adamant', 'rune'), trade: 4 },
    mix1: { tiers: tiers('bronze', 'steel', 'adamant', 'rune'), trade: 4 },
    floor: { tiers: FLETCHING_TIERS, trade: 0 },
    probe: { tiers: FLETCHING_TIERS, trade: 4 },
} as const;
export type TightKind = keyof typeof KINDS;
export const TIGHT_KINDS = Object.keys(KINDS) as unknown as TightKind[];
const LANDING = { x: 3222, z: 3222 }, OPOBJ3 = 110;
/** All stacks in the order in which the account needs them. */
const stacks = (kind: TightKind) => [OBJ_HEADLESS_ARROW, ...KINDS[kind].tiers.map(t => t.tipId)];

/** The tip of each action from XP 0 to level 99. */
export function arrowOrder(kind: TightKind): FletchArrowTier[] {
    const out: FletchArrowTier[] = [], goal = xpForLevel(99);
    for (let xp = 0; xp < goal;) {
        const tier = KINDS[kind].tiers.filter(t => levelForXp(xp) >= t.reqLevel).at(-1)!;
        out.push(tier);
        xp += tier.xpPerAction;
    }
    return out;
}

export function tightSupplies(kind: TightKind): Record<number, number> {
    const order = arrowOrder(kind), counts: Record<number, number> = { [OBJ_HEADLESS_ARROW]: order.length * 15 };
    for (const t of order) counts[t.tipId] = (counts[t.tipId] ?? 0) + 15;
    return counts;
}

async function play(account: string, helperName: string, kind: TightKind): Promise<void> {
    let halted = false;
    const onStop = { onStop: async () => { halted = true; } }, stopped = () => halted;
    const helper = await openBot(helperName, onStop);
    const order = arrowOrder(kind), ids = stacks(kind).slice(0, KINDS[kind].trade), floor: number[] = stacks(kind).slice(KINDS[kind].trade);
    if (floor.length) {
        // A dropped item shows to other players after 100 ticks (Obj.REVEAL), so the account logs in after that.
        const go = (x: number, z: number) => helper.direct({ type: 'walkTo', x, z, running: false, reason: 'SDK' });
        await waitTicks(helper, 2);
        await go(LANDING.x, LANDING.z);
        await waitTicks(helper, 3);
        for (const id of floor) await helper.direct({ type: 'dropItem', slot: helper.sdk.getInventory().find(i => i.id === id)!.slot, reason: 'SDK' });
        await waitTicks(helper, 2);
        await go(LANDING.x + 1, LANDING.z);
        await waitTicks(helper, 103);
    }
    const main = await openBot(account, onStop);
    const click = (s: typeof main, componentId: number) => void s.direct({ type: 'clickComponent', componentId, reason: 'SDK' });
    const t0 = main.tick(), stop = () => stopped() || main.tick() - t0 > 200;
    const playerOf = (s: typeof main, name: string) => s.sdk.getState()?.nearbyPlayers.find(p => p.name.toLowerCase() === name.toLowerCase());
    const offers = helper.sdk.getInventory().filter(i => ids.includes(i.id)).map(i => ({ id: i.id, slot: i.slot }));

    // The helper: request, offers (5 inputs a tick), accept in the same tick as the last offer if an input is left, confirm.
    let asked = false, sent = 0, accepted = false, confirmed = false, done = false;
    const off = helper.onTick(() => {
        if (done) return;
        const trade = helper.sdk.getTradeState();
        if (!trade.isOpen) {
            const other = playerOf(helper, main.name);
            if (!asked && other) { asked = true; void helper.direct({ type: 'interactPlayer', playerIndex: other.index, optionIndex: 4, reason: 'SDK' }); }
            return;
        }
        if (trade.screen === 'confirm') {
            if (!confirmed) { confirmed = true; click(helper, TRADE_CONFIRM_ACCEPT_ID); }
            return;
        }
        let left = 5;
        for (; sent < offers.length && left; sent++, left--) void helper.direct({ type: 'clickComponentWithOption', componentId: TRADE_SIDE_INV_ID, optionIndex: 4, slot: offers[sent]!.slot, reason: 'SDK' });
        if (sent === offers.length && accepted) click(helper, TRADE_CONFIRM_ACCEPT_ID); // the main account goes first: its accept opens the next screen in this tick
        if (sent === offers.length && left && !accepted) { accepted = true; click(helper, TRADE_MAIN_ACCEPT_ID); }
    });

    let ok = false, detail = '';
    const client = main.client as { writeOpcode(op: number): void; out: { p2(v: number): void }; flush(): void };
    const take = (id: number) => void main.direct({ type: 'pickupItem', ...LANDING, itemId: id, reason: 'SDK' });
    const rawTake = (id: number) => { client.writeOpcode(OPOBJ3); for (const v of [LANDING.x, LANDING.z, id]) client.out.p2(v); client.flush(); };
    const held = (id: number) => main.sdk.getInventory().some(i => i.id === id);
    try {
        if (kind === 'probe') {
            // A pickup in the same tick as the last click of the tutorial skip: the client does not show Lumbridge yet.
            const direct = main.direct.bind(main);
            main.direct = (async (action: Parameters<typeof direct>[0], ...rest: []) => {
                const out = await direct(action, ...rest);
                if (action.type === 'clickComponent' && main.tick() - t0 < 4) rawTake(floor[0]!);
                return out;
            }) as typeof main.direct;
            await skipTutorialFast(main, stop);
            main.direct = direct;
            const seen = [`T2 pickup: item=${held(floor[0]!)}`];
            const other = playerOf(main, helper.name);
            if (!other) throw Error('the helper is not in view after the skip');
            take(floor[1]!);
            void main.direct({ type: 'interactPlayer', playerIndex: other.index, optionIndex: 4, reason: 'SDK' });
            await waitTicks(main, 1);
            seen.push(`T3 pickup then trade: item=${held(floor[1]!)} trade=${main.sdk.getTradeState().isOpen}`);
            click(main, TRADE_MAIN_ACCEPT_ID);
            click(main, TRADE_CONFIRM_ACCEPT_ID);
            rawTake(floor[2]!);
            await waitTicks(main, 1);
            seen.push(`T4 pickup in the open trade: item=${held(floor[2]!)} trade=${main.sdk.getTradeState().isOpen}`);
            await waitTicks(main, 2);
            seen.push(`T6: traded stacks=${ids.filter(held).length} of ${ids.length}`);
            console.log(`PROBE ${seen.join(' | ')}`);
            done = true;
            off();
            await finish([helper, main], true, 'probe');
            return;
        }
        await skipTutorialFast(main, stop);
        if (!KINDS[kind].trade) for (let n = 0; n < 2; n++) { take(floor.shift()!); await waitTicks(main, 1); }
        let helperFirst = false;
        if (ids.length) {
            // The items of the trade fill the first free slots in the order of the offers.
            const first = main.sdk.getInventory().reduce((n, i) => Math.max(n, i.slot + 1), 0);
            const slot = new Map(offers.map((o, i) => [o.id, first + i]));
            const ask = playerOf(main, helper.name);
            if (!ask) throw Error('the helper is not in view after the skip');
            void main.direct({ type: 'interactPlayer', playerIndex: ask.index, optionIndex: 4, reason: 'SDK' });
            while (!stop() && !main.sdk.getTradeState().isOpen) await waitTicks(main, 1);
            // The accept of the main account must come after the last offer: with more than 4 stacks that is one tick later.
            for (let wait = Math.ceil((offers.length + 1) / 5) - 1; wait > 0; wait--) await waitTicks(main, 1);
            click(main, TRADE_MAIN_ACCEPT_ID);
            click(main, TRADE_CONFIRM_ACCEPT_ID);
            await waitTicks(main, 1);
            // The server handles the players in a random order. When the main account goes first, its accept came before the last offer.
            helperFirst = main.sdk.getTradeState().screen === 'confirm';
            if (!helperFirst) { click(main, TRADE_MAIN_ACCEPT_ID); click(main, TRADE_CONFIRM_ACCEPT_ID); await waitTicks(main, 1); }
            // The helper's confirm closes the trade earlier in this tick, so the first five actions go out before the client shows the items.
            const use = (tip: number) => {
                client.writeOpcode(OPHELDU);
                for (const v of [OBJ_HEADLESS_ARROW, slot.get(OBJ_HEADLESS_ARROW)!, INVENTORY, tip, slot.get(tip)!, INVENTORY]) client.out.p2(v);
            };
            if (helperFirst) {
                for (const t of order.slice(0, floor.length ? 4 : 5)) use(t.tipId);
                client.flush();
                if (floor.length) take(floor.shift()!);
                await waitTicks(main, 1);
            }
        }
        const goal = xpForLevel(99);
        let base = 0, stalls = 0;
        while (!stop()) {
            const xp = main.sdk.getSkillXp('Fletching') ?? 0;
            if (xp >= goal) { ok = true; break; }
            let at = 0;
            for (let sum = 0; at < order.length && sum + order[at]!.xpPerAction <= xp + 1; at++) sum += order[at]!.xpPerAction;
            if (at === base && ++stalls > 3) throw Error(`no progress at action ${at} xp=${xp}`);
            base = at;
            const inv = main.sdk.getInventory(), slotOf = (id: number) => inv.find(i => i.id === id)?.slot;
            for (const t of order.slice(at, at + (floor.length ? 4 : 5))) {
                const from = slotOf(t.tipId), to = slotOf(OBJ_HEADLESS_ARROW);
                if (from !== undefined && to !== undefined) void main.direct({ type: 'useItemOnItem', sourceSlot: from, targetSlot: to, reason: 'SDK' });
            }
            if (floor.length) take(floor.shift()!); // last in the tick: a use of an item clears a pickup that waits
            await waitTicks(main, 1);
        }
        detail = `level=${main.sdk.getSkill('Fletching')?.baseLevel} xp=${main.sdk.getSkillXp('Fletching')} ticks=${main.tick() - t0} planned=${order.length} helperFirst=${helperFirst}`;
    } catch (error) {
        detail = String(error);
    } finally {
        done = true;
        off();
    }
    await finish([helper, main], ok, detail);
}

/** Lines of one .actions file as ticks since the login of the account that fletches (its first tick is 1). */
export function tickTable(text: string): { account: string; rows: string[]; first?: number; last?: number; accepted: number } {
    const all = [...text.matchAll(/^t=(\d+) (\S+) in (\S+) ok=(true|false)/gm)].map(m => ({ t: +m[1]!, who: m[2]!, what: m[3]!, ok: m[4] === 'true' }));
    const account = all.find(x => x.what === 'IdkSaveDesign')?.who ?? '', login = all.find(x => x.who === account)?.t ?? 0;
    const byTick = new Map<number, string[]>();
    for (const x of all) if (x.t >= login) byTick.set(x.t - login + 1, [...(byTick.get(x.t - login + 1) ?? []), `${x.who === account ? '' : 'helper:'}${x.what}${x.ok ? '' : '(refused)'}`]);
    const hits = all.filter(x => x.who === account && x.what === 'OpHeldU' && x.ok).map(x => x.t - login + 1);
    const rows = [...byTick].map(([t, list]) => `T${t} ${[...new Set(list)].map(k => `${list.filter(x => x === k).length}x${k}`).join(' ')}`);
    return { account, rows, first: hits[0], last: hits.at(-1), accepted: hits.length };
}

async function measure(): Promise<void> {
    const at = process.argv.indexOf('--seeds'), seeds = at > 0 ? process.argv[at + 1]!.split(',') : ['7', '8', '9'];
    const root = '.practice/hosted-rehearse/fletching-ticks';
    let bad = 0;
    for (const seed of seeds) {
        const dir = join(root, `seed-${seed}`);
        mkdirSync(dir, { recursive: true });
        const stamps = new Map<string, number>();
        await Promise.all(['skiller:fletching:specialist', ...TIGHT_KINDS.map(k => `extra:fletching-tight-${k}`)].map(async (key, slot) => {
            const save = join(dir, `${slot}.sav`);
            const run = Bun.spawn(['bun', 'scripts/measure/aio-practice-bench.ts', `^${key}$`, '--seed', seed, '--parallel', '1', '--no-keep', '--force'],
                { env: { ...process.env, BENCH_TRACE: dir, BENCH_OUT: join(dir, `${slot}.json`), BENCH_OUTPUT_DIR: join(dir, 'output'), BENCH_SLOT_BASE: String(slot * 8), BENCH_END_SAVE: save }, stdout: 'pipe', stderr: 'pipe', windowsHide: true });
            const [out, err, code] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text(), run.exited]);
            for (const line of out.split('\n')) if (/^(AIO_BENCH_RESULT|AIO_BENCH_FAIL|PROBE)/.test(line)) console.log(`seed=${seed} ${line.slice(0, 400)}`);
            if (code) { bad++; console.log(`seed=${seed} ${key} exit=${code}\n${out.slice(-1200)}\n${err.slice(-1200)}`); }
            // A practice preset save starts at playtime 1000 (bench-exec.ts PRESET_PLAYTIME).
            if (existsSync(save)) stamps.set(key.replaceAll(':', '_'), (saveMetaOf(parsePracticeSave(readFileSync(save)))?.levelPlaytime?.[FLETCHING] ?? 1000) - 1000);
        }));
        const logs = join(dir, 'output');
        for (const file of existsSync(logs) ? readdirSync(logs).filter(f => f.endsWith('.log')) : [])
            for (const m of readFileSync(join(logs, file), 'utf8').matchAll(/^(PROBE .*|RESULT .*)/gm)) console.log(`seed=${seed} ${file} ${m[1]}`);
        for (const file of readdirSync(dir).filter(f => f.endsWith('.actions'))) {
            const table = tickTable(readFileSync(join(dir, file), 'utf8'));
            const stamp = stamps.get(file.replace(/\.actions$/, ''));
            console.log(`TICKS seed=${seed} case=${file} first=${table.first} last=${table.last} accepted=${table.accepted} board=${stamp ?? 'no save'}`);
            for (const row of table.rows.slice(0, 9)) console.log(`  ${row}`);
            console.log(`  ... ${table.rows.slice(-3).join(' | ')}`);
        }
    }
    process.exit(bad ? 1 : 0);
}

if (import.meta.main) {
    const [account, helper, kind] = process.argv.slice(2);
    if (!account || account.startsWith('--')) await measure();
    else await play(account, helper!, kind as unknown as TightKind);
}

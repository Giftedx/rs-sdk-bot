// AGI_ROUTE=camp: the fast setup and The Tourist Trap with helpers, for scripts/agility-specialist.ts.
// Helpers: supplier A (Lumbridge, then Edgeville), supplier B (the anvil of Burthorpe), and the two of
// scripts/agility-camp-helpers.ts at the desert mining camp.
import { countById } from '../packages/core/src/inventory-count';
import { openBot, settle } from '../packages/core/src/bot';
import type { Session } from '../packages/core/src/inprocess';
import { mealIds } from '../packages/core/src/meals';
import { waitTicks, waitUntil } from '../packages/core/src/ticks';
import { CaptainHelper, MercenaryKiller } from './agility-camp-helpers';
import { challengeCaptain, freeSlave } from './agility-camp-player';
import type { openQuest, PlanToken } from './generated/quest-lib';

interface SupplyEntry { id: number; name: string; count: number }
/** The parts of scripts/agility-specialist.ts that the route uses. It gives them, because it also starts this route. */
export interface Tools {
    openQuest: typeof openQuest;
    agilityBurstTradeHost: (s: Session, helper: Session, opts: { giveIds?: readonly number[]; giveCounts?: ReadonlyMap<number, number>; deadlineTick: number }) => Promise<void>;
    ensureRunOn: (s: Session) => Promise<void>;
    restockAtBank: (s: Session, bankSpot: { x: number; z: number }, withdraw: readonly SupplyEntry[]) => Promise<void>;
    rubGlory: (s: Session, destRe: RegExp, target: { x: number; z: number }, maxTicks?: number) => Promise<void>;
    walkNear: (s: Session, target: { x: number; z: number; level?: number }, tol?: number, maxTicks?: number, opts?: { ignoreHunters?: boolean; stop?: () => boolean; quick?: boolean; keepKit?: boolean }) => Promise<void>;
}
type Quest = Awaited<ReturnType<Tools['openQuest']>>;
type Tile = { x: number; z: number };

export interface CampHelperNames { supplierA: string; supplierB: string; captain: string; guards: string }

const ID = {
    glory: [1712, 1710, 1708, 1706], games: [3853, 3855, 3857, 3859, 3861, 3863, 3865, 3867],
    bones: 536, heads: 53, tips: 39, arrow: 882, hammer: 2347, bar: 2349, feather: 314,
    shirt: 1833, robe: 1835, boots: 1837, pass: 1854, disclaimer: 1848, vial: 229,
    slave: [1844, 1845, 1846], bedKey: 1852, plans: 1850, dartTip: 1853, dart: 1849, pineapple: 1851, barrel: 1841, ana: 1842,
} as const;

const entry = (id: number, name: string, count: number): SupplyEntry => ({ id, name, count });
/** No energy potion: run energy never goes down on the server (NODE_INFINITE_RUN, Player.ts updateEnergy). */
export const CAMP_TRADE_1: readonly SupplyEntry[] = [
    entry(ID.bones, 'Dragon bones', 11), entry(ID.heads, 'Headless arrow', 50), entry(ID.tips, 'Bronze arrowtips', 50),
    entry(ID.shirt, 'Desert shirt', 1), entry(ID.robe, 'Desert robe', 1), entry(ID.boots, 'Desert boots', 1),
    entry(1712, 'Amulet of glory(4)', 1), entry(3853, 'Games necklace(8)', 1),
    entry(2434, 'Prayer potion(4)', 1), entry(1897, 'Chocolate cake', 3),
];
/** 10 bars for Smithing 20 and 9 for the dart tip: each try at the tip works 37.9% of the time (quest_desertrescue.rs2:627). */
export const CAMP_TRADE_2: readonly SupplyEntry[] = [
    entry(ID.hammer, 'Hammer', 1), entry(ID.bar, 'Bronze bar', 19), entry(ID.feather, 'Feather', 300),
    entry(ID.pass, 'Shantay pass', 1), entry(1823, 'Waterskin(4)', 1),
];
/** No agility potion: nobody sells one, and no source on the server gives toadflax (knowledge of the planner). Their slots hold
 *  food and prayer: a live run of HaggisAgile ended one lap before level 99 without both. */
export const CAMP_TRADE_3: readonly SupplyEntry[] = [
    entry(385, 'Shark', 8), entry(1897, 'Chocolate cake', 2), entry(2434, 'Prayer potion(4)', 2),
];
/** What supplier A holds for the first trade: the trade and the glory for its own way to Edgeville. */
const SUPPLIER_A_PACK: readonly SupplyEntry[] = CAMP_TRADE_1.map(e => e.id === 1712 ? { ...e, count: 2 } : e);
/** The banks near the first post of supplier A (Draynor) and the post of supplier B (Falador, west). */
export const SUPPLIER_A_BANK = { x: 3093, z: 3243 }, SUPPLIER_B_BANK = { x: 2946, z: 3368 };
/** Nine tries more for 1 account of 70 that spoils the nine bars of the second trade. The captain helper brings them to the tent. */
export const SPARE_BARS: readonly SupplyEntry[] = [entry(ID.bar, 'Bronze bar', 9)];
export const LUMBRIDGE_POST = { x: 3222, z: 3219 }, ANVIL_POST = { x: 2920, z: 3573 }, EDGEVILLE_POST = { x: 3087, z: 3495 };
const TENT_POST = { x: 3169, z: 3043 };
const EDGEVILLE = { x: 3087, z: 3496 }, AL_KHARID = { x: 3293, z: 3163 }, GAMES_ROOM = { x: 2207, z: 4940 };
const ANVIL = { id: 2783, x: 2918, z: 3573 };

const cheb = (a: Tile, b: Tile) => Math.max(Math.abs(a.x - b.x), Math.abs(a.z - b.z));

async function openHelper(name: string): Promise<Session> {
    const s = await openBot(name, { log: line => { if (!/^START |^RELEASE |^LOGOUT /.test(line)) console.log(`${name} ${line}`); }, onStop: async () => {} });
    await waitUntil(s, () => !!s.sdk.getState()?.player && Array.isArray(s.sdk.getState()?.inventory), { timeoutTicks: 8 });
    return s;
}

export class CampCrew {
    a!: Session;
    b!: Session;
    readonly captain: CaptainHelper;
    readonly guards: MercenaryKiller;
    /** Supplier A is at Edgeville with the third kit. */
    aReady: Promise<void> = Promise.resolve();
    /** The captain helper beside the tent with SPARE_BARS. */
    tent: Promise<Session> | null = null;
    private halfway = false;
    private stopped = false;

    constructor(private readonly names: CampHelperNames, private readonly tools: Tools) {
        this.captain = new CaptainHelper(names.captain);
        this.guards = new MercenaryKiller(names.guards);
    }

    /** Opens every helper and waits until both targets are wounded. The clock of the new account does not run yet. */
    async start(timeoutTicks = 1200): Promise<void> {
        [this.a, this.b] = await Promise.all([openHelper(this.names.supplierA), openHelper(this.names.supplierB), this.captain.start(), this.guards.start()]) as [Session, Session, void, void];
        await Promise.all([this.outfit(this.a, SUPPLIER_A_PACK, SUPPLIER_A_BANK, LUMBRIDGE_POST), this.outfit(this.b, CAMP_TRADE_2, SUPPLIER_B_BANK, ANVIL_POST)]);
        if (!await waitUntil(this.a, () => this.captain.holds() && this.guards.wounded(), { timeoutTicks })) {
            throw Error(`camp helpers not ready (scripts/agility-camp-stage.ts prepares them): captain hp=${this.captain.hp} guards ${this.guards.state()} ${this.captain.lastError()?.message ?? ''} ${this.guards.lastError()?.message ?? ''}`);
        }
    }

    /** A launch proves the kit in the bank of the supplier. A supplier that already holds its kit only walks to its post. */
    private async outfit(s: Session, kit: readonly SupplyEntry[], bank: Tile, post: Tile): Promise<void> {
        if (!kit.every(k => countById(s.sdk.getState()?.inventory ?? [], k.id) >= k.count)) await this.tools.restockAtBank(s, bank, kit);
        await this.tools.walkNear(s, post, 0, 500, { keepKit: true });
    }

    sendToEdgeville(): void {
        const { a, tools } = this;
        this.aReady = (async () => {
            await tools.rubGlory(a, /edgeville/i, EDGEVILLE, 25);
            // The bank trip waits for the middle of the quest: 900 ticks without a new item stop a session.
            const t0 = a.tick();
            await waitUntil(a, () => this.stopped || this.halfway || a.tick() - t0 > 600, { timeoutTicks: 700 });
            if (this.stopped) return;
            await tools.restockAtBank(a, { x: 3094, z: 3491 }, CAMP_TRADE_3);
            await tools.walkNear(a, EDGEVILLE_POST, 0, 30, { keepKit: true });
        })();
        this.aReady.catch(() => {});
    }
    atHalfway(): void { this.halfway = true; }

    /** After the metal key: the captain helper goes to the tent with the anvil of the Bedabin. */
    sendToTent(): void {
        this.tent = (async () => {
            const h = await this.captain.leave();
            await this.tools.walkNear(h, TENT_POST, 1, 250, { ignoreHunters: true });
            return h;
        })();
        this.tent.catch(() => {});
    }

    async close(): Promise<void> {
        this.stopped = true;
        await Promise.all([this.captain.close(), this.guards.close(), this.aReady.catch(() => {}), this.tent?.catch(() => {})]);
        await Promise.all([this.a, this.b].filter(Boolean).map(s => settle([s], true, 'supplier complete', { log: line => { if (!/^START |^RELEASE |^LOGOUT |^RESULT /.test(line)) console.log(`${s.name} ${line}`); } })));
    }
}

// Talk plans (scripts/generated/talk-plans.json quest-desertrescue): 'R' continues, a number clicks that choice.
const PLAN = {
    gate: ['R', 'R', 'R', 2461, 'R', 'R', 'R', 'R'],
    irena: ['R', 'R', 2461, 'R', 'R', 2473, 'R', 'R', 'R', 2461, 'R', 'R'],
    // The stage changes before the last choice, so the talk ends there.
    caveGuard: ['R', 2462, 'R', 'R', 'R', 2462, 'R', 'R', 'R', 'R', 'R'],
    shabimKey: ['R', 'R', 2471, 'R', 'R', 'R', 'R', 'R', 2461, 'R', 'R', 'R', 'R', 'R'],
    // One more continue closes the page that shows the end of this talk.
    siad: ['R', 2494, 'R', 'R', 2498, 'R', 'R', 2473, 'R', 'R', 'R', 2461, 'R', 'R', 'R', 'R'],
    shabimPlans: ['R', 'R', 'R', 2461, 'R', 'R', 2461, 'R', 'R', 'R'],
    squeeze: ['R', 'R', 2461],
    lift: ['R', 'R', 2461, 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 'R', 2461, 'R', 'R', 'R', 'R', 'R', 'R'],
    driver: ['R', 2472, 'R', 'R', 'R', 'R', 2472, 'R', 'R', 'R', 2461, 'R', 'R', 'R', 2473, 'R', 'R', 2473, 'R', 'R', 'R', 'R', 'R', 2473, 'R', 'R', 2461, 'R', 'R', 'R', 'R', 2462, 'R', 'R'],
} as const satisfies Record<string, readonly PlanToken[]>;
const MASH: readonly PlanToken[] = ['R', 'R', 'R', 'R', 'R'];
/** Irena's last talk and the choice of the skill, two times: Agility is the second of four. */
const AGILITY_REWARD: readonly PlanToken[] = ['R', 'R', 2483, 'R', 'R'];

interface Act {
    /** The click. The server walks the player to the target. */
    send: () => unknown;
    ok: () => boolean;
    plan?: readonly PlanToken[];
    /** Choices for a talk that leaves its plan. */
    pats?: RegExp[];
    /** The same clicks in each tick until ok: for pages that only continue, or that have one choice to take. */
    mash?: readonly PlanToken[];
    max?: number;
    /** The server does not see a target of a far click. So the click goes out again when the player comes near this tile. */
    at?: Tile;
    /** A hit closes the page of a talk: click the NPC again in the same tick, before the next hit. */
    talk?: boolean;
    /** Ticks that the player stands still before the click goes out again. */
    wait?: number;
    /** The act ends without `ok` after this many talks that a hit closed. */
    hits?: number;
    /** The act ends without `ok` after this many talks that ended on a page of choices outside `pats`. */
    lost?: number;
}

export async function runCampRoute(s: Session, crew: CampCrew, tools: Tools, cap: number, stop: () => boolean): Promise<void> {
    const st = (): any => s.sdk.getState();
    const me = () => { const p = st()?.player; return { x: p?.worldX ?? 0, z: p?.worldZ ?? 0, level: p?.level ?? 0 }; };
    const inv = (): any[] => st()?.inventory ?? [];
    const worn = (id: number) => ((st()?.equipment ?? []) as any[]).some(e => e.id === id);
    const find = (...ids: readonly number[]) => inv().find(i => ids.includes(i.id));
    const lvl = (name: string) => s.sdk.getSkill(name)?.baseLevel ?? 1;
    // Sends without a wait: an input that waits for its effect costs the ticks in which the next one could go out.
    const send = (a: Parameters<Session['direct']>[0]) => { void Promise.resolve(s.direct(a)).catch(() => {}); };
    const closePage = () => { if (st()?.dialog?.isOpen || st()?.modalOpen) send({ type: 'closeModal', reason: 'SDK' }); };
    const drop = (ids: readonly number[], max: number) => inv().filter(i => ids.includes(i.id)).slice(0, max).forEach(i => send({ type: 'dropItem', slot: i.slot, reason: 'SDK' }));
    const wear = (ids: readonly number[]) => ids.forEach(id => { const i = find(id); if (i && !worn(id)) send({ type: 'useInventoryItem', slot: i.slot, optionIndex: 2, reason: 'SDK' }); });
    const takeOff = (ids: readonly number[]) => ((st()?.equipment ?? []) as any[]).filter(e => ids.includes(e.id)).forEach(e => send({ type: 'useEquipmentItem', slot: e.slot, optionIndex: 1, reason: 'SDK' }));
    const opLoc = (l: { id: number; x: number; z: number }, op: number) => send({ type: 'interactLoc', x: l.x, z: l.z, locId: l.id, optionIndex: op, reason: 'SDK' });
    const useOnLoc = (id: number, l: { id: number; x: number; z: number }) => { const i = find(id); if (i) send({ type: 'useItemOnLoc', itemSlot: i.slot, x: l.x, z: l.z, locId: l.id, reason: 'SDK' }); };
    const page = () => { const d: any = s.sdk.getDialog(); return d?.isOpen ? JSON.stringify([d.text, d.allComponents?.map((c: any) => c.text), d.options?.map((o: any) => o.text)]) : ''; };
    let mark = s.tick();
    const step = (label: string) => { const p = me(); console.log(`CAMP_STEP ${label} +${s.tick() - mark} t=${s.tick()} at=${p.x},${p.z},${p.level} run=${st()?.player?.runEnergy} hp=${s.sdk.getSkill('Hitpoints')?.level} pray=${st()?.prayers?.prayerPoints}`); mark = s.tick(); };
    const give = async (from: Session, want: readonly SupplyEntry[], ticks: number) => tools.agilityBurstTradeHost(s, from, {
        giveIds: want.map(w => w.id), giveCounts: new Map(want.map(w => [w.id, w.count])), deadlineTick: s.tick() + ticks,
    });

    // Setup: Prayer 43 and Fletching 10 at Lumbridge, Smithing 20 at the anvil of Burthorpe.
    await give(crew.a, CAMP_TRADE_1, 200);
    step('trade 1');
    crew.sendToEdgeville();
    const q: Quest = await tools.openQuest({ session: s, burst: true, cap, eatAt: 4, food: [...mealIds()], lumbridgeOk: true, stop });
    const questMsg0 = q.msgCount(/quest complete/i);
    let questDone = false, drank = -99;
    const off = s.onTick(() => {
        if (q.msgCount(/quest complete/i) > questMsg0 && lvl('Agility') >= 77) questDone = true;
        void tools.ensureRunOn(s);
        if ((st()?.player?.runEnergy ?? 100) < 25 && s.tick() - drank > 5) {
            const energy = find(3016, 3018, 3020, 3022);
            if (energy && !q.dialogOpen()) { drank = s.tick(); send({ type: 'useInventoryItem', slot: energy.slot, optionIndex: 1, reason: 'SDK' }); }
        }
    });
    // The camp takes about 100 prayer points. A drink stops the clicks for 3 ticks, but not a walk that already runs.
    let sipped = -99;
    const sip = () => {
        const potion = find(2434, 139, 141, 143), p = me();
        const walks = p.x !== lastTile.x || p.z !== lastTile.z;
        lastTile = p;
        if (potion && walks && !q.dialogOpen() && lvl('Prayer') >= 43 && (st()?.prayers?.prayerPoints ?? 99) <= 25 && s.tick() - sipped > 4) {
            sipped = s.tick();
            send({ type: 'useInventoryItem', slot: potion.slot, optionIndex: 1, reason: 'SDK' });
        }
    };
    let lastTile: Tile = me();
    /** False only after `hits` closed talks or `lost` strange pages. */
    const act = async (label: string, o: Act): Promise<boolean> => {
        const wait = o.wait ?? 3, max = o.max ?? 60;
        let sent = -1, planned = false, before = '', shut = false, still = 0, last = '', opened = false, near = false, retried = false, closed = 0, strange = 0, strays = 0;
        for (let t = 0; t < max; t++) {
            await q.guard(label);
            if (o.ok()) { step(label); return true; }
            const p = me(), key = `${p.x},${p.z},${p.level}`, now = page();
            if (key !== last) retried = false;
            still = key === last ? still + 1 : 0;
            last = key;
            const click = () => { before = now; shut = !now; sent = s.tick(); planned = false; still = 0; opened = false; o.send(); };
            const scripted = !!(o.mash || o.plan || o.pats);
            // A page of choices that this talk does not know. A click of the plan can still be on its way for two ticks.
            const lost = () => {
                const c: string[] = ((s.sdk.getDialog() as any)?.options ?? []).map((v: any) => String(v.text));
                return c.length > 1 && !c.some(v => (o.pats ?? []).some(re => re.test(v)));
            };
            if (!q.dialogOpen()) shut = true;
            if (q.dialogOpen() && sent >= 0 && s.tick() > sent && (!scripted || shut || now !== before)) {
                still = 0;
                opened = true;
                // A page of a new level: the click closes it.
                if (!scripted) click();
                else if (o.mash) q.sendPlan(o.mash);
                else if (o.plan && !planned) {
                    planned = true;
                    await q.waitUntil(() => o.ok() || !!o.talk && !q.dialogOpen(), q.sendPlan(o.plan));
                    continue;
                } else if (lost()) {
                    if (++strange < 3) { await waitTicks(s, 1); continue; }
                    strange = 0;
                    // A late click sent the talk down another branch: close it and talk again from the start.
                    console.log(`TALK_AGAIN ${label} t=${s.tick()} ${now}`);
                    closePage();
                    await waitTicks(s, 1);
                    if (++strays === o.lost) { step(`${label} not known`); return false; }
                    click();
                } else { await q.converse(o.pats ?? [], () => o.ok() || !q.dialogOpen() || lost(), 30); continue; }
            } else if (o.at && sent >= 0 && !near && !q.dialogOpen() && cheb(p, o.at) <= 3) {
                near = true;
                click();
            } else if (sent < 0 || still >= wait || o.at && still === 1 && !retried || o.talk && opened && !q.dialogOpen()) {
                // The first tick in which the player stands: a click that the server lost goes out again. It drops one in a delay.
                if (still === 1) retried = true;
                if (o.talk && opened && !q.dialogOpen() && ++closed === o.hits) { step(`${label} stopped by hits`); return false; }
                click();
            }
            await waitTicks(s, 1);
        }
        return await q.fail(`step ${label} at ${me().x},${me().z}`);
    };
    const run = async (x: number, z: number, tol: number, max = 120, seen?: () => boolean): Promise<void> => {
        await q.guard('run');
        const offSip = max >= 60 ? s.onTick(sip) : () => {};
        try { await tools.walkNear(s, { x, z }, tol, max, { ignoreHunters: true, quick: true, stop: seen }); } catch (e) { if (!seen?.()) throw e; } finally { offSip(); }
    };
    const talk = (re: RegExp) => () => { const n = q.npc(re); if (n) void q.talkTo(n); };

    try {
        for (let t = 0; t < 60 && (find(ID.bones) || lvl('Prayer') < 43); t++) {
            await q.guard('bones');
            if (t === 0) wear([ID.shirt, ID.robe, ID.boots, 1712]);
            const heads = find(ID.heads), tips = find(ID.tips);
            if (t >= 2 && lvl('Fletching') < 10 && heads && tips) for (let k = 0; k < 3; k++) send({ type: 'useItemOnItem', sourceSlot: tips.slot, targetSlot: heads.slot, reason: 'SDK' });
            else if (t >= 4 && lvl('Fletching') >= 10) drop([ID.arrow, ID.heads, ID.tips], 3);
            const bone = find(ID.bones);
            if (!bone) break;
            send({ type: 'useInventoryItem', slot: bone.slot, optionIndex: 1, reason: 'SDK' });
            await waitTicks(s, 1);
        }
        if (lvl('Prayer') < 43 || lvl('Fletching') < 10) await q.fail(`setup levels prayer=${lvl('Prayer')} fletching=${lvl('Fletching')}`);
        step('prayer and fletching');

        const teleport = async (label: string, ids: readonly number[], choice: number, to: Tile): Promise<void> => {
            const RUB = /^you rub the/i;
            let rubs = q.msgCount(RUB), rubbed = -99;
            for (let t = 0; t < 45; t++) {
                await q.guard(label);
                if (cheb(me(), to) <= 8) return step(label);
                if (q.msgCount(RUB) > rubs) { rubs = q.msgCount(RUB); rubbed = s.tick(); }
                const jewel = find(...ids);
                // The rub fails while the account still smiths or reads a new level, so it goes out in each tick until it works.
                if (s.tick() - rubbed < 9) { if (q.dialogOpen()) q.sendPlan([choice]); }
                else if (jewel) send({ type: 'useInventoryItem', slot: jewel.slot, optionIndex: 4, reason: 'SDK' });
                else { closePage(); takeOff(ids); }
                await waitTicks(s, 1);
            }
            await q.fail(`teleport ${label}`);
        };
        await teleport('games room', ID.games, 2461, GAMES_ROOM);
        const junk = [...ID.games, ID.arrow, ID.heads, ID.tips];
        await act('stairs up', { send: () => opLoc({ id: 4622, x: 2207, z: 4935 }, 1), ok: () => me().level === 1 });
        await act('stairs to burthorpe', { send: () => opLoc({ id: 4627, x: 2205, z: 4935 }, 1), ok: () => me().z < 4000 });
        await run(2919, 3573, 0, 90);
        step('run to the anvil');
        drop(junk, 5);
        await give(crew.b, CAMP_TRADE_2, 60);
        step('trade 2');

        // One bar on the anvil in each tick: the first one after the delay of the last item opens the window.
        const ITEMS: readonly [component: number, slot: number, barsAfter: number][] = [[1119, 0, 1], [1119, 0, 2], [1119, 2, 4], [1120, 2, 7], [1120, 2, 10]];
        const bars0 = q.cnt(ID.bar);
        for (let t = 0; t < 90 && lvl('Smithing') < 20; t++) {
            await q.guard('smithing');
            const item = ITEMS.find(i => i[2] > bars0 - q.cnt(ID.bar));
            if (!item) break;
            if (st()?.interface?.isOpen) send({ type: 'clickComponentWithOption', componentId: item[0], optionIndex: 1, slot: item[1], reason: 'SDK' });
            else { closePage(); if (t > 8) takeOff(ID.glory); useOnLoc(ID.bar, ANVIL); }
            await waitTicks(s, 1);
        }
        if (lvl('Smithing') < 20) await q.fail(`smithing ${lvl('Smithing')}`);
        step('smithing');
        await teleport('al kharid', ID.glory, 2497, AL_KHARID);
        const keep = new Set<number>([...ID.glory, ID.hammer, ID.bar, ID.feather, ID.pass, 1823, 1825, 1827, 1829, 3016, 3018, 3020, 3022, 2434, 139, 141, 143, ...mealIds()]);
        const rubbish = () => inv().map(i => i.id).filter(id => !keep.has(id));
        drop(rubbish(), 5);

        await run(3304, 3120, 3, 80);
        await act('shantay gate', {
            send: () => { drop(rubbish(), 3); const g = q.findLoc((l: any) => /shantay pass/i.test(l.name) && cheb(l, { x: 3302, z: 3116 }) <= 5); if (g) opLoc(g, 1); },
            ok: () => me().z <= 3115, plan: PLAN.gate, pats: [/doesn't scare me/i], wait: 6,
        });
        await act('irena', { talk: true,
            send: talk(/^irena$/i), plan: PLAN.irena, pats: [/what's the matter/i, /is there a reward/i, /okay irena, calm down/i],
            ok: () => q.sawText(/red silk scarf/i) && !q.dialogOpen(),
        });
        q.milestone(1);

        // The camp: the key of the captain, then the clothes of a slave.
        const CAPTAIN = /^mercenary captain$/i, GATE = { id: 2673, x: 3273, z: 3029 };
        await run(3268, 3034, 2, 90, () => !!q.npc(CAPTAIN) && cheb(me(), { x: 3270, z: 3029 }) <= 9);
        step('run to the captain');
        console.log(`CAPTAIN_TALKS ${await challengeCaptain(s, q, crew.captain)}`);
        step('metal key');
        // Each guard comes back 100 ticks after its death. The kills take about as long as the way to the slave.
        crew.guards.startKills();
        crew.sendToTent();
        q.milestone(4);
        const gateIn = () => act('gate in', { send: () => opLoc(GATE, 1), ok: () => me().x >= 3274, at: GATE });
        const gateOut = async () => {
            await act('gate out', { send: () => { takeOff(ID.slave); drop([ID.vial, ID.disclaimer], 1); opLoc(GATE, 1); }, ok: () => me().x <= 3273, at: GATE });
            wear(ID.slave);
        };
        const MINE_DOORS = { id: 2675, x: 3301, z: 3036 };
        const mineIn = async () => {
            await act('mine doors', { send: () => { wear(ID.slave); opLoc(MINE_DOORS, 1); }, ok: () => me().z > 9000, max: 70, at: MINE_DOORS });
            await act('mine entrance', { send: () => { closePage(); send({ type: 'walkTo', x: 3278, z: 9430, running: true, reason: 'SDK' }); }, ok: () => me().z >= 9427, max: 12 });
            for (const x of [3278, 3279]) (s.sdk as any).blockDoorTemporarily?.(0, x, 9426, 3_600_000);
            await run(3275, 9459, 2, 60);
        };
        const CAVE_GUARD = /^mercenary$/i;
        const caveGuard = () => (st()?.nearbyNpcs ?? []).filter((n: any) => CAVE_GUARD.test(n.name) && cheb({ x: n.tileX ?? n.x, z: n.tileZ ?? n.z }, { x: 3279, z: 9415 }) <= 3)[0];
        const toCaveGuard = () => run(3279, 9417, 2, 80, () => !!caveGuard() && me().z < 9425);
        const mineOut = () => act('mine exit', { send: () => opLoc({ id: 2690, x: 3278, z: 9426 }, 1), ok: () => me().z < 4000, max: 90, at: { x: 3278, z: 9426 } });
        await gateIn();
        await freeSlave(s, q);
        step('slave clothes');
        q.milestone(8);

        const SHABIM = /^al shabim$/i;
        const toShabim = async () => { await run(3173, 3026, 2, 90, () => { const n = q.npc(SHABIM); return !!n && n.distance <= 12; }); step('run to shabim'); };
        const toGate = async () => { await run(3270, 3030, 4, 100, () => cheb(me(), { x: 3273, z: 3029 }) <= 10); step('run to the camp'); };
        for (let trip = 1; ; trip++) {
            await mineIn();
            await toCaveGuard();
            step('run to the cave guard');
            let lastPage: number | null = null;
            await act('cave guard', { talk: true,
                send: () => { const n = caveGuard(); if (n) void q.talkTo(n); }, plan: PLAN.caveGuard,
                pats: [/mine in a different area/i, /you're quite right sir/i, /understand each other perfectly/i],
                ok: () => {
                    // The continue on the last page sets the stage and opens a choice. A hit in that tick closes it unseen.
                    if (/i'm sure you get my meaning/i.test(page())) lastPage ??= s.tick();
                    return lastPage !== null && s.tick() > lastPage;
                },
            });
            await mineOut();
            await gateOut();
            await toShabim();
            // Al Shabim does not know the pineapple when that continue came one tick late and a hit had closed its page.
            if (await act('shabim key', { talk: true, send: talk(SHABIM), plan: PLAN.shabimKey, pats: [/looking for a pineapple/i, /yes, i'm interested/i, /lost the key/i], ok: () => q.has(ID.bedKey), lost: trip < 3 ? 1 : undefined })) break;
            await toGate();
            await gateIn();
        }
        q.milestone(11);
        crew.atHalfway();

        const CURTAIN = { id: 1528, x: 3291, z: 3031 };
        const curtainShut = () => !!q.findLoc((l: any) => l.id === CURTAIN.id && l.x === CURTAIN.x && l.z === CURTAIN.z);
        await toGate();
        await gateIn();
        await run(3291, 3030, 0, 30);
        await act('curtain in', { send: () => opLoc(CURTAIN, 1), ok: () => !curtainShut(), wait: 2 });
        await act('ladder up', { send: () => opLoc({ id: 1747, x: 3290, z: 3036 }, 1), ok: () => me().level === 1 });
        await act('bookcase', { send: () => opLoc({ id: 2678, x: 3284, z: 3032 }, 2), ok: () => /subject of sailing/i.test(page()) });
        for (let i = 0; i < 4 && !q.has(ID.plans); i++) {
            await act('siad', { talk: true,
                send: talk(/^captain siad$/i), plan: PLAN.siad, wait: 5,
                pats: [/wanted to have a chat/i, /you seem to have a lot of books/i, /interested in sailing/i, /cut of your jib/i],
                // The plans of the last try can come one tick late, and then he does not talk to the player any more.
                ok: () => q.has(ID.plans) || /looks quite distracted/i.test(page()),
            });
            if (q.has(ID.plans)) break;
            const spotted = q.msgCount(/spots you before you manage/i);
            await act('chest', { send: () => opLoc({ id: 2677, x: 3292, z: 3033 }, 1), mash: MASH, ok: () => q.has(ID.plans) || q.msgCount(/spots you before you manage/i) > spotted });
        }
        if (!q.has(ID.plans)) await q.fail('no plans');
        await act('ladder down', { send: () => opLoc({ id: 1746, x: 3290, z: 3036 }, 1), ok: () => me().level === 0 });
        if (curtainShut()) await act('curtain out', { send: () => opLoc(CURTAIN, 1), ok: () => !curtainShut(), wait: 2 });
        await gateOut();
        await toShabim();
        await act('shabim plans', { talk: true,
            send: talk(SHABIM), plan: PLAN.shabimPlans, pats: [/yes, i'm very interested/i, /kind of curious/i],
            ok: () => q.sawText(/bring me the item when it is finished/i) && !q.dialogOpen(),
        });
        const intoTent = () => act('tent', { send: () => opLoc({ id: 2700, x: 3169, z: 3046 }, 1), mash: MASH, ok: () => me().z >= 3046, wait: 4 });
        await intoTent();
        for (let more = true; !q.has(ID.dartTip); ) {
            if (!q.has(ID.bar)) {
                if (!more || !crew.tent) break;
                more = false;
                await act('tent out', { send: () => opLoc({ id: 2700, x: 3169, z: 3046 }, 1), ok: () => me().z <= 3045, wait: 4 });
                await give(await crew.tent, SPARE_BARS, 60);
                step('spare bars');
                await intoTent();
            }
            const bars = q.cnt(ID.bar), waste = q.msgCount(/waste the bronze bar/i);
            // The bar goes at the start of a try and the message of a fail comes 6 ticks later; a good try takes 6 ticks more.
            await act('dart tip', {
                send: () => useOnLoc(ID.bar, { id: 2672, x: 3171, z: 3048 }), plan: ['R', 2461], pats: [/yes, i'd like to try/i], wait: 14, max: 45,
                ok: () => q.has(ID.dartTip) || q.cnt(ID.bar) < bars && q.msgCount(/waste the bronze bar/i) > waste,
            });
        }
        if (!q.has(ID.dartTip)) await q.fail('no dart tip');
        for (let t = 0; t < 90 && !q.has(ID.dart); t++) {
            await q.guard('feathers');
            const tip = find(ID.dartTip), feather = find(ID.feather);
            if (!feather) break;
            // One try in each tick: the feathers open the first page, and the three clicks answer all of them.
            if (tip) { send({ type: 'useItemOnItem', sourceSlot: feather.slot, targetSlot: tip.slot, reason: 'SDK' }); q.sendPlan(['R', 'R', 'R']); }
            await waitTicks(s, 1);
        }
        if (!q.has(ID.dart)) await q.fail('no dart');
        step('dart');
        await act('tent out', { send: () => { drop([ID.hammer, ID.bar, ID.vial], 3); opLoc({ id: 2700, x: 3169, z: 3046 }, 1); }, ok: () => me().z <= 3045, wait: 4 });
        await toShabim();
        await act('shabim dart', { send: () => { const n = q.npc(SHABIM); if (n) void q.useOnNpc(ID.dart, n); }, mash: MASH, ok: () => q.has(ID.pineapple), wait: 5 });
        q.milestone(16);

        // Ana: down to her in the mine cart, and up again on the lift and the cart of the driver.
        await toGate();
        await gateIn();
        await mineIn();
        await toCaveGuard();
        step('run to the cave guard');
        await act('pineapple', { talk: true, send: () => { const n = caveGuard(); if (n) void q.talkTo(n); }, mash: MASH, ok: () => !q.has(ID.pineapple) });
        await act('cave east', { send: () => opLoc({ id: 2699, x: 3281, z: 9415 }, 1), ok: () => me().x >= 3285, wait: 4 });
        const LOW_CART = { id: 2684, x: 3303, z: 9417 }, ANA_CART = { id: 2684, x: 3318, z: 9430 };
        const lowBarrel = () => q.findLoc((l: any) => l.id === 2681 && cheb(l, { x: 3303, z: 9417 }) <= 3);
        const squeeze = async (label: string, cart: typeof LOW_CART, ok: () => boolean) => {
            await act(`${label} first`, { send: () => opLoc(cart, 2), ok: () => ok() || q.dialogOpen() && cheb(me(), cart) <= 2, wait: 3 });
            // The three clicks answer the pages of the last try, and the click behind them opens the next one.
            for (let t = 0; t < 60 && !ok(); t++) {
                await q.guard(label);
                if (q.dialogOpen()) q.sendPlan(PLAN.squeeze);
                opLoc(cart, 2);
                await waitTicks(s, 1);
            }
            if (!ok()) await q.fail(`step ${label}`);
            step(label);
        };
        await act('empty barrel', { send: () => { const b = lowBarrel(); if (b) opLoc(b, 2); else send({ type: 'walkTo', x: 3302, z: 9418, running: true, reason: 'SDK' }); }, plan: ['R', 2461, 'R'], pats: [/yeah, cool/i], ok: () => q.has(ID.barrel), at: { x: 3303, z: 9418 } });
        await squeeze('low cart', LOW_CART, () => me().z >= 9428 && me().x >= 3310);
        const ANA = /^ana$/i;
        await run(3302, 9464, 2, 60, () => { const n = q.npc(ANA); return !!n && n.distance <= 8; });
        step('run to ana');
        await act('ana', { send: () => { const n = q.npc(ANA); if (n) void q.useOnNpc(ID.barrel, n); }, mash: MASH, ok: () => q.has(ID.ana), max: 200 });
        await run(3318, 9432, 3, 60);
        await act('ana in the cart', { send: () => useOnLoc(ID.ana, ANA_CART), ok: () => !q.has(ID.ana), wait: 6 });
        await squeeze('cart back', ANA_CART, () => me().z <= 9420);
        await act('ana barrel', { send: () => { const b = lowBarrel(); if (b) opLoc(b, 2); }, mash: MASH, ok: () => q.has(ID.ana) });
        await act('lift', { send: () => useOnLoc(ID.ana, { id: 2668, x: 3292, z: 9423 }), plan: PLAN.lift, pats: [/yes please/i, /very gregarious/i], ok: () => !q.has(ID.ana) });
        await act('cave west', { send: () => opLoc({ id: 2698, x: 3283, z: 9415 }, 1), ok: () => me().x <= 3279, wait: 4 });
        await mineOut();
        // A Rowdy Guard attacks who comes next to it, and a hit each 4 ticks closes the long talk with the driver. This way
        // stays 2 tiles from the ground on which the three guards walk (m51_47.jm2 npc 842, wanderrange 3).
        const pastGuards = async (x: number, z: number) => { await run(3301, 3024, 2, 60); await run(3297, 3020, 2, 12); await run(x, z, 2, 20); };
        await pastGuards(3284, 3020);
        await act('winch', { send: () => opLoc({ id: 2667, x: 3279, z: 3017 }, 2), ok: () => /barrel coming to the surface|get me out of here/i.test(page()) || q.msgCount(/pull on the winch and a heavy barrel/i) > 0, wait: 6 });
        await act('upper barrel', { send: () => opLoc({ id: 2680, x: 3278, z: 3017 }, 2), mash: MASH, ok: () => q.has(ID.ana) });
        const CART = { id: 2682, x: 3287, z: 3023 };
        await act('ana on the wagon', { send: () => useOnLoc(ID.ana, CART), ok: () => !q.has(ID.ana) });
        const driver = (hits?: number) => act('driver', { talk: true, hits,
            send: talk(/^mine cart driver$/i), plan: PLAN.driver, ok: () => q.sawText(/jump in the cart then|get in the cart or i'll go without you/i),
            pats: [/^nice cart/i, /one wagon wheel/i, /one good turn/i, /fired\.\.\. no, shot/i, /in for a penny/i, /it's like this/i, /prison riot/i, /you can't leave me here/i],
        });
        // A guard that follows the player closes the talk again and again. It loses a player who goes through the mine doors.
        for (let i = 0; i < 6 && !await driver(3); i++) {
            await act('mine doors', { send: () => { wear(ID.slave); opLoc(MINE_DOORS, 1); }, ok: () => me().z > 9000, max: 70, at: MINE_DOORS });
            await mineOut();
            await pastGuards(3286, 3021);
        }
        await act('ride out', { send: () => { takeOff(ID.glory); opLoc(CART, 2); }, plan: ['R', 2471, 'R'], pats: [/yes, i'll get on/i], ok: () => q.has(ID.ana) && me().x < 3270 });
        await run(3303, 3110, 2, 90, () => { const n = q.npc(/^irena$/i); return !!n && n.distance <= 10; });
        step('run to irena');
        await act('quest complete', { send: talk(/^irena$/i), mash: AGILITY_REWARD, ok: () => questDone, wait: 9 });

        await teleport('edgeville', ID.glory, 2494, EDGEVILLE);
        const old = () => inv().map(i => i.id).filter(id => !ID.glory.includes(id as never) && ![3016, 3018, 3020, 3022].includes(id));
        for (let t = 0; t < 8 && old().length; t++) { drop(old(), 5); await waitTicks(s, 1); }
        await crew.aReady;
        await give(crew.a, CAMP_TRADE_3, 200);
        step('trade 3');
    } finally {
        off();
        await q.dispose();
    }
}

// Ghosts Ahoy from any state of the quest. The Restless Ghost and Priest in Peril must be complete; Agility 25, Cooking 20.
// Reward: 2 QP, 60,000 Prayer XP and the Ectophial, a free teleport to the Ectofuntus (ahoy_velorina.rs2).
// packages/workers/src/quest/ahoy.ts reads the state from the transmitted varps 408 and 409 and names the next errand, so a
// new login goes on where the last one stopped. The start is the Canifis bank: it gives the kit, and the bones, pots and
// buckets when the account has too few ectotokens for the tolls, the boat and the signatures.
// A run in walking order: tea on the way to the temple, Velorina and Necrovarus, the crone, the shipwreck with the rocks
// behind it, the town, Dragontooth Island, the temple, the crone, Necrovarus and Velorina.
import { openQuest } from './quest-lib';
import {
    AHOY, AHOY_FINDS, AHOY_FLAG_VARP, AHOY_ITEM as I, AHOY_VARP, ahoyKit, ahoyMove, ahoyState, BOAT, BOW, dyesLeft, FLAG_DYE, FLAG_PARTS, inPhasmatys,
    onDragontooth, PETITION, runeDraw, runeDrawPlan, RUNEDRAW_VARPS, signaturesLeft, tokensReserved, worshipsWanted, type AhoyMove,
} from '../../packages/workers/src/quest/ahoy';
import { ECTO_BONES, ECTO_LOADS, ECTO_POTS, POT } from '../../packages/workers/src/gather/ectofuntus';
import { closeBankChecked, depositAllExcept, openBankChecked, prepHandle, withdrawIdsChecked } from '../../packages/workers/src/quest/prep-utils';
import { lightFire } from '../../packages/workers/src/gather/foraging';
import { CANIFIS_BANK, inMorytania, reachStart } from '../../packages/workers/src/quest/sweep-travel';
import { getWorld } from '../../packages/core/src/bot';
import { componentId } from '../../packages/core/src/logout';
import { questFlags } from '../../packages/core/src/quest-status';
import { worshipWithPack } from '../route/ectofuntus';

type Spot = { x: number; z: number; level?: number; tol?: number };
const TEMPLE: Spot = { x: 3654, z: 3519 };
const VELORINA: Spot = { x: 3678, z: 3509 }, NECROVARUS: Spot = { x: 3660, z: 3515, tol: 3 }, DISCIPLE: Spot = { x: 3656, z: 3516, tol: 3 };
const GRAVINGAS: Spot = { x: 3660, z: 3500, tol: 3 }, AK_HARANU: Spot = { x: 3689, z: 3494 };
const INN = { door: { x: 3670, z: 3497 }, outside: { x: 3669, z: 3497 } }, INNKEEPER: Spot = { x: 3681, z: 3495 }, ROBIN: Spot = { x: 3673, z: 3492 };
const HARBOUR: Spot = { x: 3702, z: 3487 }, ISLAND_LANDING: Spot = { x: 3791, z: 3560 }, BURIED_BOOK: Spot = { x: 3803, z: 3530, tol: 1 };
const PHASMATYS_BANK = { x: 3689, z: 3466, level: 0 }, BANK_DOOR = { x: 3690, z: 3472 };
const BARRIER = 5259, BARRIER_OUT: Spot = { x: 3659, z: 3509, tol: 1 }, BARRIER_IN: Spot = { x: 3659, z: 3507, tol: 1 };
const CRONE_DOOR = { x: 3461, z: 3555 }, CRONE: Spot = { x: 3461, z: 3557 };
/** Nettles on the road from Canifis to the temple. */
const NETTLES: Spot[] = [{ x: 3529, z: 3491 }, { x: 3546, z: 3505 }, { x: 3592, z: 3482 }, { x: 3622, z: 3512 }];
const HULL: Spot = { x: 3617, z: 3543 }, DECK: Spot = { x: 3614, z: 3543, level: 1, tol: 1 }, CABIN_DOOR = { x: 3615, z: 3543 }, CABIN = { x: 3617, z: 3543 };
const LOBSTER_CHEST = { x: 3618, z: 3542 }, CAPTAIN_CHEST = { id: 5270, x: 3619, z: 3545 }, ROCKS_CHEST = { x: 3606, z: 3564 };
/** ahoy_rocks: the jumps from the shore to the chest. A jump starts only on the tile opposite to the landing. */
const ROCK = 5269;
const JUMPS = [
    [{ x: 3604, z: 3550 }, { x: 3602, z: 3550 }], [{ x: 3599, z: 3552 }, { x: 3597, z: 3552 }], [{ x: 3595, z: 3554 }, { x: 3595, z: 3556 }],
    [{ x: 3597, z: 3559 }, { x: 3597, z: 3561 }], [{ x: 3599, z: 3564 }, { x: 3601, z: 3564 }],
] as const;
/** The rock that the player stands on: 0 on the shore, 5 beside the chest. */
const rockOf = (p: { x: number; z: number }): number =>
    p.x >= 3603 && p.z <= 3553 ? 0 : p.x >= 3601 && p.z >= 3560 ? 5 : p.z >= 3560 ? 4 : p.z >= 3555 ? 3 : p.x >= 3598 ? 1 : 2;
const onRocks = (p: { x: number; z: number; level: number }): boolean => p.level === 0 && p.x >= 3590 && p.x <= 3609 && p.z >= 3547 && p.z <= 3568 && rockOf(p) > 0;
const TEMPLE_DOOR = { id: 5244, x: 3656, z: 3514 }, TEMPLE_DOOR_SIDE: Spot = { x: 3655, z: 3514, level: 1, tol: 0 }, COFFIN = { x: 3659, z: 3513 }, COFFIN_OPEN = 5279;
const DRAW = 'ahoy_runedraw:runedraw_btn_draw', HOLD = 'ahoy_runedraw:runedraw_btn_hold', BOARD = 'ahoy_runedraw';
/** The tokens that a ghost asks for a signature at most. */
const SIGNATURE_PRICE = 3;

const handoff = globalThis as { QUEST_SCRIPT_ID?: string };
const prevQuestId = handoff.QUEST_SCRIPT_ID;
handoff.QUEST_SCRIPT_ID = 'quest-ahoy';
const q = await openQuest({ cap: 6000, eatAt: 40, burst: true });
const p = prepHandle(q);
try {
    const word = (n: number): number => (q.s.client as { var?: number[] } | undefined)?.var?.[n] ?? 0;
    const state = () => ahoyState(word(AHOY_VARP), word(AHOY_FLAG_VARP));
    const stage = () => state().stage;
    const board = () => runeDraw(word(RUNEDRAW_VARPS[0]), word(RUNEDRAW_VARPS[1]));
    const worn = (id: number) => q.s.sdk.getEquipment().some((i: any) => i.id === id && i.count > 0);
    const held = (id: number) => q.cnt(id) + (worn(id) ? 1 : 0);
    const here = () => ({ x: q.pos()?.worldX ?? 0, z: q.pos()?.worldZ ?? 0, level: q.lvl() ?? 0 });
    const inTown = () => inPhasmatys(here());
    const onIsland = () => onDragontooth(here());
    const modal = () => (q.s.client as any)?.mainModalId ?? -1;
    const journal = () => questFlags(q.s.client)?.find(f => f.name === 'Ghosts Ahoy')?.state;

    // An open page or window ends with the next click in the world, but an item click needs it shut.
    const shut = async () => {
        if (!q.dialogOpen() && modal() === -1) return;
        await q.s.direct({ type: 'closeModal', reason: 'SDK' });
        await q.waitUntil(() => !q.dialogOpen() && modal() === -1, 3);
    };
    const wear = async (id: number) => {
        if (worn(id)) return;
        await shut();
        await q.step(`wear ${id}`, () => { const item = q.inv().find((i: any) => i.id === id); return item && q.s.bot.equipItem(item as any); }, () => worn(id), 4);
    };
    const takeOff = async (id: number) => {
        await shut();
        await q.step(`take off ${id}`, () => { const item = q.s.sdk.getEquipment().find((i: any) => i.id === id); return item && q.s.bot.unequipItem(item as any); }, () => !worn(id), 4);
    };
    const use = async (label: string, a: number, b: number, done: () => boolean, ticks = 5) => {
        await shut();
        await q.step(label, () => q.useOnItem(a, b), done, ticks);
    };
    const click = async (label: string, id: number, done: () => boolean, ticks = 6) => {
        await shut();
        await q.step(label, () => { const item = q.inv().find((i: any) => i.id === id); return item && q.s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: 1, reason: 'SDK' }); }, done, ticks);
    };
    const amulet = async () => {
        if (!worn(I.amulet) && !worn(I.amuletEnchanted)) await wear(q.has(I.amuletEnchanted) ? I.amuletEnchanted : I.amulet);
    };

    // The two sides of the town, the wreck's cabin, the rocks and the island each have one way out that the router does not know.
    const enterTown = async () => {
        if (inTown()) return;
        await amulet();
        if (q.cnt(I.tokens) < 2 && stage() < AHOY.commanded) await collectTokens();
        await q.travel('to the town barrier', BARRIER_OUT);
        for (let k = 0; k < 3 && !inTown(); k++) {
            await q.step('town barrier', () => q.opLoc(barrier(), 1), () => q.dialogOpen() || inTown(), 10);
            await q.converse([/^I would like to enter Port Phasmatys/], inTown, 15);
        }
        if (!inTown()) await q.fail('no way into Port Phasmatys');
    };
    const barrier = () => q.findLoc((l: any) => l.id === BARRIER && l.z === 3508) ?? { id: BARRIER, x: 3659, z: 3508 };
    const leaveTown = async () => {
        if (!inTown()) return;
        if (worn(I.sheetGreen)) await takeOff(I.sheetGreen);
        if (worn(I.sheet)) await takeOff(I.sheet);
        await q.travel('to the town barrier', BARRIER_IN);
        await q.step('leave the town', () => q.opLoc(barrier(), 1), () => !inTown() && here().z >= 3509, 10);
    };
    const jump = async (from: { x: number; z: number }, to: { x: number; z: number }) => {
        const was = rockOf(here());
        for (let k = 0; k < 8 && rockOf(here()) === was; k++) {
            if (!q.near(from.x, from.z, 0)) await q.dash('to the edge of the rock', from.x, from.z, 0, 12);
            await q.opLoc({ id: ROCK, x: to.x, z: to.z }, 1);
            await q.waitUntil(() => rockOf(here()) !== was || q.dialogOpen(), 6);
            // 5% of the run energy goes with each jump.
            if (q.dialogOpen()) { await shut(); await q.waitTicks(10); }
        }
        if (rockOf(here()) === was) await q.fail(`rock jump to ${to.x},${to.z}`);
        await q.waitUntil(() => q.near(to.x, to.z, 0), 3);
    };
    const offRocks = async () => {
        while (onRocks(here())) { const [near, far] = JUMPS[rockOf(here()) - 1]!; await jump(far, near); }
    };
    const inCabin = () => here().level === 1 && here().x >= 3616 && here().x <= 3621 && here().z >= 3540 && here().z <= 3546;
    const outOfCabin = async () => {
        if (!inCabin()) return;
        await q.openDoor('cabin door', CABIN_DOOR.x, CABIN_DOOR.z);
        await q.dash('out of the cabin', DECK.x, DECK.z, 1);
    };
    const inCoffinRoom = () => here().level === 1 && here().x >= 3656 && here().x <= 3662 && here().z >= 3511 && here().z <= 3514;
    const outOfCoffinRoom = async () => {
        if (inCoffinRoom()) await q.step('out of the coffin room', () => q.opLoc(TEMPLE_DOOR, 1), () => !inCoffinRoom(), 12);
    };
    const inInn = () => here().level === 0 && here().x >= 3670 && here().x <= 3681 && here().z >= 3489 && here().z <= 3499;
    const go = async (label: string, to: Spot) => {
        await shut();
        const town = inPhasmatys(to);
        await outOfCabin();
        await offRocks();
        await outOfCoffinRoom();
        if (onIsland() && !onDragontooth(to)) await sailBack();
        if (inTown() && !town) await leaveTown();
        if (!inTown() && town) await enterTown();
        if (q.lvl() === (to.level ?? 0) && q.near(to.x, to.z, to.tol ?? 2) && !inInn()) return;
        const innSide = (t: Spot) => t === INNKEEPER || t === ROBIN;
        if (innSide(to) && !inInn()) {
            await q.travel(`${label}: inn door`, { ...INN.outside, tol: 1 });
            await q.openDoor('inn door', INN.door.x, INN.door.z);
        } else if (inInn() && !innSide(to)) {
            await q.dash('to the inn door', INN.door.x + 1, INN.door.z, 1);
            await q.openDoor('inn door', INN.door.x, INN.door.z);
            await q.dash('out of the inn', INN.outside.x, INN.outside.z, 1);
        }
        if (innSide(to)) await q.dash(label, to.x, to.z, to.tol ?? 2);
        else await q.travel(label, { x: to.x, z: to.z, level: to.level ?? 0, tol: to.tol ?? 2 });
    };
    const talk = async (label: string, re: RegExp, at: Spot, pats: RegExp[], ok: () => boolean, max = 80) => {
        if (ok()) return;
        const n = q.npc(re);
        if (!n || q.lvl() !== (at.level ?? 0) || n.distance > 5 || n.reachable === false) await go(label, at);
        await shut();
        await q.talk(label, re, pats, ok, { x: at.x, z: at.z }, max, true);
    };
    const attacker = (re: RegExp) => ((q.st()?.nearbyNpcs ?? []) as any[]).filter(n => re.test(n.name) && n.hp !== 0 && n.optionsWithIndex?.some((o: any) => /^attack$/i.test(o.text))).sort((a, b) => a.distance - b.distance)[0];

    // The bank. The kit is what ahoyKit says is left to use. The bones, pots and buckets come first when both do not fit.
    const bankStop = async (label: string, at: { x: number; z: number; level: number }) => {
        await shut();
        const stock = await openBankChecked(p, label, at);
        const bank = (id: number) => stock[id] ?? 0;
        const kit = ahoyKit(state(), held);
        const spareSlime = kit.some(n => n.key === 'bucket') || q.has(I.milk) || kit.some(n => n.key === 'milk');
        const bones = [...ECTO_BONES].sort((a, b) => (q.s.sdk.getSkill('Prayer')?.baseLevel ?? 1) >= 99 ? a.xp - b.xp : b.xp - a.xp);
        const loads = inTown() ? 0 : Math.min(ECTO_LOADS, worshipsWanted(state(), held, false));
        const ecto: { id: number; amount: number }[] = [];
        let left = loads;
        for (const b of bones) for (const id of [b.meal, b.bone]) {
            const n = Math.min(left, bank(id) + q.cnt(id));
            if (n > 0) ecto.push({ id, amount: n });
            left -= n;
        }
        const n = loads - left;
        if (n > 0) {
            const full = Math.min(n, bank(I.slime) + q.cnt(I.slime));
            if (full) ecto.push({ id: I.slime, amount: full });
            if (n > full) ecto.push({ id: I.bucket, amount: Math.min(n - full, bank(I.bucket) + q.cnt(I.bucket)) });
            ecto.push({ id: POT, amount: Math.min(n, ECTO_POTS, bank(POT) + q.cnt(POT)) });
        }
        const slots = (rows: { id: number; amount: number }[]) => rows.reduce((sum, r) => sum + (r.id === I.coins || r.id === I.tokens ? 1 : r.amount), 0);
        const finds = AHOY_FINDS.filter(id => bank(id) + q.cnt(id) > 0).map(id => ({ id, amount: 1 }));
        const supplies = kit.map(k => ({ id: k.id, amount: Math.min(k.count, bank(k.id) + q.cnt(k.id)) })).filter(r => r.amount > 0);
        const holds = ahoyKit(state(), () => 0).map(k => ({ id: k.id, amount: Math.min(k.count, q.cnt(k.id)) })).filter(r => r.amount > 0);
        for (const h of holds) if (!supplies.some(r => r.id === h.id)) supplies.push(h);
        if (spareSlime && bank(I.slime) > (ecto.find(r => r.id === I.slime)?.amount ?? 0)) finds.push({ id: I.slime, amount: 1 });
        const tokens = [{ id: I.tokens, amount: bank(I.tokens) + q.cnt(I.tokens) }].filter(r => r.amount > 0);
        const together = slots([...ecto, ...finds, ...supplies]) + 2 <= 28;
        const amuletRow = supplies.filter(r => r.id === I.amulet);
        const want = [...ecto, ...finds, ...tokens, ...(together ? supplies : amuletRow)];
        const total = new Map<number, number>();
        for (const r of want) total.set(r.id, (total.get(r.id) ?? 0) + r.amount);
        await depositAllExcept(p, new Set(total.keys()));
        await withdrawIdsChecked(p, [...total].map(([id, amount]) => ({ id, amount: amount - q.cnt(id) })).filter(r => r.amount > 0));
        console.log(`AHOY_BANK ${JSON.stringify({ label, stage: stage(), tokens: q.cnt(I.tokens), waiting: state().tokensWaiting, worships: n, short: left, together, took: [...total] })}`);
        await closeBankChecked(p);
        // The bank gives these. What it does not hold, the sweep gathers before the quest (sweep.ts ahoyNeeds).
        const missing = together ? ahoyKit(state(), held).filter(k => bank(k.id) + q.cnt(k.id) < k.count && k.key !== 'coins') : [];
        if (missing.length) await q.fail(`missing ${missing.map(k => `${k.key} ${k.id}x${k.count - held(k.id)}`).join(', ')}`);
    };
    const supplies = async () => {
        if (stage() >= AHOY.complete || onIsland()) return;
        const short = ahoyKit(state(), held).length > 0, tokens = worshipsWanted(state(), held, inTown()) > 0 && !inTown();
        if (!short && !tokens) return;
        const loaded = ECTO_BONES.some(b => held(b.bone) + held(b.meal) > 0) && held(I.slime) + held(I.bucket) > 0;
        if (!short && loaded) return;
        if (inTown()) {
            await go('to the bank of Port Phasmatys', { x: BANK_DOOR.x, z: BANK_DOOR.z + 1, tol: 1 });
            await q.openDoor('bank door', BANK_DOOR.x, BANK_DOOR.z);
            await q.dash('into the bank', PHASMATYS_BANK.x, PHASMATYS_BANK.z, 2);
            await bankStop('Port Phasmatys bank', PHASMATYS_BANK);
            await q.openDoor('bank door', BANK_DOOR.x, BANK_DOOR.z);
            await q.dash('out of the bank', BANK_DOOR.x, BANK_DOOR.z + 1, 1);
            return;
        }
        // The first talks need no more than the amulet and the tokens, and the town has a bank.
        if (stage() <= AHOY.refused && !tokens && held(I.amulet) && held(I.tokens) && here().x > 3640) return;
        await shut();
        if (!inMorytania(q.pos()!)) await reachStart(q.s, await getWorld(), CANIFIS_BANK);
        else { await outOfCabin(); await offRocks(); await outOfCoffinRoom(); if (inTown()) await leaveTown(); }
        await bankStop('Canifis bank', CANIFIS_BANK);
    };
    const collectTokens = async () => {
        if (!state().tokensWaiting) return;
        await amulet();
        await go('to a disciple', DISCIPLE);
        await talk('tokens', /^ghost disciple$/i, DISCIPLE, [], () => state().tokensWaiting === 0 && q.cnt(I.tokens) > 0);
    };
    /** Worships the bones in the pack for the tokens that are short, and fills the bucket for the bedsheet. */
    const worship = async (spare: number) => {
        const loads = ECTO_BONES.reduce((n, b) => n + q.cnt(b.bone) + q.cnt(b.meal), 0);
        const n = Math.min(loads, worshipsWanted(state(), held, false));
        if (!n && !(spare && !q.has(I.slime) && q.has(I.bucket))) return;
        if (here().z < 6400) await go('to the Ectofuntus', TEMPLE);
        await shut();
        const did = await worshipWithPack(p, n, spare);
        console.log(`AHOY_WORSHIP ${JSON.stringify({ ...did, spare, t: q.T() })}`);
    };
    const wantsSheet = () => stage() <= AHOY.gather && signaturesLeft(state()) > 0 && !held(I.sheetGreen);

    const act: Record<Exclude<AhoyMove, 'done'>, () => Promise<void>> = {
        velorina: async () => {
            await collectTokens();
            await amulet();
            const was = stage();
            await talk(`Velorina ${was}`, /^velorina$/i, VELORINA, [/^Why, what is the matter/, /^Yes, I do\. It is a very sad story/, /^Yes\.$/, /^Do you know where this woman/], () => stage() > was);
        },
        necrovarus: async () => {
            const was = stage();
            await go('to Necrovarus', NECROVARUS);
            if (was === AHOY.enchanted) await wear(I.amuletEnchanted);
            await amulet();
            await talk(`Necrovarus ${was}`, /^necrovarus$/i, NECROVARUS, [/^Let any ghost who so wishes/], () => stage() > was);
        },
        tea: async () => {
            if (!q.has(I.tea) && !q.has(I.nettleWater)) {
                if (!q.has(I.nettles)) {
                    const at = [...NETTLES].sort((a, b) => q.cheb(a.x, a.z) - q.cheb(b.x, b.z))[0]!;
                    await go('to the nettles', at);
                    await wear(I.gloves);
                    await q.step('pick nettles', () => { const l = q.findLoc((k: any) => /^nettles$/i.test(k.name ?? '')); return l && q.opLoc(l, 1); }, () => q.has(I.nettles), 10, 5);
                }
                await use('nettles in the bowl', I.nettles, I.bowlWater, () => q.has(I.nettleWater));
            }
            const fire = () => q.findLoc((l: any) => /^fire$/i.test(l.name ?? '') && l.distance <= 6);
            if (!q.has(I.tea)) {
                for (let k = 0; k < 4 && !fire(); k++) {
                    if (k) await q.dash('to a free tile', here().x + 1, here().z, 0, 4);
                    await lightFire(q.s, () => false);
                }
                if (!fire()) await q.fail('no fire for the tea');
                await q.step('cook the tea', () => q.useOnLoc(I.nettleWater, fire()), () => q.has(I.tea), 12);
            }
        },
        crone: async () => {
            if (stage() === AHOY.findCrone && q.has(I.tea) && q.has(I.milk)) await use('milk in the tea', I.milk, I.tea, () => q.has(I.teaMilky));
            if (stage() === AHOY.findCrone && q.has(I.cupTea)) await use('milk in the cup', I.milk, I.cupTea, () => q.has(I.cupMilky));
            await atCrone();
            if (stage() === AHOY.findCrone) {
                if (!q.has(I.cupMilky)) {
                    if (!q.has(I.cup)) await crone('crone: her cup', [], () => q.has(I.cup));
                    await use('tea in her cup', I.cup, I.teaMilky, () => q.has(I.cupMilky));
                }
                await crone('crone: tea', [/^You are doing so much for me/], () => stage() >= AHOY.gather && (q.has(I.boat) || !q.dialogOpen()));
                return;
            }
            await crone('crone: enchant the amulet', [], () => held(I.amuletEnchanted) > 0);
        },
        'crone-boat': async () => {
            await atCrone();
            await crone('crone: her son', [/^You are doing so much for me/, /^I am afraid I have lost the boat/], () => q.has(I.boat));
        },
        flag: async () => {
            if (!q.has(I.boatFlag)) await click('sew the flag', I.boat, () => q.has(I.boatFlag));
            for (const { part, colour } of dyesLeft(state(), true)) {
                const { dye, mix } = FLAG_DYE[colour]!;
                if (!q.has(dye)) { if (!mix || !q.has(mix[0]) || !q.has(mix[1])) await q.fail(`no dye ${dye} for the flag`); await use('mix the dyes', mix![0], mix![1], () => q.has(dye)); }
                const done = () => state().own[part] === colour;
                for (let k = 0; k < 3 && !done(); k++) {
                    await use('dye the flag', dye, I.boatFlag, () => q.dialogOpen());
                    await q.converse([FLAG_PARTS[part]!], done, 8);
                }
                if (!done()) await q.fail(`flag part ${part} is not dyed`);
            }
        },
        lobster: async () => {
            await go('to the hull of the wreck', HULL);
            const chest = () => q.findLoc((l: any) => l.x === LOBSTER_CHEST.x && Math.abs(l.z - LOBSTER_CHEST.z) <= 1 && /chest$/i.test(l.name ?? '') && /open|search/i.test(l.optionsWithIndex?.[0]?.text ?? ''))
                ?? q.findLoc((l: any) => /^open chest$/i.test(l.name ?? '') && l.distance <= 4);
            let sent = -9;
            for (let k = 0; k < 200 && !q.has(I.scrap2); k++) {
                await q.guard('lobster chest');
                const lobster = attacker(/^giant lobster$/i);
                if (lobster) { if (!q.engaged(lobster) && q.s.tick() - sent > 3) { sent = q.s.tick(); await q.attack(lobster); } }
                else if (q.s.tick() - sent > 2) { const c = chest(); if (c) { sent = q.s.tick(); await q.opLoc(c, 1); } }
                await q.waitTicks(1);
            }
            if (!q.has(I.scrap2)) await q.fail('no map scrap in the hull');
        },
        'old-man': async () => { await intoCabin(); await talk('old man', /^old man$/i, { ...CABIN, level: 1 }, [/^Is this your toy boat/], () => q.has(I.chestKey)); },
        captain: async () => {
            await intoCabin();
            await shut();
            if (state().boat < BOAT.chestOpened) await q.step('unlock the chest', () => q.useOnLoc(I.chestKey, CAPTAIN_CHEST), () => state().boat >= BOAT.chestOpened, 12);
            await shut();
            await q.step('captain chest', () => q.opLoc(CAPTAIN_CHEST, 1), () => q.has(I.scrap1), 8, 5);
        },
        rocks: async () => {
            if (!onRocks(here())) await go('to the rocks', { ...JUMPS[0]![0], tol: 1 });
            while (rockOf(here()) < 5) { const [from, to] = JUMPS[rockOf(here())]!; await jump(from, to); }
            const chest = () => q.findLoc((l: any) => l.x === ROCKS_CHEST.x && l.z === ROCKS_CHEST.z && /chest/i.test(l.name ?? ''));
            await q.step('open the chest', () => { const c = chest(); return c && q.opLoc(c, 1); }, () => q.has(I.scrap3) || /^open/i.test(chest()?.name ?? ''), 15);
            await q.step('search the chest', () => { const c = chest(); return c && q.opLoc(c, 1); }, () => q.has(I.scrap3), 8, 5);
        },
        join: () => use('join the map', I.scrap1, I.scrap2, () => q.has(I.map)),
        slime: async () => {
            if (!q.has(I.bucket)) await q.fail('no bucket for the slime');
            await worship(1);
        },
        petition: () => talk('Gravingas', /^gravingas$/i, GRAVINGAS, [/^After hearing Velorina's story/], () => state().signatures >= PETITION.given && q.has(I.petition)),
        'ak-haranu': () => state().bow < BOW.asked
            ? talk('Ak-Haranu', /^ak-haranu$/i, AK_HARANU, [/^Okay, wait here/], () => state().bow >= BOW.asked)
            : talk('Ak-Haranu: the bow', /^ak-haranu$/i, AK_HARANU, [], () => q.has(I.manual)),
        sheet: () => talk('innkeeper', /^ghost innkeeper$/i, INNKEEPER, [/^Do you have any jobs/, /^Yes, I'd be delighted/], () => q.has(I.sheet)),
        dip: () => use('dye the bedsheet', I.slime, I.sheet, () => q.has(I.sheetGreen)),
        robin: async () => {
            const done = () => q.has(I.bowSigned);
            if (state().bow >= BOW.owes100) return talk('Robin signs', /^robin$/i, ROBIN, [], done);
            for (let games = 0; games < 40 && !done(); games++) {
                if (state().bow >= BOW.owes100) { await q.converse([], done, 12); if (!done()) await talk('Robin signs', /^robin$/i, ROBIN, [], done); break; }
                if (q.cnt(I.coins) < 25) await q.fail('no coins for Rune-Draw');
                const playing = () => modal() === componentId(BOARD);
                if (q.dialogOpen()) await q.converse([/^Yes, I'll give you a game/], () => playing() || done(), 30);
                if (!playing() && !done()) await talk('Robin', /^robin$/i, ROBIN, [/^Yes, I'll give you a game/], () => playing() || done());
                if (done()) break;
                await runeDrawGame(playing);
            }
        },
        island: async () => { await talk('captain', /^ghost captain$/i, HARBOUR, [/^I have the ectotokens here/], onIsland); },
        dig: async () => {
            await go('to the buried book', BURIED_BOOK);
            await click('dig', I.spade, () => q.has(I.book), 8);
        },
        'sail-back': () => sailBack(),
        signatures: async () => {
            await shut();
            await go('to the villagers', nextVillager() ? { ...here(), tol: 5 } : { x: 3662, z: 3498, tol: 4 });
            await wear(I.sheetGreen);
            let last = -1, asks = 0;
            for (; asks < 90 && signaturesLeft(state()) > 0; asks++) {
                await q.guard('signatures');
                const n = nextVillager(last);
                if (!n) { await q.travel('to more villagers', { x: 3662, z: 3498, tol: 3 }); if (!nextVillager(last)) await q.waitTicks(2); continue; }
                const was = signaturesLeft(state());
                await q.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: 1, reason: 'SDK' });
                // The bedsheet stops the run. A villager walks about, so a talk that does not open is sent again.
                if (!await q.waitUntil(() => q.dialogOpen(), Math.min(20, n.distance + 4))) continue;
                last = n.index;
                const pay = q.cnt(I.tokens) - tokensReserved(state(), held, true) >= SIGNATURE_PRICE ? /^Okay, if you insist/ : /^There's no way I'm giving in/;
                let quiet = 0;
                await q.converse([pay], () => { quiet = q.dialogOpen() ? 0 : quiet + 1; return signaturesLeft(state()) < was || quiet > 1; }, 25);
            }
            console.log(`AHOY_SIGNATURES ${JSON.stringify({ asks, left: signaturesLeft(state()), tokens: q.cnt(I.tokens) })}`);
            await shut();
            await takeOff(I.sheetGreen);
        },
        key: async () => {
            await go('to Necrovarus', NECROVARUS);
            const key = () => ((q.st()?.groundItems ?? []) as any[]).find(g => g.id === I.boneKey);
            await talk('Necrovarus: petition', /^necrovarus$/i, NECROVARUS, [], () => state().signatures === PETITION.burnt && (!!key() || q.has(I.boneKey)));
            await shut();
            await q.step('take the bone key', () => { const g = key(); return g && q.s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: g.id, reason: 'SDK' }); }, () => q.has(I.boneKey), 10, 4);
        },
        door: async () => {
            await go('to the coffin room', TEMPLE_DOOR_SIDE);
            await q.step('unlock the temple door', () => q.useOnLoc(I.boneKey, TEMPLE_DOOR), () => state().doorUnlocked, 8);
        },
        coffin: async () => {
            if (!inCoffinRoom()) {
                await go('to the coffin room', TEMPLE_DOOR_SIDE);
                await q.step('temple door', () => q.opLoc(TEMPLE_DOOR, 1), inCoffinRoom, 8);
            }
            const coffin = () => q.findLoc((l: any) => /^coffin$/i.test(l.name ?? '') && l.x === COFFIN.x && l.z === COFFIN.z);
            await q.step('open the coffin', () => { const c = coffin(); return c && q.opLoc(c, 1); }, () => coffin()?.id === COFFIN_OPEN || q.has(I.robes), 10);
            await q.step('take the robes', () => { const c = coffin(); return c && q.opLoc(c, 1); }, () => q.has(I.robes), 8, 5);
        },
    };
    const nextVillager = (last = -1) => ((q.st()?.nearbyNpcs ?? []) as any[]).filter(n => /^ghost villager$/i.test(n.name) && n.index !== last && n.reachable !== false && inPhasmatys({ x: n.x, z: n.z }))
        .sort((a, b) => a.distance - b.distance)[0];
    const sailBack = async () => {
        if (!onIsland()) return;
        await q.travel('to the boat', { ...ISLAND_LANDING, tol: 2 });
        await q.talk('captain on the island', /^ghost captain$/i, [/^Can you take me back to Phasmatys/], () => !onIsland(), ISLAND_LANDING, 40, true);
    };
    const intoCabin = async () => {
        if (inCabin()) return;
        await go('to the cabin', DECK);
        await q.openDoor('cabin door', CABIN_DOOR.x, CABIN_DOOR.z);
        await q.dash('into the cabin', CABIN.x, CABIN.z, 1);
    };
    const atCrone = async () => {
        if (here().level === 0 && Math.abs(here().x - CRONE.x) <= 3 && here().z >= CRONE_DOOR.z && here().z <= CRONE_DOOR.z + 6) return;
        await go('to the crone', { x: CRONE_DOOR.x, z: CRONE_DOOR.z - 1, tol: 1 });
        await q.openDoor('crone door', CRONE_DOOR.x, CRONE_DOOR.z);
        await q.dash('to the crone', CRONE.x, CRONE.z, 1);
    };
    const crone = async (label: string, pats: RegExp[], ok: () => boolean) => {
        await shut();
        await q.talk(label, /^old crone$/i, pats, ok, { x: CRONE.x, z: CRONE.z }, 120, true);
    };
    const runeDrawGame = async (playing: () => boolean) => {
        const plan = runeDrawPlan(), from = q.T(), wins = state().bow;
        let turns = 0, sentAt = -9, sentFor = -1;
        for (let k = 0; k < 120 && playing(); k++) {
            await q.guard('Rune-Draw');
            const b = board();
            if (b.over) break;
            // He answers each draw, so an equal count of draws is the turn of the player.
            if (b.myDraws === b.hisDraws && (sentFor !== b.picked || q.s.tick() - sentAt > 8)) {
                const move = plan.move(b.picked, b.mine, b.his);
                if (move === 'close') break;
                turns++;
                sentAt = q.s.tick();
                sentFor = b.picked;
                await q.s.direct({ type: 'clickComponent', componentId: componentId(move === 'hold' ? HOLD : DRAW), reason: 'SDK' });
                if (move === 'hold') { await q.waitUntil(() => board().over || !playing(), 40); break; }
            }
            // After nine draws he leaves the Death rune in the bag when he is not ahead.
            if (b.myDraws > b.hisDraws && b.myDraws + b.hisDraws === 9 && b.his <= b.mine) break;
            await q.waitTicks(1);
        }
        const b = board();
        console.log(`AHOY_RUNEDRAW ${JSON.stringify({ won: state().bow > Math.max(wins, BOW.firstGame), mine: b.mine, his: b.his, over: b.over, turns, ticks: q.T() - from, coins: q.cnt(I.coins) })}`);
        // The talk goes on at once when the player shuts the board.
        if (playing()) await q.s.direct({ type: 'closeModal', reason: 'SDK' });
        await q.waitUntil(() => q.dialogOpen(), 5);
    };

    if (journal() === 'complete') await q.end(true, 'Ghosts Ahoy');
    await supplies();
    let last = '', same = 0;
    for (let k = 0; k < 120 && stage() < AHOY.complete; k++) {
        await q.guard('errand');
        // The tea is on the way to the temple, and the temple is on the way to the first talk.
        const makeTea = stage() < AHOY.findCrone && !inTown() && here().x < 3640 && !q.has(I.tea) && !q.has(I.teaMilky) && (q.has(I.nettleWater) || q.has(I.bowlWater)) && q.has(I.logs);
        const move: AhoyMove = makeTea ? 'tea' : ahoyMove(state(), held, here());
        if (move === 'done') break;
        const key = `${move} ${word(AHOY_VARP)} ${word(AHOY_FLAG_VARP)} ${q.inv().map((i: any) => `${i.id}x${i.count}`).join()}`;
        same = key === last ? same + 1 : 0;
        last = key;
        if (same > 2) await q.fail(`${move} changes nothing`);
        console.log(`AHOY_MOVE ${JSON.stringify({ move, stage: stage(), t: q.T(), at: here(), tokens: q.cnt(I.tokens), waiting: state().tokensWaiting })}`);
        // The worships need bones in the pack, and the temple stands before the gate of the town.
        if (!makeTea && !inTown() && here().x > 3560 && worshipsWanted(state(), held, false) > 0) await worship(wantsSheet() ? 1 : 0);
        await act[move]();
        // A pack that left its kit in Canifis for the bones takes it from the bank of the town.
        if (stage() === AHOY.findCrone && inTown() && ahoyKit(state(), held).length) await supplies();
    }
    await q.waitUntil(() => journal() === 'complete', 6);
    await q.end(stage() === AHOY.complete && journal() === 'complete', 'Ghosts Ahoy');
} catch (e) { await q.fail(String(e)); } finally {
    handoff.QUEST_SCRIPT_ID = prevQuestId;
}

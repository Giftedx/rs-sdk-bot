// Travel edges (NPC transport, spells, jewellery, scripted gates, spirit trees/passages) and ship-deck disembark.
import type { Outcome } from '../act';
import type { BoatSession } from '../boat';
import { onEntrana } from '../danger';
import { accountForSdk } from '../door-policy';
import { clientStep } from '../reach';
import { waitTicks, waitUntil } from '../ticks';
import { stoneInputLocked } from './karamja-stones';
import { cheb, withoutReserveCounts, type WalkOptions, type Walker } from '../walk-leg';
import type { Account, Leg } from '../world';
import { countById } from '../inventory-count';
import { outsideWorker } from '../worker-execution';

type TravelLeg = Extract<Leg, { kind: 'travel' }>;
type TravelEdge = TravelLeg['travel'];
type DirectBoat = BoatSession & { direct(a: unknown): Promise<unknown> };
/**
 * The whole talk of a boat for WALK_TALK_PLANS=1: R goes to the next page, a number is the component of a choice (multi2:com_1 2461,
 * multi3:com_2 2472). The server takes five of these inputs a tick, and page by page each of them takes a tick.
 */
export const TALK_PLANS: Readonly<Record<string, readonly ('R' | number)[]>> = {
    'npc:captain_tobias:karamja-musa-point@3028,3216': ['R', 'R', 2461, 'R'],
    'npc:customs_officer:ardougne@2772,3231': ['R', 2461, 'R', 'R', 2472, 'R', 'R', 2461, 'R'],
};
type FailFn = (reason: 'rejected' | 'timeout' | 'precondition' | 'aborted', detail: string) => Outcome;

// Off a ship's deck by its gangplank: 'ground' when the account stood on a deck and now stands on level 0, 'none'
// when it was not on a deck (level 1 with a gangplank within DECK_REACH tiles), 'stuck' when the crossing failed.
export const DECK_REACH = 8;
export async function leaveDeck(s: Walker, stop: () => boolean = () => false): Promise<'none' | 'ground' | 'stuck'> {
    const p = s.sdk.getState()?.player, b = s as unknown as BoatSession;
    if (!p || p.level !== 1 || typeof b.sdk.findNearbyLoc !== 'function') return 'none';
    const { disembark, pickDisembarkPlank } = await import('../boat');
    const plank = pickDisembarkPlank(b, DECK_REACH);
    const near = !!plank && (plank.distance ?? Math.max(Math.abs((plank.x ?? 0) - p.worldX), Math.abs((plank.z ?? 0) - p.worldZ))) <= DECK_REACH;
    if (!near) return 'none';
    const off = await disembark(b, { stop });
    console.log(`WALK_DECK from=${p.worldX},${p.worldZ},${p.level} ${off.ok ? 'crossed' : 'stuck'} ${off.detail}`);
    return off.ok ? 'ground' : 'stuck';
}

async function answerTravelDialog(
    s: Walker,
    b: DirectBoat,
    choices: readonly string[],
    until: () => boolean,
    stop: () => boolean,
    ticks: number,
    staleBeforeTick?: number,
): Promise<void> {
    const norm = (x: string) => x.toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');
    for (let i = 0; i < ticks && !until() && !stop(); i++) {
        const d = b.sdk.getDialog();
        const delayed = Boolean((b.sdk.getState() as { player?: { delayed?: boolean } } | null)?.player?.delayed);
        if (d?.isOpen && !d.isWaiting && !delayed && (staleBeforeTick === undefined || s.tick() > staleBeforeTick)) {
            const opt = d.options.find(o => choices.some(c => norm(o.text) === norm(c)));
            const idx = opt ? opt.index : (d.options[0]?.index ?? 0);
            await b.sdk.sendClickDialog(idx);
            if (until() || stop()) break;
        }
        await waitTicks(s, 1);
    }
}

type Spot = { x: number; z: number; level: number };
const onTileOf = (pos: Spot | null, npc: any): pos is Spot => !!pos && pos.x === (npc.tileX ?? npc.x) && pos.z === (npc.tileZ ?? npc.z) && npc.size === 1;
/** A tile beside `pos` with no wall between the two, the one nearest `to` first. */
function clearSide(s: Walker, here: () => Spot | null, pos: Spot, to?: Spot): Spot | undefined {
    const step = clientStep(s.client, here), off = (a: Spot) => to ? cheb(to, { worldX: a.x, worldZ: a.z }) : 0;
    return [{ ...pos, x: pos.x + 1 }, { ...pos, x: pos.x - 1 }, { ...pos, z: pos.z + 1 }, { ...pos, z: pos.z - 1 }]
        .sort((a, b) => off(a) - off(b))
        .find(side => step?.(pos, side) && step(side, pos));
}

async function travelNpcButtonLeg(
    s: Walker,
    b: DirectBoat,
    t: TravelEdge,
    run: Extract<TravelEdge['run'], { how: 'npc' }>,
    npc: any,
    start: number,
    stop: () => boolean,
    st: () => any,
    here: () => { x: number; z: number; level: number } | null,
    fail: FailFn,
): Promise<Outcome> {
    const client = s.client as { executeBotAction?: unknown } | undefined, executor = client?.executeBotAction, sdk = s.sdk;
    const first = st()?.player, life = first?.lifeId, respawns = first?.respawnCount ?? 0;
    const unsafe = () => stop() || s.client !== client || s.sdk !== sdk || client?.executeBotAction !== executor || typeof executor !== 'function'
        || !Number.isSafeInteger(life) || !st()?.player || st().player.isDead || st().player.lifeId !== life || (st().player.respawnCount ?? 0) !== respawns;
    const button = run.button!.component, namespace = button.split(':')[0]!;
    if (!/^[a-z0-9_]+:[a-z0-9_]+$/.test(button)) return fail('precondition', 'invalid native travel button');
    let main: number, component: number;
    const { componentId } = await import('../logout');
    try { main = componentId(namespace); component = componentId(button); } catch { return fail('precondition', 'unknown native travel interface/button'); }
    const mapOpen = () => st()?.modalInterface === main || st()?.interface?.isOpen === true && st()?.interface?.interfaceId === main;
    const otherModalOpen = () => !mapOpen() && ((st()?.modalInterface ?? -1) >= 0 || st()?.interface?.isOpen === true);
    const landed = () => { const p = here(); return !!p && p.level === t.to.level && Math.max(Math.abs(p.x - t.to.x), Math.abs(p.z - t.to.z)) <= 1; };
    if (unsafe()) return fail('aborted', 'original travel input owner/life unavailable');
    try {
        let answered = new Set<string>();
        let npcClicks = 0, lastInteract = -10;
        let sidestep: { x: number; z: number; level: number } | undefined;
        let stepAt = -1;
        const norm = (v: string) => v.toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');
        for (let i = 0; i < 60 && !mapOpen() && !otherModalOpen() && !unsafe(); i++) {
            const d = b.sdk.getDialog();
            if (d?.isOpen && !d.isWaiting) {
                const key = 'pageId' in d && typeof d.pageId === 'string' ? d.pageId : JSON.stringify(d);
                if (!answered.has(key)) {
                    const option = d.options.find(o => run.options.some(c => norm(o.text) === norm(c)));
                    if (!option && (d.options.length > 1 || d.options.length === 1 && !/continue/i.test(d.options[0]!.text))) return fail('precondition', 'unmapped native travel dialogue');
                    if (unsafe()) return fail('aborted', 'travel owner changed before dialogue');
                    answered.add(key);
                    await b.direct({ type: 'clickDialogOption', optionIndex: option?.index ?? d.options[0]?.index ?? 0, reason: 'SDK' });
                }
            } else if (!d?.isOpen && npcClicks < 6 && i - lastInteract >= 7) {
                // A glider can land on the pilot. The server's exclusive NPC reach
                // test needs a side tile even when the client accepts Talk-to.
                const pos = here();
                if (sidestep && (pos?.x !== sidestep.x || pos.z !== sidestep.z || pos.level !== sidestep.level)) {
                    if (i - stepAt >= 4) return fail('precondition', 'step beside travel NPC unobserved');
                    await waitTicks(s, 1);
                    continue;
                }
                const current = st()?.nearbyNpcs?.find((n: any) => n.index === npc.index);
                if (!current || current.id !== npc.id || current.name !== npc.name) return fail('precondition', 'travel NPC changed');
                sidestep = undefined;
                if (onTileOf(pos, current)) {
                    if (stepAt >= 0) return fail('precondition', 'travel NPC still on landing tile');
                    sidestep = clearSide(s, here, pos);
                    if (!sidestep) return fail('precondition', 'no clear side beside travel NPC');
                    stepAt = i;
                    await b.direct({ type: 'walkTo', x: sidestep.x, z: sidestep.z, running: false, reason: 'SDK' });
                    if (unsafe()) return fail('aborted', 'travel owner changed during step');
                    await waitTicks(s, 1);
                    continue;
                }
                lastInteract = i;
                npcClicks++;
                answered = new Set<string>();
                await b.direct({ type: 'interactNpc', npcIndex: npc.index, optionIndex: run.op, reason: 'SDK' });
            }
            if (unsafe()) return fail('aborted', 'travel owner changed after dialogue');
            await waitTicks(s, 1);
        }
        if (unsafe()) return fail('aborted', 'travel owner changed before button');
        if (!mapOpen()) return fail('precondition', 'expected native travel interface unobserved');
        // This dispatch is not retried: an absent acknowledgement cannot prove non-payment.
        const sent = await b.direct({ type: 'clickComponent', componentId: component, reason: 'SDK' });
        if ((sent as { success?: boolean } | undefined)?.success !== true) return fail('rejected', 'native travel button outcome uncertain');
        for (let i = 0; i < 12 && !landed() && !unsafe(); i++) await waitTicks(s, 1);
        if (unsafe()) return fail('aborted', 'travel owner/life changed during landing');
        return landed() ? { ok: true, ticks: s.tick() - start } : fail('timeout', 'native travel button landing unobserved');
    } catch (error) { return fail(stop() ? 'aborted' : 'rejected', `native travel outcome uncertain: ${String(error)}`); }
}

async function travelGateLeg(
    s: Walker,
    b: DirectBoat,
    t: TravelEdge,
    run: Extract<TravelEdge['run'], { how: 'gate' }>,
    choices: readonly string[],
    start: number,
    stop: () => boolean,
    st: () => any,
    here: () => { x: number; z: number; level: number } | null,
    fail: FailFn,
): Promise<Outcome> {
    // A scripted gate: click its action, answer the dialogue, then step to the far tile while it stands open. The gate
    // loc stands up to two tiles from the recorded entrance tile (gnome_areagate 190 at 2459,3383; the record names
    // its south entrance, 2461,3382). Femi's box dialogue at that gate (femi.rs2) ends with the player still outside
    // and the gate shut; the next click opens it, so the click repeats while the player is not through.
    const want = run.action.toLowerCase(), near = (l: any) => l.level === run.at.level && Math.max(Math.abs(l.x - run.at.x), Math.abs(l.z - run.at.z)) <= 2;
    const gateOf = () => (st()?.nearbyLocs ?? []).filter((l: any) => near(l) && l.name?.toLowerCase() === run.loc.toLowerCase() && (l.optionsWithIndex ?? []).some((o: any) => o.text?.toLowerCase() === want))
        .sort((x: any, y: any) => cheb(run.at, { worldX: x.x, worldZ: x.z }) - cheb(run.at, { worldX: y.x, worldZ: y.z }))[0];
    const through = () => { const p = here(); return !!p && p.level === t.to.level && cheb(t.to, { worldX: p.x, worldZ: p.z }) <= 1; };
    // Across: nearer the far side than the near side (the Stronghold gate force-moves the player to 2461,3385, two
    // tiles from the far tile 2459,3385); another click from there would open the gate back out.
    const across = () => { const p = here(); return !!p && p.level === t.to.level && (!t.from || cheb(t.to, { worldX: p.x, worldZ: p.z }) < cheb(t.from, { worldX: p.x, worldZ: p.z })); };
    const dialogOpen = () => b.sdk.getDialog()?.isOpen === true;
    for (let i = 0; i < 3 && !across() && !stop(); i++) {
        let gate = gateOf();
        if (!gate && !across() && !stop()) {
            await waitUntil(s, () => !!gateOf() || across() || stop(), { timeoutTicks: 8 });
            if (across()) break;
            gate = gateOf();
        }
        if (!gate) return fail('precondition', `no ${run.loc} with ${run.action} at ${run.at.x},${run.at.z}`);
        const op = gate.optionsWithIndex.find((o: any) => o.text?.toLowerCase() === want).opIndex;
        await b.direct({ type: 'interactLoc', x: gate.x, z: gate.z, locId: gate.id, optionIndex: op, reason: 'SDK' });
        // Until the player is through, or a dialogue that opened has stayed shut three ticks (Femi's box cutscene
        // closes its chat between its animations).
        let talked = false, shut = 0;
        await answerTravelDialog(s, b, choices, () => { if (dialogOpen()) { talked = true; shut = 0; } else if (talked) shut++; return across() || shut >= 3; }, stop, 40);
        if (!across()) await waitUntil(s, () => across() || stop(), { timeoutTicks: 3 });
    }
    for (let i = 0; i < 3 && !through() && !stop(); i++) {
        await b.direct({ type: 'walkTo', x: t.to.x, z: t.to.z, running: true, reason: 'SDK' });
        await waitUntil(s, () => through() || stop(), { timeoutTicks: 4 });
    }
    return through() ? { ok: true, ticks: s.tick() - start } : fail('timeout', `not through ${run.loc} (at ${JSON.stringify(here())})`);
}

// Tries of a rolled climb that falls back to its start: a fall is 1 roll in 3 or fewer at Agility 15 (stat_random 170).
export const ROLLED_CLIMB_TRIES = 4;

async function travelLocLeg(
    s: Walker,
    b: DirectBoat,
    t: TravelEdge,
    run: Extract<TravelEdge['run'], { how: 'loc' }>,
    choices: readonly string[],
    start: number,
    stop: () => boolean,
    st: () => any,
    here: () => { x: number; z: number; level: number } | null,
    arrived: () => boolean,
    fail: FailFn,
): Promise<Outcome> {
    // Spirit trees by kind: the Gnome Stronghold's and the village's are named ent and stronghold_ent (teleports.json).
    const name = run.loc.includes('spirit') || t.kind === 'spirit_tree' ? /spirit tree/i : /lever|door/i, at = run.at;
    const findAt = (id: number) => (st()?.nearbyLocs ?? []).find((l: any) => at && l.id === id && l.x === at.x && l.z === at.z && l.level === at.level);
    const findLoc = () => (run.open && at && run.id !== undefined ? (findAt(run.id) ?? findAt(run.open.id)) : undefined)
        ?? (st()?.nearbyLocs ?? []).filter((l: any) => at && run.id !== undefined ? l.id === run.id && l.x === at.x && l.z === at.z && l.level === at.level : name.test(l.name ?? ''))
            .sort((x: any, y: any) => (x.distance ?? 0) - (y.distance ?? 0))[0]
        // The lite client sends an op for a loc it does not list (lite/actions.ts interactLoc); the server finds it.
        ?? (run.unlisted && at && run.id !== undefined ? { id: run.id, x: at.x, z: at.z } : undefined);
    let loc = findLoc();
    // Scripted passages like gnome_areagate (loc_del(5)) and treedoorl/treedoorr (loc_change(..., 6)) vanish briefly
    // when another player passes through them; wait for them to respawn when already standing within sight range.
    if (!loc && t.kind === 'passage' && at && run.id !== undefined && !stop()) {
        const p = here();
        if (p && p.level === at.level && cheb(at, { worldX: p.x, worldZ: p.z }) <= 8) {
            await waitUntil(s, () => !!findLoc() || stop(), { timeoutTicks: 8 });
            loc = findLoc();
        }
    }
    if (!loc) return fail('precondition', `no ${run.loc} in sight`);
    if (run.open && at && run.id !== undefined) {
        if (stop()) return fail('aborted', 'stopped before location travel');
        const openId = run.id;
        for (let attempt = 0; attempt < 6 && !arrived() && !stop(); attempt++) {
            const opened = findAt(openId);
            if (opened) {
                await b.direct({ type: 'interactLoc', x: opened.x, z: opened.z, locId: opened.id, optionIndex: run.op, reason: 'SDK' });
                if (stop()) break;
                await answerTravelDialog(s, b, choices, () => arrived() || stop(), stop, 12);
                continue;
            }
            const closed = findAt(run.open.id);
            if (!closed) break;
            await b.direct({ type: 'interactLoc', x: closed.x, z: closed.z, locId: closed.id, optionIndex: run.open.op, reason: 'SDK' });
            if (stop()) break;
            await waitUntil(s, () => arrived() || !!findAt(openId) || stop(), { timeoutTicks: 12 });
        }
        if (stop()) return fail('aborted', 'stopped during location travel');
        return arrived() ? { ok: true, ticks: s.tick() - start } : fail('timeout', `not at ${t.to.x},${t.to.z},${t.to.level} (at ${JSON.stringify(here())})`);
    }
    // A short passage on one floor (the Grand Tree door moves the player two tiles) ends on its landing: within 8
    // tiles of it the player already stood, on the wrong side.
    const short = !!t.from && t.from.level === t.to.level && cheb(t.from, { worldX: t.to.x, worldZ: t.to.z }) <= 8;
    const railing = t.kind === 'passage' && run.loc === 'mcgruborlooserailing' && run.id === 51 ? run.at : undefined;
    // A failed Agility roll that still crosses ends on its own tile (the river log washes the player 8 tiles down).
    const slipped = () => { const p = here(); return !!p && (t.slips ?? []).some(k => k.level === p.level && k.x === p.x && k.z === p.z); };
    // mcgrubors_wood.rs2 squeezes onto x=loc.x going in and x<loc.x going out. The railing tile is still inside;
    // accepting it on exit lets the next movement cancel the pending squeeze before it crosses.
    // A landing next to the start (gnomevillage_fence.rs2 squeezes 1 tile, from 2515,3160 onto the railing tile
    // 2515,3161) counts only on it: within 1 tile of it the player still stands on the start.
    // shortcuts.rs2 [oploc1,fullstyle] holds the climber on the loc or its east/north neighbour.
    // Only the final teleport to $walk_coord permits movement again.
    const reach = run.loc === 'fullstyle' ? 0
        : t.from ? Math.max(0, Math.min(1, cheb(t.to, { worldX: t.from.x, worldZ: t.from.z }) - 1)) : 1;
    // The loc's own tile is not a landing unless the edge ends there. The McGrubor railing keeps its own rule below.
    const onLoc = (p: { x: number; z: number }) => !railing && p.x === loc.x && p.z === loc.z && (t.to.x !== loc.x || t.to.z !== loc.z);
    const landed = () => {
        const p = here();
        return (!!p && p.level === t.to.level && cheb(t.to, { worldX: p.x, worldZ: p.z }) <= reach && !onLoc(p)
            && (!railing || (t.to.x < railing.x ? p.x < railing.x : p.x >= railing.x))) || slipped();
    };
    if (stop()) return fail('aborted', 'stopped before location travel');
    if (railing && landed()) return { ok: true, ticks: s.tick() - start };
    // A slip must leave the player alive: refuse at a hitpoint level the slip's damage would take to 0.
    const unsafeSlip = (): Outcome | null => {
        if (!t.slipDamage) return null;
        const hp = st()?.skills?.find((k: { name?: string }) => k.name === 'Hitpoints')?.level;
        if (typeof hp !== 'number') return fail('precondition', `hitpoints not observed before ${run.loc}`);
        const damage = Math.floor(hp * t.slipDamage.percent / 100) + t.slipDamage.plus;
        return hp <= damage ? fail('precondition', `a slip on ${run.loc} deals ${damage} at ${hp} hitpoints`) : null;
    };
    const refused = unsafeSlip();
    if (refused) return refused;
    if (run.loc === 'zqrockjump') {
        const north = t.to.z > (t.from?.z ?? 2949);
        const across = () => {
            const p = here();
            return (!!p && p.level === 0 && p.x === 2925 && (north ? p.z >= 2951 : p.z <= 2947)) || slipped();
        };
        for (let i = 0; i < 16 && !across() && !stop(); i++) {
            const p = here();
            if (!p) break;
            if (p.x !== 2925 || (north ? p.z < 2947 : p.z > 2951)) {
                await waitUntil(s, () => slipped() || stop(), { timeoutTicks: 10 });
                if (across() || stop()) break;
                const bankZ = north ? 2947 : 2951;
                await b.direct({ type: 'walkTo', x: 2925, z: bankZ, running: true, reason: 'SDK' });
                await waitUntil(s, () => { const q = here(); return (!!q && q.x === 2925 && q.z === bankZ) || stop(); }, { timeoutTicks: 15 });
                continue;
            }
            const nz = p.z + (north ? 1 : -1);
            const stLoc = (st()?.nearbyLocs ?? []).find((l: any) => l.id >= 2333 && l.id <= 2335 && l.x === 2925 && l.z === nz);
            const z0 = p.z;
            if (stLoc) await b.direct({ type: 'interactLoc', x: stLoc.x, z: stLoc.z, locId: stLoc.id, optionIndex: 1, reason: 'SDK' });
            else await b.direct({ type: 'walkTo', x: 2925, z: nz, running: false, reason: 'SDK' });
            await waitUntil(s, () => { const q = here(); return (!!q && q.z !== z0) || stop(); }, { timeoutTicks: 8 });
            const ready = () => stop() || !stoneInputLocked(st() ?? {}, s.tick());
            if (!ready() && !await waitUntil(s, ready, { timeoutTicks: 20 })) return fail('timeout', 'stone landing');
        }
        return across() ? { ok: true, ticks: s.tick() - start } : fail('timeout', `not through ${run.loc} to ${t.to.x},${t.to.z} (at ${JSON.stringify(here())})`);
    }
    // A rolled climb across with no slip tile falls back to its start: troll_climbingrocks_bottom (quest_troll.rs2:44-66)
    // moves the player 2 tiles, and a failed roll moves the player back 2. The landing check sees the far side for a
    // tick, so the walk went on from the start tile (bench extra:walk-out-of-troll-stronghold-legends-guild s8:
    // "No path to (2834, 3627) from (2861, 3627)"). Wait for an end tile and climb again from the start.
    const fallsBack = short && !!t.slipDamage && !t.slips?.length && !!t.from;
    const on = (k: { x: number; z: number; level: number }) => { const p = here(); return !!p && p.level === k.level && p.x === k.x && p.z === k.z; };
    const retryTransientGate = run.loc === 'gnome_areagate';
    for (let attempt = 1; ; attempt++) {
        if (attempt > 1 && retryTransientGate) {
            loc = findLoc();
            if (!loc && !landed() && !stop()) {
                await waitUntil(s, () => !!findLoc() || landed() || stop(), { timeoutTicks: 8 });
                loc = findLoc();
            }
            if (landed() || stop()) break;
            if (!loc) return fail('precondition', `no ${run.loc} in sight`);
        }
        await b.direct({ type: 'interactLoc', x: loc.x, z: loc.z, locId: loc.id, optionIndex: run.op, reason: 'SDK' });
        // The river log's slip takes about 12 ticks from the click (shortcuts.rs2:65-89).
        await answerTravelDialog(s, b, choices, short ? landed : () => arrived() || slipped(), stop, t.slips?.length ? 40 : 20);
        if (retryTransientGate && !landed() && !stop()) {
            if (attempt < 3) continue;
            break;
        }
        if (!fallsBack || stop()) break;
        await waitUntil(s, () => on(t.to) || on(t.from!) || stop(), { timeoutTicks: 6 });
        if (!on(t.from!) || attempt >= ROLLED_CLIMB_TRIES) break;
        const again = unsafeSlip();
        if (again) return again;
        console.log(`WALK_CLIMB_RETRY ${JSON.stringify({ loc: run.loc, at: t.from, attempt })}`);
    }
    if (short && !landed()) return fail('timeout', `not through ${run.loc} to ${t.to.x},${t.to.z} (at ${JSON.stringify(here())})`);
    return arrived() || slipped() ? { ok: true, ticks: s.tick() - start } : fail('timeout', `not at ${t.to.x},${t.to.z},${t.to.level} (at ${JSON.stringify(here())})`);
}

// The NPC an NPC edge talks to: the edge's config id when the state carries ids, else its name. Of those, the one
// nearest the edge's start tile (the NPC's spawn, npc-travel.json `from`), then nearest the player. An NPC the
// client marks unreachable comes last: the other Border Guard stands one tile away, behind the fence.
export function travelNpc<N extends { id?: number; name?: string; distance?: number; x?: number; z?: number; reachable?: boolean }>(
    npcs: readonly N[], run: { npc: string; npcId?: number }, from: { x: number; z: number } | null,
): N | undefined {
    const named = npcs.filter(n => n.name?.toLowerCase() === run.npc.toLowerCase());
    const byId = run.npcId === undefined ? [] : named.filter(n => n.id === run.npcId);
    const pool = byId.length ? byId : named;
    const off = (n: N) => from && Number.isFinite(n.x) && Number.isFinite(n.z) ? Math.max(Math.abs(n.x! - from.x), Math.abs(n.z! - from.z)) : 0;
    return [...pool].sort((x, y) => Number(x.reachable === false) - Number(y.reachable === false) || off(x) - off(y) || (x.distance ?? 0) - (y.distance ?? 0))[0];
}

// One travel edge (travel.ts): talk to the NPC and answer its dialogue, cast the spell, rub the jewellery or
// operate the lever or tree; then cross the gangplank when the edge lands on a ship deck. Ok when the player
// stands within 8 tiles of the edge's arrival tile.
/**
 * The runes a cast may spend: the pack and worn items, less the caller's own reserveCounts. WALK_RESERVE_COUNTS holds
 * bank runes for a later row, and the route plan already leaves them out (goto.ts applyWalkMask). Taking it off the
 * pack again refused every teleport the sweep had staged (route chain 50029029864 seed 7: "Camelot teleport: cannot
 * cast now (needs 5 airrune, 1 lawrune)" with 5 airs and 1 law withdrawn).
 */
export function castAccount(acct: Account, opts: Pick<WalkOptions, 'reserveCounts'>): Account {
    return opts.reserveCounts ? withoutReserveCounts(acct, opts.reserveCounts) : acct;
}

export async function travelLeg(s: Walker, leg: TravelLeg, opts: WalkOptions): Promise<Outcome> {
    const start = s.tick(), t = leg.travel, run = t.run, b = s as unknown as DirectBoat;
    const stop = () => opts.signal?.aborted === true, st = () => s.sdk.getState() as any;
    const here = () => { const p = st()?.player; return p ? { x: p.worldX, z: p.worldZ, level: p.level } : null; };
    // An NPC that moves the player a few tiles on one floor (the Shantay Guard: 3303,3118 to 3304,3115) ends on its
    // landing, as a short location passage does: within 8 tiles of it the player already stands, on the wrong side.
    // Each such NPC script teleports the player onto the exact landing tile, so only that tile counts. The toll gate
    // edge from 3267,3229 lands on 3268,3227: the player's own step to 3267,3228 is one tile from it, still west of
    // the gate (border_gate.rs2 enter_through_border_gate_toll).
    const shortNpc = run.how === 'npc' && !!t.from && t.from.level === t.to.level && cheb(t.from, { worldX: t.to.x, worldZ: t.to.z }) <= 8;
    const reach = shortNpc ? 0 : 8;
    const arrived = () => { const p = st()?.player; return !!p && [t.to, ...(t.lands ?? [])].some(e => p.level === e.level && cheb(e, p) <= reach); };
    // A paid edge that fails says why: the walk after it retries the edge (legs.ts), and a route that then goes round
    // it costs far more ticks. The line names the dialogue text the account saw and the coins it held.
    const talk: string[] = [];
    const seeTalk = () => { const d = b.sdk.getDialog?.(); const x = d?.isOpen ? ((d as { text?: string }).text || d.options?.map(o => o.text).join(' | ')) : undefined; if (x && talk[talk.length - 1] !== x) talk.push(x.slice(0, 160)); };
    const fail: FailFn = (reason, detail) => {
        const r = stop() ? 'aborted' : reason;
        if (t.coins > 0 && r !== 'aborted') {
            seeTalk();
            // NaN for no inventory: JSON.stringify writes null, as before.
            const coins = countById(st()?.inventory, 995, { missing: 0, absent: NaN });
            console.log(`WALK_FARE_FAIL ${JSON.stringify({ edge: t.id, fare: t.coins, coins, at: here(), reason: r, detail, dialog: talk.slice(-4) })}`);
        }
        return { ok: false, reason: r, detail: `${t.name}: ${detail}`, ticks: s.tick() - start };
    };
    // A spirit tree with several destinations asks "Where can I go?" before its destination menu ([oploc1,stronghold_ent]
    // and [oploc1,ent]); a young spirit tree with one asks "Yes please." ([oploc1,loc_1317]; spirit_tree.rs2).
    const tree = t.kind === 'spirit_tree' ? (run.how === 'loc' && run.option ? ['Where can I go?'] : ['Yes please.']) : [];
    const choices = run.how === 'npc' ? run.options : run.how === 'gate' ? run.choices : run.how === 'rub' || run.how === 'loc' ? [...(run.option ? [run.option] : []), ...tree] : [];
    const onDeck = () => here()?.level === 1;
    if (run.how === 'npc') {
        const npc = travelNpc<any>(st()?.nearbyNpcs ?? [], run, t.from);
        if (!npc) return fail('precondition', `no ${run.npc} in sight`);
        if (run.button) return travelNpcButtonLeg(s, b, t, run, npc, start, stop, st, here, fail);
        const plan = process.env.WALK_TALK_PLANS === '1' ? TALK_PLANS[t.id] : undefined;
        let quietUntil = plan ? Infinity : -1;
        const norm = (x: string) => x.toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');
        // From the NPC's own tile the server cannot start the talk. Each tick it tries one step in a random direction
        // (engine Player.ts pathToPathingTarget), and a wall can refuse it. A prayer click in that time cancels the talk
        // (prayer scripts, p_clearpendingaction). The edge of the toll gate starts on the guard's tile.
        const talkTo = async (n: any) => {
            const pos = here(), side = onTileOf(pos, n) ? clearSide(s, here, pos, t.to) : undefined;
            if (side) {
                await b.direct({ type: 'walkTo', x: side.x, z: side.z, running: false, reason: 'SDK' });
                await waitUntil(s, () => stop() || !onTileOf(here(), n), { timeoutTicks: 3 });
            }
            if (!stop()) await b.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: run.op, reason: 'SDK' });
        };
        await talkTo(npc);
        let sawDialog = false;
        let lastDispatchTick = 0;
        let dispatches = 1;
        let prevPos = here();
        for (let i = 0; i < 60 && !stop(); i++) {
            seeTalk();
            if (arrived() || (!!run.deck && onDeck())) break;
            const d = b.sdk.getDialog();
            if (d?.isOpen) {
                sawDialog = true;
                if (plan && quietUntil === Infinity) quietUntil = s.tick() + (await import('../boat')).sendTalkPlan((s as unknown as { client?: unknown }).client, plan) + 2;
                if (!d.isWaiting && s.tick() >= quietUntil) {
                    const opt = d.options.find(o => choices.some(c => norm(o.text) === norm(c)));
                    const idx = opt ? opt.index : (d.options[0]?.index ?? 0);
                    await b.sdk.sendClickDialog(idx);
                    seeTalk();
                    if (arrived() || (!!run.deck && onDeck()) || stop()) break;
                }
            } else if (!sawDialog && i - lastDispatchTick >= 8 && dispatches < 4) {
                const curPos = here();
                const moved = !!curPos && !!prevPos && (curPos.x !== prevPos.x || curPos.z !== prevPos.z);
                if (!moved) {
                    const freshNpc = travelNpc<any>(st()?.nearbyNpcs ?? [], run, t.from);
                    if (freshNpc) {
                        await talkTo(freshNpc);
                        lastDispatchTick = i;
                        dispatches++;
                    }
                }
                prevPos = curPos;
            }
            await waitTicks(s, 1);
        }
        if (run.deck && onDeck()) { const { disembark } = await import('../boat'); const off = await disembark(b, { stop }); if (!off.ok) return fail('timeout', off.detail); }
    } else if (run.how === 'spell') {
        // The plan admitted the spell on the account as it stood when the route was planned; a cast on the way can have
        // spent the runes since, and the server refuses a short cast with a message the walker does not read.
        const [{ staffsForRune, travelAllowed }, { componentId }, { itemIdOf }] = await Promise.all([
            import('../travel'),
            import('../logout'),
            import('../trip'),
        ]);
        const acctNow = castAccount(accountForSdk(s.sdk), opts);
        if (!travelAllowed(t, acctNow)) return fail('precondition', `cannot cast now (needs ${t.runes.map(r => `${r.count} ${r.item}`).join(', ')})`);
        const equipId = async (item: { id: number; slot: number; optionsWithIndex?: { text: string; opIndex: number }[] }) => {
            const op = item.optionsWithIndex?.find(o => /wield|wear/i.test(o.text))?.opIndex ?? 2;
            await b.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: op, reason: 'SDK travel equip' });
            await waitUntil(s, () => (st()?.equipment ?? []).some((e: any) => e.id === item.id) || stop(), { timeoutTicks: 3 });
        };
        const pHere = here();
        const atEntrana = !!pHere && onEntrana(pHere);
        const missingElemRunes = t.runes.filter(r => {
            if (acctNow.worn?.some(w => staffsForRune(r.item).includes(w))) return false;
            return (acctNow.counts?.[r.item] ?? 0) < r.count;
        });
        let swappedPrevWeaponId: number | null = null;
        if (!atEntrana && missingElemRunes.length > 0) {
            const inv: any[] = st()?.inventory ?? [];
            const staffCandidates = missingElemRunes
                .map(r => staffsForRune(r.item).map(itemIdOf).filter((id): id is number => id !== undefined));
            const swapItem = inv.find((i: any) => staffCandidates.every(ids => ids.includes(i.id)))
                ?? inv.find((i: any) => staffCandidates.some(ids => ids.includes(i.id)));
            if (!swapItem) {
                return fail('precondition', `missing staff to protect reserved runes (${missingElemRunes.map(r => r.item).join(', ')})`);
            }
            const prevWeapon = (st()?.equipment ?? []).find((e: any) => e.slot === 3);
            if (prevWeapon && prevWeapon.id !== swapItem.id) swappedPrevWeaponId = prevWeapon.id;
            await outsideWorker(() => equipId(swapItem));
            if (!stop() && !(st()?.equipment ?? []).some((e: any) => e.id === swapItem.id)) {
                return fail('precondition', `failed to equip ${swapItem.name ?? swapItem.id} to protect reserved runes`);
            }
        }
        // In the scope of a stopped walk a wait never ends (ticks.ts) and an input is parked (worker-execution.ts). So each step
        // that takes gear off or puts it back plays outside it, and so does the wait between them.
        try {
            if (stop()) return fail('aborted', 'stopped before the cast');
            // Teleport spells close any open modal and hold p_delay without opening a dialogue; never call
            // answerTravelDialog here or a stale pre-cast modal emits a refused same-tick ResumePauseButton.
            // teleport.rs2 takes the runes on the tick of the cast, and drops the cast with no message when a random event is
            // due. Runes that stay in the pack for 5 ticks end the wait, and the leg casts again.
            const laws = () => ((st()?.inventory ?? []) as { id: number; count: number }[]).reduce((n, i) => n + (i.id === itemIdOf('lawrune') ? i.count : 0), 0);
            const held = laws(), sent = s.tick();
            await b.direct({ type: 'clickComponent', componentId: componentId(run.component), reason: 'SDK' });
            await outsideWorker(() => waitUntil(s, () => arrived() || stop() || (s.tick() - sent >= 5 && laws() === held), { timeoutTicks: 12 }));
        } finally {
            // Also after an abort: a caller can stop its walk on the landing tick (slayer-training.ts pastWest), and a troll kill
            // takes 84 ticks with the staff against 36 with the scimitar.
            if (swappedPrevWeaponId !== null) {
                const prevInInv = (st()?.inventory ?? []).find((i: any) => i.id === swappedPrevWeaponId);
                if (prevInInv) await outsideWorker(() => equipId(prevInInv)).catch(() => {});
            }
        }
        if (stop()) return fail('aborted', 'stopped during the cast');
    } else if (run.how === 'rub') {
        const { itemIdOf } = await import('../trip');
        // Prefer lowest charge first (e.g. ring_of_dueling_1 before ring_of_dueling_8) to avoid fragmenting bank slots.
        const orderedIds = [...run.items].reverse().map(itemIdOf).filter((i): i is number => i !== undefined);
        const pickFrom = (list: any[] | undefined) => {
            for (const id of orderedIds) {
                const hit = (list ?? []).find((i: any) => i?.id === id);
                if (hit) return hit;
            }
            return undefined;
        };
        let item = pickFrom(st()?.inventory);
        let wasWorn = false;
        if (!item) {
            const wornJewel = pickFrom(st()?.equipment);
            if (wornJewel && (st()?.inventory?.length ?? 28) < 28) {
                wasWorn = true;
                await outsideWorker(async () => {
                    await b.direct({ type: 'useEquipmentItem', slot: wornJewel.slot, optionIndex: 1, reason: 'SDK unequip rub' });
                    await waitUntil(s, () => !!pickFrom(st()?.inventory), { timeoutTicks: 3 });
                });
                item = pickFrom(st()?.inventory);
            }
        }
        if (!item) return fail('precondition', 'no charged item in the pack');
        if (!stop()) {
            const staleBeforeTick = b.sdk.getDialog()?.isOpen ? s.tick() : undefined;
            await b.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: run.op ?? 4, reason: 'SDK' });
            await outsideWorker(() => answerTravelDialog(s, b, choices, arrived, stop, 20, staleBeforeTick));
        }
        if (wasWorn && (arrived() || stop())) {
            const rem = pickFrom(st()?.inventory);
            if (rem) {
                const op = rem.optionsWithIndex?.find((o: any) => /wield|wear/i.test(o.text))?.opIndex ?? 2;
                await outsideWorker(() => b.direct({ type: 'useInventoryItem', slot: rem.slot, optionIndex: op, reason: 'SDK re-equip rub' })).catch(() => {});
            }
        }
        if (stop()) return fail('aborted', 'stopped during the rub');
    } else if (run.how === 'gate') {
        return travelGateLeg(s, b, t, run, choices, start, stop, st, here, fail);
    } else {
        return travelLocLeg(s, b, t, run, choices, start, stop, st, here, arrived, fail);
    }
    return arrived() ? { ok: true, ticks: s.tick() - start } : fail('timeout', `not at ${t.to.x},${t.to.z},${t.to.level} (at ${JSON.stringify(here())})`);
}

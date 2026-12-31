// Willows beside a river, with a duck that sets the timer of the rolls. One account plays it alone.
//
// Server rule (code-read, vendor/rs-sdk/server/content/scripts):
// - skill_combat/scripts/player/auto_retaliate.rs2: a hit of a monster on a player with auto-retaliate on, no open interaction and no
//   path sets %action_delay to the next tick for a shortbow on rapid, also when the hit does no damage. A click on the tree then
//   rolls 2 ticks after the last roll. The knife reset gives a roll 3 ticks after the last one.
// - A duck swings each 4 ticks and its maximum hit is 0 (npc_combat_melee.rs2 with strengthbonus -42), so it takes no Hitpoints.
//   One duck and the knife give 3 rolls in 8 ticks.
// - A duck fights back only after a shot at it, and it stays on the player to 40 tiles from its spawn. It swims only.
import type { Session } from '../../../core/src/inprocess';
import { componentId } from '../../../core/src/logout';
import { RETALIATE_ON } from '../../../core/src/retaliate';
import { waitTicks, waitUntil } from '../../../core/src/ticks';
import { hitBeatTick, KNIFE, NORMAL_LOGS, OAK_LOGS, planHitBeat, WILLOW_LOGS, type HitBeatInput, type HitBeatState } from './knife-reset';

export const DUCK_SWING = 4;
const SHORTBOW = 841, ARROWS = 882, BOW_RANGE = 7;
/** A shortbow on rapid shoots each 3 ticks, and the shot sets the timer of the rolls too. */
const SHOT = 3;
const WILLOW_XP = 1687.5;

export interface BeatTree { readonly x: number; readonly z: number }
/** The tile between two willows of the river north of Lumbridge. Water is west of it. */
export const WILLOW_STAND = { x: 3220, z: 3307 } as const;
export const STAND_WILLOWS: readonly BeatTree[] = [{ x: 3220, z: 3308 }, { x: 3220, z: 3305 }];

/** The ticks from `t` on in which a monster that swung in tick `last` swings again. An overdue swing has no known tick. */
export function swingsAfter(last: number | undefined, t: number, span = 14): Set<number> {
    const out = new Set<number>();
    if (last === undefined || last + DUCK_SWING < t) return out;
    for (let k = last + DUCK_SWING; k < t + span; k += DUCK_SWING) if (k >= t) out.add(k);
    return out;
}

/** Wields the bow and the arrows, and sets the rapid style and auto-retaliate. */
export async function readyBow(s: Session): Promise<void> {
    const wield = (id: number) => {
        const item = s.sdk.getInventory().find(i => i.id === id);
        const op = item?.optionsWithIndex?.find(o => /^wield$/i.test(o.text))?.opIndex;
        return item && op !== undefined ? s.direct({ type: 'useInventoryItem', slot: item.slot, optionIndex: op, reason: 'SDK' }) : undefined;
    };
    await Promise.all([wield(SHORTBOW), wield(ARROWS)]);
    await waitTicks(s, 1);
    for (let i = 0; i < 5; i++) {
        await s.direct({ type: 'setCombatStyle', style: 1, reason: 'SDK' });
        if (await waitUntil(s, () => s.sdk.getState()?.combatStyle?.currentStyle === 1, { timeoutTicks: 2 })) break;
    }
    await s.direct({ type: 'clickComponent', componentId: RETALIATE_ON, reason: 'SDK' });
}

/** The chance of a log in one roll at a willow with a steel axe (woodcut.dbrow 32 to 100 of 256, stat_random). */
const willowChance = (level: number): number => Math.min(1, (Math.floor(32 * (99 - level) / 98) + Math.floor(100 * (level - 1) / 98) + 1) / 256);

export interface DuckBeatResult { rolls: number; hits: number; shots: number; ticks: number; noTree: number; idle: number; damage: number; logs: number; expected: number; gaps: Record<number, number> }

export async function runDuckBeat(s: Session, o: { readonly stop: () => boolean; readonly done: (rolls: number, xp: number) => boolean; readonly trace?: number }): Promise<DuckBeatResult> {
    const begin = s.tick(), makeOne = componentId('skill_multi3:make1_a');
    const res = { rolls: 0, hits: 0, shots: 0, noTree: 0, idle: 0, damage: 0, logs: 0, expected: 0, gaps: {} as Record<number, number> };
    const xp0 = s.sdk.getSkillXp('Woodcutting') ?? 0;
    const seen = new Set<number>(), refused: string[] = [], tried = new Map<number, number>();
    let beat: HitBeatState = { delay: -1, chopping: false }, sent: { t: number; input: HitBeatInput } = { t: -1, input: 'none' };
    let applied = begin, swing: number | undefined, tree: BeatTree | undefined, shotAt = -99, tagged = -1, lastRoll = begin, level = 0, levelAt = -99, walkAt = -99;
    while (!o.stop()) {
        const now = s.tick(), t = now + 1, st = s.sdk.getState(), me = st?.player;
        if (!st || !me) { await waitTicks(s, 1); continue; }
        const hits = new Set<number>();
        for (const e of (st.combatEvents ?? []) as { observationId?: number; tick?: number; type?: string; targetType?: string; damage?: number }[]) {
            if (e.type !== 'damage_taken' || (e.targetType !== undefined && e.targetType !== 'player') || e.tick === undefined || e.observationId === undefined || seen.has(e.observationId)) continue;
            seen.add(e.observationId);
            if (e.tick <= begin) continue;
            hits.add(e.tick);
            res.hits++;
            res.damage += e.damage ?? 0;
        }
        for (let k = applied + 1; k <= now; k++) {
            const next = hitBeatTick(beat, k, sent.t === k ? sent.input : 'none', hits.has(k));
            // The server prints "You swing your axe" for each click, so only the timer tells a roll. `expected` checks it against the logs.
            if (next.roll) {
                res.rolls++;
                res.expected += willowChance(level);
                res.gaps[k - lastRoll] = (res.gaps[k - lastRoll] ?? 0) + 1;
                lastRoll = k;
            }
            beat = { delay: next.delay, chopping: next.chopping };
        }
        applied = now;
        for (const h of hits) swing = h;
        if (swing !== undefined && now > swing + DUCK_SWING * 2) swing = undefined;
        const lvl = s.sdk.getSkill('Woodcutting')?.baseLevel ?? 1;
        if (lvl !== level) { level = lvl; levelAt = now; }
        if (o.done(res.rolls, s.sdk.getSkillXp('Woodcutting') ?? 0)) break;

        const inv = s.sdk.getInventory(), acts: Record<string, unknown>[] = [];
        const slot = (id: number) => inv.find(i => i.id === id)?.slot;
        const knife = slot(KNIFE), log = slot(NORMAL_LOGS);
        const junk = inv.filter(i => i.id === WILLOW_LOGS || i.id === OAK_LOGS || (i.id === NORMAL_LOGS && i.slot !== log)).map(i => i.slot);
        const drop = (n: number) => { for (const j of junk.splice(0, n)) acts.push({ type: 'dropItem', slot: j }); };
        const up = STAND_WILLOWS.map(w => st.nearbyLocs.find(l => l.x === w.x && l.z === w.z && l.optionsWithIndex.some(q => /chop/i.test(q.text))));
        const old = tree && STAND_WILLOWS.indexOf(tree);
        const pick = old !== undefined && up[old] ? old : up.findIndex(l => !!l);
        // The server ends the interaction with a tree that fell.
        if (old !== undefined && !up[old]) beat = { ...beat, chopping: false };
        tree = pick >= 0 ? STAND_WILLOWS[pick] : undefined;
        const loc = pick >= 0 ? up[pick] : undefined;
        const click = () => acts.push({ type: 'interactLoc', x: loc!.x, z: loc!.z, locId: loc!.id, optionIndex: loc!.optionsWithIndex.find(q => /chop/i.test(q.text))!.opIndex });
        const home = me.worldX === WILLOW_STAND.x && me.worldZ === WILLOW_STAND.z;
        let input: HitBeatInput = 'none', note = '';
        const clear = () => {
            input = 'clear';
            drop(2);
            // No script takes a knife on an axe, so the server only ends the interaction.
            if (!acts.length && knife !== undefined) acts.push({ type: 'useItemOnItem', sourceSlot: knife, targetSlot: inv.find(i => / axe$/i.test(i.name))?.slot ?? knife });
        };
        const ducks = st.nearbyNpcs.filter(n => /^duck$/i.test(n.name) && n.hp !== 0 && now - (tried.get(n.index) ?? -99) > 40)
            .map(n => ({ index: n.index, op: n.optionsWithIndex.find(q => /^attack$/i.test(q.text))?.opIndex ?? 2, d: Math.max(Math.abs((n.tileX ?? n.x) - me.worldX), Math.abs((n.tileZ ?? n.z) - me.worldZ)) }))
            .filter(n => n.d <= BOW_RANGE).sort((a, b) => a.d - b.d);
        if (!home) {
            if (now - walkAt > 4) { walkAt = now; acts.push({ type: 'walkTo', x: WILLOW_STAND.x, z: WILLOW_STAND.z, running: true }); }
            input = 'clear';
        } else if (swing === undefined && now - shotAt > 24 && beat.delay < t && ducks[0]) {
            const duck = ducks[0];
            acts.push({ type: 'interactNpc', npcIndex: duck.index, optionIndex: duck.op  });
            tried.set(duck.index, now);
            shotAt = now;
            tagged = duck.index;
            res.shots++;
            beat = { delay: t + SHOT, chopping: false };
            note = ` SHOT ${duck.index} d${duck.d}`;
            input = 'clear';
        } else if (!loc) {
            res.noTree++;
            if (beat.chopping) clear();
        } else {
            input = planHitBeat(beat, t, swingsAfter(swing, t));
            if (input === 'knife' && (knife === undefined || log === undefined)) input = 'click';
            if (input === 'clear') clear();
            else if (input === 'click') { if (inv.length >= 24) drop(2); click(); }
            else if (input === 'knife') {
                if (inv.length >= 20) drop(1);
                acts.push({ type: 'useItemOnItem', sourceSlot: knife, targetSlot: log });
                acts.push({ type: 'clickComponent', componentId: makeOne });
                click();
                // The server refuses the click on a tree that fell in this tick. The close then ends the queued cut, which takes the log.
                acts.push({ type: 'closeModal' });
            } else if (st.dialog?.isOpen || st.modalOpen || now - levelAt <= 1) acts.push({ type: 'closeModal' });
        }
        if (!acts.length) res.idle++;
        if (now - begin < (o.trace ?? 0)) {
            console.log(`DUCK t=${now - begin} at=${me.worldX},${me.worldZ} lvl=${level} delay=${beat.delay - now} chop=${beat.chopping} swing=${swing === undefined ? '-' : now - swing}${hits.size ? ` hit@${[...hits].map(h => h - now)}` : ''} rolls=${res.rolls} in=${input}${note} n=${acts.map(a => a.type).join('+')} up=${up.map(u => (u ? 1 : 0)).join('')} near=${ducks.slice(0, 3).map(d => `${d.index}:${d.d}`).join('/')} tag=${st.nearbyNpcs.filter(n => n.index === tagged).map(n => `${n.tileX ?? n.x},${n.tileZ ?? n.z} hp${n.hp} ${JSON.stringify({ a: n.animId, t: (n as { targetIndex?: number }).targetIndex, c: (n as { inCombat?: boolean }).inCombat })}`).join() || '-'} ev=${(st.combatEvents ?? []).filter(e => e.tick === now).map(e => `${e.type}/${e.sourceType}>${e.targetType}:${e.damage}`).join('/')} face=${me.combat?.targetType ?? '-'} inv=${inv.length} ${(st.gameMessages ?? []).filter(m => m.tick === now).map(m => m.text).join('|')}`);
        }
        sent = { t, input };
        for (const a of acts) void s.direct({ ...a, reason: 'SDK' } as never).then(r => { const q = r as { success?: boolean; message?: string } | undefined; if (q?.success === false) refused.push(`${now - begin} ${String(a.type)}: ${q.message ?? ''}`); }, e => { refused.push(`${now - begin} ${String(a.type)}: ${String(e)}`); });
        await waitTicks(s, 1);
    }
    if (o.trace && refused.length) console.log(`REFUSED ${refused.length} ${refused.slice(0, 20).join(' | ')}`);
    res.logs = Math.round(((s.sdk.getSkillXp('Woodcutting') ?? 0) - xp0) / WILLOW_XP);
    return { ...res, ticks: s.tick() - begin };
}

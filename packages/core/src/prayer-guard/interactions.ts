import { isGameText } from '../game-messages';
import { componentId } from '../logout';
import { hasLazyOwnGetter } from '../own-hitsplats';
import { npcDead } from './threats';
import type { Action } from './types';
import { isServiceWindowOpen } from '../windows';
import { countWhere } from '../inventory-count';

// Script inputs that start no action the guard could cancel. Every other input is an interaction.
export const NEUTRAL = new Set(['say', 'privateMessage', 'wait', 'none', 'scanGroundItems', 'scanNearbyLocs', 'setTab', 'setCombatStyle',
    'searchGE', 'closeModal', 'closeShop', 'useInventoryItem', 'useEquipmentItem', 'dropItem', 'bankDeposit', 'bankWithdraw',
    'shopBuy', 'shopSell']);
// Client-side waits/scans that emit zero USER_EVENT packets (shim.ts:336).
export const LOCAL_NEUTRAL = new Set(['wait', 'none', 'scanGroundItems', 'scanNearbyLocs']);

// Special attack bar toggles (skill_combat/scripts/player/specwep.rs2): pure @toggle_sa flips %sa_attack with no
// p_clearpendingaction, if_close, or world interaction. Excalibur (35) on combat_hacksword:specbar and Dragon battleaxe
// (1377) on combat_axe:specbar execute an immediate self-buff instead of toggling %sa_attack, so they stay non-neutral.
const PURE_SPECBAR_NAMES = [
    'combat_blunt:specbar', 'combat_crossbow:specbar', 'combat_bow:specbar', 'combat_stabsword:specbar',
    'combat_spiked:specbar', 'combat_thrown:specbar', 'combat_spear:specbar', 'combat_heavysword:specbar',
    'combat_pickaxe:specbar', 'combat_unarmed:specbar', 'combat_claw:specbar', 'combat_polearm:specbar',
    'combat_whip:specbar',
] as const;
let specBarCache: { pure: Set<number>; hacksword: number; axe: number } | null = null;
function specBars() {
    if (!specBarCache) {
        const resolve = (name: string) => { try { return componentId(name); } catch { return -1; } };
        specBarCache = {
            pure: new Set(PURE_SPECBAR_NAMES.map(resolve).filter(id => id >= 0)),
            hacksword: resolve('combat_hacksword:specbar'),
            axe: resolve('combat_axe:specbar'),
        };
    }
    return specBarCache;
}
export function isSpecialAttackToggle(a: Action, st?: any): boolean {
    if (a.type !== 'clickComponent' || typeof a.componentId !== 'number') return false;
    const bars = specBars();
    if (bars.pure.has(a.componentId)) return true;
    const worn = st?.equipment as readonly { id?: number }[] | undefined;
    if (a.componentId === bars.hacksword) return !worn?.some(i => i?.id === 35);
    if (a.componentId === bars.axe) return !worn?.some(i => i?.id === 1377);
    return false;
}

// Standard teleport spells (skill_magic/scripts/spells/teleport.rs2:10) and player control buttons
// (interface_controls/scripts/player_controls.rs2:6,15,26,35: auto-retaliate & run toggle) run if_close unconditionally,
// closing any active PAUSEBUTTON modal.
const MODAL_CLOSING_COMPONENT_NAMES = [
    'controls:com_2', 'controls:com_3', 'controls:com_4', 'controls:com_5',
    'magic:varrock_teleport', 'magic:lumbridge_teleport', 'magic:falador_teleport',
    'magic:camelot_teleport', 'magic:ardougne_teleport', 'magic:watchtower_teleport',
    'magic:trollheim_teleport',
] as const;
let modalClosingComponentCache: Set<number> | null = null;
function modalClosingComponents(): Set<number> {
    if (!modalClosingComponentCache) {
        const resolve = (name: string) => { try { return componentId(name); } catch { return -1; } };
        modalClosingComponentCache = new Set(MODAL_CLOSING_COMPONENT_NAMES.map(resolve).filter(id => id >= 0));
    }
    return modalClosingComponentCache;
}

// Actions whose server handler closes any active PAUSEBUTTON chat modal during processClientsIn() without opening a new one:
// - togglePrayer (skill_prayer/scripts/prayers/*.rs2:2 if_close)
// - closeModal (CloseModalHandler -> Player.closeModal)
// - setCombatStyle (skill_combat/scripts/player/player_attackstyles.rs2:83,95 if_close)
// - walkTo (MoveClickHandler.ts:31,35 clearPendingAction/closeModal)
// - interactLoc (OpLocHandler.ts:53 clearPendingAction)
// - interactNpc (OpNpcHandler.ts:60 clearPendingAction)
// - useItemOnNpc (OpNpcUHandler.ts:70 clearPendingAction)
// - useItemOnLoc (OpLocUHandler.ts:68 clearPendingAction)
// - pickupItem (OpObjHandler.ts:45 clearPendingAction)
// - clickComponent for teleport spells (teleport.rs2:10) & auto-retaliate/run controls (player_controls.rs2:6,15,26,35)
export function actionClosesChatModal(a: Action): boolean {
    if (a.type === 'togglePrayer' || a.type === 'closeModal' || a.type === 'setCombatStyle'
        || a.type === 'walkTo' || a.type === 'interactLoc' || a.type === 'interactNpc'
        || a.type === 'useItemOnNpc' || a.type === 'useItemOnLoc' || a.type === 'pickupItem') {
        return true;
    }
    return a.type === 'clickComponent' && typeof a.componentId === 'number' && modalClosingComponents().has(a.componentId);
}
// Ticks the player must stand with no animation before an interaction that is not an attack counts as ended.
export const IDLE_TICKS = 6;
// A pickup ends when the item count in the pack goes up, or when the player has stood idle for this many ticks.
export const PICKUP_IDLE_TICKS = 2;
// The same while the item still lies on its tile. A live client can show the walk of the click 3 ticks after the click.
// A prayer button in that gap clears the pickup on the server, and the SDK waits 25 ticks before it reports a failure.
export const PICKUP_IN_VIEW_IDLE_TICKS = 4;
export const itemInView = (st: any, id: number | undefined, x: number | undefined, z: number | undefined): boolean =>
    (st?.groundItems ?? []).some((g: any) => g.id === id && g.x === x && g.z === z);

export const held = (st: any, id: number): number => countWhere((st?.inventory ?? []), (i: any) => i.id === id);

// Skill actions that a second click on the same rock, tree or fishing spot does not start again: their timer is the
// player variable %action_delay, which a click sets only when it is in the past (skill_mining/scripts/mining.rs2:76,
// skill_woodcutting/scripts/woodcut.rs2:55, skill_fishing/scripts/fishing_spots/freshfish.rs2:37 and each other file
// of that folder). The guard treats them like an attack: it flicks, then sends the click again.
// The guard leaves auto-retaliate on during these actions. A hit with auto-retaliate on sets %action_delay to 2 ticks
// ahead when it is in the past (skill_combat/scripts/player/auto_retaliate.rs2), and the next click on a rock then
// rolls after those 2 ticks, not after the full rate of the pickaxe. Measured on `extra:guard-mine` at seeds 1 to 3,
// 25 iron ore: auto-retaliate off takes 263, 280 and 272 ticks against 265, 281 and 252 with a rune pickaxe, and 392,
// 400 and 392 against 333, 356 and 314 with a bronze pickaxe at Mining 15. Willows with a bronze axe under dark wizards
// (`extra:guard-chop-wizard`, 12 logs): 409, 473 and over 500 ticks against 454, 450 and 362. Net fishing beside a scorpion
// (`extra:guard-fish-scorpion`, 12 fish): 95, 110 and 100 ticks against 100, 106 and 103.
const REPEATABLE = /^(mine|chop[- ]down|chop|hack)$/i, FISHING_SPOT = /^fishing spot$/i;

// A click on a fishing spot is different: it does something on three ticks of the timer only. With the timer in the
// past it starts the timer at 4 ticks and goes on; one tick later (timer at 3) it casts and hands over to the hidden
// option that rolls for the fish when the timer ends; on each other tick it does nothing and the fishing stops
// (skill_fishing/scripts/fishing_spots/saltfish.rs2 `attempt_fish_shrimp`, and the same in each file of that folder).
// The server refuses the hidden option from a client (engine OpNpcHandler.ts). So during fishing the guard flicks
// and clicks on two ticks of a cycle of FISH_CYCLE ticks only: on the tick that starts the timer and on the next
// one. The roll on tick 4 runs with no input, and the next cycle starts on tick 5, the longest gap the drain timer
// allows. With 3 or 4 prayers on, the two-tick flick needs a start each 4 ticks, which no 5-tick cycle has: the guard
// then keeps the prayer points and loses most rolls.
// A cycle whose first click comes on the roll tick stays there: the second click then starts the timer, and the
// next first click is on the roll tick again. A click on a river spot (freshfish.rs2) on that tick takes the place
// of the roll, so no fish comes. Three rules move the cycle to the right tick. The state shows the game's message
// for the cast (FISH_START) two ticks after the click that started the timer: that click is the start of the cycle.
// The state shows more Fishing experience one tick after a roll: that tick starts a cycle. With no such message
// seen yet, after FISH_DRY cycles with no catch one cycle has a third click on its third tick, and the cycles
// after it start one tick later.
const FISH_CYCLE = 5, FISH_DRY = 4;
const FISH_START = /^You (cast out your|start Harpooning|lower the Karambwan|attempt to catch (a Lobster|an eel))/;
// The level-up message (content levelup/configs/levelup.dbrow). A prayer button closes it, which costs the script nothing.
const LEVEL_UP = /^Congratulations, you just advanced/;

// The open dialog is the level-up message: prefer live client dialog text when available (avoiding
// LiteClient.captureDialogToHistory skipping repeated identical levelup chatModalIds), otherwise fall back
// to recentDialogs gated by dialogOpenedAt so stale level-ups never mask newly opened cutscene dialogs.
export function levelUpDialog(st: any, openedAt = -Infinity, client?: unknown): boolean {
    if (!st?.dialog?.isOpen) return false;
    const getText = (client as { getDialogText?: () => unknown } | undefined)?.getDialogText;
    if (typeof getText === 'function') {
        const live = getText.call(client);
        if (Array.isArray(live) && live.length > 0) return LEVEL_UP.test(live.map(String).join(' ').trim());
    }
    let newest: any = null;
    for (const entry of st.recentDialogs ?? []) if (!newest || entry.tick >= newest.tick) newest = entry;
    if (!newest || newest.tick < openedAt - 1) return false;
    return LEVEL_UP.test((newest.text ?? []).join(' ').trim());
}

export function windowOpen(st: any, dialogOpenedAt = -Infinity, client?: unknown): boolean {
    const other = Boolean(st.interface?.isOpen || st.modalOpen || isServiceWindowOpen(st));
    return other || (!!st.dialog?.isOpen && !levelUpDialog(st, dialogOpenedAt, client));
}

export function targetDistance(a: Action, st: any): number {
    const p = st?.player;
    if (!p || typeof p.worldX !== 'number' || typeof p.worldZ !== 'number') return 0;
    if ((a.type === 'interactLoc' || a.type === 'useItemOnLoc' || a.type === 'pickupItem' || a.type === 'interactGroundItem') && typeof a.x === 'number' && typeof a.z === 'number') {
        return Math.max(Math.abs(p.worldX - a.x), Math.abs(p.worldZ - a.z));
    }
    if (a.type === 'interactNpc' && typeof a.npcIndex === 'number') {
        const n = (st?.nearbyNpcs ?? []).find((x: any) => x.index === a.npcIndex);
        if (n) {
            const x = n.tileX ?? n.x, z = n.tileZ ?? n.z, size = n.size ?? 1;
            if (typeof x === 'number' && typeof z === 'number') {
                return Math.max(0, x - p.worldX, p.worldX - (x + size - 1), z - p.worldZ, p.worldZ - (z + size - 1));
            }
            if (typeof n.distance === 'number') return n.distance;
        }
    }
    return 0;
}

// LiteClient `interactNpc`/`interactPlayer`/`interactLoc`/`useItemOnLoc`/`pickupItem` emit MOVE_OPCLICK + OP (2 USER_EVENTs)
// whenever the player is not yet in reach of the target.
export function actionInputCost(a: Action, st: any): number {
    if (a.type === 'interactNpc') {
        const p = st?.player;
        if (p?.combat?.targetType === 'npc' && p.combat.targetIndex === a.npcIndex) return 1;
        return targetDistance(a, st) > 1 ? 2 : 1;
    }
    if (a.type === 'interactPlayer') return 2;
    if (a.type === 'interactLoc' || a.type === 'useItemOnLoc') return targetDistance(a, st) > 1 ? 2 : 1;
    if (a.type === 'pickupItem' || a.type === 'interactGroundItem') return targetDistance(a, st) > 0 ? 2 : 1;
    return 1;
}

export function skillTarget(a: Action, st: any): boolean {
    if (a.type === 'interactNpc') {
        const spot = (st?.nearbyNpcs ?? []).find((n: any) => n.index === a.npcIndex);
        return !!spot && FISHING_SPOT.test(spot.name ?? '') && (spot.optionsWithIndex ?? []).some((op: any) => op.opIndex === a.optionIndex);
    }
    if (a.type !== 'interactLoc') return false;
    // Elemental Workshop rock (3403) is a one-shot quest trigger that runs p_delay(3) to spawn an Earth Elemental
    // rather than repeating on %action_delay; resending OpLoc on prayer flicks is refused while delayed.
    if (a.locId === 3403) return false;
    const loc = (st?.nearbyLocs ?? []).find((l: any) => l.id === a.locId && l.x === a.x && l.z === a.z);
    // Mort'ton repair repeats through p_oploc(3). Only restore the original
    // interaction while that exact wall level still occupies this tile.
    const temple = loc && loc.id >= 4068 && loc.id <= 4089;
    return !!loc && (loc.optionsWithIndex ?? []).some((op: any) => op.opIndex === a.optionIndex &&
        (REPEATABLE.test(op.text ?? '') || (temple && /^repair$/i.test(op.text ?? ''))));
}

export function isPickpocketAction(a: Action | undefined, st: any): boolean {
    if (!a || a.type !== 'interactNpc' || typeof a.npcIndex !== 'number') return false;
    const n = (st?.nearbyNpcs ?? []).find((x: any) => x.index === a.npcIndex);
    return !!n && (n.optionsWithIndex ?? []).some((op: any) => op.opIndex === a.optionIndex && /^Pickpocket$/i.test(op.text));
}

export function isDyingAttackClick(a: Action, st: any): boolean {
    if (a.type !== 'interactNpc') return false;
    const n = (st?.nearbyNpcs ?? []).find((n: any) => n.index === a.npcIndex);
    return !!n && npcDead(n, st) && (n.optionsWithIndex ?? []).some((op: any) => op.opIndex === a.optionIndex && /^Attack$/i.test(op.text));
}

export function createFishingSync() {
    // The tick of the click that started the fishing cycle in progress: a click of the script or of the guard.
    let fishAt = -Infinity, fishXp = -1, fishDry = 0, fishShift = false, fishSeen = -1, fishSynced = false, fishExtra = -1, fishIdx = -1;
    let lastStatVer = -1;
    let lastMsgs: unknown = null, lastMsgLen = -1, lastMsgHead: unknown = null, lastMsgTail: unknown = null;

    const markStart = (now: number) => { fishAt = now; };
    const isSecondTick = (now: number) => now - fishAt === 1;

    // True on the tick the state shows more Fishing experience than on the tick before.
    const fishCaught = (st: any, client?: unknown): boolean => {
        const c = client as { statVersion?: unknown; statXP?: ArrayLike<number> } | null | undefined;
        const statVer = typeof c?.statVersion === 'number' ? c.statVersion : -1;
        if (statVer >= 0 && statVer === lastStatVer && fishXp >= 0) return false;
        let xp: number;
        if (hasLazyOwnGetter(st, 'skills') && c?.statXP && c.statXP.length > 10) {
            xp = c.statXP[10] || 0;
        } else {
            const skills = st.skills;
            let k = fishIdx >= 0 ? skills?.[fishIdx] : undefined;
            if (k?.name !== 'Fishing') {
                k = undefined;
                if (skills) for (let i = 0; i < skills.length; i++) if (skills[i]?.name === 'Fishing') { fishIdx = i; k = skills[i]; break; }
            }
            xp = k?.experience ?? -1;
        }
        if (statVer >= 0 && xp >= 0) lastStatVer = statVer;
        const more = fishXp >= 0 && xp > fishXp;
        fishXp = xp;
        if (more) fishDry = 0;
        return more;
    };

    const observeTick = (st: any, now: number, isFishing: boolean, client?: unknown): boolean => {
        const caught = fishCaught(st, client);
        let cast = false;
        const msgs = st.gameMessages;
        if (msgs?.length) {
            const len = msgs.length;
            const head = msgs[0];
            const tail = msgs[len - 1];
            if (msgs !== lastMsgs || len !== lastMsgLen || head !== lastMsgHead || tail !== lastMsgTail) {
                lastMsgs = msgs; lastMsgLen = len; lastMsgHead = head; lastMsgTail = tail;
                for (let i = 0; i < len; i++) {
                    const m = msgs[i], t = m.tick ?? -1;
                    if (t <= fishSeen) continue;
                    if (isFishing && !cast && isGameText(m) && FISH_START.test(m.text ?? '')) cast = true;
                    fishSeen = t;
                }
            }
        }
        if (cast && isFishing) {
            // A start that moves later leaves 5 ticks from the last flick to the next cycle. One more flick and click
            // on tick 3 fills that gap; on a sea spot it costs the roll of this cycle.
            if (now - 2 > fishAt) fishExtra = now + 1;
            fishSynced = true; fishShift = false; fishAt = now - 2;
        }
        return caught;
    };

    // True on a tick of the fishing cycle that has a flick and a click.
    const shouldFlick = (now: number, caught: boolean, flickAt: number): boolean => {
        const tick = now - fishAt;
        if (caught || tick >= FISH_CYCLE) {
            if (!caught && !fishSynced && ++fishDry > FISH_DRY) { fishDry = 0; fishShift = true; }
            fishAt = now;
            return true;
        }
        if (now === fishExtra) return true;
        // No cycle tick came in time (a window was open on it, or the start moved): a flick and a click now cost at
        // most one roll, and a flick that comes late costs a prayer point.
        if (tick !== 1) return now - flickAt >= FISH_CYCLE - 1;
        if (fishShift) { fishShift = false; fishAt = now; }
        return true;
    };

    return { markStart, isSecondTick, observeTick, shouldFlick };
}

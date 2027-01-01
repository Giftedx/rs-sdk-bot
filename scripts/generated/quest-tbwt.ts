// Tai Bwo Wannai Trio from preset quest_tbwt (at Timfraku's ladder, Tai Bwo Wannai; every skill 99; Jungle Potion done;
// the tradeable kit from a helper). Reward: 2 QP, 2,000 coins (quests/quest_tbwt/scripts/quest_tbwt.rs2:265-269).
// Route, stage signals and dialogue answers are adapted from rs-stun-toolkit `q-tai-bwo-wannai-trio.ts` (MIT,
// research/stun-toolkit-LICENSE.txt), which passed 3 of 3 seeded chaos runs in their lockstep sim (1468-1509 ticks).
// %tbwt_main (varp 320) 3 started, 4 all brothers; brother completion is checked only inside the Tiadeche, Tamayu and
// Tinsay "complete" labels (quest_tbwt.rs2:35-40), so the last of those three finishes after Lubufu. Our SDK reads no
// varps, so every step gates on items, position and dialogue text.
//  - Timfraku (level 1 of his hut, ladder 1747 at 2782,3087): "Trufitus sent me." needs Jungle Potion (tbwt_timfraku.rs2:51).
//  - Tamayu: the vow, then a watched hunt (a cutscene off the map, z > 4000); only then he takes the agility potion and a
//    karambwan-poisoned spear (tbwt_tamayu.rs2:58-132); the killing hunt; he skins a monkey corpse (:32-57).
//  - Kp spear: raw karambwan on a fire comes out poorly cooked before the final reward (cooking.rs2:36-50), the pestle
//    makes poisonous paste, the paste goes on the iron spear (weapon_poison.rs2:10-13).
//  - Monkey corpse: a monkey killed after the start drops one; it dodges melee (monkey.rs2:97-170), so the bow or Fire
//    Strike.
//  - Tiadeche (2905,3115) lives east of the river (river log 2907,3049): the loaded vessel, "No", and he
//    asks for a manual (tbwt_tiadeche.rs2:65-164); later the manual from Tinsay completes him.
//  - Lubufu (2770,3169): two talks, 20 raw karambwanji (small net, Holy Lake), three questions, apprentice
//    (tbwt_lubufu.rs2:148-368).
//  - Tinsay (2765,2977, Cairn Isle over the climbing rocks): banana rum, the seaweed sandwich, the marinated burnt jogre
//    bones, then the vessel for the manual (tbwt_tinsay.rs2). Burnt jogre bones: Superheat Item on jogre bones
//    (tbwt_jogre_bones.rs2:13-23); karambwanji paste on them, then the fire (cooking 30).
//  - Karamja rum is untradeable and sold by Zambo (karamja.inv:10). The glory rubs to Karamja 2918,3176
//    (amulet_of_glory.rs2, 0_45_49_38_40).
import { CHOICE_ROOTS, CONTINUE_ROOTS, createBurstPageRecorder, openQuest, readQuestJournalStage } from './quest-lib';
import { leaveJogreCave } from './jogre-cave';
import { componentId } from '../../packages/core/src/logout';
import { ARROWS, BOWS, rangedKit } from '../../packages/core/src/gather';
import { canSessionLootGroundItem, isOwnKillLootBlockedResult } from '../../packages/core/src/loot';
import { tbwtRawKarambwanWant } from '../../packages/workers/src/quest/tbwt-karambwan';
import { fireMeleeWeapon } from '../../packages/workers/src/quest/sweep-plan';
import { loadTravel } from '../../packages/core/src/travel';
import { walkRoute } from '../../packages/core/src/walk';
import { TBWT_LATE, TBWT_MID, TBWT_PENINSULA_COINS, tbwtLost, tbwtLubufuStage } from '../../packages/workers/src/quest/resume';
import type { Session } from '../../packages/core/src/inprocess';

/**
 * Keeps our active combat target while it lives; else picks the nearest reachable, uncontested, living NPC matching
 * `pred`. A free NPC nearer than the target must not take the next click: the click ends the current fight.
 */
export function selectUncontestedTbwtNpc<T extends { index: number; distance?: number; reachable?: boolean; inCombat?: boolean; hp?: number | null }>(
    npcs: readonly T[],
    pred: (npc: T) => boolean,
    myTargetIndex: number | undefined,
    skipUntil: ReadonlyMap<number, number>,
    nowTick: number,
): T | undefined {
    const free = npcs.filter(n =>
        pred(n)
        && n.hp !== 0
        && n.reachable !== false
        && (!n.inCombat || n.index === myTargetIndex)
        && (skipUntil.get(n.index) ?? 0) <= nowTick);
    return free.find(n => n.index === myTargetIndex) ?? free.sort((a, b) => (a.distance ?? 999) - (b.distance ?? 999))[0];
}

/**
 * The 9 hobgoblin_unarmed spawns of the Crafting Guild peninsula (maps/m45_50.jm2, m45_51.jm2) lie on a line from
 * 2905,3295 to 2920,3266. From this tile each spawn is 15 tiles or nearer, inside the 20-tile target range; from the
 * north end (2908,3290) the 2 south spawns are not.
 */
/**
 * The Cairn Isle rocks move the bot 4 tiles west in two forced steps of 2 (zqclimbingrocks, quest_zombiequeen.rs2
 * oploc1). The climb is over only at the end of the second step; a fall (stat_random) moves the bot back to its start.
 * HaggisIron plan-66 (live) took the middle tile (2793 from 2795) as the end, clicked the 2792 rock from the west side
 * and climbed back east: 4 round trips, then "cairn climb".
 */
export function cairnClimbState(x0: number, x: number, fell: boolean): 'climbed' | 'fell' | 'moving' {
    if (x <= x0 - 4) return 'climbed';
    return fell ? 'fell' : 'moving';
}

export const TBWT_PENINSULA_HOBS = { x: 2912, z: 3280 } as const;

/** Cairn Isle, its log bridge and the foot of the climbing rocks: the tiles that no walk from the shore reaches. */
export function onCairnIsle(x: number, z: number): boolean {
    if (x < 2755 || x > 2792) return false;
    return (x <= 2775 && z >= 2965 && z <= 2992) || (z >= 2978 && z <= 2980) || (x >= 2787 && z >= 2976 && z <= 2982);
}

/**
 * The log line for a spear first seen on the ground at the hobgoblins. `own` is the loot guard's verdict on that tick:
 * false means no own kill or own drop covers the pile, so the run leaves it (another player's drop).
 */
export function tbwtDropLine(g: { id: number; x: number; z: number; distance?: number }, tick: number, own: boolean, at: { x: number; z: number }): string {
    return `[TBWT_DROP] id=${g.id} at=${g.x},${g.z} tick=${tick} dist=${g.distance ?? -1} me=${at.x},${at.z} own=${own}`;
}

/**
 * The Holy Lake karambwanji the pack must hold after the jogre bones are pasted, and how many of them it has no slot
 * for. With no empty vessel the pack keeps the 20 that Lubufu takes; the one for the paste is caught on top of them.
 * With the vessel only the paste needs one.
 */
export function trioLakeKji(o: { hasVessel: boolean; pasted: boolean; kji: number; invLength: number }): { need: number; noRoom: number } {
    const need = o.hasVessel ? (o.pasted ? 0 : 1) : 20;
    const noRoom = o.pasted ? Math.max(0, need - o.kji - (28 - o.invLength)) : 0;
    return { need, noRoom };
}

/**
 * What the pack drops once the bones are marinated on the village fire. The pestle and mortar goes only when Holy Lake
 * follows, whose 20 karambwanji need its slot. With the vessel in the pack no lake follows and the pack stays at 16 slots
 * or fewer (hosted probe 51773164176), so the account keeps the tool: its weapon poison needs one (weapon-poison.ts).
 */
export function tbwtMarinadeDrops(hasVessel: boolean): number[] {
    return hasVessel ? [ITEM.net, ITEM.kji] : [ITEM.pestle];
}

/**
 * After the monkey the bow leaves the hand, for the blade of the pack or else the staff. The next quests fight with what is
 * worn, and the sweep brings 15 arrows: the ghasts of Nature Spirit emptied the quiver (hosted run 51788073570, seeds 7, 8
 * and 9). Throne of Miscellania gives this bow to Astrid, and it buys another while this one is worn.
 */
export async function tbwtPutBowAway(shot: boolean, wieldBlade: () => Promise<boolean>, wieldStaff: () => Promise<void>): Promise<void> {
    if (shot && !await wieldBlade()) await wieldStaff();
}

/** Whether Step 5 (Holy Lake fishing + pasting) is still needed after Step 2. */
export function tbwtNeedsHolyLakeStep(o: { hasVessel: boolean; hasMarinade: boolean; hasJogrePaste: boolean }): boolean {
    return !o.hasVessel || (!o.hasMarinade && !o.hasJogrePaste);
}

/**
 * Only run `buyRumAndSlice()` right before Lubufu when the hobgoblin spear loop just returned to Musa Point's banana
 * tree; otherwise Lubufu (`2770,3170`) is 154 tiles from the banana tree vs 332 from the Pothole Dungeon.
 */
export function tbwtBuyRumBeforeLubufu(usedPeninsula: boolean): boolean {
    return usedPeninsula;
}

/**
 * The knife goes home when the pack has 4 slots to spare: the pack holds one item more than here at most. With a log it
 * cuts the swing of a bronze pickaxe from 9 ticks to 3 (gather/execute.ts), and the nails for In Search of the Myreque
 * need 24 ores (morytania-prep.ts).
 */
export const tbwtKeepsKnife = (packItems: number): boolean => packItems <= 24;

export { TBWT_PENINSULA_COINS };

/**
 * Buy the rum before the spear hunt only when the run does not sail from Musa Point for a spear: the customs officer takes
 * the rum, also with the banana in it, and ends the talk with no passage (customs_officer.rs2 customs_search). The trip
 * back lands beside Zambo.
 */
export const tbwtBuyRumBeforeSpear = (o: { spear: boolean; coins: number }): boolean => o.spear || o.coins < TBWT_PENINSULA_COINS;

/**
 * How a live run leaves Karamja for the hobgoblins of the peninsula. With the runes of Falador Teleport it lands about 110
 * tiles from them. The walk to the pier of Musa Point casts a teleport too when that is shorter, but then it sails back to
 * Karamja only to sail out again, and no coins are left for the ship home. So the ship keeps the law runes in the pack.
 */
export const tbwtSpearTrip = (o: { live: boolean; onKaramja: boolean; teleport: boolean }): 'ship' | 'straight' =>
    o.live && o.onKaramja && !o.teleport ? 'ship' : 'straight';

// A shrimp can fill the last slot before the loop gets a chance to drop it.
export const tbwtBaitRoom = (slots: number, shrimp: number, limit: number) => slots - shrimp < limit;

/** Keep 1 leftover karambwanji after Lubufu so Step 2 pastes and marinates the burnt jogre bones on the same fire. */
export function tbwtPostLubufuKjiKeep(o: { hasMarinade: boolean; hasJogrePaste: boolean }): number {
    return o.hasMarinade || o.hasJogrePaste ? 0 : 1;
}

/** Loop-relative tick budget for Holy Lake karambwanji fishing (independent of prior hobgoblin spear RNG). */
export const TBWT_LAKE_KJI_BUDGET_TICKS = 600;

/** Deadline tick for the Holy Lake karambwanji loop, relative to loop entry rather than quest start. */
export function trioLakeKjiDeadline(startTick: number, budgetTicks = TBWT_LAKE_KJI_BUDGET_TICKS): number {
    return startTick + budgetTicks;
}

const ITEM = {
    rawK: 3142, poorK: 3146, burntK: 3148, pPaste: 3153, pestle: 233, spear: 1239, kpSpear: 3171, agility: 3032, net: 303,
    jogre: 3125, burntJogre: 3127, jogrePaste: 3128, marinade: 3130, kji: 3150, kjiPaste: 3155, shrimp: 317,
    corpse: 3166, skin: 3167, seaweed: 401, sandwich: 3168, bananaRaw: 1963, banana: 3162, rum: 431, bananaRum: 3164,
    loaded: 3159, vessel: 3157, manual: 3161, coins: 995, mind: 558, fire: 554, air: 556, nature: 561,
    knife: 946, tinderbox: 590, staffFire: 1387, law: 563,
};
// The melee weapon for the jogres and the hobgoblins: 'worn' when one is worn, else the one to wield from the pack, else
// undefined. It is the weapon that the sweep takes from the bank (sweep-plan.ts fireMeleeWeapon). A fixed list of ids
// left out the adamant sword that the sweep took: HaggisIron plan-66 stood 154 ticks at the jogre spawn (2834,9513) with
// the sword in the pack, and the stage stopped on STALL_HIGH_IDLE.
export function tbwtMeleeChoice(pack: readonly { id: number; count?: number }[], worn: readonly { id: number; count?: number }[],
    level: (skill: string) => number): 'worn' | number | undefined {
    const items = (l: readonly { id: number; count?: number }[]) => l.map(i => ({ id: i.id, count: i.count ?? 1 }));
    if (fireMeleeWeapon(items(worn), level) !== undefined) return 'worn';
    // Tamayu takes the poisoned spear from the pack. Keep it there when the bow comes off.
    return fireMeleeWeapon(items(pack.filter(i => !KP_SPEARS.includes(i.id))), level);
}

const SPEARS = [1239, 1241, 1243, 1245, 1247];
const KP_SPEARS = [3171, 3172, 3173, 3174, 3175, 3176];
const POTHOLE = { id: 2584, x: 2824, z: 3118 };
const GLORY = [1712, 1710, 1708, 1706];
const LADDER = { id: 1747, x: 2782, z: 3087 };
const LADDER_TOP = { id: 1746, x: 2782, z: 3087 };
const FIRE = { id: 2732, x: 2789, z: 3048 };
const T = {
    ladder: { x: 2782, z: 3086 }, fire: { x: 2789, z: 3047 }, monkeys: { x: 2833, z: 3030 }, tamayu: { x: 2844, z: 3042 },
    lake: { x: 2797, z: 3012 }, tiadeche: { x: 2905, z: 3115 }, zambo: { x: 2925, z: 3143 }, lubufu: { x: 2770, z: 3170 },
    banana: { x: 2918, z: 3161 }, tinsay: { x: 2765, z: 2977 }, seaweed: { x: 2807, z: 3129 },
};
const CLIMB = { id: 2231, x: 2794, z: 2979 };
const CLIMB_FALL = /you fall and hurt yourself/i;            // zqclimbingrocks (quest_zombiequeen.rs2:519-559)
const WIND_STRIKE = componentId('magic:wind_strike');
const FIRE_STRIKE = componentId('magic:fire_strike');
const WIND_BOLT = componentId('magic:wind_bolt');
const SUPERHEAT = componentId('magic:superheat_item');

// Both hunts start at the same cutscene spawn. Once there, Tamayu is an actor,
// and a closed chat box during p_delay is no reason to send another talk.
export async function watchTamayuHunt(
    q: Pick<Awaited<ReturnType<typeof openQuest>>, 'talk' | 'pos' | 'converse' | 'dialogOpen' | 'fail'>,
    assessment?: () => boolean,
): Promise<void> {
    const label = assessment ? 'tamayu 2' : 'tamayu 3';
    const options = assessment ? [/when will you succeed/i, /^yes$/i] : [/take me on your next hunt/i];
    await q.talk(label, /^tamayu$/i, options, () => {
        const p = q.pos();
        return p?.worldX === 2520 && p.worldZ === 4568;
    }, T.tamayu, 120);
    const returned = await q.converse([], () => {
        const p = q.pos();
        if (!p || q.dialogOpen()) return false;
        if (!assessment) return p.worldX === 2848 && p.worldZ === 3039;
        return Math.max(Math.abs(p.worldX - T.tamayu.x), Math.abs(p.worldZ - T.tamayu.z)) <= 9 && assessment();
    }, 120);
    if (!returned) await q.fail(`${label}: no hunt return`);
}

/**
 * The Holy Lake catch of the early Lubufu part: every free slot but the one for the seaweed on the way north. Lubufu takes
 * 20; the rest bait the karambwan, load Tiadeche's vessel and paste the jogre bones.
 */
export function tbwtEarlyCatch(o: { invLength: number; hasSeaweed: boolean }): number {
    return Math.max(0, 28 - o.invLength - (o.hasSeaweed ? 0 : 1));
}

/**
 * `until: 'lubufu'` runs only the lake, Timfraku's start and Lubufu, on the caller's session. The potion step walks from
 * Shilo to Brimhaven past all three with a near-empty pack; the quest's own pack holds 13 of the 25 karambwanji, so it
 * walks the lake and Lubufu twice.
 */
export async function runTbwt(opts: { session?: Session; until?: 'lubufu' } = {}): Promise<void> {
const until = opts.until ?? process.env.TBWT_UNTIL;
const early = until === 'lubufu';
const q = await openQuest({ session: opts.session, cap: Number(process.env.CAP ?? 15000), burst: true });
try {
    let questDone = false;
    const off = q.s.onTick(() => { if (q.msgCount(/quest complete|completed the.*tai bwo wannai/i) > 0) questDone = true; });
    const x = () => q.pos()?.worldX ?? 0;
    const z = () => q.pos()?.worldZ ?? 0;
    // Dialogue text with a mark: capture both burst-rendered IF_SETTEXT pages and open-tick fallbacks.
    const texts: string[] = [];
    let lastTickText = '';
    const lite: any = (q.s as any).client;
    // The text hook stays on the client after a run, so it sends each page to the sink of the run in progress: the early
    // Lubufu part and the quest use one session.
    const chatRoots = new Set([...CONTINUE_ROOTS, ...CHOICE_ROOTS]);
    if (lite) lite.__stepPageSink = createBurstPageRecorder(chatRoots, joined => { texts.push(joined); lastTickText = joined; });
    if (lite && typeof lite.ifMutable === 'function' && !lite.__stepPageHook) {
        lite.__stepPageHook = true;
        const prevMutable = lite.ifMutable;
        lite.ifMutable = function (id: number) {
            const com: any = prevMutable.call(this, id);
            if (com && !com.__stepText) {
                const desc = Object.getOwnPropertyDescriptor(com, 'text');
                let v = com.text;
                Object.defineProperty(com, 'text', {
                    configurable: true,
                    enumerable: true,
                    get: () => (desc?.get ? desc.get.call(com) : v),
                    set: (x: any) => {
                        if (desc?.set) desc.set.call(com, x);
                        else v = x;
                        lite.__stepPageSink?.(id, com.layerId, x);
                    },
                });
                com.__stepText = true;
            }
            return com;
        };
    }
    const offTexts = q.s.onTick(() => {
        const d: any = q.s.sdk.getDialog();
        const t = d?.isOpen ? [d.text ?? '', ...(d.allComponents ?? []).map((c: any) => c.text ?? '')].filter(Boolean).join(' ') : '';
        if (t && t !== lastTickText) { texts.push(t); lastTickText = t; }
        for (const m of (q.st()?.gameMessages ?? []).slice(-3)) { const k = `#${m.tick}:${m.text}`; if (!texts.includes(k)) texts.push(k); }
    });
    const mark = () => texts.length;
    const seen = (re: RegExp, m: number) => texts.slice(m).some(t => re.test(t));
    const glory = () => q.inv().find((i: any) => GLORY.includes(i.id));
    const drop = async (label: string, keep: Set<number>) => {
        for (let i = 0; i < 40; i++) {
            const it = q.inv().find((e: any) => !keep.has(e.id));
            if (!it) return;
            await q.guard(label);
            await q.s.direct({ type: 'dropItem', slot: it.slot, reason: 'SDK' });
            await q.waitTicks(1);
        }
        if (q.inv().some((e: any) => !keep.has(e.id))) console.log(`WARN drop ${label}`);
    };
    const dropIds = (label: string, ids: number[]) => drop(label, new Set(q.inv().map((e: any) => e.id).filter((id: number) => !ids.includes(id))));
    const dropExcess = async (label: string, id: number, keepCount: number) => {
        for (let i = 0; i < 40 && q.cnt(id) > keepCount; i++) {
            const it = q.inv().find((e: any) => e.id === id);
            if (!it) return;
            await q.guard(label);
            await q.s.direct({ type: 'dropItem', slot: it.slot, reason: 'SDK' });
            await q.waitTicks(1);
        }
    };
    // Use an item on an npc, then answer its dialogue until ok().
    const give = async (label: string, item: number, re: RegExp, at: { x: number; z: number }, pats: RegExp[], ok: () => boolean, ticks = 60) => {
        if (!q.npc(re)) await q.walk(`${label} approach`, [{ ...at, tol: 4 }]);
        for (let i = 0; i < 4 && !ok(); i++) {
            await q.guard(label);
            if (i > 0) q.stats.retries++;
            if (!q.dialogOpen() && q.has(item)) {
                const n = q.npc(re);
                if (n) await q.useOnNpc(item, n);
                await q.waitUntil(() => q.dialogOpen() || ok(), 20);
            }
            await q.converse(pats, () => ok() && !q.dialogOpen(), ticks);
        }
        if (!ok()) await q.fail(`give ${label}`);
    };
    const heldSpear = () => SPEARS.find(id => q.has(id));
    const heldKpSpear = () => KP_SPEARS.find(id => q.has(id));
    const hasWorn = (id: number) => (q.s.sdk.getEquipment?.() ?? []).some((e: any) => e.id === id);
    const hasFire = () => hasWorn(ITEM.staffFire) || q.cnt(ITEM.fire) >= 3;
    const ensureFireStaff = async () => {
        if (!hasWorn(ITEM.staffFire) && q.has(ITEM.staffFire)) {
            const stf = q.inv().find((i: any) => i.id === ITEM.staffFire);
            if (stf) {
                await q.s.bot.equipItem(stf);
                await q.waitUntil(() => hasWorn(ITEM.staffFire), 5);
            }
        }
    };
    const blockedLootUntil = new Map<string, number>();
    const lootKey = (g: any) => `${g.id}:${g.x}:${g.z}`;
    const canLootDrop = (g: any) => (blockedLootUntil.get(lootKey(g)) ?? 0) <= q.T() && canSessionLootGroundItem(q.s, g);
    const tryPickup = async (g: any, got: () => boolean, waitTicksMax: number): Promise<boolean> => {
        const res = await q.s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: g.id, reason: 'SDK' });
        if (isOwnKillLootBlockedResult(res)) {
            blockedLootUntil.set(lootKey(g), q.T() + 40);
            return false;
        }
        await q.waitUntil(
            () => got() || !(q.st()?.groundItems ?? []).some((it: any) => it.id === g.id && it.x === g.x && it.z === g.z),
            waitTicksMax,
        );
        return got();
    };
    const gloryKaramja = async (label: string) => {
        const g = glory();
        if (!g) return;
        const op = (g.optionsWithIndex ?? []).find((o: any) => /rub/i.test(o.text))?.opIndex ?? 4;
        const x0 = x(), z0 = z();
        await q.step(label, async () => {
            const h = glory();
            if (h) await q.s.direct({ type: 'useInventoryItem', slot: h.slot, optionIndex: op, reason: 'SDK' });
            await q.converse([/^karamja/i], () => Math.max(Math.abs(x() - x0), Math.abs(z() - z0)) > 8, 8);
        }, () => Math.max(Math.abs(x() - x0), Math.abs(z() - z0)) > 8 && q.near(2918, 3176, 6), 10, 3);
    };
    // Cairn Isle: the climbing rocks from the east, the log bridge west (an Agility roll can drop the bot on the shore).
    // On Cairn Isle: set by the climb west or by the tile that a resume starts on, cleared by the climb back or a fall off
    // the log bridge (the fall washes the bot onto the main shore). Position alone does not tell: the mainland at 2781,2982 and the fire (2789,3047) are
    // west of the rocks too.
    let cairn = onCairnIsle(x(), z());
    const falls = () => q.msgCount(/you fall|fall and hurt|drag your pitiful frame|nearly drowned/i);
    let cairnFalls = falls();
    const syncCairnFall = () => {
        const f = falls();
        if (f > cairnFalls) { cairnFalls = f; cairn = false; }
        if (q.near(2781, 2982, 2)) cairn = false;
    };
    const onCairn = () => { syncCairnFall(); return cairn; };
    const walkBridge = async (label: string, bx: number, bz: number) => {
        for (let t = 0; t < 40 && onCairn() && !q.near(bx, bz, 1); t++) {
            await q.guard(label);
            syncCairnFall();
            if (!cairn) break;
            if (t % 3 === 0 || !q.pos()?.isMoving) {
                await q.s.direct({ type: 'walkTo', x: bx, z: bz, running: true, reason: 'SDK' });
            }
            await q.waitTicks(1);
            syncCairnFall();
        }
    };
    const toCairn = async (to: { x: number; z: number }) => {
        for (let k = 0; k < 8 && !q.near(to.x, to.z, 2); k++) {
            if (!onCairn()) {
                if (x() < 2792) await q.waitUntil(() => x() >= 2780 || !q.pos()?.isMoving, 6);
                await q.travel('to cairn rocks', { x: CLIMB.x + 2, z: CLIMB.z, tol: 0 });
                let climbed = false;
                for (let i = 0; i < 8 && !climbed; i++) {
                    await q.guard('cairn climb');
                    const x0 = x();
                    const falls0 = q.msgCount(CLIMB_FALL);
                    const lx = x0 > 2794 ? 2794 : 2792;
                    const r = q.findLoc((l: any) => l.id === CLIMB.id && l.x === lx) ?? { id: CLIMB.id, x: lx, z: CLIMB.z };
                    await q.opLoc(r, 1);
                    const state = () => cairnClimbState(x0, x(), q.msgCount(CLIMB_FALL) > falls0);
                    await q.waitUntil(() => state() !== 'moving', 12);
                    climbed = state() === 'climbed';
                    await q.waitTicks(1);
                }
                if (!climbed) await q.fail('cairn climb');
                syncCairnFall();
                cairn = true;
            }
            await walkBridge('cairn bridge', 2770, 2979);
            if (!onCairn()) continue;
            await q.walk('cairn isle', [{ ...to, tol: 2 }]);
        }
        if (!q.near(to.x, to.z, 2)) await q.fail('cairn walk');
    };
    const fromCairn = async () => {
        if (!onCairn()) return;
        await q.walk('to cairn bridge west', [{ x: 2770, z: 2979, tol: 1 }]);
        await walkBridge('cairn bridge back', 2791, 2979);
        if (!onCairn()) return;
        for (let i = 0; i < 6 && x() < 2795; i++) {
            await q.guard('cairn climb back');
            if (x() !== 2791 || z() !== 2979) await q.walk('cairn rocks west', [{ x: 2791, z: 2979, tol: 0 }]);
            const r = q.findLoc((l: any) => l.id === CLIMB.id && l.x === 2792 && l.z === 2979) ?? { id: CLIMB.id, x: 2792, z: 2979 };
            const falls0 = q.msgCount(CLIMB_FALL);
            await q.opLoc(r, 1);
            await q.waitUntil(() => x() >= 2795 || q.msgCount(CLIMB_FALL) > falls0, 12);
            await q.waitTicks(1);
        }
        if (x() < 2795) await q.fail('cairn climb back');
        cairn = false;
    };
    const timfraku = async (label: string, pats: RegExp[], ok: () => boolean) => {
        if (q.lvl() !== 1) {
            await q.walk(`${label} ladder`, [{ ...T.ladder, tol: 1 }]);
            await q.climb(`${label} up`, () => q.locAt(LADDER.x, LADDER.z) ?? LADDER, /climb-up/i, () => q.lvl() === 1);
        }
        await q.talk(label, /^timfraku$/i, pats, ok, T.ladder, 80);
    };

    // 0. Pack: the karambwanji later need 21 free slots, so only the kit stays.
    const FROM = early ? 0 : q.stageFrom('TBWT_FROM');
    // A resume at a late step (resume.ts TBWT_LATE): Tamayu, Tiadeche's request and Lubufu are done, so steps 1-8 do
    // not run. Live HaggisIron plan-66 stopped at the Cairn Isle climb on the way to Tinsay.
    // Tinsay writes a lost manual again for another vessel (tbwt_tinsay.rs2 opnpcu).
    const late = FROM === TBWT_LATE.tiadecheManual && !q.has(ITEM.manual) ? TBWT_LATE.tinsayManual : FROM >= TBWT_LATE.tinsayIntro ? FROM : 0;
    // A resume at a middle step (resume.ts TBWT_MID): the pack holds what steps 1-3 make, and steps 4-6 go on inside.
    const mid = FROM >= TBWT_MID.tamayuHunt && !late ? FROM : 0;
    // A death took the poisoned spear before Tamayu had it: steps 1-3 make another one from what the pack holds.
    const spearLost = mid === TBWT_MID.tamayuHunt && !KP_SPEARS.some(id => q.has(id));
    const tia = /^tiadeche$/i;
    let m = 0;
    // A bench of the Cairn Isle crossing alone (aio-bench case extra:tbwt-cairn-climb): the rocks west, Tinsay, and back.
    if (until === 'cairn') {
        await toCairn(T.tinsay);
        const there = q.near(T.tinsay.x, T.tinsay.z, 2);
        await fromCairn();
        console.log(`TBWT_CAIRN ${JSON.stringify({ tick: q.T(), there, back: x() >= 2795, falls: q.msgCount(CLIMB_FALL) })}`);
        off();
        await q.end(there && x() >= 2795, 'cairn');
        return;
    }
    const lub = /^lubufu$/i;
    const fishKji = async (targetCount: number, fullPack = 27) => {
        // The corridor walk goes straight at the lake, and Shilo Village has no way out on that side.
        if (early) await q.travel('to holy lake gather', { ...T.lake, tol: 3 });
        else await q.walk('to holy lake gather', [{ ...T.lake, tol: 3 }]);
        let lastSend = -100, lastCount = q.cnt(ITEM.kji), lastGain = q.T();
        for (let t = 0; t < 400 && q.cnt(ITEM.kji) < targetCount && tbwtBaitRoom(q.inv().length, q.cnt(ITEM.shrimp), fullPack); t++) {
            await q.guard('karambwanji gather');
            if (q.has(ITEM.shrimp)) await dropIds('shrimp gather', [ITEM.shrimp]);
            if (q.inv().length >= fullPack) break;
            // A click right after a catch gives the next one 5 ticks later, the spot's own loop 6; a click between two
            // catches stops the loop (tbwt.rs2 attempt_fish_karambwanji, fish_karambwanji).
            const caught = q.cnt(ITEM.kji) > lastCount;
            if (caught) { lastCount = q.cnt(ITEM.kji); lastGain = q.T(); }
            if (caught || (q.T() - lastGain >= 8 && q.T() - lastSend >= 8)) {
                const sp = (q.st()?.nearbyNpcs ?? []).filter((n: any) => n.id === 1174 && n.distance <= 14).sort((a: any, b: any) => a.distance - b.distance)[0];
                if (sp) { lastSend = q.T(); await q.s.direct({ type: 'interactNpc', npcIndex: sp.index, optionIndex: 1, reason: 'SDK' }); }
            }
            await q.waitTicks(1);
        }
        if (q.cnt(ITEM.kji) < 1) await q.fail(`karambwanji gather ${q.cnt(ITEM.kji)}/${targetCount}`);
    };
    if (early) await fishKji(tbwtEarlyCatch({ invLength: q.inv().length, hasSeaweed: q.has(ITEM.seaweed) }), 28);

    if (FROM < 3) {
    // 1. Timfraku: roving adventurer -> "Trufitus sent me." -> gratitude -> Yes sets %tbwt_main 3 (tbwt_timfraku.rs2:128-136).
    m = mark();
    await timfraku('timfraku start', [/roving adventurer/i, /trufitus sent me/i, /your gratitude is all/i, /^yes$/i],
        () => seen(/we shall see, bwana/i, m) && !q.dialogOpen());
    await q.climb('ladder down', () => q.locAt(LADDER_TOP.x, LADDER_TOP.z) ?? LADDER_TOP, /climb-down/i, () => q.lvl() === 0);
    q.milestone(3);
    }
    if (early && !q.has(ITEM.seaweed)) {
        // The sweep gathers a seaweed that is missing here, so a taken spawn stops nothing.
        await q.walk('to seaweed', [{ ...T.seaweed, tol: 1 }]);
        await q.waitUntil(() => (q.st()?.groundItems ?? []).some((g: any) => g.id === ITEM.seaweed && g.distance <= 6), 3);
        const weed = (q.st()?.groundItems ?? []).find((g: any) => g.id === ITEM.seaweed && g.distance <= 6);
        if (!weed || !(await tryPickup(weed, () => q.has(ITEM.seaweed), 8))) console.log('NOTE tbwt early: no seaweed at the spawn');
    }

    const buyRumAndSlice = async () => {
        if (!q.has(ITEM.banana) && !q.has(ITEM.bananaRum)) {
            await q.walk('to banana tree', [{ ...T.banana, tol: 3 }]);
            await q.step('pick banana', () => {
                const tr = q.findLoc((l: any) => /banana tree/i.test(l.name ?? ''));
                return tr ? q.opLoc(tr, 1) : q.waitTicks(1);
            }, () => q.has(ITEM.bananaRaw), 10, 4);
            await q.step('slice banana', () => q.useOnItem(ITEM.knife, ITEM.bananaRaw), () => q.has(ITEM.banana), 6, 3);
            if (!tbwtKeepsKnife(q.inv().length)) await dropIds('drop knife', [ITEM.knife]);
        }
        if (!q.has(ITEM.bananaRum)) {
            await q.walk('to zambo', [{ x: T.zambo.x + 1, z: T.zambo.z, tol: 2 }]);
            for (let i = 0; i < 3 && !q.has(ITEM.rum); i++) {
                await q.guard('rum');
                const o = await q.s.bot.openShop(/^zambo$/i);
                if (!o.success) { await q.waitTicks(2); continue; }
                await q.s.bot.buyFromShop(/karamjan? rum/i, 1);
            }
            await q.s.bot.closeShop();
            if (!q.has(ITEM.rum)) await q.fail('no rum');
            await q.step('banana rum', () => q.useOnItem(ITEM.rum, ITEM.banana), () => q.has(ITEM.bananaRum), 6, 3);
        }
    };

    const level = (skill: string) => q.s.sdk.getSkill?.(skill)?.baseLevel ?? 1;
    const equipMelee = async () => {
        const pick = tbwtMeleeChoice(q.inv(), q.s.sdk.getEquipment?.() ?? [], level);
        if (pick === 'worn') return true;
        const w = pick === undefined ? undefined : q.inv().find((i: any) => i.id === pick);
        if (!w) return false;
        await q.s.bot.equipItem(w);
        await q.waitUntil(() => hasWorn(w.id), 5);
        return hasWorn(w.id);
    };
    // The melee weapons in the pack, kept by the trims: a weapon is kept at any level.
    const meleeInPack = (): number[] => q.inv().filter((i: any) => fireMeleeWeapon([{ id: i.id, count: 1 }], () => 99) !== undefined).map((i: any) => i.id);
    const prayPts = () => q.st()?.prayers?.prayerPoints ?? 0;

    const jogreBones = async () => {
        await q.walk('to tbwt pothole', [{ x: POTHOLE.x, z: POTHOLE.z + 2, tol: 2 }]);
        await q.step('enter tbwt cave', () => q.opLoc(POTHOLE, 2), () => q.dialogOpen() || z() > 9000, 8, 4);
        await q.converse([/yes, i'll enter/i], () => z() > 9000, 20);
        await q.walk('to jogre spawn', [{ x: 2834, z: 9513, tol: 2 }]);
        let jLast = -100;
        const jSkipReach = new Map<number, number>();
        const pfm = q.protectPrayer(14);
        try {
            const bonesEnd = q.T() + 600;
            while (q.T() < bonesEnd && !q.has(ITEM.jogre)) {
                await q.guard('jogre bones');
                const gSpear = SPEARS.map(id => (q.st()?.groundItems ?? []).find((g: any) => g.id === id && g.distance <= 30 && canLootDrop(g))).find(Boolean);
                if (!heldSpear() && gSpear) {
                    await tryPickup(gSpear, () => !!heldSpear(), 16);
                    continue;
                }
                const gBones = (q.st()?.groundItems ?? []).find((g: any) => g.id === ITEM.jogre && g.distance <= 30 && canLootDrop(g));
                if (gBones && await tryPickup(gBones, () => q.has(ITEM.jogre), 16)) {
                    break;
                }
                if (await equipMelee()) {
                    const combat = (q.pos() as any)?.combat;
                    const myTarget = combat?.inCombat ? combat.targetIndex : undefined;
                    const tgt = selectUncontestedTbwtNpc(q.st()?.nearbyNpcs ?? [], (n: any) => n.id === 113 && n.distance <= 30, myTarget, jSkipReach, q.T());
                    if (tgt) {
                        if (myTarget === tgt.index) {
                            await q.waitTicks(1);
                        } else if (q.T() - jLast >= 4) {
                            jLast = q.T();
                            const busy0 = q.msgCount(/can't reach that|someone else is fighting that/i);
                            await q.s.direct({ type: 'interactNpc', npcIndex: tgt.index, optionIndex: 2, reason: 'SDK' });
                            await q.waitTicks(1);
                            if (q.msgCount(/can't reach that|someone else is fighting that/i) > busy0) jSkipReach.set(tgt.index, q.T() + 20);
                        } else {
                            await q.waitTicks(1);
                        }
                    } else {
                        await q.walk('recenter jogre spawn', [{ x: 2834, z: 9513, tol: 2 }]);
                        await q.waitTicks(2);
                    }
                } else {
                    // With no melee weapon nothing here can change: stop at once, not after the 600-tick bound.
                    await q.fail(`no melee weapon for the jogres (pack ${q.inv().map((i: any) => i.id).join(',')})`);
                }
            }
            if (!q.has(ITEM.jogre)) await q.fail('missing jogre bones');
            await leaveJogreCave(q);
        } finally {
            pfm.release();
        }
    };
    const burnJogreBones = async () => {
        if (q.has(ITEM.nature)) await ensureFireStaff();
        if (q.has(ITEM.nature) && (hasWorn(ITEM.staffFire) || q.cnt(ITEM.fire) >= 4)) {
            await q.step('superheat jogre bones', () => q.s.direct({ type: 'spellOnItem', slot: q.slot(ITEM.jogre)!, spellComponent: SUPERHEAT, reason: 'SDK' }),
                () => q.has(ITEM.burntJogre), 6, 4);
        } else {
            if (Math.max(Math.abs(x() - FIRE.x), Math.abs(z() - FIRE.z)) <= 2) {
                await q.walk('to open burn tile', [{ x: 2786, z: 3048, tol: 0 }]);
            }
            const stepDirs = [[-1, 0], [0, -1], [0, 1], [-1, -1], [1, -1], [-2, 0]] as const;
            for (let attempt = 0; attempt < 6 && !q.has(ITEM.burntJogre); attempt++) {
                await q.guard('tinderbox jogre bones');
                const gBurnt = (q.st()?.groundItems ?? []).find((g: any) => g.id === ITEM.burntJogre && g.distance <= 8);
                if (gBurnt) {
                    await q.step('pickup burnt jogre', () => q.s.direct({ type: 'pickupItem', x: gBurnt.x, z: gBurnt.z, itemId: ITEM.burntJogre, reason: 'SDK' }), () => q.has(ITEM.burntJogre), 10, 3);
                    break;
                }
                const gRaw = (q.st()?.groundItems ?? []).find((g: any) => g.id === ITEM.jogre && g.distance <= 8);
                if (!q.has(ITEM.jogre) && gRaw) {
                    await q.step('pickup raw jogre', () => q.s.direct({ type: 'pickupItem', x: gRaw.x, z: gRaw.z, itemId: ITEM.jogre, reason: 'SDK' }), () => q.has(ITEM.jogre), 8, 3);
                }
                if (q.has(ITEM.jogre) && q.has(ITEM.tinderbox)) {
                    const cant0 = q.msgCount(/can't light a fire here/i);
                    const catch0 = q.msgCount(/fire catches and the bones begin to burn/i);
                    const bx = x(), bz = z();
                    await q.useOnItem(ITEM.tinderbox, ITEM.jogre);
                    await q.waitUntil(() => q.msgCount(/can't light a fire here/i) > cant0 || q.msgCount(/fire catches and the bones begin to burn/i) > catch0 || !!(q.st()?.groundItems ?? []).find((g: any) => g.id === ITEM.burntJogre && g.distance <= 8), 20);
                    if (q.msgCount(/can't light a fire here/i) > cant0) {
                        const [dx, dz] = stepDirs[attempt % stepDirs.length]!;
                        await q.walk('step jogre fire', [{ x: bx + dx, z: bz + dz, tol: 0 }]);
                        continue;
                    }
                    await q.waitUntil(() => !!(q.st()?.groundItems ?? []).find((g: any) => g.id === ITEM.burntJogre && g.distance <= 8), 70);
                    const gDone = (q.st()?.groundItems ?? []).find((g: any) => g.id === ITEM.burntJogre && g.distance <= 8);
                    if (gDone) await q.step('pickup burnt jogre 2', () => q.s.direct({ type: 'pickupItem', x: gDone.x, z: gDone.z, itemId: ITEM.burntJogre, reason: 'SDK' }), () => q.has(ITEM.burntJogre), 10, 3);
                } else {
                    await q.waitTicks(4);
                }
            }
            if (!q.has(ITEM.burntJogre)) await q.fail('missing burnt jogre bones');
        }
        await dropIds('drop tinderbox', [ITEM.tinderbox]);
    };
    const marinateOnFire = async () => {
        if (!q.has(ITEM.marinade) && !q.has(ITEM.jogrePaste) && q.has(ITEM.burntJogre) && q.has(ITEM.kji) && q.has(ITEM.pestle)) {
            if (!q.has(ITEM.kjiPaste)) await q.step('kji paste early', () => q.useOnItem(ITEM.kji, ITEM.pestle), () => q.has(ITEM.kjiPaste), 6, 3);
            await q.step('paste on bones early', () => q.useOnItem(ITEM.kjiPaste, ITEM.burntJogre), () => q.has(ITEM.jogrePaste), 6, 3);
        }
        if (!q.has(ITEM.marinade) && q.has(ITEM.jogrePaste)) {
            if (!q.near(T.fire.x, T.fire.z, 2)) await q.walk('to fire marinate', [{ ...T.fire, tol: 2 }]);
            await q.step('marinate early', () => q.useOnLoc(ITEM.jogrePaste, q.locAt(FIRE.x, FIRE.z) ?? FIRE), () => q.has(ITEM.marinade), 12, 4);
            await q.converse([], () => !q.dialogOpen(), 4);
        }
    };
    const monkeyCorpse = async () => {
        const armed = () => [...q.inv(), ...(q.s.sdk.getEquipment?.() ?? [])].map((i: any) => ({ id: i.id, count: i.count ?? 1 }));
        const shoot = rangedKit(armed()) !== null, xpOf = shoot ? 'Ranged' : 'Magic';
        if (!shoot) await ensureFireStaff();
        await q.walk('to monkeys', [{ ...T.monkeys, tol: 4 }]);
        {
            const skip = new Set<number>(), seekFrom = q.T();
            let target = -1, tCasts = 0, tXp = q.xp(xpOf), last = -100;
            for (let t = 0; t < 250 && !q.has(ITEM.corpse); t++) {
                await q.guard('monkey');
                const g = (q.st()?.groundItems ?? []).find((i: any) => i.id === ITEM.corpse && i.distance <= 12 && canLootDrop(i));
                if (g && await tryPickup(g, () => q.has(ITEM.corpse), 12)) { break; }
                if (q.T() - last >= 8 && !armed().some(i => shoot ? ARROWS.includes(i.id) : i.id === ITEM.mind)) await q.fail(`monkey: out of ${shoot ? 'arrows' : 'mind runes'}`);
                const combat = (q.pos() as any)?.combat;
                const myTarget = combat?.inCombat ? combat.targetIndex : undefined;
                const all = (q.st()?.nearbyNpcs ?? []).filter((n: any) => n.id === 132);
                let n = all.find((k: any) => k.index === target);
                if (!n && target >= 0) { target = -1; await q.waitTicks(2); continue; }
                if (!n) { n = all.filter((k: any) => k.distance <= 10 && !skip.has(k.index) && (!k.inCombat || k.index === myTarget)).sort((a: any, b: any) => a.distance - b.distance)[0]; if (n) { target = n.index; tCasts = 0; tXp = q.xp(xpOf); } }
                if (!n) { if (skip.size) skip.clear(); await q.waitTicks(2); continue; }
                if (tCasts >= 3 && q.xp(xpOf) === tXp) { console.log(`NOTE monkey ${target}: ${tCasts} ${shoot ? 'shots' : 'casts'}, no xp`); skip.add(target); target = -1; continue; }
                if (q.T() - last >= 5) {
                    last = q.T();
                    tCasts++;
                    const mSp = hasFire() && q.cnt(ITEM.air) >= 2 ? FIRE_STRIKE : WIND_STRIKE;
                    if (shoot) await q.attackNpc(n, { keepTarget: true });
                    else await q.s.direct({ type: 'spellOnNpc', npcIndex: n.index, spellComponent: mSp, reason: 'SDK' });
                }
                await q.waitTicks(1);
            }
            if (!q.has(ITEM.corpse)) await q.fail('no monkey corpse');
            console.log(`TBWT_MONKEY ${JSON.stringify({ by: shoot ? 'bow' : 'strikes', ticks: q.T() - seekFrom })}`);
            await tbwtPutBowAway(shoot, equipMelee, ensureFireStaff);
        }
    };
    const tam = /^tamayu$/i;
    const monkeySandwich = async () => {
        if (!q.has(ITEM.skin) && !q.has(ITEM.sandwich)) await give('tamayu skin', ITEM.corpse, tam, T.tamayu, [], () => q.has(ITEM.skin), 30);
        if (!q.has(ITEM.sandwich)) await q.step('sandwich', () => q.useOnItem(ITEM.skin, ITEM.seaweed), () => q.has(ITEM.sandwich), 6, 3);
    };
    // Lubufu gives an apprentice another vessel only when the pack holds none (tbwt_lubufu.rs2 tbwt_lubufu_apprentice_dialogue):
    // the vessels in the pack lie on the ground for that talk.
    const askLubufuVessels = async (want: number) => {
        const VESSELS = [ITEM.vessel, ITEM.loaded], total = () => q.cnt(ITEM.vessel) + q.cnt(ITEM.loaded);
        await q.travel('to lubufu again', { ...T.lubufu, tol: 3 });
        for (let i = 0; i < 3 && total() < want; i++) {
            await dropIds('vessels down', VESSELS);
            await q.talk('lubufu vessel again', lub, [/lost my karambwan vessel/i, /shark ate it/i], () => q.has(ITEM.vessel) && !q.dialogOpen(), T.lubufu, 60);
            for (const g of (q.st()?.groundItems ?? []).filter((g: any) => VESSELS.includes(g.id) && g.distance <= 6)) {
                const n = total();
                await q.step('vessel up', () => q.s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: g.id, reason: 'SDK' }), () => total() > n, 10, 3);
            }
        }
        if (total() < want) await q.fail(`vessel count ${total()} of ${want}`);
    };
    // A death took what the steps before made, and each of these has a second source (resume.ts tbwtLost). The order is the way
    // south: the pothole, Lubufu, Holy Lake, the village fire, the monkeys, Tamayu.
    const lostItems = tbwtLost(FROM, (id) => q.cnt(id));
    if (!spearLost && Object.values(lostItems).some(Boolean)) {
        console.log(`TBWT_LOST ${JSON.stringify({ from: FROM, tick: q.T(), ...lostItems })}`);
        if (lostItems.bones && !q.has(ITEM.jogre) && !q.has(ITEM.burntJogre)) await jogreBones();
        const vessels = Number(lostItems.loaded) + Number(lostItems.vessel);
        if (vessels > 0) await askLubufuVessels(vessels + Number(!lostItems.vessel && q.has(ITEM.vessel)) + q.cnt(ITEM.loaded));
        const bait = Number(lostItems.loaded) + Number(lostItems.bones && !q.has(ITEM.kjiPaste));
        if (q.cnt(ITEM.kji) < bait) {
            await q.travel('to holy lake again', { ...T.lake, tol: 3 });
            await fishKji(bait);
        }
        if (lostItems.loaded) await q.step('load vessel again', () => q.useOnItem(ITEM.kji, ITEM.vessel), () => q.has(ITEM.loaded), 6, 3);
        if (lostItems.bones) {
            await q.travel('to fire again', { ...T.fire, tol: 2 });
            if (!q.has(ITEM.burntJogre)) await burnJogreBones();
            await marinateOnFire();
        }
        if (lostItems.corpse) await monkeyCorpse();
        q.milestone('lost items');
    }
    // A late start skips the sandwich step below. A stop can leave the corpse or the skin without the sandwich.
    if (late && late <= TBWT_LATE.tinsaySandwich && !q.has(ITEM.sandwich)) await monkeySandwich();

    if (FROM < 4 || spearLost) {
    // Lubufu is done (the potion step's early part): the run comes from Brimhaven, so Musa Point is first.
    if (!early && q.has(ITEM.vessel) && !q.has(ITEM.bananaRum) && tbwtBuyRumBeforeSpear({ spear: !!heldSpear() || !!heldKpSpear(), coins: q.cnt(ITEM.coins) })) await buyRumAndSlice();

    // 1b. Live strict prep: 1x Jogre bones (3125) from Pothole Dungeon (100% drop), then non-bronze spear (1239/1241) from Holy Lake Hobgoblins (2791,3013).
    if (!early && !q.has(ITEM.jogre) && !q.has(ITEM.burntJogre) && !q.has(ITEM.jogrePaste) && !q.has(ITEM.marinade)) await jogreBones();
    // A bench of the jogre bones alone (aio-bench case extra:tbwt-jogre-sword) ends here.
    if (until === 'jogre') {
        console.log(`TBWT_JOGRE ${JSON.stringify({ tick: q.T(), bones: q.has(ITEM.jogre), worn: (q.s.sdk.getEquipment?.() ?? []).map((e: any) => e.id) })}`);
        off();
        await q.end(true, 'jogre');
        return;
    }

    let usedPeninsula = false;
    if (!early && !heldSpear() && !heldKpSpear()) {
        // The Crafting Guild peninsula holds 9 hobgoblin_unarmed spawns vs 3 at Holy Lake.
        const usePeninsula = q.cnt(ITEM.coins) >= TBWT_PENINSULA_COINS;
        if (usePeninsula) usedPeninsula = true;
        const hobSpot = usePeninsula ? { ...TBWT_PENINSULA_HOBS } : { x: 2791, z: 3013 };
        const cross = async (outbound: boolean) => {
            const id = outbound ? 'npc:customs_officer:port-sarim@2953,3147' : 'npc:captain_tobias:karamja-musa-point@3028,3216';
            const boat = loadTravel().find(t => t.id === id);
            if (!boat?.from || boat.coins !== 30 || q.cnt(ITEM.coins) < boat.coins) throw Error('peninsula crossing unavailable');
            await q.walk(outbound ? 'to Musa Point pier' : 'to Port Sarim pier', [{ x: boat.from.x, z: boat.from.z, tol: 2 }]);
            const before = q.cnt(ITEM.coins);
            // The officer takes the rum of a resumed run and ends the talk. The second talk sails.
            for (let talk = 1; talk <= 2; talk++) {
                const r = await walkRoute(q.s, [{ kind: 'travel', travel: boat, at: boat.from, to: boat.to }], { maxRetriesPerLeg: 1, legTimeoutTicks: 100 });
                if (r.ok && q.near(boat.to.x, boat.to.z, 8) && q.cnt(ITEM.coins) === before - boat.coins) return;
                if (q.cnt(ITEM.coins) !== before || !q.near(boat.from.x, boat.from.z, 4)) break;
            }
            throw Error('peninsula crossing unobserved');
        };
        if (usePeninsula) {
            const trip = tbwtSpearTrip({ live: process.env.IRONMAN_LIVE_STAGE === '1', onKaramja: z() < 3200 && x() < 2980, teleport: q.canCast('magic:falador_teleport') });
            if (trip === 'ship') {
                const kept = q.keptForQuest();
                q.keepForQuest(new Map([...kept ?? [], [ITEM.law, q.cnt(ITEM.law)]]));
                await cross(true);
                q.keepForQuest(kept);
            }
            await q.travel('to crafting guild peninsula hobgoblins', { ...hobSpot, tol: 3 });
        }
        else await q.walk('to holy lake hobgoblins', [{ ...hobSpot, tol: 2 }]);
        const loggedDrops = new Set<string>();
        const skipH = new Set<number>();
        let curH = -1, hCasts = 0, hXp = q.xp('Magic'), hLast = -100;
        const skipReach = new Map<number, number>();
        // A kill-rate bench (aio-bench case extra:tbwt-hob-rate) fights a fixed number of ticks and takes no spear.
        const hobWindow = Number(process.env.TBWT_HOB_WINDOW ?? 0);
        const spearStart = q.T();
        const spearEnd = spearStart + (hobWindow || 9000);
        const meleeXp0 = q.xp('Attack') + q.xp('Strength') + q.xp('Defence');
        let clicks = 0, kills = 0, lastTgt = -1;
        const deadAt = new Map<number, number>();
        while (q.T() < spearEnd && !heldSpear() && !heldKpSpear()) {
            await q.guard('hobgoblins');
            for (const g of q.st()?.groundItems ?? []) {
                if (g.id === 1237 || SPEARS.includes(g.id)) {
                    const dk = `${g.id}:${g.x},${g.z}`;
                    if (!loggedDrops.has(dk)) {
                        loggedDrops.add(dk);
                        console.log(tbwtDropLine(g, q.T(), canLootDrop(g), { x: x(), z: z() }));
                    }
                }
            }
            const gSpear = hobWindow ? undefined : SPEARS.map(id => (q.st()?.groundItems ?? []).find((g: any) => g.id === id && g.distance <= 25 && canLootDrop(g))).find(Boolean);
            if (gSpear && await tryPickup(gSpear, () => !!heldSpear(), 14)) {
                break;
            }
            if (prayPts() > 2 && await equipMelee()) {
                const unarmedHob = (n: any) => (n.id === 122 || (n.id === undefined && /^hobgoblin$/i.test(n.name ?? '') && (n.combatLevel ?? 28) <= 30));
                const combat = (q.pos() as any)?.combat;
                const myTarget = combat?.inCombat ? combat.targetIndex : undefined;
                const npcsNow: any[] = q.st()?.nearbyNpcs ?? [];
                if (myTarget !== undefined && myTarget >= 0 && (deadAt.get(myTarget) ?? -100) < q.T() - 10) lastTgt = myTarget;
                if (lastTgt >= 0 && npcsNow.some(n => n.index === lastTgt && n.hp === 0)) { kills++; deadAt.set(lastTgt, q.T()); lastTgt = -1; }
                const tgt = selectUncontestedTbwtNpc(npcsNow, (n: any) => unarmedHob(n) && n.distance <= 20, myTarget, skipReach, q.T());
                if (tgt) {
                    if (myTarget === tgt.index) {
                        await q.waitTicks(1);
                    } else if (q.T() - hLast >= 4) {
                        hLast = q.T();
                        clicks++;
                        const busy0 = q.msgCount(/can't reach that|someone else is fighting that/i);
                        await q.s.direct({ type: 'interactNpc', npcIndex: tgt.index, optionIndex: 2, reason: 'SDK' });
                        await q.waitTicks(1);
                        if (q.msgCount(/can't reach that|someone else is fighting that/i) > busy0) skipReach.set(tgt.index, q.T() + 20);
                    } else {
                        await q.waitTicks(1);
                    }
                } else {
                    await q.walk('recenter hobgoblin', [{ ...hobSpot, tol: 2 }]);
                    await q.waitTicks(2);
                }
                continue;
            }
            await ensureFireStaff();
            const spComp = q.cnt(ITEM.air) >= 2 && q.has(562)
                ? WIND_BOLT
                : q.cnt(ITEM.air) >= 2 && hasFire() && q.cnt(ITEM.mind) > 15
                    ? FIRE_STRIKE
                    : q.cnt(ITEM.air) >= 1 && q.cnt(ITEM.mind) > 15
                        ? WIND_STRIKE
                        : undefined;
            if (!spComp) { await q.fail(`hobgoblins: low runes mind=${q.cnt(ITEM.mind)} air=${q.cnt(ITEM.air)} fire=${q.cnt(ITEM.fire)} chaos=${q.cnt(562)}`); throw new Error('low runes'); }
            const combat = (q.pos() as any)?.combat;
            const myTarget = combat?.inCombat ? combat.targetIndex : undefined;
            const allH = (q.st()?.nearbyNpcs ?? []).filter((n: any) => (n.id === 122 || /^hobgoblin$/i.test(n.name ?? '')) && n.distance <= 15 && (!n.inCombat || n.index === myTarget));
            let h = allH.find((k: any) => k.index === curH);
            if (!h && curH >= 0) { curH = -1; await q.waitTicks(1); continue; }
            if (!h) {
                h = allH.filter((k: any) => !skipH.has(k.index)).sort((a: any, b: any) => a.distance - b.distance)[0];
                if (h) { curH = h.index; hCasts = 0; hXp = q.xp('Magic'); }
            }
            if (!h) {
                skipH.clear();
                await q.walk('recenter hobgoblin magic', [{ ...hobSpot, tol: 2 }]);
                await q.waitTicks(2);
                continue;
            }
            if (hCasts >= 3 && q.xp('Magic') === hXp) { skipH.add(curH); curH = -1; await q.waitTicks(1); continue; }
            if (q.T() - hLast >= 5) {
                hLast = q.T();
                hCasts++;
                await q.s.direct({ type: 'spellOnNpc', npcIndex: h.index, spellComponent: spComp, reason: 'SDK' });
            }
            await q.waitTicks(1);
        }
        const meleeXp = q.xp('Attack') + q.xp('Strength') + q.xp('Defence') - meleeXp0;
        console.log(`TBWT_SPEAR ${JSON.stringify({ ticks: q.T() - spearStart, kills, clicks, meleeXp, spear: heldSpear() ?? null })}`);
        if (!heldSpear() && !hobWindow) await q.fail('hobgoblins missing non-bronze spear');
        // A bench of the spear loop alone (aio-bench cases extra:tbwt-spear-peninsula and extra:tbwt-hob-rate) ends here.
        if (until === 'spear') {
            off();
            await q.end(true, 'spear');
            return;
        }
        if (usePeninsula) {
            if (process.env.IRONMAN_LIVE_STAGE === '1') await cross(false);
            await q.travel('return to karamja banana', { ...T.banana, tol: 3 });
        }
    }

    // 1c. Banana + Zambo rum early only when the peninsula spear loop already returned to Musa Point; otherwise
    // Lubufu (2770,3170) is 154 tiles from the banana tree vs 332 from Pothole Dungeon.
    if (tbwtBuyRumBeforeLubufu(usedPeninsula) && ((!q.has(ITEM.banana) && !q.has(ITEM.bananaRum)) || !q.has(ITEM.bananaRum))) {
        await buyRumAndSlice();
    }

    // 1d. Lubufu vessels + Raw karambwan if not pre-staged.
    if (!q.has(ITEM.loaded) || (!q.has(ITEM.rawK) && !q.has(ITEM.poorK) && !q.has(ITEM.pPaste) && !heldKpSpear())) {
        const keepKji = new Set([
            ITEM.rawK, ITEM.poorK, ITEM.pPaste, ITEM.pestle, ...KP_SPEARS, ...SPEARS, ITEM.agility, ITEM.net,
            ITEM.jogre, ITEM.burntJogre, ITEM.jogrePaste, ITEM.marinade, ITEM.seaweed, ITEM.banana, ITEM.bananaRum,
            ITEM.loaded, ITEM.vessel, ITEM.coins, ITEM.mind, ITEM.fire, ITEM.air, ITEM.tinderbox,
            ITEM.staffFire, ...meleeInPack(), ...BOWS, ...ARROWS, 772, 562, ITEM.nature,
            ...(!q.has(ITEM.banana) && !q.has(ITEM.bananaRum) ? [ITEM.knife] : []),
        ]);
        // A resume at 3 can come from a stop inside Lubufu's talks: his journal lines tell where they go on.
        const lubufuAt = (FROM === 3 || spearLost) && !q.has(ITEM.vessel) ? await readQuestJournalStage(q as never, 'tbwt', /Tai Bwo Wannai Trio/i, tbwtLubufuStage) ?? 0 : 0;
        if (lubufuAt > 0) console.log(`TBWT_LUBUFU ${JSON.stringify({ from: lubufuAt })}`);
        if (!early && !q.has(ITEM.vessel)) {
            await drop('pre-lubufu trim', keepKji);
            if (lubufuAt < 25 && q.cnt(ITEM.kji) < 20) await fishKji(20);
        }
        if (!q.has(ITEM.vessel)) {
            await q.walk('to lubufu early', [{ ...T.lubufu, tol: 3 }]);
            const join = [/^talk about him/i, /^how old are you/i, /i could help collect the bait/i, /you sound like you could do with the help/i];
            const told = () => seen(/return here as soon as you have caught 20 karambwanji/i, m) && !q.dialogOpen();
            m = mark();
            // He can know the account without a journal line: then the first talk is already the second.
            if (lubufuAt < 2) await q.talk('lubufu 1', lub, [/i wasn't going anywhere/i, ...join], () => told() || (seen(/well then go away from here|now leave/i, m) && !q.dialogOpen()), T.lubufu, 80);
            if (lubufuAt < 5 && !told()) {
                m = mark();
                await q.talk('lubufu 2', lub, join, told, T.lubufu, 80);
            }
            const mGiveAll = mark();
            for (let trip = 0; lubufuAt < 25 && trip < 4 && !seen(/tide me over for the next month/i, mGiveAll); trip++) {
                if (q.cnt(ITEM.kji) < 1) {
                    await fishKji(20);
                    await q.walk(`to lubufu hand ${trip + 1}`, [{ ...T.lubufu, tol: 3 }]);
                }
                const kBefore = q.cnt(ITEM.kji);
                await q.talk(`lubufu kji ${trip + 1}`, lub, [/what is a karambwan/i], () => q.cnt(ITEM.kji) < kBefore && !q.dialogOpen(), T.lubufu, 60);
            }
            if (lubufuAt < 25 && !seen(/tide me over for the next month/i, mGiveAll)) await q.fail('lubufu: did not finish 20 karambwanji');
            // The journal does not count his questions. An apprentice who lost the vessel gets one in the same talk.
            if (lubufuAt >= 25) await q.talk('lubufu again', lub, [/what do you use to catch karambwan/i, /^yes!?$/i, /lost my karambwan vessel/i, /shark ate it/i],
                () => q.has(ITEM.vessel) && !q.dialogOpen(), T.lubufu, 120);
            for (let n = 0; n < 3 && !q.has(ITEM.vessel); n++) {
                m = mark();
                const ok = n < 2 ? () => seen(/octopus/i, m) && !q.dialogOpen()
                    : () => (seen(/practise on my/i, m) || seen(/hands you a karambwan vessel/i, m) || q.has(ITEM.vessel)) && !q.dialogOpen();
                await q.talk(`lubufu q${n + 1}`, lub, [/what do you use to catch karambwan/i, /^yes!?$/i], ok, T.lubufu, 80);
            }
            if (!q.has(ITEM.vessel)) await q.fail('lubufu: no vessel');
            // Reclaim a 2nd vessel so Tiadeche (loaded) and Tinsay (empty) each get one without crossing back.
            await dropIds('drop 1st vessel', [ITEM.vessel]);
            await q.talk('lubufu reclaim', lub, [/lost my karambwan vessel/i, /shark ate it/i], () => q.has(ITEM.vessel) && !q.dialogOpen(), T.lubufu, 60);
            const droppedVessel = (q.st()?.groundItems ?? []).find((g: any) => g.id === ITEM.vessel && g.distance <= 6);
            if (droppedVessel) {
                const vBefore = q.cnt(ITEM.vessel);
                await q.step('pickup 1st vessel', () => q.s.direct({ type: 'pickupItem', x: droppedVessel.x, z: droppedVessel.z, itemId: ITEM.vessel, reason: 'SDK' }), () => q.cnt(ITEM.vessel) > vBefore, 10, 3);
            }
            if (q.cnt(ITEM.vessel) < 2 && !q.has(ITEM.loaded)) await q.fail(`vessel count ${q.cnt(ITEM.vessel)}`);
        }

        if (!q.has(ITEM.rawK) && !q.has(ITEM.poorK) && !q.has(ITEM.pPaste) && !heldKpSpear()) {
            const wantK = tbwtRawKarambwanWant(q.s.sdk.getSkill('Cooking')?.level ?? 1);
            for (let round = 0; round < 3 && q.cnt(ITEM.rawK) < wantK; round++) {
                if (!q.has(ITEM.kji) && !q.has(ITEM.loaded)) {
                    if (early) break;
                    await fishKji(10);
                }
                await q.walk('to lubufu karambwan spot', [{ x: 2768, z: 3168, tol: 3 }]);
                for (let f = 0; f < 30 && (q.has(ITEM.kji) || q.has(ITEM.loaded)) && q.cnt(ITEM.rawK) < wantK; f++) {
                    await q.guard('fish karambwan');
                    if (!q.has(ITEM.loaded) && q.has(ITEM.kji)) {
                        await q.step('reload vessel', () => q.useOnItem(ITEM.kji, ITEM.vessel), () => q.has(ITEM.loaded), 6, 3);
                    }
                    const rk0 = q.cnt(ITEM.rawK);
                    const spot = (q.st()?.nearbyNpcs ?? []).filter((n: any) => n.id === 1178).sort((a: any, b: any) => a.distance - b.distance)[0];
                    if (spot) {
                        await q.s.direct({ type: 'interactNpc', npcIndex: spot.index, optionIndex: 1, reason: 'SDK' });
                        await q.waitUntil(() => q.cnt(ITEM.rawK) > rk0 || !q.has(ITEM.loaded), 12);
                    } else await q.waitTicks(1);
                }
            }
            if (!early && q.cnt(ITEM.rawK) < Math.min(2, wantK)) await q.fail(`raw karambwan ${q.cnt(ITEM.rawK)}`);
        }
        if (!q.has(ITEM.loaded)) {
            // Loading the vessel immediately frees the bait slot.
            if (!early && !q.has(ITEM.kji)) await fishKji(2, 28);
            if (q.has(ITEM.kji)) await q.step('load vessel for tiadeche', () => q.useOnItem(ITEM.kji, ITEM.vessel), () => q.has(ITEM.loaded), 6, 3);
        }
        const keepKjiCount = tbwtPostLubufuKjiKeep({ hasMarinade: q.has(ITEM.marinade), hasJogrePaste: q.has(ITEM.jogrePaste) });
        if (keepKjiCount > 0) await dropExcess('extra kji after fish', ITEM.kji, keepKjiCount);
        else await dropIds('extra kji after fish', [ITEM.kji]);
    }

    if (early) {
        console.log(`TBWT_EARLY ${JSON.stringify({ ticks: q.T(), vessels: q.cnt(ITEM.vessel), loaded: q.cnt(ITEM.loaded), karambwan: q.cnt(ITEM.rawK), kji: q.cnt(ITEM.kji), seaweed: q.cnt(ITEM.seaweed) })}`);
        off();
        offTexts();
        if (opts.session) await q.dispose();
        else await q.end(true, 'lubufu');
        return;
    }

    // 1e. Banana + Zambo rum after Lubufu when skipped at 1c (Lubufu -> Musa Point is 154 tiles vs 332 from Pothole).
    if ((!q.has(ITEM.banana) && !q.has(ITEM.bananaRum)) || !q.has(ITEM.bananaRum)) {
        await buyRumAndSlice();
    }

    // The early Lubufu part can use its last karambwanji as bait. The lake is 35 tiles from the fire that needs one.
    if (q.has(ITEM.vessel) && q.has(ITEM.net) && !q.has(ITEM.kji) && !q.has(ITEM.kjiPaste) && !q.has(ITEM.jogrePaste) && !q.has(ITEM.marinade)) await fishKji(1);

    // 2. Village fire: a poorly cooked karambwan, poisonous paste, the kp spear; Superheat or Tinderbox on the jogre bones.
    await q.walk('to fire', [{ ...T.fire, tol: 2 }]);
    for (let i = 0; i < 6 && !q.has(ITEM.poorK) && !q.has(ITEM.pPaste) && !heldKpSpear(); i++) {
        if (!q.has(ITEM.rawK)) await q.fail('every raw karambwan burnt');
        const r0 = q.cnt(ITEM.rawK);
        await q.step('cook karambwan', () => q.useOnLoc(ITEM.rawK, q.locAt(FIRE.x, FIRE.z) ?? FIRE), () => q.cnt(ITEM.rawK) < r0, 12, 4);
        await q.waitUntil(() => q.has(ITEM.poorK) || q.has(ITEM.burntK), 6);
        await q.converse([], () => !q.dialogOpen(), 4);
    }
    if (!heldKpSpear()) {
        const spId = heldSpear();
        if (!spId) { await q.fail('no spear for kp'); throw new Error('no spear for kp'); }
        if (!q.has(ITEM.pPaste)) await q.step('poison paste', () => q.useOnItem(ITEM.poorK, ITEM.pestle), () => q.has(ITEM.pPaste), 6, 3);
        await q.step('kp spear', () => q.useOnItem(ITEM.pPaste, spId), () => !!heldKpSpear(), 6, 3);
    }
    if (!q.has(ITEM.burntJogre) && !q.has(ITEM.jogrePaste) && !q.has(ITEM.marinade)) await burnJogreBones();
    // Paste and marinate the burnt jogre bones right on the village fire using the 1 karambwanji kept from Lubufu,
    // avoiding both Step 5's Holy Lake return and Step 9's post-Tiadeche village fire backtrack.
    await marinateOnFire();
    if (q.has(ITEM.marinade)) {
        await dropIds('early marinate', tbwtMarinadeDrops(q.has(ITEM.vessel)));
    }
    q.milestone('kit');

    // 3. A monkey corpse with the bow, or with Fire Strike: one locked target; 3 tries with no XP = no line of sight, next
    // monkey.
    await monkeyCorpse();
    q.milestone('corpse');
    }

    if (FROM < 4 || mid) {
    // 4. Tamayu: the vow, the watched hunt (cutscene), the potion, the kp spear, the killing hunt, then the skin.
    if (!mid) {
    m = mark();
    // After the vow he answers with a menu, where the first line ends the talk.
    await q.talk('tamayu 1', tam, [/tell me more of the shaikahan/i], () => seen(/pitiful whining tires me|tell me more of the shaikahan/i, m) && !q.dialogOpen(), T.tamayu, 40);
    m = mark();
    await watchTamayuHunt(q, () => seen(/healing too quickly|extremely sick|quite sick/i, m));
    q.milestone('hunt watched');
    }
    if (mid <= TBWT_MID.tamayuArmed) {
    m = mark();
    // A resume holds the potion and the spear until Tamayu takes them.
    if (!mid || q.has(ITEM.agility)) await give('tamayu potion', ITEM.agility, tam, T.tamayu, [], () => !q.has(ITEM.agility) && seen(/not sure whether i can match|agile enough to finally match/i, m), 40);
    const kpId = heldKpSpear();
    if (!kpId && !mid) { await q.fail('missing kp spear for tamayu'); throw new Error('missing kp spear for tamayu'); }
    if (kpId) await give('tamayu spear', kpId, tam, T.tamayu, [], () => !heldKpSpear(), 30);
    await watchTamayuHunt(q);
    q.milestone('tamayu');
    }
    await monkeySandwich();

    // 5. Holy Lake: 21 karambwanji (one becomes paste on the burnt bones at once, so the pack holds the other 20).
    // Skipped when Step 1d already holds the 2nd vessel and Step 2 already pasted/marinated the burnt jogre bones.
    if (tbwtNeedsHolyLakeStep({ hasVessel: q.has(ITEM.vessel), hasMarinade: q.has(ITEM.marinade), hasJogrePaste: q.has(ITEM.jogrePaste) })) {
    await q.walk('to holy lake', [{ ...T.lake, tol: 3 }]);
    if (!q.has(ITEM.vessel) || q.inv().length >= 27) {
        const keepFish = new Set([ITEM.net, ITEM.pestle, ITEM.kji, ITEM.kjiPaste, ITEM.burntJogre, ITEM.jogrePaste, ITEM.marinade, ITEM.sandwich, ITEM.banana, ITEM.bananaRum,
            ITEM.loaded, ITEM.vessel, ITEM.coins, ...GLORY, ITEM.staffFire, ...meleeInPack(), ...BOWS, ...ARROWS, 772,
            ...(q.has(ITEM.vessel) ? [ITEM.air, ITEM.mind, ITEM.fire, 562, ITEM.nature] : [])]);
        await drop('before fishing', keepFish);
    }
    {
        const pasted = () => q.has(ITEM.jogrePaste) || q.has(ITEM.marinade);
        const lake = () => trioLakeKji({ hasVessel: q.has(ITEM.vessel), pasted: pasted(), kji: q.cnt(ITEM.kji), invLength: q.inv().length });
        const needKji = lake().need;
        const kjiStart = q.T();
        const kjiDeadline = trioLakeKjiDeadline(kjiStart);
        let lastSend = -100, lastCount = 0, lastGain = kjiStart;
        while (q.cnt(ITEM.kji) < needKji || !pasted()) {
            await q.guard('karambwanji');
            if (q.T() > kjiDeadline) await q.fail(`karambwanji ${q.cnt(ITEM.kji)} (elapsed ${q.T() - kjiStart}t)`);
            if (q.has(ITEM.shrimp)) await dropIds('shrimp', [ITEM.shrimp]);
            const noRoom = lake().noRoom;
            if (noRoom > 0) await q.fail(`karambwanji: no slot for ${noRoom} of ${needKji}`);
            if (q.has(ITEM.kji) && !pasted()) {
                if (!q.has(ITEM.kjiPaste)) await q.step('kji paste', () => q.useOnItem(ITEM.kji, ITEM.pestle), () => q.has(ITEM.kjiPaste), 6, 3);
                await q.step('paste on bones', () => q.useOnItem(ITEM.kjiPaste, ITEM.burntJogre), () => q.has(ITEM.jogrePaste), 6, 3);
                await dropIds('pestle', [ITEM.pestle]);
                lastSend = -100;
                if (q.has(ITEM.vessel)) break;
                continue;
            }
            // A click right after a catch gives the next one 5 ticks later, the spot's own loop 6; a click between two
            // catches stops the loop (tbwt.rs2 attempt_fish_karambwanji, fish_karambwanji).
            const caught = q.cnt(ITEM.kji) > lastCount;
            if (caught) { lastCount = q.cnt(ITEM.kji); lastGain = q.T(); }
            if (caught || (q.T() - lastGain >= 8 && q.T() - lastSend >= 8)) {
                const sp = (q.st()?.nearbyNpcs ?? []).filter((n: any) => n.id === 1174 && n.distance <= 14).sort((a: any, b: any) => a.distance - b.distance)[0];
                if (sp) { lastSend = q.T(); await q.s.direct({ type: 'interactNpc', npcIndex: sp.index, optionIndex: 1, reason: 'SDK' }); }
            }
            await q.waitTicks(1);
        }
        await dropIds('net', [ITEM.net, ITEM.shrimp, ITEM.pestle, ...(q.has(ITEM.vessel) ? [ITEM.kji] : [])]);
    }
    }
    q.milestone('karambwanji');

    // 6. Tiadeche (east of the river): the intro, the loaded vessel, "No" -> he asks for a manual. The router crosses by the
    // river log: 134 tiles from Tamayu, against 350 over the stepping stones.
    await q.travel('to tiadeche', { ...T.tiadeche, tol: 3 });
    m = mark();
    // The intro ends on a 4-way menu (tbwt_tiadeche.rs2:113-126); every answer is a dead end that closes the dialogue.
    if (mid <= TBWT_MID.tiadeche) await q.talk('tiadeche 1', tia, [/what is a karambwan/i], () => seen(/return only when i have caught a karambwan/i, m) && !q.dialogOpen(), T.tiadeche, 40);
    m = mark();
    if (mid <= TBWT_MID.tiadecheVessel) await give('tiadeche vessel', ITEM.loaded, tia, T.tiadeche, [/^no$/i], () => !q.has(ITEM.loaded) && seen(/never mind/i, m), 80);
    else await q.talk('tiadeche asks', tia, [], () => seen(/never mind/i, m) && !q.dialogOpen(), T.tiadeche, 80);
    q.milestone('tiadeche asks');

    // 7. Glory to Karamja; Zambo's rum with the sliced banana in it.
    if (mid && !q.has(ITEM.bananaRum) && !q.has(ITEM.banana)) {
        await q.travel('to banana tree again', { ...T.banana, tol: 3 });
        await buyRumAndSlice();
    }
    if (!q.has(ITEM.bananaRum)) {
        await gloryKaramja('glory 1');
        await q.travel('to zambo', { x: T.zambo.x + 1, z: T.zambo.z, tol: 2 });
        for (let i = 0; i < 3 && !q.has(ITEM.rum); i++) {
            await q.guard('rum');
            const o = await q.s.bot.openShop(/^zambo$/i);
            if (!o.success) { console.log(`WARN openShop ${o.message}`); await q.waitTicks(2); continue; }
            const b = await q.s.bot.buyFromShop(/karamjan? rum/i, 1);
            if (!b.success) console.log(`WARN buy rum ${b.message}`);
        }
        await q.s.bot.closeShop();
        if (!q.has(ITEM.rum)) await q.fail('no rum');
        await q.step('banana rum', () => q.useOnItem(ITEM.rum, ITEM.banana), () => q.has(ITEM.bananaRum), 6, 3);
        q.milestone('rum');
    }

    // 8. Lubufu: two talks (the second asks for 20 karambwanji), the hand-over, three questions, the apprenticeship.
    // An apprentice without a vessel (it went to Tiadeche) gets a new one in the first talk.
    if (!q.has(ITEM.vessel)) {
        m = mark();
        await q.talk('lubufu 1', lub, [/i wasn't going anywhere/i, /lost my karambwan vessel/i, /shark ate it/i],
            () => (q.has(ITEM.vessel) || seen(/well then go away from here|now leave/i, m)) && !q.dialogOpen(), T.lubufu, 60);
    }
    if (!q.has(ITEM.vessel)) {
        m = mark();
        await q.talk('lubufu 2', lub, [/^talk about him/i, /^how old are you/i, /i could help collect the bait/i, /you sound like you could do with the help/i],
            () => seen(/return here as soon as you have caught 20 karambwanji/i, m) && !q.dialogOpen(), T.lubufu, 80);
        const k0 = q.cnt(ITEM.kji);
        await q.talk('lubufu karambwanji', lub, [], () => q.cnt(ITEM.kji) <= k0 - 20 && !q.dialogOpen(), T.lubufu, 60);
        for (let n = 0; n < 3 && !q.has(ITEM.vessel); n++) {
            m = mark();
            const ok = n < 2 ? () => seen(/octopus/i, m) && !q.dialogOpen()
                : () => (seen(/practise on my/i, m) || seen(/hands you a karambwan vessel/i, m) || q.has(ITEM.vessel)) && !q.dialogOpen();
            await q.talk(`lubufu q${n + 1}`, lub, [/what do you use to catch karambwan/i, /^yes!?$/i], ok, T.lubufu, 80);
        }
        if (!q.has(ITEM.vessel)) await q.fail('lubufu: no vessel');
        await dropIds('karambwanji', [ITEM.kji]);
        q.milestone('lubufu');
    }
    }
    if (FROM < 4 || mid || late) {
    // A late resume: the quest items that the steps left need, from the bank (resume.ts tbwtHeld). A lost banana rum is
    // made again from a picked banana (the knife: resume.ts tbwtLateTools), the others at TBWT_LOST.
    if (late) {
        const want: [boolean, string][] = [
            [late <= TBWT_LATE.tinsaySandwich && !q.has(ITEM.sandwich), 'seaweed sandwich'],
            [late <= TBWT_LATE.tinsayBones && !q.has(ITEM.marinade) && !q.has(ITEM.jogrePaste), 'marinated or pasted jogre bones'],
            [late <= TBWT_LATE.tinsayManual && !q.has(ITEM.vessel), 'karambwan vessel'],
        ];
        const lost = want.filter(([miss]) => miss).map(([, name]) => name);
        console.log(`TBWT_LATE ${JSON.stringify({ from: late, lost })}`);
        if (lost.length) await q.fail(`late resume ${late}: no ${lost.join(', ')}`);
        if (late <= TBWT_LATE.tinsayRum && !q.has(ITEM.bananaRum)) await buyRumAndSlice();
    }

    // 9. Village fire: marinate the pasted burnt bones.
    if (late <= TBWT_LATE.tinsayBones && !q.has(ITEM.marinade)) {
        await q.travel('to fire 2', { ...T.fire, tol: 2 });
        await q.step('marinate', () => q.useOnLoc(ITEM.jogrePaste, q.locAt(FIRE.x, FIRE.z) ?? FIRE), () => q.has(ITEM.marinade), 12, 4);
        await q.converse([], () => !q.dialogOpen(), 4);
    }

    // 10. Tinsay: the intro, banana rum, the sandwich, the bones (his part done), then the vessel for the manual.
    const tin = /^tinsay$/i;
    // Tinsay takes no item between his thanks and his next request (tbwt_tinsay.rs2 opnpcu). A resume cannot tell whether
    // he has asked, so it talks first: he goes on to the request, or he asks for the item and "Yes." hands it over.
    // After the rum he thinks for p_delay(4) with the dialog shut (tbwt_tinsay_given_bananarum), as in the intro below.
    const tinsayAsks = async (request: RegExp) => {
        await q.talk('tinsay asks', tin, [/^yes/i], () => (seen(request, m) || seen(/i'm thinking/i, m)) && !q.dialogOpen(), T.tinsay, 80);
        await q.converse([/^yes/i], () => seen(request, m) && !q.dialogOpen(), 16);
    };
    if (late <= TBWT_LATE.tinsayManual) {
        await toCairn(T.tinsay);
        if (late <= TBWT_LATE.tinsayIntro) {
            m = mark();
            // tbwt_tinsay.rs2 shuts the dialog for p_delay(4) after "Tinsay pauses", then asks for the rum. The talk ends a
            // dialog that is shut for 3 ticks, and a second talk got his "Have you found my banana" question (practice
            // extra:tbwt-late-tinsay-resume): the talk ends at the pause, and converse waits for the rum line.
            await q.talk('tinsay intro', tin, [], () => seen(/i need banana in karamjan rum|tinsay pauses and then mutters/i, m) && !q.dialogOpen(), T.tinsay, 60);
            await q.converse([], () => seen(/i need banana in karamjan rum/i, m) && !q.dialogOpen(), 16);
        }
        if (late <= TBWT_LATE.tinsayRum) {
            m = mark();
            await give('tinsay rum', ITEM.bananaRum, tin, T.tinsay, [], () => !q.has(ITEM.bananaRum) && seen(/seaweed in monkey skin sandwich/i, m), 60);
        }
        if (late <= TBWT_LATE.tinsaySandwich) {
            m = mark();
            if (late === TBWT_LATE.tinsaySandwich) await tinsayAsks(/seaweed in monkey skin sandwich/i);
            await give('tinsay sandwich', ITEM.sandwich, tin, T.tinsay, [], () => !q.has(ITEM.sandwich) && seen(/marinated in karambwanji/i, m), 80);
        }
        if (late <= TBWT_LATE.tinsayBones) {
            m = mark();
            if (late === TBWT_LATE.tinsayBones) await tinsayAsks(/marinated in karambwanji/i);
            await give('tinsay bones', ITEM.marinade, tin, T.tinsay, [], () => !q.has(ITEM.marinade) && seen(/meet you in the village once you have helped/i, m), 60);
        }
        await give('tinsay manual', ITEM.vessel, tin, T.tinsay, [], () => q.has(ITEM.manual), 40);
        q.milestone('tinsay');
    }
    await fromCairn();

    // 11. Tiadeche: the manual completes the last brother (%tbwt_main 4).
    await q.travel('to tiadeche 2', { ...T.tiadeche, tol: 3 });
    m = mark();
    await give('tiadeche manual', ITEM.manual, tia, T.tiadeche, [], () => !q.has(ITEM.manual) && seen(/meet you in the village once you have helped/i, m), 60);
    q.milestone(4);

    // 12. Glory to Karamja, Timfraku: the reward.
    await gloryKaramja('glory 2');
    await q.travel('to timfraku', { ...T.ladder, tol: 1 });
    }
    await timfraku('timfraku reward', [/oh it was nothing really/i], () => questDone);
    off();
    await q.end(questDone, `qp=2`);
} catch (e) {
    await q.fail(`error ${(e as Error).message}`);
}
}

if (import.meta.main || !!(globalThis as { QUEST_SESSION?: unknown }).QUEST_SESSION) {
    await runTbwt();
}

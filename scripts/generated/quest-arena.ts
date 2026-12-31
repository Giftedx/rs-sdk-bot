// Fight Arena from preset quest_arena (beside Lady Servil), at the planner's state for the rival-fight-arena row:
// Attack 94, Magic 99, Prayer 43, Strength, Defence 1, 10 HP. Reward: 1,000 coins, 121,750 Attack and 21,750 Thieving
// (x25: 304,375 and 54,375), 2 QP (quest_arena.rs2 arena_quest_complete). Paths below are under
// vendor/rs-sdk/server/content/scripts/quests/quest_arena/.
// Varp %arenaquest (17, quest_arena.constant): 1 Lady Servil; 2 the chest (2613,3189) gives the Khazard helmet and
// armour; 3 the guard at 2615,3141 (arena_guard2) wants a drink; the barman (2566,3140) sells a Khali brew at stage 3+
// (khazard_barman.rs2); 5 the guard drinks it and gives the cell keys (khazard_guard.rs2:110-125); 6 the keys on
// Jeremy's cell door (2617,3167) put the player in the arena with the ogre (jeremy_servil.rs2:57-93); 8 the ogre dies;
// General Khazard sends the player to the cells (9, general_khazard.rs2:233-270); Hengrad (2598,3142) calls the guard
// and the scorpion comes (hengrad.rs2:1-70); 10 the scorpion dies, Khazard brings Bouncer; 11 Bouncer dies; 12 Khazard
// frees the Servils and attacks. Lady Servil at 12 queues the completion (lady_servil.rs2:14-19). Khazard himself
// (13) is not needed.
// Combat: the ogre, scorpion, Bouncer and Khazard are melee (configs/quest_arena.npc), so Protect from Melee (prayer
// index 14) sets their damage to 0 (npc_combat_melee.rs2:44-45). The strongest fire spell the pack allows (quest-lib fireBlow:
// Fire Wave at Magic 75 with blood runes, else Fire Blast or Bolt), staff of fire, every 5 ticks; a pack with no cast runes
// (a melee account, fireMelee) hits in melee with the worn weapon.
// The doors: fightarena_door1 (2617,3171 and 2585,3141) opens from the inside tile; from outside the guard lets a
// player in Khazard armour through (quest_arena.rs2:33-52).
// ARENA_FROM=<stage> starts later (debug presets with varp 17 set). On a started journal the quest sweep reads the
// stage from the journal (packages/workers/src/quest/resume.ts arenaJournalStage) and the script goes on where the
// account stands (arenaInPlace), else from the start tile beside Lady Servil (arenaFrom). The stage 6 handoff starts on
// the arena floor under melee protection with the disguise and cell keys. A resumed account without the Khazard armour
// searches the chest again (it gives back what the player lacks, quest_arena.rs2:5-28); at 5 the drunk guard gives
// spare keys (khazard_guard.rs2:78-83), so no brew.
// A stop of the session waits for the end of a fight (q.holdStop): the floor has no way out before Bouncer is dead, and
// the server takes no logout for 16 ticks after each attack. The safe places are the cells (9), the floor after a kill
// (10, 11: the next fighter comes after Khazard's or Jeremy's talk) and the corridor behind the arena door (12).
import { openQuest, type PlanToken } from './quest-lib';
import {
    findAttackerNpc,
    levelUpDialog,
    npcDead,
} from '../../packages/core/src/prayer-guard';
import { arenaContactTick, arenaFoe, arenaReleaseTicks } from '../../packages/workers/src/quest/helpers';
import { arenaLocked, arenaLockedNow, arenaPlace } from '../../packages/workers/src/quest/resume';
import { rechargePrayerNearest } from '../../packages/core/src/altar';
import { getWorld } from '../../packages/core/src/bot';
import { bearStop, passingStopsOn } from '../../packages/workers/src/quest/passing-stops';
import type { Session } from '../../packages/core/src/inprocess';

// Only a non-level-up dialog signals Khazard's post-kill cutscene; a Hitpoints level-up on the
// killing blow must be dismissed in place rather than exiting fight() early (leaving Khazard's
// subsequent summon dialog unclicked until Jeremy's fallback timer).
export function arenaPostKillDialog(dialogOpen: boolean, isLevelUp: boolean): boolean {
    return dialogOpen && !isLevelUp;
}

// @arena_release_scorp / @arena_release_bouncer release the NPC west of x=2606 within 4-6 ticks
// of dialog close; waiting 12 ticks avoids interrupting a live cutscene while cutting missed-cutscene
// waits before re-triggering via Jeremy (jeremy_servil.rs2:39-44).
export const ARENA_RETRIGGER_TICKS = 12;

const SERVIL = { x: 2566, z: 3199 };
const CHEST = { x: 2613, z: 3189 };                         // arena_guard_chest_shut (75), forceapproach north
const DOOR_N = { x: 2617, z: 3171 };                        // fightarena_door1, north wall of the inside tile
const DOOR_W = { x: 2585, z: 3141 };                        // fightarena_door1, west wall of the inside tile
const GUARD2 = { x: 2615, z: 3141 };                        // arena_guard2 (254), the drunk guard
const BARMAN = { x: 2566, z: 3140 };
const CELL = { id: 80, x: 2617, z: 3167 };                  // arena_jeremydoor
const HENGRAD = { x: 2598, z: 3142 };
const ARENA_DOOR = { x: 2606, z: 3152 };                    // fightarena_door2
const JEREMY = { x: 2602, z: 3154 };                        // jeremy_servil_arena (266) on the floor
const LAST_PAGE = /at least have the pleasure of killing you/i; // general_khazard_attack: stage 12, and he attacks
const ITEM = { helmet: 74, armour: 75, keys: 76, brew: 77, prayerPot: [2434, 139, 141, 143], food: 379, coins: 995 };
const NPC = { guard2: 254 };
const PFM = 14;                                             // protect_from_melee (sdk PRAYER_INDICES)
const PRAYER_REFILL = 8;
// The three fights took up to 19 points under the prayer guard. With fewer at the way in, the altar comes first.
// Bench: extra:sweep-arena-low-prayer-corridor, extra:sweep-arena-low-prayer-outside,
// extra:sweep-arena-low-prayer-floor, extra:sweep-arena-low-prayer-fled.
export const ARENA_ENTRY_POINTS = 25;
export const arenaAltarFirst = (points: number, level: number, locked: boolean): boolean => !locked && points < Math.min(ARENA_ENTRY_POINTS, level);

// A lost connection leaves the account in the fight for up to 25 ticks, and a prayer that is off then gives the ogre 4 free
// hits. So the prayer stays on in his fight while the points also pay for the other two. Bouncer takes up to 404 ticks and 23
// points with the prayer on for each hit only, and the scorpion up to 5.
export type ArenaFight = 'ogre' | 'scorpion' | 'bouncer';
const STEADY_POINTS = 32;
export const arenaSteady = (fight: ArenaFight, points: number): boolean => fight === 'ogre' && points > STEADY_POINTS;

export async function runQuestArena(opts: { session?: Session; cap?: number; stop?: () => boolean; burst?: boolean; /** Attack XP to have before the reward: Khazard and the guards of the way out give it. */ attackXp?: number } = {}): Promise<{ ok: boolean; detail: string }> {
const g = globalThis as { QUEST_SCRIPT_ID?: string };
const prevScriptId = g.QUEST_SCRIPT_ID;
g.QUEST_SCRIPT_ID = 'quest-arena';
const q = await openQuest({ session: opts.session, stop: opts.stop, cap: opts.cap ?? 2500, eatAt: 6, food: [ITEM.food], burst: opts.burst ?? true, lowHpPlanned: arenaLockedNow(opts.session) });
let offDone: (() => void) | undefined;
let cover: { release(): void } | undefined;
try {
    const FROM = q.stageFrom('ARENA_FROM');
    console.log(`ARENA_FROM ${FROM}`);
    const entry = q.pos();
    const start = entry && { x: entry.worldX, z: entry.worldZ, level: entry.level };
    const onFloor = arenaPlace(start) === 'floor';
    let questDone = false;
    // A retreat has nowhere to go from the floor or a cell, and the prayer takes the hits at each Hitpoints level. With a meal
    // left, the Hitpoints floor eats it first.
    const planHp = () => q.planLowHp(arenaLockedNow(q.s) && !q.has(ITEM.food));
    planHp();
    // A session that ended another quest before this one still holds its message.
    const doneMsgs = (): number => q.msgCount(/quest complete|completed the\s+fight arena/i);
    const doneMsgs0 = doneMsgs();
    offDone = q.s.onTick(() => { planHp(); if (doneMsgs() > doneMsgs0) questDone = true; });
    const prayers = (): any => q.st()?.prayers;
    const points = (): number => prayers()?.prayerPoints ?? 0;
    const pfmOn = (): boolean => points() > 0 && prayers()?.activePrayers?.[PFM] === true;
    const here = () => { const p = q.pos(); return p && { x: p.worldX, z: p.worldZ, level: p.level }; };
    // To the nearest altar and back to the north door. The disguise opens the door from both sides.
    const toAltar = async (): Promise<void> => {
        const inside = place() !== undefined, before = points();
        if (inside) {
            await q.dash('corridor north', DOOR_N.x, DOOR_N.z, 0, 40);
            await doorThrough('north door to the altar', DOOR_N, () => (q.pos()?.worldZ ?? 0) > DOOR_N.z);
        }
        const done = await rechargePrayerNearest(q.s as any, await getWorld(), { legTimeoutTicks: 150, destination: { x: DOOR_N.x, z: DOOR_N.z + 1, level: 0 } });
        console.log(`ARENA_PRAY ${JSON.stringify({ stage: FROM, ok: done.ok, altar: done.altar?.name, before, after: done.after, detail: done.detail })}`);
        if (!inside) return;
        await q.walk('to north door', [{ x: DOOR_N.x, z: DOOR_N.z + 1, tol: 1 }]);
        await doorThrough('north door', DOOR_N, () => (q.pos()?.worldZ ?? 9999) <= DOOR_N.z, ['R', 'R']);
    };
    const guardEntry = async () => {
        await keepPrayer();
        const locked = arenaLocked(here());
        if (arenaAltarFirst(points(), q.s.sdk.getSkill('Prayer')?.baseLevel ?? 1, locked)) await toAltar();
        if (points() <= PRAYER_REFILL) {
            if (!locked) await q.fail('insufficient prayer for the arena cutscene');
            // The cells have no way out either, and a stop here would find the same points at the next start.
            console.log(`WARN arena: ${points()} prayer points and no way to an altar, fighting on`);
            return;
        }
        // The guard turns the prayer on when a fighter comes. The ogre fights Justin and hits the player 3 ticks after the
        // player's own attack. The scorpion hits 3 ticks after it appears, for up to 5. A prayer that is on through both
        // cutscenes costs 19 of 47 points, and the bouncer needs up to 18.
        if (q.prayerGuardOn()) return;
        if (!await q.waitUntil(pfmOn, 4)) await q.fail('melee protection unconfirmed before arena entry');
    };
    let potions = 0, casts = 0, blows = 0;
    const setPfm = async (on: boolean): Promise<void> => {
        if (q.prayerGuardOn()) {
            if (on && points() > 0 && (q.s.sdk.getSkill('Prayer')?.baseLevel ?? 0) >= 43) {
                cover ??= q.protectPrayer(PFM);
            }
            return;
        }
        if (on && points() <= 0) await keepPrayer();
        if (pfmOn() === on || (on && points() <= 0)) return;
        await q.step(`protect from melee ${on ? 'on' : 'off'}`, () => q.s.direct({ type: 'togglePrayer', prayerIndex: PFM, reason: 'SDK' }), () => pfmOn() === on, 3, 3);
    };
    const keepPrayer = async (): Promise<void> => {
        if (points() > PRAYER_REFILL) return;
        const pot = ITEM.prayerPot.find(id => q.has(id));
        if (!pot) return;
        const p0 = points();
        potions++;
        await q.step('prayer potion', () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(pot)!, optionIndex: 1, reason: 'SDK' }), () => points() > p0, 3, 2);
    };
    const worn = (id: number) => (q.st()?.equipment ?? []).some((e: any) => e?.id === id);
    const npcId = (id: number): any => (q.st()?.nearbyNpcs ?? []).filter((n: any) => n.id === id).sort((a: any, b: any) => a.distance - b.distance)[0];
    // Talk-to an NPC found by type id (several Khazard Guard types share the name), bursting its verified plan on try 0.
    const talkId = async (label: string, id: number, pats: RegExp[], ok: () => boolean, maxTicks = 60, stopOpen = false, plan?: readonly PlanToken[]): Promise<void> => {
        const done = (): boolean => ok() && (stopOpen || !q.dialogOpen());
        for (let i = 0; i < 3; i++) {
            await q.guard(label);
            if (done()) return;
            if (i > 0) q.stats.retries++;
            const n = npcId(id);
            if (!n) await q.fail(`${label}: no npc ${id}`);
            await q.talkTo(n);
            await q.waitUntil(() => q.dialogOpen() || done(), 25);
            if (done()) return;
            const planned = i === 0 ? (plan ?? q.planFor(label)) : undefined;
            let shut = 0;
            await q.converse(pats, () => { shut = q.dialogOpen() ? 0 : shut + 1; return done() || shut >= 3; }, maxTicks, !stopOpen, planned);
            if (ok()) return;
        }
        await q.fail(`talk ${label}`);
    };
    const lastMsg = (re: RegExp): number => Math.max(-1, ...(q.st()?.gameMessages ?? []).filter((m: any) => m.type === 0 && re.test(m.text)).map((m: any) => m.observationId ?? m.tick));
    // A door that may open directly or after a guard's pages: click it, burst guard plan when present, until through().
    const doorThrough = async (label: string, d: { x: number; z: number }, through: () => boolean, plan?: readonly PlanToken[]): Promise<void> => {
        for (let i = 0; i < 4 && !through(); i++) {
            await q.guard(label);
            if (i > 0) q.stats.retries++;
            const l = q.findLoc(l => l.x === d.x && l.z === d.z && (l.optionsWithIndex ?? []).some((o: any) => /^open$/i.test(o.text)));
            if (l) await q.opLoc(l, q.opIndex(l, /^open$/i));
            await q.waitUntil(() => through() || q.dialogOpen(), 8);
            if (through()) break;
            if (q.dialogOpen()) await q.converse([], through, 25, true, i === 0 ? plan : undefined);
            else await q.waitUntil(through, 8);
        }
        if (!through()) await q.fail(label);
    };
    // Fire Wave every 5 ticks (or melee, fireBlow) on the NPC until it is gone (dead) or done() holds; Protect from
    // Melee kept on. A melee fight at Attack 95, Strength 83 takes longer than a cast, so each fight allows 600 ticks. The
    // ogre, scorpion and Bouncer come out of cages on the arena's east side (gates at x 2606, arena_inactivegate,
    // spawns 2607,3159 / 3162 / 3165, quest_arena.rs2 arena_release_*): a cast while one is still inside sent the bot
    // walking into the gate for line of sight, the gate shut behind it after 6 ticks, and every later cast was
    // cant_reach (proof run p1). So the bot casts only once the NPC's tile is west of x 2606. Each cage also holds a
    // static spawn (2608,3159 / 3162 / 3165, maps/m40_49.jm2); when one is out of its cage the cutscene sends it at the
    // player and adds another (jeremy_servil.rs2:95-111), so the target is the one attacking the player, else the
    // nearest one out ("I'm already under attack!" for 300 ticks in a test run that cast on the wrong ogre).
    let refused: number | undefined, refusedAt = -1;
    const attacker = (ignore?: number) => {
        const slot = (q.s as any).client?.selfSlot;
        return findAttackerNpc(q.st() ?? {}, Number.isSafeInteger(slot) && slot >= 0 ? 32768 + slot : undefined, ignore);
    };
    const target = (re: RegExp): any => {
        const all: any[] = (q.st()?.nearbyNpcs ?? []).filter((n: any) => re.test(n.name) && !npcDead(n, q.st()) && n.distance <= 20).sort((a: any, b: any) => a.distance - b.distance);
        // Any NPC already on the player first (a scorpion left out by an earlier run attacked during the ogre fight).
        const foe = arenaFoe(attacker, refused);
        return foe ?? all.find(n => (n.tileX ?? n.x) <= 2605);
    };
    // Jeremy, from any tile of the floor: after a flee to the west side he is out of sight.
    const jeremyNear = async (): Promise<any> => {
        const seen = () => q.npc(/^jeremy servil$/i);
        if (!seen() && inArena()) await q.dash('to Jeremy', JEREMY.x, JEREMY.z + 1, 2, 40);
        return seen();
    };
    const attackGoal = opts.attackXp ?? Number(process.env.ARENA_ATTACK_XP ?? 0);
    const xpShort = (): boolean => q.xp('Attack') < attackGoal;
    // `retrigger`: Jeremy's talk brings the fighter out when none is out after ARENA_RETRIGGER_TICKS; 'now': at once.
    const fight = async (label: ArenaFight, re: RegExp, done: () => boolean, maxTicks = 600, retrigger: boolean | 'now' = false): Promise<void> => {
        // With an Attack goal the points go to the fights after Bouncer. Four free ogre hits take about 12 of 43 Hitpoints.
        let steady = !attackGoal && q.prayerGuardOn() && arenaSteady(label, points()) ? q.protectPrayer(PFM, 'steady') : undefined;
        const release = () => { steady?.release(); steady = undefined; };
        const off = q.s.onTick(() => { if (!arenaSteady(label, points())) release(); });
        try { await fightOut(label, re, done, maxTicks, retrigger); } finally { off(); release(); }
    };
    const fightOut = async (label: ArenaFight, re: RegExp, done: () => boolean, maxTicks: number, retrigger: boolean | 'now'): Promise<void> => {
        const t0 = q.T();
        refused = undefined;
        const runes0 = lastMsg(/do not have enough/i);
        // Magic XP for a cast, Attack, Strength or Defence XP for a melee hit; Hitpoints XP comes with either.
        const combatXp = (): number => q.xp('Hitpoints');
        const xp0 = combatXp();
        let gone = 0, seen = false, contact = -1, lastXp = xp0;
        let blocked = lastMsg(/already under attack/i);
        let lastTarget = -1;
        let levelUpAt = -1;
        let release: { index: number; tick: number } | undefined;
        let waiting = retrigger === 'now' ? ARENA_RETRIGGER_TICKS - 1 : 0;
        for (let t = 0; t < maxTicks && !done(); t++) {
            await q.guard(label);
            await keepPrayer();
            if (!pfmOn() && points() > 0) await setPfm(true);
            const ua = lastMsg(/already under attack/i);
            if (ua > blocked) {
                blocked = ua;
                // The answer to a click from before the change can come one or two ticks after it.
                if (lastTarget >= 0 && q.T() - refusedAt > 2) { refused = lastTarget; refusedAt = q.T(); }
                const near: any[] = (q.st()?.nearbyNpcs ?? []).filter((x: any) => x.distance <= 10);
                console.log(`WARN under attack at ${q.T()}: ${near.map((x: any) => `${x.name}@${x.tileX ?? x.x},${x.tileZ ?? x.z} t=${x.targetIndex} c=${x.inCombat}`).join('; ')}`);
            }
            if (lastTarget >= 0) contact = arenaContactTick(q.st()?.combatEvents ?? [], lastTarget, contact, q.T(), q.s.tick());
            if (combatXp() > lastXp) { lastXp = combatXp(); contact = q.T(); }
            const n = target(re);
            const isLevelUp = q.dialogOpen() && levelUpDialog(q.st(), q.s.tick(), q.s.client);
            if (!n) {
                // Exit immediately when the post-kill cutscene dialog opens so the caller bursts it cleanly.
                // Never exit on a level-up dialog from the killing blow: click it and wait for Khazard's page.
                if (seen && arenaPostKillDialog(q.dialogOpen(), isLevelUp)) break;
                if (q.dialogOpen()) {
                    const d = q.s.sdk.getDialog();
                    if (d && !d.isWaiting) void q.s.sdk.sendClickDialog(0);
                }
                if (seen && !isLevelUp && ++gone >= 4) break;
                // No fighter out after ARENA_RETRIGGER_TICKS: Jeremy's talk at stages 9 and 10 runs the cage release
                // again (jeremy_servil.rs2:39-44; the scorpion stayed in its cage for 300 ticks in proof run r3).
                if (!seen && !q.dialogOpen() && retrigger && ++waiting % ARENA_RETRIGGER_TICKS === 0 && waiting <= ARENA_RETRIGGER_TICKS * 4) {
                    const j = await jeremyNear();
                    console.log(`WARN ${label}: none out at ${q.T()}, talking to Jeremy (${j ? `${j.x},${j.z}` : 'not seen'})`);
                    if (j) { await q.talkTo(j); await q.waitUntil(() => q.dialogOpen(), 15); await q.converse([], () => !q.dialogOpen(), 20, true, ['R', 'R']); }
                }
                await q.waitTicks(1); continue;
            }
            gone = 0;
            const levelUp = isLevelUp && q.prayerGuardOn() && points() > 0;
            // A flick or the next attack clears a level-up. Only answer a page that survives both.
            if (!levelUp) levelUpAt = -1;
            else if (levelUpAt < 0) levelUpAt = q.T();
            const dismiss = levelUp && q.T() - levelUpAt < 2;
            if (q.dialogOpen() && !dismiss) {
                const d = q.s.sdk.getDialog();
                if (d && !d.isWaiting) void q.s.sdk.sendClickDialog(0);
            }
            const canAct = dismiss || !q.dialogOpen();
            let locked = false;
            if (canAct && !seen && re.test(n.name)) {
                release ??= { index: n.index, tick: q.T() + arenaReleaseTicks(label, n) };
                if (release.index === n.index && q.T() < release.tick) locked = true;
            }
            if (canAct && !locked) {
                const b = await q.fireBlow(n);
                if (b) {
                    // A stray fighter can engage before the quest target. Its death does not advance the journal.
                    if (re.test(n.name)) seen = true;
                    lastTarget = n.index; if (contact < 0) contact = q.T();
                    if (b === 'cast') casts++;
                    else blows++;
                }
            }
            if (contact >= 0 && q.T() - contact > 60) await q.fail(`${label}: no blow landed`);
            if (lastMsg(/do not have enough/i) > runes0) await q.fail('out of runes');
            await q.waitTicks(1);
        }
        console.log(`NOTE ${label} ${q.T() - t0} ticks casts=${casts} melee=${blows} prayer=${points()} potions=${potions} hp=${q.hp()}`);
        if (!done() && (target(re) || !seen)) await q.fail(`${label}: not dead`);
    };
    const place = () => arenaPlace(here());
    const inArena = (): boolean => place() === 'floor';
    let stop: Awaited<ReturnType<typeof q.holdStop>> | undefined;
    const northDoor = async (through: () => boolean): Promise<void> => {
        await q.walk('to north door', [{ x: DOOR_N.x, z: DOOR_N.z + 1, tol: 1 }]);
        if (FROM >= 6) stop = await q.holdStop();
        await doorThrough('north door', DOOR_N, through, ['R', 'R']);
    };
    const westDoorIn = async (): Promise<void> => {
        await q.walk('back to west door', [{ x: DOOR_W.x - 1, z: DOOR_W.z, tol: 1 }]);
        await doorThrough('west door in', DOOR_W, () => (q.pos()?.worldX ?? 0) >= DOOR_W.x, ['R', 'R']);
    };

    // 1. Lady Servil: "Can I help you?".
    if (FROM < 1) {
        await q.talk('servil 1', /^lady servil$/i, [/can i help you/i], () => q.sawText(/i'll be waiting here for you|reward you handsomely/i), SERVIL, 60);
        q.milestone(1);
    }

    // 2. The chest in the guards' house: Open swaps to open chest, Search adds helmet + armour before its mesbox
    // (quest_arena.rs2:1-31). Batch-equipping both pieces closes the mesbox via OpHeldHandler in one tick.
    const owns = (id: number): boolean => q.has(id) || worn(id);
    if (FROM < 2 || (FROM < 9 && !place() && !(owns(ITEM.helmet) && owns(ITEM.armour)))) {
        await q.walk('to chest', [{ x: CHEST.x, z: CHEST.z + 1, tol: 1 }]);
        const chest = () => q.findLoc(l => l.x === CHEST.x && l.z === CHEST.z && /chest/i.test(l.name));
        const isOpenChest = (): boolean => (chest()?.optionsWithIndex ?? []).some((o: any) => /search/i.test(o.text));
        if (!isOpenChest()) {
            await q.step('open chest', () => { const c = chest(); return c ? q.opLoc(c, q.opIndex(c, /open/i)) : q.waitTicks(1); }, () => isOpenChest() || (owns(ITEM.helmet) && owns(ITEM.armour)), 8, 3);
        }
        await q.step('search chest', () => { const c = chest(); return c ? q.opLoc(c, q.opIndex(c, /search/i)) : q.waitTicks(1); }, () => owns(ITEM.helmet) && owns(ITEM.armour), 8, 4);
        q.milestone(FROM < 2 ? 2 : 'armour again');
    }
    const toWear = [ITEM.helmet, ITEM.armour].filter(id => q.has(id) && !worn(id));
    if (toWear.length) {
        await q.step('wear khazard armour', async () => {
            for (const id of toWear) {
                const sl = q.slot(id);
                if (!worn(id) && sl !== undefined) await q.s.direct({ type: 'useInventoryItem', slot: sl, optionIndex: 2, reason: 'SDK' });
            }
        }, () => toWear.every(id => worn(id)), 4, 3);
    }

    // 3. In by the north door (the guard lets a Khazard guard through), the guard by the south cells.
    if (FROM < 6) {
        // A run resumed outside at 3 with no brew goes to the barman first; one with the brew takes the nearer door.
        const wantsBrew = (): boolean => FROM < 5 && !q.has(ITEM.brew) && !q.has(ITEM.keys);
        if (!place() && !(FROM >= 3 && wantsBrew())) {
            if (FROM >= 3 && q.cheb(DOOR_W.x - 1, DOOR_W.z) < q.cheb(DOOR_N.x, DOOR_N.z + 1)) await westDoorIn();
            else await northDoor(() => (q.pos()?.worldZ ?? 9999) <= DOOR_N.z);
        }
        // The east corridor (x 2617, z 3151-3171) is walked with client-routed clicks: walkPath takes the cell doors
        // beside it (arena_prisondoor 2617,3159 and 2617,3163, Jeremy's 2617,3167; west walls, maps/m40_49.jm2) for
        // doors on its way and clicks them ("The cell gate is securely locked", 79-89 idle ticks a time in test runs;
        // blockDoorTemporarily did not stop it). South of z 3151 walkPath opens the real doors (loc_1533 2616,3147,
        // loc_1530 2609,3143), where a client-routed click stops.
        const toGuard2 = async () => {
            if ((q.pos()?.worldZ ?? 0) > 3151) await q.dash('corridor south', 2617, 3151, 0, 30);
            await q.walk('to guard', [{ x: GUARD2.x, z: GUARD2.z + 2, tol: 2 }]);
        };
        if (FROM < 3) {
            await toGuard2();
            await talkId('guard 1', NPC.guard2, [], () => q.sawText(/fall asleep/i));
            q.milestone(3);
        }
        // 4. The barman, out by the west door (free from the inside tile), back in past the guard there. At 5 the guard
        // has drunk the brew and gives spare keys instead.
        if (wantsBrew()) {
            if (place()) {
                await q.walk('to west door', [{ x: DOOR_W.x, z: DOOR_W.z, tol: 1 }]);
                await doorThrough('west door out', DOOR_W, () => (q.pos()?.worldX ?? 0) < DOOR_W.x);
            }
            await q.walk('to barman', [{ x: BARMAN.x + 1, z: BARMAN.z + 1, tol: 2 }]);
            await q.talk('barman', /^khazard barman$/i, [/khali brew/i], () => q.has(ITEM.brew), BARMAN, 40);
            q.milestone(4);
            await westDoorIn();
        }
        // 5. The brew for the cell keys (khazard_guard.rs2:88-123, or spare keys at stage 5:79-82); skip trailing chat.
        if (!q.has(ITEM.keys)) {
            await toGuard2();
            const guard2Plan = q.has(ITEM.brew) ? q.planFor('guard 2') : (['R', 'R', 'R'] as const);
            await talkId('guard 2', NPC.guard2, [], () => q.has(ITEM.keys), 80, true, guard2Plan);
            q.milestone(5);
        }
        // 6. The keys on Jeremy's cell door; the server walks the player into the arena and lets the ogre out. From the
        // guard the corridor is north through loc_1533 (2616,3147). The walk south to the first guard talk opens it; a
        // run resumed at 3 came in by the west door, and its walk to the corridor took the cell gates instead ("The
        // cell gate is securely locked", hosted bench extra:sweep-arena-resume-s3, 3 of 3 seeds).
        if ((q.pos()?.worldZ ?? 0) < 3151) {
            await q.openDoor('door 2616,3147', 2616, 3147);
            await q.dash('to corridor', 2617, 3151, 0, 30);
        }
        await setPfm(true);
        await q.dash('to cell', CELL.x, CELL.z, 0, 30);
        await setPfm(true);
        await guardEntry();
        if (q.cheb(CELL.x, CELL.z) > 0) await q.dash('to cell', CELL.x, CELL.z, 0, 30);
        stop = await q.holdStop();
        await q.step('keys on cell', async () => {
            await q.useOnLoc(ITEM.keys, CELL);
        }, () => inArena() || q.dialogOpen() || q.sawText(/i have the keys/i), 15, 4);
        if (!inArena()) {
            await q.waitUntil(() => q.dialogOpen() || inArena(), 10);
            await q.converse([], () => inArena(), 60, true, q.dialogOpen() ? ['R', 'R', 'R'] : undefined);
        }
        if (!inArena()) await q.fail('not in the arena');
        q.milestone(6);
    }

    // 8. The ogre; Khazard's pages, then the cells.
    const inCells = (): boolean => place() === 'cells';
    // A run resumed at 6-11 outside. At 9-11 the guard at the north door puts the player in the arena; at 6 and 8 he
    // lets the disguise in, and the arena door opens from its outside tile (quest_arena.rs2:33-57, 88-99, 125-131).
    if (FROM >= 6 && FROM < 12 && !inArena() && !inCells()) {
        await guardEntry();
        if (!place()) await northDoor(FROM >= 9 ? inArena : () => (q.pos()?.worldZ ?? 9999) <= DOOR_N.z);
        if (!inArena()) {
            await q.dash('corridor south', 2617, 3151, 0, 30);
            await q.openDoor('door 2613,3150', 2613, 3150);
            await q.dash('to arena door', ARENA_DOOR.x + 1, ARENA_DOOR.z - 1, 0, 30);
            await doorThrough('arena door in', ARENA_DOOR, () => inArena() || inCells());
        }
    }
    if (FROM < 12) stop ??= await q.holdStop();
    if (FROM < 8) {
        await setPfm(true);
        if (FROM === 6 && inArena() && !target(/^khazard ogre$/i) && !q.dialogOpen()) {
            const jeremy = await jeremyNear();
            if (jeremy) await q.talkTo(jeremy);
        }
        await q.waitUntil(() => q.dialogOpen() || !!target(/^khazard ogre$/i), 15);
        if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 15, true, ['R']);
        await fight('ogre', /^khazard ogre$/i, () => inCells(), 600, FROM === 6);
        q.milestone(8);
        await q.waitUntil(() => q.dialogOpen() || inCells(), 15);
    }
    if (FROM < 9) {
        if (FROM < 8 && !inCells()) await q.converse([], () => inCells() || !q.dialogOpen(), 60, true, q.dialogOpen() ? ['R', 'R', 'R', 'R', 'R', 'R', 'R'] : undefined);
        // The kill runs the cutscene only when Justin Servil is within 15 tiles of the tile 8 east of the player
        // (khazard_ogre.rs2 defeat_arena_ogre); a melee account that chased the ogre west got no cutscene (hosted run
        // 47447378990 seed 9, at 2602,3167). Khazard's talk at that stage ends in the cells (general_khazard.rs2:17-19, 42-52).
        for (let i = 0; i < 3 && !inCells(); i++) {
            if (!(FROM === 8 && onFloor) || i > 0) await q.waitUntil(() => q.dialogOpen() || inCells(), 5);
            if (q.dialogOpen()) { await q.converse([], () => inCells() || !q.dialogOpen(), 60, true); continue; }
            const k = q.npc(/^general khazard$/i);
            console.log(`WARN ogre: no cutscene at ${q.T()}, talking to Khazard (${k ? `${k.x},${k.z}` : 'not seen'})`);
            if (!k) break;
            await q.talkTo(k);
            await q.waitUntil(() => q.dialogOpen() || inCells(), 20);
            await q.converse([], () => inCells(), 60, true);
        }
        if (!inCells()) await q.fail('not in the cells');
        // Wait for the cell guard's final page (general_khazard.rs2:79) and close it so prayer toggle clears protect.
        await q.waitUntil(() => q.dialogOpen(), 15);
        if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 10, true, ['R']);
        q.milestone(9);
        await stop?.safePoint();
    }

    // 10-11. Hengrad calls the guard; the scorpion, then Bouncer.
    if (FROM < 12) {
        if (inCells()) {
            await setPfm(true);
            await guardEntry();
            await q.talk('hengrad', /^hengrad$/i, [], () => inArena() || q.sawText(/good luck friend/i), HENGRAD, 80, true);
            if (!inArena()) await q.waitUntil(() => inArena(), 45);
        }
        // A run resumed on the floor finds no announcement: Jeremy's talk brings the fighter out (jeremy_servil.rs2:39-44).
        const resumedHere = FROM >= 9 && onFloor;
        if (FROM < 10 && !resumedHere) {
            await q.waitUntil(() => q.dialogOpen() || !!target(/^khazard scorpion$/i), 15);
            if (q.dialogOpen()) await q.converse([], () => !q.dialogOpen(), 15, true, ['R']);
        }
        if (!inArena()) await q.fail('not back in the arena');
        await setPfm(true);
        const t0 = q.T();
        if (FROM < 10) {
            if (!resumedHere) await q.waitUntil(() => !!target(/^khazard scorpion$/i), 20);
            await fight('scorpion', /^khazard scorpion$/i, () => false, 600, resumedHere ? 'now' : true);
            q.milestone(10);
            await stop?.safePoint();
            // Dismiss any trailing Hitpoints level-up dialog, then burst Khazard's 2-page Bouncer summon
            // (general_khazard.rs2:81-84) and enter fight('bouncer') immediately so no dialog stalls the spawn.
            for (let t = 0; t < 15 && !target(/^bouncer$/i); t++) {
                if (q.dialogOpen()) {
                    if (levelUpDialog(q.st(), q.s.tick(), q.s.client)) {
                        const d = q.s.sdk.getDialog();
                        if (d && !d.isWaiting) void q.s.sdk.sendClickDialog(0);
                    } else {
                        await q.converse([], () => !q.dialogOpen(), 20, true, ['R', 'R']);
                        break;
                    }
                }
                await q.waitTicks(1);
            }
        }
        if (FROM < 11) {
            await fight('bouncer', /^bouncer$/i, () => false, 600, FROM === 10 ? 'now' : true);
            q.milestone(11);
            await stop?.safePoint();
            // Khazard's 5 pages (general_khazard.rs2:87-91, 101-103) free the Servils (12) and start his attack.
            await q.waitUntil(() => q.dialogOpen() || q.sawText(LAST_PAGE), 15);
            await q.converse([], () => q.sawText(LAST_PAGE) && !q.dialogOpen(), 40, true, q.dialogOpen() ? ['R', 'R', 'R', 'R', 'R'] : undefined);
        } else {
            // Jeremy asks what Khazard wants, and Khazard's answer ends the same way (general_khazard_agreement).
            await q.talk('jeremy 11', /^jeremy servil$/i, [], () => q.sawText(LAST_PAGE), JEREMY, 40);
        }
        console.log(`NOTE arena fights ${q.T() - t0} ticks`);
        q.milestone(12);
    }

    // Khazard attacks now, and four guards stand beside the way out: with a goal for Attack XP their damage is the XP.
    const slay = async (label: string, re: RegExp, reach: number, maxTicks = 200, on = (): boolean => true): Promise<void> => {
        const t0 = q.T(), blows0 = blows;
        let gone = 0, prey = -1, moved = q.T(), at = '';
        const outOfReach = new Set<number>();
        for (let t = 0; t < maxTicks && xpShort() && on() && gone < 3; t++) {
            await q.guard(label);
            await keepPrayer();
            const all: any[] = (q.st()?.nearbyNpcs ?? []).filter((n: any) => re.test(n.name) && !npcDead(n, q.st()) && n.distance <= reach && !outOfReach.has(n.index));
            const n = all.find(x => x.index === prey) ?? all.sort((a, b) => a.distance - b.distance)[0];
            if (!n) { gone++; await q.waitTicks(1); continue; }
            // A guard beside the north door can stand on a tile with no way to it (2616,3170 from 2617,3169): take another.
            const now = `${q.pos()?.worldX},${q.pos()?.worldZ}`;
            const blow = ((q.st()?.combatEvents ?? []) as any[]).some(e => e.type === 'damage_dealt' && e.targetIndex === n.index && e.tick >= q.s.tick() - 1);
            if (n.index !== prey || now !== at || blow) moved = q.T();
            else if (q.T() - moved >= 8) { outOfReach.add(n.index); prey = -1; continue; }
            at = now;
            gone = 0; prey = n.index;
            if (q.dialogOpen()) { const d = q.s.sdk.getDialog(); if (d && !d.isWaiting) void q.s.sdk.sendClickDialog(0); }
            if (await q.fireBlow(n)) blows++;
            await q.waitTicks(1);
        }
        console.log(`NOTE ${label} ${q.T() - t0} ticks melee=${blows - blows0} prayer=${points()} hp=${q.hp()} attackXp=${q.xp('Attack')}`);
    };
    // Under the prayer Khazard takes about 1 point for 20 ticks and no Hitpoints. With no point left he hits up to 7 of 43, and
    // the guards, who hit up to 3, give the rest of the XP.
    if (inArena() && xpShort()) await slay('khazard', /^general khazard$/i, 20, 400, () => points() > 0);

    // Out by the arena door (from the inside it opens and moves the player out, quest_arena.rs2:125-136), north to Servil.
    // A run resumed at 12 from the start tile is outside already and needs no prayer.
    if ((q.pos()?.worldZ ?? 9999) <= DOOR_N.z) await setPfm(true);
    if (inArena()) {
        await q.walk('to arena door', [{ x: ARENA_DOOR.x - 1, z: ARENA_DOOR.z + 1, tol: 0 }]);
        await doorThrough('arena door', ARENA_DOOR, () => !inArena());
        // The last forced step to the corridor still holds movement for this tick.
        if (q.pos()?.worldX === 2607 && q.pos()?.worldZ === 3151) await q.waitTicks(1);
    }
    await stop?.safePoint();
    stop?.release();
    // From the arena door (out at 2607,3151) east past the open loc_1530 at 2613,3150 and up the corridor. The north
    // door opens from its own tile; a click from outside (z 3172) after stage 12 makes the guard attack
    // (khazard_guard_generals_pet), so the bot never steps back.
    if (points() < 20) { const pot = ITEM.prayerPot.find(id => q.has(id)); if (pot) { potions++; await q.s.direct({ type: 'useInventoryItem', slot: q.slot(pot)!, optionIndex: 1, reason: 'SDK' }); } }
    if ((q.pos()?.worldZ ?? 0) <= DOOR_N.z) {
        if ((q.pos()?.worldX ?? 0) < 2616) {
            await q.openDoor('door 2613,3150', 2613, 3150);
            if (xpShort()) await slay('door guard', /^khazard guard$/i, 6);
            await q.dash('to corridor', 2617, 3151, 0, 30);
        }
        if (xpShort()) await q.dash('to corridor guards', 2617, 3160, 1, 30);
        if (xpShort()) await slay('corridor guards', /^khazard guard$/i, 9);
        await q.dash('corridor north', DOOR_N.x, DOOR_N.z, 0, 30);
        await doorThrough('north door out', DOOR_N, () => (q.pos()?.worldZ ?? 0) > DOOR_N.z);
    }
    await q.walk('to servil', [{ x: SERVIL.x, z: SERVIL.z - 2, tol: 3 }]);
    if (!q.prayerGuardOn() && pfmOn()) await q.s.direct({ type: 'togglePrayer', prayerIndex: PFM, reason: 'SDK' });
    await q.talk('servil 2', /^lady servil$/i, [], () => questDone, SERVIL, 60);
    await q.waitUntil(() => questDone, 10);
    q.milestone('complete');
    if (questDone && passingStopsOn()) {
        cover?.release();
        cover = undefined;
        await bearStop(q);
    }
    const detail = `qp=2 questMsg=${questDone} casts=${casts} melee=${blows} potions=${potions} prayerLeft=${points()}`;
    if (opts.session) { await q.dispose(); if (!questDone) throw Error(detail); return { ok: true, detail }; }
    await q.end(questDone, detail);
    return { ok: questDone, detail };

} catch (e) { if (opts.session) { await q.dispose(); throw e; } await q.fail(String(e)); return { ok: false, detail: String(e) }; }
finally { cover?.release(); offDone?.(); if (prevScriptId === undefined) delete g.QUEST_SCRIPT_ID; else g.QUEST_SCRIPT_ID = prevScriptId; }
}

if (import.meta.main || !!(globalThis as { QUEST_SESSION?: Session }).QUEST_SESSION) await runQuestArena();

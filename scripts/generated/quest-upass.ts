// Underground Pass from preset quest_upass (King Lathas's room, Ardougne castle level 1; every skill 99; Plague City
// and Biohazard done; shortbow, 5 iron arrows, tinderbox, rope, bucket and 14 lobsters from a helper). Reward: 5 QP,
// 30,000 Agility and 30,000 Attack XP before 25x (quests/quest_upass/scripts/quest_upass.rs2:798-801).
// Varps (quest_upass.constant): %upass (161) 1 Koftik, 2 the bridge, 3 the well, 4 the unicorn, 5 the main cavern,
// 6 Nilhoof, 7 the doll, 8 Iban's temple, 9 Iban dead, 10 complete; %ibanmulti (162) holds the bits (orbs, badges,
// doll elements) and the grid path in bits 22-31 (upass_grid.rs2:47-60).
// Every Agility and Thieving roll here is stat_random(skill, >=100, >=260) on 256, so at level 99 none fails.
// Server truth: quests/quest_upass/scripts/*.rs2, areas/area_ardougne_east/scripts/king_lathas.rs2:74-110.
// UP_FROM=<stage> starts at a debug preset (packages/practice/src/presets-long.ts).
import { walkFromBank } from '../../packages/core/src/bank-trip';
import { mealIds } from '../../packages/core/src/meals';
import { openQuest } from './quest-lib';
import { bridgesBetween, crossPassBridge, inRatPit, LEDGE_ATTEMPTS, LEDGE_STAND, PASS_TUNNELS, passBridgeOps, type PassBridge } from '../../packages/workers/src/quest/upass-ledge';
import { openBoardFocus } from '../../packages/core/src/open-board-style';
import { componentId } from '../../packages/core/src/logout';
import { openBoardCast } from '../../packages/workers/src/combat/open-board-cast';
import {
    BRIDGE_SHOT_TICKS,
    ORB_FURNACE_DONE_RE,
    FIGHT_ARROWS,
    PASS_ORBS,
    bridgeBow,
    emptyBowSwap,
    ibanCollapse,
    orbFurnaceDone,
    templeSpace,
    ROPE_MISS_RE,
    shootBridge,
} from '../../packages/workers/src/quest/upass-bow';
import { fireMeleeWeapon } from '../../packages/workers/src/quest/sweep-plan';
import { templeFood, templeSpaceStep } from '../../packages/workers/src/quest/upass-temple';
import { crossSpikeGrid, passGrid, questGridUnderJournal } from '../../packages/workers/src/quest/upass-grid';
import { crossPassTraps } from '../../packages/workers/src/quest/upass-traps';
import { againStage, dollParts, inUpassCellRoom, inUpassLower, inUpassRim, inUpassUnicorn, inUpassWitchCell, passIsland, passStep, passTakes, UPASS_AREA2_STEPS, UPASS_DOVE_WAIT_TICKS, UPASS_ENTRIES, UPASS_STAGES as STAGES, upassArea2Step, upassDoveReady, type DollPart, type PassStep, type UpassArea2Step, type UpassStage } from '../../packages/workers/src/quest/upass-resume';

const ITEM = { bow: 841, arrow: 884, unlit: 2532, lit: 2533, tinderbox: 590, rope: 954, bucket: 1925, cloth: 1485,
    orb1: 1481, orb2: 1482, orb3: 1483, orb4: 1484, railing: 1486, horn: 1487, badge1: 1488, badge2: 1489, badge3: 1490,
    cat: 1491, doll: 1492, gauntlets: 1495, dove: 1496, amuletO: 1497, amuletD: 1498, amuletH: 1499, shadow: 1500,
    brew: 1501, ashes: 1502, spade: 952, robeBottom: 1033, robeTop: 1035, scimitar: 1333 };
const LATHAS = { x: 2578, z: 3293 };
const KOFTIK1 = { x: 2436, z: 3315 };
const ENTRANCE = { id: 3213, x: 2433, z: 3313 };          // upass_caveentrance2, 4x2 (maps/m38_51.jm2)
const KOFTIK2 = { x: 2449, z: 9716 };
const ROPE = { id: 3340, x: 2443, z: 9718 };              // oldbridge_guiderope: shoot from x > 2443, z >= 9720
const SWING = { id: 2276, x: 2460, z: 9699 };             // rope on it: 2462,9699 -> 2466,9699 (upass_obstacles.rs2:94-131)
const LEVER = { id: 3337, x: 2466, z: 9672 };             // portcullis_lever_up (upass_bridge.rs2:81-123)
const HOLDS = { id: 3365, x: 2395, z: 9559 };             // upass_grilltrap_hand_holds in the spike pit -> 2477,9677

// A stack of RANGED_ARROWS rune or iron arrows in the pack makes the bow the weapon of the quest: the first stack of
// FIGHT_ARROWS that large, shot from the magic shortbow when the pack holds one, else from the shortbow of the rope.
// An account with every melee and the Ranged board complete casts instead when the pack casts a combat spell and the
// Magic board is open (openBoardFocus): the bow then trains no board. The rope alone needs 5 arrows, so 10 are a stack for fights.
const RANGED_ARROWS = 10, FIGHT_BOW = 861;
// The quest sweep starts a started quest at an index of UPASS_ENTRIES (packages/workers/src/quest/resume.ts upassFrom):
// 'koftik' once King Lathas has set the started bit, 'cave' once Koftik has set 1. Both go on from the start tile in
// Lathas's room. After a stop inside the pass the sweep names the block from the tile and the items held (upass-resume.ts
// upassEntry): each block that can start that way skips the work that the account has done.
// 'again N' crosses the pass a second time at %upass N, from the city or from the tile inside the pass: `takes` names the
// obstacles ahead, and `again` leaves out the work that N has done.

const HOME_SPELL = 'magic:ardougne_teleport';
const q = await openQuest({ cap: 9000, eatAt: 40, food: [...mealIds()], burst: true, inputLocked: ibanCollapse });
const NAMED = q.stageName('UP_FROM', UPASS_ENTRIES);
const again = againStage(NAMED);
const FROM: UpassStage = again === undefined ? NAMED as UpassStage : 'cave';
const from = (s: UpassStage) => STAGES.indexOf(FROM) <= STAGES.indexOf(s);
try {
    let questDone = false;
    const off = q.s.onTick(() => { if (q.msgCount(/quest complete/i) > 0) questDone = true; });
    const x = () => q.pos()?.worldX ?? 0;
    const z = () => q.pos()?.worldZ ?? 0;
    const here = () => ({ x: x(), z: z(), level: q.lvl() });
    const first: PassStep = (again === undefined ? undefined : passStep(here())) ?? 'city';
    const takes = (step: PassStep) => passTakes(first, step);
    const use = (id: number, op: number) => q.s.direct({ type: 'useInventoryItem', slot: q.slot(id)!, optionIndex: op, reason: 'SDK' });
    const wield = async (label: string, id: number) => {
        const op = (q.inv().find((i: any) => i.id === id)?.optionsWithIndex ?? []).find((o: any) => /wield|wear/i.test(o.text))?.opIndex ?? 2;
        await q.step(label, () => use(id, op), () => !q.has(id), 4, 3);
    };
    // The open board of the fights: cast when every melee board and Ranged are complete (or no arrows) and the pack
    // casts a combat spell. A hit casts while the pack still casts, one cast per call; a call of the fight loop comes at
    // most every 6 ticks, past the 5-tick cast delay. With no runes left it attacks with the wielded weapon.
    const lvl = (k: string) => q.s.sdk.getSkill(k)?.baseLevel ?? 1;
    const cast = () => openBoardCast(lvl('Magic'), q.inv(), q.s.sdk.getEquipment().map((i: any) => i.id));
    const fightArrows = () => FIGHT_ARROWS.find(id => q.cnt(id) >= RANGED_ARROWS);
    const castFocus = openBoardFocus(lvl, { ranged: fightArrows() !== undefined && lvl('Ranged') < 99, magic: cast() !== undefined }, k => q.xp(k)) === 'magic';
    const unwieldBow = () => q.step('unwield bow', () => q.s.direct({ type: 'useEquipmentItem', slot: 3, optionIndex: 1, reason: 'SDK' } as any), () => !q.s.sdk.getEquipment().some((e: any) => e?.slot === 3), 4, 3);
    // The arrows can run out in a fight: a pass that goes on after a death starts with what is left of them.
    const armEmptyBow = async () => {
        const swap = emptyBowSwap(q.s.sdk.getEquipment() as any[], q.inv(), fireMeleeWeapon(q.inv() as any[], lvl));
        if (swap === undefined) return;
        console.log(`UPASS_NO_ARROWS ${JSON.stringify({ tick: q.s.tick(), swap })}`);
        if (swap === 'unwield') await unwieldBow();
        else await wield('hand of the empty bow', swap);
    };
    const hit = async (n: any) => {
        const c = castFocus ? cast() : undefined;
        if (!c) {
            await armEmptyBow();
            return q.attack(n);
        }
        if (c.staff !== undefined) await wield('staff', c.staff);
        await q.s.direct({ type: 'spellOnNpc', npcIndex: n.index, spellComponent: componentId(c.component), reason: 'SDK' });
    };
    // Rockslide (rockslide2_obstacle_upass 3309): "Climb-over" steps to the far side (upass_obstacles.rs2:1-30).
    // A game message of type 0 at or after tick t (gameMessages carries the tick; the buffer is capped, so a count of
    // matches can stay flat).
    const msgSince = (re: RegExp, t: number) => (q.st()?.gameMessages ?? []).some((m: any) => m.type === 0 && m.tick >= t && re.test(m.text));
    const slide = async (label: string, lx: number, lz: number) => {
        const t0 = q.s.tick();
        await q.step(label, () => q.opLoc(q.locAt(lx, lz) ?? { id: 3309, x: lx, z: lz }, 1), () => msgSince(/step down the other side/i, t0), 20, 4);
        await q.waitTicks(3);
    };

    // Tunnel 2 from the unicorn's side up to the paladins (lands north of z 9660).
    const tunnel2 = async () => {
        await q.walk('to tunnel 2', [{ x: 2375, z: 9610, tol: 1 }]);
        await q.step('tunnel 2', () => q.opLoc(q.findLoc((l: any) => (l.id === 3218 || l.id === 3219) && l.z === 9611 && l.x < 2380) ?? { id: 3219, x: 2375, z: 9611 }, 1), () => z() > 9660, 12, 3);
    };
    const cross = async (label: string, lx: number, lz: number, id: number, op: RegExp, done: () => boolean, ticks = 15, settle = 1) => {
        await q.step(label, () => { const l = q.locAt(lx, lz) ?? q.findLoc((k: any) => k.id === id && Math.abs(k.x - lx) <= 1 && Math.abs(k.z - lz) <= 1) ?? { id, x: lx, z: lz }; return q.opLoc(l, q.opIndex(l, op)); }, done, ticks, 4);
        if (settle) await q.waitTicks(settle);
    };
    // Items the quest no longer needs are dropped so the pack has room at the temple (5 worn items come off there).
    const drop = async (label: string, ids: number[]) => {
        for (let i = 0; i < 6 && ids.some(id => q.has(id)); i++) {
            const it = q.inv().find((e: any) => ids.includes(e.id));
            if (it) await q.s.direct({ type: 'dropItem', slot: it.slot, reason: 'SDK' });
            await q.waitTicks(1);
        }
        if (ids.some(id => q.has(id))) console.log(`WARN drop ${label}`);
    };
    const pickup = async (label: string, id: number, gx?: number, gz?: number) => {
        if (gx !== undefined && gz !== undefined) await q.walk(`to ${label}`, [{ x: gx, z: gz, tol: 1 }]);
        for (let i = 0; i < 15 && !q.has(id); i++) {
            await q.guard(label);
            const g = (q.st()?.groundItems ?? []).filter((o: any) => o.id === id).sort((a: any, b: any) => a.distance - b.distance)[0];
            if (g && i % 3 === 0) await q.s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: id, reason: 'SDK' });
            await q.waitTicks(1);
        }
        if (!q.has(id)) await q.fail(`pickup ${label}`);
    };
    // Protect from Melee (prayer index 14, as in quest-arena.ts) for the level 89-91 fights.
    const PFM = 14;
    const pfm = async (on: boolean) => {
        if (q.prayerGuardOn()) return;
        const p: any = q.st()?.prayers;
        // An account under Prayer 43 has no Protect from Melee: it fights those rooms on its food.
        if (!!p?.activePrayers?.[PFM] === on || (on && ((p?.prayerPoints ?? 0) <= 0 || (q.s.sdk.getSkill('Prayer')?.baseLevel ?? 1) < 43))) return;
        await q.step(`pfm ${on}`, () => q.s.direct({ type: 'togglePrayer', prayerIndex: PFM, reason: 'SDK' }), () => !!(q.st() as any)?.prayers?.activePrayers?.[PFM] === on, 3, 3);
    };
    // Eats until hp >= hpTo (before the temple's bolts and the big fights).
    const topUp = async (hpTo: number) => {
        for (let i = 0; i < 8 && q.hp() < hpTo; i++) {
            const f = q.meal();
            if (!f) break;
            await q.s.direct({ type: 'useInventoryItem', slot: f.item.slot, optionIndex: f.opIndex, reason: 'SDK' });
            await q.waitTicks(3);
        }
    };
    // One meal with no wait. consume.rs2 refuses the next fish until the third tick.
    let nextBite = 0;
    const bite = async (hpTo: number) => {
        const f = q.hp() < hpTo && q.T() >= nextBite ? q.meal() : undefined;
        if (!f) return;
        nextBite = q.T() + 3;
        await q.s.direct({ type: 'useInventoryItem', slot: f.item.slot, optionIndex: f.opIndex, reason: 'SDK' });
    };
    // A dose of a prayer potion from the pack when the points are under SIP_AT: an account with Prayer 43 has 43 points,
    // and the prayer guard holds Protect from Melee with a window open, so the points of one fight run out (practice:
    // a build with Defence 1 reached the blessed spiders with 0 points and no food).
    const SIP_AT = 12, PRAYER_POTIONS = [143, 141, 139, 2434];
    const sip = async () => {
        const points = () => (q.st() as any)?.prayers?.prayerPoints ?? 0, pot = PRAYER_POTIONS.find(id => q.has(id));
        if (pot === undefined || points() >= SIP_AT || (q.s.sdk.getSkill('Prayer')?.baseLevel ?? 1) < 43) return;
        const p0 = points();
        await q.step('prayer potion', () => use(pot, 1), () => points() > p0, 3, 2);
    };
    const onFloor = (id: number) => (q.st()?.groundItems ?? []).some((o: any) => o.id === id);
    // Attacks the nearest NPC matching re until it dies; then picks up `drop` (if given) from the floor.
    // `dead` is the proof of a kill that leaves no drop. Without it a target that leaves the list of nearby NPCs counts
    // as dead, and a target shot from range walks out of that list alive (practice: 2 of 3 runs of a build account
    // with a bow ended "no blood on doll" 70 ticks after the ashes, with Kalrag alive).
    const kill = async (label: string, re: RegExp, drop?: number, home?: { x: number; z: number }, dead?: () => boolean): Promise<void> => {
        // The target of this kill can be dead already: it attacked in the kill before, and its drop lies on the floor.
        if (drop !== undefined && onFloor(drop)) return pickup(label, drop);
        // A target that is not in view yet does not use up a try: a spider that attacks on the way stops the walk to
        // `home`.
        for (let i = 0, unseen = 0; i < (dead ? 18 : 10) && !dead?.(); i++) {
            await q.guard(label);
            let n = q.npc(re);
            if (!n && home) { await q.walk(`${label} approach`, [{ x: home.x, z: home.z, tol: 4 }]); n = q.npc(re); }
            if (!n) { await q.waitTicks(2); if (++unseen <= 40) i--; continue; }
            // Auto retaliate is off (quest-lib) and a meal stops the attack, so the attack is sent again every 6 ticks
            // (trial f4: Holthion took 260 ticks with one click).
            const alive = () => (q.st()?.nearbyNpcs ?? []).some((m: any) => m.index === n.index);
            let cleared = 0, alreadyUnderAttackAt = -1;
            for (let k = 0; k < 20 && alive(); k++) {
                await q.guard(label);
                await sip();
                // The cave is single combat. A blessed spider (level 39) attacks an account of combat 78 or less, and
                // the target then cannot be attacked. Several spiders can have the bot for their target, and only the
                // one in the fight can be hit: the bot tries each for one attack and stays on the one that gives XP.
                const self = (q.s as any).client?.selfSlot, me = Number.isSafeInteger(self) ? 32768 + self : undefined;
                const attackable = (m: any) => m.index !== n.index && m.hp !== 0 && (m.optionsWithIndex ?? []).some((o: any) => /^attack$/i.test(o.text));
                const targetedOthers: any[] = (q.st()?.nearbyNpcs ?? []).filter((m: any) => me !== undefined && m.targetIndex === me && attackable(m));
                const others = targetedOthers.length
                    ? targetedOthers
                    : alreadyUnderAttackAt >= 0 && msgSince(/already under attack/i, alreadyUnderAttackAt)
                        ? (q.st()?.nearbyNpcs ?? []).filter((m: any) => attackable(m) && (m.inCombat || m.distance <= 2)).sort((a: any, b: any) => a.distance - b.distance)
                        : [];
                if (others.length && ++cleared <= 40) {
                    const fightXp = () => ['Attack', 'Strength', 'Defence', 'Ranged', 'Magic'].reduce((sum, k) => sum + q.xp(k), 0);
                    const here = (m: any) => (q.st()?.nearbyNpcs ?? []).some((o: any) => o.index === m.index);
                    for (const other of others) {
                        const x0 = fightXp();
                        await hit(other);
                        await q.waitUntil(() => fightXp() > x0 || !here(other), 6);
                        if (fightXp() === x0 && here(other)) continue;
                        for (let j = 0; j < 20 && here(other); j++) { await q.guard(label); await sip(); await hit(other); await q.waitUntil(() => !here(other), 6); }
                        break;
                    }
                    alreadyUnderAttackAt = -1;
                    k--;
                    continue;
                }
                alreadyUnderAttackAt = q.s.tick();
                await hit(n);
                await q.waitUntil(() => !alive() || msgSince(/already under attack/i, alreadyUnderAttackAt), 6);
            }
            // An NPC can drop off the list for a tick while it lives (proof run: Holthion left at 34 of 87 damage, no amulet
            // on the floor), so a kill with a drop ends on the drop and the bot attacks again otherwise.
            await q.waitTicks(2);
            if (dead ? dead() : drop !== undefined ? q.has(drop) || onFloor(drop) : !(q.st()?.nearbyNpcs ?? []).some((m: any) => m.index === n.index)) break;
        }
        await q.waitTicks(2);
        if (drop !== undefined) await pickup(label, drop);
    };
    // A broken bridge (bridgecollapsed1 3254 / bridgecollapsed2 3255, length 3): from the approach tile (ax, az) on
    // this side, "Cross" jumps to the far side (upass_obstacles.rs2:353-406).
    // A fall leads to the dwarves' cave and back (upass-ledge.ts crossPassBridge).
    const bridges = passBridgeOps(q, cross, msgSince);
    // The message of a crossing comes with its last delay (upass_obstacles.rs2 upass_cross_bridge), so the next walk goes
    // out at once. A meal before and after costs no tick: the walk after it goes out in the same tick.
    const bridge = async (name: PassBridge, opts: { back?: boolean; stayDown?: boolean } = {}) => {
        await bite(80);
        await crossPassBridge(name, bridges, opts);
        if (q.lvl() === 0) await q.waitTicks(3);
        else await bite(80);
    };

    // Goes to a part of the main cavern south of the hub, from any part of it or from the dwarves' cave.
    const southSide = async (to: PassBridge) => {
        if (q.lvl() === 0) await bridges.climb('tunnel up', PASS_TUNNELS.south);
        for (const b of bridgesBetween(passIsland(here()), to)) await bridge(b.name, { back: b.back });
    };
    // From the main cavern down to the dwarves. A fall from a bridge leads to the same cave, so it ends the way down.
    // From the chest the walk to the bridge and on north ended at 2138,4579 twice (trials w4, f1); from the
    // demons' floor (2135,4556) it did not (trial l2), so the bot goes there first.
    const toDwarves = async () => {
        if (q.lvl() !== 1) return;
        const up = () => q.lvl() === 1;
        if (!inUpassRim(here())) {
            if (/^west/.test(passIsland(here()) ?? '')) await southSide('cat');
            if (passIsland(here()) === 'demons') {
                await q.walk('to demons floor', [{ x: 2135, z: 4556, tol: 1 }]);
                await bridge('demons', { back: true, stayDown: true });
            }
            // After the chest a walk to 2146,4583 ended at 2138,4579 (trial w4); the bot walks the column x 2142 first.
            if (up() && passIsland(here()) !== 'witch') {
                await q.walk('to bridge cat 3', [{ x: 2142, z: 4566, tol: 1 }, { x: 2142, z: 4582, tol: 1 }]);
                await bridge('cat', { back: true, stayDown: true });
            }
            if (up()) await bridge('witch', { back: true, stayDown: true });
        }
        if (up()) {
            await q.walk('to tunnel down 2', [{ x: 2150, z: 4547, tol: 2 }]);
            await cross('tunnel down 2', 2150, 4545, 3222, /descend/i, () => q.lvl() === 0, 15);
        }
        await q.converse([], () => !q.dialogOpen(), 10);
    };

    // A resumed run reads the parts of the doll that are done: "Search" names each one (quest_upass.rs2
    // [opheld1,ibandoll]). Later blocks of the same run add their own part, so the set read here stays true.
    const worn = () => q.s.sdk.getEquipment();
    const holds = (id: number) => q.has(id) || worn().some((e: any) => e.id === id);
    const searchDoll = async (): Promise<Set<DollPart>> => {
        const t0 = q.s.tick();
        const lines = (): string[] => (q.st()?.gameMessages ?? []).filter((m: any) => m.type === 0 && m.tick >= t0).map((m: any) => String(m.text));
        await q.step('search doll', () => use(ITEM.doll, 1), () => lines().some(l => /made from old wood and cloth/i.test(l)), 8, 2);
        const parts = dollParts(lines());
        console.log(`UPASS_DOLL ${JSON.stringify({ from: FROM, parts: [...parts] })}`);
        return parts;
    };
    let done: Set<DollPart> = FROM !== 'start' && q.has(ITEM.doll) ? await searchDoll() : new Set();
    if (from('start')) {
        // 1. King Lathas sets the started bit and the grid path (king_lathas.rs2:90-110). Ranged 25 needed (:94).
        await q.talk('lathas', /^king lathas$/i, [], () => q.sawText(/go meet my main tracker, koftik/i), LATHAS, 80);
        q.milestone('lathas');
    }
    if (from('cave') && takes('city')) {
        // His door (loc_1536 at 2575,3293, west edge, level 1), the stairs (stairstop at 2571,3295).
        await q.walk('to lathas door', [{ x: 2576, z: 3293, tol: 0 }]);
        await q.openDoor('lathas door', 2575, 3293);
        await q.climb('castle stairs', () => q.findLoc((l: any) => /stair/i.test(l.name) && l.distance <= 12), /climb-down|^climb$|walk-down/i, () => q.lvl() === 0);
        const foodInPack = () => q.inv().reduce((n, i: any) => n + (q.food.includes(i.id) ? (i.count ?? 1) : 0), 0);
        const maxStartSlots = 28 - PASS_ORBS.length;
        if (foodInPack() < 14 && q.inv().length < maxStartSlots) {
            await q.walk('to food bank', [{ x: 2616, z: 3333, tol: 2 }]);
            if ((await q.s.bot.openBank()).success && (await q.waitUntil(() => !!q.st()?.bank?.isOpen, 10))) {
                let left = Math.min(14 - foodInPack(), maxStartSlots - q.inv().length);
                for (const fid of q.food) {
                    if (left <= 0) break;
                    const row = (q.st()?.bank?.items ?? []).find((b: any) => b.id === fid && b.count > 0);
                    if (!row) continue;
                    const take = Math.min(left, row.count);
                    if ((await q.s.bot.withdrawItem(row, take, { asNote: false })).success) {
                        left -= take;
                        await q.waitTicks(1);
                    }
                }
            }
        }
        // The West Ardougne doors (ardougnewalldoor 2048/2049 at 2557-2558,3299-3300) open after Biohazard
        // (areas/area_ardougne_west/scripts/doors.rs2:24-40).
        await walkFromBank(q.s, () => q.walk('to city doors', [{ x: 2559, z: 3300, tol: 1 }]));
        await q.step('city doors', () => { const d = q.findLoc((l: any) => /door/i.test(l.name) && l.x >= 2557 && l.x <= 2558 && l.z >= 3299 && l.z <= 3300); return d ? q.opLoc(d, q.opIndex(d, /open/i)) : q.waitTicks(1); }, () => x() <= 2556, 12, 4);
        await q.walk('to koftik', [{ x: KOFTIK1.x + 1, z: KOFTIK1.z, tol: 3 }]);
        // 2. Koftik: "I'll take my chances." sets 1 (koftik.rs2:34-57). At 1 he says only "you'll have to go in alone"
        // (koftik.rs2:27-29), so a resume from 1 goes straight into the cave.
        if (from('koftik')) {
            await q.talk('koftik', /^koftik$/i, [/i'll take my chances/i], () => q.sawText(/catch up with you by the bridge/i), KOFTIK1, 60);
            q.milestone(1);
        }
        await q.step('cave', () => q.opLoc(q.locAt(ENTRANCE.x, ENTRANCE.z) ?? ENTRANCE, 1), () => z() > 9000, 15, 4);
    }
    if (from('cave')) {
        // 3. Three rockslides west to the bridge (the swamp south of the entrance drops the bot into the lower cave).
        if (takes('slide 1')) await slide('slide 1', 2478, 9721);
        if (takes('slide 2')) await slide('slide 2', 2467, 9723);
        if (takes('slide 3')) await slide('slide 3', 2460, 9720);
    }
    if (from('bridge') && takes('bridge')) {
        // 4. Koftik at the bridge gives the damp cloth (koftik.rs2:76-98); cloth on an arrow, the tinderbox on that
        // (upass_bridge.rs2:1-31, skill_firemaking/scripts/firemaking.rs2:15-17); bow and lit arrow worn; "Fire-at" the
        // guide rope from x > 2443, z >= 9720 drops the bridge and sets 2 (upass_bridge.rs2:33-79).
        const cloth = () => q.talk('koftik 2', /^koftik$/i, [/probably just litter/i], () => q.has(ITEM.cloth), KOFTIK2, 60);
        const litArrow = async () => {
            await q.step('cloth arrow', () => q.useOnItem(ITEM.arrow, ITEM.cloth), () => q.has(ITEM.unlit), 4, 3);
            await q.step('light arrow', () => q.useOnItem(ITEM.tinderbox, ITEM.unlit), () => q.has(ITEM.lit), 4, 3);
        };
        await cloth();
        await litArrow();
        // The best held bow the Ranged level allows (the sweep stages an owned bow in place of the shop shortbow).
        const bow = bridgeBow(id => q.has(id), q.s.sdk.getSkill('Ranged')?.baseLevel ?? 1) ?? ITEM.bow;
        const hands = q.s.sdk.getEquipment().filter(e => e.slot === 3 || e.slot === 5);
        await wield('bow', bow);
        // The shot uses up the arrow, also when it misses the rope: a miss needs a new cloth and a new arrow.
        await shootBridge({
            across: () => x() <= 2442,
            light: async shot => {
                if (shot > 1) {
                    await cloth();
                    await litArrow();
                }
                await wield('lit arrow', ITEM.lit);
            },
            shoot: async () => {
                await q.walk('to shot', [{ x: 2447, z: 9722, tol: 0 }]);
                const t0 = q.s.tick();
                const missed = () => msgSince(ROPE_MISS_RE, t0) && !q.s.sdk.getEquipment().some((e: any) => e?.id === ITEM.lit);
                await q.step('shoot rope', () => q.opLoc(q.locAt(ROPE.x, ROPE.z) ?? ROPE, 1), () => x() <= 2442 || missed(), BRIDGE_SHOT_TICKS, 3);
            },
        });
        // An account that brings RANGED_ARROWS arrows fights the whole quest with the bow, in the style that trains only
        // Ranged: a build with an Attack or Defence level to keep (research/pvp-fight-loop.md, "Quest routes of the
        // builds"). Any other account takes the scimitar and drops the bow.
        const arrows = fightArrows();
        if (arrows !== undefined && !castFocus) {
            if (q.has(FIGHT_BOW)) await wield('fight bow', FIGHT_BOW);
            await wield('arrows', arrows);
            await q.styleOnly('bow', 'Ranged');
        } else {
            const previous = hands.find(e => e.slot === 3);
            if (q.has(ITEM.scimitar)) {
                await wield('scimitar', ITEM.scimitar);
            } else if (previous && previous.id !== bow && q.has(previous.id)) {
                await wield('restore bridge weapon', previous.id);
            } else if (q.s.sdk.getEquipment().some((e: any) => e?.slot === 3 && e.id === bow)) {
                await unwieldBow();
            }
            const shield = hands.find(e => e.slot === 5);
            if (shield && q.has(shield.id)) await wield('restore bridge shield', shield.id);
            // Only the shop shortbow is dropped; an owned better bow stays in the pack.
            await drop('bow', [ITEM.bow, ITEM.arrow]);
        }
        q.milestone(2);
    }
    if (from('swing') && takes('slide 5')) {
        // 5. The rope on the hanging rock swings the bot east (upass_obstacles.rs2:94-131), then rockslides north-east
        // round to the spike grid. A rockslide moves the bot across from the side it stands on (upass_obstacles.rs2:3-30),
        // so a resume (upass-resume.ts inUpassSwing) climbs only the ones still ahead: slide 4 from z 9691 and up,
        // slide 5 from x 2483 and up.
        if (x() < 2465) {
            await q.walk('to swing', [{ x: 2462, z: 9699, tol: 1 }]);
            await q.step('swing', () => q.useOnLoc(ITEM.rope, q.locAt(SWING.x, SWING.z) ?? SWING), () => x() >= 2465, 15, 3);
        }
        if (z() >= 9691) await slide('slide 4', 2491, 9691);
        if (x() >= 2483) await slide('slide 5', 2482, 9679);
        q.milestone('swing');
    }
    if (from('grid') && takes('grid')) {
        // 6. The spike grid (zone 2467-2476, 9673-9682): 3 column pairs, each safe on one 2-row band; the path is
        // random per player and not sent to the client, so the bot finds it by trial: a wrong band drops it into the
        // pit (15 damage) and the hand holds put it back at 2477,9677 (upass_grid.rs2:62-106). The walk with the journal
        // open needs no path (upass-grid.ts); the search is for a walk that lost its window.
        const climbOut = async () => {
            await q.waitTicks(2);
            await q.step('hand holds', () => q.opLoc(q.findLoc((l: any) => l.id === HOLDS.id) ?? HOLDS, 1), () => z() > 9600, 10, 4);
            await q.waitTicks(1);
        };
        const pull = () => q.opLoc(q.locAt(LEVER.x, LEVER.z) ?? LEVER, 1);
        if (!(z() > 9600 && await questGridUnderJournal(q, pull)) && (z() < 9600 || x() > 2466)) passGrid(q.s)?.save(await crossSpikeGrid(q, climbOut));
        q.milestone('grid');
        // The lever lifts the portcullis and moves the bot to 2464,9677 (upass_bridge.rs2:81-123).
        if (x() > 2464) await q.step('lever', pull, () => x() <= 2464, 15, 3);
        q.milestone('portcullis');
    }
    if ((again ?? 2) > 2 && takes('well')) {
        // The four orbs are burned, so the well takes the bot down (quest_upass.rs2:119-131). A run that goes on in the
        // spear corridor does not walk back to the stops behind it.
        await crossPassTraps(async (label, points) => { if (points[0]!.x <= x()) await q.walk(label, points); }, 'west');
        await q.step('well', () => q.opLoc(q.findLoc((l: any) => l.id === 3264) ?? { id: 3264, x: 2416, z: 9674 }, 1), () => z() < 9665, 12, 3);
    }
    if (from('orbs') && (again ?? 2) === 2) {
        // 7. The 4 orbs of light: orb 1 under the log trap's flat rock ("Search", disarm, upass_obstacles.rs2:214-232),
        // orbs 2-4 on the floor (maps/m37_151.jm2); each into the furnace (furnace_upass 3294 at 2454,9682,
        // skill_smithing/scripts/smelting/smelting.rs2:16-18, quest_upass.rs2:110-117); then the well (2416,9674) takes
        // the bot down to 2423,9660 and sets 3 (quest_upass.rs2:119-131).
        const pickup = async (label: string, id: number, gx: number, gz: number) => {
            await q.walk(`to ${label}`, [{ x: gx, z: gz, tol: 1 }]);
            for (let i = 0; i < 12 && !q.has(id); i++) {
                await q.guard(label);
                const g = (q.st()?.groundItems ?? []).find((o: any) => o.id === id);
                if (g && i % 3 === 0) await q.s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: id, reason: 'SDK' });
                await q.waitTicks(1);
            }
            if (!q.has(id)) await q.fail(`pickup ${label}`);
        };
        await crossPassTraps(q.walk, 'west', 'north');
        await pickup('orb 4', ITEM.orb4, 2416, 9698);
        await crossPassTraps(q.walk, 'orb2');
        await pickup('orb 2', ITEM.orb2, 2386, 9677);
        await crossPassTraps(q.walk, 'orb3');
        await pickup('orb 3', ITEM.orb3, 2385, 9685);
        await q.walk('to log trap', [{ x: 2383, z: 9669, tol: 1 }]);
        await q.step('orb 1', async () => {
            if (!q.dialogOpen()) {
                await q.opLoc(q.locAt(2382, 9668, /flat rock/i) ?? { id: 3339, x: 2382, z: 9668 }, 1);
                await q.waitUntil(() => q.dialogOpen(), 6);
            }
            await q.converse([/yes, i'll give it a go/i], () => q.has(ITEM.orb1), 6);
        }, () => q.has(ITEM.orb1), 6, 6);
        q.milestone('orbs');
        await crossPassTraps(q.walk, 'east');
        await q.walk('to furnace', [{ x: 2454, z: 9683, tol: 2 }]);
        const FURNACE = { id: 3294, x: 2454, z: 9682 };
        for (const o of PASS_ORBS) {
            const shudders0 = q.msgCount(ORB_FURNACE_DONE_RE);
            await q.step(
                `furnace ${o}`,
                () => q.useOnLoc(o, q.findLoc((l: any) => l.id === FURNACE.id) ?? FURNACE),
                () => orbFurnaceDone(q.has(o), q.msgCount(ORB_FURNACE_DONE_RE), shudders0),
                12,
                3,
            );
        }
        await crossPassTraps(q.walk, 'west');
        await q.step('well', () => q.opLoc(q.findLoc((l: any) => l.id === 3264) ?? { id: 3264, x: 2416, z: 9674 }, 1), () => z() < 9665, 12, 3);
        q.milestone(3);
    }
    if (from('area2') && takes('unicorn')) {
        // 8. The cells: the lock of the cell wall at 2393,9655 (cave_railings2, "Pick-lock", quest_upass.rs2:226-240);
        // the spade on the mud in the cell (upass_mud 2393,9650) drops the bot into the tunnel at 2392,9646 (:210-224);
        // west along it, the ledge (upass_ledge, level-1 bridge locs at 2374,9639-9644, "if x < loc x" refused) to
        // 2374,9638 (upass_obstacles.rs2:234-280); the two Thieving 50 cage doors (cave_railings5 2380,9619 and
        // 2404,9620, quest_upass.rs2:247-266); the pipe (upass_pipe6 2417,9605, west) to the unicorn's side
        // (upass_obstacles.rs2:316-350).
        // A failed Agility roll on the ledge drops the bot into the rat pit at x 2373 (upass_obstacles.rs2:272-280). The
        // pit has no walk back to the ledge: it joins the corridor outside the cell, so the bot picks the lock and digs
        // the mud again. The spade stays in the pack until the bot is across the ledge.
        // A resume (upass-resume.ts upassArea2Step) starts at the step where the account stands; a fall into the rat pit
        // goes back to the cell either way.
        const step = UPASS_AREA2_STEPS.indexOf(upassArea2Step({ x: x(), z: z(), level: q.lvl() }) ?? 'cell');
        const ahead = (s: UpassArea2Step) => step <= UPASS_AREA2_STEPS.indexOf(s);
        if (ahead('ledge')) {
            for (let attempt = 1; ; attempt++) {
                if (attempt > 1 || ahead('cell')) {
                    if (!inUpassCellRoom({ x: x(), z: z(), level: q.lvl() })) {
                        await q.walk('to cell', [{ x: 2393, z: 9656, tol: 0 }]);
                        await cross('cell lock', 2393, 9655, 3266, /pick|open/i, () => z() <= 9654);
                    }
                    await q.step('mud', () => q.useOnLoc(ITEM.spade, q.findLoc((l: any) => l.id === 3216) ?? { id: 3216, x: 2393, z: 9650 }), () => z() <= 9647, 12, 3);
                }
                await q.walk('to ledge', [{ x: LEDGE_STAND.x, z: LEDGE_STAND.z, tol: 0 }]);
                await cross('ledge', 2374, 9644, 3238, /.*/, () => z() <= 9639 || inRatPit(x(), z()), 20);
                if (!inRatPit(x(), z())) break;
                console.log(`LEDGE fell attempt ${attempt}`);
                if (attempt >= LEDGE_ATTEMPTS) await q.fail('ledge rat pit');
            }
        }
        await drop('spade', [ITEM.spade]);
        if (ahead('cage1')) {
            await q.walk('to cage door 1', [{ x: 2379, z: 9619, tol: 0 }]);
            await cross('cage door 1', 2380, 9619, 3268, /pick|open/i, () => x() >= 2381);
        }
        if (ahead('cage2')) {
            await q.walk('to cage door 2', [{ x: 2403, z: 9620, tol: 0 }]); // west edge of 2404: through is x 2404
            await cross('cage door 2', 2404, 9620, 3268, /pick|open/i, () => x() >= 2404);
        }
        if (ahead('pipe')) {
            await q.walk('to pipe', [{ x: 2419, z: 9605, tol: 0 }]);
            await cross('pipe', 2417, 9605, 3237, /.*/, () => x() <= 2413, 25);
            q.milestone('unicorn side');
        }
        // From %upass 4 the boulder does not move (opnpcu boulder_upass), and the way past it is open.
        if (ahead('railing') && (again ?? 3) < 4) {
            await q.walk('to cage', [{ x: 2397, z: 9606, tol: 1 }]);
            await q.step('railing', () => { const c = q.findLoc((l: any) => /^cage$/i.test(l.name) && l.z === 9605 && l.distance <= 5); return c ? q.opLoc(c, q.opIndex(c, /search/i)) : q.waitTicks(1); }, () => q.has(ITEM.railing), 10, 4);
            await q.walk('to boulder', [{ x: 2397, z: 9598, tol: 2 }]);
            await q.step('boulder', () => { const b = q.npc(/^boulder$/i); return b ? q.useOnNpc(ITEM.railing, b) : q.waitTicks(1); }, () => x() < 2385, 15, 3);
            await q.converse([], () => !q.dialogOpen(), 6);
            q.milestone(4);
        }
        // From %upass 5 the cage gives no horn, and the skull door is open.
        if ((again ?? 4) <= 4 && !q.has(ITEM.horn)) {
            await q.walk('to smashed cage', [{ x: 2372, z: 9600, tol: 2 }]);
            await q.step('horn', () => q.opLoc(q.findLoc((l: any) => /smashed cage/i.test(l.name)) ?? { id: 3308, x: 2371, z: 9603 }, 1), () => q.has(ITEM.horn), 10, 3);
            await q.converse([], () => !q.dialogOpen(), 6);
        }
        await tunnel2();
        q.milestone('paladins');
    }
    if (from('paladins') && takes('skull')) {
        // A resume with the horn on the unicorn's side (upass-resume.ts upassInPlace) takes tunnel 2 first.
        if (inUpassUnicorn(here())) await tunnel2();
        // 9. The 3 paladins (Sir Jerro, Sir Carl, Sir Harry, level 62, 2422-2426,9718-9721) each drop a coat of arms
        // (sir_jerro.rs2, sir_carl.rs2, sir_harry.rs2); the 3 coats and the horn into the well (bloodwell_upass
        // 2373,9718) unlock the skull door (quest_upass.rs2:348-388); the door (cavetempledoor2l 2368,9717) puts the
        // bot in the main cavern at 2173,4725,1 and sets 5 (:390-405).
        // A resume keeps the coats of arms it holds.
        const fed = (again ?? 4) > 4;
        if (!fed && !q.has(ITEM.badge1)) await kill('sir jerro', /^sir jerro$/i, ITEM.badge1, { x: 2424, z: 9719 });
        if (!fed && !q.has(ITEM.badge2)) await kill('sir carl', /^sir carl$/i, ITEM.badge2, { x: 2422, z: 9718 });
        if (!fed && !q.has(ITEM.badge3)) await kill('sir harry', /^sir harry$/i, ITEM.badge3, { x: 2426, z: 9718 });
        if (!fed) q.milestone('badges');
        await crossPassTraps(q.walk, 'blood');
        await q.walk('to blood well', [{ x: 2375, z: 9719, tol: 2 }]);
        // A stop between the two throws leaves the horn in the well.
        for (const o of [ITEM.horn, ITEM.badge1, ITEM.badge2, ITEM.badge3].filter(id => q.has(id))) {
            await q.step(`well ${o}`, () => q.useOnLoc(o, q.findLoc((l: any) => l.id === 3305) ?? { id: 3305, x: 2373, z: 9718 }), () => !q.has(o), 10, 3);
        }
        if (!fed) await q.waitUntil(() => q.msgCount(/click from nearby/i) > 0, 5);
        await cross('skull door', 2368, 9717, 3220, /open/i, () => q.lvl() === 1, 15);
        q.milestone(5);
    }
    if (from('main') && (again ?? 5) <= 5) {
        // 10. Down the tunnel (cavewalltunnel_upass_down 2150,4545,1 -> 2336,9794,0); Koftik, gone mad, talks
        // (quest_upass.rs2:407-415, koftik.rs2:146-158); Nilhoof gives food and sets 6 (nilhoof.rs2).
        // A resume in the dwarves' cave is below the tunnel already. At %upass 6 Nilhoof gives no food and says "So you
        // still live" (nilhoof.rs2), and the run goes on to the witch.
        if (!inUpassLower(here())) {
            await q.walk('to tunnel down', [{ x: 2150, z: 4547, tol: 2 }]);
            await cross('tunnel down', 2150, 4545, 3222, /descend/i, () => q.lvl() === 0, 15);
            await q.converse([], () => !q.dialogOpen(), 30);
        }
        await q.talk('nilhoof', /^niloof$/i, [], () => q.msgCount(/gives you some food/i) > 0 || q.sawText(/so you still live/i), { x: 2315, z: 9805 }, 60);
        q.milestone(6);
    }
    if (from('witch') && (again ?? 6) <= 6) {
        // 11. Up the tunnel (2336,9793 -> 2150,4546,1); over the broken bridges (bridgecollapsed1/2 "Cross",
        // upass_obstacles.rs2:353-406) to the witch's cat (2131,4602, "Pick-up", kardia.rs2:42-61); the cat on the
        // witch's door (2158,4566) draws her off (kardia.rs2:28-36,69-78); the door, then the chest (2157,4564) gives
        // the doll, the journal and 2 potions and sets 7 (kardia.rs2:1-14,80-113).
        // A stop in the witch's room is past the cat.
        const inside = inUpassWitchCell(here());
        if (again === 6) {
            if (!inside) await southSide(q.has(ITEM.cat) ? 'witch' : 'cat');
        } else {
            await cross('tunnel up', 2336, 9793, 3223, /ascend/i, () => q.lvl() === 1, 15);
            await bridge('witch');
            await bridge('cat');
        }
        if (!inside) {
            await q.step('cat', () => { const c = q.npc(/^witches cat$/i); return c ? q.s.direct({ type: 'interactNpc', npcIndex: c.index, optionIndex: 1, reason: 'SDK' }) : q.walk('to cat', [{ x: 2131, z: 4602, tol: 4 }]); }, () => q.has(ITEM.cat), 20, 4);
            // kardia.rs2:59-61 runs inv_add(cavewitchcat) -> p_delay(0) -> anim; wait 1t so the bridge walk does not fire delayed=true.
            await q.waitTicks(1);
            if (passIsland(here()) !== 'witch') await bridge('cat', { back: true });
            await q.walk('to witch door', [{ x: 2159, z: 4566, tol: 1 }]);
            // The door opens already when the cat went in before the stop (kardia.rs2 oplocu,cavewitch_door).
            const catInside = () => q.sawText(/busy playing with her other cat/i);
            await q.step('cat on door', () => q.useOnLoc(ITEM.cat, q.findLoc((l: any) => l.id === 3270) ?? { id: 3270, x: 2158, z: 4566 }), () => !q.has(ITEM.cat) || catInside(), 15, 3);
            if (!catInside()) await q.waitUntil(() => q.msgCount(/witch takes the cat inside/i) > 0, 12);
            // The drop walks the bot round the corner to 2157,4568 (kardia.rs2:69-78); the door (west edge of 2158,4566)
            // opens from 2158,4566 into the room (2155-2157,4565-4566).
            await q.walk('back to witch door', [{ x: 2158, z: 4566, tol: 0 }]);
            await cross('witch door', 2158, 4566, 3270, /open/i, () => x() <= 2157 && z() <= 4566, 12);
        }
        if (q.has(ITEM.railing)) await drop('spent railing', [ITEM.railing]);
        await q.step('witch chest', () => q.dialogOpen() ? q.converse([], () => q.has(ITEM.doll), 3) : q.opLoc(q.findLoc((l: any) => l.id === 3272 || l.id === 3273) ?? { id: 3272, x: 2157, z: 4564 }, 1), () => q.has(ITEM.doll), 12, 4);
        await q.converse([], () => !q.dialogOpen(), 6);
        await drop('journal', [1494, 127, 145]);
        q.milestone(7);
    }
    if (again === 7 && !q.has(ITEM.doll)) {
        // Nilhoof gives a lost doll again, with the parts that are done (nilhoof.rs2, %ibanmulti).
        await toDwarves();
        await q.talk('nilhoof 2', /^niloof$/i, [], () => q.has(ITEM.doll), { x: 2315, z: 9805 }, 60);
        await q.converse([], () => !q.dialogOpen(), 30);
        await drop('journal', [1494]);
        done = await searchDoll();
    }
    // The dwarves' cave has work left, or it is where the account stands.
    const lowerLeft = () => again === undefined || q.lvl() === 0 || !done.has('ashes') || !done.has('blood') || (!done.has('dove') && !holds(ITEM.gauntlets));
    if (from('demons') && !(again === 7 && done.has('shadow'))) {
        // 12. Out of the witch's room; the 3 demons (Doomion 2134,4565, Holthion 2132,4554, Othainian 2122,4562,
        // level 91) drop their amulets while %upass is 7 (doomion.rs2, holthion.rs2, othainian.rs2); the 3 amulets open
        // the chest (upassshutchest1 2136,4578) for Iban's shadow (quest_upass.rs2:524-545), poured on the doll
        // (:547-562).
        // Out of the room: the door, then the corridor (2159,4568); in trial f4 the walk on from the door tile went
        // back and forth through the door for 90 ticks.
        if (again !== 7) {
            if (x() <= 2157 && z() <= 4566) await cross('witch door out', 2158, 4566, 3270, /open/i, () => x() >= 2158, 12);
            await q.dash('witch corridor', 2159, 4569, 0, 12);
            await bridge('cat');
        }
        // A resume whose doll has the shadow goes on to the lower block from the far side of the cat bridge.
        if (!done.has('shadow')) {
            // Othainian first: west over 2 bridges (2127,4592 from 2130,4592 lands at 2127,4591; 2123,4582 from 2123,4585
            // lands at 2123,4581, trial w3), and back the same way. A resume keeps the amulets and the shadow it holds.
            if (!q.has(ITEM.amuletO) && !q.has(ITEM.shadow)) {
                await southSide('west 2');
                await topUp(80);
                await pfm(true);
                await kill('othainian', /^othainian$/i, ITEM.amuletO, { x: 2123, z: 4562 });
                await pfm(false);
            }
            if (!q.has(ITEM.shadow)) {
                await southSide('demons');
                await topUp(80);
                await pfm(true);
                if (!q.has(ITEM.amuletD)) await kill('doomion', /^doomion$/i, ITEM.amuletD, { x: 2134, z: 4563 });
                // Doomion is back 60 ticks after his death (upass.npc respawnrate) and hunts within 3 tiles of 2134,4565. A bow
                // shoots Holthion from there, so the bot goes to Holthion first.
                if (!q.has(ITEM.amuletH)) {
                    if (!onFloor(ITEM.amuletH)) await q.walk('to holthion', [{ x: 2133, z: 4556, tol: 1 }]);
                    await kill('holthion', /^holthion$/i, ITEM.amuletH, { x: 2133, z: 4556 });
                }
                await pfm(false);
            }
            q.milestone('amulets');
            if (!q.has(ITEM.shadow)) await q.walk('to shadow chest', [{ x: 2136, z: 4577, tol: 1 }]);
            await q.step('shadow chest', () => q.opLoc(q.findLoc((l: any) => l.id === 3274) ?? { id: 3274, x: 2136, z: 4578 }, 1), () => q.has(ITEM.shadow), 12, 3);
            await q.step('shadow on doll', () => q.useOnItem(ITEM.shadow, ITEM.doll), () => !q.has(ITEM.shadow), 6, 3);
            q.milestone('shadow');
        }
    }
    if (from('lower') && lowerLeft()) {
        // 13. Back east and down to the dwarves: Klank gives the gauntlets (klank.rs2, %upass 7); the bucket on the
        // brew barrel (2327,9799); the brew on Iban's tomb, the tinderbox on it, the ashes from it (quest_upass.rs2:
        // 421-489) rubbed into the doll (:563-568); Kalrag (2356,9911, level 89) killed with the doll in the pack
        // (kalrag.rs2:8-33); up the north-west tunnel (2304,9915 -> 2113,4729,1, quest_upass.rs2:417-419).
        // A resume in the dwarves' cave starts below the tunnel (upass-resume.ts upassInPlace).
        await toDwarves();
        if (!holds(ITEM.gauntlets) && !done.has('dove')) await q.talk('klank', /^klank$/i, [/what happened to them/i], () => q.has(ITEM.gauntlets), { x: 2323, z: 9803 }, 60);
        // The tomb gives the ashes while the pack holds none and the doll has none (quest_upass.rs2 [oplocu,_ibantomb]).
        if (!done.has('ashes') && !q.has(ITEM.ashes)) {
            // The barrel has forceapproach=south at angle 1, so the bot uses it from the west tile (upass.loc).
            // The hut door (loc 1530, south wall of 2325,9801) is shut on a fresh server and the planner treats it as open.
            if (!q.has(ITEM.brew)) {
                await q.walk('to brew hut', [{ x: 2325, z: 9801, tol: 0 }]);
                await q.openDoor('brew hut door', 2325, 9801);
                await q.walk('to barrel', [{ x: 2326, z: 9799, tol: 0 }]);
                await q.step('brew', () => q.useOnLoc(ITEM.bucket, q.findLoc((l: any) => l.id === 3344) ?? { id: 3344, x: 2327, z: 9799 }), () => q.has(ITEM.brew), 10, 3);
            }
            await q.walk('to tomb', [{ x: 2357, z: 9799, tol: 2 }]);
            const tomb = () => q.findLoc((l: any) => l.id === 3353 || l.id === 3354) ?? { id: 3353, x: 2356, z: 9800 };
            await q.step('pour brew', () => q.useOnLoc(ITEM.brew, tomb()), () => !q.has(ITEM.brew), 10, 3);
            await q.step('light tomb', () => q.useOnLoc(ITEM.tinderbox, tomb()), () => q.has(ITEM.ashes), 12, 3);
        }
        if (!done.has('ashes')) {
            await q.step('ashes on doll', () => q.useOnItem(ITEM.ashes, ITEM.doll), () => !q.has(ITEM.ashes), 15, 2);
            q.milestone('ashes');
        }
        if (!done.has('blood')) {
            const b0 = 0;
            await topUp(80);
            await pfm(true);
            await kill('kalrag', /^kalrag$/i, undefined, { x: 2356, z: 9908 }, () => q.msgCount(/smear the doll of iban/i) > b0);
            await pfm(false);
            await q.waitUntil(() => q.msgCount(/smear the doll of iban/i) > b0, 8);
            if (q.msgCount(/smear the doll of iban/i) <= b0) await q.fail('no blood on doll');
            q.milestone('blood');
        }
        await q.walk('to tunnel up 2', [{ x: 2305, z: 9915, tol: 1 }]);
        await cross('tunnel up 2', 2304, 9915, 3223, /ascend/i, () => q.lvl() === 1, 15);
    }
    if (from('dove')) {
        // 14. The gauntlets worn; the bridge east (2121,4686 from 2120,4686); the cage (upass_cage_dummy 2134,4702)
        // gives Iban's dove (quest_upass.rs2:492-522), crushed on the doll (:549-555).
        // The bridge lands at x 2124 (upass_obstacles.rs2 upass_cross_bridge): a resume east of it does not cross.
        if (q.has(ITEM.gauntlets)) await wield('gauntlets', ITEM.gauntlets);
        if (passStep(here()) === 'north') await bridge('north');
        if (!done.has('dove')) {
            if (!q.has(ITEM.dove)) {
                await q.walk('to dove cage', [{ x: 2133, z: 4701, tol: 1 }]);
                const protect0 = q.msgCount(/gauntlets protect you/i), hp0 = q.hp();
                await q.step(
                    'dove',
                    () => q.opLoc(q.findLoc((l: any) => l.id === 3351) ?? { id: 3351, x: 2134, z: 4702 }, 1),
                    () => upassDoveReady(q.has(ITEM.dove), q.msgCount(/gauntlets protect you/i), protect0, q.hp(), hp0),
                    UPASS_DOVE_WAIT_TICKS,
                    4,
                );
            }
            await q.step('dove on doll', () => q.useOnItem(ITEM.dove, ITEM.doll), () => !q.has(ITEM.dove), 6, 3);
            q.milestone('dove');
        }
    }
    if (from('temple')) {
        // 15. South over 2 bridges to the temple (2162,4663 from 2162,4666; 2161,4654 from 2161,4657); an Iban
        // disciple (level 13) drops the Zamorak robe top and bottom (iban_disciple.rs2:23-35); everything else off, the
        // robes on, the temple door (2143,4647) opens (quest_upass.rs2:574-619); the complete doll on the altar
        // (2136,4647) kills Iban, sets 9 and throws the bot out to 2482,9607 (:649-693).
        // A resume on the temple side (upass-resume.ts upassInPlace) skips the bridges behind it: bridge 1 lands at
        // z 4662 and bridge 2 at z 4653 (upass_obstacles.rs2 upass_cross_bridge). It kills a disciple only for a robe that
        // it does not hold.
        if (z() > 4662) await bridge('temple 1');
        if (z() > 4653) await bridge('temple 2');
        if (!holds(ITEM.robeTop) || !holds(ITEM.robeBottom)) {
            await kill('disciple', /^iban disciple$/i, holds(ITEM.robeTop) ? ITEM.robeBottom : ITEM.robeTop, { x: 2155, z: 4648 });
            if (!holds(ITEM.robeBottom)) await pickup('robe bottom', ITEM.robeBottom);
        }
        // Wearing each robe frees its slot or swaps the previous item into it even with a full pack.
        await wield('robe top', ITEM.robeTop);
        await wield('robe bottom', ITEM.robeBottom);
        await topUp(85);
        const short = () => templeSpace(q.inv(), worn().length);
        for (const id of [ITEM.railing, ITEM.bucket]) {
            if (short() && q.has(id)) await drop('temple space', [id]);
        }
        const spare = () => worn().find(w => w.id !== ITEM.robeTop && w.id !== ITEM.robeBottom);
        const removeOne = async () => {
            const w = spare();
            if (!w || q.inv().length >= 28) return false;
            await q.step('remove temple gear', () => q.s.direct({ type: 'useEquipmentItem', slot: w.slot, optionIndex: 1, reason: 'SDK' }),
                () => !worn().some(e => e.slot === w.slot), 4, 3);
            return true;
        };
        // consume.rs2 refuses a second fish until the third tick. Use those ticks to remove gear (templeSpaceStep).
        // Each pass eats, removes, drops or waits, so the bound covers every meal, worn item and pack item.
        const food = templeFood(q.food);
        let nextMeal = 0;
        for (let i = 0, cap = 3 * (q.inv().length + worn().length) + 6; i < cap; i++) {
            const step = templeSpaceStep({ short: short(), pack: q.inv(), eatReady: q.T() >= nextMeal, canRemove: !!spare() && q.inv().length < 28, ...food });
            if (step.kind === 'done' || step.kind === 'fail') break;
            if (step.kind === 'remove') await removeOne();
            else if (step.kind === 'drop') {
                const it = q.inv().find(e => e.id === step.id);
                if (it) await q.s.direct({ type: 'dropItem', slot: it.slot, reason: 'SDK' });
                await q.waitTicks(1);
            }
            else if (step.kind === 'wait') await q.waitTicks(Math.max(1, nextMeal - q.T()));
            else {
                const before = q.inv().length;
                await q.step('temple meal', () => {
                    nextMeal = q.T() + 3;
                    return use(step.id, 1);
                }, () => q.inv().length < before, 4, 2);
            }
        }
        if (short()) await q.fail('temple reward space');
        for (const w of worn()) {
            if (w.id !== ITEM.robeTop && w.id !== ITEM.robeBottom) await removeOne();
        }
        if (worn().length !== 2 || ![ITEM.robeTop, ITEM.robeBottom].every(id => worn().some(e => e.id === id))) await q.fail('temple robes');
        await q.walk('to temple door', [{ x: 2145, z: 4647, tol: 1 }]);
        await cross('temple door', 2143, 4647, 3334, /open/i, () => x() <= 2142, 12);
        q.milestone(8);
    }
    if (from('altar')) {
        // Iban's bolts hit 5-10 and push the bot 1 tile east (lord_iban.rs2:1-40); a hit or a meal cancels the walk to
        // the altar, so resend immediately on knockback or every 3 ticks until it lands.
        let prevX = x(), lastSend = -9;
        for (let t = 0; t < 75 && q.lvl() !== 0; t++) {
            await q.guard('doll on altar');
            if (ibanCollapse(q.st() ?? {}, q.s.tick())) {
                await q.waitTicks(1);
                continue;
            }
            const curX = x();
            if (curX > prevX || t - lastSend >= 3) {
                lastSend = t;
                await q.useOnLoc(ITEM.doll, q.findLoc((l: any) => l.id === 3359) ?? { id: 3359, x: 2136, z: 4647 });
            }
            prevX = curX;
            await q.waitTicks(1);
        }
        if (q.lvl() !== 0) await q.fail('doll on altar');
        q.milestone(9);
    }
    if (from('out')) {
        // 16. Koftik (caveguide5, 2443,9607) leads the bot back to the entrance (koftik.rs2:131-145); the exit
        // (2496,9713) to West Ardougne; King Lathas queues the completion (king_lathas.rs2:81-87). A resume that
        // Koftik has led out already (z > 9700) talks to no one. The Ardougne Teleport skips all of it: King Lathas reads
        // only the stage that Iban's death sets.
        if (q.canCast(HOME_SPELL)) await q.teleport('ardougne teleport', HOME_SPELL, 2661, 3301, { noWalkFallback: true });
        if (z() > 4000) {
            await q.talk('koftik out', /^koftik$/i, [], () => z() > 9700, { x: 2443, z: 9607 }, 60);
            await q.walk('to exit', [{ x: 2495, z: 9714, tol: 1 }]);
            await cross('exit', 2496, 9713, 3214, /.*/, () => z() < 4000, 12);
        }
    }
    if (from('lathas')) {
        // A resume with Iban's staff outside the pass walks from where it stands: the city doors only from the west,
        // the stairs only from the ground floor, his door only from outside his room.
        if (x() < 2559) {
            await q.walk('to city doors 2', [{ x: 2556, z: 3300, tol: 1 }]);
            await q.step('city doors 2', () => { const d = q.findLoc((l: any) => /door/i.test(l.name) && l.x >= 2557 && l.x <= 2558 && l.z >= 3299 && l.z <= 3300); return d ? q.opLoc(d, q.opIndex(d, /open/i)) : q.waitTicks(1); }, () => x() >= 2559, 12, 4);
        }
        if (q.lvl() === 0) {
            await q.walk('to castle stairs', [{ x: 2572, z: 3295, tol: 1 }]);
            await q.climb('castle stairs up', () => q.findLoc((l: any) => l.id === 1722 && l.distance <= 12) ?? { id: 1722, x: 2571, z: 3295 }, /climb-up|^climb$|walk-up/i, () => q.lvl() === 1);
        }
        if (x() < 2576) {
            await q.walk('to lathas door 2', [{ x: 2574, z: 3293, tol: 0 }]);
            await q.openDoor('lathas door 2', 2575, 3293);
        }
        await q.talk('lathas 2', /^king lathas$/i, [], () => questDone, LATHAS, 120, true);
        await q.converse([], () => !q.dialogOpen(), 10);
        q.milestone(100);
        off();
        await q.end(questDone, 'qp=5');
    }
    off();
    await q.end(false, 'stage end');
} catch (e) { await q.fail(String(e)); }

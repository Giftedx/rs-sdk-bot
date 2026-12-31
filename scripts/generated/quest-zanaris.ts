// Lost City from preset quest_zanaris or quest_zanaris_partner (beside the warrior of the adventurers' camp, Lumbridge
// swamp; nothing worn; bronze axe, knife, prayer potions, Lumbridge teleport runes, lobsters). Reward: 3 QP
// (quest_zanaris.rs2:103-106). Woodcutting 36 for the dramen tree (:37), Crafting 31 for the staff (:78).
// Varp %zanaris (147): 1 the warrior; 2 Shamus; 3 the tree spirit dead; 4 the branch; 5 the staff; 6 the shed door with
// the staff worn (queued completion).
// Server truth: areas/area_lumbridge/scripts/warrior_zanaris.rs2, quests/quest_zanaris/scripts/*.rs2,
// areas/area_port_sarim/scripts/monk_of_entrana.rs2, areas/area_entrana/scripts/cave_monk.rs2 and entrana_dungeon.rs2,
// drop tables/scripts/zombie.rs2:102-111 (the Entrana zombie drops a bronze axe 50/128).
import { componentId } from '../../packages/core/src/logout';
import { callSpiritAgain, ENTRANA_ALTAR, ENTRANA_VIAL, VIAL_IDS, entranaAltarWanted, lostCityRoute, wantsEntranaVial, zombieEatAt } from '../quest-zanaris-plan';
import { questFlags } from '../../packages/core/src/quest-status';
import { OWN_NPCS } from '../../packages/workers/src/quest/helpers';
import { openQuest, readQuestJournalStage, type JournalQuestReader } from './quest-lib';
import { unequipBatchFastOrBot } from '../../packages/workers/src/combat/tick-combat';
import { walkTargetPersist, ZANARIS_SHED } from '../../packages/workers/src/logistics';

const WARRIOR = { x: 3145, z: 3202 };
const SHAMUS_TREE = { id: 2409, x: 3138, z: 3212 };        // leprechauntree, maps/m49_50.jm2 0 2 12
const MONKS = { x: 3046, z: 3235 };                         // shipmonk spawns 3045-3049,3234-3236, maps/m47_50.jm2
const CAVE_MONK = { x: 2822, z: 3374 };                     // cave_monk beside entranaladdertop 2820,3374
const ZOMBIES = { x: 2845, z: 9761 };                       // zombie_entranan spawns 2842-2849,9756-9766
const TREE = { id: 1292, x: 2860, z: 9734 };                // dramentree, maps/m44_152.jm2 0 44 6
const MAGIC_DOOR = { id: 2407, x: 2874, z: 9750 };          // zanarismagicdoor -> 0_50_58_50_60 (3250,3772)
const SHED_DOOR = { id: 2406, x: 3202, z: 3169 };           // zanarisdoor, maps/m50_49.jm2 0 2 33
const ITEM = { axe: 1351, runeAxe: 1359, knife: 946, branch: 771, staff: 772, prayerPot: [2434, 139, 141, 143] };
const PFM = 14, ULT_STR = 10, INC_REF = 11;     // skill_prayer/configs/prayers.dbrow order (quest-grail.ts)

export const ZANARIS_MIN_FOOD = 6;
export const ZANARIS_PRAYER_MIN = 43;

// Parses %zanaris (147) stage from zanaris_journal.rs2 text ordered from highest stage down.
export function zanarisJournalStage(body: string): number | undefined {
    const text = body.replace(/@[a-z0-9]+@/gi, '').replace(/<[^>]*>/g, '').replace(/\|/g, ' ').replace(/\s+/g, ' ').trim();
    if (/QUEST COMPLETE!/i.test(text)) return 6;
    if (/I should enter Zanaris by going to the shed/i.test(text)) return 5;
    if (/I should craft the branch from the tree into a staff/i.test(text)) return 4;
    if (/With the Spirit defeated I can cut a branch from the tree/i.test(text)) return 3;
    if (/I can find a Dramen Tree in a cave on Entrana/i.test(text)) return 2;
    if (/leprechaun hiding in a tree nearby/i.test(text)) return 1;
    if (/I can start this quest by speaking to the Adventurers/i.test(text)) return 0;
    return undefined;
}

// Reads the live %zanaris stage from ZANARIS_FROM env override or the questlist:zanaris journal.
export async function readZanarisStage(q: JournalQuestReader): Promise<number> {
    if (process.env.ZANARIS_FROM !== undefined) {
        const from = Number(process.env.ZANARIS_FROM);
        if (!Number.isSafeInteger(from) || from < 0) throw Error(`Invalid ZANARIS_FROM: ${process.env.ZANARIS_FROM}`);
        return from;
    }
    const stage = await readQuestJournalStage(q, 'zanaris', /Lost City/i, zanarisJournalStage);
    console.log(`ZANARIS_STAGE ${JSON.stringify({ stage })}`);
    return stage;
}

// Enforces Entrana dungeon survival prerequisites before the cave monk drains 95% of Prayer points.
// Requires >= 6 sharks/lobsters/swordfish and (when base Prayer >= 43 and not using Wind Bolt) either >= 43
// current Prayer points or >= 1 Prayer potion dose before descending to fight the level-101 Tree Spirit.
export function validateEntranaDungeonEntry(input: {
    foodCount: number;
    prayerBase: number;
    prayerPoints: number;
    prayerPotCount: number;
    windBolt: boolean;
    hitpointsBase?: number;
    defenceBase?: number;
    prayerGuard?: boolean;
}): string | null {
    const guardedPrayer = !!input.prayerGuard && input.prayerBase >= ZANARIS_PRAYER_MIN && input.prayerPoints >= ZANARIS_PRAYER_MIN;
    if (!guardedPrayer && input.foodCount < ZANARIS_MIN_FOOD) {
        return `Lost City entry unsafe before cave monk: need >= ${ZANARIS_MIN_FOOD} sharks/lobsters/swordfish, held ${input.foodCount}`;
    }
    const sturdyMelee = (input.hitpointsBase ?? 0) >= 90 && (input.defenceBase ?? 0) >= 90 && input.foodCount >= 10;
    if (!input.windBolt && !sturdyMelee && input.prayerBase >= ZANARIS_PRAYER_MIN
        && input.prayerPoints < ZANARIS_PRAYER_MIN && input.prayerPotCount < 1) {
        return `Lost City entry unsafe before cave monk: need Prayer points >= ${ZANARIS_PRAYER_MIN} or >= 1 Prayer potion before 95% drain (Prayer ${input.prayerPoints}/${input.prayerBase})`;
    }
    return null;
}

async function runLostCity(): Promise<void> {
const route = lostCityRoute(process.env.LOST_CITY_ROUTE);
const windBolt = route.windBolt;
const axeWaitEatAt = zombieEatAt(route.eatAt, process.env.LOST_CITY_ZOMBIE_EAT_AT);
let axeWait = false;
// The default route eats lobster, swordfish or shark, whichever the pack holds (the sweep packs the best meals banked).
const q = await openQuest({ cap: 3000, eatAt: () => (axeWait ? axeWaitEatAt : route.eatAt), food: windBolt ? [route.food] : [route.food, 373, 385], lumbridgeOk: true, burst: true });
try {
    if (windBolt) {
        const casts = windBolt.axeCasts + windBolt.spiritCasts;
        const skill = (name: 'Magic' | 'Woodcutting' | 'Crafting' | 'Hitpoints') =>
            q.s.sdk.getSkill(name)?.baseLevel ?? 0;
        if (skill('Magic') < 31 || skill('Woodcutting') < 36 || skill('Crafting') < 31 ||
            skill('Hitpoints') < 52 || q.cnt(562) < casts || q.cnt(556) < casts * 2 + 3 ||
            !q.has(557) || !q.has(563) || !q.has(ITEM.axe) || !q.has(ITEM.knife) ||
            q.cnt(route.food) < windBolt.sharks) {
            await q.fail('Wind Bolt Lost City entry kit or skills missing');
        }
    }
    let questDone = false;
    const off = q.s.onTick(() => { if (q.msgCount(/quest complete/i) > 0) questDone = true; });
    const x = () => q.pos()?.worldX ?? 0;
    const z = () => q.pos()?.worldZ ?? 0;
    const wornItem = (id: number) => (q.st()?.equipment ?? []).some((e: any) => e.id === id);
    const inEntranaIsland = () => q.lvl() === 0 && x() >= 2795 && x() <= 2875 && z() >= 3325 && z() <= 3395;
    const inEntranaDungeon = () => z() > 9000 && x() < 2900;
    const hasStaff = () => q.has(ITEM.staff) || wornItem(ITEM.staff);
    const shut = () => q.converse([], () => !q.dialogOpen(), 12);
    const lvl0 = () => q.lvl() === 0;
    const points = (): number => q.st()?.prayers?.prayerPoints ?? 0;
    const prayOn = (i: number): boolean => !!q.st()?.prayers?.activePrayers?.[i];
    const setPrayer = async (i: number, on: boolean) => {
        if (q.prayerGuardOn() || prayOn(i) === on || (on && points() <= 0)) return;
        const required = i === PFM ? 43 : i === ULT_STR ? 31 : 34;
        if (on && (q.s.sdk.getSkill('Prayer')?.baseLevel ?? 0) < required) return;
        await q.step(`prayer ${i} ${on}`, () => q.s.direct({ type: 'togglePrayer', prayerIndex: i, reason: 'SDK' }), () => prayOn(i) === on || (on && points() <= 0), 3, 3);
    };
    const keepPrayer = async () => {
        if (points() > 6) return;
        const pot = ITEM.prayerPot.find(id => q.has(id));
        if (!pot) return;
        const p0 = points();
        await q.step('prayer potion', () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(pot)!, optionIndex: 1, reason: 'SDK' }), () => points() > p0, 3, 2);
    };
    const attack = (n: any) => q.s.direct({ type: 'interactNpc', npcIndex: n.index, optionIndex: n.optionsWithIndex?.find((o: any) => /attack/i.test(o.text))?.opIndex ?? 2, reason: 'SDK' });
    const castWindBolt = (npcIndex: number) => q.s.direct({
        type: 'spellOnNpc', npcIndex, spellComponent: componentId('magic:wind_bolt'), reason: 'SDK',
    });
    const wield = async (id: number) => {
        const worn = () => (q.st()?.equipment ?? []).some((e: any) => e.id === id);
        if (worn()) return;
        await q.step(`wield ${id}`, () => q.s.direct({ type: 'useInventoryItem', slot: q.slot(id)!, optionIndex: 2, reason: 'SDK' }), worn, 3, 3);
    };
    const disembark = async (label: string) => {
        for (let i = 0; i < 8 && !lvl0(); i++) {
            await q.guard(label);
            if (q.dialogOpen()) { await shut(); continue; }
            const plank = q.findLoc(l => /^gangplank$/i.test(l.name));
            if (!plank) { await q.waitTicks(2); continue; }
            await q.opLoc(plank, q.opIndex(plank, /cross/i));
            await q.waitUntil(lvl0, 10);
        }
        if (!lvl0()) await q.fail(label);
    };
    // A free vial for Hero's Quest (quest-zanaris-plan.ts ENTRANA_VIAL). A missed vial costs nothing more here: hero-prep
    // still has its shop fallbacks.
    const takeEntranaVial = async () => {
        const hero = questFlags((q.s as any).client)?.find(f => f.name === "Hero's Quest")?.state;
        const vials = VIAL_IDS.reduce((n, id) => n + q.cnt(id), 0);
        if (!inEntranaIsland() || !wantsEntranaVial(hero, vials, (q.st()?.inventory ?? []).length)) return;
        await q.walk('entrana vial', [{ x: ENTRANA_VIAL.x, z: ENTRANA_VIAL.z, tol: 2 }]);
        for (let i = 0; i < 4 && q.cnt(VIAL_IDS[0]) === 0; i++) {
            await q.guard('entrana vial');
            const g = (q.st()?.groundItems ?? []).find((it: any) => it.id === VIAL_IDS[0] && it.x === ENTRANA_VIAL.x && it.z === ENTRANA_VIAL.z);
            if (!g) break;
            await q.s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: g.id, reason: 'SDK' });
            await q.waitUntil(() => q.cnt(VIAL_IDS[0]) > 0, 6);
        }
        console.log(`ENTRANA_VIAL hero=${hero ?? 'unknown'} held=${q.cnt(VIAL_IDS[0])}`);
    };

    const prayAtEntrana = async () => {
        const base = q.s.sdk.getSkill('Prayer')?.baseLevel ?? 0;
        if (windBolt || !inEntranaIsland() || base < ZANARIS_PRAYER_MIN || !entranaAltarWanted(points(), base)) return;
        const before = points();
        await q.walk('to entrana altar', [{ x: ENTRANA_ALTAR.x, z: ENTRANA_ALTAR.z - 1, tol: 1 }]);
        await q.step('entrana altar', () => q.opLoc(ENTRANA_ALTAR, 1), () => points() >= base, 6, 3);
        console.log(`ENTRANA_ALTAR ${JSON.stringify({ before, after: points(), base })}`);
    };

    if (!await q.waitUntil(() => (q.s.client as any)?.ingame === true && !!q.pos(), 20))
        await q.fail('zanaris entry state unobserved');
    const stage = await readZanarisStage(q);
    if (stage >= 6) throw Error('Lost City already complete');
    if (stage > 0) {
        console.log(`NOTE lost city resumed at stage ${stage} at ${x()},${z()},${q.lvl()}`);
        q.milestone(1);
    }

    // 1. The warrior: "What are you camped here for?", "What makes you think it's out here?", "If it's hidden how are
    // you planning to find it?", "Looks like you don't know either." sets 1 (warrior_zanaris.rs2:30-72).
    if (stage < 1 && !inEntranaIsland() && !inEntranaDungeon()) {
        await q.talk('warrior', /^warrior$/i, [/what are you camped here for/i, /what makes you think it's out here/i, /if it's hidden how are you planning/i, /looks like you don't know either/i],
            () => q.sawText(/so a leprechaun knows where zanaris is/i), WARRIOR, 80);
        q.milestone(1);
    }

    // 2. Chop Shamus's tree with an axe in the pack: Shamus appears and walks 10 tiles east (quest_zanaris.rs2:11-26);
    // "How does it fit in a shed then?" sets 2 (shamus.rs2:15-25,146-153).
    if (stage < 2 && !inEntranaIsland() && !inEntranaDungeon()) {
        await q.step('shamus tree', () => q.opLoc(SHAMUS_TREE, 1), () => !!q.npc(/^shamus$/i), 10, 4);
        await q.talk('shamus', /^shamus$/i, [/how does it fit in a shed then/i], () => q.sawText(/ship from port sarim to entrana/i), SHAMUS_TREE, 60);
        q.milestone(2);
    }

    let zombies = 0;
    const needDungeon = !hasStaff() && (stage < 4 || !q.has(ITEM.branch));
    if (needDungeon) {
        // 3. No axe on Entrana (monk_of_entrana.rs2:26-53): drop it. The monk at Port Sarim: "Yes, okay, I'm ready to go."
        if (!inEntranaIsland() && !inEntranaDungeon()) {
            if (wornItem(ITEM.runeAxe)) await unequipBatchFastOrBot(q.s, [{ slot: 3, id: ITEM.runeAxe }]);
            // The Slayer specialist holds the rune axe of its Woodcutting level.
            for (const axe of [ITEM.axe, ITEM.runeAxe]) if (q.has(axe)) { await q.s.direct({ type: 'dropItem', slot: q.slot(axe)!, reason: 'SDK' }); await q.waitTicks(1); }
            await q.walk('to monks', [{ x: MONKS.x, z: MONKS.z + 2, tol: 3 }]);
            await q.talk('ship monk', /^monk of entrana$/i, [/yes, okay, i'm ready to go/i], () => q.lvl() === 1 && q.near(2834, 3331, 6), MONKS, 60, true);
            await shut();
            await disembark('entrana gangplank');
            q.milestone('entrana');
        }

        // 4. Hard survival gate before cave monk drains Prayer by 95% (cave_monk.rs2:3-15).
        if (!inEntranaDungeon()) {
            await prayAtEntrana();
            await takeEntranaVial();
            const unsafe = validateEntranaDungeonEntry({
                foodCount: q.cnt(385) + q.cnt(373) + q.cnt(379),
                prayerBase: q.s.sdk.getSkill('Prayer')?.baseLevel ?? 0,
                prayerPoints: points(),
                prayerPotCount: ITEM.prayerPot.reduce((sum, id) => sum + q.cnt(id), 0),
                windBolt: !!windBolt,
                hitpointsBase: q.s.sdk.getSkill('Hitpoints')?.baseLevel ?? 0,
                defenceBase: q.s.sdk.getSkill('Defence')?.baseLevel ?? 0,
                prayerGuard: q.prayerGuardOn(),
            });
            if (unsafe) await q.fail(unsafe);
            await q.talk('cave monk', /^cave monk$/i, [/well that is a risk i will have to take/i], () => z() > 9000, CAVE_MONK, 60, true);
            await shut();
            q.milestone('dungeon');
        }

        // 5. Zombies until a bronze axe drops (zombie.rs2:102-111).
        if (!q.has(ITEM.axe) && !wornItem(ITEM.axe)) {
            await q.strengthStyle('zombies');
            axeWait = true;
            const axeOnGround = (): any => (q.st()?.groundItems ?? []).filter((g: any) => g.id === ITEM.axe).sort((a: any, b: any) => (a.distance ?? 0) - (b.distance ?? 0))[0];
            let lastZombie = -1;
            const axeRuneFloor = windBolt ? Math.max(windBolt.spiritCasts, q.cnt(562) - windBolt.axeCasts) : 0;
            for (let t = 0; t < 1500 && !q.has(ITEM.axe); t++) {
                await q.guard('zombies');
                const g = t > 650 ? axeOnGround() : undefined;
                if (t % 50 === 0) console.log(`AXE_WAIT t=${t} hp=${q.s.sdk.getSkill('Hitpoints')?.level} food=${q.cnt(379)}`);
                if (g) { if (t % 3 === 0) await q.s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: g.id, reason: 'SDK' }); }
                else {
                    const n = q.npc(/^zombie$/i);
                    if (!n) { if (t % 10 === 0) await q.dash('to zombies', ZOMBIES.x, ZOMBIES.z, 3); }
                    else if (windBolt ? q.cnt(562) > axeRuneFloor && t % 5 === 0 :
                        t % 4 === 0 && !q.engaged(n)) {
                        if (n.index !== lastZombie) zombies++;
                        lastZombie = n.index;
                        if (windBolt) await castWindBolt(n.index);
                        else await attack(n);
                    }
                }
                await q.waitTicks(1);
            }
            if (windBolt) console.log('AXE_HUNT '+JSON.stringify({
                zombieTargets: zombies, chaosRemaining: q.cnt(562), axe: q.has(ITEM.axe),
            }));
            // The account eats up to the line of the tree spirit on its walk to the tree.
            axeWait = false;
            if (!q.has(ITEM.axe)) await q.fail('no bronze axe');
            q.milestone('axe');
        }
        await wield(ITEM.axe);
        await q.strengthStyle('tree spirit');

        // 6. The dramen tree spawns the tree spirit (2860,9737), which attacks; kill it under Protect from Melee (3), then
        // chop a branch (4), the knife on the branch makes the staff (5).
        if (stage < 3) {
            await q.walk('to tree', [{ x: TREE.x, z: TREE.z + 2, tol: 1 }]);
            await q.step('tree', () => q.opLoc(TREE, 1), () => !!q.npc(/^tree spirit$/i), 10, 4);
            const fightPrayers = [PFM, ULT_STR, INC_REF];
            const retaliate = () => q.s.direct({ type: 'clickComponent', componentId: 151, reason: 'SDK' });
            await retaliate();
            const spiritPfm = q.prayerGuardOn() ? q.protectPrayer(PFM) : null;
            const spirit = q.ownNpc(OWN_NPCS.treeSpirit).find;
            let spiritDead = false, gone = 0;
            try {
                for (let t = 0; t < 600 && !spiritDead; t++) {
                    await q.guard('tree spirit');
                    if (t % 10 === 0) console.log(`SPIRIT_WAIT t=${t} hp=${q.s.sdk.getSkill('Hitpoints')?.level} food=${q.cnt(379)}`);
                    if (q.sawText(/tree spirit defeated/i)) { spiritDead = true; break; }
                    await keepPrayer();
                    for (const i of fightPrayers) if (!prayOn(i) && points() > 0) await setPrayer(i, true);
                    const n = spirit();
                    // The tree calls no spirit while the one of another player stands beside it.
                    gone = q.npc(/^tree spirit$/i) ? 0 : gone + 1;
                    if (callSpiritAgain(gone)) {
                        await q.step('tree again', () => q.opLoc(TREE, 1), () => !!q.npc(/^tree spirit$/i) || q.has(ITEM.branch) || q.sawText(/tree spirit defeated/i), 10, 4);
                        // The tree gives its branch only after the server counted the kill.
                        if (q.has(ITEM.branch)) { spiritDead = true; break; }
                        gone = 0;
                        continue;
                    }
                    if (n && windBolt && q.cnt(562) > 0) {
                        if (t % 5 === 0) await castWindBolt(n.index);
                    } else if (n && t % 4 === 0 && !q.engaged(n)) await attack(n);
                    await q.waitTicks(1);
                }
            } finally {
                spiritPfm?.release();
            }
            if (!spiritDead) await q.fail('tree spirit');
            await shut();
            await retaliate();
            for (const i of fightPrayers) await setPrayer(i, false);
            q.milestone(3);
        }
        // A death takes the staff or the branch also at 4 and 5: the tree gives another (bench '^extra:zanaris-lost-').
        if (!q.has(ITEM.branch)) {
            if (stage >= 4) console.log(`ZANARIS_BRANCH_AGAIN ${JSON.stringify({ stage })}`);
            await q.walk('to tree branch', [{ x: TREE.x, z: TREE.z + 2, tol: 1 }]);
            await q.step('branch', () => q.opLoc(TREE, 1), () => q.has(ITEM.branch), 10, 4);
            q.milestone(4);
        }
        // Slayer goes to Chaeldar with one staff and a death can take it. The tree gives a branch at each chop
        // (quest_zanaris.rs2:28-67), so a second staff for the bank costs a few ticks here and a trip to Entrana later.
        if (q.has(ITEM.branch) && q.inv().length < 28) await q.step('second branch', () => q.opLoc(TREE, 1), () => q.cnt(ITEM.branch) > 1, 10, 4);
    }

    if (!hasStaff()) {
        await q.step('staff', () => q.useOnItem(ITEM.knife, ITEM.branch), () => q.has(ITEM.staff), 5, 3);
        await wield(ITEM.staff);
        q.milestone(5);
    } else if (!wornItem(ITEM.staff)) {
        await wield(ITEM.staff);
    }
    if (q.has(ITEM.branch)) await q.step('second staff', () => q.useOnItem(ITEM.knife, ITEM.branch), () => !q.has(ITEM.branch), 5, 3);

    // 7. The magic door to the Wilderness (3250,3772, level 32), south to level 20 (z 3679), Lumbridge teleport, the
    // swamp shed with the staff worn (quest_zanaris.rs2:89-101).
    if (inEntranaDungeon()) {
        const doorApproach = { x: MAGIC_DOOR.x - 1, z: MAGIC_DOOR.z, tol: 1 };
        // One far point left an account in the east pocket (2867,9736) until the retries ended (hosted run 52917784034).
        const exitRoute = [
            { x: 2860, z: 9741, tol: 0 }, { x: 2860, z: 9745, tol: 0 },
            { x: 2864, z: 9748, tol: 0 }, { x: 2871, z: 9749, tol: 0 }, doorApproach,
        ];
        const traceExit = windBolt && process.env.LOST_CITY_TRACE_EXIT === '1';
        await q.walk('to magic door', exitRoute, traceExit ? line => console.log('LOST_CITY_EXIT ' + line) : undefined);
        await q.step('magic door', () => q.opLoc(MAGIC_DOOR, 1), () => z() < 9000, 8, 4);
        q.milestone('wilderness');
    }
    if (z() > 3520 && z() < 9000 && x() >= 3200) {
        if (q.canCast('magic:lumbridge_teleport')) {
            await q.walk('wilderness south', [{ x: 3250, z: 3672, tol: 2 }]);
            await q.teleport('lumbridge teleport', 'magic:lumbridge_teleport', 3221, 3218);
            await q.walk('to shed', [{ x: SHED_DOOR.x - 1, z: SHED_DOOR.z, tol: 0 }]);
        } else {
            await q.travel('to shed', { x: SHED_DOOR.x - 1, z: SHED_DOOR.z, tol: 0 });
        }
    } else {
        // The SDK route goes round the castle's north side and in by the west of the swamp (96-118 ticks).
        await q.walk('to shed', [{ x: SHED_DOOR.x - 1, z: SHED_DOOR.z, tol: 0 }]);
    }
    // quest_zanaris.rs2:94-99: "The world starts to shimmer..." runs on tick 0 before the 6t p_delay(1) + teleport.
    await q.step('shed door', () => q.opLoc(SHED_DOOR, 1), () => questDone || q.msgCount(/world starts to shimmer/i) > 0, 10, 4);
    if (!questDone) await q.waitUntil(() => questDone, 10);
    await shut();
    q.milestone(6);
    off();
    if (questDone) {
        const out = await walkTargetPersist(q.s, ZANARIS_SHED);
        if (out.ok) q.milestone('shed'); else console.log(`LOST_CITY_EXIT failed ${out.reason ?? ''} ${out.detail ?? ''}`);
    }
    await q.end(questDone, `qp=3 zombies=${zombies}`);
} catch (e) { await q.fail(String(e)); }
}

if (import.meta.main || (globalThis as { QUEST_SESSION?: unknown }).QUEST_SESSION) await runLostCity();

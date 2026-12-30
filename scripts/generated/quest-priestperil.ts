// Priest in Peril from preset quest_priestperil (Varrock palace beside King Roald; every skill 99; a bucket, two Varrock
// teleports, 23 rune essence in the pack and 27 in the bank). Reward: 1 QP, 1,406 Prayer XP before 25x, the wolfbane
// dagger (quests/quest_priestperil/scripts/priestperil.rs2:7-11).
// Varp %priestperil (302, priestperil.constant): 1 Roald, 2 the temple door knock, 3 the temple guardian killed,
// 4 Roald again (the temple doors open), 5 Drezel through the cell door, 6 the iron key on the cell door, 7 the
// blessed water on the coffin, 8 Drezel, 10 Drezel in the mausoleum, 10-60 one per rune essence, then the completion.
// Server truth: areas/area_varrock/scripts/king_roald.rs2:39-81, quests/quest_priestperil/scripts/temple_doors.rs2,
// trapped_drezel.rs2, evil_monks.rs2:52-56 (the golden key drop), vampire_coffin.rs2, areas/area_mausoleum/scripts/
// temple_guardian.rs2, gates.rs2, monuments.rs2, well.rs2, drezel.rs2.
import { depositPack } from '../../packages/core/src/deposit';
import { priestPerilJournalStage } from '../../packages/core/src/guild-facts';
import { countById } from '../../packages/core/src/inventory-count';
import { runEssenceGatherer } from '../../packages/workers/src/gather';
import { descendTrapdoor, northTrapdoor as NORTH_TRAPDOOR } from '../../packages/workers/src/quest/paterdomus';
import { openQuest, readQuestJournalStage, type JournalQuestReader } from './quest-lib';

const ROALD = { x: 3222, z: 3475 };                        // he spawns in the throne room (3222,3476) east of door 3219,3472
const ROALD_DOOR = { id: 1536, x: 3219, z: 3472 };
const TEMPLE_DOOR = { id: 3489, x: 3408, z: 3489 };        // priestperiltempledoorl (r: 3490 at 3408,3488), east edge

// Reports whether tile (x, z, level) lies inside Paterdomus ground floor east of the outer wall and doors.
// Includes the x = 3408 nave alcoves while excluding the two west porch tiles (3408, 3488..3489).
export function inPaterdomusTemple(x: number, z: number, level = 0): boolean {
    if (level !== 0 || z < 3480 || z > 3500 || x > 3420) return false;
    if (x >= 3409) return true;
    return x === 3408 && (z < 3488 || z > 3489);
}

// The journal parser lives in core: the walker reads the same journal for the Paterdomus gates.
export { priestPerilJournalStage };

// Reads the live %priestperil stage from PRIEST_FROM env override or the questlist:priestperil journal.
export async function readPriestPerilStage(q: JournalQuestReader): Promise<number> {
    if (process.env.PRIEST_FROM !== undefined) {
        const from = Number(process.env.PRIEST_FROM);
        if (!Number.isSafeInteger(from) || from < 0) throw Error(`Invalid PRIEST_FROM: ${process.env.PRIEST_FROM}`);
        return from;
    }
    const stage = await readQuestJournalStage(q, 'priestperil', /Priest in Peril/i, priestPerilJournalStage);
    console.log(`PRIEST_STAGE ${JSON.stringify({ stage })}`);
    return stage;
}
// Drezel takes 50 Rune essence. Asked with none in the pack he says how many are left (drezel.rs2:62-73,
// drezel_essence_remaining: 60 - %priestperil); at stage 10 he asks for fifty. The lowest count seen is the newest.
export const PRIEST_ESSENCE = 50;
export function parseDrezelNeed(texts: readonly string[]): number | undefined {
    let need: number | undefined;
    for (const t of texts) {
        const m = /I need (\d+) more/i.exec(t);
        const n = m ? Number(m[1]) : /Bring me fifty Rune Essence/i.test(t) ? PRIEST_ESSENCE : undefined;
        if (n !== undefined && (need === undefined || n < need)) need = n;
    }
    return need;
}
// A bank trip for the essence still owed: mine only what the bank is short of the count (50 when Drezel was not
// heard), and carry at most a pack of it, so no surplus essence rides on into the next quest.
export function essenceTrip(need: number | undefined, banked: number): { mine: number; take: number } {
    const owed = need ?? PRIEST_ESSENCE;
    return { mine: Math.max(0, owed - banked), take: Math.min(28, owed) };
}
/** The monument that holds the iron key gives no second one while the account owns one (monuments.rs2, ~obj_gettotal: pack, bank, worn). */
// Bench: extra:priestperil-key-in-bank.
export const KEY_SWAPPED = /already swapped the golden key/i;
/** True when the iron key must come from the bank: the last bank view holds it, or a monument refused a second one. */
export function ironKeyInBank(bank: readonly { id: number; count: number }[] | undefined, refused: boolean): boolean {
    return refused || countById(bank ?? [], 2945) > 0;
}
/**
 * Kill the temple guardian until a kill counts. Only the player with the kill gets stage 3 (temple_guardian.rs2, npc_findhero),
 * so a kill with another player near reads the journal, and a guardian that is dead already comes back first.
 * `fight` tells if another player was near. Bench: extra:priestperil-dog-rival.
 */
export async function killTempleGuardian(
    dog: { appears(): Promise<boolean>; fight(): Promise<boolean>; stage(): Promise<number> },
    tries = 5,
): Promise<boolean> {
    for (let i = 0; i < tries; i++) {
        if (!await dog.appears()) continue;
        if (!await dog.fight() || await dog.stage() >= 3) return true;
    }
    return false;
}
const PRIEST_FOOD_RE = /trout|salmon|lobster|cake|bread|swordfish|shark|tuna|bass/i;
/**
 * Choose which item slot to drop to make room for the Golden Key on a full 28-slot pack.
 * At Hitpoints >= 40, drop uneaten food before Rune essence so all 23 carried essence reach Drezel (leaving 27 banked
 * for a single zero-mining bank trip). Below 40 Hitpoints, keep food for safety and drop 1 essence first.
 */
export function pickGoldKeyDropSlot(
    inv: readonly { id: number; name?: string; slot: number }[],
    hp: number,
    essId = 1436,
): number | undefined {
    const food = inv.find(it => PRIEST_FOOD_RE.test(it.name ?? ''));
    const ess = inv.find(it => it.id === essId);
    return (hp >= 40 ? (food ?? ess) : (ess ?? food))?.slot;
}
/** Collect dialog text seen strictly after `cursor` plus any currently open dialog page. */
export function freshDialogTexts(
    openDialog: { isOpen?: boolean; text?: string; allComponents?: readonly { text?: string }[] } | null | undefined,
    recentDialogs: readonly { observationId?: number; tick?: number; text?: readonly string[] }[] | null | undefined,
    cursor: number,
): string[] {
    const page = openDialog?.isOpen ? [openDialog.text ?? '', ...(openDialog.allComponents ?? []).map(c => c.text ?? '')].join(' ') : '';
    const fresh = (recentDialogs ?? [])
        .filter(e => (e.observationId ?? e.tick ?? 0) > cursor)
        .map(e => (e.text ?? []).join(' '));
    return [page, ...fresh];
}
const DOG = { x: 3405, z: 9902 };
const CELLAR_LADDER = { id: 1755, x: 3405, z: 9907 };
const GATE1 = { id: 3444, x: 3405, z: 9895 };              // pip_underground_door1, opens at 5 (gates.rs2:1-2)
const GATE2 = { id: 3445, x: 3431, z: 9897 };              // pip_underground_door2, opens at 8 (gates.rs2:4-5)
const WELL = { id: 3485, x: 3423, z: 9890 };
const DREZEL2 = { x: 3440, z: 9895 };
const STAIRS_UP = { id: 1738, x: 3417, z: 3484 };          // spiralstairs, level 0 -> 1
const LADDER_UP = { id: 1747, x: 3410, z: 3485 };          // level 1 -> 2
const CELL = { id: 3463, x: 3415, z: 3489 };               // pip_prisondoor, level 2, east edge; Drezel inside
const DREZEL = { x: 3417, z: 3489 };
const COFFIN = { id: 3480, x: 3413, z: 3486 };
const BANK = { x: 3253, z: 3420 };                         // Varrock east bank booths 2213 at 3252-3256,3419
// Monuments priestperil_grave_base1..7 (3493-3499), nearest first from gate 1. The iron key lies in one of them (a
// random layout, monuments.rs2:31-33); the golden key swaps only there (monuments.rs2:52-66).
const MONUMENTS = [
    { id: 3493, x: 3416, z: 9890 }, { id: 3499, x: 3418, z: 9894 }, { id: 3494, x: 3423, z: 9895 }, { id: 3496, x: 3423, z: 9884 },
    { id: 3497, x: 3427, z: 9894 }, { id: 3495, x: 3428, z: 9890 }, { id: 3498, x: 3427, z: 9885 },
];
const ITEM = { bucket: 1925, ess: 1436, goldKey: 2944, ironKey: 2945, murky: 2953, blessed: 2954, dagger: 2952 };

async function runPriestPeril(): Promise<void> {
const q = await openQuest({ cap: 4000, burst: true });
try {
    let questDone = false;
    const off = q.s.onTick(() => { if (q.msgCount(/quest complete/i) > 0) questDone = true; });
    const under = () => (q.pos()?.worldZ ?? 0) > 9000;
    const x = () => q.pos()?.worldX ?? 0;
    const z = () => q.pos()?.worldZ ?? 0;
    // The northern dog corridor ends at GATE1 (x <= 3412, z >= 9895); the monument chamber wraps north to z = 9897.
    const inNorthCellar = () => under() && x() <= 3412 && z() >= GATE1.z;
    const inSanctum = () => under() && x() > GATE2.x;
    const roald = /^king roald$/i;
    // East of Varrock the SDK plans past lockeddoor1 at 3268,3435 (maps/m51_53.jm2); the server does not let the bot
    // through there, and the walk stalled for 251 ticks in two trials (the walker clicks the locked door). These
    // waypoints take the planner's other way out, east of the castle-side fence (3275-3285,3428).
    const EAST = [{ x: 3272, z: 3421, tol: 2 }, { x: 3282, z: 3428, tol: 2 }, { x: 3285, z: 3442, tol: 2 }];

    // A door or gate that walks the bot through when opened (open_and_close_metal_gate, double_door2).
    const cross = async (label: string, l: { id: number; x: number; z: number }, op: RegExp, through: () => boolean): Promise<void> => {
        await q.step(label, () => { const k = q.locAt(l.x, l.z) ?? l; return q.opLoc(k, q.opIndex(k, op)); }, through, 12, 5);
    };
    const kill = async (label: string, pick: () => any, done: () => boolean, ticks = 80): Promise<void> => {
        for (let i = 0; i < 6 && !done(); i++) {
            await q.fightReady(label);
            const n = pick();
            if (!n) { await q.waitTicks(2); continue; }
            const alive = () => (q.st()?.nearbyNpcs ?? []).some((m: any) => m.index === n.index);
            const rounds = Math.max(1, Math.ceil(ticks / 6));
            for (let k = 0; k < rounds && !done() && alive(); k++) {
                await q.fightReady(label);
                const cur = (q.st()?.nearbyNpcs ?? []).find((m: any) => m.index === n.index) ?? n;
                if (!q.fighting(cur)) await q.attack(cur);
                await q.waitUntil(() => done() || !alive(), 6);
            }
        }
        if (!done()) await q.fail(`kill ${label}`);
    };
    const upToDrezel = async (label: string): Promise<void> => {
        if (q.lvl() === 0) await q.climb(`${label} stairs up`, () => q.findLoc(l => l.id === STAIRS_UP.id && l.distance <= 12) ?? STAIRS_UP, /climb-up|^climb$/i, () => q.lvl() === 1);
        if (q.lvl() === 1) await q.climb(`${label} ladder up`, () => q.findLoc(l => l.id === LADDER_UP.id && l.distance <= 12) ?? LADDER_UP, /climb-up/i, () => q.lvl() === 2);
    };
    const downFromDrezel = async (label: string): Promise<void> => {
        if (q.lvl() === 2) await q.climb(`${label} ladder down`, () => q.findLoc(l => /ladder/i.test(l.name) && l.distance <= 12), /climb-down/i, () => q.lvl() === 1);
        if (q.lvl() === 1) await q.climb(`${label} stairs down`, () => q.findLoc(l => /stair/i.test(l.name) && l.distance <= 12), /climb-down|^climb$/i, () => q.lvl() === 0);
    };
    const leaveTemple = async (label: string): Promise<void> => {
        if (q.lvl() > 0 && !under()) await downFromDrezel(label);
        if (!inPaterdomusTemple(x(), z(), q.lvl())) return;
        // Stand strictly on (3409, 3489) east of the east-edge doors so check_axis treats opening as exiting.
        await q.walk(`${label} temple door`, [{ x: TEMPLE_DOOR.x + 1, z: TEMPLE_DOOR.z, tol: 0 }]);
        await q.step(`${label} temple door out`, () => { const d = q.locAt(TEMPLE_DOOR.x, TEMPLE_DOOR.z) ?? TEMPLE_DOOR; return q.opLoc(d, q.opIndex(d, /^open$/i)); }, () => x() <= TEMPLE_DOOR.x || !q.shutAt(TEMPLE_DOOR.x, TEMPLE_DOOR.z), 8, 5);
        await q.dash(`${label} out of temple`, TEMPLE_DOOR.x - 2, TEMPLE_DOOR.z, 1, 8);
    };
    const toTrapdoor = async (label: string): Promise<void> => {
        if (under()) return;
        await leaveTemple(label);
        await q.walk(`${label} to trapdoor`, [...(x() < 3290 ? EAST : []), { x: NORTH_TRAPDOOR.x, z: NORTH_TRAPDOOR.z - 1, tol: 1 }]);
        const step = `${label} trapdoor`;
        if (!await descendTrapdoor(q.s, NORTH_TRAPDOOR, under, 6, () => q.guard(step))) await q.fail(step);
        await q.guard(step);
    };
    const upCellar = async (label: string): Promise<void> => {
        if (!under()) return;
        await q.walk(`${label} to cellar ladder`, [{ x: CELLAR_LADDER.x, z: CELLAR_LADDER.z - 1, tol: 1 }]);
        await q.climb(`${label} cellar ladder`, () => q.locAt(CELLAR_LADDER.x, CELLAR_LADDER.z) ?? CELLAR_LADDER, /climb-up/i, () => !under());
    };
    const intoTemple = async (label: string): Promise<void> => {
        if (under()) await upCellar(label);
        if (inPaterdomusTemple(x(), z(), q.lvl()) || (q.lvl() > 0 && !under())) return;
        await q.walk(`${label} to temple`, [...(x() < 3290 ? EAST : []), { x: TEMPLE_DOOR.x - 1, z: TEMPLE_DOOR.z, tol: 1 }]);
        await cross(`${label} temple door`, TEMPLE_DOOR, /^open$/i, () => x() >= TEMPLE_DOOR.x + 1 && !under());
    };

    if (!await q.waitUntil(() => (q.s.client as any)?.ingame === true && !!q.pos(), 20))
        await q.fail('priestperil entry state unobserved');
    const stage = await readPriestPerilStage(q);
    if (stage >= 60) throw Error('Priest in Peril already complete');
    if (stage > 0) {
        console.log(`NOTE priest in peril resumed at stage ${stage} at ${x()},${z()},${q.lvl()}`);
        q.milestone(1);
    }

    // Before stage 4 the west temple doors block entry from outside; exit first if trapped inside Paterdomus.
    if (stage < 4 && (inPaterdomusTemple(x(), z(), q.lvl()) || (q.lvl() > 0 && !under()))) {
        await leaveTemple('resume');
    }

    const reachRoald = async (label: string): Promise<void> => {
        if (q.cheb(ROALD.x, ROALD.z) > 20) {
            await q.travel(`${label} to palace`, { x: 3218, z: 3474, tol: 2 });
        }
        for (let t = 0; t < 2; t++) {
            const r = q.npc(roald);
            const targetX = r?.x ?? ROALD.x;
            if (r && (targetX >= 3220) === (x() >= 3220) && r.reachable !== false) return;
            if (q.shutAt(ROALD_DOOR.x, ROALD_DOOR.z)) {
                await q.walk(`${label} to roald door`, [{ x: x() >= 3220 ? 3220 : 3219, z: 3472, tol: 1 }]);
                await q.step(`${label} roald door`, () => {
                    const d = q.locAt(ROALD_DOOR.x, ROALD_DOOR.z) ?? ROALD_DOOR;
                    return q.opLoc(d, q.opIndex(d, /^open$/i));
                }, () => !q.shutAt(ROALD_DOOR.x, ROALD_DOOR.z), 8, 4);
            }
            const dest = targetX >= 3220 ? { x: 3221, z: 3475, tol: 1 } : { x: 3218, z: 3474, tol: 1 };
            await q.walk(`${label} to roald`, [dest]);
            const after = q.npc(roald);
            if (after && after.reachable === false) {
                await q.travel(`${label} travel to roald`, { x: after.x, z: after.z, tol: 2 });
            }
        }
    };

    // 1. King Roald: "Sure." sets 1 (king_roald.rs2:46-55, priestperil.rs2:1-5).
    if (stage < 1) {
        await reachRoald('roald 1');
        await q.talk('roald 1', roald, [/^sure\.?$/i], () => q.sawText(/many thanks adventurer/i), ROALD, 60);
        q.milestone(1);
    }
    // 2. The temple door, Knock-at: "Roald sent me to check on Drezel.", "Sure." sets 2 (temple_doors.rs2:22-31,63-82).
    if (stage < 2) {
        await q.walk('to temple', [...(x() < 3290 ? EAST : []), { x: TEMPLE_DOOR.x - 1, z: TEMPLE_DOOR.z, tol: 1 }]);
        await q.step('knock', () => { const k = q.locAt(TEMPLE_DOOR.x, TEMPLE_DOOR.z) ?? TEMPLE_DOOR; return q.opLoc(k, q.opIndex(k, /knock/i)); }, () => q.dialogOpen(), 12, 4);
        await q.converse([/roald sent me to check on drezel/i, /^sure\.?$/i], () => q.sawText(/one dead dog coming up/i), 60);
        await q.converse([], () => !q.dialogOpen(), 6);
        q.milestone(2);
    }
    // 3. The trapdoor north of the temple; the temple guardian (temple_guardian.rs2:1-11 sets 3 on its death).
    if (stage < 3) {
        await toTrapdoor('dog');
        await q.waitUntil(() => !!q.npc(/^temple guardian$/i), 10);
        const dog = () => q.npc(/^temple guardian$/i);
        if (!dog()) await q.walk('to dog', [{ x: DOG.x, z: DOG.z + 2, tol: 2 }]);
        const counted = await killTempleGuardian({
            appears: () => q.waitUntil(() => !!dog(), 110), // respawnrate 100 (NpcType default)
            fight: async () => {
                let near = false;
                await kill('dog', dog, () => { near ||= (q.st()?.nearbyPlayers ?? []).length > 0; return !dog(); }, 60);
                if (near) console.log('NOTE another player is near the temple guardian; the journal tells if the kill counts');
                return near;
            },
            stage: () => readPriestPerilStage(q),
        });
        if (!counted) await q.fail('no kill of the temple guardian counts');
        q.milestone(3);
    }
    // 4. Varrock teleport, King Roald: 4 (king_roald.rs2:69-81).
    if (stage < 4) {
        if (under() && q.canCast('magic:varrock_teleport') !== undefined) await upCellar('roald 2');
        await q.teleport('varrock teleport 1', 'magic:varrock_teleport', 3212, 3424);
        await reachRoald('roald 2');
        await q.talk('roald 2', roald, [], () => q.sawText(/see you beheaded for high treason/i), ROALD, 80);
        q.milestone(4);
    }
    // 5. The temple doors open now; a level 30 monk (priestperilevilmonk3) drops the golden key while %priestperil < 6
    // (evil_monks.rs2:52-56). Up to Drezel; through the cell door: "Tell me anyway.", "Yes." sets 5.
    const pickupGoldKey = async () => {
        if (!q.has(ITEM.goldKey) && q.inv().length >= 28) {
            const hp = q.s.sdk.getSkill('Hitpoints')?.level ?? 99;
            const dropSlot = pickGoldKeyDropSlot(q.inv(), hp, ITEM.ess);
            if (dropSlot !== undefined) {
                await q.s.direct({ type: 'dropItem', slot: dropSlot, reason: 'SDK' });
                await q.waitTicks(1);
            }
        }
        for (let i = 0; i < 10 && !q.has(ITEM.goldKey); i++) {
            const g = (q.st()?.groundItems ?? []).find((x: any) => x.id === ITEM.goldKey);
            if (g && i % 3 === 0) await q.s.direct({ type: 'pickupItem', x: g.x, z: g.z, itemId: g.id, reason: 'SDK' });
            await q.waitTicks(1);
        }
        if (!q.has(ITEM.goldKey)) await q.fail('no golden key');
    };
    if (stage < 5) {
        await intoTemple('drezel');
        if (!q.has(ITEM.goldKey) && !q.has(ITEM.ironKey)) {
            if (q.lvl() > 0) await downFromDrezel('monk');
            await kill('monk', () => (q.st()?.nearbyNpcs ?? []).filter((n: any) => /^monk of zamorak$/i.test(n.name) && n.combatLevel === 30).sort((a: any, b: any) => a.distance - b.distance)[0],
                () => q.has(ITEM.goldKey) || (q.st()?.groundItems ?? []).some((g: any) => g.id === ITEM.goldKey), 60);
            await pickupGoldKey();
            q.milestone('key');
        }
        await upToDrezel('drezel 1');
        await q.walk('to cell', [{ x: CELL.x, z: CELL.z, tol: 1 }]);
        await q.step('talk-through', () => { const k = q.locAt(CELL.x, CELL.z) ?? CELL; return q.opLoc(k, q.opIndex(k, /talk/i)); }, () => q.dialogOpen(), 12, 4);
        await q.converse([/^tell me anyway/i, /^yes\.?$/i], () => q.sawText(/let's get you out of here/i), 120);
        await q.converse([], () => !q.dialogOpen(), 6);
        q.milestone(5);
    }
    const fetchMurkyWater = async () => {
        if (q.lvl() > 0 && !under()) await downFromDrezel('well');
        if (!under()) await toTrapdoor('well');
        if (inNorthCellar()) {
            await q.walk('to gate 1 well', [{ x: GATE1.x, z: GATE1.z, tol: 0 }]);
            await cross('gate 1 well', GATE1, /^open$/i, () => z() < GATE1.z);
        }
        await q.step('well', () => q.useOnLoc(ITEM.bucket, q.locAt(WELL.x, WELL.z) ?? WELL), () => q.has(ITEM.murky), 20, 4);
    };
    const leaveCellar = async (label: string): Promise<void> => {
        if (!under()) return;
        if (inSanctum()) {
            await q.walk(`to gate 2 ${label}`, [{ x: GATE2.x + 1, z: GATE2.z, tol: 0 }]);
            await cross(`gate 2 ${label}`, GATE2, /^open$/i, () => x() <= GATE2.x);
        }
        if (!inNorthCellar()) {
            await q.walk(`to gate 1 ${label}`, [{ x: GATE1.x, z: GATE1.z - 1, tol: 0 }]);
            await cross(`gate 1 ${label}`, GATE1, /^open$/i, () => z() >= GATE1.z);
        }
        await upCellar(label);
    };
    const bankedIronKey = async (): Promise<void> => {
        console.log('NOTE the iron key is in the bank');
        if (q.canCast('magic:varrock_teleport') !== undefined) {
            await leaveCellar('key bank');
            await leaveTemple('key bank');
        }
        if (x() > 3290) await q.teleport('varrock teleport key', 'magic:varrock_teleport', 3212, 3424);
        await q.walk('to bank for the key', [{ x: BANK.x, z: BANK.z, tol: 1 }]);
        const o = await q.s.bot.openBank();
        if (!o.success) await q.fail(`openBank ${o.message}`);
        await q.waitTicks(1);
        const spare = q.inv().length >= 28 ? pickGoldKeyDropSlot(q.inv(), q.s.sdk.getSkill('Hitpoints')?.level ?? 99, ITEM.ess) : undefined;
        const item = q.inv().find(i => i.slot === (q.has(ITEM.goldKey) ? q.slot(ITEM.goldKey) : spare));
        if (item) await q.s.bot.depositItem(item, 1);
        const row = (q.st()?.bank?.items ?? []).find((i: any) => i.id === ITEM.ironKey);
        const w = row && await q.s.bot.withdrawItem(row, 1);
        await q.s.bot.closeBank();
        if (!q.has(ITEM.ironKey)) await q.fail(`no iron key from the bank: ${w?.message ?? 'not in the bank'}`);
    };
    // 6. Down, out, the north trapdoor, gate 1 (open at 5); the golden key on each monument until it swaps for the
    // iron key; the bucket on the well (murky water); back up to Drezel and unlock the cell door (6).
    if (stage < 6) {
        if (!q.has(ITEM.ironKey) && ironKeyInBank(q.s.bankObservation?.()?.items, false)) await bankedIronKey();
        if (!q.has(ITEM.ironKey)) {
            if (!q.has(ITEM.goldKey)) {
                await leaveCellar('monk');
                await intoTemple('monk');
                if (q.lvl() > 0) await downFromDrezel('monk');
                await kill('monk', () => (q.st()?.nearbyNpcs ?? []).filter((n: any) => /^monk of zamorak$/i.test(n.name) && n.combatLevel === 30).sort((a: any, b: any) => a.distance - b.distance)[0],
                    () => q.has(ITEM.goldKey) || (q.st()?.groundItems ?? []).some((g: any) => g.id === ITEM.goldKey), 60);
                await pickupGoldKey();
            }
            if (q.lvl() > 0 && !under()) await downFromDrezel('key');
            if (!under()) await toTrapdoor('key');
            if (inNorthCellar()) {
                await q.walk('to gate 1', [{ x: GATE1.x, z: GATE1.z, tol: 0 }]);
                await cross('gate 1', GATE1, /^open$/i, () => z() < GATE1.z);
            }
            const refused0 = q.msgCount(KEY_SWAPPED), refused = () => q.msgCount(KEY_SWAPPED) > refused0;
            for (const m of MONUMENTS) {
                if (q.has(ITEM.ironKey) || refused()) break;
                await q.guard('monuments');
                const n0 = q.msgCount(/nothing interesting|you swap/i);
                await q.useOnLoc(ITEM.goldKey, q.locAt(m.x, m.z) ?? m);
                await q.waitUntil(() => q.has(ITEM.ironKey) || refused() || q.msgCount(/nothing interesting|you swap/i) > n0, 25);
            }
            if (!q.has(ITEM.ironKey) && ironKeyInBank(undefined, refused())) await bankedIronKey();
            if (!q.has(ITEM.ironKey)) await q.fail('no iron key');
            q.milestone('iron');
        }
        if (!q.has(ITEM.murky) && !q.has(ITEM.blessed)) await fetchMurkyWater();
        if (under() && !inNorthCellar()) {
            await q.walk('to gate 1 back', [{ x: GATE1.x, z: GATE1.z - 1, tol: 0 }]);
            await cross('gate 1 back', GATE1, /^open$/i, () => z() >= GATE1.z);
        }
        await upCellar('key');
        await intoTemple('drezel 2');
        await upToDrezel('drezel 2');
        await q.walk('to cell 2', [{ x: CELL.x, z: CELL.z, tol: 1 }]);
        await q.step('iron key', () => q.useOnLoc(ITEM.ironKey, q.locAt(CELL.x, CELL.z) ?? CELL), () => !q.has(ITEM.ironKey), 12, 4);
        await q.converse([], () => !q.dialogOpen(), 8);
        q.milestone(6);
    }
    // 7. Drezel blesses the murky water; the blessed water on the coffin (7); Drezel (8).
    if (stage < 7) {
        if (!q.has(ITEM.blessed)) {
            if (!q.has(ITEM.murky)) await fetchMurkyWater();
            if (under() && !inNorthCellar()) {
                await q.walk('to gate 1 bless', [{ x: GATE1.x, z: GATE1.z - 1, tol: 0 }]);
                await cross('gate 1 bless', GATE1, /^open$/i, () => z() >= GATE1.z);
            }
            await upCellar('bless');
            await intoTemple('bless');
            await upToDrezel('bless');
            if (x() <= CELL.x) {
                await q.walk('to cell bless', [{ x: CELL.x, z: CELL.z, tol: 1 }]);
                await cross('cell door', CELL, /^open$/i, () => x() > CELL.x);
            }
            await q.talk('drezel bless', /^drezel$/i, [], () => q.has(ITEM.blessed), DREZEL, 60);
        } else {
            await intoTemple('coffin');
            await upToDrezel('coffin');
        }
        if (x() > CELL.x) await cross('cell door out', CELL, /^open$/i, () => x() <= CELL.x);
        await q.step('coffin', () => q.useOnLoc(ITEM.blessed, q.locAt(COFFIN.x, COFFIN.z) ?? COFFIN), () => !q.has(ITEM.blessed), 12, 4);
        const bucketSlot = q.slot(ITEM.bucket);
        if (bucketSlot !== undefined) {
            await q.s.direct({ type: 'dropItem', slot: bucketSlot, reason: 'SDK' });
            await q.waitTicks(1);
        }
        q.milestone(7);
    }
    if (stage < 8) {
        await intoTemple('drezel free');
        await upToDrezel('drezel free');
        if (x() <= CELL.x) {
            await q.walk('to cell free', [{ x: CELL.x, z: CELL.z, tol: 1 }]);
            await cross('cell door 2', CELL, /^open$/i, () => x() > CELL.x);
        }
        await q.talk('drezel free', /^drezel$/i, [], () => q.sawText(/meet you down by the monument/i), DREZEL, 60);
        q.milestone(8);
    }
    // 8. Down to the mausoleum: gates 1 and 2, Drezel (10); the essence (10 + n, drezel.rs2:30-56,85-113).
    const enterMausoleum = async (label: string): Promise<void> => {
        if (inSanctum()) return;
        if (q.lvl() === 2 && x() > CELL.x) await cross('cell door out 2', CELL, /^open$/i, () => x() <= CELL.x);
        if (q.lvl() > 0 && !under()) await downFromDrezel(label);
        if (!under()) await toTrapdoor(label);
        if (inNorthCellar()) {
            await q.walk(`to gate 1 ${label}`, [{ x: GATE1.x, z: GATE1.z, tol: 0 }]);
            await cross(`gate 1 ${label}`, GATE1, /^open$/i, () => z() < GATE1.z);
        }
        if (x() <= GATE2.x) {
            await q.walk(`to gate 2 ${label}`, [{ x: GATE2.x, z: GATE2.z, tol: 0 }]);
            await cross(`gate 2 ${label}`, GATE2, /^open$/i, () => x() > GATE2.x);
        }
    };
    if (stage < 10) {
        await enterMausoleum('mausoleum');
        await q.talk('drezel 10', /^drezel$/i, [], () => q.sawText(/fifty should be sufficient/i), DREZEL2, 80);
        q.milestone(10);
    }
    let need: number | undefined;
    const dialogCursorNow = (): number =>
        Math.max(-1, ...((q.st() as any)?.recentDialogs ?? []).map((e: any) => e.observationId ?? e.tick ?? 0));
    const dialogTexts = (cursor: number): string[] =>
        freshDialogTexts(q.s.sdk.getDialog() as any, (q.st() as any)?.recentDialogs, cursor);
    const giveEss = async (label: string): Promise<void> => {
        await q.step(label, () => { const d = q.npc(/^drezel$/i); return d ? q.useOnNpc(ITEM.ess, d) : q.waitTicks(1); }, () => !q.has(ITEM.ess) || questDone, 20, 4);
        await q.converse([], () => !q.dialogOpen() || questDone, 10);
        if (questDone || q.has(ITEM.ess)) return;
        need = undefined;
        const cursor = dialogCursorNow();
        await q.talk(`${label} count`, /^drezel$/i, [], () => (need = parseDrezelNeed(dialogTexts(cursor))) !== undefined || questDone, DREZEL2, 30);
        await q.converse([], () => !q.dialogOpen() || questDone, 10);
        console.log(`PRIEST_ESSENCE_NEED ${JSON.stringify({ label, need: need ?? null })}`);
    };
    if (q.has(ITEM.ess)) {
        await enterMausoleum('essence 1');
        if (!q.npc(/^drezel$/i)) await q.walk('to drezel', [{ x: DREZEL2.x, z: DREZEL2.z, tol: 3 }]);
        await giveEss('essence 1');
        q.milestone(32);
    }
    // 9. Varrock teleport, the east bank (27 essence), the walk back to Drezel; the rest completes the quest.
    for (let trip = 0; trip < 2 && !questDone; trip++) {
        if (under() && q.canCast('magic:varrock_teleport') !== undefined) {
            if (inSanctum()) {
                await q.walk('to gate 2 out', [{ x: GATE2.x + 1, z: GATE2.z, tol: 0 }]);
                await cross('gate 2 out', GATE2, /^open$/i, () => x() <= GATE2.x);
            }
            if (!inNorthCellar()) {
                await q.walk('to gate 1 out', [{ x: GATE1.x, z: GATE1.z - 1, tol: 0 }]);
                await cross('gate 1 out', GATE1, /^open$/i, () => z() >= GATE1.z);
            }
            await upCellar('bank');
        }
        await q.teleport(`varrock teleport ${trip + 2}`, 'magic:varrock_teleport', 3212, 3424);
        await q.walk('to bank', [{ x: BANK.x, z: BANK.z, tol: 1 }]);
        const o = await q.s.bot.openBank();
        if (!o.success) await q.fail(`openBank ${o.message}`);
        await q.waitTicks(1);
        const keepHpFood = (q.s.sdk.getSkill('Hitpoints')?.level ?? 99) < 40;
        await depositPack(q.s, i => i.id === ITEM.ess || (keepHpFood && i.id === 385));
        const banked = countById(q.st()?.bank?.items ?? [], ITEM.ess);
        const plan = essenceTrip(need, banked);
        console.log(`PRIEST_ESSENCE_TRIP ${JSON.stringify({ trip, need: need ?? null, banked, ...plan })}`);
        if (plan.mine > 0) {
            await q.s.bot.closeBank();
            const mined = await runEssenceGatherer(q.s, { cap: 3000, bankAt: 28, bankTarget: need ?? PRIEST_ESSENCE, allowShopUpgrade: false });
            if (!mined.ok) await q.fail(`essence mine: ${mined.failure ?? 'failed'}`);
            await q.walk('to bank after mine', [{ x: BANK.x, z: BANK.z, tol: 1 }]);
            const o2 = await q.s.bot.openBank();
            if (!o2.success) await q.fail(`openBank ${o2.message}`);
            await q.waitTicks(1);
            // Deposit any pickaxe/mining kit left in pack by runEssenceGatherer so all 28 slots fit plan.take.
            await depositPack(q.s, i => i.id === ITEM.ess || (keepHpFood && i.id === 385));
        }
        const w = await q.s.bot.withdrawItem(/^rune essence$/i, plan.take);
        if (!w.success) console.log(`WARN withdraw ${w.message}`);
        await q.s.bot.closeBank();
        if (!q.has(ITEM.ess)) await q.fail('no essence from bank');
        await enterMausoleum(`essence ${trip + 2}`);
        if (!q.npc(/^drezel$/i)) await q.walk('to drezel', [{ x: DREZEL2.x, z: DREZEL2.z, tol: 3 }]);
        await giveEss(`essence ${trip + 2}`);
        await q.waitUntil(() => questDone, 20);
        await q.converse([], () => !q.dialogOpen(), 10);
    }
    q.milestone(100);
    off();
    await q.end(questDone, 'qp=1');
} catch (e) { await q.fail(String(e)); }
}

if (import.meta.main || (globalThis as { QUEST_SESSION?: unknown }).QUEST_SESSION) await runPriestPeril();

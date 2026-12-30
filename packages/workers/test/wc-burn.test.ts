import { expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadCollision } from '../../knowledge/src/loc-reach';
import { contentRoot } from '../../knowledge/src/paths';
import { xpForLevel } from '../../planner/src/curve';
import { BURN_LINES, burnLineTiles, burnLogsNeeded, burnNow, burnStartTile, burnXpGuess, canBurn, draynorLumbridgeTeleportRunes, nextBurnTile, shouldCollectQuestAsh, shouldDeferStartBank, shouldWieldBestAxe, wcPackFullAt } from '../src/gather/wc-burn';

test('a fresh light preserves the previous ash window on that tile without extending it', async () => {
    const {passAsh, recordQuestFire} = await import('../src/gather/wc-burn');
    const lit = new Map<string, number>(), previous = new Map<string, number>();
    const own = {x:3086,z:3237,id:592,distance:3};
    recordQuestFire(lit, previous, '3086,3237', 10);
    recordQuestFire(lit, previous, '3086,3237', 224);
    expect(passAsh([own],lit,240,()=>true)).toBeUndefined();
    expect(passAsh([own],previous,240,()=>true)).toEqual(own);
    expect(passAsh([own],previous,240,()=>false)).toBeUndefined();
    expect(passAsh([own],previous,310,()=>true)).toBeUndefined();
    recordQuestFire(lit, previous, '3086,3237', 525);
    expect(previous.size).toBe(0);
});

test('a quest ash must be nearby, from a confirmed fire, in its lifetime and permitted by the loot guard', async () => {
    const {passAsh} = await import('../src/gather/wc-burn');
    const lit = new Map([['3086,3237',10]]);
    const own = {x:3086,z:3237,id:592,distance:3};
    expect(passAsh([{...own,x:3085,distance:1},own],lit,110,()=>true)).toEqual(own);
    expect(passAsh([own],lit,110,()=>false)).toBeUndefined();
    expect(passAsh([own],lit,109,()=>true)).toBeUndefined();
    expect(passAsh([own],lit,310,()=>true)).toBeUndefined();
    expect(passAsh([{...own,distance:6}],lit,180,()=>true)).toBeUndefined();
    lit.set('3085,3237', 20);
    const closer = {...own,x:3085,distance:1};
    expect(passAsh([own,closer],lit,145,()=>true)).toEqual(closer);
    lit.delete('3085,3237');
    expect(passAsh([own,closer],lit,146,()=>true)).toEqual(own);
});

test('from the Draynor booth both main burn rows are in reach for the missing quest ashes', async () => {
    const {ASH_REACH_FROM_BANK, passAsh} = await import('../src/gather/wc-burn');
    const booth = {x:3092,z:3243};
    const ashes = [{x:3090,z:3238},{x:3089,z:3236}].map(t => ({...t,id:592,distance:Math.max(Math.abs(t.x-booth.x),Math.abs(t.z-booth.z))}));
    const lit = new Map(ashes.map(a => [`${a.x},${a.z}`,10]));
    expect(passAsh([ashes[1]!],lit,200,()=>true)).toBeUndefined();
    expect(passAsh([ashes[1]!],lit,200,()=>true,ASH_REACH_FROM_BANK)).toEqual(ashes[1]!);
    expect(passAsh(ashes,lit,200,()=>true,ASH_REACH_FROM_BANK)).toEqual(ashes[0]!);
    expect(passAsh([{...ashes[1]!,distance:9}],lit,200,()=>true,ASH_REACH_FROM_BANK)).toBeUndefined();
});

test('burn line tiles follow each row in its direction', () => {
    const tiles = burnLineTiles([{ z: 10, sx: 5, ex: 3 }, { z: 9, sx: 3, ex: 5 }]);
    expect(tiles).toEqual([{ x: 5, z: 10 }, { x: 4, z: 10 }, { x: 3, z: 10 }, { x: 3, z: 9 }, { x: 4, z: 9 }, { x: 5, z: 9 }]);
});

test('the Draynor line: 26 main tiles, then 21 spare, all 13 tiles from the jail guard', () => {
    const tiles = burnLineTiles(BURN_LINES.draynor!);
    expect(tiles.length).toBe(47);
    expect(tiles.filter(t => !t.spare).length).toBe(26);
    expect(tiles[12]).toEqual({ x: 3084, z: 3238 });
    expect(tiles[13]).toEqual({ x: 3084, z: 3237 });
    expect(tiles[26]).toEqual({ x: 3096, z: 3236, spare: true });
    for (const t of tiles) expect(Math.max(Math.abs(t.x - 3109), Math.abs(t.z - 3237))).toBeGreaterThan(12);
    // Outside the Draynor bank zone, where no fire lights (bank_zones.dbrow 0_48_50_16_40 to 0_48_50_25_46).
    for (const t of tiles) expect(t.x >= 3088 && t.x <= 3097 && t.z >= 3240 && t.z <= 3246).toBe(false);
});

const COLLISION = join(contentRoot(), '..', '..', 'sdk', 'collision-data.json');
test.skipIf(!existsSync(COLLISION))('every Draynor line tile is open, and the willow ends the main rows in the west', () => {
    const c = loadCollision()!;
    const WALK_BLOCKED = 0x240100;
    for (const t of burnLineTiles(BURN_LINES.draynor!)) expect(c.at(t.x, t.z, 0) & WALK_BLOCKED).toBe(0);
    // The willow at 3082,3237 (2x2).
    expect(c.at(3083, 3238, 0) & WALK_BLOCKED).not.toBe(0);
    expect(c.at(3083, 3237, 0) & WALK_BLOCKED).not.toBe(0);
});

test('burnStartTile takes the nearest free main tile, then a spare tile, then -1', () => {
    const tiles = burnLineTiles([{ z: 0, sx: 9, ex: 5 }, { z: 3, sx: 2, ex: 1, spare: true }]);
    expect(burnStartTile(tiles, { x: 1, z: 2 }, () => false)).toBe(4); // 5,0 beats the nearer spare 1,3
    expect(burnStartTile(tiles, { x: 1, z: 2 }, t => !t.spare)).toBe(5); // 2,3 and 1,3 tie at 1: the first wins
    expect(burnStartTile(tiles, { x: 0, z: 3 }, t => !t.spare)).toBe(6);
    expect(burnStartTile(tiles, { x: 1, z: 2 }, () => true)).toBe(-1);
});

test('nextBurnTile skips blocked tiles and wraps', () => {
    const tiles = [{ x: 1, z: 0 }, { x: 2, z: 0 }, { x: 3, z: 0 }];
    expect(nextBurnTile(tiles, 1, t => t.x === 2)).toBe(2);
    expect(nextBurnTile(tiles, 2, t => t.x === 3)).toBe(0);
    expect(nextBurnTile(tiles, 0, () => true)).toBe(-1);
});

test('willow logs: 2,250 XP, Firemaking 30, and 441 take Firemaking 30 to 99', () => {
    expect(burnXpGuess(1519)).toBe(2250);
    expect(canBurn(1519, 29)).toBe(false);
    expect(canBurn(1519, 30)).toBe(true);
    expect(canBurn(1511, 99)).toBe(false); // normal logs stay for the knife
    expect(burnLogsNeeded(xpForLevel(99), xpForLevel(30), 2250)).toBe(441);
    expect(burnLogsNeeded(100, 100, 2250)).toBe(0);
});

test('burnNow burns a full pack up to the need, or the last logs once they make up the target', () => {
    expect(burnNow({ burnable: 25, need: 441, packFull: true })).toBe(25);
    expect(burnNow({ burnable: 25, need: 7, packFull: true })).toBe(7);
    expect(burnNow({ burnable: 7, need: 7, packFull: false })).toBe(7);
    expect(burnNow({ burnable: 6, need: 7, packFull: false })).toBe(0);
    expect(burnNow({ burnable: 25, need: 0, packFull: true })).toBe(0);
    expect(burnNow({ burnable: 0, need: 9, packFull: true })).toBe(0);
});

test('wcPackFullAt uses all 28 slots once knife and normal log are held, and 27 otherwise', () => {
    expect(wcPackFullAt(true)).toBe(28);
    expect(wcPackFullAt(false)).toBe(27);
});

test('shouldCollectQuestAsh defers ash pickup until the final two burn passes', () => {
    expect(shouldCollectQuestAsh({ saveAsh: true, ashTaken: 0, burnNeed: 300, packSize: 24 })).toBe(false);
    expect(shouldCollectQuestAsh({ saveAsh: true, ashTaken: 0, burnNeed: 51, packSize: 24 })).toBe(false);
    expect(shouldCollectQuestAsh({ saveAsh: true, ashTaken: 0, burnNeed: 50, packSize: 24 })).toBe(true);
    expect(shouldCollectQuestAsh({ saveAsh: true, ashTaken: 2, burnNeed: 0, packSize: 24 })).toBe(true);
    expect(shouldCollectQuestAsh({ saveAsh: true, ashTaken: 3, burnNeed: 0, packSize: 24 })).toBe(false);
    expect(shouldCollectQuestAsh({ saveAsh: false, ashTaken: 0, burnNeed: 0, packSize: 24 })).toBe(false);
});

test('shouldDeferStartBank skips the pre-Lumbridge bank visit only when observed bank proves no knife or steel+ axe', () => {
    const axeTiers = ['bronze', 'iron', 'steel', 'black', 'mithril', 'adamant', 'rune'] as const;
    const base = {
        observedBank: [{ name: 'Bronze axe', count: 1 }, { name: 'Tinderbox', count: 1 }],
        hasKnife: false,
        bestAxeTier: -1,
        steelTier: 2,
        coins: 20_011,
        targetNeedAxe: true,
        offGroundOrFarFromBank: true,
        axeTiers,
    };
    expect(shouldDeferStartBank(base)).toBe(true);
    expect(shouldDeferStartBank({ ...base, observedBank: null })).toBe(false);
    expect(shouldDeferStartBank({ ...base, observedBank: [] })).toBe(false);
    expect(shouldDeferStartBank({ ...base, observedBank: [...base.observedBank, { name: 'Knife', count: 1 }] })).toBe(false);
    expect(shouldDeferStartBank({ ...base, observedBank: [...base.observedBank, { name: 'Mithril axe', count: 1 }] })).toBe(false);
    expect(shouldDeferStartBank({ ...base, observedBank: [...base.observedBank, { name: 'Rune axe', count: 1 }] })).toBe(false);
    expect(shouldDeferStartBank({ ...base, coins: 199 })).toBe(false);
    expect(shouldDeferStartBank({ ...base, offGroundOrFarFromBank: false })).toBe(false);
});

test('shouldWieldBestAxe swaps over an existing weapon when carrying full log packs and Attack allows', () => {
    expect(shouldWieldBestAxe({ hasWeapon: true, carryLogs: true, attackLevel: 50, axeAttackReq: 5 })).toBe(true);
    expect(shouldWieldBestAxe({ hasWeapon: true, carryLogs: false, attackLevel: 50, axeAttackReq: 5 })).toBe(false);
    expect(shouldWieldBestAxe({ hasWeapon: false, carryLogs: false, attackLevel: 5, axeAttackReq: 5 })).toBe(true);
    expect(shouldWieldBestAxe({ hasWeapon: false, carryLogs: true, attackLevel: 4, axeAttackReq: 5 })).toBe(false);
});

test('draynorLumbridgeTeleportRunes plans exact Lumbridge Teleport runes while respecting reserves, staves, held runes, and cargo', () => {
    const bank = { 563: 45, 556: 54, 557: 4 };
    const base = { siteName: 'draynor', distToSiteBank: 142, magicLevel: 55, bank };
    expect(draynorLumbridgeTeleportRunes(base)).toEqual([
        { id: 563, amount: 1 },
        { id: 556, amount: 3 },
        { id: 557, amount: 1 },
    ]);
    // Non-Draynor, near bank, or Magic < 31: skip teleport.
    expect(draynorLumbridgeTeleportRunes({ ...base, siteName: 'lumbridge' })).toBeNull();
    expect(draynorLumbridgeTeleportRunes({ ...base, distToSiteBank: 100 })).toBeNull();
    expect(draynorLumbridgeTeleportRunes({ ...base, magicLevel: 30 })).toBeNull();
    // Respects WALK_RESERVE_COUNTS on each rune.
    expect(draynorLumbridgeTeleportRunes({ ...base, reserve: { lawrune: 45 } })).toBeNull();
    expect(draynorLumbridgeTeleportRunes({ ...base, reserve: { airrune: 52 } })).toBeNull();
    expect(draynorLumbridgeTeleportRunes({ ...base, reserve: { earthrune: 4 } })).toBeNull();
    expect(draynorLumbridgeTeleportRunes({ ...base, reserve: { lawrune: 44, airrune: 51, earthrune: 3 } })).toEqual([
        { id: 563, amount: 1 },
        { id: 556, amount: 3 },
        { id: 557, amount: 1 },
    ]);
    // Worn Staff of air (1381) skips air runes; partially held runes withdraw only the deficit; full pack returns [].
    expect(draynorLumbridgeTeleportRunes({ ...base, wornIds: [1381] })).toEqual([
        { id: 563, amount: 1 },
        { id: 557, amount: 1 },
    ]);
    expect(draynorLumbridgeTeleportRunes({ ...base, inv: { 556: 2 } })).toEqual([
        { id: 563, amount: 1 },
        { id: 556, amount: 1 },
        { id: 557, amount: 1 },
    ]);
    expect(draynorLumbridgeTeleportRunes({ ...base, inv: { 563: 1, 556: 3, 557: 1 } })).toEqual([]);
    // Blocks teleport when carrying Monkey Madness monkey (4033) or Ana in barrel (1842).
    expect(draynorLumbridgeTeleportRunes({ ...base, inv: { 4033: 1 } })).toBeNull();
    expect(draynorLumbridgeTeleportRunes({ ...base, inv: { 1842: 1 } })).toBeNull();
});

// A live wc-3t-draynor stage restarted at Woodcutting 98 with 83 willows in the bank and banked 145 more.
test('each bank visit of the woodcutter counts the willows already banked before it banks more', () => {
    const src = readFileSync(join(import.meta.dir, '../../../scripts/generated/woodcutting.ts'), 'utf8').replace(/\r\n/g, '\n');
    const read = src.slice(src.indexOf('const readBankedLogs = () => {'));
    expect(read.slice(0, read.indexOf('\n    };'))).toMatch(/if \(BANK_LOGS <= 0 \|\| bankLogsRead\) return;[\s\S]*logsBanked = countById\(.*bank\?\.items.*, WILLOW_LOGS\);/);
    // The start visit, the late start visit after the axe shop, and a log trip (before its own deposit is added).
    expect(src.match(/\n +readBankedLogs\(\);\n/g)?.length).toBe(3);
    expect(src.lastIndexOf('readBankedLogs();')).toBeLessThan(src.indexOf('logsBanked += deposited'));
});

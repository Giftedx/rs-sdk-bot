import { expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { liveStagesOf } from '../scripts/measure/live-goods';
import { linesOf } from './live-crowd';
import { MEMORY_LIMIT, ownWaits, recordsOf, sessionOf, stageQuests, stageStarts, stageTries } from './live-stages';

const xp = (n: number, level = 10) => Array.from({ length: 21 }, () => ({ level, baseLevel: 10, experience: n }));
const coins = (count: number) => [{ slot: 0, id: 995, name: 'Coins', count }];
const state = (d: object) => JSON.stringify({ k: 's', t: 1, d });

test('a stage starts with the last items, bank and XP that the records show before it, and only its first try counts', () => {
    const starts = stageStarts([
        ['{"k":"meta","v":1,"row":"first"}', state({ skills: xp(5), inventory: coins(3), equipment: [] }), state({ bank: { items: coins(70) } }), state({ inventory: coins(9) })],
        ['{"k":"meta","v":1,"row":"plan-02-second"}', state({ tick: 1 }), state({ skills: xp(8), inventory: coins(1) })],
        ['{"k":"meta","v":1,"row":"plan-03-drained"}', state({ skills: xp(8, 3) })],
        ['{"k":"m","row":"first"}', state({ inventory: coins(2) })],
    ]);
    expect([...starts.keys()]).toEqual(['second', 'drained']);
    expect(starts.get('second')).toMatchObject({ pack: [[0, 995, 9]], bank: [[0, 995, 70]], worn: [] });
    expect(starts.get('second')!.skills[0]).toEqual([10, 5]);
    // Prayer points and Hitpoints that the stage before spent are not back at the start of the next one.
    expect(starts.get('drained')!.skills[5]).toEqual([3, 8]);
});

test('a stage starts with the quests of the stage that ended before it', () => {
    const end = (stage: string, at: string, quests: string[]) => `x\nSTAGE_RECEIPT ${JSON.stringify({ stage, finishedAt: at, state: { quests } })}\n`;
    const quests = stageQuests([end('plan-02-second', '2026-01-02', ['A', 'B']), end('plan-01-first', '2026-01-01', ['A']), end('plan-03-third', '2026-01-03', [])]);
    expect([...quests]).toEqual([['second', ['A']], ['third', ['A', 'B']]]);
});

test('the file holds the stages of a live run', () => {
    expect(Object.keys(liveStagesOf('WeeHaggis')).length).toBeGreaterThan(60);
    expect(liveStagesOf('WeeHaggis')['wc-36-unlock']!.goods.quests).toContain('Waterfall Quest');
    expect(() => liveStagesOf('Nobody')).toThrow('no recorded stages');
});

const row = (stage: string) => `{"k":"meta","startedAt":1000,"row":"plan-59-${stage}"}`;
const tick = (t: number, d: object) => JSON.stringify({ k: 's', t, d });
const place = (x: number, z: number) => ({ name: 'Us', combatLevel: 100, worldX: x, worldZ: z, level: 0 });
const killer = (x: number, z: number) => ({ kind: 'player', index: 7, name: 'someone', combatLevel: 90, x: 1, z: 1, worldX: x, worldZ: z });
const hit = (t: number, damage: number) => ({ combatEvents: [{ tick: t, type: 'damage_taken', damage, targetType: 'player' }] });
const otherHit = (t: number, damage: number) => ({ combatEvents: [{ tick: t, type: 'damage_taken', damage, targetType: 'npc' }] });
const frozen = (t: number) => ({ text: 'A magical force stops you from moving.', tick: t });

test('a live death by a player becomes an attack with its steps, hits and holds', () => {
    const quiet = Array.from({ length: 20 }, (_, i) => tick(i + 1, i ? {} : { player: place(3226, 3745), nearbyPlayers: [] }));
    const s = sessionOf([row('pray-finish'), ...quiet,
        tick(21, { nearbyPlayers: [killer(3235, 3745)] }), tick(24, { nearbyPlayers: [killer(3229, 3745)], gameMessages: [frozen(24)] }),
        tick(25, hit(25, 24)), tick(26, { ...otherHit(26, 9),  gameMessages: [frozen(24), frozen(26)] }), tick(29, { combatEvents: [...hit(25, 24).combatEvents, ...hit(29, 3).combatEvents, ...hit(29, 35).combatEvents, ...hit(29, 35).combatEvents] }),
        tick(36, { player: place(3221, 3217), gameMessages: [frozen(24), frozen(26), { text: 'Oh dear you are dead!', tick: 36 }] }), '{"k":"end","t":36,"reason":"logged-out"}']);
    expect(s).toMatchObject({ startedAt: 1000, ledger: 36, dropped: false });
    expect(s.stages[0]!.attacks).toEqual([{ at: 8, x: 3226, z: 3745, l: 0, n: 20, p: [[90, 12, 9, 0, 15, 3, 0]], hits: [[16, 24], [20, 3], [20, 35], [20, 35]], holds: [[15, 3]] }]);
});

test('a stop is a session that a new stage entry follows, not a wait of the bot itself', () => {
    const logs = { 'arrows-own': 'PLAN_ROW_START {}\nLEDGER ticks=254 xp=1\nPLAN_ROW_START {}\nLEDGER ticks=50 xp=1\nPLAN_ROW_WAIT_OFFLINE {}\nPLAN_ROW_START {}\n' };
    expect([...ownWaits(logs)]).toEqual(['arrows-own 50']);
    const at = (startedAt: number, ledger: number, ticks: number, stage = 'arrows-own', dropped = false) => ({ startedAt, ledger, ticks: ledger - 1, dropped, stages: [{ stage, ticks, attacks: [] }] });
    const tries = stageTries([at(0, 254, 76), at(200_000, 50, 49), at(300_000, 62, 61), at(400_000, 400, 399, 'slayer-99', true), at(600_000, 90, 89, 'slayer-99')], ownWaits(logs));
    expect(Object.fromEntries(tries)).toEqual({
        'arrows-own': { stops: [{ at: 76, how: 'stop', gap: 247 }], attacks: [] },
        'slayer-99': { stops: [{ at: 399, how: 'drop', gap: 101 }], attacks: [] },
    });
});

test('an attack keeps the weapon of each hit and says if our prayer covered it', () => {
    const WHIP = 4151, STAFF = 2415, prayers = (on: number) => ({ prayers: { activePrayers: Array.from({ length: 18 }, (_, i) => i === on), prayerPoints: 50 } });
    const armed = (weaponId: number) => ({ nearbyPlayers: [{ ...killer(3227, 3745), weaponId }] });
    const s = sessionOf([row('pray-finish'), tick(1, { player: place(3226, 3745), nearbyPlayers: [], ...prayers(14) }), ...Array.from({ length: 18 }, (_, i) => tick(i + 2, {})),
        tick(20, armed(WHIP)), tick(22, hit(22, 12)), tick(24, armed(STAFF)), tick(25, { gameMessages: [frozen(25)] }), tick(26, prayers(12)),
        tick(27, { ...armed(WHIP), ...hit(27, 35) }), tick(34, { gameMessages: [{ text: 'Oh dear you are dead!', tick: 34 }] })]);
    expect(s.stages[0]!.attacks[0]).toMatchObject({ hits: [[15, 12, 0, 1], [20, 35, 0, 0]], holds: [[18, 1, 0]], w: [[13, WHIP, 17, STAFF, 20, WHIP]] });
});

test('a record is read one gzip member at a time, also with a line across two members and a torn end', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'live-stages-')), 'x.ticks.ndjson.gz');
    const pack = (text: string) => gzipSync(text, { level: 1 }), whole = Buffer.concat([pack('{"k":"meta"}\n{"k":"s","t":1,'), pack('"d":{}}\n'), pack('{"k":"end","t":2}')]);
    writeFileSync(file, whole);
    expect([...linesOf(file)]).toEqual(['{"k":"meta"}', '{"k":"s","t":1,"d":{}}', '{"k":"end","t":2}']);
    writeFileSync(file, whole.subarray(0, whole.length - 9));
    expect([...linesOf(file)].slice(0, 2)).toEqual(['{"k":"meta"}', '{"k":"s","t":1,"d":{}}']);
    // A reader that stops after the first member never unpacks the rest.
    writeFileSync(file, Buffer.concat([pack('first\n'), Buffer.from('1f8b080000000000ffff', 'hex')]));
    expect(linesOf(file).next().value).toBe('first');
});

test('the records open one after the other, and memory over the limit ends the tool', () => {
    const opened: string[] = [], read = (file: string) => { opened.push(file); return [`${file} 1`, `${file} 2`]; };
    const records = recordsOf(['a', 'b'], read, () => 0);
    expect([...records.next().value as Iterable<string>]).toEqual(['a 1', 'a 2']);
    expect(opened).toEqual(['a']);
    expect([...records.next().value as Iterable<string>]).toEqual(['b 1', 'b 2']);
    expect(() => [...recordsOf(['a'], read, () => MEMORY_LIMIT + 1)].map(r => [...r])).toThrow('over 1.5 GB of memory in a');
});

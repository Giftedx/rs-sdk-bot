import { expect, test } from 'bun:test';
import { parseActions, parsePrayerGuards, readWorkerLog, summarizePrayerGuards, timeline } from './route-ledger';

test('a worker log gives its ledger, idle stretches, milestones of both formats and its last RESULT', () => {
  const log = [
    'MILESTONE shear t=255 gathered=24 held=24',
    'MILESTONE 1 11',
    'LEDGER ticks=59 xp=1 inventory=19 move=2 anim=0 dialog=13 stun=0 idle=24 idlePct=40.7 xpGain=3750 longestIdle=3@t58(3188,3273),1@t2(3190,3272) idleBy=after:interactNpc:18,window:3 standStill=24',
    'PRAYER_GUARD {"flicks":12,"early":1,"holds":0,"holdsBy":{},"takenFrom":{},"protects":4,"repairs":0,"resends":2,"spent":0,"manual":false,"yielded":false,"points":[43,43],"taken":0}',
    'RESULT ok sheep Fred turn-in',
  ].join('\n');
  const v = readWorkerLog(log);
  expect(v.milestones).toEqual([{ label: 'shear', tick: 255 }, { label: '1', tick: 11 }]);
  expect(v.longestIdle).toEqual(['3@t58(3188,3273)', '1@t2(3190,3272)']);
  expect(v.ledger?.idle).toBe(24);
  expect(v.ledger?.idleBy).toEqual({ interactNpc: 18, window: 3 });
  expect(v.prayer).toEqual({
    flicks: 12,
    holds: 0,
    holdsBy: {},
    points: [43, 43],
    taken: 0,
    takenFrom: {},
    protectableTaken: 0,
    spent: 0,
    manual: false,
    yielded: false,
    flags: [],
    ok: true,
  });
  expect(v.result).toBe('RESULT ok sheep Fred turn-in');
});

test('PRAYER_GUARD audit exempts Elvarg/14, unknown/*, and explicit protectableTaken=0 while flagging spent > 0 and protectable damage', () => {
  const exemptLog = [
    'PRAYER_GUARD {"flicks":30,"holds":2,"holdsBy":{"window":2},"takenFrom":{"Elvarg/14":18,"unknown/none":4},"spent":0,"manual":false,"yielded":false,"points":[43,43],"taken":22} bot=haggis',
  ].join('\n');
  const okAudit = readWorkerLog(exemptLog).prayer!;
  expect(okAudit.ok).toBe(true);
  expect(okAudit.protectableTaken).toBe(0);
  expect(okAudit.flags).toEqual([]);

  const lowPrayerLog = [
    'PRAYER_GUARD {"flicks":0,"holds":0,"holdsBy":{},"takenFrom":{"Bear/none":3},"spent":0,"manual":false,"yielded":false,"points":[1,47],"taken":3,"protectableTaken":0} bot=haggis',
  ].join('\n');
  expect(readWorkerLog(lowPrayerLog).prayer!.ok).toBe(true);

  const badEntries = parsePrayerGuards([
    'PRAYER_GUARD {"flicks":5,"holds":3,"holdsBy":{"window":3},"takenFrom":{"Khazard warlord/none":11,"Elvarg/14":8},"spent":2,"manual":false,"yielded":false,"points":[43,41],"taken":19}',
  ].join('\n'));
  const badAudit = summarizePrayerGuards(badEntries)!;
  expect(badAudit.ok).toBe(false);
  expect(badAudit.spent).toBe(2);
  expect(badAudit.protectableTaken).toBe(11);
  expect(badAudit.flags).toEqual(['spent=2', 'protectableTaken=11']);

  const nested = parsePrayerGuards([
    '  | PRAYER_GUARD {"flicks":12,"holds":0,"holdsBy":{},"takenFrom":{},"spent":0,"manual":false,"yielded":false,"points":[45,45],"taken":0,"protectableTaken":0}',
    '    | PRAYER_GUARD {"flicks":3,"holds":1,"holdsBy":{"window":1},"takenFrom":{"Bear/none":2},"spent":0,"manual":false,"yielded":false,"points":[45,45],"taken":2,"protectableTaken":2} bot=abc',
  ].join('\n'));
  expect(nested).toHaveLength(2);
  const nestedAudit = summarizePrayerGuards(nested)!;
  expect(nestedAudit.flicks).toBe(15);
  expect(nestedAudit.protectableTaken).toBe(2);
  expect(nestedAudit.ok).toBe(false);
});

test('the input timeline keeps every non-walk input and refusals, drops close walk clicks and lists long gaps', () => {
  const text = [
    't=344 bot in OpLocU ok=true delayed=false modal=0 protect=false target=Loc at=3208,3214',
    't=345 bot act target=Loc op=59 access=true at=3208,3214',
    't=346 bot in OpLocU ok=false delayed=true modal=0 protect=false target=- at=3209,3213',
    't=347 bot in MoveClick ok=true delayed=false modal=0 protect=false target=- at=3210,3213',
    't=360 bot in MoveClick ok=true delayed=false modal=0 protect=false target=- at=3220,3213',
  ].join('\n');
  const a = parseActions(text);
  expect(a.map(x => [x.tick, x.kind, x.ok])).toEqual([[344, 'OpLocU', true], [345, 'act', true], [346, 'OpLocU', false], [347, 'MoveClick', true], [360, 'MoveClick', true]]);
  const t = timeline(a, 8);
  expect(t.refused).toBe(1);
  expect(t.inputs).toEqual(['t=344 OpLocU at=3208,3214', 't=346 OpLocU REFUSED at=3209,3213', 't=360 MoveClick at=3220,3213']);
  expect(t.waits).toEqual([{ from: 347, to: 360 }]);
});

import { describe, expect, test } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { deathsIn, agentWords, driveFact, idleNow, ownerHold, unsavedLogins } from '../src/need-facts';

const at = (iso: string) => Date.parse(iso);
const OK = 'FLEET_AGENT sync RESULT ok fleet-sync side=local accounts=92 claims=0 lease=ours committed=true pushed=true adoption=none at 2026-12-25T01:08:47.342Z';
const FAIL = 'FLEET_AGENT sync RESULT fail fleet-sync Error: pull: fetch:  at 2026-12-25T01:20:20.446Z';

describe('agentWords', () => {
    test('the last good save, and why the last one failed', () => {
        expect(agentWords([OK, FAIL, ''].join('\n')).saves).toEqual({ goodAt: at('2026-12-25T01:08:47.342Z'), error: 'pull: fetch' });
        expect(agentWords([FAIL, OK, ''].join('\r\n')).saves).toEqual({ goodAt: at('2026-12-25T01:08:47.342Z'), error: null });
        expect(agentWords('FLEET_AGENT sync RESULT fail fleet-sync exit null at 2026-12-25T00:30:27.930Z\n').saves.error).toBe('exit null');
    });

    test('with no good save in the tail, the first line tells how old it is at least', () => {
        const later = FAIL.replace('01:20', '01:50');
        expect(agentWords([FAIL, later].join('\n')).saves).toEqual({ goodAt: at('2026-12-25T01:20:20.446Z'), error: 'pull: fetch' });
        expect(agentWords('no line of the agent\n')).toEqual({ saves: { goodAt: null, error: null }, update: null });
    });

    test('the last word on the live updates, not on the saves', () => {
        const wait = 'FLEET_AGENT RESULT ok live-update wait: the live run of HaggisNew loads packages/core/src/bot.ts (behind 2) at 2026-12-25T01:31:02.277Z';
        const moved = 'FLEET_AGENT RESULT ok live-update moved 0ce5a98610..16ee6b942a files=98 adopted=0 reload=swarm at 2026-12-25T01:19:43.722Z';
        expect(agentWords([moved, wait, FAIL].join('\n')).update).toEqual({ text: 'wait: the live run of HaggisNew loads packages/core/src/bot.ts (behind 2)', at: at('2026-12-25T01:31:02.277Z') });
    });
});

describe('idleNow', () => {
    const now = 1_000_000_000_000, status = { at: now - 1_000, tick: 500, tickStats: { currentStandStill: 12, currentDialogTicks: 60, currentWindowTicks: 3 } };
    test('the longest wait of the moment', () => {
        expect(idleNow(status, now)).toEqual({ how: 'dialogue', ticks: 60 });
        expect(idleNow({ ...status, tickStats: {} }, now)).toEqual({ how: 'still', ticks: 0 });
    });

    test('says nothing for an old status and for a wait on purpose', () => {
        expect(idleNow({ ...status, at: now - 61_000 }, now)).toBeNull();
        expect(idleNow(null, now)).toBeNull();
        expect(idleNow({ ...status, plannedWait: { reason: 'coffin respawn', from: 440, until: 600 } }, now)).toBeNull();
    });
});

test('driveFact names the drive of a folder and its free space', () => {
    const drive = driveFact(import.meta.dir)!;
    expect(drive.name).toMatch(/^([A-Z]:|\/)$/i);
    expect(drive.freeGB).toBeGreaterThan(0);
    expect(driveFact(`${import.meta.dir}/no-such-folder`)).toBeNull();
});

test('driveFact follows a link to its drive, and a folder that is not there hides no other one', () => {
    const scratch = mkdtempSync(join(tmpdir(), 'drive-fact-')), cache = join(scratch, 'cache'), here = driveFact(import.meta.dir)!.name;
    try {
        // On the Windows runner of CI the checkout and the temp folder are on two drives.
        symlinkSync(import.meta.dir, cache, 'junction');
        expect(driveFact(cache)!.name).toBe(here);
        expect(driveFact(join(scratch, 'none'), cache)!.name).toBe(here);
        const [own, linked] = [driveFact(scratch)!, driveFact(cache)!];
        expect(driveFact(scratch, cache)!.name).toBe(own.freeGB < linked.freeGB ? own.name : linked.name);
    } finally { rmSync(scratch, { recursive: true, force: true }); }
});

test('ownerHold tells a pause from a stop of a controller and from a fault', () => {
    expect(ownerHold('stop file .practice/live/stop-HaggisNew: "owner hold: wait"')).toBe(true);
    expect(ownerHold('stop file .practice/ironman-live-run/stop-HaggisNew.held: "claude: wait for the herb order"')).toBe(true);
    expect(ownerHold('stop file .practice/live/stop-HaggisNew')).toBe(true);   // a file with no text
    expect(ownerHold('stop file .practice/live/stop-HaggisNew: "fleet-health auto-paused: 3 fails"')).toBe(false);
    expect(ownerHold('the account belongs to another side')).toBe(false);
    expect(ownerHold(null)).toBe(false);
});

test('the accounts that play live here with no entry in the vault, with the newest play first', () => {
    const base = mkdtempSync(join(tmpdir(), 'unsaved-'));
    try {
        const put = (path: string, minutesAgo = 0, text = '{}') => {
            const file = join(base, path), time = new Date(Date.now() - minutesAgo * 60_000);
            mkdirSync(dirname(file), { recursive: true });
            writeFileSync(file, text);
            utimesSync(file, time, time);
        };
        const login = (...names: string[]) => names.forEach(name => put(`vendor/rs-sdk/bots/${name}/bot.env`));
        login('Sealed', 'OldRun', 'BestRun', 'Staged', 'Listed', 'Haggis', 'PracticeBot');
        put('.practice/live/status/OldRun.json', 90);
        put('.practice/live/status/BestRun.json', 5);
        put('.practice/live/status/Sealed.json', 1);
        put('.practice/live/status/Haggis.json', 1);
        put('.practice/live/status/OtherPc.json', 1);
        put('swarm.json', 0, JSON.stringify({ jobs: [{ account: 'BestRun' }, { account: 'Staged' }, { script: 'x' }] }));
        // With no vault folder nothing is known.
        expect(unsavedLogins(base)).toBeNull();
        put('.practice/fleet-data/fleet/vault/sealed.json');
        // The main account is never sealed, OtherPc has no login here, and no live work names PracticeBot.
        expect(unsavedLogins(base)).toEqual(['BestRun', 'OldRun', 'Staged']);
        expect(unsavedLogins(base, ['Listed', 'sealed', 'BESTRUN'])).toEqual(['BestRun', 'OldRun', 'Staged', 'Listed']);
        put('swarm.json', 0, '{');
        expect(unsavedLogins(base)).toEqual(['BestRun', 'OldRun']);
    } finally { rmSync(base, { recursive: true, force: true }); }
});

test('a death is found between other lines, with the time of the next clock', () => {
    const log = 'HP_FLOOR eat hp=15/89\nDEATH at=3067,3790,0 wild=34 hp=35/89 by=player:Hunter taken=111 hits=4 script=x.ts bot=a\nLOGOUT logged-out\nLEDGER ticks=337 at=1798738734195 bot=a\nRESULT fail\n';
    expect(deathsIn('A', log, 5)).toEqual([{ account: 'A', at: 1798738734195, text: 'DEATH at=3067,3790,0 wild=34 hp=35/89 by=player:Hunter taken=111 hits=4' }]);
    expect(deathsIn('A', '  | RESULT ok died=false\n', 5)).toEqual([]);
});

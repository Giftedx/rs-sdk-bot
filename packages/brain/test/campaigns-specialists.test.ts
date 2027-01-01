import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { RECYCLED_SPECIALISTS, RESERVED_ACCOUNTS, SPECIALIST_BOARDS, isActiveSpecialist } from '../../core/src/specialist-boards';
import {
    ALL_SPECIALIST_CAMPAIGN_SPECS,
    RETIRED_SPECIALIST_CAMPAIGN_SPECS,
    SPECIALIST_CAMPAIGN_BY_ACCOUNT,
    SPECIALIST_CAMPAIGN_SPECS,
    campaignShortfalls,
    getSpecialistCampaignSpec,
    isCampaignLaunchReady,
    isHiscoreMarginFresh,
    isReservedSpecialistAccount,
    loadCampaignManifests,
    type AccountState,
    type WorldSnapshot,
} from '../src/index';

const REPO_ROOT = resolve(import.meta.dir, '..', '..', '..');
const NOW = 1_800_000_000_000;
let tempRoot = '';

function writeJson(filePath: string, data: unknown): void {
    mkdirSync(resolve(filePath, '..'), { recursive: true });
    writeFileSync(filePath, JSON.stringify(data, null, 2), 'utf8');
}

function makeAccount(name: string, items: Readonly<Record<number, number>> = {}): AccountState {
    return {
        name,
        side: 'local',
        role: 'helper',
        protectedClock: false,
        lifecycle: 'idle',
        skills: { Attack: { level: 50, xp: 101_333 } },
        quests: {},
        pos: { x: 3185, z: 3436, level: 0 },
        inventory: {},
        equipment: {},
        bank: { items, observedAt: NOW - 1000, trusted: true },
    };
}

function makeWorld(
    accounts: Readonly<Record<string, AccountState>>,
    reserves: WorldSnapshot['reserves'] = {},
): WorldSnapshot {
    return {
        schemaVersion: 1,
        at: NOW,
        side: 'local',
        server: 'rs-sdk-demo.fly.dev',
        accounts,
        reserves,
    };
}

beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'brain-specialists-'));
});

afterEach(() => {
    if (tempRoot) {
        rmSync(tempRoot, { recursive: true, force: true });
        tempRoot = '';
    }
});

describe('Declarative specialist Campaign specs & manifest loading', () => {
    test('covers every reserved account in SPECIALIST_BOARDS and all 4 retired launch accounts with protectedClock=true', () => {
        const boardKeys = Object.keys(SPECIALIST_BOARDS).sort();
        const specKeys = SPECIALIST_CAMPAIGN_SPECS.map((s) => s.account).sort();
        expect(specKeys).toEqual(boardKeys);
        expect(SPECIALIST_CAMPAIGN_SPECS).toHaveLength(54);
        expect(RETIRED_SPECIALIST_CAMPAIGN_SPECS).toHaveLength(4);
        expect(ALL_SPECIALIST_CAMPAIGN_SPECS).toHaveLength(58);

        for (const name of RESERVED_ACCOUNTS) {
            expect(isReservedSpecialistAccount(name)).toBe(true);
            if (name !== 'haggis') {
                expect(getSpecialistCampaignSpec(name)).toBeDefined();
            }
        }
        // A recycled specialist (it has logged in) and a retired clock are normal fleet accounts, not reserved.
        for (const name of [...RECYCLED_SPECIALISTS, 'justthetip', 'dipyourwick', 'nockandload', 'halfinch']) {
            expect(isReservedSpecialistAccount(name)).toBe(false);
        }
        expect(isReservedSpecialistAccount('rocksolid')).toBe(true);

        for (const spec of ALL_SPECIALIST_CAMPAIGN_SPECS) {
            expect(spec.protectedClock).toBe(true);
            expect(existsSync(join(REPO_ROOT, spec.script))).toBe(true);
            expect(spec.requiredSupplies.length).toBeGreaterThan(0);

            const seenIds = new Set<number>();
            for (const req of spec.requiredSupplies) {
                expect(Number.isSafeInteger(req.itemId)).toBe(true);
                expect(req.itemId).toBeGreaterThan(0);
                expect(Number.isSafeInteger(req.count)).toBe(true);
                expect(req.count).toBeGreaterThan(0);
                expect(seenIds.has(req.itemId)).toBe(false);
                seenIds.add(req.itemId);
            }
        }
    });

    test('matches exact authoritative supply bills & staging holders for current PvP and fast-skill routes', () => {
        const hiltsdeep = SPECIALIST_CAMPAIGN_BY_ACCOUNT.get('hiltsdeep')!;
        expect(hiltsdeep.planTicks).toBe(3736);
        expect(hiltsdeep.defaultStagingHolder).toBe('Quickhandjob');
        expect(hiltsdeep.requiredSupplies.find((s) => s.itemId === 1319)?.count).toBe(1);
        expect(hiltsdeep.requiredSupplies.find((s) => s.itemId === 536)?.count).toBe(11);
        expect(hiltsdeep.requiredSupplies.find((s) => s.itemId === 556)?.count).toBe(6);

        const rocksolid = SPECIALIST_CAMPAIGN_BY_ACCOUNT.get('rocksolid')!;
        expect(rocksolid.planTicks).toBe(15926);
        expect(rocksolid.requiredSupplies.find((s) => s.itemId === 1319)?.count).toBe(1);

        const bigswinger = SPECIALIST_CAMPAIGN_BY_ACCOUNT.get('bigswinger')!;
        expect(bigswinger.planTicks).toBe(11186);
        expect(bigswinger.requiredSupplies.find((s) => s.itemId === 1319)?.count).toBe(1);

        const shaftshooter = SPECIALIST_CAMPAIGN_BY_ACCOUNT.get('shaftshooter')!;
        expect(shaftshooter.planTicks).toBe(3291);
        expect(shaftshooter.defaultStagingHolder).toBe('Shaftsinker');
        expect(shaftshooter.requiredSupplies.find((s) => s.itemId === 2)).toBeUndefined();
        expect(shaftshooter.requiredSupplies.find((s) => s.itemId === 857)?.count).toBe(1);
        expect(shaftshooter.requiredSupplies.find((s) => s.itemId === 892)?.count).toBe(1500);
        expect(shaftshooter.requiredSupplies.find((s) => s.itemId === 1712)?.count).toBe(1);

        const fullblooded = SPECIALIST_CAMPAIGN_BY_ACCOUNT.get('fullblooded')!;
        expect(fullblooded.planTicks).toBe(15099);
        expect(fullblooded.defaultStagingHolder).toBe('Woodenstaff');
        expect(fullblooded.requiredSupplies.find((s) => s.itemId === 2435)).toBeUndefined();
        expect(fullblooded.requiredSupplies.find((s) => s.itemId === 556)?.count).toBe(6);
        expect(fullblooded.requiredSupplies.find((s) => s.itemId === 1319)?.count).toBe(1);

        for (const account of ['grindmyherb', 'haggisherb']) {
            const herb = SPECIALIST_CAMPAIGN_BY_ACCOUNT.get(account)!;
            expect(herb.planTicks).toBe(367);
            expect(herb.requiredSupplies.find((s) => s.itemId === 109)?.count).toBe(210);
        }

        const tipmyshaft = SPECIALIST_CAMPAIGN_BY_ACCOUNT.get('tipmyshaft')!;
        expect(tipmyshaft.planTicks).toBe(54);
        expect(tipmyshaft.requiredSupplies.find((s) => s.itemId === 53)?.count).toBe(3600);

        for (const account of ['polevaulter', 'haggisagile', 'haggisrunner']) {
            const agility = SPECIALIST_CAMPAIGN_BY_ACCOUNT.get(account)!;
            expect(agility.planTicks).toBe(5034);
            // Nobody sells an Agility potion(4), so the third trade holds sharks and prayer in its place.
            expect([3032, 385, 1897, 2434].map((id) => agility.requiredSupplies.find((s) => s.itemId === id)?.count)).toEqual([undefined, 8, 5, 3]);
        }

        const lochnessrod = SPECIALIST_CAMPAIGN_BY_ACCOUNT.get('lochnessrod')!;
        expect(lochnessrod.planTicks).toBe(2778);
        expect(lochnessrod.defaultEnv).toEqual({ CAP: '3600' });
        expect(lochnessrod.defaultStagingHolder).toBe('Moneyshot');
        expect(lochnessrod.requiredSupplies.find((s) => s.itemId === 314)?.count).toBe(1200);
        expect(lochnessrod.requiredSupplies.find((s) => s.itemId === 1941)?.count).toBe(1);
        expect(lochnessrod.requiredSupplies.find((s) => s.itemId === 303)).toBeUndefined();

        const mineshafted = SPECIALIST_CAMPAIGN_BY_ACCOUNT.get('mineshafted')!;
        expect(mineshafted.planTicks).toBe(3800);
        expect(mineshafted.defaultEnv).toEqual({ CAP: '4200', LIVE: '1' });
        expect(mineshafted.defaultStagingHolder).toBe('Moneyshot');
        expect(mineshafted.requiredSupplies.find((s) => s.itemId === 1275)?.count).toBe(1);

        const cutmyjewels = SPECIALIST_CAMPAIGN_BY_ACCOUNT.get('cutmyjewels')!;
        expect(cutmyjewels.planTicks).toBe(119);
        expect(cutmyjewels.defaultEnv).toEqual({ CAP: '2500', CRAFTING_MODE: 'edge' });
        expect(cutmyjewels.requiredSupplies.find((s) => s.itemId === 1712)?.count).toBe(1);

        const stickyfinger = SPECIALIST_CAMPAIGN_BY_ACCOUNT.get('stickyfinger')!;
        expect(stickyfinger.planTicks).toBe(2142);
        expect(stickyfinger.defaultEnv).toEqual({ CAP: '3200', LIVE: '1' });
        expect(stickyfinger.requiredSupplies.find((s) => s.itemId === 1897)?.count).toBe(27);

        const saltysausage = SPECIALIST_CAMPAIGN_BY_ACCOUNT.get('saltysausage')!;
        expect(saltysausage.planTicks).toBe(20);
        expect(saltysausage.defaultEnv).toEqual({ CAP: '100' });

        const morningwood = SPECIALIST_CAMPAIGN_BY_ACCOUNT.get('morningwood')!;
        expect(morningwood.planTicks).toBe(2740);
        expect(morningwood.defaultEnv).toEqual({ CAP: '3500' });

        const bigboner = SPECIALIST_CAMPAIGN_BY_ACCOUNT.get('bigboner')!;
        expect(bigboner.defaultEnv).toEqual({ CAP: '1500' });
        expect(bigboner.requiredSupplies).toEqual([
            { itemId: 536, itemName: 'Dragon bones', count: 555, stage: 'Prayer' },
            { itemId: 1706, itemName: 'Amulet of glory(1)', count: 1, stage: 'Prayer' },
        ]);

        const castmyload = SPECIALIST_CAMPAIGN_BY_ACCOUNT.get('castmyload')!;
        expect(castmyload.defaultEnv).toEqual({ CAP: '2500' });

        for (const account of ['steelrod', 'haggissmith']) {
            const smith = SPECIALIST_CAMPAIGN_BY_ACCOUNT.get(account)!;
            expect(smith.defaultEnv).toEqual({ CAP: '1350' });
            expect(smith.requiredSupplies.find((s) => s.itemId === 2361)?.count).toBe(340);
        }

        const pouchstuffed = SPECIALIST_CAMPAIGN_BY_ACCOUNT.get('pouchstuffed')!;
        expect(pouchstuffed.defaultEnv).toEqual({ CAP: '2300' });
        expect(pouchstuffed.requiredSupplies.find((s) => s.itemId === 1436)?.count).toBe(5355);

        const haggisflame = SPECIALIST_CAMPAIGN_BY_ACCOUNT.get('haggisflame')!;
        expect(haggisflame.planTicks).toBe(578);
        expect(haggisflame.defaultEnv).toEqual({ CAP: '900' });
        const fmCounts = new Map(haggisflame.requiredSupplies.map((r) => [r.itemId, r.count]));
        expect(fmCounts.get(1511)).toBe(2);
        expect(fmCounts.get(1521)).toBe(4);
        expect(fmCounts.get(1519)).toBe(9);
        expect(fmCounts.get(1517)).toBe(16);
        expect(fmCounts.get(1515)).toBe(33);
        expect(fmCounts.get(1513)).toBe(130);
        expect(fmCounts.get(3125)).toBe(126);

        const retiredFletch = getSpecialistCampaignSpec('justthetip')!;
        expect(retiredFletch.status).toBe('retired');
        expect(retiredFletch.requiredSupplies.find((s) => s.itemId === 53)?.count).toBe(3720);
    });

    test('loads all campaigns with declarative supplies even on a clean checkout without .practice files', () => {
        const manifests = loadCampaignManifests({ root: tempRoot, now: NOW });
        // Haggis plus the active specialists: a recycled specialist (it has logged in) gets no specialist campaign.
        expect(manifests).toHaveLength(1 + Object.keys(SPECIALIST_BOARDS).length - RECYCLED_SPECIALISTS.length);
        expect(manifests).toHaveLength(44);
        for (const name of RECYCLED_SPECIALISTS) expect(manifests.some((c) => c.account === name)).toBe(false);

        const blood = manifests.find((c) => c.account === 'fullblooded')!;
        expect(blood.protectedClock).toBe(true);
        expect(blood.stagingHolder).toBe('Woodenstaff');
        expect(blood.requiredSupplies.length).toBeGreaterThanOrEqual(10);
        expect(blood.rehearsalProof).toBeNull();
        expect(blood.state).toBe('staging');

        const withRetired = loadCampaignManifests({ root: tempRoot, now: NOW, includeRetiredSpecialists: true });
        expect(withRetired).toHaveLength(48);
        expect(withRetired.some((c) => c.account === 'justthetip' && c.protectedClock)).toBe(true);
        expect(withRetired.some((c) => c.account === 'nockandload' && c.stagingHolder === 'NabTheKnob')).toBe(true);
    });

    test('evaluates practice overlay manifests, staging holders, rehearsal proofs, hiscore 2% margin, stops, and rank-1 completion', () => {
        const launchDir = join(tempRoot, '.practice', 'specialist-launch');
        writeJson(join(launchDir, 'hiscores.json'), {
            takenAt: new Date(NOW - 60_000).toISOString(),
            boards: [
                {
                    board: 'Hitpoints',
                    category: 4,
                    rows: [{ rank: 1, name: 'RivalAtk', level: 99, ticks: 4000 }],
                },
                {
                    board: 'Woodcutting',
                    category: 9,
                    rows: [{ rank: 1, name: 'RivalFish', level: 99, ticks: 2740 }],
                },
                {
                    board: 'Smithing',
                    category: 14,
                    rows: [{ rank: 1, name: 'steelrod', level: 99, ticks: 3800 }],
                },
            ],
        });

        writeJson(join(launchDir, 'rehearsal-live-3', 'fullblooded-hitpoints-99.receipt.json'), {
            ok: true,
            died: false,
            logout: 'logged-out',
            at: NOW - 30_000,
            context: 'abc123',
            boardTicks: { Hitpoints: 3815 },
        });
        writeJson(join(launchDir, 'staging.json'), {
            allocations: [{ recipient: 'fullblooded', holder: 'StageAlt', itemId: 536, count: 11 }],
        });
        writeJson(join(launchDir, 'fullblooded.json'), {
            version: 1,
            account: 'fullblooded',
            board: 'Hitpoints',
            planTicks: 3815,
            requirements: [{ itemId: 536, item: 'Dragon bones', count: 11 }],
            rehearsal: { path: '.practice/specialist-launch/rehearsal-live-3/fullblooded-hitpoints-99.receipt.json' },
            staging: { path: '.practice/specialist-launch/staging.json' },
        });
        writeJson(join(launchDir, 'fullblooded.go.json'), { version: 2, account: 'fullblooded' });

        // morningwood planTicks=2705 vs rival=2740 fails 2% margin (ceil(2740*0.02)=55, diff=35 < 55)
        writeJson(join(launchDir, 'rehearsal-woodcutting', 'morningwood-woodcutting-99.receipt.json'), {
            ok: true,
            died: false,
            logout: 'logged-out',
            at: NOW - 20_000,
            boardTicks: { Woodcutting: 2705 },
        });

        // rocksolid paused via owner stop file
        mkdirSync(join(tempRoot, '.practice'), { recursive: true });
        writeFileSync(join(tempRoot, '.practice', 'stop-rocksolid'), 'manual owner hold', 'utf8');

        const manifests = loadCampaignManifests({ root: tempRoot, now: NOW });
        const blood = manifests.find((c) => c.account === 'fullblooded')!;
        expect(blood.state).toBe('running');
        expect(blood.stagingHolder).toBe('StageAlt');
        expect(blood.rehearsalProof).toMatchObject({ verified: true, ticks: 3815 });
        expect(blood.hiscoreMargin).toMatchObject({
            board: 'Hitpoints',
            rivalTicks: 4000,
            ourTicks: 3815,
            marginTicks: 185,
            meetsMargin: true,
        });

        const evalBlood = campaignShortfalls(blood, makeWorld({ StageAlt: makeAccount('StageAlt', { 536: 7 }) }, { StageAlt: { 536: 2 } }));
        expect(evalBlood.launchReady).toBe(false);
        expect(evalBlood.missingGates).toContain('supplies');
        expect(evalBlood.shortfalls).toHaveLength(1);
        expect(evalBlood.shortfalls[0]).toMatchObject({
            id: 'campaign:fullblooded:item:536',
            remaining: 6,
            fulfilled: 5,
            target: { kind: 'item', itemId: 536, holder: 'StageAlt' },
        });
        expect(evalBlood.shortfalls[0]?.assignedAccount).toBeUndefined();

        const evalBloodReady = campaignShortfalls(blood, makeWorld({ StageAlt: makeAccount('StageAlt', { 536: 13 }) }, { StageAlt: { 536: 2 } }));
        expect(evalBloodReady.launchReady).toBe(true);
        expect(evalBloodReady.shortfalls).toHaveLength(0);

        const wood = manifests.find((c) => c.account === 'morningwood')!;
        expect(wood.hiscoreMargin?.meetsMargin).toBe(false);
        expect(wood.state).toBe('staging');

        const rock = manifests.find((c) => c.account === 'rocksolid')!;
        expect(rock.state).toBe('paused');

        const smith = manifests.find((c) => c.account === 'steelrod')!;
        expect(smith.state).toBe('completed');
    });

    test('expired specialist .go.json tokens fall back to ready instead of running', () => {
        const launchDir = join(tempRoot, '.practice', 'specialist-launch');
        writeJson(join(launchDir, 'hiscores.json'), {
            takenAt: new Date(NOW).toISOString(),
            boards: [{ board: 'Woodcutting', category: 9, rows: [{ rank: 1, name: 'Rival', level: 99, ticks: 3200 }] }],
        });
        writeJson(join(launchDir, 'rehearsal-woodcutting', 'morningwood-woodcutting-99.receipt.json'), {
            ok: true,
            died: false,
            logout: 'logged-out',
            at: NOW - 30_000,
            boardTicks: { Woodcutting: 2778 },
        });
        writeJson(join(launchDir, 'morningwood.json'), {
            version: 1,
            account: 'morningwood',
            board: 'Woodcutting',
            planTicks: 2778,
            requirements: [],
            rehearsal: { path: '.practice/specialist-launch/rehearsal-woodcutting/morningwood-woodcutting-99.receipt.json' },
        });
        writeJson(join(launchDir, 'morningwood.go.json'), {
            version: 2,
            account: 'morningwood',
            runUntil: NOW - 10_000,
        });

        const expiredManifests = loadCampaignManifests({ root: tempRoot, now: NOW });
        expect(expiredManifests.find((c) => c.account === 'morningwood')?.state).toBe('ready');

        writeJson(join(launchDir, 'morningwood.go.json'), {
            version: 2,
            account: 'morningwood',
            runUntil: NOW + 60_000,
        });
        const activeManifests = loadCampaignManifests({ root: tempRoot, now: NOW });
        expect(activeManifests.find((c) => c.account === 'morningwood')?.state).toBe('running');
    });

    test('prefers newest hiscore snapshot by takenAt over older specialist-launch snapshot', () => {
        const launchDir = join(tempRoot, '.practice', 'specialist-launch');
        writeJson(join(launchDir, 'hiscores.json'), {
            takenAt: new Date(NOW - 3_600_000).toISOString(),
            boards: [
                {
                    board: 'Hitpoints',
                    category: 4,
                    rows: [{ rank: 1, name: 'fullblooded', level: 99, ticks: 15815 }],
                },
            ],
        });
        writeJson(join(tempRoot, 'research', 'hiscores-live.json'), {
            takenAt: new Date(NOW - 60_000).toISOString(),
            boards: [
                {
                    board: 'Hitpoints',
                    category: 4,
                    rows: [{ rank: 1, name: 'nickatkquest', level: 99, ticks: 16000 }],
                },
            ],
        });

        const manifests = loadCampaignManifests({ root: tempRoot, now: NOW });
        const blood = manifests.find((c) => c.account === 'fullblooded')!;
        expect(blood.state).toBe('staging');
        expect(blood.hiscoreMargin?.rivalTicks).toBe(16000);
        expect(blood.hiscoreMargin?.meetsMargin).toBe(true);
    });

    test('auto-discovers fresh .practice/hosted-rehearse/<account>/*.receipt.json when no manifest exists', () => {
        const launchDir = join(tempRoot, '.practice', 'specialist-launch');
        writeJson(join(launchDir, 'hiscores.json'), {
            takenAt: new Date(NOW - 60_000).toISOString(),
            boards: [
                { board: 'Fletching', category: 10, rows: [{ rank: 1, name: 'RivalFletch', level: 99, ticks: 56 }] },
                { board: 'Strength', category: 3, rows: [{ rank: 1, name: 'RivalStr', level: 99, ticks: 3288 }] },
            ],
        });

        const tipDir = join(tempRoot, '.practice', 'hosted-rehearse', 'tipmyshaft');
        // Stale (>7d) and failed receipts should be ignored; newest valid receipt wins.
        writeJson(join(tipDir, 'tipmyshaft-fletching-old.receipt.json'), {
            ok: true,
            died: false,
            logout: 'logged-out',
            at: NOW - 8 * 86_400_000,
            context: 'oldctx',
            boardTicks: { Fletching: 54 },
        });
        writeJson(join(tipDir, 'tipmyshaft-fletching-fail.receipt.json'), {
            ok: false,
            died: false,
            logout: 'logged-out',
            at: NOW - 5_000,
            context: 'failctx',
            boardTicks: { Fletching: 54 },
        });
        writeJson(join(tipDir, 'tipmyshaft-fletching.receipt.json'), {
            ok: true,
            died: false,
            logout: 'logged-out',
            at: NOW - 15_000,
            context: 'freshctx',
            boardTicks: { Fletching: 54 },
        });

        // Stale-only directory leaves rehearsalProof null.
        writeJson(join(tempRoot, '.practice', 'hosted-rehearse', 'bigswinger', 'bigswinger-strength.receipt.json'), {
            ok: true,
            died: false,
            logout: 'logged-out',
            at: NOW - 10 * 86_400_000,
            context: 'stalectx',
            boardTicks: { Strength: 1907 },
        });

        const manifests = loadCampaignManifests({ root: tempRoot, now: NOW });
        const tip = manifests.find((c) => c.account === 'tipmyshaft')!;
        expect(tip.rehearsalProof).toEqual({
            verified: true,
            ticks: 54,
            contextSha256: 'freshctx',
            verifiedAt: NOW - 15_000,
            reportPath: '.practice/hosted-rehearse/tipmyshaft/tipmyshaft-fletching.receipt.json',
        });
        expect(tip.state).toBe('ready');

        const big = manifests.find((c) => c.account === 'bigswinger')!;
        expect(big.rehearsalProof).toBeNull();
        expect(big.state).toBe('staging');
    });

    test('uses active Haggis route (34,430 ticks with the relog charge, no boards-sum inflation) and computes specialist margins from repo hiscores', () => {
        // The repo snapshot tracks the live boards, so derive every rival and verdict from it rather than pinning records.
        const snapshot = JSON.parse(readFileSync(join(REPO_ROOT, 'research', 'hiscores-live.json'), 'utf8')) as {
            takenAt: string; boards: { board: string; rows: { ticks: number; level?: number }[] }[];
        };
        const snapshotNow = Date.parse(snapshot.takenAt);
        const leaderOf = (board: string) => snapshot.boards.find((b) => b.board === board)?.rows[0];
        const manifests = loadCampaignManifests({ root: REPO_ROOT, now: snapshotNow });
        const haggis = manifests.find((c) => c.account === 'haggis')!;
        expect(haggis.hiscoreMargin?.ourTicks).toBe(34430);
        // 6 ticks per relog put the route behind the snapshot record, so the Haggis launch gate stays shut.
        expect(haggis.hiscoreMargin?.meetsMargin).toBe(false);
        // With the relog charge the chosen Ranged entry is melee-cannon, so the active route bills cannonballs;
        // iron ore and blood runes match the exact active-route quantities (2 and 2100).
        expect(haggis.requiredSupplies.find((s) => s.itemId === 2)?.count).toBe(1700);
        expect(haggis.requiredSupplies.find((s) => s.itemId === 440)?.count).toBe(2);
        expect(haggis.requiredSupplies.find((s) => s.itemId === 565)?.count).toBe(2100);

        const blood = manifests.find((c) => c.account === 'fullblooded')!;
        expect(blood.state).toBe('staging');

        let checked = 0;
        for (const c of manifests) {
            const m = c.hiscoreMargin;
            if (!m) continue;
            const leader = leaderOf(m.board);
            expect(leader).toBeDefined();
            expect(m.rivalTicks).toBe(leader!.ticks);
            expect(m.checkedAt).toBe(snapshotNow);
            const needsMargin = m.board === 'Overall' || (leader!.level ?? 0) >= 99;
            const required = needsMargin ? Math.ceil(leader!.ticks * 0.02) : 1;
            expect(m.meetsMargin).toBe(m.rivalTicks - m.ourTicks >= required);
            checked++;
        }
        // The snapshot of the repo has no Slayer board, so the Slayer accounts have no margin in it.
        expect(checked).toBeGreaterThanOrEqual(Object.keys(SPECIALIST_BOARDS).filter(a => isActiveSpecialist(a) && leaderOf(SPECIALIST_BOARDS[a]!.name)).length);
    });

    test('uses verified rehearsal ticks over optimistic planTicks, ignores dead/paused stagingHolders, and enforces ready/running state in isCampaignLaunchReady', async () => {
        const { isCampaignLaunchReady } = await import('../src/contracts');
        const { campaignShortfalls } = await import('../src/campaigns');
        const tempRoot = mkdtempSync(join(tmpdir(), 'spec-launch-gates-'));
        try {
            writeJson(join(tempRoot, 'knowledge', 'items.json'), [{ id: 385, name: 'Shark', tradeable: true, cost: 600 }]);
            writeJson(join(tempRoot, '.practice', 'live', 'specialist-launch', 'fullblooded.json'), {
                planTicks: 2400,
                requirements: [{ itemId: 385, item: 'Shark', count: 50 }],
                rehearsal: { path: '.practice/specialist-fullblooded-rehearsal.json' },
                staging: { path: '.practice/specialist-fullblooded-staging.json' },
            });
            writeJson(join(tempRoot, '.practice', 'specialist-fullblooded-staging.json'), {
                allocations: [{ recipient: 'fullblooded', holder: 'PausedMule' }],
            });
            // Practice rehearsal came in slower (3100 ticks) than rival (2607 ticks) despite optimistic 2400 planTicks.
            writeJson(join(tempRoot, '.practice', 'specialist-fullblooded-rehearsal.json'), {
                ok: true,
                died: false,
                logout: 'logged-out',
                boardTicks: { Hitpoints: 3100 },
                at: NOW - 10_000,
            });
            writeJson(join(tempRoot, 'research', 'hiscores-live.json'), {
                takenAt: new Date(NOW - 10_000).toISOString(),
                boards: [{ board: 'Hitpoints', category: 4, rows: [{ rank: 1, name: 'rival', level: 99, ticks: 2607 }] }],
            });

            const manifests = loadCampaignManifests({ root: tempRoot, now: NOW });
            const blood = manifests.find((c) => c.account === 'fullblooded')!;
            expect(blood.hiscoreMargin?.ourTicks).toBe(3100);
            expect(blood.hiscoreMargin?.meetsMargin).toBe(false);
            expect(blood.state).toBe('staging');
            expect(isCampaignLaunchReady(blood, { now: NOW })).toBe(false);

            // Even with verified rehearsal and positive margin, protectedClock campaigns in 'staging' must NOT launch.
            const stagingButMarginOk = {
                ...blood,
                state: 'staging' as const,
                hiscoreMargin: { ...blood.hiscoreMargin!, ourTicks: 2200, meetsMargin: true },
            };
            expect(isCampaignLaunchReady(stagingButMarginOk, { now: NOW })).toBe(false);
            expect(isCampaignLaunchReady({ ...stagingButMarginOk, state: 'ready' }, { now: NOW })).toBe(true);

            // Dead or owner-paused stagingHolder must count as 0 staged stock in campaignShortfalls.
            const snapPaused = {
                schemaVersion: 1 as const,
                at: NOW,
                side: 'local',
                server: 'rs-sdk-demo.fly.dev',
                accounts: {
                    PausedMule: {
                        name: 'PausedMule',
                        side: 'local',
                        server: 'rs-sdk-demo.fly.dev',
                        role: 'helper' as const,
                        lifecycle: 'paused_owner' as const,
                        protectedClock: false,
                        pos: null,
                        skills: {},
                        quests: {},
                        inventory: {},
                        equipment: {},
                        bank: { items: { 385: 500 }, observedAt: NOW - 1000, trusted: true },
                    },
                },
            };
            const evalRes = campaignShortfalls(blood, snapPaused);
            expect(evalRes.totalFulfilledUnits).toBe(0);
            expect(evalRes.shortfalls[0]?.remaining).toBe(50);
        } finally {
            rmSync(tempRoot, { recursive: true, force: true });
        }
    });

    test('the public Slayer estimate sets a margin and supplies but cannot authorize a launch, including cache hits', () => {
        const planner = join('packages', 'planner', 'src');
        mkdirSync(join(tempRoot, planner), { recursive: true });
        for (const file of ['haggis-boards.json', 'haggis-travel.json'])
            copyFileSync(join(REPO_ROOT, planner, file), join(tempRoot, planner, file));
        writeJson(join(tempRoot, 'research', 'hiscores-live.json'), {
            takenAt: new Date(NOW - 30_000).toISOString(),
            boards: [
                { board: 'Overall', category: 0, rows: [{ rank: 1, name: 'rival', level: 1980, ticks: 5_022_396 }] },
                { board: 'Slayer', category: 19, rows: [{ rank: 1, name: 'rival', level: 99, ticks: 5_022_396 }] },
            ],
        });
        writeJson(join(tempRoot, '.practice', 'haggis-readiness.json'), { ready: true, go: true, at: NOW });
        const read = () => loadCampaignManifests({ root: tempRoot, now: NOW, includeSpecialists: false })[0]!;
        const first = read();
        expect(first.hiscoreMargin?.ourTicks).toBeGreaterThan(62881);
        expect(first.hiscoreMargin?.meetsMargin).toBe(true);
        expect(first.requiredSupplies.find(s => s.itemId === 563)?.count).toBeGreaterThanOrEqual(120);
        expect(first.state).toBe('staging');
        expect(first.requiredSupplies.find(s => s.itemName === 'Rune arrowtips')?.count).toBeGreaterThan(0);
        expect(first.requiredSupplies.find(s => s.itemName === 'Uncut dragonstone')?.count).toBeGreaterThan(0);
        expect(first.requiredSupplies.every(s => s.stage === 'Overall')).toBe(true);
        expect(read()).toEqual(first);
        expect(first.rehearsalProof?.verified).toBe(false);
        writeJson(join(tempRoot, '.practice', 'haggis-go.json'), { ready: true, go: true, at: NOW });
        expect(read()).toMatchObject({ state: 'staging', rehearsalProof: { verified: false, reportPath: '.practice/haggis-go.json' } });
    });

    test('caches Haggis schedule across repeated loads while reflecting stop-file and hiscore changes', () => {
        const tempRoot = mkdtempSync(join(tmpdir(), 'campaigns-haggis-cache-'));
        try {
            mkdirSync(join(tempRoot, 'packages', 'planner', 'src'), { recursive: true });
            copyFileSync(
                join(process.cwd(), 'packages', 'planner', 'src', 'haggis-boards.json'),
                join(tempRoot, 'packages', 'planner', 'src', 'haggis-boards.json'),
            );
            writeJson(join(tempRoot, 'research', 'hiscores-live.json'), {
                takenAt: new Date(NOW - 30_000).toISOString(),
                boards: [{ board: 'Overall', category: 0, rows: [{ rank: 1, name: 'rival', level: 1881, ticks: 29_972 }] }],
            });

            const first = loadCampaignManifests({ root: tempRoot, now: NOW, includeSpecialists: false });
            const second = loadCampaignManifests({ root: tempRoot, now: NOW + 1_000, includeSpecialists: false });
            expect(first).toHaveLength(1);
            expect(second[0]!.hiscoreMargin?.ourTicks).toBe(first[0]!.hiscoreMargin?.ourTicks);
            expect(second[0]!.requiredSupplies).toEqual(first[0]!.requiredSupplies);
            expect(second[0]!.state).toBe('staging');

            mkdirSync(join(tempRoot, '.practice'), { recursive: true });
            writeFileSync(join(tempRoot, '.practice', 'stop-haggis'), 'owner pause\n', 'utf8');
            const paused = loadCampaignManifests({ root: tempRoot, now: NOW + 2_000, includeSpecialists: false });
            expect(paused[0]!.state).toBe('paused');

            writeJson(join(tempRoot, 'research', 'hiscores-live.json'), {
                takenAt: new Date(NOW + 3_000).toISOString(),
                boards: [{ board: 'Overall', category: 0, rows: [{ rank: 1, name: 'rival', level: 1881, ticks: 25_000 }] }],
            });
            const updatedRival = loadCampaignManifests({ root: tempRoot, now: NOW + 4_000, includeSpecialists: false });
            expect(updatedRival[0]!.hiscoreMargin?.rivalTicks).toBe(25_000);
            expect(updatedRival[0]!.hiscoreMargin?.meetsMargin).toBe(false);
        } finally {
            rmSync(tempRoot, { recursive: true, force: true });
        }
    }, 20_000);

    test('undated hiscore snapshots fail freshness and controller auto-stop markers do not pause specialist campaigns', () => {
        const launchDir = join(tempRoot, '.practice', 'specialist-launch');
        writeJson(join(launchDir, 'hiscores.json'), {
            boards: [{ board: 'Woodcutting', category: 9, rows: [{ rank: 1, name: 'Rival', level: 99, ticks: 3200 }] }],
        });
        writeJson(join(launchDir, 'rehearsal-woodcutting', 'morningwood-woodcutting-99.receipt.json'), {
            ok: true,
            died: false,
            logout: 'logged-out',
            at: NOW - 30_000,
            boardTicks: { Woodcutting: 2778 },
        });
        writeJson(join(launchDir, 'morningwood.json'), {
            version: 1,
            account: 'morningwood',
            board: 'Woodcutting',
            planTicks: 2778,
            requirements: [],
            rehearsal: { path: '.practice/specialist-launch/rehearsal-woodcutting/morningwood-woodcutting-99.receipt.json' },
        });
        writeFileSync(join(tempRoot, '.practice', 'stop-morningwood'), 'swarm plan removed or stopped\n', 'utf8');

        const manifests = loadCampaignManifests({ root: tempRoot, now: NOW, includeHaggis: false });
        const wood = manifests.find((c) => c.account === 'morningwood')!;
        expect(wood.state).toBe('staging');
        expect(isHiscoreMarginFresh(wood.hiscoreMargin, NOW)).toBe(false);
        expect(isCampaignLaunchReady(wood, { now: NOW })).toBe(false);

        writeJson(join(launchDir, 'hiscores.json'), {
            takenAt: new Date(NOW - 30_000).toISOString(),
            boards: [{ board: 'Woodcutting', category: 9, rows: [{ rank: 1, name: 'Rival', level: 99, ticks: 3200 }] }],
        });
        const refreshed = loadCampaignManifests({ root: tempRoot, now: NOW, includeHaggis: false });
        const woodRefreshed = refreshed.find((c) => c.account === 'morningwood')!;
        expect(woodRefreshed.state).toBe('ready');
        expect(isHiscoreMarginFresh(woodRefreshed.hiscoreMargin, NOW)).toBe(true);
        expect(isCampaignLaunchReady(woodRefreshed, { now: NOW })).toBe(true);
    });
});

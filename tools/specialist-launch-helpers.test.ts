// The whole launch of each specialist with several helpers: the rehearsed segment as it is, a helper for each rehearsed
// supplier with exactly its items, and the launch tool from its arguments to the jobs of the swarm and the login ticket.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import itemRows from '../knowledge/items.json';
import { sha } from '../packages/core/src/launch-evidence';
import { missionSignature } from '../packages/core/src/session-admission';
import { SPECIALIST_BOARDS, specialistContext, specialistTokenPath } from '../packages/core/src/specialist-launch';
import { capabilityRevision, workerEntries } from '../packages/core/src/worker-release';
import { resolveSupplierKitPlan } from '../packages/workers/src/logistics/specialist-supply';
import { resolveSpecialistSegment } from '../scripts/measure/rehearse-specialist-cli';
import { holderPlans } from '../scripts/specialist-holders';
import { runSpecialistLaunch } from './specialist-launch';

type Row = { id: number; count: number };
type Save = { inventory?: Row[]; bank?: Row[]; skills?: Record<string, number> };

const NOW = 1_800_000_000_000, SERVER = 'rs-sdk-demo.fly.dev';
let root = '';
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'launch-helpers-')); });
afterEach(() => rmSync(root, { recursive: true, force: true }));

function write(path: string, data: unknown): { path: string; sha256: string } {
    const text = typeof data === 'string' ? data : JSON.stringify(data, null, 2) + '\n';
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
    return { path, sha256: sha(text) };
}

/** One row for each item, with its whole count. */
const total = (...rows: (readonly Row[] | undefined)[]): Row[] =>
    [...rows.flatMap((r) => r ?? []).reduce((m, r) => m.set(r.id, (m.get(r.id) ?? 0) + r.count), new Map<number, number>())].map(([id, count]) => ({ id, count }));
const named = (rows: readonly Row[]) => rows.map((r) => ({ item: itemRows.find((i) => i.id === r.id)!.name, count: r.count, itemId: r.id }));

/** What the player gets in the trades of an accepted rehearsal. */
const SUPPLIES: Record<string, () => { item: string; count: number; itemId: number }[]> = {
    HaggisFire: () => named([{ id: 1513, count: 53 }, { id: 1515, count: 4 }, { id: 3125, count: 51 }]),
    // The runners keep 300 essence and 5 of the 6 talismans.
    HaggisMaxed: () => named(total(...suppliersOf('HaggisMaxed').holders.flatMap((s) => [s.inventory, s.bank]))
        .map((r) => ({ id: r.id, count: r.id === 1436 ? 5_355 : r.id === 1446 ? 1 : r.count }))),
    HaggisSlayer: () => named(resolveSupplierKitPlan('slayer-run').combined),
};

function suppliersOf(account: string): { holders: Save[]; tanks: Save[] } {
    const seg = resolveSpecialistSegment(account), all = seg.suppliers ?? [seg.supplier!];
    const isTank = (s: (typeof all)[number]) => s.args?.[0] === '--companion' && s.args[2] === 'tank';
    return { holders: all.filter((s) => !isTank(s)).map((s) => s.save as Save), tanks: all.filter(isTank).map((s) => s.save as Save) };
}

const LEADERS: Record<string, { level: number; ticks: number }> = {
    HaggisFire: { level: 99, ticks: 630 },
    HaggisMaxed: { level: 1_980, ticks: 92_749 },
    HaggisSlayer: { level: 99, ticks: 80_250 },
};


const nameOf = (i: number) => `Helper${i}`;
const statusPath = (name: string) => `.practice/live/status/${name}.json`;
const readStatus = (name: string) => JSON.parse(readFileSync(join(root, statusPath(name)), 'utf8')) as { bank: Row[]; inventory: Row[] };

/** The files of a launch: the receipt, the hiscores, and each helper with the items of its rehearsed save.
 *  `packed`: the helper took its rehearsed pack out of the bank after its staging. */
function setup(account: string, packed: boolean): string[] {
    const key = account.toLowerCase(), seg = resolveSpecialistSegment(account), board = SPECIALIST_BOARDS[key]!.name;
    write('package.json', { name: 'fixture', version: '1.0.0' });
    write('bun.lock', '{}');
    write('tsconfig.json', '{}');
    write('rs-sdk.pin', 'pin-1\n');
    for (const f of ['vendor/rs-sdk/sdk/index.ts', 'vendor/rs-sdk/server/webclient/src/Client.ts', 'vendor/rs-sdk/server/vendor/rsmod-pathfinder/rsmod-pathfinder.js',
        'packages/core/src/bot.ts', 'packages/practice/src/supervise.ts', 'packages/practice/src/supervise-host.ts', seg.script]) write(f, 'export const x = 1;\n');
    mkdirSync(join(root, 'knowledge'), { recursive: true });
    cpSync(resolve(import.meta.dir, '../knowledge/items.json'), join(root, 'knowledge/items.json'));
    write(`.practice/hosted-rehearse/${key}.segment.json`, seg);

    const args = [...(seg.args ?? [])], env = { ...seg.env } as Record<string, string>, planTicks = seg.plan!.ticks;
    const supplies = SUPPLIES[account]!();
    const context = specialistContext(key, capabilityRevision(workerEntries(seg.script, args, root), root),
        missionSignature({ account: key, script: seg.script, args, env: { ...env, COORDINATOR_RUN_ID: '' } }), supplies);
    const dir = `.practice/hosted-rehearse/${key}`, stamp = {
        version: 2, context, runId: 'rh1', actor: 'rh1', server: '127.0.0.1:8889', at: NOW - 60_000, startPlaytime: 0, endPlaytime: planTicks, planTicks,
        ok: true, died: false, logout: 'logged-out', boardTicks: { [board]: planTicks }, externalSupplies: supplies,
        artifacts: { finalSave: write(`${dir}/run.final.sav`, 'sav'), tradeLedger: write(`${dir}/trades.jsonl`, ''), tickRecord: write(`${dir}/run.ticks.ndjson.gz`, 'gz') },
    };
    const log = write(`${dir}/run.log`, `START 3094 3106 0\nLOGOUT logged-out\nRESULT ok level=99 ticks=${planTicks}\nREHEARSAL ${JSON.stringify(stamp)}\n`);
    write(`${dir}/run.receipt.json`, { ...stamp, log });
    const leader = LEADERS[account]!;
    write('.practice/live/specialist-launch/hiscores.json', {
        base: `https://${SERVER}`, takenAt: new Date(NOW - 30_000).toISOString(), tickMs: 400,
        boards: [{ board, category: SPECIALIST_BOARDS[key]!.category, rows: [{ rank: 1, name: 'leader', level: leader.level, ticks: leader.ticks }] }],
        profiles: [{ name: key, status: 404, at: NOW - 30_000 }],
    });

    const { holders, tanks } = suppliersOf(account);
    [...holders, ...tanks].forEach((save, i) => {
        const name = nameOf(i), all = total(save.inventory, save.bank);
        // The holder of the Slayer kit pays a toll from its own coins (assertKitCoins).
        const own = account === 'HaggisSlayer' && i === 0 ? all.map((r) => (r.id === 995 ? { ...r, count: 60_000 } : r)) : all;
        const out = packed && i < holders.length;
        write(statusPath(name), {
            name, server: SERVER, at: NOW - 5_000, bankAt: NOW - 10_000, bank: out ? total(save.bank) : own, inventory: out ? save.inventory ?? [] : [],
            skills: Object.entries(save.skills ?? {}).map(([skill, level]) => ({ name: skill, level })),
        });
        if (i >= holders.length) return;
        const staged = `.practice/specialist-launch/${key}/${name.toLowerCase()}`;
        write(`${staged}/delivery.json`, { ok: true, observed: true, server: SERVER, from: 'Donor', to: name, at: NOW - 60_000, before: [], after: own, items: own });
        write(`${staged}/bank.json`, { name, server: SERVER, bankAt: NOW - 50_000, bank: own });
    });
    const live = { side: 'local', server: SERVER };
    write('fleet/owners.json', { accounts: Object.fromEntries([...[...holders, ...tanks].map((_, i) => nameOf(i)), 'Donor'].map((n) => [n, live])) });
    write('swarm.json', { maxBots: 17, minFreeGB: 4, jobs: [] });
    return [key, '--holder', holders.map((_, i) => nameOf(i)).join(), ...(tanks.length ? ['--tanks', tanks.map((_, i) => nameOf(holders.length + i)).join()] : []),
        '--skip-hiscores', '--launch', '--run-id', 'launch-1'];
}

const launch = (argv: string[]) => runSpecialistLaunch(argv, {
    root, now: NOW, log: () => {}, freeGB: 64,
    // Each holder prints that it is ready.
    sleep: () => { for (const j of jobs()) write(`.practice/swarm-logs/${j.account}.log`, 'SUPPLIER_READY {}\n'); },
});
const jobs = () => (JSON.parse(readFileSync(join(root, 'swarm.json'), 'utf8')) as { jobs: { account: string; script: string; args?: string[]; enabled: boolean; env: Record<string, string> }[] }).jobs;

const CASES = [
    // A Firemaking helper refuses to start without its load in the pack.
    ['HaggisFire', true, 8, 0], ['HaggisMaxed', false, 6, 2], ['HaggisSlayer', false, 1, 2],
] as const;

describe.each(CASES)('%s', (account, packed, holders, tanks) => {
    test('the launch passes each check with complete helpers, dry and in full', () => {
        const argv = setup(account, packed), names = Array.from({ length: holders + tanks }, (_, i) => nameOf(i));
        expect(launch([...argv, '--dry-run'])).toMatchObject({ ok: true, dryRun: true, launched: false });
        expect(jobs()).toEqual([]);
        expect(launch(argv)).toMatchObject({ ok: true, launched: true });
        expect(jobs().map((j) => j.account).sort()).toEqual([account.toLowerCase(), ...names].sort());
        const main = jobs().find((j) => j.account === account.toLowerCase())!;
        expect([main.env.SUPPLIER, main.env.TANKS ?? '']).toEqual([names.slice(0, holders).join(), names.slice(holders).join()]);
        expect(existsSync(join(root, specialistTokenPath(account.toLowerCase())))).toBe(true);
    });

    test('a helper that lacks one item of its rehearsed save is refused', () => {
        const argv = setup(account, packed), last = nameOf(holders - 1), status = readStatus(last);
        const row = [...status.bank, ...status.inventory].at(-1)!;
        row.count--;
        write(statusPath(last), status);
        expect(() => launch(argv)).toThrow(new RegExp(`holder ${last} `));
        expect(jobs()).toEqual([]);
    });
});

describe('the spares of the Firemaking helpers', () => {
    const plans = (argv: string[]) => holderPlans({ root, account: 'haggisfire', board: 'Firemaking', holders: argv[2]!.split(','), requirements: SUPPLIES.HaggisFire!(), runId: 'r' });
    const change = (i: number, edit: (status: { bank: Row[]; inventory: Row[] }) => void) => {
        const status = readStatus(nameOf(i));
        edit(status);
        write(statusPath(nameOf(i)), status);
    };

    test('the lines take what the rehearsal used, and the rest is checked with its whole count', () => {
        const all = plans(setup('HaggisFire', true));
        const sum = (rows: readonly { count: number }[], of: (r: never) => number | undefined, id: number) => rows.filter((r) => of(r as never) === id).reduce((n, r) => n + r.count, 0);
        expect([1513, 1515, 3125].map((id) => sum(all.flatMap((p) => p.lines), (r: { itemId?: number }) => r.itemId, id))).toEqual([53, 4, 51]);
        const owned = suppliersOf('HaggisFire').holders.map((s) => total(s.inventory, s.bank));
        expect([1513, 1515, 3125].map((id) => sum(owned.flat(), (r: { id: number }) => r.id, id))).toEqual([130, 33, 126]);
        // Each item of each helper is a whole line or an extra with its whole count.
        all.forEach((p, i) => {
            for (const r of owned[i]!) expect([p.lines.find((l) => l.itemId === r.id)?.count, p.extras.find((x) => x.id === r.id)?.count], `${p.name} ${r.id}`).toContain(r.count);
        });
    });

    test('a helper that brings only spares is refused without one of them', () => {
        const argv = setup('HaggisFire', true);
        expect(plans(argv).at(-1)!.lines).toEqual([]);
        change(7, (s) => { s.inventory.splice(s.inventory.findIndex((r) => r.id === 1513), 1); });
        expect(() => launch(argv)).toThrow(/^holder Helper7 has 12 of 13 of item 1513$/);
    });

    test('a bank shortage larger than the withdrawal into the pack is refused', () => {
        const argv = setup('HaggisFire', true);
        const path = '.practice/specialist-launch/haggisfire/helper1/bank.json';
        const staged = JSON.parse(readFileSync(join(root, path), 'utf8')) as { bank: Row[] };
        staged.bank.find(r => r.id === 1515)!.count += 4;
        write(path, staged);
        change(1, s => {
            s.bank.find(r => r.id === 3125)!.count += 8;
            s.bank = s.bank.filter(r => r.id !== 1515);
        });
        expect(() => launch(argv)).toThrow(/^holder Helper1 bank short for haggisfire: Yew logs \(1515\): bank 0\/4 \(\+8 unbanked in inventory\)$/);
        expect(jobs()).toEqual([]);
    });

    test('old staged goods cannot replace current pack evidence or prove a different holder', () => {
        const argv = setup('HaggisFire', true), status = readStatus('Helper0');
        for (const bad of [{ at: NOW - 3_600_001 }, { name: 'Helper1' }, { inventory: null }]) {
            write(statusPath('Helper0'), { ...status, ...bad });
            expect(() => launch(argv)).toThrow(/no fresh pack/);
            expect(jobs()).toEqual([]);
        }
    });

    test('the first load needs real items and the second must stay in the bank', () => {
        const argv = setup('HaggisFire', true), path = statusPath('Helper0');
        const status = readStatus('Helper0'), first = status.inventory[0]!;
        write(path, { ...status, inventory: [{ ...first, id: first.id + 1, baseId: first.id }, ...status.inventory.slice(1)] });
        expect(() => launch(argv)).toThrow(/in its pack/);
        write(path, { ...status, inventory: [...status.inventory, ...status.bank], bank: [] });
        expect(() => launch(argv)).toThrow(/in the bank for the second load/);
        expect(jobs()).toEqual([]);
    });

    test('a load that is still in the bank is refused, because the job does not take it from there', () => {
        const argv = setup('HaggisFire', false);
        expect(() => launch(argv)).toThrow(/^holder Helper0 has 0 of \d+ of item \d+ in its pack/);
    });

    test('a line needs a bank observation of the last hour that has it, after the delivery', () => {
        const argv = setup('HaggisFire', true), path = '.practice/specialist-launch/haggisfire/helper0/bank.json';
        const staged = JSON.parse(readFileSync(join(root, path), 'utf8')) as object;
        rmSync(join(root, path));
        expect(() => launch(argv)).toThrow(/^holder Helper0 bank short for haggisfire: .*unbanked in inventory/);
        write(path, { ...staged, bankAt: NOW - 3_600_001 });
        expect(() => launch(argv)).toThrow(/^holder Helper0 bank short/);
        write(path, { ...staged, bankAt: NOW - 60_001 });
        expect(() => launch(argv)).toThrow(/^no fresh observed delivery receipt found for holder Helper0/);
        write(path, staged);
        expect(launch(argv).launched).toBe(true);
    });

    test('items that left the pack after the staging are refused, although the staged bank has them', () => {
        const argv = setup('HaggisFire', true);
        change(4, (s) => { s.inventory = s.inventory.filter((r) => r.id !== 1515); });
        expect(() => launch(argv)).toThrow(/^holder Helper4 has 0 of 4 of item 1515$/);
    });

    test('another board with script suppliers still needs the exact count', () => {
        const argv = setup('HaggisFire', true);
        expect(() => holderPlans({ root, account: 'haggisfire', board: 'Fletching', holders: argv[2]!.split(','), requirements: SUPPLIES.HaggisFire!(), runId: 'r' }))
            .toThrow(/hold 130 Magic logs, and the rehearsal used 53/);
    });
});

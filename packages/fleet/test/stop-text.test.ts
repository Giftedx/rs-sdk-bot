import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DEFAULT_LIVE_SERVER, loadWorldSnapshot } from '../../brain/src/index';
import { HEALTH_STOP_PREFIX, isAutoStopText, SWARM_STOP, swarmWroteStop } from '../../core/src/stop-text';
import { scanPhase0Hygiene } from '../src/hygiene';
import { clearAutoStop, clearSwarmStop } from '../src/swarm-stop';

// The owner-hold texts of the live stop files, copied word for word (trailing space included).
const OWNER_HOLDS = [
    'owner hold: Varrock West bank census (muster); release with bun .practice/muster/hold.ts release',
    'owner hold: Varrock West bank census (muster); release with bun .practice/muster/hold.ts release ',
    'owner hold: IrnBru is an ironman and stands alone at Varrock East bank; keep it out of fleet work (not part of the muster release)',
    'Owner stops this isolated qualification fixture before applying a tested source-scope repair. Preserve every production stop/controller/other practice owner.',
    'Owner requested idle baseline',
];
// Texts that only start like a controller text: an owner may write them, so they are owner holds.
const NEAR_MISSES = ['swarm stopped by owner, keep paused', 'swarm: owner audit', 'SWARM STOPPED', 'swarms'];
const AUTO = [...Object.values(SWARM_STOP), `${HEALTH_STOP_PREFIX} proxy timeout`, '  swarm\n'];

let root = '';
const NOW = 1_800_000_000_000;
const prac = () => join(root, '.practice');
const write = (file: string, text: string) => { mkdirSync(join(file, '..'), { recursive: true }); writeFileSync(file, text, 'utf8'); };

beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'stop-text-')); });
afterEach(() => { rmSync(root, { recursive: true, force: true }); });

describe('stop text classifier', () => {
    test('owner holds, near misses and empty text are not controller stops; controller texts are', () => {
        for (const t of [...OWNER_HOLDS, ...NEAR_MISSES, '', '  \n']) expect([t, isAutoStopText(t)]).toEqual([t, false]);
        for (const t of AUTO) expect([t, isAutoStopText(t)]).toEqual([t, true]);
        expect(isAutoStopText(undefined)).toBe(false);
        expect(swarmWroteStop('swarm')).toBe(true);
        expect(swarmWroteStop(`${HEALTH_STOP_PREFIX} x`)).toBe(false);
    });

    test('swarm-stop never clears an owner hold or an empty stop file', () => {
        for (const [i, t] of [...OWNER_HOLDS, ...NEAR_MISSES, ''].entries()) {
            const file = join(prac(), `stop-Owner${i}`);
            write(file, t);
            expect(clearAutoStop(file)).toBe(false);
            expect(clearSwarmStop(file)).toBe(false);
            expect(existsSync(file)).toBe(true);
        }
        const job = join(prac(), 'stop-JobBot');
        write(job, SWARM_STOP.job);
        expect(clearAutoStop(job)).toBe(true);
        expect(existsSync(job)).toBe(false);
    });

    test('hygiene keeps every owner hold and empty stop file, and lists bare swarm as a controller stop', () => {
        const owner = [...OWNER_HOLDS, ...NEAR_MISSES, ''].map((t, i) => { const f = join(prac(), `stop-Owner${i}`); write(f, t); return f; });
        const auto = AUTO.map((t, i) => { const f = join(prac(), `stop-Auto${i}`); write(f, t); return f; });
        const report = scanPhase0Hygiene(root, { now: NOW, alive: () => false });
        const found = new Set(report.findings.map(f => f.path));
        for (const f of owner) expect([f, found.has(f)]).toEqual([f, false]);
        for (const f of auto) expect([f, found.has(f)]).toEqual([f, true]);
    });

    test('the Brain snapshot pauses each owner hold and empty stop file, and frees controller stops', () => {
        const owners: Record<string, { side: string; server: string }> = {};
        const add = (name: string, text: string) => { owners[name] = { side: 'local', server: DEFAULT_LIVE_SERVER }; write(join(prac(), `stop-${name}`), text); };
        [...OWNER_HOLDS, ...NEAR_MISSES, ''].forEach((t, i) => add(`Owner${i}`, t));
        AUTO.forEach((t, i) => add(`Auto${i}`, t));
        write(join(prac(), 'live', 'fleet-data', 'fleet', 'owners.json'), JSON.stringify({ accounts: owners }));
        write(join(prac(), 'stop-swarm'), SWARM_STOP.job);
        const saved = process.env.FLEET_SIDE;
        delete process.env.FLEET_SIDE;
        try {
            const snap = loadWorldSnapshot({ root, now: NOW });
            for (const name of Object.keys(owners)) {
                const paused = snap.accounts[name.toLowerCase()]?.lifecycle === 'paused_owner';
                expect([name, paused]).toEqual([name, name.startsWith('Owner')]);
            }
            // Bare `swarm` in stop-swarm is the controller's own stop, not an owner stop of the side.
            expect(snap.fleetSides?.local?.stopped ?? false).toBe(false);
        } finally {
            if (saved === undefined) delete process.env.FLEET_SIDE; else process.env.FLEET_SIDE = saved;
        }
    });
});

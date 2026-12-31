// A live launch names the helpers of a specialist in SUPPLIER and TANKS, and a rehearsal names them in PRACTICE_SUPPLIER and
// PRACTICE_TANKS. A script that reads only the names of the rehearsal passes each rehearsal and fails at its live start.
import { expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { rehearsalChildEnv } from '../../packages/practice/src/rehearse/env';
import { MAXED_RUNNERS } from '../../packages/workers/src/logistics/maxed-kit';
import { liveJobEnv } from '../../tools/specialist-launch';
import { crewNames } from '../agility-specialist';
import { parseExternalSuppliers } from '../fast-skills-lib';
import { externalSupplierName } from '../gathering-specialist-lib';
import { helpersOf } from '../maxed-specialist';
import { parseKnockoutArgs } from '../thieving-knockout-specialist';
import { READY_SPECIALIST_ACCOUNTS, resolveSpecialistSegment } from './rehearse-specialist-cli';

type Env = Record<string, string | undefined>;

/** The helpers of an account, with the environment of its live job and the environment of its rehearsal. */
function environments(account: string): { live: Env; practice: Env; holders: string[]; tanks: string[] } {
    const spec = resolveSpecialistSegment(account), suppliers = spec.suppliers ?? [spec.supplier!];
    const names = suppliers.map((_, i) => `Helper${i}`);
    // holderPlans takes the tanks out of the rehearsed suppliers, and the operator names them with --tanks.
    const isTank = (i: number) => suppliers[i]!.args?.[0] === '--companion' && suppliers[i]!.args?.[2] === 'tank';
    const holders = names.filter((_, i) => !isTank(i)), tanks = names.filter((_, i) => isTank(i));
    return {
        live: liveJobEnv(spec.env ?? {}, { holder: holders.join(), tanks: tanks.join(), runId: 'run-1' }),
        practice: rehearsalChildEnv({}, spec.env, { scored: true, role: 'worker', supplier: names.join() }),
        holders, tanks,
    };
}

const plain = (env: Record<string, string>) => ({ supplier: env.PRACTICE_SUPPLIER ?? env.SUPPLIER, tanks: env.PRACTICE_TANKS ?? env.TANKS });

test('the Thieving run finds its nine helpers in the live job', () => {
    const { live, practice, holders } = environments('HaggisThief');
    expect(holders).toHaveLength(9);
    expect(parseKnockoutArgs(['Thief'], live)).toEqual(parseKnockoutArgs(['Thief'], practice));
});

test('the Agility run finds its four helpers in the live job', () => {
    const { live, practice, holders } = environments('HaggisAgile');
    expect(crewNames([], live)).toEqual(holders);
    expect(crewNames([], practice)).toEqual(holders);
});

test('the Firemaking run waits for its own helper processes in the live job', () => {
    const { live, practice, holders } = environments('HaggisFire');
    expect(holders).toHaveLength(8);
    expect([externalSupplierName(live), externalSupplierName(practice)]).toEqual([holders.join(), holders.join()]);
});

test('the Overall run gives each leg the same helpers in the live job and in the rehearsal', async () => {
    const { live, practice, holders, tanks } = environments('HaggisMaxed');
    expect([holders.length, tanks.length]).toEqual([1 + MAXED_RUNNERS, 2]);
    for (const leg of ['start', 'runecraft', 'ranged']) {
        const seen = plain(await helpersOf(leg, live));
        expect(seen).toEqual(plain(await helpersOf(leg, practice)));
        expect(seen).toEqual({ supplier: (leg === 'ranged' ? tanks : holders).join(), tanks: tanks.join() });
    }
});

test('the Slayer run has one holder and two duel tanks in the live job', () => {
    const { live, holders, tanks } = environments('HaggisSlayer');
    expect([parseExternalSuppliers(live), live.TANKS]).toEqual([holders, tanks.join()]);
    expect([holders.length, tanks.length]).toEqual([1, 2]);
});

test('each specialist gets all its helpers in its live job', () => {
    for (const account of READY_SPECIALIST_ACCOUNTS) {
        const { live, holders, tanks } = environments(account);
        expect(parseExternalSuppliers(live), account).toEqual(holders);
        expect(live.TANKS ?? '', account).toBe(tanks.join());
    }
});

test('no script reads a helper name of a rehearsal without the name of the live job', () => {
    // These lines need no live name: they only ask if this is a rehearsal, or they take the holder out of its list of tanks.
    const PRACTICE_ONLY = [
        'if (process.env.PRACTICE_SUPPLIER) return;',
        'const practice = !!env.PRACTICE_SUPPLIER, all = parseExternalSuppliers(env);',
        "const holder = (process.env.PRACTICE_SUPPLIER ?? '').split(',')[0]!, tanks = (process.env.PRACTICE_TANKS ?? '').split(',').filter(Boolean);",
        "if (holder && tanks.length > 2) process.env.PRACTICE_TANKS = tanks.filter(t => t !== holder).join(',');",
    ];
    const dir = resolve(import.meta.dir, '..'), faults: string[] = [];
    for (const file of readdirSync(dir).filter(f => f.endsWith('.ts') && !f.endsWith('.test.ts'))) {
        for (const line of readFileSync(join(dir, file), 'utf8').split(/\r?\n/).map(l => l.trim())) {
            for (const key of ['SUPPLIER', 'TANKS']) {
                if (!new RegExp(`env\\.PRACTICE_${key}\\b`).test(line) || PRACTICE_ONLY.includes(line)) continue;
                if (!new RegExp(`env\\.${key}\\b`).test(line)) faults.push(`${file}: ${line}`);
            }
        }
    }
    expect(faults).toEqual([]);
});

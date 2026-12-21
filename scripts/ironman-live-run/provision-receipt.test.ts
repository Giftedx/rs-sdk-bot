import { expect, test } from 'bun:test';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { planRowInfo, planStageForRow } from './plan-stages';
import { isProvisionStep, loadProvision, provisionFileFor, provisionGain, provisionHeld, saveProvision } from './provision-receipt';

const VIAL_OF_WATER = 227, AIR = 556, DEATH = 560, NAILS = 1539, SICKLE = 2961;

test('Morytania prep and exit are provisioning steps, excluding essence and sweeps', () => {
    const info = planRowInfo(planStageForRow('qp-morytania-chain')!.id);
    if (!info || 'gap' in info.spec) throw new Error('qp-morytania-chain has no row');
    const prov = info.spec.steps.filter(isProvisionStep).map(s => s.text);
    expect(prov).toEqual(['scripts/route/morytania-prep.ts fenk', 'scripts/route/morytania-prep.ts exit']);
});

test('the receipt is every item held after a step that raised a count, stocked inputs included, coins excepted', () => {
    const before = new Map([[AIR, 40], [DEATH, 31], [995, 9000]]);
    const after = new Map([[AIR, 260], [DEATH, 70], [VIAL_OF_WATER, 2], [NAILS, 30], [SICKLE, 1], [995, 6200]]);
    expect(provisionGain(before, after)).toEqual({ [AIR]: 260, [DEATH]: 70, [VIAL_OF_WATER]: 2, [NAILS]: 30, [SICKLE]: 1 });
    // The vials were stocked before the step, which bought only the sickle: the vials still enter the receipt.
    const stocked = new Map([[VIAL_OF_WATER, 2], [995, 500]]);
    const bought = new Map([[VIAL_OF_WATER, 2], [SICKLE, 1], [995, 300]]);
    expect(provisionGain(stocked, bought)).toEqual({ [VIAL_OF_WATER]: 2, [SICKLE]: 1 });
    expect(provisionHeld({ held: provisionGain(stocked, bought), at: 'x' }, id => (id === SICKLE ? 1 : 0)).held).toBe(false);
    // A step that raised no count leaves no receipt.
    expect(provisionGain(stocked, stocked)).toEqual({});
    expect(provisionGain(undefined, after)).toEqual({});
    expect(provisionGain(before, undefined)).toEqual({});
});

test('a restart skips morytania-prep while its supplies are held and runs it again once a quest spent them', () => {
    const entry = { held: { [AIR]: 260, [DEATH]: 70, [VIAL_OF_WATER]: 2, [NAILS]: 30, [SICKLE]: 1 }, at: '2026-12-10T10:00:00.000Z' };
    const owned = new Map<number, number>([[AIR, 300], [DEATH, 70], [VIAL_OF_WATER, 2], [NAILS, 30], [SICKLE, 1]]);
    expect(provisionHeld(entry, id => owned.get(id) ?? 0).held).toBe(true);
    // A quest spent the 2 vials of water.
    owned.set(VIAL_OF_WATER, 0);
    expect(provisionHeld(entry, id => owned.get(id) ?? 0)).toEqual({ held: false, why: `spent since the receipt: ${VIAL_OF_WATER}:0<2` });
    expect(provisionHeld(undefined, () => 0)).toEqual({ held: false, why: 'no receipt' });
    expect(provisionHeld({ held: {}, at: 'x' }, () => 0)).toEqual({ held: false, why: 'receipt holds no item' });
});

test('the receipt file is per account and stage, and a file of another account reads as empty', () => {
    const dir = mkdtempSync(join(tmpdir(), 'provision-'));
    try {
        const file = provisionFileFor(dir, 'IronHaggis', 'plan-32-qp-morytania-chain');
        expect(file).toBe(join(dir, 'IronHaggis-plan-32-qp-morytania-chain.json'));
        expect(loadProvision(file, 'IronHaggis', 'plan-32-qp-morytania-chain')).toEqual({ account: 'IronHaggis', stage: 'plan-32-qp-morytania-chain', steps: {} });
        const r = { account: 'IronHaggis', stage: 'plan-32-qp-morytania-chain', steps: { 'scripts/route/morytania-prep.ts': { held: { [AIR]: 260 }, at: 't' } } };
        saveProvision(file, r);
        expect(loadProvision(file, 'IronHaggis', 'plan-32-qp-morytania-chain')).toEqual(r);
        expect(loadProvision(file, 'IrnBru', 'plan-32-qp-morytania-chain').steps).toEqual({});
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

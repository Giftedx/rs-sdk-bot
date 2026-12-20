import { expect, test } from 'bun:test';
import { ownSplats, POISON_HITMARK, poisonSplat, splatReader } from '../src/own-hitsplats';

const client = (types: number[], ends: number[], cycle: number) => ({ localPlayer: { damageTypes: types, damageCycles: ends }, getClientCycle: () => cycle });

test('ownSplats lists the splats on screen and is null without splat data', () => {
    expect(ownSplats({})).toBeNull();
    expect(ownSplats(client([1, 2, 0, 0], [170, 90, 0, 0], 100))).toEqual([{ type: 1, end: 170 }]);
});

test('poisonSplat gives the end cycle of the newest poison splat on screen', () => {
    expect(poisonSplat(client([POISON_HITMARK, POISON_HITMARK, 1, 0], [150, 170, 180, 0], 100))).toBe(170);
    expect(poisonSplat(client([1, 0, 0, 0], [170, 0, 0, 0], 100))).toBe(0);
});

test('splatReader marks a read of only new poison splats as poison, and gives each splat once', () => {
    const r = splatReader();
    const c = { localPlayer: { damageTypes: [POISON_HITMARK, 0, 0, 0], damageCycles: [170, 0, 0, 0] }, getClientCycle: () => 100 };
    expect(r.fresh(c)).toEqual({ splats: [{ type: POISON_HITMARK, end: 170 }], poisonOnly: true });
    expect(r.fresh(c)).toEqual({ splats: [], poisonOnly: false });
    c.localPlayer.damageTypes[1] = 1; c.localPlayer.damageCycles[1] = 200;
    c.localPlayer.damageTypes[2] = POISON_HITMARK; c.localPlayer.damageCycles[2] = 200;
    expect(r.fresh(c)?.poisonOnly).toBe(false);
    // Out-of-order end cycles in the same read both count once (slot 0 higher than slot 1)
    const r2 = splatReader();
    const c2 = { localPlayer: { damageTypes: [POISON_HITMARK, 1, 0, 0], damageCycles: [250, 210, 0, 0] }, getClientCycle: () => 100 };
    expect(r2.fresh(c2)).toEqual({ splats: [{ type: POISON_HITMARK, end: 250 }, { type: 1, end: 210 }], poisonOnly: false });
    expect(r2.fresh(c2)).toEqual({ splats: [], poisonOnly: false });
    expect(splatReader().fresh({})).toBeNull();
});

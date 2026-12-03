import { describe, expect, test } from 'bun:test';
import { verdict } from '../src/pvp/hunt-kits';
import { GANG_ACCOUNTS, noFirstHit, playerPolicy } from '../src/pvp/pk-names';

describe('pk-names', () => {
    test('the gang list holds the 49 accounts', () => {
        expect(GANG_ACCOUNTS.length).toBe(49);
        expect(new Set(GANG_ACCOUNTS).size).toBe(49);
    });
    test('gang, peace and other', () => {
        for (const n of ['Goondelf', 'Ligma', 'Sugma', 'Goondalt', '4', 'Billy123', 'Brmbows', '99 m a g e', '99_m_a_g_e', 'Ok i pk', 'Sparc mac', 'Z']) expect(playerPolicy(n)).toBe('gang');
        for (const n of ['Bennettsw01', 'Bennettsw49', 'bennettmax', 'Killgoondelf', 'Ripligma', 'Sugmaslayer', 'Comin4sugma', 'Goonkarma', 'Pkrevengeco']) expect(playerPolicy(n)).toBe('peace');
        for (const n of ['Casketeer01', 'Fordcow03', '44', 'Mogged', '']) expect(playerPolicy(n)).toBe('other');
        expect(noFirstHit('Bennettsw07')).toBe(true);
        expect(noFirstHit('Steve315')).toBe(false);
    });
    test('the hunt takes no first hit on a gang or peace account, and answers its attack', async () => {
        const { pickTarget } = await import('../src/pvp/hunt-kits');
        const me = { z: 3600, combatLevel: 126 };
        const p = (name: string, index: number) => ({ name, index, combatLevel: 126, x: 3090, z: 3600, distance: index, inCombat: false, combatTargetType: undefined }) as any;
        expect(verdict(me, p('Bennettsw01', 1), new Set())).toBe('no first hit');
        expect(verdict(me, p('Goondelf', 2), new Set())).toBe('no first hit');
        expect(verdict(me, p('Steve315', 3), new Set())).toBe('attackable');
        const view = [p('Bennettsw01', 1), p('Goondelf', 2), p('Steve315', 3)];
        expect(pickTarget(me, view, new Set(), null)?.name).toBe('Steve315');
        expect(pickTarget(me, view, new Set(), 1)?.name).toBe('Bennettsw01');
        expect(pickTarget(me, view, new Set(), 2)?.name).toBe('Goondelf');
    });
});

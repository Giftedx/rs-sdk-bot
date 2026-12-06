import { expect, test } from 'bun:test';
import { needsPlannedWalk, parseAxeArgs, ROUTES } from './adamant-axe-make';
import { benchCases } from './aio-bench-cases';

test('adamant axe: ROUTE defaults to superheat and rejects an unknown name', () => {
    expect(parseAxeArgs([])).toEqual({ route: 'superheat', knife: true });
    expect(parseAxeArgs(['ROUTE=dwarf-falador-doric', 'KNIFE=0'])).toEqual({ route: 'dwarf-falador-doric', knife: false });
    expect(() => parseAxeArgs(['ROUTE=nowhere'])).toThrow('unknown ROUTE nowhere');
});

test('adamant axe: only superheat skips the furnace; underground legs take the planned walker', () => {
    for (const [name, r] of Object.entries(ROUTES)) expect(r.furnace === 'superheat').toBe(name === 'superheat');
    expect(needsPlannedWalk({ x: 3092, z: 3243 }, ROUTES['dwarf-falador-doric']!.mine)).toBe(true);
    expect(needsPlannedWalk(ROUTES['dwarf-falador-doric']!.mine, { x: 2974, z: 3370 })).toBe(true);
    expect(needsPlannedWalk({ x: 3092, z: 3243 }, ROUTES['swamp-lumbridge-thurgo']!.mine)).toBe(false);
});

test('willow 90-95 cases pass only on their own axe reaching Woodcutting 95, and output the ticks', () => {
    const line = (axe: string) => `RESULT ok woodcutting=95 target=95 xp=241500 prayer=1 prayerXp=0 buried=0 ticks=1182 site=draynor at=3088,3233,0 hp=30 hpMin=30 died=false axe=${axe} walkTicks=9 chopTicks=1162`;
    const cases = benchCases();
    for (const axe of ['steel', 'adamant']) {
        const c = cases.find(k => k.key === `extra:woodcut-${axe}-willow-90-95`)!;
        expect(c.pass(line(axe))).toBe(true);
        expect(c.pass(line(axe === 'steel' ? 'adamant' : 'steel'))).toBe(false);
        expect(c.pass(line(axe).replace('RESULT ok woodcutting=95', 'RESULT fail woodcutting 94 < 95 woodcutting=94'))).toBe(false);
        expect(c.output!.exec(line(axe))?.[1]).toBe('1182');
    }
});

test('adamant axe: every furnace route has a bench case that passes only on its own receipt', () => {
    const cases = benchCases();
    for (const name of Object.keys(ROUTES).filter(n => n !== 'superheat')) {
        const c = cases.find(k => k.key === `extra:adamant-axe-${name}`);
        expect(c?.scriptArgs).toEqual([`ROUTE=${name}`]);
        const receipt = (route: string) => `RESULT ok adamant-axe {"ticks":700,"axe":1,"route":"${route}","legs":{}}`;
        expect(c!.pass(receipt(name))).toBe(true);
        expect(c!.pass(receipt('superheat'))).toBe(false);
    }
});

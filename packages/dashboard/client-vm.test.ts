import { expect, test } from 'bun:test';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
    ago, allocation, boardKey, dur, escapeHtml, gp, latestGain,
    nextAction, nf, resolveWildTarget, sgn, tickTime, ticksTxt, WILD_OVERLAY, workMetric,
} from './client-vm';
import { buildClientBundle } from './tools/build-client';

test('client-vm formatting and boardKey helpers handle bounds, HTML escapes, and GP scales', () => {
    expect(escapeHtml(`A&<B>"'⟦MAIN⟧`)).toBe('A&amp;&lt;B&gt;&quot;&#39;Main · reserved');
    expect(ago(null)).toBe('–');
    expect(ago(5_000)).toBe('5s');
    expect(ago(125_000)).toBe('2m');
    expect(ago(7_200_000)).toBe('2h');
    expect(ago(172_800_000)).toBe('2d');
    expect(dur(65_000)).toBe('1m 05s');
    expect(dur(3_660_000)).toBe('1h 01m');
    expect(nf(12345)).toBe('12,345');
    expect(gp(1_250_000)).toBe('1.25M');
    expect(gp(150_000)).toBe('150K');
    expect(sgn(-42)).toBe('−42');
    expect(sgn(7)).toBe('+7');
    expect(tickTime(10)).toBe('4s');
    expect(ticksTxt(123.6)).toBe('124');
    expect(boardKey('Equipment (worn value)')).toBe('equipment');
});

test('client-vm resolveWildTarget resolves coordinates and Rev-289 hotspots without false matches', () => {
    expect(WILD_OVERLAY.bands).toHaveLength(3);
    expect(resolveWildTarget({ target: { x: 3098, z: 3955, level: 0, label: 'Arena' } })).toEqual({ x: 3098, z: 3955, level: 0, label: 'Arena' });
    expect(resolveWildTarget({ phase: 'Pk at Green Dragons' })?.x).toBe(3092);
    expect(resolveWildTarget({ goal: 'Mine Lava Maze runite' })?.label).toBe('Lava Maze');
    expect(resolveWildTarget({ goal: 'Mine runite ore' })?.label).toBe('Lava Maze runite');
    expect(resolveWildTarget({ goal: 'Idle in Lumbridge' })).toBeNull();
});

test('client-vm job helpers partition allocation, workMetric, nextAction and latestGain', () => {
    expect(allocation({ operation: 'blocked' })).toBe('repair');
    expect(allocation({ operation: 'offline', planJob: { enabled: false } })).toBe('held');
    expect(workMetric({ role: 'thieving', at: 1000, inventory: [{ id: 995, count: 250 }] }, () => true, String, String).text).toBe('250 gp');
    expect(nextAction({ planJob: { note: 'Done. Next: bank ores.' } })).toBe('bank ores');
    expect(latestGain([{ name: 'Bot', at: 1000, result: 'ok trainSkill=Attack', counters: { startLevel: 1, finalLevel: 2, selectedXp: 100 } }], 2000)?.name).toBe('Bot');
});

test('Bun.build emits map-shell.js containing both client-vm and map-shell runtime hooks', async () => {
    const dir = import.meta.dir;
    const out = await buildClientBundle(dir);
    expect(out.some(p => p.endsWith('map-shell.js'))).toBe(true);
    const built = readFileSync(join(dir, 'map-shell.js'), 'utf8');
    expect(existsSync(join(dir, 'map-shell.js'))).toBe(true);
    expect(built).toContain('atlasVm');
    expect(built).toContain('id="atlas-go"');
    expect(built).toContain('aria-label="Go to place"');
});

import { afterEach, expect, test } from 'bun:test';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { applyPreset, presetCurrentLevels, presetQuietSquares, type SaveConfig } from '../src/presets';
import { createSaveData } from '../../../vendor/rs-sdk/sdk/test/utils/save-generator';
import { parsePracticeSave } from '../../../scripts/measure/fleet-player-save';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function freshSdkRoot() {
    const root = mkdtempSync(join(tmpdir(), 'preset-root-'));
    roots.push(root);
    const generator = join(root, 'sdk/test/utils/save-generator.ts');
    mkdirSync(dirname(generator), { recursive: true });
    copyFileSync(resolve(import.meta.dir, '../../../vendor/rs-sdk/sdk/test/utils/save-generator.ts'), generator);
    copyFileSync(resolve(import.meta.dir, '../../../vendor/rs-sdk/sdk/spells.ts'), join(root, 'sdk/spells.ts'));
    return { root, generator };
}

const preset = {
    position: { x: 2654, z: 3283, level: 0 }, skills: { Thieving: 55 },
    inventory: [{ id: 333, count: 1 }], bank: [{ id: 995, count: 1000 }], varps: { 365: 5 },
} satisfies SaveConfig;

test('a fresh SDK root receives its preset in the engine player directory before its first login', async () => {
    const { root } = freshSdkRoot();
    expect(existsSync(join(root, 'server/engine/data/players'))).toBe(false);
    const path = await applyPreset('PresetFresh', preset, { root });
    expect(path).toBe(join(root, 'server/engine/data/players/main/presetfresh.sav'));
    expect(existsSync(join(root, 'engine/data/players'))).toBe(false);
    const save = parsePracticeSave(readFileSync(path));
    expect(save.position).toEqual(preset.position);
    expect(save.inventories[93]).toEqual([{ slot: 0, id: 333, count: 1 }]);
    expect(save.inventories[95]).toEqual([{ slot: 0, id: 995, count: 1000 }]);
    expect(save.vars[281]).toBe(1000);
    expect(save.vars[365]).toBe(5);
});

test('an existing misplaced save is preserved while the preset goes into the canonical engine directory', async () => {
    const { root } = freshSdkRoot();
    const misplaced = join(root, 'engine/data/players/main/presetfresh.sav');
    mkdirSync(dirname(misplaced), { recursive: true });
    writeFileSync(misplaced, 'preserve this file');
    const path = await applyPreset('PresetFresh', preset, { root });
    expect(path).toBe(join(root, 'server/engine/data/players/main/presetfresh.sav'));
    expect(parsePracticeSave(readFileSync(path)).position).toEqual(preset.position);
    expect(readFileSync(misplaced, 'utf8')).toBe('preserve this file');
});

test('a linked SDK root matches the canonical path reported by the generator', async () => {
    const { root } = freshSdkRoot();
    const linked = join(root, 'sdk-link');
    symlinkSync(root, linked, process.platform === 'win32' ? 'junction' : 'dir');
    const path = await applyPreset('PresetFresh', preset, { root: linked });
    expect(path).toBe(join(root, 'server/engine/data/players/main/presetfresh.sav'));
    expect(parsePracticeSave(readFileSync(path)).position).toEqual(preset.position);
});

test('a generator that reports another save path is rejected before preset post-processing', async () => {
    const { root, generator } = freshSdkRoot();
    writeFileSync(generator, "export async function generateSave() { return 'engine/data/players/main/presetfresh.sav'; }\n");
    await expect(applyPreset('PresetFresh', preset, { root })).rejects.toThrow('generateSave wrote an unexpected path');
});

// A Waterfall stage 5 fixture starts as live MoreHaggis logged out: Prayer 47 with 6 points left.
test('a preset sets current levels below the base and keeps the save CRC', () => {
    const data = createSaveData({ skills: { Prayer: 47, Attack: 40 } } as never);
    const save = parsePracticeSave(presetCurrentLevels(data, { Prayer: 6, hitpoints: 4 }));
    expect(save.skills[5]!.level).toBe(6);
    expect(save.skills[3]!.level).toBe(4);
    expect(save.skills[0]!.level).toBe(40);
    expect(save.skills[5]!.xp).toBe(parsePracticeSave(data).skills[5]!.xp);
    expect(() => presetCurrentLevels(data, { Prayer: 48 })).toThrow(/outside 0-47/);
    expect(() => presetCurrentLevels(data, { Hitpoints: 0 })).toThrow(/outside/);
    expect(() => presetCurrentLevels(data, { Sailing: 1 })).toThrow(/unknown skill/);
});

test('a preset writes the two quiet squares and keeps the save CRC', () => {
    const data = createSaveData({ position: { x: 3130, z: 3771 } } as never);
    const save = presetQuietSquares(data, [{ x: 3112, z: 3767 }, { x: 3123, z: 3771 }]), at = data.length - 16;
    const corner = (i: number) => { const c = save.readInt32BE(at + 1 + i * 4); return [(c >> 14) & 0x3fff, c & 0x3fff]; };
    expect(save.length).toBe(data.length + 8);
    expect([save.readUInt8(at), corner(0), corner(1), save.readUInt16BE(at + 9)]).toEqual([2, [3102, 3757], [3113, 3761], 1_000]);
    expect(save.readUInt32BE(save.length - 4)).toBe(Bun.hash.crc32(save.subarray(0, -4)) >>> 0);
});

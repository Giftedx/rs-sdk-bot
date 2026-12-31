import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createSaveData, Skills } from '../../../../vendor/rs-sdk/sdk/test/utils/save-generator';
import { isLiteRunning } from '../lite';
import { rsSdkRoot } from '../paths';
import type { SaveConfig } from '../preset-types';

export function preparePresetDirectory(root = rsSdkRoot()): string {
    const dir = resolve(realpathSync(root), 'server/engine/data/players/main');
    // The generator chooses its engine directory by existence, so a fresh checkout needs the canonical parent first.
    mkdirSync(dir, { recursive: true });
    return dir;
}

// Sets the current level of each named skill in a generated save. Skill i keeps 4 XP bytes and then its current-level
// byte at 32 + 5i, after the 28-byte header (the layout of fleet-player-save.ts setPracticeSkills); the last 4 bytes are
// the CRC32 of the body. A current level above the base, or Hitpoints at 0, is refused.
export function presetCurrentLevels(save: Uint8Array, current: Readonly<Record<string, number>>): Buffer {
    const b = Buffer.from(save);
    for (const [name, level] of Object.entries(current)) {
        const i = (Skills as Record<string, number>)[name.toUpperCase()];
        if (i === undefined) throw new Error(`preset current level: unknown skill ${name}`);
        const base = b.readUInt8(32 + i * 5);
        if (!Number.isSafeInteger(level) || level < (i === Skills.HITPOINTS ? 1 : 0) || level > base) {
            throw new Error(`preset current level: ${name} ${level} is outside 0-${base}`);
        }
        b.writeUInt8(level, 32 + i * 5);
    }
    b.writeUInt32BE(Bun.hash.crc32(b.subarray(0, -4)) >>> 0, b.length - 4);
    return b;
}

// Writes the quiet squares of a generated save. It ends with the count of squares (0), 2 bytes of their age, the chat byte, 8 bytes of the
// last login and the CRC32. Each square is the packed coordinate of its south-west tile, 10 tiles from the centre (Player.ts updateAfkZones).
export function presetQuietSquares(save: Uint8Array, quiet: NonNullable<SaveConfig['quiet']>): Buffer {
    const b = Buffer.from(save), at = b.length - 16;
    if (b.readUInt8(at) !== 0) throw new Error('preset quiet squares: the save holds squares');
    const zones = Buffer.alloc(11);
    zones.writeUInt8(2, 0);
    quiet.forEach((c, i) => zones.writeInt32BE((c.z - 10) | ((c.x - 10) << 14), 1 + i * 4));
    zones.writeUInt16BE(1_000, 9);
    const out = Buffer.concat([b.subarray(0, at), zones, b.subarray(at + 3)]);
    out.writeUInt32BE(Bun.hash.crc32(out.subarray(0, -4)) >>> 0, out.length - 4);
    return out;
}

// The engine writes the save on logout, so a preset written while logged in is lost.
export async function applyPreset(name: string, preset: SaveConfig, options: { root?: string } = {}): Promise<string> {
    if (isLiteRunning(name)) throw new Error(`bot ${name} is logged in`);
    if (options.root === undefined) {
        const root = realpathSync(rsSdkRoot());
        const expected = resolve(preparePresetDirectory(root), `${name.toLowerCase()}.sav`);
        let data: Uint8Array = createSaveData(preset as never);
        if (preset.current) data = presetCurrentLevels(data, preset.current);
        if (preset.quiet) data = presetQuietSquares(data, preset.quiet);
        writeFileSync(expected, data);
        return expected;
    }
    const root = realpathSync(options.root);
    const expected = resolve(preparePresetDirectory(root), `${name.toLowerCase()}.sav`);
    const code = `import { generateSave } from './sdk/test/utils/save-generator.ts';
const p = await generateSave(process.env.BOT_NAME, JSON.parse(process.env.PRESET));
console.log('SAVE=' + p);`;
    const r = Bun.spawnSync(['bun', '-e', code], {
        cwd: root,
        env: { ...process.env, BOT_NAME: name, PRESET: JSON.stringify(preset) },
        stdout: 'pipe',
        stderr: 'pipe',
        windowsHide: true,
    });
    const out = r.stdout.toString();
    const m = out.match(/SAVE=(.+)/);
    if (r.exitCode !== 0 || !m) throw new Error(`generateSave failed for ${name}: ${r.stderr.toString()}${out}`);
    const path = resolve(root, m[1]!.trim());
    if (path !== expected || !existsSync(expected)) throw new Error(`generateSave wrote an unexpected path for ${name}: ${path}, expected ${expected}`);
    if (preset.current) writeFileSync(path, presetCurrentLevels(readFileSync(path), preset.current));
    if (preset.quiet) writeFileSync(path, presetQuietSquares(readFileSync(path), preset.quiet));
    return path;
}

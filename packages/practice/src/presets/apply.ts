import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { withIronmanBlock } from '../../../core/src/player-save';
import { createSaveData, Skills } from '../../../../vendor/rs-sdk/sdk/test/utils/save-generator';
import { isLiteRunning } from '../lite';
import { rsSdkRoot } from '../paths';
import { extendVarps, extendVarpsBytes } from '../presets-mm';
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

// The engine writes the save on logout, so a preset written while logged in is lost.
// Proof only: a version 6 preset save as version 10 with an untouched Iron Man block, so the server loads it eligible.
export function ironmanSave(b: Buffer): Buffer {
    const body = b.subarray(0, b.length - 4);
    let at = -1, count = 0;
    for (let i = 4; i + 2 + 309 * 4 <= body.length; i++) {
        const n = body.readUInt16BE(i);
        if (n >= 309 && n < 1000 && i + 2 + n * 4 <= body.length && body.readInt32BE(i + 2 + 281 * 4) === 1000) { at = i; count = n; break; }
    }
    if (at < 0) throw new Error('proof: no varp block');
    const pairs: number[] = [];
    let n = 0;
    for (let k = 0; k < count; k++) {
        let v = body.readInt32BE(at + 2 + k * 4) >>> 0;
        if (!v) continue;
        n++;
        pairs.push(k >> 8, k & 255);
        for (const s of [28, 21, 14, 7]) if (v >>> s) pairs.push(((v >>> s) & 127) | 128);
        pairs.push(v & 127);
    }
    const head = Buffer.from(body.subarray(0, at));
    head.writeUInt16BE(10, 2);
    const vars = Buffer.from([n >> 8, n & 255, ...pairs]);
    const tail = Buffer.alloc(2 + 21 * 4 + 8 + 21 * 8);
    tail.writeBigInt64BE(6_000_000n, 2 + 21 * 4);
    const raw = Buffer.concat([head, vars, body.subarray(at + 2 + count * 4), tail, Buffer.alloc(4)]);
    raw.writeUInt32BE(Bun.hash.crc32(raw.subarray(0, -4)) >>> 0, raw.length - 4);
    return Buffer.from(withIronmanBlock(raw));
}

export async function applyPreset(name: string, preset: SaveConfig, options: { root?: string } = {}): Promise<string> {
    if (isLiteRunning(name)) throw new Error(`bot ${name} is logged in`);
    const needsExtendedVarps = !!preset.varps && Object.keys(preset.varps).some(k => Number(k) >= 309);
    if (options.root === undefined) {
        const root = realpathSync(rsSdkRoot());
        const expected = resolve(preparePresetDirectory(root), `${name.toLowerCase()}.sav`);
        let data: Uint8Array = createSaveData(preset as never);
        if (needsExtendedVarps) data = extendVarpsBytes(Buffer.from(data), preset.varps!, expected);
        if (preset.current) data = presetCurrentLevels(data, preset.current);
        writeFileSync(expected, ironmanSave(Buffer.from(data)));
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
    // The generator keeps varps 0-308 only; higher ids (Monkey Madness 365-374) are written here.
    if (needsExtendedVarps) extendVarps(path, preset.varps!);
    if (preset.current) writeFileSync(path, presetCurrentLevels(readFileSync(path), preset.current));
    return path;
}

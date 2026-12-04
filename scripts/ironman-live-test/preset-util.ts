// Applies practice presets to account save files and copies saves between accounts for the strict Ironman practice
// runs.

import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { applyPreset, preparePresetDirectory } from '../../packages/practice/src/presets';
import type { SaveConfig } from '../../packages/practice/src/preset-types';

export { applyPreset, preparePresetDirectory, type SaveConfig };

const ACCOUNT_RE = /^[a-zA-Z0-9]{1,12}$/;

export function accountSavePath(account: string): string {
    if (!ACCOUNT_RE.test(account)) {
        throw new Error(`Invalid practice account name "${account}" (expected 1-12 alphanumeric chars)`);
    }
    return join(preparePresetDirectory(), `${account.toLowerCase()}.sav`);
}

export async function applyPresetFromFile(account: string, presetJsonPath: string): Promise<string> {
    const absPath = resolve(presetJsonPath);
    if (!existsSync(absPath)) {
        throw new Error(`Preset JSON not found: ${absPath}`);
    }
    const raw = readFileSync(absPath, 'utf8');
    let preset: SaveConfig;
    try {
        preset = JSON.parse(raw) as SaveConfig;
    } catch (err) {
        throw new Error(`Invalid JSON in preset ${absPath}: ${String(err)}`);
    }
    preparePresetDirectory();
    return applyPreset(account, preset);
}

export function copySaveToAccount(srcSavePath: string, account: string): string {
    const src = resolve(srcSavePath);
    if (!existsSync(src)) {
        throw new Error(`Resume save file not found: ${src}`);
    }
    const dest = accountSavePath(account);
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(src, dest);
    return dest;
}

export function copySaveFromAccount(account: string, destSavePath: string): string {
    const src = accountSavePath(account);
    if (!existsSync(src)) {
        throw new Error(`Account save file missing after run: ${src}`);
    }
    const dest = resolve(destSavePath);
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(src, dest);
    return dest;
}

export function removeAccountSave(account: string): void {
    rmSync(accountSavePath(account), { force: true });
}

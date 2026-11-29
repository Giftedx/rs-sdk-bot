// Memoized reader over knowledge/banks.json (isolated so closure tracking excludes unrelated catalogs).
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import type { BankRecord } from './banks';

const ROOT = resolve(import.meta.dir, '..', '..', '..');

let cachedBanks: readonly BankRecord[] | undefined;
let cachedOpenBanks: readonly BankRecord[] | undefined;

export function clearBanksCatalogCache(): void {
    cachedBanks = undefined;
    cachedOpenBanks = undefined;
}

export function loadBanks(): readonly BankRecord[] {
    return cachedBanks ??= JSON.parse(readFileSync(join(ROOT, 'knowledge', 'banks.json'), 'utf8')) as BankRecord[];
}

export function openBanks(): readonly BankRecord[] {
    return cachedOpenBanks ??= loadBanks().filter(b => b.requires.some(r => r.length === 0));
}

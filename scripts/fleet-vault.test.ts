import { describe, expect, test } from 'bun:test';
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';
import { readEntry, unseal } from '../packages/core/src/fleet-vault';
import { putNames, unsavedLines, USAGE } from './fleet-vault';

const OLD = 'SERVER=rs-sdk-demo.fly.dev\nPASSWORD=oldPass111\n';
const NEW = 'SERVER=rs-sdk-demo.fly.dev\nPASSWORD=newPass222\n';

function setup() {
    const d = mkdtempSync(join(tmpdir(), 'vault-cli-'));
    const botsDir = join(d, 'bots'), dir = join(d, 'vault');
    const writeEnv = (name: string, text: string) => { mkdirSync(join(botsDir, name), { recursive: true }); writeFileSync(join(botsDir, name, 'bot.env'), text); };
    const here = (n: string) => existsSync(join(botsDir, n, 'bot.env'));
    return { botsDir, dir, writeEnv, here };
}

describe('fleet-vault put', () => {
    const key = randomBytes(32);

    test('a differing entry is kept and reported by name without credentials, unless --replace', () => {
        const s = setup();
        s.writeEnv('Fatstack', OLD);
        expect(putNames(['Fatstack'], key, { ...s, log: () => {} })).toEqual({ sealed: 1 });
        s.writeEnv('Fatstack', NEW);
        const lines: string[] = [];
        expect(putNames(['Fatstack'], key, { ...s, log: l => lines.push(l) })).toEqual({ differs: 1 });
        expect(unseal(readEntry('Fatstack', s.dir)!, key)).toBe(OLD);
        expect(lines.join('\n')).toContain('Fatstack');
        expect(lines.join('\n')).toContain('--replace');
        expect(lines.join('\n')).not.toMatch(/Pass111|Pass222/);

        expect(putNames(['Fatstack'], key, { ...s, replace: true, log: () => {} })).toEqual({ sealed: 1 });
        expect(unseal(readEntry('Fatstack', s.dir)!, key)).toBe(NEW);
    });

    test('an account with no bot.env here is skipped', () => {
        const s = setup();
        const lines: string[] = [];
        expect(putNames(['Nobody'], key, { ...s, log: l => lines.push(l) })).toEqual({ 'no bot.env here': 1 });
        expect(lines).toEqual(['VAULT skip Nobody: no bot.env here']);
    });

    test('usage shows --replace', () => {
        expect(USAGE).toContain('--replace');
    });
});

test('status names each live account whose login is not in the vault, also one that is not in the fleet list', () => {
    expect(unsavedLines(['BestRun', 'Listed'], new Map([['listed', {}]]))).toEqual([
        'not listed     BestRun      bot.env=yes vault=no',
        'VAULT 2 accounts have no copy of the login in the vault. If this disk fails and you have no other copy, they are lost. To seal them for the public fleet-data branch: bun scripts/fleet-vault.ts put BestRun Listed',
    ]);
    expect(unsavedLines([], new Map())).toEqual(['VAULT each live account of this PC has its login in the vault']);
    expect(unsavedLines(null, new Map())).toEqual(['VAULT not known which logins are not in it: this checkout has no fleet-data folder']);
});

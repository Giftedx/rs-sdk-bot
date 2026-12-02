import { expect, test } from 'bun:test';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

test('with FLEET_SEED an account password is the same in every session and differs per account', async () => {
    const { accountPassword } = await import('./fleet');
    const a = accountPassword('CloudOne', 'rs-sdk-demo.fly.dev', 'seed-1');
    expect(a).toBe(accountPassword('cloudone', 'RS-SDK-DEMO.FLY.DEV', 'seed-1'));
    expect(a).toHaveLength(20);
    expect(a).not.toBe(accountPassword('CloudTwo', 'rs-sdk-demo.fly.dev', 'seed-1'));
    expect(a).not.toBe(accountPassword('CloudOne', 'rs-sdk-demo.fly.dev', 'seed-2'));
    expect(accountPassword('X', 's', '')).not.toBe(accountPassword('X', 's', ''));
});

test('createAccount writes bot.env with restricted 0o600 permissions', async () => {
    const { createAccount } = await import('./fleet');
    const dir = mkdtempSync(join(tmpdir(), 'fleet-env-mode-'));
    try {
        const calls: { file: unknown; options: unknown }[] = [];
        const acctDir = createAccount('TestBot1', 'localhost:8888', {
            botsDir: dir,
            writeFile: ((file: any, data: any, options?: any) => {
                calls.push({ file, options });
                return writeFileSync(file, data, options);
            }) as typeof writeFileSync,
        });
        const envFile = join(acctDir, 'bot.env');
        expect(calls).toHaveLength(1);
        expect(calls[0]!.file).toBe(envFile);
        expect(calls[0]!.options).toEqual({ mode: 0o600 });
        const content = readFileSync(envFile, 'utf8');
        expect(content).toMatch(/^SERVER=localhost:8888\nPASSWORD=[A-Za-z0-9_-]{20}\n$/);
        if (process.platform !== 'win32') {
            expect(statSync(envFile).mode & 0o777).toBe(0o600);
        }
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
});

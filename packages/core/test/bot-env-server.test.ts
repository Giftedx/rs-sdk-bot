import { expect, test } from 'bun:test';
import { serverFromEnv, serverLineOf } from '../src/bot-env-server';
import { serverOf } from '../src/fleet-vault';

// bot.env texts that each caller of the SERVER line can meet: missing, empty, padded, mixed case, CRLF, a later line.
const ENVS = [
    'PASSWORD=x\n',
    'SERVER=\nPASSWORD=x\n',
    'SERVER=   \n',
    'SERVER= rs-sdk-demo.fly.dev \nPASSWORD=x\n',
    'SERVER=RS-SDK.MaxBittker.com\r\nPASSWORD=x\r\n',
    'USERNAME=a\nSERVER=localhost:8890\n',
    'SERVER=127.0.0.1:8888',
    'XSERVER=evil\nPASSWORD=x\n',
];
const RAW = /^SERVER=(.*)$/m;

// Each caller's own expression before it read the shared parse. The new form must give the same value for every text.
const callers: [string, (env: string) => unknown, (env: string) => unknown][] = [
    ['bot/rules.ts and cargo.ts cargoAccountServer', env => env.match(RAW)?.[1]?.trim() || 'localhost:8888', env => serverFromEnv(env)],
    ['tradeguard.ts readBotServer', env => (env.match(RAW)?.[1]?.trim() || 'localhost:8888').toLowerCase(), env => serverFromEnv(env).toLowerCase()],
    ['fleet-vault.ts serverOf (before its validity check)', env => env.match(RAW)?.[1]?.trim().toLowerCase(), env => serverLineOf(env)?.toLowerCase()],
    ['specialist-supply.ts holder server and scripts/ranged-live-prep.ts', env => (env.match(RAW)?.[1] ?? '').trim(), env => serverLineOf(env) ?? ''],
    ['scripts/pvp-relog-combat.ts readBotEnvCredentials', env => env.match(RAW)?.[1]?.trim() ?? '127.0.0.1:8888', env => serverLineOf(env) ?? '127.0.0.1:8888'],
];

test('each caller of the shared SERVER parse keeps its own default and case', () => {
    for (const [name, before, after] of callers) {
        for (const env of ENVS) expect({ name, env, value: after(env) }).toEqual({ name, env, value: before(env) });
    }
    expect(serverLineOf('SERVER=\n')).toBe('');
    expect(serverLineOf('PASSWORD=x\n')).toBeUndefined();
    expect(serverFromEnv('SERVER=\n')).toBe('localhost:8888');
});

test('fleet-vault serverOf lower-cases the SERVER line and refuses a missing, empty or invalid one', () => {
    expect(serverOf('SERVER= RS-SDK-Demo.fly.dev \n')).toBe('rs-sdk-demo.fly.dev');
    expect(serverOf('SERVER=localhost:8888\r\nPASSWORD=x\r\n')).toBe('localhost:8888');
    for (const env of ['PASSWORD=x\n', 'SERVER=\n', 'SERVER=   \n', 'SERVER=bad host!\n']) expect(() => serverOf(env)).toThrow('fleet vault: bot.env has no valid SERVER');
});

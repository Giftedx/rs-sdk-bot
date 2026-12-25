import { randomUUID } from 'node:crypto';
import { rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { serverFromEnv } from '../../core/src/bot';
import { fleet, floorGB, freeGB } from '../../core/src/heavy-admission';
import { simBotsDir, simRoot } from '../../core/src/practice-paths';
import { canBind } from './ports';
import { playerSavePath } from './save-library';
import { cleanupMarketDb, PROOF_TICK_MS, startStack, type Stack, type StackOptions } from './stack';

const REPO_ROOT = resolve(import.meta.dir, '../../..');

export type ProofPorts = { engine: number; gateway: number; management: number; tcp: number };
export type ProofEnv = Record<string, string> & {
    AGENT_PORT: string;
    GATEWAY_URL: string;
    WEB_MANAGEMENT_PORT: string;
    NODE_PORT: string;
    GE_DATABASE: string;
    ENGINE_MANAGEMENT_URL?: string;
};
export type ProofEndpoints = ReturnType<typeof proofEndpointsFor>;

export function proofMarketDatabase(instance: string, root: string = REPO_ROOT): string {
    return join(simRoot(root), 'market', `market-${instance}.sqlite`);
}

/** Validates and constructs isolated localhost ports and environment variables for a named proof stack prefix. */
export function proofEndpointsFor(
    prefix: string,
    ports: ProofPorts,
    instance: string,
    opts: { includeManagementUrl?: boolean; root?: string } = {},
) {
    const instancePattern = new RegExp(`^${prefix}-[a-z0-9-]{1,${Math.max(1, 31 - prefix.length)}}$`);
    if (
        !ports ||
        ![ports.engine, ports.gateway, ports.management, ports.tcp].every(
            p => Number.isSafeInteger(p) && p >= 1024 && p <= 65535 && p !== 8888 && p !== 7780 && p !== 8898 && p !== 43594,
        ) ||
        new Set([ports.engine, ports.gateway, ports.management, ports.tcp]).size !== 4 ||
        !instancePattern.test(instance)
    ) {
        throw Error('owned practice endpoints required');
    }
    const server = `127.0.0.1:${ports.engine}`;
    const gateway = `ws://127.0.0.1:${ports.gateway}`;
    const env = {
        AGENT_PORT: String(ports.gateway),
        GATEWAY_URL: `http://127.0.0.1:${ports.gateway}`,
        WEB_MANAGEMENT_PORT: String(ports.management),
        ...(opts.includeManagementUrl ? { ENGINE_MANAGEMENT_URL: `http://127.0.0.1:${ports.management}` } : {}),
        NODE_PORT: String(ports.tcp),
        GE_DATABASE: proofMarketDatabase(instance, opts.root),
    } as ProofEnv;
    return { ports: { ...ports }, instance, server, gateway, env };
}

/** Finds four consecutive free loopback ports and builds isolated endpoints for a named proof stack prefix. */
export function selectProofEndpoints(
    prefix: string,
    bind: typeof canBind = canBind,
    random: () => number = Math.random,
    opts: { includeManagementUrl?: boolean; root?: string } = {},
) {
    for (let i = 0; i < 100; i++) {
        const engine = 20000 + Math.floor(random() * 20000);
        const gateway = engine + 1;
        const management = engine + 2;
        const tcp = engine + 3;
        if ([engine, gateway, management, tcp].every(bind)) {
            return proofEndpointsFor(
                prefix,
                { engine, gateway, management, tcp },
                `${prefix}-` + randomUUID().replaceAll('-', '').slice(0, 20),
                opts,
            );
        }
    }
    throw Error('owned practice ports unavailable');
}

/** Rewrites a fresh localhost(:8888) practice bot.env to point at the isolated proof endpoints. */
export function proofAccountEnv(text: string, p: ProofEndpoints, opts: { allowBareLocalhost?: boolean } = {}) {
    const serverRe = opts.allowBareLocalhost ? /^SERVER=localhost(?::8888)?\r?$/m : /^SERVER=localhost:8888\r?$/m;
    const servers = text.match(/^SERVER=.*$/gm) ?? [];
    const gateways = text.match(/^GATEWAY_URL=.*$/gm) ?? [];
    if (
        servers.length !== 1 ||
        !serverRe.test(servers[0]!) ||
        (!opts.allowBareLocalhost && gateways.length !== 1) ||
        gateways.some(line => !/^GATEWAY_URL=ws:\/\/localhost:7780\r?$/.test(line))
    ) {
        throw Error('new practice account required');
    }
    const local = text.replace(/^SERVER=.*$/gm, `SERVER=${p.server}`);
    return gateways.length
        ? local.replace(/^GATEWAY_URL=.*$/gm, `GATEWAY_URL=${p.gateway}`)
        : `${local.trimEnd()}\nGATEWAY_URL=${p.gateway}\n`;
}

export function cleanupProofAccount(name: string, root: string = REPO_ROOT): void {
    rmSync(join(simBotsDir(root), name), { recursive: true, force: true });
    rmSync(playerSavePath(name), { force: true });
}

export interface IsolatedProofStackOptions {
    endpoints?: ProofEndpoints;
    ports?: ProofPorts;
    instance?: string;
    tickMs?: number;
    xpRate?: number;
    readyTimeoutMs?: number;
    gateway?: boolean;
    engineEnv?: Record<string, string>;
    enginePreload?: StackOptions['enginePreload'];
    lockstep?: StackOptions['lockstep'];
    portWaitMs?: number;
    preserveDb?: boolean;
    accounts?: readonly string[];
    includeManagementUrl?: boolean;
    bind?: typeof canBind;
    random?: () => number;
    root?: string;
    start?: (opts: StackOptions) => ReturnType<typeof startStack>;
}

export interface IsolatedProofStack extends Stack {
    endpoints: ProofEndpoints;
    trackAccount(name: string): void;
}

/**
 * Starts an isolated practice stack using StackOptions.engineEnv (never mutating process.env),
 * gateway disabled unless requested, BUILD_LIVE_RELOAD/BUILD_STARTUP disabled, and automatic
 * cleanup of isolated SQLite files and tracked ephemeral saves/bot directories on stop().
 */
export async function createIsolatedProofStack(
    prefix: string,
    opts: IsolatedProofStackOptions = {},
): Promise<IsolatedProofStack> {
    const root = opts.root ?? REPO_ROOT;
    const endpoints = opts.endpoints
        ?? (opts.ports && opts.instance
            ? proofEndpointsFor(prefix, opts.ports, opts.instance, { includeManagementUrl: opts.includeManagementUrl, root })
            : selectProofEndpoints(prefix, opts.bind, opts.random, { includeManagementUrl: opts.includeManagementUrl, root }));
    const accounts = new Set<string>(opts.accounts ?? []);
    const stackOpts: StackOptions = {
        ports: { engine: endpoints.ports.engine, gateway: endpoints.ports.gateway },
        instance: endpoints.instance,
        tickMs: opts.tickMs ?? PROOF_TICK_MS,
        ...(opts.xpRate !== undefined ? { xpRate: opts.xpRate } : {}),
        readyTimeoutMs: opts.readyTimeoutMs ?? 60_000,
        gateway: opts.gateway ?? false,
        ...(opts.lockstep ? { lockstep: opts.lockstep } : {}),
        ...(opts.portWaitMs !== undefined ? { portWaitMs: opts.portWaitMs } : {}),
        ...(opts.preserveDb ? { preserveDb: true } : {}),
        ...(opts.enginePreload ? { enginePreload: opts.enginePreload } : {}),
        engineEnv: {
            WEB_MANAGEMENT_PORT: endpoints.env.WEB_MANAGEMENT_PORT!,
            NODE_PORT: endpoints.env.NODE_PORT!,
            GE_DATABASE: endpoints.env.GE_DATABASE!,
            BUILD_LIVE_RELOAD: 'false',
            BUILD_STARTUP: 'false',
            ...(endpoints.env.ENGINE_MANAGEMENT_URL ? { ENGINE_MANAGEMENT_URL: endpoints.env.ENGINE_MANAGEMENT_URL } : {}),
            ...(opts.gateway ? { AGENT_PORT: endpoints.env.AGENT_PORT! } : {}),
            ...opts.engineEnv,
        },
    };
    let stack: Stack;
    try {
        stack = await (opts.start ?? startStack)(stackOpts);
    } catch (err) {
        if (!opts.preserveDb) cleanupMarketDb(endpoints.env.GE_DATABASE);
        for (const a of accounts) cleanupProofAccount(a, root);
        throw err;
    }
    return {
        endpoints,
        logs: stack.logs,
        trackAccount(name: string) { accounts.add(name); },
        async stop() {
            try {
                await stack.stop();
            } finally {
                if (!opts.preserveDb) cleanupMarketDb(endpoints.env.GE_DATABASE);
                for (const a of accounts) cleanupProofAccount(a, root);
            }
        },
    };
}

/** Validates and constructs isolated localhost ports and environment variables for an owned practice GE/shop stack. */
export function geProofEndpoints(ports: ProofPorts, instance: string) {
    const base = proofEndpointsFor('ge', ports, instance);
    return {
        ...base,
        env: {
            ...base.env,
            GE_PROOF_ENGINE: String(ports.engine),
            GE_PROOF_GATEWAY: String(ports.gateway),
            GE_PROOF_INSTANCE: instance,
        } as ProofEnv & { GE_PROOF_ENGINE: string; GE_PROOF_GATEWAY: string; GE_PROOF_INSTANCE: string },
    };
}

/** Finds four consecutive free loopback ports and builds isolated endpoints for a practice proof instance. */
export function selectGeProofEndpoints(bind: typeof canBind = canBind, random: () => number = Math.random) {
    for (let i = 0; i < 100; i++) {
        const engine = 20000 + Math.floor(random() * 20000);
        const ports = { engine, gateway: engine + 1, management: engine + 2, tcp: engine + 3 };
        if (Object.values(ports).every(bind)) {
            return geProofEndpoints(ports, 'ge-' + randomUUID().replaceAll('-', '').slice(0, 20));
        }
    }
    throw Error('owned practice ports unavailable');
}

/** Asserts that a bot.env file targets the isolated proof stack specified by the proof environment variables. */
export function assertGeProofAccount(text: string, env: Record<string, string | undefined> = process.env) {
    const p = geProofEndpoints(
        {
            engine: Number(env.GE_PROOF_ENGINE),
            gateway: Number(env.GE_PROOF_GATEWAY),
            management: Number(env.WEB_MANAGEMENT_PORT),
            tcp: Number(env.NODE_PORT),
        },
        env.GE_PROOF_INSTANCE ?? '',
    );
    if (serverFromEnv(text) !== p.server || text.match(/^GATEWAY_URL=(.*)$/m)?.[1]?.trim() !== p.gateway) {
        throw Error('owned practice account required');
    }
    return p.server;
}

/** Rewrites a fresh localhost:8888 practice bot.env to point at the isolated proof endpoints. */
export function geProofAccountEnv(text: string, p: ProofEndpoints) {
    return proofAccountEnv(text, p);
}

/** Starts an isolated practice stack with the proof endpoint environment variables, without mutating process.env. */
export async function startGeProofStack(
    p: ProofEndpoints,
    start: (opts: StackOptions) => ReturnType<typeof startStack> = startStack,
    opts: { preserveDb?: boolean } = {},
) {
    return createIsolatedProofStack('ge', { endpoints: p, tickMs: 150, readyTimeoutMs: 60_000, preserveDb: opts.preserveDb, start });
}

// One low free-memory sample between two child runs must not stop a proof that has headroom at the next check.
// Only a floor breach that lasts the whole bounded wait stops the proof.
export const HEADROOM_WAIT_MS = 60000;

export function proofFloorGB(floorGb: number, root: string = REPO_ROOT): number {
    const live = fleet(root);
    return Math.max(floorGb, floorGB(root) + (live?.reserveGB ?? 0));
}

/** Polls free system memory until it meets floorGb or the bounded wait window expires. */
export async function waitFreeMemory(
    floorGb: number,
    read: () => number = freeGB,
    pause: (ms: number) => Promise<unknown> = ms => Bun.sleep(ms),
    waitMs = HEADROOM_WAIT_MS,
) {
    let free = read();
    for (let waited = 0; free < floorGb && waited < waitMs; waited += 250) {
        await pause(250);
        free = read();
    }
    return free;
}

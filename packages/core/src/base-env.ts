// Captures the real process environment before host.ts installs its per-bot Proxy overlay on `process.env`.
export const BASE_PROCESS_ENV: Record<string, string | undefined> = process.env;

export function baseProcessEnv(): Record<string, string | undefined> {
    return BASE_PROCESS_ENV;
}

const EXPLICIT_STRIPPED_ENV = new Set(['FLEET_VAULT_KEY', 'FLEET_SEED']);
const SECRET_ENV_RE = /(?:TOKEN|SECRET|KEY)/i;

/** Returns a shallow copy of `env` without vault keys, fleet seeds, or token/secret/key variables. */
export function stripSensitiveEnv(env: Record<string, string | undefined>): Record<string, string | undefined> {
    const out: Record<string, string | undefined> = {};
    for (const [key, value] of Object.entries(env)) {
        if (EXPLICIT_STRIPPED_ENV.has(key) || SECRET_ENV_RE.test(key)) continue;
        out[key] = value;
    }
    return out;
}

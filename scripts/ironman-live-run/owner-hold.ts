// Checks account names, stop files and the reserved Ironman assignment before a live launch.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isFleetAccountName, matchesLogin } from '../../packages/core/src/account-name';
import { findStopFile } from '../../packages/core/src/practice-paths';
import { loadOwners, type Owner } from '../../packages/core/src/fleet';
import { LIVE_SERVER } from '../../packages/core/src/websocket-proxy';

const reserved = 'IronKilt';
const script = 'scripts/ironman-live-run/live-runner.ts';
const root = resolve(import.meta.dir, '../..');
const config = resolve(root, 'swarm.json');

function stopped(flag: string): string | null {
    const active = findStopFile(flag, root);
    if (active) return active;
    // An interrupted chain can leave an owner hold in the legacy hand-off path.
    const name = matchesLogin(flag, reserved) ? reserved : flag;
    const held = resolve(root, '.practice', 'ironman-live-run', 'stop-' + name + '.held');
    return existsSync(held) ? held : null;
}

// Both live entry points must check the same identities they pass to the worker.
export function livePair(args: readonly string[]) {
    const name = (flag: string, fallback: string) => {
        const i = args.indexOf(flag);
        if (i !== args.lastIndexOf(flag) || args.some(a => a.startsWith(flag + '='))) throw Error('Expected one ' + flag + ' <name>');
        const value = i < 0 ? fallback : args[i + 1];
        if (!isFleetAccountName(value)) throw Error('Invalid account name for ' + flag);
        return value;
    };
    const pair = { account: name('--account', 'IrnBru'), alt: name('--alt', 'Mightyrod') };
    return args.includes('--arrav-alt') ? { ...pair, arravAlt: name('--arrav-alt', '') } : pair;
}

// The partner a stage logs in: none, the run's --alt, or for the Shield of Arrav stage the --arrav-alt when given.
// The Arrav helper does the Phoenix side once, so a helper that finished the quest cannot serve a second main.
export function stageAlt(stage: { needsAlt?: boolean; altRole?: 'arrav' }, alt: string, arravAlt?: string): string | undefined {
    if (!stage.needsAlt) return undefined;
    return stage.altRole === 'arrav' && arravAlt ? arravAlt : alt;
}

// Read on each launch and stage boundary. A controller may pause a run during prewarm or retry.
export function liveHold(account: string, alt?: string,
    readConfig: () => string = () => readFileSync(config, 'utf8'),
    stop: (flag: string) => string | null = stopped,
    owner: (account: string) => Owner | undefined = a => loadOwners().get(a.toLowerCase())): string | null {
    const names = alt ? [account, alt] : [account];
    for (const flag of ['all', 'swarm', 'ironman-chain', ...names]) {
        const file = stop(flag);
        if (file) return 'stop file present at ' + file;
    }
    if (names.some(n => matchesLogin(n, reserved))) {
        try {
            const { jobs } = JSON.parse(readConfig());
            const rows = jobs.filter((j: { account?: unknown }) => matchesLogin(j.account, reserved));
            if (!(rows.length === 1 && rows[0].script === script && rows[0].enabled === true)) {
                return reserved + ' held: expected one enabled live-runner assignment in swarm.json';
            }
        } catch {
            return reserved + ' held: cannot read the live assignment in swarm.json';
        }
        // Session recovery visits only accounts in the fleet owner list. An unlisted account that drops stays held.
        let own: Owner | undefined;
        try { own = owner(reserved); } catch { return reserved + ' held: cannot read the fleet owner list'; }
        if (own?.side !== 'local' || own.server !== LIVE_SERVER.toLowerCase()) {
            return reserved + ' held: not a local ' + LIVE_SERVER + ' account in the fleet owner list'
                + ' (bun scripts/ironman-live-run/register-owner.ts --account ' + reserved + ')';
        }
    }
    return null;
}

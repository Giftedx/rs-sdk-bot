// Checks account names, stop files and the reserved Ironman assignment before a live launch.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { isFleetAccountName, matchesLogin } from '../../packages/core/src/account-name';
import { findStopFile, resolveBotEnvPath } from '../../packages/core/src/practice-paths';
import { loadOwners, mySide, type Owner } from '../../packages/core/src/fleet';
import { LIVE_SERVER } from '../../packages/core/src/websocket-proxy';

const reserved = 'IronKilt';
const script = 'scripts/ironman-live-run/live-runner.ts';
const root = resolve(import.meta.dir, '../..');
const config = resolve(root, 'swarm.json');

/** The stop file that holds `flag` under `base`: a live stop file, or an owner hold in the hand-off path (`stop-<name>.held`). */
export function stopped(flag: string, base = root): string | null {
    const active = findStopFile(flag, base);
    if (active) return active;
    // An interrupted chain can leave an owner hold in the legacy hand-off path.
    const name = matchesLogin(flag, reserved) ? reserved : flag;
    const held = resolve(base, '.practice', 'ironman-live-run', 'stop-' + name + '.held');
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

export interface PartnerClaimDeps {
    server: (name: string) => string | Promise<string>;
    side: () => string;
    refusal: (input: { account: string; server: string; side: string }) => Promise<string | undefined>;
    log: (line: string) => void;
}

const partnerClaimDeps: PartnerClaimDeps = {
    server: async name => (await import('../../packages/core/src/bot')).serverFromEnv(readFileSync(resolveBotEnvPath(name, root), 'utf8')),
    side: mySide,
    refusal: async input => (await import('../../packages/core/src/fleet-trade-claim')).fleetSwarmClaimRefusalAsync(root, input),
    log: line => console.log(line),
};

/**
 * Why a partner stage must not start, or undefined. The partner's fleet claim refuses a login with no recovery
 * (fleet-trade-claim.ts fleetSwarmClaimRefusalAsync) when its last session never confirmed its logout, and only an
 * authenticated session recovery clears that. A login of the main for the stage would then end in that refusal, and the
 * swarm retries a refused claim after a backoff: each retry is one more relog. A check that cannot read the claim
 * returns undefined, and the login itself decides.
 */
export async function partnerClaimHold(partner: string, deps: PartnerClaimDeps = partnerClaimDeps): Promise<string | undefined> {
    let refusal: string | undefined;
    try {
        refusal = await deps.refusal({ account: partner, server: await deps.server(partner), side: deps.side() });
    } catch (e) {
        deps.log(`[live-runner] PARTNER_CLAIM_CHECK ${partner} unknown: ${String(e).slice(0, 200)}`);
        return undefined;
    }
    // The text names no "fleet account claim held": the swarm reads that text as a claim that clears by itself.
    return refusal && `partner ${partner} needs a session recovery: ${refusal.replace(/^fleet (account|trade) claim /, 'its $1 claim is ')}`;
}

// The stages ahead whose partner the runner stages first: the current stage and the next `lookahead`.
export const PARTNER_PRESTAGE_LOOKAHEAD = 2;

export interface PartnerPrestage { stageId: string; alt: string; argv: string[] }

/**
 * The partner pre-stages to start before plan[idx] runs: each stage in plan[idx..idx+lookahead] with a partner and an
 * altPrep. argv is the script, the partner's name, then the altPrep flags.
 */
export function partnerPrestages(
    plan: readonly { id: string; needsAlt?: boolean; altRole?: 'arrav'; altPrep?: string }[],
    idx: number, alt: string, arravAlt?: string, lookahead = PARTNER_PRESTAGE_LOOKAHEAD,
): PartnerPrestage[] {
    const out: PartnerPrestage[] = [];
    for (const stage of plan.slice(Math.max(0, idx), Math.max(0, idx) + lookahead + 1)) {
        const partner = stageAlt(stage, alt, arravAlt);
        const [script, ...flags] = stage.altPrep?.trim().split(/\s+/) ?? [];
        if (partner && script) out.push({ stageId: stage.id, alt: partner, argv: [script, partner, ...flags] });
    }
    return out;
}

// A pre-stage prints this marker when the partner's bank lacks its kit (quest-hero.ts and quest-arrav.ts
// --prepare-helper).
export const PARTNER_KIT_MISSING = 'PARTNER_KIT_MISSING';
// A pre-stage prints this marker when the partner's quest state rules it out (quest-arrav.ts arravPartnerRefusals).
export const PARTNER_CANNOT_SERVE = 'PARTNER_CANNOT_SERVE';

/**
 * The partner's walk that has no route, when the pre-stage failed on the tile the walk started from: the stage's own
 * partner run starts on that tile and the same search gives the same answer (workers/src/logistics/walk.ts
 * noRouteResult). MoreHaggis plan-19-qp-free-early: Mightyrod had no route from 2782,3197 to Reldo in the pre-stage, and
 * the stage ran anyway: the main banked and logged out, then the partner failed on the same walk.
 */
export function prestageNoRoute(text: string): string | null {
    const walks = [...text.matchAll(/^WALK_NO_ROUTE (\{.*\})\s*$/gm)];
    const ends = [...text.matchAll(/^RESULT fail .*?\bat=(\d+),(\d+),(\d+)\b/gm)];
    if (!walks.length || !ends.length) return null;
    let walk: { from?: { x: number; z: number; level: number }; to?: { x: number; z: number; level: number } };
    try { walk = JSON.parse(walks[walks.length - 1]![1]!); } catch { return null; }
    const end = ends[ends.length - 1]!;
    const { from, to } = walk;
    if (!from || !to || `${from.x},${from.z},${from.level}` !== `${end[1]},${end[2]},${end[3]}`) return null;
    return `no route from ${from.x},${from.z},${from.level} to ${to.x},${to.z},${to.level}`;
}

/**
 * What a finished pre-stage means for its stage. A missing kit, a quest state that rules the partner out, or a walk
 * with no route from the partner's tile stops the run before the main account plays the first step of a stage the
 * partner cannot serve. Any other failure lets the stage run: the stage's own partner run banks and walks.
 */
export function prestageVerdict(code: number, text: string): { block: boolean; reason: string } {
    const kit = text.match(new RegExp(PARTNER_KIT_MISSING + ' (\\[[^\\]]*\\])'));
    if (kit) return { block: true, reason: 'partner kit missing ' + kit[1] };
    const refused = text.match(new RegExp(PARTNER_CANNOT_SERVE + ' (\\[[^\\]]*\\])'));
    if (refused) return { block: true, reason: 'partner cannot serve ' + refused[1] };
    const noRoute = code !== 0 ? prestageNoRoute(text) : null;
    if (noRoute) return { block: true, reason: 'partner ' + noRoute };
    if (code !== 0) return { block: false, reason: 'pre-stage exit ' + code + '; the stage stages the partner itself' };
    return { block: false, reason: 'partner staged' };
}

/** The env a stage gets from its finished pre-stage: its altPrepEnv only when the pre-stage passed. */
export function prestageStageEnv(stage: { altPrepEnv?: Readonly<Record<string, string>> }, code: number, text: string): Record<string, string> {
    // A helper waiting at the meet without a key still needs a trade. Only the prepared side-room helper matches the
    // practice start; exitTele=0 is valid because quest-hero.ts heroAssistExit/assistExit logs out cleanly at 2780,3198
    // after Grip without affecting the main account (live Mightyrod holds 0 law runes and stays staged at the slit).
    if (stage.altPrepEnv?.HERO_HELPER_ASSIST === '1' &&
        !/^RESULT ok .*hero-helper staged at=2780,3198 sideRoom=1 key=1 exitTele=[01]\b/m.test(text)) return {};
    return code === 0 && !prestageVerdict(code, text).block ? { ...stage.altPrepEnv } : {};
}

// Read on each launch and stage boundary. A controller may pause a run during prewarm or retry.
export function liveHold(account: string, alt?: string,
    readConfig: () => string = () => readFileSync(config, 'utf8'),
    stop: (flag: string) => string | null = flag => stopped(flag),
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

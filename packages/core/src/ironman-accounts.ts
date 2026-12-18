// The Iron Man run accounts and the one process that may log them in. This module imports nothing, so the brain, the
// swarm and the login path all read the same names without an import cycle.

/**
 * The Iron Man run accounts: the official run and the unofficial runs that rehearse it. The protection follows the
 * account, not the tool that logs it in.
 */
export const PROTECTED_IRONMAN_ACCOUNTS: ReadonlySet<string> = new Set(['morehaggis', 'haggisiron', 'ironkilt']);

/** True for a protected Iron Man account by its name alone, whatever the environment of the process. */
export function isProtectedIronmanName(account: string | undefined): boolean {
    return !!account && PROTECTED_IRONMAN_ACCOUNTS.has(account.trim().toLowerCase());
}

/**
 * The only entry script that may log a protected Iron Man account in to the live server: the Iron Man live-runner.
 * A pattern, not a path string: the release of a worker follows each path literal in its imports
 * (worker-release/closure.ts literalPaths), and every worker imports this module through its login.
 */
export const IRONMAN_LIVE_RUNNER_PATTERN = /(^|\/)scripts\/ironman-live-run\/live-runner\.ts$/;

/**
 * The account of the live-runner that started this process. live-runner.ts sets it before its first stage, and its
 * stage processes (run-module.ts, standalone route scripts, retry-safe-stop.ts) inherit it.
 */
export const IRONMAN_RUN_ACCOUNT_ENV = 'IRONMAN_RUN_ACCOUNT';

const normalPath = (path: string) => path.trim().replace(/\\/g, '/').toLowerCase();

/** True when the path (relative or absolute, either slash) names the Iron Man live-runner. */
export const isIronmanLiveRunner = (path: string | undefined): boolean => !!path && IRONMAN_LIVE_RUNNER_PATTERN.test(normalPath(path));

/** The entry script of this process: Bun.main. live-runner.ts replaces process.argv for its in-process steps. */
export function processEntry(): string {
    const main = (globalThis as { Bun?: { main?: string } }).Bun?.main;
    return main ?? process.argv[1] ?? '';
}

/**
 * Why this process must not log the account in to the live server, or null. A protected Iron Man account logs in only
 * from live-runner.ts or from a stage process of a live-runner of that same account. Every other path (a Fleet Brain
 * job, a fleet order, a session recovery, a pool host, a manual tool) is refused.
 */
export function ironmanLoginRefusal(
    account: string,
    opts: { entry?: string; env?: Readonly<Record<string, string | undefined>> } = {},
): string | null {
    if (!isProtectedIronmanName(account)) return null;
    if (isIronmanLiveRunner(opts.entry)) return null;
    const runAccount = opts.env?.[IRONMAN_RUN_ACCOUNT_ENV];
    if (runAccount && runAccount.trim().toLowerCase() === account.trim().toLowerCase()) return null;
    return `Iron Man account ${account.trim()} logs in only through the Iron Man live-runner, not ${opts.entry || 'an unknown entry'}`;
}

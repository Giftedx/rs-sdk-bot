// The hosted bot that owns the running code, for code the bot host (host.ts) does not rewrite. host.ts rewrites only
// the script file. A helper module (a worker under scripts/aio-skiller.ts) that calls finish(), openBot(),
// console.log() or process.exit() reaches the shared module instead. Without this, a helper's finish() ends no
// hosted bot (the host waits for ever) and its RESULT line has no `[bot]` prefix for supervise-host.ts.
// Each hosted bot runs inside its own execution context (worker-execution.ts). Nested contexts copy the parent
// (`{ ...parent, signal }`), so the context's `log` function names the bot wherever the work goes.
import { executionContext } from '../../../../vendor/rs-sdk/sdk/execution-context';
import type { Session } from '../inprocess';
import type { FinishDetail } from './rules';

export interface HostedScope {
    name: string;
    env?: Readonly<Record<string, string | undefined>>;
    log(line: string): void;
    finish(sessions: Session[], ok: boolean, detail: FinishDetail): Promise<never>;
    openBot(name: string, opts?: object): Promise<Session>;
    /** True when `name` already has a session that the host's openBot gives back with no login (a plan row's pooled session). */
    isOnline?(name: string): boolean;
    exit(code?: number): never;
}

type ContextLog = NonNullable<NonNullable<ReturnType<typeof executionContext.getStore>>['log']>;
const scopes = new WeakMap<ContextLog, HostedScope>();

export function bindHostedScope(log: ContextLog, scope: HostedScope): void {
    scopes.set(log, scope);
}

export function currentHostedScope(): HostedScope | undefined {
    const log = executionContext.getStore()?.log;
    return log ? scopes.get(log) : undefined;
}

/** True when the hosted scope holds a session of `name` online, so openBot(name) costs no login. */
export function accountOnline(name: string): boolean {
    return currentHostedScope()?.isOnline?.(name) === true;
}

type ConsoleLevel = 'log' | 'info' | 'warn' | 'error';
// The console as it was before a bot host (host.ts install, plan-row-live.ts installStepHost) sent it to the hosted bot.
// A host writes a nested line here. A host that loads after another host's patch must not take that patch as its raw
// console: the nested line goes back to the hosted bot, and the two hosts call each other until the stack overflows
// (CI: `RangeError: Maximum call stack size exceeded` at host.ts fmt and plan-row-live.ts log). One process keeps one copy.
const rawHolder = globalThis as { __rsRawConsole?: Record<ConsoleLevel, (...a: unknown[]) => void> };
export const rawConsole: Readonly<Record<ConsoleLevel, (...a: unknown[]) => void>> = rawHolder.__rsRawConsole ??= {
    log: console.log.bind(console),
    info: console.info.bind(console),
    warn: console.warn.bind(console),
    error: console.error.bind(console),
};

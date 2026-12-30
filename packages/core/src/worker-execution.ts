import { AsyncLocalStorage } from 'node:async_hooks';
import { executionContext } from '../../../vendor/rs-sdk/sdk/execution-context';
import { borrowedFrom } from './relog-chain';
import type { SessionCore as Session } from './session-types';

const RAW_TARGET = Symbol.for('rsbot.workerExecution.rawTarget');
const cleanupContext = new AsyncLocalStorage<boolean>();

/** Unwraps a `workerExecution` guard proxy so WeakMap/WeakSet registries share the underlying object identity. */
export function unwrapGuarded<T extends object>(value: T): T {
    let current: unknown = value;
    while (current && typeof current === 'object') {
        const inner = (current as Record<symbol, unknown>)[RAW_TARGET];
        if (!inner || typeof inner !== 'object' || inner === current) break;
        current = inner;
    }
    return current as T;
}

// The stop of the work that a session is lent to, by that session. It lends itself to one step at a time.
const borrowers = new WeakMap<object, (reason: unknown) => void>();

/** Runs `work` outside each worker scope, so it still plays after its worker was stopped. */
export const outsideWorker = <T>(work: () => T): T => executionContext.exit(() => cleanupContext.run(true, work));

/**
 * Stops the work that plays on a loan of `lender`. The owner calls it before it logs `lender` out: a loop that casts or
 * acts in each free tick delays the player again, and the server refuses the logout of a delayed player (logout.rs2).
 */
export function stopBorrower(lender: Session, reason: unknown): void {
    if (!borrowedFrom(lender)) borrowers.get(unwrapGuarded(lender))?.(reason);
}

// Adapt the SDK runner/MCP execution lifetime to hosted workers. Cleanup is run
// outside the cancelled work scope so logout and retained-stock settlement work.
// A call made by cancelled work parks: a catch-all loop cannot flood the host. A read of the state answers, because its
// caller takes the value without an await.
const READER = /^(?:get|find|count|is)[A-Z]/;
export function workerExecution(log: (level: 'log' | 'warn' | 'error', args: unknown[]) => void) {
    const controller = new AbortController();
    const context = { signal: controller.signal, log };
    const cancelled = () => { const caller = executionContext.getStore(); return !!caller && (controller.signal.aborted || caller.signal.aborted); };
    const guarded = <T extends object>(object: T): T => {
        const rawTarget = unwrapGuarded(object);
        const fnCache = new Map<PropertyKey, { fn: Function; wrapped: (...args: unknown[]) => unknown }>();
        return new Proxy(rawTarget, {
            get(target, property) {
                if (property === RAW_TARGET) return target;
                const value = Reflect.get(target, property, target);
                if (typeof value !== 'function') return value;
                const cached = fnCache.get(property);
                if (cached !== undefined && cached.fn === value) return cached.wrapped;
                const wrapped = (...args: unknown[]) => {
                    if (!cancelled()) return value.apply(target, args);
                    if (typeof property === 'string' && READER.test(property)) {
                        const read: unknown = value.apply(target, args);
                        if (!(read instanceof Promise)) return read;
                        read.catch(() => undefined);
                    }
                    return new Promise(() => {});
                };
                fnCache.set(property, { fn: value, wrapped });
                return wrapped;
            },
        });
    };
    const stop = (reason: unknown) => { if (!controller.signal.aborted) controller.abort(reason); };
    return {
        signal: controller.signal,
        run<T>(work: () => T): T { return cleanupContext.run(false, () => executionContext.run(context, work)); },
        cleanup: outsideWorker,
        stop,
        bind(session: Session): Session {
            const lender = borrowedFrom(session);
            if (lender) borrowers.set(unwrapGuarded(lender), stop);
            session.sdk = guarded(session.sdk);
            session.bot = guarded(session.bot);
            const direct = session.direct.bind(session);
            session.direct = action => cancelled()
                ? new Promise(() => {}) : direct(action);
            const listen = session.onTick.bind(session);
            session.onTick = cb => {
                const caller = executionContext.getStore();
                // Settlement (logout retries, leaveCombat) runs inside cleanup() after stop().
                if (!caller && cleanupContext.getStore() === true) return listen(cb);
                if (controller.signal.aborted) return () => {};
                if (caller?.signal.aborted) return () => {};
                const s0 = controller.signal;
                const s1 = caller?.signal && caller.signal !== s0 ? caller.signal : null;
                const off = listen(() => {
                    if (!s0.aborted && (s1 === null || !s1.aborted)) caller ? executionContext.run(caller, cb) : cb();
                });
                const unlisten = () => {
                    off();
                    s0.removeEventListener('abort', unlisten);
                    if (s1 !== null) s1.removeEventListener('abort', unlisten);
                };
                s0.addEventListener('abort', unlisten, { once: true });
                if (s1 !== null) s1.addEventListener('abort', unlisten, { once: true });
                return unlisten;
            };
            return session;
        },
    };
}

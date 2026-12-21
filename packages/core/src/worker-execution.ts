import { AsyncLocalStorage } from 'node:async_hooks';
import { executionContext } from '../../../vendor/rs-sdk/sdk/execution-context';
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

// Adapt the SDK runner/MCP execution lifetime to hosted workers. Cleanup is run
// outside the cancelled work scope so logout and retained-stock settlement work.
// A call made by cancelled work parks: a catch-all loop cannot flood the host.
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
                    if (cancelled()) return new Promise(() => {});
                    return value.apply(target, args);
                };
                fnCache.set(property, { fn: value, wrapped });
                return wrapped;
            },
        });
    };
    return {
        signal: controller.signal,
        run<T>(work: () => T): T { return cleanupContext.run(false, () => executionContext.run(context, work)); },
        cleanup<T>(work: () => T): T { return executionContext.exit(() => cleanupContext.run(true, work)); },
        stop(reason: unknown) { if (!controller.signal.aborted) controller.abort(reason); },
        bind(session: Session): Session {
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
                const stop = () => {
                    off();
                    s0.removeEventListener('abort', stop);
                    if (s1 !== null) s1.removeEventListener('abort', stop);
                };
                s0.addEventListener('abort', stop, { once: true });
                if (s1 !== null) s1.addEventListener('abort', stop, { once: true });
                return stop;
            };
            return session;
        },
    };
}

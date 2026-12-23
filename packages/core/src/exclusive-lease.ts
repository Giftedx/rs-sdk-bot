import { existsSync, mkdirSync, readFileSync, unlinkSync } from 'node:fs';
import { dirname } from 'node:path';
import { createExclusiveAtomic } from './atomic-file';

export const ownerAlive = (pid: number): boolean => {
    try {
        process.kill(pid, 0);
        return true;
    } catch (e: any) {
        return e.code !== 'ESRCH';
    }
};

// One reaper of a dead owner wins the tombstone of the owner's token. A reaper that died before it removed the lock
// leaves both files, so the next caller reaps that reaper: it claims the tombstone of the dead reaper's own token.
function claimTombstone(file: string, token: string, value: string): string {
    for (let depth = 0; depth < 32; depth++) {
        const tombstone = file + '.reaped-' + token;
        if (createExclusiveAtomic(tombstone, value)) return tombstone;
        const reaper = JSON.parse(readFileSync(tombstone, 'utf8'));
        if (!Number.isSafeInteger(reaper.pid) || reaper.pid <= 0 || !/^[a-f0-9-]{36}$/.test(reaper.token) || ownerAlive(reaper.pid)) break;
        token = reaper.token;
    }
    throw Error('account/order lease conflict: ' + file);
}

// wx elects one owner. A permanent, token-specific wx tombstone elects only one
// reaper of a dead generation. Never unlink a lock based on a PID check alone:
// a delayed second reaper could otherwise delete the replacement owner's lock.
export function acquireExclusiveLease(file: string, runId: string): () => void {
    mkdirSync(dirname(file), { recursive: true });
    const value = JSON.stringify({ pid: process.pid, runId, token: crypto.randomUUID() });
    if (!createExclusiveAtomic(file, value)) {
        const raw = readFileSync(file, 'utf8');
        const old = JSON.parse(raw);
        if (
            !Number.isSafeInteger(old.pid) ||
            old.pid <= 0 ||
            !/^[a-f0-9-]{36}$/.test(old.token) ||
            ownerAlive(old.pid)
        ) {
            throw Error('account/order lease conflict: ' + file);
        }
        // Retain this tiny tombstone, including after a crash. Its token is never reused.
        const tombstone = claimTombstone(file, old.token, value);
        if (readFileSync(file, 'utf8') !== raw) {
            // Another reaper finished first. This tombstone reaped nothing, and it would block the next reaper of its token.
            unlinkSync(tombstone);
            throw Error('lease changed during takeover: ' + file);
        }
        unlinkSync(file);
        // A fresh claimant may win this gap. wx still permits exactly one winner.
        if (!createExclusiveAtomic(file, value)) throw Error('account/order lease conflict: ' + file);
    }
    return () => {
        if (existsSync(file) && readFileSync(file, 'utf8') === value) unlinkSync(file);
    };
}

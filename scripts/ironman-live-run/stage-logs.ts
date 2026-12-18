// The stage logs of the strict Ironman live run. live-runner.ts writes each account's stage logs to its own folder,
// `.practice/ironman-live-run/logs/<account>/<stage id>.log`, so two accounts on one stage id keep separate logs.
// The runs before per-account folders wrote `.practice/ironman-live-run/logs/<stage id>.log` for every account; each
// attempt there starts with a `=== [time] START <stage> account=<account> ... ===` header, so the readers below still
// read those shared logs and take only the sections of the account they ask for.
import { existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

// An account folder name: the 1-12 character account names (packages/core/src/names.ts) and nothing that leaves the folder.
const ACCOUNT_NAME = /^[A-Za-z0-9_ -]{1,12}$/;

function accountFolder(account: string): string {
    if (!ACCOUNT_NAME.test(account) || account.trim() !== account) throw Error(`stage log account name not usable as a folder: ${JSON.stringify(account)}`);
    return account;
}

/** The folder of every stage log: the shared logs of earlier runs and one folder for each account. */
export const stageLogsRoot = (liveDir: string): string => join(liveDir, 'logs');

/** The folder of one account's stage logs. */
export const stageLogDir = (liveDir: string, account: string): string => join(stageLogsRoot(liveDir), accountFolder(account));

/** The stage log live-runner.ts writes for an account: `logs/<account>/<stage id><suffix>`. */
export const stageLogPath = (liveDir: string, account: string, stageId: string, suffix = '.log'): string =>
    join(stageLogDir(liveDir, account), `${stageId}${suffix}`);

/** The shared stage log of the runs before per-account folders. Its sections name their account in the header. */
export const legacyStageLogPath = (liveDir: string, stageId: string): string => join(stageLogsRoot(liveDir), `${stageId}.log`);

/**
 * The stage logs to read for one account and stage, oldest first: the shared log of earlier runs (its sections of other
 * accounts are the reader's to skip) and the account's own log. Only the files that exist.
 */
export function stageLogsFor(liveDir: string, account: string, stageId: string): string[] {
    return [legacyStageLogPath(liveDir, stageId), stageLogPath(liveDir, account, stageId)].filter(f => existsSync(f));
}

export interface StageLogFile {
    path: string;
    /** The path below the logs root with `/` separators: `plan-01-x.log` (shared) or `HaggisIron/plan-01-x.log`. */
    name: string;
    mtimeMs: number;
}

/**
 * The files of a logs folder whose name `match` accepts: the folder's own files and the files of each subfolder (one
 * account folder each). `accounts` limits the subfolders to those accounts (case ignored); the folder's own files, the
 * shared logs of earlier runs, are always listed.
 */
export function listStageLogFiles(
    logsRoot: string,
    opts: { match?: (file: string) => boolean; accounts?: readonly string[] } = {},
): StageLogFile[] {
    if (!existsSync(logsRoot)) return [];
    const match = opts.match ?? ((f: string) => f.endsWith('.log'));
    const only = opts.accounts ? new Set(opts.accounts.map(a => a.toLowerCase())) : null;
    const out: StageLogFile[] = [];
    const add = (dir: string, prefix: string) => {
        for (const f of readdirSync(dir)) {
            const path = join(dir, f);
            let st;
            try { st = statSync(path); } catch { continue; }
            if (st.isDirectory()) {
                if (prefix || (only && !only.has(f.toLowerCase()))) continue;
                add(path, `${f}/`);
            } else if (match(f)) {
                out.push({ path, name: `${prefix}${f}`, mtimeMs: st.mtimeMs });
            }
        }
    };
    add(logsRoot, '');
    // Code-unit order, as Array.prototype.sort gives file names: stage-table.ts times a headerless output by the file before it.
    return out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

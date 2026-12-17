// Flag files that one Iron Man live runner writes for its own stage. Two runners (two accounts) share
// .practice/ironman-live-run, so each flag names its account: one shared graceful-abort.flag let IronKilt's stall
// abort stop HaggisIron's stage, and a stage start of one runner deleted the other's flags.
import { join, resolve } from 'node:path';

export const LIVE_RUN_DIR = resolve(import.meta.dir, '..', '..', '.practice', 'ironman-live-run');

const key = (account: string) => account.toLowerCase().replace(/[^a-z0-9_-]/g, '_');

/** The anomaly abort flag of one account's stage. */
export const abortFlagPath = (account: string): string => join(LIVE_RUN_DIR, `graceful-abort-${key(account)}.flag`);

/** The planned-low-HP flag of one account's stage: its runner skips HP_EMERGENCY while it exists. */
export const plannedLowHpPath = (account: string): string => join(LIVE_RUN_DIR, `planned-low-hp-${key(account)}.flag`);

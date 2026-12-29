// Shared BenchCase type definition used by aio-bench-cases.ts and modular case manifest files.
import type { SaveConfig } from '../../packages/practice/src/presets';

export type BenchCase = {
  key: string;
  engineEnv?: Record<string, string>;
  script: string;
  preset: string;
  presetConfig?: SaveConfig;
  scriptArgs: string[];
  pass: (stdout: string) => boolean;
  timeoutMs?: number;
  jobFiles?: Record<string, unknown>;
  // The account's status row holds the preset bank before the run, as a live account's row does after a bank visit
  // (status.ts loads it as the bank view, Session.bankView). Without it a fresh account has no bank view.
  // 'account' also gives the row the skills, the pack and the gear, as the plan row runner reads them after a restart.
  bankSeen?: boolean | 'account';
  companions?: { suffix: string; preset: string; presetConfig?: SaveConfig }[];
  output?: RegExp;
  known?: string;
  // The worker waits for a world event logged out (packages/core/src/wait-offline.ts offlineClock): the engine gets the
  // save port, which runs the parked world.
  offlineWait?: boolean;
};

/** True when a lockstep case needs the engine's save port (packages/practice/src/save-endpoint.ts). */
export const needsSavePort = (c: Pick<BenchCase, 'key' | 'offlineWait'>): boolean =>
  c.offlineWait === true || c.key.startsWith('extra:route:ironman-plan-stages:');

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
  bankSeen?: boolean;
  companions?: { suffix: string; preset: string; presetConfig?: SaveConfig }[];
  output?: RegExp;
  known?: string;
};
